// D-20261214-05: this file checks the by-appointment NMF Saturday wording (the Nov 12 hours), which is still the LEO_NMF_SATURDAY_HOURS=appt mode.
process.env.LEO_NMF_SATURDAY_HOURS = 'appt';
// D-20261207-02 (STAGED, not deployed): a caller who asks for a named staff member (Viola, Yanelia, Brian, Angel) gets the office number and that person's
// extension right away while the office is open (then the message offer), and the real status plus the message offer when it is not.
// Leads 200193 (Thu Dec 3 12:35 PM Phoenix, "Connect me with Viola Carmona."), 200194 (Thu Dec 3 5:59 PM and 6:01 PM, asked for Viola), 200198 (Fri Dec 4 12:45 PM
// and 1:35 PM, "Can I speak to Janelia Hernandez?"). Off unless LEO_STAFF_NAME_EXT1 is exactly true AND LEO_HUMAN_EXT1 is true.
// Loads the real server.js with stubbed Fastify, Anthropic and Twilio. No listen, no network, no calls, no texts. Fictional callers only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
globalThis.fetch = async () => ({ ok: true, json: async () => ({ success: true }) });
const KEYS = ['LEO_NO_GUESS_FEATURES', 'LEO_OFFER_CAP', 'LEO_APPLY_TEXT_NOW', 'LEO_APPLY_PRESELECT', 'LEO_HUMAN_EXT1', 'LEO_HUMAN_EXT_WINDSONG', 'LEO_HUMAN_EXT1_PHRASES', 'LEO_HUMAN_EXT1_PHRASES_ES', 'LEO_HUMAN_EXT1_RESIDENT', 'LEO_RESIDENT_ALREADY', 'LEO_NONLEAD_TAG', 'LEO_OFFICE_HOLIDAYS', 'LEO_OPEN_NOW_GUARD', 'LEO_STAFF_NAME_EXT1'];
const LIVE = { LEO_OPEN_NOW_GUARD: 'true', LEO_NO_GUESS_FEATURES: 'true', LEO_OFFER_CAP: 'true', LEO_APPLY_TEXT_NOW: 'true', LEO_HUMAN_EXT1: 'true', LEO_HUMAN_EXT1_PHRASES_ES: 'true', LEO_HUMAN_EXT1_RESIDENT: 'true', LEO_RESIDENT_ALREADY: 'true', LEO_NONLEAD_TAG: 'true', LEO_OFFICE_HOLIDAYS: '' };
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
  const tmp = path.join(os.tmpdir(), 'mattgab-voice-d20261207-02-test-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.js');
  fs.writeFileSync(tmp, (source || src) + `
module.exports = { officeRequestIntent_, officeTurnHints_, buildTurnSystemHints, buildSystemPrompt, PROPERTIES, DEFAULT_CONTENT, runLoopGuardTurn_, loopGuardKeywordIntent_, officeStatusNow_, commitAssistantReply };
`);
  try { delete require.cache[tmp]; return require(tmp); }
  finally {
    Module._load = orig; try { fs.unlinkSync(tmp); } catch (e) {}
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
let baseSrc = null;
try { baseSrc = require('child_process').execSync('git show 83d20d5:server.js', { cwd: __dirname, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8'); } catch (e) { baseSrc = null; }
const q = console.log, qe = console.error, qw = console.warn;
console.log = () => {}; console.error = () => {}; console.warn = () => {};
const on = loadHelpers(Object.assign({}, LIVE, { LEO_STAFF_NAME_EXT1: 'true' }));        // live variables + the new switch
const off = loadHelpers(Object.assign({}, LIVE));                                          // live variables, new switch absent
const ext1Off = loadHelpers({ LEO_STAFF_NAME_EXT1: 'true', LEO_OFFICE_HOLIDAYS: '' });     // new switch on but LEO_HUMAN_EXT1 not true
const base = baseSrc ? loadHelpers(Object.assign({}, LIVE), baseSrc) : null;              // live code 83d20d5
const ws1 = loadHelpers(Object.assign({}, LIVE, { LEO_STAFF_NAME_EXT1: 'true', LEO_HUMAN_EXT_WINDSONG: 'one' }));
console.log = q; console.error = qe; console.warn = qw;

const prop = (api, key) => Object.values(api.PROPERTIES).find(p => p.key === key);
const phx = (y, mo, d, h, mi, s) => Date.UTC(y, mo - 1, d, h + 7, mi || 0, s || 0);
const T = { thu_1235: phx(2026, 12, 3, 12, 35), thu_1759: phx(2026, 12, 3, 17, 59, 47), thu_1801: phx(2026, 12, 3, 18, 1, 27), fri_1245: phx(2026, 12, 4, 12, 45), fri_1335: phx(2026, 12, 4, 13, 35), thu_1000: phx(2026, 12, 3, 10, 0), thu_1730: phx(2026, 12, 3, 17, 30), sat_1100: phx(2026, 12, 5, 11, 0), sun_1100: phx(2026, 12, 6, 11, 0), thu_0830: phx(2026, 12, 3, 8, 30) };
const EXT1 = /six oh two, nine nine seven, two nine two eight, extension one/;
const U = (c) => ({ role: 'user', content: c }), A = (c) => ({ role: 'assistant', content: c });
function turn(api, key, nowMs, convo) {
  const p = prop(api, key || 'nmfa');
  const sess = { property: p, isSpanish: false, loopGuardNow: nowMs, conversation: [{ role: 'system', content: 'x' }].concat(convo) };
  console.log = console.error = console.warn = () => {};
  let r; try { r = api.runLoopGuardTurn_(sess, nowMs); } finally { console.log = q; console.error = qe; console.warn = qw; }
  return r && r.intercepted ? { how: r.intercepted, spoken: r.spoken } : { how: 'model', spoken: '' };
}
const intent = (api, text) => { const r = api.officeRequestIntent_(text); return r ? r : null; };

test('wording: requests for a named staff member are recognised (English)', () => {
  const yes = [['Connect me with Viola Carmona.', 'viola'], ['I am trying to reach Viola, please.', 'viola'], ['I need to speak with Viola, extension 1.', 'viola'], ['Can I speak to Janelia Hernandez?', 'yanelia'], ['May I speak to Janelia Hernandez?', 'yanelia'],
    ['Is Brian there?', 'brian'], ["I'd like to speak with Brian Pacheco.", 'brian'], ['Can I talk to Angel?', 'angel'], ['Viola please.', 'viola'], ['Yanelia Hernandez', 'yanelia'], ["I'm looking for Yanelia.", 'yanelia'], ['What is the extension for Viola?', 'viola'],
    ['Transfer me to Viola.', 'viola'], ['Put me through to Yanelia please', 'yanelia'], ['I need Brian.', 'brian'], ['Is Viola available?', 'viola'], ['Hi, is Viola in the office?', 'viola'], ['Is Viola in?', 'viola'], ['I was trying to reach Viola.', 'viola'], ['Can I get Viola?', 'viola']];
  for (const [t, who] of yes) { const r = intent(on, t); assert.ok(r, t); assert.equal(r.intent, 'office', t); assert.equal(r.staff, who, t); assert.equal(r.spanish, false, t); }
});
test('wording: requests for a named staff member are recognised (Spanish)', () => {
  const yes = [['Quiero hablar con Viola.', 'viola'], ['¿Me puede comunicar con Yanelia?', 'yanelia'], ['Busco a Viola', 'viola'], ['¿Está Brian?', 'brian'], ['Necesito hablar con la señora Viola', 'viola'], ['Me pasa con Yanelia por favor', 'yanelia']];
  for (const [t, who] of yes) { const r = intent(on, t); assert.ok(r, t); assert.equal(r.staff, who, t); assert.equal(r.spanish, true, t); }
});
test('wording: the caller naming themselves, past mentions, bare names and other staff are NOT requests', () => {
  const no = ['My name is Brian.', "It's Brian.", 'Brian', 'Viola', 'Angel', "I'm Viola.", 'This is Angel in unit 104.', 'This is Brian, I have a question about my rent.', 'I was talking to Viola yesterday.', 'I was speaking with Brian about my deposit.',
    'Viola showed me the unit last week.', 'I have a tour with Viola on Friday.', 'Thank you, Viola.', 'Is Angel in unit 104 available?', 'I live next to Brian.', 'Tell Viola I called.',
    'I need to speak with Jose.', 'Can I talk to Felipa?', 'I am looking for Stephany.', 'Can I speak to the manager?', 'What time do you open?', 'Brian from Acme Pest Control.'];
  for (const t of no) { const r = intent(on, t); assert.ok(!r || !r.staff, t + ' -> ' + JSON.stringify(r)); }
});
test('wording: with the switch off, or LEO_HUMAN_EXT1 not true, nothing is a staff request', () => {
  for (const api of [off, ext1Off]) for (const t of ['Connect me with Viola Carmona.', 'Can I speak to Janelia Hernandez?', 'Is Brian there?']) assert.ok(!intent(api, t) || !intent(api, t).staff, t);
});

test('lead 200193 (Thu 12:35 PM): "Connect me with Viola Carmona." gets the number and extension one right away', () => {
  const c = [U('Connect me with Viola Carmona.')];
  assert.equal(turn(off, 'nmfa', T.thu_1235, c).how, 'model');            // live today: no intercept, the model asked for a name first
  if (base) assert.equal(turn(base, 'nmfa', T.thu_1235, c).how, 'model');
  const r = turn(on, 'nmfa', T.thu_1235, c);
  assert.equal(r.how, 'loop_guard_keyword_office');
  assert.equal(r.spoken, "Of course. Right now the office is open, until five P M. You can reach Viola at six oh two, nine nine seven, two nine two eight, extension one. Or I can take a message for Viola. What's your first name, and what's it about?");
});
test('lead 200194 call 1 (Thu 5:59 PM): "I am trying to reach Viola, please." gets the real status (appointment hour), no extension, then the message offer', () => {
  const c = [U('Yes. I am trying to reach Viola, please.')];
  assert.equal(turn(off, 'nmfa', T.thu_1759, c).how, 'model');
  const r = turn(on, 'nmfa', T.thu_1759, c);
  assert.equal(r.how, 'loop_guard_keyword_office');
  assert.equal(r.spoken, "Of course. Right now the office is closed for walk-ins. From five to six P M it is open by appointment only. I can take a message for Viola. What's your first name, and what's it about?");
  assert.doesNotMatch(r.spoken, /extension|open right now/i);
});
test('lead 200194 call 2 (Thu 6:01 PM): "I need to speak with Viola, extension 1." gets the closed status and a message offer', () => {
  const r = turn(on, 'nmfa', T.thu_1801, [U('I need to speak with Viola, extension 1.')]);
  assert.equal(r.spoken, "Of course. Right now the office is closed. It opens tomorrow at nine A M. I can take a message for Viola. What's your first name, and what's it about?");
});
test('lead 200194 shape at 10 AM (office open): the same words get the number and extension one', () => {
  assert.match(turn(on, 'nmfa', T.thu_1000, [U('Yes. I am trying to reach Viola, please.')]).spoken, EXT1);
});
test('lead 200198 call 1 (Fri 12:45 PM): "Can I speak to Janelia Hernandez?" gets Yanelia and extension one', () => {
  const c = [U('Can I speak to Janelia Hernandez?')];
  assert.equal(turn(off, 'nmfa', T.fri_1245, c).how, 'model');
  const r = turn(on, 'nmfa', T.fri_1245, c);
  assert.equal(r.spoken, "Of course. Right now the office is open, until five P M. You can reach Yanelia at six oh two, nine nine seven, two nine two eight, extension one. Or I can take a message for Yanelia. What's your first name, and what's it about?");
});
test('lead 200198 call 2 (Fri 1:35 PM): "May I speak to Janelia Hernandez?" gets Yanelia and extension one', () => {
  assert.match(turn(on, 'nmfa', T.fri_1335, [U('May I speak to Janelia Hernandez?')]).spoken, /You can reach Yanelia at .*extension one\./);
});
test('second ask for the same person: number and extension again while open, then straight to the message; not open: message only', () => {
  const first = turn(on, 'nmfa', T.thu_1000, [U('I need to speak with Viola.')]).spoken;
  const sess = { property: prop(on, 'nmfa'), isSpanish: false, loopGuardNow: T.thu_1000, conversation: [{ role: 'system', content: 'x' }, U('I need to speak with Viola.'), A(first), U('Can I speak to Viola please?')] };
  console.log = console.error = console.warn = () => {};
  let r; try { r = on.runLoopGuardTurn_(sess, T.thu_1000); } finally { console.log = q; console.error = qe; console.warn = qw; }
  assert.match(r.spoken, /^Right now the office is open, until five P M\. You can reach Viola at .*extension one\. Or I'll take your message right now so Viola can call you back\. /);
  const sess2 = { property: prop(on, 'nmfa'), isSpanish: false, loopGuardNow: T.thu_1801, conversation: [{ role: 'system', content: 'x' }, U('I need to speak with Viola.'), A("Of course. Right now the office is closed. It opens tomorrow at nine A M. I can take a message for Viola. What's your first name, and what's it about?"), U('Can I speak to Viola please?')] };
  console.log = console.error = console.warn = () => {};
  let r2; try { r2 = on.runLoopGuardTurn_(sess2, T.thu_1801); } finally { console.log = q; console.error = qe; console.warn = qw; }
  assert.doesNotMatch(r2.spoken, /extension/);
  assert.match(r2.spoken, /so Viola can call you back/);
});
test('hours: closed on Saturday and Sunday for NMF staff, WindSong Angel is open Saturday 10 to 3 with extension two, Angel is closed at 5:30 PM', () => {
  assert.doesNotMatch(turn(on, 'nmfa', T.sat_1100, [U('I need to speak with Viola.')]).spoken, /extension/);
  assert.match(turn(on, 'nmfa', T.sat_1100, [U('I need to speak with Viola.')]).spoken, /Saturdays are by appointment only\. It opens Monday at nine A M\./);
  assert.match(turn(on, 'nmfa', T.sun_1100, [U('I need to speak with Viola.')]).spoken, /It opens tomorrow at nine A M\./);
  const a = turn(on, 'windsong', T.sat_1100, [U('Can I talk to Angel?')]).spoken;
  assert.match(a, /You can reach Angel at six oh two, nine nine seven, two nine two eight, extension two\./);
  assert.doesNotMatch(turn(on, 'windsong', T.thu_1730, [U('Can I talk to Angel?')]).spoken, /extension/);
  // Viola asked on the WindSong line still routes to NMFA extension one (staff-to-extension mapping).
  assert.match(turn(on, 'windsong', T.thu_1000, [U('Can I speak with Viola?')]).spoken, /You can reach Viola at .*extension one\./);
  // LEO_HUMAN_EXT_WINDSONG=one changes the generic WindSong line only, not named staff.
  assert.match(turn(ws1, 'windsong', T.sat_1100, [U('Can I talk to Angel?')]).spoken, /extension two\./);
});
test('holiday: closed all day, no extension', () => {
  const hol = (() => { console.log = console.error = console.warn = () => {}; try { return loadHelpers(Object.assign({}, LIVE, { LEO_STAFF_NAME_EXT1: 'true', LEO_OFFICE_HOLIDAYS: '2026-12-10' })); } finally { console.log = q; console.error = qe; console.warn = qw; } })();
  const r = turn(hol, 'nmfa', phx(2026, 12, 10, 10, 0), [U('I need to speak with Viola.')]);
  assert.match(r.spoken, /Today the office is closed all day/);
  assert.doesNotMatch(r.spoken, /extension/);
});
test('Spanish: open gives the number and extension in Spanish, closed gives the status and a message offer', () => {
  const r = turn(on, 'nmfa', T.thu_1000, [U('Quiero hablar con Viola.')]);
  assert.equal(r.spoken, 'Claro. En este momento la oficina está abierta, hasta las cinco de la tarde. Puede comunicarse con Viola llamando al seis cero dos, nueve nueve siete, dos nueve dos ocho, extensión uno. O, si prefiere, le tomo un mensaje para Viola. ¿Me puede dar su nombre y decirme de qué se trata?');
  const c = turn(on, 'nmfa', T.thu_1801, [U('Quiero hablar con Viola.')]);
  assert.match(c.spoken, /^Claro\. En este momento la oficina está cerrada\. Abre mañana a las nueve de la mañana\. Con gusto le tomo un mensaje para Viola\./);
  assert.doesNotMatch(c.spoken, /extensión/);
});
test('hint path (when the loop guard does not answer): THIS TURN ONLY line carries the exact words', () => {
  const p = prop(on, 'nmfa');
  const h = on.buildTurnSystemHints([{ role: 'system', content: 'x' }, U('Connect me with Viola Carmona.')], { property: p, nowMs: T.thu_1235, isSpanish: false });
  assert.match(h, /THIS TURN ONLY \(D-20261207-02\): the caller asked for Viola by name\. Do NOT ask for their name before giving the answer\. Say exactly: "Of course\. Right now the office is open, until five P M\. You can reach Viola at .*extension one\./);
  const h0 = off.buildTurnSystemHints([{ role: 'system', content: 'x' }, U('Connect me with Viola Carmona.')], { property: prop(off, 'nmfa'), nowMs: T.thu_1235, isSpanish: false });
  assert.doesNotMatch(h0, /D-20261207-02/);
});
test('switch off: identical to live 83d20d5 for every named-staff wording, generic asks and the system prompt', { skip: !base }, () => {
  const texts = ['Connect me with Viola Carmona.', 'Can I speak to Janelia Hernandez?', 'Is Brian there?', 'Quiero hablar con Viola.', 'Connect me to the office.', 'I want to talk to a manager.', 'Can I speak to someone?', 'I need to speak with Jose.', 'Hello?'];
  for (const key of ['nmfa', 'windsong']) {
    assert.equal(off.buildSystemPrompt(prop(off, key), off.DEFAULT_CONTENT), base.buildSystemPrompt(prop(base, key), base.DEFAULT_CONTENT));
    for (const t of Object.values(T)) for (const x of texts) {
      assert.deepEqual(turn(off, key, t, [U(x)]), turn(base, key, t, [U(x)]), x);
      const co = [{ role: 'system', content: 'x' }, U(x)];
      assert.equal(off.buildTurnSystemHints(co, { property: prop(off, key), nowMs: t }), base.buildTurnSystemHints(co, { property: prop(base, key), nowMs: t }), x);
    }
  }
});
test('switch on: generic asks and other staff behave exactly like live 83d20d5', { skip: !base }, () => {
  const texts = ['Connect me to the office.', 'I want to talk to a manager.', 'Can I speak to someone?', 'I need to speak with Jose.', 'Can I talk to Felipa?', 'Hello?', 'My name is Brian.', 'Brian', 'This is Angel in unit 104.'];
  for (const key of ['nmfa', 'windsong']) for (const t of Object.values(T)) for (const x of texts) {
    assert.deepEqual(turn(on, key, t, [U(x)]), turn(base, key, t, [U(x)]), x);
    const co = [{ role: 'system', content: 'x' }, U(x)];
    assert.equal(on.buildTurnSystemHints(co, { property: prop(on, key), nowMs: t }), base.buildTurnSystemHints(co, { property: prop(base, key), nowMs: t }), x);
  }
});
test('switch on: the system prompt differs from live only in the Yanelia paragraph', { skip: !base }, () => {
  for (const key of ['nmfa', 'windsong']) {
    const a = base.buildSystemPrompt(prop(base, key), base.DEFAULT_CONTENT), b = on.buildSystemPrompt(prop(on, key), on.DEFAULT_CONTENT);
    assert.notEqual(a, b);
    const i = a.indexOf('Yanelia is still with NMFA. No extension for Yanelia is on file');
    const j = a.indexOf('with no extension.', i) + 'with no extension.'.length;
    assert.ok(i > 0);
    assert.equal(b.slice(0, i), a.slice(0, i));
    assert.match(b.slice(i), /^Yanelia is still with NMFA and works the same office as Viola, so she routes to the SAME number and extension/);
    assert.equal(b.slice(b.indexOf('Never invent any other extension.')).split('"Con gusto le tomo el mensaje para Yanelia.')[1].slice(0, 5) !== undefined, true);
    assert.equal(b.slice(-(a.length - j)), a.slice(j));   // everything after the Yanelia paragraph is byte-identical
  }
});
test('switch is exact: only the word true turns it on, and LEO_HUMAN_EXT1 must also be true', () => {
  for (const v of ['1', 'TRUE ', 'yes', 'false', '']) {
    const api = (() => { console.log = console.error = console.warn = () => {}; try { return loadHelpers(Object.assign({}, LIVE, { LEO_STAFF_NAME_EXT1: v })); } finally { console.log = q; console.error = qe; console.warn = qw; } })();
    const hit = turn(api, 'nmfa', T.thu_1000, [U('I need to speak with Viola.')]).spoken.includes('You can reach Viola');
    assert.equal(hit, v.trim().toLowerCase() === 'true', JSON.stringify(v));
  }
  assert.equal(turn(ext1Off, 'nmfa', T.thu_1000, [U('I need to speak with Viola.')]).how, 'model');
});
