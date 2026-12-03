// Família com mais de um atleta no mesmo WhatsApp: tela "Seus atletas".
// Só aparece quando o servidor devolve dois ou mais atletas (dados.atletas); com um, o chatbot segue igual.
(function () {
  function partesData(iso) {
    var m = String(iso || '').match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (!m) return null;
    return { t: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime(), dia: m[3] + '/' + m[2], hora: m[4] + 'h' + (m[5] === '00' ? '' : m[5]) };
  }

  // Situação de um atleta em uma linha, na linguagem da família.
  function situacao(a, agora) {
    var st = String(a.status || '').toUpperCase(), d = partesData(a.scheduled_at);
    if (a.isCadastrado || st === 'ENROLLED') return { rotulo: 'Matriculado(a)', tom: 'ok' };
    if (st === 'APPROVED' || st === 'APROVADO' || st === 'IN_REGISTRATION') return { rotulo: 'Aprovado(a) · fazer a matrícula', tom: 'acao' };
    if (st === 'REJECTED' || st === 'REPROVADO') return { rotulo: 'Não aprovado(a) desta vez', tom: 'neutro' };
    if ((st === 'CONFIRMED' || st === 'PENDING') && d && d.t > agora) {
      if (st === 'PENDING' && a.minor_name) return { rotulo: 'Teste em ' + d.dia + ' · aguardando o responsável', tom: 'alerta' };
      return { rotulo: 'Teste em ' + d.dia + ' às ' + d.hora, tom: 'agenda' };
    }
    return { rotulo: 'Aguardando o resultado do teste', tom: 'espera' };
  }

  function primeiroNome(nome) { return String(nome || '').trim().split(/\s+/)[0] || 'Atleta'; }

  function esc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  var TONS = {
    ok: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
    acao: 'bg-[#EE4036] text-white',
    agenda: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200',
    alerta: 'bg-amber-100 text-amber-900',
    espera: 'bg-gray-200 text-gray-700 dark:bg-white/10 dark:text-gray-200',
    neutro: 'bg-gray-200 text-gray-700 dark:bg-white/10 dark:text-gray-200'
  };

  function cartoesHtml(atletas, agora) {
    return (atletas || []).map(function (a, i) {
      var s = situacao(a, agora);
      return '<button type="button" data-atleta="' + i + '" class="w-full text-left bg-white/80 dark:bg-white/5 rounded-[20px] p-4 shadow-sm flex items-center gap-3 active:scale-[0.98] transition-transform">' +
        '<span class="w-11 h-11 shrink-0 rounded-full bg-gradient-to-br from-[#4F46E5] to-[#EE4036] text-white font-bold flex items-center justify-center">' + esc(primeiroNome(a.atleta).charAt(0).toUpperCase()) + '</span>' +
        '<span class="flex-1 min-w-0"><span class="block font-bold text-[15px] text-apollo-navy dark:text-white truncate">' + esc(a.atleta) + '</span>' +
        '<span class="block text-[12px] text-gray-500 dark:text-gray-400 truncate">' + esc(a.target_team || '') + (a.position ? ' · ' + esc(a.position) : '') + '</span>' +
        '<span class="inline-block mt-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold ' + TONS[s.tom] + '">' + esc(s.rotulo) + '</span></span>' +
        '<svg class="w-5 h-5 text-gray-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"/></svg>' +
        '</button>';
    }).join('');
  }

  // Os mesmos dados que a tela de um atleta só já usa (contagem regressiva, jornada, matrícula), agora do atleta escolhido.
  function dadosDoAtleta(familia, a) {
    var out = {};
    for (var k in familia) if (Object.prototype.hasOwnProperty.call(familia, k)) out[k] = familia[k];
    out.agendamento = a; out.statusTryout = a.status; out.isCadastrado = !!a.isCadastrado;
    return out;
  }

  window.FamiliaApollo = { situacao: situacao, cartoesHtml: cartoesHtml, dadosDoAtleta: dadosDoAtleta, primeiroNome: primeiroNome };
})();
