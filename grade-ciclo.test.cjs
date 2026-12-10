const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

// Grade por ciclo (migração 067 do Huddle): cada data usa a grade do seu ano; equipe sem treinos no ciclo some do quadro.
function scope({ now, grades = [], teams = [], desde = null }) {
  const p = n => String(n).padStart(2, '0');
  const fake = now.getTime();
  const c = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) }, Logger: { log() {} }, JSON, Math,
    CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {} }) },
    Utilities: { formatDate: (d, tz, f) => f === 'yyyy' ? String(d.getFullYear()) : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` },
    UrlFetchApp: {
      fetch: url => {
        let body = '[]';
        if (url.includes('/team_season_schedules')) body = JSON.stringify(grades);
        else if (url.includes('/rest/v1/seasons')) body = JSON.stringify(desde ? [{ trainings_from: desde }] : []);
        else if (url.includes('/rest/v1/teams')) body = JSON.stringify(teams);
        return { getResponseCode: () => 200, getContentText: () => body };
      }
    }
  });
  c.Date = class extends Date { constructor(...a) { if (a.length) super(...a); else super(fake); } static now() { return fake; } };
  vm.runInContext(fs.readFileSync(__dirname + '/apps-script/BookingConsent.gs', 'utf8') + '\n' + fs.readFileSync(__dirname + '/apps-script/Code.gs', 'utf8'), c);
  c.CHAT_METRICS_CONTEXT = null;
  return c;
}
const MON_1800 = [{ day: 1, start: '18:00', end: '19:00' }], TUE_1700 = [{ day: 2, start: '17:00', end: '18:00' }];

test('cada data usa a grade do seu ciclo: virada de 2026 para 2027', () => {
  const c = scope({ now: new Date(2026, 11, 28, 8, 0) }); // segunda, 28/12/2026
  const d = Array.from(c.calcularProximasDatas(MON_1800, [], { 2027: TUE_1700 }));
  assert.equal(d[0], '5 de janeiro, 17h00 às 18h00', 'sem treino de segunda em 2027: o primeiro é a terça de 2027');
  assert.equal(d[1], '12 de janeiro, 17h00 às 18h00');
});

test('sem grade do ciclo vale teams.training_schedule (equipes antigas e 2026 não mudam)', () => {
  const c = scope({ now: new Date(2026, 5, 1, 8, 0) }); // segunda, 01/06/2026
  const d = Array.from(c.calcularProximasDatas(MON_1800, []));
  assert.deepEqual(d, ['8 de junho, 18h00 às 19h00', '15 de junho, 18h00 às 19h00', '22 de junho, 18h00 às 19h00']);
});

test('equipe nova só com grade de 2027 (training_schedule vazio) tem datas em 2027', () => {
  const c = scope({ now: new Date(2026, 11, 28, 8, 0) });
  const d = Array.from(c.calcularProximasDatas([], [], { 2027: TUE_1700 }));
  assert.equal(d[0], '5 de janeiro, 17h00 às 18h00');
  assert.deepEqual(Array.from(c.calcularProximasDatas([], [], undefined)), ['-', '-', '-']);
});

test('quadro do assistente oferece só as turmas da grade 2027, com os horários de 2027', () => {
  const mk = (id, name) => ({ id, name, category: 'Escolinha', competitive: false, age_min: 8, age_max: 12, description: 'x', training_schedule: MON_1800, training_locations: { address: 'Rua' }, team_coaches: [] });
  const teams = [mk('a', 'Turma Nova'), mk('b', 'Escolinha D'), mk('c', 'Turma Antiga')];
  const grades = [{ team_id: 'a', season: 2027, schedule: TUE_1700, active: true }, { team_id: 'b', season: 2027, schedule: [], active: false }];
  // em 2026 o assistente já oferece 2027; em 2027 também
  for (const now of [new Date(2026, 10, 2, 8, 0), new Date(2027, 2, 1, 8, 0)]) {
    const q = scope({ now, grades, teams }).obterQuadroDoSupabase();
    assert.match(q, /EQUIPE: Turma Nova/); assert.match(q, /Terça-feira 17:00 às 18:00/);
    assert.doesNotMatch(q, /Segunda-feira 18:00/, 'a grade de 2026 não aparece');
    assert.doesNotMatch(q, /EQUIPE: Escolinha D/, 'Escolinha D não treina em 2027');
    assert.doesNotMatch(q, /EQUIPE: Turma Antiga/, 'turma sem grade 2027 não é ofertada');
  }
});

test('nenhuma data oferecida antes do retorno dos treinos (seasons.trainings_from)', () => {
  const c = scope({ now: new Date(2026, 11, 2, 8, 0) });
  const d = Array.from(c.calcularProximasDatas([], [], { 2027: TUE_1700 }, '2027-01-18'));
  assert.equal(d[0], '19 de janeiro, 17h00 às 18h00', 'primeira terça depois de 18/01/2027');
  assert.equal(d[1], '26 de janeiro, 17h00 às 18h00');
  const livre = Array.from(c.calcularProximasDatas([], [], { 2027: TUE_1700 }));
  assert.equal(livre[0], '5 de janeiro, 17h00 às 18h00', 'sem piso, a primeira terça do ciclo 2027 (a grade de 2026 está vazia aqui)');
});

test('agendamento: recusa turma fora da grade 2027 e data antes do retorno; sem grade por ciclo no banco não bloqueia', () => {
  const grades = [{ team_id: 'a', season: 2027, schedule: TUE_1700, active: true }];
  const c = scope({ now: new Date(2026, 11, 2, 8, 0), grades, desde: '2027-01-18' });
  c.buscarTeamId = nome => ({ 'Turma Nova': 'a', 'Turma Antiga': 'c' }[nome] || null);
  assert.equal(c.verificarOferta_('Turma Nova', '2027-01-19T17:00'), null);
  assert.match(c.verificarOferta_('Turma Antiga', '2027-01-19T17:00'), /não faz parte da grade de 2027/);
  assert.match(c.verificarOferta_('Turma Nova', '2026-12-08T17:00'), /começam em 18\/01\/2027/);
  const semGrade = scope({ now: new Date(2026, 11, 2, 8, 0), grades: [], desde: '2027-01-18' });
  semGrade.buscarTeamId = () => 'x';
  assert.equal(semGrade.verificarOferta_('Qualquer', '2026-12-08T17:00'), null, 'migração 067 ausente: assistente segue como antes');
});

test('a leitura da grade por ciclo falha com segurança: quadro usa teams.training_schedule', () => {
  const c = scope({ now: new Date(2027, 2, 1, 8, 0), teams: [{ id: 'a', name: 'Turma', category: 'Escolinha', competitive: false, age_min: 8, age_max: 12, description: 'x', training_schedule: MON_1800, training_locations: { address: 'Rua' }, team_coaches: [] }] });
  c.UrlFetchApp.fetch = url => { if (url.includes('team_season_schedules')) throw new Error('fora do ar'); return { getResponseCode: () => 200, getContentText: () => (url.includes('/rest/v1/teams') ? JSON.stringify([{ id: 'a', name: 'Turma', category: 'Escolinha', competitive: false, age_min: 8, age_max: 12, description: 'x', training_schedule: MON_1800, training_locations: { address: 'Rua' }, team_coaches: [] }]) : '[]') }; };
  assert.match(c.obterQuadroDoSupabase(), /Segunda-feira 18:00 às 19:00/);
});

// ── Ciclo por equipe (migração 106, 10/12/2026): primeiro e último treino de cada equipe; o recesso não é oferecido ──
test('primeiro treino da equipe (team_cycles) vale no lugar da data geral; recesso no fim do ciclo também fica de fora', () => {
  const c = scope({ now: new Date(2026, 11, 10, 8, 0), desde: '2027-01-16' });
  c.OFERTA_CACHE = { ano: 2027, grades: {}, desde: '2027-01-16', ativa: true,
    geral: { 2026: { from: null, until: '2026-12-12' }, 2027: { from: '2027-01-16', until: null } },
    ciclos: { T1: { 2027: { from: '2027-01-26', until: '2027-12-04' } } } };
  assert.equal(c.desdeDaEquipe_('T1'), '2027-01-26');
  assert.equal(c.desdeDaEquipe_('T2'), '2027-01-16', 'sem data da equipe: a geral');
  assert.equal(c.dentroDoCiclo_('T1', '2027-01-19'), false);
  assert.equal(c.dentroDoCiclo_('T1', '2027-01-26'), true);
  assert.equal(c.dentroDoCiclo_('T1', '2027-12-07'), false, 'depois do último treino de 2027');
  assert.equal(c.dentroDoCiclo_('T2', '2026-12-19'), false, 'recesso geral de 2026');
  const d = Array.from(c.calcularProximasDatas([], [], { 2027: TUE_1700 }, c.desdeDaEquipe_('T1'), x => c.dentroDoCiclo_('T1', x)));
  assert.match(d[0], /^26 de janeiro/);
});
test('o agendamento numa data de recesso é recusado com explicação', () => {
  const c = scope({ now: new Date(2026, 11, 10, 8, 0) });
  c.OFERTA_CACHE = { ano: 2027, grades: { T1: { 2027: TUE_1700 } }, desde: '2027-01-16', ativa: true,
    geral: { 2027: { from: '2027-01-16', until: null } }, ciclos: { T1: { 2027: { from: '2027-01-26', until: null } } } };
  c.buscarTeamId = () => 'T1';
  assert.match(c.verificarOferta_('Equipe X', '2027-01-19'), /da turma Equipe X em 2027 começam em 26\/01\/2027/);
  assert.equal(c.verificarOferta_('Equipe X', '2027-01-26'), null);
});
