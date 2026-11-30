-- Origem da oportunidade: o nome de quem indicou só é pedido quando a origem tem detalhe.
-- "Gerente de Conta" (indicação de gerente comercial) exige o gerente que indicou; "Diretor" exige o diretor.
-- Nas demais origens (Fabricante, Edital Publicado, eventos...) não há nome de quem indicou e o campo fica vazio.
-- Só valida quando a origem ou o detalhe mudam, para não travar a edição de oportunidades antigas.
create or replace function public.validar_origem_oportunidade() returns trigger
language plpgsql set search_path = public as $$
declare v_det text;
begin
  if tg_op = 'UPDATE' and new.origem_oportunidade is not distinct from old.origem_oportunidade
     and new.origem_detalhe is not distinct from old.origem_detalhe then
    return new;
  end if;
  select detalhe into v_det from opcoes where lista = 'origem' and valor = new.origem_oportunidade;
  if v_det is null then
    new.origem_detalhe := null;
  elsif coalesce(btrim(new.origem_detalhe), '') = '' then
    raise exception '%', case v_det when 'gerente' then 'Informe qual gerente comercial indicou a oportunidade.'
                                    else 'Informe qual diretor indicou a oportunidade.' end
      using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists oportunidades_origem_detalhe on public.oportunidades;
create trigger oportunidades_origem_detalhe before insert or update of origem_oportunidade, origem_detalhe on public.oportunidades
  for each row execute function public.validar_origem_oportunidade();
