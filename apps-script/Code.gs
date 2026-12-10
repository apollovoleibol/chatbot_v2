// =======================================================================
// CONFIGURAÇÕES
// =======================================================================
const scriptProperties = PropertiesService.getScriptProperties();
const GEMINI_API_KEY  = scriptProperties.getProperty('GEMINI_API_KEY');
// Modelos e nível de raciocínio (thinking). O raciocínio é cobrado como token de saída, por isso fica no mínimo
// no modelo do dia a dia e baixo nos demais. gemini-3.7-flash foi descontinuado em 08/10/2026 e o Google já
// redireciona as chamadas dele para o gemini-3.8-flash; usamos o 3.8 direto.
var GEMINI_LITE     = { modelo: 'gemini-3.5-flash-lite', raciocinio: 'minimal' };
var GEMINI_HYDROGEN = { modelo: 'gemini-4-hydrogen',     raciocinio: 'low' };
var GEMINI_FLASH    = { modelo: 'gemini-3.8-flash',      raciocinio: 'low' };
// Conversa comum: Flash-Lite; se falhar, Flash; depois Hydrogen.
var GEMINI_MODELOS = [GEMINI_LITE, GEMINI_FLASH, GEMINI_HYDROGEN];
// Situação excepcional (ver situacaoExcepcional_): Hydrogen; se falhar, Flash; por último, Flash-Lite.
var GEMINI_MODELOS_EXCECAO = [GEMINI_HYDROGEN, GEMINI_FLASH, GEMINI_LITE];

const SUPABASE_KEY    = scriptProperties.getProperty('SUPABASE_KEY');
const SUPABASE_URL    = scriptProperties.getProperty('SUPABASE_URL');

const FRONTEND_SECRET = scriptProperties.getProperty('FRONTEND_SECRET') || 'apollo-secret-2026';

const LIMITE_DIARIO    = 25;
const AVISO_LIMITE_EM  = 15;
const DIAS_EXPIRACAO   = 60;
const EMAIL_NOTIFICACAO = 'apollovoleibol@gmail.com';
const MAX_HISTORY_MSGS = 12;
const CACHE_KEY_QUADRO = 'quadro_equipes_v6';
// Curto de propósito: o técnico abre e fecha posições a qualquer momento (o banco recusa o que estiver fechado).
const CACHE_TTL_QUADRO = 120;
const CACHE_KEY_AGENDA_PUBLICA = 'agenda_publica_v1';
const CACHE_TTL_AGENDA_PUBLICA = 300; // 5 min — landing page pública, tráfego de visitantes sem login
const FETCH_DEADLINE   = 10;
// Ciclo ofertado pelo assistente: só as turmas da grade deste ciclo (team_season_schedules, migração 067 do Huddle), com os horários dele.
// Antes de 2027 o assistente já oferece 2027; a partir de 2027 oferece o ano corrente.
const CICLO_OFERTA = 2027;

const TURMAS_MENORES = [
  'escolinha a', 'escolinha b', 'escolinha c', 'escolinha d',
  'pré-equipe', 'pre-equipe',
  'equipe feminino', 'equipe masculino',
  'sub-15/16', 'sub-16/17', 'sub-17/18'
];

const PALAVRAS_INVALIDAS_NOME = [
  'sim', 'não', 'nao', 'ok', 'confirmo', 'pode ser', 'pode', 'tudo certo',
  'certo', 'correto', 'isso', 'exato', 'claro', 'com certeza', 'confirmado',
  'yes', 'yep', 's', 'n', 'beleza', 'ótimo', 'otimo', 'perfeito'
];

var FASE = {
  INICIO        : 'inicio',
  CONFIRMACAO   : 'confirmacao',
  CONCLUIDO     : 'concluido',
  REAGENDAMENTO : 'reagendamento'
};

// Faixa etária legível no quadro: sem idade máxima vira "X anos ou mais" (nunca "null").
function faixaEtaria_(min, max) {
  var temMin = min !== null && min !== undefined && min !== '', temMax = max !== null && max !== undefined && max !== '';
  if (temMin && temMax) return min + ' a ' + max + ' anos';
  if (temMin) return min + ' anos ou mais';
  if (temMax) return 'até ' + max + ' anos';
  return 'todas as idades';
}

// Pergunta de confirmação do AGENDAMENTO (ou da mudança de data). "Você confirma que é a mãe?" não conta:
// um "sim" a ela gravava o agendamento antes da pergunta final.
// Também vale o jeito que o modelo às vezes escreve: "Posso confirmar o agendamento?", "Podemos confirmar?".
var PERGUNTA_CONFIRMACAO_RE = /confirm(a|ar|amos)\W*\s+(o|esse|este|a|essa|seu|sua)\s+(agendamento|mudan[cç]a|nova data)|(posso|podemos|vamos)\s+confirmar(\s+(o|esse|este|seu)\s+agendamento|\s+a\s+(vaga|aula)|\s+para\s+voc[eê])?\s*\?|\bconfirma\s*\?\s*$/im;

// Texto do modelo dizendo que a vaga já está gravada ("Agendamento confirmado!", "confirmado para o dia 13").
// Só afirmações no passado: "o agendamento precisa ser realizado no nome do responsável" NÃO conta (falso positivo do …0011).
var AFIRMA_GRAVADO_RE = /\bagendamento\s+(foi\s+|est[aá]\s+|j[aá]\s+est[aá]\s+)?(confirmad|registrad|realizad|efetuad)[oa]\b|\bagendamento[^.!?\n]{0,100}\b(foi|est[aá])\s+(confirmad|registrad|realizad|efetuad)[oa]\b|\bagendamento d[oa] [^.!?\n]{0,100}\s(confirmad|registrad)[oa]\b(?!\s+(o|a|esse|este)\b)|\b(confirmad|agendad|registrad)[oa]\s+(para|no|na)\s+(o\s+)?dia\b|\bvaga (est[aá] )?garantida\b|tudo certo com o[s]? agendamento/i;

// O modelo às vezes lista TODAS as turmas e marca as que não servem ("Atenção: esta turma atende até 14 anos",
// "exclusiva para meninos", "verificar disponibilidade"). Casos reais …0009 e …0015. A opção que o próprio modelo
// ressalvou sai da lista; o servidor ainda recusa gravar turma fora da idade ou do sexo (bookingCheckProfile_).
var RESSALVA_OPCAO_RE = /aten[cç][aã]o|n[aã]o (é|e|seria) (a )?(ideal|indicad|adequad|recomendad)|exclusiv[ao] para|fora da (sua |dele |dela )?faixa|n[aã]o atende|n[aã]o (é|e) para|verificar disponibilidade|acima da idade|abaixo da idade/i;
function removerOpcoesComRessalva_(texto) {
  var linhas = String(texto || '').split('\n');
  var opcoes = linhas.filter(function(l) { return /^\s*👉/.test(l); });
  var ruins = opcoes.filter(function(l) { return RESSALVA_OPCAO_RE.test(l); });
  if (!ruins.length || ruins.length === opcoes.length) return texto;
  return linhas.filter(function(l) { return !(/^\s*👉/.test(l) && RESSALVA_OPCAO_RE.test(l)); }).join('\n');
}

// Resumo montado pelo servidor a partir da tag que chegou antes do "sim": a família vê o que vai ser gravado.
function resumoParaConfirmar_(json) {
  var d = {};
  try { d = JSON.parse(String(json || '').replace(/`{3}json|`{3}/g, '').trim()) || {}; } catch (e) {}
  // Mesma correção de ano que a gravação faz (o modelo às vezes escreve um ano passado).
  var iso = d.data ? corrigirAnoFuturo_(sanitizarDataParaISO(d.data)) : '';
  var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  var linhas = [];
  if (d.nome_menor && d.nome_menor !== 'null') linhas.push('👉 Atleta: **' + d.nome_menor + '**');
  if (d.equipe) linhas.push('👉 Turma: **' + d.equipe + '**' + (d.posicao && d.posicao !== 'null' ? ' (' + d.posicao + ')' : ''));
  if (m) linhas.push('👉 Data: **' + m[3] + '/' + m[2] + '/' + m[1] + ' às ' + m[4] + ':' + m[5] + '**');
  return (linhas.length ? 'Antes de eu gravar, confira:\n' + linhas.join('\n') + '\n\n' : '') + 'Você **confirma** o agendamento?';
}

// O agendamento só é gravado depois do "sim": a mensagem anterior do bot pediu a confirmação
// e a última mensagem do usuário é afirmativa (sem "não").
function confirmacaoValida_(history) {
  if (!history || history.length < 2) return false;
  var ultima = history[history.length - 1];
  if (!ultima || ultima.role !== 'user') return false;
  var anterior = null;
  for (var i = history.length - 2; i >= 0; i--) {
    if (history[i] && history[i].role === 'model') { anterior = history[i]; break; }
  }
  if (!anterior) return false;
  var textoBot = ((anterior.parts && anterior.parts[0] && anterior.parts[0].text) || '');
  if (!PERGUNTA_CONFIRMACAO_RE.test(textoBot)) return false;
  var textoUser = ((ultima.parts && ultima.parts[0] && ultima.parts[0].text) || '')
    .toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  if (/\b(nao|n|negativo|cancela|cancelar|espera|errado|errada)\b/.test(textoUser)) return false;
  // "sim mas pode ser dia 13?": é pedido de mudança, não confirmação (caso real …0014)
  if (/\b(mas|porem|so que|outra|outro)\b|\?/.test(textoUser)) return false;
  // "simm", "siim", "ss", "blz", "aham", "uhum", "👍", "✅" são respostas reais de WhatsApp
  if (/^[\s👍✅👌🙏😊🙂😉👏🥰❤️!.]+$/u.test(textoUser) && /[👍✅👌]/u.test(textoUser)) return true;
  return /\b(s+i+m+|s+|confirmo|confirmado|confirma|pode|ok+|okay|isso|claro|certo|correto|exato|perfeito|beleza|blz|yes|yep|bora|fechado|fechou|fecho|feito|com certeza|tudo certo|aham|uhum|show|marca|manda ver|pode ir|partiu|top|joia|demorou)\b/.test(textoUser);
}

// =======================================================================
// WEB APP ENTRY POINTS
// =======================================================================
function doGet(e) {
  var action = (e && e.parameter) ? e.parameter.action : null;
  if (!action) {
    return ContentService
      .createTextOutput(JSON.stringify({ status: 'ok', message: 'API Apollo Voleibol online.' }))
      .setMimeType(ContentService.MimeType.JSON);
  }
  return _processarRequisicao(e.parameter);
}

function doPost(e) {
  return _processarRequisicao((e && e.parameter) ? e.parameter : {});
}

function _processarRequisicao(params) {
  try {
    var secret     = params.secret;
    var action     = params.action;
    var payloadStr = params.payload;

    if (secret !== FRONTEND_SECRET) {
      return ContentService
        .createTextOutput(JSON.stringify({ sucesso: false, erro: 'Acesso negado: Secret inválido.' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    var payload = payloadStr ? JSON.parse(payloadStr) : {};
    BOOKING_LAST_RESULT = null;
    BOOKING_CONTACT_PHONE = payload.whatsapp || (payload.userData && payload.userData.whatsapp) || null;
    var result;

    switch (action) {
      case 'carregarDadosIniciais':
        result = startChatWithMetrics(payload.whatsapp, payload.name);
        break;
      case 'processChatMessage':
        result = processChatWithMetrics(payload.history, payload.userData, payload.metrics, payload.requestId);
        break;
      case 'registrarEventoAtendimento':
        result = registerChatClientEvent(payload);
        break;
      case 'processarReagendamentoDireto':
        result = processarReagendamentoDireto(payload.idAgendamento, payload.whatsapp, payload.novaDataISO);
        break;
      case 'processarCadastro':
        result = processarCadastro(payload.formData);
        break;
      case 'obterAgendaPublica':
        result = obterAgendaPublica();
        break;
      default:
        throw new Error('Ação desconhecida pela API: ' + action);
    }

    return ContentService
      .createTextOutput(JSON.stringify({ sucesso: true, dados: result }))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (error) {
    Logger.log('[ERRO _processarRequisicao] ' + error);
    return ContentService
      .createTextOutput(JSON.stringify({ sucesso: false, erro: error.toString(), debug: error.debugInfo || null }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

// =======================================================================
// FUNÇÃO CENTRALIZADA DA API DO GEMINI
// =======================================================================
// cadeia: lista de { modelo, raciocinio }; padrão GEMINI_MODELOS. GEMINI_ULTIMO_MODELO guarda quem respondeu.
var GEMINI_ULTIMO_MODELO = null;
function chamarGemini(payload, cadeia) {
  var ultimoErro = null;
  cadeia = cadeia || GEMINI_MODELOS;

  for (var i = 0; i < cadeia.length; i++) {
    var modelo = cadeia[i].modelo;
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/'
              + modelo + ':generateContent?key=' + GEMINI_API_KEY;
    var corpo = JSON.parse(JSON.stringify(payload));
    corpo.generationConfig = corpo.generationConfig || {};
    if (cadeia[i].raciocinio) corpo.generationConfig.thinkingConfig = { thinkingLevel: cadeia[i].raciocinio };

    try {
      var response = UrlFetchApp.fetch(url, {
        method        : 'post',
        contentType   : 'application/json',
        payload       : JSON.stringify(corpo),
        muteHttpExceptions: true,
        deadline      : 30
      });

      var code = response.getResponseCode();
      Logger.log('[Gemini] Modelo: ' + modelo + ' | HTTP: ' + code);

      // Fora do ar, limite, ou modelo/nível de raciocínio não aceito por este modelo: tenta o próximo da cadeia.
      if (code === 503 || code === 429 || code === 500 || code === 404 ||
          (code === 400 && /model|thinking/i.test(response.getContentText()))) {
        ultimoErro = 'HTTP ' + code + ' em ' + modelo + ': ' + response.getContentText();
        Logger.log('[Gemini] Fallback ativado. ' + ultimoErro);
        continue;
      }

      if (code >= 400) {
        throw new Error('Erro Gemini API (' + code + '): ' + response.getContentText());
      }

      if (i > 0) Logger.log('[Gemini] Respondido pelo fallback: ' + modelo);
      var json = JSON.parse(response.getContentText());
      GEMINI_ULTIMO_MODELO = modelo;
      registrarUsoModelo_(modelo, json.usageMetadata);
      return json;

    } catch (e) {
      if (e.message && e.message.indexOf('Erro Gemini API') === 0) throw e;
      ultimoErro = e.toString();
      Logger.log('[Gemini] Exceção no modelo ' + modelo + ': ' + ultimoErro);
    }
  }

  throw new Error('Todos os modelos Gemini falharam. Último erro: ' + ultimoErro);
}

// Uso por dia e por modelo (chamadas e tokens de entrada, saída e raciocínio), para medir o custo da troca
// dinâmica sem mexer no banco. Fica nas propriedades do script; relatorioUsoModelos() mostra o total.
function registrarUsoModelo_(modelo, uso) {
  try {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(1000)) return;
    try {
      var chave = 'uso_modelos_' + Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
      var props = PropertiesService.getScriptProperties();
      var dia = JSON.parse(props.getProperty(chave) || '{}');
      var m = dia[modelo] || (dia[modelo] = { chamadas: 0, entrada: 0, saida: 0, raciocinio: 0 });
      uso = uso || {};
      m.chamadas++; m.entrada += uso.promptTokenCount || 0; m.saida += uso.candidatesTokenCount || 0; m.raciocinio += uso.thoughtsTokenCount || 0;
      props.setProperty(chave, JSON.stringify(dia));
    } finally { lock.releaseLock(); }
  } catch (e) { Logger.log('[USO_MODELOS] ' + e); }
}

function relatorioUsoModelos() {
  var props = PropertiesService.getScriptProperties().getProperties();
  Object.keys(props).filter(function(k) { return k.indexOf('uso_modelos_') === 0; }).sort().forEach(function(k) {
    Logger.log(k.replace('uso_modelos_', '') + ': ' + props[k]);
  });
}

// Teste manual no editor: cada modelo da cadeia responde com o nível de raciocínio configurado?
function testeModelosGemini() {
  [GEMINI_LITE, GEMINI_FLASH, GEMINI_HYDROGEN].forEach(function(cfg) {
    try {
      var r = chamarGemini({ contents: [{ role: 'user', parts: [{ text: 'Responda só: ok' }] }], generationConfig: { maxOutputTokens: 50 } }, [cfg]);
      Logger.log('TESTE ' + cfg.modelo + ' (' + cfg.raciocinio + '): ' + JSON.stringify(r.candidates[0].content.parts[0].text) + ' | uso ' + JSON.stringify(r.usageMetadata));
    } catch (e) { Logger.log('TESTE ' + cfg.modelo + ' FALHOU: ' + e); }
  });
}

// Situações excepcionais, em que o Flash-Lite errava nos testes reais (perguntas repetidas, turma errada,
// menor tratado como responsável). A escolha é POR MENSAGEM, não por conversa: numa conversa de família ou de menor,
// respostas simples ("13", "sim", "escolinha b") continuam no Flash-Lite; só as mensagens difíceis vão para o Hydrogen.
var RECLAMACAO_RE = /j[aá]\s+(falei|disse|informei|mandei|respondi|passei)|como assim|confirmo o q|n[aã]o entendi|\?\?|de novo\?/i;
var TRAVA_SERVIDOR_RE = /não gravei|me confundi|Antes de eu gravar, confira|Não consegui identificar|precisa ser diferente deste número|A turma "[^"]+" é (para|feminina|masculina)/;
var PEDIDO_MUDANCA_RE = /\b(mud|remarc|reagend|troc|desmarc|cancel|outra data|outro dia|pode ser dia|passa pr)/;
// Regras que o Flash-Lite quebrava nos testes reais e que dá para conferir no texto da resposta.
// Caso real (…0028): a mãe disse "meus filhos" e o Flash-Lite pediu três vezes "o nome completo do pai, mãe ou responsável".
var FALA_DOS_FILHOS_RE = /\b(meu|minha|meus|minhas)\s+(filh|gemea|gemeo|menin|moleque|guri|pequen|crianc|garot)|\bsou (a|o) (mae|pai)\b/;
var PEDE_RESPONSAVEL_RE = /nome (completo )?(do|da|de) (seu |sua )?(pai|m[aã]e|respons[aá]vel)|pai, m[aã]e ou respons[aá]vel|respons[aá]vel (legal )?(tamb[eé]m )?(é|e) voc[eê]|voc[eê] (é|e) (o|a|o\(a\)) respons[aá]vel/i;
function textoResposta_(json) {
  try { return String(json.candidates[0].content.parts[0].text || ''); } catch (e) { return ''; }
}
function respostaQuebraRegra_(texto, history) {
  var visivel = String(texto || '').replace(/\[(BOOKING|REAGENDAR)\][\s\S]*?\[\/\1\]/g, '');
  var doUsuario = consentName_((history || []).filter(function(m) { return m.role === 'user'; }).map(textoMensagem_).join(' \n '));
  if (FALA_DOS_FILHOS_RE.test(doUsuario) && PEDE_RESPONSAVEL_RE.test(visivel)) return 'pai_mae_perguntado';
  if ((visivel.match(/\?/g) || []).length >= 2) return 'duas_perguntas';
  return null;
}

// O nome do atleta menor só vale se cada parte dele foi escrita pelo usuário na conversa (ou é o nome da tela inicial,
// quando o próprio menor conversa). Evita gravar sobrenome inventado pelo modelo.
function nomeNaoInformado_(nome, history, nomeTela) {
  if (!nome || consentName_(nome) === consentName_(nomeTela)) return false;
  // As partes do nome precisam aparecer, nesta ordem, numa mesma mensagem do usuário (nome do meio pode faltar).
  // Partes soltas não bastam: no caso real o "Alves" estava no nome da irmã ("julia alves souza"). O sobrenome do
  // responsável (tela inicial) também não conta: era justamente o que o modelo usava para completar o nome.
  var partes = consentName_(nome).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(function(p) { return p.length > 2 && ['dos', 'das'].indexOf(p) < 0; });
  return !(history || []).some(function(m) {
    if (m.role !== 'user') return false;
    var palavras = consentName_(textoMensagem_(m)).replace(/[^a-z0-9 ]/g, ' ').split(' '), k = 0;
    for (var i = 0; i < palavras.length && k < partes.length; i++) if (palavras[i] === partes[k]) k++;
    return k === partes.length;
  });
}
function idadeMenorDita_(texto) {
  var r = consentName_(texto).match(/\b(?:eu\s+)?tenho\s+(\d{1,2})(?:\s*anos)?(?=\s*$|\s*[,.!?;]|\s+e\b|\s+(?:quero|queria|gostaria|e|mas)\b)/);
  return !!(r && Number(r[1]) >= 5 && Number(r[1]) < 18);
}
function situacaoExcepcional_(history, familia, ativos, modoNovo) {
  history = history || [];
  var motivos = [];
  var ultimaUser = '', ultimaBot = '';
  for (var i = history.length - 1; i >= 0 && (!ultimaUser || !ultimaBot); i--) {
    var t = textoMensagem_(history[i]);
    if (history[i].role === 'user' && !ultimaUser) ultimaUser = t;
    if (history[i].role === 'model' && !ultimaBot) ultimaBot = t;
  }
  var u = consentName_(ultimaUser);
  // Menor conversando: a mensagem em que diz a própria idade ("tenho 15"). É nela que o assistente precisa perceber
  // que é menor e pedir o responsável; as respostas seguintes (nome, WhatsApp da mãe) seguem no Flash-Lite.
  if (idadeMenorDita_(ultimaUser)) motivos.push('menor');
  if (familia && familia.pediu) {
    // Mensagem com dados de vários atletas ("a julia tem 10, o caua 16 e a lara 13", "minhas gêmeas"): separar fichas.
    if (sinalVariosAtletas_(ultimaUser) || (u.match(/\b\d{1,2}\b/g) || []).length >= 2) motivos.push('familia_dados');
    // Confirmação de um agendamento da família: a resposta grava e já passa para o próximo filho sem repetir perguntas.
    else if (PERGUNTA_CONFIRMACAO_RE.test(ultimaBot)) motivos.push('familia_proximo');
    // Primeira resposta depois do convite para o próximo atleta.
    else if (ultimaBot.indexOf(CONVITE_PROXIMO_ATLETA) >= 0 || ultimaBot.indexOf(INICIO_PROXIMO_CURTO) >= 0) motivos.push('familia_proximo');
  }
  // Reagendamento com dois ou mais atletas: o pedido e a confirmação (a tag precisa ser do atleta certo).
  if (!modoNovo && ativos && ativos.length >= 2 && (PEDIDO_MUDANCA_RE.test(u) || PERGUNTA_CONFIRMACAO_RE.test(ultimaBot))) motivos.push('reagendar_varios');
  if (RECLAMACAO_RE.test(ultimaUser)) motivos.push('reclamacao');
  if (TRAVA_SERVIDOR_RE.test(ultimaBot)) motivos.push('trava');
  return motivos;
}

// =======================================================================
// CARREGAMENTO INICIAL
// =======================================================================
function carregarDadosIniciais(whatsapp) {
  var hoje         = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
  var lista        = obterAgendamentosDoTelefone(whatsapp);
  var agendamento  = lista[0] || null;
  // Cadastrado é por agendamento: a ficha ligada a ele (tryouts.athlete_id) ou uma ficha com o mesmo
  // telefone E o mesmo nome do atleta. Só o telefone não basta: em famílias com mais de um atleta, o irmão
  // de quem já é matriculado ficava como "cadastrado" e a matrícula nunca abria.
  var fichas       = lista.length ? (_buscarAthletesPorTelefoneSeguro_(whatsapp) || []) : [];
  var isCadastrado = tryoutCadastrado_(agendamento, fichas);
  var dadosChat    = buscarDadosChatSupabase(whatsapp);

  var statusTryout = agendamento ? agendamento.status : 'PENDING';
  var detalhesPorEquipe = {};
  function detalhes(equipe) {
    if (!(equipe in detalhesPorEquipe)) detalhesPorEquipe[equipe] = buscarDetalhesEquipeDoSupabase(equipe);
    return detalhesPorEquipe[equipe];
  }
  if (agendamento && agendamento.target_team) agendamento.detalhes = detalhes(agendamento.target_team);

  // Tela "Seus atletas": só aparece com dois ou mais atletas; com um, nada muda.
  var atletas = atletasDaFamilia_(lista, fichas, hoje);
  if (atletas.length < 2) atletas = [];
  atletas.forEach(function(a) { if (a.target_team) a.detalhes = detalhes(a.target_team); });

  return {
    history      : dadosChat.history,
    agendamento  : agendamento,
    fase         : dadosChat.fase,
    statusTryout : statusTryout,
    isCadastrado : isCadastrado,
    atletas      : atletas
  };
}

function _buscarAthletesPorTelefoneSeguro_(whatsapp) {
  try { return _buscarAthletesPorTelefone(whatsapp); } catch(e) { Logger.log('[ERRO fichas por telefone] ' + e); return null; }
}

function buscarDadosChatSupabase(whatsapp) {
  try {
    var url = SUPABASE_URL + '/rest/v1/chatlogs?whatsapp=eq.' + encodeURIComponent(whatsapp) + '&select=history,fase&limit=1';
    var r = JSON.parse(UrlFetchApp.fetch(url, {
      method: 'get',
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
      muteHttpExceptions: true, deadline: FETCH_DEADLINE
    }).getContentText());
    if (r && r.length > 0) return { history: r[0].history || null, fase: r[0].fase || FASE.INICIO };
  } catch(e) { Logger.log('[ERRO buscarDadosChatSupabase] ' + e); }
  return { history: null, fase: FASE.INICIO };
}

function buscarDadosChatlogs(whatsapp, hoje) {
  try {
    var url = SUPABASE_URL + '/rest/v1/chatlogs?whatsapp=eq.' + encodeURIComponent(whatsapp) + '&select=fase,messages_today,date_today&limit=1';
    var r = JSON.parse(UrlFetchApp.fetch(url, {
      method: 'get',
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
      muteHttpExceptions: true, deadline: FETCH_DEADLINE
    }).getContentText());
    if (r && r.length > 0) {
      return {
        fase         : r[0].fase || FASE.INICIO,
        mensagensHoje: (r[0].date_today && r[0].date_today.substring(0, 10) === hoje)
                       ? (r[0].messages_today || 0) : 0
      };
    }
  } catch(e) { Logger.log('[ERRO buscarDadosChatlogs] ' + e); }
  return { fase: FASE.INICIO, mensagensHoje: 0 };
}

// O campo de WhatsApp do login aplica máscara "(DD) NNNNN-NNNN" antes de
// enviar ao backend, mas registros criados/editados fora do chatbot (ex.:
// painel de gestão/aprovação da peneira) podem gravar o telefone só com
// dígitos, com ou sem o código do país (55). Por isso a busca por telefone
// NUNCA usa igualdade exata no banco — normaliza os dois lados (só dígitos,
// sem DDI) e compara em memória; senão um "eq." exato nunca encontra o
// registro do candidato aprovado e o app cai no chat em vez de abrir a
// jornada/cadastro.
function apenasDigitos(valor) {
  return (valor || '').toString().replace(/\D/g, '');
}

function normalizarTelefoneComparavel(valor) {
  var d = apenasDigitos(valor);
  if (d.length > 11 && d.substring(0, 2) === '55') d = d.substring(2);
  return d;
}

function verificarCadastroAtleta(whatsapp) {
  try {
    var r = _buscarAthletesPorTelefone(whatsapp);
    return !!(r && r.length > 0);
  } catch(e) { Logger.log('[ERRO verificarCadastroAtleta] ' + e); }
  return false;
}

function _buscarAthletesPorTelefone(telefone) {
  var alvo = normalizarTelefoneComparavel(telefone);
  if (!alvo) return null;
  var url = SUPABASE_URL + '/rest/v1/athletes?select=id,full_name,phone,parent_phone&limit=5000';
  var r = JSON.parse(UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
    muteHttpExceptions: true, deadline: FETCH_DEADLINE
  }).getContentText());
  if (!r || !r.length) return null;
  var achados = r.filter(function(a) { return normalizarTelefoneComparavel(a.phone) === alvo || normalizarTelefoneComparavel(a.parent_phone) === alvo; });
  return achados.length > 0 ? achados : null;
}

// =======================================================================
// DETALHES DE EQUIPE — SUPABASE (substitui buscarDetalhesEquipeDaPlanilha)
// =======================================================================
function buscarDetalhesEquipeDoSupabase(nomeEquipeBusca) {
  try {
    var url = SUPABASE_URL + '/rest/v1/teams' +
      '?select=id,name,training_schedule,training_locations(address),team_coaches(is_head,profiles(full_name,phone))' +
      '&is_active=eq.true';
    var r = JSON.parse(UrlFetchApp.fetch(url, {
      method: 'get',
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
      muteHttpExceptions: true, deadline: FETCH_DEADLINE
    }).getContentText());
    if (!r || !r.length) return null;

    var nomeNorm = (nomeEquipeBusca || '').toLowerCase().replace('equipe ', '').trim();
    var equipe = null;
    for (var i = 0; i < r.length; i++) {
      var nomePlNorm = (r[i].name || '').toLowerCase().replace('equipe ', '').trim();
      if (nomePlNorm.includes(nomeNorm) || nomeNorm.includes(nomePlNorm)) { equipe = r[i]; break; }
    }
    if (!equipe) return null;

    var headCoach = null;
    if (equipe.team_coaches && equipe.team_coaches.length > 0) {
      for (var c = 0; c < equipe.team_coaches.length; c++) {
        if (equipe.team_coaches[c].is_head && equipe.team_coaches[c].profiles) {
          headCoach = equipe.team_coaches[c].profiles; break;
        }
      }
      if (!headCoach && equipe.team_coaches[0].profiles) headCoach = equipe.team_coaches[0].profiles;
    }

    var proximasDatas = gerarProximasDatasAgendamento(equipe.id);
    var datasFuturas = proximasDatas
      .filter(function(d) { return d !== '-'; })
      .map(function(display) { return { display: display, iso: null }; });

    var coachPhone = headCoach ? (headCoach.phone || '') : '';
    var coachWA = coachPhone.replace(/\D/g, '');

    return {
      endereco       : equipe.training_locations ? equipe.training_locations.address : '',
      tecnico        : headCoach ? headCoach.full_name : '',
      coach_whatsapp : coachWA.length >= 8 ? coachWA : '',
      proximas_datas : datasFuturas
    };
  } catch(e) { Logger.log('[ERRO buscarDetalhesEquipeDoSupabase] ' + e); return null; }
}

// =======================================================================
// NORMALIZAÇÃO
// =======================================================================
function normalizarDadosAgendamento(equipeNome) {
  try {
    var url = SUPABASE_URL + '/rest/v1/teams?select=name,training_locations(address)&is_active=eq.true';
    var r = JSON.parse(UrlFetchApp.fetch(url, {
      method: 'get',
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
      muteHttpExceptions: true, deadline: FETCH_DEADLINE
    }).getContentText());
    var eq = escolherEquipePorNome_(r, equipeNome);
    if (eq) return { equipe: eq.name, local: eq.training_locations ? eq.training_locations.address : '' };
  } catch(e) { Logger.log('[ERRO normalizarDadosAgendamento] ' + e); }
  return null;
}

// =======================================================================
// UTILITÁRIOS E VALIDAÇÃO
// =======================================================================
function processarReagendamentoDireto(idAgendamento, whatsapp, novaDataISO) {
  try {
    var hoje = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
    // Qualquer agendamento ativo deste WhatsApp (família com mais de um atleta), nunca o de outro número.
    var agendamento = agendamentosAtivos_(obterAgendamentosDoTelefone(whatsapp), hoje).filter(function(t) { return t.id === idAgendamento; })[0];
    if (!agendamento)
      return { sucesso: false, erro: 'Agendamento não encontrado.' };
    var qtd = agendamento.reschedule_count || 0;
    var ultimoReag = agendamento.last_rescheduled_at || null;
    if (qtd > 0 && ultimoReag) {
      var diasDesde = Math.floor((new Date(hoje) - new Date(ultimoReag)) / 86400000);
      if (diasDesde < 30)
        return { sucesso: false, erro: 'Reagendamento disponível em ' + (30 - diasDesde) + ' dia(s).' };
    }
    var salvo = atualizarAgendamentoExistente(
      { id: idAgendamento, equipe: agendamento.target_team, data: novaDataISO, local: agendamento.target_location },
      qtd, hoje
    );
    return { sucesso: salvo };
  } catch (e) {
    Logger.log('[ERRO processarReagendamentoDireto] ' + e);
    return { sucesso: false, erro: 'Erro interno ao processar reagendamento.' };
  }
}

function validarNomeMenor(nomeEquipe,nomeMenor) {
  var team=buscarEquipeAgendamento_(nomeEquipe);
  if(!bookingTeamIsMinor_(team)) return {valido:true};
  var name=String(nomeMenor||'').trim();
  return {valido:name.split(/\s+/).length>=2 && PALAVRAS_INVALIDAS_NOME.indexOf(name.toLowerCase())===-1};
}

// Data sem ano que já passou (ex.: "6 de fevereiro" dito em dezembro) é do ano seguinte. Agendamento nunca é no passado.
// Caso real (…0029): o resumo do Flash-Lite dizia "13 de fevereiro de 2026" (já passou); o servidor gravava 2027 e
// a família lia o ano errado. Corrige o ano no texto com a mesma regra da gravação.
var MESES_PT = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
function corrigirAnoNoTexto_(texto) {
  return String(texto || '').replace(/(\d{1,2})( de )([A-Za-zçÇ]+)( de )(20\d\d)/g, function(tudo, dia, de1, mes, de2, ano) {
    var m = MESES_PT.indexOf(consentName_(mes));
    if (m < 0) return tudo;
    var iso = ano + '-' + ('0' + (m + 1)).slice(-2) + '-' + ('0' + dia).slice(-2) + 'T12:00';
    var novo = corrigirAnoFuturo_(iso);
    return dia + de1 + mes + de2 + String(novo).slice(0, 4);
  });
}
function corrigirAnoFuturo_(iso) {
  var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(iso || ''));
  if (!m) return iso;
  var dt = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0);
  var limite = Date.now() - 24 * 3600e3;
  if (dt.getTime() >= limite) return iso;
  // O modelo às vezes escreve um ano antigo (ex.: 2025): avança até 3 anos para a próxima ocorrência da data.
  for (var k = 1; k <= 3; k++) {
    var proximo = new Date(dt.getFullYear() + k, dt.getMonth(), dt.getDate(), dt.getHours(), dt.getMinutes(), 0);
    if (proximo.getTime() >= limite && proximo.getTime() - Date.now() < 200 * 86400e3)
      return Utilities.formatDate(proximo, 'America/Sao_Paulo', "yyyy-MM-dd'T'HH:mm");
  }
  return iso;
}

function sanitizarDataParaISO(dataStr) {
  if (!dataStr) return dataStr;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(dataStr)) return dataStr.substring(0, 16);
  var meses = { 'janeiro':1,'fevereiro':2,'marco':3,'abril':4,'maio':5,'junho':6,
                'julho':7,'agosto':8,'setembro':9,'outubro':10,'novembro':11,'dezembro':12 };
  var normalizado = dataStr.toLowerCase()
    .replace(/ç/g,'c').replace(/ã/g,'a').replace(/á/g,'a')
    .replace(/é/g,'e').replace(/ê/g,'e').replace(/ó/g,'o');
  var match = normalizado.match(/(\d{1,2})\s+de\s+([a-z]+)(?:\s+de\s+(\d{4}))?(?:[^0-9]*(\d{1,2})(?::|h)?(\d{2})?)?/);
  if (match) {
    var dia = parseInt(match[1], 10), mes = meses[match[2]],
        ano  = match[3] ? parseInt(match[3], 10) : new Date().getFullYear(),
        hora = match[4] ? parseInt(match[4], 10) : 0,
        min  = match[5] ? parseInt(match[5], 10) : 0;
    if (mes) return Utilities.formatDate(new Date(ano, mes - 1, dia, hora, min, 0), 'America/Sao_Paulo', "yyyy-MM-dd'T'HH:mm");
  }
  var matchSlash = normalizado.match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s*(?:às|-)?\s*(\d{1,2})(?::|h)?(\d{2})?)?/);
  if (matchSlash) {
    var horaS = matchSlash[4] ? parseInt(matchSlash[4], 10) : 0,
        minS  = matchSlash[5] ? parseInt(matchSlash[5], 10) : 0;
    return Utilities.formatDate(
      new Date(parseInt(matchSlash[3]), parseInt(matchSlash[2]) - 1, parseInt(matchSlash[1]), horaS, minS, 0),
      'America/Sao_Paulo', "yyyy-MM-dd'T'HH:mm"
    );
  }
  return dataStr;
}

// =======================================================================
// SUPABASE — TRYOUTS
// =======================================================================
function obterAgendamentoAtivo(whatsapp) {
  // Exclui apenas cancelados. Qualquer outro status (PENDING, CONFIRMED,
  // IN_EVALUATION, IN_REGISTRATION, TECNOFIT...) deve seguir sendo tratado
  // como agendamento ativo para que o chatbot roteie a tela correta (countdown/timeline).
  try {
    return _buscarTryoutPorTelefone(whatsapp);
  } catch(e) { Logger.log('[ERRO obterAgendamentoAtivo] ' + e); return null; }
}

function _buscarTryoutPorTelefone(telefone) {
  var lista = _buscarTryoutsPorTelefone(telefone);
  return lista.length ? lista[0] : null;
}

// Todos os agendamentos não cancelados deste WhatsApp, do mais recente para o mais antigo
// (uma família pode agendar mais de um atleta pelo mesmo número).
function _buscarTryoutsPorTelefone(telefone) {
  var alvo = normalizarTelefoneComparavel(telefone);
  if (!alvo) return [];
  // Sem filtro de igualdade por telefone no banco (formatos variam entre
  // quem gravou o registro) — busca os mais recentes não-cancelados e
  // compara o telefone normalizado em memória.
  // Sem limite curto: com mais de 200 agendamentos, os aprovados mais antigos não eram encontrados
  // e o atleta caía no chat em vez de abrir a jornada de cadastro.
  var url = SUPABASE_URL + '/rest/v1/tryouts?status=not.in.(CANCELLED,CANCELED)&order=created_at.desc&limit=5000';
  var r = JSON.parse(UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
    muteHttpExceptions: true, deadline: FETCH_DEADLINE
  }).getContentText());
  if (!r || !r.length) return [];
  return r.filter(function(t) { return normalizarTelefoneComparavel(t.whatsapp_phone) === alvo; });
}

function obterAgendamentosDoTelefone(whatsapp) {
  try { return _buscarTryoutsPorTelefone(whatsapp); }
  catch(e) { Logger.log('[ERRO obterAgendamentosDoTelefone] ' + e); return []; }
}

// =======================================================================
// FAMÍLIA — MAIS DE UM ATLETA NO MESMO WHATSAPP
// =======================================================================
// Exceção, não regra: o prompt só ganha instruções extras quando a própria família diz que são dois
// ou mais atletas. O controle (quem já foi agendado, dados do responsável, convite para o próximo)
// fica no servidor, porque o modelo só recebe as últimas mensagens da conversa.
var LIMITE_DIARIO_FAMILIA = 40;
// Uma pergunta só (nada de "nome completo e idade" juntos). O que a família já contou do próximo atleta
// (idade, sexo) o modelo reaproveita; ele só pergunta o que faltar.
var CONVITE_PROXIMO_ATLETA = 'Quer agendar mais um atleta agora? Se era só isso, está tudo certo! 🏐';
var INICIO_PROXIMO_CURTO = 'Claro! Vamos agendar mais um atleta. 🏐';
var INICIO_PROXIMO_ATLETA = 'Claro! Vamos agendar mais um atleta. Qual a idade dele(a)? 🏐';
// Textos antigos, que ainda podem estar no histórico de conversas abertas antes da mudança
var CONVITES_ANTIGOS = ['É só me dizer o nome completo e a idade dele(a).', 'Qual o nome completo e a idade dele(a)?'];
var SINAL_VARIOS_ATLETAS = /\b(dois|duas|tr[eê]s|quatro|2|3|4)\s+(filh|crian|menin|garot|atletas|pequen)|\b(trig[eê]me|g[eê]me)|\b(meus|minhas|os|as|pros|pras|pr[oa]s meus|pr[oa]s minhas)\s+(filh|crian|menin|garot|pequen)[a-zçãõáéí]*s\b|\boutr[oa]\s+(filh|crian|menin|atleta)|\birm[aã]o?s\b|\birm[aã]o?\s+del[ea]\b|\b(os|as|pros|pras|meus|minhas) (dois|duas|tr[eê]s|2|3)\b|\b(ambos|ambas)\b|\bmais (um|uma) (filh|crian|atleta)|\bfilha\b[\s\S]*\bfilho\b|\bfilho\b[\s\S]*\bfilha\b|\b(ela|ele|um|uma)\s+(tem\s+)?\d{1,2}\b[\s\S]*\b(e|o|a)\s+(ele|ela|outr[oa])\b|\bmais (velh|nov)[oa]\b[\s\S]*\bmais (velh|nov)[oa]\b|\b(tenho|s[aã]o)\s+(dois|duas|tr[eê]s|2|3)\b/i;

function nomeAtletaTryout_(t) { return String((t && (t.minor_name || t.name)) || '').trim(); }

// Mesmo atleta: nomes iguais, ou o nome mais curto inteiro dentro do mais longo com o mesmo primeiro e último nome
// ("Pedro Souza" = "Pedro Henrique Souza"). Irmãos com nome composto continuam diferentes ("Ana Clara" x "Ana Luiza").
function mesmoAtleta_(a, b) {
  var x = consentName_(a).split(' ').filter(Boolean), y = consentName_(b).split(' ').filter(Boolean);
  if (!x.length || !y.length) return false;
  if (x.join(' ') === y.join(' ')) return true;
  if (x[0] !== y[0] || x[x.length - 1] !== y[y.length - 1]) return false;
  var curto = x.length <= y.length ? x : y, longo = curto === x ? y : x;
  return curto.every(function(t) { return longo.indexOf(t) >= 0; }) && curto.length < longo.length;
}

function sinalVariosAtletas_(texto) { return SINAL_VARIOS_ATLETAS.test(String(texto || '')); }

function quantidadeAtletasCitada_(texto) {
  var t = consentName_(texto);
  // "são 3", "tenho 3", "os três": a quantidade sozinha também conta (caso real …0023: "sao 3" ficava sem quantidade)
  if (/\b(quatro|4)\s+(filh|crian|menin|garot|atletas)|\b(os|as|pros|pras|meus|minhas|tenho|sao) (quatro|4)\b/.test(t)) return 4;
  if (/\b(tres|3)\s+(filh|crian|menin|garot|atletas)|trigeme|\b(os|as|pros|pras|meus|minhas|tenho|sao) (tres|3)\b/.test(t)) return 3;
  if (/\b(dois|duas|2)\s+(filh|crian|menin|garot|atletas)|\bgeme|\b(os|as|pros|pras|meus|minhas|tenho|sao) (dois|duas|2)\b|\b(ambos|ambas)\b/.test(t)) return 2;
  // "minha filha e meu filho", "ela tem 12 e ele 16", "um tem 12 e o outro 16": dois atletas
  if (/\bfilha\b.*\bfilho\b|\bfilho\b.*\bfilha\b|\b(ela|ele|um|uma)\s+(tem\s+)?\d{1,2}\b.*\b(e|o|a)\s+(ele|ela|outr[oa])\b|\bmais (velh|nov)[oa]\b.*\bmais (velh|nov)[oa]\b/.test(t)) return 2;
  return null;
}

function textoMensagem_(m) { return (m && m.parts && m.parts[0] && m.parts[0].text) || ''; }

// Agendamentos que ainda podem ser reagendados: confirmados ou pendentes; um antigo só conta se a data for recente.
function agendamentosAtivos_(lista, hoje) {
  var limite = Utilities.formatDate(new Date(new Date(hoje + 'T12:00:00').getTime() - 30 * 86400000), 'America/Sao_Paulo', 'yyyy-MM-dd');
  return (lista || []).filter(function(t, i) {
    if (t.status !== 'CONFIRMED' && t.status !== 'PENDING') return false;
    return i === 0 || String(t.scheduled_at || '').slice(0, 10) >= limite;
  });
}

// pediu: a família disse que são vários atletas (ou o assistente já abriu o próximo agendamento).
// proximo: a conversa agora é o agendamento de mais um atleta (o prompt volta a ser o de novo agendamento).
function estadoFamilia_(history, ativos) {
  history = history || [];
  var pediu = false, quantidade = null, ultimoConvite = -1;
  for (var i = 0; i < history.length; i++) {
    var txt = textoMensagem_(history[i]);
    if (history[i].role === 'user') {
      if (sinalVariosAtletas_(txt)) { pediu = true; quantidade = quantidadeAtletasCitada_(txt) || quantidade; }
    } else if (txt.indexOf(CONVITE_PROXIMO_ATLETA) >= 0 || txt.indexOf(INICIO_PROXIMO_ATLETA) >= 0 || txt.indexOf(INICIO_PROXIMO_CURTO) >= 0 ||
               CONVITES_ANTIGOS.some(function(a) { return txt.indexOf(a) >= 0; })) {
      pediu = true; ultimoConvite = i;
    }
  }
  var ultimaUsuario = '', ultimaBot = '';
  for (var j = history.length - 1; j >= 0; j--) if (history[j].role === 'user') { ultimaUsuario = textoMensagem_(history[j]); break; }
  for (var jb = history.length - 1; jb >= 0; jb--) if (history[jb].role === 'model') { ultimaBot = textoMensagem_(history[jb]); break; }
  var proximo = false;
  if (ativos && ativos.length && !(quantidade && ativos.length >= quantidade && !sinalVariosAtletas_(ultimaUsuario))) {
    if (sinalVariosAtletas_(ultimaUsuario)) proximo = true;
    else if (ultimoConvite >= 0) {
      // O convite vale enquanto o próximo atleta é agendado: até 2 horas depois dele (conversas com "não, outra data"
      // passavam do antigo limite de 8 mensagens e caíam no reagendamento do primeiro atleta), ou até a família
      // completar a quantidade de atletas que informou.
      var faltam = quantidade && ativos.length < quantidade;
      if (conviteRecente_(history[ultimoConvite], history.length - ultimoConvite) || faltam) {
        var resposta = '';
        for (var k = ultimoConvite + 1; k < history.length; k++) if (history[k].role === 'user') { resposta = textoMensagem_(history[k]); break; }
        proximo = !/^\s*(n[aã]o|nao|s[oó] (isso|esse|essa)|era s[oó]|obrigad|valeu|tudo certo)/i.test(resposta);
      }
    } else if (pediu && quantidade && ativos.length < quantidade &&
               !/^\s*(n[aã]o|nao|s[oó] (isso|esse|essa)|era s[oó]|obrigad|valeu|tudo certo)/i.test(ultimaUsuario) &&
               !/\b(mud|remarc|reagend|troc|desmarc|cancel|outra data|outro dia)/i.test(consentName_(ultimaUsuario)) &&
               !/mudan[cç]a de data|nova data|reagend|alterad|remarc/i.test(ultimaBot) &&
               !ativos.some(function(t) { var p = consentName_(nomeAtletaTryout_(t)).split(' ')[0]; return p && new RegExp('\\b' + p + '\\b').test(consentName_(ultimaUsuario)); })) {
      // Fica no reagendamento quando a conversa já está nele (o "isso" que confirma a nova data) ou quando a mãe fala
      // de um filho que já está agendado ("a julia tem dentista dia 13").
      // Caso real (…0023): a família disse "são 3" e o modelo emendou sozinho o próximo filho, sem o convite do servidor.
      // Sem isto a resposta seguinte ia para o prompt de reagendamento e saía um "Claro! Vamos agendar mais um atleta."
      // no meio da conversa. Enquanto faltar atleta, segue no novo agendamento (pedidos de mudança continuam indo para o reagendamento).
      proximo = true;
    }
  }
  return { pediu: pediu, quantidade: quantidade, proximo: proximo };
}

// Convite recente: pela hora da mensagem (2 h; diferença de minutos no relógio do aparelho não importa) ou,
// em mensagem sem hora, pela distância no histórico.
var CONVITE_VALIDADE_MS = 2 * 60 * 60 * 1000;
function conviteRecente_(mensagem, distancia) {
  var ts = mensagem && mensagem.timestamp ? Date.parse(mensagem.timestamp) : NaN;
  if (!isNaN(ts)) return Date.now() - ts <= CONVITE_VALIDADE_MS;
  return distancia <= 30;
}

// O modelo recebe só as últimas MAX_HISTORY_MSGS mensagens. O que a família disse antes (idades, sexo, nomes,
// "a de 12 é menina") não pode sumir: o começo da conversa vai resumido no prompt. Tudo o que o usuário escreveu
// entra inteiro; as falas do bot entram encurtadas, só para dar sentido a respostas como "12" ou "sim".
function blocoConversaAnterior_(anteriores) {
  if (!anteriores || !anteriores.length) return '';
  var linhas = anteriores.slice(-80).map(function(m) {
    var t = textoMensagem_(m).replace(/\[(BOOKING|REAGENDAR)\][\s\S]*?\[\/\1\]/g, '').replace(/\s+/g, ' ').trim();
    return m.role === 'user' ? 'Usuário: ' + t.slice(0, 400) : 'Bot: ' + t.slice(0, 160) + (t.length > 160 ? '…' : '');
  });
  return '🧠 INÍCIO DESTA CONVERSA (mensagens que já saíram do histórico abaixo; o que o usuário informou aqui CONTINUA VALENDO — idades, sexo, nomes e escolhas. NÃO pergunte de novo):\n' +
    linhas.join('\n') + '\n\n';
}

// Bloco curto, só nas conversas de famílias com mais de um atleta.
function blocoFamilia_(ativos) {
  var txt = '\n👨‍👩‍👧 MAIS DE UM ATLETA: agende UM POR VEZ. Conclua os passos até a tag [BOOKING] de um atleta e só depois comece o próximo.';
  if (ativos && ativos.length) {
    txt += ' Já agendados neste WhatsApp (NÃO agende de novo): ' + ativos.map(function(t) {
      return nomeAtletaTryout_(t) + ' (' + t.target_team + ', ' + String(t.scheduled_at || '').slice(0, 16) + ')';
    }).join('; ') + '.';
    var g = null;
    for (var i = 0; i < ativos.length && !g; i++) {
      var bc = ativos[i].booking_consent;
      if (ativos[i].minor_name && bc && bc.guardianName && bc.guardianPhone) g = bc;
    }
    if (g) txt += ' Responsável já informado: ' + g.guardianName + ', ' + (g.guardianRelationship === 'LEGAL_GUARDIAN' ? 'RESPONSAVEL_LEGAL' : 'PAI_MAE') +
      ', WhatsApp ' + g.guardianPhone + ', quem_agenda ' + (g.declaredBy === 'MINOR' ? 'ATLETA' : 'RESPONSAVEL') +
      '. Para o próximo atleta menor, pergunte uma vez se o responsável é o mesmo; se SIM, reaproveite esses dados; se NÃO, siga o PASSO 3.';
  }
  return txt + '\n\n';
}

// Ficha já criada para ESTE agendamento: vínculo gravado, status final, ou ficha com o mesmo telefone E o mesmo nome.
// (Antes bastava o telefone: o irmão de um atleta matriculado aparecia como já cadastrado e não conseguia se matricular.)
function tryoutCadastrado_(t, fichas) {
  if (!t) return false;
  if (t.athlete_id || t.status === 'ENROLLED' || t.status === 'TECNOFIT') return true;
  var nome = nomeAtletaTryout_(t);
  return (fichas || []).some(function(f) { return mesmoAtleta_(f.full_name, nome); });
}

// Atletas que aparecem na tela "Seus atletas": um cartão por atleta (o agendamento mais recente de cada um),
// sem os resultados antigos de outros ciclos.
function atletasDaFamilia_(lista, fichas, hoje) {
  var limite = Utilities.formatDate(new Date(new Date(hoje + 'T12:00:00').getTime() - 120 * 86400000), 'America/Sao_Paulo', 'yyyy-MM-dd');
  var vistos = [], out = [];
  (lista || []).forEach(function(t) {
    var nome = nomeAtletaTryout_(t);
    if (vistos.some(function(v) { return mesmoAtleta_(v, nome); })) return;
    vistos.push(nome);
    var cadastrado = tryoutCadastrado_(t, fichas);
    var recente = String(t.scheduled_at || t.created_at || '').slice(0, 10) >= limite;
    var emAberto = t.status === 'CONFIRMED' || t.status === 'PENDING' || t.status === 'IN_EVALUATION' ||
      ((t.status === 'APPROVED' || t.status === 'IN_REGISTRATION') && !cadastrado);
    if (!recente && !emAberto) return;
    var card = {};
    for (var k in t) if (Object.prototype.hasOwnProperty.call(t, k)) card[k] = t[k];
    card.atleta = nome; card.isCadastrado = cadastrado;
    out.push(card);
  });
  return out;
}

// -----------------------------------------------------------------------
// NOVA FUNÇÃO: Buscar o UUID da equipe pelo nome
// -----------------------------------------------------------------------
function buscarTeamId(equipeNome) {
  try {
    var url = SUPABASE_URL + '/rest/v1/teams?select=id,name&is_active=eq.true';
    var r = JSON.parse(UrlFetchApp.fetch(url, {
      method: 'get',
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
      muteHttpExceptions: true, deadline: FETCH_DEADLINE
    }).getContentText());
    var eq = escolherEquipePorNome_(r, equipeNome);
    if (eq) return eq.id;
  } catch(e) { Logger.log('[ERRO buscarTeamId] ' + e); }
  return null;
}

// Nome de equipe para comparar: sem acento, minúsculo, sem "equipe" no início e com espaços simples.
function nomeEquipeNorm_(nome) {
  return String(nome || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/\s+/g, ' ').trim().replace(/^equipe /, '');
}

// Escolhe a equipe pelo nome: o nome exato vem primeiro. Nome parecido (um contém o outro) só vale se for
// UMA equipe; com mais de uma (ex.: "Pré-equipe" e "Pré-equipe B (Núcleo Funcel)") não adivinha e devolve null.
function escolherEquipePorNome_(lista, nome) {
  var alvo = nomeEquipeNorm_(nome);
  if (!alvo || !lista || !lista.length) return null;
  var exatas = lista.filter(function(t) { return nomeEquipeNorm_(t.name) === alvo; });
  if (exatas.length) return exatas[0];
  var parecidas = lista.filter(function(t) {
    var n = nomeEquipeNorm_(t.name);
    return n && (n.indexOf(alvo) >= 0 || alvo.indexOf(n) >= 0);
  });
  if (parecidas.length > 1) Logger.log('[AVISO escolherEquipePorNome_] nome ambíguo "' + nome + '": ' + parecidas.map(function(t) { return t.name; }).join(', '));
  return parecidas.length === 1 ? parecidas[0] : null;
}

// Posições abertas AGORA (sem cache): usado na hora de gravar o agendamento.
function buscarPosicoesAbertas_(teamId) {
  var r = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/team_open_positions?team_id=eq.' + encodeURIComponent(teamId) + '&select=position', {
    method: 'get', headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY }, muteHttpExceptions: true, deadline: FETCH_DEADLINE });
  if (r.getResponseCode() >= 300) throw new Error('Não foi possível conferir as posições abertas agora. Tente de novo em instantes.');
  return (JSON.parse(r.getContentText() || '[]') || []).map(function(p) { return p.position; });
}

// Confere se o agendamento é de uma turma da grade do ciclo ofertado e de uma data a partir do retorno dos treinos.
// Devolve o texto para o usuário, ou null se estiver tudo certo. Falha de leitura não bloqueia (a grade por ciclo é opcional).
function verificarOferta_(equipeNome, dataISO) {
  try {
    var oferta = ofertaDoCiclo_();
    if (!oferta.ativa) return null;
    var id = buscarTeamId(equipeNome);
    if (id && !equipeNaOferta_(id, oferta)) return 'A turma ' + equipeNome + ' não faz parte da grade de ' + oferta.ano + '. Escolha uma das turmas do quadro, por favor. 🏐';
    var desde = id ? desdeDaEquipe_(id, oferta) : oferta.desde;
    if (desde && String(dataISO || '').slice(0, 10) < desde) return 'Os treinos ' + (id ? 'da turma ' + equipeNome + ' ' : '') + 'em ' + oferta.ano + ' começam em ' + desde.split('-').reverse().join('/') + '. Escolha uma data a partir daí, por favor. 🏐';
    if (id && dataISO && !dentroDoCiclo_(id, dataISO, oferta)) return 'Nessa data a turma ' + equipeNome + ' está em recesso, sem treino. Escolha outra data, por favor. 🏐';
  } catch(e) { Logger.log('[WARN verificarOferta_] ' + e); }
  return null;
}

function registrarAgendamento(whatsapp, nome, data) {
  var team = buscarEquipeAgendamento_(data.equipe);
  var booking = bookingForTeam_(team,nome,data,whatsapp);
  var teamId = team.id;
  var position = null;
  try { position = bookingPositionForTeam_(team, team.competitive === true ? buscarPosicoesAbertas_(team.id) : [], data.posicao); }
  catch (positionError) { Logger.log('[AVISO registrarAgendamento] posição: ' + positionError.message); return false; }
  data.nome_menor = booking.minor_name;
  data.whatsapp_responsavel = booking.guardian_phone || null;
  var payload = JSON.stringify({
    whatsapp_phone: whatsapp, name: booking.name, target_team: team.name,
    scheduled_at: data.data, target_location: data.local,
    status: booking.status, reschedule_count: 0, minor_name: booking.minor_name, booking_consent: booking.booking_consent,
    team_id: teamId, position: position
  });
  // O id do agendamento só é pedido de volta quando há sessão de métricas. Se a chave não puder ler a
  // linha criada (401/403), o PostgreSQL desfaz o INSERT inteiro; então repetimos com return=minimal
  // para que o agendamento nunca dependa da coleta de métricas.
  var inserir = function(prefer) {
    return UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/tryouts', {
      method: 'post',
      headers: {
        'apikey': SUPABASE_KEY,
        'Authorization': 'Bearer ' + SUPABASE_KEY,
        'Content-Type': 'application/json',
        'Prefer': prefer
      },
      payload: payload, muteHttpExceptions: true, deadline: FETCH_DEADLINE
    });
  };
  try {
    var res = inserir(CHAT_METRICS_CONTEXT ? 'return=representation' : 'return=minimal');
    var code = res.getResponseCode();
    if (CHAT_METRICS_CONTEXT && (code === 401 || code === 403)) {
      Logger.log('[METRICS_ERROR] booking id not readable with current key; retrying without representation');
      res = inserir('return=minimal');
      code = res.getResponseCode();
    }
    if (code >= 400) {
      Logger.log('[ERRO registrarAgendamento] HTTP ' + code + ' — ' + res.getContentText());
    }
    if (code < 400 && CHAT_METRICS_CONTEXT) {
      try {
        var created = JSON.parse(res.getContentText() || '[]');
        if (created[0] && created[0].id) metricsSafeEvent_(CHAT_METRICS_CONTEXT, 'booking', { tryout: created[0].id });
      } catch (metricsError) { Logger.log('[METRICS_ERROR] booking response could not be read'); }
    }
    if (code < 400) BOOKING_LAST_RESULT = booking;
    return code < 400;
  } catch(e) { Logger.log('[ERRO registrarAgendamento] ' + e); return false; }
}

function atualizarAgendamentoExistente(novaData, qtdAtual, hoje) {
  try {
    var existing=obterAgendamentosDoTelefone(BOOKING_CONTACT_PHONE).filter(function(t){ return t.id===novaData.id && (t.status==='CONFIRMED' || t.status==='PENDING'); })[0];
    if(!existing) return false;
    var novoTeamId = buscarTeamId(novaData.equipe);

    var res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/tryouts?id=eq.' + novaData.id, {
      method: 'patch',
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Content-Type': 'application/json' },
      payload: JSON.stringify({
        target_team: novaData.equipe, scheduled_at: novaData.data, target_location: novaData.local,
        team_id: novoTeamId,
        reschedule_count: (qtdAtual || 0) + 1, last_rescheduled_at: hoje
      }),
      muteHttpExceptions: true, deadline: FETCH_DEADLINE
    });
    return res.getResponseCode() < 400;
  } catch(e) { Logger.log('[ERRO atualizarAgendamentoExistente] ' + e); return false; }
}

// =======================================================================
// SUPABASE — CHATLOGS
// =======================================================================
function salvarHistoricoSupabase(whatsapp, nome, historyObj, mensagensHoje, dateToday, fase) {
  try {
    UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/chatlogs', {
      method: 'post',
      headers: {
        'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY,
        'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates'
      },
      payload: JSON.stringify({
        whatsapp: whatsapp, nome: nome, history: historyObj,
        messages_today: mensagensHoje || 0,
        date_today     : dateToday || Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd'),
        updated_at     : new Date().toISOString(),
        fase           : fase || FASE.INICIO
      }),
      muteHttpExceptions: true, deadline: FETCH_DEADLINE
    });
  } catch(e) { Logger.log('[ERRO salvarHistoricoSupabase] ' + e); }
}

function atualizarFaseSupabase(whatsapp, fase) {
  try {
    UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/chatlogs?whatsapp=eq.' + encodeURIComponent(whatsapp), {
      method: 'patch',
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY, 'Content-Type': 'application/json' },
      payload: JSON.stringify({ fase: fase, updated_at: new Date().toISOString() }),
      muteHttpExceptions: true, deadline: FETCH_DEADLINE
    });
  } catch(e) { Logger.log('[ERRO atualizarFaseSupabase] ' + e); }
}

// =======================================================================
// E-MAIL
// =======================================================================
function enviarEmailAgendamento(dadosBooking, nomeResponsavel, whatsapp) {
  try {
    var assunto = '🗓 Alerta de Agendamento — ' + (dadosBooking.equipe || '') + ' — ' + nomeResponsavel;
    var numeroLimpo = whatsapp.replace(/\D/g, '');
    if (numeroLimpo.length === 10 || numeroLimpo.length === 11) numeroLimpo = '55' + numeroLimpo;
    var waIconHtml = "<a href='https://wa.me/" + numeroLimpo + "' target='_blank' style='text-decoration:none;color:#333;display:inline-flex;align-items:center;'>" + whatsapp + "<img src='https://upload.wikimedia.org/wikipedia/commons/6/6b/WhatsApp.svg' width='16' height='16' style='margin-left:8px;vertical-align:middle;' alt='WhatsApp'></a>";
    var dataFormatada = dadosBooking.data || '-';
    if (dadosBooking.data && dadosBooking.data.includes('T')) {
      var partes = dadosBooking.data.split('T'), d = partes[0].split('-');
      dataFormatada = d[2] + '/' + d[1] + '/' + d[0];
      if (partes[1] && partes[1] !== '00:00') dataFormatada += ' às ' + partes[1];
    }
    var td = "border-bottom:1px solid #ddd;padding:10px 0;color:#333;";
    var mensagem  = "<p style='font-family:Arial,sans-serif;font-size:16px;color:#333;'>Olá!</p>";
    mensagem += "<p style='font-family:Arial,sans-serif;font-size:16px;color:#333;'>Um novo agendamento foi confirmado pelo Assistente Virtual Apollo:</p><br>";
    mensagem += "<table style='border-collapse:collapse;width:100%;font-family:Arial,sans-serif;font-size:14px;'>";
    mensagem += "<tr><th style='border-bottom:2px solid #ee453b;text-align:left;padding:8px 0;color:#ee453b;width:30%;'>DADO</th><th style='border-bottom:2px solid #ee453b;text-align:left;padding:8px 0;color:#ee453b;width:70%;'>INFORMAÇÃO</th></tr>";
    mensagem += "<tr><td style='" + td + "'><strong>Responsável</strong></td><td style='" + td + "'>" + nomeResponsavel + "</td></tr>";
    mensagem += "<tr><td style='" + td + "'><strong>WhatsApp</strong></td><td style='" + td + "'>" + waIconHtml + "</td></tr>";
    mensagem += "<tr><td style='" + td + "'><strong>Equipe</strong></td><td style='" + td + "'>" + (dadosBooking.equipe || '-') + "</td></tr>";
    mensagem += "<tr><td style='" + td + "'><strong>Data/Horário</strong></td><td style='" + td + "'>" + dataFormatada + "</td></tr>";
    mensagem += "<tr><td style='" + td + "'><strong>Local</strong></td><td style='" + td + "'>" + (dadosBooking.local || '-') + "</td></tr>";
    if (dadosBooking.whatsapp_responsavel && consentPhone_(dadosBooking.whatsapp_responsavel) !== consentPhone_(whatsapp)) mensagem += "<tr><td style='" + td + "'><strong>WhatsApp do responsável</strong></td><td style='" + td + "'>" + dadosBooking.whatsapp_responsavel + " (agendamento feito pelo próprio atleta)</td></tr>";
    if (dadosBooking.posicao) mensagem += "<tr><td style='" + td + "'><strong>Posição avaliada</strong></td><td style='" + td + "'>" + dadosBooking.posicao + "</td></tr>";
    if (dadosBooking.nome_menor) mensagem += "<tr><td style='" + td + "'><strong>Atleta (Menor)</strong></td><td style='" + td + "'>" + dadosBooking.nome_menor + "</td></tr>";
    mensagem += "</table><br><p style='font-family:Arial,sans-serif;font-size:14px;color:#555;'><i>To the moon and beyond.</i></p><hr style='border:0;border-top:1px solid #ccc;'>";
    mensagem += "<table style='width:100%;max-width:400px;border-collapse:collapse;margin:20px 0;'><tr><td style='width:30%;text-align:left;vertical-align:middle;'><img src='https://drive.google.com/uc?export=view&id=1WBV8jkaSIoQoW5Y3OorkaV_7uIbLUBgj' alt='Logo' style='width:100px;height:auto;display:block;'></td><td style='width:70%;text-align:left;vertical-align:middle;padding-left:20px;'><p style='font-family:Arial,sans-serif;font-size:16px;color:#333333;margin:0;'>Assistente Virtual Apollo</p></td></tr></table>";
    GmailApp.sendEmail(EMAIL_NOTIFICACAO, assunto, '', { htmlBody: mensagem });
  } catch (e) { Logger.log('[ERRO enviarEmailAgendamento] ' + e); }
}

// =======================================================================
// EXTRAÇÃO DE QUADRO DE EQUIPES — SUPABASE
// =======================================================================
function obterQuadroDoSupabase() {
  try {
    var cached = CacheService.getScriptCache().get(CACHE_KEY_QUADRO);
    if (cached && cached !== 'Nenhuma equipe cadastrada.' && cached.indexOf('EQUIPE:') !== -1) return cached;
  } catch(e) {}

  try {
    var url = SUPABASE_URL + '/rest/v1/teams' +
      '?select=id,name,category,gender,competitive,age_min,age_max,description,training_schedule,' +
      'training_locations(address),' +
      'team_coaches(is_head,profiles(full_name,phone))' +
      '&is_active=eq.true&available_for_booking=eq.true&order=name.asc';
    var resp = UrlFetchApp.fetch(url, {
      method: 'get',
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
      muteHttpExceptions: true, deadline: FETCH_DEADLINE
    });
    var rawText = resp.getContentText();
    var httpCode = resp.getResponseCode();
    Logger.log('[obterQuadroDoSupabase] HTTP ' + httpCode + ' | corpo: ' + rawText.substring(0, 600));
    var equipes = JSON.parse(rawText);
    if (!Array.isArray(equipes) || equipes.length === 0) {
      Logger.log('[obterQuadroDoSupabase] Resposta não é array ou está vazia. Corpo: ' + rawText.substring(0, 400));
      return 'Nenhuma equipe cadastrada.';
    }

    // Buscar todas as datas bloqueadas dos próximos 90 dias de uma só vez
    var hoje = new Date();
    var fim90 = new Date(hoje); fim90.setDate(fim90.getDate() + 90);
    var hojeStr = Utilities.formatDate(hoje, 'America/Sao_Paulo', 'yyyy-MM-dd');
    var fimStr  = Utilities.formatDate(fim90, 'America/Sao_Paulo', 'yyyy-MM-dd');
    var allBlocked = {};
    try {
      var blockedUrl = SUPABASE_URL + '/rest/v1/team_unavailable_dates' +
        '?date=gte.' + hojeStr + '&date=lte.' + fimStr + '&select=team_id,date';
      var br = JSON.parse(UrlFetchApp.fetch(blockedUrl, {
        method: 'get',
        headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
        muteHttpExceptions: true, deadline: FETCH_DEADLINE
      }).getContentText());
      if (br && br.length) br.forEach(function(b) {
        if (!allBlocked[b.team_id]) allBlocked[b.team_id] = [];
        allBlocked[b.team_id].push(b.date);
      });
    } catch(e) { Logger.log('[WARN obterQuadroDoSupabase] blocked dates: ' + e); }

    // Posições abertas por equipe (equipes competitivas). Se a leitura falhar, nenhuma é oferecida: o banco também recusaria.
    var abertas = {};
    try {
      var pr = JSON.parse(UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/team_open_positions?select=team_id,position', {
        method: 'get', headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
        muteHttpExceptions: true, deadline: FETCH_DEADLINE }).getContentText());
      if (pr && pr.length) pr.forEach(function(p) { (abertas[p.team_id] = abertas[p.team_id] || []).push(p.position); });
    } catch(e) { Logger.log('[WARN obterQuadroDoSupabase] posições abertas: ' + e); }

    var diasSemana = ['Domingo','Segunda-feira','Terça-feira','Quarta-feira','Quinta-feira','Sexta-feira','Sábado'];
    var texto = '';
    var oferta = ofertaDoCiclo_(), gradesPorEquipe = oferta.grades;
    var anoAtual = oferta.ano;

    for (var i = 0; i < equipes.length; i++) {
      var eq = equipes[i];
      // Só as turmas da grade do ciclo ofertado (2027): equipe sem treinos no ciclo não entra no quadro do assistente
      var gradesEq = gradesPorEquipe[eq.id];
      if (!equipeNaOferta_(eq.id, oferta)) continue;
      eq.training_schedule = gradeDoAno(eq.training_schedule, gradesEq, anoAtual);

      var headCoach = null;
      if (eq.team_coaches && eq.team_coaches.length > 0) {
        for (var c = 0; c < eq.team_coaches.length; c++) {
          if (eq.team_coaches[c].is_head && eq.team_coaches[c].profiles) {
            headCoach = eq.team_coaches[c].profiles; break;
          }
        }
        if (!headCoach && eq.team_coaches[0].profiles) headCoach = eq.team_coaches[0].profiles;
      }

      var horarios = [];
      if (eq.training_schedule && eq.training_schedule.length > 0) {
        eq.training_schedule.forEach(function(s) {
          horarios.push(diasSemana[s.day] + ' ' + s.start + ' às ' + s.end);
        });
      }

      var datas = calcularProximasDatas(eq.training_schedule || [], allBlocked[eq.id] || [], gradesEq, desdeDaEquipe_(eq.id, oferta), (function(id) { return function(d) { return dentroDoCiclo_(id, d, oferta); }; })(eq.id));
      var datasValidas = datas.filter(function(d) { return d !== '-'; });

      var competitiva = eq.competitive === true, posicoes = abertas[eq.id] || [];
      var blocoCompetitiva = '';
      if (competitiva && posicoes.length) {
        blocoCompetitiva = 'EQUIPE COMPETITIVA: SIM — só agenda para posição aberta pelo técnico; a pessoa é avaliada APENAS para a posição escolhida.\n' +
                           'POSIÇÕES ABERTAS: ' + posicoes.join(', ') + '\n';
      } else if (competitiva) {
        blocoCompetitiva = 'EQUIPE COMPETITIVA: SIM\nPOSIÇÕES ABERTAS: nenhuma no momento\nAGENDAMENTO: FECHADO — NÃO agende esta equipe; explique que o técnico ainda não abriu posição para avaliação e sugira voltar em breve.\n';
        datasValidas = [];
      }
      var sexoEquipe = { F: 'FEMININO (só meninas/mulheres)', M: 'MASCULINO (só meninos/homens)', Misto: 'MISTO (meninos e meninas)' }[eq.gender] || 'MISTO (meninos e meninas)';
      texto += 'EQUIPE: ' + eq.name + '\n' + 'SEXO: ' + sexoEquipe + '\n' + blocoCompetitiva +
               'CATEGORIA: ' + (eq.category || '') + ' | IDADES: ' + faixaEtaria_(eq.age_min, eq.age_max) + '\n' +
               'DESCRIÇÃO: ' + (eq.description || '') + '\n' +
               'LOCAL: ' + (eq.training_locations ? eq.training_locations.address : '') + '\n' +
               'TÉCNICO: ' + (headCoach ? headCoach.full_name : '') +
               ' | TELEFONE: ' + (headCoach ? (headCoach.phone || '') : '') + '\n' +
               'HORÁRIOS: ' + (horarios.join(' / ') || '') + '\n' +
               'DATAS DISPONÍVEIS: ' + (datasValidas.length ? datasValidas.join(' / ') : (competitiva && !posicoes.length ? 'indisponível (agendamento fechado)' : 'A definir')) + '\n---\n';
    }

    var resultado = texto || 'Nenhuma equipe cadastrada.';
    try { CacheService.getScriptCache().put(CACHE_KEY_QUADRO, resultado, CACHE_TTL_QUADRO); } catch(e) {}
    return resultado;
  } catch(e) {
    Logger.log('[ERRO obterQuadroDoSupabase] ' + e);
    return 'ALERTA: instabilidade ao acessar equipes.';
  }
}

// =======================================================================
// AGENDA PÚBLICA (landing page apollovoleibol.com.br)
// =======================================================================
// Ação pública e somente-leitura: devolve só dados institucionais (equipe,
// horário, local, competição) — NUNCA telefone, CPF, nome de atleta ou
// qualquer outro dado pessoal. Chamada por visitantes sem login, então o
// resultado fica em cache por poucos minutos para não sobrecarregar o
// Supabase com tráfego público.
function obterAgendaPublica() {
  try {
    var cached = CacheService.getScriptCache().get(CACHE_KEY_AGENDA_PUBLICA);
    if (cached) return JSON.parse(cached);
  } catch(e) {}

  try {
    var teamsUrl = SUPABASE_URL + '/rest/v1/teams' +
      '?select=id,name,category,gender,age_min,age_max,description,color_hex,training_schedule,training_locations(name,address)' +
      '&is_active=eq.true&order=name.asc';
    var teamsResp = UrlFetchApp.fetch(teamsUrl, {
      method: 'get',
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
      muteHttpExceptions: true, deadline: FETCH_DEADLINE
    });
    var teamsRaw = JSON.parse(teamsResp.getContentText());
    var ofertaPublica = ofertaDoCiclo_(), gradesPublicas = ofertaPublica.grades, anoPublico = ofertaPublica.ano;
    var teams = Array.isArray(teamsRaw) ? teamsRaw.filter(function(t) { return equipeNaOferta_(t.id, ofertaPublica); }).map(function(t) {
      return {
        id: t.id, name: t.name, category: t.category, gender: t.gender,
        age_min: t.age_min, age_max: t.age_max, description: t.description || '',
        color_hex: t.color_hex || '#6366F1',
        training_schedule: gradeDoAno(t.training_schedule, gradesPublicas[t.id], anoPublico),
        location_name: t.training_locations ? t.training_locations.name : null,
        location_address: t.training_locations ? t.training_locations.address : null
      };
    }) : [];

    // Competições de ~1 semana atrás (para não sumir instantaneamente após o
    // horário) até 90 dias no futuro. Cancelada não interessa ao público.
    var hoje = new Date();
    var desde = new Date(hoje); desde.setDate(desde.getDate() - 7);
    var ate = new Date(hoje); ate.setDate(ate.getDate() + 90);
    var desdeStr = Utilities.formatDate(desde, 'America/Sao_Paulo', "yyyy-MM-dd'T'HH:mm:ss");
    var ateStr = Utilities.formatDate(ate, 'America/Sao_Paulo', "yyyy-MM-dd'T'HH:mm:ss");

    var compUrl = SUPABASE_URL + '/rest/v1/competitions' +
      '?select=id,name,opponent,scheduled_at,venue_name,team_id,status,competition_type' +
      '&scheduled_at=gte.' + encodeURIComponent(desdeStr) +
      '&scheduled_at=lte.' + encodeURIComponent(ateStr) +
      '&status=neq.cancelled&order=scheduled_at.asc';
    var compResp = UrlFetchApp.fetch(compUrl, {
      method: 'get',
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
      muteHttpExceptions: true, deadline: FETCH_DEADLINE
    });
    var competitions = JSON.parse(compResp.getContentText());
    if (!Array.isArray(competitions)) competitions = [];

    var resultado = { teams: teams, competitions: competitions, geradoEm: new Date().toISOString() };
    try { CacheService.getScriptCache().put(CACHE_KEY_AGENDA_PUBLICA, JSON.stringify(resultado), CACHE_TTL_AGENDA_PUBLICA); } catch(e) {}
    return resultado;
  } catch(e) {
    Logger.log('[ERRO obterAgendaPublica] ' + e);
    return { teams: [], competitions: [], erro: 'Não foi possível carregar a agenda no momento.' };
  }
}

function invalidarCacheQuadro() {
  try { CacheService.getScriptCache().remove(CACHE_KEY_QUADRO); Logger.log('Cache invalidado.'); } catch(e) {}
}

// =======================================================================
// DIAGNÓSTICO — Executar manualmente no editor do GAS para depurar
// =======================================================================
function diagnosticarConexaoSupabase() {
  Logger.log('=== DIAGNÓSTICO SUPABASE ===');
  Logger.log('SUPABASE_URL: ' + SUPABASE_URL);
  Logger.log('SUPABASE_KEY definida: ' + (SUPABASE_KEY ? 'SIM (' + SUPABASE_KEY.substring(0, 20) + '...)' : 'NÃO — verifique Script Properties!'));

  // 1. Teste simples: listar equipes sem nested selects
  try {
    var r1 = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/teams?select=id,name&is_active=eq.true&limit=3', {
      method: 'get',
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
      muteHttpExceptions: true
    });
    Logger.log('[Teste 1 — teams simples] HTTP ' + r1.getResponseCode() + ' | ' + r1.getContentText().substring(0, 300));
  } catch(e) { Logger.log('[Teste 1 ERRO] ' + e); }

  // 2. Teste com training_locations embutido
  try {
    var r2 = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/teams?select=id,name,training_locations(address)&is_active=eq.true&limit=3', {
      method: 'get',
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
      muteHttpExceptions: true
    });
    Logger.log('[Teste 2 — training_locations embed] HTTP ' + r2.getResponseCode() + ' | ' + r2.getContentText().substring(0, 300));
  } catch(e) { Logger.log('[Teste 2 ERRO] ' + e); }

  // 3. Teste com team_coaches embutido
  try {
    var r3 = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/teams?select=id,name,team_coaches(is_head,profiles(full_name))&is_active=eq.true&limit=3', {
      method: 'get',
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
      muteHttpExceptions: true
    });
    Logger.log('[Teste 3 — team_coaches embed] HTTP ' + r3.getResponseCode() + ' | ' + r3.getContentText().substring(0, 300));
  } catch(e) { Logger.log('[Teste 3 ERRO] ' + e); }

  // 4. Teste team_unavailable_dates
  try {
    var r4 = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/team_unavailable_dates?select=id&limit=1', {
      method: 'get',
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
      muteHttpExceptions: true
    });
    Logger.log('[Teste 4 — team_unavailable_dates] HTTP ' + r4.getResponseCode() + ' | ' + r4.getContentText().substring(0, 200));
  } catch(e) { Logger.log('[Teste 4 ERRO] ' + e); }

  // 5. Cache atual
  try {
    var cacheVal = CacheService.getScriptCache().get(CACHE_KEY_QUADRO);
    Logger.log('[Cache atual] ' + (cacheVal ? cacheVal.substring(0, 200) : '(vazio)'));
  } catch(e) {}

  Logger.log('=== FIM DO DIAGNÓSTICO ===');
}

// Grade por ciclo (migração 067 do Huddle, tabela team_season_schedules): { team_id: { ano: [slots] } }.
// Ciclo sem treinos (active = false) vira []. Se a leitura falhar, devolve {} e vale teams.training_schedule.
function carregarGradesPorCiclo(teamId) {
  var out = {};
  try {
    var url = SUPABASE_URL + '/rest/v1/team_season_schedules?select=team_id,season,schedule,active' +
      (teamId ? '&team_id=eq.' + teamId : '');
    var rows = JSON.parse(UrlFetchApp.fetch(url, {
      method: 'get', headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
      muteHttpExceptions: true, deadline: FETCH_DEADLINE }).getContentText());
    if (rows && rows.length) rows.forEach(function(r) {
      (out[r.team_id] = out[r.team_id] || {})[r.season] = r.active ? (r.schedule || []) : [];
    });
  } catch(e) { Logger.log('[WARN carregarGradesPorCiclo] ' + e); }
  return out;
}

// Grade que vale num ano: a do ciclo, se existir; senão teams.training_schedule.
function gradeDoAno(trainingSchedule, gradesDaEquipe, ano) {
  if (gradesDaEquipe && Object.prototype.hasOwnProperty.call(gradesDaEquipe, ano)) return gradesDaEquipe[ano] || [];
  return trainingSchedule || [];
}

function anoAtualBrt() { try { return Number(Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy')); } catch(e) { return NaN; } }

function anoOferta() { var a = anoAtualBrt(); return isNaN(a) ? CICLO_OFERTA : Math.max(a, CICLO_OFERTA); }

// Oferta do ciclo: grades por equipe, primeiro dia de treinos e se a grade por ciclo já existe no banco.
// Se a migração 067 ainda não foi aplicada (ou a leitura falhar), `ativa` é false e o assistente segue como antes.
// Período de treinos (migração 106 do Huddle): `geral` = data geral de cada ciclo (seasons); `ciclos` = primeiro e último treino
// de cada equipe (team_cycles). Entre o último treino de um ciclo e o primeiro do seguinte é recesso: nenhuma data é oferecida.
var OFERTA_CACHE = null;
function ofertaDoCiclo_(force) {
  if (OFERTA_CACHE && !force) return OFERTA_CACHE;
  var ano = anoOferta(), grades = carregarGradesPorCiclo(), desde = null, ativa = false, geral = {}, ciclos = {};
  Object.keys(grades).forEach(function(t) { if (Object.prototype.hasOwnProperty.call(grades[t], ano)) ativa = true; });
  var ler = function(path) { return JSON.parse(UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/' + path, {
    method: 'get', headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
    muteHttpExceptions: true, deadline: FETCH_DEADLINE }).getContentText()); };
  try {
    var r = ler('seasons?select=year,trainings_from,trainings_until');
    if (r && r.length) r.forEach(function(x) { var y = x.year != null ? Number(x.year) : ano; geral[y] = { from: x.trainings_from || null, until: x.trainings_until || null }; });
    if (geral[ano] && geral[ano].from) desde = geral[ano].from;
  } catch(e) { Logger.log('[WARN ofertaDoCiclo_] ' + e); }
  try {
    var c = ler('team_cycles?select=team_id,season,starts_on,ends_on');
    if (Array.isArray(c)) c.forEach(function(x) { (ciclos[x.team_id] = ciclos[x.team_id] || {})[Number(x.season)] = { from: x.starts_on || null, until: x.ends_on || null }; });
  } catch(e) { Logger.log('[WARN ofertaDoCiclo_] ciclos: ' + e); }
  OFERTA_CACHE = { ano: ano, grades: grades, desde: desde, ativa: ativa, geral: geral, ciclos: ciclos };
  return OFERTA_CACHE;
}

// Primeiro e último treino da equipe num ciclo: o da equipe; vazio, a data geral do ciclo.
function periodoDaEquipe_(teamId, ano, oferta) {
  oferta = oferta || ofertaDoCiclo_();
  var g = (oferta.geral || {})[ano] || {}, e = ((oferta.ciclos || {})[teamId] || {})[ano] || {};
  return { from: e.from || g.from || null, until: e.until || g.until || null };
}
// A equipe treina nesta data (fora do recesso)?
function dentroDoCiclo_(teamId, dataISO, oferta) {
  var d = String(dataISO || '').slice(0, 10), p = periodoDaEquipe_(teamId, Number(d.slice(0, 4)), oferta);
  return !(p.from && d < p.from) && !(p.until && d > p.until);
}
// Primeira data possível de agendamento da equipe: o primeiro treino dela no ciclo ofertado.
function desdeDaEquipe_(teamId, oferta) {
  oferta = oferta || ofertaDoCiclo_();
  return periodoDaEquipe_(teamId, oferta.ano, oferta).from || oferta.desde;
}

// A equipe tem treinos no ciclo ofertado? (sem grade por ciclo no banco, toda equipe vale, como antes)
function equipeNaOferta_(teamId, oferta) {
  oferta = oferta || ofertaDoCiclo_();
  if (!oferta.ativa) return true;
  var g = oferta.grades[teamId];
  return !!(g && Object.prototype.hasOwnProperty.call(g, oferta.ano) && (g[oferta.ano] || []).length);
}

// Calcula as 3 próximas datas de treino a partir da grade (JSONB) e da lista de datas bloqueadas.
// Cada data usa a grade do seu próprio ciclo (gradesDaEquipe: { ano: [slots] }, opcional).
// Não faz chamadas de rede — recebe os dados já carregados pelo chamador.
// `dentro` (opcional): função(dataISO) que diz se a equipe treina na data; o recesso entre ciclos fica de fora.
function calcularProximasDatas(trainingSchedule, blockedDates, gradesDaEquipe, desdeISO, dentro) {
  var temGrade = (trainingSchedule && trainingSchedule.length > 0);
  if (!temGrade && gradesDaEquipe) Object.keys(gradesDaEquipe).forEach(function(k) { if (gradesDaEquipe[k] && gradesDaEquipe[k].length) temGrade = true; });
  if (!temGrade) return ['-', '-', '-'];
  var mapasPorAno = {};
  function mapaDoAno(ano) {
    if (!mapasPorAno[ano]) {
      var m = {};
      gradeDoAno(trainingSchedule, gradesDaEquipe, ano).forEach(function(s) { m[s.day] = { start: s.start, end: s.end }; });
      mapasPorAno[ano] = m;
    }
    return mapasPorAno[ano];
  }

  var meses = ['janeiro','fevereiro','março','abril','maio','junho',
               'julho','agosto','setembro','outubro','novembro','dezembro'];
  var agora = new Date();
  var dataCalculo = new Date(); dataCalculo.setHours(0,0,0,0);
  // Piso: nenhuma data antes do retorno dos treinos do ciclo ofertado
  if (desdeISO) { var pd = String(desdeISO).split('-'); var piso = new Date(Number(pd[0]), Number(pd[1]) - 1, Number(pd[2])); if (piso > dataCalculo) dataCalculo = piso; }
  var proximasDatas = []; var contador = 0;

  while (proximasDatas.length < 3 && contador < 90) {
    var dia = dataCalculo.getDay();
    var dataStr = Utilities.formatDate(dataCalculo, 'America/Sao_Paulo', 'yyyy-MM-dd');
    var info = mapaDoAno(Number(dataStr.slice(0, 4)))[dia];
    if (info && blockedDates.indexOf(dataStr) === -1 && (!dentro || dentro(dataStr))) {
      var partes = info.start.split(':');
      var momentoTreino = new Date(dataCalculo.getTime());
      momentoTreino.setHours(parseInt(partes[0]), parseInt(partes[1]), 0, 0);
      if ((momentoTreino - agora) / 3600000 >= 12) {
        var startDisp = info.start.replace(':', 'h').replace(/^0(\d)/, '$1');
        var endDisp   = info.end.replace(':', 'h').replace(/^0(\d)/, '$1');
        proximasDatas.push(dataCalculo.getDate() + ' de ' + meses[dataCalculo.getMonth()] + ', ' + startDisp + ' às ' + endDisp);
      }
    }
    dataCalculo.setDate(dataCalculo.getDate() + 1);
    contador++;
  }
  while (proximasDatas.length < 3) proximasDatas.push('-');
  return proximasDatas;
}

// Versão pública usada para um único time (ex: buscarDetalhesEquipeDoSupabase, reagendamento).
function gerarProximasDatasAgendamento(teamId) {
  try {
    var url = SUPABASE_URL + '/rest/v1/teams?id=eq.' + teamId + '&select=training_schedule';
    var r = JSON.parse(UrlFetchApp.fetch(url, {
      method: 'get',
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
      muteHttpExceptions: true, deadline: FETCH_DEADLINE
    }).getContentText());
    if (!r || !r.length) return ['-', '-', '-'];

    var hoje = new Date(); var fim90 = new Date(hoje); fim90.setDate(fim90.getDate() + 90);
    var blockedUrl = SUPABASE_URL + '/rest/v1/team_unavailable_dates?team_id=eq.' + teamId +
      '&date=gte.' + Utilities.formatDate(hoje, 'America/Sao_Paulo', 'yyyy-MM-dd') +
      '&date=lte.' + Utilities.formatDate(fim90, 'America/Sao_Paulo', 'yyyy-MM-dd') + '&select=date';
    var blocked = [];
    try {
      var br = JSON.parse(UrlFetchApp.fetch(blockedUrl, {
        method: 'get',
        headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY },
        muteHttpExceptions: true, deadline: FETCH_DEADLINE
      }).getContentText());
      if (br && br.length) blocked = br.map(function(b) { return b.date; });
    } catch(e) {}

    var of = ofertaDoCiclo_();
    return calcularProximasDatas(r[0].training_schedule || [], blocked, of.grades[teamId], desdeDaEquipe_(teamId, of), function(d) { return dentroDoCiclo_(teamId, d, of); });
  } catch(e) { Logger.log('[ERRO gerarProximasDatasAgendamento] ' + e); return ['-', '-', '-']; }
}

// =======================================================================
// PROCESSAMENTO DO FORMULÁRIO DE CADASTRO
// =======================================================================
function processarCadastro(formData) {
  // team_id é obrigatório (NOT NULL) na tabela athletes. O frontend já envia
  // esse valor em formData.team_id (ver chatbot-front, fwSubmit()), mas ele
  // nunca era lido aqui — todo cadastro caía em erro de banco (23502 not-null
  // violation) sem isso, mesmo com o restante dos dados corretos. Verificado
  // antes do try/catch genérico para não perder essa mensagem específica.
  if (!formData.team_id) {
    Logger.log('[ERRO processarCadastro] team_id ausente no formData — agendamento sem equipe vinculada.');
    var semTeamId = new Error('Não foi possível identificar a equipe do agendamento. Entre em contato com a administração.');
    semTeamId.debugInfo = { etapa: 'validacao_team_id', formDataRecebido: formData };
    throw semTeamId;
  }
  try {
    // Converte "DD/MM/AAAA" (chatbot-front, campo tipo DATE_BR) para
    // "AAAA-MM-DD", formato aceito pela coluna DATE do Postgres. O front-end
    // já valida que é uma data de calendário real, mas esta API é um
    // endpoint compartilhado — validamos de novo aqui em vez de confiar
    // apenas no cliente (uma data tipo "00/00/0000" chegaria a virar
    // "0000-00-00" e o Postgres rejeitaria com erro 22008, mascarado pelo
    // catch abaixo como "Falha na comunicação com o servidor.").
    var nascimentoBR = formData.nascimento || '';
    var partesData = nascimentoBR.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    var birthDateISO = null;
    if (partesData) {
      var diaNasc = parseInt(partesData[1], 10), mesNasc = parseInt(partesData[2], 10), anoNasc = parseInt(partesData[3], 10);
      var diasNoMes = new Date(anoNasc, mesNasc, 0).getDate();
      if (mesNasc >= 1 && mesNasc <= 12 && diaNasc >= 1 && diaNasc <= diasNoMes && anoNasc >= 1900) {
        birthDateISO = partesData[3] + '-' + partesData[2] + '-' + partesData[1];
      }
    }

    // A coluna "address" é um texto único, mas o chatbot-front coleta o
    // endereço em campos separados (cep/rua/numero/complemento).
    var enderecoPartes = [];
    if (formData.rua) enderecoPartes.push(formData.rua + (formData.numero ? ', ' + formData.numero : ''));
    if (formData.complemento) enderecoPartes.push(formData.complemento);
    if (formData.cep) enderecoPartes.push('CEP ' + formData.cep);
    var addressFull = enderecoPartes.length ? enderecoPartes.join(' - ') : null;

    // As chaves abaixo devem corresponder aos IDs usados em chatbot-front
    // (fwBuildPages(), index.html). Os IDs numéricos anteriores eram de uma
    // versão antiga baseada em Google Forms e não existem mais no formData
    // enviado pelo front-end atual — todo formData[<id numérico>] resultava
    // em undefined, fazendo full_name (NOT NULL) chegar como null e o
    // INSERT falhar sempre, mascarado pelo catch abaixo como "Falha na
    // comunicação com o servidor.".
    const payload = {
      team_id: formData.team_id,
      full_name: formData.nome_atleta || null, cpf: formData.cpf || null,
      rg: formData.rg || null, birth_date: birthDateISO,
      email: formData.email || null, address: addressFull,
      phone: formData.whatsapp || null, emergency_contact: formData.emergencia || null,
      payment_plan: formData.plano_sel || null,
      payment_bank: formData.banco || null,
      training_days: formData.dias_treino || null,
      height: formData.estatura || null, weight: formData.peso || null,
      anamnesis_restrictions: formData.q1 || null, anamnesis_pain: formData.q2 || null,
      anamnesis_fainting: formData.q3 || null, anamnesis_posture: formData.q4 || null,
      anamnesis_lesion: formData.q5 || null, anamnesis_surgery: formData.q6 || null,
      anamnesis_deficiency: formData.q7 || null, anamnesis_other_activities: formData.q8 || null,
      anamnesis_eating_habits: formData.q9 || null, anamnesis_meals_per_day: formData.q9_1 || null,
      anamnesis_personal_history: formData.q10 || null, anamnesis_continuous_illness: formData.q11 || null,
      anamnesis_diagnostics: formData.q12 || null, anamnesis_family_history: formData.q13 || null,
      anamnesis_medications: formData.q14 || null, anamnesis_observations: formData.q15 || null,
      terms_accepted: !!formData.declaracao_aceite, raw_form_data: formData
    };
    const response = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/athletes', {
      method: "post",
      headers: { "apikey": SUPABASE_KEY, "Authorization": "Bearer " + SUPABASE_KEY, "Content-Type": "application/json", "Prefer": "return=representation" },
      payload: JSON.stringify(payload), muteHttpExceptions: true, deadline: FETCH_DEADLINE
    });
    if (response.getResponseCode() >= 200 && response.getResponseCode() < 300) {
      // Liga a ficha ao agendamento (o banco também tenta pelo telefone/nome; aqui é exato)
      try {
        var criado = JSON.parse(response.getContentText() || '[]');
        var athleteId = criado && criado[0] && criado[0].id;
        var tryoutId = String(formData.tryout_id || '');
        if (athleteId && /^[0-9a-f-]{36}$/i.test(tryoutId)) {
          UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/tryouts?id=eq.' + tryoutId, {
            method: 'patch',
            headers: { "apikey": SUPABASE_KEY, "Authorization": "Bearer " + SUPABASE_KEY, "Content-Type": "application/json", "Prefer": "return=minimal" },
            payload: JSON.stringify({ athlete_id: athleteId }), muteHttpExceptions: true, deadline: FETCH_DEADLINE
          });
        }
      } catch (eVinculo) { Logger.log('[AVISO processarCadastro] vínculo com o agendamento: ' + eVinculo); }
      return { sucesso: true };
    }
    var httpCode = response.getResponseCode();
    var httpBody = response.getContentText();
    Logger.log('[ERRO processarCadastro] HTTP ' + httpCode + ' — ' + httpBody);
    var dbError = new Error('Erro do banco de dados: ' + httpCode);
    // debugInfo viaja até _processarRequisicao() e é devolvido ao front-end no
    // campo "debug" da resposta JSON — sem log do Apps Script acessível por
    // fora (sem projeto GCP vinculado, "clasp logs" não funciona), esse é o
    // único jeito de ver o erro real do Postgres/PostgREST sem acesso ao
    // editor do Apps Script.
    dbError.debugInfo = { etapa: 'insert_athletes', httpCode: httpCode, httpBody: httpBody, payloadEnviado: payload };
    throw dbError;
  } catch (error) {
    Logger.log('[ERRO FATAL processarCadastro] ' + error);
    var erroFinal = new Error("Falha na comunicação com o servidor.");
    erroFinal.debugInfo = error.debugInfo || { etapa: 'exception', mensagem: (error && error.message) || String(error), stack: (error && error.stack) || null };
    throw erroFinal;
  }
}

// =======================================================================
// BACKUP SERVER-SIDE
// =======================================================================
function recuperarAgendamentoDoHistorico(whatsapp, nome, history, proximoAtleta) {
  var hojeR = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
  var ativos = agendamentosAtivos_(obterAgendamentosDoTelefone(whatsapp), hojeR);
  if (ativos.length && !proximoAtleta)
    return { status: 'skip', motivo: 'booking_existente' };

  var trechoHistorico = history.slice(-15).map(function(m) {
    return (m.role === 'model' ? 'Bot: ' : 'Usuário: ') + m.parts[0].text;
  }).join('\n');

  var extractPrompt = 'Extraia os dados do agendamento que o bot e o usuário acabaram de concordar.\n' +
    'Retorne APENAS UM JSON válido:\n{\n"equipe": "Nome completo",\n"data": "YYYY-MM-DDTHH:mm",\n"local": "Endereço",\n"nome_menor": "Nome Sobrenome ou null", "quem_agenda": "RESPONSAVEL ou ATLETA ou null", "nome_responsavel": "Nome completo do responsavel ou null", "whatsapp_responsavel": "DDD e numero do responsavel ou null", "relacao": "PAI_MAE ou RESPONSAVEL_LEGAL ou null"\n}\n' +
    'Nunca invente ou deduza dados do responsável. Só extraia o que foi explicitamente informado na conversa.\n' +
    'Se os dados estiverem vagos, retorne {"erro": "insuficiente"}.\nChat:\n' + trechoHistorico;

  try {
    var payload = {
      contents: [{ role: 'user', parts: [{ text: extractPrompt }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 1500 }
    };

    var json = chamarGemini(payload);

    var rawText = json.candidates[0].content.parts[0].text.replace(/```json|```/g, '').trim();
    var extracted = JSON.parse(rawText);
    if (extracted.erro || !extracted.equipe || !extracted.data) return { status: 'erro' };

    if (!validarNomeMenor(extracted.equipe, extracted.nome_menor).valido) extracted.nome_menor = null;
    var nomeExtraido = extracted.nome_menor || nome;
    if (ativos.some(function(t) { return mesmoAtleta_(nomeAtletaTryout_(t), nomeExtraido); }))
      return { status: 'skip', motivo: 'atleta_ja_agendado' };
    extracted.data = corrigirAnoFuturo_(sanitizarDataParaISO(extracted.data));
    var infoExata = normalizarDadosAgendamento(extracted.equipe);
    if (infoExata) { extracted.equipe = infoExata.equipe; extracted.local = infoExata.local; }
    // Mesmas regras da tag [BOOKING]: turma da grade do ciclo e data a partir do retorno dos treinos.
    if (verificarOferta_(extracted.equipe, extracted.data)) return { status: 'erro' };

    if (registrarAgendamento(whatsapp, nome, extracted)) {
      enviarEmailAgendamento(extracted, BOOKING_LAST_RESULT.name, whatsapp);
      atualizarFaseSupabase(whatsapp, FASE.CONCLUIDO);
      return { status: 'recuperado' };
    }
  } catch(e) { Logger.log('[ERRO recuperarAgendamentoDoHistorico] ' + e); }
  return { status: 'erro' };
}

// =======================================================================
// PROCESSAMENTO DE MENSAGEM (O CORAÇÃO DO BOT)
// =======================================================================
function processChatMessage(history, userData) {
  const hoje = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');

  const dadosChat = buscarDadosChatlogs(userData.whatsapp, hoje);
  // Família agendando mais de um atleta tem uma folga no limite diário (cada agendamento leva umas dez mensagens).
  var limiteHoje = estadoFamilia_(history, []).pediu ? LIMITE_DIARIO_FAMILIA : LIMITE_DIARIO;
  if (dadosChat.mensagensHoje >= limiteHoje)
    return { text: '⛔ Limite diário atingido. Retorne amanhã! 🏐', confetti: false, telemetryFailure: true };

  var agendamentos       = obterAgendamentosDoTelefone(userData.whatsapp);
  var infoAgendamento    = agendamentos[0] || null;
  var ativos             = agendamentosAtivos_(agendamentos, hoje);
  var familia            = estadoFamilia_(history, ativos);
  var fase               = (dadosChat.fase === FASE.CONCLUIDO) ? FASE.CONCLUIDO : FASE.INICIO;
  var isAgendamentoAtivo = ativos.length > 0;
  // Novo agendamento: ninguém ativo, ou a família está agendando mais um atleta.
  var modoNovo           = !isAgendamentoAtivo || familia.proximo;
  var historyParaGemini  = history.length > MAX_HISTORY_MSGS ? history.slice(history.length - MAX_HISTORY_MSGS) : history;
  var systemInstruction  = montarPromptMestre(userData, hoje, modoNovo ? null : ativos, familia, ativos,
    history.slice(0, history.length - historyParaGemini.length));

  var payload = {
    system_instruction: { parts: [{ text: systemInstruction }] },
    contents: historyParaGemini.map(function(m) { return { role: m.role, parts: m.parts }; }),
    generationConfig: { temperature: 0.1, maxOutputTokens: 1500 }
  };

  var motivosExcecao = situacaoExcepcional_(history, familia, ativos, modoNovo);
  var cadeiaModelos  = motivosExcecao.length ? GEMINI_MODELOS_EXCECAO : GEMINI_MODELOS;
  if (motivosExcecao.length) Logger.log('[Gemini] Situação excepcional (' + motivosExcecao.join(', ') + '): Hydrogen');

  try {
    var json = chamarGemini(payload, cadeiaModelos);
    // Resposta do Flash-Lite que quebra uma regra que ele costuma quebrar: refaz só esta mensagem no Hydrogen.
    if (!motivosExcecao.length && GEMINI_ULTIMO_MODELO === GEMINI_LITE.modelo) {
      var quebra = respostaQuebraRegra_(textoResposta_(json), history);
      if (quebra) {
        Logger.log('[Gemini] Flash-Lite quebrou a regra "' + quebra + '": refazendo no Hydrogen');
        try { json = chamarGemini(payload, GEMINI_MODELOS_EXCECAO); } catch (eRefaz) { Logger.log('[Gemini] Refação falhou: ' + eRefaz); }
      }
    }
    var candidate = json.candidates[0];

    if (candidate.finishReason === 'MAX_TOKENS') {
      Logger.log('[AVISO] Resposta truncada por MAX_TOKENS. Considere aumentar maxOutputTokens ou reduzir o prompt.');
      return { text: 'Minha resposta ficou muito longa! Pode reformular sua pergunta de forma mais direta? 🏐', confetti: false, telemetryFailure: true };
    }

    var botText     = candidate.content.parts[0].text;
    var tagProcessada = false;

    // --- [BOOKING] ---
    var bookingMatch = botText.match(/\[BOOKING\]([\s\S]*?)\[\/BOOKING\]/);
    var textoFinalFamilia = '';
    var bookingDescartado = false;
    if (bookingMatch && modoNovo && !confirmacaoValida_(history)) {
      // O modelo emitiu a tag antes do "sim" do usuário: não grava, mantém só a pergunta de confirmação.
      bookingDescartado = true;
      botText = botText.replace(/\[BOOKING\][\s\S]*?\[\/BOOKING\]/g, '').trim();
      // Caso real (…0008): o modelo pulou a pergunta, disse "Agendamento ... confirmado" e emitiu a tag. Nada foi
      // gravado, mas a família leu "confirmado". O servidor troca o texto pelo resumo da tag + a pergunta.
      // Se o modelo só está pedindo outro dado (ex.: o nome do atleta), mantém o pedido, sem uma segunda pergunta.
      if (AFIRMA_GRAVADO_RE.test(botText) || botText.indexOf('?') < 0) {
        if (!PERGUNTA_CONFIRMACAO_RE.test(botText) || AFIRMA_GRAVADO_RE.test(botText)) botText = resumoParaConfirmar_(bookingMatch[1]);
      }
      fase = FASE.CONFIRMACAO;
    } else if (bookingMatch && modoNovo) {
      tagProcessada = true;
      try {
        var bData = JSON.parse(bookingMatch[1].replace(/`{3}json|`{3}/g, '').trim());
        var nomeNovo = bData.nome_menor || userData.name;
        var jaAgendado = ativos.filter(function(t) { return mesmoAtleta_(nomeAtletaTryout_(t), nomeNovo); })[0];
        bData.data = corrigirAnoFuturo_(sanitizarDataParaISO(bData.data));
        var infoExata = normalizarDadosAgendamento(bData.equipe);
        if (infoExata) { bData.equipe = infoExata.equipe; bData.local = infoExata.local; }
        var validacao = validarNomeMenor(bData.equipe, bData.nome_menor);
        var namesIssue = null;
        try { bookingForTeam_(buscarEquipeAgendamento_(bData.equipe),userData.name,bData,userData.whatsapp); } catch(nameError) { namesIssue=nameError.message; }
        var ofertaIssue = verificarOferta_(bData.equipe, bData.data);
        var positionIssue = null;
        try { var equipeBooking = buscarEquipeAgendamento_(bData.equipe); bookingPositionForTeam_(equipeBooking, equipeBooking.competitive === true ? buscarPosicoesAbertas_(equipeBooking.id) : [], bData.posicao); } catch(positionError) { positionIssue = positionError.message; }
        if (jaAgendado) {
          // O modelo repetiu a tag de quem já está agendado (o resumo continua no histórico): não grava de novo.
          botText = '✅ ' + nomeAtletaTryout_(jaAgendado) + ' já está agendado(a) em ' + jaAgendado.target_team + '.' + (familia.pediu ? '\n\n' + CONVITE_PROXIMO_ATLETA : '');
          tagProcessada = false;
        } else if (!validacao.valido) {
          botText = 'Falta só um detalhe! Para a ' + (bData.equipe || 'turma') + ', preciso do **nome completo (nome e sobrenome)** do aluno(a). Pode me informar? 📝';
          fase = FASE.INICIO;
          tagProcessada = false;
        } else if (nomeNaoInformado_(bData.nome_menor, history, userData.name)) {
          // Caso real (…0027): o modelo completou "Cauã Alves" com o sobrenome da irmã, sem perguntar. Só grava o nome
          // que a família escreveu.
          botText = 'Antes de eu gravar: qual é o **nome completo** de ' + String(bData.nome_menor).trim().split(/\s+/)[0] + ' (nome e sobrenome)? 📝';
          fase = FASE.INICIO;
          tagProcessada = false;
        } else if (namesIssue) {
          botText=namesIssue; fase=FASE.INICIO; tagProcessada=false;
        } else if (ofertaIssue) {
          botText=ofertaIssue; fase=FASE.INICIO; tagProcessada=false;
        } else if (positionIssue) {
          botText=positionIssue; fase=FASE.INICIO; tagProcessada=false;
        } else {
          if (registrarAgendamento(userData.whatsapp, userData.name, bData)) {
            enviarEmailAgendamento(bData, BOOKING_LAST_RESULT.name, userData.whatsapp);
            fase = FASE.CONCLUIDO;
            // Família com mais de um atleta: o servidor convida para o próximo (texto fixo, sem custo de modelo),
            // até chegar à quantidade que a família informou.
            // Se o modelo já passou para o próximo atleta (fez uma pergunta), o convite seria uma segunda pergunta.
            var jaContinuou = botText.replace(/\[BOOKING\][\s\S]*?\[\/BOOKING\]/g, '').indexOf('?') >= 0;
            if (familia.pediu && !jaContinuou && !(familia.quantidade && ativos.length + 1 >= familia.quantidade)) textoFinalFamilia = '\n\n' + CONVITE_PROXIMO_ATLETA;
          } else {
            botText = botText.replace(/\[BOOKING\][\s\S]*?\[\/BOOKING\]/g, '').trim();
            botText += '\n\n⚠️ Houve um problema técnico ao registrar sua vaga. Por favor, tente confirmar novamente. Se o erro persistir, acesse nosso [WhatsApp](https://wa.me/5541999147597) para concluir manualmente.';
            fase = FASE.CONFIRMACAO;
          }
        }
      } catch (e) {
        Logger.log('[ERRO processar BOOKING] ' + e);
        botText = 'Não consegui processar os dados do agendamento. Pode repetir sua confirmação? 🏐';
        fase = FASE.CONFIRMACAO;
      }
      botText = botText.replace(/\[BOOKING\][\s\S]*?\[\/BOOKING\]/g, '').replace(/\n{3,}/g, '\n\n').trim() + textoFinalFamilia;
    }

    // --- [OUTRO_ATLETA]: quem já tem agendamento pediu para agendar mais um atleta ---
    // Caso real (…0013): a mãe já tinha dito "11, é gêmea" e "mesma turma da luiza", e o texto fixo perguntava a idade
    // de novo. Agora o modelo responde outra vez, já com o prompt de novo agendamento, e segue com o que sabe.
    // INICIO_PROXIMO_CURTO no começo da resposta marca a conversa como "agendando mais um" (estadoFamilia_).
    if (!modoNovo && /\[OUTRO_ATLETA\]/.test(botText)) {
      botText = INICIO_PROXIMO_ATLETA;
      try {
        var promptNovo = montarPromptMestre(userData, hoje, null, { pediu: true, quantidade: familia.quantidade }, ativos,
          history.slice(0, history.length - historyParaGemini.length));
        var json2 = chamarGemini({ system_instruction: { parts: [{ text: promptNovo }] }, contents: payload.contents, generationConfig: payload.generationConfig }, GEMINI_MODELOS_EXCECAO);
        var texto2 = String(json2.candidates[0].content.parts[0].text || '')
          .replace(/\[(BOOKING|REAGENDAR)\][\s\S]*?\[\/\1\]/g, '').replace(/\[OUTRO_ATLETA\]/g, '').trim();
        if (texto2) botText = INICIO_PROXIMO_CURTO + '\n\n' + removerOpcoesComRessalva_(texto2);
      } catch (eOutro) { Logger.log('[ERRO OUTRO_ATLETA] ' + eOutro); }
    }

    // --- [REAGENDAR] ---
    var updateMatch = botText.match(/\[REAGENDAR\]([\s\S]*?)\[\/REAGENDAR\]/);
    if (updateMatch && !modoNovo) {
      try {
        var rData = JSON.parse(updateMatch[1].replace(/`{3}json|`{3}/g, '').trim());
        rData.data = corrigirAnoFuturo_(sanitizarDataParaISO(rData.data));
        var infoExataR = normalizarDadosAgendamento(rData.equipe);
        if (infoExataR) { rData.equipe = infoExataR.equipe; rData.local = infoExataR.local; }
        var alvoR = ativos.filter(function(t) { return t.id === rData.id; })[0];
        // Caso real (…0013): "isso" gravou a mudança, o texto do modelo perguntou de novo, e o "sim" seguinte gravou
        // outra vez (reschedule_count 2). Agora: só grava depois do "sim" à pergunta da mudança; mesma data e turma
        // não grava de novo; e a resposta é do servidor, dizendo o que ficou gravado.
        var mesmaData = alvoR && String(alvoR.scheduled_at || '').slice(0, 16).replace(' ', 'T') === String(rData.data).slice(0, 16) &&
          consentName_(alvoR.target_team) === consentName_(rData.equipe);
        // Caso real (…0013, versão 139): a mãe confirmou "Lara para o dia 5" e a tag veio com o id da Luiza e o dia 9.
        // A tag precisa bater com a pergunta que a família confirmou: nome do atleta e dia.
        var perguntaR = '';
        for (var pr = history.length - 2; pr >= 0; pr--) if (history[pr] && history[pr].role === 'model') { perguntaR = consentName_(textoMensagem_(history[pr])); break; }
        var diaR = String(rData.data).slice(8, 10), mesR = String(rData.data).slice(5, 7);
        var nomeAlvo = consentName_(alvoR ? nomeAtletaTryout_(alvoR) : '').split(' ')[0];
        var outroCitado = ativos.some(function(t) { var p = consentName_(nomeAtletaTryout_(t)).split(' ')[0]; return t !== alvoR && p && p !== nomeAlvo && new RegExp('\\b' + p + '\\b').test(perguntaR); });
        var tagNaoBate = confirmacaoValida_(history) && alvoR && (
          (ativos.length > 1 && nomeAlvo && !new RegExp('\\b' + nomeAlvo + '\\b').test(perguntaR) && outroCitado) ||
          !(new RegExp('\\b0?' + Number(diaR) + '\\b').test(perguntaR) || perguntaR.indexOf(diaR + '/' + mesR) >= 0));
        if (tagNaoBate) {
          botText = 'Desculpe, me confundi aqui e não alterei nada. 🙏 Pode me dizer de novo **qual atleta** e **para qual data** você quer mudar?';
          fase = FASE.CONFIRMACAO;
        } else if (!confirmacaoValida_(history)) {
          botText = botText.replace(/\[REAGENDAR\][\s\S]*?\[\/REAGENDAR\]/g, '').trim();
          if (!PERGUNTA_CONFIRMACAO_RE.test(botText)) botText = resumoParaConfirmar_(JSON.stringify({ nome_menor: alvoR ? alvoR.minor_name : null, equipe: rData.equipe, data: rData.data })).replace('o agendamento?', 'a mudança de data?');
          fase = FASE.CONFIRMACAO;
        } else if (alvoR && (mesmaData || atualizarAgendamentoExistente(rData, alvoR.reschedule_count, hoje))) {
          fase = FASE.CONCLUIDO; tagProcessada = true;
          var mR = String(rData.data).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
          botText = (mesmaData ? '✅ Já estava assim, nada mudou: ' : '✅ Data alterada! ') + (nomeAtletaTryout_(alvoR) ? '**' + nomeAtletaTryout_(alvoR) + '**: ' : '') + '**' + rData.equipe + '**' +
            (mR ? ', ' + mR[3] + '/' + mR[2] + '/' + mR[1] + ' às ' + mR[4] + ':' + mR[5] : '') + '. 🏐';
        }
      } catch (e) { Logger.log('[ERRO processar REAGENDAR] ' + e); }
      botText = botText.replace(/\[REAGENDAR\][\s\S]*?\[\/REAGENDAR\]/g, '').trim();
    }

    // --- Backup de recuperação ---
    // Só quando o usuário acabou de dizer "sim" à pergunta de confirmação: antes disso a palavra "confirmado"
    // no texto do modelo (ex.: "dados confirmados") não é agendamento e não pode pular a escolha da data.
    if (!tagProcessada && !bookingDescartado && confirmacaoValida_(history) && /confirmado|registrado|concluído/i.test(botText) && /agendamento|reagendamento/i.test(botText)) {
      try {
        var backupResult = recuperarAgendamentoDoHistorico(
          userData.whatsapp, userData.name,
          history.concat([{ role: 'model', parts: [{ text: botText }] }]),
          isAgendamentoAtivo && familia.proximo
        );
        if (backupResult.status === 'recuperado') {
          tagProcessada = true; fase = FASE.CONCLUIDO;
        } else {
          botText = "Quase lá! Para eu oficializar a vaga no sistema, você **confirma** esse agendamento?";
          fase = FASE.CONFIRMACAO;
        }
      } catch (err) {
        Logger.log('[ERRO backup recuperação] ' + err);
        botText = "Tudo certo com os dados! Para oficializar no sistema de vagas, você **confirma** o agendamento?";
        fase = FASE.CONFIRMACAO;
      }
    }

    if (modoNovo) botText = removerOpcoesComRessalva_(botText);
    botText = corrigirAnoNoTexto_(botText);

    // O modelo disse que agendou, mas nada foi gravado nesta resposta e o usuário não confirmou: não deixa a família
    // sair achando que a vaga está garantida.
    if (!tagProcessada && !bookingDescartado && modoNovo && !confirmacaoValida_(history) && AFIRMA_GRAVADO_RE.test(botText) && !PERGUNTA_CONFIRMACAO_RE.test(botText)) {
      botText = 'Quase lá! Ainda **não gravei** essa vaga. Para eu gravar, você **confirma** o agendamento?';
      fase = FASE.CONFIRMACAO;
    }

    if (!tagProcessada && !bookingDescartado && !isAgendamentoAtivo && fase !== FASE.CONCLUIDO) fase = FASE.INICIO;

    var pendingGuardian = !BOOKING_LAST_RESULT && infoAgendamento && infoAgendamento.status === 'PENDING' && infoAgendamento.minor_name;
    if(pendingGuardian) botText = botText + '\n\nPara confirmar este agendamento, nosso atendimento vai falar com o pai, mãe ou responsável legal do atleta.';
    var botTime = new Date().toISOString();
    salvarHistoricoSupabase(
      userData.whatsapp, userData.name,
      history.concat([{ role: 'model', parts: [{ text: botText }], timestamp: botTime }]),
      dadosChat.mensagensHoje + 1, hoje, fase
    );

    return { text: botText, confetti: (fase === FASE.CONCLUIDO && tagProcessada && !pendingGuardian), pendingGuardian:!!pendingGuardian };

  } catch (e) {
    Logger.log('[ERRO FATAL processChatMessage] ' + e);
    return { text: 'Poxa, nossa rede oscilou. Pode tentar enviar sua última mensagem novamente? 🏐', confetti: false, telemetryFailure: true };
  }
}

// =======================================================================
// PROMPT MESTRE
// =======================================================================
// ativosParaReagendar: agendamentos ativos quando a conversa é de reagendamento (null = novo agendamento).
// familia/ativos: só acrescentam texto quando a família disse que são vários atletas.
function montarPromptMestre(userData, hoje, ativosParaReagendar, familia, ativos, anteriores) {
  var quadro = obterQuadroDoSupabase();
  var conversaAnterior = blocoConversaAnterior_(anteriores);
  // Compatível com a chamada antiga (um agendamento só).
  if (ativosParaReagendar && !Array.isArray(ativosParaReagendar)) ativosParaReagendar = [ativosParaReagendar];
  var infoAgendamento = ativosParaReagendar && ativosParaReagendar.length ? ativosParaReagendar[0] : null;

  if (infoAgendamento && ativosParaReagendar.length > 1) {
    return 'Você é o Assistente da Apollo. Este WhatsApp JÁ POSSUI agendamentos ativos de mais de um atleta:\n' +
      ativosParaReagendar.map(function(t) { return '- ' + nomeAtletaTryout_(t) + ': "' + t.target_team + '" em "' + t.scheduled_at + '" (id ' + t.id + ')'; }).join('\n') + '\n' +
      'Se ele pedir para REAGENDAR:\n' +
      '1. Pergunte para qual atleta, se não estiver claro, e mostre as datas futuras disponíveis da equipe dele no QUADRO abaixo.\n' +
      '2. Após ele escolher, resuma e pergunte: "Confirma a mudança de data?"\n' +
      '3. Se confirmar, comemore e insira a tag exata no final, com o id do atleta escolhido:\n' +
      '[REAGENDAR]{"id":"ID","equipe":"NOME","data":"YYYY-MM-DDTHH:mm","local":"LOCAL"}[/REAGENDAR]\n' +
      'Se ele quiser agendar OUTRO atleta, responda somente: [OUTRO_ATLETA]\n\n' +
      '✍️ FORMATAÇÃO OBRIGATÓRIA: NUNCA use asterisco solto (*) ou cerquilha (#). Use 👉 antes de cada data ou opção listada. Negrito = **texto**, itálico = _texto_, sublinhado = __texto__. Use emojis com moderação.\n\n' +
      conversaAnterior + '🏐 QUADRO OFICIAL DE EQUIPES E DATAS:\n' + quadro;
  }

  if (infoAgendamento) {
    return 'Você é o Assistente da Apollo. O usuário JÁ POSSUI um agendamento ativo em "' + infoAgendamento.target_team + '" para "' + infoAgendamento.scheduled_at + '".\n' +
      'Se ele pedir para REAGENDAR:\n' +
      '1. Mostre as datas futuras disponíveis do QUADRO abaixo.\n' +
      '2. Após ele escolher, resuma e pergunte: "Confirma a mudança de data?"\n' +
      '3. Se confirmar, comemore e insira a tag exata no final:\n' +
      '[REAGENDAR]{"id":"' + infoAgendamento.id + '","equipe":"NOME","data":"YYYY-MM-DDTHH:mm","local":"LOCAL"}[/REAGENDAR]\n' +
      'Se ele quiser agendar OUTRO atleta, responda somente: [OUTRO_ATLETA]\n\n' +
      '✍️ FORMATAÇÃO OBRIGATÓRIA: NUNCA use asterisco solto (*) ou cerquilha (#). Use 👉 antes de cada data ou opção listada. Negrito = **texto**, itálico = _texto_, sublinhado = __texto__. Use emojis com moderação.\n\n' +
      conversaAnterior + '🏐 QUADRO OFICIAL DE EQUIPES E DATAS:\n' + quadro;
  }

  return 'Você é o Assistente Virtual da Apollo Voleibol. Você realiza os agendamentos AQUI e AGORA.\n' +
    'Usuário: ' + userData.name + ' | Data de hoje: ' + hoje + '\n\n' +
    '✍️ FORMATAÇÃO OBRIGATÓRIA DAS RESPOSTAS:\n' +
    '- NUNCA use asterisco solto (*) para bullet point nem cerquilha (#) para título — eles aparecem como caracteres estranhos.\n' +
    '- Para listas de equipes ou opções, use SEMPRE o emoji 👉 antes de cada item.\n' +
    '- Para NEGRITO, envolva o texto em **duplo asterisco**: **Equipe Collins**\n' +
    '- Para ITÁLICO, envolva o texto em _underline simples_: _opcional_\n' +
    '- Para SUBLINHADO, envolva o texto em __duplo underline__: __atenção__\n' +
    '- Use emojis com moderação para tornar as respostas amigáveis, mas sem exagerar.\n\n' +
    '🚨 DIRETRIZES ABSOLUTAS:\n' +
    '1. VOCÊ POSSUI A AGENDA OFICIAL. AS DATAS DO QUADRO SÃO AS ÚNCAS EXISTENTES. NUNCA diga ao usuário para ir ao WhatsApp verificar horários ou disponibilidade.\n' +
    '2. Valores de mensalidade são informados EXCLUSIVAMENTE de forma presencial. Nunca fale de preços.\n' +
    '3. Se o usuário quiser agendar para uma CRIANÇA/ADOLESCENTE, você NÃO PODE sugerir equipe sem antes saber a IDADE do menor.\n' +
    '4. EQUIPES COMPETITIVAS (marcadas no QUADRO) só agendam para uma POSIÇÃO ABERTA (levantador, oposto, líbero, central ou ponteiro). Ofereça SOMENTE as posições listadas em "POSIÇÕES ABERTAS". Se a equipe estiver com AGENDAMENTO FECHADO, NÃO agende: explique com gentileza e ofereça outra equipe adequada, se houver. Nunca invente posição nem prometa vaga. SÓ fale de posição quando o QUADRO mostrar a linha "EQUIPE COMPETITIVA: SIM" para a equipe escolhida; se essa linha NÃO existir, NÃO pergunte nem mencione posições, NÃO diga que a equipe é competitiva e use "posicao":null.\n' +
    '5. SEXO DA EQUIPE: cada equipe do QUADRO tem a linha "SEXO". Equipe FEMININO só recebe meninas/mulheres; equipe MASCULINO só recebe meninos/homens; MISTO recebe ambos. NUNCA ofereça a um menino uma equipe FEMININO nem a uma menina uma equipe MASCULINO.\n' +
    '   Descubra o sexo de CADA atleta pelas pistas: "ela"/"ele", "filha"/"filho", "menina"/"menino", "moleque"/"guri"/"garoto", "mocinha"/"garota", "a mais velha"/"o mais novo", "dela"/"dele" e pelo nome. Com uma pista dessas, NÃO pergunte o sexo. Atenção: "meus filhos", "as crianças", "os dois", "um tem 12 e o outro 16" NÃO dizem o sexo (o masculino em português também vale para meninas). Nesses casos NÃO suponha: se as equipes da idade forem de sexos diferentes, pergunte, por exemplo: "O de 12 anos é menino ou menina?". Se todas as equipes da idade forem MISTO, não precisa perguntar.\n' +
    '6. A tag [BOOKING] NUNCA pode sair na mesma resposta em que você pergunta "Você confirma o agendamento?". Primeiro pergunte e ESPERE a resposta do usuário; só emita a tag na resposta seguinte, depois do "Sim". O sistema descarta a tag emitida antes da confirmação.\n' +
    '7. UMA PERGUNTA POR MENSAGEM. Nunca peça dois dados na mesma mensagem (ex.: NÃO peça "o nome do atleta e o seu nome" juntos). As pessoas respondem aos poucos, em mensagens curtas e incompletas: pegue o que vier, guarde e pergunte só o que falta.\n' +
    '8. NÃO PERGUNTE DE NOVO o que já foi dito em QUALQUER ponto da conversa (inclusive no bloco "INÍCIO DESTA CONVERSA"). Antes de cada resposta, reveja a conversa e monte para si a ficha de cada atleta: idade, sexo, nome completo, equipe, posição e data. Ex.: "o caua de 16" já diz idade (16) e sexo (menino): NÃO pergunte "idade exata" nem "menino ou menina". Se você mesmo escreve "ele"/"ela" sobre o atleta, o sexo já é conhecido. Se o usuário se corrigir ("ele tem 15... não, 16"), vale a informação mais recente. Se a resposta for curta ("12", "sou", "a de 12"), interprete pela sua última pergunta. Se o usuário fizer uma pergunta no meio (endereço, horário, preço), responda curto e volte à pergunta pendente.\n' +
    '9. O NOME de quem está conversando é "' + (userData && userData.name ? userData.name : '') + '" (veio da tela inicial). NUNCA peça o nome de quem conversa. Se for adulto agendando para si, use esse nome. Se for pai/mãe agendando o filho, esse é o nome do responsável.\n\n' +
    '📋 MÁQUINA DE PASSOS (Siga estritamente esta ordem para Novos Agendamentos):\n' +
    'PASSO 1 (IDADE): Se o usuário disser que é para filho/filha/criança, pergunte: "Qual a idade dele(a)?". Só avançe após a resposta.\n' +
    'PASSO 1B (MENOR CONVERSANDO): Se quem conversa disser a PRÓPRIA idade e ela for menor de 18 ("tenho 15", "tenho 13 anos"), identifique NA HORA que é um(a) menor agendando para si (quem_agenda ATLETA). Na MESMA resposta, avise com gentileza que, por ser menor de idade, o agendamento precisa dos dados do pai, mãe ou responsável legal, e já faça a primeira pergunta: "Qual o nome completo do seu pai, mãe ou responsável?". Colete, um por vez, nome do responsável → WhatsApp do responsável (diferente deste) → relação, ANTES de mostrar datas. Nunca chegue à pergunta de confirmação sem esses três dados.\n' +
    'PASSO 2 (EQUIPE): Sabendo a idade (ou se for adulto), apresente as opções de Turmas adequadas do QUADRO, filtrando pela IDADE e pelo SEXO do atleta (linha "SEXO" de cada equipe). Ofereça SOMENTE turmas cuja linha "IDADES" inclui a idade do atleta (ex.: 16 anos NÃO entra em "9 a 14 anos"); nunca liste uma turma fora da faixa, nem com ressalva. Peça para o usuário escolher UMA.\n' +
    'PASSO 2B (POSIÇÃO, só equipe competitiva): pergunte para qual das POSIÇÕES ABERTAS da equipe a pessoa quer ser avaliada e deixe claro que a avaliação será SOMENTE para essa posição. Se a posição que ela quer não estiver aberta, informe quais estão e peça para escolher uma delas.\n' +
    'PASSO 3 (DADOS): A categoria e idade da EQUIPE escolhida definem os campos.\n' +
    '- Turma adulta: use o nome do próprio atleta, nome_menor:null; não peça responsável.\n' +
    '- Turma de menores: um menor de idade NUNCA pode ser agendado sem os dados do responsável legal maior de idade. Descubra quem está conversando:\n' +
    '  a) Falou dos PRÓPRIOS filhos de qualquer jeito ("meu filho", "minha filha", "meus filhos", "minhas gêmeas", "meus gêmeos", "minhas meninas", "meu moleque", "a minha de 12", "sou a mãe", "sou o pai"): é o pai/mãe. NÃO pergunte se é responsável e NÃO peça o nome dele(a) (quem_agenda RESPONSAVEL, relacao PAI_MAE, nome_responsavel = o nome da tela inicial). Isso vale para TODOS os filhos da conversa: no segundo e no terceiro atleta também NÃO pergunte "o responsável também é você?".\n' +
    '  b) Avó/avô, tio/tia, padrasto/madrasta, irmão adulto ou outro adulto ("meus netos", "meu sobrinho"): pergunte UMA vez "Você é o(a) responsável legal por ele(a)?". Se responder que sim ("sou", "sou eu que cuido", "tenho a guarda"), é quem_agenda RESPONSAVEL com relacao RESPONSAVEL_LEGAL: siga como no caso do pai/mãe, com o WhatsApp DESTA conversa. Se não for, siga o caso ATLETA abaixo (pedindo os dados do pai/mãe).\n' +
    '  c) Só é quem_agenda ATLETA quando o próprio menor está conversando ("eu tenho 15 anos", "quero jogar", "pra mim") ou quando o adulto disse que NÃO é o responsável. Se o próprio menor conversa, o nome dele é o da tela inicial ("' + (userData && userData.name ? userData.name : '') + '"): use-o em nome_menor e NÃO pergunte; o sexo vem desse nome e do jeito que ele(a) escreve ("mesma", "cansada"). Use quem_agenda ATLETA e peça, um por vez, o nome completo do pai/mãe, o WhatsApp dele(a) (que NÃO pode ser ' + (userData && userData.whatsapp ? userData.whatsapp : 'o número deste chat') + '; se vier igual, explique e peça outro) e a relação.\n' +
    '  O WhatsApp de quem conversa JÁ É CONHECIDO (' + (userData && userData.whatsapp ? userData.whatsapp : 'o número deste chat') + '): NUNCA peça esse número nem diga que precisa de "outro número" a um pai, mãe ou responsável legal que está conversando.\n' +
    '  • Se é o responsável conversando (quem_agenda: RESPONSAVEL): peça SOMENTE o NOME COMPLETO DO ATLETA (nome e sobrenome; se vier só o primeiro nome, peça o sobrenome). O responsável é quem conversa: nome_responsavel = "' + (userData && userData.name ? userData.name : '') + '"; não peça esse nome. O WhatsApp do responsável é o número desta conversa: ' + (userData && userData.whatsapp ? userData.whatsapp : '(o mesmo deste chat)') + '. Use "whatsapp_responsavel":null na tag. NUNCA use o TELEFONE de um técnico do QUADRO (nem nenhum outro número) como contato do responsável ou do atleta.\n' +
    '  • Se é o próprio menor ou um adulto que NÃO é o responsável (quem_agenda: ATLETA): peça o NOME COMPLETO DO ATLETA, o NOME COMPLETO DO PAI/MÃE OU RESPONSÁVEL LEGAL, o WHATSAPP DO RESPONSÁVEL com DDD (diferente do número desta conversa) e a relação. Explique com gentileza que, por ser menor de idade, o agendamento fica no nome do responsável e os avisos vão para o WhatsApp dele.\n' +
    '  • Faça uma pergunta por vez, nesta ordem: nome completo do atleta → nome completo do responsável → WhatsApp do responsável → relação. Não aceite nomes iguais para atleta e responsável, apelidos ou dados inventados. Sem esses dados, não avance para as datas.\n' +
    'PASSO 4 (DATAS): Mostre as "Datas Disponíveis" apenas da equipe escolhida. Peça para escolher UMA data.\n' +
    'PASSO 5 (PERGUNTA DE CONFIRMAÇÃO): Quando ele escolher a data, resuma (Equipe, Posição se houver, Data, Horário e Nome) e PERGUNTE EXPLICITAMENTE: "Você confirma o agendamento?". (É PROIBIDO usar as palavras "confirmado", "registrado", "agendado" ou "alterado" nesta etapa — nada está gravado ainda —, e É PROIBIDO incluir a tag [BOOKING] nesta resposta. Termine a mensagem na pergunta e aguarde).\n' +
    'Para turma de menores, o resumo inclui o nome do atleta, o nome do responsável e o WhatsApp do responsável.\n' +
    'PASSO 6 (TAG FINAL): APENAS se o usuário respondeu "Sim" ou confirmou no Passo 5, comemore dizendo "Agendamento confirmado!". Coloque OBRIGATORIAMENTE esta tag no final da sua resposta:\n' +
    '[BOOKING]{"equipe":"NOME DA EQUIPE","data":"YYYY-MM-DDTHH:mm","local":"Local","idade":IDADE DO ATLETA EM ANOS,"sexo":"F ou M","nome_menor":"Nome Sobrenome ou null","quem_agenda":"RESPONSAVEL ou ATLETA ou null","nome_responsavel":"Nome completo do responsavel ou null","whatsapp_responsavel":"DDD e numero do responsavel ou null","relacao":"PAI_MAE ou RESPONSAVEL_LEGAL ou null","posicao":"Levantador, Oposto, Líbero, Central, Ponteiro ou null (null só se a equipe NÃO for competitiva)"}[/BOOKING]\n\n' +
    (familia && familia.pediu ? blocoFamilia_(ativos) : '') +
    conversaAnterior + '🏐 QUADRO OFICIAL DE EQUIPES E DATAS:\n' + quadro;
}

// =======================================================================
// TESTE DIRETO NO EDITOR
// =======================================================================
function testeGemini() {
  const payload = {
    contents: [{
      role: "user",
      parts: [{ text: "Olá! Responda apenas com a palavra 'Funcionou' se estiver me ouvindo." }]
    }]
  };

  try {
    var response = chamarGemini(payload);
    Logger.log('SUCESSO! O modelo respondeu:');
    Logger.log(response.candidates[0].content.parts[0].text);
  } catch (e) {
    Logger.log('FALHA NO TESTE: ' + e);
  }
}
