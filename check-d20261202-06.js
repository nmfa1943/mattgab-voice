// D-20261202-06 (STAGED, not deployed): skip the "offer two tour times" reminder, and refuse tour_two_times,
// for non-prospect, maintenance, vendor and agency callers. Prospects still get two times and book on a yes after a read-back.
// Off unless LEO_TWO_TOUR_TIMES is exactly true AND LEO_TOUR_TOOLS=1. Loads the real server.js with stubbed Fastify,
// Anthropic and Twilio. Mocked calendar API, fixed clock: no network, no calls, no texts, no bookings. Fictional 555 callers only.
const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
const LIVE = {
  LEO_APPLY_TEXT_NOW: 'true', LEO_HUMAN_EXT1: 'true', LEO_HUMAN_EXT1_PHRASES_ES: 'true',
  LEO_HUMAN_EXT1_RESIDENT: 'true', LEO_NONLEAD_TAG: 'true', LEO_NO_GUESS_FEATURES: 'true',
  LEO_OFFER_CAP: 'true', LEO_RESIDENT_ALREADY: 'true', LEO_TOUR_TOOLS: '1'
};
const ON = Object.assign({}, LIVE, { LEO_TWO_TOUR_TIMES: 'true', AI_LEAD_KEY: 'k' });
const OFF = Object.assign({}, LIVE, { LEO_TWO_TOUR_TIMES: 'false', AI_LEAD_KEY: 'k' });
const KEYS = Object.keys(ON);

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function slotOut(s) {
  const d = new Date(s.replace(' ', 'T') + 'Z'); const h = d.getUTCHours(), m = d.getUTCMinutes();
  const t = ((h + 11) % 12 + 1) + ':' + String(m).padStart(2, '0') + (h < 12 ? ' AM' : ' PM');
  return { starts_at: s, when_en: DAYS[d.getUTCDay()] + ', ' + MON[d.getUTCMonth()] + ' ' + d.getUTCDate() + ' at ' + t, when_es: 'el ' + DIAS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' de ' + MES[d.getUTCMonth()] + ' a las ' + t };
}
function calendar({ today = '2026-12-02', from = '16:30' } = {}) {
  const day = ymd => {
    const dow = new Date(ymd + 'T12:00:00Z').getUTCDay();
    if (dow === 0 || dow === 6 || ymd < today) return [];
    const out = [];
    for (let mm = 9 * 60; mm <= 16 * 60 + 30; mm += 30) {
      const hm = String(Math.floor(mm / 60)).padStart(2, '0') + ':' + String(mm % 60).padStart(2, '0');
      if (ymd === today && hm < from) continue;
      out.push(ymd + ' ' + hm + ':00');
    }
    return out;
  };
  const add = (ymd, n) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  return body => {
    if (body.action !== 'slots') return { ok: false, error: 'unexpected ' + body.action };
    const filt = list => list.filter(s => { const hm = s.slice(11, 16); if (body.part === 'morning' && hm >= '12:00') return false; if (body.part === 'afternoon' && hm < '12:00') return false; if (body.after && hm < body.after) return false; return true; });
    if (body.date) {
      const s = filt(day(body.date));
      if (s.length) return { ok: true, date: body.date, slots: s.slice(0, 3).map(slotOut), reason: null, next: null };
      for (let i = 1; i < 22; i++) { const y = add(body.date, i), t = day(y); if (t.length) return { ok: true, date: body.date, slots: [], reason: { reason: 'closed' }, next: { date: y, slots: t.slice(0, 3).map(slotOut) } }; }
      return { ok: true, date: body.date, slots: [], reason: { reason: 'closed' }, next: null };
    }
    return { ok: true, date: today, slots: day(today).slice(0, 3).map(slotOut) };
  };
}

function load(env, fetchImpl) {
  const saved = {};
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, env);
  const fakeApp = { register() { return this; }, get() { return this; }, post() { return this; }, listen() {} };
  const stubs = {
    fastify: function () { return fakeApp; },
    '@fastify/websocket': function () {},
    '@fastify/formbody': function () {},
    '@anthropic-ai/sdk': class { constructor() { this.messages = { create: async () => { throw new Error('stubbed'); }, stream: () => { throw new Error('stubbed'); } }; } },
    twilio: function () { return { messages: { create: async () => ({ sid: 'SMtest' }) } }; }
  };
  const orig = Module._load;
  Module._load = function (r) { return Object.prototype.hasOwnProperty.call(stubs, r) ? stubs[r] : orig.apply(this, arguments); };
  const tmp = path.join(os.tmpdir(), 'mattgab-voice-d20261202-06-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.js');
  const clockMs = Date.parse('2026-12-02T21:19:00Z'); // 2:19 PM Arizona
  fs.writeFileSync(tmp, `Date.now = () => ${clockMs};\n` + src + `
module.exports = { leoTourStateHint_, leoTourExec_, leoTwoTimesOn_, leoTwoTimesSkip_, leoTourPromptBlock_ };
`);
  const prevFetch = global.fetch;
  if (fetchImpl) global.fetch = fetchImpl;
  const q = [console.log, console.error, console.warn];
  console.log = console.error = console.warn = () => {};
  let api;
  try {
    delete require.cache[tmp];
    api = require(tmp);
  } finally {
    Module._load = orig;
    [console.log, console.error, console.warn] = q;
    try { fs.unlinkSync(tmp); } catch (e) {}
  }
  api.dispose = function () {
    if (prevFetch === undefined) delete global.fetch; else global.fetch = prevFetch;
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  };
  return api;
}

function fakeFetch(answer) {
  const calls = [];
  const fn = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    return { status: 200, json: async () => answer(body) };
  };
  fn.calls = calls; return fn;
}

const NMF = { key: 'nmfa', phone: '602-997-2928 extension 1', name: 'North Mountain Foothills Apartments' };
const WS = { key: 'windsong', phone: '602-997-2928 extension 2', name: 'WindSong Apartments' };
const U = c => ({ role: 'user', content: c });
const A = c => ({ role: 'assistant', content: c });
function sess(turns, extra = {}) {
  return Object.assign({ from: '+16025550199', property: extra.property || NMF, isSpanish: !!extra.isSpanish, conversation: [{ role: 'system', content: 'x' }].concat(turns) }, extra);
}
function nudged(api, s) { return /TWO TIMES:/.test(api.leoTourStateHint_(s)); }

const CALLERS = {
  'prospect EN': [U('Hi, do you have any two bedrooms available?')],
  'prospect ES': [U('Hola, quiero ver un apartamento de una recámara.')],
  'resident': [U("I'm a current resident and my AC is out")],
  'maintenance': [U('My sink is leaking and flooding the kitchen, I need maintenance')],
  'vendor': [U("Hi, this is Mike with ABC Plumbing, I'm calling about an invoice for work we did")],
  'agency': [U("I'm a caseworker with the county housing authority calling about a voucher")],
  'enforcement agency': [U("I'm calling from Phoenix code enforcement about a complaint at one of your properties")],
  'former resident': [U('I used to live there and I have a question about my balance')],
};

describe('D-20261202-06', { concurrency: 1 }, () => {
  const dangling = [];
  const take = (api) => { dangling.push(api); return api; };
  test.afterEach(() => { while (dangling.length) { const a = dangling.pop(); if (a && a.dispose) a.dispose(); } });
test('T1 switch off (today): no two-times reminder, tour_two_times is unknown, D-07 prompt, skip helper still classifies', async () => {
  const f = fakeFetch(calendar());
  const api = take(load(OFF, f));
  assert.equal(api.leoTwoTimesOn_(), false);
  const p = api.leoTourPromptBlock_(NMF);
  assert.match(p, /Offer it simply: "I can book a time for you right now, or text you our tour link/);
  assert.ok(!/D-20261202-06/.test(p));
  for (const [name, turns] of Object.entries(CALLERS)) {
    const s = sess(turns, { isSpanish: /ES/.test(name) });
    assert.equal(nudged(api, s), false, name + ' must not see the reminder while the switch is off');
  }
  const r = await api.leoTourExec_(sess(CALLERS['prospect EN']), 'tour_two_times', {});
  assert.equal(r.error, 'unknown_tool');
  assert.equal(f.calls.length, 0, 'no calendar read while the switch is off');
  assert.equal(api.leoTwoTimesSkip_(sess(CALLERS.resident)), true);
  assert.equal(api.leoTwoTimesSkip_(sess(CALLERS['prospect EN'])), false);
});

test('T2 switch on: prospect EN and ES get the reminder; non-prospects do not', () => {
  const api = take(load(ON, fakeFetch(calendar())));
  assert.equal(api.leoTwoTimesOn_(), true);
  assert.match(api.leoTourPromptBlock_(NMF), /The two-times reminder is also skipped in code for those callers, and for a former resident, sales, test or spam caller \(D-20261202-06\)/);
  assert.ok(!/—|–/.test(api.leoTourPromptBlock_(NMF)));
  const expectNudge = { 'prospect EN': true, 'prospect ES': true, resident: false, maintenance: false, vendor: false, agency: false, 'enforcement agency': false, 'former resident': false };
  for (const [name, turns] of Object.entries(CALLERS)) {
    const s = sess(turns, { isSpanish: /ES/.test(name), property: /ES/.test(name) ? WS : NMF });
    assert.equal(api.leoTwoTimesSkip_(s), !expectNudge[name], name + ' skip=' + api.leoTwoTimesSkip_(s));
    assert.equal(nudged(api, s), expectNudge[name], name + ' nudge=' + nudged(api, s));
  }
});

test('T3 switch on: tour_two_times is refused for resident, maintenance, vendor and agency (no calendar read)', async () => {
  const f = fakeFetch(calendar());
  const api = take(load(ON, f));
  for (const name of ['resident', 'maintenance', 'vendor', 'agency', 'enforcement agency', 'former resident']) {
    const before = f.calls.length;
    const r = await api.leoTourExec_(sess(CALLERS[name]), 'tour_two_times', {});
    assert.deepEqual(r, { ok: false, error: 'not_a_prospect' }, name);
    assert.equal(f.calls.length, before, name + ' must not hit the calendar');
  }
});

test('T4 real server.js replay, prospect EN: two times on different days, a bare yes is not a booking, read-back plus yes books', async () => {
  const cal = calendar();
  const book = [];
  const f = fakeFetch(b => { if (b.action === 'book') { book.push(b); return { ok: true, tour_ref: 9, starts_at: b.starts_at, when_en: 'Friday, December 4 at 2:00 PM', when_es: 'el viernes 4 de diciembre a las 2:00 PM' }; } return cal(b); });
  const api = take(load(ON, f));
  const s = sess([U('Hi, do you have any two bedrooms available?')]);
  assert.equal(nudged(api, s), true);
  const offered = await api.leoTourExec_(s, 'tour_two_times', {});
  assert.equal(offered.ok, true);
  assert.deepEqual(offered.times.map(t => t.starts_at), ['2026-12-03 10:00:00', '2026-12-04 14:00:00']);
  assert.notEqual(offered.times[0].starts_at.slice(0, 10), offered.times[1].starts_at.slice(0, 10));
  const [a, b] = offered.times;
  s.conversation.push(A('I have ' + a.when_en + ' or ' + b.when_en + '. Which works better for you?'), U('yes'));
  let r = await api.leoTourExec_(s, 'tour_book', { starts_at: b.starts_at, first_name: 'Ana', bedrooms: 2, caller_confirmed: true });
  assert.equal(r.error, 'confirm_first');
  assert.equal(book.length, 0);
  s.conversation.push(A('Thanks, Ana. So that is North Mountain Foothills on ' + b.when_en + '. Shall I book that for you?'), U('Yes please.'));
  r = await api.leoTourExec_(s, 'tour_book', { starts_at: b.starts_at, first_name: 'Ana', bedrooms: 2, caller_confirmed: true });
  assert.equal(r.ok, true);
  assert.equal(book.length, 1);
  assert.equal(book[0].starts_at, '2026-12-04 14:00:00');
  assert.equal(book[0].phone, '+16025550199');
  assert.equal(book[0].language, 'en');
  assert.equal(book[0].bedrooms, 2);
  assert.ok(!/—|–/.test('I have ' + a.when_en + ' or ' + b.when_en + '. Which works better for you?'));
});

test('T5 real server.js replay, prospect ES: two times, read-back plus sí books', async () => {
  const cal = calendar();
  const book = [];
  const f = fakeFetch(b => { if (b.action === 'book') { book.push(b); return { ok: true, tour_ref: 9, starts_at: b.starts_at, when_en: 'Thursday, December 3 at 10:00 AM', when_es: 'el jueves 3 de diciembre a las diez de la mañana' }; } return cal(b); });
  const api = take(load(ON, f));
  const s = sess([U('Hola, quiero ver un apartamento de una recámara.')], { isSpanish: true, property: WS });
  assert.equal(nudged(api, s), true);
  const offered = await api.leoTourExec_(s, 'tour_two_times', {});
  assert.equal(offered.times.length, 2);
  const a = offered.times[0];
  s.conversation.push(A('Tengo ' + a.when_es + ' o ' + offered.times[1].when_es + '. ¿Cuál le queda mejor?'), U('El primero.'));
  s.conversation.push(A('Gracias, Rosa. Entonces WindSong, ' + a.when_es + '. ¿Se lo reservo?'), U('Sí.'));
  const r = await api.leoTourExec_(s, 'tour_book', { starts_at: a.starts_at, first_name: 'Rosa', bedrooms: 1, caller_confirmed: true });
  assert.equal(r.ok, true);
  assert.equal(book.length, 1);
  assert.equal(book[0].starts_at, '2026-12-03 10:00:00');
  assert.equal(book[0].language, 'es');
  assert.equal(book[0].bedrooms, 1);
});

test('T6 a housing-authority caseworker placing a client is a leasing referral: they still get the two-times offer', async () => {
  const f = fakeFetch(calendar());
  const api = take(load(ON, f));
  const s = sess([U("I'm a caseworker with the county housing authority. I have a client looking for a two bedroom.")]);
  assert.equal(api.leoTwoTimesSkip_(s), false, 'a placement referral is a prospect');
  assert.equal(nudged(api, s), true);
  const r = await api.leoTourExec_(s, 'tour_two_times', {});
  assert.equal(r.ok, true);
  assert.equal(r.times.length, 2);
});

});
