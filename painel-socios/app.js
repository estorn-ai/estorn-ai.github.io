/* Painel de acompanhamento. Página genérica: todo o conteúdo vem de dados/plano.json, no repositório
   privado, lido com a chave de acesso de quem abre. O andamento fica em dados/andamento.json, no mesmo
   repositório. Na versão local, o plano vem dentro da página e o andamento fica no navegador. */
(() => {
'use strict';

/* ---------------------------------------------------------------- utilidades */
const API = 'https://api.github.com', NS = 'http://www.w3.org/2000/svg';
const $ = (s, r = document) => r.querySelector(s);
const COLECOES = ['config', 'tarefas', 'extras', 'medidas', 'tecnicos', 'gastos', 'meses', 'riscos', 'horas', 'diario'];

function h(tag, at, ...filhos) {
  const el = tag.startsWith('svg:') ? document.createElementNS(NS, tag.slice(4)) : document.createElement(tag);
  for (const [k, v] of Object.entries(at || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'est') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k === 'valor') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const f of filhos.flat(Infinity)) if (f != null && f !== false) el.append(f instanceof Node ? f : String(f));
  return el;
}
const opcoes = (lista, atual) => lista.map(([v, r]) => h('option', { value: v, selected: String(v) === String(atual ?? '') }, r));
const fonteDe = f => /^\d/.test(f) ? `estudo, seção ${f}` : /^plano/.test(f) ? f.replace('plano', 'plano de negócios') : `estudo, ${f}`;
const doisD = n => String(n).padStart(2, '0');
const isoDe = d => `${d.getFullYear()}-${doisD(d.getMonth() + 1)}-${doisD(d.getDate())}`;
const deIso = s => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d); };
const hoje = () => isoDe(new Date());
const ehData = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && isoDe(deIso(s)) === s;   // o andamento importado pode trazer qualquer coisa
const maisDias = (s, n) => { const d = deIso(s); d.setDate(d.getDate() + n); return isoDe(d); };
const maisMeses = (s, n) => { const d = deIso(s), dia = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(dia, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return isoDe(d); };
const diasEntre = (a, b) => Math.round((deIso(b) - deIso(a)) / 864e5);
const mesesEntre = (a, b) => { const x = deIso(a), y = deIso(b);
  return (y.getFullYear() - x.getFullYear()) * 12 + y.getMonth() - x.getMonth() - (y.getDate() < x.getDate() ? 1 : 0); };
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const dataCurta = s => { const d = deIso(s); return `${d.getDate() === 1 ? '1º' : d.getDate()} ${MESES[d.getMonth()]}${d.getFullYear() === new Date().getFullYear() ? '' : ' ' + d.getFullYear()}`; };
const num = (v, c = 0) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
const reais = v => (v < 0 ? '−' : '') + 'R$ ' + num(Math.abs(v));
const milReais = v => Math.abs(v) >= 1000 ? (v < 0 ? '−' : '') + 'R$ ' + num(Math.abs(v) / 1000, Math.abs(v) < 1e5 ? 1 : 0) + ' mil' : reais(v);
const plural = (n, um, varios) => `${num(n)} ${n === 1 ? um : varios}`;
function lerNumero(s) {
  s = String(s).replace(/R\$|%|\s/g, '').replace('−', '-');
  if (!s) return null;
  if (s.includes(',')) {   // recusa o formato americano, 1,234.56, que viraria 1,23
    if (!/^-?(\d{1,3}(\.\d{3})+|\d+)?,\d+$/.test(s)) return NaN;
    s = s.replace(/\./g, '').replace(',', '.');
  }
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  return /^-?\d*\.?\d+$/.test(s) ? Number(s) : NaN;
}
// Páginas do mesmo endereço github.io dividem o localStorage: outra poderia ler ou plantar valores nele. Por isso a
// chave, o repositório e o rascunho ficam só na sessão da aba, e nunca são lidos do localStorage.
const guarda = {
  ler(k, fixo) { try { return (fixo ? localStorage : sessionStorage).getItem(k); } catch { return null; } },
  por(k, v, fixo) { try { (fixo ? localStorage : sessionStorage).setItem(k, v); return true; } catch { return false; } },
  tirar(k) { try { sessionStorage.removeItem(k); localStorage.removeItem(k); } catch { /* sem armazenamento */ } },
};

/* ---------------------------------------------------------------- estado */
const embutido = $('#plano');
const LOCAL = !!embutido;
let P = null, A = vazio(), eu = guarda.ler('painel.quem', true) || '';
let conexao = null, sha = null, sujo = false, enviando = false, saindo = false, relogio = 0, situacao = '';
const abertos = new Set(), filtro = { texto: '', quem: '', sit: 'abertas', meu: true };

function vazio() { return Object.fromEntries([['versao', 1], ...COLECOES.map(c => [c, {}])]); }
// Cada campo guarda em `t` a hora em que mudou. Assim dois sócios podem mexer em campos diferentes do mesmo item.
const horaDe = (x, k) => x.t?.[k] || x.em || '';
const depois = (a, b, k) => { const x = horaDe(a, k), y = horaDe(b, k); return x > y || (x === y && JSON.stringify(a[k] ?? null) >= JSON.stringify(b[k] ?? null)); };
function uneItem(a, b) {
  const r = {}, hora = {}, ult = (a.em || '') >= (b.em || '') ? a : b;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (k === 't' || k === 'em' || k === 'por') continue;
    const x = !(k in b) || (k in a && depois(a, b, k)) ? a : b;
    r[k] = x[k]; hora[k] = horaDe(x, k);
  }
  return { ...r, t: hora, em: ult.em, por: ult.por };
}
function junta(a, b) {
  const r = vazio();
  for (const c of COLECOES) for (const [id, x] of [...Object.entries(a?.[c] || {}), ...Object.entries(b?.[c] || {})])
    if (x && typeof x === 'object') r[c][id] = uneItem(r[c][id] || {}, x);
  return r;
}
// Campos que só fazem sentido juntos mudam juntos.
const JUNTOS = { tarefas: ['s', 'res', 'feitoEm'], gastos: ['tipo', 'item', 'et', 'quem'] };
const igual = (a, b) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');
// Devolve o item só com o que mudou em relação ao que a pessoa via (base), ou null se nada mudou.
function muda(col, ant, mudanca, base = ant, agora = Date.now()) {
  const m = Object.fromEntries(Object.entries(mudanca).filter(([k, v]) => !igual(v, base[k])));
  if (!Object.keys(m).length) return null;
  if (JUNTOS[col]?.some(k => k in m)) for (const k of JUNTOS[col]) if (k in mudanca) m[k] = mudanca[k];
  // Relógio atrasado não pode fazer a mudança nova parecer mais velha do que a que a pessoa acabou de ver.
  const em = new Date(Math.max(agora, (Date.parse(ant.em) || 0) + 1)).toISOString();
  return { ...ant, ...m, t: { ...ant.t, ...Object.fromEntries(Object.keys(m).map(k => [k, em])) }, em, por: eu };
}
function grava(col, id, mudanca, base) {
  if (LOCAL) A = junta(A, leLocal());
  const novo = muda(col, A[col][id] || {}, mudanca, base);
  if (!novo) return false;
  A[col][id] = novo;
  sujo = true;
  guardaLocal();
  if (!LOCAL) { clearTimeout(relogio); relogio = setTimeout(enviar, 1500); avisa('Salvando…'); }
  else avisa('Salvo neste navegador');
  setTimeout(desenha, 0);
  return true;
}
// Grava e oferece desfazer por alguns segundos. Se outro sócio mexeu no mesmo campo nesse meio-tempo, fica a mudança dele.
function comVolta(col, id, mudanca, dito) {
  const x = A[col][id] || {}, antes = Object.fromEntries(Object.keys(mudanca).map(k => [k, x[k] ?? null])), foco = document.activeElement?.id;
  if (!grava(col, id, mudanca)) return;
  recado(dito, () => {
    if (!Object.keys(mudanca).every(k => igual(A[col][id]?.[k], mudanca[k]))) return recado('Este item já mudou de novo: nada foi desfeito.');
    grava(col, id, antes);
    setTimeout(() => foco && document.getElementById(foco)?.focus({ preventScroll: true }), 50);   // o botão Desfazer sumiu: o teclado volta ao item
  });
}
const vivos = col => Object.entries(A[col]).filter(([, x]) => !x.apagado).map(([id, x]) => ({ id, ...x }));
const novoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const rascunho = () => `painel.pendente:${conexao.repo.toLowerCase()}`;
function leLocal() { try { return JSON.parse(guarda.ler('painel.local', true) || 'null'); } catch { return null; } }
function guardaLocal() {
  const ok = guarda.por(LOCAL ? 'painel.local' : rascunho(), JSON.stringify(A), LOCAL);
  if (!ok) recado('Este navegador não deixa guardar o andamento. Exporte antes de fechar.');
}
function avisa(s) { situacao = s; const el = $('#situacao'); if (el) el.textContent = s; }
let relogioRecado = 0;
const escondeRecado = () => { clearTimeout(relogioRecado); $('#recado').className = ''; };
// Com botão, o recado dura mais, e espera enquanto o mouse ou o teclado está nele.
const contaRecado = () => { clearTimeout(relogioRecado); relogioRecado = setTimeout(escondeRecado, $('#recado button') ? 10000 : 5000); };
function recado(s, desfaz) {
  const el = $('#recado');
  el.replaceChildren(h('span', {}, s), ...(desfaz ? [h('button', { type: 'button', onclick: () => { escondeRecado(); desfaz(); } }, 'Desfazer')] : []));
  el.className = 'visivel'; contaRecado();
}

/* ---------------------------------------------------------------- GitHub */
const enderecoDe = arq => `${API}/repos/${conexao.repo}/contents/dados/${arq}`;
const cab = extra => ({ Authorization: `Bearer ${conexao.chave}`, 'X-GitHub-Api-Version': '2022-11-28', Accept: 'application/vnd.github+json', ...extra });
const deBase64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));
function paraBase64(s) { let r = ''; for (const b of new TextEncoder().encode(s)) r += String.fromCharCode(b); return btoa(r); }

const erroChave = m => Object.assign(new Error(m), { chave: true });
async function pede(url, op) {
  let r; try { r = await fetch(url, op); } catch { throw new Error('Sem conexão com o GitHub.'); }
  if (r.status === 401) throw erroChave('A chave não vale mais ou foi digitada errado. Cole de novo ou crie outra.');
  // O limite de uso responde 429, ou 403 às vezes só com a mensagem, sem cabeçalho de espera.
  if (r.status === 429 || (r.status === 403 && (r.headers.get('retry-after') || r.headers.get('x-ratelimit-remaining') === '0'
    || /rate limit/i.test((await r.clone().json().catch(() => null))?.message || '')))) throw new Error('O GitHub pediu para esperar um pouco.');
  return r;
}
// Chave vencida ou sem permissão no meio do uso: pede outra e mantém na aba o que ainda não subiu.
function trocaChave(e) {
  clearTimeout(relogio); conexao = null; guarda.tirar('painel.chave'); escondeRecado(); if ($('#caixa').open) $('#caixa').close();
  entradaChave(e.message + (sujo ? ' O que você lançou está guardado nesta aba e sobe quando você entrar.' : ''));
}

async function lePlano() {
  const r = await pede(enderecoDe('plano.json'), { headers: cab({ Accept: 'application/vnd.github.raw+json' }), cache: 'no-store' });
  if (r.status === 403) throw new Error('O GitHub recusou a leitura. Na chave, Contents tem de estar em Read and write.');
  if (r.status === 404) throw new Error('Repositório não encontrado, ou a chave não dá acesso a ele. Confira, na chave, a organização e o repositório marcado. Se estão certos, falta aprovar a chave ou liberar o acesso da sua conta: peça a quem administra a organização.');
  if (!r.ok) throw new Error(`O GitHub respondeu ${r.status}.`);
  return r.json();
}
async function baixa() {
  const r = await pede(enderecoDe('andamento.json'), { headers: cab(), cache: 'no-store' });
  if (r.status === 404) { sha = null; return; }
  if (!r.ok) throw new Error(`O GitHub respondeu ${r.status}.`);
  const j = await r.json();
  // Lê antes de guardar o sha: com o sha de um arquivo que não se leu, o próximo envio passaria por cima dele.
  let lido; try { lido = JSON.parse(deBase64(j.content)); } catch { throw new Error('O arquivo do andamento no GitHub está estragado. Volte à versão anterior dele.'); }
  if (lido.versao > 1) throw new Error('Este andamento é de uma versão mais nova do painel. Recarregue a página.');
  sha = j.sha;
  A = junta(A, lido);
}
async function enviar() {
  if (enviando) return;
  enviando = true;
  try {
    for (let i = 0; i < 4 && sujo; i++) {
      const texto = JSON.stringify(A, null, 1);
      const r = await pede(enderecoDe('andamento.json'), { method: 'PUT', headers: cab({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ message: `Andamento: ${pessoa(eu)?.nome || 'painel'}`, content: paraBase64(texto), ...(sha ? { sha } : {}) }) });
      if (r.ok) {
        sha = (await r.json()).content.sha;
        if (JSON.stringify(A, null, 1) === texto) { sujo = false; guarda.tirar(rascunho()); }
      } else if (r.status === 409 || r.status === 422) await baixa();
      else if (r.status === 403 || r.status === 404) throw erroChave('O GitHub não deixou gravar. Na chave, Contents tem de estar em Read and write. Se já está, a sua conta precisa do papel Write no repositório: peça a quem administra a organização.');
      else throw new Error(`O GitHub respondeu ${r.status}.`);
    }
    avisa(sujo ? 'Ainda não salvo' : 'Salvo');
    if (sujo) { clearTimeout(relogio); relogio = setTimeout(enviar, 5000); }
    desenha();
  } catch (e) {
    if (e.chave) return trocaChave(e);
    avisa('Não salvo');
    recado(`Não deu para salvar. ${e.message} As mudanças ficam nesta aba; nova tentativa em 1 minuto.`);
    clearTimeout(relogio); relogio = setTimeout(enviar, 60000);
  } finally {
    enviando = false;
    if (saindo && conexao && $('#caixa').open) {
      if (!sujo) encerra();
      else { $('#caixa-titulo').textContent = 'Sair sem salvar?'; $('#caixa p').textContent = 'As últimas mudanças não chegaram ao GitHub. Se você sair agora, elas se perdem.'; }
    }
  }
}
async function atualiza() {
  if (LOCAL || !conexao || enviando || sujo || document.hidden) return;
  try { await baixa(); desenha(); } catch (e) { if (e.chave) trocaChave(e); else avisa('Sem conexão'); }
}

/* ---------------------------------------------------------------- plano e calendário */
// O nome dado no painel vale no lugar do rótulo do plano; fica junto do andamento, no repositório privado. Na lista de
// escolha vão os dois, porque os textos do plano continuam falando pelo rótulo.
const nomeDado = id => { const v = A.config[`nome-${id}`]?.v; return typeof v === 'string' ? v.trim().slice(0, 24) : ''; };
const gente = () => P.pessoas.map(p => { const v = nomeDado(p.id); return { ...p, rotulo: p.nome, lista: v ? `${v} (${p.curto})` : p.nome, ...(v && { nome: v, curto: v }) }; });
const pessoa = id => P && gente().find(p => p.id === id);
const etapa = id => P.etapas.find(e => e.id === id);
const SIT = [['fazer', 'A fazer'], ['andando', 'Em andamento'], ['parado', 'Parado'], ['feito', 'Concluído'], ['fora', 'Não se aplica']];
const fechada = t => t.s === 'feito' || t.s === 'fora';

function tarefa(id) {
  const base = P.tarefas.find(t => t.id === id) || A.extras[id];
  return base && une({ id, ...base });
}
// Responsável é um sócio só: o escolhido no painel ou, sem escolha, o único sócio da tarefa. A sugestão do plano nunca vale
// sozinha, para não tirar a tarefa da lista dos outros sem ninguém ter decidido. Decisão de etapa é de todos.
const ehSocio = id => P.pessoas.some(p => p.socio && p.id === id);
const socioUnico = ids => { const s = ids.filter(ehSocio); return s.length === 1 ? s[0] : null; };
const lista = v => Array.isArray(v) && v.length ? v : null;   // andamento importado pode trazer qualquer coisa
const mesmos = (a, b) => String([...new Set(a)].sort()) === String([...new Set(b)].sort());
function donoDe(base, guardado) {
  const quem = lista(guardado?.quem) || lista(base.quem) || [];
  const dono = base.decide ? null : ehSocio(guardado?.puxa) ? guardado.puxa : socioUnico(quem);
  const s = base.sugere, sugere = !dono && !base.decide && ehSocio(s) && (quem.includes(s) || !quem.some(ehSocio)) ? s : null;
  return { dono, sugere, participam: quem.filter(i => i !== dono), envolvidos: dono && !quem.includes(dono) ? [dono, ...quem] : quem };
}
// O que a caixa da tarefa grava: a lista de pessoas (null = as do plano) e o responsável (null = sai pela regra).
function escolhaDaTarefa(padrao, guardado, lead, marcados) {
  const atual = lista(guardado?.quem), outros = marcados.filter(i => i !== lead);
  // Marcas iguais às da lista gravada ficam como ela está: salvar só a anotação não pode reescrever as pessoas.
  const igualAtual = atual && mesmos(marcados, atual) && (!lead || atual.includes(lead) || lead === guardado.puxa);
  const quem = igualAtual ? atual : mesmos(outros, padrao.filter(i => i !== lead)) ? null : lead ? [...outros, lead] : lista(outros);
  return { quem, puxa: !lead || (lead === socioUnico(quem || padrao) && guardado?.puxa !== lead) ? null : lead };
}
// Caixa da etapa: grava só a linha com escolha, de tarefa ainda aberta e em que ninguém mexeu no responsável desde a abertura.
// linhas = [{ id, puxa }], o valor de cada seletor; abertura = { id: puxa gravado quando a caixa abriu }.
function aConfirmar(linhas, abertura) {
  const gravar = []; let pulou = 0;
  for (const { id, puxa } of linhas) {
    const t = tarefa(id);
    if (!ehSocio(puxa) || !t || t.decide || t.apagado || fechada(t)) continue;
    // Vale também o responsável que surgiu pela regra (os participantes mudaram) com a caixa aberta.
    if (igual(t.puxa, abertura[id]) && (!t.dono || t.dono === abertura[id])) gravar.push({ id, puxa, antes: abertura[id] ?? null }); else pulou++;
  }
  return { gravar, pulou };
}
function une(base) {
  const x = A.tarefas[base.id] || {}, minha = lista(x.quem);
  return { ...base, s: x.s || 'fazer', res: x.res, feitoEm: x.feitoEm, nota: x.nota, prova: x.prova, prazoNovo: x.prazo,
    quem: minha || base.quem, quemMudou: !!minha, puxa: x.puxa ?? null, espera: typeof x.espera === 'string' && x.espera ? x.espera : null, ...donoDe(base, x) };
}
// Uma tarefa pode esperar outra. Enquanto a outra está aberta, esta aparece como "espera"; quando a outra é concluída e
// esta ainda não começou, aparece como "liberada". Tarefa apagada, ela mesma ou em roda não prende ninguém.
function esperada(t) {
  if (!t?.espera || t.espera === t.id) return null;
  const o = tarefa(t.espera);
  return o && !o.apagado && !emRoda(t.id, o.id) ? o : null;
}
// De `de`, seguindo o que cada tarefa espera, chega-se a `ate`?
function emRoda(ate, de) {
  const vistos = new Set();
  for (let id = de; id && !vistos.has(id); id = A.tarefas[id]?.espera) { if (id === ate) return true; const o = tarefa(id); if (!o || o.apagado) return false; vistos.add(id); }
  return false;
}
const presaPor = t => { const o = !fechada(t) && esperada(t); return o && !fechada(o) ? o : null; };
const liberadaPor = t => { const o = t.s === 'fazer' && esperada(t); return o && o.s === 'feito' ? o : null; };
const todas = () => [...P.tarefas, ...vivos('extras').map(x => ({ ...x, extra: true }))].map(une);

function calendario() {
  const r = {}; let ini = A.config.inicio?.v || null, passou = true, atual = null;
  for (const e of P.etapas.filter(x => x.tipo === 'semanas')) {
    const d = tarefa(e.decisao), dec = d.s === 'feito';
    const fim = ini && maisDias(ini, e.dur * 7);
    const estado = !passou ? 'futura' : dec ? (d.res === 'para' ? 'parou' : 'passou') : 'atual';
    r[e.id] = { ini, fim, estado, real: dec ? d.feitoEm : null };
    if (estado === 'atual' || estado === 'parou') { atual ??= e.id; passou = false; }
    ini = (dec && d.feitoEm) || fim;
  }
  r.lancado = passou; r.lancamento = ini;
  const mes = passou && ini ? mesesEntre(ini, hoje()) + 1 : null;
  for (const e of P.etapas.filter(x => x.tipo === 'meses')) {
    const est = !passou || mes == null || mes < e.de ? 'futura' : mes > e.ate ? 'passou' : 'atual';
    r[e.id] = { ini: ini && maisMeses(ini, e.de - 1), fim: ini && maisMeses(ini, e.ate), estado: est };
    if (est === 'atual') atual ??= e.id;
  }
  if (!atual) { atual = P.etapas.at(-1).id; r[atual].estado = 'atual'; }
  r.atual = atual; r.mes = mes;
  return r;
}
// Resposta de fora com prazo próprio, contado do dia em que o pedido foi feito. Os textos vêm do plano.
function espera(cal) {
  const w = P.espera, de = w && tarefa(w.de), ate = w && tarefa(w.ate);
  if (!w || de.s !== 'feito' || !ehData(de.feitoEm) || fechada(ate) || cal[w.et].estado === 'parou') return null;
  const fim = maisDias(de.feitoEm, w.semanas * 7), n = Math.max(1, Math.min(w.semanas, Math.floor(diasEntre(de.feitoEm, hoje()) / 7) + 1));
  const estado = hoje() > fim ? 'acabou' : cal[w.et].fim && hoje() > cal[w.et].fim ? 'reenvia' : 'corre';
  return { estado, n, fim, curto: estado === 'acabou' ? 'Prazo vencido' : `Semana ${n} de ${w.semanas}`, texto: w[estado].replace('{data}', dataCurta(fim)) };
}
function prazo(t, cal) {
  if (ehData(t.prazoNovo)) return { data: t.prazoNovo, texto: dataCurta(t.prazoNovo) };
  // Passado o prazo da etapa, a resposta e a decisão ainda têm até o fim da espera.
  const w = P.espera && t.et === P.espera.et && (t.id === P.espera.ate || t.decide) && espera(cal);
  if (w && w.estado === 'reenvia') return { data: w.fim, texto: dataCurta(w.fim) };
  if (t.prazo) return { data: t.prazo, texto: dataCurta(t.prazo) };
  if (t.data) return { data: t.data, texto: dataCurta(t.data) };
  if (t.mes != null) { const d = cal.lancamento && maisMeses(cal.lancamento, t.mes); return { data: d, texto: `mês ${t.mes}${d ? ' · ' + dataCurta(d) : ''}` }; }
  if (t.sem != null) { const i = cal[t.et].ini, d = i && maisDias(i, t.sem * 7); return { data: d, texto: d ? dataCurta(d) : t.sem ? `semana ${t.sem}` : 'na abertura' }; }
  return { data: null, texto: 'sem prazo' };
}
const atrasada = (t, cal) => { const d = prazo(t, cal).data; return !fechada(t) && !!d && d < hoje() && cal[t.et].estado !== 'futura'; };
const ordem = (t, cal) => prazo(t, cal).data || `9${String(P.etapas.findIndex(e => e.id === t.et)).padStart(2, '0')}${String(t.sem ?? t.mes ?? 99).padStart(3, '0')}`;

/* ---------------------------------------------------------------- regras */
const FALTA = Symbol('falta');
function conta(x, v) {
  if (x === true || typeof x === 'number') return x;
  if (typeof x === 'string') { const y = v[x]; if (y == null || y === '') throw FALTA; return y; }
  const [op, ...a] = x;
  if (op === 'and' || op === 'or') {
    let faltou = false;
    for (const y of a) { try { if (!!conta(y, v) === (op === 'or')) return op === 'or'; } catch (e) { if (e !== FALTA) throw e; faltou = true; } }
    if (faltou) throw FALTA;
    return op === 'and';
  }
  if (op === '==') { const y = conta(a[0], v); return String(y) === String(a[1]); }
  const n = a.map(y => Number(conta(y, v)));
  switch (op) {
    case '<': return n[0] < n[1]; case '<=': return n[0] <= n[1];
    case '>': return n[0] > n[1]; case '>=': return n[0] >= n[1];
    case '+': return n[0] + n[1]; case '-': return n[0] - n[1]; case '*': return n[0] * n[1];
    case 'min': return Math.min(...n); case 'max': return Math.max(...n);
    default: throw new Error(`operação desconhecida: ${op}`);
  }
}
function valoresTeste(t) {
  const v = {};
  for (const c of t.campos) v[c.id] = A.medidas[`${t.id}.${c.id}`]?.v ?? c.padrao ?? null;
  return v;
}
const estendida = id => valoresTeste(P.testes.find(x => x.id === id)).contas === 50;
function julga(t, v = valoresTeste(t)) {
  const usada = t.estendeu && estendida(t.estendeu);
  const linhas = t.linhas.map(l => {
    try {
      for (const [cond, estado, msg] of l.regras) if (conta(cond, v)) return usada && l.estende && estado === 'cinza' ? { ...l, estado: 'para', msg: 'não passa, e a extensão já foi usada' } : { ...l, estado, msg };
    } catch (e) { if (e !== FALTA) throw e; }
    return { ...l, estado: 'falta', msg: '' };
  });
  const tem = s => linhas.some(l => l.estado === s);
  return { linhas, estado: tem('para') ? 'para' : tem('falta') ? 'falta' : tem('cinza') ? 'cinza' : 'segue' };
}
const VER = { segue: 'Segue', cinza: 'Zona cinzenta', para: 'Para', falta: 'Falta medir' };
// Passou o prazo da etapa e ainda falta número: a regra conta como reprovado. A extensão da amostra tem calendário próprio.
const semMedida = (t, cal) => { const c = cal[t.et]; return !!c.fim && c.fim < hoje() && c.estado !== 'futura' && julga(t).estado === 'falta' && !P.testes.some(x => x.et === t.et && valoresTeste(x).contas === 50); };
// O que o campo não aceita, dito em palavras; vazio quando o número serve.
const limite = (c, n) => n == null ? '' : n < 0 ? 'Não pode ser negativo.' : c.tipo === 'pct' && n > 100 ? 'A porcentagem vai de 0 a 100.'
  : c.tipo === 'pct' && n > 0 && n < 1 ? 'Digite em porcentagem: 85, e não 0,85.' : c.tipo === 'n' && !c.livre && n % 1 ? 'Digite um número inteiro.' : '';

const soma = l => l.reduce((s, x) => s + x.valor, 0);
const gastosDe = et => vivos('gastos').filter(g => g.tipo !== 'aporte' && g.et === et);
const gastoDe = et => soma(gastosDe(et));
// O que a tela Dinheiro e a pauta apontam num lançamento.
const semPagador = g => g.tipo !== 'aporte' && !g.quem && g.valor > 0;
const semRecibo = g => g.tipo !== 'aporte' && g.valor > 0 && !/^https:\/\//.test(g.recibo || '');
const doBolso = (gs, id) => soma(gs.filter(g => g.tipo !== 'aporte' && g.quem === id));
const antes = () => P.etapas.filter(e => e.tipo === 'semanas');
// Item sem lançamento entra pelo previsto: esquecer de lançar não pode esconder risco. Enquanto a etapa não é
// decidida, um pagamento parcial também não apaga o resto do que o item ainda vai custar.
function custoDe(e) {
  const g = gastosDe(e.id), itens = P.custos.filter(c => c.et === e.id), decidida = tarefa(e.decisao).s === 'feito';
  let total = soma(g.filter(x => !itens.some(c => c.id === x.item))), falta = 0;
  for (const c of itens) {
    const meus = g.filter(x => x.item === c.id), real = soma(meus);
    if (!meus.length) falta++;
    total += !meus.length ? c.valor : decidida ? real : Math.max(real, c.valor);
  }
  return { nome: e.nome, total, falta };
}
const preReal = () => antes().reduce((s, e) => s + custoDe(e).total, 0);
function serie(meses = A.meses, pre = preReal()) {
  const r = []; let caixa = 0;
  for (const k of Object.keys(meses).map(Number).sort((a, b) => a - b)) {
    const x = meses[k];
    if (!x || x.apagado || P.camposMes.every(c => x[c.id] == null)) continue;
    const m = { mes: k, ...Object.fromEntries(P.camposMes.map(c => [c.id, x[c.id] ?? c.padrao ?? null])) };
    if (m.receita != null && m.variaveis != null && m.fixos != null) { m.resultado = m.receita - m.variaveis - m.fixos; caixa += m.resultado; }
    m.caixa = caixa; m.perda = pre - caixa + P.dinheiro.encerra;
    r.push(m);
  }
  return r;
}
function avaliaRegras(s = serie()) {
  const r = {}, ve = (x, m) => { try { return conta(x, m); } catch (e) { if (e === FALTA) return null; throw e; } };
  for (const g of P.regras) {
    let e = { estado: 'espera', texto: 'aguardando os números' };
    const ultimo = s.at(-1)?.mes ?? 0;
    if (g.tipo === 'sempre') {
      const pior = s.find(m => ve(g.se, m)), semMes = s.length ? 0 : posicaoDinheiro(calendario()).perda;
      if (pior) e = { estado: 'disparou', mes: pior.mes, texto: `disparou no mês ${pior.mes}` };
      else if (s.length) e = { estado: 'ok', texto: `maior perda até aqui: ${reais(Math.max(...s.map(m => m.perda)))}` };
      else if (ve(g.se, { perda: semMes })) e = { estado: 'disparou', texto: `a perda se parar hoje já é de ${reais(semMes)}` };
    } else if (g.tipo === 'marco') {
      const m = s.find(x => x.mes === g.mes), y = m && ve(g.se, m);
      if (m) e = y === null ? { estado: 'espera', texto: `faltam números do mês ${g.mes}` } : y ? { estado: 'disparou', mes: g.mes, texto: 'disparou' } : { estado: 'ok', texto: 'passou' };
      else e.texto = `confere no mês ${g.mes}`;
    } else if (g.tipo === 'media') {
      const x = s.filter(m => m.mes >= g.de && m.mes <= g.mes && m[g.campo] != null);
      const media = x.length ? x.reduce((a, m) => a + m[g.campo], 0) / x.length : null;
      if (ultimo >= g.mes && media != null) e = media < g.min ? { estado: 'disparou', mes: g.mes, texto: `média de ${num(media, 1)}` } : { estado: 'ok', texto: `média de ${num(media, 1)}` };
      else e.texto = media == null ? `confere no mês ${g.mes}` : `média até aqui: ${num(media, 1)}`;
    } else {
      const inicio = Math.max(g.desde, g.depois ? (r[g.depois]?.mes ?? Infinity) + 1 : 0);
      let k = 0, ant = null, foi = null;
      for (const m of s) {
        if (m.mes < inicio) continue;
        k = ve(g.se, m) ? (ant === m.mes - 1 && k ? k + 1 : 1) : 0; ant = m.mes;
        if (k >= g.n && (!g.e || ve(g.e, m)) && (!g.ate || m.mes <= g.ate) && m.mes >= (g.valeDe || 0)) { foi = m.mes; break; }
      }
      if (foi) e = { estado: 'liberou', mes: foi, texto: `batido no mês ${foi}` };
      else if (g.ate && ultimo >= g.ate) e = { estado: 'disparou', texto: `não bateu até o mês ${g.ate}` };
      else if (g.prazo && ultimo >= g.prazo) e = { estado: 'disparou', texto: `não está batido no mês ${ultimo}` };
      else if (g.depois && r[g.depois]?.mes == null) e.texto = `só depois de: ${P.regras.find(x => x.id === g.depois).nome.toLowerCase()}`;
      else if (ultimo < inicio) e.texto = `conta a partir do mês ${inicio}`;
      else e.texto = k < g.n ? `${k} de ${g.n} meses seguidos` : g.valeDe ? `passa há ${k} meses; tem de seguir assim até o mês ${g.valeDe}` : 'meses seguidos cumpridos; falta a carteira';
    }
    r[g.id] = e;
  }
  return r;
}
function quotas(m) { const q = P.quotas; return m == null || m < q.carencia ? 0 : m >= q.final ? 100 : Math.min(q.limite, q.inicial + q.mensal * (m - q.carencia)); }

/* ---------------------------------------------------------------- pedaços da tela */
// Com id, o próprio selo abre a explicação: um "?" em cada linha de tarefa pesaria na tela.
const selo = (classe, texto, id, chave) => { const d = id && dica(id, texto, chave, `selo ${classe} aj`, texto); return d ? h('span', { class: 'com-dica' }, d) : h('span', { class: `selo ${classe}` }, texto); };
// Botão com um "?" ao lado, os dois num só bloco, para a ajuda abrir junto dele.
const comAjuda = (el, id, chave) => { const d = dica(id, el.textContent, chave); return d ? h('span', { class: `com-dica${el.matches('.so-tela') ? ' so-tela' : ''}` }, el, d) : el; };
const barra = (v, max, classe = '') => h('span', { class: `barra ${classe}` }, h('i', { est: { width: `${Math.max(0, Math.min(100, max ? v / max * 100 : 0))}%` } }));
const nomes = ids => ids.length === gente().filter(p => p.socio).length && ids.every(i => pessoa(i)?.socio) ? 'Todos os sócios' : ids.map(i => pessoa(i)?.curto || i).join(', ');

/* Ajuda: um "?" ao lado do nome, fora do rótulo, para que tocar no nome continue levando ao campo. Os textos vêm com os dados
   do plano; aqui só estão os dos dois campos da entrada, que qualquer pessoa vê. */
const AJUDAS = {
  'p-repo': 'Onde ficam os dados do painel no GitHub, no formato dono/nome. Já vem preenchido; mude só se os dados mudarem de lugar.',
  'p-chave': 'Uma senha longa, criada no GitHub só para este painel; começa com github_pat_. Não é a senha da sua conta. Se ainda não tem uma, veja como criar logo abaixo.',
};
let bolha = null;   // a que está aberta: o redesenho da tela a abre de novo
// Com mouse, a ajuda abre ao parar no "?" e fecha ao sair dele e da bolha; o clique a prende aberta. No toque e no teclado, o "?"
// abre e fecha.
let presa = false, relogioDica = 0;
function paira(ev, id) {   // sem id, fecha a que estiver aberta
  if (ev.pointerType !== 'mouse') return;
  clearTimeout(relogioDica);
  relogioDica = setTimeout(() => {
    const b = id && document.getElementById(`dica-${id}`);
    if (b) { if (b !== bolha) { presa = false; b.showPopover(); } }
    else if (!id && bolha?.isConnected && !presa) bolha.hidePopover();
  }, id ? 120 : 250);
}
function dica(id, nome, chave = id, classe = 'dica', dentro) {   // classe e dentro: quando quem abre é um selo, e não o "?"
  const texto = P?.ajudas?.[chave] || AJUDAS[chave];
  return texto && 'popover' in HTMLElement.prototype && [
    h('button', { class: classe, type: 'button', id: `aj-${id}`, popovertarget: `dica-${id}`, 'aria-label': `Ajuda: ${nome}`,
      onpointerenter: ev => paira(ev, id), onpointerleave: ev => paira(ev),
      onclick: ev => { clearTimeout(relogioDica); if (bolha?.id === `dica-${id}` && !presa) ev.preventDefault(); presa = true; } }, dentro),
    h('div', { class: 'bolha', id: `dica-${id}`, popover: 'auto', onpointerenter: ev => { if (ev.pointerType === 'mouse') clearTimeout(relogioDica); }, onpointerleave: ev => paira(ev),
      onbeforetoggle: ev => { if (ev.newState === 'open') situa(bolha = ev.target); else if (bolha === ev.target) { bolha = null; presa = false; } } }, texto.split('\n').map(x => h('div', {}, x)))];
}
// Acima do nome, para não cobrir nem ele nem o campo; sem espaço, abaixo. Quando vai abrir, a bolha ainda não tem tamanho: a altura
// sai do comprimento do texto.
function situa(b) {
  const r = b.previousSibling.getBoundingClientRect(), alto = b.parentElement.getBoundingClientRect().top - 2, v = visualViewport, larg = document.documentElement.clientWidth, w = Math.min(340, larg - 24);
  const emCima = alto - v.offsetTop, embaixo = v.offsetTop + v.height - r.bottom, precisa = [...b.children].reduce((s, p) => s + Math.ceil(p.textContent.length * 9 / w) * 22 + 8, 32), desce = emCima < Math.min(precisa, embaixo);
  const est = { width: `${w}px`, left: `${Math.max(12, Math.min(larg - w - 12, r.left - 14))}px`, top: `${desce ? r.bottom + 2 : alto}px`, translate: desce ? 'none' : '0 -100%', 'max-height': `${(desce ? embaixo : emCima) - 12}px` };
  for (const [p, x] of Object.entries(est)) b.style.setProperty(p, x);
}
function acompanha() {   // a tela ou a caixa rolou: a bolha vai junto e fecha se o "?" saiu de vista
  if (!bolha?.isConnected) return;
  const r = bolha.previousSibling.getBoundingClientRect(), c = bolha.closest('dialog')?.getBoundingClientRect() || { top: 0, bottom: innerHeight };
  if (r.bottom < c.top || r.top > c.bottom) bolha.hidePopover(); else situa(bolha);
}
const rotulo = (el, ...x) => h('div', { class: 'rotulo' }, el, dica(...x));
const cabeca = (tag, texto, chave, at) => rotulo(h(tag, at, texto), chave, texto);
function campo(rot, ctl, nota, chave) {
  const c = ctl.id ? ctl : $('[id]', ctl);
  if (nota) c.setAttribute('aria-describedby', `nota-${c.id}`);
  return h('div', { class: 'campo' }, rotulo(h('label', { for: c.id }, rot), c.id, rot, chave), nota && h('small', { id: `nota-${c.id}` }, nota), ctl);
}

// Quem puxa e quem participa, sempre em palavras: o papel não pode depender só de cor ou de negrito.
function quemFaz(t) {
  if (t.decide) return h('span', {}, 'Todos os sócios');
  if (!t.dono) return [selo('sem-dono', 'Sem responsável', `selo-dono-${t.id}`, 'selo-sem-dono'), t.quem.length > 0 && h('span', {}, nomes(t.quem))];
  const com = t.participam, socios = P.pessoas.filter(p => p.socio).length, outros = socios > 2 && com.length === socios - 1 && com.every(ehSocio);
  return h('span', {}, `Responsável: ${nomes([t.dono])}${com.length ? ` · com ${outros ? 'os outros sócios' : nomes(com)}` : ''}`);
}
const semDono = (ts, et) => ts.filter(t => t.et === et && !t.decide && !t.dono && !fechada(t));
function linhaTarefa(t, cal, curta) {
  const p = prazo(t, cal), tarde = atrasada(t, cal), presa = presaPor(t), livre = liberadaPor(t);
  return h('li', { class: `tarefa s-${t.s}${t.decide ? ' decide' : ''}${livre ? ' livre' : ''}` },
    t.decide
      ? h('button', { class: 'marca', type: 'button', id: `feito-${t.id}`, 'aria-label': `Registrar a decisão: ${t.titulo}`, onclick: () => abreTarefa(t.id) }, h('span', {}))
      : h('button', { class: 'marca', type: 'button', id: `feito-${t.id}`, role: 'checkbox', 'aria-checked': String(t.s === 'feito'), 'aria-label': `Concluir: ${t.titulo}`,
        onclick: () => t.s === 'feito' ? comVolta('tarefas', t.id, { s: 'fazer', feitoEm: null }, `Reaberta: ${t.titulo}`) : comVolta('tarefas', t.id, { s: 'feito', feitoEm: hoje() }, `Concluída: ${t.titulo}`) }, h('span', {})),
    h('div', { class: 'corpo' },
      h('button', { class: 'nome', type: 'button', id: `abre-${t.id}`, onclick: () => abreTarefa(t.id) }, t.titulo),
      !curta && t.como && h('p', {}, t.como),
      h('p', { class: 'meta' },
        t.s !== 'fazer' && t.s !== 'feito' && selo(t.s, SIT.find(x => x[0] === t.s)[1], `selo-s-${t.id}`, `selo-${t.s}`),
        t.decide && t.s === 'feito' && selo(t.res === 'para' ? 'para' : 'segue', t.res === 'para' ? 'Parou' : 'Segue', `selo-res-${t.id}`, t.res === 'para' ? 'selo-dec-para' : 'selo-dec-segue'),
        t.trava && selo('trava', 'Condição para seguir', `selo-trava-${t.id}`, 'selo-trava'),
        presa && [selo('cinza', 'Espera', `selo-esp-${t.id}`, 'selo-espera'), h('span', {}, `${presa.titulo}${presa.dono ? `, com ${nomes([presa.dono])}` : ''}`)],
        livre && [selo('segue', 'Liberada', `selo-lib-${t.id}`, 'selo-liberada'), h('span', {}, `${livre.titulo}: concluída${ehData(livre.feitoEm) ? ` em ${dataCurta(livre.feitoEm)}` : ''}`)],
        quemFaz(t),
        !curta && t.fonte && h('span', {}, fonteDe(t.fonte)),
        t.nota && h('span', { class: 'nota' }, t.nota),
        t.prova && /^https:\/\//.test(t.prova) && h('a', { href: t.prova, target: '_blank', rel: 'noopener noreferrer' }, 'prova'))),
    h('p', { class: `prazo${tarde ? ' tarde' : ''}` },
      t.s === 'feito' && t.feitoEm ? `feito em ${dataCurta(t.feitoEm)}` : p.texto,
      tarde && h('small', {}, plural(diasEntre(p.data, hoje()), 'dia de atraso', 'dias de atraso')),
      !tarde && !fechada(t) && t.sug && !t.prazoNovo && h('small', {}, dica(`sug-${t.id}`, 'prazo sugerido', 'selo-sug', 'liga', 'prazo sugerido') || 'prazo sugerido')));
}

function condicoes(et, cal) {
  const estadoDe = t => semMedida(t, cal) ? 'venceu' : julga(t).estado;
  const e = etapa(et), w = espera(cal), itens = todas().filter(t => t.et === et && t.trava).map(t => {
    const j = t.teste && estadoDe(P.testes.find(x => x.id === t.teste)), meu = w && t.id === P.espera.ate;
    return { nome: t.titulo, estado: j === 'para' || (meu && w.estado === 'acabou') ? 'para' : t.s === 'feito' ? (j && j !== 'segue' ? j : 'segue') : t.s === 'parado' ? 'parado' : 'aberta', diz: meu && w.curto, abre: () => abreTarefa(t.id) };
  });
  const corte = e.decisao && tarefa(e.decisao).teste;
  if (corte) { const t = P.testes.find(x => x.id === corte); itens.push({ nome: t.nome, estado: estadoDe(t), abre: () => vai('testes') }); }
  return itens;
}
const NOMECOND = { segue: 'Cumprida', aberta: 'Aberta', parado: 'Parada', para: 'Parou', cinza: 'Zona cinzenta', falta: 'Falta medir', venceu: 'Sem medida no prazo' };
const dizCond = x => x.diz || NOMECOND[x.estado];
// Sem medida no prazo ninguém mediu nada: o texto de reprovação do plano afirmaria um resultado que não houve.
const textoVenceu = fim => `O prazo da etapa passou em ${dataCurta(fim)}: sem medida, conta como reprovado.`;

function trilho(cal, tudo) {
  const ts = todas(), es = antes().filter(e => tudo || ['atual', 'parou'].includes(cal[e.id].estado));
  return es.length > 0 && h('div', { class: 'trilho' },
    es.map(e => {
      const c = cal[e.id], meus = ts.filter(t => t.et === e.id && t.s !== 'fora'), feitos = meus.filter(t => t.s === 'feito').length;
      return h('button', { class: `trecho ${c.estado}`, type: 'button', est: { 'flex-grow': Math.max(e.dur, 7) }, onclick: () => { abertos.add(e.id); vai('etapas', `#et-${e.id}`); } },
        h('strong', {}, e.nome),
        h('span', {}, e.dur ? `${e.dur} semanas` : 'decisão'),
        h('span', { class: 'feitos' }, `${feitos} de ${meus.length}`),
        barra(feitos, meus.length),
        h('span', { class: 'quando' }, c.estado === 'passou' ? `decidido em ${dataCurta(c.real)}` : c.estado === 'parou' ? 'parou aqui' : c.fim ? `até ${dataCurta(c.fim)}` : milReais(e.caixa)));
    }));
}
function trilhoMeses(cal) {
  return h('ol', { class: 'meses' }, P.marcos.map(m => {
    const foi = cal.mes != null && cal.mes > m.mes;
    return h('li', { class: foi ? 'foi' : '' }, h('b', {}, `Mês ${m.mes}`), h('span', {}, m.nome), cal.lancamento && h('small', {}, dataCurta(maisMeses(cal.lancamento, m.mes))));
  }));
}

// Os campos mudados por último, quando a situação não foi um deles: "anotação e prazo".
const CAMPOS = { nota: 'anotação', prazo: 'prazo', puxa: 'responsável', quem: 'participantes', prova: 'endereço da prova', espera: 'tarefa que espera' };
const mudou = x => { const k = Object.keys(x.t || {}).filter(c => x.t[c] === x.em); return k.includes('s') ? '' : k.filter(c => CAMPOS[c]).map(c => CAMPOS[c]).join(', ').replace(/, ([^,]*)$/, ' e $1'); };
function mudancas(n) {   // sem n, todas
  const r = [], soltas = {};   // tarefa concluída → títulos das que esperavam por ela e ainda não começaram
  for (const t of todas()) { const o = liberadaPor(t); if (o) (soltas[o.id] ||= []).push(t.titulo); }
  const diz = {
    tarefas: (id, x) => { const t = tarefa(id), l = x.s === 'feito' && x.t?.s === x.em ? soltas[id] : null;
      return t && `${t.titulo}: ${mudou(x) || (SIT.find(s => s[0] === (x.s || 'fazer')) || ['', ''])[1].toLowerCase()}${l ? `; libera ${l.join(', ')}` : ''}`; },
    extras: (id, x) => `Tarefa ${x.apagado ? 'apagada' : 'criada'}: ${x.titulo}`,
    medidas: id => { const [a, b] = id.split('.'), t = P.testes.find(x => x.id === a), c = t?.campos.find(x => x.id === b); return c && `${t.nome}: ${c.rot.toLowerCase()}`; },
    tecnicos: (id, x) => `Teste técnico ${id.toUpperCase()}: ${mudou(x) || { ok: 'respondido', falhou: 'deu errado', andando: 'em teste' }[x.s] || 'a fazer'}`,
    gastos: (id, x) => `${x.apagado ? 'Lançamento apagado' : x.tipo === 'aporte' ? 'Aporte' : 'Gasto'}: ${reais(x.valor)}${x.desc ? ', ' + x.desc : ''}`,
    meses: (id, x) => x.apagado ? `Mês ${id} apagado` : `Números do mês ${id}`,
    riscos: id => { const k = P.riscos.find(x => x.id === id); return k && `Risco: ${k.nome}`; },
    horas: id => `Horas de ${rotMes(id)}`,
    diario: (id, x) => {
      if (ehAssunto(x)) return `Assunto ${x.apagado ? 'apagado' : ehData(x.tratado) ? 'tratado' : 'para a reunião'}: ${x.texto}`;
      if (!ehReuniao(x)) return `Decisão ${x.apagado ? 'apagada' : 'anotada'}: ${x.texto}`;
      if (x.apagado) return 'Registro de reunião apagado';
      // Tirar o retrato de uma reunião antiga não é novidade para ninguém.
      const k = Object.keys(x.t || {}).filter(c => x.t[c] === x.em);
      return !(k.length === 1 && k[0] === 'visto') && ehData(x.data) && `Reunião registrada: ${dataCurta(x.data)}`;
    },
    config: (id, x) => { const p = P.pessoas.find(q => id === `nome-${q.id}`); if (id === 'reuniao') return ehData(x.v) ? `Próxima reunião: ${dataCurta(x.v)}` : 'Próxima reunião desmarcada';
      return id === 'inicio' ? 'Data de início do plano' : p && `Nome de ${p.nome}: ${x.v || 'sem nome'}`; },
  };
  for (const c of COLECOES) for (const [id, x] of Object.entries(A[c])) { const s = x.em && diz[c](id, x); if (s) r.push({ em: x.em, por: x.por || '', s, volta: x.apagado && [c, id] }); }
  return r.sort((a, b) => a.em < b.em ? 1 : -1).slice(0, n);
}
const listaMudancas = m => m.length
  ? h('ul', { class: 'mudancas' }, m.map(x => h('li', {}, h('span', {}, x.s, x.volta && h('button', { class: 'texto', type: 'button', 'aria-label': `Trazer de volta: ${x.s}`, onclick: () => grava(...x.volta, { apagado: null }) }, 'Trazer de volta')),
    h('small', {}, `${pessoa(x.por)?.curto || 'Sem nome'}, ${dataCurta(isoDe(new Date(x.em)))}`))))
  : h('p', { class: 'vazio' }, 'Nada registrado ainda.');

/* Novidade é o que outra pessoa mudou depois do que este aparelho já mostrou na tela Agora. A conta é pela última mudança vista de
   cada uma, e não pela hora da visita: relógio diferente ou mudança feita sem internet não escapam. Fica no navegador só isso, sem
   nome nem dado do plano. */
const PAUSA = 4 * 36e5;   // sem ver a tela por mais tempo que isso, é uma visita nova
function ultimaDeCada(a) {
  const r = {};
  for (const c of COLECOES) for (const x of Object.values(a[c])) { const p = x.por || ''; if (x.em > (r[p] || '')) r[p] = x.em; }
  return r;
}
function visita(g, visto, agora) {
  if (!Number.isFinite(g?.em) || typeof g.visto !== 'object' || typeof g.desde !== 'object') return { em: agora, visto, desde: visto };   // primeira vez neste aparelho
  const nova = agora - g.em > PAUSA, junto = { ...g.visto };
  for (const [p, em] of Object.entries(visto)) if (em > (junto[p] || '')) junto[p] = em;
  return { em: agora, visto: junto, desde: nova ? g.visto : g.desde, quando: nova ? g.em : g.quando };
}
const chaveVisita = p => `painel.visita:${p}`;
function novidades() {
  if (!eu) return { lista: [] };
  let g = null; try { g = JSON.parse(guarda.ler(chaveVisita(eu), true)); } catch { /* estragado: vale como primeira vez */ }
  g = visita(g, ultimaDeCada(A), Date.now());
  if (!document.hidden) guarda.por(chaveVisita(eu), JSON.stringify(g), true);
  return { quando: g.quando, lista: g.quando ? mudancas().filter(x => x.por !== eu && x.em > (g.desde?.[x.por] || '')) : [] };
}
function diaDa(ms) { const d = new Date(ms), s = isoDe(d); return s === hoje() ? `hoje às ${d.getHours()}h` : s === maisDias(hoje(), -1) ? 'ontem' : `em ${dataCurta(s)}`; }

function posicaoDinheiro(cal) {
  const s = serie(), u = s.at(-1), abriu = tarefa(P.dinheiro.baixaSe)?.s === 'feito';
  // Antes do primeiro mês, só a etapa que já passou entra pelo previsto; nas outras, o que não foi pago não se perde.
  const partes = antes().map(e => u || cal[e.id].estado === 'passou' ? custoDe(e) : { total: gastoDe(e.id) }), falta = partes.filter(x => x.falta);
  if (u) return { perda: u.perda, rot: `Perda se encerrar no mês ${u.mes}`, falta };
  return { perda: partes.reduce((a, x) => a + x.total, 0) + (abriu ? P.dinheiro.baixa : 0), rot: abriu ? 'Perda se parar hoje, com o encerramento da empresa' : 'Perda se parar hoje', falta, hoje: true };
}
function medidorTeto(cal) {
  const d = posicaoDinheiro(cal), T = P.dinheiro.teto; let ac = 0;
  return h('div', { class: 'teto' },
    h('p', { class: 'grande' }, reais(d.perda), h('small', {}, d.rot)),
    h('div', { class: 'escala' }, h('i', { class: d.perda >= T ? 'estourou' : '', est: { width: `${Math.max(0, Math.min(100, d.perda / T * 100))}%` } }),
      antes().filter(e => e.caixa).map(e => { ac += e.caixa; return h('b', { est: { left: `${ac / T * 100}%` }, title: `Previsto até ${e.nome}: ${reais(ac)}` }); })),
    h('p', { class: 'legenda' }, h('span', {}, d.falta.length ? `Sem lançamento, contado pelo previsto: ${d.falta.map(x => `${x.nome} (${plural(x.falta, 'item', 'itens')})`).join(', ')}.`
      : `${d.hoje ? 'Conta só o que foi lançado. ' : ''}Cada traço marca o previsto ao fim de uma etapa.`), h('span', {}, `Teto: ${reais(T)}`)));
}

/* ---------------------------------------------------------------- reunião */
// A reunião é um item do diário com identificador pela data: dois sócios que registram a mesma juntam num só.
const ehReuniao = x => x?.reuniao === true;
// O assunto que um sócio propõe para a reunião também é um item do diário. Fica na pauta até ser tratado; tratado, aparece
// na pauta desse dia e segue no Diário.
const ehAssunto = x => x?.assunto === true && !ehReuniao(x);
const assuntos = () => vivos('diario').filter(ehAssunto).sort((a, b) => { const p = x => ehData(x.data) ? x.data : ''; return p(a) < p(b) ? -1 : p(a) > p(b) ? 1 : a.id < b.id ? -1 : 1; });
const umAssunto = id => assuntos().find(x => x.id === id) || null;
// A tarefa criada a partir de um assunto; apagada, o assunto volta a oferecer a criação.
const tarefaDoAssunto = x => { const t = typeof x?.tarefa === 'string' && x.tarefa ? tarefa(x.tarefa) : null; return t && !t.apagado ? t : null; };
// Próxima reunião marcada: vale de hoje em diante. Fica em config, como a data de início.
const proximaReuniao = hojeIso => { const d = A.config.reuniao?.v; return ehData(d) && d >= hojeIso ? d : null; };
const quandoReuniao = (d, hojeIso) => { const n = diasEntre(hojeIso, d); return n === 0 ? 'hoje' : n === 1 ? 'amanhã' : `${dataCurta(d)}, daqui a ${plural(n, 'dia', 'dias')}`; };
// Horas lançadas no trimestre do ano contra o mínimo. Atrás: já terminou ao menos um mês do trimestre e o lançado não chega
// à parte do mínimo que cabe aos meses terminados. Plano que começa depois do primeiro dia do trimestre não cobra nele.
function ritmoHoras(id, hojeIso) {
  const ano = +hojeIso.slice(0, 4), mes = +hojeIso.slice(5, 7), tri = Math.floor((mes - 1) / 3), chaves = [0, 1, 2].map(i => `${ano}-${doisD(tri * 3 + i + 1)}`);
  const meta = P.horas.semana * 13 * P.horas.minimo, feitas = chaves.reduce((s, k) => s + (Number(A.horas[k]?.[id]) || 0), 0), passados = (mes - 1) % 3, ini = A.config.inicio?.v;
  const fim = isoDe(new Date(ano, tri * 3 + 3, 0)), esperado = meta * passados / 3;
  return { feitas, meta, passados, esperado, falta: Math.max(0, meta - feitas), fim, atras: ehData(ini) && ini <= `${chaves[0]}-01` && passados > 0 && feitas < esperado };
}
const decisoes = () => vivos('diario').filter(x => !ehReuniao(x) && !ehAssunto(x));
const reunioes = () => vivos('diario').filter(x => ehReuniao(x) && ehData(x.data)).sort((a, b) => a.data < b.data ? 1 : -1);
// A de hoje não conta, para a pauta não se esvaziar no meio da reunião.
const ultimaReuniao = hojeIso => reunioes().find(x => x.data < hojeIso) || null;
const temValor = v => v != null && v !== '';
const marcaTarefa = t => `t:${t.id}@${t.feitoEm}`;
const marcaMedida = (t, c) => `m:${t.id}.${c.id}=${A.medidas[`${t.id}.${c.id}`]?.v}`;
const marcaTecnico = k => `k:${k.id}=${A.tecnicos[k.id]?.s}`;
const medidos = t => t.campos.filter(c => temValor(A.medidas[`${t.id}.${c.id}`]?.v));
// O que já estava feito. A reunião seguinte compara com isto, e não com relógios: lançamento com data passada ou feito sem
// internet não se perde.
function retrato() {
  return [...todas().filter(t => t.s === 'feito').map(marcaTarefa), ...decisoes().map(x => `d:${x.id}`),
    ...P.testes.flatMap(t => medidos(t).map(c => marcaMedida(t, c))), ...P.tecnicos.filter(k => A.tecnicos[k.id]?.s).map(marcaTecnico), ...vivos('gastos').map(g => `g:${g.id}`)];
}
// O que apareceu desde a reunião `ref`. Sem retrato, vale o dia; sem reunião, os últimos 7 dias.
function desde(ref, hojeIso) {
  const de = ref ? ref.data : maisDias(hojeIso, -7), visto = Array.isArray(ref?.visto) ? new Set(ref.visto) : null;
  const novo = (marca, dia) => visto ? !visto.has(marca) : ehData(dia) && dia >= de;
  const diaDe = (x, k) => { const d = new Date(x?.t?.[k] || x?.em || NaN); return Number.isNaN(d.getTime()) ? null : isoDe(d); };
  return { de,
    tarefas: todas().filter(t => t.s === 'feito' && novo(marcaTarefa(t), t.feitoEm)),
    decisoes: decisoes().filter(x => ehData(x.data) && novo(`d:${x.id}`, x.data)),
    testes: P.testes.filter(t => medidos(t).some(c => novo(marcaMedida(t, c), diaDe(A.medidas[`${t.id}.${c.id}`], 'v')))),
    tecnicos: P.tecnicos.filter(k => ['ok', 'falhou'].includes(A.tecnicos[k.id]?.s) && novo(marcaTecnico(k), diaDe(A.tecnicos[k.id], 's'))),
    gastos: vivos('gastos').filter(g => novo(`g:${g.id}`, g.data)) };
}
const textoReuniao = nota => `Reunião dos sócios.${nota ? ' ' + nota : ''}`;
// Uma aba antiga escreve direto no texto, sem mexer na anotação: a caixa abre com o que ela escreveu, para o Salvar não apagar.
function anotacaoDe(x) {
  const nota = typeof x?.nota === 'string' ? x.nota : '';
  return typeof x?.texto === 'string' && x.texto !== textoReuniao(nota) ? x.texto.replace(/^Reunião dos sócios\./, '').trim() : nota;
}
// O que a caixa da reunião grava; null se a data não serve. `limpar`: reuniões antigas que perdem o retrato, porque só as duas
// últimas o guardam. O retrato é tirado uma vez, no dia da reunião: mudar a anotação depois não o refaz.
function registroReuniao({ data, quem, nota }, hojeIso, existente) {   // existente: o registro que está sendo mudado
  if (!ehData(data) || data > hojeIso) return null;
  // Um registro que teve a data corrigida guarda o identificador do dia antigo: quem vale é o dia. A reunião que já existe
  // nesse dia é a mesma; e o identificador ocupado por reunião de outro dia não se reaproveita.
  const outroDia = i => { const x = A.diario[i]; return !!x && !x.apagado && ehData(x.data) && x.data !== data; };
  let id = existente || reunioes().find(x => x.data === data)?.id || `reuniao-${data}`;
  if (!existente) while (outroDia(id)) id += '-2';
  const ja = A.diario[id], vale = !!ja && !ja.apagado, n = typeof nota === 'string' ? nota.trim() : '';
  const reg = { reuniao: true, data, quem: [...new Set(lista(quem) || [])].filter(ehSocio), nota: n, texto: textoReuniao(n),
    // Registro que nasce aqui diz que não está apagado: outro aparelho pode ter criado e apagado um no mesmo dia, sem este saber.
    ...(!vale && { apagado: false, visto: data === hojeIso ? retrato() : null }) };
  const limpar = [...reunioes().filter(x => x.id !== id), { id, data }].sort((a, b) => a.data < b.data ? 1 : -1).slice(2)
    .map(x => x.id).filter(i => (i === id ? vale && ja : A.diario[i]).visto);
  return { id, reg, limpar };
}
// Os dados das partes da pauta; a tela só desenha. As regras são as mesmas das outras telas, que contam a partir de hoje.
function pauta(cal, hojeIso) {
  const ref = ultimaReuniao(hojeIso), novo = desde(ref, hojeIso), ts = todas(), e = etapa(cal.atual), meses = e.tipo === 'meses';
  const veredito = t => semMedida(t, cal) ? 'venceu' : julga(t).estado;
  const decisao = x => ({ id: x.id, texto: x.texto, data: x.data, quem: lista(x.quem) || [] });

  const feito = {
    tarefas: novo.tarefas.map(t => ({ id: t.id, titulo: t.titulo, dono: t.dono, decide: !!t.decide, data: ehData(t.feitoEm) ? t.feitoEm : null })),
    decisoes: novo.decisoes.map(decisao),
    testes: novo.testes.map(t => ({ id: t.id, nome: t.nome, estado: veredito(t) })),
    tecnicos: novo.tecnicos.map(k => ({ id: k.id, cod: k.cod, nome: k.nome, s: A.tecnicos[k.id].s })) };

  const presas = ts.filter(t => !fechada(t) && (atrasada(t, cal) || t.s === 'parado')).sort((a, b) => ordem(a, cal) < ordem(b, cal) ? -1 : 1);
  const grupo = (dono, meus) => ({ dono, tarefas: meus.map(t => { const data = prazo(t, cal).data, parada = t.s === 'parado';
    return { id: t.id, titulo: t.titulo, data, dias: atrasada(t, cal) ? diasEntre(data, hojeIso) : 0, parada, nota: parada && t.nota ? String(t.nota) : '', espera: presaPor(t)?.titulo || '' }; }) });
  // dono: null = sem responsável; 'todos' = decisão de etapa.
  const atraso = { semData: !A.config.inicio?.v, grupos: [grupo(null, presas.filter(t => !t.decide && !t.dono)), ...P.pessoas.filter(p => p.socio).map(p => grupo(p.id, presas.filter(t => t.dono === p.id))),
    grupo('todos', presas.filter(t => t.decide))].filter(g => g.tarefas.length) };

  const d = e.decisao && tarefa(e.decisao), w = espera(cal), regras = avaliaRegras(), itens = condicoes(e.id, cal);
  const regra = g => ({ id: g.id, nome: g.nome, condicao: g.condicao, efeito: g.efeito, ...regras[g.id] });
  const condicao = { et: e.id, meses, itens: itens.map(x => ({ nome: x.nome, estado: x.estado, diz: dizCond(x) })), prazo: d && !fechada(d) ? prazo(d, cal).data : null,
    espera: w ? { nome: P.espera.nome, curto: w.curto, texto: w.texto, estado: w.estado } : null, regras: meses ? P.regras.map(regra) : [] };

  const decidir = {
    decisao: !meses && d && !fechada(d) && cal[e.id].estado === 'atual' ? { id: d.id, titulo: d.titulo, data: prazo(d, cal).data, abertas: itens.filter(x => x.estado !== 'segue').length } : null,
    testes: P.testes.filter(t => t.et === e.id).map(t => { const estado = veredito(t); return ['para', 'cinza', 'venceu'].includes(estado) && { id: t.id, nome: t.nome, estado, texto: estado === 'venceu' ? textoVenceu(cal[t.et].fim) : t.saida[estado] }; }).filter(Boolean),
    tecnicos: P.tecnicos.filter(k => A.tecnicos[k.id]?.s === 'falhou').map(k => ({ id: k.id, cod: k.cod, nome: k.nome, texto: k.senao })),
    regras: P.regras.filter(g => ['disparou', 'liberou'].includes(regras[g.id].estado)).map(regra),
    riscos: P.riscos.filter(r => ['atencao', 'disparou'].includes(A.riscos[r.id]?.s)).map(r => ({ id: r.id, nome: r.nome, estado: A.riscos[r.id].s, regra: r.regra })),
    semConferir: P.riscos.filter(semConferir).length, semDono: semDono(ts, e.id).length };

  const pos = posicaoDinheiro(cal), gs = vivos('gastos'), gastos = novo.gastos.filter(g => g.tipo !== 'aporte');
  const dinheiro = { rot: pos.rot, perda: pos.perda, teto: P.dinheiro.teto, falta: pos.falta, total: soma(gastos), n: gastos.length, semPagador: gs.filter(semPagador).length, semRecibo: gs.filter(semRecibo).length,
    bolso: P.pessoas.filter(p => p.socio).map(p => ({ id: p.id, valor: doBolso(gs, p.id) })).filter(x => x.valor > 0) };

  const texto = v => typeof v === 'string' ? v : '';
  const propostos = assuntos().filter(y => !ehData(y.tratado) || y.tratado === hojeIso)
    .map(y => ({ id: y.id, texto: texto(y.texto), de: texto(y.de), data: ehData(y.data) ? y.data : null, tratado: y.tratado === hojeIso, nota: texto(y.nota), tarefa: tarefaDoAssunto(y)?.titulo || '' }));
  return { hoje: hojeIso, ref, de: novo.de, feito, atraso, condicao, decidir, dinheiro, assuntos: propostos, proxima: proximaReuniao(hojeIso), hojeDecisoes: decisoes().filter(x => x.data === hojeIso).map(decisao),
    // A reunião de hoje é a que tem a data de hoje. Sem data legível, vale o identificador do dia.
    registro: reunioes().find(x => x.data === hojeIso) || vivos('diario').find(x => x.id === `reuniao-${hojeIso}` && ehReuniao(x) && !ehData(x.data)) || null };
}

/* ---------------------------------------------------------------- telas */
const TELAS = [['agora', 'Agora'], ['etapas', 'Etapas'], ['testes', 'Testes'], ['dinheiro', 'Dinheiro'], ['operacao', 'Operação'], ['riscos', 'Riscos'], ['socios', 'Sócios'], ['diario', 'Diário']];
const rotMes = s => { const [a, m] = s.split('-'); return `${MESES[m - 1]} ${a}`; };

// Quem vigia: a escolha feita na tela Riscos ou, depois da tarefa de nomear, a sugestão que ficou.
const vigiaDe = r => A.riscos[r.id]?.vigia || (tarefa(P.vigias)?.s === 'feito' ? r.sugere : '');
const semConferir = r => { const v = A.riscos[r.id]?.visto; return !ehData(v) || diasEntre(v, hoje()) > 30; };
function lembraRiscos(rs) {
  const datas = rs.map(r => A.riscos[r.id]?.visto || '').sort();
  return h('li', { class: 'tarefa lembra' }, h('span', { class: 'quantos', 'aria-hidden': 'true' }, rs.length),
    h('div', { class: 'corpo' }, h('button', { class: 'nome', type: 'button', id: 'abre-riscos', onclick: () => vai('riscos', `#risco-${rs[0].id}`) }, rs.length === 1 ? `Conferir o risco que você vigia: ${rs[0].nome}` : `Conferir ${rs.length} riscos que você vigia`),
      h('p', { class: 'meta' }, h('span', {}, 'Cada risco pede uma conferência por mês'))),
    h('p', { class: 'prazo' }, datas[0] ? `último em ${dataCurta(datas[0])}` : 'sem conferência'));
}
const avisoEspera = w => h('button', { class: `espera ${w.estado}`, type: 'button', id: 't-espera', onclick: () => abreTarefa(P.espera.ate) },
  h('strong', {}, `${P.espera.nome}: ${w.curto.toLowerCase()}`), h('span', {}, w.texto),
  h('span', { class: 'semanas', 'aria-hidden': 'true' }, Array.from({ length: P.espera.semanas }, (_, i) => h('i', { class: i < w.n ? 'foi' : '' }))));
const estreito = () => innerWidth <= 900;   // a mesma largura em que o estilo passa a uma coluna

function telaAgora(cal) {
  const e = etapa(cal.atual), c = cal[e.id], ts = todas(), so = !!eu && filtro.meu, w = espera(cal);
  const daVez = ts.filter(t => !fechada(t) && !t.decide && (t.et === e.id || atrasada(t, cal)));
  // Nas minhas, a ordem é: atrasadas, liberadas (a tarefa que esperavam foi concluída), paradas e o resto. Na de todos, só o prazo.
  const vez = t => !so || atrasada(t, cal) ? 0 : liberadaPor(t) ? 1 : t.s === 'parado' ? 2 : 3, porVez = (a, b) => vez(a) - vez(b) || (ordem(a, cal) < ordem(b, cal) ? -1 : 1);
  // Três grupos: as que eu puxo; as sem responsável em que participo (ou que não têm sócio); e as que outro puxa comigo junto.
  const fila = daVez.filter(t => !so || t.dono === eu).sort(porVez);
  const soltas = so ? daVez.filter(t => !t.dono && (t.quem.includes(eu) || !t.quem.some(ehSocio))).sort(porVez) : [];
  const junto = so ? daVez.filter(t => t.dono && t.dono !== eu && t.quem.includes(eu)).sort(porVez) : [], juntoTarde = junto.filter(t => atrasada(t, cal)).length;
  const faltam = semDono(ts, e.id).length, poucas = estreito() ? 3 : 5, livres = so ? fila.filter(t => liberadaPor(t)).length : 0;
  const prox = proximaReuniao(hoje()), ritmo = ehSocio(eu) ? ritmoHoras(eu, hoje()) : null;
  // Os avisos da lista ficam num bloco só, uma linha cada: o que foi liberado, o que falta dividir e as horas.
  const avisos = [
    livres > 0 && h('div', { class: 'aviso-linha livre', id: 'aviso-livre' }, h('p', {}, `${plural(livres, 'tarefa sua foi liberada', 'tarefas suas foram liberadas')}: a tarefa que ${livres === 1 ? 'ela esperava' : 'elas esperavam'} foi concluída.`)),
    faltam > 0 && h('div', { class: 'aviso-linha falta-dono' }, h('p', {}, `Falta definir o responsável de ${plural(faltam, 'tarefa', 'tarefas')} desta etapa.`),
      comAjuda(h('button', { type: 'button', id: 't-resp-agora', onclick: () => abreResponsaveis(e.id, 't-resp-agora', '#h-lista') }, 'Escolher responsáveis'), 'b-resp-agora', 'b-resp')),
    ritmo?.atras && h('div', { class: 'aviso-linha', id: 'aviso-horas' }, h('p', {}, `Pelo que foi lançado, suas horas no trimestre são ${num(ritmo.feitas)} de ${num(ritmo.meta)} h. Faltam ${num(ritmo.falta)} h até ${dataCurta(ritmo.fim)}.`),
      h('button', { type: 'button', id: 't-horas-agora', onclick: () => abreHoras(hoje().slice(0, 7)) }, 'Lançar horas do mês')),
  ].filter(Boolean);
  // Cada "ver mais" abre a lista aqui mesmo: em Etapas entrariam outras etapas, e o número do botão não bateria com o da lista.
  // Ao recolher, a tela vai até o botão: as linhas que somem ficavam acima dele, e ele sairia da vista.
  const verMais = (id, chave, fechado) => h('button', { class: 'texto', type: 'button', id, 'aria-expanded': String(abertos.has(chave)), onclick: () => { if (!abertos.delete(chave)) abertos.add(chave); else destino = `#${id}`; desenha(); } }, abertos.has(chave) ? 'Mostrar menos' : fechado);
  const ateOnde = (l, chave, n) => abertos.has(chave) ? l : l.slice(0, n), linhas = l => h('ul', { class: 'tarefas' }, l.map(t => linhaTarefa(t, cal, true)));
  const tarde = ts.filter(t => atrasada(t, cal)), minhas = eu ? tarde.filter(t => t.dono === eu).length : 0, vigio = so ? P.riscos.filter(r => vigiaDe(r) === eu && semConferir(r)) : [];
  const novo = novidades(), cabe = estreito() ? 5 : 9, caminho = !estreito() || abertos.has('caminho');
  const cond = condicoes(e.id, cal), ok = cond.filter(x => x.estado === 'segue').length;
  const sem = c.ini && Math.floor(diasEntre(c.ini, hoje()) / 7) + 1;
  let titulo = e.nome, frase;
  if (c.estado === 'parou') { titulo = `Parou em ${e.nome}`; frase = 'A decisão registrada foi parar. O histórico fica no Diário.'; }
  else if (!c.ini) frase = 'Falta a data de início. Com ela, o painel calcula o prazo de cada tarefa.';
  else if (diasEntre(hoje(), c.ini) > 0) frase = `Começa em ${dataCurta(c.ini)}, daqui a ${plural(diasEntre(hoje(), c.ini), 'dia', 'dias')}.`;
  else if (e.tipo === 'meses') { titulo = `Mês ${cal.mes} de operação`; frase = e.objetivo; }
  else if (!e.dur) frase = 'Falta registrar a decisão.';
  else { titulo = `${e.nome}, semana ${sem} de ${e.dur}`; frase = sem > e.dur ? w?.estado === 'reenvia' ? `O prazo da etapa passou em ${dataCurta(c.fim)}; a decisão pode esperar a resposta até ${dataCurta(w.fim)}.` : `O prazo da decisão passou em ${dataCurta(c.fim)}.` : `Decisão até ${dataCurta(c.fim)}${cond.length ? `: ${plural(cond.length - ok, 'condição em aberto', 'condições em aberto')}` : ''}.`; }
  return [
    h('section', { class: 'faixa heroi' }, h('div', { class: 'miolo' },
      h('div', { class: 'abertura' }, h('div', {}, h('h1', {}, titulo), h('p', {}, frase), prox && h('p', { id: 'prox-reuniao' }, `Próxima reunião: ${quandoReuniao(prox, hoje())}.`), w && avisoEspera(w), h('span', { class: 'par' }, botaoPauta('t-pauta', 'texto'), botaoAssunto('t-assunto', 'texto'))),
        !A.config.inicio?.v ? comAjuda(h('button', { class: 'cheio', type: 'button', id: 't-inicio', onclick: abreInicio }, 'Definir a data de início'), 'b-inicio-agora', 'b-inicio')
          : tarde.length ? h('button', { class: 'alerta', type: 'button', onclick: () => { filtro.sit = 'atrasadas'; filtro.texto = filtro.quem = ''; vai('etapas'); } }, `${plural(tarde.length, 'tarefa atrasada', 'tarefas atrasadas')}${!minhas ? '' : minhas === tarde.length ? ' com você' : `, ${minhas} com você`}`) : null, imagem('mascote')),
      trilho(cal, caminho), (caminho || cal.lancado) && [cabeca('h2', 'Depois do lançamento', 's-meses'), trilhoMeses(cal)],
      estreito() && h('button', { class: 'texto', type: 'button', id: 't-caminho', 'aria-expanded': String(caminho), onclick: () => { if (!abertos.delete('caminho')) abertos.add('caminho'); desenha(); } }, caminho ? 'Mostrar só a etapa atual' : 'Ver todas as etapas'))),
    h('div', { class: 'miolo colunas' },
      h('section', { class: 'larga' },
        h('div', { class: 'titulo' }, so ? cabeca('h2', 'Com você', 's-comvoce', { id: 'h-lista', tabindex: '-1' }) : cabeca('h2', 'Próximas tarefas', 's-proximas', { id: 'h-lista', tabindex: '-1' }),
          h('div', { class: 'troca', role: 'group', 'aria-label': 'Tarefas de quem' }, [[true, 'Minhas'], [false, 'De todos']].map(([v, r]) =>
            h('button', { type: 'button', id: `t-meu-${v}`, 'aria-pressed': String(so === v), onclick: () => { if (so !== v) for (const k of ['fila', 'soltas', 'junto']) abertos.delete(`mais-${k}`); filtro.meu = v; if (v && !eu) abreQuem(); else desenha(); } }, r)))),
        avisos.length > 0 && h('div', { class: 'avisos', id: 'avisos', role: 'group', 'aria-label': 'Avisos' }, avisos),
        vigio.length || fila.length ? h('ul', { class: 'tarefas' }, vigio.length > 0 && lembraRiscos(vigio), ateOnde(fila, 'mais-fila', cabe).map(t => linhaTarefa(t, cal, true)))
          : !soltas.length && h('p', { class: 'vazio' }, so ? 'Nada aberto com você nesta etapa.' : 'Nenhuma tarefa aberta nesta etapa. Falta registrar a decisão.'),
        fila.length > cabe && verMais('t-ver', 'mais-fila', so ? `Ver as ${fila.length} tarefas com você` : `Ver as ${fila.length} tarefas abertas`),
        soltas.length > 0 && [cabeca('h3', 'Sem responsável, e você participa', 's-semdono'), linhas(ateOnde(soltas, 'mais-soltas', poucas)),
          soltas.length > poucas && verMais('t-ver-sem', 'mais-soltas', `Ver as ${soltas.length} sem responsável`)],
        junto.length > 0 && [abertos.has('mais-junto') && [cabeca('h3', 'Outra pessoa puxa, e você participa', 's-junto'), linhas(junto)],
          verMais('t-ver-junto', 'mais-junto', `Você também participa de mais ${plural(junto.length, 'tarefa', 'tarefas')}${juntoTarde ? ` (${plural(juntoTarde, 'atrasada', 'atrasadas')})` : ''}`)]),
      h('div', { class: 'lado' },
        novo.lista.length > 0 && h('section', {}, cabeca('h2', `Mudou desde a sua última visita, ${diaDa(novo.quando)}`, 's-novas'), listaMudancas(novo.lista.slice(0, 8)),
          novo.lista.length > 8 && h('button', { class: 'texto', type: 'button', onclick: () => vai('diario') }, `São ${novo.lista.length} mudanças: ver no Diário`)),
        h('section', {}, e.decisao ? cabeca('h2', cond.length ? `Para passar: ${ok} de ${cond.length}` : 'Para passar', 's-passar') : cabeca('h2', 'Regras da operação', 's-regras'),
          e.decisao ? [!cond.length && h('p', {}, tarefa(e.decisao).como), h('ul', { class: 'conds' }, cond.map(x => h('li', { class: x.estado }, h('button', { type: 'button', onclick: x.abre }, x.nome), h('span', {}, dizCond(x))))),
            comAjuda(h('button', { class: 'cheio', type: 'button', id: 't-decisao', onclick: () => abreTarefa(e.decisao) }, 'Registrar a decisão'), 'b-decisao', 'b-decisao')]
            : listaRegras(true)),
        h('section', {}, cabeca('h2', 'Dinheiro dos sócios em risco', 's-risco'), medidorTeto(cal), h('button', { type: 'button', id: 't-gasto', onclick: () => abreGasto() }, 'Lançar gasto ou aporte')),
        !novo.lista.length && h('section', {}, cabeca('h2', 'Últimas mudanças', 's-mudancas'), listaMudancas(mudancas(5))))),
  ];
}

function telaEtapas(cal) {
  // O filtro de pessoa: um id = quem é responsável; "p:id" = quem participa sem ser responsável; "sem" = ainda sem ninguém.
  const q = filtro.quem, daPessoa = t => !q || (q === 'sem' ? !t.decide && !t.dono : q.startsWith('p:') ? t.envolvidos.includes(q.slice(2)) && t.dono !== q.slice(2) : t.dono === q);
  const passa = t => (!filtro.texto || `${t.titulo} ${t.como || ''} ${t.nota || ''}`.toLowerCase().includes(filtro.texto.toLowerCase()))
    && daPessoa(t)
    && ({ todas: true, abertas: !fechada(t), atrasadas: atrasada(t, cal), travas: !!t.trava || !!t.decide, feitas: fechada(t) })[filtro.sit];
  const ts = todas(), usado = filtro.texto || filtro.quem || filtro.sit !== 'abertas';
  const etapas = P.etapas.map(e => {
    const c = cal[e.id], meus = ts.filter(t => t.et === e.id), vis = meus.filter(passa), valem = meus.filter(t => t.s !== 'fora'), feitos = valem.filter(t => t.s === 'feito').length;
    if (usado && !vis.length) return null;
    const grupos = [...new Set(vis.map(t => t.grupo || 'Outras'))];
    const aberta = usado || abertos.has(e.id) || (c.estado === 'atual' && !abertos.has('-' + e.id));
    return h('details', { class: `etapa ${c.estado}`, id: `et-${e.id}`, open: aberta, ontoggle: ev => {
      if (usado) return; if (ev.target.open) { abertos.add(e.id); abertos.delete('-' + e.id); } else { abertos.delete(e.id); abertos.add('-' + e.id); } } },
      h('summary', {}, h('h2', { id: `h-et-${e.id}`, tabindex: '-1' }, e.nome), selo(c.estado, { atual: 'Agora', passou: 'Passou', parou: 'Parou', futura: 'Depois' }[c.estado], `selo-et-${e.id}`, `selo-et-${c.estado}`),
        h('span', {}, e.tipo === 'semanas' && e.dur ? `${e.dur} semanas` : ''), h('span', {}, c.ini ? `${dataCurta(c.ini)} a ${dataCurta(c.fim)}` : ''),
        h('span', { class: 'conta' }, `${feitos} de ${valem.length}`, barra(feitos, valem.length))),
      h('div', { class: 'sobre' }, h('p', {}, e.objetivo), e.aviso && h('p', { class: 'aviso' }, e.aviso),
        h('div', {}, rotulo(h('h3', {}, 'O que faz parar'), `s-para-${e.id}`, 'O que faz parar', 's-para'), h('ul', {}, e.para.map(x => h('li', {}, x)))),
        e.caixa ? h('div', {}, rotulo(h('h3', {}, 'Caixa'), `s-caixa-${e.id}`, 'Caixa', 's-caixa-etapa'), h('p', {}, `${reais(e.caixa)} previstos, ${reais(gastoDe(e.id))} gastos`)) : null),
      grupos.map(g => h('section', { class: 'grupo' }, h('h3', {}, g), h('ul', { class: 'tarefas' }, vis.filter(t => (t.grupo || 'Outras') === g).map(t => linhaTarefa(t, cal))))),
      !vis.length && h('p', { class: 'vazio' }, 'Tudo concluído nesta etapa.'),
      h('div', { class: 'botoes' }, h('button', { class: 'texto', type: 'button', onclick: () => abreNova(e.id) }, 'Acrescentar uma tarefa'),
        semDono(ts, e.id).length > 0 && comAjuda(h('button', { class: 'texto', type: 'button', id: `t-resp-${e.id}`, onclick: () => abreResponsaveis(e.id, `t-resp-${e.id}`, `#h-et-${e.id}`) }, `Escolher responsáveis (${semDono(ts, e.id).length})`), `b-resp-${e.id}`, 'b-resp')));
  });
  return h('div', { class: 'miolo' }, cabeca('h1', 'Etapas e tarefas', 's-etapas', { id: 'h-etapas', tabindex: '-1' }),
    h('div', { class: 'filtros' },
      campo('Procurar tarefa', h('input', { id: 'f-texto', type: 'search', valor: filtro.texto, oninput: ev => { filtro.texto = ev.target.value; desenha(); } })),
      campo('Pessoa', h('select', { id: 'f-quem', onchange: ev => { filtro.quem = ev.target.value; desenha(); } }, opcoes([['', 'Todos'], ...gente().filter(p => p.socio).map(p => [p.id, `Responsável: ${p.lista}`]),
        ...gente().map(p => [`p:${p.id}`, `Participa: ${p.lista}`]), ['sem', 'Sem responsável']], filtro.quem))),
      campo('Situação', h('select', { id: 'f-sit', onchange: ev => { filtro.sit = ev.target.value; desenha(); } }, opcoes([['abertas', 'Abertas'], ['atrasadas', 'Atrasadas'], ['travas', 'Condições e decisões'], ['feitas', 'Concluídas'], ['todas', 'Todas']], filtro.sit)))),
    etapas.some(Boolean) ? etapas : h('p', { class: 'vazio' }, 'Nenhuma tarefa com esse filtro.'));
}

const SIMNAO = [['', 'Sem resposta'], ['sim', 'Sim'], ['nao', 'Não']];
const mostra = v => v == null ? '' : num(v, Number.isInteger(v) ? 0 : 2);
function entrada(id, c, valor, ao) {
  const { tipo, op: ops } = c, muda = ev => {
    if (trocando) return;
    if (tipo === 'sn' || tipo === 'op') return ao(ev.target.value === '' ? null : tipo === 'op' ? Number(ev.target.value) : ev.target.value);
    const n = lerNumero(ev.target.value);
    const erro = Number.isNaN(n) ? SONUMEROS : limite(c, n);
    if (erro) { ev.target.setCustomValidity(erro); ev.target.reportValidity(); return; }
    ev.target.setCustomValidity(''); delete ev.target.dataset.digitado; ao(n);
  };
  if (tipo === 'sn') return h('select', { id, onchange: muda }, opcoes(SIMNAO, valor));
  if (tipo === 'op') return h('select', { id, onchange: muda }, opcoes(ops, valor));
  return h('span', { class: `num ${tipo}` }, h('input', { id, type: 'text', inputmode: 'decimal', autocomplete: 'off', valor: mostra(valor), onchange: muda, oninput: ev => { ev.target.dataset.digitado = '1'; } }));
}
function telaTestes(cal) {
  const cartao = t => {
    const j = julga(t), v = valoresTeste(t), venceu = semMedida(t, cal);
    return h('section', { class: `teste${t.destaque ? ' destaque' : ''}`, id: `teste-${t.id}` },
      h('header', {}, h('h2', {}, t.nome), venceu ? selo('para', 'Sem medida no prazo', `selo-teste-${t.id}`, 'selo-ver-venceu') : selo(j.estado, VER[j.estado], `selo-teste-${t.id}`, `selo-ver-${j.estado}`)),
      h('p', { class: 'quando' }, t.quando), h('p', {}, t.oque),
      h('div', { class: 'medir' },
        h('div', { class: 'campos' }, t.campos.map(c => campo(c.rot, entrada(`${t.id}-${c.id}`, c, v[c.id], x => grava('medidas', `${t.id}.${c.id}`, { v: x })), c.ajuda))),
        h('div', { class: 'veredito' }, h('ul', {}, j.linhas.map(l => h('li', { class: l.estado }, h('strong', {}, l.nome), h('span', {}, l.msg || l.meta), h('em', {}, VER[l.estado])))),
          venceu && h('p', { class: 'sai para' }, textoVenceu(cal[t.et].fim)),
          j.estado !== 'falta' && h('p', { class: `sai ${j.estado}` }, t.saida[j.estado]))));
  };
  return h('div', { class: 'miolo' }, cabeca('h1', 'Testes e critérios de parada', 's-testes'),
    h('p', { class: 'intro' }, 'Digite o que foi medido; o painel aplica a regra escrita antes. As regras não mudam depois de ver os dados, e teste sem medida no fim do prazo conta como reprovado.'),
    P.testes.map(cartao),
    h('section', { class: 'teste' }, h('header', {}, cabeca('h2', 'Testes técnicos', 's-tecnicos')),
      h('ul', { class: 'tecnicos' }, P.tecnicos.map(t => { const x = A.tecnicos[t.id] || {}; return h('li', { class: x.s || '' }, h('b', {}, t.cod),
        h('div', {}, cabeca('strong', t.nome, `tec-${t.id}`), h('span', {}, `${etapa(t.et).nome}. Se der errado: ${t.senao}.`), x.nota && h('em', {}, x.nota)),
        h('select', { id: `tec-${t.id}`, 'aria-label': `Situação do teste ${t.cod}`, onchange: ev => grava('tecnicos', t.id, { s: ev.target.value }) }, opcoes([['', 'A fazer'], ['andando', 'Em teste'], ['ok', 'Respondido'], ['falhou', 'Deu errado']], x.s)),
        h('button', { class: 'texto', type: 'button', id: `anota-${t.id}`, onclick: () => abreNota(`Teste ${t.cod}`, x.nota, nota => grava('tecnicos', t.id, { nota }, { nota: x.nota })) }, x.nota ? 'Mudar anotação' : 'Anotar')); }))));
}

function telaDinheiro(cal) {
  const g = vivos('gastos').sort((a, b) => a.data < b.data ? 1 : -1), soc = gente().filter(p => p.socio), ap = id => soma(g.filter(x => x.tipo === 'aporte' && x.quem === id));
  const bolso = id => doBolso(g, id), acertar = soc.filter(p => bolso(p.id) > 0);
  const quemPagou = x => x.tipo === 'aporte' ? '' : x.quem === EMPRESA ? 'pago pela empresa' : x.quem ? `pago por ${pessoa(x.quem)?.curto}` : semPagador(x) ? 'falta dizer quem pagou' : '';
  let ac = 0, acr = 0;
  const totAp = soc.reduce((s, p) => s + ap(p.id), 0);
  return h('div', { class: 'miolo' }, h('div', { class: 'titulo' }, h('h1', {}, 'Dinheiro'), h('button', { class: 'cheio', type: 'button', onclick: () => abreGasto() }, 'Lançar gasto ou aporte')),
    h('section', { class: 'bloco' }, cabeca('h2', 'Quanto os sócios perdem se parar', 's-risco'), medidorTeto(cal)),
    h('section', { class: 'bloco' }, cabeca('h2', 'Previsto e gasto por etapa', 's-previsto'),
      h('div', { class: 'rolo' }, h('table', {}, h('thead', {}, h('tr', {}, ['Item', 'Previsto', 'Gasto', 'Diferença'].map(x => h('th', {}, x)))),
        antes().map(e => { const itens = P.custos.filter(c => c.et === e.id), meus = gastosDe(e.id), prev = soma(itens), fora = meus.filter(x => !itens.some(c => c.id === x.item)), tem = l => l.length ? soma(l) : null;
          ac += prev; acr += soma(meus);
          const lin = (n, p, r, cl) => h('tr', { class: cl }, h('th', { scope: 'row' }, n), h('td', {}, p == null ? '' : reais(p)), h('td', {}, r == null ? '' : reais(r)), h('td', { class: p != null && r > p ? 'acima' : '' }, r != null && p != null ? reais(r - p) : ''));
          return h('tbody', {}, lin(e.nome, prev, tem(meus), 'etapa'), itens.map(c => lin(c.nome, c.valor, tem(meus.filter(x => x.item === c.id)))), fora.length ? lin('Fora do previsto', null, soma(fora)) : null, lin('Acumulado até aqui', ac, acr && (meus.length || cal[e.id].estado !== 'futura') ? acr : null, 'soma')); })))),
    h('section', { class: 'bloco' }, cabeca('h2', 'Aportes dos sócios', 's-aportes'),
      h('p', {}, `O plano pede ${reais(P.dinheiro.aporte)} em dinheiro, em partes iguais e por chamada. Já entraram ${reais(totAp)}.`),
      h('ul', { class: 'aportes' }, soc.map(p => h('li', {}, h('span', {}, p.nome), barra(ap(p.id), P.dinheiro.aporte / soc.length), h('b', {}, reais(ap(p.id)))))),
      acertar.length > 0 && h('div', { class: 'acerto' }, cabeca('h3', 'Pago do próprio bolso, a acertar', 's-acerto'), h('ul', {}, acertar.map(p => h('li', {}, h('span', {}, p.nome), h('b', {}, reais(bolso(p.id)))))))),
    h('section', { class: 'bloco' }, cabeca('h2', 'Lançamentos', 's-lancamentos'), g.length
      ? h('ul', { class: 'lanc' }, g.map(x => h('li', {}, h('span', {}, dataCurta(x.data)), h('span', {}, x.tipo === 'aporte' ? `Aporte de ${pessoa(x.quem)?.nome}` : `${P.custos.find(c => c.id === x.item)?.nome || 'Fora do previsto'}, ${etapa(x.et)?.nome}`, h('small', {}, [x.desc, quemPagou(x)].filter(Boolean).join(' · ')),
          h('small', {}, /^https:\/\//.test(x.recibo || '') ? h('a', { href: x.recibo, target: '_blank', rel: 'noopener noreferrer' }, 'recibo') : semRecibo(x) && h('span', { class: 'falta' }, 'sem recibo'))), h('b', {}, reais(x.valor)), h('button', { class: 'texto', type: 'button', onclick: () => abreGasto(x) }, 'Mudar'))))
      : h('p', { class: 'vazio' }, 'Nenhum lançamento. Comece pelo primeiro gasto da etapa atual.')));
}

function grafico(rot, chave, series, fmt) {
  const caixa = h('figure', { class: 'grafico' }, h('figcaption', {}, cabeca('span', rot, chave)));
  requestAnimationFrame(() => {
    const L = Math.max(280, caixa.clientWidth), T = 260, m = { e: 58, d: 92, c: 12, b: 28 }, n = Math.max(...series.map(s => s.v.length ? s.v.at(-1)[0] : 1), 12);
    const ys = series.flatMap(s => s.v.map(p => p[1])).concat(0), lo = Math.min(...ys), hi = Math.max(...ys) || 1, x = i => m.e + (L - m.e - m.d) * (i - 1) / (n - 1), y = v => m.c + (T - m.c - m.b) * (1 - (v - lo) / (hi - lo));
    const passo = 10 ** Math.floor(Math.log10((hi - lo) / 3)), k = [1, 2, 5, 10].find(q => (hi - lo) / (passo * q) <= 5) * passo, s = h('svg:svg', { width: L, height: T, role: 'img', 'aria-label': rot });
    for (let v = Math.ceil(lo / k) * k; v <= hi + 1e-9; v += k) s.append(h('svg:line', { x1: m.e, x2: L - m.d, y1: y(v), y2: y(v), class: Math.abs(v) < 1e-9 ? 'zero' : 'grade' }), h('svg:text', { x: m.e - 8, y: y(v) + 4, 'text-anchor': 'end' }, fmt(v)));
    for (let i = 6; i <= n; i += L < 520 ? 12 : 6) s.append(h('svg:text', { x: x(i), y: T - 8, 'text-anchor': 'middle' }, `mês ${i}`));
    const fins = [];
    for (const q of series.filter(z => z.v.length)) {
      s.append(h('svg:path', { d: q.v.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join(''), class: `linha ${q.c}` }));
      const [a, b] = q.v.at(-1); s.append(h('svg:circle', { cx: x(a), cy: y(b), r: q.c === 'real' ? 5 : 3, class: q.c })); fins.push({ q, x: x(a), y: y(b) - (q.c === 'real' && a < n ? 18 : 0), fim: q.c === 'real' && a > 3 && a < n });
    }
    fins.sort((a, b) => a.y - b.y); fins.forEach((f, i) => { if (i && Math.abs(f.x - fins[i - 1].x) < 80) f.y = Math.max(f.y, fins[i - 1].y + 15); });
    for (const f of fins) s.append(h('svg:text', { x: f.fim ? f.x + 4 : f.x + 9, y: f.y + 4, 'text-anchor': f.fim ? 'end' : 'start', class: `rot ${f.q.c}` }, f.q.n));
    caixa.append(s);
  });
  return caixa;
}
const ESTREGRA = { espera: 'Em espera', ok: 'Sem disparo', disparou: 'Disparou', liberou: 'Liberado' };
function listaRegras(curta) {
  const e = avaliaRegras();
  return h('ul', { class: `regras${curta ? ' curta' : ''}` }, P.regras.map(g => h('li', { class: e[g.id].estado }, h('div', {}, h('strong', {}, g.nome), !curta && h('span', {}, `${g.condicao}.`), !curta && h('span', { class: 'efeito' }, g.efeito)),
    h('div', { class: 'est' }, selo(e[g.id].estado, ESTREGRA[e[g.id].estado], `selo-regra-${g.id}`, `selo-regra-${e[g.id].estado}`), h('small', {}, e[g.id].texto)))));
}
function telaOperacao(cal) {
  const s = serie(), R = P.rampa, pares = v => v.map((x, i) => [i + 1, x]), real = k => s.filter(m => m[k] != null).map(m => [m.mes, m[k]]);
  const furo = s.findIndex((m, i) => m.mes !== i + 1) + 1, prox = furo || s.length + 1;
  return h('div', { class: 'miolo' }, h('div', { class: 'titulo' }, h('h1', {}, 'Operação, mês a mês'), h('button', { class: 'cheio', type: 'button', onclick: () => abreMes(prox) }, `Lançar o mês ${prox}`)),
    !cal.lancado && h('p', { class: 'intro' }, 'Começa a valer depois do lançamento comercial. Até lá, os gráficos mostram o que o plano espera.'),
    furo ? h('p', { class: 'aviso' }, `Falta o mês ${furo} na série: o caixa acumulado e os gatilhos podem sair errados.`) : null,
    h('div', { class: 'graficos' },
      grafico('Clientes ativos', 's-ativos', [{ n: 'otimista', c: 'otim', v: pares(R.otim.ativos) }, { n: 'base', c: 'base', v: pares(R.base.ativos) }, { n: 'pessimista', c: 'pess', v: pares(R.pess.ativos) }, { n: 'medido', c: 'real', v: real('ativos') }], v => num(v)),
      grafico('Caixa acumulado da operação', 's-caixa', [{ n: 'otimista', c: 'otim', v: pares(R.otim.caixa) }, { n: 'base', c: 'base', v: pares(R.base.caixa) }, { n: 'pessimista', c: 'pess', v: pares(R.pess.caixa) }, { n: 'medido', c: 'real', v: s.filter(m => m.resultado != null).map(m => [m.mes, m.caixa]) }], v => v ? `${num(v / 1000)} mil` : '0')),
    h('section', { class: 'bloco' }, cabeca('h2', 'Regras que mudam a estrutura ou param o plano', 's-regras'), listaRegras()),
    h('section', { class: 'bloco' }, cabeca('h2', 'Medido contra o plano base', 's-medido'), s.length ? h('div', { class: 'rolo' }, h('table', {}, h('thead', {}, h('tr', {}, ['Mês', 'Novos', 'Ativos', 'Plano', 'Receita', 'Plano', 'Resultado', 'Caixa', 'Perda se encerrar', ''].map(x => h('th', {}, x)))),
      h('tbody', {}, s.map(m => { const i = m.mes - 1, b = R.base, t = v => v == null ? '' : num(v), r = v => v == null ? '' : reais(v); return h('tr', {}, h('th', { scope: 'row' }, m.mes), h('td', {}, t(m.novos)), h('td', {}, t(m.ativos)), h('td', { class: 'fraco' }, t(b.ativos[i])), h('td', {}, r(m.receita)), h('td', { class: 'fraco' }, r(b.receita[i])), h('td', {}, r(m.resultado)), h('td', {}, r(m.caixa)), h('td', { class: m.perda >= P.dinheiro.teto ? 'acima' : '' }, r(m.perda)), h('td', {}, h('button', { class: 'texto', type: 'button', onclick: () => abreMes(m.mes) }, 'Mudar'))); }))))
      : h('p', { class: 'vazio' }, 'Nenhum mês lançado.')));
}

function telaRiscos() {
  const PR = ['Desconhecida', 'Alta', 'Média'], IM = ['Baixo a médio', 'Médio', 'Alto', 'Muito alto'], ES = [['', 'Sem conferência'], ['calmo', 'Sem sinal'], ['atencao', 'Atenção'], ['disparou', 'Disparou']];
  const abre = r => { const el = $(`#risco-${r.id}`); el.scrollIntoView({ block: 'center' }); el.focus(); }, SINAL = { calmo: '✓', atencao: '!', disparou: '✕' };
  const devendo = P.riscos.filter(semConferir).length;
  return h('div', { class: 'miolo' }, cabeca('h1', 'Riscos', 's-riscos'), h('p', { class: 'intro' }, `Cada risco precisa de um sócio que vigia e de uma conferência por mês. ${devendo ? `${plural(devendo, 'risco está', 'riscos estão')} sem conferência nos últimos 30 dias.` : 'Todos conferidos nos últimos 30 dias.'}`),
    h('div', { class: 'mapa', role: 'group', 'aria-label': 'Riscos por probabilidade e impacto' }, h('span', { class: 'canto' }, 'Probabilidade'), IM.map(i => h('b', {}, i)),
      PR.map((p, a) => [h('b', {}, p), IM.map((i, b) => h('div', { class: `calor c${Math.min(4, b + (a < 2 ? 1 : 0) + 1)}` }, P.riscos.filter(r => r.prob === p && r.impacto === i).map(r => h('button', { type: 'button', class: (A.riscos[r.id] || {}).s || '', title: r.nome, 'aria-label': `Risco ${r.num}: ${r.nome}. ${ES.find(e => e[0] === ((A.riscos[r.id] || {}).s || ''))?.[1]}`, onclick: () => abre(r) }, r.num, SINAL[(A.riscos[r.id] || {}).s] && h('i', { 'aria-hidden': 'true' }, SINAL[A.riscos[r.id].s])))))]),
      h('span', { class: 'pe' }, 'Impacto no caixa')),
    h('p', { class: 'legenda sinais' }, ES.map(([k, nome]) => h('span', { class: k }, h('i', { 'aria-hidden': 'true' }, SINAL[k] || ''), nome))),
    h('ul', { class: 'riscos' }, P.riscos.map(r => { const x = A.riscos[r.id] || {}; return h('li', { class: x.s || '', id: `risco-${r.id}`, tabindex: '-1' },
      h('div', { class: 'cab' }, h('b', {}, r.num), h('h2', {}, r.nome), h('span', {}, `Probabilidade ${r.prob.toLowerCase()}, impacto ${r.impacto.toLowerCase()}`)),
      h('dl', {}, [['Sinal para vigiar', r.sinal], ['Resposta', r.resposta], ['Regra de parada', r.regra]].map(([a, b]) => h('div', {}, h('dt', {}, a), h('dd', {}, b)))),
      x.nota && h('p', { class: 'nota' }, x.nota),
      h('div', { class: 'acoes' },
        campo('Quem vigia', h('select', { id: `vigia-${r.id}`, onchange: ev => grava('riscos', r.id, { vigia: ev.target.value }) }, opcoes([['', `Sugestão: ${pessoa(r.sugere).curto}`], ...gente().filter(p => p.socio).map(p => [p.id, p.lista])], x.vigia)), null, 'vigia'),
        campo('Situação', h('select', { id: `sit-${r.id}`, onchange: ev => grava('riscos', r.id, { s: ev.target.value, visto: hoje() }) }, opcoes(ES, x.s)), null, 'sit'),
        h('button', { type: 'button', id: `visto-${r.id}`, onclick: () => comVolta('riscos', r.id, { visto: hoje(), s: x.s || 'calmo' }, `Conferido hoje: ${r.nome}`) }, 'Conferi hoje'),
        h('button', { class: 'texto', type: 'button', id: `anota-${r.id}`, onclick: () => abreNota(r.nome, x.nota, nota => grava('riscos', r.id, { nota }, { nota: x.nota })) }, x.nota ? 'Mudar anotação' : 'Anotar'),
        h('span', { class: semConferir(r) ? 'tarde' : '' }, x.visto ? `Conferido em ${dataCurta(x.visto)}` : 'Nunca conferido'))); })));
}

// Tarefas abertas até a etapa atual, por responsável; a última linha é a das sem responsável. Decisão de etapa fica fora.
function carga(cal, ts = todas()) {
  const ab = ts.filter(t => !fechada(t) && !t.decide && cal[t.et] && cal[t.et].estado !== 'futura');
  const linha = (id, meus) => ({ id, resp: meus.length, atrasadas: meus.filter(t => atrasada(t, cal)).length, paradas: meus.filter(t => t.s === 'parado').length, esperam: meus.filter(t => presaPor(t)).length,
    participa: id ? ab.filter(t => t.dono !== id && t.envolvidos.includes(id)).length : null });
  return [...P.pessoas.filter(p => p.socio).map(p => linha(p.id, ab.filter(t => t.dono === p.id))), linha(null, ab.filter(t => !t.dono))];
}
function telaSocios(cal) {
  const soc = gente().filter(p => p.socio), ini = A.config.inicio?.v, m = ini && ini <= hoje() ? mesesEntre(ini, hoje()) : null, q = quotas(m), ts = todas();
  const agora = new Date(), tri = Math.floor(agora.getMonth() / 3), chaves = [0, 1, 2].map(i => `${agora.getFullYear()}-${doisD(tri * 3 + i + 1)}`), meta = P.horas.semana * 13 * P.horas.minimo;
  const horas = Object.keys(A.horas).sort().reverse(), D = P.quotas, horasDe = id => ritmoHoras(id, hoje()).feitas;
  return h('div', { class: 'miolo' }, h('div', { class: 'titulo' }, cabeca('h1', 'Sócios', 's-socios'),
      h('div', { class: 'botoes' }, h('button', { type: 'button', onclick: abreNomes }, P.pessoas.some(p => nomeDado(p.id)) ? 'Mudar nomes' : 'Dar nomes'), h('button', { class: 'cheio', type: 'button', onclick: () => abreHoras(hoje().slice(0, 7)) }, 'Lançar horas do mês'))),
    h('div', { class: 'socios' }, soc.map(p => { const f = chaves.reduce((s, k) => s + (A.horas[k]?.[p.id] || 0), 0), ab = ts.filter(t => !fechada(t) && t.et === cal.atual), puxa = ab.filter(t => t.dono === p.id).length, mais = ab.filter(t => t.dono !== p.id && t.envolvidos.includes(p.id)).length;
      // O toque abre a etapa contada, com o filtro da pessoa. Sem nada a contar, a linha é só texto: não há o que abrir.
      const ver = quem => { filtro.quem = quem; filtro.sit = 'abertas'; filtro.texto = ''; abertos.add(cal.atual); abertos.delete(`-${cal.atual}`); vai('etapas', `#h-et-${cal.atual}`); };
      const linha = (n, classe, id, quem, texto) => n ? h('button', { class: classe, type: 'button', id, onclick: () => ver(quem) }, texto) : h('p', { class: classe, id }, texto);
      return h('section', {}, h('h2', {}, p.nome), h('p', {}, p.nome !== p.rotulo && h('strong', {}, p.rotulo), p.papel), h('p', { class: 'grande' }, `${num(f)} h`, h('small', {}, `no trimestre; o mínimo é ${num(meta)} h`)), barra(f, meta, f >= meta ? 'cheia' : ''),
        linha(puxa, 'texto', `socio-resp-${p.id}`, p.id, `Responsável por ${plural(puxa, 'tarefa', 'tarefas')} nesta etapa`),
        linha(mais, 'texto menor', `socio-part-${p.id}`, `p:${p.id}`, `Participa de mais ${mais} nesta etapa`)); })),
    h('section', { class: 'bloco' }, cabeca('h2', 'Carga de cada sócio', 's-carga'), h('div', { class: 'rolo' }, h('table', { class: 'carga' },
      h('thead', {}, h('tr', {}, ['Sócio', 'Responsável', 'Atrasadas', 'Paradas', 'Esperam outra', 'Participa', 'Horas no trimestre'].map(x => h('th', { scope: 'col' }, x)))),
      h('tbody', {}, carga(cal, ts).map(c => h('tr', {}, h('th', { scope: 'row' }, c.id ? pessoa(c.id).curto : 'Sem responsável'),
        [c.resp, c.atrasadas, c.paradas, c.esperam, c.participa].map((v, i) => h('td', { class: i === 1 && v > 0 ? 'tarde' : '' }, v == null ? '' : num(v))),
        h('td', { class: c.id && ritmoHoras(c.id, hoje()).atras ? 'tarde' : '' }, c.id ? `${num(horasDe(c.id))} de ${num(meta)} h` : '')))))),
      h('p', { class: 'vazio' }, 'Tarefas abertas até a etapa atual. Decisão de etapa é de todos e não entra na conta.')),
    h('section', { class: 'bloco' }, cabeca('h2', 'Quotas já firmadas', 's-quotas'), h('p', { class: 'grande' }, `${num(q, q % 1 ? 2 : 0)}%`, h('small', {}, `das quotas de cada sócio${m == null ? '; conta a partir da data de início' : `, no mês ${m} do calendário`}`)),
      h('div', { class: 'escala firma' }, h('i', { est: { width: `${q}%` } }), [D.inicial, D.limite].map(x => h('b', { est: { left: `${x}%` } }))),
      h('ul', { class: 'marcosq' }, [[D.carencia, `${D.inicial}% de uma vez`], [D.carencia + (D.limite - D.inicial) / D.mensal, `${D.limite}%, a ${num(D.mensal, 2)}% por mês`], [D.final, D.finalTexto]].map(([a, b]) => h('li', { class: m >= a ? 'foi' : '' }, h('b', {}, `Mês ${a}`), ` ${b}`, ini && h('small', {}, dataCurta(maisMeses(ini, a)))))), h('p', {}, D.nota)),
    h('section', { class: 'bloco' }, cabeca('h2', 'Horas lançadas', 's-horas'), horas.length ? h('div', { class: 'rolo' }, h('table', {}, h('thead', {}, h('tr', {}, ['Mês', ...soc.map(p => p.curto), ''].map(x => h('th', {}, x)))),
      h('tbody', {}, horas.map(k => h('tr', {}, h('th', { scope: 'row' }, rotMes(k)), soc.map(p => h('td', {}, A.horas[k][p.id] != null ? num(A.horas[k][p.id]) : '')), h('td', {}, h('button', { class: 'texto', type: 'button', onclick: () => abreHoras(k) }, 'Mudar'))))))) : h('p', { class: 'vazio' }, 'Nenhuma hora lançada.')));
}

// A pauta não é uma nona aba: abre por botão, tem só texto na lista (para o papel) e os botões ficam fora dela.
const botaoAssunto = (id, classe) => h('button', { class: classe, type: 'button', id, onclick: () => abreAssunto() }, 'Acrescentar assunto à pauta');
const botaoPauta = (id, classe) => { const n = assuntos().filter(x => !ehData(x.tratado)).length;
  return h('button', { class: classe, type: 'button', id, onclick: () => vai('pauta', '#h-pauta') }, n ? `Pauta da reunião (${plural(n, 'assunto', 'assuntos')})` : 'Pauta da reunião'); };
// Voltar devolve o foco ao botão que abriu a pauta.
function voltaDaPauta() {
  const para = veio || 'diario';
  vai(para, para === 'agora' ? '#t-pauta' : para === 'diario' ? '#t-pauta-diario' : null);
}
const RESPOSTA = { ok: 'Respondido', falhou: 'Deu errado', andando: 'Em teste' };
function telaPauta(cal) {
  const x = pauta(cal, hoje()), f = x.feito, c = x.condicao, d = x.decidir, $$ = x.dinheiro;
  const desdeQuando = x.ref ? 'desde a última reunião' : 'nos últimos 7 dias';
  const parte = (titulo, id, ...corpo) => h('section', { class: 'bloco' }, cabeca('h2', titulo, `s-pauta-${id}`, { id: `h-pauta-${id}`, tabindex: '-1' }), ...corpo);
  const item = (texto, ...mais) => h('li', {}, h('span', {}, texto), mais.filter(Boolean).map(m => h('small', {}, m)));
  const sub = (titulo, itens) => itens.length > 0 && [h('h3', {}, titulo), h('ul', {}, itens)];
  const vazio = texto => h('p', { class: 'vazio' }, texto);
  const veredito = e => e === 'venceu' ? NOMECOND.venceu : VER[e];
  const decisao = y => item(y.texto, y.quem.length > 0 && `Quem decidiu: ${nomes(y.quem)}`, y.data !== x.hoje && dataCurta(y.data));
  const assunto = y => h('li', {}, h('span', {}, y.texto),
    h('small', {}, [pessoa(y.de) ? `Proposto por ${nomes([y.de])}` : 'Proposto', y.data && `em ${dataCurta(y.data)}`].filter(Boolean).join(' ') + (y.tratado ? ' · tratado nesta reunião' : '')),
    y.tratado && y.nota && h('small', {}, `Ficou resolvido: ${y.nota}`), y.tarefa && h('small', {}, `Virou tarefa: ${y.tarefa}`),
    h('span', { class: 'botoes so-tela' }, y.tratado && !y.tarefa && h('button', { type: 'button', id: `cria-${y.id}`, onclick: () => criaDoAssunto(y.id) }, 'Criar tarefa'), !y.tratado && h('button', { type: 'button', id: `trata-${y.id}`, onclick: () => { const z = umAssunto(y.id); if (z) abreTratado(z); } }, 'Marcar como tratado'),
      h('button', { class: 'texto', type: 'button', id: `muda-${y.id}`, onclick: () => { const z = umAssunto(y.id); if (z) abreAssunto(z); } }, 'Mudar')));
  const nada = !f.tarefas.length && !f.decisoes.length && !f.testes.length && !f.tecnicos.length;
  const resolver = d.decisao || d.testes.length || d.tecnicos.length || d.regras.length || d.riscos.length || d.semConferir || d.semDono;
  const data = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return h('div', { class: 'miolo pauta' },
    h('header', {}, cabeca('h1', 'Pauta da reunião', 's-pauta', { id: 'h-pauta', tabindex: '-1' }),
      h('p', {}, data[0].toUpperCase() + data.slice(1)),
      h('p', {}, x.ref ? `Desde a reunião de ${dataCurta(x.ref.data)}.` : x.registro ? 'A reunião de hoje está registrada; a próxima pauta começa dela. Esta mostra os últimos 7 dias.'
        : 'Nenhuma reunião registrada. A pauta mostra os últimos 7 dias.'),
      x.proxima && h('p', { id: 'pauta-proxima' }, `Próxima reunião: ${quandoReuniao(x.proxima, x.hoje)}.`),
      h('p', { class: 'so-tela cuidado' }, 'A folha tem dados do plano: guarde com cuidado e não mande por mensagem.'),
      h('div', { class: 'botoes so-tela' }, h('button', { class: 'cheio', type: 'button', id: 't-imprimir', onclick: () => window.print() }, 'Imprimir'),
        h('button', { type: 'button', id: 't-proxima', onclick: abreProxima }, x.proxima ? 'Mudar a próxima reunião' : 'Marcar a próxima reunião'),
        h('button', { type: 'button', id: 't-voltar', onclick: voltaDaPauta }, 'Voltar'))),
    parte(x.ref ? 'Concluído desde a última reunião' : 'Concluído nos últimos 7 dias', 'feito', nada ? vazio(`Nada concluído ${desdeQuando}.`) : [
      sub('Tarefas', f.tarefas.map(t => item(t.titulo, t.decide ? 'Todos os sócios' : t.dono ? `Responsável: ${nomes([t.dono])}` : 'Sem responsável', t.data && `Feito em ${dataCurta(t.data)}`))),
      sub('Decisões anotadas', f.decisoes.map(decisao)),
      sub('Testes medidos', f.testes.map(t => item(`${t.nome}: ${veredito(t.estado)}`))),
      sub('Testes técnicos', f.tecnicos.map(k => item(`${k.cod} ${k.nome}: ${RESPOSTA[k.s] || k.s}`)))]),
    parte('Atrasado e parado', 'atraso',
      x.atraso.grupos.length ? x.atraso.grupos.map(g => sub(g.dono === null ? 'Sem responsável' : g.dono === 'todos' ? 'Todos os sócios' : nomes([g.dono]), g.tarefas.map(t =>
        item(t.titulo, [t.parada && 'Parada', t.data && `prazo ${dataCurta(t.data)}`, t.dias > 0 && plural(t.dias, 'dia de atraso', 'dias de atraso')].filter(Boolean).join(' · '), t.espera && `Espera: ${t.espera}`, t.nota))))
        : vazio(x.atraso.semData ? 'Sem data de início, as tarefas ainda não têm prazo.' : 'Nenhuma tarefa atrasada ou parada.')),
    parte(c.meses ? 'Regras da operação' : 'Condições da etapa', 'cond',
      c.meses ? h('ul', {}, c.regras.map(g => item(`${g.nome}: ${ESTREGRA[g.estado]}`, g.texto)))
        : c.itens.length ? h('ul', {}, c.itens.map(i => item(`${i.nome}: ${i.diz}`))) : vazio('Esta etapa não tem condições marcadas.'),
      c.prazo && h('p', {}, `Decisão da etapa até ${dataCurta(c.prazo)}.`),
      c.espera && h('p', {}, `${c.espera.nome}: ${c.espera.curto.toLowerCase()}. ${c.espera.texto}`)),
    parte('Para decidir ou cumprir', 'decidir', !resolver ? vazio('Nada a decidir ou cumprir agora.') : h('ul', {},
      d.decisao && item(d.decisao.titulo, [d.decisao.data && `Até ${dataCurta(d.decisao.data)}`, d.decisao.abertas ? plural(d.decisao.abertas, 'condição em aberto', 'condições em aberto') : 'nenhuma condição em aberto'].filter(Boolean).join(' · ')),
      d.testes.map(t => item(`${t.nome}: ${veredito(t.estado)}`, t.texto)),
      d.tecnicos.map(k => item(`${k.cod} ${k.nome}: Deu errado`, `Se der errado: ${k.texto}.`)),
      d.regras.map(g => item(`${g.nome}: ${ESTREGRA[g.estado]}`, g.efeito)),
      d.riscos.map(r => item(`Risco: ${r.nome} (${r.estado === 'atencao' ? 'atenção' : 'disparou'})`, r.regra)),
      d.semConferir > 0 && item(`${plural(d.semConferir, 'risco está', 'riscos estão')} sem conferência nos últimos 30 dias.`),
      d.semDono > 0 && item(`Falta definir o responsável de ${plural(d.semDono, 'tarefa', 'tarefas')} desta etapa.`)),
      d.semDono > 0 && comAjuda(h('button', { class: 'so-tela', type: 'button', id: 't-resp-pauta', onclick: () => abreResponsaveis(c.et, 't-resp-pauta', '#h-pauta-decidir') }, 'Escolher responsáveis'), 'b-resp-pauta', 'b-resp')),
    parte('Dinheiro', 'dinheiro',
      h('p', {}, `${$$.rot}: ${reais($$.perda)}, de um teto de ${reais($$.teto)}.`),
      $$.falta.length > 0 && h('p', {}, `Sem lançamento, contado pelo previsto: ${$$.falta.map(y => `${y.nome} (${plural(y.falta, 'item', 'itens')})`).join(', ')}.`),
      h('p', {}, $$.n ? `${plural($$.n, 'gasto lançado', 'gastos lançados')} ${desdeQuando}, ${reais($$.total)} no total.` : `Nenhum gasto lançado ${desdeQuando}.`),
      $$.semPagador > 0 && h('p', {}, `${plural($$.semPagador, 'lançamento', 'lançamentos')} sem dizer quem pagou.`),
      $$.semRecibo > 0 && h('p', {}, `${plural($$.semRecibo, 'lançamento', 'lançamentos')} sem recibo.`),
      sub('Pago do próprio bolso, a acertar', $$.bolso.map(b => item(`${nomes([b.id])}: ${reais(b.valor)}`)))),
    parte('Assuntos dos sócios', 'assuntos', x.assuntos.length ? h('ul', { class: 'assuntos' }, x.assuntos.map(assunto)) : vazio('Nenhum assunto proposto. Qualquer sócio pode acrescentar um, antes ou durante a reunião.'),
      comAjuda(h('button', { class: 'so-tela', type: 'button', id: 't-assunto-pauta', onclick: () => abreAssunto() }, 'Acrescentar assunto'), 'b-assunto-pauta', 'b-assunto')),
    parte('Decisões desta reunião', 'hoje', x.hojeDecisoes.length ? h('ul', {}, x.hojeDecisoes.map(decisao)) : vazio('Nenhuma decisão anotada hoje.'),
      h('div', { class: 'botoes so-tela' }, h('button', { type: 'button', id: 't-decisao-pauta', onclick: () => abreDecisao() }, 'Anotar uma decisão'),
        comAjuda(h('button', { class: 'cheio', type: 'button', id: 't-reuniao', onclick: () => abreReuniao(x.registro) }, x.registro ? 'Mudar o registro da reunião' : 'Registrar a reunião'), 'b-reuniao', 'b-reuniao'))));
}

function telaDiario() {
  // Decisão com data estragada continua na lista, no fim, para dar para corrigir ou apagar.
  const quando = x => ehData(x.data) ? x.data : '', d = vivos('diario').sort((a, b) => quando(a) < quando(b) ? 1 : -1);
  return h('div', { class: 'miolo' }, h('div', { class: 'titulo' }, h('h1', {}, 'Diário'), h('div', { class: 'botoes' }, botaoPauta('t-pauta-diario'), h('button', { class: 'cheio', type: 'button', onclick: () => abreDecisao() }, 'Anotar uma decisão'))),
    h('section', { class: 'bloco' }, cabeca('h2', 'Decisões', 's-decisoes'), d.length ? h('ul', { class: 'decisoes' }, d.map(x => h('li', {}, h('small', {}, ehData(x.data) ? dataCurta(x.data) : 'sem data'), h('div', {}, ehReuniao(x) ? selo('reuniao', 'Reunião', `selo-reu-${x.id}`, 'selo-reuniao') : ehAssunto(x) && selo('reuniao', 'Assunto', `selo-as-${x.id}`, 'selo-assunto'), h('p', {}, x.texto),
      ehReuniao(x) ? h('small', {}, lista(x.quem) ? `presentes: ${nomes(x.quem)}` : 'presença não anotada')
        : ehAssunto(x) ? [h('small', {}, `${pessoa(x.de) ? `proposto por ${nomes([x.de])}` : 'proposto'} · ${ehData(x.tratado) ? `tratado em ${dataCurta(x.tratado)}` : 'na pauta da reunião'}`), ehData(x.tratado) && x.nota && typeof x.nota === 'string' && h('small', {}, `Ficou resolvido: ${x.nota}`), tarefaDoAssunto(x) && h('small', {}, `Virou tarefa: ${tarefaDoAssunto(x).titulo}`)]
        : lista(x.quem) && h('small', {}, nomes(x.quem))), h('button', { class: 'texto', type: 'button', id: `muda-${x.id}`, onclick: () => ehReuniao(x) ? abreReuniao(x) : ehAssunto(x) ? abreAssunto(x) : abreDecisao(x) }, 'Mudar')))) : h('p', { class: 'vazio' }, 'Nenhuma decisão anotada. As decisões de etapa entram aqui sozinhas.')),
    h('section', { class: 'bloco' }, cabeca('h2', 'Mudanças recentes', 's-mudancas'), listaMudancas(mudancas(30))),
    h('section', { class: 'bloco ajustes' }, cabeca('h2', 'Ajustes', 's-ajustes'),
      h('p', {}, comAjuda(h('button', { type: 'button', id: 't-inicio-ajustes', onclick: abreInicio }, 'Data de início'), 'b-inicio', 'b-inicio'), h('button', { type: 'button', onclick: abreQuem }, 'Quem está usando'),
        comAjuda(h('button', { type: 'button', id: 't-exporta', onclick: exporta }, 'Exportar o andamento'), 'b-exporta', 'b-exporta'),
        comAjuda(h('label', { class: 'botao' }, 'Importar um andamento', h('input', { id: 'importa', type: 'file', accept: '.json,application/json', onchange: importa })), 'b-importa', 'b-importa'),
        botaoInstala('t-instala'),
        LOCAL ? comAjuda(h('button', { type: 'button', id: 't-apaga', onclick: apagaTudo }, 'Apagar tudo'), 'b-apaga', 'b-apaga') : h('button', { type: 'button', onclick: sai }, 'Sair')),
      h('p', { class: 'vazio' }, LOCAL ? 'Versão local: o andamento fica só neste navegador. Exporte de vez em quando e importe em outro aparelho; o painel junta os dois e fica com a mudança mais recente de cada campo.'
        : 'O andamento fica no repositório privado. Cada salvamento vira um registro com data e autor.'),
      !LOCAL && h('p', {}, h('a', { id: 't-guia', href: `https://github.com/${conexao.repo}#readme`, target: '_blank', rel: 'noopener noreferrer' }, 'Guia dos sócios (abre o GitHub em outra aba)'))));
}

/* ---------------------------------------------------------------- caixas de diálogo */
const recusa = (el, msg) => { el.setCustomValidity(msg); el.reportValidity(); el.form.addEventListener('input', () => el.setCustomValidity(''), { once: true }); return false; };
const SONUMEROS = 'Use só números, como 1.234,50.';
let origem = null, fechou = 0;   // de onde a caixa foi aberta (o botão e o título da parte em que ele está) e quando a última fechou
function abre(titulo, corpo, salvar, extra, rotulo = 'Salvar', classe = 'cheio') {
  const d = $('#caixa'), de = document.activeElement;
  if (!d.open) {
    if (de?.id && $('#raiz').contains(de)) origem = { id: de.id, perto: de.closest('section')?.querySelector('[id][tabindex="-1"]')?.id };
    else if (Date.now() - fechou > 500) origem = null;   // caixa aberta logo depois de outra herda a origem dela
    d.addEventListener('close', () => { fechou = Date.now(); }, { once: true });
    d.addEventListener('close', () => setTimeout(() => {
      if (d.open || !origem || $('#raiz').contains(document.activeElement)) return;
      (document.getElementById(origem.id) || document.getElementById(origem.perto) || $('main h1'))?.focus({ preventScroll: true });
    }, 150), { once: true });
  }
  d.replaceChildren(h('form', { method: 'dialog', onsubmit: ev => { ev.preventDefault(); if (!salvar || salvar(new FormData(ev.target), ev.target) !== false) d.close(); } },
    h('h2', { id: 'caixa-titulo' }, titulo), corpo,
    h('div', { class: 'pe' }, extra, h('button', { type: 'button', onclick: () => d.close() }, salvar ? 'Cancelar' : 'Fechar'), salvar && h('button', { class: classe, type: 'submit' }, rotulo))));
  if (!d.open) { d.showModal(); $('input, select, textarea', d)?.focus(); }   // no primeiro campo, e não no "?" que vem antes dele
}
const botaoApagar = (col, id, dito) => h('button', { class: 'texto perigo', type: 'button', onclick: () => { $('#caixa').close(); comVolta(col, id, { apagado: true }, dito); } }, 'Apagar');
const marcas = (nome, lista, atual, chave, rot) => h('fieldset', { 'aria-labelledby': `l-${nome}` }, h('legend', {}, rotulo(h('span', { id: `l-${nome}` }, rot), nome, rot, chave)), lista.map(p => h('label', {}, h('input', { type: 'checkbox', name: nome, value: p.id, checked: atual.includes(p.id) }), p.lista)));

// Responsável: um sócio. A linha de quem está escolhido some de "Quem mais participa", sem perder a marca, e volta ao trocar.
function escondeLider() {
  const d = $('#caixa'), lider = $('[name=puxa]', d)?.value;
  for (const c of d.querySelectorAll('input[name=quem]')) c.parentElement.hidden = c.value === lider;
}
const campoLider = (id, valor, semEscolha, nota) => campo('Responsável', h('select', { name: 'puxa', id, onchange: escondeLider },
  opcoes([...(semEscolha ? [['', 'Falta escolher']] : []), ...gente().filter(p => p.socio).map(p => [p.id, p.lista])], valor)), nota);
// Uma etapa de uma vez: as abertas sem responsável, com a sugestão do plano já posta. Só aqui ela vira escolha, ao confirmar.
function abreResponsaveis(et, botao, volta) {
  atualiza();   // uma escolha feita em outro aparelho chega com a caixa aberta, e a confirmação a pula e conta
  const cal = calendario(), linhas = semDono(todas(), et).sort((a, b) => ordem(a, cal) < ordem(b, cal) ? -1 : 1), socios = gente().filter(p => p.socio);
  const abertura = Object.fromEntries(linhas.map(t => [t.id, t.puxa])), leg = 'Responsável de cada tarefa';
  const conta = () => { const n = [...$('#caixa').querySelectorAll('select')].filter(x => x.value).length, b = $('#caixa [type=submit]');
    b.textContent = n ? `Confirmar ${plural(n, 'responsável', 'responsáveis')}` : 'Nada a confirmar'; b.disabled = !n; };
  // O botão que abriu a caixa pode ter sumido com a última linha: o teclado vai então para o título da seção.
  const foca = () => (document.getElementById(botao) || $(volta) || $('main h1'))?.focus();
  abre(`Responsáveis: ${etapa(et).nome}`, [h('p', {}, 'O responsável puxa a tarefa e responde por ela; não decide sozinho.'), h('p', {}, 'Ao confirmar, as sugestões do painel viram escolha de vocês.'),
    h('fieldset', { class: 'resps', 'aria-labelledby': 'l-resp', onchange: conta, onfocusin: ev => { if (ev.target.matches('select')) ev.target.scrollIntoView({ block: 'nearest' }); } },
      h('legend', {}, rotulo(h('span', { id: 'l-resp' }, leg), 'resp', leg)),
      linhas.map(t => h('div', { class: 'linha-resp' }, h('label', { for: `resp-${t.id}` }, t.titulo), h('small', { id: `resp-${t.id}-quem` }, nomes(t.quem)),
        h('select', { id: `resp-${t.id}`, name: t.id, 'aria-describedby': `resp-${t.id}-quem` }, opcoes([['', 'Falta escolher'], ...socios.map(p => [p.id, p.lista])], t.sugere)))))],
  f => {
    if (LOCAL) A = junta(A, leLocal());   // outra aba pode ter mexido com a caixa aberta
    const { gravar, pulou } = aConfirmar(linhas.map(t => ({ id: t.id, puxa: f.get(t.id) })), abertura);
    for (const g of gravar) grava('tarefas', g.id, { puxa: g.puxa }, { puxa: g.antes });
    const dito = [gravar.length && plural(gravar.length, 'responsável confirmado', 'responsáveis confirmados'),
      pulou && `${pulou} já ${pulou === 1 ? 'tinha' : 'tinham'} responsável escolhido por outra pessoa e ${pulou === 1 ? 'ficou como estava' : 'ficaram como estavam'}.`].filter(Boolean).join('. ');
    if (dito) recado(dito, gravar.length && (() => {
      if (LOCAL) A = junta(A, leLocal());
      const ainda = gravar.filter(g => igual(A.tarefas[g.id]?.puxa, g.puxa));
      if (!ainda.length) return recado(gravar.length === 1 ? 'Esta escolha já mudou de novo: nada foi desfeito.' : 'Essas escolhas já mudaram de novo: nada foi desfeito.');
      for (const g of ainda) grava('tarefas', g.id, { puxa: g.antes });
      const k = gravar.length - ainda.length;
      if (k) recado(k === 1 ? '1 já tinha mudado de novo e ficou como estava.' : `${k} já tinham mudado de novo e ficaram como estavam.`);
      setTimeout(foca, 50);
    }));
    setTimeout(() => { if (!gravar.length) desenha(); foca(); });
  });
  // A busca acima redesenha a tela atrás da caixa: ao cancelar, o navegador não acha mais o botão que a abriu.
  $('#caixa').addEventListener('close', () => setTimeout(() => { if (!$('#raiz').contains(document.activeElement)) foca(); }), { once: true });
  conta();
}
function abreTarefa(id) {
  const t = tarefa(id), cal = calendario(), p = prazo(t, cal), e = etapa(t.et), abertas = t.decide ? condicoes(t.et, cal).filter(x => x.estado !== 'segue') : [];
  const apaga = t.extra || A.extras[id] ? botaoApagar('extras', id, `Tarefa apagada: ${t.titulo}`) : null, w = [P.espera?.de, P.espera?.ate].includes(id) && espera(cal);
  const guardado = { puxa: t.puxa, quem: t.quemMudou ? t.quem : null };   // o que a pessoa viu ao abrir
  // A tarefa esperada que saiu da lista (apagada, por exemplo) segue como opção: salvar outra coisa não desfaz a espera.
  const ts = todas(), rol = P.etapas.map(g => [g, ts.filter(o => o.et === g.id && o.id !== id && !o.decide && (o.id === t.espera || (!fechada(o) && !emRoda(id, o.id))))]);
  const fora = t.espera && !rol.some(([, l]) => l.some(o => o.id === t.espera)) ? tarefa(t.espera) || {} : null;
  abre(t.titulo, [
    t.como && h('p', {}, t.como),
    h('p', { class: 'meta' }, h('span', {}, e.nome), t.fonte && h('span', {}, fonteDe(t.fonte)), h('span', {}, p.texto === 'sem prazo' ? p.texto : `prazo ${t.prazoNovo || t.extra || A.extras[id] ? 'de vocês' : t.sug ? 'sugerido' : 'do plano'}: ${p.texto}`)),
    w && h('p', { class: w.estado === 'corre' ? '' : 'aviso' }, h('strong', {}, `${w.curto}. `), w.texto),
    abertas.length ? h('div', { class: 'aviso' }, h('strong', {}, `${plural(abertas.length, 'condição ainda aberta', 'condições ainda abertas')}. A regra escrita manda parar se uma falhar.`), h('ul', {}, abertas.map(x => h('li', {}, `${x.nome}: ${dizCond(x).toLowerCase()}`)))) : null,
    t.decide ? campo('Decisão', h('select', { name: 'res', id: 'd-res' }, opcoes([['', 'Ainda não decidida'], ['segue', 'Segue para a próxima etapa'], ['para', 'Para aqui']], t.s === 'feito' ? t.res : '')))
      : campo('Situação', h('select', { name: 's', id: 'd-s' }, opcoes(SIT, t.s))),
    h('div', { class: 'dupla' }, campo(t.decide ? 'Data da decisão' : 'Concluída em', h('input', { type: 'date', name: 'feitoEm', id: 'd-feito', valor: t.feitoEm || '' }), null, t.decide ? 'd-decisao' : 'd-feito'), campo('Prazo próprio', h('input', { type: 'date', name: 'prazo', id: 'd-prazo', valor: t.prazoNovo || '' }), 'Vazio usa o prazo do painel.')),
    !t.decide && campoLider('d-puxa', t.dono || '', !socioUnico(t.quem), t.sugere && `Sugestão do painel: ${pessoa(t.sugere).curto}.`),
    marcas('quem', gente(), t.quem, t.decide ? 'd-quem-dec' : 'd-quem', t.decide ? 'Quem decide' : 'Quem mais participa'),
    !t.decide && campo('Espera por', h('select', { name: 'espera', id: 'd-espera' }, h('option', { value: '' }, 'Nenhuma tarefa'),
      fora && h('option', { value: t.espera, selected: true }, fora.apagado ? `${fora.titulo} (apagada)` : fora.titulo || 'Tarefa que não existe mais'),
      rol.map(([g, l]) => l.length > 0 && h('optgroup', { label: g.nome }, opcoes(l.map(o => [o.id, o.titulo]), t.espera)))),
      'Se esta só anda depois de outra. O painel avisa quando a outra for concluída.'),
    campo('Anotação', h('textarea', { name: 'nota', id: 'd-nota', rows: 3 }, t.nota || '')),
    campo('Endereço da prova', h('input', { type: 'url', name: 'prova', id: 'd-prova', placeholder: 'https://', pattern: 'https://.*', valor: t.prova || '' }), 'Parecer, resposta, proposta, planilha.'),
  ], f => {
    const quem = f.getAll('quem'), padrao = (P.tarefas.find(x => x.id === id) || A.extras[id]).quem;
    const escolha = escolhaDaTarefa(lista(padrao) || [], guardado, f.get('puxa') || '', quem);
    const x = { nota: f.get('nota').trim(), prova: f.get('prova').trim(), prazo: f.get('prazo') || null, quem: escolha.quem, ...(!t.decide && { puxa: escolha.puxa, espera: f.get('espera') || null }) };
    if (t.decide) { x.res = f.get('res') || null; x.s = x.res ? 'feito' : 'fazer'; } else x.s = f.get('s');
    x.feitoEm = x.s === 'feito' ? f.get('feitoEm') || hoje() : null;
    if (t.decide && x.res && (t.s !== 'feito' || t.res !== x.res)) grava('diario', novoId(), { data: x.feitoEm, quem: quem.length ? quem : t.quem,
      texto: `${e.nome}: ${x.res === 'para' ? 'parar aqui' : 'seguir para a próxima etapa'}${x.res === 'segue' && abertas.length ? `, com ${plural(abertas.length, 'condição aberta', 'condições abertas')}` : ''}.${x.nota ? ' ' + x.nota : ''}` });
    grava('tarefas', id, x, { nota: t.nota, prova: t.prova, prazo: t.prazoNovo, ...guardado, espera: t.espera, s: t.s, res: t.res, feitoEm: t.feitoEm });
  }, apaga);
  escondeLider();
}
function abreNova(et, pre) {   // pre: { titulo, como, pode(), ao(id) }, para a tarefa que nasce de um assunto da reunião
  const meu = gente().some(p => p.socio && p.id === eu) ? eu : '';
  abre(`Nova tarefa em ${etapa(et).nome}`, [campo('Tarefa', h('input', { name: 'titulo', id: 'n-titulo', required: true, maxlength: 160, valor: pre?.titulo || '' })), campo('Como fazer', h('textarea', { name: 'como', id: 'n-como', rows: 3 }, pre?.como || '')),
    campo('Prazo', h('input', { type: 'date', name: 'prazo', id: 'n-prazo' })), campoLider('n-puxa', meu, true), marcas('quem', gente(), [], 'n-quem', 'Quem mais participa')],
  f => {
    if (pre?.pode && !pre.pode()) { recado('Outra pessoa já criou a tarefa deste assunto.'); return; }
    const lead = f.get('puxa'), outros = f.getAll('quem').filter(i => i !== lead), quem = lead ? [...outros, lead] : outros, id = `x-${novoId()}`;
    grava('extras', id, { et, grupo: 'Acrescentadas', titulo: f.get('titulo').trim(), como: f.get('como').trim(), prazo: f.get('prazo') || null, quem });
    const { puxa } = escolhaDaTarefa(quem, {}, lead, quem);
    if (puxa) grava('tarefas', id, { puxa });
    pre?.ao?.(id);
  });
  escondeLider();
}
// Assunto tratado vira tarefa da etapa atual: o título é a primeira linha do assunto, e o resto vai em "Como fazer".
function criaDoAssunto(idAssunto) {
  const x = umAssunto(idAssunto); if (!x || tarefaDoAssunto(x)) return;
  const texto = typeof x.texto === 'string' ? x.texto.trim() : '', linha = texto.split('\n')[0].trim(), titulo = linha.length > 160 ? `${linha.slice(0, 157)}…` : linha, nota = typeof x.nota === 'string' ? x.nota.trim() : '';
  abreNova(calendario().atual, { titulo, como: [titulo !== texto && texto, nota && `Ficou resolvido na reunião: ${nota}`].filter(Boolean).join('\n'),
    pode: () => { const z = umAssunto(idAssunto); return !z || !tarefaDoAssunto(z); },   // a caixa pode ter ficado aberta enquanto outra pessoa criava
    ao: id => { grava('diario', idAssunto, { tarefa: id }); recado('Tarefa criada a partir do assunto.'); } });
}
function abreProxima() {
  const visto = proximaReuniao(hoje()) || null;   // a base é o que a caixa mostrou: salvar sem mexer não passa por cima da data que outra pessoa marcou nesse meio-tempo
  abre('Próxima reunião', campo('Data', h('input', { type: 'date', name: 'v', id: 'pr-data', min: hoje(), max: '9999-12-31', valor: visto || '' }), 'Vazio desmarca.'),
    (f, form) => { const v = f.get('v') || null; if (v && v < hoje()) return recusa(form.elements.v, 'Escolha hoje ou um dia que ainda vem.'); grava('config', 'reuniao', { v }, { v: visto }); });
}
const EMPRESA = 'emp';   // quem pagou, quando não foi um sócio do próprio bolso
function abreGasto(x) {
  const socios = gente().filter(p => p.socio), meu = socios.some(p => p.id === eu) ? eu : '', cal = calendario(), sel = x?.tipo === 'aporte' ? 'aporte' : x ? (P.custos.some(c => c.id === x.item) ? x.item : `fora:${x.et}`) : P.custos.find(c => c.et === cal.atual)?.id;
  const grupos = antes().map(e => h('optgroup', { label: e.nome }, P.custos.filter(c => c.et === e.id).map(c => h('option', { value: c.id, selected: c.id === sel }, c.nome)), h('option', { value: `fora:${e.id}`, selected: sel === `fora:${e.id}` }, 'Fora do previsto')));
  abre(x ? 'Mudar o lançamento' : 'Lançar gasto ou aporte', [
    campo('O que é', h('select', { name: 'item', id: 'g-item', onchange: ev => { const q = $('#g-quem'); if (ev.target.value === 'aporte' && q.value === EMPRESA) q.value = meu; } }, h('option', { value: 'aporte', selected: sel === 'aporte' }, 'Aporte de um sócio'), grupos)),
    h('div', { class: 'dupla' }, campo('Valor em reais', h('input', { name: 'valor', id: 'g-valor', inputmode: 'decimal', required: true, valor: x ? num(x.valor, 2) : '' }), 'Zero, se saiu de graça.'), campo('Data', h('input', { type: 'date', name: 'data', id: 'g-data', required: true, valor: x?.data || hoje() }))),
    // Antes de a empresa existir, quem paga é um sócio; depois, a conta dela.
    campo('Quem pagou', h('select', { name: 'quem', id: 'g-quem' }, opcoes([['', 'Falta dizer'], ...socios.map(p => [p.id, p.lista]), [EMPRESA, 'Conta da empresa']], x ? x.quem : tarefa(P.dinheiro.baixaSe)?.s === 'feito' ? EMPRESA : meu))),
    campo('Descrição', h('input', { name: 'desc', id: 'g-desc', maxlength: 160, valor: x?.desc || '' })),
    campo('Endereço do recibo', h('input', { type: 'url', name: 'recibo', id: 'g-recibo', placeholder: 'https://', pattern: 'https://.*', valor: x?.recibo || '' }), 'Nota ou comprovante, num lugar que os quatro abrem.')],
  (f, form) => {
    const v = lerNumero(f.get('valor')), i = f.get('item');
    if (!(v > 0 || (v === 0 && i !== 'aporte'))) return recusa(form.elements.valor, 'Digite um valor, como 1.234,50.');
    const fora = i.startsWith('fora:'), quem = f.get('quem') || null;
    if (i === 'aporte' && !socios.some(p => p.id === quem)) return recusa(form.elements.quem, 'Aporte é dinheiro de um sócio: escolha quem pôs.');
    grava('gastos', x?.id || novoId(), { tipo: i === 'aporte' ? 'aporte' : 'gasto', item: i === 'aporte' || fora ? null : i, et: i === 'aporte' ? null : fora ? i.slice(5) : P.custos.find(c => c.id === i).et, quem, valor: v, data: f.get('data'), desc: f.get('desc').trim(), recibo: f.get('recibo').trim() }, x || {});
  }, x && botaoApagar('gastos', x.id, `Lançamento apagado: ${reais(x.valor)}`));
}
function abreMes(m) {
  const g = A.meses[m], x = g && !g.apagado ? g : {}, b = P.rampa.base, ref = { novos: b.novos, ativos: b.ativos, receita: b.receita, variaveis: b.variavel, fixos: b.fixo };
  const cs = P.camposMes.filter(c => !c.so || c.so === m), noPlano = c => ref[c.id]?.[m - 1] != null && `No plano: ${c.tipo === 'rs' ? reais(ref[c.id][m - 1]) : num(ref[c.id][m - 1])}.`;
  abre(`Números do mês ${m}`, [h('p', {}, 'Resultado, caixa, perda e gatilhos saem sozinhos destes números.'),
    h('div', { class: 'dupla' }, cs.map(c => campo(c.rot, c.tipo === 'sn' ? h('select', { name: c.id, id: `m-${c.id}` }, opcoes(SIMNAO, x[c.id])) : h('input', { name: c.id, id: `m-${c.id}`, inputmode: 'decimal', valor: mostra(x[c.id]) }), [c.ajuda, noPlano(c)].filter(Boolean).join(' '))))],
  (f, form) => {
    const r = {};
    for (const c of cs) { const v = c.tipo === 'sn' ? f.get(c.id) || null : lerNumero(f.get(c.id)), erro = Number.isNaN(v) ? SONUMEROS : c.tipo !== 'sn' && limite(c, v); if (erro) return recusa(form.elements[c.id], erro); r[c.id] = v; }
    if (r.analistas > (r.fixos ?? 0)) return recusa(form.elements.analistas, 'Passa dos custos fixos, e este custo já está dentro deles.');
    if (x !== g && Object.values(r).every(v => v == null)) return recusa(form.elements[cs[0].id], 'Digite pelo menos um número do mês.');
    // Mês apagado e lançado de novo começa limpo: os números antigos não voltam nos campos deixados em branco.
    grava('meses', String(m), g?.apagado ? { ...Object.fromEntries(P.camposMes.map(c => [c.id, null])), ...r, apagado: false } : r, g?.apagado ? { ...g } : { ...x });
  }, x === g && botaoApagar('meses', String(m), `Mês ${m} apagado`));
}
function abreHoras(k) {
  const soc = gente().filter(p => p.socio); let via = { ...A.horas[k] };
  const caixas = soc.map(p => h('input', { name: p.id, id: `h-${p.id}`, inputmode: 'decimal', valor: mostra(via[p.id]), oninput: ev => { ev.target.dataset.digitado = '1'; } }));
  // Trocar o mês traz as horas já lançadas nele, sem mexer no que a pessoa acabou de digitar.
  const troca = ev => { via = { ...A.horas[ev.target.value] }; for (const c of caixas) if (!c.dataset.digitado) c.value = mostra(via[c.name]); };
  abre('Horas do mês', [campo('Mês', h('input', { type: 'month', name: 'mes', id: 'h-mes', required: true, valor: k, onchange: troca })), h('p', {}, `O combinado é de ${P.horas.semana} horas por semana para cada sócio, cerca de ${num(P.horas.semana * 52 / 12)} por mês.`),
    h('div', { class: 'dupla' }, soc.map((p, i) => campo(p.nome, caixas[i], null, 'h-socio')))],
  (f, form) => {
    if (!/^\d{4}-\d{2}$/.test(f.get('mes'))) return recusa(form.elements.mes, 'Escolha o mês, como 2027-01.');
    const r = {}; for (const c of caixas) { r[c.name] = lerNumero(c.value); if (Number.isNaN(r[c.name])) return recusa(c, SONUMEROS); if (r[c.name] < 0 || r[c.name] > 744) return recusa(c, 'Digite as horas do mês, de 0 a 744.'); }
    grava('horas', f.get('mes'), r, via);
  });
}
function abreDecisao(x) {
  abre(x ? 'Mudar a decisão' : 'Anotar uma decisão', [campo('O que foi decidido', h('textarea', { name: 'texto', id: 'x-texto', rows: 4, required: true }, x?.texto || '')), campo('Data', h('input', { type: 'date', name: 'data', id: 'x-data', required: true, max: '9999-12-31', valor: x?.data || hoje() })), marcas('quem', gente().filter(p => p.socio), Array.isArray(x?.quem) ? x.quem : P.pessoas.filter(p => p.socio).map(p => p.id), 'x-quem', 'Quem decidiu')],
    f => { grava('diario', x?.id || novoId(), { texto: f.get('texto').trim(), data: f.get('data'), quem: f.getAll('quem') }, x || {}); },
    x && botaoApagar('diario', x.id, 'Decisão apagada'));
}
// Assunto para a reunião. Quem propõe é quem está usando o painel; tratado, guarda o dia e, se quiserem, o que ficou resolvido.
function abreAssunto(x) {
  const feito = !!x && ehData(x.tratado);
  const salva = f => {
    const texto = f.get('texto').trim(); if (!texto) return false;
    if (!x) { grava('diario', novoId(), { assunto: true, texto, de: eu || '', data: hoje(), tratado: '', nota: '' }, {}); recado('Assunto na pauta da reunião.'); return; }
    grava('diario', x.id, { texto, tratado: f.get('tratado') ? (feito ? x.tratado : hoje()) : '', nota: f.get('nota').trim() }, x);
  };
  abre(x ? 'Mudar o assunto' : 'Acrescentar assunto à pauta', [
    campo('Assunto', h('textarea', { name: 'texto', id: 'as-texto', rows: 3, required: true }, typeof x?.texto === 'string' ? x.texto : ''), !x && 'Fica na pauta até ser marcado como tratado.'),
    x && h('fieldset', { 'aria-labelledby': 'l-as-tratado' }, h('legend', {}, rotulo(h('span', { id: 'l-as-tratado' }, 'Situação'), 'as-tratado', 'Situação')), h('label', {}, h('input', { type: 'checkbox', name: 'tratado', id: 'as-tratado', checked: feito }), 'Já foi tratado em reunião')),
    x && campo('O que ficou resolvido', h('textarea', { name: 'nota', id: 'as-nota', rows: 3 }, typeof x.nota === 'string' ? x.nota : ''), 'Se quiser.'),
    feito && !tarefaDoAssunto(x) && h('p', {}, h('button', { type: 'button', id: 'as-cria', onclick: ev => { const form = ev.target.form; if (!form.reportValidity() || salva(new FormData(form)) === false) return; $('#caixa').close(); setTimeout(() => criaDoAssunto(x.id), 60); } }, 'Criar tarefa com este assunto'))],
  salva, x && botaoApagar('diario', x.id, 'Assunto apagado'));
}
function abreTratado(x) {
  if (!x) return;
  abre('Assunto tratado', [h('p', { class: 'citado' }, typeof x.texto === 'string' ? x.texto : ''), campo('O que ficou resolvido', h('textarea', { name: 'nota', id: 'as-nota', rows: 3 }, typeof x.nota === 'string' ? x.nota : ''), 'Se quiser. Decisão vai também em “Anotar uma decisão”.')],
    f => { grava('diario', x.id, { tratado: hoje(), nota: f.get('nota').trim() }, x); },
    h('button', { type: 'button', id: 'as-cria', onclick: ev => { grava('diario', x.id, { tratado: hoje(), nota: ev.target.form.elements.nota.value.trim() }, x); $('#caixa').close(); setTimeout(() => criaDoAssunto(x.id), 60); } }, 'Tratado, e criar tarefa'), 'Marcar como tratado');
}
// A data não muda depois de registrada: é ela que identifica a reunião. Só a que veio estragada dá para corrigir.
const SEM_HORA = '1970-01-01T00:00:00.000Z';
function abreReuniao(x) {
  const jaHavia = new Set(reunioes().filter(y => y.id !== x?.id).map(y => y.data)), fixa = !!x && ehData(x.data);
  abre(x ? 'Mudar o registro da reunião' : 'Registrar a reunião', [
    campo('Data', h('input', { type: 'date', name: 'data', id: 'reu-data', required: true, readonly: fixa, max: hoje(), valor: x?.data || hoje() }), fixa && 'Para corrigir a data, apague e registre de novo.'),
    marcas('reu-quem', gente().filter(p => p.socio), lista(x?.quem) || [], 'reu-quem', 'Quem participou'),
    campo('Anotação', h('textarea', { name: 'nota', id: 'reu-nota', rows: 4 }, anotacaoDe(x)), 'Se quiser.')],
  (f, form) => {
    if (LOCAL) A = junta(A, leLocal());   // outra aba pode ter registrado com a caixa aberta
    if (x && A.diario[x.id]?.apagado) { recado('Este registro foi apagado por outra pessoa. Nada foi salvo.'); setTimeout(desenha); return; }
    const data = fixa ? x.data : f.get('data'), r = registroReuniao({ data, quem: f.getAll('reu-quem'), nota: f.get('nota') }, hoje(), x?.id);
    if (!r) return recusa(form.elements.data, 'Escolha hoje ou um dia que já passou.');
    if (!fixa && jaHavia.has(data)) return recusa(form.elements.data, 'Já há uma reunião registrada nesse dia. Mude o registro dela no Diário.');
    // Registrada por outra pessoa com a caixa aberta: o que ficou em branco aqui não apaga o que ela pôs.
    const ja = A.diario[r.id], base = x || (ja && !ja.apagado ? { quem: [], nota: '', texto: 'Reunião dos sócios.', reuniao: true, data: ja.data } : ja || {});
    // Registro que este aparelho ainda não viu: outro sócio pode ter acabado de fazer o mesmo, sem ter chegado aqui. O que ficou
    // em branco leva hora antiga, para perder na junção com o que ele preencheu.
    const brancos = x || ja ? [] : [['quem', !r.reg.quem.length], ['nota', !r.reg.nota], ['texto', !r.reg.nota]].filter(b => b[1]).map(b => b[0]);
    if (grava('diario', r.id, r.reg, base) && brancos.length) {
      for (const k of brancos) A.diario[r.id].t[k] = SEM_HORA;
      guardaLocal();
    }
    for (const i of r.limpar) grava('diario', i, { visto: null });
  }, x && botaoApagar('diario', x.id, 'Registro da reunião apagado'));
}
function abreNota(titulo, atual, ao) { abre(titulo, campo('Anotação', h('textarea', { name: 'nota', id: 'o-nota', rows: 5 }, atual || '')), f => { ao(f.get('nota').trim()); }); }
function abreInicio() {
  const via = { v: A.config.inicio?.v };
  abre('Início do plano', [h('p', {}, 'Primeiro dia da primeira etapa. Os prazos saem dela; cada etapa seguinte começa na data em que a anterior for decidida.'), campo('Data de início', h('input', { type: 'date', name: 'v', id: 'i-data', valor: via.v || '' }))],
    f => { grava('config', 'inicio', { v: f.get('v') || null }, via); });
}
function abreQuem() {
  abre('Quem está usando', campo('Nome', h('select', { name: 'eu', id: 'q-eu' }, opcoes(gente().map(p => [p.id, p.lista]), eu)), 'Aparece ao lado de cada mudança.'),
    f => { eu = f.get('eu'); guarda.por('painel.quem', eu, true); desenha(); });
}
function abreNomes() {
  const via = Object.fromEntries(P.pessoas.map(p => [p.id, nomeDado(p.id)]));
  abre('Nomes', [h('p', {}, `O nome aparece no lugar do rótulo em todas as telas; vazio, volta o rótulo. Só quem entra no painel vê. Os textos do plano continuam com o rótulo, como ${P.pessoas[0].nome}: a tela Sócios mostra quem é quem.`),
    h('div', { class: 'dupla' }, P.pessoas.map(p => campo(p.nome, h('input', { name: p.id, id: `z-${p.id}`, maxlength: 24, autocomplete: 'off', valor: via[p.id] }), null, 'nome')))],
  (f, form) => {
    const novo = P.pessoas.map(p => [p.id, f.get(p.id).trim().replace(/\s+/g, ' ')]), usados = new Set();
    for (const [id, v] of novo) { const k = v.toLowerCase(); if (v && usados.has(k)) return recusa(form.elements[id], 'Este nome já está em outra pessoa.'); usados.add(k); }
    for (const [id, v] of novo) grava('config', `nome-${id}`, { v: v || null }, { v: via[id] });
  });
}
function exporta() {
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(A, null, 1)], { type: 'application/json' })), download: `andamento_${hoje()}.json` });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function importa(ev) {
  const arq = ev.target.files[0], texto = await arq.text(), antes = A; ev.target.value = '';
  try {
    const j = JSON.parse(texto);
    if (j?.versao !== 1 || !j.tarefas) throw new Error();
    A = junta(A, j);
    const cal = calendario(); for (const d of Object.values(DESENHOS)) d(cal);   // um arquivo malfeito não pode quebrar nenhuma tela
  } catch { A = antes; recado('Este arquivo não é um andamento exportado pelo painel.'); return; }
  sujo = true; guardaLocal(); if (!LOCAL) enviar(); desenha(); recado('Andamento importado e juntado ao que já havia.');
}
function apagaTudo() {
  abre('Apagar tudo', h('p', {}, 'Apaga deste navegador tudo o que foi lançado: tarefas, medidas, dinheiro, meses, riscos, horas e diário. Não dá para desfazer. Para guardar uma cópia, cancele e exporte antes.'), () => {
    for (const k of ['painel.local', 'painel.quem', ...P.pessoas.map(p => chaveVisita(p.id))]) guarda.tirar(k);
    A = vazio(); eu = ''; avisa('Só neste navegador'); desenha(); recado('Tudo apagado. O painel voltou ao começo.');
  }, null, 'Apagar tudo', 'cheio mau');
}
// Com mudança por salvar, envia primeiro, e o fim de enviar() termina a saída. A caixa segura a página nesse meio-tempo,
// para ninguém digitar algo que se perderia; fechá-la é desistir de sair.
function sai() {
  if (!sujo) return encerra();
  saindo = true;
  abre('Salvando antes de sair…', h('p', { role: 'status' }, 'As últimas mudanças estão indo para o GitHub. O painel fecha sozinho quando elas chegarem.'), encerra, null, 'Sair sem salvar', 'cheio mau');
  clearTimeout(relogio); enviar();
}
function encerra() {
  clearTimeout(relogio); sujo = false;   // sem mudança pendente, o navegador não pergunta de novo
  for (const k of ['painel.chave', 'painel.repo', 'painel.quem', rascunho()]) guarda.tirar(k);
  conexao = null; if ($('#caixa').open) $('#caixa').close();
  poeTela(h('main', { class: 'porta' }, h('p', {}, 'Saindo…')));   // os dados somem na hora, mesmo sem internet
  history.replaceState(null, '', location.pathname); location.reload();
}

/* ---------------------------------------------------------------- desenho e navegação */
// Símbolo e mascote vêm com os dados do plano: na página aberta, antes da entrada, não há marca nenhuma.
const imagem = nome => P.marca?.[nome] && h('img', { class: nome, src: P.marca[nome], alt: '' });
function vesteAba() {   // nome e símbolo na aba do navegador
  document.title = `Painel ${P.titulo}`;
  if (P.marca && !$('link[rel=icon]')) document.head.append(h('link', { rel: 'icon', href: P.marca.simbolo }));
}
const DESENHOS = { agora: telaAgora, etapas: telaEtapas, testes: telaTestes, dinheiro: telaDinheiro, operacao: telaOperacao, riscos: telaRiscos, socios: telaSocios, diario: telaDiario, pauta: telaPauta };
let destino = null;   // o que mostrar depois de desenhar a tela
function vai(tela, alvo) { destino = alvo; if (location.hash === `#${tela}`) desenha(); else location.hash = tela; }
// Ao tirar da tela um campo em que se digita, o Chrome dispara change nele: sem esta trava, gravaria o número pela metade.
let telaAnterior = null, veio = null, trocando = false;   // veio: a tela de antes da pauta, para o Voltar
function poeTela(...x) { trocando = true; $('#raiz').replaceChildren(...x); trocando = false; }
// O campo grava ao perder o foco, e isso redesenha a tela. Com o mouse ainda apertado num botão, trocá-lo faria o clique
// se perder: o desenho espera soltar.
let apertado = false, devendo = false;
const solta = () => setTimeout(() => { apertado = false; if (devendo) desenha(); });
function desenha() {
  devendo = apertado;
  if (apertado || !P || (!LOCAL && !conexao)) return;
  const tela = Object.hasOwn(DESENHOS, location.hash.slice(1)) ? location.hash.slice(1) : 'agora', at = document.activeElement;
  if (tela === 'pauta' && telaAnterior !== tela) veio = telaAnterior;
  if (at?.dataset.digitado && telaAnterior !== tela && $('#raiz').contains(at)) at.dispatchEvent(new Event('change'));   // saiu da tela: vale o que digitou
  const cal = calendario(), foco = at?.id && $('#raiz').contains(at) ? { id: at.id, v: at.dataset.digitado ? at.value : null, a: at.selectionStart, b: at.selectionEnd, i: at.matches('.marca') ? [...document.querySelectorAll('.marca')].indexOf(at) : -1 } : null, y = scrollY;
  const corpo = DESENHOS[tela](cal), [nome, final] = P.titulo.split('.'), ajuda = bolha && $('#raiz').contains(bolha) && bolha.id;
  poeTela(
    h('header', { class: 'topo' }, h('div', { class: 'miolo' }, h('p', { class: 'marca-nome' }, imagem('simbolo'), h('strong', {}, nome, final && h('i', {}, `.${final}`)), h('span', {}, P.subtitulo)),
      h('p', { class: 'estado' }, h('span', { id: 'situacao' }, situacao), h('button', { id: 't-quem', type: 'button', onclick: abreQuem }, pessoa(eu)?.nome || 'Quem é você?'),
        !LOCAL && h('button', { id: 't-sair', type: 'button', onclick: sai }, 'Sair'))),
      h('nav', { class: 'miolo', 'aria-label': 'Telas' }, TELAS.map(([a, b]) => h('a', { id: `tela-${a}`, href: `#${a}`, 'aria-current': a === tela ? 'page' : tela === 'pauta' && a === 'diario' ? 'true' : null }, b)))),
    h('main', { class: `tela-${tela}` }, corpo),
    h('footer', { class: 'miolo' }, `Regras e números: ${P.fonte}.`));
  document.title = `${tela === 'pauta' ? 'Pauta da reunião · ' : ''}Painel ${P.titulo}`;   // é o nome do PDF salvo
  if (telaAnterior === tela) scrollTo(0, y); else { scrollTo(0, 0); $('nav [aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }
  telaAnterior = tela;
  const alvo = destino && $(destino); destino = null;
  if (alvo) { const foca = alvo.matches('[tabindex], button'); alvo.scrollIntoView({ block: foca ? 'center' : 'start' }); if (foca) alvo.focus({ preventScroll: true }); }
  if (ajuda) { bolha = null; document.getElementById(ajuda)?.showPopover(); requestAnimationFrame(acompanha); }   // os gráficos entram no quadro seguinte e empurram o que vem abaixo
  const el = foco && (document.getElementById(foco.id) || document.querySelectorAll('.marca')[foco.i]);   // a tarefa concluída sai da lista: vale a que ficou no lugar
  if (!el) return;
  if (foco.v != null) {   // valor posto por código não dispara change: ao sair do campo, o painel dispara
    el.value = foco.v; el.dataset.digitado = '1';
    el.addEventListener('blur', () => { if (el.dataset.digitado) el.dispatchEvent(new Event('change')); }, { once: true });
  }
  el.focus({ preventScroll: true });
  if (foco.a != null) try { el.setSelectionRange(foco.a, foco.b); } catch { /* campo sem seleção */ }
}

// No GitHub Pages, o endereço já diz o repositório: dono.github.io/nome.
const repoDaPagina = () => { const dono = location.hostname.match(/^([\w-]+)\.github\.io$/)?.[1], nome = location.pathname.split('/')[1]; return dono && nome ? `${dono}/${nome}` : ''; };
// Ajuda na página aberta, antes da entrada: só fala do GitHub, nada do plano. Supõe repositório de uma organização.
function ajudaChave() {
  const [dono, nome] = repoDaPagina().split('/'), b = x => h('b', { lang: 'en' }, x), org = () => h('b', {}, dono || 'dona do repositório');
  // Data e hora no nome da chave, para duas não ficarem iguais na lista. O GitHub aceita até 40 letras.
  const d = new Date(), rotulo = encodeURIComponent(`${(nome || 'painel').slice(0, 23)} ${hoje()} ${doisD(d.getHours())}h${doisD(d.getMinutes())}`);
  const elo = (caminho, texto) => h('a', { href: `https://github.com/${caminho}`, target: '_blank', rel: 'noopener noreferrer' }, texto);
  const passos = [
    ['Entre no GitHub com a sua conta. Se não tem uma, ', elo('signup', 'crie'), ' e confirme o e-mail.'],
    ['A conta precisa fazer parte da organização ', org(), '. Se ainda não faz, mande o seu nome de usuário a quem cuida do painel e ', dono ? elo(`orgs/${dono}/invitation`, 'aceite o convite') : 'aceite o convite', ', que também chega por e-mail.'],
    [elo(`settings/personal-access-tokens/new?name=${rotulo}${dono ? `&target_name=${dono}` : ''}&expires_in=90&contents=write`, 'Abra a criação da chave'), '. O nome, a organização, o prazo de 90 dias e a permissão já vêm preenchidos. Se ', b('Resource owner'), ' não mostrar a organização ', org(), ', falta aceitar o convite.'],
    ['Em ', b('Repository access'), ', escolha ', b('Only select repositories'), ' e marque só ', h('b', {}, nome || 'o repositório do painel'), '. Se ele não estiver na lista, falta liberar o seu acesso: peça a quem cuida do painel, sem marcar outra opção.'],
    ['Em ', b('Permissions'), ', confira se ', b('Contents'), ' está em ', b('Read and write'), '. ', b('Metadata'), ', só de leitura, aparece sozinho.'],
    ['Clique em ', b('Generate token'), ' e confirme. O GitHub pode pedir a sua senha ou o código de duas etapas.'],
    ['Copie a chave, que começa com ', h('b', {}, 'github_pat_'), '. Ela aparece uma vez só: guarde-a num gerenciador de senhas e cole acima.'],
    ['Se o GitHub marcar a chave como ', b('pending'), ', ela só funciona depois de aprovada por quem administra a organização.']];
  return h('details', { class: 'ajuda', open: abertos.has('ajuda'), ontoggle: ev => { if (ev.target.open) abertos.add('ajuda'); else abertos.delete('ajuda'); } },
    h('summary', {}, h('h2', {}, 'Não tem a chave? Veja como criar')), h('ol', {}, passos.map(x => h('li', {}, x))),
    h('p', {}, 'Quem tem a chave lê e muda os dados do painel. Não a mande por mensagem. Se ela vazar, apague-a no GitHub e crie outra.'));
}
// Instalar no celular. O Chrome do Android avisa quando aceita instalar a página, e aí o botão abre o convite dele. Sem o
// aviso (iPhone, outros navegadores, primeiro meio minuto de uso), o botão mostra o caminho pelo menu do navegador. Só
// aparece em aparelho de toque, e some no painel já instalado.
let convite = null, instalou = false;
const instalado = () => instalou || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const daApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
// Celular com caneta pode se dizer aparelho de ponteiro fino: aí vale o nome do sistema.
const deToque = () => matchMedia('(pointer: coarse)').matches || /Android/.test(navigator.userAgent) || daApple();
const botaoInstala = id => !LOCAL && !instalado() && deToque()
  && h('button', { type: 'button', id, class: 'instala', onclick: instala }, 'Instalar no celular');
async function instala() {
  if (convite) {
    const c = convite; convite = null;   // o convite vale uma vez só
    try { await c.prompt(); await c.userChoice; } catch { /* o navegador desistiu do convite */ }
    return;
  }
  const b = x => h('b', {}, x), passos = daApple() ? [
    ['Toque em ', b('Compartilhar'), ': o quadrado com a seta para cima. Se ele não estiver à vista, toque antes nos três pontos ao lado do endereço.'],
    ['Role a lista e toque em ', b('Adicionar à Tela de Início'), '.'],
    ['Deixe ligada a opção ', b('Abrir como App da Web'), ', se ela aparecer, e toque em ', b('Adicionar'), '.'],
  ] : [
    ['Abra o menu do navegador: os três pontos ou os três traços.'],
    ['Toque em ', b('Adicionar à tela inicial'), ', ', b('Instalar app'), ' ou ', b('Instalar e criar atalho'), '. O nome muda com o navegador e a versão; no da Samsung, é ', b('Adicionar página a'), ' e depois ', b('Tela inicial'), '.'],
    ['Se o navegador perguntar, escolha ', b('Instalar'), ', e não o atalho, e confirme.'],
  ];
  abre('Instalar no celular', h('div', { class: 'passos' }, h('ol', {}, passos.map(x => h('li', {}, x))),
    h('p', {}, 'O painel passa a abrir pelo ícone, em tela própria. A chave de acesso continua sendo pedida quando ele é fechado e aberto de novo.')));
}
function entradaChave(erro) {
  const instalar = botaoInstala('t-instala-porta');
  poeTela(h('main', { class: 'porta' }, h('form', { onsubmit: async ev => {
    ev.preventDefault(); const f = new FormData(ev.target), b = $('button', ev.target);
    const nova = { repo: f.get('repo').trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, ''), chave: f.get('chave').trim() };
    if (!/^[\w.-]+\/[\w.-]+$/.test(nova.repo)) return entradaChave('Escreva o repositório como dono/nome.');
    conexao = nova;
    b.disabled = true; b.textContent = 'Abrindo…';
    try { await conecta(); guarda.por('painel.repo', conexao.repo); guarda.por('painel.chave', conexao.chave); } catch (e) { conexao = null; entradaChave(e.message); }
  } }, h('h1', {}, 'Painel'), h('p', {}, 'Os dados ficam num repositório privado do GitHub. Entre com a sua chave de acesso a ele.'), erro && h('p', { class: 'aviso', role: 'alert' }, erro),
  campo('Repositório', h('input', { name: 'repo', id: 'p-repo', required: true, autocomplete: 'off', spellcheck: 'false', placeholder: 'dono/nome', valor: guarda.ler('painel.repo') || repoDaPagina() })),
  campo('Chave de acesso', h('input', { name: 'chave', id: 'p-chave', type: 'password', required: true, autocomplete: 'off' }), 'Só vai para o GitHub e some ao fechar a aba. Guarde-a num gerenciador de senhas e cole aqui; não a salve no navegador.'),
  h('button', { class: 'cheio', type: 'submit' }, 'Entrar')),
  instalar && h('p', { class: 'instalar' }, instalar, h('small', {}, 'Põe o painel na tela inicial do aparelho, com ícone próprio.')), ajudaChave()));
}
async function conecta() {
  const plano = await lePlano();
  let pend = null; try { pend = JSON.parse(guarda.ler(rascunho()) || 'null'); } catch { /* rascunho ilegível */ }
  A = junta(vazio(), pend); await baixa(); P = plano; sujo = !!pend;
  vesteAba(); avisa('Salvo'); desenha(); if (sujo) enviar(); if (!eu) abreQuem();
}
function erroGeral(e) { poeTela(h('main', { class: 'porta' }, h('h1', {}, 'O painel não abriu'), h('p', {}, `Erro: ${e.message}`))); }

async function comeca() {
  addEventListener('hashchange', desenha);
  addEventListener('pointerdown', ev => { apertado = ev.button === 0 && !!ev.target.closest?.('button, a, summary, label, select'); }, true);
  for (const tipo of ['pointerup', 'pointercancel', 'contextmenu', 'keydown']) addEventListener(tipo, solta, true);
  // A lista nativa de um seletor pode engolir o soltar do mouse: a escolha ou o próximo movimento também contam.
  addEventListener('change', ev => { if (ev.target.tagName === 'SELECT') solta(); }, true);
  addEventListener('pointermove', ev => { if (apertado && !ev.buttons) solta(); }, true);
  for (const tipo of ['pointerenter', 'focusin']) $('#recado').addEventListener(tipo, () => clearTimeout(relogioRecado));
  for (const tipo of ['pointerleave', 'focusout']) $('#recado').addEventListener(tipo, () => { if ($('#recado').className) contaRecado(); });
  $('#caixa').addEventListener('close', () => { saindo = false; if (bolha?.isConnected) bolha.hidePopover(); });
  // A ajuda que abriu só com o mouse não conta como gesto para o navegador: sem isto, um Esc podia fechar a ajuda e a caixa juntas.
  addEventListener('keydown', ev => { if (ev.key === 'Escape' && bolha?.isConnected) { ev.preventDefault(); bolha.hidePopover(); } }, true);
  for (const tipo of ['scroll', 'resize']) addEventListener(tipo, acompanha, { capture: true, passive: true });
  let larg = innerWidth, r = 0;
  addEventListener('resize', () => { if (innerWidth !== larg) { larg = innerWidth; clearTimeout(r); r = setTimeout(desenha, 150); } });
  addEventListener('beforeunload', ev => { if (!LOCAL && sujo) ev.preventDefault(); });
  addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); convite = ev; });
  addEventListener('appinstalled', () => {
    convite = null; instalou = true;
    for (const b of document.querySelectorAll('.instala')) (b.closest('.instalar') || b).hidden = true;
    recado('Painel instalado. Abra pelo ícone na tela inicial.');
  });
  document.addEventListener('visibilitychange', atualiza); setInterval(atualiza, 120000);
  if (LOCAL) {
    P = JSON.parse(embutido.textContent); vesteAba();
    for (const k of ['painel.andamento', 'painel.eu']) guarda.tirar(k);   // nomes de antes, só com cliques de teste
    A = junta(vazio(), leLocal());
    addEventListener('storage', ev => { if (ev.key === 'painel.local') { A = junta(vazio(), leLocal()); desenha(); } });   // outra aba mudou
    avisa('Só neste navegador'); return desenha();
  }
  const repo = guarda.ler('painel.repo'), chave = guarda.ler('painel.chave');
  if (!repo || !chave) return entradaChave();
  conexao = { repo, chave };
  try { await conecta(); } catch (e) { conexao = null; entradaChave(e.message); }
}

if (typeof globalThis.__testePainel === 'function') globalThis.__testePainel({ poe: (p, a) => { P = p; A = a || vazio(); }, julga, serie, avaliaRegras, quotas, junta, muda, custoDe, posicaoDinheiro, lerNumero, calendario, conta, vazio, maisMeses, mesesEntre, limite, semMedida, condicoes, mudancas, espera, prazo, atrasada, tarefa, visita, ultimaDeCada, donoDe, escolhaDaTarefa, aConfirmar, ultimaReuniao, retrato, desde, registroReuniao, anotacaoDe, pauta, semPagador, semRecibo, doBolso, semConferir, presaPor, liberadaPor, emRoda, carga, todas, ritmoHoras, proximaReuniao, quandoReuniao, tarefaDoAssunto });
else comeca().catch(erroGeral);
})();
