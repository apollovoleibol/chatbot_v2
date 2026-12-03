// Frases do jeito que as famílias escrevem de verdade: curtas, aos poucos, sem pontuação, com o sexo implícito.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function scope() {
  const c = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) }, Logger: { log() {} }, JSON, Date, Math,
    CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
    Utilities: { formatDate: d => new Date(d).toISOString().slice(0, 10) },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => '[]' }) }
  });
  vm.runInContext(fs.readFileSync(__dirname + '/apps-script/BookingConsent.gs', 'utf8') + '\n' + fs.readFileSync(__dirname + '/apps-script/Code.gs', 'utf8'), c);
  return c;
}
const msg = (role, text) => ({ role, parts: [{ text }] });

test('família: o servidor percebe vários atletas em frases reais e conta quantos', () => {
  const c = scope();
  const dois = ['pra minha filha e pro meu filho', 'minha filha e meu filho', 'meus dois', 'são 2', 'tenho 2', 'pros dois', 'pras duas',
    'ela tem 12 e ele 16', 'um tem 12 e o outro 16', 'uma tem 12 e a outra 9', 'a mais velha e o mais novo'];
  for (const f of dois) { assert.equal(c.sinalVariosAtletas_(f), true, f); assert.equal(c.quantidadeAtletasCitada_(f), 2, f); }
  for (const f of ['quero agendar pros meus filhos', 'as crianças', 'os meninos', 'queria ver pras meninas'])
    assert.equal(c.sinalVariosAtletas_(f), true, f);
  for (const f of ['é pra minha filha', 'meu filho tem 12', 'oi', 'ela tem 12', 'qual o endereço?'])
    assert.equal(c.sinalVariosAtletas_(f), false, f);
});

test('confirmação: respostas de WhatsApp valem; o jeito como o bot pergunta também', () => {
  const c = scope();
  const p = msg('model', 'Resumo: Pré-equipe, sábado 09:00. Você confirma o agendamento?');
  for (const s of ['simm', 'Siim', 'ss', 'blz', 'aham', 'uhum', '👍', '✅', 'pode marcar', 'bora', 'fechado', 's pode'])
    assert.equal(c.confirmacaoValida_([p, msg('user', s)]), true, s);
  for (const s of ['não', 'nao pera', 'n', 'qual o endereço?', 'sábado', '12', '😢'])
    assert.equal(c.confirmacaoValida_([p, msg('user', s)]), false, s);
  for (const q of ['Posso confirmar o agendamento?', 'Tudo certo? Posso confirmar?', 'Equipe X, sábado. Confirma?', 'Podemos confirmar o agendamento?'])
    assert.equal(c.confirmacaoValida_([msg('model', q), msg('user', 'sim')]), true, q);
  for (const q of ['Você confirma que é a mãe?', 'Posso confirmar seu nome completo?', 'Qual a idade dele?'])
    assert.equal(c.confirmacaoValida_([msg('model', q), msg('user', 'sim')]), false, q);
});

test('memória: o que saiu das últimas mensagens continua no prompt (idade e sexo ditos no começo)', () => {
  const c = scope();
  c.obterQuadroDoSupabase = () => 'EQUIPE: X';
  const antigas = [msg('user', 'quero agendar pros meus filhos'), msg('model', 'Claro! Quantos anos eles têm?'),
    msg('user', 'um tem 12 e o outro 16'), msg('model', 'O de 12 anos é menino ou menina?'), msg('user', 'menina'),
    msg('model', 'Agendamento confirmado! [BOOKING]{"equipe":"X"}[/BOOKING]')];
  const p = c.montarPromptMestre({ name: 'Ana Souza', whatsapp: '41900000006' }, '2026-12-02', null, { pediu: true }, [], antigas);
  assert.match(p, /🧠 INÍCIO DESTA CONVERSA/);
  assert.match(p, /Usuário: um tem 12 e o outro 16/);
  assert.match(p, /Usuário: menina/);
  assert.match(p, /Bot: O de 12 anos é menino ou menina\?/);
  assert.doesNotMatch(p, /\[BOOKING\]\{"equipe":"X"\}/, 'tag antiga não volta para o modelo');
  // conversa curta: nada a repetir
  assert.doesNotMatch(c.montarPromptMestre({ name: 'Ana', whatsapp: '4199' }, '2026-12-02', null, null, [], []), /🧠 INÍCIO DESTA CONVERSA/);
});

test('processChatMessage manda ao modelo o começo da conversa que ficou fora da janela', () => {
  const c = scope();
  let enviado = null;
  c.buscarDadosChatlogs = () => ({ mensagensHoje: 0, fase: 'INICIO' });
  c.obterAgendamentosDoTelefone = () => [];
  c.obterQuadroDoSupabase = () => 'EQUIPE: X';
  c.atualizarFaseSupabase = () => {}; c.salvarLogSupabase = () => {}; c.registrarLogChat = () => {};
  c.chamarGemini = p => { enviado = p; return { candidates: [{ content: { parts: [{ text: 'Qual o nome completo dela?' }] } }] }; };
  const h = [msg('user', 'oi'), msg('model', 'Olá!'), msg('user', 'quero agendar pros meus filhos'), msg('model', 'Quantos anos?'),
    msg('user', 'ela tem 12 e ele 16')];
  for (let i = 0; i < 12; i++) h.push(msg(i % 2 ? 'user' : 'model', 'mensagem ' + i));
  h.push(msg('user', 'ok'));
  c.processChatMessage(h, { name: 'Ana Souza', whatsapp: '41900000006' });
  assert.ok(enviado.contents.length <= 12);
  assert.match(enviado.system_instruction.parts[0].text, /Usuário: ela tem 12 e ele 16/);
});

test('prompt: uma pergunta por vez, não pede o nome de quem conversa, não supõe o sexo', () => {
  const c = scope();
  c.obterQuadroDoSupabase = () => 'EQUIPE: X';
  const p = c.montarPromptMestre({ name: 'Ana Souza', whatsapp: '41900000006' }, '2026-12-02', null);
  assert.match(p, /UMA PERGUNTA POR MENSAGEM/);
  assert.match(p, /NUNCA peça o nome de quem conversa/);
  assert.match(p, /nome_responsavel = "Ana Souza"/);
  assert.doesNotMatch(p, /confirme o NOME COMPLETO de quem conversa/);
  assert.match(p, /"um tem 12 e o outro 16" NÃO dizem o sexo/);
  assert.match(p, /NÃO PERGUNTE DE NOVO/);
  // os textos fixos do servidor também fazem uma pergunta só
  assert.doesNotMatch(c.CONVITE_PROXIMO_ATLETA + c.INICIO_PROXIMO_ATLETA, /nome completo e a idade/);
  assert.equal(c.estadoFamilia_([msg('user', 'meus filhos'), msg('model', 'ok. É só me dizer o nome completo e a idade dele(a).')], []).pediu, true, 'convite antigo ainda reconhecido');
});

test('real (…0009): "fechou" confirma; o resumo do servidor mostra o ano que será gravado; prompt barra turma fora da idade', () => {
  const c = scope();
  const p = msg('model', 'Antes de eu gravar, confira: ... Você **confirma** o agendamento?');
  for (const s of ['fechou', 'fecho', 'pode ir', 'partiu', 'top', 'joia', 'demorou']) assert.equal(c.confirmacaoValida_([p, msg('user', s)]), true, s);
  c.Utilities.formatDate = d => { const z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };
  const realNow = c.Date.now; c.Date.now = () => new Date(2026, 11, 3, 2, 0).getTime();
  try {
    const r = c.resumoParaConfirmar_('{"equipe":"Sub-15/16 Masculino","data":"2026-01-19T15:30","nome_menor":"Gabriel Oliveira Costa","posicao":null}');
    assert.match(r, /19\/01\/2027 às 15:30/); assert.match(r, /Gabriel Oliveira Costa/); assert.doesNotMatch(r, /null/);
    assert.equal(c.resumoParaConfirmar_('lixo'), 'Você **confirma** o agendamento?');
  } finally { c.Date.now = realNow; }
  c.obterQuadroDoSupabase = () => 'EQUIPE: X';
  const prompt = c.montarPromptMestre({ name: 'Marcos Oliveira', whatsapp: '11900000009' }, '2026-12-03', null);
  assert.match(prompt, /16 anos NÃO entra em "9 a 14 anos"/);
  assert.match(prompt, /"moleque"\/"guri"\/"garoto"/); assert.match(prompt, /Com uma pista dessas, NÃO pergunte o sexo/);
});
