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
  var CONTRACT_VERSION = 'contrato-2027-v1';

  var state = { options: null, optionsKey: '', result: null, polling: null };

  // ---------- utilitários puros (testados em matricula-v2.test.cjs) ----------
  var digits = function (v) { return String(v == null ? '' : v).replace(/\D/g, ''); };
  var esc = function (v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  var money = function (cents) { return (Number(cents) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); };
  function brToIso(v) { var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(v || '')); return m ? m[3] + '-' + m[2] + '-' + m[1] : ''; }
  function isoToBr(v) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; }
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
        emergency_contact: d.emergencia, height: d.estatura, weight: d.peso,
        address: { cep: d.cep, rua: d.rua, numero: d.numero, complemento: d.complemento },
        parent: minor ? { name: d.resp_nome, cpf: digits(d.resp_cpf), rg: d.resp_rg, phone: digits(d.resp_whatsapp), email: d.resp_email } : undefined,
        anamnesis: anamnesis
      },
      contract: { version: CONTRACT_VERSION, hash: ctx.hash },
      consents: { contract: d.aceite_contrato === 'sim', health: d.declaracao_aceite === 'concordo', image: d.declaracao_aceite === 'concordo' }
    };
  }
  async function sha256Hex(text) {
    var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  // O que o aceite do contrato "assina": versão + quem aceita + o que foi contratado e quando.
  function acceptanceText(d, option, when) {
    return JSON.stringify({ version: CONTRACT_VERSION, athlete: d.nome_atleta, birth: d.nascimento, payer: digits(isMinorBr(d.nascimento) ? d.resp_cpf : d.cpf),
      planDays: d.planDays, weekdays: d.weekdays, startDate: option.startDate, firstCents: option.cents, at: when });
  }

  // ---------- servidor ----------
  async function call(body) {
    var res = await fetch(ENROLL_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: 'Bearer ' + ANON }, body: JSON.stringify(body) });
    var data = {}; try { data = await res.json(); } catch (e) { /* resposta sem corpo */ }
    if (!res.ok) throw new Error(data.error || 'Não foi possível continuar agora. Tente de novo em instantes.');
    return data;
  }
  function ids() {
    var ag = window._dadosCadastro && window._dadosCadastro.agendamento;
    // `userData` é uma variável global de script (const), não uma propriedade de window.
    var wa = (typeof userData !== 'undefined' && userData && userData.whatsapp) || sessionStorage.getItem('apollo_wa') || '';
    return { tryoutId: ag && ag.id, whatsapp: wa, ag: ag || {} };
  }

  // ---------- páginas ----------
  function radioCard(name, value, checked, inner) {
    return '<label class="cd-radio-label"><input type="radio" name="' + name + '" value="' + esc(value) + '"' + (checked ? ' checked' : '') + ' class="accent-apollo-red flex-shrink-0 mt-0.5"><span class="flex-1">' + inner + '</span></label>';
  }
  var RULE_BOX = '<div class="px-5 py-4 rounded-[18px] bg-apollo-navy/5 dark:bg-white/5 border border-gray-200 dark:border-white/10 mb-4 text-[13px] leading-relaxed text-apollo-navy dark:text-white">'
    + '<p class="font-bold mb-1">Como é calculada a sua primeira mensalidade</p>'
    + '<p>Você paga só pelos treinos que ainda vão acontecer neste mês: <b>mensalidade × treinos restantes ÷ treinos do mês</b>. Os treinos cancelados não entram na conta. '
    + 'Se começar no primeiro treino do mês, paga a mensalidade inteira. <b>A partir do mês seguinte, vale sempre a mensalidade inteira.</b></p></div>';

  function planPage(ctx) {
    return {
      id: 'v2-plano', title: 'SEU PLANO', description: 'Escolha quantas vezes por semana você quer treinar.',
      prepare: async function (d) { state.options = await call({ action: 'options', tryoutId: ctx.tryoutId, whatsapp: ctx.whatsapp, planDays: d.planDays, weekdays: d.weekdays }); state.optionsKey = ''; },
      items: [{
        id: 'plano_v2', type: 'V2_HTML', required: true,
        html: function (d) {
          var o = state.options || { plans: [], weekdays: [] };
          var html = '<div class="px-5 py-4 rounded-[18px] bg-apollo-navy/5 dark:bg-white/5 border border-gray-200 dark:border-white/10 mb-4"><p class="text-[15px] font-bold text-apollo-navy dark:text-white">' + esc(o.team && o.team.name) + '</p>'
            + (o.team && o.team.address ? '<p class="text-[12px] text-gray-500 mt-1">' + esc(o.team.location || '') + ' · ' + esc(o.team.address) + '</p>' : '') + '</div>';
          var selected = d.planDays || (o.plans.length === 1 ? o.plans[0].days : '');
          o.plans.forEach(function (p) { html += radioCard('v2_plan', p.days, String(selected) === String(p.days), '<b>' + esc(p.label) + '</b> · ' + money(p.monthlyCents) + ' por mês'); });
          html += '<div id="v2_days" class="mt-4"></div>';
          return html;
        },
        afterRender: function (d) {
          var o = state.options, box = document.getElementById('v2_days');
          function draw() {
            var chosen = Number((document.querySelector('[name="v2_plan"]:checked') || {}).value || (o.plans.length === 1 ? o.plans[0].days : 0));
            if (!box) return;
            if (!chosen || chosen >= o.weekdays.length) { box.innerHTML = chosen ? '<p class="text-[12px] text-gray-500">Você treina em todos os dias da equipe: ' + o.weekdays.map(function (w) { return esc(w.name); }).join(' e ') + '.</p>' : ''; return; }
            var picked = (d.weekdays || []).map(String);
            box.innerHTML = '<p class="text-[11px] font-bold text-apollo-navy/50 dark:text-gray-400 mb-2 uppercase tracking-wide">Em quais dias você vai treinar? (escolha ' + chosen + ')</p>'
              + o.weekdays.map(function (w) { return '<label class="cd-radio-label"><input type="checkbox" name="v2_wd" value="' + w.day + '"' + (picked.indexOf(String(w.day)) >= 0 ? ' checked' : '') + ' class="accent-apollo-red flex-shrink-0 mt-0.5"><span>' + esc(w.name) + '</span></label>'; }).join('');
          }
          document.querySelectorAll('[name="v2_plan"]').forEach(function (r) { r.addEventListener('change', draw); }); draw();
        },
        collect: function (d) {
          var o = state.options;
          var chosen = Number((document.querySelector('[name="v2_plan"]:checked') || {}).value || (o.plans.length === 1 ? o.plans[0].days : 0));
          if (!chosen) return 'Escolha o plano.';
          var days = Array.prototype.map.call(document.querySelectorAll('[name="v2_wd"]:checked'), function (e) { return Number(e.value); });
          if (chosen < o.weekdays.length && days.length !== chosen) return 'Escolha ' + chosen + (chosen === 1 ? ' dia' : ' dias') + ' de treino.';
          var changed = String(d.planDays) !== String(chosen) || JSON.stringify(d.weekdays || []) !== JSON.stringify(chosen < o.weekdays.length ? days : []);
          d.planDays = chosen; d.weekdays = chosen < o.weekdays.length ? days : []; d.plano_v2 = String(chosen);
          if (changed) { state.optionsKey = ''; delete d.startDate; }
          return '';
        }
      }]
    };
  }

  function startPage(ctx) {
    return {
      id: 'inicio', title: 'QUANDO VOCÊ COMEÇA', description: 'Escolha o seu primeiro treino. Se precisar de mais tempo para se organizar, escolha uma data mais adiante.',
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
          var html = RULE_BOX;
          o.options.forEach(function (op, i) {
            var title = (op.soonest ? '<span class="text-[10px] font-bold uppercase tracking-wide text-apollo-red block">Próximo treino</span>' : '')
              + '<b>' + esc(longDate(op.startDate)) + '</b>' + (op.start ? ' · ' + esc(op.start) + ' às ' + esc(op.end) : '')
              + '<span class="block text-[13px] mt-1">' + (op.full ? 'Mensalidade inteira: ' : 'Primeira mensalidade: ') + '<b>' + money(op.cents) + '</b></span>'
              + '<span class="block text-[11.5px] text-gray-500 dark:text-gray-400 mt-1 leading-relaxed">' + op.explanation.map(esc).join('<br>') + '</span>'
              + (op.available ? '' : '<span class="block text-[11.5px] text-apollo-red mt-1">Valor abaixo do mínimo de R$ 5,00. Escolha outra data.</span>');
            html += '<label class="cd-radio-label' + (op.available ? '' : ' opacity-50') + '"><input type="radio" name="v2_start" value="' + esc(op.startDate) + '"' + (d.startDate === op.startDate ? ' checked' : '') + (op.available ? '' : ' disabled') + ' class="accent-apollo-red flex-shrink-0 mt-0.5"><span class="flex-1">' + title + '</span></label>';
          });
          return html;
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
          return '<div class="space-y-3 text-[13px] text-gray-600 dark:text-gray-300 leading-relaxed"><p>Leia o <a class="text-apollo-red font-bold underline" target="_blank" rel="noopener" href="' + CONTRACT_URL + '">contrato de prestação de serviços 2027</a> e o <a class="text-apollo-red font-bold underline" target="_blank" rel="noopener" href="' + REGULATION_URL + '">regulamento do atleta</a>. Eles se abrem em outra aba.</p></div>'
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
          return '<div class="rounded-[18px] border border-gray-200 dark:border-white/10 divide-y divide-gray-100 dark:divide-white/5 mb-4">'
            + rows.map(function (r) { return '<div class="flex justify-between gap-3 px-4 py-3 text-[13px]"><span class="text-gray-500">' + esc(r[0]) + '</span><b class="text-right text-apollo-navy dark:text-white">' + esc(r[1]) + '</b></div>'; }).join('') + '</div>'
            + '<div class="px-5 py-4 rounded-[18px] bg-apollo-navy/5 dark:bg-white/5 border border-gray-200 dark:border-white/10 text-[13px] leading-relaxed text-apollo-navy dark:text-white">'
            + '<p class="font-bold mb-1">Sua primeira mensalidade: ' + money(op.cents) + '</p>' + (op.explanation || []).map(function (l) { return '<p>' + esc(l) + '</p>'; }).join('') + '</div>';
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
    var lines = [
      ['Seu primeiro treino', w.startDate ? '<b>' + esc(longDate(w.startDate)) + '</b>' + (w.start ? ' às ' + esc(w.start) : '') : ''],
      ['Onde', w.nucleus ? '<b>' + esc(w.nucleus) + '</b>' + (w.address ? '<br><span class="text-gray-500">' + esc(w.address) + '</span> <a class="text-apollo-red font-bold underline" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(w.address) + '">Ver no mapa</a>' : '') : ''],
      ['Seu técnico', w.coach ? '<b>' + esc(w.coach) + '</b>' : ''],
      ['Seu plano', '<b>' + esc(w.planName || '') + '</b>' + (w.monthlyCents ? ' com mensalidade de <b>' + money(w.monthlyCents) + '</b>' : '')]
    ].filter(function (l) { return l[1]; });
    var html = '<div class="flex flex-col gap-5 py-4">'
      + '<div class="text-center"><h3 class="text-[22px] font-bold text-apollo-navy dark:text-white">Boas-vindas, <span class="text-apollo-red">' + esc(first) + '</span>!</h3>'
      + '<p class="text-[14px] text-gray-500 dark:text-gray-400 mt-1">' + (r.paid ? 'Seu pagamento foi confirmado: agora você é um atleta Apollo.' : 'Falta só pagar a primeira mensalidade para concluir.') + '</p></div>'
      + '<div class="rounded-[18px] border border-gray-200 dark:border-white/10 divide-y divide-gray-100 dark:divide-white/5">'
      + lines.map(function (l) { return '<div class="px-4 py-3 text-[13px]"><span class="block text-[11px] uppercase tracking-wide text-gray-400 mb-0.5">' + l[0] + '</span>' + l[1] + '</div>'; }).join('') + '</div>';
    if (!r.paid) {
      html += '<div class="rounded-[18px] border border-apollo-red/30 bg-apollo-red/5 px-4 py-4 text-[13px] text-apollo-navy dark:text-white leading-relaxed"><p class="font-bold mb-1">Primeira mensalidade: ' + money(w.firstPaymentCents) + '</p>'
        + (w.explanation || []).map(function (l) { return '<p>' + esc(l) + '</p>'; }).join('');
      if (p.pix && p.pix.payload) {
        html += '<div class="mt-3 text-center">' + (p.pix.encodedImage ? '<img alt="QR Code do Pix" class="mx-auto w-44 h-44 rounded-xl bg-white p-2" src="data:image/png;base64,' + esc(p.pix.encodedImage) + '">' : '')
          + '<p class="text-[11px] text-gray-500 mt-2 mb-1">Pix copia e cola</p><div class="glass-input rounded-[14px] px-3 py-2 text-[11px] break-all text-left select-all" id="v2PixCode">' + esc(p.pix.payload) + '</div>'
          + '<button type="button" id="v2CopyPix" class="mt-2 w-full h-[48px] rounded-[16px] bg-apollo-navy text-white font-bold">Copiar código Pix</button></div>';
      } else if (/^https:\/\//.test(String(p.invoiceUrl || ''))) {
        html += '<a class="mt-3 flex h-[48px] items-center justify-center rounded-[16px] bg-apollo-navy text-white font-bold" target="_blank" rel="noopener" href="' + esc(p.invoiceUrl) + '">Pagar agora</a>';
      }
      html += '<button type="button" id="v2Check" class="mt-2 w-full h-[44px] rounded-[16px] bg-black/5 dark:bg-white/10 text-apollo-navy dark:text-white font-bold text-[13px]">Já paguei</button><p id="v2CheckMsg" class="text-[12px] text-center text-gray-500 mt-1" aria-live="polite"></p></div>';
    } else {
      html += '<a class="flex h-[54px] items-center justify-center rounded-[18px] bg-gradient-to-r from-[#FF554A] to-[#EE4036] text-white font-bold shadow-lg" href="' + HUDDLE_URL + '">Abrir minha área do atleta</a>'
        + '<p class="text-[12px] text-gray-500 text-center leading-relaxed">Entre com a conta Google <b>' + esc(r.googleEmail || 'cadastrada') + '</b>. Lá você acompanha treinos, avisa ausências e paga as próximas mensalidades. Dica: depois de entrar, instale o app na tela inicial.</p>';
    }
    return html + '</div>';
  }

  function showResult(r) {
    state.result = r;
    var d = document;
    d.getElementById('sectionTitle').textContent = '';
    d.getElementById('sectionDescription').classList.add('hidden');
    d.getElementById('formProgressFill').style.width = '100%';
    d.getElementById('formProgressText').textContent = r.paid ? 'Concluído!' : 'Falta o pagamento';
    d.getElementById('dynamicForm').innerHTML = resultHtml(r);
    ['btnNext', 'btnBack', 'btnCancelForm'].forEach(function (id) { d.getElementById(id).style.display = 'none'; });
    d.getElementById('formScrollArea').scrollTop = 0;
    var copy = d.getElementById('v2CopyPix');
    if (copy) copy.onclick = function () { navigator.clipboard.writeText(r.payment.pix.payload).then(function () { copy.textContent = 'Código copiado!'; }, function () { var el = d.getElementById('v2PixCode'); var rg = d.createRange(); rg.selectNodeContents(el); var s = getSelection(); s.removeAllRanges(); s.addRange(rg); }); };
    var check = d.getElementById('v2Check');
    if (check) { check.onclick = function () { poll(true); }; startPolling(); }
    if (r.paid) { stopPolling(); if (window.launchConfetti) window.launchConfetti(); }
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

  window.MatriculaV2 = { enabled: true, buildPages: buildPages, submit: submit, showResult: showResult, peek: peek, stopPolling: stopPolling,
    _test: { digits: digits, brToIso: brToIso, isoToBr: isoToBr, isMinorBr: isMinorBr, buildPayload: buildPayload, acceptanceText: acceptanceText, money: money, resultHtml: resultHtml, esc: esc } };
})();
