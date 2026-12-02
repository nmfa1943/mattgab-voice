// D-20261202-03 (STAGED, not deployed): extra Spanish office-request phrases for ext 1 (NMFA) / ext 2 (WindSong).
// Off unless LEO_HUMAN_EXT1_PHRASES_ES is exactly true (and LEO_HUMAN_EXT1 is true).
// Loads the real server.js with stubbed Fastify, Anthropic and Twilio. No listen, no network. Fictional callers, 555 numbers only.
// Shape follows lead 200164 ("Hablar con la manager.") and checks that 200173 (English) is unchanged.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execSync } = require('child_process');

const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
const KEYS = ['LEO_NO_GUESS_FEATURES','LEO_OFFER_CAP','LEO_APPLY_TEXT_NOW','LEO_APPLY_PRESELECT','LEO_HUMAN_EXT1','LEO_HUMAN_EXT_WINDSONG','LEO_HUMAN_EXT1_PHRASES','LEO_HUMAN_EXT1_PHRASES_ES','LEO_HUMAN_EXT1_RESIDENT','LEO_RESIDENT_ALREADY','LEO_NONLEAD_TAG','LEO_VENDOR_STATUS','LEO_OFFICE_HOLIDAYS'];
const LIVE = { LEO_NO_GUESS_FEATURES: 'true', LEO_OFFER_CAP: 'true', LEO_APPLY_TEXT_NOW: 'true', LEO_HUMAN_EXT1: 'true', LEO_NONLEAD_TAG: 'true', LEO_HUMAN_EXT1_RESIDENT: 'true', LEO_RESIDENT_ALREADY: 'true' };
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
  const tmp = path.join(os.tmpdir(), 'mattgab-voice-d20261202-03-test-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.js');
  fs.writeFileSync(tmp, (source || src) + `
module.exports = { officeRequestIntent_, officeTurnHints_, nonLeadHint_, buildTurnSystemHints, buildSystemPrompt, PROPERTIES, DEFAULT_CONTENT,
  officeHandoffLine_, officeSecondAskLine_, runLoopGuardTurn_, currentResidentCall_ };
`);
  try { delete require.cache[tmp]; return require(tmp); }
  finally {
    Module._load = orig; try { fs.unlinkSync(tmp); } catch (e) {}
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
let baseSrc = null;
try { baseSrc = execSync('git show 5dca28c:server.js', { cwd: __dirname, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8'); } catch (e) { baseSrc = null; }
const q = console.log, qe = console.error, qw = console.warn;
console.log = () => {}; console.error = () => {}; console.warn = () => {};
const on = loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '' }, LIVE, { LEO_HUMAN_EXT1_PHRASES_ES: 'true' }));
const off = loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '' }, LIVE)); // current live vars: A, B, C on, ES off
const dOff = loadHelpers({ LEO_OFFICE_HOLIDAYS: '', LEO_HUMAN_EXT1_PHRASES_ES: 'true' }); // D off, ES var set
const base = baseSrc ? loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '' }, LIVE), baseSrc) : null;
console.log = q; console.error = qe; console.warn = qw;

const prop = (api, key) => Object.values(api.PROPERTIES).find(p => p.key === key);
const U = (c) => ({ role: 'user', content: c });
const A = (c) => ({ role: 'assistant', content: c });
const SYS = { role: 'system', content: 'x' };
const OPEN = Date.UTC(2026, 11, 1, 17, 0);
const CALL_200173 = Date.UTC(2026, 11, 1, 23, 50);
const CLOSED = Date.UTC(2026, 11, 2, 3, 0);
const EXT1 = /two nine two eight, extension one\./;
const EXT2 = /two nine two eight, extension two\./;
const EXT1ES = /dos nueve dos ocho, extensión uno\./;
const EXT2ES = /dos nueve dos ocho, extensión dos\./;
const intent = (api, t, o) => api.officeRequestIntent_(t, Object.assign({ nowMs: OPEN, property: prop(api, 'nmfa') }, o || {}));

const NEW_ES = [
  'Hablar con la manager.', 'Hablar con el manager.', 'Hablar con la manager',
  'Quiero hablar con la manager', 'Quisiera hablar con la manager', 'Puedo hablar con la manager',
  'Necesito hablar con el manager', 'Hable con la manager por favor', 'Puedo hablar con el manager',
  'Me puede pasar con la manager', 'Me puede comunicar con la manager', 'Conécteme con la manager', 'Conecteme con la manager',
  'Póngame con el gerente', 'Pongame con el gerente', 'Pásame con la manager', 'Paseme con el manager',
  'Con alguien de la oficina', 'con alguien de la oficina por favor',
  'Necesito hablar con alguna persona.', 'Necesito hablar con alguna persona', 'Hablar con alguna persona',
  'con la manager por favor', 'Quisiera hablar con el manager',
];
const ALREADY_LIVE = [
  'Hablar con la gerente.', 'Hablar con el gerente.', 'Quisiera hablar con el gerente',
  'Hablar con la encargada', 'Hablar con el encargado', 'Quiero hablar con la encargada',
  'Hablar con alguien de la oficina', 'Pásame a la oficina', 'Comuníqueme con la oficina', 'Paseme con la oficina',
  'Can I talk to a human?', 'Connect me to the office.',
];
const NEGATIVES = [
  '¿El manager está hoy para un tour?', 'El manager esta hoy para un tour', 'Esta el gerente hoy?',
  'Quiero un tour con el manager', 'Quiero una cita con el manager', 'El manager da tours?',
  'Is the manager in today for a tour?', 'Can I tour with the manager today?',
  'soy gerente', 'I am a manager', 'cuantas personas', 'Estoy en la oficina',
  'Cuáles son las horas de la oficina', 'What are your office hours?', 'Necesito la oficina de correos',
  'hay alguna persona en la oficina', 'How much is the one bedroom?', 'I live here at North Mountain',
];

for (const p of NEW_ES) test('ES on: new Spanish ask matches: ' + p, () => {
  const r = intent(on, p);
  assert.ok(r && r.intent === 'office', p);
  assert.equal(r.spanish, true, p);
});
for (const p of ALREADY_LIVE) test('ES on: already-live phrase still matches: ' + p, () => {
  assert.ok(intent(on, p) && intent(on, p).intent === 'office', p);
});
for (const p of NEGATIVES) test('ES on: negative, no handoff: ' + p, () => {
  assert.equal(intent(on, p), null, p);
});
for (const p of NEW_ES) test('ES off: new phrase does not match (live parity): ' + p, () => {
  const now = intent(off, p);
  if (base) assert.deepEqual(now, base.officeRequestIntent_(p, { nowMs: OPEN, property: prop(base, 'nmfa') }), p);
  // None of the NEW_ES list was a live match (that is why this change exists).
  assert.equal(now, null, p);
});
test('ES off: already-live phrases still match, same as 5dca28c', () => {
  assert.ok(base, 'baseline 5dca28c must be readable from git');
  for (const p of ALREADY_LIVE.concat(NEGATIVES, ['Can I talk to the manager?', "What's the office number?"])) {
    assert.deepEqual(intent(off, p), base.officeRequestIntent_(p, { nowMs: OPEN, property: prop(base, 'nmfa') }), p);
  }
});
test('ES needs LEO_HUMAN_EXT1: variable set but D off matches nothing new', () => {
  for (const p of NEW_ES) assert.equal(intent(dOff, p), null, p);
});
test('Accent-insensitive: Comuníqueme / Pásame / Quisiera / Póngame', () => {
  for (const p of ['Comuníqueme con la manager', 'Pásame con el manager', 'Quisiera hablar con la manager', 'Póngame con la encargada']) {
    assert.ok(intent(on, p) && intent(on, p).spanish === true, p);
  }
});

test('NMF Spanish: "Hablar con la manager." at open hours gets extensión uno (200164 shape), formal usted', () => {
  const s = { property: prop(on, 'nmfa'), isSpanish: true, loopGuardNow: OPEN, conversation: [SYS, U('Hablar con la manager.')] };
  const r = on.runLoopGuardTurn_(s, OPEN);
  assert.equal(r.intercepted, 'loop_guard_keyword_office');
  assert.match(r.spoken, /En este momento la oficina está abierta/);
  assert.match(r.spoken, EXT1ES);
  assert.doesNotMatch(r.spoken, EXT2ES);
  assert.doesNotMatch(r.spoken, /\b(tú|puedes|quieres)\b/);
  const h = on.buildTurnSystemHints([SYS, U('Hablar con la manager.')], { property: prop(on, 'nmfa'), nowMs: OPEN, isSpanish: true });
  assert.match(h, /the caller asked for a manager or a person/);
  assert.match(h, /extensión uno/);
});
test('WindSong Spanish: "Hablar con la manager." and "con alguien de la oficina" get extensión dos', () => {
  assert.match(prop(on, 'windsong').phone, /602-997-2928 extension 2$/);
  const w = { property: prop(on, 'windsong'), isSpanish: true, loopGuardNow: OPEN, conversation: [SYS, U('Hablar con la manager.')] };
  assert.match(on.runLoopGuardTurn_(w, OPEN).spoken, EXT2ES);
  const w2 = { property: prop(on, 'windsong'), isSpanish: true, loopGuardNow: OPEN, conversation: [SYS, U('Con alguien de la oficina')] };
  assert.match(on.runLoopGuardTurn_(w2, OPEN).spoken, EXT2ES);
  const h = on.buildTurnSystemHints([SYS, U('Quiero hablar con el gerente')], { property: prop(on, 'windsong'), nowMs: OPEN, isSpanish: true });
  assert.match(h, /extensión dos/);
  assert.doesNotMatch(h, /extensión uno/);
});
test('After hours: new Spanish person phrase gets the message-first line, no extension (same as English person asks)', () => {
  const s = { property: prop(on, 'nmfa'), isSpanish: true, loopGuardNow: CLOSED, conversation: [SYS, U('Hablar con la manager.')] };
  const r = on.runLoopGuardTurn_(s, CLOSED);
  assert.doesNotMatch(r.spoken, /extensi[oó]n/);
  assert.match(r.spoken, /cerrad/i);
});
test('Prompt lists the new Spanish wording only when the ES switch is on', () => {
  assert.match(on.buildSystemPrompt(prop(on, 'nmfa'), on.DEFAULT_CONTENT), /hablar con la manager, el gerente, la encargada, or alguien de la oficina/);
  assert.doesNotMatch(off.buildSystemPrompt(prop(off, 'nmfa'), off.DEFAULT_CONTENT), /hablar con la manager, el gerente, la encargada, or alguien de la oficina/);
});

test('200173 English replay is unchanged with ES on: still ext 1, same spoken line as live code', () => {
  const d = JSON.parse(fs.readFileSync('/workspace/leo/audits/raw-20261202/t_200173.json', 'utf8'));
  const msgs = d.messages.filter(m => m.line_no <= 11).map(m => ({ role: m.role, content: m.message }));
  const conv = [SYS].concat(msgs);
  const mk = (api) => ({ property: prop(api, 'nmfa'), isSpanish: false, loopGuardNow: CALL_200173, conversation: conv.slice() });
  const rOn = on.runLoopGuardTurn_(mk(on), CALL_200173);
  const rOff = off.runLoopGuardTurn_(mk(off), CALL_200173);
  const rBase = base.runLoopGuardTurn_(mk(base), CALL_200173);
  assert.equal(rOn.intercepted, 'loop_guard_keyword_office');
  assert.match(rOn.spoken, EXT1);
  assert.equal(rOn.spoken, rOff.spoken);
  assert.equal(rOn.spoken, rBase.spoken);
  const hOn = on.buildTurnSystemHints(conv, { property: prop(on, 'nmfa'), nowMs: CALL_200173 });
  const hBase = base.buildTurnSystemHints(conv, { property: prop(base, 'nmfa'), nowMs: CALL_200173 });
  assert.equal(hOn, hBase);
});
test('A normal prospect call is unchanged with ES on or off vs live 5dca28c', () => {
  const prospect = [SYS, U('How much is the one bedroom?'), A('Our one bedroom is one thousand, three hundred dollars a month on a twelve-month lease, with electric, water, sewer and trash included. Which bedroom size interests you?'), U('The one bedroom. When can I tour?')];
  const ho = base.buildTurnSystemHints(prospect, { property: prop(base, 'nmfa'), nowMs: OPEN, isSpanish: false });
  assert.equal(on.buildTurnSystemHints(prospect, { property: prop(on, 'nmfa'), nowMs: OPEN, isSpanish: false }), ho);
  assert.equal(off.buildTurnSystemHints(prospect, { property: prop(off, 'nmfa'), nowMs: OPEN, isSpanish: false }), ho);
  assert.equal(on.currentResidentCall_(prospect), false);
  assert.equal(intent(on, 'How much is the one bedroom?'), null);
});
test('Tour-with-manager questions stay on the tour path (English and Spanish)', () => {
  for (const p of ['Is the manager in today for a tour?', '¿El manager está hoy para un tour?', 'Quiero un tour con el manager', 'Can I tour with the manager today?']) {
    assert.equal(intent(on, p), null, p);
    const h = on.buildTurnSystemHints([SYS, U(p)], { property: prop(on, 'nmfa'), nowMs: OPEN, isSpanish: /[¿áéíóúñ]/i.test(p) });
    assert.doesNotMatch(h, /the caller asked for a manager or a person/, p);
  }
});
