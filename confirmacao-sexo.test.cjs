const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function scope(teams = []) {
  const c = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) }, Logger: { log() {} }, JSON, Date, Math,
    CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
    Utilities: { formatDate: (d) => new Date(d).toISOString().slice(0, 10) },
    UrlFetchApp: {
      fetch: (url) => {
        const body = url.includes('/rest/v1/teams') ? JSON.stringify(teams) : '[]';
        return { getResponseCode: () => 200, getContentText: () => body };
      }
    }
  });
  vm.runInContext(fs.readFileSync(__dirname + '/apps-script/BookingConsent.gs', 'utf8') + '\n' + fs.readFileSync(__dirname + '/apps-script/Code.gs', 'utf8'), c);
  return c;
}
const msg = (role, text) => ({ role, parts: [{ text }] });
const pergunta = msg('model', 'Resumo: Equipe X, sábado 09:00. Você confirma o agendamento?');

test('confirmação: só vale um "sim" logo depois da pergunta de confirmação', () => {
  const c = scope();
  for (const sim of ['Sim', 'sim, confirmo', 'Confirmo!', 'pode sim', 'ok', 'Isso mesmo', 'com certeza', 's']) {
    assert.equal(c.confirmacaoValida_([pergunta, msg('user', sim)]), true, sim);
  }
  for (const nao of ['não', 'Nao, quero outra data', 'n', 'sim, mas não nessa data', 'qual o endereço?', 'sábado']) {
    assert.equal(c.confirmacaoValida_([pergunta, msg('user', nao)]), false, nao);
  }
  // O bot ainda não perguntou: um "sim" anterior não confirma o agendamento
  assert.equal(c.confirmacaoValida_([msg('model', 'Qual data você prefere?'), msg('user', 'sim')]), false);
  assert.equal(c.confirmacaoValida_([msg('user', 'sim')]), false);
  // caso real (…0004): "sim" à pergunta "confirma que é a mãe?" não é o "sim" do agendamento
  assert.equal(c.confirmacaoValida_([msg('model', '1. Você confirma que é a mãe e responsável legal pelo atleta?\n2. Qual o seu nome completo?'), msg('user', 'Sim, sou a mãe. Meu nome é Ana Souza')]), false);
  // variações da pergunta do agendamento que valem
  for (const p of ['Para eu oficializar a vaga, você **confirma** esse agendamento?', 'Confirma a mudança de data?', 'Você confirma este agendamento?'])
    assert.equal(c.confirmacaoValida_([msg('model', p), msg('user', 'sim')]), true, p);
  assert.equal(c.confirmacaoValida_([]), false);
});

test('quadro mostra o SEXO da equipe e o prompt proíbe oferecer equipe do sexo errado e a tag antes do sim', () => {
  const sched = [{ day: 6, start: '09:00', end: '10:30' }];
  const base = { category: 'Base', competitive: false, age_min: 12, age_max: 14, description: '', training_schedule: sched, training_locations: { address: 'Rua' }, team_coaches: [] };
  const c = scope([{ ...base, id: 'f', name: 'Sub Fem', gender: 'F' }, { ...base, id: 'm', name: 'Sub Masc', gender: 'M' }, { ...base, id: 'x', name: 'Mista', gender: 'Misto' }, { ...base, id: 'n', name: 'Sem Sexo', gender: null }]);
  const quadro = c.obterQuadroDoSupabase();
  const block = name => quadro.split('---').find(b => b.includes('EQUIPE: ' + name)) || '';
  assert.match(block('Sub Fem'), /SEXO: FEMININO/);
  assert.match(block('Sub Masc'), /SEXO: MASCULINO/);
  assert.match(block('Mista'), /SEXO: MISTO/);
  assert.match(block('Sem Sexo'), /SEXO: MISTO/);
  c.obterQuadroDoSupabase = () => 'EQUIPE: X';
  const p = c.montarPromptMestre({ name: 'Ana', whatsapp: '4199' }, '2027-02-17', null);
  assert.match(p, /SEXO DA EQUIPE/);
  assert.match(p, /NUNCA ofereça a um menino uma equipe FEMININO/);
  assert.match(p, /É PROIBIDO incluir a tag \[BOOKING\] nesta resposta/);
});

test('equipe pelo nome: exato primeiro; nome parecido só se for único (Pré-equipe ≠ Pré-equipe B)', () => {
  const lista = [
    { id: 'b', name: 'Pré-equipe B (Núcleo Funcel)', training_locations: { address: 'Funcel' } },
    { id: 'p', name: 'Pré-equipe', training_locations: { address: 'Ginásio Apollo' } },
    { id: 'm', name: 'Equipe Masculino' }, { id: 's', name: 'Sub-15/16 Masculino' },
    { id: 'eb', name: 'Escolinha B' }, { id: 'ec', name: 'Escolinha C' }, { id: 'a', name: 'Equipe Armstrong' }];
  const c = scope(lista);
  const id = n => (c.escolherEquipePorNome_(lista, n) || {}).id || null;
  assert.equal(id('Pré-equipe'), 'p'); assert.equal(id('pre-equipe'), 'p'); assert.equal(id('PRÉ-EQUIPE B (NÚCLEO FUNCEL)'), 'b');
  assert.equal(id('Equipe Masculino'), 'm'); assert.equal(id('Masculino'), 'm');
  assert.equal(id('Armstrong'), 'a'); assert.equal(id('Equipe Armstrong'), 'a');
  assert.equal(id('Escolinha'), null, 'ambíguo: não adivinha');
  assert.equal(id(''), null);
  // as funções que gravam usam a mesma regra
  assert.equal(c.buscarTeamId('Pré-equipe'), 'p');
  assert.deepEqual(JSON.parse(JSON.stringify(c.normalizarDadosAgendamento('Pré-equipe'))), { equipe: 'Pré-equipe', local: 'Ginásio Apollo' });
});

test('ano antigo escrito pelo modelo (2025) vai para a próxima ocorrência da data', () => {
  const c = scope();
  c.Utilities.formatDate = d => { const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
  const realNow = Date.now; c.Date.now = () => new Date(2026, 11, 2, 23, 0).getTime();
  try {
    assert.equal(c.corrigirAnoFuturo_('2025-02-06T13:30'), '2027-02-06T13:30');
    assert.equal(c.corrigirAnoFuturo_('2026-02-06T13:30'), '2027-02-06T13:30');
    assert.equal(c.corrigirAnoFuturo_('2027-02-06T13:30'), '2027-02-06T13:30');
  } finally { c.Date.now = realNow; }
});

test('o backup de recuperação corrige o ano e aplica as regras da grade antes de gravar', () => {
  const code = fs.readFileSync(__dirname + '/apps-script/Code.gs', 'utf8');
  assert.match(code, /extracted\.data = corrigirAnoFuturo_\(sanitizarDataParaISO\(extracted\.data\)\)/);
  assert.match(code, /if \(verificarOferta_\(extracted\.equipe, extracted\.data\)\) return \{ status: 'erro' \}/);
});

test('faixa etária do quadro nunca mostra "null"', () => {
  const c = scope();
  assert.equal(c.faixaEtaria_(9, 14), '9 a 14 anos');
  assert.equal(c.faixaEtaria_(17, null), '17 anos ou mais');
  assert.equal(c.faixaEtaria_(null, 12), 'até 12 anos');
  assert.equal(c.faixaEtaria_(null, null), 'todas as idades');
  const sched = [{ day: 6, start: '09:00', end: '10:30' }];
  const q = scope([{ id: 'a', name: 'Armstrong', gender: 'Misto', category: 'Adulto', competitive: false, age_min: 17, age_max: null, description: '', training_schedule: sched, training_locations: { address: 'Rua' }, team_coaches: [] }]).obterQuadroDoSupabase();
  assert.match(q, /IDADES: 17 anos ou mais/); assert.doesNotMatch(q, /null/);
});

test('a tag BOOKING sem confirmação não grava nem cai no backup de recuperação', () => {
  const code = fs.readFileSync(__dirname + '/apps-script/Code.gs', 'utf8');
  assert.match(code, /bookingMatch && modoNovo && !confirmacaoValida_\(history\)/);
  assert.match(code, /!tagProcessada && !bookingDescartado && confirmacaoValida_\(history\) && \/confirmado/);
});
