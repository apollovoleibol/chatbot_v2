const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const adultComp = { id: 'tc', name: 'Adulto Competitivo', category: 'Adulto', age_min: 17, competitive: true };
const recreativa = { id: 'tr', name: 'Escolinha', category: 'Escolinha', age_min: 8, competitive: false };

function scope({ open = [], teams = [], fetchLog = [] } = {}) {
  const writes = [];
  const c = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) }, Logger: { log() {} }, JSON, Date, Math,
    CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
    Utilities: { formatDate: (d, tz, f) => new Date(d).toISOString().slice(0, 10) },
    UrlFetchApp: {
      fetch: (url, o) => {
        fetchLog.push(url);
        if (o && o.payload) { writes.push(JSON.parse(o.payload)); return { getResponseCode: () => 201, getContentText: () => '[]' }; }
        let body = '[]';
        if (url.includes('/team_open_positions')) body = JSON.stringify(open.map(p => ({ team_id: 'tc', position: p })));
        else if (url.includes('/rest/v1/teams')) body = JSON.stringify(teams);
        return { getResponseCode: () => 200, getContentText: () => body };
      }
    }
  });
  vm.runInContext(fs.readFileSync(__dirname + '/apps-script/BookingConsent.gs', 'utf8') + '\n' + fs.readFileSync(__dirname + '/apps-script/Code.gs', 'utf8'), c);
  c.CHAT_METRICS_CONTEXT = null;
  return { c, writes };
}
const names = list => Array.from(list);

test('posição: equipe não competitiva não pede posição; competitiva exige uma aberta', () => {
  const { c } = scope();
  assert.equal(c.bookingPositionForTeam_(recreativa, [], undefined), null);
  assert.equal(c.bookingPositionForTeam_(adultComp, ['Líbero', 'Ponteiro'], 'libero'), 'Líbero');
  assert.equal(c.bookingPositionForTeam_(adultComp, ['Líbero', 'Ponteiro'], ' PONTEIRA '), 'Ponteiro');
  assert.throws(() => c.bookingPositionForTeam_(adultComp, [], 'Líbero'), /não tem posição aberta/);
  assert.throws(() => c.bookingPositionForTeam_(adultComp, ['Líbero'], null), /Para qual delas/);
  assert.throws(() => c.bookingPositionForTeam_(adultComp, ['Líbero'], 'Goleiro'), /Para qual delas/);
  assert.throws(() => c.bookingPositionForTeam_(adultComp, ['Líbero'], 'Central'), /não está aberta.*Líbero/);
  assert.throws(() => c.bookingPositionForTeam_(adultComp, ['Inventada'], 'Central'), /não tem posição aberta/);
});

test('registrar: equipe competitiva grava a posição escolhida, lida na hora (sem cache); fechada ou ausente não grava', () => {
  let s = scope({ open: ['Líbero', 'Ponteiro'] });
  s.c.buscarEquipeAgendamento_ = () => adultComp;
  const data = { equipe: 'Adulto Competitivo', data: '2027-02-20T19:00', local: 'Ginásio', posicao: 'Líbero' };
  assert.equal(s.c.registrarAgendamento('41911112222', 'Atleta Adulto', data), true);
  assert.equal(s.writes[0].position, 'Líbero'); assert.equal(s.writes[0].team_id, 'tc'); assert.equal(s.writes[0].status, 'CONFIRMED');

  s = scope({ open: ['Líbero'] }); s.c.buscarEquipeAgendamento_ = () => adultComp;
  assert.equal(s.c.registrarAgendamento('41911112222', 'Atleta Adulto', { ...data, posicao: 'Central' }), false);
  assert.equal(s.c.registrarAgendamento('41911112222', 'Atleta Adulto', { ...data, posicao: undefined }), false);
  assert.equal(s.writes.length, 0);

  s = scope({ open: [] }); s.c.buscarEquipeAgendamento_ = () => adultComp;
  assert.equal(s.c.registrarAgendamento('41911112222', 'Atleta Adulto', data), false);
  assert.equal(s.writes.length, 0);

  s = scope(); s.c.buscarEquipeAgendamento_ = () => recreativa;
  assert.throws(() => s.c.registrarAgendamento('41911112222', 'Atleta Adulto', { ...data, equipe: 'Escolinha', nome_menor: null }), /nome completo/, 'equipe de menores segue exigindo os dados do responsável');
  assert.equal(s.writes.length, 0);
});

test('quadro oficial: equipe competitiva mostra as posições abertas; sem posição, fica fechada e sem datas', () => {
  const sched = [{ day: 6, start: '09:00', end: '10:30' }];
  const teams = [
    { id: 'tc', name: 'Adulto Competitivo', category: 'Adulto', competitive: true, age_min: 17, age_max: null, description: 'x', training_schedule: sched, training_locations: { address: 'Rua X' }, team_coaches: [] },
    { id: 'tx', name: 'Base Fechada', category: 'Base', competitive: true, age_min: 13, age_max: 15, description: 'y', training_schedule: sched, training_locations: { address: 'Rua Y' }, team_coaches: [] },
    { id: 'tr', name: 'Escolinha', category: 'Escolinha', competitive: false, age_min: 8, age_max: 12, description: 'z', training_schedule: sched, training_locations: { address: 'Rua Z' }, team_coaches: [] }];
  const { c } = scope({ open: ['Líbero', 'Ponteiro'], teams });
  const quadro = c.obterQuadroDoSupabase();
  const block = name => quadro.split('---').find(b => b.includes('EQUIPE: ' + name)) || '';
  assert.match(block('Adulto Competitivo'), /EQUIPE COMPETITIVA: SIM/); assert.match(block('Adulto Competitivo'), /POSIÇÕES ABERTAS: Líbero, Ponteiro/);
  assert.match(block('Base Fechada'), /AGENDAMENTO: FECHADO/); assert.match(block('Base Fechada'), /DATAS DISPONÍVEIS: indisponível/);
  assert.doesNotMatch(block('Escolinha'), /COMPETITIVA|POSIÇÕES/);
  assert.match(block('Escolinha'), /DATAS DISPONÍVEIS: (?!indisponível)/);
});

test('o assistente é instruído a oferecer só posições abertas, perguntar a posição e enviar "posicao" na tag', () => {
  const { c } = scope();
  c.obterQuadroDoSupabase = () => 'EQUIPE: X';
  const p = c.montarPromptMestre({ name: 'Ana', whatsapp: '4199' }, '2027-02-17', null);
  assert.match(p, /PASSO 2B \(POSIÇÃO/); assert.match(p, /SOMENTE as posições listadas em "POSIÇÕES ABERTAS"/); assert.match(p, /"posicao":"/);
  assert.match(p, /AGENDAMENTO FECHADO/);
});

test('o quadro não fica velho: cache curto e chave nova; o chat mostra a posição do agendamento', () => {
  const code = fs.readFileSync(__dirname + '/apps-script/Code.gs', 'utf8'), html = fs.readFileSync(__dirname + '/index.html', 'utf8');
  assert.match(code, /CACHE_KEY_QUADRO = 'quadro_equipes_v6'/); assert.match(code, /CACHE_TTL_QUADRO = 120/);
  assert.match(html, /ag\.position \? ' · ' \+ ag\.position/);
  assert.match(code, /Posição avaliada/);
});

test('data sem ano dita em dezembro vai para o ano seguinte; data futura não muda; prompt só fala de posição se o quadro disser', () => {
  const { c } = scope();
  c.Utilities.formatDate = (d, tz, f) => { const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
  const realNow = Date.now; const fake = new Date(2026, 11, 1, 18, 0).getTime();
  c.Date = class extends Date { constructor(...a) { if (a.length) super(...a); else super(fake); } static now() { return fake; } };
  assert.equal(c.corrigirAnoFuturo_('2026-02-06T12:30'), '2027-02-06T12:30');
  assert.equal(c.corrigirAnoFuturo_('2026-12-05T12:30'), '2026-12-05T12:30');
  assert.equal(c.corrigirAnoFuturo_('2027-02-06T12:30'), '2027-02-06T12:30');
  assert.equal(c.corrigirAnoFuturo_('lixo'), 'lixo');
  const code = fs.readFileSync(__dirname + '/apps-script/Code.gs', 'utf8');
  assert.match(code, /SÓ fale de posição quando o QUADRO mostrar a linha "EQUIPE COMPETITIVA: SIM"/);
  assert.match(code, /corrigirAnoFuturo_\(sanitizarDataParaISO\(bData\.data\)\)/);
  assert.match(code, /corrigirAnoFuturo_\(sanitizarDataParaISO\(rData\.data\)\)/);
});
