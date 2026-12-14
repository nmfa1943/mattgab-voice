// D-20261214-01 (STAGED, not deployed): immigration status is not tenancy; a call back Leo promised is always a callback flag.
// Switch: LEO_IMMIGRATION_NOT_RESIDENT (default OFF). All transcripts, names and phone numbers in this file are made up.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), Module = require('module');
const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
const KEYS = ['LEO_NO_GUESS_FEATURES', 'LEO_OFFER_CAP', 'LEO_APPLY_TEXT_NOW', 'LEO_APPLY_PRESELECT', 'LEO_HUMAN_EXT1', 'LEO_HUMAN_EXT_WINDSONG', 'LEO_HUMAN_EXT1_PHRASES', 'LEO_HUMAN_EXT1_PHRASES_ES', 'LEO_HUMAN_EXT1_RESIDENT', 'LEO_RESIDENT_ALREADY', 'LEO_NONLEAD_TAG', 'LEO_OFFICE_HOLIDAYS', 'LEO_OPEN_NOW_GUARD', 'LEO_STAFF_NAME_EXT1', 'LEO_TOUR_TOOLS', 'LEO_TWO_TOUR_TIMES', 'LEO_TOUR_API_URL',
  'LEO_TOUR_LINK_EVERY_CALL', 'LEO_PERSON_ASK_URGENT', 'LEO_RESIDENT_CUES', 'LEO_SPECIAL_HOURS', 'LEO_SPECIAL_HOURS_LIST', 'LEO_NAME_CALLBACK_FIRST', 'LEO_CALLBACK_ASK_CAP', 'LEO_BUDGET_FIT', 'LEO_IMMIGRATION_NOT_RESIDENT'];
// Railway production LEO_* values read Dec 14 2026 (names and non-secret values only).
const LIVE = { LEO_TOUR_LINK_EVERY_CALL: 'true', LEO_PERSON_ASK_URGENT: 'true', LEO_RESIDENT_CUES: 'true', LEO_OPEN_NOW_GUARD: 'true', LEO_NO_GUESS_FEATURES: 'true', LEO_OFFER_CAP: 'true', LEO_APPLY_TEXT_NOW: 'true', LEO_HUMAN_EXT1: 'true', LEO_HUMAN_EXT1_PHRASES_ES: 'true', LEO_HUMAN_EXT1_RESIDENT: 'true', LEO_RESIDENT_ALREADY: 'true', LEO_NONLEAD_TAG: 'true', LEO_STAFF_NAME_EXT1: 'true', LEO_TWO_TOUR_TIMES: 'true', LEO_NAME_CALLBACK_FIRST: 'true', LEO_CALLBACK_ASK_CAP: 'true', LEO_BUDGET_FIT: 'true', LEO_OFFICE_HOLIDAYS: '' };
const EXPORTS = 'PROPERTIES, classifyNonLeadCall_, currentResidentCall_, postLeadToDashboard, commitAssistantReply, interceptAfterUserTurn_, buildTurnSystemHints, buildCallSummaryPrompt_, leoPromisedCallback_, stripImmigrationStatus_, noteLeoCallStart_, residentAnswerToLeo_, immigrationNotResidentHint_, prospectStaffWords_, isMaintenanceCall';
function loadHelpers(env) {
  const saved = {};
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, env || {});
  const fakeApp = { register() { return this; }, get() { return this; }, post() { return this; }, listen() {} };
  const stubs = { fastify: () => fakeApp, '@fastify/websocket': () => {}, '@fastify/formbody': () => {},
    '@anthropic-ai/sdk': class { constructor() { this.messages = { create: async () => { throw new Error('stubbed'); }, stream: () => { throw new Error('stubbed'); } }; } },
    twilio: () => ({ messages: { create: async () => ({ sid: 'SMtest' }) } }) };
  const orig = Module._load;
  Module._load = function (r) { return Object.prototype.hasOwnProperty.call(stubs, r) ? stubs[r] : orig.apply(this, arguments); };
  const tmp = path.join(os.tmpdir(), 'mattgab-voice-d20261214-01-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.js');
  fs.writeFileSync(tmp, src + '\nmodule.exports = { ' + EXPORTS.split(',').map(x => x.trim()).map(n => n + ': (typeof ' + n + " !== 'undefined' ? " + n + ' : undefined)').join(', ') + ' };\n');
  const q = [console.log, console.error, console.warn]; console.log = console.error = console.warn = () => {};
  try { return require(tmp); }
  finally { Module._load = orig; [console.log, console.error, console.warn] = q; try { fs.unlinkSync(tmp); } catch (e) {} for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
}
const quiet = (fn) => { const q = [console.log, console.error, console.warn]; console.log = console.error = console.warn = () => {}; try { return fn(); } finally { [console.log, console.error, console.warn] = q; } };
const quietAsync = async (fn) => { const q = [console.log, console.error, console.warn]; console.log = console.error = console.warn = () => {}; try { return await fn(); } finally { [console.log, console.error, console.warn] = q; } };
const U = (c) => ({ role: 'user', content: c }), A = (c) => ({ role: 'assistant', content: c });
const phx = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, h + 7, mi || 0);
const off = loadHelpers(LIVE), on = loadHelpers(Object.assign({}, LIVE, { LEO_IMMIGRATION_NOT_RESIDENT: 'true' }));
// A made-up prospect call (invented caller, no real data): the caller states their immigration status, then leaves a message.
const CMADE = [
  U("Hi, I am calling about an apartment"),
  A("Hello, thanks for calling North Mountain Foothills. How can I help you today?"),
  U("What is the price for a one bedroom?"),
  A("Our one bedrooms start at $1,300 a month with electric, water, sewer and trash included. Would you like to schedule a tour?"),
  U("Maybe later. I am resident permanent and I want to apply."),
  A("Thank you for letting me know. Everyone is welcome to apply. What can I help you with today?"),
  U("Can someone call me about the application?"),
  A("Of course. May I have your first name?"),
  U("Dana."),
  A("Thank you, Dana. I have your message and I will pass it to Viola. She'll call you back at the number you're calling from during office hours. Goodbye.")];
async function replayPost(api, msgs, t) {
  const s = { property: Object.values(api.PROPERTIES).find(p => p.key === 'nmfa'), isSpanish: false, loopGuardNow: t, sent: [], from: '+14805550142', to: '+15206006936', callSid: 'CAtest', conversation: [{ role: 'system', content: 'x' }] };
  if (api.noteLeoCallStart_) quiet(() => api.noteLeoCallStart_(s, t));
  for (let i = 0; i < msgs.length; i++) {
    if (msgs[i].role !== 'user') continue;
    s.conversation.push(msgs[i]); s.replyCommitted = false;
    const r = quiet(() => api.interceptAfterUserTurn_(s, { nowMs: t }));
    if (r && r.intercepted) { if (r.hungUp) break; continue; }
    const nxt = msgs[i + 1] && msgs[i + 1].role === 'assistant' ? msgs[i + 1].content : null;
    if (nxt != null) quiet(() => api.commitAssistantReply(s, nxt, { property: s.property, isSpanish: /[áéíóúñ¿¡]/.test(nxt) }));
  }
  const bodies = []; globalThis.fetch = async (u, i) => { bodies.push(JSON.parse(i.body)); return { ok: true, json: async () => ({ success: true, id: 1 }) }; };
  if (s.loopGuard) s.loopGuard.saveRequested = true; s.leadPosted = false;
  await quietAsync(() => api.postLeadToDashboard(s));
  return bodies[bodies.length - 1] || {};
}
const T_CALL = phx(2026, 12, 9, 15, 20);
test('D-20261214-01 made-up prospect call: switch OFF still tags the caller a current resident (today\'s behavior)', async () => {
  const p = await replayPost(off, CMADE, T_CALL);
  assert.equal(p.status, 'resident');
  assert.match(p.ai_action, /^NON-LEAD FOR VIOLA \(current resident\)/);
});
test('D-20261214-01 made-up prospect call: switch ON makes her a lead with a callback flag', async () => {
  const p = await replayPost(on, CMADE, T_CALL);
  assert.equal(p.status, 'new');
  assert.match(p.ai_action, /^CALLBACK REQUESTED/);
  assert.doesNotMatch(String(p.summary || ''), /NON-LEAD \(current resident\)/);
});
test('D-20261214-01 immigration phrases are not a current resident (EN and ES)', () => {
  for (const l of ['I am resident permanent and', "I'm a permanent resident, I need a two bedroom", 'I have my green card', "I'm a resident of Arizona", 'I am a legal resident', 'Soy residente permanente', 'Tengo mi residencia', 'Soy residente legal de Estados Unidos', 'Tengo tarjeta verde']) {
    assert.equal(!!on.currentResidentCall_([U(l)]), false, l);
  }
});
test('D-20261214-01 real tenancy signals still make a resident', () => {
  for (const l of ["I'm a current resident", "I'm a resident here, my unit number is 204", 'I need to pay my rent', "I'm a permanent resident and I live in unit B 7", 'Soy residente, vivo en el apartamento 12', 'Soy inquilina', "I'm a tenant here", 'I already live there']) {
    assert.equal(!!on.currentResidentCall_([U(l)]), true, l);
  }
  assert.equal(!!on.currentResidentCall_([A('Are you a current resident here, or are you looking to apply?'), U('Yes, I am.')]), true);
  assert.equal(!!on.currentResidentCall_([A('Are you a current resident here, or are you looking to apply?'), U("I'm a permanent resident.")]), false);
});
test('D-20261214-01 promise vs offer', () => {
  for (const l of ["She'll call you back at the number you're calling from during office hours.", "They'll call you back during office hours.", "I'll have Viola call you back.", 'Le devolverán la llamada en horario de oficina.', 'Viola le llamará mañana.']) assert.equal(on.leoPromisedCallback_([A(l)]), true, l);
  for (const l of ['Or I can take a message so the team can call you back. Do you want to leave a message?', 'O puedo tomar un mensaje para que el equipo le devuelva la llamada a este número.', 'Would you like Viola to call you back?', 'If you leave a message, Viola will call you back.', '¿Quiere que Viola le devuelva la llamada?']) assert.equal(on.leoPromisedCallback_([A(l)]), false, l);
});
test('D-20261214-01 resident with a promised call back keeps status, flag goes first', async () => {
  const conv = [U("I'm a current resident in J 25, I need a parking permit."), A("I'll pass that to Viola and the team. They'll call you back during office hours. Is there anything else I can help you with?"), U('No, thank you.'), A('Thank you for calling. Have a good day. Goodbye.')];
  const t = phx(2026, 12, 10, 17, 35);
  const pOff = await replayPost(off, conv, t), pOn = await replayPost(on, conv, t);
  assert.equal(pOff.status, 'resident'); assert.equal(pOn.status, 'resident');
  assert.match(pOff.ai_action, /^NON-LEAD FOR VIOLA/);
  assert.match(pOn.ai_action, /^CALLBACK REQUESTED: NON-LEAD FOR VIOLA \(current resident\)/);
});
test('D-20261214-01 switch OFF: helpers inert, summary prompt and hints unchanged', () => {
  assert.equal(off.leoPromisedCallback_([A("They'll call you back.")]), false);
  assert.equal(off.stripImmigrationStatus_('soy residente permanente'), 'soy residente permanente');
  assert.doesNotMatch(off.buildCallSummaryPrompt_({ from: '+14805550142' }, 'Unknown', 'NMFA', 'CALLER: hola'), /D-20261214-01/);
  assert.match(on.buildCallSummaryPrompt_({ from: '+14805550142' }, 'Unknown', 'NMFA', 'CALLER: hola'), /IMMIGRATION STATUS \(D-20261214-01\)/);
  const conv = [{ role: 'system', content: 'x' }, U('I am resident permanent and I need an apartment')];
  assert.doesNotMatch(off.buildTurnSystemHints(conv, { nowMs: T_CALL }), /D-20261214-01/);
  assert.match(on.buildTurnSystemHints(conv, { nowMs: T_CALL }), /D-20261214-01/);
});

// ---------------------------------------------------------------------------------------------
// Review changes (Code detective, Dec 14 2026). Every phrase below is made up.
// ---------------------------------------------------------------------------------------------
const RQ = 'Are you a current resident here, or are you looking to apply for an apartment?';
test('D-20261214-01 review 1: an immigration-status answer to "are you a current resident" is not a yes (EN and ES)', () => {
  for (const l of ['I am resident permanent.', 'I am a permanent resident.', 'I am a legal resident.', 'I am a resident of Arizona.', 'Sí, tengo residencia', "I'm a permanent resident.", 'Yes, I have a green card.', 'Soy residente permanente.']) {
    assert.equal(!!on.currentResidentCall_([A(RQ), U(l)]), false, 'switch ON: ' + l);
    assert.equal(!!on.residentAnswerToLeo_([A(RQ), U(l)]), false, 'residentAnswerToLeo_ ON: ' + l);
  }
  // switch OFF is today's behavior (they were wrongly counted as residents)
  for (const l of ['I am resident permanent.', 'I am a permanent resident.', 'I am a legal resident.', 'I am a resident of Arizona.', 'Sí, tengo residencia']) assert.equal(!!off.residentAnswerToLeo_([A(RQ), U(l)]), true, 'switch OFF: ' + l);
});
test('D-20261214-01 review 1: with a real tenancy signal the same answer is still a yes', () => {
  for (const l of ['Yes, I live here, permanent resident.', "Yes, I'm in unit B 7 and I'm a permanent resident.", 'Yes, my rent is due, I am a legal resident.', 'Yes, I need a work order, I am a permanent resident.', 'Sí, soy inquilina y tengo residencia permanente.', 'Yes, I am.', 'Yes.', 'Sí.']) {
    assert.equal(!!on.residentAnswerToLeo_([A(RQ), U(l)]), true, l);
  }
});
test('D-20261214-01 review 2: proof-of-address phrases are not immigration status; "mica" only as "mi mica" / "tengo mica"', () => {
  const hint = (l) => on.immigrationNotResidentHint_([{ role: 'system', content: 'x' }, U(l)], {});
  for (const l of ['I need a proof of residency letter', 'I need a proof of residency letter for my son\'s school', 'Is there a residency requirement to apply?', 'What are the residency requirements?', 'Necesito un comprobante de residencia', 'Necesito una constancia de residencia', 'Necesito una carta de residencia para la escuela', 'My name is Mica and I want a tour', 'Hola, soy Mica, busco un apartamento']) {
    assert.equal(hint(l), '', l);
  }
  for (const l of ['I have a green card and I need a two bedroom', 'I am a permanent resident looking for an apartment', 'Tengo mica y busco un apartamento', 'Tengo mi mica, busco un apartamento de dos recámaras', 'Tengo residencia permanente y busco un apartamento']) {
    assert.match(hint(l), /D-20261214-01/, l);
  }
  // proof-of-address phrases are not stripped from a resident's words either
  assert.equal(on.stripImmigrationStatus_('i need a proof of residency letter'), 'i need a proof of residency letter');
  assert.equal(on.stripImmigrationStatus_('necesito una carta de residencia'), 'necesito una carta de residencia');
  assert.equal(on.stripImmigrationStatus_('hola soy mica'), 'hola soy mica');
});
test('D-20261214-01 review 3: promise detector catches these', () => {
  for (const l of ['Sí, le devolverán la llamada.', 'Sí, le devolverán la llamada mañana.', "When Viola gets in, she'll call you back.", "Once she's back in the office, she'll call you back.", "She'll call you back once she's back in the office.", 'Viola will call you back tomorrow.', 'Si, Viola le llamará mañana.', 'Claro, le llamarán en horario de oficina.']) {
    assert.equal(on.leoPromisedCallback_([A(l)]), true, l);
  }
});
test('D-20261214-01 review 3: promise detector ignores these', () => {
  for (const l of ["We'll be in touch.", "Viola will be in touch with you.", 'The office will contact you after you apply.', 'The office will contact you once your application is reviewed.', 'The leasing team will contact you if a unit opens up.', 'If a unit opens up, someone will contact you.', 'After you apply, the office will contact you.', 'Once your application is reviewed, we will contact you.',
    'I will follow up with you by text.', 'No one will call you back unless you leave a message.', 'Nobody will call you back today.', "Viola won't be able to call you back today.", 'Si usted deja un mensaje, le llamarán.', 'Si le gusta, le llamamos mañana.', 'Le llamaremos si hay una unidad disponible.',
    'Would you like Viola to call you back?', 'I can take a message and Viola will call you back.']) {
    assert.equal(on.leoPromisedCallback_([A(l)]), false, l);
  }
  // the caller's own words never count
  assert.equal(on.leoPromisedCallback_([U('Viola will call you back'), U("When Viola gets in, she'll call me back")]), false);
});
test('D-20261214-01 review 4: "Asked for Viola Carmona" becomes "Asked for the leasing team", prospects only', () => {
  assert.equal(on.prospectStaffWords_('Asked for Viola Carmona.', true), 'Asked for the leasing team.');
  assert.equal(on.prospectStaffWords_('Asked for Viola.', true), 'Asked for the leasing team.');
  assert.equal(on.prospectStaffWords_('Wants to speak to Yanelia Hernandez about a 2 bedroom.', true), 'Wants to speak to the leasing team about a 2 bedroom.');
  assert.equal(on.prospectStaffWords_('Left a message for José Díaz.', true), 'Left a message for the leasing team.');
  assert.equal(on.prospectStaffWords_('Asked for Viola Carmona.', false), 'Asked for Viola Carmona.');
  assert.equal(off.prospectStaffWords_('Asked for Viola Carmona.', true), 'Asked for Viola Carmona.');
});
test('D-20261214-01 review 7: the one-turn hint fires only on the turn the caller says it', () => {
  const sys = { role: 'system', content: 'x' };
  const c1 = [sys, U('I am resident permanent and I need an apartment')];
  const c2 = c1.concat([A('Thank you. Which bedroom size do you need?'), U('Two bedrooms. What is the price?')]);
  const c3 = c2.concat([A('Our two bedrooms start at $1,295.'), U('Okay, thank you.')]);
  assert.match(on.buildTurnSystemHints(c1, { nowMs: T_CALL }), /THIS TURN ONLY \(D-20261214-01\)/);
  assert.doesNotMatch(on.buildTurnSystemHints(c2, { nowMs: T_CALL }), /D-20261214-01/);
  assert.doesNotMatch(on.buildTurnSystemHints(c3, { nowMs: T_CALL }), /D-20261214-01/);
  // ...and the resident guard still treats the call as a prospect on every later turn
  assert.equal(!!on.currentResidentCall_(c3), false);
});
test('D-20261214-01 review 7: a maintenance call keeps MAINTENANCE first even when Leo promised a call back', async () => {
  const conv = [U('Hi, my kitchen sink is leaking in unit B 12, I need a work order.'), A("I'm sorry to hear that. May I have your first name?"), U('Pat.'), A('Thank you, Pat. Maintenance will contact you to schedule the repair. Goodbye.')];
  const t = phx(2026, 12, 9, 15, 20);
  const pOff = await replayPost(off, conv, t), pOn = await replayPost(on, conv, t);
  assert.equal(on.leoPromisedCallback_(conv), true);
  assert.match(String(pOn.ai_action), /MAINTENANCE/);
  assert.doesNotMatch(String(pOn.ai_action), /^\s*CALLBACK REQUESTED/);
  assert.equal(pOn.ai_action, pOff.ai_action);
});

// ---------------------------------------------------------------------------------------------
// Second review (Code detective, Dec 14 2026). Every phrase below is made up.
// ---------------------------------------------------------------------------------------------
test('D-20261214-01 review 2nd-1: a bare "the rent" next to immigration words is not a tenancy signal; resident forms of rent are', () => {
  for (const l of ['I am a permanent resident, how much is the rent?', 'Yes, I have a green card, what is the rent?', 'I am a legal resident, I want to know the rent for a 2 bedroom', 'Soy residente permanente, cuanto es la renta?']) {
    assert.equal(!!on.residentAnswerToLeo_([A(RQ), U(l)]), false, l);
    assert.equal(!!on.currentResidentCall_([A(RQ), U(l)]), false, l);
  }
  for (const l of ['Yes, my rent is due, I am a legal resident.', "Yes, I'm a permanent resident and I pay my rent on the portal.", 'Yes, I am paying rent late, legal resident.', 'Yes, the rent is late, I am a permanent resident.', 'Yes, I use the rent portal, permanent resident.', 'Sí, quiero pagar la renta, tengo residencia.']) {
    assert.equal(!!on.residentAnswerToLeo_([A(RQ), U(l)]), true, l);
  }
});
test('D-20261214-01 review 2nd-2: a when / once clause about Leo\'s own team or office still counts as a promise', () => {
  for (const l of ["When she gets in she'll call you back.", "When she gets in, she'll call you back.", "She'll call you back when the office opens.", 'Someone will get back to you once the office opens on Monday.', "They'll call you back when they're available.", 'Ella le llamará cuando regrese a la oficina.', 'Le devolverán la llamada cuando abra la oficina', "She'll call you back as soon as she's in.", "Viola will call you back once she's free."]) {
    assert.equal(on.leoPromisedCallback_([A(l)]), true, l);
  }
});
test('D-20261214-01 review 2nd-2: a clause about the caller or a unit is a condition, not a promise', () => {
  for (const l of ['After you apply, someone will contact you.', "Once a unit opens, we'll call you back.", "When you're ready, call us back.", 'Someone will call you back once your application is reviewed.', 'We will call you back when an apartment becomes available.', 'Le llamaremos cuando usted aplique.', 'Le llamaremos cuando haya una unidad disponible.', 'En cuanto usted envíe la solicitud, le llamarán.']) {
    assert.equal(on.leoPromisedCallback_([A(l)]), false, l);
  }
});
test('D-20261214-01 review 2nd-3: a negation cancels the promise only when it is about the callback itself', () => {
  for (const l of ["I'm not able to transfer you, but Viola will call you back.", "I can't connect you right now, but Viola will call you back.", "Viola isn't in yet, but she'll call you back.", "Viola won't be in until noon, but she will call you back."]) {
    assert.equal(on.leoPromisedCallback_([A(l)]), true, l);
  }
  for (const l of ['No one will call you back unless you leave a message.', 'Nobody will call you back today.', "Viola won't be able to call you back today.", 'She will not call you back today.', "Viola won't call you back."]) {
    assert.equal(on.leoPromisedCallback_([A(l)]), false, l);
  }
});

// ---------------------------------------------------------------------------------------------
// Third review (Code detective, Dec 14 2026). Every phrase below is made up.
// ---------------------------------------------------------------------------------------------
test('D-20261214-01 review 3rd-1: "my rent" / "mi renta" alone is not a tenancy signal; the resident forms are', () => {
  for (const l of ['I am a legal resident, how much would my rent be?', "I'm a permanent resident, what would my rent be for a two bedroom?", 'Soy residente permanente, cuanto seria mi renta?', 'Yes, I have a green card, what is my rent for a 2 bedroom?']) {
    assert.equal(!!on.residentAnswerToLeo_([A(RQ), U(l)]), false, l);
    assert.equal(!!on.currentResidentCall_([A(RQ), U(l)]), false, l);
  }
  for (const l of ['Yes, my rent is due, I am a legal resident.', 'Yes, the rent is overdue, I am a permanent resident.', 'Yes, I paid my rent today, legal resident.', 'Yes, I am paying rent late, legal resident.', 'Yes, I use the rent portal, permanent resident.', 'Sí, necesito pagar mi renta, tengo residencia.', 'Sí, voy a pagar la renta, tengo residencia.']) {
    assert.equal(!!on.residentAnswerToLeo_([A(RQ), U(l)]), true, l);
  }
});
test('D-20261214-01 review 3rd-2: a "you" later in a when / once clause does not make it a condition', () => {
  for (const l of ["She'll call you back when the office opens at the number you're calling from.", "She'll call you back when she gets your message.", "Viola will call you back when she's in the office to help you.", "When she's back, she'll call you back at your number.", 'Ella le llamará cuando regrese a la oficina a su número.']) {
    assert.equal(on.leoPromisedCallback_([A(l)]), true, l);
  }
  // the clause's SUBJECT is the caller or a unit: still a condition
  for (const l of ['When your application is approved, the office will contact you.', "She'll call you back when your unit is ready.", "They'll call you back when you're ready to apply.", 'After you apply, someone will contact you.', 'Once a unit opens, we will call you back.', 'We will call you back when an apartment becomes available.', 'Le llamaremos cuando usted aplique.', 'Le llamaremos cuando haya una unidad disponible.', 'Le llamaremos cuando se abra una unidad.']) {
    assert.equal(on.leoPromisedCallback_([A(l)]), false, l);
  }
});
test('D-20261214-01 review 3rd-3: Spanish negations are not promises', () => {
  for (const l of ['Nadie le va a llamar hoy.', 'No le van a llamar hoy.', 'Nunca le llamarán.', 'No le llamarán hoy.', 'Jamás le devolverán la llamada.', 'Nadie le llamará mañana.']) {
    assert.equal(on.leoPromisedCallback_([A(l)]), false, l);
  }
  for (const l of ['Sí, le devolverán la llamada.', 'Viola le llamará mañana.', 'Ella le llamará cuando regrese a la oficina.', 'Hoy no hay nadie, pero Viola le llamará mañana.']) {
    assert.equal(on.leoPromisedCallback_([A(l)]), true, l);
  }
});
test('D-20261214-01 review 3rd-4: a negation applies only to the part of the sentence that holds the promise', () => {
  for (const l of ['Nobody will be in until Monday, but Viola will call you back.', 'Nobody is in the office right now, but Viola will call you back.', 'No one is available right now, so Viola will call you back.', "I won't be able to transfer you, but Viola will call you back.", 'Hoy no hay nadie, pero Viola le llamará mañana.']) {
    assert.equal(on.leoPromisedCallback_([A(l)]), true, l);
  }
  for (const l of ['Nobody will call you back tonight, but you can leave a message.', "Viola won't call you back today, but she will be in tomorrow.", 'No one will call you back unless you leave a message.']) {
    assert.equal(on.leoPromisedCallback_([A(l)]), false, l);
  }
});
