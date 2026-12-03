// Agendamento de menor só é gravado ligado a um responsável legal maior de idade:
// nome completo do atleta, nome completo do responsável, WhatsApp do responsável e relação.
// Quem conversa pode ser o próprio responsável (o WhatsApp do chat é o dele) ou o atleta
// (o WhatsApp do responsável é obrigatório e diferente do número do chat).
// A mesma regra é garantida no banco (migração 042 do Huddle).
var BOOKING_LAST_RESULT = null;
var BOOKING_CONTACT_PHONE = null;
var BOOKING_TEAM_CACHE = {};
function consentName_(value) { return String(value||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/\s+/g,' ').trim(); }
function consentPhone_(value) { var d=String(value||'').replace(/\D/g,''); if(d.length>11 && d.indexOf('55')===0) d=d.slice(2); return d; }
function bookingTeamIsMinor_(team) {
  var category=String(team.category||'');
  if (/^adulto/i.test(category)) return false;
  if (team.age_min !== null && team.age_min !== undefined && team.age_min !== '' && Number.isFinite(Number(team.age_min))) return Number(team.age_min)<18;
  if (/sub|escolinha|base|infantil|juvenil/i.test(category)) return true;
  throw new Error('A faixa etária desta equipe precisa ser conferida pelo atendimento.');
}
function buscarEquipeAgendamento_(name) {
  var id=buscarTeamId(name); if(!id) throw new Error('Não consegui identificar a turma "'+(name||'')+'". Pode me dizer o nome dela exatamente como aparece na lista de turmas?');
  if(BOOKING_TEAM_CACHE[id]) return BOOKING_TEAM_CACHE[id];
  var response=UrlFetchApp.fetch(SUPABASE_URL+'/rest/v1/teams?id=eq.'+encodeURIComponent(id)+'&select=id,name,category,age_min,age_max,competitive,gender',{
    method:'get',headers:{apikey:SUPABASE_KEY,Authorization:'Bearer '+SUPABASE_KEY},muteHttpExceptions:true,deadline:FETCH_DEADLINE});
  if(response.getResponseCode()>=300) throw new Error('Não foi possível conferir a faixa etária da equipe.');
  var rows=JSON.parse(response.getContentText()||'[]');if(!rows.length) throw new Error('Equipe não identificada.');
  BOOKING_TEAM_CACHE[id]=rows[0];return rows[0];
}
// contactName/contactPhone: quem está conversando. data: campos da tag [BOOKING].
// A turma precisa servir para o atleta: idade dentro da faixa e sexo compatível. O modelo às vezes oferece turma fora
// da faixa (16 anos na "9 a 14"); a tag traz "idade" e "sexo" e o servidor confere antes de gravar.
function bookingCheckProfile_(team, data) {
  var idade=parseInt(String(data && data.idade!=null ? data.idade : '').replace(/\D/g,''),10);
  var nome=team.name||'essa turma';
  if(isFinite(idade) && idade>0) {
    var min=team.age_min!=null && team.age_min!=='' ? Number(team.age_min) : null, max=team.age_max!=null && team.age_max!=='' ? Number(team.age_max) : null;
    if((min!=null && idade<min) || (max!=null && idade>max))
      throw new Error('A turma "'+nome+'" é para '+(min!=null&&max!=null?min+' a '+max+' anos':min!=null?min+' anos ou mais':'até '+max+' anos')+', e o atleta tem '+idade+'. Vamos escolher uma turma da idade dele(a)?');
  }
  var sexo=consentName_(data && data.sexo).charAt(0), g=String(team.gender||'').toUpperCase();
  if((sexo==='f' && g==='M') || (sexo==='m' && g==='F'))
    throw new Error('A turma "'+nome+'" é '+(g==='F'?'feminina':'masculina')+'. Vamos escolher uma turma adequada para o atleta?');
}
function bookingSameFirstName_(a,b){ var x=consentName_(a).split(' ')[0], y=consentName_(b).split(' ')[0]; return !!x && x===y; }

function bookingForTeam_(team, contactName, data, contactPhone) {
  bookingCheckProfile_(team, data||{});
  var minor=bookingTeamIsMinor_(team);
  if(!minor) {
    var self=String(contactName||'').trim();
    if(self.split(/\s+/).length<2) throw new Error('Para concluir, preciso do seu nome completo (nome e sobrenome).');
    return {name:self,minor_name:null,status:'CONFIRMED',
      booking_consent:{version:'2026-10-31',subjectType:'SELF',state:'NOT_REQUIRED',source:'chatbot'}};
  }
  var byGuardian=String(data.quem_agenda||'').toUpperCase()!=='ATLETA';
  var athlete=String(data.nome_menor||'').trim();
  // Caso real (…0011): a própria atleta de 15 anos conversou e o modelo mandou quem_agenda RESPONSAVEL; o registro
  // saiu "declarado pela mãe" com o WhatsApp da menina. Quem conversa NÃO é o responsável quando o nome da tela inicial
  // é o do atleta, ou quando o responsável informado é outra pessoa.
  if(byGuardian && ((athlete && consentName_(contactName)===consentName_(athlete)) ||
     (String(data.nome_responsavel||'').trim() && !bookingSameFirstName_(data.nome_responsavel, contactName)))) byGuardian=false;
  var guardian=String(data.nome_responsavel||'').trim() || (byGuardian?String(contactName||'').trim():'');
  // Quem conversa é o responsável: o WhatsApp dele é sempre o desta conversa (o modelo pode inventar outro número).
  var phone=byGuardian ? consentPhone_(contactPhone) : consentPhone_(data.whatsapp_responsavel);
  var rel=/legal/i.test(String(data.relacao||''))?'LEGAL_GUARDIAN':(/pai|m[aã]e|parent/i.test(String(data.relacao||''))?'PARENT':'');
  if(athlete.split(/\s+/).length<2) throw new Error('Para turmas de menores, preciso do nome completo (nome e sobrenome) do atleta.');
  if(guardian.split(/\s+/).length<2 || consentName_(guardian)===consentName_(athlete)) throw new Error('Preciso do nome completo do pai, mãe ou responsável legal (maior de idade), diferente do nome do atleta.');
  if(!/^\d{10,11}$/.test(phone)) throw new Error('Preciso do WhatsApp do pai, mãe ou responsável legal, com DDD.');
  if(!byGuardian && phone===consentPhone_(contactPhone)) throw new Error('O WhatsApp do responsável precisa ser diferente deste número. Pode me passar o WhatsApp do seu pai, mãe ou responsável legal?');
  if(!rel) throw new Error('O responsável é pai/mãe ou responsável legal do atleta?');
  return {name:guardian,minor_name:athlete,status:'CONFIRMED',guardian_phone:phone,
    booking_consent:{version:'2026-10-31',subjectType:'MINOR',state:'DECLARED',guardianName:guardian,guardianPhone:phone,
      guardianRelationship:rel,declaredBy:byGuardian?'GUARDIAN':'MINOR',source:'chatbot'}};
}

// ---- Posição aberta (equipes competitivas) -------------------------------------------------
// Equipe competitiva (adulto competitivo e categorias de base) só recebe agendamento para uma posição que o técnico abriu.
// A pessoa é avaliada somente para essa posição. A mesma regra é garantida no banco (migração 060 do Huddle).
var BOOKING_POSITIONS = ['Levantador', 'Oposto', 'Líbero', 'Central', 'Ponteiro'];
function bookingPositionName_(value) {
  var key = consentName_(value).replace(/[^a-z]/g, '');
  var map = { levantador: 'Levantador', levantadora: 'Levantador', oposto: 'Oposto', oposta: 'Oposto', libero: 'Líbero',
    central: 'Central', ponteiro: 'Ponteiro', ponteira: 'Ponteiro' };
  return map[key] || null;
}
// Devolve a posição a gravar (ou null se a equipe não é competitiva). `open` = nomes das posições abertas agora.
function bookingPositionForTeam_(team, open, requested) {
  if (!team || team.competitive !== true) return null;
  open = (open || []).filter(function (p) { return BOOKING_POSITIONS.indexOf(p) >= 0; });
  if (!open.length) throw new Error('No momento a equipe ' + team.name + ' não tem posição aberta para avaliação, então ainda não dá para agendar. O técnico abre as posições conforme a necessidade da equipe; volte em breve.');
  var wanted = bookingPositionName_(requested);
  if (!wanted) throw new Error('A equipe ' + team.name + ' é competitiva e avalia por posição. As posições abertas agora são: ' + open.join(', ') + '. Para qual delas você quer ser avaliado(a)?');
  if (open.indexOf(wanted) < 0) throw new Error('A posição ' + wanted + ' não está aberta na equipe ' + team.name + ' no momento. As abertas são: ' + open.join(', ') + '. Qual delas você escolhe?');
  return wanted;
}
