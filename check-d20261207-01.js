// D-20261214-05: this file checks the by-appointment NMF Saturday wording (the Nov 12 hours), which is still the LEO_NMF_SATURDAY_HOURS=appt mode.
process.env.LEO_NMF_SATURDAY_HOURS = 'appt';
// D-20261207-01 (STAGED, not deployed): open-now truth guard. Lead 200194 (Thu Dec 3 2026, 5:59 PM Phoenix): Leo said
// "Our office is open right now" during the 5 to 6 PM appointment-only hour. Off unless LEO_OPEN_NOW_GUARD is exactly true.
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
const LIVE = { LEO_NO_GUESS_FEATURES: 'true', LEO_OFFER_CAP: 'true', LEO_APPLY_TEXT_NOW: 'true', LEO_HUMAN_EXT1: 'true', LEO_HUMAN_EXT1_PHRASES_ES: 'true', LEO_HUMAN_EXT1_RESIDENT: 'true', LEO_RESIDENT_ALREADY: 'true', LEO_NONLEAD_TAG: 'true' };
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
  const tmp = path.join(os.tmpdir(), 'mattgab-voice-d20261207-01-test-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.js');
  fs.writeFileSync(tmp, (source || src) + `
module.exports = { commitAssistantReply, buildTurnSystemHints, buildSystemPrompt, PROPERTIES, DEFAULT_CONTENT, officeStatusNow_, officeHandoffLine_ };
`);
  try { delete require.cache[tmp]; return require(tmp); }
  finally {
    Module._load = orig; try { fs.unlinkSync(tmp); } catch (e) {}
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
let baseSrc = null;
try { baseSrc = require('child_process').execSync('git show 3c6950c:server.js', { cwd: __dirname, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8'); } catch (e) { baseSrc = null; }
const q = console.log, qe = console.error, qw = console.warn;
console.log = () => {}; console.error = () => {}; console.warn = () => {};
const off = loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '' }, LIVE));                                          // live variables, new switch absent
const on = loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '', LEO_OPEN_NOW_GUARD: 'true' }, LIVE));               // switch on
const onNoExt = loadHelpers({ LEO_OFFICE_HOLIDAYS: '', LEO_OPEN_NOW_GUARD: 'true' });                              // switch on, nothing else
const base = baseSrc ? loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '' }, LIVE), baseSrc) : null;              // live code 3c6950c
const holiday = loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '2026-12-10', LEO_OPEN_NOW_GUARD: 'true' }, LIVE));
console.log = q; console.error = qe; console.warn = qw;

const prop = (api, key) => Object.values(api.PROPERTIES).find(p => p.key === key);
// Phoenix local to UTC ms (Phoenix is UTC-7 all year).
const phx = (y, mo, d, h, mi, s) => Date.UTC(y, mo - 1, d, h + 7, mi || 0, s || 0);
const T = {
  thu_0859: phx(2026, 12, 3, 8, 59, 59), thu_0900: phx(2026, 12, 3, 9, 0, 0), thu_1235: phx(2026, 12, 3, 12, 35),
  thu_1659: phx(2026, 12, 3, 16, 59, 59), thu_1700: phx(2026, 12, 3, 17, 0, 0), thu_1730: phx(2026, 12, 3, 17, 30), thu_1759: phx(2026, 12, 3, 17, 59, 47),
  thu_1800: phx(2026, 12, 3, 18, 0, 0), thu_1801: phx(2026, 12, 3, 18, 1, 27),
  sat_1100: phx(2026, 12, 5, 11, 0), sun_1100: phx(2026, 12, 6, 11, 0), thu_holiday_1000: phx(2026, 12, 10, 10, 0),
};
const REAL_200194 = 'Thank you, Jason. Our office is open right now, so you can reach Viola at six oh two, nine nine seven, two nine two eight, extension one. Our office is open Monday through Friday, nine A M to five P M, with appointments available from five to six P M. Saturdays are by appointment, and we\'re closed on Sundays.';
function commit(api, text, nowMs, key, extra) {
  const p = prop(api, key || 'nmfa');
  const session = Object.assign({ property: p, isSpanish: false, loopGuardNow: nowMs, conversation: [{ role: 'system', content: 'x' }, { role: 'user', content: 'I am trying to reach Viola, please.' }] }, extra || {});
  return api.commitAssistantReply(session, text, { property: p, isSpanish: !!session.isSpanish, nowMs });
}
const WEEKLY = 'Our office is open Monday through Friday, nine A M to five P M, with appointments available from five to six P M. Saturdays are by appointment, and we\'re closed on Sundays.';
const mute = (fn) => { console.log = console.error = console.warn = () => {}; try { return fn(); } finally { console.log = q; console.error = qe; console.warn = qw; } };

test('schedule: Phoenix 5 to 6 PM is appointment only, not open; 6 PM is closed', () => {
  const st = (t, k) => on.officeStatusNow_(prop(on, k || 'nmfa'), t).state;
  assert.equal(st(T.thu_0859), 'closed');
  assert.equal(st(T.thu_0900), 'open');
  assert.equal(st(T.thu_1659), 'open');
  assert.equal(st(T.thu_1700), 'appointment');
  assert.equal(st(T.thu_1759), 'appointment');
  assert.equal(st(T.thu_1800), 'closed');
  assert.equal(st(T.sat_1100), 'closed');
  assert.equal(st(T.sun_1100), 'closed');
  assert.equal(st(T.sat_1100, 'windsong'), 'open');
  assert.equal(st(T.thu_1759, 'windsong'), 'closed');   // WindSong has no appointment hour
});
test('schedule does not depend on the server time zone (instants only)', () => {
  // 2026-12-04T00:59:47Z is Thu Dec 3 5:59:47 PM Phoenix (lead 200194). 12:59:47Z the same day is 5:59 AM Phoenix (closed).
  assert.equal(on.officeStatusNow_(prop(on, 'nmfa'), Date.UTC(2026, 11, 4, 0, 59, 47)).state, 'appointment');
  assert.equal(on.officeStatusNow_(prop(on, 'nmfa'), Date.UTC(2026, 11, 4, 12, 59, 47)).state, 'closed');
  assert.equal(on.officeStatusNow_(prop(on, 'nmfa'), Date.UTC(2026, 11, 3, 19, 35, 20)).state, 'open');   // 200193, 12:35 PM Phoenix
});

test('switch off (live variables): the 200194 model reply is NOT changed, same as live 3c6950c', () => {
  const a = commit(off, REAL_200194, T.thu_1759);
  assert.match(a, /open right now/i);
  if (base) assert.equal(a, commit(base, REAL_200194, T.thu_1759));
});
test('switch on: lead 200194 reply at 5:59 PM no longer says open right now and keeps the weekly hours', () => {
  const a = commit(on, REAL_200194, T.thu_1759);
  assert.doesNotMatch(a, /open right now/i);
  assert.doesNotMatch(a, /extension one/i);
  assert.match(a, /^Thank you, Jason\. Right now the office is closed for walk-ins\. From five to six P M it is open by appointment only\. /);
  assert.ok(a.includes(WEEKLY));
  assert.match(a, /I can take a message/);
});
test('switch on: after 6 PM, before 9 AM, Saturday and Sunday the false claim is replaced with the real status', () => {
  for (const [t, re] of [[T.thu_1800, /Right now the office is closed\. It opens tomorrow at nine A M\./], [T.thu_0859, /Right now the office is closed\. It opens today at nine A M\./], [T.sat_1100, /closed\. Saturdays are by appointment only\. It opens Monday at nine A M\./], [T.sun_1100, /closed\. It opens tomorrow at nine A M\./]]) {
    const a = commit(on, 'Our office is open right now, so you can reach Viola at six oh two, nine nine seven, two nine two eight, extension one.', t);
    assert.match(a, re, a);
    assert.doesNotMatch(a, /open right now|extension one/i);
  }
});
test('switch on: while the office is really open nothing changes (9:00 AM, 12:35 PM, 4:59:59 PM)', () => {
  for (const t of [T.thu_0900, T.thu_1235, T.thu_1659]) {
    assert.equal(commit(on, REAL_200194, t), commit(off, REAL_200194, t));
    assert.match(commit(on, REAL_200194, t), /open right now/);
  }
});
test('switch on: other wordings of the same false claim are caught, English and Spanish', () => {
  const claims = ["We're open right now.", 'We are open until five P M today.', 'The office is currently open.' , 'Right now the office is open, until five P M.', 'Our office is open today until five P M.', 'The leasing office is open now.'];
  for (const c of claims) {
    const a = commit(on, c + ' How can I help?', T.thu_1759);
    assert.doesNotMatch(a, /\bopen (right now|now|today|until)\b/i, c + ' -> ' + a);
    assert.match(a, /open by appointment only/);
  }
  const es = commit(on, 'En este momento la oficina está abierta, hasta las cinco de la tarde. Puede llamar al seis cero dos, nueve nueve siete, dos nueve dos ocho, extensión uno.', T.thu_1800, 'nmfa', { isSpanish: true });
  assert.match(es, /^En este momento la oficina está cerrada\. Abre mañana a las nueve de la mañana\./);
  assert.match(es, /mensaje/);
});
test('switch on: weekly hours, maintenance emergency line and ordinary replies are never rewritten', () => {
  for (const t of [T.thu_0900, T.thu_1759, T.thu_1800, T.sat_1100, T.sun_1100]) {
    for (const s of [WEEKLY, 'For an emergency call the Maintenance line at six oh two, nine nine seven, two nine two eight, extension three. That line is open right now.', 'The two bedroom is one thousand five hundred dollars a month.', 'Would you like me to text you the tour link?']) {
      assert.equal(commit(on, s, t), commit(off, s, t), s);
    }
  }
});
test('switch on: WindSong Saturday 11 AM is open (no rewrite); WindSong 5:59 PM weekday is closed (rewrite)', () => {
  assert.equal(commit(on, 'Our office is open right now.', T.sat_1100, 'windsong'), commit(off, 'Our office is open right now.', T.sat_1100, 'windsong'));
  const a = commit(on, 'Our office is open right now.', T.thu_1759, 'windsong');
  assert.match(a, /Right now the office is closed\. It opens tomorrow at nine A M\./);
});
test('switch on: an office holiday is closed all day and the claim is replaced', () => {
  const a = commit(holiday, 'Our office is open right now.', T.thu_holiday_1000);
  assert.match(a, /Today the office is closed all day/);
  assert.doesNotMatch(a, /open right now/);
});
test('switch on: a false sentence that also carried the weekly hours keeps the official weekly hours once', () => {
  const a = commit(on, 'Our office is open right now \u2014 Monday through Friday, nine A M to five P M, with appointments available from five to six P M, and Saturdays by appointment.', T.thu_1800);
  assert.equal(a, 'Right now the office is closed. It opens tomorrow at nine A M. ' + WEEKLY + ' I can take a message for the team.');
  const b = commit(on, 'Our office is open right now. ' + WEEKLY, T.thu_1800);
  assert.equal((b.match(/Monday through Friday/g) || []).length, 1);
});
test('switch on: no second status sentence is added when there is nothing to rewrite, and a message offer is not duplicated', () => {
  const a = commit(on, 'Our office is open right now. Can I take a message for you?', T.thu_1759);
  assert.equal((a.match(/message/g) || []).length, 1, a);
});
test('hint: while not open the model is told the real status every turn; open or off gives nothing', () => {
  const p = prop(on, 'nmfa');
  const conv = [{ role: 'system', content: 'x' }, { role: 'user', content: 'Can you repeat that?' }];
  const h = (api, t) => api.buildTurnSystemHints(conv, { property: p, nowMs: t, isSpanish: false });
  assert.match(h(on, T.thu_1759), /OFFICE STATUS RIGHT NOW \(D-20261207-01/);
  assert.match(h(on, T.thu_1759), /open by appointment only/);
  assert.match(h(on, T.thu_1759), /extension three/);
  assert.doesNotMatch(h(on, T.thu_1235), /D-20261207-01/);
  assert.doesNotMatch(h(off, T.thu_1759), /D-20261207-01/);
  const es = on.buildTurnSystemHints(conv, { property: p, nowMs: T.thu_1800, isSpanish: true });
  assert.match(es, /En este momento la oficina está cerrada/);
});
test('parity: switch off is identical to live 3c6950c for hints, commit and prompts at every sample time', { skip: !base }, () => {
  for (const key of ['nmfa', 'windsong']) {
    assert.equal(off.buildSystemPrompt(prop(off, key), off.DEFAULT_CONTENT), base.buildSystemPrompt(prop(base, key), base.DEFAULT_CONTENT));
    for (const t of Object.values(T)) {
      const conv = [{ role: 'system', content: 'x' }, { role: 'user', content: 'Connect me to the office.' }];
      assert.equal(off.buildTurnSystemHints(conv, { property: prop(off, key), nowMs: t }), base.buildTurnSystemHints(conv, { property: prop(base, key), nowMs: t }));
      for (const s of [REAL_200194, WEEKLY, 'Our office is open right now.']) assert.equal(commit(off, s, t, key), commit(base, s, t, key));
    }
  }
});
test('switch on leaves the system prompt alone (only the per-turn hint differs)', () => {
  for (const key of ['nmfa', 'windsong']) assert.equal(on.buildSystemPrompt(prop(on, key), on.DEFAULT_CONTENT), off.buildSystemPrompt(prop(off, key), off.DEFAULT_CONTENT));
});
test('switch is exact: only the word true turns it on', () => {
  for (const v of ['1', 'TRUE ', 'yes', 'false', '']) {
    const api = mute(() => loadHelpers(Object.assign({ LEO_OPEN_NOW_GUARD: v }, LIVE)));
    const expectOn = v.trim().toLowerCase() === 'true';
    assert.equal(/D-20261207-01/.test(api.buildTurnSystemHints([{ role: 'user', content: 'hi' }], { property: prop(api, 'nmfa'), nowMs: T.thu_1759 })), expectOn, v);
  }
});
