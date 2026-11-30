// Leitura da planilha de faturamento (aba "Consolidado"). Usada pela tela Faturamento do CRM e pelo script
// scripts/importar-planilhas.mjs, para que os dois tratem a planilha do mesmo jeito.
// A planilha de faturamento é a ÚNICA que continua entrando no CRM: oportunidades e metas são registradas no próprio CRM.

// Nomes de gerente no faturamento -> nome usado nas oportunidades e metas
export const GERENTES_FAT = {
  'Daniele Helena Freire dos Santos Narciso': 'Daniele Freire',
  'Antonio Carlos Pereira Junior': 'Antonio C Pereira',
  'Marcelo Marques Costa': 'Marcelo Costa',
  'Gelson Hirotsugu Yama': 'Gelson Yama',
  'Juliana Cristina': 'Juliana C Ferreira',
  'Marcos Rondon': 'Marcus Rondon',
  'Reginaldo Cardoso': 'Reginaldo C Oliveira',
  'Jefferson Bizari': 'Jefferson M Santos',
  'Bruno Baranda': 'Bruno Cardoso',
  '-': 'Sem gerente',
  'PARCERIAS': 'Parcerias',
};
// Sigla do cliente no faturamento -> nome do cliente nas oportunidades
export const CLIENTES_FAT = {
  'PRODESP': 'PRODESP', 'Prodesp': 'PRODESP', 'SMSUB': 'SMSUB - Subprefeituras de SP', 'PRODAM': 'PRODAM - SP',
  'RNP': 'Rede Nacional de Ensino e Pesquisa - Rnp', 'SABESP': 'SABESP - Companhia de Saneamento Básico do Estado de SP',
  'ALESP': 'ALESP', 'PORTO SEGURO': 'Porto Seguro', 'INFRAERO': 'INFRAERO', 'ARTESP': 'ARTESP', 'EMBRAPA': 'Embrapa',
  'COPA ENERGIA': 'Copa Energia', 'IMA': 'IMA - Informática de Municípios Associados', 'SOCICAM': 'SOCICAM',
  'CALOI': 'Caloi Norte S/A (Nações)', 'LBV': 'LBV', 'TIBÉRIO': 'Tibério Construções e Incorporações S/A',
  'BANCO BS2': 'BANCO BS2 S.A', 'BANCO PAULISTA': 'Banco Paulista', 'SURA': 'Sura', 'FCC': 'FCC',
  'SIM PAUL': 'Sim paul corretora de câmbio e valores mobiliários', 'ALMAWAVE GCP': 'Almawave do Brasil Informática Ltda.',
  'ALMAWAVE WORSPACE': 'Almawave do Brasil Informática Ltda.', 'CONSTELLATION': 'Constellation S.A.',
  'GUABIFIOS': 'Guabifios Produtos Têxteis Ltda', 'Guabifios': 'Guabifios Produtos Têxteis Ltda',
  'IOCHPE MAXION': 'Iochpe Maxion S.A.', 'FLAGSHIP': 'FLAGSHIP INSTITUICAO DE PAGAMENTOS LTDA',
  'Elfa': 'ELFA', 'Red Hat': 'RED HAT', 'Liferay ou Parcerias?': 'PARCERIAS',
};

export function lerPlanilhaFaturamento(XLSX, wb) {
  const slugF = s => String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  const txt = v => { const s = String(v ?? '').replace(/ /g, ' ').trim(); return ['', '-', '--', 'nan', 'NaN'].includes(s) ? '' : s; };
  const num = v => { if (typeof v === 'number') return v; const s = String(v ?? '').replace('R$', '').replace(/\./g, '').replace(',', '.').trim(); const n = Number(s); return Number.isFinite(n) ? n : 0; };
  const mesDe = v => {
    if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}`;
    if (typeof v === 'number') { const d = XLSX.SSF.parse_date_code(v); return d ? `${d.y}-${String(d.m).padStart(2, '0')}` : ''; }
    const s = String(v ?? '').trim(); let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, '0')}`;
    m = s.match(/^(\d{4})-(\d{2})/); return m ? `${m[1]}-${m[2]}` : '';
  };
  const canonCliente = c => { c = txt(c); return CLIENTES_FAT[c] || c; };
  const canonGerente = g => { g = txt(g) || '-'; return GERENTES_FAT[g] || GERENTES_FAT[Object.keys(GERENTES_FAT).find(k => k.toLowerCase() === g.toLowerCase())] || g; };

  const ws = wb.Sheets['Consolidado'] || wb.Sheets[wb.SheetNames.find(n => n.trim().toLowerCase() === 'consolidado')];
  if (!ws) throw new Error('A planilha não tem a aba "Consolidado".');
  const rows = XLSX.utils.sheet_to_json(ws, { defval: null });
  if (rows.length && !('VALOR R$ FATURADO' in rows[0]) && !rows.some(r => 'VALOR R$ FATURADO' in r))
    throw new Error('A aba "Consolidado" não tem a coluna "VALOR R$ FATURADO". Confira se é a planilha de faturamento.');
  const linhas = [], clientes = new Map(); let canceladas = 0, semValor = 0, semMes = 0;
  for (const r of rows) {
    const status = txt(r['Status NF']); const valor = Number(num(r['VALOR R$ FATURADO'])) || 0;
    if (status.toLowerCase() === 'cancelada') { canceladas++; continue; }
    if (!valor) { semValor++; continue; }
    const mes = mesDe(r['MÊS EMISSÃO DA NOTA']); if (!mes) { semMes++; continue; }
    const sigla = txt(r['CLIENTE']); const cliente = canonCliente(sigla); const gerente = canonGerente(r['GERENTE DA CONTA']);
    const terr = txt(r['TERRITÓRIO']);
    const segmento = ['PRODESP', 'PUBLICO', 'RJ', 'DF'].includes(terr) ? 'Público' : terr === 'PRIVADO' ? 'Privado' : terr === 'PARCERIAS' ? 'Parcerias' : '';
    const clienteId = slugF(cliente);
    if (clienteId) { const c = clientes.get(clienteId) || { id: clienteId, nome: cliente, siglas: [], segmento: '', _g: {} };
      if (sigla && !c.siglas.includes(sigla)) c.siglas.push(sigla); if (segmento && !c.segmento) c.segmento = segmento;
      c._g[gerente] = (c._g[gerente] || 0) + 1; clientes.set(clienteId, c); }
    linhas.push({ mes, gerente, cliente, clienteId, projeto: txt(r['PROJETO']), tipo: txt(r['TIPO']), tecnologia: txt(r['TECNOLOGIA']),
      bu: txt(r['BU']), territorio: terr, contrato: txt(r['CONTRATO']), nf: txt(r['NF saída']).replace(/\.0$/, ''),
      status: status === 'Emitida' ? 'Emitida' : 'Sem status', valor: Math.round(valor * 100) / 100 });
  }
  const anos = [...new Set(linhas.map(l => l.mes.slice(0, 4)))].sort();
  return {
    linhas, anos, total: linhas.reduce((s, l) => s + l.valor, 0), ignoradas: { canceladas, semValor, semMes },
    clientes: [...clientes.values()].map(({ _g, ...c }) => ({ ...c, gerente: Object.entries(_g).sort((a, b) => b[1] - a[1])[0]?.[0] || '' })),
  };
}
