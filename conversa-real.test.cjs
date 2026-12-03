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

test('real (…0011): a própria atleta de 15 anos conversa; o servidor não aceita como se fosse a mãe', () => {
  const c = scope();
  const team = { id: 'f', name: 'Sub-15/16/17 Feminino', category: 'Base', age_min: 13, age_max: 17, gender: 'F' };
  const tagModelo = { quem_agenda: 'RESPONSAVEL', nome_menor: 'Ana Clara Souza', nome_responsavel: 'Patrícia Souza Lima', relacao: 'PAI_MAE', idade: 15, sexo: 'F' };
  // o WhatsApp é o da própria menina: recusado, pede outro
  assert.throws(() => c.bookingForTeam_(team, 'Ana Clara Souza', tagModelo, '11900000011'), /Preciso do WhatsApp do pai/);
  assert.throws(() => c.bookingForTeam_(team, 'Ana Clara Souza', { ...tagModelo, whatsapp_responsavel: '11900000011' }, '11900000011'), /diferente deste número/);
  const ok = c.bookingForTeam_(team, 'Ana Clara Souza', { ...tagModelo, whatsapp_responsavel: '11988887777' }, '11900000011');
  assert.equal(ok.booking_consent.declaredBy, 'MINOR'); assert.equal(ok.booking_consent.guardianPhone, '11988887777'); assert.equal(ok.name, 'Patrícia Souza Lima');
  // mãe e filha com o mesmo primeiro nome continuam sendo a mãe conversando
  const mae = c.bookingForTeam_(team, 'Maria Silva', { quem_agenda: 'RESPONSAVEL', nome_menor: 'Maria Eduarda Silva', relacao: 'PAI_MAE', idade: 14, sexo: 'F' }, '11900000020');
  assert.equal(mae.booking_consent.declaredBy, 'GUARDIAN'); assert.equal(mae.booking_consent.guardianPhone, '11900000020');
  // nome do responsável com sobrenome a mais também é a mãe
  assert.equal(c.bookingForTeam_(team, 'Carla Mendes', { quem_agenda: 'RESPONSAVEL', nome_menor: 'Julia Mendes', nome_responsavel: 'Carla Mendes Silva', relacao: 'PAI_MAE' }, '11900000006').booking_consent.declaredBy, 'GUARDIAN');
});

test('real (…0010/…0011): turma fora da idade ou do sexo não é gravada', () => {
  const c = scope();
  const escolinha = { id: 'c', name: 'Escolinha C', category: 'Escolinha', age_min: 9, age_max: 14, gender: 'Misto' };
  const base = { quem_agenda: 'RESPONSAVEL', nome_menor: 'Gabriel Costa', relacao: 'PAI_MAE' };
  assert.throws(() => c.bookingForTeam_(escolinha, 'Marcos Costa', { ...base, idade: 16, sexo: 'M' }, '11900000009'), /9 a 14 anos, e o atleta tem 16/);
  assert.equal(c.bookingForTeam_(escolinha, 'Marcos Costa', { ...base, idade: 12, sexo: 'M' }, '11900000009').minor_name, 'Gabriel Costa');
  assert.equal(c.bookingForTeam_(escolinha, 'Marcos Costa', { ...base, idade: null }, '11900000009').minor_name, 'Gabriel Costa', 'sem idade na tag, não bloqueia');
  const fem = { id: 'f', name: 'Sub-15/16/17 Feminino', category: 'Base', age_min: 13, age_max: 17, gender: 'F' };
  assert.throws(() => c.bookingForTeam_(fem, 'Marcos Costa', { ...base, idade: 15, sexo: 'M' }, '11900000009'), /feminina/);
  assert.throws(() => c.bookingForTeam_({ ...fem, gender: 'M', name: 'Sub Masc' }, 'Marcos Costa', { ...base, idade: 15, sexo: 'F' }, '11900000009'), /masculina/);
  const adulto = { id: 'a', name: 'Adulto', category: 'Adulto', age_min: 17, age_max: null, gender: 'Misto' };
  assert.throws(() => c.bookingForTeam_(adulto, 'Joao Silva', { idade: 15 }, '11900000014'), /17 anos ou mais, e o atleta tem 15/);
});

test('"afirma gravado" só pega afirmação no passado (falso positivo do …0011)', () => {
  const c = scope();
  for (const t of ['Como você é menor de idade, o agendamento precisa ser realizado no nome do seu responsável. Qual o nome dele?',
    'O agendamento será confirmado depois que você responder.', 'Para o agendamento ser registrado, preciso do WhatsApp dela.'])
    assert.equal(c.AFIRMA_GRAVADO_RE.test(t), false, t);
  for (const t of ['Agendamento confirmado!', 'Seu agendamento foi realizado com sucesso.', 'Agendamento do **Lucas** para a **Pré-equipe** confirmado para o dia 13.', 'Pronto, agendado para o dia 13!'])
    assert.equal(c.AFIRMA_GRAVADO_RE.test(t), true, t);
  c.obterQuadroDoSupabase = () => 'EQUIPE: X';
  const p = c.montarPromptMestre({ name: 'Ana Clara Souza', whatsapp: '11900000011' }, '2026-12-03', null);
  assert.match(p, /"idade":IDADE DO ATLETA EM ANOS,"sexo":"F ou M"/);
  assert.match(p, /o nome dele é o da tela inicial \("Ana Clara Souza"\)/);
});

test('menor conversando: o prompt manda identificar na hora e pedir o responsável antes das datas', () => {
  const c = scope();
  c.obterQuadroDoSupabase = () => 'EQUIPE: X';
  const p = c.montarPromptMestre({ name: 'Ana Clara Souza', whatsapp: '11900000011' }, '2026-12-03', null);
  assert.match(p, /PASSO 1B \(MENOR CONVERSANDO\)/);
  assert.match(p, /identifique NA HORA/);
  assert.match(p, /ANTES de mostrar datas/);
  assert.match(p, /Nunca chegue à pergunta de confirmação sem esses três dados/);
});

test('real (…0015): opção que o próprio modelo ressalvou sai da lista', () => {
  const c = scope();
  const t = 'Como você tem 15 anos, estas são as opções:\n\n👉 **Escolinha C** (Misto, 9 a 14 anos) — _Atenção: esta turma atende até 14 anos, então não é a ideal para você._\n👉 **Pré-equipe** (Misto, 13 a 17 anos)\n👉 **Sub-15/16 Masculino** (Masculino, 13 a 16 anos) — _Atenção: esta turma é exclusiva para meninos._\n👉 **Sub-15/16/17 Feminino** (Feminino, 13 a 17 anos)\n\nQual dessas equipes você gostaria de escolher?';
  const r = c.removerOpcoesComRessalva_(t);
  assert.doesNotMatch(r, /Escolinha C|Masculino/); assert.match(r, /Pré-equipe/); assert.match(r, /Feminino/); assert.match(r, /Qual dessas/);
  assert.doesNotMatch(c.removerOpcoesComRessalva_('👉 **Escolinha C** (9 a 14 anos - *verificar disponibilidade*)\n👉 **Pré-equipe**'), /Escolinha C/);
  // sem ressalva, ou se todas têm ressalva, o texto fica como está
  const limpo = '👉 6 de fevereiro\n👉 13 de fevereiro\n\nQual data?'; assert.equal(c.removerOpcoesComRessalva_(limpo), limpo);
  const tudo = '👉 A — Atenção: x\n👉 B — Atenção: y'; assert.equal(c.removerOpcoesComRessalva_(tudo), tudo);
});

test('real (…0014): "sim mas pode ser dia 13?" não confirma; prompt não repete idade nem sexo já ditos', () => {
  const c = scope();
  const p = msg('model', 'Resumo... Você confirma o agendamento?');
  for (const s of ['sim mas pode ser dia 13?', 'pode, só que outra data', 'ok?', 'sim porém às 18h']) assert.equal(c.confirmacaoValida_([p, msg('user', s)]), false, s);
  for (const s of ['sim', 'fechou', 'pode marcar']) assert.equal(c.confirmacaoValida_([p, msg('user', s)]), true, s);
  c.obterQuadroDoSupabase = () => 'EQUIPE: X';
  assert.match(c.montarPromptMestre({ name: 'Juliana Prado', whatsapp: '11900000014' }, '2026-12-03', null), /"o caua de 16" já diz idade \(16\) e sexo \(menino\)/);
});

test('real (…0027): nome do menor com sobrenome que a família não escreveu não é gravado', () => {
  const c = scope();
  const m = (r, t) => ({ role: r, parts: [{ text: t }] });
  const h = [m('user', 'a julia tem 10, o caua 16 e a lara 13'), m('user', 'julia alves souza'), m('user', 'sim')];
  assert.equal(c.nomeNaoInformado_('Cauã Alves', h, 'Fernanda Alves'), true, 'o sobrenome da mãe na tela inicial não conta');
  assert.equal(c.nomeNaoInformado_('Lara Souza', [m('user', 'a lara tem 13')], 'Fernanda Alves'), true);
  assert.equal(c.nomeNaoInformado_('Julia Alves Souza', h, 'Fernanda Alves'), false);
  assert.equal(c.nomeNaoInformado_('Cauã Alves Souza', h.concat(m('user', 'caua alves souza')), 'Fernanda Alves'), false);
  assert.equal(c.nomeNaoInformado_('Beatriz Rocha', [m('user', 'tenho 15')], 'Beatriz Rocha'), false, 'menor conversando: nome da tela inicial');
  assert.equal(c.nomeNaoInformado_(null, [], 'Bruno Teixeira'), false, 'adulto');
});

test('real (…0029): ano que já passou no resumo do modelo é corrigido no texto', () => {
  const c = scope();
  const alvo = new Date(Date.now() + 60 * 86400e3);
  const mes = c.MESES_PT[alvo.getMonth()], dia = alvo.getDate(), ano = alvo.getFullYear();
  // o modelo escreve o ano anterior (como 2026 para fevereiro de 2027)
  assert.match(c.corrigirAnoNoTexto_('- **Data:** ' + dia + ' de ' + mes + ' de ' + (ano - 1) + ', das 13h30'), new RegExp(dia + ' de ' + mes + ' de ' + ano + ','));
  assert.match(c.corrigirAnoNoTexto_(dia + ' de ' + mes + ' de ' + ano), new RegExp(String(ano)), 'ano certo não muda');
  assert.equal(c.corrigirAnoNoTexto_('Nasceu em 2010. Treino dia 5 de maio às 18h.'), 'Nasceu em 2010. Treino dia 5 de maio às 18h.');
});
