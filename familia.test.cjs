const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

// Família com mais de um atleta no mesmo WhatsApp (exceção): o prompt só cresce quando a família diz que são vários,
// o servidor controla quem já foi agendado, e a tela "Seus atletas" separa os resultados de cada um.
const PHONE = '(41) 99999-1111';
function scope({ tryouts = [], athletes = [] } = {}) {
  const p = n => String(n).padStart(2, '0');
  const c = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) }, Logger: { log() {} }, JSON, Math,
    CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
    Utilities: { formatDate: (d, tz, f) => f === 'yyyy' ? String(d.getFullYear()) : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` },
    UrlFetchApp: { fetch: url => {
      const body = url.includes('/rest/v1/tryouts') ? tryouts : url.includes('/rest/v1/athletes') ? athletes : [];
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(body) };
    } }
  });
  vm.runInContext(fs.readFileSync(__dirname + '/apps-script/BookingConsent.gs', 'utf8') + '\n' + fs.readFileSync(__dirname + '/apps-script/Code.gs', 'utf8'), c);
  c.CHAT_METRICS_CONTEXT = null;
  c.obterQuadroDoSupabase = () => 'EQUIPE: Collins\n---\n';
  c.buscarDetalhesEquipeDoSupabase = n => ({ equipe: n });
  c.buscarDadosChatSupabase = () => ({ history: [], fase: 'inicio' });
  return c;
}
const msg = (role, text) => ({ role, parts: [{ text }] });
const ana = { id: 'A', status: 'CONFIRMED', whatsapp_phone: '5541999991111', name: 'Maria Souza', minor_name: 'Ana Souza', target_team: 'Collins', scheduled_at: '2099-01-20T18:00', created_at: '2026-12-01',
  booking_consent: { guardianName: 'Maria Souza', guardianPhone: '41999991111', guardianRelationship: 'PARENT', declaredBy: 'GUARDIAN' } };

test('sinal de mais de um atleta: só quando a família diz', () => {
  const c = scope();
  for (const t of ['Tenho dois filhos', 'quero agendar meus filhos', 'são gêmeos', 'e o irmão dela também', 'minhas filhas querem jogar', 'agendar os dois', 'três crianças', 'agora o outro filho'])
    assert.ok(c.sinalVariosAtletas_(t), t);
  for (const t of ['Quero agendar para meu filho', 'tenho 12 anos', 'minha filha tem 2 anos', 'Collins às 18h', 'quero agendar para meu irmão'])
    assert.ok(!c.sinalVariosAtletas_(t), t);
  assert.equal(c.quantidadeAtletasCitada_('tenho dois filhos'), 2);
  assert.equal(c.quantidadeAtletasCitada_('são trigêmeos'), 3);
  assert.equal(c.quantidadeAtletasCitada_('meus filhos'), null);
});

test('estado da família: o convite abre o próximo agendamento; "não, só isso" fecha', () => {
  const c = scope();
  const base = [msg('user', 'Oi, tenho dois filhos'), msg('model', 'Agendamento confirmado!\n\n' + c.CONVITE_PROXIMO_ATLETA)];
  assert.equal(c.estadoFamilia_(base.concat(msg('user', 'Pedro Souza, 10 anos')), [ana]).proximo, true);
  assert.equal(c.estadoFamilia_(base.concat(msg('user', 'Não, só isso, obrigada')), [ana]).proximo, false);
  // sem ninguém ativo, não há "próximo": é o agendamento normal (com o lembrete de um por vez)
  const s = c.estadoFamilia_([msg('user', 'tenho dois filhos')], []);
  assert.equal(s.pediu, true); assert.equal(s.proximo, false); assert.equal(s.quantidade, 2);
  // conversa comum: nada muda
  assert.deepEqual(JSON.parse(JSON.stringify(c.estadoFamilia_([msg('user', 'quero reagendar')], [ana]))), { pediu: false, quantidade: null, proximo: false });
});

test('custo: o prompt comum não muda; o bloco da família só entra quando ela pede', () => {
  const c = scope();
  const comum = c.montarPromptMestre({ name: 'Maria Souza' }, '2026-12-02', null, { pediu: false }, []);
  assert.doesNotMatch(comum, /MAIS DE UM ATLETA/);
  const fam = c.montarPromptMestre({ name: 'Maria Souza' }, '2026-12-02', null, { pediu: true }, [ana]);
  const bloco = fam.length - comum.length;
  assert.ok(bloco > 0 && bloco < 700, 'bloco curto: ' + bloco + ' caracteres');
  assert.match(fam, /Ana Souza \(Collins/); assert.match(fam, /Responsável já informado: Maria Souza, PAI_MAE, WhatsApp 41999991111, quem_agenda RESPONSAVEL/);
  // reagendamento de um atleta só: o mesmo texto de antes + uma linha
  const reag = c.montarPromptMestre({ name: 'Maria Souza' }, '2026-12-02', [ana], { pediu: false }, [ana]);
  assert.match(reag, /"id":"A"/); assert.match(reag, /\[OUTRO_ATLETA\]/); assert.doesNotMatch(reag, /mais de um atleta/);
  // chamada antiga (um objeto) continua aceita
  assert.match(c.montarPromptMestre({ name: 'x' }, '2026-12-02', ana), /"id":"A"/);
  // dois ativos: lista cada atleta com o seu id
  const dois = c.montarPromptMestre({ name: 'x' }, '2026-12-02', [ana, { ...ana, id: 'B', minor_name: 'Pedro Souza' }], { pediu: false }, []);
  assert.match(dois, /Ana Souza: "Collins".*\(id A\)/); assert.match(dois, /Pedro Souza: "Collins".*\(id B\)/);
});

test('fase 1: o irmão de um atleta matriculado não aparece como cadastrado', () => {
  const pedro = { ...ana, id: 'B', minor_name: 'Pedro Souza', status: 'APPROVED', created_at: '2026-12-02', athlete_id: null };
  const anaMat = { ...ana, status: 'ENROLLED', athlete_id: 'ath-ana' };
  const c = scope({ tryouts: [pedro, anaMat], athletes: [{ id: 'ath-ana', full_name: 'Ana Souza', phone: null, parent_phone: '41999991111' }] });
  const d = c.carregarDadosIniciais(PHONE);
  assert.equal(d.agendamento.id, 'B'); assert.equal(d.isCadastrado, false, 'a matrícula do Pedro abre');
  assert.equal(d.atletas.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(d.atletas.map(a => [a.atleta, a.isCadastrado]))), [['Pedro Souza', false], ['Ana Souza', true]]);
  // ficha com o nome do meio continua reconhecida
  assert.equal(c.tryoutCadastrado_(pedro, [{ full_name: 'Pedro Henrique Souza' }]), true);
});

test('um atleta só: nada muda (sem lista) e o cadastro por ficha continua', () => {
  const c = scope({ tryouts: [{ ...ana, status: 'APPROVED' }], athletes: [{ id: 'x', full_name: 'Ana Maria Souza', phone: '41999991111' }] });
  const d = c.carregarDadosIniciais(PHONE);
  assert.equal(d.atletas.length, 0); assert.equal(d.isCadastrado, true);
});

test('lista da família: um cartão por atleta, sem resultados antigos de outros ciclos', () => {
  const c = scope();
  const antigo = { ...ana, id: 'old', minor_name: 'Rui Souza', status: 'REJECTED', scheduled_at: '2025-03-01T10:00', created_at: '2025-02-01' };
  const reag = { ...ana, id: 'A0', created_at: '2026-11-01' };
  const lista = c.atletasDaFamilia_([ana, reag, antigo], [], '2026-12-02');
  assert.deepEqual(JSON.parse(JSON.stringify(lista.map(a => a.id))), ['A']);
});

function chat(c, { history, gemini, ativos }) {
  const writes = [];
  c.buscarDadosChatlogs = () => ({ fase: 'inicio', mensagensHoje: 0 });
  c.salvarHistoricoSupabase = () => {}; c.enviarEmailAgendamento = () => {};
  c.obterAgendamentosDoTelefone = () => ativos;
  c.chamarGemini = payload => { chat.prompt = payload.system_instruction.parts[0].text; return { candidates: [{ content: { parts: [{ text: gemini }] } }] }; };
  c.normalizarDadosAgendamento = () => null; c.verificarOferta_ = () => null;
  c.buscarEquipeAgendamento_ = () => ({ id: 't', name: 'Collins', category: 'Sub-13', age_min: 10, competitive: false });
  c.registrarAgendamento = (w, n, d) => { writes.push(d); c.BOOKING_LAST_RESULT = { name: 'Maria Souza' }; return true; };
  return { r: c.processChatMessage(history, { name: 'Maria Souza', whatsapp: PHONE }), writes };
}
const CONFIRMA = [msg('model', 'Resumo: Equipe Collins, 20/01 às 18h. Você confirma o agendamento?'), msg('user', 'sim')];
const tag = nome => 'Agendamento confirmado! [BOOKING]{"equipe":"Collins","data":"2099-01-20T18:00","local":"x","nome_menor":"' + nome + '","quem_agenda":"RESPONSAVEL","nome_responsavel":"Maria Souza","whatsapp_responsavel":"41999991111","relacao":"PAI_MAE","posicao":null}[/BOOKING]';

test('chat: o primeiro atleta de uma família ganha o convite para o próximo', () => {
  const c = scope();
  const { r, writes } = chat(c, { history: [msg('user', 'quero agendar meus filhos'), msg('user', 'ana souza'), ...CONFIRMA], gemini: tag('Ana Souza'), ativos: [] });
  assert.equal(writes.length, 1); assert.ok(r.text.endsWith(c.CONVITE_PROXIMO_ATLETA)); assert.equal(r.confetti, true);
  assert.match(chat.prompt, /MAIS DE UM ATLETA/);
});

test('chat: depois do convite, o segundo atleta é gravado; com a quantidade atingida, sem novo convite', () => {
  const c = scope();
  const history = [msg('user', 'tenho dois filhos'), msg('model', 'ok\n\n' + c.CONVITE_PROXIMO_ATLETA), msg('user', 'Pedro Souza, 11 anos'), ...CONFIRMA];
  const { r, writes } = chat(c, { history, gemini: tag('Pedro Souza'), ativos: [ana] });
  assert.equal(writes.length, 1); assert.equal(writes[0].nome_menor, 'Pedro Souza');
  assert.ok(!r.text.includes(c.CONVITE_PROXIMO_ATLETA));
  assert.match(chat.prompt, /NÃO agende de novo\): Ana Souza/);
});

test('chat: tag BOOKING antes do "sim" não grava; o bot só pergunta se a pessoa confirma', () => {
  const c = scope();
  const { r, writes } = chat(c, { history: [msg('user', 'quero agendar meus filhos'), msg('model', 'Qual data?'), msg('user', 'dia 20')], gemini: 'Resumo: Collins, 20/01. Você confirma o agendamento? ' + tag('Ana Souza').replace('Agendamento confirmado! ', ''), ativos: [] });
  assert.equal(writes.length, 0); assert.match(r.text, /confirma o agendamento\?$/); assert.doesNotMatch(r.text, /BOOKING/); assert.equal(r.confetti, false);
});

test('chat: "dados confirmados" antes da data não dispara o backup de recuperação', () => {
  const c = scope();
  const texto = 'Seus dados estão confirmados! Para o agendamento, qual data você prefere?';
  const { r, writes } = chat(c, { history: [msg('user', 'quero agendar meu filho'), msg('model', 'Qual o nome dele?'), msg('user', 'Ana Souza, sou a mãe')], gemini: texto, ativos: [] });
  assert.equal(writes.length, 0); assert.equal(r.text, texto);
});

test('chat: atleta já agendado não é gravado de novo', () => {
  const c = scope();
  const history = [msg('user', 'meus filhos'), msg('model', c.CONVITE_PROXIMO_ATLETA), msg('user', 'sim'), ...CONFIRMA];
  const { r, writes } = chat(c, { history, gemini: tag('Ana Souza'), ativos: [ana] });
  assert.equal(writes.length, 0); assert.match(r.text, /Ana Souza já está agendado/); assert.equal(r.confetti, false);
});

test('chat: conversa comum de quem já tem agendamento continua sendo de reagendamento', () => {
  const c = scope();
  const { r, writes } = chat(c, { history: [msg('user', 'quero agendar de novo')], gemini: tag('Ana Souza'), ativos: [ana] });
  assert.equal(writes.length, 0); assert.match(chat.prompt, /JÁ POSSUI um agendamento ativo/);
  // pedido de outro atleta vira o início do próximo agendamento (texto fixo)
  const o = chat(scope(), { history: [msg('user', 'quero agendar minha sobrinha também')], gemini: '[OUTRO_ATLETA]', ativos: [ana] });
  assert.equal(o.r.text, c.INICIO_PROXIMO_ATLETA); assert.equal(o.r.confetti, false);
  const prox = c.estadoFamilia_([msg('user', 'x'), msg('model', c.INICIO_PROXIMO_ATLETA), msg('user', 'Bia Lima, 9 anos')], [ana]);
  assert.equal(prox.proximo, true);
});

test('reagendamento direto aceita o agendamento de qualquer atleta da família, nunca de outro número', () => {
  const pedro = { ...ana, id: 'B', minor_name: 'Pedro Souza', reschedule_count: 0 };
  const c = scope();
  c.obterAgendamentosDoTelefone = () => [pedro, ana];
  const patched = [];
  c.UrlFetchApp.fetch = (url, o) => { if (o && o.method === 'patch') patched.push(url); return { getResponseCode: () => 200, getContentText: () => '[]' }; };
  c.buscarTeamId = () => 't'; c.BOOKING_CONTACT_PHONE = PHONE;
  assert.equal(c.processarReagendamentoDireto('A', PHONE, '2099-02-01T18:00').sucesso, true);
  assert.match(patched[0], /id=eq\.A/);
  assert.equal(c.processarReagendamentoDireto('Z', PHONE, '2099-02-01T18:00').sucesso, false);
});

// ---- tela "Seus atletas" ----
function front() {
  const window = {};
  vm.runInContext(fs.readFileSync(__dirname + '/familia.js', 'utf8'), vm.createContext({ window, Date, Number, String, Object }));
  return window.FamiliaApollo;
}

test('tela: situação de cada atleta em uma linha', () => {
  const f = front(), agora = new Date(2026, 11, 2).getTime();
  assert.equal(f.situacao({ status: 'CONFIRMED', scheduled_at: '2027-01-20T18:00' }, agora).rotulo, 'Teste em 20/01 às 18h');
  assert.equal(f.situacao({ status: 'PENDING', minor_name: 'x', scheduled_at: '2027-01-20T18:30' }, agora).rotulo, 'Teste em 20/01 · aguardando o responsável');
  assert.equal(f.situacao({ status: 'CONFIRMED', scheduled_at: '2026-11-20T18:00' }, agora).rotulo, 'Aguardando o resultado do teste');
  assert.equal(f.situacao({ status: 'APPROVED' }, agora).rotulo, 'Aprovado(a) · fazer a matrícula');
  assert.equal(f.situacao({ status: 'APPROVED', isCadastrado: true }, agora).rotulo, 'Matriculado(a)');
  assert.equal(f.situacao({ status: 'REJECTED' }, agora).rotulo, 'Não aprovado(a) desta vez');
  const html = f.cartoesHtml([{ atleta: 'Ana <b>', status: 'APPROVED', target_team: 'Collins' }], agora);
  assert.match(html, /Ana &lt;b&gt;/); assert.match(html, /data-atleta="0"/);
  const d = f.dadosDoAtleta({ history: [1], atletas: [] }, { id: 'B', status: 'APPROVED', isCadastrado: false });
  assert.equal(d.agendamento.id, 'B'); assert.equal(d.statusTryout, 'APPROVED'); assert.equal(d.isCadastrado, false); assert.equal(d.history.length, 1);
});

test('index.html: carrega a tela, só com dois ou mais atletas, e o rascunho do cadastro é por atleta', () => {
  const html = fs.readFileSync(__dirname + '/index.html', 'utf8');
  assert.match(html, /<script src="familia\.js\?v=1"><\/script>/);
  assert.ok(html.includes('id="atletas-view"') && html.includes('id="btnSeusAtletas"'));
  assert.ok(html.includes('dados.atletas.length >= 2'));
  assert.ok(html.includes("fwTryoutId === (agAtual && agAtual.id)"));
  assert.ok(html.includes("document.getElementById('v2PendingPay')?.remove();"));
});

test('irmãos com nome composto são atletas diferentes (gêmeas Ana Clara e Ana Luiza)', () => {
  const c = scope();
  assert.equal(c.mesmoAtleta_('Ana Clara Souza', 'Ana Luiza Souza'), false);
  assert.equal(c.mesmoAtleta_('João Pedro Souza', 'João Vitor Souza'), false);
  assert.equal(c.mesmoAtleta_('Pedro Souza', 'Pedro Henrique Souza'), true);
  assert.equal(c.mesmoAtleta_('ana  clara SOUZA', 'Ana Clara Souza'), true);
  const clara = { ...ana, id: 'C1', minor_name: 'Ana Clara Souza' }, luiza = { ...ana, id: 'L1', minor_name: 'Ana Luiza Souza', created_at: '2026-12-02' };
  assert.equal(c.atletasDaFamilia_([luiza, clara], [], '2026-12-02').length, 2, 'um cartão para cada');
  assert.equal(c.tryoutCadastrado_({ ...luiza, status: 'APPROVED' }, [{ full_name: 'Ana Clara Souza' }]), false, 'a ficha da irmã não conta');
  const history = [msg('user', 'são gêmeas'), msg('model', c.CONVITE_PROXIMO_ATLETA), msg('user', 'sim, a ana luiza souza'), ...CONFIRMA];
  const { writes } = chat(c, { history, gemini: tag('Ana Luiza Souza'), ativos: [clara] });
  assert.equal(writes.length, 1, 'a segunda gêmea é agendada');
});

test('responsável: o prompt pergunta se é o mesmo antes de reaproveitar', () => {
  const c = scope();
  const fam = c.montarPromptMestre({ name: 'x' }, '2026-12-02', null, { pediu: true }, [ana]);
  assert.match(fam, /pergunte uma vez se o responsável é o mesmo; se SIM, reaproveite esses dados; se NÃO, siga o PASSO 3/);
  const comum = c.montarPromptMestre({ name: 'x' }, '2026-12-02', null, { pediu: false }, []);
  console.log('# bloco da família: ' + (fam.length - comum.length) + ' caracteres; sem ninguém agendado: ' + (c.montarPromptMestre({ name: 'x' }, '2026-12-02', null, { pediu: true }, []).length - comum.length));
});

test('o cartão leva a linha inteira do agendamento (a matrícula lê o WhatsApp e o consentimento)', () => {
  const c = scope();
  const [a] = c.atletasDaFamilia_([ana], [], '2026-12-02');
  assert.equal(a.whatsapp_phone, ana.whatsapp_phone); assert.equal(a.booking_consent.guardianName, 'Maria Souza'); assert.equal(a.atleta, 'Ana Souza');
});

test('o convite continua valendo depois de 8 mensagens (o "não, outra data" não derruba o segundo filho no reagendamento)', () => {
  const c = scope();
  const agora = new Date().toISOString(), velho = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
  const conv = ts => ({ role: 'model', parts: [{ text: 'Agendamento confirmado!\n\n' + c.CONVITE_PROXIMO_ATLETA }], timestamp: ts });
  const resto = ['O de 17 é Pedro Souza', 'ok', 'Pré-equipe', 'ok', '13 de fevereiro', 'Você confirma o agendamento?', 'Não, prefiro dia 20', 'Você confirma o agendamento?', 'Sim']
    .map((t, i) => msg(i % 2 ? 'model' : 'user', t));
  // caso real do teste com o número …0002: o "sim" era a 9ª mensagem depois do convite
  assert.equal(c.estadoFamilia_([msg('user', 'tenho dois filhos'), conv(agora), ...resto], [ana]).proximo, true);
  // sem quantidade informada, convite de 3 horas atrás já não vale (volta ao reagendamento)
  assert.equal(c.estadoFamilia_([msg('user', 'quero agendar meus filhos'), conv(velho), ...resto], [ana]).proximo, false);
  // com a quantidade informada e faltando atleta, vale mesmo depois de 3 horas
  assert.equal(c.estadoFamilia_([msg('user', 'tenho dois filhos'), conv(velho), ...resto], [ana]).proximo, true);
  // mensagem sem hora (histórico antigo): limite de 30 mensagens
  assert.equal(c.conviteRecente_({}, 30), true); assert.equal(c.conviteRecente_({}, 31), false);
});

test('família que já agendou a quantidade que disse volta ao reagendamento', () => {
  const c = scope();
  const pedro = { ...ana, id: 'B', minor_name: 'Pedro Souza' };
  const h = [msg('user', 'tenho dois filhos'), msg('model', c.CONVITE_PROXIMO_ATLETA), msg('user', 'Pedro Souza'), msg('model', 'Agendamento confirmado!'), msg('user', 'quero reagendar a Ana')];
  assert.equal(c.estadoFamilia_(h, [pedro, ana]).proximo, false);
});

// Casos dos testes reais de 03/12/2026 (conversas picadas, …0006 e …0007)
test('real: tag BOOKING junto com o pedido do nome do filho não grava nem ganha um segundo "confirma?"', () => {
  const c = scope();
  const pedeNome = 'Como ele é menor de idade, o agendamento será feito em seu nome. Por favor, informe o **nome completo** do seu filho?';
  const { r, writes } = chat(c, { history: [msg('user', 'meus filhos'), msg('model', 'Qual turma?'), msg('user', 'a masculina')], gemini: pedeNome + ' ' + tag('null').replace('Agendamento confirmado! ', ''), ativos: [] });
  assert.equal(writes.length, 0); assert.equal(r.text, pedeNome); assert.doesNotMatch(r.text, /confirma\*\* o agendamento/);
});

test('real: o modelo já passou para o próximo filho; o servidor não acrescenta o convite (seriam duas perguntas)', () => {
  const c = scope();
  const continua = 'Agendamento confirmado! 🏐\n\n\n\nAgora o seu filho de 16 anos. Qual dessas turmas você prefere para ele? ' + tag('Ana Souza').replace('Agendamento confirmado! ', '');
  const { r, writes } = chat(c, { history: [msg('user', 'um tem 12 e o outro 16'), msg('user', 'ana souza'), ...CONFIRMA], gemini: continua, ativos: [] });
  assert.equal(writes.length, 1);
  assert.ok(!r.text.includes(c.CONVITE_PROXIMO_ATLETA));
  assert.doesNotMatch(r.text, /\n{3,}/, 'sem linhas em branco sobrando');
});

test('real: avó responsável legal conversa com o próprio número; prompt não pede o WhatsApp de quem conversa', () => {
  const c = scope();
  const p = c.montarPromptMestre({ name: 'Sonia Ribeiro', whatsapp: '11900000007' }, '2026-12-03', null);
  assert.match(p, /"meus netos"/); assert.match(p, /Você é o\(a\) responsável legal por ele\(a\)\?/);
  assert.match(p, /relacao RESPONSAVEL_LEGAL/);
  assert.match(p, /JÁ É CONHECIDO \(11900000007\): NUNCA peça esse número/);
  assert.match(p, /"agendado" ou "alterado" nesta etapa/);
  // e o servidor aceita: responsável legal, telefone desta conversa
  const b = c.bookingForTeam_({ id: 't', name: 'Escolinha C', category: 'Escolinha', age_min: 9 }, 'Sonia Ribeiro',
    { quem_agenda: 'RESPONSAVEL', nome_menor: 'Beatriz Ribeiro Santos', relacao: 'RESPONSAVEL_LEGAL' }, '11900000007');
  assert.equal(b.name, 'Sonia Ribeiro'); assert.equal(b.booking_consent.guardianPhone, '11900000007'); assert.equal(b.booking_consent.guardianRelationship, 'LEGAL_GUARDIAN');
});

test('real (…0008): o modelo diz "confirmado" sem perguntar; nada é gravado e o servidor pergunta com o resumo da tag', () => {
  const c = scope();
  const falso = 'Perfeito, Sonia! Agendamento do **Lucas Ribeiro Santos** para a **Pré-equipe** confirmado para o dia **13 de fevereiro**.\n\nTudo certo com os agendamentos dos seus netos! Posso ajudar em algo mais? ' +
    '[BOOKING]{"equipe":"Pré-equipe","data":"2027-02-13T12:30","local":"x","nome_menor":"Lucas Ribeiro Santos","quem_agenda":"RESPONSAVEL","relacao":"RESPONSAVEL_LEGAL","posicao":null}[/BOOKING]';
  const hist = [msg('user', 'meus netos'), msg('model', 'Qual dessas datas você prefere para o Lucas?'), msg('user', 'entao dia 13')];
  const { r, writes } = chat(c, { history: hist, gemini: falso, ativos: [] });
  assert.equal(writes.length, 0); assert.equal(r.confetti, false);
  assert.doesNotMatch(r.text, /confirmado|Tudo certo/);
  assert.match(r.text, /Lucas Ribeiro Santos/); assert.match(r.text, /Pré-equipe/); assert.match(r.text, /13\/02\/2027 às 12:30/);
  assert.match(r.text, /confirma\*\* o agendamento\?$/);
  // e o "sim" seguinte vale como confirmação
  assert.equal(c.confirmacaoValida_([msg('model', r.text), msg('user', 'sim')]), true);
  // sem a tag, a mesma frase também não passa
  const semTag = chat(c, { history: hist, gemini: falso.replace(/\[BOOKING\][\s\S]*$/, ''), ativos: [] });
  assert.equal(semTag.writes.length, 0); assert.match(semTag.r.text, /não gravei/);
  // resumo "Agendado para o dia 13 ... Você confirma o agendamento?" (sem tag) fica como está
  const resumo = 'Agendado para o dia **13 de fevereiro**.\n\nVocê confirma o agendamento?';
  assert.equal(chat(c, { history: hist, gemini: resumo, ativos: [] }).r.text, resumo);
});

test('real (…0013): reagendar só grava depois do "sim", uma vez, e o servidor diz o que ficou gravado', () => {
  const reag = data => 'Pronto, data alterada! [REAGENDAR]{"id":"A","equipe":"Collins","data":"' + data + '","local":"x"}[/REAGENDAR]';
  const run = (history, data) => {
    const c = scope(); const patches = [];
    c.atualizarAgendamentoExistente = (d, n) => { patches.push([d.data, n]); return true; };
    const out = chat(c, { history, gemini: reag(data), ativos: [ana] });
    return { ...out, patches };
  };
  // sem a pergunta de confirmação antes: não grava, pergunta com o resumo
  let o = run([msg('user', 'muda a da ana pro dia 27')], '2099-01-27T18:00');
  assert.equal(o.patches.length, 0); assert.match(o.r.text, /confirma\*\* a mudança de data\?$/); assert.match(o.r.text, /27\/01\/2099 às 18:00/);
  // com o "isso" à pergunta: grava uma vez e responde com o que ficou
  o = run([msg('model', 'Ana para o dia 27 de janeiro. Confirma a mudança de data?'), msg('user', 'isso')], '2099-01-27T18:00');
  assert.equal(o.patches.length, 1); assert.match(o.r.text, /^✅ Data alterada! \*\*Ana Souza\*\*: \*\*Collins\*\*, 27\/01\/2099 às 18:00/);
  assert.doesNotMatch(o.r.text, /Confirma/);
  // mesma data e turma que já estão gravadas: não grava de novo (não gasta reagendamento)
  o = run([msg('model', 'Ana no dia 20/01. Confirma a mudança de data?'), msg('user', 'sim')], '2099-01-20T18:00');
  assert.equal(o.patches.length, 0); assert.match(o.r.text, /Já estava assim, nada mudou/);
});

test('real (…0013): [OUTRO_ATLETA] responde de novo no modo de novo agendamento, sem repetir a pergunta da idade', () => {
  const c = scope(); let n = 0; const prompts = [];
  c.buscarDadosChatlogs = () => ({ fase: 'inicio', mensagensHoje: 0 });
  c.salvarHistoricoSupabase = () => {}; c.obterAgendamentosDoTelefone = () => [ana];
  c.chamarGemini = p => { prompts.push(p.system_instruction.parts[0].text); n++; return { candidates: [{ content: { parts: [{ text: n === 1 ? '[OUTRO_ATLETA]' : 'Ótimo! Como ela tem 11 anos, na Escolinha C. Qual o nome completo dela?' }] } }] }; };
  const r = c.processChatMessage([msg('user', 'agora quero marcar a outra')], { name: 'Maria Souza', whatsapp: PHONE });
  assert.equal(n, 2); assert.match(prompts[0], /JÁ POSSUI um agendamento ativo/); assert.match(prompts[1], /MÁQUINA DE PASSOS/);
  assert.ok(r.text.startsWith(c.INICIO_PROXIMO_CURTO)); assert.match(r.text, /Qual o nome completo dela\?/); assert.doesNotMatch(r.text, /Qual a idade/);
  // a próxima mensagem já é tratada como agendamento de mais um atleta
  assert.equal(c.estadoFamilia_([msg('user', 'x'), msg('model', r.text), msg('user', 'Bia Souza')], [ana]).proximo, true);
});

test('real (…0013, v139): a tag do reagendamento precisa bater com a pergunta confirmada (atleta e dia)', () => {
  const luiza = { ...ana, id: 'L', minor_name: 'Luiza Rocha', scheduled_at: '2099-02-09T18:00', target_team: 'Collins' };
  const lara = { ...ana, id: 'R', minor_name: 'Lara Rocha', scheduled_at: '2099-02-02T18:00', target_team: 'Collins' };
  const run = (pergunta, tagId, data) => {
    const c = scope(); const patches = [];
    c.atualizarAgendamentoExistente = d => { patches.push(d); return true; };
    const out = chat(c, { history: [msg('model', pergunta), msg('user', 'isso')], gemini: '[REAGENDAR]{"id":"' + tagId + '","equipe":"Collins","data":"' + data + '","local":"x"}[/REAGENDAR]', ativos: [luiza, lara] });
    return { ...out, patches };
  };
  const pergunta = 'Vamos ajustar a **Lara Rocha** para o dia 5 de fevereiro, às 18h00. Confirma a mudança de data?';
  // tag veio com a Luiza e o dia 9: não altera nada e pede de novo
  let o = run(pergunta, 'L', '2099-02-09T18:00');
  assert.equal(o.patches.length, 0); assert.match(o.r.text, /me confundi aqui e não alterei nada/); assert.doesNotMatch(o.r.text, /Data alterada/);
  // tag certa: Lara no dia 5
  o = run(pergunta, 'R', '2099-02-05T18:00');
  assert.equal(o.patches.length, 1); assert.match(o.r.text, /Data alterada! \*\*Lara Rocha\*\*: \*\*Collins\*\*, 05\/02\/2099/);
  // Lara, mas o dia errado
  o = run(pergunta, 'R', '2099-02-09T18:00');
  assert.equal(o.patches.length, 0); assert.match(o.r.text, /me confundi/);
});

test('real (…0023): "são 3" dá quantidade; o modelo emendou o próximo filho sem convite e a conversa segue no novo agendamento', () => {
  const c = scope();
  assert.equal(c.quantidadeAtletasCitada_('sao 3'), 3);
  assert.equal(c.quantidadeAtletasCitada_('tenho 4'), 4);
  assert.equal(c.quantidadeAtletasCitada_('os três'), 3);
  const julia = { ...ana, id: 'J', minor_name: 'Julia Alves Souza' };
  const cauaHist = [msg('user', 'quero colocar meus filhos no volei'), msg('user', 'sao 3'),
    msg('model', 'Agendamento confirmado! 🎉\n\nAgora vamos para o próximo: o **Cauã** (16 anos). Qual dessas turmas você prefere para o Cauã?')];
  // 1 de 3 agendado: a escolha da turma do Cauã é novo agendamento, sem passar pelo [OUTRO_ATLETA]
  const s = c.estadoFamilia_(cauaHist.concat(msg('user', 'a do sabado tb pq ja vou estar la')), [julia]);
  assert.equal(s.quantidade, 3); assert.equal(s.proximo, true);
  // pedido de mudança continua indo para o reagendamento
  assert.equal(c.estadoFamilia_(cauaHist.concat(msg('user', 'antes, muda a julia pro dia 20')), [julia]).proximo, false);
  assert.equal(c.estadoFamilia_(cauaHist.concat(msg('user', 'não, era só ela')), [julia]).proximo, false);
  // os três agendados: fim, sem convite para mais um
  const tres = [julia, { ...julia, id: 'C' }, { ...julia, id: 'L' }];
  assert.equal(c.estadoFamilia_(cauaHist.concat(msg('user', 'ok')), tres).proximo, false);
});

test('real (…0023): a mãe é a responsável de todos os filhos; o prompt proíbe perguntar de novo', () => {
  const c = scope();
  const p = c.montarPromptMestre({ name: 'Fernanda Alves', whatsapp: '11900000023' }, '2026-12-03', null, { pediu: true, quantidade: 3 }, [], []);
  assert.match(p, /TODOS os filhos da conversa/);
});

test('família incompleta: pedido de mudança de um filho já agendado fica no reagendamento até o "isso"', () => {
  const c = scope();
  const julia = { ...ana, id: 'J', minor_name: 'Julia Alves Souza' };
  const h = [msg('user', 'quero colocar meus filhos no volei'), msg('user', 'sao 3'),
    msg('model', 'Agendamento confirmado! Agora vamos para o Cauã (16 anos). Qual turma?'),
    msg('user', 'a julia tem dentista dia 13'),
    msg('model', 'Sem problemas! Nova data da Julia: 👉 20 de fevereiro. Confirma a mudança de data?'), msg('user', 'isso')];
  assert.equal(c.estadoFamilia_(h.slice(0, 4), [julia]).proximo, false, 'fala de filho já agendado');
  assert.equal(c.estadoFamilia_(h, [julia]).proximo, false, 'confirmação da nova data');
  // e o filho novo continua no novo agendamento
  assert.equal(c.estadoFamilia_(h.slice(0, 3).concat(msg('user', 'pre equipe')), [julia]).proximo, true);
  assert.equal(c.estadoFamilia_(h.slice(0, 3).concat(msg('user', 'o caua vai na pre equipe')), [julia]).proximo, true);
});

test('real (…0027): o servidor não grava nome com sobrenome inventado; pede o nome completo', () => {
  const c = scope();
  const history = [msg('user', 'a julia tem 10, o caua 16 e a lara 13'), msg('user', 'julia alves souza'), ...CONFIRMA];
  const { r, writes } = chat(c, { history, gemini: tag('Cauã Alves'), ativos: [] });
  assert.equal(writes.length, 0);
  assert.match(r.text, /nome completo\*\* de Cauã/);
});
