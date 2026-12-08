// D-20261208-14 (STAGED, not deployed): dated special office hours (holiday hours) that Leo's open-now logic and the
// D-20261207-01 open-now guard both respect. Off unless LEO_SPECIAL_HOURS is exactly true. The code list is EMPTY: Viola
// confirms the real dates and hours. Dates below are FICTIONAL test values only. Loads the real server.js with stubbed
// Fastify, Anthropic and Twilio. No listen, no network, no calls, no texts.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
globalThis.fetch = async () => ({ ok: true, json: async () => ({ success: true }) });
const KEYS = ['LEO_NO_GUESS_FEATURES', 'LEO_OFFER_CAP', 'LEO_APPLY_TEXT_NOW', 'LEO_APPLY_PRESELECT', 'LEO_HUMAN_EXT1', 'LEO_HUMAN_EXT_WINDSONG', 'LEO_HUMAN_EXT1_PHRASES', 'LEO_HUMAN_EXT1_PHRASES_ES', 'LEO_HUMAN_EXT1_RESIDENT', 'LEO_RESIDENT_ALREADY', 'LEO_NONLEAD_TAG', 'LEO_OFFICE_HOLIDAYS', 'LEO_OPEN_NOW_GUARD', 'LEO_STAFF_NAME_EXT1', 'LEO_TOUR_TOOLS', 'LEO_TWO_TOUR_TIMES', 'LEO_TOUR_API_URL',
  'LEO_TOUR_LINK_EVERY_CALL', 'LEO_PERSON_ASK_URGENT', 'LEO_RESIDENT_CUES', 'LEO_SPECIAL_HOURS', 'LEO_SPECIAL_HOURS_LIST'];
// Railway production LEO_* values read Dec 8 2026 (raw/railway_LEO_flags.txt, names and non-secret values only).
const LIVE = { LEO_OPEN_NOW_GUARD: 'true', LEO_NO_GUESS_FEATURES: 'true', LEO_OFFER_CAP: 'true', LEO_APPLY_TEXT_NOW: 'true', LEO_HUMAN_EXT1: 'true', LEO_HUMAN_EXT1_PHRASES_ES: 'true', LEO_HUMAN_EXT1_RESIDENT: 'true', LEO_RESIDENT_ALREADY: 'true', LEO_NONLEAD_TAG: 'true', LEO_STAFF_NAME_EXT1: 'true', LEO_TWO_TOUR_TIMES: 'true', LEO_OFFICE_HOLIDAYS: '' };
const EXPORTS = 'officeRequestIntent_, officeTurnHints_, buildTurnSystemHints, buildSystemPrompt, PROPERTIES, DEFAULT_CONTENT, runLoopGuardTurn_, loopGuardKeywordIntent_, officeStatusNow_, commitAssistantReply, interceptAfterUserTurn_, buildFactualReply, detectFactualIntent, postLeadToDashboard, finishLeoTurn_, classifyNonLeadCall_, currentResidentCall_, stallCloseLine_, ensureLoopGuardState_';
function loadHelpers(env, source, extra) {
  const saved = {};
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  for (const k of Object.keys(env || {})) process.env[k] = env[k];
  const fakeApp = { register() { return this; }, get() { return this; }, post() { return this; }, listen() {} };
  const sms = [];
  const stubs = {
    fastify: function Fastify() { return fakeApp; },
    '@fastify/websocket': function () {},
    '@fastify/formbody': function () {},
    '@anthropic-ai/sdk': class Anthropic { constructor() { this.messages = { create: async () => { throw new Error('stubbed'); }, stream: () => { throw new Error('stubbed'); } }; } },
    twilio: function () { return { messages: { create: async (p) => { sms.push(p); return { sid: 'SMtest' }; } } }; },
  };
  const orig = Module._load;
  Module._load = function (request) {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
    return orig.apply(this, arguments);
  };
  const tmp = path.join(os.tmpdir(), 'mattgab-voice-d20261208-test-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.js');
  const exp = (extra ? EXPORTS + ', ' + extra : EXPORTS).split(',').map(x => x.trim()).filter(Boolean).map(n => n + ': (typeof ' + n + " !== 'undefined' ? " + n + ' : undefined)').join(', ');
  fs.writeFileSync(tmp, (source || src) + '\nmodule.exports = { ' + exp + ' };\n');
  try { delete require.cache[tmp]; const api = require(tmp); api.__sms = sms; return api; }
  finally {
    Module._load = orig; try { fs.unlinkSync(tmp); } catch (e) {}
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
let baseSrc = null;
try { baseSrc = require('child_process').execSync('git show 856f007:server.js', { cwd: __dirname, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8'); } catch (e) { baseSrc = null; }
const q = console.log, qe = console.error, qw = console.warn;
const quiet = (fn) => { console.log = console.error = console.warn = () => {}; try { return fn(); } finally { console.log = q; console.error = qe; console.warn = qw; } };
const quietAsync = async (fn) => { console.log = console.error = console.warn = () => {}; try { return await fn(); } finally { console.log = q; console.error = qe; console.warn = qw; } };
const prop = (api, key) => Object.values(api.PROPERTIES).find(p => p.key === key);
const phx = (y, mo, d, h, mi, s) => Date.UTC(y, mo - 1, d, h + 7, mi || 0, s || 0);
const U = (c) => ({ role: 'user', content: c }), A = (c) => ({ role: 'assistant', content: c });
const sess = (api, key, nowMs, convo, more) => Object.assign({ property: prop(api, key || 'nmfa'), isSpanish: false, loopGuardNow: nowMs, sent: [], from: '+16025550100', to: '+15206006936', conversation: [{ role: 'system', content: 'x' }].concat(convo) }, more || {});
function turn(api, key, nowMs, convo, more) {
  const s = sess(api, key, nowMs, convo, more);
  const r = quiet(() => api.interceptAfterUserTurn_(s, { nowMs }));
  return r && r.intercepted ? { how: r.intercepted, spoken: r.spoken, r, s } : { how: 'model', spoken: '', r, s };
}
const X = 'enforceOpenNowTruth_, OFFICE_SPECIAL_HOURS, specialHoursHint_, parseSpecialHoursEnv_';
const TESTLIST = '2026-12-24=9-12,2026-12-31=closed,windsong:2027-01-02=10-13.5';   // fictional, tests only
const off = quiet(() => loadHelpers(Object.assign({}, LIVE), null, X));
const offWithList = quiet(() => loadHelpers(Object.assign({}, LIVE, { LEO_SPECIAL_HOURS_LIST: TESTLIST }), null, X));
const onEmpty = quiet(() => loadHelpers(Object.assign({}, LIVE, { LEO_SPECIAL_HOURS: 'true' }), null, X));
const on = quiet(() => loadHelpers(Object.assign({}, LIVE, { LEO_SPECIAL_HOURS: 'true', LEO_SPECIAL_HOURS_LIST: TESTLIST }), null, X));
const base = baseSrc ? quiet(() => loadHelpers(Object.assign({}, LIVE), baseSrc)) : null;
const st = (api, key, t) => api.officeStatusNow_({ key }, t);
function sweep(a, b) {
  const diffs = [];
  for (const key of ['nmfa', 'windsong']) {
    for (let t = phx(2026, 11, 20, 0, 0); t < phx(2027, 2, 1, 0, 0); t += 30 * 60000) {
      const x = JSON.stringify(st(a, key, t)), y = JSON.stringify(st(b, key, t));
      if (x !== y) diffs.push(key + ' ' + new Date(t - 7 * 3600000).toISOString());
    }
  }
  return diffs;
}

test('the code list ships EMPTY (Viola confirms the real dates; nothing is guessed)', () => {
  assert.deepEqual(on.OFFICE_SPECIAL_HOURS, { shared: [], nmf: [], windsong: [] });
});
test('switch OFF (even with LEO_SPECIAL_HOURS_LIST set): officeStatusNow_ is identical to live 856f007 every half hour Nov 20 2026 to Jan 31 2027', () => {
  assert.ok(base, 'live 856f007 source must load for the parity check');
  assert.deepEqual(sweep(off, base), []);
  assert.deepEqual(sweep(offWithList, base), []);
});
test('switch ON with an empty list: identical to live 856f007 (same sweep)', () => {
  assert.ok(base, 'live 856f007 source must load for the parity check');
  assert.deepEqual(sweep(onEmpty, base), []);
});
test('switch ON with dates: a short day says open until the special closing time, then closed with the special hours', () => {
  assert.equal(st(on, 'nmfa', phx(2026, 12, 24, 10, 0)).en, 'Right now the office is open, until twelve noon today for a holiday.');
  assert.equal(st(on, 'nmfa', phx(2026, 12, 24, 10, 0)).state, 'open');
  const after = st(on, 'nmfa', phx(2026, 12, 24, 13, 0));
  assert.equal(after.state, 'closed');
  assert.equal(after.en, 'Right now the office is closed. Today it has special hours for a holiday, nine A M to twelve noon. It opens Monday at nine A M.');   // Dec 25 holiday, Sat appt only, Sun closed
  assert.equal(st(on, 'nmfa', phx(2026, 12, 24, 17, 30)).state, 'closed');   // no 5-6 PM appointment hour on a special day
  assert.equal(st(on, 'nmfa', phx(2026, 12, 23, 18, 30)).en, 'Right now the office is closed. It opens tomorrow at nine A M.');
});
test('switch ON: a closed date is closed all day and "it opens" skips it; Thanksgiving / Christmas rules still win', () => {
  const c = st(on, 'nmfa', phx(2026, 12, 31, 10, 0));
  assert.equal(c.state, 'holiday');
  assert.equal(c.en, 'Today the office is closed all day for a holiday. It opens tomorrow at nine A M.');
  assert.equal(st(on, 'nmfa', phx(2026, 12, 30, 18, 30)).en, 'Right now the office is closed. It opens Friday at nine A M.');
  assert.match(st(on, 'nmfa', phx(2026, 12, 25, 10, 0)).en, /^Today the office is closed all day for Christmas Day\./);
  // WindSong only list entry, half-hour close; NMF is unaffected that day.
  assert.equal(st(on, 'windsong', phx(2027, 1, 2, 11, 0)).en, 'Right now the office is open, until one thirty P M today for a holiday.');
  assert.equal(JSON.stringify(st(on, 'nmfa', phx(2027, 1, 2, 11, 0))), JSON.stringify(base ? st(base, 'nmfa', phx(2027, 1, 2, 11, 0)) : st(off, 'nmfa', phx(2027, 1, 2, 11, 0))));
});
test('switch ON: Spanish wording', () => {
  assert.equal(st(on, 'nmfa', phx(2026, 12, 24, 10, 0)).es, 'En este momento la oficina está abierta, hasta las doce del mediodía hoy por un día festivo.');
  assert.equal(st(on, 'windsong', phx(2027, 1, 2, 11, 0)).es, 'En este momento la oficina está abierta, hasta la una y media de la tarde hoy por un día festivo.');
});
test('D-20261207-01 open-now guard respects special hours: "open right now" after a short day closes is rewritten', () => {
  const s = sess(on, 'nmfa', phx(2026, 12, 24, 13, 0), [U('Is the office open?')]);
  const out = quiet(() => on.enforceOpenNowTruth_('Our office is open right now. Can I get your first name?', s, { nowMs: phx(2026, 12, 24, 13, 0) }));
  assert.doesNotMatch(out, /open right now/i);
  assert.match(out, /special hours/);
  const s2 = sess(off, 'nmfa', phx(2026, 12, 24, 13, 0), [U('Is the office open?')]);
  assert.equal(quiet(() => off.enforceOpenNowTruth_('Our office is open right now. Can I get your first name?', s2, { nowMs: phx(2026, 12, 24, 13, 0) })), 'Our office is open right now. Can I get your first name?');
});
test('prompt hint and the fixed hours answer list the upcoming special days only with the switch on and dates within 14 days', () => {
  const p = prop(on, 'nmfa');
  const h = on.specialHoursHint_([U('What are your hours?')], { property: p, nowMs: phx(2026, 12, 20, 10, 0) });
  assert.match(h, /SPECIAL OFFICE HOURS \(D-20261208-14/);
  assert.match(h, /Thursday December 24 \(a holiday\): open nine A M to twelve noon; Thursday December 31 \(a holiday\): closed all day/);
  assert.equal(on.specialHoursHint_([U('x')], { property: p, nowMs: phx(2026, 12, 1, 10, 0) }), '');   // nothing within 14 days
  assert.equal(off.specialHoursHint_([U('x')], { property: p, nowMs: phx(2026, 12, 20, 10, 0) }), '');
  assert.equal(onEmpty.specialHoursHint_([U('x')], { property: prop(onEmpty, 'nmfa'), nowMs: phx(2026, 12, 20, 10, 0) }), '');
  const hintsOff = off.buildTurnSystemHints([{ role: 'system', content: 'x' }, U('What are your hours?')], { property: prop(off, 'nmfa'), nowMs: phx(2026, 12, 20, 10, 0) });
  if (base) assert.equal(hintsOff, base.buildTurnSystemHints([{ role: 'system', content: 'x' }, U('What are your hours?')], { property: prop(base, 'nmfa'), nowMs: phx(2026, 12, 20, 10, 0) }));
  const replyOff = off.buildFactualReply('hours', prop(off, 'nmfa'), false);
  if (base) assert.equal(replyOff, base.buildFactualReply('hours', prop(base, 'nmfa'), false));
});
test('LEO_SPECIAL_HOURS_LIST: bad entries are ignored, good ones parsed', () => {
  const r = quiet(() => on.parseSpecialHoursEnv_('2026-12-24=9-12, nmf:2026-12-26=closed, windsong:2027-01-02=10-13.5, 2026-12-24=12-9, xmas=9-12, 2026-12-24=9'));
  assert.deepEqual(r, { shared: [{ date: '2026-12-24', open: [9, 12] }], nmf: [{ date: '2026-12-26', closed: true }], windsong: [{ date: '2027-01-02', open: [10, 13.5] }] });
});
