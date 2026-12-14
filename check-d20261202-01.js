// D-20261214-05: this file checks the by-appointment NMF Saturday wording (the Nov 12 hours), which is still the LEO_NMF_SATURDAY_HOURS=appt mode.
process.env.LEO_NMF_SATURDAY_HOURS = 'appt';
// D-20261202-01 (STAGED, not deployed): ext 1 phrase fix. A: more "reach the office" wording and "office number" asks get the extension line.
// B (optional): resident handler hint gives the extension line while the office is open.
// Loads the real server.js with stubbed Fastify, Anthropic and Twilio. No listen, no network. Fictional callers, 555 numbers only.
// Shape follows lead 200173 (resident, "Connect me to the office.", Dec 1 4:50 PM Phoenix).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
globalThis.fetch = async () => ({ ok: true, json: async () => ({ success: true }) });
const KEYS = ['LEO_NO_GUESS_FEATURES', 'LEO_OFFER_CAP', 'LEO_APPLY_TEXT_NOW', 'LEO_APPLY_PRESELECT', 'LEO_HUMAN_EXT1', 'LEO_HUMAN_EXT_WINDSONG', 'LEO_HUMAN_EXT1_PHRASES', 'LEO_HUMAN_EXT1_RESIDENT', 'LEO_RESIDENT_ALREADY', 'LEO_NONLEAD_TAG', 'LEO_VENDOR_STATUS', 'LEO_OFFICE_HOLIDAYS'];
const ALL_ON = { LEO_NO_GUESS_FEATURES: 'true', LEO_OFFER_CAP: 'true', LEO_APPLY_TEXT_NOW: 'true', LEO_HUMAN_EXT1: 'true', LEO_NONLEAD_TAG: 'true' };
function loadHelpers(env, source) {
  const saved = {};
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  for (const k of Object.keys(env || {})) process.env[k] = env[k];
  const fakeApp = { register() { return this; }, get() { return this; }, post() { return this; }, listen() {} };
  const stubs = {
    fastify: function Fastify() { return fakeApp; },
    '@fastify/websocket': function () {},
    '@fastify/formbody': function () {},
    '@anthropic-ai/sdk': class Anthropic { constructor() { this.messages = { create: async () => { throw new Error('stubbed'); }, stream: () => { throw new Error('stubbed'); } }; } },
    twilio: function () { return { messages: { create: async () => ({ sid: 'SMtest' }) } }; },
  };
  const orig = Module._load;
  Module._load = function (request) {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
    return orig.apply(this, arguments);
  };
  const tmp = path.join(os.tmpdir(), 'mattgab-voice-d20261202-01-test-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.js');
  fs.writeFileSync(tmp, (source || src) + `
module.exports = { officeRequestIntent_, officeTurnHints_, nonLeadHint_, buildTurnSystemHints, buildSystemPrompt, PROPERTIES, DEFAULT_CONTENT,
  officeHandoffLine_, officeSecondAskLine_, runLoopGuardTurn_, loopGuardKeywordIntent_, officeStatusNow_, currentResidentCall_ };
`);
  try { delete require.cache[tmp]; return require(tmp); }
  finally {
    Module._load = orig; try { fs.unlinkSync(tmp); } catch (e) {}
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
// Baseline = the live code before this change (7fadb5f, D-20261201-02). Used only for the parity tests.
let baseSrc = null;
try { baseSrc = require('child_process').execSync('git show 7fadb5f:server.js', { cwd: __dirname, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8'); } catch (e) { baseSrc = null; }
const q = console.log, qe = console.error, qw = console.warn;
console.log = () => {}; console.error = () => {}; console.warn = () => {};
const on = loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '' }, ALL_ON));                                                     // D on, A on (default), B off
const onB = loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '', LEO_HUMAN_EXT1_RESIDENT: 'true' }, ALL_ON));                      // A and B (C off)
const onC = loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '', LEO_RESIDENT_ALREADY: 'true' }, ALL_ON));                      // A and C (B off)
const onBC = loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '', LEO_HUMAN_EXT1_RESIDENT: 'true', LEO_RESIDENT_ALREADY: 'true' }, ALL_ON));
const offA = loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '', LEO_HUMAN_EXT1_PHRASES: 'false' }, ALL_ON));                     // D on, A off
const dOff = loadHelpers({ LEO_OFFICE_HOLIDAYS: '', LEO_HUMAN_EXT1_RESIDENT: 'true' });                                          // D off (B variable set but D off)
const base = baseSrc ? loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '' }, ALL_ON), baseSrc) : null;                          // live code before this change, D on
const ws1 = loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '', LEO_HUMAN_EXT_WINDSONG: 'one' }, ALL_ON));
console.log = q; console.error = qe; console.warn = qw;

const prop = (api, key) => Object.values(api.PROPERTIES).find(p => p.key === key);
const U = (c) => ({ role: 'user', content: c });
const A = (c) => ({ role: 'assistant', content: c });
const SYS = { role: 'system', content: 'x' };
const OPEN = Date.UTC(2026, 11, 1, 17, 0);       // Tue Dec 1 2026, 10:00 AM Phoenix
const CALL_200173 = Date.UTC(2026, 11, 1, 23, 50); // Tue Dec 1 2026, 4:50 PM Phoenix (the failing call)
const APPT = Date.UTC(2026, 11, 2, 0, 30);       // Tue Dec 1 2026, 5:30 PM Phoenix (appointment hour, not open)
const CLOSED_NIGHT = Date.UTC(2026, 11, 2, 3, 0); // Tue Dec 1 2026, 8:00 PM Phoenix
const SUNDAY = Date.UTC(2026, 11, 6, 17, 0);     // Sun Dec 6 2026, 10:00 AM Phoenix
const SAT_WS = Date.UTC(2026, 11, 5, 18, 0);     // Sat Dec 5 2026, 11:00 AM Phoenix (WindSong open, NMF closed)
const OPEN_RE = /Right now the office is open/;
const EXT1 = /two nine two eight, extension one\./;
const EXT2 = /two nine two eight, extension two\./;

const PERSON_EN = [
  'Connect me to the office.', 'Connect me to the office please', 'connect me with the leasing office', 'Can you connect me to the front desk?',
  'Transfer me to the office.', 'Transfer me to the leasing office please', 'Put me through to the office', 'Can you put me through to the front desk',
  'Patch me through to the office', 'Forward me to the office', 'Route me to the office',
  'Get me the office', 'Get me the front desk please', 'I need the office', 'I need the office please', 'I want the leasing office',
  'Can I speak to the front desk?', 'I want to talk to the front desk', 'Let me speak with the receptionist', 'I need to talk to the office staff',
  'Connect me to the office so I can pay rent.',
];
const PERSON_ES = [
  'Comuníqueme con la oficina.', 'comuniqueme con la oficina por favor', 'Páseme a la oficina.', 'paseme a la oficina', 'Pásame a la oficina',
  'Me puede comunicar con la oficina', 'Quiero que me pase a la oficina', 'Transfiérame a la oficina', 'Póngame con la oficina', 'Necesito la oficina',
  'Comuníqueme con recepción',
];
const NUMBER_EN = [
  "What's the office number?", 'What is the office number', 'Can I get the office number?', 'Can I please have the office phone number', 'Could I get the leasing office number',
  'Give me the office number', 'Can you give me the office phone number?', 'I need the office number', 'Do you have the office number?', 'what is the main office number',
  'What is the phone number for the office?', 'What number do I call to reach the office?', 'How can I reach the office?', 'How do I contact the leasing office',
  'phone number for the front desk', 'Tell me the office number please',
];
const NUMBER_ES = [
  '¿Cuál es el número de la oficina?', 'Me puede dar el número de la oficina', 'número de teléfono de la oficina', 'Deme el teléfono de la oficina', 'cual es el telefono de la oficina',
];
// Should NOT start a person handoff or ext line.
const NEGATIVES = [
  "I'm in the office now", "I'm at the office right now", 'office hours?', 'What are your office hours?', 'What are the office hours', 'Is the office open?', 'Is the leasing office open right now',
  'I need the office hours', 'I want the office hours please', 'What is the address of the office?', 'Where is the office?', 'Can I come by the office?', 'I will stop by the office tomorrow',
  'What time does the office close?', 'Phone number for the office hours', 'Get me the office address', 'Connect me to the office hours', 'I work in an office downtown',
  'How much is the two bedroom?', 'Do you have an office in the apartment?', 'What number is the unit?', 'Yeah I am already a resident and how do I pay rent?',
  '¿Cuáles son las horas de la oficina?', '¿Dónde está la oficina?', 'Estoy en la oficina', 'Necesito la oficina de correos', 'número de bedrooms', 'I need a two bedroom',
  'What is the apartment number?', 'I need the number of bedrooms', 'I want the leasing office hours',
];
const intent = (api, t, o) => api.officeRequestIntent_(t, Object.assign({ nowMs: OPEN, property: prop(api, 'nmfa') }, o || {}));

// ---------------- A: phrases ----------------
for (const p of PERSON_EN) test('A EN person ask matches (open): ' + p, () => { const r = intent(on, p); assert.ok(r && r.intent === 'office', p); assert.equal(r.spanish, false); });
for (const p of PERSON_ES) test('A ES person ask matches (open, accent-insensitive): ' + p, () => { const r = intent(on, p); assert.ok(r && r.intent === 'office', p); assert.equal(r.spanish, true); });
for (const p of NUMBER_EN) test('A EN office-number ask matches while open: ' + p, () => { const r = intent(on, p); assert.ok(r && r.intent === 'office', p); });
for (const p of NUMBER_ES) test('A ES office-number ask matches while open: ' + p, () => { const r = intent(on, p); assert.ok(r && r.intent === 'office' && r.spanish === true, p); });
for (const p of NEGATIVES) test('A negative, no handoff: ' + p, () => { assert.equal(intent(on, p), null, p); });

test('A: person phrases still match after hours (message-first handoff, no extension), like the older person asks', () => {
  for (const t of [CLOSED_NIGHT, SUNDAY, APPT]) assert.ok(intent(on, 'Connect me to the office.', { nowMs: t }));
});
test('A: office-number asks do NOT match when the office is closed, in the appointment hour, or on a Sunday (after-hours behavior unchanged)', () => {
  for (const t of [CLOSED_NIGHT, SUNDAY, APPT]) {
    for (const p of ["What's the office number?", 'Can I get the office number?', '¿Cuál es el número de la oficina?']) assert.equal(intent(on, p, { nowMs: t }), null, p + ' @' + t);
  }
});
test('A: older phrases keep working exactly as before', () => {
  for (const p of ['Can I talk to a human?', 'I want to speak to a person.', 'I need to talk to someone', 'Let me speak to somebody', 'Can I speak to the office', 'transfer me to a manager', 'representative', 'Necesito hablar con una persona', 'Hablar con un gerente']) {
    assert.ok(intent(on, p), p);
    assert.ok(intent(on, p, { nowMs: SUNDAY }), p + ' (Sunday)');
  }
});
test('A: with LEO_HUMAN_EXT1 off, nothing new matches (same answer as the live code before this change, every phrase)', () => {
  for (const p of PERSON_EN.concat(PERSON_ES, NUMBER_EN, NUMBER_ES, NEGATIVES, ['Can I talk to a human?', 'I need to talk to someone'])) {
    const r = intent(dOff, p);
    if (base) assert.deepEqual(r, base.officeRequestIntent_(p, { nowMs: OPEN, property: prop(base, 'nmfa') }), p);
  }
});
test('A: with LEO_HUMAN_EXT1 on, every older phrase gives the same answer as the live code (new code only adds matches)', () => {
  assert.ok(base, 'baseline 7fadb5f must be readable from git');
  for (const p of PERSON_EN.concat(PERSON_ES, NUMBER_EN, NUMBER_ES, NEGATIVES)) {
    const was = base.officeRequestIntent_(p, { nowMs: OPEN, property: prop(base, 'nmfa') });
    if (was) assert.deepEqual(intent(on, p), was, p);
  }
});
test('A: LEO_HUMAN_EXT1_PHRASES=false turns off only the new phrases; D itself still works', () => {
  assert.equal(intent(offA, 'Connect me to the office.'), null);
  assert.equal(intent(offA, "What's the office number?"), null);
  assert.ok(intent(offA, 'Can I talk to a human?'));
  assert.match(offA.officeHandoffLine_({ property: prop(offA, 'nmfa'), conversation: [] }, false, OPEN), EXT1);
});

// ---------------- A: replies (NMFA ext 1, WindSong ext 2) ----------------
test('A reply NMFA: 200173 shape at 4:50 PM Tuesday, "Connect me to the office." gets the office-open line with extension one (hint path)', () => {
  const conv = [SYS, U('Yeah. I\'m already a resident. And how do I pay rent?'),
    A('Thank you for letting me know. For payment questions as a current resident, I can connect you with our office or take a message for Viola, who handles resident accounts. What\'s your first name, and what would you like me to tell Viola?'),
    U('Connect me to the office.')];
  const h = on.buildTurnSystemHints(conv, { property: prop(on, 'nmfa'), nowMs: CALL_200173 });
  assert.match(h, /THIS TURN ONLY: the caller asked for a manager or a person/);
  assert.match(h, OPEN_RE);
  assert.match(h, /six oh two, nine nine seven, two nine two eight, extension one\./);
  assert.doesNotMatch(h, /extension two/);
});
test('A reply NMFA: scripted loop-guard path gives the extension one line for "Connect me to the office." (200173 shape)', () => {
  const s = { property: prop(on, 'nmfa'), isSpanish: false, loopGuardNow: CALL_200173, from: '+15555550123', to: '+15206006936',
    conversation: [SYS, U('Yeah. I\'m already a resident. And how do I pay rent?'), A('For payment questions as a current resident, I can take a message for Viola. What\'s your first name, and what would you like me to tell Viola?'), U('Connect me to the office.')] };
  const r = on.runLoopGuardTurn_(s, CALL_200173);
  assert.equal(r.intercepted, 'loop_guard_keyword_office');
  assert.match(r.spoken, OPEN_RE);
  assert.match(r.spoken, EXT1);
});
test('A reply NMFA: "What is the office number" while open gets extension one; second ask gives it again', () => {
  const s = { property: prop(on, 'nmfa'), isSpanish: false, loopGuardNow: OPEN, conversation: [SYS, U("What's the office number?")] };
  const r = on.runLoopGuardTurn_(s, OPEN);
  assert.equal(r.intercepted, 'loop_guard_keyword_office');
  assert.match(r.spoken, EXT1);
  const h = on.buildTurnSystemHints([SYS, U('Can I get the office number?'), A(r.spoken), U('Can I get the office number?')], { property: prop(on, 'nmfa'), nowMs: OPEN });
  assert.match(h, /asked for a person AGAIN and the office is open/);
  assert.match(h, /extension one/);
});
test('A reply WindSong: ext 2 for person phrases and office-number asks (code: PROPERTIES.windsong.phone is "602-997-2928 extension 2")', () => {
  assert.match(prop(on, 'windsong').phone, /602-997-2928 extension 2$/);
  const w = { property: prop(on, 'windsong'), isSpanish: false, loopGuardNow: OPEN, conversation: [SYS, U('Connect me to the office.')] };
  const r = on.runLoopGuardTurn_(w, OPEN);
  assert.match(r.spoken, EXT2);
  const w2 = { property: prop(on, 'windsong'), isSpanish: false, loopGuardNow: OPEN, conversation: [SYS, U('What is the office number?')] };
  assert.match(on.runLoopGuardTurn_(w2, OPEN).spoken, EXT2);
  const h = on.buildTurnSystemHints([SYS, U('Can I get the office number?')], { property: prop(on, 'windsong'), nowMs: OPEN });
  assert.match(h, /extension two\./);
  assert.doesNotMatch(h, /extension one/);
});
test('A reply WindSong: Saturday 11 AM (WindSong open, NMFA closed): number ask gets ext 2 on WindSong and is not matched on NMFA', () => {
  assert.ok(intent(on, 'Can I get the office number?', { nowMs: SAT_WS, property: prop(on, 'windsong') }));
  assert.equal(intent(on, 'Can I get the office number?', { nowMs: SAT_WS, property: prop(on, 'nmfa') }), null);
});
test('A reply: LEO_HUMAN_EXT_WINDSONG=one still puts WindSong on extension one', () => {
  const w = { property: prop(ws1, 'windsong'), isSpanish: false, loopGuardNow: OPEN, conversation: [SYS, U('Connect me to the office.')] };
  assert.match(ws1.runLoopGuardTurn_(w, OPEN).spoken, EXT1);
});
test('A reply ES: formal Spanish, extensión uno (NMFA) and extensión dos (WindSong)', () => {
  const s = { property: prop(on, 'nmfa'), isSpanish: true, loopGuardNow: OPEN, conversation: [SYS, U('Comuníqueme con la oficina.')] };
  const r = on.runLoopGuardTurn_(s, OPEN);
  assert.match(r.spoken, /En este momento la oficina está abierta/);
  assert.match(r.spoken, /dos nueve dos ocho, extensión uno\./);
  assert.doesNotMatch(r.spoken, /\b(tú|puedes|quieres)\b/);
  const w = { property: prop(on, 'windsong'), isSpanish: true, loopGuardNow: OPEN, conversation: [SYS, U('¿Cuál es el número de la oficina?')] };
  assert.match(on.runLoopGuardTurn_(w, OPEN).spoken, /extensión dos\./);
});
test('A reply: after hours the new person phrase gets the message-first line with no extension; the office-number ask is not intercepted', () => {
  const s = { property: prop(on, 'nmfa'), isSpanish: false, loopGuardNow: CLOSED_NIGHT, conversation: [SYS, U('Connect me to the office.')] };
  const r = on.runLoopGuardTurn_(s, CLOSED_NIGHT);
  assert.doesNotMatch(r.spoken, /extension/);
  assert.match(r.spoken, /closed/i);
  const h = on.buildTurnSystemHints([SYS, U("What's the office number?")], { property: prop(on, 'nmfa'), nowMs: CLOSED_NIGHT });
  assert.doesNotMatch(h, /the caller asked for a manager or a person/);
  assert.doesNotMatch(h, /extension one/);
});
test('A reply: office-number ask after hours leaves the loop guard alone (no keyword intercept)', () => {
  const s = { property: prop(on, 'nmfa'), isSpanish: false, loopGuardNow: SUNDAY, conversation: [SYS, U("What's the office number?")] };
  assert.equal(on.loopGuardKeywordIntent_("What's the office number?", { property: prop(on, 'nmfa'), nowMs: SUNDAY }), null);
});
test('A: "office hours" and "is the office open" questions are unchanged by this fix (hours and open-now hints only)', () => {
  const h = on.buildTurnSystemHints([SYS, U('What are your office hours?')], { property: prop(on, 'nmfa'), nowMs: OPEN });
  assert.doesNotMatch(h, /the caller asked for a manager or a person/);
  const h2 = on.buildTurnSystemHints([SYS, U('Is the office open?')], { property: prop(on, 'nmfa'), nowMs: OPEN });
  assert.match(h2, /the caller asked whether the office is open/);
});
test('A: the model prompt lists the new wording only while LEO_HUMAN_EXT1 is on', () => {
  assert.match(on.buildSystemPrompt(prop(on, 'nmfa'), on.DEFAULT_CONTENT), /connect or transfer me to the office, the front desk, or asking for the office number/);
  assert.doesNotMatch(dOff.buildSystemPrompt(prop(dOff, 'nmfa'), dOff.DEFAULT_CONTENT), /connect or transfer me to the office/);
  assert.doesNotMatch(offA.buildSystemPrompt(prop(offA, 'nmfa'), offA.DEFAULT_CONTENT), /connect or transfer me to the office/);
});

// ---------------- B: resident handler ----------------
const resident = [SYS, U('I live here at North Mountain. How do I pay rent?'), A('I can take a message for Viola. What\'s your first name?'), U('Robert')];
const already = [SYS, U('Yeah. What are the options of paying rate?'), A('Our one bedroom is one thousand, three hundred dollars a month.'), U('How do I pay rent?'), A('You would set up payment with our leasing team when you move in. Are you interested in touring one of our units?'), U("Yeah. I'm already a resident. And how do I pay rent?")];
test('B off (default): resident hint is unchanged, no D-20261202-01 text', () => {
  const h = on.nonLeadHint_(resident, { property: prop(on, 'nmfa'), nowMs: OPEN });
  assert.match(h, /NOT a leasing prospect/);
  assert.doesNotMatch(h, /D-20261202-01/);
});
test('B on, office open: resident hint tells Leo to give the extension first (NMFA ext one)', () => {
  const h = onB.nonLeadHint_(resident, { property: prop(onB, 'nmfa'), nowMs: CALL_200173 });
  assert.match(h, /D-20261202-01 B/);
  assert.match(h, /Right now the office is open, until five P M\. You can reach a person on our team at six oh two, nine nine seven, two nine two eight, extension one\./);
  assert.match(h, /FIRST, before taking any message/);
});
test('B on, WindSong resident: extension two', () => {
  const h = onB.nonLeadHint_(resident, { property: prop(onB, 'windsong'), nowMs: OPEN });
  assert.match(h, /extension two\./);
  assert.doesNotMatch(h, /extension one/);
});
test('B on, Spanish: formal Spanish line, extensión uno', () => {
  const h = onB.nonLeadHint_(resident, { property: prop(onB, 'nmfa'), nowMs: OPEN, isSpanish: true });
  assert.match(h, /dos nueve dos ocho, extensión uno\./);
});
test('B on, office closed or appointment hour: nothing added', () => {
  for (const t of [CLOSED_NIGHT, SUNDAY, APPT]) assert.doesNotMatch(onB.nonLeadHint_(resident, { property: prop(onB, 'nmfa'), nowMs: t }), /D-20261202-01/);
});
test('B needs LEO_HUMAN_EXT1: variable set but D off adds nothing', () => {
  assert.doesNotMatch(dOff.nonLeadHint_(resident, { property: prop(dOff, 'nmfa'), nowMs: OPEN }), /D-20261202-01/);
});
test('B on: non-resident prospect gets no resident hint', () => {
  const pros = [SYS, U('How much is the one bedroom?')];
  assert.equal(onB.nonLeadHint_(pros, { property: prop(onB, 'nmfa'), nowMs: OPEN }), '');
});

// ---------------- C: "I'm already a resident" (200173 shape) ----------------
test('C off (default): "I\'m already a resident" is not detected as a resident (live behavior, the 200173 gap)', () => {
  assert.equal(on.currentResidentCall_(already), false);
  assert.equal(base.currentResidentCall_(already), false);
  assert.equal(on.nonLeadHint_(already, { property: prop(on, 'nmfa'), nowMs: CALL_200173 }), '');
});
test('C on: "I\'m already a resident" is detected; resident hint applies and B adds the extension line', () => {
  assert.equal(onC.currentResidentCall_(already), true);
  const h = onC.nonLeadHint_(already, { property: prop(onC, 'nmfa'), nowMs: CALL_200173 });
  assert.match(h, /NOT a leasing prospect/);
  assert.doesNotMatch(h, /D-20261202-01 B/);
  const hb = onBC.nonLeadHint_(already, { property: prop(onBC, 'nmfa'), nowMs: CALL_200173 });
  assert.match(hb, /D-20261202-01 B/);
  assert.match(hb, /extension one\./);
});
test('C on: only the "already/currently/actually/still" wording is added; prospects and other wording are unchanged', () => {
  const t = (txt) => [SYS, U(txt)];
  for (const txt of ["I'm already a resident", 'I am currently a tenant', "We're still residents", 'im actually a resident here']) assert.equal(onC.currentResidentCall_(t(txt)), true, txt);
  for (const txt of ['I am a looking for an apartment', 'I am already looking for a place', 'I am still looking for a two bedroom', 'How much is the one bedroom', 'Im already approved']) assert.equal(onC.currentResidentCall_(t(txt)), false, txt);
});
test('C off or on: older resident wording is detected the same way', () => {
  for (const txt of ['I live here at North Mountain', "I'm a current resident", 'I am a resident here', 'soy residente']) {
    assert.equal(on.currentResidentCall_([SYS, U(txt)]), base.currentResidentCall_([SYS, U(txt)]), txt);
    assert.equal(onC.currentResidentCall_([SYS, U(txt)]), base.currentResidentCall_([SYS, U(txt)]), txt);
  }
});
