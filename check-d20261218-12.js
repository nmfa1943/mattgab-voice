// D-20261218-12: holiday closures. Closed Fri Dec 25 2026 and Fri Jan 1 2027 only; Sat Dec 26 and Sat Jan 2 open
// (NMF 9 AM to 12 PM, WindSong 10 AM to 3 PM). Loads the real server.js with stubbed Fastify, Anthropic and Twilio. No network.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
function load(env) {
  const saved = {};
  for (const k of ['LEO_NMF_SATURDAY_HOURS', 'LEO_NMF_SATURDAY_CLOSED', 'LEO_OFFICE_HOLIDAYS']) { saved[k] = process.env[k]; delete process.env[k]; }
  for (const [k, v] of Object.entries(env || {})) process.env[k] = v;
  const fakeApp = { register() { return this; }, get() { return this; }, post() { return this; }, listen() {} };
  const stubs = {
    fastify: function Fastify() { return fakeApp; },
    '@fastify/websocket': function () {},
    '@fastify/formbody': function () {},
    '@anthropic-ai/sdk': class Anthropic { constructor() { this.messages = { create: async () => { throw new Error('stubbed'); }, stream: () => { throw new Error('stubbed'); } }; } },
    twilio: function () { return {}; },
  };
  const orig = Module._load;
  Module._load = function (request) { if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request]; return orig.apply(this, arguments); };
  const tmp = path.join(os.tmpdir(), 'mattgab-voice-d20261218-12-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.js');
  fs.writeFileSync(tmp, src + '\nmodule.exports = { OFFICE_HOURS, officeStatusNow_, officeHolidayOn_, NMF_SATURDAY_CLOSED_, OFFICE_HOLIDAYS };\n');
  if (!fs.existsSync(path.join(os.tmpdir(), 'collections-callback.js'))) fs.copyFileSync(path.join(__dirname, 'collections-callback.js'), path.join(os.tmpdir(), 'collections-callback.js'));
  const warns = []; const origErr = console.error; console.error = (...a) => warns.push(a.join(' '));
  try { return Object.assign(require(tmp), { warns }); }
  finally {
    console.error = origErr; Module._load = orig; fs.unlinkSync(tmp);
    for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
const phx = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, h + 7, mi || 0);

test('defaults: Jan 1 2027 is a shared holiday, Dec 25 stays Christmas, no NMF Saturday closures', () => {
  const a = load();
  assert.deepEqual(a.OFFICE_HOLIDAYS.shared, ['2027-01-01']);
  assert.deepEqual(a.NMF_SATURDAY_CLOSED_, []);
  for (const p of ['nmf', 'windsong']) {
    assert.equal(a.officeHolidayOn_(p, 2026, 12, 25).key, 'christmas');
    assert.equal(a.officeHolidayOn_(p, 2027, 1, 1).key, 'date');
    assert.equal(a.officeHolidayOn_(p, 2026, 12, 26), null);
    assert.equal(a.officeHolidayOn_(p, 2027, 1, 2), null);
  }
});

test('Dec 25: both offices closed all day; next opening Sat Dec 26 (NMF 9 AM, WindSong 10 AM)', () => {
  const a = load();
  const n = a.officeStatusNow_('nmf', phx(2026, 12, 25, 11, 0));
  assert.equal(n.state, 'holiday');
  assert.equal(n.en, 'Today the office is closed all day for Christmas Day. It opens tomorrow at nine A M.');
  const w = a.officeStatusNow_('windsong', phx(2026, 12, 25, 11, 0));
  assert.equal(w.state, 'holiday');
  assert.equal(w.en, 'Today the office is closed all day for Christmas Day. It opens tomorrow at ten A M.');
});

test('Jan 1: both offices closed all day; next opening Sat Jan 2 (NMF 9 AM, WindSong 10 AM)', () => {
  const a = load();
  for (const h of [8, 11, 16]) {
    assert.equal(a.officeStatusNow_('nmf', phx(2027, 1, 1, h, 0)).state, 'holiday');
    assert.equal(a.officeStatusNow_('windsong', phx(2027, 1, 1, h, 0)).state, 'holiday');
  }
  assert.equal(a.officeStatusNow_('nmf', phx(2027, 1, 1, 11, 0)).en, 'Today the office is closed all day for the holiday. It opens tomorrow at nine A M.');
  assert.equal(a.officeStatusNow_('windsong', phx(2027, 1, 1, 11, 0)).en, 'Today the office is closed all day for the holiday. It opens tomorrow at ten A M.');
  assert.match(a.officeStatusNow_('nmf', phx(2027, 1, 1, 11, 0)).es, /cerrada todo el día por el día festivo\. Abre mañana a las nueve/);
});

test('Sat Dec 26 and Sat Jan 2: NMF open 9 AM to 12 PM, WindSong open 10 AM to 3 PM', () => {
  const a = load();
  for (const [y, mo, d] of [[2026, 12, 26], [2027, 1, 2]]) {
    assert.equal(a.officeStatusNow_('nmf', phx(y, mo, d, 8, 59)).state, 'closed');
    assert.equal(a.officeStatusNow_('nmf', phx(y, mo, d, 9, 0)).state, 'open');
    assert.equal(a.officeStatusNow_('nmf', phx(y, mo, d, 11, 59)).state, 'open');
    assert.equal(a.officeStatusNow_('nmf', phx(y, mo, d, 12, 0)).state, 'closed');
    assert.equal(a.officeStatusNow_('windsong', phx(y, mo, d, 9, 59)).state, 'closed');
    assert.equal(a.officeStatusNow_('windsong', phx(y, mo, d, 10, 0)).state, 'open');
    assert.equal(a.officeStatusNow_('windsong', phx(y, mo, d, 14, 59)).state, 'open');
    assert.equal(a.officeStatusNow_('windsong', phx(y, mo, d, 15, 0)).state, 'closed');
  }
  assert.equal(a.officeStatusNow_('nmf', phx(2026, 12, 19, 10, 0)).state, 'open');   // regular NMF Saturday 9 to 12
});

test('normal weekdays and Sundays unchanged: Dec 24, Dec 28, Dec 31, Jan 4 open; Dec 27 and Jan 3 closed', () => {
  const a = load();
  for (const p of ['nmf', 'windsong']) {
    for (const [y, mo, d] of [[2026, 12, 24], [2026, 12, 28], [2026, 12, 31], [2027, 1, 4]]) assert.equal(a.officeStatusNow_(p, phx(y, mo, d, 10, 0)).state, 'open', p + ' ' + [y, mo, d]);
    for (const [y, mo, d] of [[2026, 12, 27], [2027, 1, 3]]) assert.equal(a.officeStatusNow_(p, phx(y, mo, d, 10, 0)).state, 'closed');
  }
  assert.equal(a.officeStatusNow_('nmf', phx(2026, 12, 24, 17, 30)).state, 'appointment');
});

test('NMF Saturday hours still say 9 AM to 12 PM, not by appointment', () => {
  const a = load();
  assert.match(a.OFFICE_HOURS.nmf.en, /Saturdays we're open from nine A M to noon/);
  assert.deepEqual(a.OFFICE_HOURS.nmf.schedule.saturday, [9, 12]);
});

test('DEPLOY NOTE: today\'s Railway value LEO_NMF_SATURDAY_CLOSED=2026-12-26,2027-01-02 would keep NMF closed those Saturdays; none (or unset) opens them', () => {
  const keep = load({ LEO_NMF_SATURDAY_CLOSED: '2026-12-26,2027-01-02' });
  assert.equal(keep.officeStatusNow_('nmf', phx(2026, 12, 26, 10, 0)).state, 'holiday');
  assert.equal(keep.officeStatusNow_('nmf', phx(2027, 1, 2, 10, 0)).state, 'holiday');
  for (const v of ['none', undefined]) {
    const a = load(v === undefined ? {} : { LEO_NMF_SATURDAY_CLOSED: v });
    assert.equal(a.officeStatusNow_('nmf', phx(2026, 12, 26, 10, 0)).state, 'open');
    assert.equal(a.officeStatusNow_('nmf', phx(2027, 1, 2, 10, 0)).state, 'open');
  }
});
