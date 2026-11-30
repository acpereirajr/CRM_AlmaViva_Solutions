#!/usr/bin/env node
// Cargas por linha de comando (o caminho normal do faturamento é a tela Faturamento do CRM).
//
// ROTINA — só o faturamento continua vindo de planilha:
//   npm run importar -- --faturamento FATURAMENTOS_2026.xlsx
//   Lê a aba "Consolidado" e substitui os lançamentos SÓ dos anos que vêm na planilha (os outros anos ficam).
//   Faz o mesmo que o botão "Carregar planilha de faturamento" da tela Faturamento.
//
// MIGRAÇÃO INICIAL — uma vez só, antes de começar a usar o CRM:
//   npm run importar -- --migracao-inicial --oportunidades exporta_opp_AC.xlsx --metas scripts/metas-2026.json
//   Traz as oportunidades do export do Lotus Notes e as metas de 2026. Depois disso, oportunidades e metas são
//   registradas só no CRM: a planilha de oportunidades e o Lotus Notes deixam de ser usados. O script recusa a
//   migração se já houver oportunidade cadastrada no CRM.
//   Metas: arquivo JSON { "ano": 2026, "inicio": "2026-01-01", "fim": "2026-12-31", "valores": { "Gerente": 80000000 } }.
//
// Precisa de VITE_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no .env (a chave service role ignora o RLS:
// use só na sua máquina, nunca no app nem no Vercel).

import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import XLSX from 'xlsx';
import fs from 'node:fs';
import { lerPlanilhaFaturamento, CLIENTES_FAT } from '../src/faturamento-planilha.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
  return acc;
}, []));
if ((args.oportunidades || args.metas) && !args['migracao-inicial']) {
  console.error('Oportunidades e metas agora são registradas só no CRM. A planilha de oportunidades e o arquivo de metas\n' +
    'servem apenas para a migração inicial: rode com --migracao-inicial se for esse o caso.');
  process.exit(1);
}
if (!args.faturamento && !args.oportunidades && !args.metas) { console.error('Nada para carregar. Use --faturamento <planilha.xlsx>.'); process.exit(1); }

const url = process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error('Defina VITE_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no .env'); process.exit(1); }
const sb = createClient(url, key, { auth: { persistSession: false } });

const CLIENTES = CLIENTES_FAT;

const slug = s => String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const txt = v => { const s = String(v ?? '').replace(/ /g, ' ').trim(); return ['', '-', '--', 'nan', 'NaN'].includes(s) ? '' : s; };
const brl = v => {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace('R$', '').replace(/\./g, '').replace(',', '.').trim();
  const n = Number(s); return Number.isFinite(n) ? n : 0;
};
const toDate = v => {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number') { const d = XLSX.SSF.parse_date_code(v); return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`; }
  const m = String(v ?? '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
};
const pctNum = v => typeof v === 'number' ? Math.round(v <= 1 ? v * 100 : v) : (Number(String(v ?? '').replace('%', '').trim()) || 0);
const canonCliente = c => { c = txt(c); if (c === 'IMA') return CLIENTES.IMA; return CLIENTES[c] || c; };

async function inChunks(rows, size, fn) { for (let i = 0; i < rows.length; i += size) await fn(rows.slice(i, i + size), i); }
function check({ error }, what) { if (error) { console.error(`Erro em ${what}:`, error.message); process.exit(1); } }

const clientes = new Map(); // id -> registro
function addCliente(nome, gerente, extra = {}) {
  const id = slug(nome); if (!id) return id;
  const c = clientes.get(id) || { id, nome, gerente: '', segmento: '', siglas_faturamento: [], origem: 'carga-inicial', _g: {} };
  if (gerente) c._g[gerente] = (c._g[gerente] || 0) + 1;
  if (extra.sigla && !c.siglas_faturamento.includes(extra.sigla)) c.siglas_faturamento.push(extra.sigla);
  if (extra.segmento && !c.segmento) c.segmento = extra.segmento;
  clientes.set(id, c); return id;
}

let opps = [], fat = [];

if (args.oportunidades) {
  const wb = XLSX.readFile(args.oportunidades, { cellDates: true });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: null });
  for (const r of rows) {
    if (!r['Nro Opp']) continue;
    const cliente = canonCliente(r['Cliente']);
    const cliente_id = addCliente(cliente, txt(r['Gerente']));
    opps.push({
      numero: Number(r['Nro Opp']), gerente: txt(r['Gerente']), cliente, cliente_id, status: txt(r['Status']),
      titulo: txt(r['Oportunidade']), area: txt(r['Area de Negócio']), revenda: txt(r['Revenda']) || null,
      software: txt(r['Software']) || null, parceiro: txt(r['Parceiro']) || null,
      cadastro: toDate(r['Dt.Cadastro']), fechamento: toDate(r['Fechamento']),
      probabilidade: pctNum(r['% Evolução']),
      valor_total: brl(r['Valor Total']), valor_servico: brl(r['Valor serviço']), faturamento_servico: brl(r['Faturamento Serviço']),
      valor_software: brl(r['Valor de Software']), software_ano: brl(r['Software Ano']),
      desc_servico: txt(r['Descrição do Serviço']), desc_produto: txt(r['Descrição do Produto']), origem: 'carga-inicial',
    });
  }
  console.log(`Oportunidades lidas: ${opps.length}`);
}

let fatLido = null;
if (args.faturamento) {
  const wb = XLSX.readFile(args.faturamento, { cellDates: true });
  try { fatLido = lerPlanilhaFaturamento(XLSX, wb); } catch (e) { console.error(e.message); process.exit(1); }
  const carga = new Date().toISOString();
  for (const c of fatLido.clientes) for (const sigla of (c.siglas.length ? c.siglas : [''])) addCliente(c.nome, c.gerente, { sigla, segmento: c.segmento });
  fat = fatLido.linhas.map(({ clienteId, ...l }) => ({ ...l, cliente_id: clienteId, carga }));
  console.log(`Lançamentos de faturamento lidos: ${fat.length} (R$ ${fatLido.total.toLocaleString('pt-BR')}), anos ${fatLido.anos.join(', ')}`);
}

if (opps.length) {
  const { count, error } = await sb.from('oportunidades').select('id', { count: 'exact', head: true }).eq('origem', 'crm');
  if (error) { console.error('Erro ao conferir as oportunidades do CRM:', error.message); process.exit(1); }
  if (count) { console.error(`Já existem ${count} oportunidades cadastradas no CRM: a migração inicial não pode mais ser feita.`); process.exit(1); }
}

// Clientes: gerente = o mais frequente; não sobrescreve cadastro feito no CRM
if (clientes.size) {
  const { data: existentes } = await sb.from('clientes').select('id, origem');
  const doCrm = new Set((existentes || []).filter(c => c.origem === 'crm').map(c => c.id));
  const rows = [...clientes.values()].filter(c => !doCrm.has(c.id)).map(({ _g, ...c }) => ({
    ...c, gerente: Object.entries(_g).sort((a, b) => b[1] - a[1])[0]?.[0] || '' }));
  await inChunks(rows, 500, async part => check(await sb.from('clientes').upsert(part), 'clientes'));
  console.log(`Clientes gravados: ${rows.length}`);
}
if (opps.length) {
  await inChunks(opps, 500, async part => check(await sb.from('oportunidades').upsert(part, { onConflict: 'numero' }), 'oportunidades'));
  // novas oportunidades do CRM continuam a numeração depois da maior importada (mínimo 7000)
  check(await sb.rpc('ajustar_numeracao'), 'numeração');
  console.log(`Oportunidades gravadas: ${opps.length}`);
}
if (fat.length) {
  for (const ano of fatLido.anos) check(await sb.from('faturamento').delete().like('mes', `${ano}-%`), `limpeza do faturamento de ${ano}`);
  await inChunks(fat, 1000, async part => check(await sb.from('faturamento').insert(part), 'faturamento'));
  check(await sb.from('cargas_faturamento').insert({ arquivo: String(args.faturamento).split(/[\\/]/).pop(), anos: fatLido.anos, linhas: fat.length,
    total: fatLido.total, ignoradas: fatLido.ignoradas, carregado_por_nome: 'script de carga' }), 'registro da carga');
  console.log(`Faturamento gravado: ${fat.length} lançamentos (${fatLido.anos.join(', ')})`);
}
if (args.metas) {
  const m = JSON.parse(fs.readFileSync(args.metas, 'utf8'));
  const rows = Object.entries(m.valores).map(([gerente, valor]) => ({ gerente, ano: m.ano, valor, inicio: m.inicio || null, fim: m.fim || null }));
  check(await sb.from('metas').upsert(rows), 'metas');
  console.log(`Metas gravadas: ${rows.length}`);
}
console.log('Importação concluída.');
