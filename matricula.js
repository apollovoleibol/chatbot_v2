/* Matrícula v2 do chatbot: plano, dias, data de início, dados, contrato e primeira mensalidade (proporcional).
 * Usa o assistente de etapas que já existe em index.html (fwPages/fwData) e conversa com a função `enroll` do Huddle.
 * O valor e as datas vêm SEMPRE do servidor; este arquivo só mostra, coleta e envia. */
(function () {
  'use strict';
  var ENROLL_URL = 'https://hrakdydodcmllwnkmrkg.supabase.co/functions/v1/enroll';
  // Chave pública (anon) do projeto, a mesma do Huddle: a proteção está na função, não no segredo da chave.
  var ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhyYWtkeWRvZGNtbGx3bmttcmtnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU1MDEwNTAsImV4cCI6MjA5MTA3NzA1MH0.LFDcJNf2_uWzmj6zRyc7xUSww7G7mIpgta-1ro4oPFc';
  var HUDDLE_URL = 'https://apollovoleibol.github.io/management_panel_v2/area-do-atleta.html?origem=matricula';
  var CONTRACT_URL = 'https://apollovoleibol.github.io/management_panel_v2/contrato-2027.html';
  var REGULATION_URL = 'https://apollovoleibol.github.io/management_panel_v2/regulamento-2027.html';
  // Versão do contrato aceito: a que o servidor informa (função enroll, action 'options'); a constante só vale se ela faltar.
  var CONTRACT_VERSION = 'contrato-2027-v2';
  function contractVersion() { return (state.options && state.options.contractVersion) || CONTRACT_VERSION; }

  var state = { options: null, optionsKey: '', result: null, polling: null };

  // ---------- utilitários puros (testados em matricula-v2.test.cjs) ----------
  var digits = function (v) { return String(v == null ? '' : v).replace(/\D/g, ''); };
  var esc = function (v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  var money = function (cents) { return (Number(cents) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); };
  function brToIso(v) { var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(v || '')); return m ? m[3] + '-' + m[2] + '-' + m[1] : ''; }
  function isoToBr(v) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; }
  var MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  function brDate(iso) { var p = String(iso || '').slice(0, 10).split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : ''; }
  function longDate(iso) {
    var d = new Date(iso + 'T12:00:00');
    var s = d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' }); return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function isMinorBr(br, today) {
    var iso = brToIso(br); if (!iso) return false;
    var t = today || new Date().toISOString().slice(0, 10);
    var limit = Number(t.slice(0, 4)) - 18;
    var y = Number(iso.slice(0, 4)), md = iso.slice(5, 10);
    return y > limit || (y === limit && md > t.slice(5, 10));
  }
  // Monta o corpo do envio a partir do que o assistente coletou.
  function buildPayload(d, ctx) {
    var minor = isMinorBr(d.nascimento, ctx.today);
    var anamnesis = {};
    ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9', 'q9_1', 'q10', 'q11', 'q12', 'q13', 'q14', 'q15'].forEach(function (k) { if (d[k] !== undefined) anamnesis[k] = d[k]; });
    return {
      action: 'finish', tryoutId: ctx.tryoutId, whatsapp: ctx.whatsapp,
      planDays: Number(d.planDays), weekdays: (d.weekdays || []).map(Number), startDate: d.startDate, acceptedCents: Number(d.acceptedCents),
      method: d.metodo === 'CREDIT_CARD' ? 'CREDIT_CARD' : 'PIX', googleEmail: String(d.google_email || '').trim().toLowerCase(),
      payerCpf: digits(minor ? d.resp_cpf : d.cpf),
      athlete: {
        full_name: d.nome_atleta, birth_date: brToIso(d.nascimento), cpf: digits(d.cpf) || undefined, rg: d.rg, email: d.email, phone: digits(d.whatsapp),
        emergency: { name: d.emerg_nome, relation: d.emerg_parentesco, phone: digits(d.emerg_tel) }, height: d.estatura, weight: d.peso,
        address: { cep: d.cep, rua: d.rua, numero: d.numero, complemento: d.complemento, bairro: d.bairro, cidade: d.cidade, uf: d.uf },
        parent: minor ? { name: d.resp_nome, cpf: digits(d.resp_cpf), rg: d.resp_rg, phone: digits(d.resp_whatsapp), email: d.resp_email } : undefined,
        anamnesis: anamnesis
      },
      contract: { version: contractVersion(), hash: ctx.hash },
      consents: { contract: d.aceite_contrato === 'sim', health: d.declaracao_aceite === 'concordo', image: d.uso_imagem === 'sim' }
    };
  }
  async function sha256Hex(text) {
    var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  // O que o aceite do contrato "assina": versão + quem aceita + o que foi contratado e quando.
  function acceptanceText(d, option, when) {
    return JSON.stringify({ version: contractVersion(), athlete: d.nome_atleta, birth: d.nascimento, payer: digits(isMinorBr(d.nascimento) ? d.resp_cpf : d.cpf),
      planDays: d.planDays, weekdays: d.weekdays, startDate: option.startDate, firstCents: option.cents, image: d.uso_imagem === 'sim', at: when });
  }

  // ---------- servidor ----------
  async function call(body) {
    var res = await fetch(ENROLL_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: 'Bearer ' + ANON }, body: JSON.stringify(body) });
    var data = {}; try { data = await res.json(); } catch (e) { /* resposta sem corpo */ }
    if (!res.ok) throw new Error(data.error || 'Não foi possível continuar agora. Tente de novo em instantes.');
    return data;
  }
  // Andamento do cadastro: avisa o servidor qual página está aberta (só o código e a posição), para a secretaria ver onde a pessoa parou.
  // Falha em silêncio: nunca atrapalha o preenchimento.
  var lastPage = '';
  function progress(page, index, total) {
    var c = ids();
    if (!c.tryoutId || !page || !page.id) return;
    var key = c.tryoutId + '|' + page.id;
    if (key === lastPage) return;
    lastPage = key;
    call({ action: 'progress', tryoutId: c.tryoutId, whatsapp: c.whatsapp, page: page.id, pageIndex: index, pageTotal: total }).catch(function () { lastPage = ''; });
  }
  function ids() {
    var ag = window._dadosCadastro && window._dadosCadastro.agendamento;
    // `userData` é uma variável global de script (const), não uma propriedade de window.
    var wa = (typeof userData !== 'undefined' && userData && userData.whatsapp) || sessionStorage.getItem('apollo_wa') || '';
    return { tryoutId: ag && ag.id, whatsapp: wa, ag: ag || {} };
  }

  // ---------- páginas ----------
  function radioCard(name, value, checked, inner, off) {
    return '<label class="cd-radio-label items-center' + (off ? ' v2-off' : '') + '"><input type="radio" name="' + name + '" value="' + esc(value) + '"' + (checked && !off ? ' checked' : '') + (off ? ' disabled' : '') + ' class="accent-apollo-red flex-shrink-0"><span class="flex-1 flex items-center justify-between gap-3">' + inner + '</span></label>';
  }
  var CAL_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg>';
  var CHEV_ICON = '<svg class="v2-chev" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="transition:transform .2s"><path d="M6 9l6 6 6-6"/></svg>';
  function dayParts(iso) {
    var d = new Date(iso + 'T12:00:00');
    var wd = d.toLocaleDateString('pt-BR', { weekday: 'long' });
    return { day: String(d.getDate()), mon: d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', ''), wd: wd.charAt(0).toUpperCase() + wd.slice(1) };
  }
  var RULE_HINT = '<div class="v2-note px-4 py-3 mb-4 text-[13px] leading-snug"><b>Você paga só pelos treinos que ainda vão acontecer neste mês.</b> A partir do mês seguinte, vale a mensalidade inteira.</div>';
  function ruleHow(options) {
    return '<details class="v2-how v2-card px-4 py-3 mt-1"><summary><span>Como o valor é calculado?</span>' + CHEV_ICON + '</summary>'
      + '<div class="text-[12.5px] leading-relaxed v2-muted mt-3 space-y-2"><p><b style="color:inherit">mensalidade × treinos restantes ÷ treinos do mês</b>. Treinos cancelados não entram na conta. Começando no primeiro treino do mês, você paga a mensalidade inteira.</p>'
      + options.map(function (op) { var p = dayParts(op.startDate); return '<p><b style="color:inherit">' + esc(p.wd + ', ' + p.day + ' de ' + p.mon) + ':</b> ' + op.explanation.map(esc).join(' ') + '</p>'; }).join('') + '</div></details>';
  }

  // Dias de cada plano (vêm do servidor: options, pick, available; full em cada dia). Sem essa informação, todos os dias da equipe.
  function planInfo(o, n) {
    var p = (o.plans || []).filter(function (x) { return Number(x.days) === Number(n); })[0];
    if (!p) return null;
    var opts = p.options || o.weekdays.map(function (w) { return w.day; });
    var days = o.weekdays.filter(function (w) { return opts.indexOf(w.day) >= 0; });
    return { days: days, pick: p.pick !== undefined ? !!p.pick : Number(n) < days.length };
  }
  function joinDays(names, last) { return names.length < 2 ? (names[0] || '') : names.slice(0, -1).join(', ') + ' ' + last + ' ' + names[names.length - 1]; }
  function planDaysHint(o, p) {
    var pl = planInfo(o, p.days), names = pl.days.map(function (w) { return w.name; });
    return pl.pick ? 'Você escolhe ' + (p.days === 1 ? '1 dia' : p.days + ' dias') + ': ' + joinDays(names, 'ou') : joinDays(names, 'e');
  }

  function planPage(ctx) {
    return {
      id: 'v2-plano', title: 'SEU PLANO', description: 'Escolha quantas vezes por semana você quer treinar.',
      prepare: async function (d) { state.options = await call({ action: 'options', tryoutId: ctx.tryoutId, whatsapp: ctx.whatsapp, planDays: d.planDays, weekdays: d.weekdays }); state.optionsKey = ''; },
      items: [{
        id: 'plano_v2', type: 'V2_HTML', required: true,
        html: function (d) {
          var o = state.options || { plans: [], weekdays: [] };
          var html = '<div class="v2-card px-5 py-4 mb-4"><p class="v2-k mb-1">Sua equipe</p><p class="text-[16px] font-bold">' + esc(o.team && o.team.name) + '</p>'
            + (o.team && o.team.address ? '<p class="text-[12.5px] v2-muted mt-1">' + esc(o.team.location || '') + ' · ' + esc(o.team.address) + '</p>' : '') + '</div>';
          var selected = d.planDays || (o.plans.length === 1 ? o.plans[0].days : '');
          o.plans.forEach(function (p) {
            var off = p.available === false;
            html += radioCard('v2_plan', p.days, String(selected) === String(p.days), '<span><b class="text-[14px]">' + esc(p.label) + '</b>'
              + '<span class="block text-[11.5px] v2-muted">' + esc(off ? 'Sem vagas no momento' : planDaysHint(o, p)) + '</span></span>'
              + '<span class="text-right whitespace-nowrap"><b class="text-[16px]">' + money(p.monthlyCents) + '</b><span class="block text-[11px] v2-muted">por mês</span></span>', off);
          });
          html += '<div id="v2_days" class="mt-4"></div>';
          return html;
        },
        afterRender: function (d) {
          var o = state.options, box = document.getElementById('v2_days');
          function draw() {
            var chosen = Number((document.querySelector('[name="v2_plan"]:checked') || {}).value || (o.plans.length === 1 && o.plans[0].available !== false ? o.plans[0].days : 0));
            if (!box) return;
            var pl = planInfo(o, chosen);
            if (!pl) { box.innerHTML = ''; return; }
            if (!pl.pick) { box.innerHTML = '<p class="text-[13px] v2-muted">Seus treinos: ' + esc(joinDays(pl.days.map(function (w) { return w.name; }), 'e')) + '.</p>'; return; }
            var picked = (d.weekdays || []).map(String);
            box.innerHTML = '<p class="v2-k mb-2">Em quais dias você vai treinar? (escolha ' + chosen + ')</p>'
              + pl.days.map(function (w) {
                return '<label class="cd-radio-label' + (w.full ? ' v2-off' : '') + '"><input type="checkbox" name="v2_wd" value="' + w.day + '"' + (picked.indexOf(String(w.day)) >= 0 && !w.full ? ' checked' : '') + (w.full ? ' disabled' : '')
                  + ' class="accent-apollo-red flex-shrink-0 mt-0.5"><span>' + esc(w.name) + (w.full ? ' <span class="text-[11.5px] v2-muted">· lotado (25 atletas)</span>' : '') + '</span></label>';
              }).join('');
          }
          document.querySelectorAll('[name="v2_plan"]').forEach(function (r) { r.addEventListener('change', draw); }); draw();
        },
        collect: function (d) {
          var o = state.options;
          var chosen = Number((document.querySelector('[name="v2_plan"]:checked') || {}).value || (o.plans.length === 1 && o.plans[0].available !== false ? o.plans[0].days : 0));
          if (!chosen) return 'Escolha o plano.';
          var pl = planInfo(o, chosen);
          var days = Array.prototype.map.call(document.querySelectorAll('[name="v2_wd"]:checked'), function (e) { return Number(e.value); });
          if (pl.pick && days.length !== chosen) return 'Escolha ' + chosen + (chosen === 1 ? ' dia' : ' dias') + ' de treino.';
          var changed = String(d.planDays) !== String(chosen) || JSON.stringify(d.weekdays || []) !== JSON.stringify(pl.pick ? days : []);
          d.planDays = chosen; d.weekdays = pl.pick ? days : []; d.plano_v2 = String(chosen);
          if (changed) { state.optionsKey = ''; delete d.startDate; }
          return '';
        }
      }]
    };
  }

  function startPage(ctx) {
    return {
      id: 'inicio', title: 'QUANDO VOCÊ COMEÇA', description: 'Escolha o dia do seu primeiro treino. Precisa de mais tempo? Escolha uma data mais adiante.',
      prepare: async function (d) {
        var key = d.planDays + '|' + (d.weekdays || []).join(',');
        if (state.optionsKey === key && state.options && state.options.options) return;
        state.options = await call({ action: 'options', tryoutId: ctx.tryoutId, whatsapp: ctx.whatsapp, planDays: d.planDays, weekdays: d.weekdays });
        state.optionsKey = key;
      },
      items: [{
        id: 'inicio_v2', type: 'V2_HTML', required: true,
        html: function (d) {
          var o = state.options || { options: [] };
          var html = RULE_HINT;
          o.options.forEach(function (op) {
            var p = dayParts(op.startDate);
            html += '<label class="v2-date' + (op.available ? '' : ' off') + '"><input type="radio" name="v2_start" value="' + esc(op.startDate) + '"' + (d.startDate === op.startDate ? ' checked' : '') + (op.available ? '' : ' disabled') + '>'
              + '<span class="v2-cal"><b>' + esc(p.mon) + '</b><span>' + esc(p.day) + '</span></span>'
              + '<span class="flex-1 min-w-0 flex flex-col justify-center gap-0.5">' + (op.soonest ? '<span><span class="v2-badge">Próximo</span></span>' : '')
              + '<b class="text-[15px] leading-tight">' + esc(p.wd) + '</b>'
              + (op.start ? '<span class="text-[12.5px] v2-muted">' + esc(op.start) + ' às ' + esc(op.end) + '</span>' : '')
              + (op.available ? '' : '<span class="text-[11.5px] v2-red font-semibold leading-snug">Abaixo do mínimo de R$ 5,00. Escolha outra data.</span>') + '</span>'
              + '<span class="flex flex-col items-end justify-center text-right"><span class="v2-k" style="font-size:10px">' + (op.full ? 'Mensalidade' : '1ª mensalidade') + '</span><b class="text-[19px] leading-tight">' + money(op.cents) + '</b></span>'
              + '<span class="v2-check">' + CAL_ICON + '</span></label>';
          });
          return html + ruleHow(o.options);
        },
        collect: function (d) {
          var sel = document.querySelector('[name="v2_start"]:checked');
          if (!sel) return 'Escolha a data do seu primeiro treino.';
          var op = state.options.options.filter(function (o) { return o.startDate === sel.value; })[0];
          d.startDate = op.startDate; d.acceptedCents = op.cents; d.inicio_v2 = op.startDate; d._option = op;
          return '';
        }
      }]
    };
  }

  function guardianPage(ag) {
    return {
      id: 'responsavel', title: 'RESPONSÁVEL', skip: function (d) { return !isMinorBr(d.nascimento); },
      description: 'O atleta é menor de idade: o responsável assina o contrato, paga as mensalidades e acessa a área do atleta.',
      items: [
        { id: 'resp_nome', title: 'Nome completo do responsável', type: 'TEXT', required: true, prefill: ag.name ? ag.name : '' },
        { id: 'resp_cpf', title: 'CPF do responsável', type: 'CPF', required: true },
        { id: 'resp_rg', title: 'RG do responsável', type: 'RG', required: false },
        { id: 'resp_whatsapp', title: 'WhatsApp do responsável', type: 'PHONE', required: true, prefill: (ag.booking_consent && ag.booking_consent.guardianPhone) || ag.whatsapp_phone || '' },
        { id: 'resp_email', title: 'E-mail do responsável', type: 'EMAIL', required: false }
      ]
    };
  }

  function accessPage() {
    return {
      id: 'acesso', title: 'ACESSO E PAGAMENTO', description: 'Defina como você vai entrar na área do atleta e como prefere pagar a primeira mensalidade.',
      items: [
        { id: 'google_email', title: 'E-mail da sua conta Google', type: 'EMAIL', required: true, help: 'É com essa conta Google que você vai entrar na área do atleta para ver treinos e pagar mensalidades. Para atleta menor de idade, use o e-mail do responsável.' },
        { id: 'google_email2', title: 'Repita o e-mail', type: 'EMAIL', required: true },
        { id: 'metodo', title: 'Forma de pagamento da primeira mensalidade', type: 'MULTIPLE_CHOICE', required: true, choices: [{ value: 'PIX' }, { value: 'CREDIT_CARD' }], labels: { PIX: 'Pix', CREDIT_CARD: 'Cartão de crédito' } }
      ]
    };
  }

  function contractPage() {
    return {
      id: 'contrato', title: 'CONTRATO 2027', description: 'Leia com calma. Ao aceitar, você assina eletronicamente.',
      items: [{
        id: 'contrato_v2', type: 'V2_HTML', required: true,
        html: function (d) {
          return '<div class="space-y-3 text-[14px] v2-muted leading-relaxed"><p>Leia o <a class="v2-link" target="_blank" rel="noopener" href="' + CONTRACT_URL + '">contrato de prestação de serviços 2027</a> e o <a class="v2-link" target="_blank" rel="noopener" href="' + REGULATION_URL + '">regulamento do atleta</a>. Eles se abrem em outra aba.</p></div>'
            + '<label class="cd-radio-label mt-4"><input type="checkbox" name="v2_contract" value="sim"' + (d.aceite_contrato === 'sim' ? ' checked' : '') + ' class="accent-apollo-red flex-shrink-0 mt-0.5"><span class="font-semibold">Li e aceito o contrato 2027 e o regulamento do atleta.</span></label>';
        },
        collect: function (d) {
          var el = document.querySelector('[name="v2_contract"]');
          if (!el || !el.checked) return 'Você precisa aceitar o contrato para continuar.';
          d.aceite_contrato = 'sim'; d.contrato_v2 = 'sim'; return '';
        }
      }]
    };
  }

  function reviewPage() {
    return {
      id: 'revisao', title: 'CONFIRA E PAGUE', isLast: true,
      nextLabel: function (d) { return d._option ? 'Confirmar e pagar ' + money(d._option.cents) : 'Confirmar'; },
      items: [{
        id: 'revisao_v2', type: 'V2_HTML', required: false,
        html: function (d) {
          var op = d._option || {}, o = state.options || {}, minor = isMinorBr(d.nascimento);
          var rows = [['Atleta', d.nome_atleta], ['Plano', (o.team && o.team.name || '') + ' · ' + d.planDays + 'x por semana'],
            ['Primeiro treino', longDate(op.startDate) + (op.start ? ' · ' + op.start : '')], ['Quem paga e acessa', minor ? d.resp_nome : d.nome_atleta],
            ['Conta Google', d.google_email], ['Pagamento', d.metodo === 'CREDIT_CARD' ? 'Cartão de crédito' : 'Pix']];
          return '<div class="v2-card mb-4" style="overflow:hidden">'
            + rows.map(function (r, i) { return '<div class="flex justify-between gap-4 px-4 py-3 text-[13px]" style="' + (i ? 'border-top:1px solid rgba(128,138,168,.28)' : '') + '"><span class="v2-muted">' + esc(r[0]) + '</span><b class="text-right break-words min-w-0">' + esc(r[1]) + '</b></div>'; }).join('') + '</div>'
            + '<div class="v2-alert px-5 py-4 text-[13px] leading-relaxed">'
            + '<p class="v2-k mb-1">Primeira mensalidade</p><p class="text-[26px] font-extrabold leading-none mb-2">' + money(op.cents) + '</p>' + (op.explanation || []).map(function (l) { return '<p class="v2-muted">' + esc(l) + '</p>'; }).join('') + '</div>';
        },
        collect: function () { return ''; }
      }]
    };
  }

  // Páginas da matrícula v2: reaproveita dados do atleta, anamnese e declaração do formulário atual.
  function buildPages(oldPages) {
    var c = ids(), keep = function (id) { return oldPages.filter(function (p) { return p.id === id; })[0]; };
    var dados = keep('dados-atleta');
    var pages = [dados, guardianPage(c.ag), planPage(c), startPage(c), keep('anamnese-1'), keep('anamnese-2'), keep('anamnese-3'), keep('declaracao'), accessPage(), contractPage(), reviewPage()];
    pages.forEach(function (p) { p.isLast = p.id === 'revisao'; });
    return pages;
  }

  // ---------- envio e resultado ----------
  async function submit(d) {
    var c = ids(), when = new Date().toISOString();
    var hash = await sha256Hex(acceptanceText(d, d._option, when));
    var result = await call(buildPayload(d, { tryoutId: c.tryoutId, whatsapp: c.whatsapp, hash: hash, today: when.slice(0, 10) }));
    state.result = result; return result;
  }

  function resultHtml(r) {
    var w = r.welcome || {}, p = r.payment || {};
    var first = (r.athleteName || 'Atleta').split(' ')[0];
    // Matrícula pelo chat (desde 10/12/2026): já vale para o ciclo 2027; a primeira mensalidade é proporcional aos treinos do mês
    // de início (o recesso entre ciclos não é cobrado) e vence no dia 10 desse mês.
    var season = w.season || (w.startDate ? Number(String(w.startDate).slice(0, 4)) : null);
    var mes = MESES[Number(String(w.firstMonth || w.startDate || '').slice(5, 7)) - 1] || '';
    var lines = [
      ['Primeiro treino', w.startDate ? '<b>' + esc(longDate(w.startDate)) + '</b>' + (w.start ? ' às ' + esc(w.start) : '') : ''],
      ['Onde', w.nucleus ? '<b>' + esc(w.nucleus) + '</b>' + (w.address ? '<br><span class="v2-muted">' + esc(w.address) + '</span> <a class="v2-link" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(w.address) + '">Ver no mapa</a>' : '') : ''],
      ['Seu técnico', w.coach ? '<b>' + esc(w.coach) + '</b>' : ''],
      ['Seu plano', '<b>' + esc(w.planName || '') + '</b>' + (w.monthlyCents ? '<br><span class="v2-muted">Mensalidade de ' + money(w.monthlyCents) + '</span>' : '')]
    ].filter(function (l) { return l[1]; });
    var html = '<div class="flex flex-col gap-5 py-2">'
      + '<div class="flex flex-col items-center text-center gap-2">' + (r.paid ? '<div class="v2-ok" aria-hidden="true"><svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg></div>' : '')
      + '<h3 class="text-[24px] font-bold leading-tight text-apollo-navy dark:text-white">Boas-vindas, <span class="v2-red">' + esc(first) + '</span>!</h3>'
      + '<p class="text-[14px] v2-muted leading-snug">' + (season ? 'Sua matrícula no <b style="color:inherit">ciclo ' + season + '</b> está feita.' : 'Sua matrícula está feita.') + (r.paid ? ' Primeira mensalidade paga: agora você é atleta Apollo.' : '') + '</p></div>'
      + '<div class="v2-card" style="overflow:hidden">'
      + lines.map(function (l, i) { return '<div class="px-4 py-3 text-[14px] leading-snug" style="' + (i ? 'border-top:1px solid rgba(128,138,168,.28)' : '') + '"><span class="v2-k block mb-0.5">' + l[0] + '</span>' + l[1] + '</div>'; }).join('') + '</div>';
    if (!r.paid) {
      html += '<div class="v2-alert px-4 py-4 text-[13px] leading-relaxed" style="text-wrap:pretty"><p class="v2-k mb-1">' + (mes ? 'Mensalidade proporcional de ' + mes : 'Primeira mensalidade') + '</p><p class="text-[26px] font-extrabold leading-none mb-2">' + money(w.firstPaymentCents) + '</p>'
        + (w.dueDate ? '<p class="mb-2" style="color:inherit">Já está disponível para pagamento. <b style="white-space:nowrap">O prazo é ' + esc(brDate(w.dueDate)) + '.</b></p>' : '')
        + (w.explanation || []).map(function (l) { return '<p class="v2-muted">' + esc(l) + '</p>'; }).join('');
      if (p.pix && p.pix.payload) {
        html += '<div class="mt-4 text-center">' + (p.pix.encodedImage ? '<img alt="QR Code do Pix" class="mx-auto w-44 h-44 rounded-xl bg-white p-2" style="border:1px solid #c3cadb" src="data:image/png;base64,' + esc(p.pix.encodedImage) + '">' : '')
          + '<p class="v2-k mt-3 mb-1">Pix copia e cola</p><div class="v2-pix px-3 py-2 text-[11.5px] break-all text-left select-all" id="v2PixCode">' + esc(p.pix.payload) + '</div>'
          + '<button type="button" id="v2CopyPix" class="v2-btn v2-btn-navy mt-3 h-[48px]">Copiar código Pix</button></div>';
      } else {
        html += '<p id="v2PixWait" class="mt-3 text-[12.5px] v2-muted flex items-center gap-2"><span class="btn-spinner" style="border-color:rgba(128,128,140,.4);border-top-color:#EE4036"></span>Gerando o QR Code do Pix...</p>';
        if (/^https:\/\//.test(String(p.invoiceUrl || ''))) html += '<a class="v2-btn v2-btn-navy mt-3 h-[48px]" target="_blank" rel="noopener" href="' + esc(p.invoiceUrl) + '">Pagar agora</a>';
      }
      html += '<button type="button" id="v2Check" class="v2-btn v2-btn-soft mt-3 h-[46px] text-[13px]">Já paguei</button><p id="v2CheckMsg" class="text-[12.5px] text-center v2-muted mt-2" aria-live="polite"></p></div>';
    } else {
      html += '<a class="v2-btn v2-btn-red h-[54px]" href="' + HUDDLE_URL + '">Abrir minha área do atleta</a>'
        + '<p class="text-[13px] v2-muted text-center leading-relaxed">Entre com a conta Google <b style="color:inherit">' + esc(r.googleEmail || 'cadastrada') + '</b>. Lá você acompanha treinos, avisa ausências e paga as próximas mensalidades. Dica: depois de entrar, instale o app na tela inicial.</p>';
    }
    return html + '</div>';
  }

  function showResult(r) {
    state.result = r;
    var d = document;
    d.getElementById('sectionTitle').textContent = '';
    d.getElementById('sectionDescription').classList.add('hidden');
    d.getElementById('formProgressFill').style.width = '100%';
    d.getElementById('formProgressText').textContent = 'Matrícula feita!';
    d.getElementById('dynamicForm').innerHTML = resultHtml(r);
    ['btnNext', 'btnBack', 'btnCancelForm'].forEach(function (id) { d.getElementById(id).style.display = 'none'; });
    d.getElementById('formScrollArea').scrollTop = 0;
    var copy = d.getElementById('v2CopyPix');
    if (copy) copy.onclick = function () { navigator.clipboard.writeText(r.payment.pix.payload).then(function () { copy.textContent = 'Código copiado!'; }, function () { var el = d.getElementById('v2PixCode'); var rg = d.createRange(); rg.selectNodeContents(el); var s = getSelection(); s.removeAllRanges(); s.addRange(rg); }); };
    var check = d.getElementById('v2Check');
    if (check) { check.onclick = function () { poll(true); }; startPolling(); }
    if (r.paid) { stopPolling(); if (window.launchConfetti) window.launchConfetti(); }
    else if (!(r.payment && r.payment.pix && r.payment.pix.payload)) retryPix(0);
  }

  // O QR do Pix às vezes demora alguns segundos para ficar pronto: tenta de novo sozinho antes de desistir.
  async function retryPix(n) {
    var wait = document.getElementById('v2PixWait'); if (!wait) return;
    if (n >= 4) { wait.textContent = 'Não conseguimos mostrar o QR Code agora. Use o botão abaixo para pagar.'; return; }
    await new Promise(function (ok) { setTimeout(ok, 2500); });
    if (!document.getElementById('v2PixWait')) return;
    try {
      var c = ids(), r = await call({ action: 'options', tryoutId: c.tryoutId, whatsapp: c.whatsapp });
      if (r.resumed && (r.paid || (r.payment && r.payment.pix && r.payment.pix.payload))) { showResult(r); return; }
    } catch (e) { /* tenta de novo */ }
    retryPix(n + 1);
  }

  async function poll(manual) {
    var c = ids(), msg = document.getElementById('v2CheckMsg');
    try {
      var r = await call({ action: 'options', tryoutId: c.tryoutId, whatsapp: c.whatsapp });
      if (r.resumed && r.paid) { stopPolling(); showResult(r); return; }
      if (manual && msg) msg.textContent = 'Ainda não recebemos o pagamento. O Pix pode levar alguns instantes; tente de novo em um minuto.';
    } catch (e) { if (manual && msg) msg.textContent = e.message; }
  }
  function startPolling() { stopPolling(); var n = 0; state.polling = setInterval(function () { if (++n > 300) return stopPolling(); poll(false); }, 6000); }
  function stopPolling() { if (state.polling) clearInterval(state.polling); state.polling = null; }

  // Quem já tem matrícula e abre o chat de novo: devolve a situação para mostrar "falta pagar" ou as boas-vindas.
  async function peek() {
    var c = ids(); if (!c.tryoutId) return null;
    try { var r = await call({ action: 'options', tryoutId: c.tryoutId, whatsapp: c.whatsapp }); return r.resumed ? r : null; } catch (e) { return null; }
  }

  window.MatriculaV2 = { enabled: true, progress: progress, buildPages: buildPages, submit: submit, showResult: showResult, peek: peek, stopPolling: stopPolling,
    _test: { digits: digits, brToIso: brToIso, isoToBr: isoToBr, isMinorBr: isMinorBr, buildPayload: buildPayload, acceptanceText: acceptanceText, money: money, resultHtml: resultHtml, esc: esc, planInfo: planInfo, planDaysHint: planDaysHint } };
})();
