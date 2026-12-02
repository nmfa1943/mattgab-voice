// D-20261202-05 (STAGED, not deployed): Leo offers TWO specific open tour times first, books the pick, tour link only as the fallback.
// Off unless LEO_TWO_TOUR_TIMES is exactly true AND LEO_TOUR_TOOLS=1 (and the lead key). Mocked model, mocked calendar API, fixed clock:
// no network, no calls, no texts, no bookings. Fictional 555 callers only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
const B = '// --- BEGIN LEO TOUR TOOLS', E = '// --- END LEO TOUR TOOLS ---';
const block = src.slice(src.indexOf(B), src.indexOf(E));
const ca = src.slice(src.indexOf('function isConsentAffirmative'), src.indexOf('\n}\n', src.indexOf('function isConsentAffirmative')) + 3);
const EXPORTS = ['leoTourToolsOn_', 'leoTwoTimesOn_', 'leoTourToolDefs_', 'LEO_TOUR_TOOL_DEFS', 'leoTourPromptBlock_', 'leoTourSystemPrompt_', 'leoTourStateHint_',
  'leoTourTwoTimes_', 'leoTourExec_', 'runLeoTourTurn_', 'leoTourGuardClaims_', 'leoTourPrevNamesOtherOffer_'];
const ON = { LEO_TOUR_TOOLS: '1', LEO_TWO_TOUR_TIMES: 'true' };
// Phoenix wall clock "YYYY-MM-DD HH:MM" -> fixed Date.now()
function clock(phx) { const t = Date.parse(phx.replace(' ', 'T') + ':00Z') + 7 * 3600 * 1000; return class extends Date { static now() { return t; } }; }
function load({ env = {}, key = 'k', anthropic = null, fetchImpl = null, now = '2026-12-02 09:00', resident = null } = {}) {
  const pre = resident ? 'function currentResidentCall_(c) { return (c || []).some(m => m.role === "user" && ' + resident + '.test(m.content)); }\n' : '';
  const f = new Function('process', 'AI_LEAD_KEY', 'anthropic', 'fetch', 'Date', pre + ca + block + '\nreturn {' + EXPORTS.join(',') + '};');
  return f({ env }, key, anthropic, fetchImpl, clock(now));
}
// Fake leo-tour-api.php "slots": same rules as mg_leo_tour_slots (filter on the asked date, max 3, else the next open day unfiltered).
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function slotOut(s) {
  const d = new Date(s.replace(' ', 'T') + 'Z'); const h = d.getUTCHours(), m = d.getUTCMinutes();
  const t = ((h + 11) % 12 + 1) + ':' + String(m).padStart(2, '0') + (h < 12 ? ' AM' : ' PM');
  return { starts_at: s, when_en: DAYS[d.getUTCDay()] + ', ' + MON[d.getUTCMonth()] + ' ' + d.getUTCDate() + ' at ' + t, when_es: 'el ' + DIAS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' de ' + MES[d.getUTCMonth()] + ' a las ' + t };
}
function calendar({ today = '2026-12-02', from = '09:00', taken = [], closed = [] } = {}) {
  // NMF: Mon-Fri 9:00-16:30 every 30 min, Saturday by appointment, Sunday closed; 'from' = first start allowed today (2-hour notice)
  const day = ymd => {
    const dow = new Date(ymd + 'T12:00:00Z').getUTCDay();
    if (dow === 0 || dow === 6 || closed.includes(ymd) || ymd < today) return [];
    const out = [];
    for (let mm = 9 * 60; mm <= 16 * 60 + 30; mm += 30) {
      const hm = String(Math.floor(mm / 60)).padStart(2, '0') + ':' + String(mm % 60).padStart(2, '0');
      if (ymd === today && hm < from) continue;
      const s = ymd + ' ' + hm + ':00'; if (!taken.includes(s)) out.push(s);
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
    for (let i = 0; i < 22; i++) { const y = add(today, i), t = day(y); if (t.length) return { ok: true, date: y, slots: t.slice(0, 3).map(slotOut) }; }
    return { ok: true, date: null, slots: [], reason: { reason: 'none_open' } };
  };
}
function fakeFetch(answer) {
  const calls = [];
  const fn = async (url, opts) => { const body = JSON.parse(opts.body); calls.push(body); return { status: 200, json: async () => answer(body) }; };
  fn.calls = calls; return fn;
}
const NMF = { key: 'nmfa', phone: '602-997-2928 extension 1', name: 'North Mountain Foothills Apartments' };
function sess(conv, extra = {}) { return Object.assign({ from: '+16025550101', property: NMF, isSpanish: false, conversation: [{ role: 'system', content: 'x' }].concat(conv) }, extra); }

test('T1 off by default; on only with LEO_TWO_TOUR_TIMES=true AND LEO_TOUR_TOOLS=1 AND the lead key', () => {
  assert.equal(load().leoTwoTimesOn_(), false);
  assert.equal(load({ env: { LEO_TWO_TOUR_TIMES: 'true' } }).leoTwoTimesOn_(), false, 'needs the tour tools');
  assert.equal(load({ env: ON }).leoTwoTimesOn_(), true);
  assert.equal(load({ env: ON, key: '' }).leoTwoTimesOn_(), false);
  assert.equal(load({ env: { LEO_TOUR_TOOLS: '1', LEO_TWO_TOUR_TIMES: '1' } }).leoTwoTimesOn_(), false, 'only the exact word true');
});

test('T2 off = the D-20261125-07 prompt, tools and state hint exactly (live today: LEO_TOUR_TOOLS=1 only)', async () => {
  const m = load({ env: { LEO_TOUR_TOOLS: '1' } });
  const p = m.leoTourPromptBlock_(NMF);
  assert.match(p, /Offer it simply: "I can book a time for you right now, or text you our tour link\. Which would you prefer\?"/);
  assert.match(p, /- Times come ONLY from tour_find_times\. Never invent/);
  assert.ok(!/TWO TIMES|tour_two_times|D-20261202-05/.test(p));
  assert.strictEqual(m.leoTourToolDefs_(), m.LEO_TOUR_TOOL_DEFS);
  assert.deepEqual(m.LEO_TOUR_TOOL_DEFS.map(t => t.name), ['tour_find_times', 'tour_book', 'tour_find_booking', 'tour_reschedule', 'tour_cancel']);
  assert.ok(!/TWO TIMES/.test(m.leoTourStateHint_(sess([]))));
  const r = await m.leoTourExec_(sess([]), 'tour_two_times', {});
  assert.equal(r.error, 'unknown_tool');
});

test('T3 on: prompt says two times first (EN and ES lines), link only as fallback, never for residents, never invented', () => {
  const m = load({ env: ON });
  const p = m.leoTourPromptBlock_(NMF);
  assert.match(p, /TWO TIMES FIRST \(D-20261202-05\)/);
  assert.match(p, /"I have \[when_en of the first\] or \[when_en of the second\]\. Which works better for you\?"/);
  assert.match(p, /"Tengo \[when_es del primero\] o \[when_es del segundo\]\. ¿Cuál le queda mejor\?"/);
  assert.match(p, /Offer the tour link ONLY if no time works/);
  assert.match(p, /Never offer tour times to a current resident, a maintenance caller, a vendor or an agency/);
  assert.match(p, /Never offer a time the tool did not give/);
  assert.match(p, /ONLY from tour_find_times or tour_two_times/);
  assert.match(p, /READ BACK, THEN CONFIRM/);
  assert.ok(!p.includes('Offer it simply'));
  assert.ok(!/—|–/.test(p), 'no em or en dashes');
  assert.ok(!/special|concession|deposit|section 8|move-in total|comfy/i.test(p));
  const defs = m.leoTourToolDefs_();
  assert.deepEqual(defs.map(t => t.name), ['tour_find_times', 'tour_book', 'tour_find_booking', 'tour_reschedule', 'tour_cancel', 'tour_two_times']);
  assert.ok(!/"phone"|income|budget|credit|employ|background|ssn/i.test(JSON.stringify(defs[5])));
});

test('T4 two times: Wed 9:00 AM -> Wed 10:00 AM and Thu 2:00 PM (real calendar rules, 2 API reads, no phone sent)', async () => {
  const f = fakeFetch(calendar({ today: '2026-12-02', from: '11:00' }));
  const m = load({ env: ON, fetchImpl: f, now: '2026-12-02 09:00' });
  const r = await m.leoTourTwoTimes_('nmf', { ymd: '2026-12-02', hm: '09:00' });
  assert.deepEqual(r.times.map(t => t.starts_at), ['2026-12-02 11:00:00', '2026-12-03 14:00:00']);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.calls[0], { action: 'slots', property: 'nmf', date: '2026-12-02', part: '', after: '10:00' });
  assert.deepEqual(f.calls[1], { action: 'slots', property: 'nmf', date: '2026-12-03', part: 'afternoon', after: '14:00' });
  assert.ok(f.calls.every(c => !('phone' in c)));
});

test('T5 after noon today is skipped: Wed 2:19 PM -> Thu 10:00 AM and Fri 2:00 PM', async () => {
  const f = fakeFetch(calendar({ today: '2026-12-02', from: '16:30' }));
  const r = await load({ env: ON, fetchImpl: f }).leoTourTwoTimes_('nmf', { ymd: '2026-12-02', hm: '14:19' });
  assert.deepEqual(r.times.map(t => t.starts_at), ['2026-12-03 10:00:00', '2026-12-04 14:00:00']);
  assert.equal(r.times[0].when_en, 'Thursday, December 3 at 10:00 AM');
  assert.equal(r.times[1].when_es, 'el viernes 4 de diciembre a las 2:00 PM');
});

test('T6 weekend and holiday: Fri 1 PM at NMF -> Mon 10 AM and Tue 2 PM; Christmas skipped', async () => {
  let f = fakeFetch(calendar({ today: '2026-12-04', from: '15:00' }));
  let r = await load({ env: ON, fetchImpl: f }).leoTourTwoTimes_('nmf', { ymd: '2026-12-04', hm: '13:00' });
  assert.deepEqual(r.times.map(t => t.starts_at), ['2026-12-07 09:00:00', '2026-12-08 14:00:00'], 'Saturday is closed, so the API gives Monday (first time of the next open day)');
  f = fakeFetch(calendar({ today: '2026-12-24', from: '09:00', closed: ['2026-12-25'] }));
  r = await load({ env: ON, fetchImpl: f }).leoTourTwoTimes_('nmf', { ymd: '2026-12-24', hm: '08:00' });
  assert.deepEqual(r.times.map(t => t.starts_at), ['2026-12-24 10:00:00', '2026-12-28 09:00:00'], 'Christmas Day and the weekend skipped');
});

test('T7 B falls back to the same day an hour later when the next days are full; one time when only one; none; API down', async () => {
  const cal = calendar({ today: '2026-12-02', from: '09:00' });
  let f = fakeFetch(b => b.date === '2026-12-02' ? cal(b) : { ok: true, date: b.date, slots: [], reason: { reason: 'full' }, next: null });   // nothing open after today in the window
  let r = await load({ env: ON, fetchImpl: f }).leoTourTwoTimes_('nmf', { ymd: '2026-12-02', hm: '08:30' });
  assert.deepEqual(r.times.map(t => t.starts_at), ['2026-12-02 10:00:00', '2026-12-02 11:00:00']);
  f = fakeFetch(b => b.date === '2026-12-02' ? { ok: true, date: '2026-12-02', slots: [slotOut('2026-12-02 16:30:00')] } : { ok: true, date: b.date, slots: [], next: null });
  r = await load({ env: ON, fetchImpl: f }).leoTourTwoTimes_('nmf', { ymd: '2026-12-02', hm: '08:30' });
  assert.deepEqual(r.times.map(t => t.starts_at), ['2026-12-02 16:30:00'], 'only one open time: one offered');
  f = fakeFetch(() => ({ ok: true, date: null, slots: [], reason: { reason: 'closed' }, next: null }));
  r = await load({ env: ON, fetchImpl: f }).leoTourTwoTimes_('nmf', { ymd: '2026-12-02', hm: '08:30' });
  assert.deepEqual(r, { ok: true, times: [], reason: 'none_open' });
  f = fakeFetch(() => ({ ok: false, error: 'stopped' }));
  r = await load({ env: ON, fetchImpl: f }).leoTourTwoTimes_('nmf', { ymd: '2026-12-02', hm: '08:30' });
  assert.deepEqual(r, { ok: false, error: 'unavailable' });
  const down = async () => { throw new Error('network'); };
  r = await load({ env: ON, fetchImpl: down }).leoTourTwoTimes_('nmf', { ymd: '2026-12-02', hm: '08:30' });
  assert.equal(r.ok, false);
});

test('T8 exec tour_two_times records the offer; the state hint nudges until offered or booked, never on a resident call', async () => {
  const f = fakeFetch(calendar({ today: '2026-12-02', from: '11:00' }));
  const m = load({ env: ON, fetchImpl: f, now: '2026-12-02 09:00', resident: '/current resident/i' });
  const s = sess([{ role: 'user', content: 'Do you have two bedrooms?' }]);
  assert.match(m.leoTourStateHint_(s), /TWO TIMES: you have not offered two tour times on this call yet/);
  const r = await m.leoTourExec_(s, 'tour_two_times', {});
  assert.equal(r.times.length, 2);
  assert.equal(s.tourState.offered.length, 2);
  assert.equal(s.tourState.twoOffered, true);
  assert.ok(!/TWO TIMES:/.test(m.leoTourStateHint_(s)));
  assert.match(m.leoTourStateHint_(s), /Times you last offered: 2026-12-02 11:00:00 = "Wednesday, December 2 at 11:00 AM"; 2026-12-03 14:00:00/);
  const res = sess([{ role: 'user', content: "I'm a current resident, my sink is leaking" }]);
  assert.ok(!/TWO TIMES:/.test(m.leoTourStateHint_(res)), 'resident call: no nudge');
  const booked = sess([]); booked.tourState = { offered: [], found: [], booked: { when_en: 'x' }, okThisTurn: [] };
  assert.ok(!/TWO TIMES:/.test(m.leoTourStateHint_(booked)));
});

test('T9 a bare yes to the two-time line does not book; a read-back of ONE time plus yes books it (EN and ES)', async () => {
  const cal = calendar({ today: '2026-12-02', from: '16:30' });
  const book = [];
  const f = fakeFetch(b => { if (b.action === 'book') { book.push(b); return { ok: true, tour_ref: 9, starts_at: b.starts_at, when_en: 'Friday, December 4 at 2:00 PM', when_es: 'el viernes 4 de diciembre a las 2:00 PM' }; } return cal(b); });
  const m = load({ env: ON, fetchImpl: f, now: '2026-12-02 14:19' });
  const s = sess([]); await m.leoTourExec_(s, 'tour_two_times', {});
  const [A, B2] = s.tourState.offered;
  s.conversation.push({ role: 'assistant', content: 'I have ' + A.when_en + ' or ' + B2.when_en + '. Which works better for you?' }, { role: 'user', content: 'yes' });
  let r = await m.leoTourExec_(s, 'tour_book', { starts_at: A.starts_at, first_name: 'Ana', bedrooms: 2, caller_confirmed: true });
  assert.equal(r.error, 'confirm_first'); assert.equal(book.length, 0);
  s.conversation.push({ role: 'assistant', content: 'Great. So that is North Mountain Foothills on ' + B2.when_en + '. Shall I book that for you?' }, { role: 'user', content: 'yes please' });
  r = await m.leoTourExec_(s, 'tour_book', { starts_at: B2.starts_at, first_name: 'Ana', bedrooms: 2, caller_confirmed: true });
  assert.equal(r.ok, true); assert.equal(book.length, 1); assert.equal(book[0].phone, '+16025550101'); assert.equal(book[0].starts_at, '2026-12-04 14:00:00');
  // Spanish
  const es = sess([], { isSpanish: true }); await m.leoTourExec_(es, 'tour_two_times', {});
  const [a, b] = es.tourState.offered;
  es.conversation.push({ role: 'assistant', content: 'Tengo ' + a.when_es + ' o ' + b.when_es + '. ¿Cuál le queda mejor?' }, { role: 'user', content: 'sí' });
  r = await m.leoTourExec_(es, 'tour_book', { starts_at: a.starts_at, first_name: 'Ana', bedrooms: 1, caller_confirmed: true });
  assert.equal(r.error, 'confirm_first');
  es.conversation.push({ role: 'assistant', content: 'Perfecto. North Mountain Foothills, ' + a.when_es + '. ¿Se lo reservo?' }, { role: 'user', content: 'sí, por favor' });
  r = await m.leoTourExec_(es, 'tour_book', { starts_at: a.starts_at, first_name: 'Ana', bedrooms: 1, caller_confirmed: true });
  assert.equal(r.ok, true); assert.equal(book[1].language, 'es');
});

test('T10 off: the same bare yes follows the D-07 rule unchanged (no new guard on the live path)', async () => {
  const cal = calendar({ today: '2026-12-02', from: '16:30' });
  const book = [];
  const f = fakeFetch(b => { if (b.action === 'book') { book.push(b); return { ok: true, tour_ref: 9, starts_at: b.starts_at, when_en: 'w', when_es: 'w' }; } return cal(b); });
  const m = load({ env: { LEO_TOUR_TOOLS: '1' }, fetchImpl: f, now: '2026-12-02 14:19' });
  const s = sess([]); await m.leoTourExec_(s, 'tour_find_times', { date: '2026-12-03' });
  const A = s.tourState.offered[0];
  s.conversation.push({ role: 'assistant', content: 'I have ' + A.when_en + '. Shall I book that?' }, { role: 'user', content: 'yes' });
  const r = await m.leoTourExec_(s, 'tour_book', { starts_at: A.starts_at, first_name: 'Ana', bedrooms: 2, caller_confirmed: true });
  assert.equal(r.ok, true);
  assert.equal(m.leoTourPrevNamesOtherOffer_(s, A.starts_at), false);
});

test('T11 a full turn: the model gets tour_two_times only when on, the spoken line has the two real times, claim guard still works', async () => {
  const cal = calendar({ today: '2026-12-02', from: '16:30' });
  const f = fakeFetch(cal);
  const seen = [];
  const anthropic = { messages: { create: async (req) => {
    seen.push(req.tools.map(t => t.name));
    const last = req.messages[req.messages.length - 1];
    if (Array.isArray(last.content) && last.content[0].type === 'tool_result') {
      const out = JSON.parse(last.content[0].content);
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'I have ' + out.times[0].when_en + ' or ' + out.times[1].when_en + '. Which works better for you?' }] };
    }
    return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'tour_two_times', input: {} }] };
  } } };
  const m = load({ env: ON, anthropic, fetchImpl: f, now: '2026-12-02 14:19' });
  const s = sess([{ role: 'user', content: 'I want to see a two bedroom' }]);
  const said = await m.runLeoTourTurn_(s, 'SYS', { aborted: false }, () => {});
  assert.equal(said, 'I have Thursday, December 3 at 10:00 AM or Friday, December 4 at 2:00 PM. Which works better for you?');
  assert.ok(seen[0].includes('tour_two_times'));
  assert.ok(!/—|–/.test(said));
  const g = m.leoTourGuardClaims_("You're booked for Thursday.", s);
  assert.equal(g.replaced, true, 'no booking claim without an API ok');
  const off = load({ env: { LEO_TOUR_TOOLS: '1' }, anthropic: { messages: { create: async (req) => { seen.push(req.tools.map(t => t.name)); return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }; } } }, fetchImpl: f });
  await off.runLeoTourTurn_(sess([{ role: 'user', content: 'hi' }]), 'SYS', { aborted: false }, () => {});
  assert.ok(!seen[seen.length - 1].includes('tour_two_times'));
});

test('T12 real server.js (stubbed Fastify, Anthropic, Twilio; no listen, no network): the live resident check removes the nudge', () => {
  const os = require('os'); const Module = require('module');
  const KEYS = ['LEO_TOUR_TOOLS', 'LEO_TWO_TOUR_TIMES', 'AI_LEAD_KEY', 'LEO_RESIDENT_ALREADY'];
  const saved = {}; for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, { LEO_TOUR_TOOLS: '1', LEO_TWO_TOUR_TIMES: 'true', AI_LEAD_KEY: 'k', LEO_RESIDENT_ALREADY: 'true' });
  const fakeApp = { register() { return this; }, get() { return this; }, post() { return this; }, listen() {} };
  const stubs = { fastify: function () { return fakeApp; }, '@fastify/websocket': function () {}, '@fastify/formbody': function () {},
    '@anthropic-ai/sdk': class { constructor() { this.messages = { create: async () => { throw new Error('stubbed'); }, stream: () => { throw new Error('stubbed'); } }; } },
    twilio: function () { return { messages: { create: async () => ({ sid: 'SMtest' }) } }; } };
  const orig = Module._load; Module._load = function (r) { return Object.prototype.hasOwnProperty.call(stubs, r) ? stubs[r] : orig.apply(this, arguments); };
  const tmp = path.join(os.tmpdir(), 'mattgab-voice-d20261202-05-' + process.pid + '.js');
  fs.writeFileSync(tmp, src + '\nmodule.exports = { leoTourStateHint_, leoTwoTimesOn_ };\n');
  const q = [console.log, console.error, console.warn]; console.log = console.error = console.warn = () => {};
  let api;
  try { delete require.cache[tmp]; api = require(tmp); } finally { Module._load = orig; fs.unlinkSync(tmp); [console.log, console.error, console.warn] = q; for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
  assert.equal(api.leoTwoTimesOn_(), true);
  const S = c => ({ from: '+16025550101', property: NMF, isSpanish: false, conversation: [{ role: 'system', content: 'x' }].concat(c) });
  assert.match(api.leoTourStateHint_(S([{ role: 'user', content: 'Do you have any two bedrooms?' }])), /TWO TIMES:/);
  assert.ok(!/TWO TIMES:/.test(api.leoTourStateHint_(S([{ role: 'user', content: "I'm a current resident and my sink is leaking" }]))));
  assert.ok(!/TWO TIMES:/.test(api.leoTourStateHint_(S([{ role: 'user', content: 'Soy residente, tengo una fuga en el baño' }]))));
});
