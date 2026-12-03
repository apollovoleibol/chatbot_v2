// Troca dinâmica de modelo: Flash-Lite no dia a dia; Hydrogen (raciocínio baixo) só nas situações excepcionais.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function scope(respostas) {
  const chamadas = [];
  const c = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '', setProperty() {}, getProperties: () => ({}) }) }, Logger: { log() {} }, JSON, Date, Math,
    CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
    Utilities: { formatDate: d => new Date(d).toISOString().slice(0, 10) },
    UrlFetchApp: { fetch: (url, o) => {
      if (url.includes('generativelanguage')) {
        const modelo = url.split('/models/')[1].split(':')[0]; const corpo = JSON.parse(o.payload);
        chamadas.push({ modelo, raciocinio: corpo.generationConfig && corpo.generationConfig.thinkingConfig && corpo.generationConfig.thinkingConfig.thinkingLevel });
        const r = (respostas && respostas[modelo]) || [200, { candidates: [{ content: { parts: [{ text: 'ok' }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, thoughtsTokenCount: 5 } }];
        return { getResponseCode: () => r[0], getContentText: () => typeof r[1] === 'string' ? r[1] : JSON.stringify(r[1]) };
      }
      return { getResponseCode: () => 200, getContentText: () => '[]' };
    } }
  });
  vm.runInContext(fs.readFileSync(__dirname + '/apps-script/BookingConsent.gs', 'utf8') + '\n' + fs.readFileSync(__dirname + '/apps-script/Code.gs', 'utf8'), c);
  c.CHAT_METRICS_CONTEXT = null;
  return { c, chamadas };
}
const msg = (role, text) => ({ role, parts: [{ text }] });

test('cadeias: Flash-Lite (mínimo) → 3.8 Flash → Hydrogen; exceção: Hydrogen (baixo) → 3.8 Flash → Flash-Lite', () => {
  const { c } = scope();
  const nomes = l => Array.from(l).map(x => x.modelo + ':' + x.raciocinio).join(' > ');
  assert.equal(nomes(c.GEMINI_MODELOS), 'gemini-3.5-flash-lite:minimal > gemini-3.8-flash:low > gemini-4-hydrogen:low');
  assert.equal(nomes(c.GEMINI_MODELOS_EXCECAO), 'gemini-4-hydrogen:low > gemini-3.8-flash:low > gemini-3.5-flash-lite:minimal');
});

test('o nível de raciocínio vai em generationConfig.thinkingConfig.thinkingLevel; fallback em 503 e em modelo recusado', () => {
  let s = scope();
  s.c.chamarGemini({ contents: [] }, s.c.GEMINI_MODELOS_EXCECAO);
  assert.deepEqual(s.chamadas, [{ modelo: 'gemini-4-hydrogen', raciocinio: 'low' }]);
  assert.equal(s.c.GEMINI_ULTIMO_MODELO, 'gemini-4-hydrogen');
  s = scope({ 'gemini-4-hydrogen': [400, '{"error":{"message":"model not supported for generateContent"}}'] });
  s.c.chamarGemini({ contents: [] }, s.c.GEMINI_MODELOS_EXCECAO);
  assert.deepEqual(s.chamadas.map(x => x.modelo), ['gemini-4-hydrogen', 'gemini-3.8-flash']);
  s = scope({ 'gemini-3.5-flash-lite': [503, 'overloaded'] });
  s.c.chamarGemini({ contents: [] });
  assert.deepEqual(s.chamadas.map(x => x.modelo), ['gemini-3.5-flash-lite', 'gemini-3.8-flash']);
  // erro do pedido (não do modelo) continua sendo erro
  s = scope({ 'gemini-3.5-flash-lite': [400, '{"error":{"message":"Invalid JSON payload"}}'] });
  assert.throws(() => s.c.chamarGemini({ contents: [] }), /Erro Gemini API \(400\)/);
});

test('situações excepcionais: só os casos que falharam nos testes reais', () => {
  const { c } = scope();
  const ex = (h, familia = { pediu: false }, ativos = [], modoNovo = true) => Array.from(c.situacaoExcepcional_(h, familia, ativos, modoNovo));
  // comuns: Flash-Lite
  assert.deepEqual(ex([msg('user', 'quero agendar pro meu filho'), msg('model', 'Qual a idade?'), msg('user', '12')]), []);
  assert.deepEqual(ex([msg('user', 'quero fazer aula experimental'), msg('model', 'Qual sua idade?'), msg('user', 'tenho 34')]), []);
  assert.deepEqual(ex([msg('user', 'tenho 3 filhos, o pedro de 5')]), []);
  // excepcionais, por mensagem
  const fam = { pediu: true, quantidade: 3 };
  assert.deepEqual(ex([msg('user', 'minhas gemeas')], fam), ['familia_dados']);
  assert.deepEqual(ex([msg('user', 'meus filhos'), msg('model', 'Idades?'), msg('user', 'a julia tem 10, o caua 16 e a lara 13')], fam), ['familia_dados']);
  assert.deepEqual(ex([msg('user', 'meus filhos'), msg('model', 'Você confirma o agendamento?'), msg('user', 'sim')], fam), ['familia_proximo']);
  assert.deepEqual(ex([msg('user', 'meus filhos'), msg('model', 'Agendado!\n\nQuer agendar mais um atleta agora? Se era só isso, está tudo certo! 🏐'), msg('user', 'quero')], fam), ['familia_proximo']);
  assert.deepEqual(ex([msg('user', 'oii queria jogar'), msg('model', 'Idade?'), msg('user', 'tenho 15')]), ['menor']);
  assert.deepEqual(ex([msg('user', 'eu tenho 13 anos e quero jogar')]), ['menor']);
  assert.deepEqual(ex([msg('user', 'muda a lara')], { pediu: false }, [{}, {}], false), ['reagendar_varios']);
  assert.deepEqual(ex([msg('model', 'Nova data: 20/02. Confirma a mudança de data?'), msg('user', 'isso')], { pediu: false }, [{}, {}], false), ['reagendar_varios']);
  assert.deepEqual(ex([msg('model', 'Qual a idade dela?'), msg('user', '13 ué, já falei')]), ['reclamacao']);
  assert.deepEqual(ex([msg('model', 'Quase lá! Ainda **não gravei** essa vaga.'), msg('user', 'ok')]), ['trava']);
  // dentro de uma conversa de família ou de menor, as respostas simples ficam no Flash-Lite
  assert.deepEqual(ex([msg('user', 'minhas gemeas'), msg('model', 'Qual a idade delas?'), msg('user', '11')], fam), []);
  assert.deepEqual(ex([msg('user', 'meus filhos'), msg('model', 'Qual turma?'), msg('user', 'escolinha b')], fam), []);
  assert.deepEqual(ex([msg('user', 'tenho 15'), msg('model', 'Qual o nome completo da sua mãe?'), msg('user', 'renata rocha lima')]), []);
  assert.deepEqual(ex([msg('user', 'oi'), msg('model', 'Posso ajudar?'), msg('user', 'que horas abre')], { pediu: false }, [{}, {}], false), []);
  assert.deepEqual(ex(Array.from({ length: 21 }, (_, i) => msg(i % 2 ? 'model' : 'user', 'x'))), []);
});

test('processChatMessage usa o Hydrogen numa conversa de família e o Flash-Lite numa conversa simples', () => {
  for (const [hist, esperado] of [
    [[msg('user', 'quero agendar pros meus filhos')], 'gemini-4-hydrogen'],
    [[msg('user', 'quero agendar pro meu filho')], 'gemini-3.5-flash-lite']]) {
    const s = scope();
    s.c.buscarDadosChatlogs = () => ({ mensagensHoje: 0, fase: 'INICIO' });
    s.c.obterAgendamentosDoTelefone = () => []; s.c.obterQuadroDoSupabase = () => 'EQUIPE: X';
    s.c.salvarHistoricoSupabase = () => {};
    s.c.processChatMessage(hist, { name: 'Ana Souza', whatsapp: '11900000016' });
    assert.equal(s.chamadas[0].modelo, esperado, hist[0].parts[0].text);
  }
});

test('real (…0028): resposta do Flash-Lite que pede o responsável à mãe é refeita no Hydrogen', () => {
  const { c } = scope();
  const filhos = [msg('user', 'quero colocar meus filhos no volei'), msg('model', 'Qual turma?'), msg('user', 'julia alves souza')];
  assert.equal(c.respostaQuebraRegra_('Como a Julia é menor, qual é o nome completo do responsável?', filhos), 'pai_mae_perguntado');
  assert.equal(c.respostaQuebraRegra_('Para a Lara, o responsável legal também é você (Fernanda Alves)?', filhos), 'pai_mae_perguntado');
  assert.equal(c.respostaQuebraRegra_('Qual data você prefere para a Julia?', filhos), null);
  // menor conversando: pedir o responsável é o certo
  assert.equal(c.respostaQuebraRegra_('Qual é o nome completo da sua mãe ou responsável?', [msg('user', 'tenho 15')]), null);
  assert.equal(c.respostaQuebraRegra_('Qual a idade? E qual o nome completo?', [msg('user', 'quero jogar')]), 'duas_perguntas');
  assert.equal(c.respostaQuebraRegra_('Você confirma o agendamento? [BOOKING]{"a":"?"}[/BOOKING]', []), null);

  const lite = [200, { candidates: [{ content: { parts: [{ text: 'Agora preciso do nome completo do pai, mãe ou responsável legal pela Julia. Qual é?' }] } }] }];
  const hyd = [200, { candidates: [{ content: { parts: [{ text: 'Qual data você prefere para a Julia?' }] } }] }];
  const s = scope({ 'gemini-3.5-flash-lite': lite, 'gemini-4-hydrogen': hyd });
  s.c.buscarDadosChatlogs = () => ({ mensagensHoje: 0, fase: 'INICIO' });
  s.c.obterAgendamentosDoTelefone = () => []; s.c.obterQuadroDoSupabase = () => 'EQUIPE: X';
  s.c.salvarHistoricoSupabase = () => {};
  const r = s.c.processChatMessage(filhos, { name: 'Fernanda Alves', whatsapp: '11900000028' });
  assert.deepEqual(s.chamadas.map(x => x.modelo), ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']);
  assert.match(r.text, /Qual data você prefere/);
});
