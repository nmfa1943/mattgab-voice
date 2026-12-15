// D-20261214-05 (STAGED, not deployed): NMF office is open Saturdays 9 AM to 12 PM (Arizona time), effective Sat Dec 19, 2026.
// Loads the real server.js with stubbed Fastify, Anthropic and Twilio. No listen, no network. Fictional data only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');

function load(envValue, closedValue) {
  const key = 'LEO_NMF_SATURDAY_HOURS';
  const saved = process.env[key];
  if (envValue === undefined) delete process.env[key]; else process.env[key] = envValue;
  const ckey = 'LEO_NMF_SATURDAY_CLOSED';
  const csaved = process.env[ckey];
  if (closedValue === undefined) delete process.env[ckey]; else process.env[ckey] = closedValue;
  const fakeApp = { register() { return this; }, get() { return this; }, post() { return this; }, listen() {} };
  const stubs = {
    fastify: function Fastify() { return fakeApp; },
    '@fastify/websocket': function () {},
    '@fastify/formbody': function () {},
    '@anthropic-ai/sdk': class Anthropic { constructor() { this.messages = { create: async () => { throw new Error('stubbed'); }, stream: () => { throw new Error('stubbed'); } }; } },
    twilio: function () { return {}; },
  };
  const orig = Module._load;
  Module._load = function (request) {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
    return orig.apply(this, arguments);
  };
  const tmp = path.join(os.tmpdir(), 'mattgab-voice-d20261214-05-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.js');
  fs.writeFileSync(tmp, src + '\nmodule.exports = { OFFICE_HOURS, hoursFor, officeStatusNow_, parseNmfSaturday_, buildNmfHours_, PROPERTIES, DEFAULT_CONTENT, NMF_SATURDAY_CLOSED_, officeHolidayOn_ };\n');
  const warns = [];
  const origErr = console.error;
  console.error = (...a) => { warns.push(a.join(' ')); };
  try { return Object.assign(require(tmp), { warns }); }
  finally {
    console.error = origErr; Module._load = orig; fs.unlinkSync(tmp);
    if (saved === undefined) delete process.env[key]; else process.env[key] = saved;
    if (csaved === undefined) delete process.env[ckey]; else process.env[ckey] = csaved;
  }
}

// Phoenix local time (UTC-7, no daylight saving) to epoch ms.
const phx = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, h + 7, mi || 0);
// Dec 2026: Fri 18, Sat 19, Sun 20, Mon 21, Fri 25.
const SAT = (h, mi) => phx(2026, 12, 19, h, mi);

const NEW_EN = "Our office is open Monday through Friday, nine A M to five P M, with appointments available from five to six P M. On Saturdays we're open from nine A M to noon, and we're closed on Sundays.";
const NEW_ES = 'Nuestra oficina está abierta de lunes a viernes, de nueve de la mañana a cinco de la tarde, con citas disponibles de cinco a seis de la tarde. Los sábados abrimos de nueve de la mañana al mediodía, y los domingos está cerrada.';
const OLD_EN = "Our office is open Monday through Friday, nine A M to five P M, with appointments available from five to six P M. Saturdays are by appointment, and we're closed on Sundays.";
const OLD_ES = 'Nuestra oficina está abierta de lunes a viernes, de nueve de la mañana a cinco de la tarde, con citas disponibles de cinco a seis de la tarde. Los sábados son con cita previa y los domingos está cerrada.';

test('default (variable unset): NMF Saturday 9 AM to 12 PM in the spoken, written and schedule forms', () => {
  const a = load();
  const n = a.OFFICE_HOURS.nmf;
  assert.equal(n.en, NEW_EN);
  assert.equal(n.es, NEW_ES);
  assert.equal(n.enWritten, 'Mon–Fri 9 AM–5 PM, appointments 5–6 PM; Saturday 9 AM–12 PM; Sunday closed');
  assert.equal(n.esWritten, 'Lun–vie 9 AM–5 PM, citas de 5–6 PM; sábado 9 AM–12 PM; domingo cerrado');
  assert.deepEqual(n.schedule.saturday, [9, 12]);
  assert.equal(n.schedule.saturdayAppt, false);
  assert.deepEqual(n.schedule.weekday, [9, 17]);
  assert.deepEqual(n.schedule.weekdayAppt, [17, 18]);
  assert.equal(n.schedule.sunday, null);
  assert.deepEqual(a.warns, []);
});

test('default: every reader of NMF hours (hoursFor, the NMF phone line, the content fallback) gets the new wording', () => {
  const a = load();
  assert.equal(a.hoursFor('nmf', 'en'), NEW_EN);
  assert.equal(a.hoursFor('North Mountain Foothills Apartments', 'es'), NEW_ES);
  assert.equal(a.hoursFor('nmf', 'en', { written: true }), 'Mon–Fri 9 AM–5 PM, appointments 5–6 PM; Saturday 9 AM–12 PM; Sunday closed');
  assert.equal(a.PROPERTIES['+15206006936'].hours, NEW_EN);
  assert.equal(a.PROPERTIES['+15206006936'].hours_es, NEW_ES);
  assert.equal(a.DEFAULT_CONTENT.properties.nmfa.hours_en, NEW_EN);
  assert.equal(a.DEFAULT_CONTENT.properties.nmfa.hours_es, NEW_ES);
  // a conflicting store string can never override the official wording
  assert.equal(a.hoursFor('nmf', 'en', { store: 'Saturday by appointment only', usingFallback: false }), NEW_EN);
});

test('default: WindSong is unchanged', () => {
  const a = load();
  assert.equal(a.OFFICE_HOURS.windsong.en, 'Monday through Friday, nine A M to five P M, Saturday ten A M to three P M, closed Sunday.');
  assert.equal(a.OFFICE_HOURS.windsong.enWritten, 'Mon–Fri 9 AM–5 PM, Saturday 10 AM–3 PM, Sunday closed');
  assert.deepEqual(a.OFFICE_HOURS.windsong.schedule.saturday, [10, 15]);
  const old = load('appt');
  assert.deepEqual(old.OFFICE_HOURS.windsong, a.OFFICE_HOURS.windsong, 'the NMF setting never touches WindSong');
});

test('default: NMF open right now on Saturday 9:00 to 11:59, closed from 12:00 (Arizona time)', () => {
  const a = load();
  const st = (ms) => a.officeStatusNow_('nmf', ms);
  assert.equal(st(SAT(8, 59)).state, 'closed');
  assert.equal(st(SAT(8, 59)).en, 'Right now the office is closed. It opens today at nine A M.');
  assert.equal(st(SAT(9, 0)).state, 'open');
  assert.equal(st(SAT(9, 0)).en, 'Right now the office is open, until noon.');
  assert.equal(st(SAT(9, 0)).es, 'En este momento la oficina está abierta, hasta el mediodía.');
  assert.equal(st(SAT(11, 59)).state, 'open');
  assert.equal(st(SAT(12, 0)).state, 'closed');
  assert.equal(st(SAT(12, 0)).en, 'Right now the office is closed. It opens Monday at nine A M.');
  assert.equal(st(SAT(12, 0)).es, 'En este momento la oficina está cerrada. Abre el lunes a las nueve de la mañana.');
  assert.doesNotMatch(st(SAT(14, 0)).en, /appointment/);
  assert.equal(st(SAT(14, 0)).state, 'closed');
});

test('default: Saturday before opening says it opens today at nine; Friday evening says tomorrow at nine; Sunday opens Monday', () => {
  const a = load();
  const st = (ms) => a.officeStatusNow_('nmf', ms);
  assert.equal(st(phx(2026, 12, 18, 18, 30)).en, 'Right now the office is closed. It opens tomorrow at nine A M.');
  assert.equal(st(phx(2026, 12, 18, 18, 30)).es, 'En este momento la oficina está cerrada. Abre mañana a las nueve de la mañana.');
  assert.equal(st(phx(2026, 12, 20, 11, 0)).en, 'Right now the office is closed. It opens tomorrow at nine A M.');
  // weekdays are unchanged, including the 5 to 6 PM appointment hour
  assert.equal(st(phx(2026, 12, 18, 17, 30)).state, 'appointment');
  assert.equal(st(phx(2026, 12, 18, 16, 59)).state, 'open');
  assert.equal(st(phx(2026, 12, 21, 9, 0)).state, 'open');
});

test('default: Christmas Day (Fri Dec 25) is closed all day; NMF Sat Dec 26 is closed too (S1), so the next opening is Monday at nine', () => {
  const a = load();
  const s = a.officeStatusNow_('nmf', phx(2026, 12, 25, 11, 0));
  assert.equal(s.state, 'holiday');
  assert.equal(s.en, 'Today the office is closed all day for Christmas Day. It opens Monday at nine A M.');
  // once Viola confirms Saturday Dec 26 is open, LEO_NMF_SATURDAY_CLOSED=2027-01-02 (or none) brings back "tomorrow"
  assert.equal(load(undefined, '2027-01-02').officeStatusNow_('nmf', phx(2026, 12, 25, 11, 0)).en, 'Today the office is closed all day for Christmas Day. It opens tomorrow at nine A M.');
  // WindSong keeps its own Saturday
  assert.equal(a.officeStatusNow_('windsong', phx(2026, 12, 25, 11, 0)).en, 'Today the office is closed all day for Christmas Day. It opens tomorrow at ten A M.');
});

test('LEO_NMF_SATURDAY_HOURS=appt: exactly the Nov 12 hours (instant rollback, no redeploy)', () => {
  const a = load('appt');
  const n = a.OFFICE_HOURS.nmf;
  assert.equal(n.en, OLD_EN);
  assert.equal(n.es, OLD_ES);
  assert.equal(n.enWritten, 'Mon–Fri 9 AM–5 PM, appointments 5–6 PM; Saturday by appointment; Sunday closed');
  assert.equal(n.esWritten, 'Lun–vie 9 AM–5 PM, citas de 5–6 PM; sábados con cita previa; domingo cerrado');
  assert.equal(n.schedule.saturday, null);
  assert.equal(n.schedule.saturdayAppt, true);
  const s = a.officeStatusNow_('nmf', SAT(11, 0));
  assert.equal(s.state, 'closed');
  assert.equal(s.en, 'Right now the office is closed. Saturdays are by appointment only. It opens Monday at nine A M.');
  assert.deepEqual(a.warns, []);
  assert.equal(load('Appointment').OFFICE_HOURS.nmf.en, OLD_EN);
  assert.equal(load('  APPT ').OFFICE_HOURS.nmf.en, OLD_EN);
});

test('setting parser: "9-12", other whole-hour windows, and bad values fall back to 9-12 with one warning', () => {
  const a = load();
  assert.deepEqual(a.parseNmfSaturday_('9-12'), [9, 12]);
  assert.deepEqual(a.parseNmfSaturday_(' 10 - 14 '), [10, 14]);
  assert.equal(a.parseNmfSaturday_('appt'), null);
  assert.deepEqual(a.parseNmfSaturday_(undefined), [9, 12]);
  assert.deepEqual(a.parseNmfSaturday_(''), [9, 12]);
  for (const bad of ['banana', '12-9', '9-9', '9:00-12:00', '5-12', '9-23', 'closed', '9-12-1']) {
    const b = load(bad);
    assert.deepEqual(b.OFFICE_HOURS.nmf.schedule.saturday, [9, 12], bad);
    assert.equal(b.OFFICE_HOURS.nmf.en, NEW_EN, bad);
    assert.equal(b.warns.length, 1, bad + ' logs one warning');
    assert.match(b.warns[0], /LEO_NMF_SATURDAY_HOURS ignored/);
  }
});

test('a different window flows through every form: 10-14 reads "ten A M to two P M" and the schedule agrees', () => {
  const a = load('10-14');
  const n = a.OFFICE_HOURS.nmf;
  assert.match(n.en, /On Saturdays we're open from ten A M to two P M, and we're closed on Sundays\.$/);
  assert.match(n.es, /Los sábados abrimos de diez de la mañana a las dos de la tarde, y los domingos está cerrada\.$/);
  assert.match(n.enWritten, /Saturday 10 AM–2 PM;/);
  assert.equal(a.officeStatusNow_('nmf', SAT(13, 59)).state, 'open');
  assert.equal(a.officeStatusNow_('nmf', SAT(14, 0)).state, 'closed');
  assert.equal(a.officeStatusNow_('nmf', SAT(9, 30)).en, 'Right now the office is closed. It opens today at ten A M.');
});

test('the spoken hours never mention "by appointment only" for Saturday in the default mode (only the 5 to 6 PM weekday appointments)', () => {
  const a = load();
  assert.doesNotMatch(a.OFFICE_HOURS.nmf.en, /Saturdays? (are|is) by appointment/i);
  assert.doesNotMatch(a.OFFICE_HOURS.nmf.es, /sábados son con cita/i);
  assert.match(a.OFFICE_HOURS.nmf.en, /appointments available from five to six P M/);
});

// ---- S1 (Code detective review): NMF Sat Dec 26 2026 and Sat Jan 2 2027 are closed until Viola confirms ----
test('S1 default: NMF is closed all day Sat Dec 26 and Sat Jan 2, WindSong is not, Dec 19 still open', () => {
  const a = load();
  assert.deepEqual(a.NMF_SATURDAY_CLOSED_, ['2026-12-26', '2027-01-02']);
  for (const [y, mo, d] of [[2026, 12, 26], [2027, 1, 2]]) {
    const st = a.officeStatusNow_('nmf', phx(y, mo, d, 10, 0));
    assert.equal(st.state, 'holiday');
    assert.equal(st.holiday, 'closure');
    assert.match(st.en, /^Today the office is closed all day for a scheduled closure\./);
    assert.match(st.en, /It opens Monday at nine A M\./);
    assert.match(st.es, /un cierre programado/);
    assert.notEqual(a.officeStatusNow_('nmf', phx(y, mo, d, 8, 0)).state, 'open');
    assert.notEqual(a.officeStatusNow_('nmf', phx(y, mo, d, 11, 59)).state, 'open');
  }
  assert.equal(a.officeStatusNow_('windsong', phx(2026, 12, 26, 11, 0)).state, 'open');
  assert.equal(a.officeStatusNow_('windsong', phx(2027, 1, 2, 11, 0)).state, 'open');
  assert.equal(a.officeStatusNow_('nmf', SAT(10, 0)).state, 'open');
  assert.equal(a.officeStatusNow_('nmf', phx(2027, 1, 9, 10, 0)).state, 'open');
});
test('S1 neighbouring days are unaffected: Christmas stays Christmas, Mon Dec 28 and Fri Jan 1 are normal', () => {
  const a = load();
  assert.equal(a.officeStatusNow_('nmf', phx(2026, 12, 25, 10, 0)).holiday, 'christmas');
  assert.equal(a.officeStatusNow_('nmf', phx(2026, 12, 28, 10, 0)).state, 'open');
  assert.equal(a.officeStatusNow_('nmf', phx(2027, 1, 1, 10, 0)).state, 'open');
  assert.match(a.officeStatusNow_('nmf', phx(2027, 1, 1, 18, 0)).en, /It opens Monday/);
  assert.match(a.officeStatusNow_('nmf', phx(2026, 12, 18, 18, 0)).en, /It opens tomorrow at nine A M\./);
});
test('S1 LEO_NMF_SATURDAY_CLOSED: none clears the list, a valid list replaces it, unset and blank use the default', () => {
  const none = load(undefined, 'none');
  assert.deepEqual(none.NMF_SATURDAY_CLOSED_, []);
  assert.equal(none.officeStatusNow_('nmf', phx(2026, 12, 26, 10, 0)).state, 'open');
  assert.deepEqual(load(undefined, '  NONE ').NMF_SATURDAY_CLOSED_, []);
  const one = load(undefined, '2027-01-02');
  assert.deepEqual(one.NMF_SATURDAY_CLOSED_, ['2027-01-02']);
  assert.equal(one.officeStatusNow_('nmf', phx(2026, 12, 26, 10, 0)).state, 'open');
  assert.equal(one.officeStatusNow_('nmf', phx(2027, 1, 2, 10, 0)).state, 'holiday');
  assert.deepEqual(load(undefined, ' 2026-12-26 , 2027-01-09 ').NMF_SATURDAY_CLOSED_, ['2026-12-26', '2027-01-09']);
  assert.deepEqual(load(undefined, '').NMF_SATURDAY_CLOSED_, ['2026-12-26', '2027-01-02']);
  assert.deepEqual(load(undefined, '   ').NMF_SATURDAY_CLOSED_, ['2026-12-26', '2027-01-02']);
  assert.deepEqual(load(undefined, undefined).NMF_SATURDAY_CLOSED_, ['2026-12-26', '2027-01-02']);
  assert.equal(load(undefined, '2027-01-02').warns.length, 0);
});
test('R3 LEO_NMF_SATURDAY_CLOSED fails closed: every malformed value keeps BOTH default dates closed, with a warning', () => {
  const DEF = ['2026-12-26', '2027-01-02'];
  const cases = ['2026-12-26 2027-01-02', '2026-12-26;2027-01-02', 'banana', 'null', 'false', '0', 'undefined', 'true', 'tomorrow',
    '2026-12-26,banana', '2026-12-26, tomorrow', 'none,2026-12-26', '2026-12-26,none', 'none,none', '2026-12-26,', ',2026-12-26', '2026-12-26,,2027-01-02',
    '2026-02-30', '2026-13-01', '2026-00-10', '2026-12-32', '2026-12-2', '26-12-26', '12/26/2026', '2026/12/26', '2026-12-26T10:00', 'nonee', 'none none'];
  for (const v of cases) {
    const a = load(undefined, v);
    assert.deepEqual(a.NMF_SATURDAY_CLOSED_, DEF, 'value ' + JSON.stringify(v) + ' must keep the default list');
    assert.ok(a.warns.some(w => /LEO_NMF_SATURDAY_CLOSED/.test(w)), 'value ' + JSON.stringify(v) + ' must warn');
    assert.equal(a.officeStatusNow_('nmf', phx(2026, 12, 26, 10, 0)).state, 'holiday', 'Dec 26 stays closed for ' + JSON.stringify(v));
    assert.equal(a.officeStatusNow_('nmf', phx(2027, 1, 2, 10, 0)).state, 'holiday', 'Jan 2 stays closed for ' + JSON.stringify(v));
    assert.equal(a.officeStatusNow_('nmf', phx(2026, 12, 19, 10, 0)).state, 'open', 'Dec 19 stays open for ' + JSON.stringify(v));
  }
});
test('S1 appt rollback mode: closure dates still apply (a closed day is closed in either mode)', () => {
  const a = load('appt');
  assert.equal(a.officeStatusNow_('nmf', phx(2026, 12, 26, 10, 0)).state, 'holiday');
});
