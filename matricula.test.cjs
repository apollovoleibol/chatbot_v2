const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(__dirname + '/matricula.js', 'utf8');
const html = fs.readFileSync(__dirname + '/index.html', 'utf8');
function load() {
  const window = { addEventListener() {}, matchMedia: () => ({ matches: false }) };
  const context = vm.createContext({ window, document: {}, navigator: {}, crypto: require('node:crypto').webcrypto, TextEncoder, fetch: async () => { throw new Error('sem rede'); }, setInterval, clearInterval, Date, Number, String, JSON, Array, Math, console });
  vm.runInContext(source, context);
  return window.MatriculaV2;
}
const api = load();
const t = api._test;

test('datas e maioridade', () => {
  assert.equal(t.brToIso('10/04/2015'), '2015-04-10'); assert.equal(t.brToIso('2015-04-10'), ''); assert.equal(t.isoToBr('2027-02-20'), '20/02/2027');
  assert.equal(t.isMinorBr('10/04/2015', '2027-02-17'), true); assert.equal(t.isMinorBr('17/02/2009', '2027-02-17'), false); assert.equal(t.isMinorBr('18/02/2009', '2027-02-17'), true);
});

const adult = { nome_atleta: 'Ana Souza', nascimento: '20/05/1990', cpf: '529.982.247-25', rg: '1', email: 'a@b.com', whatsapp: '(41) 99999-0000', emerg_nome: 'Rosa Souza', emerg_parentesco: 'Mãe', emerg_tel: '(41) 98888-7777', cep: '80000-000', rua: 'Rua A', numero: '1', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR',
  estatura: '170', peso: '60', q1: 'Não', q2: 'Não', q3: 'Não', planDays: 2, weekdays: [], startDate: '2027-02-20', acceptedCents: 2857, metodo: 'PIX', google_email: ' Ana@Gmail.com ',
  aceite_contrato: 'sim', declaracao_aceite: 'concordo', uso_imagem: 'sim' };

test('envio do adulto: quem paga é o próprio atleta, sem bloco de responsável, e-mail minúsculo, CPF e telefone só com dígitos', () => {
  const p = t.buildPayload(adult, { tryoutId: 'T', whatsapp: '(41) 99999-0000', hash: 'h', today: '2027-02-17' });
  assert.equal(p.action, 'finish'); assert.equal(p.payerCpf, '52998224725'); assert.equal(p.googleEmail, 'ana@gmail.com');
  assert.equal(p.athlete.birth_date, '1990-05-20'); assert.equal(p.athlete.phone, '41999990000'); assert.equal(p.athlete.parent, undefined);
  assert.equal(p.acceptedCents, 2857); assert.equal(JSON.stringify(p.consents), JSON.stringify({ contract: true, health: true, image: true }));
  assert.equal(JSON.stringify(p.athlete.anamnesis), JSON.stringify({ q1: 'Não', q2: 'Não', q3: 'Não' }));
});

test('envio do menor: o responsável paga e entra; o atleta não envia CPF vazio', () => {
  const kid = { ...adult, nome_atleta: 'Lucas Lima', nascimento: '10/04/2015', cpf: '', resp_nome: 'Paula Lima', resp_cpf: '935.411.347-80', resp_whatsapp: '(41) 97777-1111', resp_email: 'p@x.com' };
  const p = t.buildPayload(kid, { tryoutId: 'T', whatsapp: 'w', hash: 'h', today: '2027-02-17' });
  assert.equal(p.payerCpf, '93541134780'); assert.equal(p.athlete.parent.name, 'Paula Lima'); assert.equal(p.athlete.parent.phone, '41977771111'); assert.equal(p.athlete.cpf, undefined);
});

test('o aceite assina versão, atleta, pagador, plano, início e valor', () => {
  const text = JSON.parse(t.acceptanceText(adult, { startDate: '2027-02-20', cents: 2857 }, '2027-02-17T10:00:00Z'));
  assert.equal(JSON.stringify([text.version, text.startDate, text.firstCents, text.planDays]), JSON.stringify(['contrato-2027-v2', '2027-02-20', 2857, 2]));
});

test('a tela de resultado mostra a conta, o Pix e o botão; depois de pago, o acesso ao Huddle', () => {
  const base = { athleteName: 'Ana Souza', googleEmail: 'ana@gmail.com', welcome: { startDate: '2027-02-20', start: '09:00', nucleus: 'Núcleo Centro', address: 'Rua X, 123', coach: 'Fulano', planName: 'ABCD - 2x por semana', monthlyCents: 10000, firstPaymentCents: 2857, explanation: ['Você paga só o que resta: R$ 100,00 × 2 ÷ 7 = R$ 28,57.'] } };
  const open = t.resultHtml({ ...base, paid: false, payment: { method: 'PIX', pix: { payload: 'PIX-COPIA', encodedImage: 'abc' } } });
  assert.match(open, /Boas-vindas, <span[^>]*>Ana<\/span>/); assert.match(open, /R\$\s?28,57/); assert.match(open, /PIX-COPIA/); assert.match(open, /Núcleo Centro/); assert.match(open, /Fulano/); assert.match(open, /Já paguei/);
  assert.doesNotMatch(open, /Abrir minha área do atleta/);
  const paid = t.resultHtml({ ...base, paid: true, payment: {} });
  assert.match(paid, /Abrir minha área do atleta/); assert.match(paid, /ana@gmail\.com/); assert.doesNotMatch(paid, /PIX-COPIA/);
});

test('texto de qualquer origem é escapado na tela de resultado', () => {
  const html = t.resultHtml({ athleteName: '<img src=x onerror=alert(1)>', paid: false, welcome: { planName: '<b>x</b>', coach: '<script>1</script>', explanation: ['<i>y</i>'] }, payment: { invoiceUrl: 'https://x/?a="b"' } });
  assert.doesNotMatch(html, /<img src=x|<script>|<i>y/);
});

test('ganchos no assistente: etapas puladas, preparo no servidor, campo V2 e envio da matrícula', () => {
  assert.match(html, /<script src="matricula\.js\?v=5"><\/script>/);
  assert.match(html, /MatriculaV2\.buildPages\(fwPages\)/);
  assert.match(html, /item\.type==='V2_HTML'/); assert.match(html, /fwPages\[fwPageIndex\]\.skip/);
  assert.match(html, /if \(window\.MatriculaV2 && MatriculaV2\.enabled\) return fwSubmitV2\(\)/);
  assert.match(html, /status === 'enrolled'/);
});

test('o chat não guarda segredo da cobrança: só a chave pública do projeto', () => {
  assert.doesNotMatch(source, /service_role|ASAAS|sk_live|access_token/i);
  assert.match(source, /functions\/v1\/enroll/);
  const claims = JSON.parse(Buffer.from(source.match(/var ANON = '[^.]+\.([^.]+)\./)[1], 'base64url').toString());
  assert.equal(claims.role, 'anon');
});

test('link de pagamento só aparece se for https', () => {
  const base = { athleteName: 'Ana', paid: false, welcome: { firstPaymentCents: 100 } };
  assert.match(t.resultHtml({ ...base, payment: { invoiceUrl: 'https://sandbox.asaas.com/i/1' } }), /Pagar agora/);
  assert.doesNotMatch(t.resultHtml({ ...base, payment: { invoiceUrl: 'javascript:alert(1)' } }), /Pagar agora|javascript:/);
});

test('o WhatsApp do chat vem da variável global userData (não de window.userData)', () => {
  assert.doesNotMatch(source, /window\.userData/);
  assert.match(source, /typeof userData !== 'undefined' && userData && userData\.whatsapp/);
});

test('padrão da rematrícula: emergência em três partes, endereço com bairro/cidade/UF e uso de imagem separado da declaração', () => {
  const p = t.buildPayload({ ...adult, uso_imagem: 'nao' }, { tryoutId: 'T', whatsapp: 'w', hash: 'h', today: '2027-02-17' });
  assert.equal(JSON.stringify(p.athlete.emergency), JSON.stringify({ name: 'Rosa Souza', relation: 'Mãe', phone: '41988887777' }));
  assert.equal(p.athlete.address.bairro, 'Centro'); assert.equal(p.athlete.address.cidade, 'Curitiba'); assert.equal(p.athlete.address.uf, 'PR');
  assert.equal(p.consents.health, true); assert.equal(p.consents.image, false);
  const html = require('fs').readFileSync(require('path').join(__dirname, 'index.html'), 'utf8');
  assert.ok(html.includes("id:'uso_imagem'") && html.includes("exclusive:'Não tenho histórico', choices:['Sedentarismo','Doenças cardíacas','Não tenho histórico']"));
  assert.ok(!/Autorizo, de forma gratuita, irrevogável/.test(html), 'a declaração obrigatória não autoriza mais a imagem junto');
});

test('planos com dias à escolha e vagas: dias do próprio plano, lotado não entra, servidor antigo continua igual', () => {
  const wd = [{ day: 1, name: 'segunda' }, { day: 3, name: 'quarta' }, { day: 6, name: 'sábado', full: true }];
  const o = { weekdays: wd, plans: [{ days: 1, options: [1, 3, 6], pick: true, available: true }, { days: 3, options: [1, 3, 6], pick: false, available: false }] };
  assert.equal(t.planInfo(o, 1).pick, true); assert.deepEqual(Array.from(t.planInfo(o, 1).days.map(w => w.day)), [1, 3, 6]);
  assert.equal(t.planDaysHint(o, o.plans[0]), 'Você escolhe 1 dia: segunda, quarta ou sábado');
  assert.equal(t.planDaysHint(o, o.plans[1]), 'segunda, quarta e sábado');
  // Adulto Misto: 1x só na sexta, mesmo a equipe treinando 3 dias
  const misto = { weekdays: [{ day: 1, name: 'segunda' }, { day: 3, name: 'quarta' }, { day: 5, name: 'sexta' }], plans: [{ days: 1, options: [5], pick: false, available: true }] };
  assert.equal(t.planInfo(misto, 1).pick, false); assert.equal(t.planDaysHint(misto, misto.plans[0]), 'sexta');
  // Servidor sem options/pick: como antes (todos os dias, escolhe quem treina menos que a grade)
  const old = { weekdays: [{ day: 2, name: 'terça' }, { day: 6, name: 'sábado' }], plans: [{ days: 1 }, { days: 2 }] };
  assert.equal(t.planInfo(old, 1).pick, true); assert.equal(t.planInfo(old, 2).pick, false);
  assert.match(html, /\.v2-off \{ opacity: \.55; cursor: not-allowed; \}/);
});
