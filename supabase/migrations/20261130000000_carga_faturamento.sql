-- Carga da planilha de faturamento pelo próprio CRM (tela Faturamento > Carregar planilha de faturamento).
-- A planilha de faturamento é a ÚNICA que continua entrando no CRM: oportunidades e metas passam a ser
-- registradas só no CRM (a planilha de oportunidades e o Lotus Notes deixam de ser usados).
-- A carga substitui apenas os anos que vêm na planilha; os outros anos continuam como estão.

-- Permissão nova: só o administrador carrega por padrão (pode ser dada a outro tipo em Usuários e acessos)
update public.papeis
   set permissoes = permissoes || jsonb_build_object('carregar_faturamento', papel = 'admin')
 where not (permissoes ? 'carregar_faturamento');

-- Histórico das cargas (a tela mostra a última: arquivo, quando e por quem)
create table if not exists public.cargas_faturamento (
  id                 bigint generated always as identity primary key,
  arquivo            text,
  anos               text[] not null,
  linhas             integer not null,
  total              numeric not null,
  ignoradas          jsonb not null default '{}',
  carregado_em       timestamptz not null default now(),
  carregado_por      uuid references auth.users(id),
  carregado_por_nome text
);
alter table public.cargas_faturamento enable row level security;
drop policy if exists cargas_fat_ler on public.cargas_faturamento;
create policy cargas_fat_ler on public.cargas_faturamento for select to authenticated using (public.pode('ver_faturamento'));
-- gravação só pela função abaixo

create or replace function public.carregar_faturamento(p_linhas jsonb, p_clientes jsonb default '[]', p_arquivo text default null, p_ignoradas jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_anos text[]; v_n integer; v_total numeric; v_carga text := 'crm ' || to_char(now(), 'YYYY-MM-DD HH24:MI:SS');
begin
  if not public.pode('carregar_faturamento') then
    raise exception 'Seu usuário não tem permissão para carregar o faturamento.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then
    raise exception 'A planilha não tem lançamentos com valor.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_linhas) x where coalesce(x->>'mes', '') !~ '^\d{4}-\d{2}$' or (x->>'valor') is null) then
    raise exception 'Há lançamentos sem mês (AAAA-MM) ou sem valor.';
  end if;
  select array_agg(distinct left(x->>'mes', 4) order by left(x->>'mes', 4)) into v_anos from jsonb_array_elements(p_linhas) x;

  -- clientes que ainda não existem são cadastrados; os existentes só ganham as siglas novas
  insert into public.clientes (id, nome, gerente, segmento, siglas_faturamento, origem)
  select c->>'id', c->>'nome', nullif(c->>'gerente', ''), nullif(c->>'segmento', ''),
         coalesce(array(select jsonb_array_elements_text(coalesce(c->'siglas', '[]'))), '{}'), 'faturamento'
    from jsonb_array_elements(coalesce(p_clientes, '[]')) c
   where coalesce(c->>'id', '') <> '' and coalesce(c->>'nome', '') <> ''
  on conflict (id) do update
     set siglas_faturamento = array(select distinct s from unnest(public.clientes.siglas_faturamento || excluded.siglas_faturamento) s);

  delete from public.faturamento where left(mes, 4) = any(v_anos);
  insert into public.faturamento (mes, gerente, cliente, cliente_id, projeto, tipo, tecnologia, bu, territorio, contrato, nf, status, valor, carga)
  select x->>'mes', x->>'gerente', x->>'cliente', nullif(x->>'clienteId', ''), x->>'projeto', x->>'tipo', x->>'tecnologia',
         x->>'bu', x->>'territorio', x->>'contrato', x->>'nf', x->>'status', (x->>'valor')::numeric, v_carga
    from jsonb_array_elements(p_linhas) x;
  get diagnostics v_n = row_count;
  select coalesce(sum((x->>'valor')::numeric), 0) into v_total from jsonb_array_elements(p_linhas) x;

  insert into public.cargas_faturamento (arquivo, anos, linhas, total, ignoradas, carregado_por, carregado_por_nome)
  values (p_arquivo, v_anos, v_n, v_total, coalesce(p_ignoradas, '{}'), auth.uid(), (select nome from public.perfis where user_id = auth.uid()));
  return jsonb_build_object('anos', v_anos, 'linhas', v_n, 'total', v_total);
end $$;
revoke all on function public.carregar_faturamento(jsonb, jsonb, text, jsonb) from public;
do $$ begin execute 'revoke all on function public.carregar_faturamento(jsonb, jsonb, text, jsonb) from anon'; exception when others then null; end $$;
grant execute on function public.carregar_faturamento(jsonb, jsonb, text, jsonb) to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.cargas_faturamento; exception when others then null; end;
end $$;
