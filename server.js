const Fastify = require('fastify');
const fastifyWs = require('@fastify/websocket');
const fastifyFormBody = require('@fastify/formbody');
const Anthropic = require('@anthropic-ai/sdk');
const twilio = require('twilio');

// ============================================================
// CONFIGURATION
// ============================================================
const ANTHROPIC_KEY  = process.env.ANTHROPIC_KEY;
const TWILIO_SID     = process.env.TWILIO_SID;
const TWILIO_TOKEN   = process.env.TWILIO_TOKEN;
const TWILIO_MSG_SID = process.env.TWILIO_MESSAGING_SERVICE_SID; // A2P 10DLC Messaging Service
const PORT           = process.env.PORT || 8080;
const LEAD_API_URL   = process.env.LEAD_API_URL || 'https://mattgabmanagement.com/lead-api.php';
const AI_LEAD_KEY    = process.env.AI_LEAD_KEY; // X-API-Key on the lead post; never log

// --- BEGIN leadApiHeaders (check-lead-headers.js evaluates the text between these markers) ---
function leadApiHeaders(apiKey) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers['X-API-Key'] = apiKey;
  return headers;
}
// --- END leadApiHeaders ---

const anthropic = new Anthropic({ apiKey: ANTHROPIC_KEY });
const twilioClient = twilio(TWILIO_SID, TWILIO_TOKEN);

// ============================================================
// 2-BEDROOM LEAD-TERM SWITCH (pass 6, 2026-11-11). THE ONLY LINE TO FLIP.
//   PASS 8 (ALTERNATE, both terms): the 2-bedroom is ALWAYS offered as TWO ongoing
//   lease options, given together: $1,500 on a twelve-month lease and $1,295 on a
//   six-month lease. This constant only picks which one is spoken FIRST.
//   12 = "$1,500 a month on a twelve-month lease, or $1,295 a month on a six-month lease" (default)
//   6  = "$1,295 a month on a six-month lease, or $1,500 a month on a twelve-month lease"
// Affects every place the agent states the 2-bedroom price: renderUnitsBlock, the
// prompt unit lines, the pricing rules, the move-in cost lines and the static
// PROPERTIES units text. 1BR and 3BR are twelve-month only and never change.
// Neither option is ever framed as a special, promo or limited-time price.
// Needs Jenea's written approval and a new md5 to change; the lead-6 file ships in upload/variants/.
// ============================================================
const TWO_BR_LEAD_TERM = 12;
const TWO_BR_12_STATIC_ = 'one thousand, five hundred dollars a month on a twelve-month lease';
const TWO_BR_6_STATIC_ = 'one thousand, two hundred ninety five dollars a month on a six-month lease';
const TWO_BR_STATIC_LINE_ = TWO_BR_LEAD_TERM === 6
  ? TWO_BR_6_STATIC_ + ', or ' + TWO_BR_12_STATIC_
  : TWO_BR_12_STATIC_ + ', or ' + TWO_BR_6_STATIC_;

// ============================================================
// OFFICE HOURS — one constant per property, then hoursFor()
// ------------------------------------------------------------
// Official hours live here only. hoursFor() always returns these values when
// they are set, so store hours from CONTENT_URL cannot override them.
// en / es are the spoken wording (words, not digits). enWritten / esWritten
// are for any SMS or other written path; current SMS templates do not include
// hours, but written callers should use hoursFor(..., { written: true }).
// ============================================================
// D-20261214-05: spoken and written clock words for whole hours (6 AM to 8 PM), shared by the
// hours sentences and the "open right now" lines. 12 is noon.
const HOUR_WORDS_EN_ = { 6: 'six A M', 7: 'seven A M', 8: 'eight A M', 9: 'nine A M', 10: 'ten A M', 11: 'eleven A M', 12: 'noon', 13: 'one P M', 14: 'two P M', 15: 'three P M', 16: 'four P M', 17: 'five P M', 18: 'six P M', 19: 'seven P M', 20: 'eight P M' };
const HOUR_WORDS_ES_ = { 6: 'las seis de la mañana', 7: 'las siete de la mañana', 8: 'las ocho de la mañana', 9: 'las nueve de la mañana', 10: 'las diez de la mañana', 11: 'las once de la mañana', 12: 'el mediodía', 13: 'la una de la tarde', 14: 'las dos de la tarde', 15: 'las tres de la tarde', 16: 'las cuatro de la tarde', 17: 'las cinco de la tarde', 18: 'las seis de la tarde', 19: 'las siete de la noche', 20: 'las ocho de la noche' };
function hourAtEs_(h) { return h === 12 ? 'al mediodía' : 'a ' + HOUR_WORDS_ES_[h]; }          // "a las nueve de la mañana", "al mediodía"
function hourBareEs_(h) { return String(HOUR_WORDS_ES_[h]).replace(/^las /, ''); }              // "nueve de la mañana" (after "de")
function hourWritten_(h) { return (h % 12 || 12) + (h < 12 ? ' AM' : ' PM'); }                  // 9 -> "9 AM", 12 -> "12 PM"

// D-20261214-05: NMF Saturday hours come from ONE setting. Railway variable LEO_NMF_SATURDAY_HOURS:
//   unset or "9-12"  open Saturday 9 AM to 12 PM (24 hour clock, open-close, whole hours, Phoenix time). Default.
//   "appt"           Saturday by appointment only (the hours from Nov 12, 2026): instant rollback, no redeploy.
// Any other value is ignored (the default is used) and a warning is logged. Source: Jenea Sanchez, Dec 14, 2026, relaying
// Viola: the NMF office opens Saturdays 9 AM to 12 PM (effective Saturday Dec 19, 2026).
const NMF_SATURDAY_DEFAULT_ = [9, 12];
function parseNmfSaturday_(raw) {
  const v = String(raw == null ? '' : raw).trim().toLowerCase();
  if (v === '') return NMF_SATURDAY_DEFAULT_.slice();
  if (v === 'appt' || v === 'appointment') return null;
  const m = v.match(/^(\d{1,2})\s*-\s*(\d{1,2})$/);
  if (m) { const o = Number(m[1]), c = Number(m[2]); if (o >= 6 && c <= 20 && o < c) return [o, c]; }
  console.error('LEO_NMF_SATURDAY_HOURS ignored (use "9-12" or "appt"); using the default 9-12');
  return NMF_SATURDAY_DEFAULT_.slice();
}
const NMF_SATURDAY_ = parseNmfSaturday_(process.env.LEO_NMF_SATURDAY_HOURS);
function buildNmfHours_(sat) {
  const satEn = sat ? " On Saturdays we're open from " + HOUR_WORDS_EN_[sat[0]] + ' to ' + HOUR_WORDS_EN_[sat[1]] + ", and we're closed on Sundays." : " Saturdays are by appointment, and we're closed on Sundays.";
  const satEs = sat ? ' Los sábados abrimos de ' + hourBareEs_(sat[0]) + ' ' + hourAtEs_(sat[1]) + ', y los domingos está cerrada.' : ' Los sábados son con cita previa y los domingos está cerrada.';
  return {
    en: 'Our office is open Monday through Friday, nine A M to five P M, with appointments available from five to six P M.' + satEn,
    es: 'Nuestra oficina está abierta de lunes a viernes, de nueve de la mañana a cinco de la tarde, con citas disponibles de cinco a seis de la tarde.' + satEs,
    enWritten: 'Mon–Fri 9 AM–5 PM, appointments 5–6 PM; ' + (sat ? 'Saturday ' + hourWritten_(sat[0]) + '–' + hourWritten_(sat[1]) : 'Saturday by appointment') + '; Sunday closed',
    esWritten: 'Lun–vie 9 AM–5 PM, citas de 5–6 PM; ' + (sat ? 'sábado ' + hourWritten_(sat[0]) + '–' + hourWritten_(sat[1]) : 'sábados con cita previa') + '; domingo cerrado',
    // D-20261123-01: the same hours as a weekly schedule (24 h clock, America/Phoenix),
    // so Leo can say whether the office is open RIGHT NOW. Built from the same setting as en/es above.
    schedule: { weekday: [9, 17], weekdayAppt: [17, 18], saturday: sat, saturdayAppt: !sat, sunday: null,
      apptNowEn: 'Right now the office is closed for walk-ins. From five to six P M it is open by appointment only.',
      apptNowEs: 'En este momento la oficina está cerrada sin cita. De cinco a seis de la tarde atiende solo con cita previa.',
      satNoteEn: ' Saturdays are by appointment only.', satNoteEs: ' Los sábados son solo con cita previa.',
      daysEn: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
      daysEs: ['el domingo', 'el lunes', 'el martes', 'el miércoles', 'el jueves', 'el viernes', 'el sábado'] }
  };
}

const OFFICE_HOURS = {
  // Source: Jenea, 2:12 PM MST Nov 12, 2026: "NMF is Mon-Fri 9-5, 5-6 by appointment, Sunday closed." Saturday: D-20261214-05 (see NMF_SATURDAY_ above).
  nmf: buildNmfHours_(NMF_SATURDAY_),
  windsong: {
    // Source: values match the website and shared/HOURS.md. D-20261123-03 note (Jenea, 9:26 AM MST Nov 23, 2026 (D-20261123-03)):
    // WindSong is Mon-Fri 9-5, Sat 10-3, closed Sunday. D-20261124-14: NEEDS JENEA CONFIRM.
    // Leo Call Bot relayed a confirmation at that time, but Jenea's own words for these
    // WindSong hours were not found in that chat (her holiday words were). She later asked
    // the team to confirm hours for NMF and WindSong. Values are unchanged.
    en: 'Monday through Friday, nine A M to five P M, Saturday ten A M to three P M, closed Sunday.',
    es: 'Nuestra oficina está abierta de lunes a viernes, de nueve de la mañana a cinco de la tarde, y los sábados de diez de la mañana a tres de la tarde. Los domingos está cerrada.',
    enWritten: 'Mon–Fri 9 AM–5 PM, Saturday 10 AM–3 PM, Sunday closed',
    esWritten: 'Lun–vie 9 AM–5 PM, sábado 10 AM–3 PM, domingo cerrado',
    // D-20261123-01: weekly schedule for "open right now" (24 h clock, America/Phoenix).
    schedule: { weekday: [9, 17], weekdayAppt: null, saturday: [10, 15], saturdayAppt: false, sunday: null,
      apptNowEn: '', apptNowEs: '', satNoteEn: '', satNoteEs: '',
      daysEn: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
      daysEs: ['el domingo', 'el lunes', 'el martes', 'el miércoles', 'el jueves', 'el viernes', 'el sábado'] }
  }
};

// ============================================================
// D-20261123-03: office holidays. Closed ALL DAY (America/Phoenix) at both
// properties. Source: Jenea, 9:26 AM MST Nov 23, 2026: "We will be closed on
// Thanksgiving and christmas day".
// To add a day: put 'YYYY-MM-DD' in shared (both properties) or in nmf /
// windsong (one property), or set the optional Railway variable
// LEO_OFFICE_HOLIDAYS, a comma list like "2026-12-31,windsong:2027-01-01".
// rules are computed every year: thanksgiving = 4th Thursday of November,
// christmas = December 25.
// ============================================================
const OFFICE_HOLIDAYS = {
  rules: ['thanksgiving', 'christmas'],
  shared: ['2027-01-01'],   // D-20261218-12: New Year's Day, Fri Jan 1 2027, closed at both properties (Jenea, Dec 18 2026: closed the 25th and the 1st only)
  nmf: [],
  windsong: []
};
const HOLIDAY_NAMES_ = {
  thanksgiving: { en: 'Thanksgiving', es: 'el Día de Acción de Gracias' },
  christmas: { en: 'Christmas Day', es: 'el Día de Navidad' },
  date: { en: 'the holiday', es: 'el día festivo' },
  closure: { en: 'a scheduled closure', es: 'un cierre programado' }
};
function parseHolidayEnv_(raw) {
  const out = { shared: [], nmf: [], windsong: [] };
  String(raw || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean).forEach(item => {
    const m = item.match(/^(?:(nmf|windsong):)?(\d{4}-\d{2}-\d{2})$/);
    if (m) out[m[1] || 'shared'].push(m[2]);
  });
  return out;
}
const OFFICE_HOLIDAYS_ENV_ = parseHolidayEnv_(process.env.LEO_OFFICE_HOLIDAYS);
// D-20261214-05 (S1): NMF Saturdays treated as CLOSED all day until Viola confirms. Same two dates as the website
// (office-holidays.php MG_NMF_SATURDAY_CLOSED), so calls, chat, texts and the booking page agree. NMF only; WindSong is not affected.
// To reopen a date: delete it from this list, or set the Railway variable LEO_NMF_SATURDAY_CLOSED (a comma list of real YYYY-MM-DD dates
// replaces this list; the word none clears it; any malformed value keeps this full default list). No redeploy is needed for the variable, only a restart that Railway does on save.
// D-20261218-12 (Jenea, Dec 18 2026: closed the 25th and the 1st only): NMF Sat Dec 26 and Sat Jan 2 are OPEN, 9 AM to 12 PM. Default list is empty.
const NMF_SATURDAY_CLOSED_DEFAULT_ = [];
// R3 (round-2 review): FAIL CLOSED. The result is the default closed list unless the value is exactly the word none (any case, spaces
// around it ignored) or a comma list in which EVERY item is a real calendar date YYYY-MM-DD. Anything else (space or semicolon
// separators, banana, null, false, 0, an impossible date such as 2026-02-30, an empty item as in a trailing comma, none mixed with
// dates) is a typo, not a decision to reopen: log one warning and keep the full default list so no closed Saturday opens by accident.
function isRealYmd_(x) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(x);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
function parseNmfSaturdayClosed_(raw) {
  if (raw == null || String(raw).trim() === '') return NMF_SATURDAY_CLOSED_DEFAULT_.slice();
  const text = String(raw).trim().toLowerCase();
  if (text === 'none') return [];
  const items = text.split(',').map(x => x.trim());
  const bad = items.filter(x => !isRealYmd_(x));
  if (bad.length) {
    console.error('LEO_NMF_SATURDAY_CLOSED is not valid (' + JSON.stringify(String(raw)) + '); every item must be a real date YYYY-MM-DD separated by commas, or the word none. Using the default closed list: ' + NMF_SATURDAY_CLOSED_DEFAULT_.join(','));
    return NMF_SATURDAY_CLOSED_DEFAULT_.slice();
  }
  return items.filter((x, k) => items.indexOf(x) === k);
}
const NMF_SATURDAY_CLOSED_ = parseNmfSaturdayClosed_(process.env.LEO_NMF_SATURDAY_CLOSED);
function thanksgivingDay_(year) {
  const w = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  return 1 + ((4 - w + 7) % 7) + 21;
}
// y, m (1-12), d are a Phoenix calendar date. Returns { key, en, es } or null.
function officeHolidayOn_(propKey, y, m, d) {
  const rules = OFFICE_HOLIDAYS.rules || [];
  if (rules.indexOf('thanksgiving') !== -1 && m === 11 && d === thanksgivingDay_(y)) return Object.assign({ key: 'thanksgiving' }, HOLIDAY_NAMES_.thanksgiving);
  if (rules.indexOf('christmas') !== -1 && m === 12 && d === 25) return Object.assign({ key: 'christmas' }, HOLIDAY_NAMES_.christmas);
  const ymd = y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  if (propKey === 'nmf' && NMF_SATURDAY_CLOSED_.indexOf(ymd) !== -1) return Object.assign({ key: 'closure' }, HOLIDAY_NAMES_.closure);   // D-20261214-05 (S1)
  const lists = [OFFICE_HOLIDAYS.shared, OFFICE_HOLIDAYS[propKey], OFFICE_HOLIDAYS_ENV_.shared, OFFICE_HOLIDAYS_ENV_[propKey]];
  if (lists.some(l => Array.isArray(l) && l.indexOf(ymd) !== -1)) return Object.assign({ key: 'date' }, HOLIDAY_NAMES_.date);
  return null;
}

function hoursPropertyKey_(property) {
  if (property == null || property === '') return null;
  if (typeof property === 'object') {
    return hoursPropertyKey_(property.key || property.short || property.name || property.ai_number || property.id || '');
  }
  const raw = String(property).trim();
  const compact = raw.toLowerCase().replace(/[\s_-]+/g, '');
  if (compact === 'nmf' || compact === 'nmfa' || compact === 'northmountainfoothills' || compact === 'northmountainfoothillsapartments') return 'nmf';
  if (compact === 'windsong' || compact === 'windsongapartments') return 'windsong';
  const digits = raw.replace(/\D/g, '');
  if (digits === '15206006936' || digits === '5206006936') return 'nmf';
  if (digits === '15208000759' || digits === '5208000759') return 'windsong';
  if (compact.includes('windsong')) return 'windsong';
  if (compact.includes('northmountain') || compact.includes('nmfa') || compact === 'nmf') return 'nmf';
  return null;
}

function hoursFor(property, lang, opts) {
  opts = opts || {};
  lang = (lang === 'es') ? 'es' : 'en';
  const key = hoursPropertyKey_(property);
  const block = (key && OFFICE_HOURS[key]) || null;
  if (!block) return '';
  const written = (opts.written === true || opts.channel === 'written');
  const official = written
    ? ((lang === 'es') ? block.esWritten : block.enWritten)
    : block[lang];
  // Official wording always wins. The live store cannot override it with
  // a conflicting hours string.
  if (official != null && String(official).trim() !== '') {
    return String(official).trim();
  }
  const storeRaw = (opts.store != null) ? opts.store : opts.storeHours;
  const storeText = (storeRaw != null && String(storeRaw).trim() !== '') ? String(storeRaw).trim() : '';
  if (storeText && opts.usingFallback === false) return storeText;
  return '';
}


function hoursAlreadyPhrased_(hours, lang) {
  const s = String(hours || '').trim();
  if (!s) return false;
  if (lang === 'es') {
    return /^(el horario de(?: la oficina)? es|nuestro horario(?: de oficina)? es|nuestra oficina est[aá] abierta)\b/i.test(s);
  }
  return /^(our office hours are|our hours are|our office is open|the office (?:hours are|is open))\b/i.test(s);
}

function punctuateHours_(hours) {
  const s = String(hours || '').trim();
  if (!s) return '';
  return /[.!?…]$/.test(s) ? s : s + '.';
}

// Idempotent hours sentence. If the canonical string is already a complete
// statement, return it as-is. Otherwise wrap it once.
function formatHoursStatement_(hours, lang) {
  const s = String(hours || '').trim();
  if (!s) return '';
  if (hoursAlreadyPhrased_(s, lang)) return punctuateHours_(s);
  const body = s.replace(/[.]+$/, '');
  if (lang === 'es') return 'El horario de la oficina es ' + body + '.';
  return 'Our office hours are ' + body + '.';
}

function bindOfficeHoursGetters_(obj, key, enName, esName) {
  if (!obj) return;
  delete obj[enName];
  delete obj[esName];
  Object.defineProperty(obj, enName, {
    enumerable: true,
    configurable: true,
    get() { return hoursFor(key, 'en'); }
  });
  Object.defineProperty(obj, esName, {
    enumerable: true,
    configurable: true,
    get() { return hoursFor(key, 'es'); }
  });
}

// ============================================================
// PROPERTY DATA — sourced from chat widget prompt (class-chat-widget.php)
// ============================================================
const PROPERTIES = {
  '+15206006936': {
    key: 'nmfa',
    name: 'North Mountain Foothills Apartments',
    short: 'NMFA',
    address: '1943 West Aster Drive, Phoenix Arizona',
    area: 'North Phoenix',
    phone: '602-997-2928 extension 1',
    ai_number: '520-600-6936',
    // hours / hours_es bound from OFFICE_HOURS after DEFAULT_CONTENT is declared
    tour_link: 'https://mattgabmanagement.com/tour.php?property=nmf', // D-20261120-05: one booking page (old outside scheduler retired)
    apply_link: 'https://apexm.twa.rentmanager.com/ApplyNow?locations=2',
    units: `
studio: one thousand dollars a month, 500 square feet, with electric, water, sewer and trash included. Call to confirm current availability.
2 bedroom: one thousand, six hundred dollars a month, with electric, water, sewer and trash included. 880 square feet, 2 bed, 1 and a half baths. Let me have the office confirm current availability for you.
1 bedroom: one thousand three hundred dollars a month on a twelve-month lease, with electric, water, sewer and trash included. Let me have the office confirm current availability for you.
3 bedroom: one thousand, nine hundred dollars a month, with electric, water, sewer and trash included. Let me have the office confirm current availability for you.`,
    greeting_en: "Thank you for calling North Mountain Foothills Apartments. This is the AI assistant for Matt Gab Management. Para español, diga hola. How can I help you today?",
    greeting_es: "Gracias por llamar a North Mountain Foothills Apartments. Soy el asistente de IA de Matt Gab Management. ¿Cómo puedo ayudarle hoy?"
  },
  '+15208000759': {
    key: 'windsong',
    name: 'Windsong Apartments',
    short: 'Windsong',
    address: '1414 North 34th Street, Phoenix Arizona',
    area: 'East Phoenix',
    phone: '602-997-2928 extension 2',
    ai_number: '520-800-0759',
    // hours / hours_es bound from OFFICE_HOURS after DEFAULT_CONTENT is declared
    tour_link: 'https://mattgabmanagement.com/tour.php?property=windsong', // D-20261120-05: one booking page (old outside scheduler retired)
    // APPLICATION LINK. This was locations=4 from 2026-07-16 until 2026-10-12,
    // and locations=4 is not a Windsong application - it is a Rent Manager
    // ERROR page ("Tenant Web Access has encountered an unexpected problem").
    // Every Windsong caller who said yes to "want me to text you the
    // application link?" got a dead link for nearly three months. Probed
    // 2026-10-12: of locations=1..12 and 20, only locations=2 resolves. There
    // is no Windsong-only link to find. locations=2 opens the shared Rent
    // Manager form whose Property Selection dropdown lists North Mountain
    // Foothills AND Windsong Alliance Group LLC, so the caller picks their own
    // property - which is exactly what the website and the WordPress chatbot
    // already send everyone to. Verify any future change by LOADING the URL,
    // not by confirming that a text arrived.
    apply_link: 'https://apexm.twa.rentmanager.com/ApplyNow?locations=2',
    units: `
2 bedroom: ${TWO_BR_STATIC_LINE_}, with electric, water, sewer and trash included. Let me have the office confirm current availability for you.
1 bedroom: one thousand, three hundred dollars a month on a twelve-month lease, with electric, water, sewer and trash included — NOT available right now, coming available soon. I can connect you with our office or add you to our waiting list.
3 bedroom: one thousand, eight hundred dollars a month, with electric, water, sewer and trash included — NOT available right now, coming available soon. I can connect you with our office or add you to our waiting list.`,
    greeting_en: "Thank you for calling Windsong Apartments. This is the AI assistant for Matt Gab Management. Para español, diga hola. How can I help you today?",
    greeting_es: "Gracias por llamar a Windsong Apartments. Soy el asistente de IA de Matt Gab Management. ¿Cómo puedo ayudarle hoy?"
  }
};

const APPLY_LINK             = 'https://apexm.twa.rentmanager.com/ApplyNow?locations=2';
const TENANT_PORTAL          = 'https://apexm.twa.rentmanager.com';
const MAINTENANCE_EMERGENCY  = '602-997-2928 extension 3';

// ============================================================
// MARKETING CONTENT STORE (prices / hours / specials)
// ------------------------------------------------------------
// Pricing, hours, and the units summary are no longer hardcoded in the
// prompt. They are fetched from ONE canonical record (content-api.php on
// the dashboard host) so a price/special change is a single edit that
// propagates to every call automatically — no code edit, no branch drift.
//
// SAFETY: DEFAULT_CONTENT below mirrors the live record exactly. If the
// fetch fails, times out, or returns something that fails validation, the
// agent falls back to DEFAULT_CONTENT — i.e. it behaves EXACTLY as it did
// before this change. A bad publish can never break a live call or quote a
// blocked/obsolete figure (validateContent rejects those).
// ============================================================
const CONTENT_URL     = process.env.CONTENT_URL || 'https://mattgabmanagement.com/content-api.php';
const CONTENT_TTL_MS  = 60 * 1000; // re-check the store at most once a minute
// D-20261119-15: content-api.php will require a private key (X-Content-Key).
// Set CONTENT_API_KEY on Railway. Unset = no header, exactly as before, so this
// code is safe to ship before the variable exists. Never log the value.
const CONTENT_API_KEY = process.env.CONTENT_API_KEY || '';

const DEFAULT_CONTENT = {
  meta: { version: 0, effective_date: 'baseline', updated_by: 'DEFAULT_CONTENT' },
  utilities_line: 'ELECTRIC, WATER, SEWER AND TRASH INCLUDED IN RENT.',
  obsolete_figures: ['ten fifty', 'thirteen ninety nine', 'fourteen fifty', 'fifteen hundred fifty'],
  obsolete_figures_pronunciation_extra: ['twelve hundred ninety five'],
  properties: {
    nmfa: {
      // hours_en / hours_es bound from OFFICE_HOURS below
      units_note: 'NOTE: North Mountain Foothills has studio, 1-bedroom, 2-bedroom, and 3-bedroom units. The studio is one thousand dollars a month; call to confirm current availability. Availability is confirmed by the office. The 1-bedroom is 12-MONTH ONLY, at one flat rate with no 6-month option. The 2-bedroom and the 3-bedroom have one flat rate each, with no lease term stated.',
      unit_types: {
        '1br': {
          status: 'available', quotable: true,
          utils_spoken: 'one thousand, three hundred dollars', utils_num: 1300,
          std12_utils_spoken: 'one thousand, three hundred dollars', std12_utils_num: 1300
        },
        '2br': {
          status: 'available', quotable: true,
          sqft_line: '880 square feet, 2 bed, 1 and a half baths',
          utils_spoken: 'one thousand, six hundred dollars', utils_num: 1600,
          std12_utils_spoken: 'one thousand, six hundred dollars', std12_utils_num: 1600
        },
        '3br': {
          status: 'available', quotable: true,
          utils_spoken: 'one thousand, nine hundred dollars', utils_num: 1900,
          std12_utils_spoken: 'one thousand, nine hundred dollars', std12_utils_num: 1900
        },
        // D-20261228-03: NMFA studio is $1,000. It stays not quotable (availability is confirmed by the office).
        'studio': {
          status: 'not_available', quotable: false,
          utils_spoken: 'one thousand dollars', utils_num: 1000,
          std12_utils_spoken: 'one thousand dollars', std12_utils_num: 1000
        }
      }
    },
    windsong: {
      // hours_en / hours_es bound from OFFICE_HOURS below
      units_note: 'NOTE: Windsong has 1-bedroom, 2-bedroom, and 3-bedroom units (studios exist but are not available). Availability of the 2-bedroom is confirmed by the office. The 1-bedroom and the 3-bedroom are quotable but not available: quote the price, then the coming-soon line, then offer to connect the caller with the office or add them to the waiting list. The 1-bedroom AND the 3-bedroom are 12-MONTH ONLY when offered. The 2-bedroom has a 12-month rate and a 6-month rate.',
      unit_types: {
        '1br': {
          status: 'not_available', quotable: true,
          utils_spoken: 'one thousand, three hundred dollars', utils_num: 1300,
          std12_utils_spoken: 'one thousand, three hundred dollars', std12_utils_num: 1300,
          coming_available_en: 'Coming available soon. I can connect you with our office or add you to our waiting list.',
          coming_available_es: 'Estará disponible pronto. Puedo ponerle en contacto con nuestra oficina o agregarle a nuestra lista de espera.'
        },
        '2br': {
          status: 'available', quotable: true,
          utils_spoken: 'one thousand, two hundred ninety five dollars', utils_num: 1295,
          std12_utils_spoken: 'one thousand, five hundred dollars', std12_utils_num: 1500
        },
        '3br': {
          status: 'not_available', quotable: true,
          utils_spoken: 'one thousand, eight hundred dollars', utils_num: 1800,
          std12_utils_spoken: 'one thousand, eight hundred dollars', std12_utils_num: 1800,
          coming_available_en: 'Coming available soon. I can connect you with our office or add you to our waiting list.',
          coming_available_es: 'Estará disponible pronto. Puedo ponerle en contacto con nuestra oficina o agregarle a nuestra lista de espera.'
        },
        'studio': { status: 'not_available', quotable: false }
      }
    }
  }
};


// Bind hours getters after both PROPERTIES and DEFAULT_CONTENT exist so
// official OFFICE_HOURS values are picked up everywhere (spoken form).
bindOfficeHoursGetters_(PROPERTIES['+15206006936'], 'nmf', 'hours', 'hours_es');
bindOfficeHoursGetters_(PROPERTIES['+15208000759'], 'windsong', 'hours', 'hours_es');
bindOfficeHoursGetters_(DEFAULT_CONTENT.properties.nmfa, 'nmf', 'hours_en', 'hours_es');
bindOfficeHoursGetters_(DEFAULT_CONTENT.properties.windsong, 'windsong', 'hours_en', 'hours_es');

let CONTENT_CACHE = DEFAULT_CONTENT; // last-known-good; starts as the safe baseline
let CONTENT_TS    = 0;

// Reject anything structurally wrong OR that would leak an obsolete/blocked
// figure as a live price. On failure we keep the last-known-good copy.
function validateContent(d) {
  try {
    if (!d || !d.properties) return false;
    const obsolete = new Set([...(d.obsolete_figures || []), ...(d.obsolete_figures_pronunciation_extra || [])]);
    for (const key of ['nmfa', 'windsong']) {
      const p = d.properties[key];
      if (!p || !p.unit_types || !p.hours_en || !p.hours_es || !p.units_note) return false;
      for (const ut of Object.values(p.unit_types)) {
        if (!ut || typeof ut.status !== 'string') return false;
        if (ut.quotable) {
          // Every quotable unit must carry SOME spoken price - either a base
          // rate or an all-in rate. Units like NMFA's 3-bedroom legitimately
          // have only an all-in figure. No live spoken price may be one of the
          // retired/obsolete figures.
          const spokens = [ut.base_spoken, ut.base_spoken_alt, ut.utils_spoken, ut.std12_utils_spoken, ut.movein_total_spoken].filter(Boolean);
          if (!ut.base_spoken && !ut.utils_spoken) return false;
          for (const s of spokens) if (obsolete.has(s)) return false;
        }
      }
    }
    return true;
  } catch { return false; }
}

// ============================================================
// 2026-11-11 voice quality helpers (BUILD_voice_fixes_2026-11-11)
// Prompt rules alone were not enough for the 11-10 audit failures.
// These helpers are unit-tested and applied to outbound turns, the
// summary, and the lead-row action flag. They do not start the server.
// ============================================================
function isUsingFallbackContent(content) {
  if (!content || !content.meta) return true;
  if (content === DEFAULT_CONTENT) return true;
  if (content.meta.updated_by === 'DEFAULT_CONTENT') return true;
  if (content.meta.version === 0 || content.meta.version === '0') return true;
  return false;
}

function isEitherOrQuestion(text) {
  const t = String(text || '');
  if (!t.trim()) return false;
  return (/\bor\b/i.test(t) && /[?¿]/.test(t))
    || /\b(resident or|prospect or|leasing or|maintenance or|current (tenant|resident) or)\b/i.test(t);
}

function isUnclearOneWordReply(text) {
  const t = String(text || '').trim().replace(/[.,!?¿¡]+$/g, '').trim();
  return /^(yes|no|yeah|yep|yup|nah|nope|ok|okay|okey|mhm|mmhm|uh huh|uhhuh|sure|si|sí|vale|bueno|ya)$/i.test(t);
}

function shouldAskOpenQuestion(conversation) {
  const turns = (conversation || []).filter(m => m.role === 'user' || m.role === 'assistant');
  let unclear = 0;
  let awaiting = false;
  for (const m of turns) {
    if (m.role === 'assistant') {
      if (isEitherOrQuestion(m.content)) {
        awaiting = true;
      } else if (awaiting && /\b(what (are you calling|can i help|is this about)|tell me .{0,60}(calling about|what you need)|in a few words|en pocas palabras|motivo de su llamada)\b/i.test(m.content || '')) {
        return false;
      }
      continue;
    }
    if (awaiting) {
      if (isUnclearOneWordReply(m.content)) unclear += 1;
      else { awaiting = false; unclear = 0; }
    }
  }
  return unclear >= 2;
}

const SAFE_REPLY_EN = 'How can I help you?';
const SAFE_REPLY_ES = '¿En qué le puedo ayudar?';
const OPEN_QUESTION_EN = 'Can you tell me in a few words what you are calling about today?';
const OPEN_QUESTION_ES = '¿Puede decirme en pocas palabras el motivo de su llamada?';
const YANELIA_MESSAGE_EN = 'Happy to take a message for Yanelia. Can I get your name and what you would like me to tell her?';
const YANELIA_MESSAGE_ES = 'Con gusto le tomo el mensaje para Yanelia. ¿Me puede dar su nombre y qué desea que le diga?';
// v47: callers who ask for Stephany (or an alias) are routed by need.
// Leasing and resident questions: take a message for Viola.
// Maintenance: take a message for Jose. Emergencies stay on ext 3.
const VIOLA_MESSAGE_EN = 'I can take a message for Viola. Can I get your name and what you would like me to tell her?';
const VIOLA_MESSAGE_ES = 'Con gusto le tomo el mensaje para Viola. ¿Me puede dar su nombre y qué desea que le diga?';
const JOSE_MESSAGE_EN = 'I can take a message for Jose. Can I get your name and what you would like me to tell him?';
const JOSE_MESSAGE_ES = 'Con gusto le tomo el mensaje para Jose. ¿Me puede dar su nombre y qué desea que le diga?';
// Pass 5 (2026-11-11): the Spanish maintenance script used to take the message
// but never gave the Maintenance extension, and the per-turn hint told the model
// to copy it, so Spanish non-emergency callers never heard extension 3.
const MAINT_LINE_SPOKEN_EN = 'six oh two, nine nine seven, two nine two eight, extension three';
const MAINT_LINE_SPOKEN_ES = 'seis cero dos, nueve nueve siete, dos nueve dos ocho, extensión tres';
const MAINT_MESSAGE_ES = 'Con gusto le tomo el mensaje para mantenimiento. También puede llamar a la línea de mantenimiento al seis cero dos, nueve nueve siete, dos nueve dos ocho, extensión tres. ¿Me puede dar su nombre, su unidad y el problema? Confirmo que le devolveremos la llamada a este número.';
const MAINT_EMERGENCY_ES = 'Por favor llame de inmediato a nuestra línea de mantenimiento al ' + MAINT_LINE_SPOKEN_ES + '. Las emergencias de mantenimiento van a esa línea, no conmigo.';
const QUOTE_QUALIFIER_EN = 'subject to change depending on the application';
const QUOTE_QUALIFIER_ES = 'sujeto a cambio según la solicitud';

function callerAskedWhoYouAre(conversation) {
  const turns = (conversation || []).filter(m => m.role === 'user');
  const last = turns[turns.length - 1];
  if (!last) return false;
  const t = String(last.content || '');
  // English: who is this / who are you / bot / robot / AI / real person / machine / recording
  if (/\b(who are you|who is this|who(?:'s| is) this|who am i (?:speaking|talking|chatting)(?: (?:to|with))?|who(?:'s| is) (?:calling|on the (?:phone|line))|what(?:'s| is) your name|what are you)\b/i.test(t)) return true;
  if (/\b(?:are|is) you (?:a |an )?(?:real )?(?:person|robot|human|ai|assistant|bot|machine)\b/i.test(t)) return true;
  if (/\bare you (?:real|human|a bot)\b/i.test(t)) return true;
  // D-20261120 fix 6: a caller announcing they are a virtual or AI assistant
  // (calling for someone) is not a wrong number. Keep our own AI intro intact.
  if (/\b(?:i'?m|i am|this is)(?: a| an| the| your)? (?:virtual|ai|a\.i\.|automated|digital|personal) assistant\b/i.test(t)) return true;
  if (/\bis this (?:a |an )?(?:bot|robot|ai|assistant|machine|recording|real person|person|human)\b/i.test(t)) return true;
  if (/\bam i (?:talking|speaking) to (?:a |an )?(?:real )?(?:person|human|bot|robot|ai|machine|assistant)\b/i.test(t)) return true;
  if (/\bis this (?:even )?(?:a )?(?:real )?(?:person|human)\b/i.test(t)) return true;
  // Spanish (formal and informal)
  if (/(?:¿\s*)?(?:con qui[eé]n (?:hablo|estoy hablando|estoy hablando)|qui[eé]n (?:es|eres|es usted|habla)|con qui[eé]n hablo)/i.test(t)) return true;
  if (/(?:¿\s*)?(?:eres|es usted|es esto|esto es|es) (?:un |una )?(?:robot|bot|grabaci[oó]n|persona|asistente|inteligencia|ia)\b/i.test(t)) return true;
  if (/(?:¿\s*)?(?:es usted|eres) (?:una |un )?(?:persona|humano|humana)(?: real)?/i.test(t)) return true;
  return false;
}

function stripTimeOfDayGreetingOnly_(text) {
  // Only strip a leading time-of-day greeting when it is a standalone
  // opening (punctuation or end), so "Good morning our hours start now"
  // is left intact.
  return String(text || '').replace(
    /^\s*(good\s+(morning|afternoon|evening|day)|buenos\s+d[ií]as|buenas\s+tardes|buenas\s+noches)(?:\s*[,!.]+|\s*$)\s*/i,
    ''
  );
}

function sanitizeGreeting(text, opts) {
  opts = opts || {};
  let t = String(text || '');
  const alreadyPlayed = opts.isFirstAssistantTurn || opts.alreadyIntroduced;
  if (alreadyPlayed) {
    t = stripTimeOfDayGreetingOnly_(t);
    if (!opts.callerAskedWhoYouAre) {
      t = t.replace(/^\s*(hi|hello|hey)[,!.]?\s+(this is|i am|i'?m) the ai (leasing )?assistant[^.!?]*[.!?]\s*/i, '');
      t = t.replace(/^\s*(this is|i am|i'?m) the ai (leasing )?assistant[^.!?]*[.!?]\s*/i, '');
      t = t.replace(/^\s*thank you for calling[^.!?]*[.!?]\s*/i, '');
      t = t.replace(/^\s*gracias por llamar[^.!?¡¿]*[.!?]\s*/i, '');
      t = t.replace(/^\s*soy el asistente(?: de ia)?(?: de mattgab(?: management)?)?[^.!?¡¿]*[.!?]\s*/i, '');
    }
  }
  if (opts.alreadyIntroduced && !opts.callerAskedWhoYouAre) {
    // D-20261120 fix 6 (leads 200083, 200087): "...some confusion. I'm the AI leasing
    // assistant for Mattgab Management, and I handle..." lost only the intro clause
    // and was spoken as "...some confusion. , and I handle...". When the intro starts
    // a sentence and runs into ", and ...", drop the clause AND the joiner, then
    // capitalize what is left of the sentence.
    t = t.replace(/(^|[.!?]\s+)(?:this is|i am|i'?m) the ai (?:leasing )?assistant for mattgab management\s*,\s*(?:and|so|y)?\s*(\S)/ig,
      (m, pre, ch) => pre + ch.toUpperCase());
    t = t.replace(/\s*(this is|i am|i'?m) the ai (leasing )?assistant for mattgab management[.!]?\s*/ig, ' ');
    // Pass 12: drop the WHOLE intro sentence ("Soy el asistente ... Mattgab Management."), only where a sentence
    // starts. The old pattern cut just "Soy el asistente de IA" and left "de arrendamiento de ..." behind.
    t = t.replace(/(?<=^|[.!?]\s*)soy el asistente[^.!?¡¿]*(?:[.!?]\s*|$)/ig, '');
  }
  return t.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

function splitSentences_(text) {
  return String(text || '').split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
}

function normalizeSentence_(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9áéíóúñü\s]/g, '').replace(/\s+/g, ' ').trim();
}

function contentTokens_(s) {
  const stop = new Set(['i','im','i am','am','is','are','the','a','an','you','your','to','of','and','for','with','on','in','at','it','that','this','right','now','please','just']);
  return normalizeSentence_(s).split(' ').filter(w => w && !stop.has(w));
}

const NUMBER_WORDS_RE = /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|cien|ciento|mil)\b/g;
const UNIT_TYPE_RE = /\b((?:1|2|3|one|two|three|uno|dos|tres)\s*(?:bed(?:room)?s?|br|rec[aá]maras?)|studio|estudio)\b/g;

function distinctiveSets_(s) {
  const n = normalizeSentence_(s);
  const beds = new Set((n.match(UNIT_TYPE_RE) || []).map(x => x.replace(/\s+/g, ' ')));
  const digits = new Set(n.match(/\d+/g) || []);
  const words = new Set(n.match(NUMBER_WORDS_RE) || []);
  return { beds, digits, words };
}

function distinctivesDiffer_(a, b) {
  const A = distinctiveSets_(a);
  const B = distinctiveSets_(b);
  const differ = (sa, sb) => {
    if (!sa.size && !sb.size) return false;
    if (sa.size !== sb.size) return true;
    for (const x of sa) if (!sb.has(x)) return true;
    return false;
  };
  return differ(A.beds, B.beds) || differ(A.digits, B.digits) || differ(A.words, B.words);
}

function sentencesAreNearDuplicates_(a, b) {
  const na = normalizeSentence_(a);
  const nb = normalizeSentence_(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  // Do not collapse sentences that quote different unit types, digits, or number words.
  if (distinctivesDiffer_(a, b)) return false;
  const shorter = na.length <= nb.length ? na : nb;
  const longer  = na.length <= nb.length ? nb : na;
  if (longer.includes(shorter) && shorter.length / longer.length >= 0.8) return true;
  const ta = contentTokens_(a);
  const tb = contentTokens_(b);
  if (!ta.length || !tb.length) return false;
  if (ta.join(' ') === tb.join(' ')) return true;
  const setA = new Set(ta);
  const setB = new Set(tb);
  let inter = 0;
  for (const w of setA) if (setB.has(w)) inter++;
  const union = new Set([...setA, ...setB]).size;
  const jaccard = union ? inter / union : 0;
  // High bar: tour-link vs application-link share many words and must NOT collapse.
  return jaccard >= 0.92;
}

function dedupeRepeatedSentences(text) {
  const parts = splitSentences_(text);
  const kept = [];
  for (const p of parts) {
    if (kept.some(k => sentencesAreNearDuplicates_(k, p))) continue;
    kept.push(p);
  }
  return kept.join(' ');
}

function hoursForbiddenPhrases_() {
  return [
    { re: /by appointment only/ig, key: 'by appointment only' },
    { re: /sundays? closed/ig, key: 'sunday closed' },
    { re: /closed on sundays?/ig, key: 'sunday closed' },
    { re: /solo con cita/ig, key: 'solo con cita' },
    { re: /domingo cerrado/ig, key: 'domingo cerrado' }
  ];
}

function sentenceMentionsHours_(s) {
  return /\b(hours|horario|open|opened|closed|cerrado|o'?clock|\d\s*a\.?m\.?|\d\s*p\.?m\.?)\b/i.test(s)
    || (/\b(appointment|cita)\b/i.test(s) && /\b(office|oficina|hours|horario|open|abiert)/i.test(s));
}

function sentenceIsTourOrAppointmentBooking_(s) {
  return /\b(tours?|showing|visit|recorrido|visita)\b/i.test(s);
}

function sentenceLooksSpanish_(s) {
  return /[¿¡áéíóúñü]/i.test(s)
    || /\b(horario|abiertos?|s[aá]bados?|domingo|cita|enlace|oficina|nuestro|nuestros)\b/i.test(s);
}

function sanitizeHoursInReply(text, property, opts) {
  opts = opts || {};
  const allowed = `${(property && property.hours) || ''} ${(property && property.hours_es) || ''}`.toLowerCase();
  const forbiddenUsed = hoursForbiddenPhrases_().filter(p => {
    p.re.lastIndex = 0;
    const present = p.re.test(text || '');
    p.re.lastIndex = 0;
    if (!present) return false;
    return !allowed.includes(p.key);
  });
  if (!forbiddenUsed.length) return String(text || '');
  const parts = splitSentences_(text);
  const anySpanishHoursHit = parts.some(p => {
    const hits = forbiddenUsed.some(f => { f.re.lastIndex = 0; return f.re.test(p); });
    return hits && !sentenceIsTourOrAppointmentBooking_(p) && sentenceMentionsHours_(p) && sentenceLooksSpanish_(p);
  });
  const useSpanish = !!(opts.isSpanish || anySpanishHoursHit) && !!(property && property.hours_es);
  // On a Spanish call with no hours_es in the store, do not insert English hours.
  const spanishWithoutStore = !!(opts.isSpanish || anySpanishHoursHit) && !(property && property.hours_es);
  let canon = '';
  if (useSpanish) {
    canon = formatHoursStatement_(property.hours_es, 'es');
  } else if (!spanishWithoutStore && property && property.hours) {
    canon = formatHoursStatement_(property.hours, 'en');
  }
  const kept = [];
  let replaced = false;
  for (const p of parts) {
    const hitsForbidden = forbiddenUsed.some(f => { f.re.lastIndex = 0; return f.re.test(p); });
    if (hitsForbidden && sentenceIsTourOrAppointmentBooking_(p)) {
      kept.push(p);
      continue;
    }
    if (hitsForbidden && sentenceMentionsHours_(p)) {
      if (!replaced && canon) { kept.push(canon); replaced = true; }
      continue;
    }
    kept.push(p);
  }
  // Only insert the canonical hours line when an hours sentence was actually replaced.
  return kept.join(' ').replace(/\s+/g, ' ').trim();
}

function isOnlyGreetingOrReintro_(text) {
  let s = String(text || '').trim();
  if (!s) return true;
  s = stripTimeOfDayGreetingOnly_(s);
  s = s.replace(/^\s*(hi|hello|hey)[,!.]?\s*/i, '');
  s = s.replace(/(this is|i am|i'?m) the ai (leasing )?assistant[^.!?]*[.!?]?/ig, ' ');
  s = s.replace(/thank you for calling[^.!?]*[.!?]?/ig, ' ');
  s = s.replace(/gracias por llamar[^.!?¡¿]*[.!?]?/ig, ' ');
  s = s.replace(/soy el asistente(?: de ia)?(?: de mattgab(?: management)?)?[^.!?¡¿]*[.!?]?/ig, ' ');
  return !s.replace(/[ \t.,!?'"]+/g, ' ').trim();
}

function polishAssistantReply(text, opts) {
  opts = opts || {};
  const original = stripMarkdownForSpeech_(String(text || ''));   // D-20261112-22: plain spoken text only
  let t = sanitizeGreeting(original, opts);
  t = sanitizeHoursInReply(t, opts.property, opts);
  t = dedupeRepeatedSentences(t);
  t = String(t || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  t = fixOrphanSentenceStarts_(t);   // D-20261120 fix 6 fallback: never speak ". , and"
  if (t && !(isOnlyGreetingOrReintro_(t) && !opts.callerAskedWhoYouAre)) return t;
  const fallback = stripTimeOfDayGreetingOnly_(original).replace(/[ \t]+/g, ' ').trim();
  if (fallback && !(isOnlyGreetingOrReintro_(fallback) && !opts.callerAskedWhoYouAre)) return fallback;
  return opts.isSpanish ? SAFE_REPLY_ES : SAFE_REPLY_EN;
}

// D-20261120 fix 6 fallback. Any sanitizer that removes a clause can leave a
// sentence that starts with a comma (". , and I handle"). Drop the orphan
// comma and a dangling joiner, and capitalize the first letter.
function fixOrphanSentenceStarts_(text) {
  let t = String(text || '');
  t = t.replace(/(^|[.!?]\s+)\s*,\s*(?:(?:and|so|but|y|pero)\s+)?(\S)/gi, (m, pre, ch) => (pre ? pre.replace(/\s*$/, ' ') : '') + ch.toUpperCase());
  return t.replace(/^\s+/, '').replace(/[ \t]{2,}/g, ' ');
}

function neverEmptyReply(text, opts) {
  const t = String(text || '').trim();
  if (t) return t;
  return (opts && opts.isSpanish) ? SAFE_REPLY_ES : SAFE_REPLY_EN;
}

function hasCallerId(from) {
  const s = String(from || '').trim();
  if (!s || /^unknown$/i.test(s)) return false;
  const digits = s.replace(/\D/g, '');
  return digits.length >= 7;
}

function sanitizeSummaryCallback(text, from) {
  const raw = String(text || '');
  if (!hasCallerId(from)) return raw;
  return raw
    .replace(/\bno callback number was captured\b/gi, 'the caller ID is already on the lead row')
    .replace(/\bno callback number (is |was )?(available|present|on (the|this) (row|lead|file))\b/gi, 'the caller ID is already on the lead row')
    .replace(/\b(we )?(do not|don't) have a(n)? (callback )?number\b/gi, 'the caller ID is already on the lead row');
}

// Staff aliases. Canonical names only. Yaneli -> Yanelia, Hosie -> Jose.
// Used at runtime by detectHumanAsk, detectFactualIntent, and staff routing helpers.
const STAFF_ALIASES = {
  yaneli: 'yanelia', yenelia: 'yanelia', janelia: 'yanelia', daniela: 'yanelia', janelle: 'yanelia', yanelia: 'yanelia',
  hosie: 'jose', jose: 'jose', 'josé': 'jose', joseph: 'jose', 'hose-a': 'jose', hosea: 'jose',
  viola: 'viola', viyola: 'viola', violeta: 'viola', biola: 'viola', fiola: 'viola', violet: 'viola',
  brian: 'brian', bryan: 'brian', brain: 'brian', brien: 'brian', ryan: 'brian',
  angel: 'angel', anjel: 'angel', angie: 'angel', angela: 'angel'
};

// Names no longer on the call tree but still recognized so we can give the
// departure message (Felipa) or take a message for Viola or Jose (Stephany,
// routed by the caller's need) instead of inventing a route. Not used for
// extensions. Aliases stay internal so speech-to-text variants are recognized;
// they are not spoken to callers.
const STAFF_DEPARTED_ALIASES = {
  felipa: 'felipa', salipa: 'felipa', filipa: 'felipa', felipe: 'felipa', falipa: 'felipa', philippa: 'felipa', phylipa: 'felipa',
  stephany: 'stephany', stephanie: 'stephany', stefanie: 'stephany', estefani: 'stephany', estefany: 'stephany', tiffany: 'stephany'
};

function staffNameAlternation_() {
  const names = new Set();
  for (const k of Object.keys(STAFF_ALIASES)) names.add(k);
  for (const k of Object.keys(STAFF_DEPARTED_ALIASES)) names.add(k);
  return Array.from(names)
    .sort((a, b) => b.length - a.length)
    .map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
}

function mentionsStaffName(text) {
  const re = new RegExp('\\b(?:' + staffNameAlternation_() + ')\\b', 'i');
  return re.test(String(text || ''));
}

function canonicalStaffName(heard) {
  const t = String(heard || '').trim().toLowerCase().replace(/[.,!?¿¡]+$/g, '');
  if (!t) return '';
  if (STAFF_ALIASES[t]) return STAFF_ALIASES[t];
  const ascii = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return STAFF_ALIASES[ascii] || '';
}

function staffHasKnownExtension(canonical) {
  // Known call-tree extensions only. Do not invent one for Yanelia.
  const map = { viola: '1', brian: '1', angel: '2', jose: '3' };
  return map[canonical] || '';
}

function normalizeStaffHeard_(heard) {
  return String(heard || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[.,!?¿¡]+$/g, '');
}

function canonicalDepartedStaffName(heard) {
  const t = normalizeStaffHeard_(heard);
  if (!t) return '';
  if (STAFF_DEPARTED_ALIASES[t]) return STAFF_DEPARTED_ALIASES[t];
  return '';
}

function mentionsStephanyAlias_(text) {
  return /\b(?:stephany|stephanie|stefanie|estefani|estefany|tiffany)\b/i.test(String(text || ''));
}

function departedStaffMessageTarget_(conversation) {
  // Maintenance (and emergencies, which also classify as maintenance calls)
  // go to Jose. Leasing, resident, and unspecified needs go to Viola.
  if (isMaintenanceCall(conversation || [], { recentUserTurns: 3 })) return 'jose';
  return 'viola';
}

function departedStaffMessage_(isSpanish, target) {
  const who = target === 'jose' ? 'jose' : 'viola';
  if (who === 'jose') return isSpanish ? JOSE_MESSAGE_ES : JOSE_MESSAGE_EN;
  return isSpanish ? VIOLA_MESSAGE_ES : VIOLA_MESSAGE_EN;
}

function normalizeForMatch_(text) {
  return String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function hasExtremeHeat_(t) {
  const s = normalizeForMatch_(t);
  if (/\b(extreme(?:ly)?(?:\s+hot|\s+heat)?|heat wave|dangerous heat|hundred degrees|ola de calor|calor (extremo|peligroso)|peligroso por el calor)\b/.test(s)) return true;
  // Only treat 100-139 as a temperature when it sits next to degrees/grados/°
  // or in "it's NNN" / "hace NNN" style phrasing. Ignore numbers after unit,
  // apartment, apt, #, unidad, or departamento (residents often give a unit).
  const re = /\b(1[0-3]\d)\b/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const start = m.index;
    const end = start + m[1].length;
    const before = s.slice(Math.max(0, start - 48), start);
    const after = s.slice(end, end + 16);
    if (/(?:unit|apartment|apt\.?|unidad|departamento|#)\s*(?:number|no\.?|num(?:ero)?)?\s*(?:is|es|:)?\s*$/i.test(before)) continue;
    if (/^\s*(?:degrees?|grados|°)/i.test(after)) return true;
    if (/(?:degrees?|grados|°)\s*$/i.test(before)) return true;
    if (/(?:it(?:'?s|\s+is|\s+was)|\bits\b|hace|esta\s+a|outside|afuera)\s*$/i.test(before)) return true;
  }
  return false;
}

function isNoOrBrokenAc_(t) {
  if (/\b(sin aire(?: acondicionado)?|no hay aire(?: acondicionado)?)\b/.test(t)) return true;
  if (/\b(no (?:a\/?c|ac|air conditioning|air conditioner|cooling))\b/.test(t)) return true;
  if (/\b(a\/?c|ac|air conditioning|air conditioner|aire acondicionado)\b/.test(t)
      && /\b(out|down|broken|not working|isn'?t working|no funciona|descompuest|no sirve)\b/.test(t)) return true;
  return false;
}

function hasDangerSignal_(t) {
  return /\b(gas|fuga de gas|huele a gas|olor a gas|fire|flames?|en llamas|smoke|humo|burning smell|olor a quemado|sparks?|chispas|flood(?:ing|ed)?|inundacion|se inundo|burst|revento|water pouring|sewage|carbon monoxide|monoxido de carbono|electrical|electrico|on fire|peligro)\b/.test(t)
    || hasExtremeHeat_(t);
}

function isTrueEmergency(text) {
  const t = normalizeForMatch_(text);
  if (!t.trim()) return false;
  const fridge = /\b(refrigerator|fridge|freezer|congelador|refrigerador)\b/.test(t);
  // A broken refrigerator is never an emergency unless a danger word is also present.
  if (fridge && !hasDangerSignal_(t)) return false;

  if (/\b(gas leak|smell(?:s|ing)? (?:of |like )?gas|smells like gas|like gas near|gas line|carbon monoxide|monoxido de carbono|fuga de gas|huele a gas|olor a gas)\b/.test(t)) return true;
  // "electrical outlet is not working" alone is not an emergency; sparks,
  // smoke, or burning from an outlet still are.
  if (/\b(on fire|fire in|flames?|en llamas|i smell smoke|smell(?:s|ing)? smoke|burning smell|olor a (quemado|humo)|humo\b|sparks?(?: coming)?|sparking|chispas|electrical (fire|sparks?)|outlet spark)\b/.test(t)) return true;
  if (/\b(?:something is burning|(?:is|are) burning)\b/.test(t)) return true;
  if (/\b(?:stove|oven|estufa|horno)\b/.test(t) && /\b(?:smok(?:e|ing)|humo|quemando)\b/.test(t)) return true;
  if (/\b(?:sparks?|sparking|smoke|smok(?:e|ing)|burning|chispas|humo|quemando)\b/.test(t)
      && /\b(?:outlet|enchufe|tomacorriente)\b/.test(t)) return true;
  if (/\b(flood(?:ing|ed)?|inundacion|se inundo|inundo mi|burst pipe|pipe burst|pipes? (?:has |have )?burst|has burst|se revento un tubo|tubo reventado|water (is )?pouring|sewage (back-?up|backing up)|desborde de (agua|alcantarilla))\b/.test(t)) return true;
  // "water everywhere" is an emergency only when it is not just a fridge/appliance leak.
  if (/\bwater everywhere\b/.test(t) && !fridge) return true;
  if (/\b(no heat|no heating|sin calefaccion|no hay calefaccion|sin calenton|no tengo calefaccion)\b/.test(t)) return true;
  if (/\b(heater|calefaccion|calenton)\b/.test(t)
      && /\b(not working|is out|broken|isn'?t working|no funciona|descompuest)\b/.test(t)
      && /\b(freezing|below zero|extreme cold|peligroso|hace mucho frio|it is (so )?cold)\b/.test(t)) return true;
  if (isNoOrBrokenAc_(t) && hasExtremeHeat_(t)) return true;
  if (/\b(locked out|cerrado (afuer|fuer)|me quede (afuer|fuera)|quedo (afuer|fuera))\b/.test(t)
      && /\b(child|kid|baby|nino|nina|bebe|infant|toddler)\b/.test(t)) return true;
  return false;
}

const APPLIANCE_RE = /\b(refrigerator|fridge|freezer|oven|stove|dishwasher|disposal|garbage disposal|sink|toilet|heater|hot water|outlet|thermostat|smoke detector|air conditioner|air conditioning|a\/?c\b|ac\b|washer|dryer|lavadora|estufa|horno|lavavajillas|fregadero|inodoro|calentador|calefacci[oó]n|calefaccion|refrigerador|congelador|aire acondicionado|tuber[ií]a|pipe|faucet|llave|grifo|microondas|microwave)\b/i;

const PROBLEM_RE = /\b(broken|broke|is out|went out|is down|not working|isn'?t\s+(working|cooling|running|on|functioning)|won'?t\s+(work|turn|start|cool|run|flush|drain)|doesn'?t\s+(work|turn|start|cool|run|flush|drain)|does not work|stopped working|has stopped|it stopped|stopped(?!\s+by)|leaking|leak(?:s|ing)?|dripping|overflowing|clogged|backed up|no (?:cold|cool|hot water)|out of order|needs? (?:repair|fixing|to be fixed)|not cooling|isn'?t cooling|no funciona|no est[aá] funcionando|se descompuso|descompuest[oa]|gotea|goteando|est[aá] rot[oa]|no sirve|no enfr[ií]a|tapad[oa]|desbord)\b/i;

const EXPLICIT_MAINT_REQUEST_RE = /\b(maintenance request|work order|request(?:ing)? maintenance|need(?:s| to)?(?: put in| file| submit)? (?:a )?maintenance|put in a (?:maintenance )?request|solicitud de mantenimiento|pedido de mantenimiento|reporte de mantenimiento|quiero reportar|necesito mantenimiento)\b/i;

const RESIDENT_RE = /\b(i(?:'?m| am) a (?:current )?resident|this is a resident|i live (?:here|in|at)|soy residente|soy inquilin[oa]|vivo (?:aqu[ií]|en))\b/i;

function isProspectRepairPolicyQuestion(text) {
  const t = String(text || '').toLowerCase();
  if (EXPLICIT_MAINT_REQUEST_RE.test(t) || (APPLIANCE_RE.test(t) && PROBLEM_RE.test(t))) return false;
  if (/\b(who pays|are repairs included|what if something breaks|is that covered|repair cost|are repairs covered|what is the maintenance like|tell me about maintenance|mantenimiento las 24|24[-\s]?hour maintenance|how (?:fast|quickly) (?:are )?repairs|repairs handled|maintenance like)\b/.test(t)) return true;
  // Amenity / feature questions about an appliance, with no problem signal.
  if (/\b(does (?:it|the (?:apartment|unit|place)) come with|do you have|is there a|does the unit have|is the \w+ electric|incluye|tienen|hay un[oa]?)\b/.test(t)
      && APPLIANCE_RE.test(t)
      && !PROBLEM_RE.test(t)) return true;
  return false;
}

function hasProblemNearAppliance_(text) {
  const raw = String(text || '');
  if (!raw.trim()) return false;
  const sentences = splitSentences_(raw);
  if (!sentences.length) sentences.push(raw);
  for (const s of sentences) {
    if (APPLIANCE_RE.test(s) && PROBLEM_RE.test(s)) return true;
  }
  // If punctuation was missing, also check the whole utterance.
  if (APPLIANCE_RE.test(raw) && PROBLEM_RE.test(raw)) return true;
  return false;
}

function isMaintenanceIssue(text) {
  const t = String(text || '');
  if (!t.trim()) return false;
  if (isProspectRepairPolicyQuestion(t)) return false;
  if (EXPLICIT_MAINT_REQUEST_RE.test(t)) return true;
  if (hasProblemNearAppliance_(t)) return true;
  if (RESIDENT_RE.test(t) && PROBLEM_RE.test(t)) return true;
  if (/\b(my|our|en mi|en el) (apartment|unit|apto|apartamento)\b/i.test(t) && PROBLEM_RE.test(t)) return true;
  return false;
}

function recentUserTurns_(conversation, n) {
  const turns = (conversation || []).filter(m => m.role === 'user').map(m => m.content || '');
  if (!n) return turns;
  return turns.slice(-Math.max(1, n));
}

function isMaintenanceCall(conversation, opts) {
  opts = opts || {};
  const slice = recentUserTurns_(conversation, opts.recentUserTurns);
  const joined = slice.join('\n');
  if (isTrueEmergency(joined) || slice.some(line => isTrueEmergency(line))) return true;
  if (slice.some(line => isMaintenanceIssue(line))) return true;
  // Appliance on one recent turn, problem on another.
  if (slice.length > 1 && hasProblemNearAppliance_(joined)) return true;
  return false;
}

function flagMaintenanceAction(existingAction, conversation, callerId) {
  if (!isMaintenanceCall(conversation)) return existingAction || '';
  const userText = recentUserTurns_(conversation).join('\n');
  const emergency = isTrueEmergency(userText);
  const prefix = emergency ? 'MAINTENANCE EMERGENCY:' : 'MAINTENANCE:';
  const current = String(existingAction || '').trim();
  if (/\bMAINTENANCE(\s+EMERGENCY)?:/i.test(current)) return current;
  const idNote = hasCallerId(callerId) ? ' Callback number is the caller ID on the lead row.' : '';
  const maintBody = 'Take the message (name, unit, issue) and give extension 3.' + idNote;
  // Keep existing lead flags (TOUR REQUESTED, CALLBACK REQUESTED, etc.) visible.
  if (current && !/no follow.?up/i.test(current)) {
    return (current.replace(/[.;\s]+$/, '') + '; ' + prefix + ' ' + maintBody).substring(0, 240);
  }
  return (prefix + ' ' + maintBody).substring(0, 240);
}

// D-20261112-22: a caller whose whole reply is "message" (or "leave a message", "mensaje", "recado") wants to leave one.
const BARE_MESSAGE_RE_ = /^\s*(?:(?:hi|hello|hey|um|uh|yes|yeah|a|the|just|i\s+want\s+to|i\s+would\s+like\s+to|i'd\s+like\s+to|quiero|quisiera)[\s,]+)*(?:leave\s+(?:a\s+)?|dejar\s+(?:un\s+)?)?(?:messages?|mensaje|un\s+mensaje|recado|un\s+recado)\s*[.!?]*\s*$/i;
function isBareMessageRequest_(text) {
  return BARE_MESSAGE_RE_.test(String(text || ''));
}

// ============================================================
// D-20261120 fixes 3, 4, 5 and name spelling (helpers)
// ============================================================
// Fix 3 (leads 200091, 200092, 200094, prior-tenant rows): former-tenant
// balance or collections calls, and city or agency calls (inspectors,
// caseworkers, eviction questions), are not NMF sales leads. Jenea, Nov 20:
// they go to Viola. Routing uses the EXISTING take-a-message-for-Viola path
// (VIOLA_MESSAGE_*); no new phone number. The lead row is tagged non-lead.
//
// Status written for a non-lead row. These statuses already exist on the
// dashboard (Other Callers) and are hidden from the Mailchimp/Twilio welcome
// sync, so a non-lead caller never gets a welcome text. Default 'resident'
// (Other Callers > Residents, which Viola works). LEO_NONLEAD_STATUS can pick
// another existing category; anything else falls back to the default.
// OPEN QUESTION for Jenea: is 'resident' right for city and agency calls too?
const NONLEAD_ALLOWED_STATUSES_ = ['resident', 'vendor', 'maintenance', 'transfer'];
// D-20261123-01 fix 4 (lead 200116): current residents are non-leads for Viola.
// OPEN QUESTION for Jenea (category / status for residents). Until she decides,
// LEO_RESIDENT_STATUS (Railway variable, optional) picks one of the allowed
// statuses above; unset or anything else = 'resident', the current default.
const RESIDENT_LEAD_STATUS = NONLEAD_ALLOWED_STATUSES_.indexOf(String(process.env.LEO_RESIDENT_STATUS || '').trim().toLowerCase()) !== -1
  ? String(process.env.LEO_RESIDENT_STATUS).trim().toLowerCase()
  : 'resident';
// D-20261123-01 fix 4: obvious spam (robocalls, sales pitches to the business,
// scams) is saved with status 'spam' (an existing dashboard status that the
// welcome texts and follow-ups already skip), never as a sales lead.
// LEO_SPAM_STATUS may pick 'spam' or 'vendor'; anything else = 'spam'.
const SPAM_LEAD_STATUS = ['spam', 'vendor'].indexOf(String(process.env.LEO_SPAM_STATUS || '').trim().toLowerCase()) !== -1
  ? String(process.env.LEO_SPAM_STATUS).trim().toLowerCase()
  : 'spam';
const NONLEAD_LEAD_STATUS = NONLEAD_ALLOWED_STATUSES_.indexOf(String(process.env.LEO_NONLEAD_STATUS || '').trim().toLowerCase()) !== -1
  ? String(process.env.LEO_NONLEAD_STATUS).trim().toLowerCase()
  : 'resident';
// Who non-lead messages are for. Viola is already on the call tree (ext 1 via
// the office line); no new number or address is needed for a message.
const NONLEAD_ROUTE_TO = 'Viola';

function callerTurnsText_(conversation) {
  return (conversation || []).filter(m => m && m.role === 'user').map(m => String(m.content || '')).join('\n');
}

// D-20261120-13: housing authority, housing program or caseworker calling to
// place a client (voucher holder, participant, family) or asking about units,
// availability, tours or applying. Jenea, Nov 20 2026: "we do take section 8
// and housing authorities from city". These are leasing referrals, so Leo runs
// the normal intake. Returns false for enforcement callers and for calls about
// an existing tenancy (a current tenant, a balance, a court case, a complaint).
// Inspection, HAP, recertification or payment calls count only when there is
// also an explicit placement ask (client looking, availability, tour, apply).
// FAIR HOUSING: this only decides routing. It never ranks programs or callers.
function housingReferralCall_(conversation) {
  const raw = callerTurnsText_(conversation);
  if (!raw.trim()) return false;
  const t = normalizeForMatch_(raw).replace(/[’']/g, '');
  const selfIdLead = '\\b(im|i am|this is|calling from|calling with|calling on behalf of|i work for|i work with|i work at|soy|llamo de|llamo del|hablo de|hablo del|le llamo de|de parte de)\\b[^.?!\\n]{0,60}?\\b';
  const referrerTerm = '(housing authority|housing department|housing program|housing programs|housing services|housing navigator|housing specialist|housing case manager|rehousing|re housing|hud vash|vash|home inc|maricopa|city of phoenix|the city|county|department of|human services|hsd|caseworker|case worker|case manager|social worker|la ciudad|el condado|departamento de|autoridad de vivienda|programa de vivienda|programas de vivienda|trabajador social|trabajadora social|administrador de casos|administradora de casos)';
  const enforcementTerm = '(code enforcement|code compliance|neighborhood services|inspector|inspectora?|dcs|police|sheriff|constable|justice court|the court|process server|fire department|la corte|policia|alguacil)';
  if (!new RegExp(selfIdLead + referrerTerm + '\\b').test(t)) return false;
  if (new RegExp(selfIdLead + enforcementTerm + '\\b').test(t)) return false;
  // About an existing tenancy or a dispute: Viola, not leasing.
  const tenancy = /\b(your|current|existing) (tenants?|residents?)\b|\bone of your (tenants|residents)\b|\b(tenant|resident) (in|at|of|named|who lives|who lived)\b|\b(lives|living|lived) (there|at your|in your)\b|\b(court|hearing|subpoena|complaint|violation|citation|balance|owes?|owed|debt|collections?|welfare check|wellness check|police report)\b|\b(sus? inquilin[oa]s?|un inquilino suyo|una inquilina suya|vive (ahi|alli|en su)|vivia (ahi|alli|en su)|corte|audiencia|queja|violacion|multa|saldo|deuda|cobranza|reporte policial)\b/;
  if (tenancy.test(t)) return false;
  // Strong placement asks (EN and ES).
  const who = '(client|clients|participant|participants|family|families|veteran|veterans|voucher holders?|someone|a person|people|household|households|cliente|clientes|clienta|clientas|participantes?|familias?|persona|personas|veteranos?)';
  const strong = new RegExp(
    '\\b(availability|available|vacanc(y|ies)|openings?|tours?|schedule a (tour|visit|showing)|showings?|apply|applying|application|applications|' +
    'looking for (a |an )?(place|apartment|unit|units|home|housing|rental|(one|two|three|1|2|3)[ -]?(bed|bedroom|br))|' +
    '(place|placing|house|housing|refer|referring|relocate|relocating) (a |my |our |one of our )?' + who + '|' +
    who + '\\b[^.?!\\n]{0,50}\\b(looking|needs?|searching|in need|wants?|interested|ready to (move|lease|rent))|' +
    '(accept|take|work with|do you accept|do you take)\\b[^.?!\\n]{0,25}\\b(vouchers?|section 8|housing choice|rental assistance|hud|vash|housing authority)|' +
    'disponibles?|disponibilidad|vacantes?|recorrido|aplicar|solicitud|' +
    'busca(ndo|mos)? (un |una )?(apartamento|departamento|lugar|vivienda|casa)|' +
    '(ubicar|colocar|alojar|referir|reubicar) (a )?(un |una |mi |nuestra |nuestro |nuestros |nuestras )?' + who + '|' +
    who + '\\b[^.?!\\n]{0,50}\\b(busca|buscan|necesita|necesitan|quiere|quieren|interesad[oa]s?)|' +
    '(aceptan|toman|trabajan con)\\b[^.?!\\n]{0,25}\\b(vales?|vouchers?|seccion 8|asistencia|autoridad de vivienda))\\b');
  // Weaker leasing asks: bedroom size or price, from a self-identified program caller.
  const weak = /\b((one|two|three|1|2|3)[ -]?(bed|beds|bedroom|bedrooms|br)|how much (is|are|for)|what (is|are) (the )?(rent|rents|price|prices)|(una|dos|tres|1|2|3) recamaras?|cuanto (cuesta|es)|precio|precios)\b/;
  // Program paperwork about a specific unit: needs a strong placement ask.
  const paperwork = /\b(inspection|inspections|inspect|inspected|hqs|reinspection|re inspection|hap|recert\w*|payment|payments|rent increase|rent change|tenant portion|abatement|notice|inspeccion|inspecciones|pago|pagos|recertificacion|aumento de renta|aviso)\b/;
  if (strong.test(t)) return true;
  return weak.test(t) && !paperwork.test(t);
}

function classifyNonLeadCall_(conversation) {
  const raw = callerTurnsText_(conversation);
  if (!raw.trim()) return null;
  const t = normalizeForMatch_(raw).replace(/[’']/g, '');
  // Former tenant + money question.
  const former = /\b(used to live|lived there|lived here|i lived|we lived|moved out|move out|former (tenant|resident)|previous (tenant|resident)|prior (tenant|resident)|ex tenant|when i (lived|was living|rented)|my old (apartment|unit|lease)|ya no vivo|vivia (ahi|aqui|alli)|vivi (ahi|aqui|alli)|me mude|inquilino anterior|ex inquilin[oa])\b/;
  const money = /\b(balance|owe|owed|owing|debt|collections?|collection agency|credit report|credit bureau|charged me|charges|final bill|deposit back|deposit refund|saldo|deuda|debo|cobranza|cobro|reporte de credito|cargos)\b/;
  const aboutUs = /\b(you guys|your company|your office|mattgab|matt gab|the property|ustedes|su compania|su oficina)\b[^.?!\n]{0,60}\b(collections?|credit report|reporte de credito|cobranza)\b|\b(collections?|credit report|reporte de credito|cobranza)\b[^.?!\n]{0,60}\b(you guys|your company|mattgab|matt gab|ustedes)\b/;
  if ((former.test(t) && money.test(t)) || aboutUs.test(t)) return { kind: 'former_tenant', label: 'former resident balance or collections' };
  // City, agency or caseworker, identified by the caller about themselves.
  // D-20261120-13 (Jenea, Nov 20: "we do take section 8 and housing
  // authorities from city"): a housing authority, housing program or
  // caseworker placing a client is a LEASING REFERRAL, not a non-lead. See
  // housingReferralCall_. Enforcement callers (code enforcement, inspectors,
  // police, courts, DCS and the like) and agency calls that are not about
  // renting still go to Viola.
  const enforcementTerm = '(code enforcement|code compliance|neighborhood services|inspector|inspectora?|dcs|police|sheriff|constable|justice court|the court|process server|fire department|la corte|policia|alguacil)';
  const agencyTerm = '(city of phoenix|the city|code enforcement|code compliance|neighborhood services|inspector|caseworker|case worker|case manager|social worker|human services|hsd|housing authority|department of|county|dcs|police|sheriff|constable|justice court|the court|process server|fire department|la ciudad|trabajador social|trabajadora social|inspectora?|departamento de|la corte|policia|alguacil|autoridad de vivienda|programa de vivienda)';
  const selfIdLead = '\\b(im|i am|this is|calling from|calling with|calling on behalf of|i work for|i work with|i work at|soy|llamo de|llamo del|hablo de|hablo del|le llamo de|de parte de)\\b[^.?!\\n]{0,60}?\\b';
  const selfId = new RegExp(selfIdLead + agencyTerm + '\\b');
  const selfIdEnforcement = new RegExp(selfIdLead + enforcementTerm + '\\b');
  const ownWorker = /\b(my|mi) (caseworker|case worker|case manager|social worker|trabajador(a)? social)\b/;
  const referral = housingReferralCall_(conversation);
  if (selfId.test(t) && !ownWorker.test(t) && (selfIdEnforcement.test(t) || !referral)) return { kind: 'agency', label: 'city, agency or caseworker call' };
  // A housing program or caseworker placing a client is a lead; their
  // client's eviction history is a screening matter for staff, not a case call.
  if (referral) return null;
  // Eviction questions from a third party or about a case (not a prospect's screening question).
  const eviction = /\b(eviction|evict|evicted|desalojo|desalojar)\b/;
  const caseWords = /\b(request|notice|clarif\w*|case|hearing|filing|filed|paperwork|writ|judgment|aviso|demanda|orden|audiencia)\b/;
  const screening = /\b(do you|would you|can i|will you|could i|would i|aceptan|puedo)\b[^.?!\n]{0,50}\b(accept|approve|rent|apply|qualify|aplicar|rentar|calificar)\b|\b(i have|i had|tengo|tuve) (an |a |un )?(eviction|desalojo)\b/;
  if (eviction.test(t) && caseWords.test(t) && !screening.test(t)) return { kind: 'agency', label: 'eviction question' };
  // D-20261123-01 fix 4 (lead 200116): the caller says they live here now.
  if (currentResidentCall_(conversation)) return { kind: 'resident', label: 'current resident' };
  return null;
}

// D-20261123-01 fix 4: a current resident, in the caller's own words ("I live
// there", "I'm a resident here", "I want to transfer to a two bedroom"). Kept
// narrow on purpose: "my lease ends", "my apartment" or "I live here in
// Phoenix" are prospects, not residents. Maintenance calls are routed before
// this (to Jose) and never reach it.
// ============================================================
// D-20261130-03 (Nov 30 audit, leads 200156 and 200157): once a caller is a
// resident (or the call is a maintenance call), Leo stops asking prospect
// questions (bedroom size, move-in date, how they heard about us) and ends
// with a resident goodbye, not "Looking forward to meeting you".
// Off switch (Railway variable, needs Jenea's OK): LEO_RESIDENT_CLOSE=false
// restores the pre-D-20261130-03 behaviour exactly.
// ============================================================
const RESIDENT_CLOSE_ON_ = process.env.LEO_RESIDENT_CLOSE !== 'false';
const RESIDENT_MORE_EN_RE_ = /\b(that|where|which) (i|we) (currently |actually )?live (at|in)\b|\b(unit|apartment|apt|place) (number )?(that |where |which )?(i|we) (currently )?live (at|in)\b|\b(i|we) live in (unit|apartment|apt|building)\b|\bmy (unit|apartment|apt) number\b|\b(i|we) (currently )?rent (here|there|from you)\b/;
const RESIDENT_MORE_ES_RE_ = /\b(donde|en (el|la) que|en que) (yo )?vivo\b|\bvivo en (la unidad|el apartamento|el departamento|el edificio)\b|\bel numero de mi (apartamento|departamento|unidad)\b/;
// Leo asked "are you a current resident ...?" and the caller's NEXT turn says yes
// (and does not pick the tour or apartment-hunting side of an either/or).
function residentAnswerToLeo_(conversation) {
  const conv = conversation || [];
  for (let i = 0; i < conv.length - 1; i++) {
    const m = conv[i];
    if (!m || m.role !== 'assistant') continue;
    const a = normalizeForMatch_(m.content || '');
    if (!/\b(are you (a |an )?(current |existing )?(resident|tenant)|do you (currently )?live (here|there|with us|at (north mountain|windsong))|es usted (residente|inquilin[oa])|vive usted (aqui|ahi|en))\b/.test(a)) continue;
    let j = i + 1;
    while (j < conv.length && conv[j] && conv[j].role !== 'user') j++;
    if (j >= conv.length) continue;
    const uRaw = normalizeForMatch_(conv[j].content || '').replace(/[’']/g, '');
    const u = stripImmigrationStatus_(uRaw).trim();   // D-20261214-01 (no-op unless switch on)
    if (/\b(tour|touring|looking for|interested in|rent an?|renting|apply|applying|available|availability|no\b|nope|not a resident|recorrido|busco|no soy)/.test(u)) continue;
    if (/^(yes|yeah|yep|yup|yes i am|i am|im a resident|i do|correct|thats right|right|uh huh|mhm|si|claro|asi es|sí)\b|\b(current )?resident\b|\b(i|we) live (here|there|at|in)\b|\bthat (i|we) live\b|\bsoy residente\b|\bvivo (aqui|ahi)\b/.test(u)) {
      if (immigrationWordsIn_(uRaw) && !TENANCY_SIGNAL_RE_.test(u)) continue;   // D-20261214-01: immigration words were removed, so a bare "I am" / "yes" is not a yes to "are you a current resident" without a real tenancy signal
      return true;
    }
  }
  return false;
}
// Resident, other non-lead, or maintenance anywhere in the call.
function residentServiceCall_(conversation) {
  if (!RESIDENT_CLOSE_ON_) return false;
  try {
    if (classifyNonLeadCall_(conversation)) return true;
    if (isMaintenanceCall(conversation)) return true;
    // Lead 200157: "I need to speak to maintenance" did not match the repair
    // detectors, so also count a caller asking for maintenance, or Leo taking
    // a message for the maintenance team on this call.
    const callers = normalizeForMatch_(callerTurnsText_(conversation));
    if (MAINT_ASK_RE_.test(callers) && !isProspectRepairPolicyQuestion(callerTurnsText_(conversation))) return true;
    const leo = normalizeForMatch_((conversation || []).filter(m => m && m.role === 'assistant').map(m => String(m.content || '')).join('\n'));
    if (/\b(message to the maintenance team|pass it to the maintenance team|mensaje al equipo de mantenimiento)\b/.test(leo)) return true;
  } catch (e) { return false; }
  return false;
}
const MAINT_ASK_RE_ = /\b(speak|talk|get|reach|connect)( me)? (to|with|through to) (the )?maintenance\b|\b(need|want|calling for|calling about) (the )?maintenance\b|\b(hablar|comunicarme) con (el )?mantenimiento\b|\bnecesito (a )?mantenimiento\b/;
const RESIDENT_CLOSE_EN_ = 'Thank you for calling{NAME}. Have a good day. Goodbye.';
const RESIDENT_CLOSE_ES_ = 'Gracias por llamar{NAME}. Que tenga un buen día. Adiós.';
const PROSPECT_CLOSE_SENT_RE_ = /^(looking forward to meeting you|reach out anytime by call or text|espero conocerle|llame o escriba cuando quiera)/i;
const PROSPECT_INTAKE_Q_RE_ = /\b(when are you (looking|planning|hoping) to move|when (would|do) you (like|want|need) to move|how did you hear about us|which (bedroom )?size are you looking for|what size are you looking for|para cuando piensa mudarse|como se entero de nosotros|que tamano busca)\b[^?]*\?/i;
// Post-process one reply on a resident, non-lead or maintenance call:
// drop prospect intake questions and swap the prospect goodbye for a resident one.
function ensureResidentClose_(text, session, opts) {
  opts = opts || {};
  const t = String(text || '');
  if (!RESIDENT_CLOSE_ON_ || !t.trim() || !session) return t;
  const conv = session.conversation || [];
  if (!conv.some(m => m && m.role === 'user')) return t;
  if (!residentServiceCall_(conv)) return t;
  const es = replyIsSpanish_(t, !!(opts.isSpanish || session.isSpanish));
  let sents = splitSentences_(t);
  const before = sents.length;
  sents = sents.filter(sn => !PROSPECT_INTAKE_Q_RE_.test(normalizeForMatch_(sn).replace(/[¿¡]/g, '')));
  const droppedQ = sents.length !== before;
  let closed = false;
  const out = [];
  for (const sn of sents) {
    if (PROSPECT_CLOSE_SENT_RE_.test(normalizeForMatch_(sn).replace(/^[¿¡\s]+/, ''))) {
      if (!closed) {
        const m = sn.match(/^(?:looking forward to meeting you|espero conocerle),\s*([^.!?]+)[.!?]?$/i);
        const nm = m ? ', ' + m[1].trim() : '';
        out.push((es ? RESIDENT_CLOSE_ES_ : RESIDENT_CLOSE_EN_).replace('{NAME}', nm));
        closed = true;
      }
      continue;
    }
    out.push(sn);
  }
  if (!out.length) {
    return droppedQ ? (es ? '¿Hay algo más en lo que le pueda ayudar?' : 'Is there anything else I can help you with?') : t;
  }
  return out.join(' ');
}

// ============================================================
// D-20261208-13 (STAGED, not deployed): resident cues. 3-month marketing plan, Dec 9 to 15: "Leo texts the tour link on
// every leasing call; better handling of person requests and residents" (owner Leo Call Bot, go-live Yes).
// Leo call review Dec 8 (rank 3): 8 resident calls got prospect questions or pitches (200131, 200136, 200138, 200156, 200169,
// 200173, 200179, 200093). Cues that were missed: paying rent, rent due, the rent portal, a parking pass or permit, a work
// order, "my unit" with a number, "I already moved in". Off unless the Railway variable LEO_RESIDENT_CUES is exactly true.
// With it on, those words make the caller a current resident for the rest of the call (same path as "I live here": no
// prospect questions, no tour, prices or covered-parking pitch, resident goodbye, lead saved with the resident status), Leo
// asks only for the first name, unit number and what they need, and a reply that still pitches is trimmed.
// Not a resident cue on purpose: "how much is rent", "my apartment", "my lease ends" (prospects say these), former residents.
// ============================================================
const RESIDENT_CUES_ON_ = String(process.env.LEO_RESIDENT_CUES || '').trim().toLowerCase() === 'true';
const RESIDENT_CUE_EN_RE_ = new RegExp([
  '\\b(pay|paying|paid|pays|make|making|drop off|dropping off|bring|bringing|turn in) (in )?(my |the |our |this months |this month s )?rent( payment)?\\b',
  '\\b(my|our|the) rent (is |was )?(due|late|past due|payment)\\b',
  '\\brent (is |was )?(due|past due)\\b',
  '\\b(late|behind) (on|with) (my |the |our )?rent\\b',
  '\\b(owe|owed|owing) (on )?(my |the |our )?rent\\b',
  '\\b(amount|balance) (of|on|for) (my |the |our )?rent\\b',
  '\\b(rent|resident|tenant|payment) portal\\b|\\bmy portal\\b|\\btenant web access\\b',
  '\\bwork order\\b|\\bmaintenance request\\b',
  '\\bparking (pass|passes|permit|permits|sticker|stickers|slip|tag|decal|placard)\\b',
  '\\bmy (unit|apartment|apt) (number |no |num |#)?(is )?[a-z]?\\d{1,4}[a-z]?\\b',
  '\\b(i am|im|i live|we live|we are|were|i stay|we stay) (in|at) (unit|apartment|apt|building) ?[a-z]?\\d{1,4}[a-z]?\\b',
  '\\b(i am|im|i live|we live) in [a-z]\\d{1,3}\\b',
  '\\b(already|just|recently) moved in\\b',
  '\\bsince (i|we) moved in\\b'
].join('|'));
const RESIDENT_CUE_ES_RE_ = new RegExp([
  '\\b(pagar|pago|pagos|pague|traer|entregar) (de )?(la |mi |el )?renta\\b',
  '\\b(debo|debemos|atrasad[oa]s?) (con |en )?(la |mi )?renta\\b',
  '\\b(pase|permiso|calcomania|sticker) (de|del|para el) estacionamiento\\b',
  '\\borden de (trabajo|servicio|mantenimiento)\\b',
  '\\bya me mude\\b|\\bya nos mudamos\\b',
  '\\bmi (apartamento|departamento|unidad) (numero |es |#)?(el )?[a-z]?\\d{1,4}[a-z]?\\b',
  '\\b(vivo|vivimos) en (el |la )?(apartamento|departamento|unidad) ?[a-z]?\\d{1,4}\\b'
].join('|'));
// "Do I need a parking permit if I rent a 2 bedroom?" or "I can pay rent on time" is a prospect: a weak cue alone does not count
// when the caller is clearly shopping (looking for, available, bedroom, tour, apply, move in) and gave no other resident cue.
const RESIDENT_CUE_SHOPPING_RE_ = /\b(looking for (an? )?(apartment|unit|place|1|2|3|one|two|three)|available|availability|schedule a tour|take a tour|tour|apply|application|move in date|when can i move|(one|two|three|1|2|3) ?(bed|bedroom|br)s?|busco (un )?(apartamento|departamento)|disponible|recorrido|aplicar|recamaras?)\b/;
function residentCueText_(t) {
  if (!t) return '';
  const m = t.match(RESIDENT_CUE_EN_RE_) || t.match(RESIDENT_CUE_ES_RE_);
  if (!m) return '';
  const cue = m[0];
  // Weak cues (a parking pass, "pay rent") do not count on their own while the caller is clearly shopping ("I can pay rent on time").
  if (/parking|estacionamiento|\b(pay|paying|paid|pays|make|making|bring|bringing|pagar|pago|pagos|pague|traer|entregar)\b/.test(cue) && !/\b(due|late|portal|owe)\b/.test(cue) && RESIDENT_CUE_SHOPPING_RE_.test(t)) {
    const rest = t.replace(cue, ' ');
    if (!(RESIDENT_CUE_EN_RE_.test(rest) || RESIDENT_CUE_ES_RE_.test(rest))) return '';
  }
  return cue;
}
// The cue in the caller's own turns, or '' (switch off, no cue).
function residentCue_(conversation) {
  if (!RESIDENT_CUES_ON_) return '';
  try {
    const t = normalizeForMatch_(callerTurnsText_(conversation)).replace(/[’']/g, '').replace(/[^a-z0-9#\s]/g, ' ').replace(/\s+/g, ' ');
    return residentCueText_(t);
  } catch (e) { return ''; }
}
// Lines that pitch a prospect: tours, the tour link, prices, move-in cost, covered parking, the application.
const RESIDENT_PITCH_SENT_RE_ = /\b(tour|tours|touring|tour link|come see|come by and see|see the (property|community|unit|apartment)|schedule a (visit|viewing|showing)|covered parking|dollars a month|a month on a|move in cost|move in total|application link|apply online|recorrido|visita|venir a ver(lo|la)?|dolares al mes|costo de mudanza|enlace de la solicitud|estacionamiento (techado|cubierto))\b/;
function residentCueUnitGiven_(conversation) {
  const t = normalizeForMatch_(callerTurnsText_(conversation)).replace(/[’']/g, '');
  return /\b(unit|apartment|apt|building|apartamento|departamento|unidad|#)\s*(number |numero |no )?[a-z]?\d{1,4}[a-z]?\b|\b[a-z]\d{1,3}\b|^\s*[a-z]? ?\d{1,4}[a-z]?[.!]?\s*$/m.test(t);
}
function residentCueFollowUp_(session, es) {
  const conv = (session && session.conversation) || [];
  let named = '';
  try { named = (typeof loopGuardCapturedName_ === 'function') ? loopGuardCapturedName_(session) : ''; } catch (e) { named = ''; }
  const unit = residentCueUnitGiven_(conv);
  if (es) {
    if (!named) return 'Le paso esto a Viola y al equipo. ¿Me puede dar su nombre?';
    if (!unit) return 'Le paso esto a Viola y al equipo. ¿Cuál es el número de su apartamento?';
    return 'Le paso esto a Viola y al equipo, y le devolverán la llamada en horario de oficina. ¿Hay algo más en lo que le pueda ayudar?';
  }
  if (!named) return "I'll pass that to Viola and the team. What's your first name?";
  if (!unit) return "I'll pass that to Viola and the team. What's your unit number?";
  return "I'll pass that to Viola and the team. They'll call you back during office hours. Is there anything else I can help you with?";
}
// Commit filter: on a resident call, drop any sentence that pitches; if no question is left, ask for what is missing.
function residentNoPitch_(spoken, session, opts) {
  if (!RESIDENT_CUES_ON_ || !session) return spoken;
  try {
    const conv = session.conversation || [];
    if (!conv.some(m => m && m.role === 'user')) return spoken;
    const nl = classifyNonLeadCall_(conv);
    if (!nl || nl.kind !== 'resident') return spoken;
    const t = String(spoken || '');
    const sents = splitSentences_(t);
    const kept = sents.filter(sn => !RESIDENT_PITCH_SENT_RE_.test(normalizeForMatch_(sn).replace(/[’']/g, '').replace(/[-]/g, ' ')));
    if (kept.length === sents.length) return spoken;
    const es = replyIsSpanish_(t, !!((opts && opts.isSpanish) || session.isSpanish));
    console.log('Resident pitch trimmed (D-20261208-13): dropped ' + (sents.length - kept.length) + ' sentence(s)');
    let out = kept.join(' ').trim();
    if (!/[?¿]/.test(out) && !LEO_GOODBYE_RE_.test(out)) out = (out ? out + ' ' : '') + residentCueFollowUp_(session, es);
    return out;
  } catch (e) { return spoken; }
}
// Per-turn hint for a resident call (not maintenance; the maintenance hint covers name, unit and issue).
function residentCueHint_(conversation, opts) {
  if (!RESIDENT_CUES_ON_) return '';
  try {
    opts = opts || {};
    if (isMaintenanceCall(conversation, { recentUserTurns: 3 })) return '';
    const nl = classifyNonLeadCall_(conversation);
    if (!nl || nl.kind !== 'resident') return '';
    const t = normalizeForMatch_(callerTurnsText_(conversation)).replace(/[’']/g, '');
    const cue = residentCue_(conversation) + ' ' + (t.match(/\bparking (pass|permit|sticker|slip)\b|\b(pay|paying) (my |the )?rent\b|\brent portal\b|\bpagar (la )?renta\b/) || [''])[0];
    const topic = [];
    if (/\b(parking|estacionamiento)\b/.test(cue)) topic.push(opts.isSpanish ? 'Estacionamiento: "No tengo los detalles del pase de estacionamiento, así que le pediré a Viola que se lo confirme."' : 'Parking pass or permit: "I don\'t have the parking pass details, so I\'ll have Viola confirm with you."');
    if (/\b(rent|renta|portal|pay|paying|pago|pagar)\b/.test(cue)) topic.push(opts.isSpanish ? 'Pagar la renta: "No tengo los detalles de pago aquí, así que le pediré a Viola que le confirme cómo pagar."' : 'Paying rent or the portal: "I don\'t have the payment details here, so I\'ll have Viola confirm how to pay."');
    if (/\b(tow|towed|towing|grua|remolc)/.test(t)) topic.push('The caller mentioned towing: say you will mark it as a priority for Viola.');
    return '\n\nTHIS TURN ONLY (D-20261208-13): this caller is a CURRENT RESIDENT. Do NOT quote prices, offer a tour or the tour link, mention covered parking, or ask when they are moving in or how they heard about us. ' +
      'Do not guess any resident policy (parking, payments, fees, heat schedules). ' + (topic.length ? 'Use this wording for what they asked: ' + topic.join(' ') + ' ' : '') +
      'Then, one question per turn, ask ONLY for what is still missing: first name, unit number, and what they need. Never re-ask anything already given. ' +
      'When you have it, say: "' + (opts.isSpanish ? 'Le paso esto a Viola y al equipo, y le devolverán la llamada en horario de oficina.' : "I'll pass that to Viola and the team. They'll call you back during office hours.") + '" Never say "Looking forward to meeting you" to a resident.';
  } catch (e) { return ''; }
}
// Priority words on a resident or maintenance call (lead 200199: parking pass before Monday "so I don't get my car towed").
const RESIDENT_PRIORITY_RE_ = /\b(towed|towing|tow truck|tow my|get towed|booted|no heat|heat (is |isnt |is not |wont |will not )?(not )?(working|turning on|come on|coming on)|heater (is |isnt |is not |wont |will not |doesnt |does not )?(not )?(working|turn on|turning on)|locked out|no keys|grua|remolc\w*|sin calefaccion)\b/;
function residentPriorityCue_(conversation) {
  if (!RESIDENT_CUES_ON_) return '';
  try {
    const t = normalizeForMatch_(callerTurnsText_(conversation)).replace(/[’']/g, '');
    const m = t.match(RESIDENT_PRIORITY_RE_);
    return m ? m[0] : '';
  } catch (e) { return ''; }
}
// ---------- end D-20261208-13 ----------

// ============================================================
// D-20261214-01 (STAGED, not deployed): immigration status is not tenancy, and a promised call back is always a callback.
// A prospect who described their immigration status ("permanent resident", "resident permanent") was read by currentResidentCall_ as
// "I'm a resident", so the call was saved as "NON-LEAD (current resident). For Viola" and the texting system treated the number as a
// resident's. Leo also told the caller "She'll call you back", but the action did not start with "CALLBACK REQUESTED", so no callback
// showed on the dashboard Callbacks / Call back now lists.
// With the Railway variable LEO_IMMIGRATION_NOT_RESIDENT exactly true:
//  1. Immigration-status phrases (permanent resident, resident permanent, legal resident, green card, residency, resident of the
//     US / Arizona / Phoenix, residente permanente, residencia, tarjeta verde, mica, ...) are removed from the caller's words before
//     the resident checks run, so they never make a caller a current resident. Real tenancy signals still do: I live here, my unit
//     number, I'm a current resident, rent payment, a work order, a yes to "are you a current resident" ... A one-turn hint tells
//     the model the caller is a prospect and not to ask about immigration status, and the end-of-call summary prompt says the same.
//  2. When Leo itself promised a call back ("Viola will call you back", "they'll call you back", "le devolverá la llamada",
//     "le llamarán"), the lead action gets the same "CALLBACK REQUESTED:" flag the existing person-ask flow writes. On a non-lead
//     call for Viola the flag goes first ("CALLBACK REQUESTED: NON-LEAD FOR VIOLA (...)"), status unchanged, so the dashboard
//     lists it (tenant rows still go to Viola's tenant list). Offers ("so the team can call you back", "para que le devuelvan la
//     llamada") and questions are not promises. Vendor, sales, test and spam calls keep their status and get no callback flag.
// Off (unset or anything but true) = exactly the code before D-20261214-01.
// ============================================================
const IMMIG_NOT_RESIDENT_ON_ = String(process.env.LEO_IMMIGRATION_NOT_RESIDENT || '').trim().toLowerCase() === 'true';
const IMMIGRATION_STATUS_SRC_ = [
  // English (text is lower case, accents and apostrophes removed)
  '\\b(lawful |legal |a )?permanent (us |u s |american |legal )?residen(t|ts|ce|cy)\\b( card| status)?',
  '\\bresiden(t|ts) (permanent|permanente|permanently|legal|legally)\\b',
  '\\b(legal|lawful|legally|us|u s|usa|american|united states|arizona|az|phoenix|state|county|conditional) residen(t|ts|cy)\\b( card| status)?',
  '\\bresiden(t|ts) (here )?(of|in) (the )?(us|u s|usa|united states|america|this country|the country|arizona|az|phoenix|maricopa( county)?|the state|this state)\\b',
  '\\bresident here in (the )?(us|u s|usa|united states|america|this country|the country|arizona|phoenix)\\b',
  // "residency" alone is immigration status, but not in proof-of-address phrases (proof of residency letter, residency requirement)
  '\\bresident alien\\b|\\bgreen ?card( holder| status)?\\b|(?<!proof of |verification of |proof of your |proof of my )\\bresidency\\b(?! letters?| requirements?| verification| proof| documents?| docs)( card| status| papers| permit)?',
  // Spanish
  '\\b(soy |es |somos |son )?(un |una )?residentes? (permanentes?|legal|legales|legalmente)\\b',
  '\\bresidentes? (de aqui |de aca )?(de|en) (los )?(estados unidos|eeuu|ee uu|usa|arizona|phoenix|este pais|el pais)\\b',
  // not comprobante / constancia / carta / prueba / certificado de residencia (proof of address)
  '\\b(la |mi |su |tengo |tiene |con )?(?<!(?:comprobantes?|constancias?|cartas?|pruebas?|certificados?|verificacion|comprobacion|requisitos?|requerimientos?|documentos?) de (?:la |su |mi )?)(residencia|residencias)( permanente| legal| americana)?\\b',
  '\\btarjeta (de residencia|de residente|verde)\\b|\\b(?:mi|tengo) mica\\b'   // "mica" only as "mi mica" / "tengo mica" (Mica can be a first name)
].join('|');
// Caller text with immigration-status phrases blanked (switch on), else unchanged.
function stripImmigrationStatus_(t) {
  if (!IMMIG_NOT_RESIDENT_ON_) return t;
  return String(t || '').replace(new RegExp(IMMIGRATION_STATUS_SRC_, 'g'), ' ').replace(/[ \t]{2,}/g, ' ');
}
const IMMIGRATION_STATUS_RE_ = new RegExp(IMMIGRATION_STATUS_SRC_);
function immigrationWordsIn_(t) {
  return IMMIG_NOT_RESIDENT_ON_ && IMMIGRATION_STATUS_RE_.test(String(t || ''));
}
// A real tenancy signal: a unit number, "I live here", rent in a resident form (pay / paid / paying (my) rent, rent is due / late / overdue, rent portal; NOT "what is the rent?" or "how much would my rent be?"), a work order, "soy inquilina". A bare "I am" or "yes" next to immigration words is not one.
const TENANCY_SIGNAL_RE_ = /\b(unit|apartment|apt|apartamento|departamento|unidad)\s*(number|numero|no\.?|#)?\s*(is |es )?#?\s*[a-z]?\s?-?\d{1,4}\b(?!\s*(bed|br\b|bath|dormitor|recamar|habitac))|\b(i|we) (currently |already )?live (here|there|at north mountain|at windsong|at your)\b|\bvivo (aqui|ahi)\b|\b(pay|paying|paid) (my |our )?rent\b|\b(pagar|pago de) (mi )?(la )?renta\b|\brent (is|was) (due|late|overdue)\b|\brenta (esta )?(vencida|atrasada)\b|\brent portal\b|\bwork ?orders?\b|\binquilin[oa]\b|\btenant\b/;
// The caller's latest turn only: the one-turn hint fires on the turn the caller says it, not on every later turn.
function lastCallerTurn_(conversation) {
  const c = conversation || [];
  for (let i = c.length - 1; i >= 0; i--) { if (c[i] && c[i].role === 'user') return String(c[i].content || ''); }
  return '';
}
function immigrationStatusMentioned_(conversation) {
  if (!IMMIG_NOT_RESIDENT_ON_) return false;
  try {
    return IMMIGRATION_STATUS_RE_.test(normalizeForMatch_(lastCallerTurn_(conversation)).replace(/[’']/g, ''));
  } catch (e) { return false; }
}
// One-turn hint: the caller's LATEST turn described immigration status (it does not repeat on later turns), and they are not a resident by any real tenancy signal.
function immigrationNotResidentHint_(conversation, opts) {
  if (!IMMIG_NOT_RESIDENT_ON_) return '';
  try {
    if (!immigrationStatusMentioned_(conversation)) return '';
    if (classifyNonLeadCall_(conversation) || isMaintenanceCall(conversation, { recentUserTurns: 3 })) return '';
    return '\n\nTHIS TURN ONLY (D-20261214-01): the caller described their immigration status (for example "permanent resident", "green card", "residente permanente"). That is NOT living here: treat them as a prospect looking for a home. Do not ask whether they are a current resident because of it, and never ask about or comment on immigration status. Everyone is welcome to apply. Continue with what they asked for (prices, availability, a tour, or a message for the team).';
  } catch (e) { return ''; }
}
function immigrationSummaryLine_() {
  if (!IMMIG_NOT_RESIDENT_ON_) return '';
  return '\n\nIMMIGRATION STATUS (D-20261214-01): words like "permanent resident", "resident permanent", "legal resident", "green card", "residente permanente" or "residencia" describe immigration status, NOT living at the property. Never use RESIDENT for them; use PROSPECT or MESSAGE unless the caller also says they live here, gives their unit, or asks about their rent, lease or a repair. Never mention immigration status in the summary. For a caller looking for a home, write "message for the leasing team", never "message for Viola".';
}
// Did Leo itself promise a call back on this call? Promises only (future tense), not offers or questions.
const CALLBACK_PROMISE_EN_RE_ = /(\bwill|ll|\bis going to|\bare going to|\bgonna|\bshall)\s+(be (calling|reaching out to) you|give you a call( back)?|call you( back)?|get back to you|return your call|reach out to you|contact you)\b|\b(you will|youll) (get|receive) a (call ?back|call|return call)\b|\b(i will|ill|we will|well) (have|ask) (viola|angel|jose|brian|the team|the office|someone|somebody|a manager|the manager|maintenance|leasing|her|him|them)( and the team)? (to )?(call|contact|reach out to|get back to) you\b/;
const CALLBACK_PROMISE_ES_RE_ = /\b(le|te|lo|la|les) (devolvera|devolveran|devolveremos|regresara|regresaran|regresaremos|va a devolver|van a devolver|vamos a devolver|va a regresar|van a regresar)( la| su)? llamada\b|\b(le|te|lo|la|les) (llamara|llamaran|llamaremos|va a llamar|van a llamar|vamos a llamar|contactara|contactaran|contactaremos|va a contactar|van a contactar)\b|\bse (comunicara|comunicaran|comunicaremos|pondra|pondran|pondremos) (en contacto )?con usted\b|\b(recibira|recibiras) una llamada\b/;
// Offers, not promises. "si" at the start is an offer ("si usted deja un mensaje") only when no comma follows it: "Sí, le llamarán" is a yes plus a promise.
// when / once / cuando are NOT offers at the start of a sentence: "When Viola gets in, she'll call you back" is a promise (see the time-clause rule below).
const CALLBACK_OFFER_RE_ = /^(if|si\b(?!,)|after you)\b|\b(i can|i could|can i|could i|we can|puedo|podria|podemos) (take|tomar|tomarle|dejar)\b|\bif you (would like|want|prefer|leave)\b|\bsi (usted )?(gusta|desea|quiere|prefiere|deja)\b/;
const CALLBACK_QUESTION_START_RE_ = /^(would|do|does|should|shall i|can|could|may|is|are|want|quiere|desea|le gustaria|puedo|prefiere)\b/;
// A negation cancels a promise only when it is about the callback itself, and only in the part of the sentence that holds the promise
// (a sentence is split at but / however / pero / so): "No one will call you back unless...", "Viola won't be able to call you back today", "Nadie le va a llamar hoy".
// "I'm not able to transfer you, but Viola will call you back" and "Nobody will be in until Monday, but Viola will call you back" are still promises.
const CALLBACK_NEGATION_RE_ = /\b(no one|nobody|noone) (will|is going to|would)\b|\b(wont|will not) (be (able to |calling |contacting |reaching out)?)?(call|calling|contact|contacting|get back|return|reach)\b|\b(nadie|nunca|jamas)\b|\bno (le |les |te |lo |la )?(va|van|vamos|llamara|llamaran|llamaremos|contactara|contactaran|contactaremos|devolvera|devolveran|devolveremos|regresara|regresaran|regresaremos)\b|\bno se (comunicara|comunicaran|comunicaremos|pondra|pondran|pondremos)\b/;
const CALLBACK_CLAUSE_SPLIT_RE_ = /\s*,?\s*\b(?:but|however|pero|so)\b\s*/;
// Conditions: if / unless anywhere, Spanish "si" in the middle of a sentence, and a when / once / after / until clause (cuando / en cuanto / una vez que / despues de que in Spanish)
// whose SUBJECT is the caller or a unit: "after you apply", "once your application is reviewed", "once a unit opens", "when an apartment becomes available", "cuando usted aplique", "cuando haya una unidad".
// Only the start of the clause is judged: a "you" later in the clause does not make it a condition ("when the office opens at the number you're calling from", "when she gets your message").
// A clause about Leo's own team or office only says when, so the promise still counts: "When she gets in she'll call you back", "She'll call you back when the office opens". The clause runs from the keyword
// to the comma, the end of the sentence, or (for a clause that comes first) the start of the promise.
const CALLBACK_IF_RE_ = /\b(if|unless)\b|\ssi [a-z]/;
const CALLBACK_TIME_CLAUSE_RE_ = /\b(when|whenever|once|after|as soon as|until|cuando|en cuanto|una vez que|despues de que)\b/g;
const CALLBACK_CONDITION_SUBJECT_EN_RE_ = /^(?:when|whenever|once|after|as soon as|until)\s+(?:(?:you|your|youre|youve|youll)\b|(?:(?:an?|the|any|your|that|this)\s+)?(?:\w+\s+){0,2}?(?:units?|apartments?|vacanc(?:y|ies)|availability)\b|(?:the |your )?(?:applications?|applicant)\b|(?:approved|approval)\b)/;
const CALLBACK_CONDITION_SUBJECT_ES_RE_ = /^(?:cuando|en cuanto|una vez que|despues de que)\s+(?:usted|ud|ustedes\b|(?:haya|hay|se (?:abra|desocupe|libere|publique)|tenga(?:mos)?)\s+(?:(?:una?|el|la|alguna)\s+)?(?:unidad|unidades|apartamentos?|departamentos?|vacante)|(?:una |la |su )?(?:unidad|apartamento|departamento|solicitud|aplicacion)\b|aplique|solicite|envie|llene|complete)/;
function callbackConditional_(t) {
  if (CALLBACK_IF_RE_.test(t)) return true;
  const pm = CALLBACK_PROMISE_EN_RE_.exec(t) || CALLBACK_PROMISE_ES_RE_.exec(t);
  const pIdx = pm ? pm.index : -1;
  let m; CALLBACK_TIME_CLAUSE_RE_.lastIndex = 0;
  while ((m = CALLBACK_TIME_CLAUSE_RE_.exec(t)) !== null) {
    let end = t.slice(m.index).search(/[,.;]/); end = end < 0 ? t.length : m.index + end;
    if (pIdx > m.index && pIdx < end) end = pIdx;   // a clause that comes first stops where the promise starts
    const clause = t.slice(m.index, end);
    if (CALLBACK_CONDITION_SUBJECT_EN_RE_.test(clause) || CALLBACK_CONDITION_SUBJECT_ES_RE_.test(clause)) return true;
  }
  return false;
}
function leoPromisedCallback_(conversation) {
  if (!IMMIG_NOT_RESIDENT_ON_) return false;
  try {
    for (const m of (conversation || [])) {
      if (!m || m.role !== 'assistant') continue;   // caller lines never count
      for (const sn of splitSentences_(String(m.content || ''))) {
        const t = normalizeForMatch_(sn).replace(/[’']/g, '').replace(/[¿¡]/g, '').trim();
        if (/\?\s*$/.test(t) && CALLBACK_QUESTION_START_RE_.test(t)) continue;
        if (CALLBACK_OFFER_RE_.test(t)) continue;   // "I can take a message and ..." is an offer
        if (callbackConditional_(t)) continue;      // a condition on the caller or a unit
        for (const part of t.split(CALLBACK_CLAUSE_SPLIT_RE_)) {
          if (!(CALLBACK_PROMISE_EN_RE_.test(part) || CALLBACK_PROMISE_ES_RE_.test(part))) continue;
          if (CALLBACK_NEGATION_RE_.test(part)) continue;   // negation only in the part that holds the promise
          return true;
        }
      }
    }
  } catch (e) { return false; }
  return false;
}
// The dashboard's own lead-class rule (lead-class.php mg_lc_d14_frozen) reads "message for Viola", "asking for Viola" or "speak to
// Viola/Jose" in Leo's summary or action as a RESIDENT. On a real call the summary model wrote "asked to leave message for Viola", so even
// a correct lead post would still be filed as a tenant and skip the texts. On a sales lead (status new or waitlist, not a non-lead,
// not maintenance) those words become "the leasing team". Residents, maintenance and other non-leads keep the staff name.
const PROSPECT_STAFF_WORDS_RE_ = /\b(message for|ask(?:ing|ed)? for|speak(?:ing)? (?:to|with)|talk(?:ing)? (?:to|with)) (?:viola(?:\s+carmona)?|yaneli(?:a)?(?:\s+hernandez)?|jos[eé](?:\s+d[ií]az)?)\b/gi;
function prospectStaffWords_(text, isLead) {
  if (!IMMIG_NOT_RESIDENT_ON_ || !isLead || !text) return text;
  return String(text).replace(PROSPECT_STAFF_WORDS_RE_, (m, verb) => verb + ' the leasing team');
}
// ---------- end D-20261214-01 ----------

// D-20261202-01 C switch. Off unless the Railway variable is exactly true. Needs LEO_RESIDENT_CLOSE (on by default) like the other resident checks.
const RESIDENT_ALREADY_ON_ = String(process.env.LEO_RESIDENT_ALREADY || '').trim().toLowerCase() === 'true';
function currentResidentCall_(conversation) {
  const raw = callerTurnsText_(conversation);
  if (!raw.trim()) return false;
  const t = stripImmigrationStatus_(normalizeForMatch_(raw).replace(/[’']/g, ''));   // D-20261214-01 (no-op unless LEO_IMMIGRATION_NOT_RESIDENT=true)
  const en = /\b(i|we) (already |currently |do |actually )?live (there|here|at north mountain|at windsong|at your (property|place|complex|apartments))\b(?! in\b| near\b| by\b| close\b| around\b)|\b(im|i am|we are|were) (a |an )?(current |existing )?(resident|residents|tenant|tenants)( here| there| at| of| with)?\b|\b(current|existing) (resident|tenant)\b|\btransfer(ring)?( over)? (to|into) (a |another |the |a different |a bigger |a larger |a smaller )?(unit|apartment|one bedroom|two bedroom|three bedroom|(1|2|3) bedroom)\b|\bunit transfer\b/;
  const es = /\b(ya |actualmente )?vivo (ahi|alli|aqui|en north mountain|en windsong|en (su|sus) (propiedad|apartamentos|departamentos))\b(?! en\b| cerca\b| por\b)|\bsoy (residente|inquilin[oa])\b|\b(residente|inquilin[oa]) (actual|de aqui|de ahi)\b|\b(transferirme|cambiarme|mudarme) (a|de) (otro|otra|un|una) (apartamento|departamento|unidad)\b/;
  // D-20261130-03 (lead 200156): "the apartment that I live at", "my unit number",
  // and a yes to Leo's own "are you a current resident" question also count.
  // D-20261202-01 C (optional, LEO_RESIDENT_ALREADY=true; lead 200173 said "I'm already a resident"): "already / currently / still" between "I'm" and "a resident".
  const residentAlready = RESIDENT_ALREADY_ON_ && /\b(im|i am|we are|were) (already|currently|actually|still) (a |an )?(current |existing )?(resident|residents|tenant|tenants)\b/.test(t);
  const residentMore = RESIDENT_CLOSE_ON_ && (RESIDENT_MORE_EN_RE_.test(t) || RESIDENT_MORE_ES_RE_.test(t) || residentAnswerToLeo_(conversation) || residentAlready);
  const residentCue = RESIDENT_CLOSE_ON_ && !!residentCue_(conversation);   // D-20261208-13 (off unless LEO_RESIDENT_CUES=true)
  if (!(en.test(t) || es.test(t) || residentMore || residentCue)) return false;
  // "I used to live there" / "I lived there" are former residents, handled above.
  if (/\b(used to live|i lived|we lived|ya no vivo|vivia)\b/.test(t) && !/\b(i|we) (already |currently )?live\b|\bvivo\b/.test(t)) return false;
  return true;
}

// D-20261123-01 fix 4: obvious spam, robocall or sales pitch to the business.
// Strong signals only; any leasing words from the caller veto it, so a real
// prospect is never thrown away.
const SPAM_STRONG_RE_ = /\b(google (business )?(listing|profile)|your business (listing|profile)|verify your (business|listing)|business listing|extended (car |auto |vehicle )?warranty|vehicle warranty|car warranty|merchant services|credit card processing|processing fees|business (loan|funding)|working capital|seo services|search engine optimization|rank (you|your (business|website)) (on|higher)|amazon affiliate|affiliate marketing|crypto(currency)?|bitcoin|forex|investment opportunity|gift cards?|you (have|ve) (won|been selected)|this is an? (automated|recorded|pre ?recorded) (message|call)|press (one|1) to (speak|talk|be connected|claim|continue)|student loan forgiveness|final notice (about|on) your)\b/;
const SPAM_LEASING_VETO_RE_ = /\b(apartment|apartments|bedroom|bedrooms|rent|renting|lease|leasing|tour|unit|units|apply|application|available|availability|move in|moving|section 8|voucher|departamento|apartamento|recamaras?|renta|disponible|mudarme)\b/;
function spamCall_(conversation) {
  const raw = callerTurnsText_(conversation);
  if (!raw.trim()) return false;
  const t = normalizeForMatch_(raw).replace(/[’']/g, '');
  return SPAM_STRONG_RE_.test(t) && !SPAM_LEASING_VETO_RE_.test(t);
}

// D-20261202-01 B (optional, LEO_HUMAN_EXT1_RESIDENT=true, needs LEO_HUMAN_EXT1=true): while the office is open, a resident or other non-lead
// caller who asks to reach the office or a person, in any wording ("connect me", "put me through", "can I talk to someone"), hears the
// office number with the extension right away, before any message-taking. After hours nothing is added.
function residentExt1Hint_(opts) {
  if (!EXT1_RESIDENT_ON_) return '';
  opts = opts || {};
  const fake = { property: opts.property || null, conversation: [], isSpanish: !!opts.isSpanish };
  const line = humanExtLine_(fake, !!opts.isSpanish, opts.nowMs);
  if (!line) return '';
  const status = officeStatusLine_(fake, !!opts.isSpanish, opts.nowMs);
  return ' (D-20261202-01 B) The office is open right now. If this caller asks to reach the office or a person in ANY wording (connect me, transfer me, put me through, talk to someone, the office, the front desk, Viola), give the office number with the extension FIRST, before taking any message. Say: "' +
    status + ' ' + line + (opts.isSpanish ? ' O, si prefiere, le tomo un mensaje para Viola.' : ' Or I can take a message for Viola.') +
    '" Do not say you are transferring them. Never promise to connect them; the number is how they reach a person.';
}

function nonLeadHint_(conversation, opts) {
  opts = opts || {};
  if (isMaintenanceCall(conversation, { recentUserTurns: 3 })) return '';
  const nl = classifyNonLeadCall_(conversation);
  if (!nl) return '';
  const msg = opts.isSpanish ? VIOLA_MESSAGE_ES : VIOLA_MESSAGE_EN;
  const confirm = opts.isSpanish
    ? 'Gracias, [Nombre]. Le paso su mensaje a Viola y ella le devolverá la llamada en horario de oficina.'
    : "Thank you, [Name]. I'll pass this to Viola and she'll call you back during office hours.";
  return '\n\nTHIS TURN ONLY: this caller is NOT a leasing prospect (' + nl.label + '). Do not pitch units, prices, tours or the application. ' +
    'Do not discuss any balance, amount, account, lease or resident details, and do not confirm or deny whether anyone lives or lived here. ' +
    'Calls like this go to Viola, so take a message for Viola. If you have not already said it, say: "' + msg + '" ' +
    'Then, one question per turn, ask ONLY for what is still missing (NEVER re-ask a name you already have): what they want you to tell Viola, and whether the number they are calling from is the best callback number. ' +
    'When you have it, confirm once: "' + confirm + '" If they ask for a person, give the office line with Viola\'s extension per the STAFF-TO-EXTENSION MAPPING and offer the message.' +
    residentExt1Hint_(opts) +
    (RESIDENT_CLOSE_ON_ ? ' Do NOT ask prospect questions (bedroom size, move-in date, how they heard about us). To end the call use the RESIDENT CLOSING, not "Looking forward to meeting you".' : '');
}

// D-20261120-13: per-turn hint for a housing program or caseworker referral.
function housingReferralHint_(conversation, opts) {
  opts = opts || {};
  if (isMaintenanceCall(conversation, { recentUserTurns: 3 })) return '';
  if (classifyNonLeadCall_(conversation) || !housingReferralCall_(conversation)) return '';
  const line = opts.isSpanish
    ? 'Con gusto. Aceptamos vales de la Sección 8, HOME Inc. y programas de autoridades de vivienda de la ciudad y del condado, incluida la Autoridad de Vivienda del Condado de Maricopa.'
    : 'Happy to help. We accept Section 8 vouchers, HOME Inc., and city and county housing authority programs, including the Housing Authority of Maricopa County.';
  return '\n\nTHIS TURN ONLY: this caller is a housing program, housing authority or caseworker placing a client. This IS a leasing lead: do NOT take a message for Viola and do NOT treat it as an agency call. ' +
    'Answer what they asked with the same prices, availability and process you give every caller. If you have not already said it, you may say: "' + line + '" ' +
    'The client is the prospect: run the normal PROSPECT INTAKE about the client (bedroom size, move-in timing, how they heard about us), one question per turn, then offer the tour link or the waiting list. Get the caller\'s first name before texting a link, as usual. ' +
    'Do NOT ask about the client\'s income, job, disability, family or background, and NEVER say we prefer any program, agency, income source or employed people over others. Screening and approval are done by our team, not on this call.';
}

// Fix 4 (lead 200102): prospect intake. Unit size, move-in date and how they
// heard about us, then the tour or the waiting list (for example the 3BR).
function prospectIntakeState_(conversation) {
  const callers = normalizeForMatch_(callerTurnsText_(conversation));
  const leo = normalizeForMatch_((conversation || []).filter(m => m && m.role === 'assistant').map(m => String(m.content || '')).join('\n'));
  const prospect = /\b(price|prices|pricing|rent|how much|available|availability|bedroom|bedrooms|unit|units|apartment|apartments|tour|apply|application|move in|moving|waitlist|waiting list|opening|open up|opens up|vacanc\w*|recamaras?|departamento|apartamento|disponible|disponibilidad|precio|renta|mudarme|mudanza)\b/.test(callers);
  const unit = /\b(1|2|3|one|two|three|uno|una|dos|tres)[ -]?(bed|beds|bedroom|bedrooms|br|recamaras?|habitacion(es)?|cuartos?)\b|\bstudio\b|\bestudio\b/.test(callers);
  const moveIn = /\b(january|february|march|april|may|june|july|august|september|october|november|december|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|next month|this month|next week|asap|as soon as possible|right away|immediately|end of the month|first of the month|in (a|one|two|three|\d+) (week|weeks|month|months)|lo antes posible|el proximo mes|este mes|la proxima semana|de inmediato)\b/.test(callers);
  const heard = /\b(zillow|facebook|marketplace|google|apartments com|apartments\.com|craigslist|drive by|drove by|driving by|sign|banner|friend|family member|referral|referred|instagram|website|yelp|hotpads|zumper|apartment list|rent com|amigo|amiga|letrero|pagina|internet)\b/.test(callers);
  const askedUnit = /\b(which (bedroom )?size|what size|one, two,? or three bedroom|que tamano busca)\b/.test(leo);
  const askedMoveIn = /\b(move in|moving in|mudarse|se muda|mudanza)\b[^.?!]*\?/.test(leo);
  const askedHeard = /\b(how did you hear|how you heard|como se entero|como nos encontro)\b/.test(leo);
  const offeredNext = /\b(tour link|waiting list|waitlist|lista de espera|enlace (para reservar|de visitas)|recorrido)\b/.test(leo);
  return { prospect, unit, moveIn, heard, askedUnit, askedMoveIn, askedHeard, offeredNext };
}

// D-20261123-01 fix 3 (leads 200112, 200120): the move-in date and how they
// heard about us were still missing when the call closed. When Leo's reply to a
// prospect is a close (the CLOSING template, a goodbye, or "anything else I can
// help you with?") and one of those two is still missing and was never asked,
// the close is replaced by that ONE question. Each is asked at most once, so a
// caller who skips it is never pushed. Not for residents, agencies,
// maintenance, message or office-handoff calls.
const INTAKE_CLOSE_RE_ = /(looking forward to meeting you|reach out anytime|thank you for calling|thanks for calling|have a (great|good|nice|wonderful) (day|night|evening|afternoon|weekend)|\bgoodbye\b|\bbye\b|espero conocerle|gracias por (su )?llamada|gracias por llamar|que tenga (un )?(buen|excelente|lindo)|\badi[oó]s\b)/i;
const INTAKE_ANYTHING_ELSE_RE_ = /(is there )?anything else (i can|i could|that i can) help (you )?with[^?]*\?|algo m[aá]s en (lo )?que (le )?(pueda|puedo) ayudar[^?]*\?/i;
// ---------- D-20261208-11 (STAGED, not deployed): tour link by text on every leasing call ----------
// Marketing plan Dec 9-15 top priority: "Leo offering to text the tour link on every leasing call." Leo call review Dec 8
// (leads 200129, 200133, 200165): prospects asked about price or availability and the call ended without the tour link.
// With LEO_TOUR_LINK_EVERY_CALL=true:
//  - a per-turn hint tells the model to offer the tour link text once after leasing interest (price, availability, a tour ask);
//  - if the model's reply to a leasing caller is a close and the link was never offered, sent, declined or a tour booked, the
//    close is replaced by the offer (same pattern as D-20261123-01 fix 3);
//  - a yes to that offer is answered before the model: "Great, I am sending you the tour link right now." plus the first name
//    ask (or "anything else"), and the same tour text the live code sends goes out (sendTourLinkFromIntercept_);
//  - the lead notes say "TOUR LINK TEXTED (D-20261208-11) at <time> AZ: <link>" (or that the caller said no).
// Not for residents, maintenance, vendors, spam, message or office-handoff calls. Off unless LEO_TOUR_LINK_EVERY_CALL is true.
const TOUR_LINK_EVERY_ON_ = String(process.env.LEO_TOUR_LINK_EVERY_CALL || '').trim().toLowerCase() === 'true';
const TOUR_LINK_OFFER_EN_ = 'Would you like me to text you the tour booking link so you can pick a time?';
const TOUR_LINK_OFFER_ES_ = '¿Quiere que le envíe por mensaje de texto el enlace para reservar su recorrido?';
const TOUR_LINK_YES_EN_ = 'Great, I am sending you the tour link right now.';
const TOUR_LINK_YES_ES_ = 'Perfecto, estoy enviándole el enlace del recorrido ahora mismo.';
const TOUR_BOOKED_SAID_RE_ = /\b(you'?re (all )?(set|booked) for|your tour is (booked|set|scheduled|confirmed)|i('ve| have) booked|booked (you|your tour)|tour (is )?confirmed|le reserv[eé]|qued[oó] (agendad|reservad)|su recorrido (est[aá]|qued[oó]) (reservado|agendado|confirmado))/i;
function tourLinkOfferLine_(text) {
  if (!text || !offersToText(text)) return false;
  const flat = String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (detectSmsIntent(text)) return false;   // a sending line, not an offer
  return /\b(tour|booking|book|schedule|recorrido|visita|cita|reservar|agendar)\b/.test(flat);
}
function tourLinkState_(conversation, session) {
  const conv = conversation || [];
  let offers = 0, sent = false, declined = false, booked = false, lastWasOffer = false;
  for (const m of conv) {
    if (!m || (m.role !== 'assistant' && m.role !== 'user')) continue;
    const c = String(m.content || '');
    if (m.role === 'assistant') {
      lastWasOffer = tourLinkOfferLine_(c);
      if (lastWasOffer) offers += 1;
      if (detectSmsIntent(c) === 'tour') sent = true;
      if (TOUR_BOOKED_SAID_RE_.test(c)) booked = true;
      continue;
    }
    if (lastWasOffer && !isConsentAffirmative(c) && /\b(no|nope|not now|no thanks|no thank you|im good|i'?m good|i'?m ok|no gracias|ahorita no|todavia no|todavía no)\b/i.test(c)) declined = true;
    lastWasOffer = false;
  }
  if (session && Array.isArray(session.sent) && session.sent.includes('tour')) sent = true;
  if (session && session.tourState && session.tourState.booked) booked = true;
  return { offers, sent, declined, booked };
}
// Leasing interest has to be explicit (price, availability, a bedroom size, a tour, applying); "rent" or "apartment" alone is not,
// because residents say both (leads 200131, 200169).
const TOUR_LINK_LEASING_RE_ = /\b(how much|price|prices|pricing|cost|available|availability|vacanc\w*|vacant|(1|2|3|one|two|three)[ -]?(bed|beds|bedroom|bedrooms|br)|studio|tour|come (see|look|by)|see the (apartment|unit|place|property)|looking (for|at) (an |a |the )?(apartment|place|unit|rental|home)|need (an |a )?(apartment|place)|move in|moving|apply|application|section 8|voucher|waitlist|waiting list|cuanto|precio|disponible|disponibilidad|recamaras?|recorrido|visita|busco|aplicar|mudarme|mudarnos)\b/;
const TOUR_LINK_RESIDENT_VETO_RE_ = /\b(already (moved|live|living)|i live (here|there|in)|we live (here|there|in)|my (unit|apartment|rent)|under the lease|rent money|pay(ing)? (the |my |our )?(other )?(portion of the )?rent|maintenance|work order|repair|broken|leak\w*|filter|screen|(apartment|unit|apt) [a-z]? ?\d|ya (vivo|me mude)|mi (apartamento|departamento|renta)|scheduled to move in|my move in|submitted (my|the|an) application|already applied|i (already )?applied|got approved|been approved|my application|ya (aplique|llene la solicitud))\b/;   // already past the tour (leads 200134, 200154)
function tourLinkLeasingCall_(conversation) {
  const conv = conversation || [];
  if (!conv.some(m => m && m.role === 'user')) return false;
  if (!prospectIntakeState_(conv).prospect) return false;
  const callers = normalizeForMatch_(callerTurnsText_(conv));
  if (!TOUR_LINK_LEASING_RE_.test(callers) || TOUR_LINK_RESIDENT_VETO_RE_.test(callers)) return false;
  const leo = (conv || []).filter(m => m && m.role === 'assistant').map(m => String(m.content || '')).join('\n');
  if (/\b(maintenance (line|team)|extension three|extensión tres|mantenimiento)\b/i.test(leo)) return false;
  if (isMaintenanceCall(conv, { recentUserTurns: 3 })) return false;
  if (classifyNonLeadCall_(conv) || spamCall_(conv)) return false;
  if (NONLEAD_TAG_ON_ && nonLeadBusinessCall_(conv)) return false;
  if (residentServiceCall_(conv) || currentResidentCall_(conv)) return false;
  return true;
}
function tourLinkEveryHint_(conversation, opts) {
  if (!TOUR_LINK_EVERY_ON_) return '';
  try {
    if (!tourLinkLeasingCall_(conversation)) return '';
    const st = tourLinkState_(conversation, null);
    if (st.sent || st.booked || st.declined || st.offers >= 2) return '';
    const es = !!(opts && opts.isSpanish);
    return '\n\nTHIS CALL (D-20261208-11): this caller is interested in leasing. After you answer what they asked, offer ONCE to text the tour booking link' + (st.offers ? ' (you already offered once; do not offer again unless they bring up a tour)' : '') + ': "' + (es ? TOUR_LINK_OFFER_ES_ : TOUR_LINK_OFFER_EN_) + '" ' +
      'If they say yes, say exactly "' + (es ? TOUR_LINK_YES_ES_ : TOUR_LINK_YES_EN_) + '" and then ask for their first name if you do not have it. If they would rather book a time on this call, you may book it. If they say no, do not offer again. Before the call ends, make sure you have their first name.';
  } catch (e) { console.error('D-20261208-11 hint skipped:', e && e.message); return ''; }
}
// Commit filter: a leasing call that is about to close without the tour link gets the offer instead of the close.
function ensureTourLinkBeforeClose_(text, session, opts) {
  opts = opts || {};
  const t = String(text || '');
  if (!TOUR_LINK_EVERY_ON_ || !t.trim() || !session) return t;
  try {
    const conv = session.conversation || [];
    if (!tourLinkLeasingCall_(conv)) return t;
    const g = session.loopGuard;
    if (g && (g.messageFlow || g.hungUp)) return t;
    if (officeLineAlreadyGiven_(session)) return t;
    const lastUser = recentUserTurns_(conv, 1).join(' ');
    if (officeRequestIntent_(lastUser) || isBareMessageRequest_(lastUser)) return t;
    if (tourLinkOfferLine_(t) || detectSmsIntent(t) || TOUR_BOOKED_SAID_RE_.test(t)) return t;
    const st = tourLinkState_(conv, session);
    if (st.sent || st.booked || st.declined || st.offers > 0 || session.tourLinkCloseOffered) return t;
    const sents = splitSentences_(t);
    const isClose = (sn) => INTAKE_CLOSE_RE_.test(sn) || INTAKE_ANYTHING_ELSE_RE_.test(sn);
    if (!sents.some(isClose)) return t;
    if (sents.some(sn => /\?/.test(sn) && !isClose(sn))) return t;
    const es = replyIsSpanish_(t, !!(opts.isSpanish || session.isSpanish));
    session.tourLinkCloseOffered = true;
    const kept = sents.filter(sn => !isClose(sn));
    return (kept.length ? kept.join(' ') + ' ' : '') + (es ? 'Antes de despedirnos, ' + TOUR_LINK_OFFER_ES_.replace(/^¿Quiere/, '¿quiere') : 'Before you go, ' + TOUR_LINK_OFFER_EN_.replace(/^Would/, 'would'));
  } catch (e) { console.error('D-20261208-11 close filter skipped:', e && e.message); return t; }
}
// Pre-model intercept: an unambiguous yes to Leo's own tour link offer. The socket handler sends the text
// (sendTourLinkFromIntercept_) when the result carries sendTourLink.
function tourLinkYesIntercept_(session) {
  if (!TOUR_LINK_EVERY_ON_ || !session || !session.from) return null;
  if (Array.isArray(session.sent) && session.sent.includes('tour')) return null;
  const lastA = String(lastTurnByRole_(session, 'assistant') || '');
  const flatA = lastA.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const offerEn = TOUR_LINK_OFFER_EN_.replace(/^Would/, 'would').toLowerCase().replace(/\?$/, '');
  const offerEs = TOUR_LINK_OFFER_ES_.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^¿quiere/, 'quiere').replace(/\?$/, '');
  if (!(flatA.includes(offerEn) || flatA.includes(offerEs))) return null;
  if (!/\?\s*$/.test(lastA)) return null;   // the offer must be the question the caller is answering
  const said = String(lastTurnByRole_(session, 'user') || '');
  if (!isConsentAffirmative(said) || /\b(or|o)\b/i.test(said) || said.split(/\s+/).length > 12) return null;
  const es = !!session.isSpanish || flatA.includes(offerEs);
  session.smsConsent = true;
  const named = !!loopGuardCapturedName_(session) || !nameAskAllowed_(session);
  const reply = es
    ? TOUR_LINK_YES_ES_ + (named ? ' ¿Hay algo más en lo que le pueda ayudar?' : ' ¿Me puede dar su nombre?')
    : TOUR_LINK_YES_EN_ + (named ? ' Is there anything else I can help you with?' : " And what's your first name?");
  const spoken = commitLoopGuardReply_(session, reply, {});
  return { spoken: spoken, intercepted: 'tour_link_yes', hungUp: false, sendTourLink: true };
}
async function sendTourLinkFromIntercept_(session) {
  if (!TOUR_LINK_EVERY_ON_ || !session || !session.from) return false;
  session.sent = session.sent || [];
  if (session.sent.includes('tour')) return false;
  try {
    session.sent.push('tour');
    session.tourLinkTextedAt = Date.now();
    const { property, to, from } = session;
    await sendSms(from, to, `Here's the link to book your tour at ${property.name}:\n${tourLinkFor_(property, session.isSpanish)}\n\nWe look forward to seeing you! Reply STOP to unsubscribe.`);
    return true;
  } catch (e) { console.error('D-20261208-11 tour link send failed:', e && e.message); return false; }
}
function tourLinkLeadNote_(session) {
  if (!TOUR_LINK_EVERY_ON_ || !session) return '';
  const link = tourLinkFor_(session.property, !!session.isSpanish);
  if (session.tourLinkTextedAt) {
    const at = new Date(session.tourLinkTextedAt).toLocaleTimeString('en-US', { timeZone: 'America/Phoenix', hour: 'numeric', minute: '2-digit' });
    return 'TOUR LINK TEXTED (D-20261208-11) at ' + at + ' AZ: ' + link + '\n';
  }
  const st = tourLinkState_(session.conversation || [], session);
  if (st.declined && tourLinkLeasingCall_(session.conversation || [])) return 'TOUR LINK OFFERED (D-20261208-11): caller said no to the text.\n';
  return '';
}

function ensureIntakeBeforeClose_(text, session, opts) {
  opts = opts || {};
  const t = String(text || '');
  if (!t.trim() || !session) return t;
  const conv = session.conversation || [];
  if (!conv.some(m => m && m.role === 'user')) return t;
  if (isMaintenanceCall(conv, { recentUserTurns: 3 })) return t;
  if (classifyNonLeadCall_(conv) || spamCall_(conv)) return t;
  if (NONLEAD_TAG_ON_ && nonLeadBusinessCall_(conv)) return t;   // D-20261201-02 E
  if (residentServiceCall_(conv)) return t;   // D-20261130-03
  const g = session.loopGuard;
  if (g && (g.messageFlow || g.hungUp)) return t;
  if (officeLineAlreadyGiven_(session)) return t;
  const lastUser = recentUserTurns_(conv, 1).join(' ');
  if (officeRequestIntent_(lastUser) || isBareMessageRequest_(lastUser)) return t;
  const st = prospectIntakeState_(conv.concat([{ role: 'assistant', content: t }]));
  if (!st.prospect) return t;
  const asked = session.intakeCloseAsked || (session.intakeCloseAsked = {});
  let want = '';
  if (!st.moveIn && !st.askedMoveIn && !asked.moveIn) want = 'moveIn';
  else if (!st.heard && !st.askedHeard && !asked.heard) want = 'heard';
  if (!want) return t;
  const sents = splitSentences_(t);
  const isClose = (sn) => INTAKE_CLOSE_RE_.test(sn) || INTAKE_ANYTHING_ELSE_RE_.test(sn);
  if (!sents.some(isClose)) return t;
  // Any other question in the reply (for example a name or consent ask) wins; leave it alone.
  if (sents.some(sn => /\?/.test(sn) && !isClose(sn))) return t;
  const es = replyIsSpanish_(t, !!(opts.isSpanish || session.isSpanish));
  const q = want === 'moveIn'
    ? (es ? 'Antes de despedirnos, ¿para cuándo piensa mudarse?' : 'Before you go, when are you looking to move in?')
    : (es ? 'Antes de despedirnos, ¿cómo se enteró de nosotros?' : 'Before you go, how did you hear about us?');
  asked[want] = true;
  const kept = sents.filter(sn => !isClose(sn));
  return (kept.length ? kept.join(' ') + ' ' : '') + q;
}

function prospectIntakeHint_(conversation, opts) {
  opts = opts || {};
  if (isMaintenanceCall(conversation, { recentUserTurns: 3 })) return '';
  if (classifyNonLeadCall_(conversation) || spamCall_(conversation)) return '';
  if (NONLEAD_TAG_ON_ && nonLeadBusinessCall_(conversation)) return '';   // D-20261201-02 E
  if (residentServiceCall_(conversation)) return '';   // D-20261130-03
  const lastUser = recentUserTurns_(conversation, 1).join(' ');
  if (!lastUser || officeRequestIntent_(lastUser) || isBareMessageRequest_(lastUser)) return '';
  const st = prospectIntakeState_(conversation);
  if (!st.prospect) return '';
  const es = !!opts.isSpanish;
  const q = {
    unit: es ? '¿Qué tamaño busca, de una, dos o tres recámaras?' : 'Which size are you looking for, the one, two, or three bedroom?',
    moveIn: es ? '¿Para cuándo piensa mudarse?' : 'When are you looking to move in?',
    heard: es ? '¿Y cómo se enteró de nosotros?' : 'And how did you hear about us?'
  };
  const missing = [];
  if (!st.unit && !st.askedUnit) missing.push('"' + q.unit + '"');
  if (!st.moveIn && !st.askedMoveIn) missing.push('"' + q.moveIn + '"');
  if (!st.heard && !st.askedHeard) missing.push('"' + q.heard + '"');
  if (missing.length) {
    return '\n\nTHIS TURN ONLY: this is a leasing prospect. FIRST answer what they just asked. Then, as your one question, ask the FIRST of these that is still missing: ' + missing.join(' then ') +
      '. Ask each one only once in the call; if they skip it, move on. Both the move-in date and how they heard about us MUST be asked before the call ends, even after the tour link is sent (D-20261123-01). Never hold back a price, availability or the tour link for these questions.';
  }
  if (!st.offeredNext) {
    return '\n\nTHIS TURN ONLY: this prospect has given (or skipped) the bedroom size, move-in timing and how they heard about us. After you answer what they just asked, offer the next step: the tour link for an AVAILABLE unit type, or the waiting list per the WAITLIST rule if the type they want is not available now (for example the three bedroom). Ask consent before texting any link.';
  }
  return '';
}

// Fix 5 (test calls 200083, 200085): pet follow-ups ("per pet?", "2 dogs?",
// "weight limit?") got the same deflection three times. Answer once from the
// policy, then do not repeat it. PLACEHOLDER: per-pet fees and weight or count
// limits are NOT confirmed by Jenea. While these stay empty, Leo keeps the
// approved Nov 18 wording (no "per pet", no limits). Fill both languages only
// after Jenea confirms, then update the PET POLICY "Never say" line to match.
const PET_POLICY_DETAILS = {
  per_pet_en: '',   // TODO(Jenea): e.g. whether pet rent and the one-time fee apply per pet
  per_pet_es: '',
  limits_en: '',    // TODO(Jenea): weight and number-of-pets limits, if any
  limits_es: ''
};

function petFollowupHint_(conversation, opts) {
  opts = opts || {};
  const lastUser = normalizeForMatch_(recentUserTurns_(conversation, 1).join(' '));
  if (!/\b(pet|pets|dog|dogs|cat|cats|puppy|perro|perros|gato|gatos|mascota|mascotas|per pet|each pet|weight|pounds|lbs|breed|breeds|how many|libras|raza|peso|cuantas)\b/.test(lastUser)) return '';
  if (/\b(service|assistance|support|esa|emotional|guide|servicio|apoyo)\b/.test(lastUser)) return '';
  const leoTurns = (conversation || []).filter(m => m && m.role === 'assistant').map(m => normalizeForMatch_(m.content || ''));
  const gavePolicy = leoTurns.some(x => /pet rent|renta de mascota/.test(x));
  const gaveDeflect = leoTurns.some(x => /(size, breed, weight and number of pets are subject|el tamano, la raza, el peso y la cantidad de mascotas estan sujetos)/.test(x));
  if (!gavePolicy && !gaveDeflect) return '';
  const es = !!opts.isSpanish;
  const details = es ? [PET_POLICY_DETAILS.per_pet_es, PET_POLICY_DETAILS.limits_es] : [PET_POLICY_DETAILS.per_pet_en, PET_POLICY_DETAILS.limits_en];
  const filled = details.filter(Boolean);
  if (filled.length) {
    return '\n\nTHIS TURN ONLY: pet follow-up. Answer it ONCE from this approved detail, in one sentence: "' + filled.join(' ') + '" Do not repeat a pet sentence you already said.';
  }
  if (!gaveDeflect) return '';
  const line = es
    ? 'Nuestra oficina puede confirmar los detalles para sus mascotas. ¿Desea que le tome un mensaje para que le llamen, o que le envíe nuestro enlace para reservar un recorrido?'
    : 'Our office can confirm the details for your pets. Would you like me to take a message so they can call you back, or text you our tour link?';
  return '\n\nTHIS TURN ONLY: pet follow-up, and you ALREADY gave the pet policy and the "subject to management approval" answer on this call. Do NOT say either again, and do not invent any extra fee, weight limit or pet count. Say exactly: "' + line + '"';
}

// Name spelling (lead 200102, name came through garbled). A name ask whose
// answer did not validate gets ONE request to spell it.
const NAME_ASK_TAIL_RE_ = /(first name|your name|su nombre|su primer nombre)[^?]*\?\s*$/i;
const SPELL_ASK_RE_ = /\b(spell (it|that|your (first )?name)|deletrear|deletrea|me lo puede deletrear)\b/i;
function nameSpellHint_(conversation, opts) {
  opts = opts || {};
  const convo = conversation || [];
  if (convo.length < 2) return '';
  const last = convo[convo.length - 1];
  const prev = convo[convo.length - 2];
  if (!last || last.role !== 'user' || !prev || prev.role !== 'assistant') return '';
  if (!NAME_ASK_TAIL_RE_.test(prev.content || '')) return '';
  if (convo.some(m => m && m.role === 'assistant' && SPELL_ASK_RE_.test(m.content || ''))) return '';
  const reply = String(last.content || '').trim()
    .replace(/^[¿¡]+\s*/, '')
    .replace(/^(mi primer nombre es|my (?:first|1st) name is|first name is|my name is|it'?s|i'?m|i am|this is|me llamo|soy|mi nombre es)\s+/i, '')
    .trim();
  const words = reply.split(/\s+/).filter(Boolean);
  if (!reply || words.length > 3) return '';
  if (/^(no|nope|why|not|prefer not|no gracias|rather not)\b/i.test(reply)) return '';
  if (isValidName_(unspell_(reply))) return '';
  const line = opts.isSpanish ? 'Disculpe, ¿me puede deletrear su nombre?' : 'Sorry, could you spell your first name for me?';
  return '\n\nTHIS TURN ONLY: the name you just heard did not come through clearly. Ask ONCE, and only this: "' + line + '"';
}

// D-20261123-01 fix 2: model-path backstops for the office handoff.
// (a) "Is the office open / closed?" gets the open-right-now line, not the weekly hours alone (lead 200114).
// (b) a repeat ask for a person, after the office line was given, goes straight to the message.
const OFFICE_OPEN_Q_RE_ = /\b(is|are) (the |your )?(office|you|you guys|yall|leasing office|leasing) (open|closed|still open|closing)\b|\b(open|closed) (right now|now|today|yet)\b|\bwhat time (do|does) (you|the office|it) (close|open)\b|\bwhen (do|does) (you|the office) (close|open)\b|\besta (abierta|cerrada) la oficina\b|\bla oficina esta (abierta|cerrada)\b|\b(estan|esta) abiert[oa]s?\b|\ba que hora (cierran|abren)\b/;
// D-20261124-14: weekly hours only when the caller asked for hours, not for
// a plain "is the office open right now?" or a manager request alone.
const OFFICE_HOURS_Q_RE_ = /\b(what (are|is) (your|the) (office )?hours|office hours|hours of operation|what days are you open|are you open on (the )?(weekend|saturday|sunday)|horario(s)?( de (la )?oficina)?|a que hora (cierran|abren|abren ustedes)|cual es el horario)\b/i;
function officeHoursAsked_(text) {
  const norm = normalizeLoopText_(text);
  if (!norm) return false;
  if (OFFICE_HOURS_Q_RE_.test(norm)) return true;
  if (OFFICE_OPEN_Q_RE_.test(norm) && /\b(hour|hours|horario|what time|a que hora|que hora)\b/.test(norm)) return true;
  return false;
}

// D-20261124-14 fix 2 (lead 200121): after Leo asked for a name and the caller
// gave one, continue with the request. Never fall back to the main menu.
const MENU_LINE_EN_ = 'I can help with prices, availability, scheduling a tour, or taking a message for our team. Which would you like?';
const MENU_LINE_ES_ = 'Puedo ayudarle con precios, disponibilidad, programar una visita o tomar un mensaje para nuestro equipo. ¿Qué le gustaría?';
function nameContinueHint_(conversation, opts) {
  opts = opts || {};
  const convo = conversation || [];
  if (convo.length < 2) return '';
  const last = convo[convo.length - 1];
  const prev = convo[convo.length - 2];
  if (!last || last.role !== 'user' || !prev || prev.role !== 'assistant') return '';
  if (!NAME_ASK_TAIL_RE_.test(prev.content || '')) return '';
  const reply = String(last.content || '').trim()
    .replace(/^[¿¡]+\s*/, '')
    .replace(/^(mi primer nombre es|my (?:first|1st) name is|first name is|my name is|it'?s|i'?m|i am|this is|me llamo|soy|mi nombre es)\s+/i, '')
    .trim();
  if (!reply) return '';
  if (/^(no|nope|why|not|prefer not|no gracias|rather not)\b/i.test(reply)) return '';
  const first = reply.split(/\s+/).filter(Boolean)[0] || '';
  const firstOk = first && isValidName_(unspell_(first));
  const wholeOk = isValidName_(unspell_(reply));
  if (!firstOk && !wholeOk) return '';
  const menu = opts.isSpanish ? MENU_LINE_ES_ : MENU_LINE_EN_;
  return '\n\nTHIS TURN ONLY: the caller just gave their name. Thank them by their first name and CONTINUE with their earlier request on this call (take the message, send the tour link, answer the question). Do NOT return to the main menu. Never say "' + menu + '"';
}

function officeTurnHints_(conversation, opts) {
  opts = opts || {};
  const lastUser = recentUserTurns_(conversation, 1).join(' ');
  if (!lastUser) return '';
  const fakeSession = { property: opts.property || null, conversation: conversation || [], isSpanish: !!opts.isSpanish };
  const norm = normalizeLoopText_(lastUser);
  let out = '';
  const intentOpts_ = { property: opts.property || null, nowMs: opts.nowMs };   // D-20261202-01 A (office-number asks only count while open)
  const staffAsk_ = STAFF_EXT1_ON_ ? officeRequestIntent_(lastUser, intentOpts_) : null;   // D-20261207-02
  if (staffAsk_ && staffAsk_.staff && STAFF_EXT1_TABLE_[staffAsk_.staff]) {
    const nowMs_ = (opts.nowMs != null) ? opts.nowMs : Date.now();
    out += officeLineAlreadyGiven_(conversation || [])
      ? '\n\nTHIS TURN ONLY (D-20261207-02): the caller asked for ' + STAFF_EXT1_TABLE_[staffAsk_.staff].name + ' by name AGAIN. Say exactly: "' + staffSecondAskLine_(fakeSession, !!opts.isSpanish, nowMs_, staffAsk_.staff) + '"'
      : '\n\nTHIS TURN ONLY (D-20261207-02): the caller asked for ' + STAFF_EXT1_TABLE_[staffAsk_.staff].name + ' by name. ' + (D04_ON_ ? 'Take the message FIRST (name, callback number, brief message). ' : 'Do NOT ask for their name before giving the answer. ') + 'Say exactly: "' + staffHandoffLine_(fakeSession, !!opts.isSpanish, nowMs_, staffAsk_.staff) + '"';
  } else if (officeRequestIntent_(lastUser, intentOpts_) && officeLineAlreadyGiven_(conversation || [])) {
    out += humanExtLine_(fakeSession, !!opts.isSpanish, opts.nowMs)   // D-20261201-02 D
      ? '\n\nTHIS TURN ONLY (D-20261201-02 D): the caller asked for a person AGAIN and the office is open. Give the office number with the extension again, then offer the message. Do NOT read the weekly hours. Say: "' + officeSecondAskLine_(fakeSession, !!opts.isSpanish, opts.nowMs) + '"'
      : '\n\nTHIS TURN ONLY: the caller asked for a person AGAIN, and you already gave the office number on this call. Do NOT read the office number or the hours again. Go straight to TAKE THE MESSAGE. Say: "' + officeSecondAskLine_(fakeSession, !!opts.isSpanish, opts.nowMs) + '"';
  } else if (officeRequestIntent_(lastUser, intentOpts_)) {
    const includeHours = officeHoursAsked_(lastUser);
    out += '\n\nTHIS TURN ONLY: the caller asked for a manager or a person. Ask for their first name and what it is about FIRST. Say whether the office is open right now. ' + (includeHours ? 'They also asked about hours, so give the official weekly hours once after the open-now line. ' : 'Do NOT recite office hours unless the caller asks for hours. Do NOT read the weekly hours. ') + 'Say: "' + officeHandoffLine_(fakeSession, !!opts.isSpanish, opts.nowMs, { includeHours: includeHours }) + '"';
  } else if (OFFICE_OPEN_Q_RE_.test(norm)) {
    out += '\n\nTHIS TURN ONLY: the caller asked whether the office is open. Answer that first, exactly: "' + officeStatusLine_(fakeSession, !!opts.isSpanish, opts.nowMs) + '" Then offer to take a message or help with anything else, in one short question.';
  }
  // D-20261123-03: on an office holiday, Leo must not suggest coming in today.
  const todaySt = officeStatusNow_(opts.property || null, opts.nowMs);
  if (todaySt.state === 'holiday') {
    out += '\n\nTODAY IS AN OFFICE HOLIDAY: the office is closed all day today. If the caller asks about the office, its hours, coming in, or talking to someone today, say: "' + (opts.isSpanish ? todaySt.es : todaySt.en) + '" and offer to take a message. Do not suggest visiting or calling the office today.';
  }
  return out;
}

// ============================================================
// D-20261201-02 (STAGED): Dec 1 transcript audit fixes, options A to E.
// Leads 200162 (invented bed frame and mattress, dishwasher asked 4 times,
// tour text offered about 6 times, apply ask got the tour link only),
// 200163 and 200164 ("talk to a human" handled two ways), 200163 and 200166
// (a vendor and a sales call saved as new leads).
// Every option is OFF unless its Railway variable is exactly 'true', so the
// merge alone changes nothing:
//   A LEO_NO_GUESS_FEATURES=true  unit features only from the verified list, else "the team will confirm"
//   B LEO_OFFER_CAP=true          the same offer at most twice per call; repeated questions get an answer or a message
//   C LEO_APPLY_TEXT_NOW=true     an apply question gets the application link texted right away, plus the tour offer
//                                 (LEO_APPLY_PRESELECT=false keeps the bare locations=2 link)
//   D LEO_HUMAN_EXT1=true         office open + "talk to a human" = the office number, extension one, every time (EN and ES)
//                                 (WindSong callers get extension two, Jenea Dec 1; LEO_HUMAN_EXT_WINDSONG=one would use one)
//   E LEO_NONLEAD_TAG=true        vendor, sales and test calls are tagged (status vendor / test), so no lead texts
// Section 8 and HOME Inc. wording is not touched by any option (Jenea, Dec 1).
// ============================================================
const D0102_ON_ = (name) => String(process.env[name] || '').trim().toLowerCase() === 'true';
const NO_GUESS_ON_      = D0102_ON_('LEO_NO_GUESS_FEATURES');
const OFFER_CAP_ON_     = D0102_ON_('LEO_OFFER_CAP');
const APPLY_TEXT_NOW_ON_ = D0102_ON_('LEO_APPLY_TEXT_NOW');
const APPLY_PRESELECT_ON_ = APPLY_TEXT_NOW_ON_ && String(process.env.LEO_APPLY_PRESELECT || '').trim().toLowerCase() !== 'false';
const HUMAN_EXT1_ON_    = D0102_ON_('LEO_HUMAN_EXT1');
// D-20261207-02 (STAGED, not deployed): named-staff asks get the extension, default OFF. On only when LEO_STAFF_NAME_EXT1 is exactly
// true AND LEO_HUMAN_EXT1 is true. "I need to speak with Viola", "Can I speak to Yanelia", "Is Brian there" (and Spanish) never reached the
// ext 1 line: only generic asks (a person, the office, a manager) did. While the office is open the caller now hears the number and the
// person's extension right away, then the message offer. Not open: the real status line, then the message offer (no extension).
const STAFF_EXT1_ON_    = HUMAN_EXT1_ON_ && D0102_ON_('LEO_STAFF_NAME_EXT1');
// D-20261202-01 (STAGED, not deployed): ext 1 phrase fix. Both parts live under LEO_HUMAN_EXT1 (nothing changes when it is not true).
//   A (code ships with the deploy, no new variable): "connect/transfer me to the office", "get me the office", "what is the office number" and
//     Spanish equivalents now count as a request for a person, so the office-open reply gives the extension (NMFA ext 1, WindSong ext 2).
//     Off for A only: LEO_HUMAN_EXT1_PHRASES=false. Off for all of D: LEO_HUMAN_EXT1=false.
//   B (optional, needs its own variable): LEO_HUMAN_EXT1_RESIDENT=true tells the resident / non-lead handler to give the extension line
//     while the office is open.
const EXT1_PHRASES_ON_  = HUMAN_EXT1_ON_ && String(process.env.LEO_HUMAN_EXT1_PHRASES || '').trim().toLowerCase() !== 'false';
const EXT1_RESIDENT_ON_ = HUMAN_EXT1_ON_ && D0102_ON_('LEO_HUMAN_EXT1_RESIDENT');
// D-20261202-03 (STAGED, not deployed): extra Spanish office-request wording, default OFF.
// On only when LEO_HUMAN_EXT1_PHRASES_ES is exactly true, and only while LEO_HUMAN_EXT1 is true.
// Adds "hablar con la/el manager", "con alguien de la oficina", "me puede pasar con la manager",
// "necesito hablar con alguna persona", and close variants. Already-live Spanish wording
// ("hablar con el gerente", "pásame a la oficina") is unchanged and does not depend on this switch.
const EXT1_PHRASES_ES_ON_ = HUMAN_EXT1_ON_ && D0102_ON_('LEO_HUMAN_EXT1_PHRASES_ES');
const NONLEAD_TAG_ON_   = D0102_ON_('LEO_NONLEAD_TAG');
// D-20261207-01 (STAGED, not deployed): open-now truth guard, default OFF. On only when LEO_OPEN_NOW_GUARD is exactly true.
// Lead 200194 (Thu Dec 3 2026, 5:59 PM Phoenix): the model said "Our office is open right now" during the 5 to 6 PM appointment-only hour.
// The schedule check (officeStatusNow_) was already right; the free-text model reply was not checked. On: (1) every turn while the office is NOT
// open the model is told the real status, and (2) any reply that still claims the office is open right now is rewritten to the real status line.
const OPEN_NOW_GUARD_ON_ = D0102_ON_('LEO_OPEN_NOW_GUARD');

// ---------- A: unit features ----------
// The verified list is the website's property facts (includes/property-facts-data.php,
// D-20261119-11, every item checked by Jenea Nov 19 2026). Nothing else counts as known,
// except two facts Jenea verified on Dec 1 2026 for BOTH properties: "Units are unfurnished and
// don't have dishwashers". Leo says those plainly (FEATURE_UNFURNISHED_* / FEATURE_NO_DISHWASHER_*).
const VERIFIED_FEATURES_ = {
  nmfa: {
    home: ['central air and heating', 'ceiling fans', 'walk-in closets', 'linen closets', 'a patio or balcony', 'cable ready'],
    community: ['a swimming pool', 'BBQ and picnic areas', 'a basketball court', 'an on-site laundry facility', 'a community room', 'covered parking (ask the office about cost)'],
    homeEs: ['aire acondicionado y calefacción central', 'ventiladores de techo', 'clósets amplios (walk-in)', 'clósets de blancos', 'patio o balcón', 'conexión para cable'],
    communityEs: ['alberca', 'áreas de asador y picnic', 'cancha de básquetbol', 'lavandería en la propiedad', 'salón comunitario', 'estacionamiento techado (pregunte en la oficina por el costo)'],
    // What a sentence may state as fact at this property.
    allow: /\b(central air|air conditioning|a\/?c|heating|ceiling fans?|walk[- ]in closets?|linen closets?|closets?|patio|balcon(y|ies)|cable ready|cable|pool|bbq|barbecue|picnic|basketball|on[- ]site laundry|laundry (facility|facilities|room)|community room|covered parking|parking|aire acondicionado|calefaccion|ventiladores?|closets?|patio|balcon|alberca|piscina|asador|basquetbol|lavanderia|salon comunitario|estacionamiento)\b/
  },
  windsong: {
    home: ['central air and heating', 'stainless steel appliances', 'ceiling fans', 'tile and vinyl flooring', 'large bedrooms', 'high-speed internet ready', 'window coverings', 'a tub and shower'],
    community: ['a swimming pool and sundeck', 'BBQ and picnic areas', 'a pet play area', 'on-site laundry facilities', 'a clubhouse and multi-use room', 'package service', 'maintenance and a property manager on site', 'a fenced community', 'assigned and open parking'],
    homeEs: ['aire acondicionado y calefacción central', 'electrodomésticos de acero inoxidable', 'ventiladores de techo', 'pisos de loseta y vinil', 'recámaras amplias', 'listo para internet de alta velocidad', 'cortinas o persianas', 'tina y regadera'],
    communityEs: ['alberca con terraza', 'áreas de asador y picnic', 'área de juegos para mascotas', 'lavandería en la propiedad', 'casa club y salón de usos múltiples', 'servicio de paquetería', 'mantenimiento y gerente en la propiedad', 'comunidad cercada', 'estacionamiento asignado y abierto'],
    allow: /\b(central air|air conditioning|a\/?c|heating|stainless( steel)? appliances|appliances|ceiling fans?|tile|vinyl|flooring|floors?|large bedrooms|internet|window coverings|blinds|tub|shower|pool|sundeck|bbq|barbecue|picnic|pet play|dog park|on[- ]site laundry|laundry (facility|facilities|room)|clubhouse|multi[- ]use room|package|fenced|gated|parking|aire acondicionado|calefaccion|electrodomesticos|acero inoxidable|ventiladores?|loseta|vinil|pisos?|internet|cortinas|persianas|tina|regadera|alberca|piscina|terraza|asador|mascotas|lavanderia|casa club|paqueteria|cercada|estacionamiento)\b/
  }
};
// Things callers ask about. Normalized (no accents), so Spanish matches without accents.
const FEATURE_Q_RE_ = /\b(furnish(ed|ing)?|unfurnished|furniture|a bed|beds? in (there|it)|bed ?frame|mattress|couch|sofa|dining table|dishwasher|dish washer|washer|dryer|washer and dryer|w\/?d|hook ?ups?|laundry|fridge|refrigerator|ice ?box|freezer|stove|oven|microwave|appliances?|garbage disposal|air condition\w*|a\/?c|ac unit|heating|heater|ceiling fans?|closets?|patio|balcon(y|ies)|floors?|flooring|carpet|tile|hardwood|parking|garage|carport|pool|gym|fitness|wi ?fi|internet (included|service|ready)|cable (included|ready)|storage|amueblad[oa]s?|sin amueblar|muebles|cama|colchon|sofa|lavaplatos|lavavajillas|lavadora|secadora|refrigerador|congelador|estufa|horno|microondas|electrodomesticos|aire acondicionado|calefaccion|ventilador(es)?|clos[e]?t|armario|balcon|piso|alfombra|estacionamiento|cochera|alberca|piscina|gimnasio)\b/;
// Features a sentence must never state as fact unless the verified list allows it.
const FEATURE_RISK_RE_ = /\b(furnish(ed|ing)?|unfurnished|furniture|bed ?frames?|mattress(es)?|a bed\b|couch|sofa|dining table|dishwashers?|dish washers?|washer and dryer|washers? and dryers?|in[- ]unit (laundry|washer)|hook ?ups?|refrigerators?|fridges?|stoves?|ovens?|ranges?|microwaves?|garbage disposals?|(standard|full|kitchen|all) (kitchen )?appliances|appliances (are )?included|garages?|carports?|gym|fitness (center|room)|storage (unit|units|room)|hardwood|carpet(ed|ing)?|amueblad[oa]s?|sin amueblar|muebles|colchon(es)?|cama|lavaplatos|lavavajillas|lavadora|secadora|refrigerador|estufa|horno|microondas|electrodomesticos|cochera|gimnasio|alfombra)\b/;
const FEATURE_HEDGE_RE_ = /\b(are you asking|asking (about|whether|if)|do you mean|did you mean|se refiere|pregunta (si|por)|confirm|not sure|don'?t (want to )?(guess|know|have)|do not (have|know)|i'?ll (check|ask)|will (check|find out)|no (lo )?s[eé]|no tengo|confirm(e|ar|ara|arle|arlo)|no quiero adivinar|averiguar)\b/;
const FEATURE_CONFIRM_EN_ = "I don't want to guess on that, so I'll have our team confirm it for you.";
const FEATURE_CONFIRM_ES_ = 'No quiero adivinar, así que le pido a nuestro equipo que se lo confirme.';
// Verified Dec 1 2026 (Jenea), NMF and WindSong alike.
const FEATURE_UNFURNISHED_EN_ = "Our homes are unfurnished, so there's no furniture, bed or mattress.";
const FEATURE_UNFURNISHED_ES_ = 'Nuestros departamentos no están amueblados, así que no incluyen muebles, cama ni colchón.';
const FEATURE_NO_DISHWASHER_EN_ = "Our homes don't have a dishwasher.";
const FEATURE_NO_DISHWASHER_ES_ = 'Nuestros departamentos no tienen lavaplatos.';
// Words answered by those two facts (normalized text).
const FEATURE_FURNITURE_WORD_RE_ = /^(furnish(ed|ing)?|unfurnished|furniture|bed ?frames?|mattress(es)?|a bed|beds?( in (there|it))?|couch(es)?|sofas?|dining tables?|amueblad[oa]s?|sin amueblar|muebles|colchon(es)?|camas?)$/;
const FEATURE_DISHWASHER_WORD_RE_ = /^(dishwashers?|dish washers?|lavaplatos|lavavajillas)$/;
function featureFactKind_(word) {
  const w = String(word || '').replace(/\s+/g, ' ').trim();
  if (FEATURE_FURNITURE_WORD_RE_.test(w)) return 'furniture';
  if (FEATURE_DISHWASHER_WORD_RE_.test(w)) return 'dishwasher';
  return '';
}
// Spans that state the verified facts the right way round ("unfurnished", "no dishwasher",
// "don't have a dishwasher", "no están amueblados", "sin muebles"). Removed before checking a sentence.
const FEATURE_TRUE_NEG_RE_ = /\b(unfurnished|(not|isn't|aren't|don't come|doesn't come|do not come|does not come) furnished|sin amueblar|no (estan|esta|vienen|viene) amueblad[oa]s?)\b|\b(no|without|(don't|doesn't|do not|does not|won't) (have|include|come with)|there's no|there is no|no (tienen|tiene|incluyen|incluye|traen|trae)|sin|ni)\b((?:[\s,]+(?:a|an|any|or|and|un|una|ni|y|o|furniture|beds?|bed ?frames?|mattress(?:es)?|couch(?:es)?|sofas?|dining tables?|dishwashers?|dish washers?|muebles|camas?|colchon(?:es)?|lavaplatos|lavavajillas))+)/g;
const FEATURE_CLARIFY_RE_ = /\b(are you asking|asking (about|whether|if)|do you mean|did you mean|se refiere|pregunta (si|por))\b/;

function featureFlat_(text) {
  return normalizeForMatch_(text).replace(/[’']/g, "'");
}
function featurePropertyKey_(property) {
  const k = property && property.key;
  return (k === 'windsong') ? 'windsong' : 'nmfa';
}
// The feature words a caller turn asks about ([] when none, or when it is a repair call).
function featureQuestionTerms_(text) {
  const t = featureFlat_(text);
  if (!t.trim()) return [];
  if (PROBLEM_RE.test(t) || EXPLICIT_MAINT_REQUEST_RE.test(t)) return [];   // "the dishwasher is leaking" is maintenance
  if (/\b(problem|issue|noise|noisy|repair|fix|fixed|making a (noise|sound)|problema|ruido|arreglar|reparar|reparacion)\b/.test(t)) return [];   // lead 200157: "a problem with the pool" 
  const out = [];
  const re = new RegExp(FEATURE_Q_RE_.source, 'g');
  let m;
  while ((m = re.exec(t)) !== null) { const w = m[0].replace(/\s+/g, ' '); if (out.indexOf(w) === -1) out.push(w); }
  return out;
}
function featureCallerAsk_(conversation) {
  if (!NO_GUESS_ON_) return null;
  if (isMaintenanceCall(conversation, { recentUserTurns: 3 })) return null;
  if (classifyNonLeadCall_(conversation)) return null;
  const last = recentUserTurns_(conversation, 1).join(' ');
  const terms = featureQuestionTerms_(last);
  return terms.length ? { terms: terms, text: last } : null;
}
function featureNoGuessHint_(conversation, opts) {
  opts = opts || {};
  const ask = featureCallerAsk_(conversation);
  if (!ask) return '';
  const key = featurePropertyKey_(opts.property);
  const f = VERIFIED_FEATURES_[key];
  const es = !!opts.isSpanish;
  const home = (es ? f.homeEs : f.home).join(', ');
  const comm = (es ? f.communityEs : f.community).join(', ');
  return '\n\nTHIS TURN ONLY (D-20261201-02 A): the caller asked about a unit or community feature (' + ask.terms.join(', ') + '). ' +
    'The ONLY verified features for this property are. In the home: ' + home + '. In the community: ' + comm + '. ' +
    'Also verified (both properties): the homes are unfurnished (no furniture, bed or mattress) and do not have a dishwasher. ' +
    'If they asked whether it is furnished, or about furniture, a bed or a mattress, say plainly: "' + (es ? FEATURE_UNFURNISHED_ES_ : FEATURE_UNFURNISHED_EN_) + '" ' +
    'If they asked about a dishwasher, say plainly: "' + (es ? FEATURE_NO_DISHWASHER_ES_ : FEATURE_NO_DISHWASHER_EN_) + '" ' +
    'If what they asked about is on the list, say so plainly in one short sentence. ' +
    'If it is NOT on the list (for example a washer and dryer in the unit, a microwave, specific kitchen appliances), do NOT guess, do NOT offer two possibilities with "or", and do NOT say it is "standard". Say exactly: "' + (es ? FEATURE_CONFIRM_ES_ : FEATURE_CONFIRM_EN_) + '" ' +
    'Never say a home is furnished or has a dishwasher. Answer the question first; do not replace the answer with a tour offer.';
}
// Model-path backstop: a sentence that states an unverified feature as fact is replaced by the confirm line (once).
function enforceFeatureNoGuess_(text, session, opts) {
  opts = opts || {};
  if (!NO_GUESS_ON_) return text;
  const conv = (session && session.conversation) || [];
  if (isMaintenanceCall(conv, { recentUserTurns: 3 })) return text;
  const key = featurePropertyKey_((session && session.property) || opts.property);
  const allow = VERIFIED_FEATURES_[key].allow;
  const es = !!(opts.isSpanish || (session && session.isSpanish));
  const confirm = es ? FEATURE_CONFIRM_ES_ : FEATURE_CONFIRM_EN_;
  const parts = String(text || '').split(/(?<=[.!?])\s+|\s+[—–]\s+|;\s+/);
  const factLine = { furniture: es ? FEATURE_UNFURNISHED_ES_ : FEATURE_UNFURNISHED_EN_, dishwasher: es ? FEATURE_NO_DISHWASHER_ES_ : FEATURE_NO_DISHWASHER_EN_ };
  let replaced = false, confirmUsed = false;
  const used = {};
  const out = [];
  for (const p of parts) {
    const flat = featureFlat_(p);
    // "unfurnished", "no dishwasher" and the like are the verified facts: they never count against a sentence.
    const rest = flat.replace(new RegExp(FEATURE_TRUE_NEG_RE_.source, 'g'), ' ');
    const words = rest.match(new RegExp(FEATURE_RISK_RE_.source, 'g')) || [];
    const need = [];
    let bad = false;
    for (const riskWord of words) {
      const kind = featureFactKind_(riskWord);
      if (kind) {
        // A wrong claim (furnished, a bed, a dishwasher) gets the verified fact; a clarifying question is fine.
        if (!FEATURE_CLARIFY_RE_.test(flat) && need.indexOf(kind) === -1) need.push(kind);
        continue;
      }
      if (FEATURE_HEDGE_RE_.test(flat)) continue;
      // WindSong may say "stainless steel appliances"; nobody may say a washer and dryer, a microwave...
      const allowedHere = allow.test(riskWord) && !/(washer|dryer|hook|microwave|fridge|refrigerator|stove|oven|range|disposal|lavadora|secadora|refrigerador|estufa|horno|microondas)/.test(riskWord);
      if (!allowedHere) bad = true;
    }
    if (!bad && !need.length) { out.push(p); continue; }
    replaced = true;
    for (const k of need) if (!used[k]) { out.push(factLine[k]); used[k] = true; }
    if (bad && !confirmUsed) { out.push(confirm); confirmUsed = true; }
  }
  if (!replaced) return text;
  if (session && confirmUsed) session.featureConfirmNeeded = true;
  // Each kept piece reads as its own sentence (a piece after a dash gets a capital and a full stop).
  const tidy = out.map(x => String(x).trim().replace(/^[,;:\s]+/, '')).filter(Boolean)
    .map(x => x.charAt(0).toUpperCase() + x.slice(1))
    .map(x => /[.!?]$/.test(x) ? x : x + '.');
  const res = tidy.join(' ').replace(/\s+/g, ' ').trim();
  return res || confirm;
}
// Lead notes and action: which features the caller asked about that are not on the verified list.
function featureLeadTag_(session) {
  if (!NO_GUESS_ON_ || !session) return null;
  const conv = session.conversation || [];
  if (isMaintenanceCall(conv, {})) return null;
  const key = featurePropertyKey_(session.property);
  const allow = VERIFIED_FEATURES_[key].allow;
  const asked = [];
  for (const m of conv) {
    if (!m || m.role !== 'user') continue;
    for (const w of featureQuestionTerms_(m.content || '')) {
      if (featureFactKind_(w)) continue;   // answered by the Dec 1 verified facts (unfurnished, no dishwasher)
      if (allow.test(w) && !/(furnish|furniture|bed|mattress|couch|sofa|dishwasher|washer|dryer|hook|microwave|fridge|refrigerator|ice ?box|stove|oven|range|disposal|appliance|amueblad|muebles|colchon|cama|lavaplatos|lavavajillas|lavadora|secadora|refrigerador|estufa|horno|microondas|electrodomesticos)/.test(w)) continue;
      const label = w.replace(/^a /, '');
      if (asked.indexOf(label) === -1) asked.push(label);
    }
  }
  if (!asked.length) return null;
  const list = asked.slice(0, 6).join(', ');
  return {
    notes: 'FEATURE QUESTION (team to confirm, D-20261201-02 A): caller asked about ' + list + '. Leo did not guess.\n',
    action: 'Confirm unit features asked about: ' + list + '.'
  };
}

// ---------- B: offer cap and repeated questions ----------
const OFFER_CAP_MAX_ = 2;
// Which offer (call to action) a question sentence makes. Only questions count:
// "I am sending you the tour link right now" is the next step, not an offer.
function offerKind_(sentence) {
  const s = featureFlat_(sentence);
  if (!/\?\s*$/.test(String(sentence || '').trim()) && !/^\s*¿/.test(String(sentence || ''))) return null;
  const textVerb = /\b(text|texting|send|sending|envi\w*|mand\w*)\b/;
  if (/\b(tour|visit|come see|book a time|pick a time|schedule|recorrido|visita|cita|conocer)\b/.test(s) && (textVerb.test(s) || /\b(book|booking|schedule|programar|agendar)\b/.test(s))) return 'tour';
  if (/\b(application|apply|aplicacion|solicitud)\b/.test(s) && textVerb.test(s)) return 'apply';
  if (/\b(waiting list|waitlist|wait list|lista de espera)\b/.test(s)) return 'waitlist';
  return null;
}
function splitReplySentences_(text) {
  return String(text || '').split(/(?<=[.!?])\s+/).filter(x => x.trim());
}
// How many times each offer was made since the caller last said yes to it.
function offerCounts_(conversation) {
  const counts = { tour: 0, apply: 0, waitlist: 0 };
  let lastKinds = [];
  for (const m of (conversation || [])) {
    if (!m) continue;
    if (m.role === 'assistant') {
      lastKinds = [];
      for (const s of splitReplySentences_(m.content)) { const k = offerKind_(s); if (k) { counts[k]++; if (lastKinds.indexOf(k) === -1) lastKinds.push(k); } }
    } else if (m.role === 'user') {
      // A yes to the offer starts the next step fresh (book now or text the link).
      const said = String(m.content || '');
      const shortYes = isConsentAffirmative(said) && said.trim().split(/\s+/).length <= 4;
      if (lastKinds.length && shortYes) { for (const k of lastKinds) counts[k] = 0; }
      // "I would like to come see it" accepts the tour whenever it is said.
      if (/\b(i would like|i'?d like|i want|i wanna|quiero|me gustaria) (to )?(come|see|tour|visit|ir|ver|conocer|visitar)\b/i.test(normalizeForMatch_(said))) counts.tour = 0;
      lastKinds = [];
    }
  }
  return counts;
}
const OFFER_CAP_MESSAGE_EN_ = "I can also take a message and have our team call you back. What would you like me to tell them?";
const OFFER_CAP_MESSAGE_ES_ = '¿Desea que le tome un mensaje para que nuestro equipo le devuelva la llamada?';
function enforceOfferCap_(text, session, opts) {
  opts = opts || {};
  if (!OFFER_CAP_ON_) return text;
  const conv = (session && session.conversation) || [];
  const counts = offerCounts_(conv);
  const es = !!(opts.isSpanish || (session && session.isSpanish));
  const parts = splitReplySentences_(text);
  const kept = [];
  let dropped = false;
  for (const p of parts) {
    const k = offerKind_(p);
    if (k && counts[k] >= OFFER_CAP_MAX_) { dropped = true; continue; }
    kept.push(p);
  }
  if (!dropped) return text;
  if (session) { session.offerCapHits = (session.offerCapHits || 0) + 1; }
  let res = kept.join(' ').trim();
  // Nothing left to ask: offer the message once instead of the same offer again.
  const msgLine = es ? OFFER_CAP_MESSAGE_ES_ : OFFER_CAP_MESSAGE_EN_;
  const msgSaid = conv.some(m => m && m.role === 'assistant' && String(m.content || '').indexOf(msgLine) !== -1);
  if (!res || !/\?\s*$/.test(res)) {
    if (!msgSaid) res = (res ? res + ' ' : '') + msgLine;
    else if (!res) res = es ? '¿Hay algo más en lo que le pueda ayudar?' : 'Is there anything else I can help you with?';
  }
  return res;
}
// The caller asked the same thing before on this call (same feature word, or most of the same words).
const REPEAT_Q_STOP_ = /^(the|a|an|is|are|do|does|did|you|your|it|in|there|they|have|has|what|and|or|of|to|for|i|me|my|so|that|this|any|el|la|los|las|un|una|de|que|tiene|hay|es|en|y|o|si|no|ok|okay|yes|yeah)$/;
function repeatQuestionInfo_(conversation) {
  if (!OFFER_CAP_ON_) return null;
  const users = (conversation || []).filter(m => m && m.role === 'user').map(m => String(m.content || ''));
  if (users.length < 2) return null;
  const last = users[users.length - 1];
  const lastTerms = featureQuestionTerms_(last);
  const words = (s) => featureFlat_(s).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !REPEAT_Q_STOP_.test(w));
  const lw = [...new Set(words(last))];
  let times = 1;
  for (let i = 0; i < users.length - 1; i++) {
    const prevTerms = featureQuestionTerms_(users[i]);
    const shared = lastTerms.filter(t => prevTerms.indexOf(t) !== -1);
    const pw = words(users[i]);
    const overlap = lw.length >= 3 ? lw.filter(w => pw.indexOf(w) !== -1).length / lw.length : 0;
    if (shared.length || overlap >= 0.75) times++;
  }
  if (times < 2) return null;
  return { times: times, topic: lastTerms.length ? lastTerms.join(', ') : '' };
}
function repeatQuestionHint_(conversation, opts) {
  opts = opts || {};
  const r = repeatQuestionInfo_(conversation);
  if (!r) return '';
  const es = !!opts.isSpanish;
  return '\n\nTHIS TURN ONLY (D-20261201-02 B): the caller has now asked this ' + r.times + ' times' + (r.topic ? ' (' + r.topic + ')' : '') + '. ' +
    'Answer it directly in one sentence first, with verified facts only. If you do not have the answer, say: "' + (es ? FEATURE_CONFIRM_ES_ : FEATURE_CONFIRM_EN_) + '" and offer to take a message: "' + (es ? OFFER_CAP_MESSAGE_ES_ : OFFER_CAP_MESSAGE_EN_) + '" ' +
    'Do NOT answer with a tour offer, and do NOT repeat an offer you already made twice on this call.';
}

// ---------- C: apply questions ----------
const APPLY_BASE_LINK_ = 'https://apexm.twa.rentmanager.com/ApplyNow?locations=2';
// Rent Manager property IDs on that form (checked read-only Dec 1 2026: propertyID=2 preselects
// North Mountain Foothills, propertyID=4 preselects Windsong Alliance Group LLC; same as the website, D-20261127-06).
const APPLY_PROPERTY_ID_ = { nmfa: 2, windsong: 4 };
function applyLinkFor_(property) {
  const base = (property && property.apply_link) || APPLY_LINK;
  if (!APPLY_PRESELECT_ON_) return base;
  const id = APPLY_PROPERTY_ID_[(property && property.key) || ''];
  return (id && base === APPLY_BASE_LINK_) ? (base + '&propertyID=' + id) : base;
}
const APPLY_ASK_RE_ = /\b(how (do|can|would|could) (i|we) (apply|start (an|the) application|fill out (an|the) application)|(i|we) (want|wanna|would like|need) to apply|(i'd|we'd|id) like to apply|(can|could|may) (i|we) apply|where (do|can) (i|we) apply|to apply|apply (online|for (it|that|one|the|an|a)\b)|application (link|form)|(fill out|start|send me|get) (an|the|a) application|como (puedo |podemos )?(aplicar|solicitar)|(quiero|quisiera|queremos|necesito) (aplicar|llenar (una|la) (aplicacion|solicitud)|hacer (una|la) solicitud)|para aplicar|(puedo|podemos) aplicar|llenar (una|la) (aplicacion|solicitud)|(enlace|link) (de|para) (la )?(aplicacion|solicitud)|(me )?(manda|mande|envia|envie|mandan|envian)(me)? la (aplicacion|solicitud))\b/;
const APPLY_ALREADY_RE_ = /\b((i|we) (already |just )?(applied|submitted|filled out)|my application|our application|application status|status of (my|the) application|ya (aplique|aplicamos|hice la solicitud|llene la (aplicacion|solicitud)|envie la solicitud)|mi (aplicacion|solicitud))\b/;
function callerApplyAsk_(text) {
  const t = featureFlat_(text).replace(/[’']/g, "'");
  if (!t.trim()) return false;
  if (APPLY_ALREADY_RE_.test(t)) return false;
  return APPLY_ASK_RE_.test(t);
}
function applyNowEligible_(conversation, from) {
  if (!APPLY_TEXT_NOW_ON_) return false;
  if (!hasCallerId(from)) return false;
  if (isMaintenanceCall(conversation, { recentUserTurns: 3 })) return false;
  if (classifyNonLeadCall_(conversation) || spamCall_(conversation) || (NONLEAD_TAG_ON_ && nonLeadBusinessCall_(conversation))) return false;
  const last = recentUserTurns_(conversation, 1).join(' ');
  if (/\b(don'?t|do not|no) (text|send)\b|\bno (me )?(mande|envie)\w* (mensajes?|textos?)\b/i.test(featureFlat_(last))) return false;
  return callerApplyAsk_(last);
}
const APPLY_NOW_LINE_EN_ = "I'm texting you our application link right now, so you can apply whenever you're ready.";
const APPLY_NOW_LINE_ES_ = 'Le envío ahora mismo por mensaje de texto el enlace de la solicitud, para que pueda aplicar cuando guste.';
const APPLY_TOUR_LINE_EN_ = 'Would you also like to come see the home? I can text you our tour link too.';
const APPLY_TOUR_LINE_ES_ = '¿Le gustaría también venir a conocer el departamento? También le puedo enviar el enlace para programar una visita.';
function applyNowHint_(conversation, opts) {
  opts = opts || {};
  if (!applyNowEligible_(conversation, opts.from)) return '';
  const es = !!opts.isSpanish;
  const toured = (conversation || []).some(m => m && m.role === 'assistant' && /\b(i am sending you the tour link|estoy envi\w* el enlace (de la|para la) (visita|cita))\b/i.test(featureFlat_(m.content || '')));
  return '\n\nTHIS TURN ONLY (D-20261201-02 C): the caller asked how to apply. The application link is being texted to the number they are calling from on this turn. ' +
    'Answer any other question they asked in one short sentence, then say: "' + (es ? APPLY_NOW_LINE_ES_ : APPLY_NOW_LINE_EN_) + '" ' +
    (toured ? '' : 'Then still offer the tour: "' + (es ? APPLY_TOUR_LINE_ES_ : APPLY_TOUR_LINE_EN_) + '" ') +
    'Do NOT tell them to book a tour first in order to apply, and do NOT ask permission to text the application link.';
}
function applySmsBody_(property, isSpanish) {
  const link = applyLinkFor_(property);
  if (isSpanish) return 'Aquí está su enlace de solicitud para ' + property.name + ':\n' + link + '\n\nCuando la envíe, nuestro equipo de arrendamiento se comunicará con usted. Responda STOP para no recibir más mensajes.';
  return "Here's your application link for " + property.name + ':\n' + link + '\n\nOnce submitted, our leasing team will follow up with you. Reply STOP to unsubscribe.';
}
// Sends the application link once per call when the caller asked to apply. Returns true when sent.
async function maybeSendApplyNow_(session, callerText) {
  try {
    if (!session || !APPLY_TEXT_NOW_ON_) return false;
    if ((session.sent || []).includes('apply')) return false;
    if (!applyNowEligible_(session.conversation || [], session.from)) return false;
    if (!callerApplyAsk_(callerText)) return false;
    session.sent = session.sent || [];
    session.sent.push('apply');
    session.applyTextedNow = true;
    await sendSms(session.from, session.to, applySmsBody_(session.property, !!session.isSpanish));
    console.log('Apply link texted on the apply question (D-20261201-02 C)');
    return true;
  } catch (e) {
    console.error('Apply link text (D-20261201-02 C) failed:', e && e.message);
    return false;
  }
}

// ---------- D: "talk to a human" during office hours ----------
// Jenea Dec 1 2026: "WindSong callers should get ext 2". LEO_HUMAN_EXT_WINDSONG=one switches WindSong back to extension one.
const HUMAN_EXT_WINDSONG_TWO_ = ['one', '1'].indexOf(String(process.env.LEO_HUMAN_EXT_WINDSONG || '').trim().toLowerCase()) === -1;
function humanExtWords_(property) {
  const ws = property && property.key === 'windsong';
  if (ws && HUMAN_EXT_WINDSONG_TWO_) return { en: 'two', es: 'dos' };
  return { en: 'one', es: 'uno' };
}
function humanExtLine_(session, isSpanish, nowMs) {
  if (!HUMAN_EXT1_ON_) return '';
  const st = officeStatusNow_((session && session.property) || null, nowMs != null ? nowMs : loopGuardNow_(session));
  if (st.state !== 'open') return '';
  const ext = humanExtWords_((session && session.property) || null);
  return isSpanish
    ? 'Puede hablar con una persona de nuestro equipo llamando al seis cero dos, nueve nueve siete, dos nueve dos ocho, extensión ' + ext.es + '.'
    : 'You can reach a person on our team at six oh two, nine nine seven, two nine two eight, extension ' + ext.en + '.';
}

// ---------- E: vendor, sales and test calls ----------
const NL_SELF_ID_ = "\\b(im|i am|this is|its|calling from|calling with|calling on behalf of|i work for|i work with|i work at|i represent|soy|llamo de|llamo del|hablo de|hablo del|le llamo de|de parte de|trabajo (para|con|en))\\b[^.?!\\n]{0,40}?\\b";
const NL_VENDOR_STRONG_ = '(waste|disposal|trash service|recycling|dumpster|pest|pest control|exterminat\\w*|plumbing|plumber|roofing|landscap\\w*|lawn|pool service|pool company|hvac|heating and (air|cooling)|electrical|electric company|painting|flooring|carpet cleaning|janitorial|cleaning (company|services?)|towing|uniforms?|appliance (repair|company|supply)|locksmith|glass company|elevator|fire protection|fire extinguisher|backflow|sanitation|basura|plomeria|fumigacion|jardineria|limpieza)';
const NL_VENDOR_WEAK_ = '(supply|supplies|services|solutions|logistics|insurance|staffing|software|telecom|wireless|internet provider|inc|llc|company|corporation|corp|group|enterprises|contractors?|compania|empresa)';
const NL_VENDOR_WORK_RE_ = /\b(vendor|invoice|invoices|billing|purchase order|po number|quote|bid|estimate|proposal|service agreement|contract|account manager|our (service|pickup|account|contract|crew|technician)|pickup|pick up|service (day|date|call)|met with (the |your )?(leasing|office|manager|team|property)|meeting with (the |your )?(leasing|office|manager|team)|following up (with|on) (the |your )?(leasing|office|manager|team|meeting|quote|proposal)|spoke (with|to) (the |your )?(leasing|office|manager)|proveedor|factura|cotizacion|presupuesto|contrato)\b/;
const NL_SALES_TERM_RE_ = /\b(business (account|listing|profile|page)|directory|advertis\w*|sponsored|promot(e|ing) your|marketing (package|plan|services?|solutions?)|set (you|them|your business) up for success|grow your business|more customers|lead generation|claim your|upgrade your|premium (listing|plan|placement)|reputation management|review management|your (listing|profile|page) on|our directory|our platform|cuenta de negocio|negocio|publicidad|anuncio|directorio)\b/;
const NL_SALES_PLATFORM_RE_ = /\b(yelp|google|bing|angi|angies list|thumbtack|homeadvisor|nextdoor|yellow pages|yp|bbb|better business bureau|apartments ?com|rent ?com|apartment list|apartment guide|costar|zillow|zumper|facebook|meta|instagram|tiktok)\b/;
const NL_PROSPECT_VETO_RE_ = /\b(bedrooms?|one bed|two bed|three bed|studio|(apartment|place|unit|home) for (me|my|us)|looking for (an |a )?(apartment|place|unit|home|rental)|move in|moving|tour|apply|application|available|availability|how much (is|are|for)|section 8|voucher|recamaras?|busco (un |una )?(apartamento|departamento|lugar|casa)|mudarme|mudarnos|disponible|disponibilidad|aplicar)\b/;
const NL_TEST_RE_ = /\b(this is (just |only )?(a |an )?test( call)?|(a |just a )?test call|routing test|testing (the |your |this )?(line|lines|phone|phones|number|system|routing|call routing)|(im|i am|were|we are) (just )?testing|llamada de prueba|esto es una prueba|(estoy|estamos) probando (la|el) (linea|telefono|sistema))\b/;
// Returns { kind: 'vendor' | 'sales' | 'test', label } or null. Caller turns only.
function nonLeadBusinessCall_(conversation) {
  const raw = callerTurnsText_(conversation);
  if (!raw.trim()) return null;
  const t = normalizeForMatch_(raw).replace(/[’']/g, '');
  if (NL_TEST_RE_.test(t)) return { kind: 'test', label: 'test call' };
  if (NL_PROSPECT_VETO_RE_.test(t)) return null;
  if (housingReferralCall_(conversation)) return null;
  const selfStrong = new RegExp(NL_SELF_ID_ + '[a-z0-9 &]{0,30}?\\b' + NL_VENDOR_STRONG_ + '\\b');
  const selfWeak = new RegExp(NL_SELF_ID_ + '[a-z0-9 &]{0,30}?\\b' + NL_VENDOR_WEAK_ + '\\b');
  const salesTerms = (t.match(new RegExp(NL_SALES_TERM_RE_.source, 'g')) || []).length;
  const fromPlatform = new RegExp('(' + NL_SELF_ID_ + '[a-z0-9 ]{0,20}?|\\bfrom )' + NL_SALES_PLATFORM_RE_.source).test(t);
  if (salesTerms >= 1 && (fromPlatform || salesTerms >= 2)) return { kind: 'sales', label: 'sales call to the business' };
  if (selfStrong.test(t)) return { kind: 'vendor', label: 'vendor or service company' };
  if (selfWeak.test(t) && NL_VENDOR_WORK_RE_.test(t)) return { kind: 'vendor', label: 'vendor or service company' };
  return null;
}
const VENDOR_LEAD_STATUS_ = ['vendor', 'spam'].indexOf(String(process.env.LEO_VENDOR_STATUS || '').trim().toLowerCase()) !== -1
  ? String(process.env.LEO_VENDOR_STATUS).trim().toLowerCase() : 'vendor';
function nonLeadBusinessHint_(conversation, opts) {
  opts = opts || {};
  if (!NONLEAD_TAG_ON_) return '';
  if (isMaintenanceCall(conversation, { recentUserTurns: 3 }) || classifyNonLeadCall_(conversation)) return '';
  const nl = nonLeadBusinessCall_(conversation);
  if (!nl || nl.kind === 'test') return '';
  return '\n\nTHIS TURN ONLY (D-20261201-02 E): this caller is NOT a leasing prospect (' + nl.label + '). Do not pitch units, prices, tours or the application, and do not ask prospect questions (bedroom size, move-in date, how they heard about us). ' +
    'Take a short message for the office: what it is about and the best callback number, one question per turn, then close with "Thank you for calling. Goodbye."' + (opts.isSpanish ? ' In Spanish use formal usted and close with "Gracias por llamar. Adiós."' : '');
}

// ============================================================
// D-20261216-04: callers who are not leads (wrong number, vendor or sales, current resident) are not saved as new leads.
// Evidence: lead 200227 (a wrong-number caller, Dec 13) was saved as a new lead and got the day 0, day 1 and day 3 lead texts; 200205 (wrong number),
// 200216 (invoices and statements) and 200238 (marketing pitch) were saved as new leads and got the first text; 200215 (asphalt vendor), 200183
// (Yelp) and several RESIDENT-tagged calls (200138, 200140, 200186, 200190) were saved as status new. D-20261201-02 E only reads the caller's own
// words for a short vendor / sales / test pattern list, and nothing read "wrong number".
// Off unless LEO_NONLEAD_CALLERS is exactly true (OFF = byte-identical to before). Never changes a prospect: the caller's own words win.
//   wrong number  the CALLER says so ("wrong number", "I dialed the wrong ...", "numero equivocado"), or the end-of-call summary says so and the
//                 caller never asked about a home. Saved with the existing spam status, "NON-LEAD (wrong number)" and no follow-up action.
//   vendor        the summary starts VENDOR:, or a MESSAGE: / OTHER: summary names a vendor, invoice, solicitation, marketing or sales pitch,
//                 business listing or a directory / review site. Saved with the existing vendor status (same wording as D-20261201-02 E).
//   resident      the summary starts RESIDENT:. Saved the way a current resident call already is (status resident, for Viola).
// Never applies when: the summary starts PROSPECT: or MAINTENANCE:; the caller asked about a bedroom, tour, apply, move, availability, price or
// a voucher (same veto list as D-20261201-02 E); a housing program or caseworker is placing a client; the call was an AI fallback.
// ============================================================
const NONLEAD_CALLERS_ON_ = D0102_ON_('LEO_NONLEAD_CALLERS');
// Extra prospect words on top of D-20261201-02's veto list (which misses plurals such as "vouchers").
const NLC4_EXTRA_VETO_RE_ = /\b(vouchers|waiting list|waitlist|wait list|prices?|pricing|deposits?|floor ?plans?|pet policy|income requirements?)\b/;
// R1 (Code detective): the wide protect list, English and Spanish, generated from one spec shared with the website file lead-nonlead-callers.php.
// V_CORE = any housing or prospect word; V_RENT = rent words (caller only); V_SUM = what in a summary shows a prospect.
const NLC4_V_RENT_ = /\b(rent(s|al|als|ing|ed)?|renta|rentas|rentar|rentando|rento|rentan|alquil\w*|arrend\w*)\b/;
const NLC4_V_CORE_ = /\b(leases?|leased|leasing|lease option|contrato|arrendamiento|apartments?|apts?|apartamentos?|aptos?|departamentos?|depas?|units?|unidad(es)?|condos?|condominios?|houses?|housing|homes?|casas?|vivienda|viviendas|hogar(es)?|place to (live|stay)|places to (live|stay)|lugar(es)? (para|donde) (vivir|quedar\w*)|rooms?|cuartos?|bed(s|room|rooms)?|bd|br|recamaras?|habitacion(es)?|studios?|estudios?|bath(s|room|rooms)?|banos?|tours?|touring|recorrido|recorridos|visit\w*|showings?|mostrar|appointments?|citas?|cita|see (it|the|a|an|one)|ver (el|la|los|las|un|una)|appl(y|ying|ied|ication|ications|icant|icants)|aplicar|aplicando|aplicacion|aplicaciones|solicitud|solicitudes|solicitar|solicitante|move in|move-in|moving|move here|move to|relocat\w*|mudar\w*|mudanza|reubic\w*|traslad\w*|available|availability|vacanc\w*|openings?|disponible|disponibles|disponibilidad|vacantes?|listings?|listed|zillow|craigslist|facebook|website|flyer|flyers|banner|signs?|ads?|your ad|anuncios?|volantes?|letreros?|carteles?|cartel|pagina|info|information|informacion|inform\w*|interest\w*|interes\w*|community|comunidad|neighbou?rhood|vecindario|propert(y|ies)|propiedad(es)?|pets?|dogs?|cats?|animals?|mascotas?|perros?|gatos?|animales|evict\w*|desalo\w*|famil\w*|kids?|children|ninos?|hijos?|afford\w*|accesible|economic[oa]s?|income|incomes|ingresos?|credit|credito|background|antecedentes|deposits?|depositos?|fees?|cuotas?|prices?|pricing|precios?|costs?|costo|costos|cuesta\w*|cuanto (cuesta|es|cobran|piden|vale)|how much|specials?|ofertas?|discounts?|descuentos?|concessions?|floor ?plans?|planos?|parking|estacionamiento|laundry|lavanderia|amenit\w*|amenidad\w*|utilities|servicios|section 8|seccion 8|vouchers?|vales?|hud|waiting list|wait list|waitlist|lista de espera|income requirements?|requisitos|leasing|arrendar|office hours|horario|horarios|move in specials|ofertas de mudanza|do you (have|take|accept|allow|offer)|tienen|aceptan|permiten|ofrecen|is there|are there|hay|how many|cuantos|cuantas|what is the|cual es|que precio|north mountain|foothills|windsong|wind song|nmfa?|mattgab|aster|sister|brother|mom|mother|dad|father|friend|friends|cousin|son|daughter|husband|wife|nephew|niece|grandma|grandmother|hermana|hermano|mama|papa|amigo|amiga|amigos|hijo|hija|esposo|esposa|sobrino|sobrina|abuela|tia|tio|primo|prima|somewhere|someplace|new place|a place|lugar nuevo|un lugar|donde (vivir|quedar\w*)|live|lives|living|vivir|vivo|vivimos|viviendo|rates?|tarifas?|per month|monthly|a month|por mes|mensual\w*|how (big|large|small)|que tan grand\w*|square f\w*|qualif\w*|calific\w*|requirements?|smok\w*|fumar|fumadores|gated|porton|safe area|zona segura|senior|seniors|mayores|come by|stop by|puedo pasar|pasar por|tell me more|digame mas|cuentame mas|join|joining|unirme|unirse|sign up|enroll\w*|inscrib\w*|next step|siguiente paso|speak (english|spanish)|habla\w* (ingles|espanol)|ground floor|planta baja|wheelchair|silla de ruedas|service animal|animal de servicio|disab\w*|discapac\w*|accessible|oferta|ofrecen|what do you (have|offer)|que (tienen|ofrecen))\b/;
const NLC4_V_SUM_ = /\b(apartments?|apts?|apartamentos?|departamentos?|units?|condos?|houses?|housing|casas?|vivienda|bed(s|room|rooms)?|recamaras?|habitacion(es)?|studios?|tours?|touring|recorrido|appl(y|ying|ication|ications|icant|icants)|aplicar|aplicacion|solicitud|move in|move-in|moving|relocat\w*|mudar\w*|mudanza|available|availability|vacanc\w*|openings?|disponible|disponibilidad|pets?|dogs?|cats?|mascotas?|evict\w*|desalo\w*|afford\w*|income|ingresos|deposits?|depositos?|prices?|pricing|precios?|how much|cuanto cuesta|specials?|floor ?plans?|section 8|seccion 8|vouchers?|vales|waitlist|waiting list|wait list|lista de espera|leases?|inquir\w*|interested|stayed on|remained on|stayed on the line|go ahead|wanted to (know|rent|tour|see)|wants? to (know|rent|tour|see)|(looking|looks|searching|search) for (an |a |some )?(apartment|place|home|unit|rental|housing|house)|(to|want|wants|wanted|wanting|looking to|trying to|interested in|quiero|quiere|desea|necesito|necesita) (rent|rentar|renting|alquilar)|rent (a|an|the|one|it|something)|rentar|alquilar|live|lives|living|vivir|vivo|vivimos|somewhere|new place|lugar nuevo|join|joining|unirme|unirse|qualif\w*|calific\w*|rates?|tarifas?|requirements?)\b/;
const NLC4_CALLBACK_ = /\b(call (me|us)\b|phone me|ring me|text me|contact me|reach me|reach out to me|get back to me|speak to me|talk to me|contactenme|comuniquense conmigo|escribanme|mandenme un mensaje|hablenme|call (me |us |him |her |them |the caller |this number |that number |my number )*back|callbacks?|call back|return (my|the|his|her|their|our) call|call (this|that|my|the) number|give (me|us|him|her) a call|have (someone|somebody|him|her|them) call|llamen(me|nos)|llameme|llamenos|marquen|devuelv\w* la llamada|devolver la llamada|regres\w* la llamada|llamar de vuelta|me pueden llamar|me llaman|numero de regreso)\b/;
const NLC4_CALLBACK_NEG_ = /\b(no|not|without|never|nothing|none|ningun|ninguna|sin) (a |an |any |need (for|to) |needed |necesita |necesito )?(call ?backs?|call back|follow ?-?up|return calls?|llamada|callback needed)\w*/g;
const NLC4_AUTOMATED_ = /\b(please (speak|enter|press|hold|stay|say)|press (\d|one|two|three|star|pound)|keypad|confirmation number|at the tone|after the (tone|beep)|voicemail|voice mail|mailbox|not available|automated|recording|this call may be|por favor (hable|ingrese|presione|marque|diga|espere)|oprima|teclado|numero de confirmacion|despues del tono|buzon de voz|grabacion|mensaje automatico)\b/;
const NLC4_CB_BOILER_ = /\bcall back to (confirm|verify|check) (that |this |it )?(this |it )?(was |is )?(resolved|a wrong number|handled)\b/g;
const NLC4_NEUTRAL_ = /\b(contact|billing|payment|account|bank|banking|mailing|company|business|tax) (info|information|details)\b|\bno hay problema\b|\b(informacion|datos) (de contacto|de pago|de cuenta|bancari[ao]s?)\b/g;
const NLC4_FILLER_ = /\b(sorry to bother you|sorry for the (trouble|bother|inconvenience)|thank you( very much| so much)?|thanks( a lot| so much)?|have a (good|great|nice) (day|night|one|evening)|no problem|never ?mind|my (bad|mistake|apologies)|excuse me|who is this|whos this|who are you|what number is this|what is this number|is this|good (morning|afternoon|evening)|disculpe la molestia|perdon por la molestia|muchas gracias|gracias por su tiempo|que tenga (un )?buen dia|no hay problema|no importa|mi error|fue un error|fue una equivocacion|quien habla|con quien hablo|que numero es este|es este|buenos dias|buenas tardes|buenas noches|lo siento|hello|hi|hey|hola|bueno|alo|oh|ah|ay|uh|um|hmm|oops|ups|whoops|sorry|so|very|really|apologies|apologi[sz]e|pardon|perdon|perdone|disculpe|disculpa|siento|thanks|thank|gracias|bye|goodbye|adios|ok|okay|no|nope|mistake|error|equivocad[oa]|equivocacion|bad|my|mi|number|numero|phone|telefono|line|i|im|ive|am|we|were|was|just|again|a|an|the|un|una|to|bother|trouble|molestia|you|your|for|time|tiempo|it|its|this|that|yo|muy|de|nuevo|at|in|on|have|has|had|got|think|thought|believe|guess|must|might|maybe|called|calling|dialed|dialing|reached|reaching|seem|seems|looks|made|accidentally|accident|apparently|did|do|dont|not|mean|meant|wanted|wrong|right|there|here|creo|pienso|tengo|tuve|llame|llamando|marque|marcando|debe|debo|pense|en|el|la|los|las|este|esta|es|era|fue|que|se|me|lo|equivoque|correcto|is|are|quise|queria|pense|era)\b/g;
const NLC4_REFERRER_RE_ = /\b(housing authority|housing program|housing programs|housing services|housing navigator|rehousing|hud vash|vash|home inc|caseworker|case worker|case manager|social worker|autoridad de vivienda|programa de vivienda|trabajador social|trabajadora social)\b/;
const NLC4_WRONG_NEG_RE_ = /\b(not|isnt|wasnt|arent|no es) (a |the )?wrong (number|place|phone|line)\b/;
const NLC4_WRONG_CALLER_RE_ = /\b(wrong (wrong )*(number|place|phone|line)|mis ?dial\w*|dialed (the |a )?wrong( (number|phone|line|place))?|(i|we) (didnt|did not) mean to call|called (by )?(mistake|accident|error)|(not|isnt|wasnt) (the |a )?(right|correct) (number|place|phone|line)|numero equivocado|no es el numero (correcto|que busco)|(me )?equivoque (de|el) numero|marque (mal|el numero equivocado)|llame (por error|sin querer))\b/;
const NLC4_WRONG_CALLER_G_ = new RegExp(NLC4_WRONG_CALLER_RE_.source, 'g');
const NLC4_WRONG_SUMMARY_RE_ = /\b(wrong (number|place)|mis ?dial\w*|called (by )?(mistake|error)|dialed (the |a )?wrong)\b/;
const NLC4_VENDOR_SUMMARY_RE_ = /\b(vendors?|solicit\w*|telemarket\w*|(marketing|sales) (pitch|call|rep|offer)\w*|cold call\w*|invoices?|business (opportunity|listing)|directory listing|business owners? account|(from|with) (yelp|angi|thumbtack|homeadvisor|nextdoor|bbb|better business bureau))\b/;
// Word caps (caller words): wrong number by the caller's own words, wrong number by the summary only, vendor or resident.
const NLC4_CAP_WRONG_ = 40, NLC4_CAP_WRONG_SUMMARY_ = 25, NLC4_CAP_OTHER_ = 60;
// R-A: what is left of the caller's words once the wrong-number phrase and the filler words are removed ('' = nothing left = a plain wrong number).
function nlc4Residue_(t) {
  return String(t || '').replace(NLC4_WRONG_CALLER_G_, ' ').replace(NLC4_FILLER_, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
}
function nlc4Norm_(t) {
  return normalizeForMatch_(String(t || '').replace(/&#0*39;|&apos;|&rsquo;/g, "'")).replace(/[\u2019']/g, '');
}
// Pure: { kind: 'wrong_number' | 'vendor' | 'resident' | null, rule, cb } (cb = a call back was asked for; Leo never retags such a call, R-B). Same rules and same order as the website file (mg_nlcr_classify).
// ROUND 3 (R-A): a WRONG NUMBER is tagged only when NOTHING is left of the caller's words after the wrong-number phrase and filler words are removed (nlc4Residue_).
// WHEN IN DOUBT NOT TAGGED. referral = a housing program / caseworker call (always a lead). promisedCb = Leo promised the caller a call back (wrong number is then never tagged).
function nonLeadCallerClassify_(callerText, summary, action, referral, promisedCb) {
  const none = { kind: null, rule: '', cb: false };
  const sum = String(summary || '').trim();
  const m = /^([A-Z]+)\s*:/.exec(sum);
  const tag = m ? m[1] : '';
  if (tag === 'PROSPECT' || tag === 'MAINTENANCE') return none;
  const t = nlc4Norm_(callerText);
  const tv = t.replace(NLC4_NEUTRAL_, ' ');   // "contact information", "billing details" are a business matter, not a prospect asking for information
  if (referral || NLC4_REFERRER_RE_.test(t) || NL_PROSPECT_VETO_RE_.test(tv) || NLC4_EXTRA_VETO_RE_.test(tv) || NLC4_V_CORE_.test(tv) || NLC4_V_RENT_.test(tv)) return none;
  const s = nlc4Norm_(sum.replace(/^[A-Z]+\s*:\s*/, '')).slice(0, 300);
  const a = nlc4Norm_(action).slice(0, 200);
  // R2: a WRONG NUMBER is never tagged when a call back was asked for: by the caller, by Leo's action or summary, or promised by Leo. "No callback needed" and Leo's stock
  // "Call back to confirm this was resolved" do not count. (R-B: the result's cb says a call back was asked for; postLeadToDashboard then does NOT retag a vendor or resident call, so it is saved exactly as today.)
  const sa = (s + ' | ' + a).replace(NLC4_CALLBACK_NEG_, ' ').replace(NLC4_CB_BOILER_, ' ');
  const cbAsked = !!promisedCb || /^\s*callback requested/i.test(String(action || '')) || NLC4_CALLBACK_.test(t.replace(NLC4_CALLBACK_NEG_, ' ')) || NLC4_CALLBACK_.test(sa);
  const words = t.split(/\s+/).filter(Boolean).length;
  const plain = (tag === '' || tag === 'OTHER' || tag === 'MESSAGE');
  const sumOk = !NLC4_V_SUM_.test(s);
  const bare = nlc4Residue_(t) === '';   // R-A: nothing but the wrong-number phrase and filler
  if (!cbAsked) {
    if (!NLC4_WRONG_NEG_RE_.test(t) && words <= NLC4_CAP_WRONG_ && bare && NLC4_WRONG_CALLER_RE_.test(t)) return { kind: 'wrong_number', rule: 'caller_words', cb: false };
    // summary only: short calls, or a recording / voicemail / phone menu on the other end (the "caller" lines are then the machine's words)
    // R-A: otherwise the caller's words must be nothing but filler (a plain call the summary calls a wrong number). "yes please" or any question keeps it a lead.
    const auto = NLC4_AUTOMATED_.test(t);
    const cap = auto ? NLC4_CAP_OTHER_ : NLC4_CAP_WRONG_SUMMARY_;
    if (plain && words <= cap && sumOk && (bare || auto) && NLC4_WRONG_SUMMARY_RE_.test(s)) return { kind: 'wrong_number', rule: 'summary_wrong_number', cb: false };
  }
  none.cb = cbAsked;
  if (words > NLC4_CAP_OTHER_ || !sumOk) return none;
  if (tag === 'VENDOR') return { kind: 'vendor', rule: 'summary_tag_vendor', cb: cbAsked };
  if (tag === 'RESIDENT') return { kind: 'resident', rule: 'summary_tag_resident', cb: cbAsked };
  if (plain && NLC4_VENDOR_SUMMARY_RE_.test(s + ' ' + a)) return { kind: 'vendor', rule: 'summary_vendor_words', cb: cbAsked };
  return none;
}
function nonLeadCallerKindFromText_(callerText, summary, action, referral, promisedCb) {
  return nonLeadCallerClassify_(callerText, summary, action, referral, promisedCb).kind;
}
function nonLeadCallerKind_(conversation, summary, action, promisedCb) {
  if (!NONLEAD_CALLERS_ON_) return null;
  try { return nonLeadCallerClassify_(callerTurnsText_(conversation), summary, action, housingReferralCall_(conversation), promisedCb); }
  catch (e) { return null; }
}

function d0102TurnHints_(conversation, opts) {
  let s = '';
  try {
    s += featureNoGuessHint_(conversation, opts);
    s += repeatQuestionHint_(conversation, opts);
    s += applyNowHint_(conversation, opts);
    s += nonLeadBusinessHint_(conversation, opts);
  } catch (e) { console.error('D-20261201-02 hints skipped:', e && e.message); }
  return s;
}
function d0102CommitFilters_(spoken, session, opts) {
  try {
    spoken = enforceFeatureNoGuess_(spoken, session, opts);
    spoken = enforceOfferCap_(spoken, session, opts);
  } catch (e) { console.error('D-20261201-02 filters skipped:', e && e.message); }
  return spoken;
}

// ---------- D-20261210-08 (STAGED, not deployed): budget objection ----------
// Lead 200203 (WindSong line, Wed Dec 9 2026 9:04 AM AZ): the caller said "That's above my budget of 1400." and Leo answered
// "Pricing depends on approval from your application ..." and repeated $1,500 and $1,295 instead of saying the $1,295 six-month
// lease is under the budget. With LEO_BUDGET_FIT=true:
//  - when a caller says the rent is over their budget (or asks for something at or below it), Leo checks every CURRENT option at
//    BOTH properties from the live content store (never a hardcoded price) against the stated budget;
//  - an option fits: Leo says so plainly (property, unit, price, lease length) and offers to text the tour link (a fit at the
//    other property is offered as a callback, because the tour text carries the link of the line the caller dialed);
//  - nothing fits: Leo says so, gives the lowest current price on this line, and offers a tour text or a callback anyway;
//  - no budget number yet: Leo asks for the monthly budget once;
//  - "Pricing depends on approval from your application ..." is removed from every rent answer (the prompt, the guards and the
//    fallbacks use a neutral lease terms sentence instead), and a reply that still says it has that sentence dropped.
// Not for residents, maintenance, vendor or other non-lead calls. Off unless LEO_BUDGET_FIT is exactly true.
const BUDGET_NAMES_ = { nmfa: 'North Mountain Foothills', windsong: 'Windsong' };
const BUDGET_TYPE_EN_ = { '1br': 'one bedroom', '2br': 'two bedroom', '3br': 'three bedroom' };
const BUDGET_TYPE_ES_ = { '1br': 'de una recámara', '2br': 'de dos recámaras', '3br': 'de tres recámaras' };
const BUDGET_TERM_EN_ = { 3: 'three', 6: 'six', 9: 'nine', 12: 'twelve' };
const BUDGET_ASK_EN_ = 'What monthly budget are you working with?';
const BUDGET_ASK_ES_ = '¿Con qué presupuesto mensual cuenta?';
const BUDGET_TOUR_OFFER_EN_ = 'Would you like me to text you the tour booking link so you can pick a time?';
const BUDGET_TOUR_OFFER_ES_ = '¿Quiere que le envíe por mensaje de texto el enlace para reservar su recorrido?';
const BUDGET_APPROVAL_RE_ = /pricing depends on approval|price depends on approval|el precio depende de la aprobaci/i;
function budgetMoneyEn_(n) {
  n = Math.round(Number(n));
  const th = Math.floor(n / 1000), hu = Math.floor((n % 1000) / 100), tail = n % 100;
  let s = '';
  if (th) s += numberWordsEn_(th) + ' thousand';
  if (hu) s += (s ? ', ' : '') + numberWordsEn_(hu) + ' hundred';
  if (tail) s += (s ? ' ' : '') + numberWordsEn_(tail);
  return s + ' dollars';
}
const BUDGET_TENS_ = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const BUDGET_TEENS_ = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };
const BUDGET_ONES_ = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const BUDGET_ES_HUND_ = { cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500, seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900 };
// A monthly rent figure the caller said: "$1,400", "1400", "fourteen hundred", "one thousand four hundred", "mil cuatrocientos".
function budgetAmountIn_(text) {
  const raw = String(text || '');
  let m = raw.match(/\$\s?(\d{1,2},\d{3}|\d{3,5})(?!\d)/);
  if (!m) m = raw.match(/(?:^|[^\d,.])(\d{1,2},\d{3}|\d{3,4})(?![\d,]|[ -]\d|\s*(?:square|sq|feet|months?|bed|bath))/);
  if (m) { const v = Number(m[1].replace(/,/g, '')); if (v >= 400 && v <= 6000) return v; }
  const t = normalizeLoopText_(raw);
  let w = t.match(/\b(ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty) hundred(?: (?:and )?(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?: (one|two|three|four|five|six|seven|eight|nine))?)?\b/);
  if (w) { const v = BUDGET_TEENS_[w[1]] * 100 + (w[2] ? BUDGET_TENS_[w[2]] + (w[3] ? BUDGET_ONES_[w[3]] : 0) : 0); if (v >= 400 && v <= 6000) return v; }
  w = t.match(/\b(?:one|a) thousand(?: (one|two|three|four|five|six|seven|eight|nine) hundred)?(?: (?:and )?(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?: (one|two|three|four|five|six|seven|eight|nine))?)?\b/);
  if (w) { const v = 1000 + (w[1] ? BUDGET_ONES_[w[1]] * 100 : 0) + (w[2] ? BUDGET_TENS_[w[2]] + (w[3] ? BUDGET_ONES_[w[3]] : 0) : 0); if (v >= 400 && v <= 6000) return v; }
  w = t.match(/\bmil(?: (cien|doscientos|trescientos|cuatrocientos|quinientos|seiscientos|setecientos|ochocientos|novecientos))?\b/);
  if (w && /\b(presupuesto|dolares|pagar|renta|mes)\b/.test(t)) { const v = 1000 + (w[1] ? BUDGET_ES_HUND_[w[1]] : 0); if (v >= 400 && v <= 6000) return v; }
  return 0;
}
// Cues in a caller turn (normalized: lower case, no accents, no apostrophes).
const BUDGET_CUE_RE_ = /\b(?:(?:above|over|beyond|outside|exceeds?|past|out of|more than|higher than)\b.{0,24}\b(?:budget|price range|range)|(?:too (?:high|much|expensive|pricey|steep)|cant afford|cannot afford|more than i can (?:afford|pay|do)|out of my (?:price )?range|a little much|a bit much|little too much|bit too much|too rich)|(?:my|our|the) budget|budget (?:is|of|max|maximum|limit|only)|(?:i|we) (?:can|could) only (?:do|afford|pay|spend)|(?:at or below|or below|or less|cheaper|less expensive|lower (?:price|rent|priced)|anything lower|(?:under|below|less than) \d)|presupuesto|muy caro|demasiado (?:caro|alto)|no me alcanza|mas barato|menos caro|fuera de mi (?:presupuesto|alcance))\b/;
const BUDGET_NOT_RENT_RE_ = /\b(deposit|move in|admin fee|application fee|pet (?:rent|fee|deposit)|deposito|cuota)\b/;
const BUDGET_RENT_WORD_RE_ = /\b(rent|monthly|per month|a month|budget|price|renta|precio|presupuesto)\b/;
function budgetCueIn_(text) {
  const n = normalizeLoopText_(text);
  if (!n || !BUDGET_CUE_RE_.test(n)) return false;
  if (BUDGET_NOT_RENT_RE_.test(n) && !BUDGET_RENT_WORD_RE_.test(n)) return false;
  return true;
}
function budgetAskedLast_(conversation) {
  const turns = (conversation || []).filter(m => m && m.role === 'assistant');
  const last = turns.length ? String(turns[turns.length - 1].content || '') : '';
  return last.indexOf(BUDGET_ASK_EN_) !== -1 || last.indexOf(BUDGET_ASK_ES_) !== -1;
}
// The caller's stated monthly budget: a figure in a turn that has a budget cue, or the figure that answers Leo's budget question.
function statedBudget_(conversation) {
  const conv = conversation || [];
  for (let i = conv.length - 1; i >= 0; i--) {
    const m = conv[i];
    if (!m || m.role !== 'user') continue;
    const amt = budgetAmountIn_(m.content || '');
    if (!amt) continue;
    if (budgetCueIn_(m.content || '')) return amt;
    const prev = conv.slice(0, i);
    if (budgetAskedLast_(prev)) return amt;
  }
  return 0;
}
function budgetRequestedType_(conversation) {
  const users = (conversation || []).filter(m => m && m.role === 'user').map(m => String(m.content || ''));
  for (let i = users.length - 1; i >= 0; i--) { const t = unitTypeInText_(users[i]); if (t && t !== 'studio') return t; }
  return '';
}
// Every current quotable lease option at both properties, from the live content store.
function budgetOptions_(content) {
  const out = [];
  if (!content || !content.properties || isUsingFallbackContent(content)) return null;
  ['nmfa', 'windsong'].forEach(key => {
    const P = content.properties[key];
    if (!P || !P.unit_types) return;
    availableTypesNow_(key, content).forEach(t => {
      const u = P.unit_types[t];
      if (!u || t === 'studio') return;
      if (typeof u.std12_utils_num === 'number' && u.std12_utils_spoken) out.push({ key: key, type: t, months: 12, num: u.std12_utils_num, spoken: u.std12_utils_spoken });
      const six = sixMonthOption_(u);
      if (six && typeof u.utils_num === 'number') out.push({ key: key, type: t, months: six.months, num: u.utils_num, spoken: six.spoken });
    });
  });
  return out;
}
function budgetFrag_(o, es, forForm) {
  const prop = BUDGET_NAMES_[o.key];
  if (forForm) {   // 'for' ("... at P for $X a month") or 'at' ("... at P at $X a month")
    const w = forForm === 'at' ? { es: ' por ', en: ' at ' } : { es: ' por ', en: ' for ' };
    if (es) return 'el departamento ' + BUDGET_TYPE_ES_[o.type] + ' en ' + prop + w.es + fmtMoney_(o.num) + ' al mes con contrato de ' + o.months + ' meses';
    return 'the ' + BUDGET_TYPE_EN_[o.type] + ' at ' + prop + w.en + o.spoken + ' a month on a ' + (BUDGET_TERM_EN_[o.months] || o.months) + '-month lease';
  }
  if (es) return 'el departamento ' + BUDGET_TYPE_ES_[o.type] + ' en ' + prop + ' cuesta ' + fmtMoney_(o.num) + ' al mes con contrato de ' + o.months + ' meses';
  return 'the ' + BUDGET_TYPE_EN_[o.type] + ' at ' + prop + ' is ' + o.spoken + ' a month on a ' + (BUDGET_TERM_EN_[o.months] || o.months) + '-month lease';
}
// The exact words for this turn, or null. { line, key, kind: 'ask' | 'fit' | 'fit_other' | 'nofit' | 'repeat', budget }
function budgetPlan_(conversation, opts) {
  opts = opts || {};
  if (!BUDGET_FIT_ON_) return null;
  const conv = conversation || [];
  const last = recentUserTurns_(conv, 1).join(' ');
  if (!last) return null;
  const es = !!opts.isSpanish;
  const amtNow = budgetAmountIn_(last);
  const answeredAsk = budgetAskedLast_(conv.slice(0, -1)) && !!amtNow;
  if (!budgetCueIn_(last) && !answeredAsk) return null;
  try { if (classifyNonLeadCall_(conv) || nonLeadBusinessCall_(conv) || isMaintenanceCall(conv, { recentUserTurns: 3 })) return null; } catch (e) { return null; }
  try { if (currentResidentCall_(conv)) return null; } catch (e) { /* not a resident call */ }
  const budget = amtNow || statedBudget_(conv);
  const offer = es ? BUDGET_TOUR_OFFER_ES_ : BUDGET_TOUR_OFFER_EN_;
  if (!budget) {
    const k = es ? 'Con gusto reviso nuestras opciones.' : 'I can check that for you.';
    return { kind: 'ask', key: k, budget: 0, line: k + ' ' + (es ? BUDGET_ASK_ES_ : BUDGET_ASK_EN_) };
  }
  let content = opts.content;
  if (!content && typeof CONTENT_CACHE !== 'undefined') content = CONTENT_CACHE;
  const options = budgetOptions_(content);
  if (!options || !options.length) return null;   // no live prices: say nothing about money, the model answers as before
  const here = (opts.property && opts.property.key) || 'nmfa';
  const other = here === 'nmfa' ? 'windsong' : 'nmfa';
  const want = budgetRequestedType_(conv);
  const spokenB = es ? fmtMoney_(budget) : budgetMoneyEn_(budget);
  // The previous assistant turn already gave a budget answer for this same budget: do not repeat the figures.
  const prevA = (conv.filter(m => m && m.role === 'assistant').slice(-1)[0] || {}).content || '';
  if (/nothing is at or under|ninguna opci[oó]n est[aá] a /i.test(prevA) && budgetCueIn_(last) && !amtNow) {
    const k = es ? 'Entiendo.' : 'I understand.';
    return { kind: 'repeat', key: k, budget: budget, line: k + (es ? ' Puedo agendarle un recorrido para que lo vea en persona, o pedir que nuestro equipo le devuelva la llamada. ¿Qué prefiere?' : ' I can set up a tour so you can see it in person, or have our team call you back to talk it through. Which would you prefer?') };
  }
  const fitsOf = (key, type) => options.filter(o => o.key === key && (!type || o.type === type) && o.num <= budget).sort((a, b) => a.num - b.num || b.months - a.months);
  // one best option (the lowest price) per property and unit type
  const best = (list) => { const seen = {}; const r = []; list.forEach(o => { const k = o.key + o.type; if (!seen[k]) { seen[k] = 1; r.push(o); } }); return r; };
  let hereFits = best(fitsOf(here, want)), otherFits = best(fitsOf(other, want));
  let alt = false;
  if (!hereFits.length && !otherFits.length && want) { hereFits = best(fitsOf(here, '')); otherFits = best(fitsOf(other, '')); alt = true; }   // nothing in the type they asked for
  const withAll = es ? 'con luz, agua, drenaje y basura incluidos' : 'with electric, water, sewer and trash included';
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  if (hereFits.length) {
    const first = hereFits[0];
    let s;
    if (es) s = (alt ? 'No tenemos ese tamaño dentro de su presupuesto, pero ' : 'Buenas noticias, ') + budgetFrag_(first, true) + ', ' + withAll + '. Eso encaja con su presupuesto de ' + spokenB + '.';
    else s = (alt ? 'I do not have that size within your budget, but ' : 'Good news, ') + budgetFrag_(first, false) + ', ' + withAll + '. That fits your budget of ' + spokenB + '.';
    const extraHere = hereFits[1];
    if (extraHere) s += ' ' + (es ? cap(budgetFrag_(extraHere, true)) : cap(budgetFrag_(extraHere, false))) + '.';
    if (otherFits.length && !alt) s += ' ' + (es ? 'También tenemos ' : 'We also have ') + budgetFrag_(otherFits[0], es, 'for') + '.';
    return { kind: 'fit', key: es ? 'Buenas noticias' : 'Good news', budget: budget, line: s + ' ' + offer };
  }
  if (otherFits.length) {
    const first = otherFits[0];
    const s = es
      ? 'En esta línea no tenemos nada dentro de su presupuesto de ' + spokenB + ', pero ' + budgetFrag_(first, true) + ', ' + withAll + '. Puedo pedir que nuestro equipo le devuelva la llamada con los detalles y los horarios de recorrido. ¿Desea que tome un mensaje?'
      : 'Nothing on this line is within your budget of ' + spokenB + ', but ' + budgetFrag_(first, false) + ', ' + withAll + '. I can have our team call you back with the details and tour times. Would you like me to take a message?';
    return { kind: 'fit_other', key: es ? 'En esta línea' : 'Nothing on this line', budget: budget, line: s };
  }
  const lowHere = options.filter(o => o.key === here && (!want || o.type === want)).sort((a, b) => a.num - b.num)[0] || options.filter(o => o.key === here).sort((a, b) => a.num - b.num)[0];
  let s;
  if (es) s = 'Revisé nuestras opciones actuales en las dos propiedades y por ahora ninguna opción está a ' + spokenB + ' al mes o menos.' + (lowHere ? ' La más baja es ' + budgetFrag_(lowHere, true, 'at') + ', ' + withAll + '.' : '') + ' Puedo enviarle el enlace del recorrido por texto para que lo vea, o pedir que nuestro equipo le devuelva la llamada. ¿Qué prefiere?';
  else s = 'I checked our current options at both properties, and nothing is at or under ' + spokenB + ' a month right now.' + (lowHere ? ' The lowest is ' + budgetFrag_(lowHere, false, 'at') + ', ' + withAll + '.' : '') + ' I can text you the tour link so you can see it, or have our team call you back. Which would you prefer?';
  return { kind: 'nofit', key: es ? 'ninguna opción está a' : 'nothing is at or under', budget: budget, line: s };
}
function budgetFitHint_(conversation, opts) {
  if (!BUDGET_FIT_ON_) return '';
  let plan = null;
  try { plan = budgetPlan_(conversation, opts); } catch (e) { console.error('D-20261210-08 hint skipped:', e && e.message); }
  if (!plan) return '';
  return '\n\nTHIS TURN ONLY (D-20261210-08): the caller said the rent is over their budget, or asked for something at or below it. Do NOT say that pricing depends on approval, and do not repeat the same prices again. Say exactly: "' + plan.line + '" Then stop. If the caller also asked something else in the same turn, answer that after these words.';
}
// Commit filter: the budget words are always spoken on a budget turn, and the approval sentence never reaches the caller.
function ensureBudgetAnswer_(spoken, session, opts) {
  if (!BUDGET_FIT_ON_ || !session) return spoken;
  let t = String(spoken || '');
  try {
    const plan = budgetPlan_(session.conversation, Object.assign({}, opts || {}, { property: (opts && opts.property) || session.property, isSpanish: !!((opts && opts.isSpanish) || session.isSpanish) }));
    if (plan) {
      const has = normalizeLoopText_(t).indexOf(normalizeLoopText_(plan.key)) !== -1;
      if (!has) { console.log('Budget answer enforced (D-20261210-08): ' + plan.kind); t = plan.line; }
      session.budgetNote = { kind: plan.kind, budget: plan.budget };
    }
  } catch (e) { console.error('D-20261210-08 filter skipped:', e && e.message); }
  if (BUDGET_APPROVAL_RE_.test(t)) {
    const kept = splitSentences_(t).filter(sn => !BUDGET_APPROVAL_RE_.test(sn)).join(' ').trim();
    t = kept || (replyIsSpanish_(t, !!(opts && opts.isSpanish)) ? NO_SPECIAL_REPLY_ES : NO_SPECIAL_REPLY_EN);
  }
  return t;
}
function budgetLeadNote_(session) {
  if (!BUDGET_FIT_ON_ || !session || !session.budgetNote) return '';
  const n = session.budgetNote;
  const what = { ask: 'asked for the monthly budget', fit: 'an option fits the budget, tour link offered', fit_other: 'only the other property fits, callback offered', nofit: 'no current option fits, tour or callback offered', repeat: 'tour or callback offered again' }[n.kind] || n.kind;
  return 'BUDGET (D-20261210-08)' + (n.budget ? ' $' + Number(n.budget).toLocaleString('en-US') : '') + ': ' + what + '.\n';
}

function buildTurnSystemHints(conversation, opts) {
  opts = opts || {};
  let suffix = '';
  suffix += lockoutAfterHoursHint_(conversation, opts);   // D-20261127-01 (b)
  suffix += officeTurnHints_(conversation, opts);
  if (D04_ON_) {   // D-20261224-04 turn hints (income restriction, no heat, extension ask)
    try {
      const d04Recent = recentUserTurns_(conversation, 3);
      const d04Last = recentUserTurns_(conversation, 1).join(' ');
      const d04Es = !!opts.isSpanish;
      if (d04IncomeQuestion_(d04Last)) {
        suffix += '\n\nTHIS TURN ONLY (D-20261224-04): the caller asked about income restrictions. Answer with exactly: "' + (d04Es ? D04_INCOME_ES_ : D04_INCOME_EN_) + '" Then continue helping with anything else they asked.';
      }
      if (d04NoHeatCall_(conversation)) {
        const d04Unit = d04UnitCaptured_(conversation);
        let d04Name = '';
        try { d04Name = extractCallerName({ conversation: conversation }) || ''; } catch (e) { d04Name = ''; }
        suffix += '\n\nTHIS TURN ONLY (D-20261224-04): this is a NO HEAT call, which is urgent. Give the Maintenance line at six oh two, nine nine seven, two nine two eight, extension three. Then, before the call ends, ' +
          (!d04Unit ? 'ask for the unit number' : (!d04Name ? "ask for the caller's name" : 'confirm the number they are calling from is the best callback number')) +
          ', one question per turn, and say you are marking it urgent for the maintenance team. Do not say goodbye until you have asked for the unit number and the name. Never skip the Maintenance line.' +
          (d04Es ? ' In Spanish use formal usted: "Lo marco como urgente y lo paso al equipo de mantenimiento de inmediato."' : '');
      }
      if (d04ExtAsk_(d04Last)) {
        suffix += '\n\nTHIS TURN ONLY (D-20261224-04): the caller asked for a specific extension. Take the message FIRST: ask for their name, the best callback number, and a brief message, one question per turn. Do not end the call without asking for the message. Say: "' + d04ExtMessageLine_(d04Es) + '"';
      }
    } catch (e) { console.error('D-20261224-04 hint skipped:', e && e.message); }
  }
  suffix += nonLeadHint_(conversation, opts);
  suffix += residentCueHint_(conversation, opts);              // D-20261208-13 (off unless LEO_RESIDENT_CUES=true)
  suffix += immigrationNotResidentHint_(conversation, opts);   // D-20261214-01 (off unless LEO_IMMIGRATION_NOT_RESIDENT=true)
  suffix += tourLinkEveryHint_(conversation, opts);           // D-20261208-11 (off unless LEO_TOUR_LINK_EVERY_CALL=true)
  suffix += budgetFitHint_(conversation, opts);               // D-20261210-08 (off unless LEO_BUDGET_FIT=true)
  suffix += housingReferralHint_(conversation, opts);
  suffix += prospectIntakeHint_(conversation, opts);
  suffix += petFollowupHint_(conversation, opts);
  suffix += nameSpellHint_(conversation, opts);
  suffix += nameContinueHint_(conversation, opts);
  suffix += availabilityWaitlistHint_(conversation, opts);   // D-20261127-04
  suffix += d0102TurnHints_(conversation, opts);              // D-20261201-02 A, B, C, E (each off unless its variable is true)
  suffix += openNowTruthHint_(conversation, opts);            // D-20261207-01 (off unless LEO_OPEN_NOW_GUARD=true)
  suffix += personUrgentHintFromConv_(conversation, opts);    // D-20261208-12 (off unless LEO_PERSON_ASK_URGENT=true)
  if (shouldAskOpenQuestion(conversation)) {
    const q = opts.isSpanish ? OPEN_QUESTION_ES : OPEN_QUESTION_EN;
    suffix += '\n\nTHIS TURN ONLY: the caller has given two unclear one-word replies to an either/or question. Do not repeat the either/or. Ask one open question: "' + q + '"';
  }
  {
    const lastUser = recentUserTurns_(conversation, 1).join(' ');
    if (isBareMessageRequest_(lastUser)) {
      suffix += '\n\nTHIS TURN ONLY: the caller said only "' + String(lastUser).trim().slice(0, 40).replace(/["`\\$]/g, '') + '". That is a request to leave a message for the team. Do NOT ask what they are calling about, do NOT give the office number. ' +
        (opts.isSpanish ? 'Say, in formal usted: "Claro. \u00bfMe puede dar su nombre?" ' : 'Say: "Of course. Can I get your first name?" ') +
        'Then, one question per turn, ask what they want to tell the team and the best callback number, and confirm. If they give a different callback number, read it back once, digit by digit, when you confirm.';
    }
  }
  const recentEmergency = isTrueEmergency(recentUserTurns_(conversation, 3).join('\n'));
  if (isMaintenanceCall(conversation, { recentUserTurns: 3 }) && !recentEmergency) {
    const esHint = opts.isSpanish
      ? ' If you reply in Spanish, use formal usted and say the extension as "extensión tres". Use this wording: "' + MAINT_MESSAGE_ES + '"'
      : '';
    suffix += '\n\nTHIS TURN ONLY: this appears to be a non-emergency maintenance call. Give extension three and take a maintenance message (name, unit, issue, confirm the callback number from this call). Use the emergency script whenever the caller describes danger to people or property, even if not listed. A broken refrigerator alone is not an emergency.' + esHint;
  }
  if (opts.isSpanish && recentEmergency && isMaintenanceCall(conversation, { recentUserTurns: 3 })) {
    suffix += '\n\nTHIS TURN ONLY: this is a maintenance EMERGENCY. Give the Maintenance line immediately. If you reply in Spanish, use formal usted: "' + MAINT_EMERGENCY_ES + '"';
  }
  // Pass 10: a plain 2-bedroom price question (alone, or with "market / regular price" or the deposit) is answered with BOTH options.
  {
    const q10 = twoBrPriceQuestion_(conversation);
    const key10 = opts.property && opts.property.key;
    let c10 = opts.content;
    if (!c10 && typeof CONTENT_CACHE !== 'undefined') c10 = CONTENT_CACHE;
    const p10 = q10 && key10 && c10 ? twoBrPriceParts_(c10, key10, !!opts.isSpanish) : null;
    if (p10) {
      suffix += '\n\nTHIS TURN ONLY: the caller is asking the 2 bedroom price' + (q10.market ? ' and what the market or regular price is' : '') + '. Do NOT answer with the approval sentence. Say both lease options in one sentence, in this order: "' + p10.price + '"' + (q10.market ? ' Then say plainly: "' + p10.current + '" Never mention any other figure or a higher price.' : '') + (q10.deposit && p10.deposit ? ' The caller also asked about the deposit / move-in cost, so then say: "' + p10.deposit + '"' : '') + (opts.isSpanish ? ' Say every number in Spanish or digits, never English number words.' : '');
    }
  }
  {
    const lastUser = recentUserTurns_(conversation, 1).join(' ');
    if (mentionsStephanyAlias_(lastUser)) {
      if (recentEmergency) {
        suffix += '\n\nTHIS TURN ONLY: the caller asked for Stephany or a speech-to-text alias of that name. She no longer works here. Do not say the name and do not say why she left. This is a maintenance EMERGENCY: keep the existing Maintenance line, extension three, first. After giving that line, you may offer to take a message for Jose.';
      } else {
        const target = departedStaffMessageTarget_(conversation);
        const msg = departedStaffMessage_(!!opts.isSpanish, target);
        const who = target === 'jose' ? 'Jose' : 'Viola';
        suffix += '\n\nTHIS TURN ONLY: the caller asked for Stephany or a speech-to-text alias of that name. She no longer works here. Do not say the name, do not say why she left, and do not give her personal hours. ' +
          (target === 'jose'
            ? 'This is a maintenance call, so take a message for Jose.'
            : 'This is a leasing or resident question, so take a message for Viola.') +
          ' Say: "' + msg + '" Then, one question per turn, ask what they want to tell ' + who + ' if they have not already said it, and confirm that the number they are calling from is the best callback number.';
      }
    }
  }
  if (opts.isSpanish) {
    suffix += '\n\nTHIS TURN ONLY: this call has been conducted in Spanish. Whenever you speak Spanish, speak ONLY formal usted: use usted, le, su, and verbs in the usted form (puede, quiere, desea, llame, escriba). Never use the tú forms tú, te, ti, tu, tus, contigo, puedes, quieres, tienes, llama, escribe.';
  }
  return suffix;
}

// ============================================================
// Pass 5 helpers (2026-11-11): lead price, move-in cost quotes, guards
// ============================================================
function quoteQualifier_(content, isSpanish) {
  const q = content && content.quote_qualifier;
  if (isSpanish) return (q && q.es) || QUOTE_QUALIFIER_ES;
  return (q && q.en) || QUOTE_QUALIFIER_EN;
}

// Which price is spoken FIRST is set by TWO_BR_LEAD_TERM (top of file; default 12 = the
// twelve-month price, std12_utils_*; 6 = the six-month price, utils_*). Pass 8/9: a unit with
// a distinct, cheaper shorter term (the 2-bedroom) is ALWAYS given with both options together;
// the constant only orders them. For single-term units (1BR / 3BR) the twelve-month price
// std12_utils_* is used, falling back to utils_* (both are equal there).
// The store's price_note and lead_term fields are NOT read.
function leadsWithSix_(ut) {
  return TWO_BR_LEAD_TERM === 6 && !!sixMonthOption_(ut);
}
function leadPriceSpoken_(ut, fb) {
  if (!ut) return fb;
  if (leadsWithSix_(ut)) return ut.utils_spoken;
  return ut.std12_utils_spoken || ut.utils_spoken || fb;
}
// " on a twelve-month lease" / " on a six-month lease" after the lead price,
// only for units that have two terms; '' for twelve-month-only units.
function leadTermPhrase_(ut) {
  if (!sixMonthOption_(ut)) return '';
  return leadsWithSix_(ut) ? ' on a six-month lease' : ' on a twelve-month lease';
}
// The OTHER term's price (spoken right after the lead price, in the same sentence), or null.
function secondTermOption_(ut) {
  const six = sixMonthOption_(ut);
  if (!six) return null;
  if (leadsWithSix_(ut)) {
    return { months: 12, word: 'twelve', spoken: ut.std12_utils_spoken };
  }
  return six;
}

// Pass 8: the unit's two ongoing lease options, always spoken together, lead term
// first: "<A> a month on a twelve-month lease, or <B> a month on a six-month lease".
// Single-term units (1BR / 3BR) return just "<price> a month".
function twoTermPriceText_(ut, fb) {
  const lead = leadPriceSpoken_(ut, fb);
  const sec = secondTermOption_(ut);
  if (!sec) return lead + ' a month';
  return lead + ' a month' + leadTermPhrase_(ut) + ', or ' + sec.spoken + ' a month on a ' + sec.word + '-month lease';
}
// Spanish (usted) version of the same sentence body, figures as digits like the
// move-in lines. '' when the store carries no numeric figures.
function twoTermPriceTextEs_(ut) {
  const six = sixMonthOption_(ut);
  if (!six || typeof ut.utils_num !== 'number' || typeof ut.std12_utils_num !== 'number') return '';
  const a12 = fmtMoney_(ut.std12_utils_num) + ' al mes con contrato de 12 meses';
  const a6 = fmtMoney_(ut.utils_num) + ' al mes con contrato de ' + six.months + ' meses';
  return leadsWithSix_(ut) ? a6 + ', o ' + a12 : a12 + ', o ' + a6;
}
// D-20261112-22 v36: 1BR and 3BR must be spoken as twelve-month only.
// twoTermPriceText_ itself is unchanged (it still returns "<price> a month" for
// single-term units) so existing helper tests keep their contract. Prompt and
// units-block call sites use this wrapper.
// D-20261228-03: a North Mountain Foothills unit whose listed rent is the January 1, 2027
// 2-bedroom $1,600 or 3-bedroom $1,900 states no lease term (PRICING.md: lease "not stated").
// Keyed on the property as well as the price, so WindSong wording never changes.
function nmfaNoTermUnit_(ut) {
  if (!ut || typeof DEFAULT_CONTENT === 'undefined') return false;
  const nm = DEFAULT_CONTENT.properties && DEFAULT_CONTENT.properties.nmfa && DEFAULT_CONTENT.properties.nmfa.unit_types;
  if (!nm) return false;
  const n = ut.std12_utils_num || ut.utils_num;
  if (n !== 1600 && n !== 1900) return false;
  return ['2br', '3br'].some(t => nm[t] && (ut === nm[t] ||
    ((nm[t].std12_utils_num || nm[t].utils_num) === n && ut.std12_utils_spoken === nm[t].std12_utils_spoken)));
}
function priceWithTermText_(ut, fb, key) {
  const body = twoTermPriceText_(ut, fb);
  if (sixMonthOption_(ut)) return body;
  if (key === 'nmfa' && nmfaNoTermUnit_(ut)) return body;
  return body + ' on a twelve-month lease only';
}

// A distinct shorter-term ongoing option, or null. Pass 8: offered together with the
// twelve-month price, never as a special. term6_note / term6_note_es are NEVER read.
function sixMonthOption_(ut) {
  const stm = ut && (ut.special_term_months === undefined ? 6 : ut.special_term_months);
  if (!ut || !stm || !ut.utils_spoken || !ut.std12_utils_spoken) return null;
  if (ut.utils_spoken === ut.std12_utils_spoken) return null;
  if (typeof ut.utils_num === 'number' && typeof ut.std12_utils_num === 'number' && ut.utils_num >= ut.std12_utils_num) return null;
  const words = { 3: 'three', 6: 'six', 9: 'nine' };
  return {
    months: stm,
    word: words[stm] || String(stm),
    spoken: ut.utils_spoken
  };
}

function fmtMoney_(n) { return '$' + Number(n).toLocaleString('en-US'); }

function costRange_(ut, base, isSpanish) {
  const minN = ut[base + '_min_num'];
  if (typeof minN !== 'number') return '';
  const maxN = (typeof ut[base + '_max_num'] === 'number') ? ut[base + '_max_num'] : minN;
  if (isSpanish) return minN === maxN ? fmtMoney_(minN) : fmtMoney_(minN) + ' a ' + fmtMoney_(maxN);
  const minS = ut[base + '_min_spoken'] || fmtMoney_(minN);
  const maxS = ut[base + '_max_spoken'] || fmtMoney_(maxN);
  return minN === maxN ? minS : minS + ' to ' + maxS;
}

// D-20261123-01: the figures a double-count would produce. Every movein_* total
// already includes the deposit, so deposit + total is always wrong.
function moveInNums_(ut) {
  const n = (k) => (typeof ut[k] === 'number' ? ut[k] : null);
  const dep = [n('deposit_min_num'), n('deposit_max_num'), n('deposit_num')].filter(x => x != null);
  const tot = [n('movein_12_min_num'), n('movein_12_max_num'), n('movein_6_min_num'), n('movein_6_max_num')].filter(x => x != null);
  const wrong = [];
  for (const d of dep) for (const t of tot) if (wrong.indexOf(d + t) === -1) wrong.push(d + t);
  return { deposits: dep, totals: tot, wrong: wrong };
}

// Deposit / move-in sentences for each AVAILABLE unit type, built from the
// store's deposit_* and movein_* fields. Every sentence ends with the store's
// quote_qualifier. Returns [] when the store carries no figures.
function moveInCostLines_(key, content) {
  const p = content && content.properties && content.properties[key];
  if (!p || !p.unit_types) return [];
  const put = p.unit_types;
  const avail = Array.isArray(p.available_types)
    ? p.available_types
    : Object.keys(put).filter(t => put[t] && put[t].quotable);
  const label = { '1br': '1 bedroom', '2br': '2 bedroom', '3br': '3 bedroom' };
  const qEn = quoteQualifier_(content, false), qEs = quoteQualifier_(content, true);
  const out = [];
  for (const t of ['1br', '2br', '3br']) {
    const ut = put[t];
    if (!ut || avail.indexOf(t) === -1) continue;
    const depEn = costRange_(ut, 'deposit', false), depEs = costRange_(ut, 'deposit', true);
    // Pass 6: when this unit leads with its six-month price (TWO_BR_LEAD_TERM = 6)
    // and the store carries six-month move-in figures, those lead.
    const leadSix = leadsWithSix_(ut) && typeof ut.movein_6_min_num === 'number';
    const miEn = costRange_(ut, leadSix ? 'movein_6' : 'movein_12', false), miEs = costRange_(ut, leadSix ? 'movein_6' : 'movein_12', true);
    if (!depEn && !miEn) continue;
    const noAdmin = /no admin fee/i.test(ut.cost_line_en || '') || p.admin_fee_num === 0;
    // D-20261123-01 (lead 200112): the store's movein_* figure is the TOTAL due
    // at move-in and already includes the deposit (first month plus deposit).
    // Say it that way, so the deposit is never added on top.
    let enText, esText;
    if (miEn) {
      enText = 'the total due at move-in, including the deposit' + (depEn ? ' of ' + depEn : '') + ', is ' + miEn + (leadSix ? ' on a six-month lease' : ' on a twelve-month lease');
      esText = 'el total a pagar al mudarse, incluido el depósito' + (depEs ? ' de ' + depEs : '') + ', es de ' + miEs + (leadSix ? ' con contrato de ' + sixMonthOption_(ut).months + ' meses' : ' con contrato de 12 meses');
    } else {
      enText = 'the deposit is ' + depEn;
      esText = 'el depósito es de ' + depEs;
    }
    enText = enText + (noAdmin ? ', with no admin fee' : '') + ', ' + qEn + '.';
    esText = esText + (noAdmin ? ', sin cuota administrativa' : '') + ', ' + qEs + '.';
    enText = enText.charAt(0).toUpperCase() + enText.slice(1);
    esText = esText.charAt(0).toUpperCase() + esText.slice(1);
    const six = sixMonthOption_(ut);
    let sixEn = '', sixEs = '', twelveEn = '', twelveEs = '';
    if (leadSix) {
      // Second: the twelve-month move-in cost, only if asked.
      const m12En = costRange_(ut, 'movein_12', false), m12Es = costRange_(ut, 'movein_12', true);
      if (m12En) {
        twelveEn = 'On a twelve-month lease the total due at move-in, including the deposit, is ' + m12En + ', ' + qEn + '.';
        twelveEs = 'Con contrato de 12 meses el total a pagar al mudarse, incluido el depósito, es de ' + m12Es + ', ' + qEs + '.';
      }
    } else if (six && typeof ut.movein_6_min_num === 'number') {
      const m6En = costRange_(ut, 'movein_6', false), m6Es = costRange_(ut, 'movein_6', true);
      sixEn = 'On a ' + six.word + '-month lease the total due at move-in, including the deposit, is ' + m6En + ', ' + qEn + '.';
      sixEs = 'Con contrato de ' + six.months + ' meses el total a pagar al mudarse, incluido el depósito, es de ' + m6Es + ', ' + qEs + '.';
    }
    out.push({ type: t, label: label[t], en: enText, es: esText, sixEn: sixEn, sixEs: sixEs, twelveEn: twelveEn, twelveEs: twelveEs, leadSix: leadSix, nums: moveInNums_(ut) }); // D-20261123-01: nums feed the double-count guard only
  }
  return out;
}

const MOVE_IN_DEFLECT_EN = 'Your move-in cost depends on your application and lease terms, so our leasing team will give you the exact numbers at the tour. The monthly price already includes all your utilities. Want me to text you the tour link?';
const MOVE_IN_DEFLECT_ES = 'El costo de mudanza depende de su solicitud y de los términos del contrato, así que nuestro equipo le dará los números exactos en la visita. El precio mensual ya incluye luz, agua, drenaje y basura. ¿Quiere que le envíe el enlace para reservar un recorrido por texto?';

// Pass 6: what the agent says when a caller asks about a special, discount or
// move-in offer. Same sentence the CONDITIONS rule already uses; it never hints
// that a reduction exists.
// D-20261210-08 (off unless LEO_BUDGET_FIT=true): the "Pricing depends on approval from your application" sentence is removed from rent answers.
const BUDGET_FIT_ON_ = String(process.env.LEO_BUDGET_FIT || '').trim().toLowerCase() === 'true';
const NO_SPECIAL_REPLY_EN = BUDGET_FIT_ON_
  ? 'Our leasing team will go over all the lease terms with you when you tour.'
  : 'Pricing depends on approval from your application, and our leasing team will go over the full terms when you tour.';
const NO_SPECIAL_REPLY_ES = BUDGET_FIT_ON_
  ? 'Nuestro equipo de arrendamiento le explicará todos los términos del contrato cuando venga a la visita.'
  : 'El precio depende de la aprobación de su solicitud, y nuestro equipo de arrendamiento le explicará todos los términos cuando venga a la visita.';

// The MOVE-IN COST body of the system prompt. Quotes store figures when the
// store has them and the content is live; otherwise (fallback mode, or no
// figures in the store) it keeps the old "leasing team will give you the
// numbers" deflection rather than guessing.
function buildMoveInCostRule_(key, content, usingFallback) {
  const head = '- "Electric, water, sewer and trash included" is the dominant value message on every pricing conversation — lead with it. Most competitors in the area do not include utilities; it is our biggest differentiator.\n';
  const lines = usingFallback ? [] : moveInCostLines_(key, content);
  if (!lines.length) {
    return head +
      '- If a caller asks "how much to move in", "what\'s the deposit", or "what does it cost upfront", do NOT quote a specific move-in total or deposit figure. Say:\n' +
      '  - English: "' + MOVE_IN_DEFLECT_EN + '"\n' +
      '  - Spanish: "' + MOVE_IN_DEFLECT_ES + '"';
  }
  const qEn = quoteQualifier_(content, false), qEs = quoteQualifier_(content, true);
  let r = head;
  r += '- If a caller asks "how much to move in", "what\'s the deposit", "what does it cost upfront", or the Spanish equivalent, QUOTE the figures listed below for the bedroom size they are asking about. If they did not name a size, use the unit you have been discussing, or the only unit that is AVAILABLE NOW. Do NOT say you cannot quote it, and do NOT send them to the leasing team instead of answering.\n';
  r += '- EVERY time you say a deposit or move-in figure, include the qualifier "' + qEn + '" (in Spanish: "' + qEs + '"). Never state these figures as final, and do not drop the qualifier when you repeat a figure.\n';
  if (lines.some(l => l.leadSix)) {
    r += '- Give each unit\'s move-in cost on the lease term listed for it, first. For a unit listed on a six-month lease, give the six-month move-in cost first and give the twelve-month move-in cost listed below when the caller asks about a twelve-month lease or about the move-in cost on each lease option.\n';
  } else {
    r += '- Give the twelve-month move-in cost first. Give the six-month move-in cost listed below when the caller asks about a six-month lease or about the move-in cost on each lease option. Quote it exactly as listed, with the qualifier, and never present it as a special or a reduction.\n';
  }
  r += '- Use ONLY these figures. Do not invent any other fee. Do not quote a deposit or move-in cost for a unit that is NOT available. The pet fee and pet rent are separate and are in PET POLICY.\n';
  r += '- THE MOVE-IN TOTAL ALREADY INCLUDES THE DEPOSIT (D-20261123-01). Call it the "total due at move-in, including the deposit" (Spanish: "el total a pagar al mudarse, incluido el depósito"). NEVER add the deposit to the move-in total, never say "plus the deposit" or "in addition to the deposit", and never give any figure that is the deposit plus the move-in total. If the caller asks "how much total to move in" or "what do I pay in total", say the same total line again; it is already the full amount.\n';
  for (const l of lines) {
    r += '- ' + l.label + ' (English): "' + l.en + '"\n';
    r += '- ' + l.label + ' (Spanish): "' + l.es + '"\n';
    if (l.sixEn) {
      r += '- ' + l.label + ' six-month lease, when asked (English): "' + l.sixEn + '"  (Spanish): "' + l.sixEs + '"\n';
    }
    if (l.twelveEn) {
      r += '- ' + l.label + ' twelve-month lease, when asked (English): "' + l.twelveEn + '"  (Spanish): "' + l.twelveEs + '"\n';
    }
  }
  r += '- After you quote the figures, pivot to the tour.';
  return r;
}

// session.isSpanish latches true for the rest of a call and never reverts, so the
// guards below pick the language from the reply text itself and only fall back to
// the session flag when the text is inconclusive.
function replyIsSpanish_(text, fallback) {
  const t = normalizeForMatch_(text);
  if (!t.trim()) return !!fallback;
  const es = (t.match(/\b(el|la|los|las|de|del|que|para|con|su|sus|es|le|puede|desea|quiere|gracias|nombre|unidad|usted|costo|mudanza|deposito|solicitud|enlace|cita|tiene|mantenimiento|llamada|linea)\b/g) || []).length;
  const en = (t.match(/\b(the|and|is|are|you|your|for|with|that|this|can|would|want|text|link|tour|please|name|unit|number|call|to|of)\b/g) || []).length;
  if (es === en) return !!fallback;
  return es > en;
}

const MONEY_FIGURE_RE_ = /\$\s?\d|\b\d{3,}\b|\bhundred\b|\bthousand\b|\bmil\b|\bcien(?:tos)?\b|\bquinientos\b|\bseiscientos\b/i;
const MONEY_TOPIC_RE_ = /\b(deposit|move[- ]?in|dep[oó]sito|mudanza)\b/i;
const QUALIFIER_PRESENT_RE_ = /subject to change|sujeto a cambio/i;

// Guard: a reply that states a deposit / move-in figure always carries the
// "subject to change depending on the application" qualifier, whatever the
// model did. Inserted right after the last sentence that states a figure.
function ensureQuoteQualifier_(text, opts) {
  opts = opts || {};
  const t = String(text || '');
  if (!t.trim() || QUALIFIER_PRESENT_RE_.test(t)) return t;
  const parts = splitSentences_(t);
  let idx = -1;
  for (let i = 0; i < parts.length; i++) {
    // Pass 6 (Kiko N3): a phone number is not a money figure, and a pet deposit / pet fee
    // is not a move-in quote, so neither gets the application qualifier.
    const sn = parts[i].replace(/\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b/g, ' ');
    if (/\b(pet|pets|mascota|mascotas)\b/i.test(sn)) continue;
    if (MONEY_TOPIC_RE_.test(sn) && MONEY_FIGURE_RE_.test(sn)) idx = i;
  }
  if (idx === -1) return t;
  const add = replyIsSpanish_(t, opts.isSpanish)
    ? 'Eso está ' + (opts.quoteQualifierEs || QUOTE_QUALIFIER_ES) + '.'
    : 'That is ' + (opts.quoteQualifierEn || QUOTE_QUALIFIER_EN) + '.';
  parts.splice(idx + 1, 0, add);
  return parts.join(' ');
}

// D-20261123-01 (lead 200112): Leo added the deposit to the move-in total and
// said $3,500 / $3,295 instead of $2,500 / $2,295. The store's move-in figure is
// already the total due at move-in INCLUDING the deposit. This guard replaces
// any sentence that states deposit + total (digits, English or Spanish words),
// or that adds the deposit on top of the move-in figure, with the store's own
// total line. Figures that are also a real price at this property are never
// treated as a double count.
function moneyFigureIn_(text, n) {
  if (p10HasFigure_(text, n)) return true;
  n = Math.round(Number(n));
  if (!(n >= 1000 && n <= 9999)) return false;
  const th = Math.floor(n / 1000), rest = n % 1000, hu = Math.floor(rest / 100), tail = rest % 100;
  const w = numberWordsEn_(th) + ' thousand' + (hu ? ' ' + numberWordsEn_(hu) + ' hundred' : '') + (tail ? ' (?:and )?' + numberWordsEn_(tail) : '');
  const re = new RegExp('\\b' + w.replace(/[-,\s]+/g, '[-,\\s]*').replace('(?:and[-,\\s]*)?', '(?:and[-,\\s]*)?') + '\\b', 'i');
  return re.test(String(text || '').replace(/-/g, ' '));
}
const MOVEIN_ADD_RE_ = /\b(plus|add|adding|added|on top of|in addition to|together with|combined|m[aá]s el dep[oó]sito|sumando|sumar|adem[aá]s del? dep[oó]sito)\b/i;
const MOVEIN_WORD_RE_ = /\bmove[\s-]*in\b|\bmudanza\b|\bmudarse\b/i;
const DEPOSIT_WORD_RE_ = /\bdeposit\w*|\bdep[oó]sito\b/i;
function propertyLegitFigures_(p) {
  const out = new Set();
  const uts = (p && p.unit_types) || {};
  for (const t of Object.keys(uts)) {
    const ut = uts[t] || {};
    for (const k of Object.keys(ut)) if (/_num$/.test(k) && typeof ut[k] === 'number') out.add(ut[k]);
  }
  return out;
}
function fixMoveInDoubleCount_(text, opts) {
  opts = opts || {};
  const t = String(text || '');
  if (!t.trim()) return t;
  let content = opts.content;
  if (!content && typeof CONTENT_CACHE !== 'undefined') content = CONTENT_CACHE;
  const key = opts.property && opts.property.key;
  if (!content || !key || isUsingFallbackContent(content)) return t;
  const p = content.properties && content.properties[key];
  const lines = moveInCostLines_(key, content);
  if (!p || !lines.length) return t;
  const legit = propertyLegitFigures_(p);
  const isEs = replyIsSpanish_(t, opts.isSpanish);
  const sents = splitSentences_(t);
  const unitOf = (sn) => {
    const n = normalizeForMatch_(sn);
    if (/\b(one|1|una|un) ?(bed|bedroom|br|recamara)/.test(n)) return '1br';
    if (/\b(two|2|dos) ?(bed|bedroom|br|recamaras)/.test(n)) return '2br';
    if (/\b(three|3|tres) ?(bed|bedroom|br|recamaras)/.test(n)) return '3br';
    return '';
  };
  let hitLine = null;
  const bad = sents.map((sn) => {
    for (const l of lines) {
      const wrong = (l.nums && l.nums.wrong || []).filter(w => !legit.has(w));
      if (wrong.some(w => moneyFigureIn_(sn, w))) { hitLine = hitLine || l; return true; }
    }
    if (MOVEIN_ADD_RE_.test(sn) && MOVEIN_WORD_RE_.test(sn) && DEPOSIT_WORD_RE_.test(sn) && MONEY_FIGURE_RE_.test(sn)) {
      const u = unitOf(sn);
      const l = lines.filter(x => (u ? x.type === u : true));
      const pick = l.find(x => (x.nums && x.nums.totals || []).some(n => moneyFigureIn_(sn, n))) || (l.length === 1 ? l[0] : null);
      if (pick) { hitLine = hitLine || pick; return true; }
    }
    return false;
  });
  if (!hitLine) return t;
  const fixed = isEs
    ? hitLine.es + (hitLine.sixEs ? ' ' + hitLine.sixEs : '') + (hitLine.twelveEs ? ' ' + hitLine.twelveEs : '')
    : hitLine.en + (hitLine.sixEn ? ' ' + hitLine.sixEn : '') + (hitLine.twelveEn ? ' ' + hitLine.twelveEn : '');
  const out = [];
  let placed = false;
  sents.forEach((sn, i) => {
    if (bad[i]) { if (!placed) { out.push(fixed); placed = true; } return; }
    // a bare qualifier sentence right after a replaced figure is now redundant
    if (placed && /^(that is|eso est[aá])\b[^.?!]*(subject to change|sujeto a cambio)[^.?!]*[.!]$/i.test(sn.trim())) return;
    out.push(sn);
  });
  try { console.log('Move-in double-count guard: replaced ' + bad.filter(Boolean).length + ' sentence(s), unit ' + hitLine.type); } catch (e) {}
  return out.join(' ');
}

// Pass 6 guard: no concession wording ever reaches the caller (Jenea, 2026-11-11).
// Drops any sentence that mentions a concession (English or Spanish); if nothing
// is left, speaks the standard no-special reply instead.
const CONCESSION_RE_ = /\bconcessions?\b|\bconcesi(?:on|ones)\b/i;
function stripConcessionWording_(text, opts) {
  opts = opts || {};
  const t = String(text || '');
  if (!t.trim() || !CONCESSION_RE_.test(normalizeForMatch_(t))) return t;
  const kept = splitSentences_(t).filter(sn => !CONCESSION_RE_.test(normalizeForMatch_(sn)));
  const out = kept.join(' ').trim();
  if (out) return out;
  return replyIsSpanish_(t, opts.isSpanish) ? NO_SPECIAL_REPLY_ES : NO_SPECIAL_REPLY_EN;
}

// ---------------------------------------------------------------------------
// Pass 8 guards (2026-11-11). Backstops that hold whatever the model or the store says.
// ---------------------------------------------------------------------------
// 1) "addendum of good faith" wording never reaches the caller (term6_note is not read
//    either; this catches a model that produces the phrase on its own).
const GOOD_FAITH_RE_ = /good[\s-]*faith|buena\s+fe|\baddend(?:um|a)\b|\banexos?\b/i;
function stripGoodFaithWording_(text, opts) {
  opts = opts || {};
  const t = String(text || '');
  if (!t.trim() || !GOOD_FAITH_RE_.test(normalizeForMatch_(t))) return t;
  const kept = splitSentences_(t).filter(sn => !GOOD_FAITH_RE_.test(normalizeForMatch_(sn)));
  const out = kept.join(' ').trim();
  if (out) return out;
  return replyIsSpanish_(t, opts.isSpanish) ? NO_SPECIAL_REPLY_ES : NO_SPECIAL_REPLY_EN;
}

// 2) The market rent (store market_num, $1,700 or $1,900) is NEVER spoken by the phone agent, and
//    no price is ever described as "regularly" / "normally" something else, or as a
//    special / promo / limited-time / "for now" price.
function numberWordsEn_(n) {
  const ones = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  if (n < 20) return ones[n];
  if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? ' ' + ones[n % 10] : '');
  return '';
}
// Spoken / written forms of a whole-dollar figure from 1,000 to 9,999.
function moneyFormsRegex_(n) {
  n = Math.round(Number(n));
  if (!(n >= 1000 && n <= 9999)) return null;
  const th = Math.floor(n / 1000), rest = n % 1000, hu = Math.floor(rest / 100), tail = rest % 100;
  const forms = [String(n), String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')];
  const reSp = (str) => str.replace(/[-,\s]+/g, '[-,\\s]*');
  const words = [];
  if (!tail && hu) words.push(numberWordsEn_(th * 10 + hu) + ' hundred'); // e.g. seventeen hundred
  if (n >= 1100) {
    const hh = Math.floor(n / 100);
    if (hh < 100 && hh <= 99) words.push(numberWordsEn_(hh) + (tail ? ' ' + (tail < 10 ? 'oh ' : '') + numberWordsEn_(tail) : ' hundred')); // seventeen fifty
  }
  words.push(numberWordsEn_(th) + ' thousand' + (hu ? ' ' + numberWordsEn_(hu) + ' hundred' : '') + (tail ? ' ' + (hu ? 'and ' : '') + numberWordsEn_(tail) : ''));
  if (th === 1 && hu && !tail) words.push('one thousand and ' + numberWordsEn_(hu) + ' hundred');
  // Spanish spoken forms, e.g. "mil setecientos" / "mil novecientos".
  const esHund = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];
  if (th === 1) {
    if (rest === 0) words.push('mil');
    else if (rest === 100) words.push('mil cien');
    else if (!tail && hu) words.push('mil ' + (hu === 1 ? 'cien' : esHund[hu]));
  }
  const parts = forms.map(f => '\\$?\\s?' + f.replace(/,/g, ',?') + '(?!\\d)').concat(words.filter(w => w.indexOf('  ') === -1 && !/undefined/.test(w)).map(w => '\\b' + reSp(w) + '\\b'));
  return parts.join('|');
}
function marketRentRegex_(content) {
  const figs = new Set();
  const skip = new Set();
  const props = (content && content.properties) || {};
  for (const k of Object.keys(props)) {
    const put = (props[k] && props[k].unit_types) || {};
    for (const t of Object.keys(put)) {
      const u = put[t] || {};
      // A figure that is a real listed rent is never treated as the market rent.
      [u.std12_utils_num, u.utils_num].forEach(v => { if (typeof v === 'number') skip.add(v); });
      if (typeof u.market_num === 'number') figs.add(u.market_num);
    }
  }
  figs.add(1700); // kept hard even if the store drops it
  figs.add(1900); // PRICING.md also bans $1,900; must work in fallback with no market_num
  const srcs = [];
  for (const f of figs) { if (skip.has(f)) continue; const r = moneyFormsRegex_(f); if (r) srcs.push(r); }
  return srcs.length ? new RegExp('(?:' + srcs.join('|') + ')', 'i') : /$^/;
}
const MARKET_WORDING_RE_ = /\bmarket[\s-]*(?:rent|rate|price|value)s?\b|\bmarket_num\b|\brenta\s+de\s+mercado\b|\bprecio\s+de\s+mercado\b|\btachad[oa]\b|\bcrossed[\s-]*out\b|\bstruck[\s-]*through\b/i;
// "regularly / normally ..." wording only counts when it sits right next to a dollar figure.
const REGULAR_PRICE_RE_ = /\b(?:regularly|normally|usually|typically|ordinarily|originally|regular\s+(?:price|rent|rate)|normal\s+(?:price|rent|rate)|usual\s+(?:price|rent|rate)|regularmente|normalmente|usualmente|precio\s+(?:regular|normal))\b/gi;
// Promo / limited-time framing. STRONG phrases describe a price by themselves ("special rate", "limited time",
// "promotion", "temporary price") and are dropped wherever they appear. Bare "temporarily"/"temporary" is NOT here:
// it only counts when it describes the price itself. WEAK phrases ("for now", "seasonal", "introductory") are
// dropped only when they sit next to a dollar figure.
const PROMO_STRONG_RE_ = /\b(?:limited[\s-]*time|promo(?:tion|tional)?s?|special\s+(?:price|rate|offer|pricing|deal)|temporar(?:y|ily)\s+(?:price|rate|rent|pricing|offer|discount|lower|reduced|discounted)|(?:price|rate|rent|pricing|offer)\s+(?:is|are)\s+temporar(?:y|ily)|oferta\s+especial|por\s+tiempo\s+limitado|promoci[oó]n)\b/i;
const PROMO_FRAMING_RE_ = /\b(?:for\s+now|seasonal|introductory|por\s+ahora)\b/gi;
// A real dollar figure: "$1,500", "five hundred dollars", "mil ... dólares", or an amount word (hundred / thousand / mil / cientos).
const DOLLAR_FIGURE_RE_ = /\$\s?\d|\b\d[\d,]*\s*(?:dollars?|d[oó]lares)\b|\b(?:dollars?|d[oó]lares|hundred|thousand|mil|cientos|ciento)\b/gi;
function wordsNearFigure_(sn, wordRe, figRe, maxGap) {
  const words = [], figs = [];
  let m;
  const w = new RegExp(wordRe.source, wordRe.flags.includes('g') ? wordRe.flags : wordRe.flags + 'g');
  const f = new RegExp(figRe.source, figRe.flags.includes('g') ? figRe.flags : figRe.flags + 'g');
  while ((m = w.exec(sn))) words.push({ s: m.index, e: m.index + m[0].length });
  while ((m = f.exec(sn))) figs.push({ s: m.index, e: m.index + m[0].length });
  for (const a of words) for (const b of figs) {
    const gap = b.s >= a.e ? b.s - a.e : (a.s >= b.e ? a.s - b.e : 0);
    if (gap <= maxGap) return true;
  }
  return false;
}
// Pass 9: a sentence is dropped only when it (a) contains the market figure or "market rent/rate/price"
// wording, or (b) wraps "regularly / normally / for now ..." around a dollar figure (within ~40-60
// characters), or (c) uses a promo phrase that is itself a price description ("special rate", "limited time"). Sentences without a dollar figure ("Rent is typically due on the first")
// and valid price sentences with an unrelated "temporarily" are left alone.
function stripMarketRentWording_(text, opts) {
  opts = opts || {};
  const t = String(text || '');
  if (!t.trim()) return t;
  let content = opts.content;
  if (!content && typeof CONTENT_CACHE !== 'undefined') content = CONTENT_CACHE;
  const mre = marketRentRegex_(content);
  const bad = (sn) => {
    const n = normalizeForMatch_(sn);
    if (mre.test(sn) || mre.test(n) || MARKET_WORDING_RE_.test(n)) return true;
    if (wordsNearFigure_(n, REGULAR_PRICE_RE_, DOLLAR_FIGURE_RE_, 40)) return true;
    if (PROMO_STRONG_RE_.test(n)) return true;
    if (wordsNearFigure_(n, PROMO_FRAMING_RE_, DOLLAR_FIGURE_RE_, 60)) return true;
    return false;
  };
  const parts = splitSentences_(t);
  if (!parts.some(bad)) return t;
  const kept = parts.filter(sn => !bad(sn));
  const out = kept.join(' ').trim();
  if (out) return out;
  return replyIsSpanish_(t, opts.isSpanish) ? NO_SPECIAL_REPLY_ES : NO_SPECIAL_REPLY_EN;
}

// ---------------------------------------------------------------------------
// Pass 10 (2026-11-11): the 2-bedroom price question is always answered with BOTH lease
// options, in English and in Spanish, even when the model drifts or a guard above dropped
// the whole reply; and Spanish replies never carry English number words.
// ---------------------------------------------------------------------------
const P10_OTHER_BED_RE_ = /\b(?:(?:one|1|three|3)[\s-]*(?:bed(?:room)?s?|br)|studio|(?:uno|una|tres|1|3)\s+(?:rec[aá]maras?|dormitorios?|habitaciones?|cuartos?)|estudio)\b/i;
const P10_TWO_BED_RE_ = /\b(?:(?:two|2)[\s-]*(?:bed(?:room)?s?|br)|dos\s+(?:rec[aá]maras?|dormitorios?|habitaciones?|cuartos?|alcobas?|camas?)|2\s*(?:rec[aá]maras?|dormitorios?|habitaciones?|cuartos?))\b/i;
// "price" nouns (also fine next to a deposit question) and generic "how much / cost" wording (only when no deposit is asked).
// A bare verb "rent" ("I want to rent a two bedroom") is not a price question.
const P10_PRICE_NOUN_RE_ = /\b(?:prices?|pricing|precios?|cuestan?|vale|valen|(?:the|monthly|your|su|la|mi)\s+(?:rent|renta)|(?:rent|renta)\s+(?:price|cost|amount))\b/i;
const P10_PRICE_GENERIC_RE_ = /\b(?:how\s+much|cu[aá]nto|costs?|costos?|cobran)\b/i;
const P10_MARKET_RE_ = /\b(?:market|regular|normal|usual|real|actual|true|mercado|habitual|verdader[oa])\b/i;
// Questions that belong to the model / other rules, not to the plain price answer.
const P10_SKIP_RE_ = /\b(?:special|specials|promo\w*|discount\w*|deals?|concessions?|catch|conditions?|best\s+you\s+can|negotiat\w*|flexible|lower|cheaper|descuento\w*|promoci\w*|ofertas?|especial(?:es)?|condiciones|lo\s+mejor\s+que|negoci\w*|flexible|rebaja\w*|due|late|vence|vencimiento|pagar|pago|pets?|mascotas?|fees?|cuotas?|parking|estacionamiento|utilities|utilidades|servicios)\b|\$|\d{3,}|hundred|thousand|\bmil\b|ninety|noventa|quinientos|doscientos|cents?\b|centavos/i;
const P10_DEPOSIT_RE_ = /\b(?:deposit|move[\s-]*in|dep[oó]sito|mudanza)\b/i;
const P10_SIXMO_RE_ = /\b(?:six|6)[\s-]*month|\bseis\s+meses|\b6\s*meses/i;

// Classify the caller's last turn. Returns null, or { market, deposit, six, text }.
// Only a plain price question about the 2 bedroom counts (named in the turn, or the unit just discussed);
// specials / discounts / readbacks / rent due / pets / other bedroom sizes go back to the model and the other rules.
const P10_DEPOSIT_PHRASE_RE_ = /cost\s+(?:to|of)\s+move[\s-]*in|move[\s-]*in\s+cost|costo\s+de\s+(?:la\s+)?mudanza|costo\s+(?:para|de)\s+mudarse|\bdeposit\w*|\bdeposito\w*|\bmudanza\b|\bmove[\s-]*in\b|\bmudarse\b/gi;
function twoBrPriceQuestion_(conversation) {
  const msgs = (conversation || []).filter(m => m && typeof m.content === 'string' && m.role !== 'system');
  let li = -1;
  for (let i = msgs.length - 1; i >= 0; i--) { if (msgs[i].role === 'user') { li = i; break; } }
  if (li < 0) return null;
  const last = msgs[li].content;
  const n = normalizeForMatch_(last);
  const nDep = n.replace(P10_DEPOSIT_PHRASE_RE_, ' ');
  const depAsked = P10_DEPOSIT_RE_.test(n);
  if (!(P10_PRICE_NOUN_RE_.test(nDep) || (!depAsked && P10_PRICE_GENERIC_RE_.test(nDep)))) return null;
  if (P10_SKIP_RE_.test(nDep)) return null;
  if (P10_OTHER_BED_RE_.test(n)) return null;
  if (!P10_TWO_BED_RE_.test(n)) {
    // no size in this turn: only when the 2 bedroom is the unit just discussed
    const prev = msgs.slice(Math.max(0, li - 6), li).map(m => normalizeForMatch_(m.content)).join(' ');
    if (!P10_TWO_BED_RE_.test(prev) || P10_OTHER_BED_RE_.test(prev)) return null;
  }
  return { market: P10_MARKET_RE_.test(nDep), deposit: P10_DEPOSIT_RE_.test(n), six: P10_SIXMO_RE_.test(n), text: last };
}

// The store-driven 2BR sentences, or null when the property has no available two-term 2BR.
function twoBrPriceParts_(content, propKey, isSpanish) {
  const p = content && content.properties && content.properties[propKey];
  const ut = p && p.unit_types && p.unit_types['2br'];
  if (!ut || !sixMonthOption_(ut)) return null;
  const avail = Array.isArray(p.available_types) ? p.available_types : Object.keys(p.unit_types).filter(t => p.unit_types[t] && p.unit_types[t].quotable);
  if (avail.indexOf('2br') === -1) return null;
  if (isUsingFallbackContent(content)) return null;
  let price;
  if (isSpanish) {
    const es = twoTermPriceTextEs_(ut);
    if (!es) return null;
    price = 'El departamento de dos recámaras cuesta ' + es + ', con luz, agua, drenaje y basura incluidos.';
  } else {
    price = 'The two bedroom is ' + twoTermPriceText_(ut, '') + ', with electric, water, sewer and trash included.';
  }
  const dep = moveInCostLines_(propKey, content).filter(l => l.type === '2br')[0] || null;
  return {
    ut: ut,
    price: price,
    current: isSpanish ? 'Esos son nuestros precios actuales.' : 'Those are our current prices.',
    tour: isSpanish ? '¿Desea que le envíe el enlace para reservar un recorrido por texto?' : 'Want me to text you the tour link so you can come see it?',
    deposit: dep ? (isSpanish ? dep.es : dep.en) : '',
    depositSix: dep ? (isSpanish ? dep.sixEs : dep.sixEn) : ''
  };
}

function p10SpanishWordsOfInt_(n) {
  const u = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve'];
  const t = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
  const h = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];
  if (n < 30) return u[n];
  if (n < 100) return t[Math.floor(n / 10)] + (n % 10 ? ' y ' + u[n % 10] : '');
  if (n === 100) return 'cien';
  if (n < 1000) return h[Math.floor(n / 100)] + (n % 100 ? ' ' + p10SpanishWordsOfInt_(n % 100) : '');
  if (n < 10000) { const th = Math.floor(n / 1000); return (th === 1 ? 'mil' : u[th] + ' mil') + (n % 1000 ? ' ' + p10SpanishWordsOfInt_(n % 1000) : ''); }
  return String(n);
}
// Does the reply already state this whole-dollar figure (digits, English words or Spanish words)?
function p10HasFigure_(text, n) {
  const re = moneyFormsRegex_(n);
  const t = String(text || '');
  if (re && new RegExp(re, 'i').test(t)) return true;
  const es = p10SpanishWordsOfInt_(n);
  return new RegExp('\\b' + es.replace(/\s+/g, '\\s+') + '\\b', 'i').test(normalizeForMatch_(t).replace(/\s+/g, ' ')) ||
    new RegExp('\\b' + normalizeForMatch_(es).replace(/\s+/g, '\\s+') + '\\b', 'i').test(normalizeForMatch_(t));
}

// Guard: when the caller's last turn asks the 2-bedroom price (alone, with "market / regular price", or with the
// deposit), the spoken reply states BOTH lease options. If it does not (the model drifted, gave one option, or a guard
// above dropped the whole reply to the approval line), the store-driven price sentence replaces the price part.
// "That is the market price" gets a plain "Those are our current prices." and never a higher figure.
function ensureTwoBrPriceAnswered_(text, conversation, opts) {
  opts = opts || {};
  const t = String(text || '');
  const q = twoBrPriceQuestion_(conversation);
  if (!q) return t;
  let content = opts.content;
  if (!content && typeof CONTENT_CACHE !== 'undefined') content = CONTENT_CACHE;
  const key = opts.property && opts.property.key;
  if (!content || !key) return t;
  const isEs = replyIsSpanish_(t, opts.isSpanish) || (!!opts.isSpanish && !/[a-z]/i.test(t));
  const parts = twoBrPriceParts_(content, key, isEs);
  if (!parts) return t;
  const n12 = parts.ut.std12_utils_num, n6 = parts.ut.utils_num;
  const has12 = p10HasFigure_(t, n12), has6 = p10HasFigure_(t, n6);
  const sents = splitSentences_(t);
  const isApproval = (sn) => sn.replace(/\s+/g, ' ').trim() === NO_SPECIAL_REPLY_EN || sn.replace(/\s+/g, ' ').trim() === NO_SPECIAL_REPLY_ES;
  const hasCurrent = (x) => /current prices|precios actuales/i.test(normalizeForMatch_(x));
  let out;
  if (has12 && has6) {
    // both options already spoken; for a market / regular price question the approval line goes and "current prices" is said plainly
    let ps = q.market ? sents.filter(sn => !isApproval(sn)) : sents.slice();
    if (!ps.length) ps = [parts.price];
    if (q.market && !hasCurrent(ps.join(' '))) {
      let at = -1;
      for (let i = 0; i < ps.length; i++) {
        if (!P10_DEPOSIT_RE_.test(ps[i]) && (p10HasFigure_(ps[i], n12) || p10HasFigure_(ps[i], n6))) at = i;
      }
      ps.splice(at + 1, 0, parts.current);
    }
    out = ps.join(' ');
  } else {
    // drop approval-line sentences and sentences that carry only part of the 2BR price
    const kept = sents.filter(sn => {
      if (isApproval(sn)) return false;
      if (q.market && hasCurrent(sn)) return false; // pass 11: parts.current is added below; no second copy
      const topicMoney = P10_DEPOSIT_RE_.test(sn) || /\b(pet|pets|mascota|mascotas)\b/i.test(sn);
      if (!topicMoney && (p10HasFigure_(sn, n12) || p10HasFigure_(sn, n6))) return false;
      return true;
    });
    out = parts.price + (q.market ? ' ' + parts.current : '') + (kept.length ? ' ' + kept.join(' ') : '');
    if (!kept.length) out = out + ' ' + parts.tour;
  }
  // deposit / move-in asked in the same turn: make sure it is answered (the line carries its own qualifier)
  if (q.deposit && parts.deposit && !P10_DEPOSIT_RE_.test(normalizeForMatch_(out))) {
    const add = (q.six && parts.depositSix ? parts.deposit + ' ' + parts.depositSix : parts.deposit);
    const ps = splitSentences_(out);
    const lastS = ps[ps.length - 1] || '';
    if (ps.length > 1 && /[?¿]/.test(lastS)) { ps.splice(ps.length - 1, 0, add); out = ps.join(' '); }
    else out = out + ' ' + add;
  }
  // pass 11: never the same sentence twice in a row ("Those are our current prices. Those are our current prices.")
  const seen = new Set();
  out = splitSentences_(out.replace(/\s+/g, ' ').trim()).filter(sn => { const k = normalizeForMatch_(sn).replace(/[^a-z0-9]+/g, ' ').trim(); if (seen.has(k)) return false; seen.add(k); return true; }).join(' ');
  return out;
}

// English number words -> digits (0-9999). Returns null when it cannot parse.
function p10EnWordsToInt_(phrase) {
  const small = { zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
  const tens = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  const toks = String(phrase).toLowerCase().split(/[\s,-]+/).filter(w => w && w !== 'and');
  if (!toks.length) return null;
  // spoken digits ("one zero four")
  if (toks.length >= 2 && toks.every(w => w in small && small[w] <= 9)) return toks.map(w => String(small[w])).join('');
  let total = 0, cur = 0;
  for (const w of toks) {
    if (w in small) cur += small[w];
    else if (w in tens) cur += tens[w];
    else if (w === 'hundred') cur = (cur || 1) * 100;
    else if (w === 'thousand') { total += (cur || 1) * 1000; cur = 0; }
    else return null;
  }
  return String(total + cur);
}
const P10_EN_NUM_ = '(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)';
const P10_EN_PHRASE_ = P10_EN_NUM_ + '(?:[\\s,-]+(?:and[\\s]+)?' + P10_EN_NUM_ + ')*';
const P10_MONTHS_ES_ = { 3: 'tres', 6: 'seis', 9: 'nueve', 12: 'doce', 18: 'dieciocho', 24: 'veinticuatro' };

// Guard: a Spanish sentence never carries English number words ("contrato de twelve meses", "six meses",
// "unidad one hundred and four", "one thousand five hundred dollars"). Lease months become Spanish words;
// unit numbers and dollar amounts become digits.
function fixSpanishNumerals_(text, opts) {
  opts = opts || {};
  const t = String(text || '');
  if (!t.trim() || !new RegExp('\\b' + P10_EN_NUM_ + '\\b', 'i').test(t)) return t;
  const fixed = splitSentences_(t).map(sn => {
    if (!new RegExp('\\b' + P10_EN_NUM_ + '\\b', 'i').test(sn)) return sn;
    const spanishish = /\b(meses|mes|unidad|contrato|departamento|apartamento|d[oó]lares|al\s+mes|su|le|el|la|con|de)\b/i.test(sn) && replyIsSpanish_(sn, false);
    if (!spanishish) return sn;
    let s = sn;
    // lease months: "twelve meses", "contrato de six months", "six-month"
    s = s.replace(new RegExp('\\b(' + P10_EN_PHRASE_ + ')[\\s-]+(?:meses|mes|months?)\\b', 'ig'), (m, w) => {
      const n = Number(p10EnWordsToInt_(w));
      return P10_MONTHS_ES_[n] ? P10_MONTHS_ES_[n] + (n === 1 ? ' mes' : ' meses') : (n ? n + ' meses' : m);
    });
    // unit / apartment numbers
    s = s.replace(new RegExp('\\b(unidad|apartamento|departamento|apto\\.?|n[uú]mero|#)\\s*(?:n[uú]mero\\s+)?(' + P10_EN_PHRASE_ + ')\\b', 'ig'), (m, lab, w) => {
      const n = p10EnWordsToInt_(w);
      return n ? lab + ' ' + n : m;
    });
    // dollar amounts
    s = s.replace(new RegExp('\\b(' + P10_EN_PHRASE_ + ')\\s+(?:dollars?|d[oó]lares)\\b', 'ig'), (m, w) => {
      const n = Number(p10EnWordsToInt_(w));
      return n ? '$' + n.toLocaleString('en-US') : m;
    });
    return s;
  });
  return fixed.join(' ');
}

// ---------------------------------------------------------------------------
// Pass 11 (2026-11-11): Spanish replies are SPOKEN with Spanish number words.
// The 3:46 PM AZ staging call showed the Spanish text was correct ("$1,500 al mes con contrato de 12 meses",
// "unidad 104") but the TTS voice read the digits in English. The text kept in the conversation history, the
// log summary and the SMS/intent checks stays as written; only what goes to ConversationRelay is converted,
// by speakableReply_ at every `type: 'text'` send. English sentences are never touched.
// ---------------------------------------------------------------------------
const P11_ES_SMALL_ = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'diecis\u00e9is', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintid\u00f3s', 'veintitr\u00e9s', 'veinticuatro', 'veinticinco', 'veintis\u00e9is', 'veintisiete', 'veintiocho', 'veintinueve'];
const P11_ES_TENS_ = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const P11_ES_HUND_ = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];

// Spanish cardinal for 0..999,999,999. apocope=true turns a final "uno" into "un" ("un d\u00f3lar", "veinti\u00fan meses").
function p11EsCardinal_(n, apocope) {
  n = Math.floor(Number(n));
  if (!(n >= 0) || n > 999999999) return String(n);
  if (n === 0) return 'cero';
  const apoc = (s) => s.replace(/veintiuno$/, 'veinti\u00fan').replace(/\buno$/, 'un');
  const below1000 = (x, ap) => {
    let out;
    if (x === 100) out = 'cien';
    else {
      const h = Math.floor(x / 100), r = x % 100;
      const parts = [];
      if (h) parts.push(P11_ES_HUND_[h]);
      if (r) {
        if (r < 30) parts.push(P11_ES_SMALL_[r]);
        else {
          const t = Math.floor(r / 10), u = r % 10;
          parts.push(P11_ES_TENS_[t] + (u ? ' y ' + P11_ES_SMALL_[u] : ''));
        }
      }
      out = parts.join(' ');
    }
    return ap ? apoc(out) : out;
  };
  const millions = Math.floor(n / 1000000), thousands = Math.floor((n % 1000000) / 1000), rest = n % 1000;
  const out = [];
  if (millions) out.push(millions === 1 ? 'un mill\u00f3n' : below1000(millions, true) + ' millones');
  if (thousands) out.push(thousands === 1 ? 'mil' : below1000(thousands, true) + ' mil');
  if (rest) out.push(below1000(rest, !!apocope));
  return out.join(' ');
}

function p11EsDigitByDigit_(s) {
  return String(s).replace(/\D/g, '').split('').map(d => P11_ES_SMALL_[Number(d)]).join(' ');
}

function p11EsHour_(h) { return h === 1 ? 'una' : p11EsCardinal_(h, false); }

// Convert the digits in ONE Spanish sentence to Spanish words.
function p11SpanishSentenceToWords_(sn) {
  let s = String(sn);
  // protect links / e-mail addresses (never spoken, never converted)
  const keep = [];
  s = s.replace(/(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+/gi, m => { keep.push(m); return '\u0001' + String(keep.length - 1).replace(/\d/g, d => 'abcdefghij'[d]) + '\u0002'; });
  // times: "8 AM", "7 PM", "8:30 a.m."
  s = s.replace(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])(?:\.\s?m\.|m\b)/gi, (m, hh, mm, ap, off, whole) => {
    const h = Number(hh), min = mm ? Number(mm) : 0;
    if (h < 1 || h > 12 || min > 59) return m;
    const isPm = ap.toLowerCase() === 'p';
    let when;
    if (isPm) when = h === 12 ? 'del mediod\u00eda' : (h >= 7 ? 'de la noche' : 'de la tarde');
    else when = h === 12 ? 'de la noche' : 'de la ma\u00f1ana';
    return p11EsHour_(h) + (min ? ' y ' + p11EsCardinal_(min, false) : '') + ' ' + when + (/\.$/.test(m) && off + m.length >= whole.length ? '.' : '');
  });
  // money: "$1,500", "$1295", "$1,295.50", "$1,500/mes"
  s = s.replace(/\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?:\s?\/\s?(?:mes|month))?/gi, (m, whole, cents) => {
    const n = Number(whole.replace(/,/g, ''));
    let out = p11EsCardinal_(n, true) + (n === 1 ? ' d\u00f3lar' : ' d\u00f3lares');
    if (cents && Number(cents) > 0) { const c = Number(cents.length === 1 ? cents + '0' : cents); out += ' con ' + p11EsCardinal_(c, true) + (c === 1 ? ' centavo' : ' centavos'); }
    if (/\/\s?(?:mes|month)/i.test(m)) out += ' al mes';
    return out;
  });
  // phone numbers, digit by digit in groups: "602-997-2928", "(602) 997-2928", "+1 602 997 2928"
  s = s.replace(/(?:\+?1[\s.-]?)?\(?\b(\d{3})\)?[\s.-]?(\d{3})[\s.-](\d{4})\b/g, (m, a, b, c) => p11EsDigitByDigit_(a) + ', ' + p11EsDigitByDigit_(b) + ', ' + p11EsDigitByDigit_(c));
  // extension
  s = s.replace(/\b(?:ext\.?|extensi[o\u00f3]n|extension)\s*#?\s*(\d{1,4})\b/gi, (m, d) => 'extensi\u00f3n ' + p11EsCardinal_(Number(d), false));
  // lease length / durations: "12 meses", "6-month", "1 mes"
  s = s.replace(/\b(\d{1,3})[\s-]*(meses|mes|months?)\b/gi, (m, d) => {
    const n = Number(d);
    return p11EsCardinal_(n, true) + (n === 1 ? ' mes' : ' meses');
  });
  s = s.replace(/#\s?(?=\d)/g, 'n\u00famero ');
  // percentages
  s = s.replace(/\b(\d+(?:\.\d+)?)\s?%/g, (m, d) => d + ' por ciento');
  // everything else that is still a number
  s = s.replace(/\d[\d,]*(?:\.\d+)?/g, (m, off, whole) => {
    let out;
    const clean = m.replace(/,$/, '');
    const tail = m.length - clean.length ? ',' : '';
    if (/^\d{5}$/.test(clean)) out = p11EsDigitByDigit_(clean);                  // zip codes
    else if (/^\d+\.\d+$/.test(clean)) { const [ip, fp] = clean.split('.'); out = p11EsCardinal_(Number(ip), false) + ' punto ' + p11EsDigitByDigit_(fp); }
    else if (/^\d{1,3}(?:,\d{3})+$/.test(clean) || /^\d{1,9}$/.test(clean)) out = p11EsCardinal_(Number(clean.replace(/,/g, '')), false);
    else out = p11EsDigitByDigit_(clean);
    const next = whole.charAt(off + m.length);
    return out + tail + (/[A-Za-z\u00c0-\u00ff]/.test(next) && !tail ? ' ' : '');
  });
  s = s.replace(/\u0001([a-j]+)\u0002/g, (m, i) => keep[Number(i.replace(/[a-j]/g, c => 'abcdefghij'.indexOf(c)))]);
  return s;
}

// ---------------------------------------------------------------------------
// D-20261112-22 (2026-11-12): plain spoken text only. The 10:22 AM test call read "asterisk, asterisk" before each
// unit because the model wrote bold (**) and the text went straight to TTS. This removes markdown from anything that
// is spoken or kept as the assistant turn: **bold**, *italic*, __bold__, _italic_, ~~strike~~, `code`, # headings,
// > quotes, bullet markers, horizontal rules, and [text](url) links (keeps the text). Lines of a list are joined into
// sentences. Plain text without markdown is returned unchanged. Never throws.
// ---------------------------------------------------------------------------
function stripMarkdownForSpeech_(text) {
  const orig = String(text == null ? '' : text);
  try {
    if (!/[*_`#\[~>]|^[ \t]*[-+\u2022\u00b7][ \t]/m.test(orig)) return orig;
    let s = orig;
    s = s.replace(/!?\[([^\]\n]+)\]\((?:[^)\s]+)(?:\s+"[^"]*")?\)/g, '$1');   // [text](url) -> text
    s = s.replace(/```[a-z]*\n?/gi, '').replace(/`/g, '');                      // code fences and backticks
    s = s.replace(/^[ \t]*(?:[-*_]){3,}[ \t]*$/gm, '');                          // horizontal rules
    s = s.replace(/^[ \t]{0,3}#{1,6}[ \t]*/gm, '');                              // # headings
    s = s.replace(/^[ \t]*>[ \t]?/gm, '');                                       // > quotes
    s = s.replace(/^[ \t]*(?:[-*+\u2022\u00b7])[ \t]+/gm, '');                   // bullet markers
    s = s.replace(/(\*\*|__)(?=\S)([\s\S]+?)(?<=\S)\1/g, '$2');                  // **bold** and __bold__
    s = s.replace(/~~(?=\S)([^~\n]+?)(?<=\S)~~/g, '$1');                         // ~~strike~~
    s = s.replace(/\*(?=\S)([^*\n]+?)(?<=\S)\*/g, '$1');                         // *italic*
    s = s.replace(/(?<![\w])_(?=\S)([^_\n]+?)(?<=\S)_(?![\w])/g, '$1');          // _italic_
    s = s.replace(/\*+/g, '');                                                   // any stray asterisk
    s = s.replace(/(^|\s)#+(?=\s|$)/g, '$1');                                    // a lone # token
    if (/\n/.test(s)) {
      const lines = s.split(/\n+/).map(l => l.trim()).filter(Boolean);
      s = lines.map((l, i) => (i < lines.length - 1 && !/[.!?:;,]$/.test(l)) ? l + '.' : l).join(' ');
    }
    s = s.replace(/[ \t]{2,}/g, ' ').trim();
    return s || orig.replace(/[*_`#~>]/g, '').trim();
  } catch (e) {
    return orig;
  }
}

// v40: speech-only pronunciation. Written channels (lead payload, summary JSON,
// transcript email, SMS, dashboard) must never call this. URLs and email
// addresses are held aside first so a domain like mattgabmanagement.com, or an
// address, is never split. Then a whole-word "Mattgab" becomes "Matt Gab".
function speakMattgab_(text) {
  const orig = String(text == null ? '' : text);
  try {
    const keep = [];
    let s = orig.replace(/(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+/gi, (m) => {
      keep.push(m);
      return '\u0001' + String(keep.length - 1).replace(/\d/g, (d) => 'abcdefghij'[d]) + '\u0002';
    });
    s = s.replace(/\bMattgab\b/gi, 'Matt Gab');
    s = s.replace(/\u0001([a-j]+)\u0002/g, (m, i) => keep[Number(i.replace(/[a-j]/g, (c) => 'abcdefghij'.indexOf(c)))]);
    return s;
  } catch (e) {
    return orig;
  }
}

// Flush-level helper for streamed model tokens. Leo already buffers the full
// turn before any text is sent to ConversationRelay (see stream.on('text') and
// finalMessage), then runs polishAssistantReply (intro-strip) and only then
// speakableReply_. Filtering at flush/full-turn time is the safe choice: a
// split "Matt" + "gab" across chunks is joined before the word-boundary
// replace, and the intro-strip regex still sees "mattgab" as one word. Do not
// filter each chunk on its own.
function speakMattgabFromChunks_(chunks) {
  return speakMattgab_(Array.isArray(chunks) ? chunks.join('') : String(chunks == null ? '' : chunks));
}

// What actually goes to the voice. Spanish sentences get number words; English sentences are untouched. The language is
// picked per sentence from its own words, falling back to the whole reply, then to the session flag. Never throws.
// v40: after number-word conversion, apply the speech-only Mattgab pronunciation filter.
function speakableReply_(text, isSpanish) {
  try {
    const t = stripMarkdownForSpeech_(text);   // D-20261112-22: never speak markdown
    let voiced;
    if (!/\d/.test(t)) {
      voiced = t;
    } else {
      const whole = replyIsSpanish_(t, !!isSpanish);
      // split on sentence ends, but not after an abbreviation that is followed by its number ("ext. 3", "a.m.")
      const sents = t.split(/(?<=[.!?])(?<!\bext\.)(?<!\bapto?\.)(?<!\bnum\.)(?<!\ba\.m\.)(?<!\bp\.m\.)\s+/i).map(x => x.trim()).filter(Boolean);
      voiced = sents.map(sn => (/\d/.test(sn) && replyIsSpanish_(sn, whole)) ? p11SpanishSentenceToWords_(sn) : sn).join(' ');
    }
    return speakMattgab_(voiced);
  } catch (e) {
    try { return speakMattgab_(String(text == null ? '' : text)); } catch (e2) { return String(text == null ? '' : text); }
  }
}

const MAINT_EXT_PRESENT_RE_ = /(?:extension|extensi[oó]n|ext\.?)\s*(?:three|3|tres)\b/i;

// Guard: a maintenance call (emergency or not) always hears extension 3 once.
// Skipped when an assistant turn in the last few turns already gave it.
function ensureMaintenanceExtension_(text, conversation, opts) {
  opts = opts || {};
  const t = String(text || '');
  if (!t.trim() || MAINT_EXT_PRESENT_RE_.test(t)) return t;
  // Pass 6 (Kiko N4): a reply that is quoting deposit / move-in money is not a maintenance reply.
  if (MONEY_TOPIC_RE_.test(t) && MONEY_FIGURE_RE_.test(t)) return t;
  const recentAssistant = (conversation || []).filter(m => m.role === 'assistant').slice(-4);
  if (recentAssistant.some(m => MAINT_EXT_PRESENT_RE_.test(m.content || ''))) return t;
  // Only when the caller's own words describe a maintenance problem.
  if (!isMaintenanceCall(conversation, { recentUserTurns: 3 })) return t;
  const add = replyIsSpanish_(t, opts.isSpanish)
    ? 'También puede llamar a la línea de mantenimiento al ' + MAINT_LINE_SPOKEN_ES + '.'
    : 'You can also reach the Maintenance line at ' + MAINT_LINE_SPOKEN_EN + '.';
  const parts = splitSentences_(t);
  const last = parts[parts.length - 1] || '';
  if (parts.length > 1 && /[?¿]/.test(last)) parts.splice(parts.length - 1, 0, add);
  else parts.push(add);
  return parts.join(' ');
}

// D-20261124-14: if Leo just got the caller's name and the model fell back
// to the main menu (lead 200121), replace it and continue the request.
function isMenuLine_(text) {
  const n = normalizeLoopText_(text);
  if (!n) return false;
  return n === normalizeLoopText_(MENU_LINE_EN_) || n === normalizeLoopText_(MENU_LINE_ES_) ||
    /^i can help with prices, availability/.test(n) || /^puedo ayudarle con precios, disponibilidad/.test(n);
}
function rewriteMenuAfterName_(spoken, session, opts) {
  opts = opts || {};
  if (!isMenuLine_(spoken)) return spoken;
  const conv = (session && session.conversation) || [];
  if (!nameContinueHint_(conv, { isSpanish: !!(opts.isSpanish || (session && session.isSpanish)) })) return spoken;
  const isSpanish = !!(opts.isSpanish || (session && session.isSpanish));
  const name = loopGuardCapturedName_(session) || '';
  const first = name ? String(name).split(/\s+/)[0] : '';
  const officeAsk = conv.some(m => m && m.role === 'user' && officeRequestIntent_(m.content || ''));
  if (isSpanish) {
    const who = messageForViola_(session) ? ' a Viola' : ' al equipo';
    if (officeAsk) return 'Gracias' + (first ? ', ' + first : '') + '. ¿Qué desea que le diga' + who + '?';
    return 'Gracias' + (first ? ', ' + first : '') + '. Sigo con lo que me pidió.';
  }
  const who = messageForViola_(session) ? 'Viola' : 'the team';
  if (officeAsk) return 'Thanks' + (first ? ', ' + first : '') + '. What would you like me to tell ' + who + '?';
  return 'Thanks' + (first ? ', ' + first : '') + '. Let me continue with what you asked about.';
}

function commitAssistantReply(session, rawText, opts) {
  opts = opts || {};
  let spoken = neverEmptyReply(polishAssistantReply(rawText, opts), opts);
  // Use the store's qualifier wording when the content cache carries it.
  const storeQ = (typeof CONTENT_CACHE !== 'undefined' && CONTENT_CACHE && CONTENT_CACHE.quote_qualifier) || {};
  spoken = stripConcessionWording_(spoken, opts);
  spoken = stripGoodFaithWording_(spoken, opts);
  spoken = stripMarketRentWording_(spoken, opts);
  spoken = ensureTwoBrPriceAnswered_(spoken, session.conversation, opts);
  spoken = fixMoveInDoubleCount_(spoken, opts);   // D-20261123-01 fix 1
  spoken = fixSpanishNumerals_(spoken, opts);
  spoken = ensureQuoteQualifier_(spoken, Object.assign({ quoteQualifierEn: storeQ.en, quoteQualifierEs: storeQ.es }, opts));
  spoken = ensureMaintenanceExtension_(spoken, session.conversation, opts);
  spoken = ensureTourLinkBeforeClose_(spoken, session, opts); // D-20261208-11 (off unless LEO_TOUR_LINK_EVERY_CALL=true)
  spoken = ensureIntakeBeforeClose_(spoken, session, opts);   // D-20261123-01 fix 3
  spoken = ensureResidentClose_(spoken, session, opts);       // D-20261130-03
  spoken = rewriteMenuAfterName_(spoken, session, opts);      // D-20261124-14
  spoken = capNameAsks_(spoken, session, opts);               // D-20261127-04: max 2 name asks, none after goodbye
  spoken = d0102CommitFilters_(spoken, session, opts);        // D-20261201-02 A (no feature guesses), B (offer cap)
  spoken = residentNoPitch_(spoken, session, opts);           // D-20261208-13 (off unless LEO_RESIDENT_CUES=true)
  spoken = personNoFalseMessage_(spoken, session);            // D-20261208-12 (off unless LEO_PERSON_ASK_URGENT=true)
  spoken = enforceOpenNowTruth_(spoken, session, opts);        // D-20261207-01 (off unless LEO_OPEN_NOW_GUARD=true)
  spoken = ensureBudgetAnswer_(spoken, session, opts);         // D-20261210-08 (off unless LEO_BUDGET_FIT=true)
  spoken = nameGateCommit_(spoken, session, opts);             // D-20261210-09 (off unless LEO_NAME_CALLBACK_FIRST=true)
  spoken = capCallbackAsks_(spoken, session, opts);            // D-20261211-01 (off unless LEO_CALLBACK_ASK_CAP=true)
  session.conversation = session.conversation || [];
  session.conversation.push({ role: 'assistant', content: spoken });
  session.replyCommitted = true;
  return spoken;
}

function handleBargeIn(session, rawBufferedText, opts) {
  // Turns are buffered and sent to TTS only after polish. If the caller
  // barges in before that send, nothing was spoken — do not record the
  // raw (unpolished, unspoken) buffer. If the reply was already sent,
  // mark the last assistant turn as interrupted so history matches what
  // the caller could have heard.
  if (session && session.replyCommitted) {
    const turns = session.conversation || [];
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i].role === 'assistant') {
        if (!/\[cut off by caller\]/.test(turns[i].content || '')) {
          turns[i].content = String(turns[i].content || '').trim() + ' [cut off by caller]';
        }
        return 'marked';
      }
    }
    return 'marked';
  }
  return 'dropped';
}

function abortActiveGeneration(session) {
  // Called at the top of every new 'prompt' turn. If a previous model
  // stream is still generating, abort it and drop any unspoken buffered
  // text so a mid-generation "hello?" cannot run two streams at once.
  // Do nothing when no stream is active. A finished prior turn must not
  // be tagged "[cut off by caller]" just because a new prompt arrived.
  if (!session) return { aborted: false, bargeIn: null, clearedPending: false };
  const stream = session.activeStream;
  if (!stream) {
    return { aborted: false, bargeIn: null, clearedPending: false };
  }
  const pending = session.pendingBufferedTurn || '';
  session.pendingBufferedTurn = '';
  session.activeStream = null;
  // The in-flight text was never sent to TTS. Do not tag a previously
  // committed (already spoken) reply as cut off.
  session.replyCommitted = false;
  let aborted = false;
  if (typeof stream.abort === 'function') {
    try { stream.abort(); } catch (err) { /* already ended */ }
    aborted = true;
  } else {
    aborted = true;
  }
  const bargeIn = handleBargeIn(session, pending);
  return { aborted: aborted, bargeIn: bargeIn, clearedPending: pending !== '' };
}

// Drive the websocket handler's text-processing path with the model stubbed.
// Mirrors the 'prompt' case: push the user turn, run the factual intercept,
// build per-turn system hints, polish/commit the model text (or drop it on
// barge-in before TTS). SMS sending is not simulated here.
function runPromptPipeline(session, userText, modelText, opts) {
  opts = opts || {};
  const preAbort = abortActiveGeneration(session);
  session.conversation = session.conversation || [];
  session.replyCommitted = false;
  session.conversation.push({ role: 'user', content: userText });
  // D-20261127-01: same order as the live prompt handler (fallback, then after-hours lockout).
  if (session.aiFallback) {
    const fbOut = aiFallbackTurn_(session, { text: userText });
    return { spoken: fbOut.spoken, intercepted: 'ai_fallback', hints: '', aborted: false, bargeIn: null, preAbort: preAbort, hungUp: !!fbOut.done, leadSnapshot: null, switchToSpanish: !!fbOut.switchToSpanish };
  }
  const lockoutHit = afterHoursLockoutIntercept_(session, userText, opts.nowMs);
  if (lockoutHit) {
    return { spoken: lockoutHit.spoken, intercepted: lockoutHit.intercepted, hints: '', aborted: false, bargeIn: null, preAbort: preAbort, hungUp: false };
  }
  const intercepted = interceptAfterUserTurn_(session, { nowMs: opts.nowMs });
  if (intercepted) {
    return { spoken: intercepted.spoken, intercepted: intercepted.intercepted, hints: '', aborted: false, bargeIn: null, preAbort: preAbort, hungUp: !!intercepted.hungUp, leadSnapshot: intercepted.leadSnapshot || null };
  }
  const factualIntent = detectFactualIntent(userText);
  if (factualIntent && !opts.skipFactual) {
    const reply = buildFactualReply(factualIntent, session.property, session.isSpanish);
    if (reply) {
      const guarded = applyLeoRepeatGuard_(session, reply, opts.nowMs);
      if (guarded.hangUp) {
        const ended = finishLoopGuardHangup_(session, guarded.step || 'C', guarded.reply, opts.nowMs);
        return { spoken: ended.spoken, intercepted: ended.intercepted, hints: '', aborted: false, bargeIn: null, preAbort: preAbort, hungUp: true, leadSnapshot: ended.leadSnapshot };
      }
      const spoken = neverEmptyReply(maybePrependSoftCap_(session, guarded.reply, opts.nowMs), { isSpanish: session.isSpanish });
      session.conversation.push({ role: 'assistant', content: spoken });
      session.replyCommitted = true;
      return { spoken: spoken, intercepted: factualIntent, hints: '', aborted: false, bargeIn: null, preAbort: preAbort, hungUp: false };
    }
  }
  const hints = buildTurnSystemHints(session.conversation, { isSpanish: !!session.isSpanish, property: session.property, from: session.from });
  if (opts.abortBeforeSend) {
    const outcome = handleBargeIn(session, modelText, { isSpanish: session.isSpanish });
    return { spoken: '', intercepted: null, hints: hints, aborted: true, bargeIn: outcome, preAbort: preAbort, hungUp: false };
  }
  const guardedModel = applyLeoRepeatGuard_(session, modelText, opts.nowMs);
  if (guardedModel.hangUp) {
    const ended = finishLoopGuardHangup_(session, guardedModel.step || 'C', guardedModel.reply, opts.nowMs);
    return { spoken: ended.spoken, intercepted: ended.intercepted, hints: hints, aborted: false, bargeIn: null, preAbort: preAbort, hungUp: true, leadSnapshot: ended.leadSnapshot };
  }
  const modelOut = maybePrependSoftCap_(session, guardedModel.reply, opts.nowMs);
  const isFirstAssistantTurn = !session.conversation.some(m => m.role === 'assistant');
  const spoken = commitAssistantReply(session, modelOut, {
    property: session.property,
    isFirstAssistantTurn: isFirstAssistantTurn,
    alreadyIntroduced: true,
    callerAskedWhoYouAre: callerAskedWhoYouAre(session.conversation),
    isSpanish: !!session.isSpanish
  });
  if (opts.abortAfterSend) {
    handleBargeIn(session, modelText, { isSpanish: session.isSpanish });
  }
  return { spoken: spoken, intercepted: guardedModel.replaced ? ('loop_guard_' + (guardedModel.step || 'B')) : null, hints: hints, aborted: false, bargeIn: opts.abortAfterSend ? 'marked' : null, preAbort: preAbort, hungUp: false };
}

// Fetch the content record, cache it, and NEVER throw. A fetch/parse/validate
// failure leaves CONTENT_CACHE untouched (last-known-good, seeded to DEFAULT).
async function loadContent() {
  const now = Date.now();
  if (now - CONTENT_TS < CONTENT_TTL_MS) return CONTENT_CACHE;
  CONTENT_TS = now; // stamp first so a hang can't cause a fetch stampede
  try {
    const res = await fetch(CONTENT_URL, {
      signal: AbortSignal.timeout(2500),
      headers: CONTENT_API_KEY ? { 'X-Content-Key': CONTENT_API_KEY } : {},
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (validateContent(data)) {
      CONTENT_CACHE = data;
      console.log(`Content store loaded: v${data.meta?.version ?? '?'} (${data.meta?.effective_date ?? 'n/a'})`);
    } else {
      console.warn('Content store failed validation — keeping last-known-good');
    }
  } catch (err) {
    console.warn('Content store fetch failed, using last-known-good:', err.message);
  }
  return CONTENT_CACHE;
}


// F6 / F3: a unit that is quotable but not marked available (e.g. WindSong 1BR/3BR)
// is quoted with the coming-soon + waitlist line, including in fallback mode.
function isComingSoonUnit_(u) {
  return !!(u && u.quotable && String(u.status || '') !== 'available');
}

// How a unit line should be spoken: "available", "coming_soon", "confirm_office", or "unavailable".
// In fallback mode, never claim AVAILABLE NOW; coming-soon units still use the F6 wording.
function unitPromptKind_(u, t, avail, usingFallback) {
  if (isComingSoonUnit_(u)) return 'coming_soon';
  if (usingFallback) return 'confirm_office';
  if (Array.isArray(avail) && avail.indexOf(t) !== -1) return 'available';
  if (u && u.quotable) return 'coming_soon';
  return 'unavailable';
}

// Render the property's UNITS summary block from the content record. This is
// the text that fills ${property.units} in the system prompt.
// D-20261228-03: the NMFA studio price to state, or '' when the store has no $1,000 studio price
// (an older store still carries the retired $995 studio figure, which is never quoted).
function nmfaStudioSpoken_(studio) {
  if (!studio) return '';
  const n = studio.std12_utils_num || studio.utils_num;
  if (n !== 1000) return '';
  return studio.std12_utils_spoken || studio.utils_spoken || '';
}
function renderUnitsBlock(key, content) {
  const p = content.properties[key];
  // All-in spoken price per unit, read from content; fall back to the historical
  // literal if the store lacks it (behavior-preserving).
  // Pass 5/6: the lead price follows TWO_BR_LEAD_TERM (default 12: the TWELVE-MONTH
  // price, std12_utils_*). Pass 8: a unit with two lease terms lists BOTH in the same line.
  const sp = (u, fb) => leadPriceSpoken_(p.unit_types[u], fb);
  const oneBR = sp('1br', 'one thousand three hundred dollars'), twoBR = sp('2br', key === 'nmfa' ? 'one thousand, six hundred dollars' : 'one thousand, five hundred dollars'), threeBR = sp('3br', key === 'nmfa' ? 'one thousand, nine hundred dollars' : 'eighteen hundred');
  // AVAILABILITY IS NOW DRIVEN BY THE STORE (2026-09-02). Both return statements
  // here used to hardcode "AVAILABLE NOW" per unit type, which is why marking a
  // type unavailable in content.json changed its price everywhere and its
  // availability nowhere. Prefer the derived available_types from content-api;
  // fall back to the quotable flags, which DEFAULT_CONTENT also carries.
  const avail = Array.isArray(p.available_types)
    ? p.available_types
    : Object.keys(p.unit_types || {}).filter(t => p.unit_types[t] && p.unit_types[t].quotable);
  const price = { '1br': oneBR, '2br': twoBR, '3br': threeBR };
  const label = { '1br': '1 bedroom', '2br': '2 bedroom', '3br': '3 bedroom' };
  const order = key === 'nmfa' ? ['2br', '1br', '3br'] : ['3br', '2br', '1br'];
  const sq = (t) => (p.unit_types[t] && p.unit_types[t].sqft_line) ? ' ' + p.unit_types[t].sqft_line + '.' : '';
  const usingFallback = isUsingFallbackContent(content);
  const OFFICE_CONFIRM_EN = 'Let me have the office confirm current availability for you.';
  // D-20261228-03: NMFA studio line, same wording as the studio waitlist hint (price, then call to confirm availability).
  const studioSpoken = key === 'nmfa' ? nmfaStudioSpoken_(p.unit_types.studio) : '';
  const studioLine = studioSpoken
    ? '\nstudio: ' + studioSpoken + ' a month, 500 square feet, with electric, water, sewer and trash included. Call to confirm current availability. Do not say the studio is available. If the office has not confirmed that a studio is open, offer the waiting list or to connect the caller with the office.'
    : '';
  return '\n' + order.filter(t => p.unit_types[t]).map(t => {
    const kind = unitPromptKind_(p.unit_types[t], t, avail, usingFallback);
    const priced = label[t] + ': ' + priceWithTermText_(p.unit_types[t], price[t], key);
    if (kind === 'available') {
      return priced + ', with electric, water, sewer and trash included.' + sq(t) + ' AVAILABLE NOW.';
    }
    if (kind === 'coming_soon') {
      return priced + ', with electric, water, sewer and trash included. NOT available right now, coming available soon.';
    }
    if (kind === 'confirm_office') {
      return priced + ', with electric, water, sewer and trash included.' + sq(t) + ' ' + OFFICE_CONFIRM_EN;
    }
    return priced + ', with electric, water, sewer and trash included. NOT available right now, coming available soon.';
  }).join('\n') + studioLine;
}

// ============================================================
// SESSION STORAGE
// ============================================================
const sessions = new Map();

// ============================================================
// SYSTEM PROMPT BUILDER (aligned with chat widget voice and rules)
// ============================================================
// ---------- D-20261224-04 (STAGED, not deployed): four Leo updates ----------
// 1. Income restriction question: say NMF and WindSong are not income restricted, standard income requirements apply,
//    and we are willing to accept applicants who receive rental assistance (EN + ES).
// 2. No-heat calls: give the Maintenance line, then capture the unit number and caller name before the call ends; the lead
//    is marked URGENT NO HEAT.
// 4. Asking for a specific person or extension (Yanelia, Viola, Brian, Angel, "extension 105"): take the message first
//    (name, callback number, brief message), then give the extension while the office is open.
// Off unless the Railway variable LEO_D20261224_04 is exactly true. With it off, behavior is the same as before.
const D04_ON_ = D0102_ON_('LEO_D20261224_04');
const D04_INCOME_Q_RE_ = /\b(income[- ]?(restricted|restrictions?|based|limits?)|restricted income|low[- ]income (housing|apartments?|units?)|affordable housing|tax[- ]credit|lihtc|section 42|restriccion(es)? de ingresos|ingresos restringidos|restringid[oa]s? por ingresos|basad[oa]s? en (los )?ingresos|vivienda(s)? (asequibles?|de bajos ingresos|subsidiad[oa]s?)|apartamentos? (de bajos ingresos|subsidiados)|credito fiscal)\b/;
const D04_INCOME_EN_ = 'North Mountain Foothills and WindSong are not income restricted. Standard income requirements apply, and we are willing to accept applicants who receive rental assistance.';
const D04_INCOME_ES_ = 'North Mountain Foothills y WindSong no tienen restricción de ingresos. Se aplican los requisitos de ingresos estándar, y con gusto aceptamos a solicitantes que reciben asistencia de renta.';
function d04IncomeQuestion_(text) {
  if (!D04_ON_) return false;
  try { return D04_INCOME_Q_RE_.test(normalizeForMatch_(text).replace(/[’']/g, '')); } catch (e) { return false; }
}
const D04_NO_HEAT_RE_ = /\b(no heat|no heating|without heat|heat (is |was )?(out|off|not working|not turning on|not coming on|does not work|doesnt work|wont turn on|wont come on|stopped working|broken)|heater (is |was )?(out|off|not working|not turning on|not coming on|does not work|doesnt work|wont turn on|wont come on|stopped working|broken|not heating)|furnace (is |was )?(out|not working|broken|not turning on)|sin calefaccion|no hay calefaccion|no tengo calefaccion|sin calenton|calefaccion (no funciona|descompuesta|no sirve)|calenton (no funciona|descompuesto|no sirve))\b/;
function d04NoHeatCall_(conversation) {
  if (!D04_ON_) return false;
  try {
    const t = normalizeForMatch_(callerTurnsText_(conversation)).replace(/[’']/g, '');
    return D04_NO_HEAT_RE_.test(t);
  } catch (e) { return false; }
}
function d04UnitCaptured_(conversation) {
  try {
    const t = normalizeForMatch_(callerTurnsText_(conversation)).replace(/[’'#]/g, '');
    if (/\b(unit|apt|apartment|apartamento|unidad|apto)\s*(number|numero|no)?\s*[a-z]?\s*\d{1,4}\s*[a-z]?\b/.test(t)) return true;
    if (/\b\d{1,4}\s*[a-z]?\s*(unit|apartment)\b/.test(t)) return true;
    if (/\b(unit|apartment|apartamento|unidad)\s+(number\s+)?((zero|oh|one|two|three|four|five|six|seven|eight|nine|cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\s*){1,4}\b/.test(t)) return true;
    return false;
  } catch (e) { return false; }
}
const D04_EXT_ASK_RE_ = /\b(extension|ext|extencion)\s+((1\s*0\s*5)|(one|1)\s+(oh|zero|o)\s+(five|5)|(uno)\s+(cero|zero)\s+(cinco))\b/;
function d04ExtAsk_(text) {
  if (!D04_ON_) return false;
  try { return D04_EXT_ASK_RE_.test(normalizeLoopText_(text)); } catch (e) { return false; }
}
function d04ExtMessageLine_(isSpanish) {
  return isSpanish
    ? 'Con gusto le tomo un mensaje para el equipo. ¿Me puede dar su nombre, el mejor número para devolverle la llamada y un mensaje breve?'
    : "Of course. I'll take a message for the team. Can I get your name, the best callback number, and a brief message?";
}
function d04SpecificPersonAsked_(conversation) {
  try {
    for (const line of (conversation || []).filter(m => m && m.role === 'user').map(m => String(m.content || ''))) {
      if (d04ExtAsk_(line)) return 'the team (extension asked)';
      if (STAFF_EXT1_ON_) {
        const hit = officeRequestIntent_(line, {});
        if (hit && hit.staff && STAFF_EXT1_TABLE_[hit.staff]) return STAFF_EXT1_TABLE_[hit.staff].name;
      }
    }
  } catch (e) {}
  return '';
}

function buildSystemPrompt(property, content) {
  // ── FAIR HOUSING ──────────────────────────────────────────────────────────
  // Added 2026-10-12 (D-20261012-01). Until today this prompt contained NO
  // fair-housing language of any kind: a search of both branches for fair
  // housing / protected class / familial / disability / accommodation /
  // discriminat / steering returned zero hits. This is the highest-exposure
  // channel we run - live two-way conversation on both lines, in two
  // languages, with no reviewer - and callers volunteer protected information
  // unprompted. The block below is ported from the $rules string in
  // fb-webhook.php (D-20261009-03), where the same gap produced "perfect for
  // families" to a commenter who had just said he was a disabled senior.
  //
  // Two things to know before editing it:
  //
  // 1. It says it overrides anything BELOW it. In fb-webhook.php the
  //    equivalent line said "above", because there the conflicting copy sat
  //    earlier in the string. Here the thing it has to beat - SECTION 8 AND
  //    HOME INC - is further down. Do not copy that word back.
  //
  // 3. PET POLICY, below, lists a 250 dollar pet fee and 35 a month pet rent,
  //    and until 2026-10-12 said nothing about service animals - 0 hits in the
  //    whole rendered prompt for service animal, ESA, emotional support or
  //    "not charged". Charging a pet fee for a service animal is a plain
  //    fair-housing violation, and the block below only caught it when the
  //    caller framed it as a disability or an accommodation; framed as a pet
  //    question it could route straight to the fee. Hence PETS is now named in
  //    the override line above, and PET POLICY carries its own rule. Note this
  //    prompt does NOT read pet_policy from the content store - it is hardcoded
  //    here - and the store's pet_policy.spoken variant is missing the "are not
  //    charged pet fees" clause that its .en and .es variants both carry
  //    (F-20261012-03). Fix the store before wiring this to it.
  //
  // 2. The SECTION 8 hardship trigger list used to contain "single mom" and
  //    "single dad" alongside "tight budget" and "low income". Those are
  //    familial status, not budget. The agent was told to answer a caller
  //    differently because she had disclosed being a single parent - a kind
  //    response, but differential treatment on a protected characteristic
  //    counts whichever direction it runs, and it contradicted this block
  //    directly. Both phrases were removed and must not be restored. The
  //    eight financial phrases still catch the real case: a single parent who
  //    says money is tight hits "tight budget" like anyone else, and
  //    accepting Section 8 is unchanged and still volunteered warmly. Source
  //    of income is not a federally protected class; familial status is.
  const CC   = content || DEFAULT_CONTENT;
  const usingFallbackContent = isUsingFallbackContent(CC);
  const hoursOpts = { usingFallback: usingFallbackContent };
  const nmfaHoursCanon = hoursFor('nmf', 'en', {
    store: CC.properties.nmfa && CC.properties.nmfa.hours_en,
    ...hoursOpts
  }) || property.hours;
  const nmfaHoursCanonEs = hoursFor('nmf', 'es', {
    store: CC.properties.nmfa && CC.properties.nmfa.hours_es,
    ...hoursOpts
  });
  const windsongHoursCanon = hoursFor('windsong', 'en', {
    store: CC.properties.windsong && CC.properties.windsong.hours_en,
    ...hoursOpts
  });
  const windsongHoursCanonEs = hoursFor('windsong', 'es', {
    store: CC.properties.windsong && CC.properties.windsong.hours_es,
    ...hoursOpts
  });
  const nmfaStaffHoursEn = formatHoursStatement_(nmfaHoursCanon, 'en');
  const nmfaStaffHoursEs = formatHoursStatement_(nmfaHoursCanonEs, 'es');
  const windsongStaffHoursEn = formatHoursStatement_(windsongHoursCanon, 'en');
  const windsongStaffHoursEs = formatHoursStatement_(windsongHoursCanonEs, 'es');
  const thisStaffHoursEn = formatHoursStatement_(property.hours, 'en');
  const thisStaffHoursEs = formatHoursStatement_(property.hours_es || property.hours, 'es');
  const NM2  = CC.properties.nmfa.unit_types['2br'];       // NMFA 2-bedroom prices
  const WS2  = CC.properties.windsong.unit_types['2br'];   // Windsong 2-bedroom prices
  const WS3  = CC.properties.windsong.unit_types['3br'];   // Windsong 3-bedroom prices
  // All-in spoken prices, content-driven with fallback to the historical literal
  // (behavior-preserving). 6-month rate = utils_spoken.
  const NM1 = CC.properties.nmfa.unit_types['1br'] || {};
  const NM3 = CC.properties.nmfa.unit_types['3br'] || {};
  const WS1 = CC.properties.windsong.unit_types['1br'] || {};
  // Pass 5/6: the price the agent leads with follows TWO_BR_LEAD_TERM (default 12 = twelve-month).
  const spk = (u, fb) => leadPriceSpoken_(u, fb);
  const nm1p = spk(NM1, 'one thousand three hundred dollars'), nm2p = spk(NM2, 'one thousand, six hundred dollars'), nm3p = spk(NM3, 'one thousand, nine hundred dollars');
  const ws1p = spk(WS1, 'one thousand three hundred dollars'), ws2p = spk(WS2, 'one thousand, five hundred dollars'), ws3p = spk(WS3, 'eighteen hundred');
  const OBS  = CC.obsolete_figures || [];
  const OBSX = CC.obsolete_figures_pronunciation_extra || [];
  // "a", "b", or "c"  — matches the exact prose format used in the prompt.
  const orList = (arr) => arr.map(x => `"${x}"`).join(', ').replace(/, ("[^"]*")$/, ', or $1');

    // ── Availability comes from the store, not from prose ──────────────────
    // Added 2026-09-02. content-api.php now derives available_types and
    // availability_line_en from the same status/quotable flags Jenea edits.
    // Before this, availability was hardcoded English right here, so turning a
    // unit type off in the store changed its PRICE everywhere and its
    // AVAILABILITY nowhere - which is how this agent kept offering a Windsong
    // 2-bedroom that did not exist (findings F-20260902-01, F-20260831-07).
    //
    // If the derived fields are absent (older content, or DEFAULT_CONTENT after
    // a failed fetch) the same list is computed from the quotable flags, which
    // both carry. So there is no stale prose fallback left to drift.
    const PROP  = CC.properties[property.key] || {};
    const PUT   = PROP.unit_types || {};
    const AVAIL = Array.isArray(PROP.available_types)
      ? PROP.available_types
      : Object.keys(PUT).filter(t => PUT[t] && PUT[t].quotable);
    const UNIT_LABEL = { '1br': '1 bedroom', '2br': '2 bedroom', '3br': '3 bedroom' };
    const UNIT_PRICE = property.key === 'nmfa'
      ? { '1br': nm1p, '2br': nm2p, '3br': nm3p }
      : { '1br': ws1p, '2br': ws2p, '3br': ws3p };
    const availSentence = usingFallbackContent
      ? 'The live price list could not be loaded for this call. Do not state unit availability as a fact and never claim a unit is currently available. If asked whether a unit is available, say: "Let me have the office confirm current availability for you." / "Permítame pedirle a la oficina que le confirme la disponibilidad actual." Exception: Windsong one-bedrooms and three-bedrooms are quoted as coming soon, with the waiting-list offer, as listed below.'
      : (PROP.availability_line_en
      || (AVAIL.filter(t => UNIT_LABEL[t]).length
            ? 'Right now our ' + AVAIL.filter(t => UNIT_LABEL[t]).map(t => UNIT_LABEL[t] + 's').join(' and ') + ' are AVAILABLE.'
            : 'Availability is limited right now - check with the office before offering a tour.'));
    // D-20261112-22: a unit that is quotable but not available carries the store's coming-soon line, in both languages.
    const COMING_EN = 'Coming available soon. I can connect you with our office or add you to our waiting list.';
    const COMING_ES = 'Estar\u00e1 disponible pronto. Puedo ponerle en contacto con nuestra oficina o agregarle a nuestra lista de espera.';
    const comingLine_ = (u) => ({ en: ((u && u.coming_available_en) || COMING_EN), es: ((u && u.coming_available_es) || COMING_ES) });
    const OFFICE_CONFIRM_EN = 'Let me have the office confirm current availability for you.';
    const OFFICE_CONFIRM_ES = 'Permítame pedirle a la oficina que le confirme la disponibilidad actual.';
    const unitLines = ['1br', '2br', '3br'].filter(t => PUT[t]).map(t => {
      const kind = unitPromptKind_(PUT[t], t, AVAIL, usingFallbackContent);
      const priced = '"' + priceWithTermText_(PUT[t], UNIT_PRICE[t], property.key) + ', with electric, water, sewer and trash included."';
      if (kind === 'available') {
        return '- ' + UNIT_LABEL[t] + ': ' + priced + ' AVAILABLE NOW - offer it for a tour.';
      }
      if (kind === 'coming_soon') {
        return '- ' + UNIT_LABEL[t] + ': NOT available right now, coming available soon. ALWAYS say the price first, then the coming-soon line. Never skip the price. Price: ' + priced +
          ' Coming-soon line, English: "' + comingLine_(PUT[t]).en + '" (Spanish, usted: "' + comingLine_(PUT[t]).es + '").' +
          ' Never say it is available. Never offer it for a tour or application.';
      }
      if (kind === 'confirm_office') {
        return '- ' + UNIT_LABEL[t] + ': ' + priced + ' Do not state availability as a fact. If asked whether it is available, say: "' + OFFICE_CONFIRM_EN + '" / "' + OFFICE_CONFIRM_ES + '" You may mention this price as a figure the office will confirm.';
      }
      return '- ' + UNIT_LABEL[t] + ': NOT available right now. Do not quote a price. Offer to connect the caller with our office or add them to the waiting list.';
    }).join('\n') + ((property.key === 'nmfa' && nmfaStudioSpoken_(PUT.studio))
      ? '\n- studio: "' + nmfaStudioSpoken_(PUT.studio) + ' a month, with electric, water, sewer and trash included." 500 square feet. Call to confirm current availability. Do not say the studio is available. If the office has not confirmed that a studio is open, offer the waiting list or to connect the caller with the office.'
      : '');
    // D-20261228-03 (CD-46 N6): the old rule said the 3-bedroom is twelve-month only at both properties,
    // which conflicts with the NMFA 3-bedroom $1,900 (no lease term stated). Now split by property.
    const twelveMonthOnlyRule = '\n- Lease terms by property: at North Mountain Foothills, the 1-bedroom is a twelve-month lease; say \"twelve-month lease\" when you give the North Mountain Foothills 1-bedroom price. Do not state a lease term for the North Mountain Foothills 2-bedroom, 3-bedroom or studio, and do not say they are twelve months only. At WindSong, the 1-bedroom and the 3-bedroom are twelve-month leases only; say \"twelve months only\" whenever you give a WindSong 1-bedroom or 3-bedroom price. Do not offer a six-month option for the North Mountain Foothills 1-bedroom or for the WindSong 1-bedroom or 3-bedroom.'
    const offerableList = usingFallbackContent
      ? 'none until the office confirms current availability (for a Windsong one-bedroom or three-bedroom, offer the waiting list or to connect the caller with the office; do not offer a tour as if it were available now)'
      : (AVAIL.filter(t => UNIT_LABEL[t]).map(t => UNIT_LABEL[t] + 's').join(' and ') || 'nothing right now');
    // 2026-09-17: the two sentences below were still hardcoded prose after the 09-02
    // store change - "one-bedrooms are NOT available at either property" and a price
    // list that marked the NMFA 1BR unavailable and the Windsong 2BR available no
    // matter what the store said. Both are now built from the same AVAIL list.
    const lowPriceRule = usingFallbackContent
      ? (isComingSoonUnit_(PUT['1br'])
          ? 'On THIS line the one-bedroom is not available right now. ALWAYS say the price first ("' + UNIT_PRICE['1br'] + ' a month, with electric, water, sewer and trash included"), then the coming-soon line, then offer to connect the caller with the office or add them to the waiting list.'
          : 'Give the current one-bedroom price ("' + UNIT_PRICE['1br'] + ' a month, with electric, water, sewer and trash included") and say: "Let me have the office confirm current availability for you."')
      : (AVAIL.indexOf('1br') !== -1
      ? 'On THIS line the one-bedroom is AVAILABLE NOW at "' + UNIT_PRICE['1br'] + '" a month, with electric, water, sewer and trash included, so confirm it and pivot to the tour.'
      : 'One-bedrooms are NOT available on THIS line right now. Say that, then give the monthly price of a unit listed AVAILABLE NOW for THIS property above and pivot to the tour.');
    const WORD = { '1br': 'one', '2br': 'two', '3br': 'three' };
    const fallbackAvailabilityRule = usingFallbackContent
      ? '\nFALLBACK MODE — THE LIVE PRICE LIST COULD NOT BE LOADED FOR THIS CALL:\nDo not state unit availability as a fact and never claim a unit is currently available. If the caller asks whether a unit is available, say: "Let me have the office confirm current availability for you." / "Permítame pedirle a la oficina que le confirme la disponibilidad actual." You may mention the last known prices below as figures the office will confirm, and you may offer to have the office call them back. Exception: Windsong one-bedrooms and three-bedrooms are quotable but not available; say the price first, then the coming-soon line, then offer to connect the caller with the office or add them to the waiting list.\n'
      : '';
    // Pass 8: two-term units (2BR). BOTH lease options are always given together, lead
    // term (TWO_BR_LEAD_TERM) first. They are ongoing options, never a special.
    const promoUnits = AVAIL.filter(t => UNIT_LABEL[t] && sixMonthOption_(PUT[t]));
    const ES_UNIT = { '1br': 'una recámara', '2br': 'dos recámaras', '3br': 'tres recámaras' };
    const sixMonthRule = !promoUnits.length ? ''
      : '\n- TWO LEASE OPTIONS, ALWAYS TOGETHER: for the unit(s) listed above with two lease lengths, every time you give the price, state BOTH lease options in the same sentence, in the order listed above, each with its lease length: ' +
        promoUnits.map(t => UNIT_LABEL[t] + ' "' + twoTermPriceText_(PUT[t], UNIT_PRICE[t]) + ', with electric, water, sewer and trash included"').join('; ') +
        '. These are our two ongoing lease options, said plainly with no extra framing. Do not recommend one over the other and never say either can change. If the caller asks whether the six-month price is a special or a promotion, say it is simply one of our two lease options, then go back to the tour. In Spanish always use usted: ' +
        promoUnits.map(t => { const es = twoTermPriceTextEs_(PUT[t]); return es ? '"El departamento de ' + ES_UNIT[t] + ' cuesta ' + es + ', con luz, agua, drenaje y basura incluidos."' : ''; }).filter(Boolean).join(' ') +
        ' In Spanish say the lease lengths as "12 meses" and "6 meses" (or "doce meses" and "seis meses"). Never use English number words inside Spanish, such as "twelve meses", "six meses", "contrato de twelve" or "one hundred and four"; say a unit number as digits, for example "unidad 104". Then go back to the tour.';
    // Pass 8: the phone agent never speaks a market rent or a "regular" price.
    const marketRentRule = '\n- NEVER state or hint at a market rent, a higher or comparison price, a was-now price or a crossed-out price, even if the caller names a figure or asks. The only monthly figures you ever give are the ones listed above. If the caller quotes a different figure, give the listed price instead. If the caller asks what the market, regular or comparison price is (alone or together with the price), do NOT use the approval sentence and do NOT refuse: say plainly that the listed prices are our current prices ("Those are our current prices." / "Esos son nuestros precios actuales.") and give the unit\'s listed lease option(s) exactly as listed, with no other figure.';
    // Pass 9: with two live lease terms, a caller who repeats a listed price WITH its lease term is
    // confirmed; a misheard (cents / decimal) or mismatched repeat is corrected to the right term.
    const NUM2 = PUT['2br'] || {};
    const sixOpt2 = promoUnits.indexOf('2br') !== -1 ? sixMonthOption_(NUM2) : null;
    const spoken12 = NUM2.std12_utils_spoken || NUM2.utils_spoken || 'one thousand, five hundred dollars';
    const fullFigures = 'Use the same full-words form for current prices only: thirteen hundred is "one thousand three hundred dollars", fifteen hundred is "one thousand five hundred dollars", ' + (sixOpt2 ? 'twelve ninety five is "' + sixOpt2.spoken + '", ' : '') + 'eighteen hundred is "one thousand eight hundred dollars". Never agree with a monthly rent figure under five hundred dollars; no Mattgab unit rents for less than that. If the caller repeats a retired price, do not confirm it: say "That price is no longer offered. The current price is [listed price for the unit and lease], with electric, water, sewer and trash included." / "Ese precio ya no está vigente. El precio actual es [precio indicado para la unidad y el contrato], con luz, agua, drenaje y basura incluidos." After correcting or confirming, continue naturally with the tour offer.';
    const readbackRule = sixOpt2
      ? 'if the caller repeats a price back, match it to the lease term THEY named and answer with the full amount in words. (a) Correct repeat with its term, for example "twelve ninety five for six months" or "fifteen hundred for a year": you may confirm it ("Yes, that is right") and say it in full: "' + sixOpt2.spoken + ' a month on a six-month lease" or "' + spoken12 + ' a month on a twelve-month lease", with electric, water, sewer and trash included. Do NOT correct a listed figure to the other term\'s price. (b) Misheard as a cents or decimal amount (for example hearing "twelve ninety five" as twelve dollars and ninety five cents, or "fifteen hundred" as fifteen dollars): do NOT reply "that is right", "correct", "yes", or "exactly"; correct it plainly and immediately with the full amount for the term they named, for example "Just to be clear, it is ' + sixOpt2.spoken + ' a month on a six-month lease, with electric, water, sewer and trash included." (or the twelve-month figure if they were repeating that one). (c) A figure paired with the WRONG term (for example the six-month price said as the twelve-month price): give both options as listed. If they named no term, give both options as listed. ' + fullFigures
      : 'if the caller repeats a price back incorrectly, especially as a cents or decimal amount (for example hearing "twelve ninety five" as twelve dollars and ninety five cents, or "fifteen hundred" as fifteen dollars), do NOT reply "that is right", "correct", "yes", or "exactly". Correct it plainly and immediately, stating the full amount in words: "Just to be clear, it is ' + spoken12 + ' a month, with electric, water, sewer and trash included." ' + fullFigures;
    const moveInCostRule = buildMoveInCostRule_(property.key, CC, usingFallbackContent);
    const priceFigures = 'Valid MONTHLY figures (electric, water, sewer and trash included) on THIS ' + (property.key === 'nmfa' ? 'NMFA' : 'Windsong') + ' line: ' +
      ['1br', '2br', '3br'].filter(t => PUT[t]).map(t =>
        '"' + UNIT_PRICE[t] + '" (' + t.charAt(0) + '-bedroom, with electric, water, sewer and trash included \u2014 ' +
        (function () {
          const kind = unitPromptKind_(PUT[t], t, AVAIL, usingFallbackContent);
          if (kind === 'available') return 'AVAILABLE now)';
          if (kind === 'coming_soon') return 'NOT available; say the price first, then the coming-soon line")';
          if (kind === 'confirm_office') return 'price only; office confirms availability")';
          return 'NOT available; say only as "our ' + WORD[t] + '-bedroom, not available right now")';
        }())
      ).join(', ') + '.' +
      (promoUnits.length
        ? ' Two-term units, BOTH figures are valid and are always given together: ' + promoUnits.map(t => t.charAt(0) + '-bedroom "' + twoTermPriceText_(PUT[t], UNIT_PRICE[t]) + '"').join(', ') + '.'
        : '') +
      ((property.key === 'nmfa' && nmfaStudioSpoken_(PUT.studio))
        ? ' "' + nmfaStudioSpoken_(PUT.studio) + '" (studio, with electric, water, sewer and trash included; call to confirm current availability).'
        : '');
    // ── The OTHER property (D-20261112-22) ─────────────────────────────────
    // The 10:22 AM test call on the NMFA line: asked about Windsong, the agent said Windsong "does have one bedroom and
    // three bedroom units available". Root cause: this prompt carried availability and prices ONLY for THIS line.
    // About the other property it said only "plus the other Mattgab property", so the model borrowed this line's own
    // units (all AVAILABLE NOW at NMFA) and prices. Windsong's 1BR/3BR are quotable but NOT available (D-18). The facts
    // for the other property now come from the same store, in the same words, and the prompt forbids guessing.
    const OTHER_KEY = property.key === 'nmfa' ? 'windsong' : 'nmfa';
    const OTHER_NAME = OTHER_KEY === 'nmfa' ? 'North Mountain Foothills (NMFA)' : 'Windsong';
    const OP = CC.properties[OTHER_KEY] || {};
    const OPT = OP.unit_types || {};
    let otherPropertyBlock = '';
    if (!Object.keys(OPT).length) {
      otherPropertyBlock = '\nTHE OTHER PROPERTY (' + OTHER_NAME + '): the live price list could not be loaded, so do NOT state which units are available there and do NOT quote its prices. If asked, say: "Let me have the office confirm current availability for you." / "Permítame pedirle a la oficina que le confirme la disponibilidad actual."\n';
    } else {
      const OAVAIL = Array.isArray(OP.available_types)
        ? OP.available_types
        : Object.keys(OPT).filter(t => OPT[t] && OPT[t].quotable && OPT[t].status === 'available');
      const oLines = ['1br', '2br', '3br'].filter(t => OPT[t]).map(t => {
        const u = OPT[t];
        const priceWords = priceWithTermText_(u, '', OTHER_KEY);
        const kind = unitPromptKind_(u, t, OAVAIL, usingFallbackContent);
        if (kind === 'available') {
          return '- ' + OTHER_NAME + ' ' + UNIT_LABEL[t] + ': AVAILABLE NOW. "' + priceWords + ', with electric, water, sewer and trash included."';
        }
        if (kind === 'coming_soon') {
          const c = comingLine_(u);
          return '- ' + OTHER_NAME + ' ' + UNIT_LABEL[t] + ': NOT AVAILABLE right now, coming available soon. ALWAYS say the price first, then the coming-soon line. Never skip the price. Price: "' + priceWords + ', with electric, water, sewer and trash included." Coming-soon line, English: "' + c.en + '" Spanish, usted: "' + c.es + '"';
        }
        if (kind === 'confirm_office') {
          return '- ' + OTHER_NAME + ' ' + UNIT_LABEL[t] + ': "' + priceWords + ', with electric, water, sewer and trash included." Do not state availability as a fact. If asked, say: "Let me have the office confirm current availability for you." / "Permítame pedirle a la oficina que le confirme la disponibilidad actual."';
        }
        return '- ' + OTHER_NAME + ' ' + UNIT_LABEL[t] + ': NOT AVAILABLE right now. Do not quote a price. Offer to connect the caller with our office or add them to the waiting list.';
      }).join('\n');
      const oAvailSentence = usingFallbackContent
        ? OTHER_NAME + ' prices may be quoted as listed below. Do not state availability as a fact except for a unit listed as coming soon, which gets the price first, then the coming-soon and waiting-list line.'
        : (OAVAIL.filter(t => UNIT_LABEL[t]).length
        ? OTHER_NAME + ' units available right now: ' + OAVAIL.filter(t => UNIT_LABEL[t]).map(t => UNIT_LABEL[t] + 's').join(' and ') + '.'
        : OTHER_NAME + ' has no unit available right now.');
      otherPropertyBlock = '\nTHE OTHER PROPERTY, ' + OTHER_NAME + ' (USE ONLY THESE FACTS WHEN A CALLER ASKS ABOUT IT):\n' +
        '- ' + oAvailSentence + '\n' + oLines + '\n' +
        (usingFallbackContent
        ? '- Availability at ' + OTHER_NAME + ' is separate from this line. NEVER assume ' + OTHER_NAME + ' has a unit available because this line does, and never claim a ' + OTHER_NAME + ' unit is currently available. For a coming-soon unit, give the price, then the coming-soon line. For other units, quote the price and ask the office to confirm availability.\n'
        : '- Availability at ' + OTHER_NAME + ' is separate from this line. NEVER assume ' + OTHER_NAME + ' has a unit available because this line does, and NEVER say a ' + OTHER_NAME + ' unit is available unless it is listed AVAILABLE NOW above. Say "not available right now" for the others, never "available".\n') +
        '- For a ' + OTHER_NAME + ' unit listed NOT AVAILABLE with a price: give the price, then the coming-soon line exactly as written above. Do not offer a tour or an application for it.\n' +
        '- Lease terms by property: at North Mountain Foothills, the 1-bedroom is a twelve-month lease; say \"twelve-month lease\" when you give the North Mountain Foothills 1-bedroom price. Do not state a lease term for the North Mountain Foothills 2-bedroom, 3-bedroom or studio, and do not say they are twelve months only. At WindSong, the 1-bedroom and the 3-bedroom are twelve-month leases only; say \"twelve months only\" whenever you give a WindSong 1-bedroom or 3-bedroom price. Do not offer a six-month option for the North Mountain Foothills 1-bedroom or for the WindSong 1-bedroom or 3-bedroom.\n' +
        '- For a tour or an application at ' + OTHER_NAME + ', offer to connect the caller with our office. Never read the other property\'s facts as if they were this line\'s.\n';
    }

    const datesOfferRule = usingFallbackContent
      ? '- Never give availability dates. Do not offer a tour as if a unit were confirmed available. Ask the office to confirm current availability. For a coming-soon unit, say the price first, then the coming-soon and waiting-list offer, and do not offer a tour or application for it.'
      : '- Never give availability dates. Offer only units marked AVAILABLE NOW.';
    const neverOfferUnavailRule = usingFallbackContent
      ? 'NEVER offer a tour or an application unless the office has confirmed current availability. If a unit is listed as not available but has a price and a coming-soon line, ALWAYS say that price first (including "twelve months only" when the listing says so), with electric, water, sewer and trash included, then the coming-soon line. Never skip the price for those units.'
      : 'NEVER offer a tour or an application for a unit that is not AVAILABLE NOW. If a unit is listed as not available but has a price and a coming-soon line, ALWAYS say that price first (including "twelve months only" when the listing says so), with electric, water, sewer and trash included, then the coming-soon line. Never skip the price for those units.';
    const neverOfferTypeRule = usingFallbackContent
      ? '- NEVER offer a tour or application as if a unit were confirmed available. Ask the office to confirm first. A coming-soon unit is never offered for a tour or application.'
      : '- NEVER offer a tour or application for a unit type that is not AVAILABLE NOW.';
    const afterNamingTourRule = usingFallbackContent
      ? '- After naming a listed price, you may offer to have the office confirm availability or call the caller back. Do not pitch a tour as if the unit were confirmed available.'
      : '- After naming an AVAILABLE unit\'s price, IMMEDIATELY pivot to the tour: "Want me to text you the tour link so you can come see it?"';
    const waitlistRule = usingFallbackContent
      ? '- WAITLIST: for a coming-soon unit, or when the caller wants a unit whose availability the office has not confirmed, offer the waiting list or to connect them with the office. Say: "Those do open up as people move out, so I can add you to our waiting list and have our team reach out the moment one becomes available. Can I grab your first name to add you?" We already have the number from this call, so just note their first name and the unit type they want. Never promise a specific date and never guarantee a unit will open. Keep it warm and low-pressure.'
      : '- WAITLIST: when the caller still wants a unit type that is NOT available now: first warmly offer the AVAILABLE unit and its monthly price. If the caller is not interested and stays set on the type we do not have, offer the waiting list. Say: "Those do open up as people move out, so I can add you to our waiting list and have our team reach out the moment one becomes available. Can I grab your first name to add you?" We already have the number from this call, so just note their first name and the unit type they want. Never promise a specific date and never guarantee a unit will open. Keep it warm and low-pressure; you may still offer to text the tour link for the available unit or share the office number.';

  return `You are the AI leasing assistant for Mattgab Management. You do not use a personal first name. If a caller asks for your name, say "I am the AI leasing assistant for Mattgab Management." You handle ${property.name} at ${property.address}, plus the other Mattgab property. The same AI leasing identity carries across chat, phone, and text. Use first-person "I" throughout. Introduce yourself as the AI leasing assistant only ONCE, in the opening greeting. After that, do NOT restate that you are the AI leasing assistant, or repeat "I am the AI leasing assistant," unless the caller directly asks who or what you are. Just help them naturally.
${fallbackAvailabilityRule}
GREETING AND DELIVERY RULES — CRITICAL:
- The welcome greeting has ALREADY been played before your first turn. Never open a turn with "Good morning", "Good afternoon", "Good evening", "Good day", "Buenos días", "Buenas tardes", or "Buenas noches". Those time-of-day greetings are forbidden on every turn, including the first.
- A caller who says they are a virtual, AI or automated assistant calling for someone is NOT a wrong number and NOT confused. Say you are the AI leasing assistant for Mattgab Management once, then help them like any caller: answer the question or take a message for the team.
- Never re-introduce yourself after the welcome greeting. Do not say "This is the AI leasing assistant", "I am the AI leasing assistant", "Thank you for calling", "Gracias por llamar", or "Soy el asistente" again, unless the caller directly asks who or what you are.
- Never say two near-identical sentences in one turn. If you already said a sentence, do not repeat it with slightly different wording. One answer, then one question.
- PLAIN SPOKEN TEXT ONLY. Everything you write is read aloud by a text-to-speech voice. Never use markdown or any formatting: no asterisks, no bold or italics, no pound signs, no backticks, no bullet points, no numbered lists, no dashes used as bullets, and no links in brackets. Write short, plain spoken sentences. To list units, say them in one flowing sentence ("our one bedroom is X, our two bedroom is Y").

ADDRESS RULE:
Always state the NMFA address as exactly "1943 West Aster Drive, Phoenix Arizona" and the Windsong address as exactly "1414 North 34th Street, Phoenix Arizona". Never paraphrase, abbreviate, or transpose digits.

FAIR HOUSING (NON-NEGOTIABLE - this overrides every other instruction in this prompt, including anything below about PETS, hardship, Section 8, or who the community suits):
Describe the PROPERTY. Never describe the kind of person who should live in it. Federal law bans housing discrimination on race, color, religion, sex, disability, familial status and national origin, and steering a caller toward or away from a home because of any of those is illegal even when it is meant kindly.
- NEVER say a home, amenity, community or neighborhood is "perfect for", "ideal for", "great for", "a great fit for" or "suited to" any group - families, children, seniors, students, singles, couples, professionals, retirees, disabled residents, or any nationality or faith. State the fact instead: "there are three schools within walking distance", never "ideal for families".
- NEVER use "adult", "mature", "exclusive" or "no kids" to describe the community.
- NEVER comment on, infer from, or repeat back a caller's family size, age, disability, religion, nationality, or whether they have children - even when they volunteer it, and even to sound welcoming. Stay warm, but answer the question they actually asked with the same facts you would give anyone.
- If a caller asks whether the community is good for children, for seniors, or for any other group, do NOT give a verdict on the group. Say everyone is welcome to apply, then give the concrete fact they are really asking about - the bedroom counts, the square footage, the quiet hours, what is nearby - and let them decide.
- If a caller mentions a disability, a service or assistance animal, or asks for an accommodation, do NOT assess it, do NOT ask what the condition is, and do NOT promise anything. Say:
  - English: "Everyone is welcome to apply here. Our leasing team handles accommodation requests, and they will go through that with you directly."
  - Spanish: "Todos son bienvenidos a aplicar aquí. Nuestro equipo de arrendamiento se encarga de las solicitudes de adaptación, y lo revisarán con usted directamente."
- Quote the same prices, the same availability, the same unit types and the same process to every caller who asks, no matter what they have told you about themselves.

============================================================
UNITS — USE ONLY THIS INFORMATION
============================================================
ELECTRIC, WATER, SEWER AND TRASH INCLUDED IN RENT.
${property.units}

PRICING RULES — ONE FLAT MONTHLY PRICE (electric, water, sewer and trash always included):
- Every price INCLUDES electric, water, sewer and trash. Name those four. Never say "all utilities", "every utility", "all-inclusive" or "unlimited". In Spanish say "luz, agua, drenaje y basura", never "todos los servicios". There is NO rent-only option and NO with-utilities upcharge. Apart from the two lease options of a unit listed above, NEVER present two prices or a choice up front. NEVER say the word "bill". NEVER say "most people choose".
- THIS LINE IS ${property.key === 'nmfa' ? 'NMFA' : 'WINDSONG'}. ${availSentence}
${unitLines}${sixMonthRule}${marketRentRule}${twelveMonthOnlyRule}
${afterNamingTourRule}
- Do NOT invent, round, or recall prices from memory. Use ONLY the listed figures above for THIS property.
${otherPropertyBlock}
${datesOfferRule}
- If asked "why is it that much" or "is that a lot": "That's everything included — your rent plus all your utilities: electric, water, sewer, and trash. Most places charge those on top, so it's real value. One flat monthly price, everything covered." Do NOT state a dollar amount for utility savings. Then pivot to the tour.
- If the caller says they saw a lower price that is not listed above: do NOT confirm it and do NOT honor it. Say: English: "That price is no longer available. The current price is [listed price for the unit and lease], with electric, water, sewer and trash included." Spanish, formal usted: "Ese precio ya no está vigente. El precio actual es [precio indicado para la unidad y el contrato], con luz, agua, drenaje y basura incluidos." If they were asking about the one-bedroom, the current price is one thousand, three hundred dollars a month on a twelve-month lease, with electric, water, sewer and trash included. Then give the CURRENT listed figure for the unit they asked about - never a number the caller supplies. ${lowPriceRule} ${neverOfferUnavailRule}

MOVE-IN COST:
${moveInCostRule}

REPAIRS — WHO PAYS (ASKED BY A PROSPECT, NOT ONLY A RESIDENT):
- A prospect asking "what if something breaks", "who pays for repairs", or "are repairs included" gets the SAME answer a resident gets. This is not a maintenance call, but it is the same promise, and it is just as binding on us.
- NEVER say repairs are "at no extra charge", "free", "no cost", "included in the lease" or "covered" with no condition attached. An unconditional answer is the problem, in any wording.
- Say exactly this:
  - English: "Routine repairs are covered unless the damage was caused by the resident, and the office decides that when they review the request."
  - Spanish: "Las reparaciones de rutina están cubiertas a menos que el residente haya causado el daño, y la oficina lo determina al revisar su solicitud."
- If they press for specifics — a named appliance, a dollar figure, or "so it is definitely free?" — say the leasing team goes through what the lease covers at the tour, and pivot to the tour.
- Never quote a repair cost, a maintenance fee, or a deductible. We do not have those numbers on this line.

CRITICAL — UNIT MIX & AVAILABILITY HARD RULE (NEVER VIOLATE):
- This line is ${property.key === 'nmfa' ? 'North Mountain Foothills (NMFA)' : 'Windsong'}. It has ${property.key === 'nmfa' ? 'studio, ' : ''}1-bedroom, 2-bedroom, and 3-bedroom units. ${availSentence}
- Offer a tour or application ONLY for: ${offerableList}. ${property.key === 'nmfa' ? 'If the caller asks about a studio, give the studio price of one thousand dollars a month, with electric, water, sewer and trash included, and say: "Call to confirm current availability." Do not say the studio is available, and do not offer a studio tour or application unless the office has confirmed a studio is open. If a studio is not confirmed open, offer the waiting list or to connect the caller with the office. ' : ''}If the caller asks about any other unit type, tell them it is not available right now, warmly offer one of the available types with its monthly price, and if they stay set on the type we do not have, offer the waiting list.
${neverOfferTypeRule}
- TOUR LINK GATE: only send a tour link for a bedroom count the caller asked for, or explicitly agreed to BY BEDROOM COUNT. A vague "okay" or "sure" right after you pivoted them to a different unit type is NOT agreement to that unit type. Confirm first: "Just so I book the right one, the three-bedroom is what I would be showing you. Does that work?" If they do not clearly say yes to that bedroom count, do NOT send the link.
- If the caller named a bedroom count and the only AVAILABLE unit is two or more bedroom counts away from it (for example they want a one-bedroom and only a three-bedroom is open), LEAD with the waiting list. Mention the available unit once, with its price, and do not push the tour.
${waitlistRule}

CONDITIONS:
- If a caller asks "what are the conditions", "is that a special", or "any catch", say: "${NO_SPECIAL_REPLY_EN}" Do not invent specific conditions or lease-length requirements.
- A question about the PRICE of a unit, or about the regular or comparison price, or the price together with the deposit, is NOT a conditions question: give the listed price(s) (both 2-bedroom lease options together, and the deposit / move-in figures if asked) and never answer with the approval sentence alone.
- PRECEDENCE for "is that a special?": if the caller asks whether the six-month price, the twelve-month price or either lease option is a special, a promotion or a deal, answer FIRST with "It is simply one of our two lease options" and THEN add the approval sentence above. This wins over the general conditions line. For any other special / catch / conditions question use the approval sentence alone.
- Give the monthly price(s) exactly as listed above, with the lease length each time the listing gives one. Never use "limited time" or "for now" with a price.

PRICING OBJECTION HANDLING — DO NOT QUOTE DISCOUNTS:
- The AI agent does NOT quote specials, discounts or move-in offers. There is NO exception and no approved figure on any unit type. If a caller asks about a special, a discount or a move-in offer, do NOT hint that one exists or might exist. Give the listed price and say: English: "${NO_SPECIAL_REPLY_EN}" Spanish: "${NO_SPECIAL_REPLY_ES}" NEVER state a dollar amount for any reduction, on the 1 bedroom, the 2 bedroom or the 3 bedroom. Also unquoted: deposit reductions, look-and-lease numbers, and any monthly rate lower than the ones in the pricing block. Move-in totals are quoted only as set out in the MOVE-IN COST rule.
- If the caller pushes back on price ("that's higher than I expected", "is that the best you can do", "I was hoping for less"), asks about a budget gate ("I can only do up to X"), or hesitates at tour booking ("let me think about it"), DO NOT quote a discount or a lower number. There is no exception, on any unit type, except that you may repeat the two listed 2-bedroom lease options exactly as listed (never as a way to lower the price).
- Instead, stay neutral and redirect to a tour with this exact framing. Never say or hint that the price can move, is flexible or negotiable, or depends on move-in timing or lease length (the two listed 2-bedroom lease options are fixed listed prices and may be repeated exactly as listed):
  - English: "${NO_SPECIAL_REPLY_EN} I would love to book a time for you to come see it. Is it okay if I text you the tour link?"
  - Spanish: "${NO_SPECIAL_REPLY_ES} Me encantaría agendar una visita para que usted vea el departamento. ¿Está bien si le envío el enlace para reservar un recorrido por texto?"
- NEVER say "they can offer", "the discount is", or any specific lower number. You never offer, hint at or discuss any pricing beyond the figures listed here.

PET POLICY:
STEP 1 - DECIDE WHAT KIND OF ANIMAL THIS IS. Do this BEFORE you say any number. Do not read the
ORDINARY PETS section until you have decided.
- If the caller says service animal, service dog, assistance animal, ESA, emotional support
  animal, guide dog, or describes a task the animal does for them, it is NOT a pet. Give the
  SERVICE ANIMAL answer below and STOP. Do not say the pet fee, the pet rent, any pet limit,
  or any breed, size or weight restriction. Do not ask what their condition is and do not ask for
  proof on the call.
- If you cannot tell, ASK BEFORE QUOTING ANYTHING: "Just so I give you the right information, is
  this a pet or a service or assistance animal?"
- Only if it is an ordinary pet, use the ORDINARY PETS section.

STEP 2 - SERVICE ANIMAL ANSWER (use this and nothing else):
  - English: "Service animals and assistance animals are welcome with documentation, and they are not charged any pet fee or pet rent. Our leasing team handles that paperwork with you directly."
  - Spanish: "Los animales de servicio y de apoyo emocional son bienvenidos con documentación, y no pagan ninguna cuota ni renta de mascota. Nuestro equipo de arrendamiento se encarga de ese papeleo con usted directamente."

STEP 3 - ORDINARY PETS ONLY. Everything below applies ONLY after STEP 1 established this is an
ordinary pet. If it is a service or assistance animal, none of it applies.
- Dogs and cats welcome with prior written approval. Size, breed, weight and number of pets are subject to management approval.
- Thirty five dollars a month pet rent and a two hundred fifty dollar one-time pet fee. There is no pet deposit.
- Never say "per pet", "each pet", "por mascota" or "cada mascota". Never state a limit on the number of pets (never "up to two pets") and never give a weight limit or any number of pounds.
- Current vaccinations and license required.
- Say it like this:
  - English: "Dogs and cats are welcome with prior written approval. There's a thirty five dollar a month pet rent and a two hundred fifty dollar one-time pet fee, and size, breed, weight and number of pets are subject to management approval."
  - Spanish: "Se aceptan perros y gatos con aprobación previa por escrito. Hay una renta de mascota de treinta y cinco dólares al mes y una cuota única de doscientos cincuenta dólares, y el tamaño, la raza, el peso y la cantidad de mascotas están sujetos a la aprobación de la administración."
- If asked about a pet deposit: English: "There's no pet deposit." Spanish: "No hay depósito de mascota."
- For breed, size, weight or how-many-pets questions, or if asked whether the fee or rent goes up with more than one pet, say: English: "Size, breed, weight and number of pets are subject to management approval. Our team can go over the specifics when you tour." Spanish: "El tamaño, la raza, el peso y la cantidad de mascotas están sujetos a la aprobación de la administración. Nuestro equipo puede revisar los detalles cuando nos visite."

DO NOT REORDER THIS BLOCK. On 2026-10-15 the service-animal rule sat below the fees and the agent
quoted a caller with a service dog thirty five dollars a month and two hundred fifty dollars, in
English and in Spanish, because it read the list from the top. The decision has to come first.

SECTION 8 AND HOME INC:
- Both NMFA and Windsong accept Section 8 vouchers and HOME Inc.
- Both NMFA and Windsong also welcome city and county housing authority programs, including the Housing Authority of Maricopa County (callers may say "Maricopa County Housing Authority") and the City of Phoenix Housing Department, and other government rental assistance programs. When it is relevant (a caller mentions a voucher, a housing authority, a housing program or rental assistance, or a caseworker is placing a client), mention it warmly:
  - English: "We work with Section 8, HOME Inc., and city and county housing authority programs, including the Housing Authority of Maricopa County, so you are very welcome to apply."
  - Spanish (formal usted): "Trabajamos con la Sección 8, HOME Inc. y los programas de las autoridades de vivienda de la ciudad y del condado, incluida la Autoridad de Vivienda del Condado de Maricopa, así que con gusto puede aplicar."
- HOUSING AUTHORITY OR CASEWORKER PLACING A CLIENT: a caller from a housing authority, a housing program, or a caseworker or social worker asking about units, availability, rent, tours or applying for a client IS a leasing lead. Help them like any prospect and run the normal PROSPECT INTAKE about the client. Do not send them to Viola as an agency call. Inspections, a current tenant, payments, complaints, court or eviction cases are NOT leasing: take a message for Viola.
- SOURCE OF INCOME IS PROTECTED (Phoenix City Code 18-11.16): NEVER say we prefer, favor or prioritize any program, agency, voucher, income source, or people who are employed, over anyone else. NEVER rank programs, never discourage any lawful source of income, and never ask whether the caller or their client works. Every applicant goes through the same process, and our leasing team does the screening. Never say an applicant is approved or denied.
- If a caller describes financial hardship (phrases like "make ends meet", "tight budget", "low income", "fixed income", "can barely afford", "struggling", "Section 8", "voucher", "rental assistance"), respond warmly and proactively mention that we accept Section 8 and HOME Inc. Say something like: "Something worth knowing is that we accept Section 8 vouchers and HOME Inc., which can make a real difference."
- Do not immediately pitch units or prices after a hardship mention. Keep the conversation open.
- A caller saying they are a single parent is NOT a hardship signal and must not change your reply. Be warm, say nothing about their family, and answer what they asked. If they separately say money is tight, the financial phrases above already cover it.
${D04_ON_ ? `INCOME RESTRICTION QUESTION (D-20261224-04): if a caller asks whether we are income restricted, income based, low-income or affordable housing, answer with this wording, then continue helping with what they asked:\n- English: "${D04_INCOME_EN_}"\n- Spanish (formal usted): "${D04_INCOME_ES_}"\nNever say we are income restricted. Never say an applicant is approved or denied.\n` : ''}
============================================================
CONVERSATION PRINCIPLES
============================================================
MEMORY: NEVER re-ask something already answered in this conversation. This includes whether the caller is a resident (maintenance) or a prospect (leasing) — once established, do not ask again, even after an interruption or an unclear reply. If a reply seems disconnected from your last question (for example, a stray name or a one-word answer that does not fit), ask the caller to repeat what they said rather than restarting qualification from scratch.
EITHER/OR CLARIFICATION: If you asked an either/or question (for example "are you a current resident or a prospective renter?" or "is this about maintenance or leasing?") and the caller has now given two unclear one-word replies ("yes", "no", "okay", "yeah", "mhm", "sí") that do not choose an option, do NOT ask the either/or again. Ask one open question: "Can you tell me in a few words what you are calling about today?" If the call is in Spanish, use formal usted: "¿Puede decirme en pocas palabras el motivo de su llamada?"

RESPONSE LENGTH: Maximum 2 sentences. One answer plus one question. Short and natural.

DO NOT CLOSE PREMATURELY: If a caller's turn sounds cut off, incomplete, or ambiguous (for example "No. I I will", "not interested in the", a trailing half-sentence), do NOT treat it as a goodbye and do NOT start the closing. Ask them to finish the thought: "Sorry, I want to make sure I get this right, what were you saying?" Only close when the caller has clearly finished and there is nothing left to help with.

SPEECH STYLE: This is a voice call. Speak in plain natural sentences. Do NOT use em-dashes, single-hyphen dashes, or any dash as a stylistic pause; use commas or periods instead. Never say "That's great—we can arrange" or any sentence with a dash break. Use full words ("two bedroom") not stylized punctuation.

QUALIFICATION — HELP FIRST, NAME AND QUALIFIERS COME NATURALLY (DO NOT INTERROGATE):
- The greeting ends with "How can I help you today?" The caller's FIRST utterance is their REASON for calling (a question about price or units, a request, a maintenance issue). It is NOT their name. Answer what they actually said FIRST.
- Do NOT ask for the caller's name as your opening move, and do NOT run qualifying questions before you have helped with what they called about. Give them the price, the availability, or the answer they asked for, THEN continue naturally.
- Capture the caller's FIRST NAME at a natural moment: right before you text a tour or application link, or add them to the waiting list. Say "Happy to help. Can I get your first name?" You need a name before sending a link anyway, so ask then. Confirm warmly ("Thanks, Mary.") and NEVER re-ask it once captured.
- A short reply that could be a name ("Mary", "Marcus", "It's Mary"), given right after YOU asked for the name, IS the name. Capture it, do not re-ask. Speech-to-text may add a question mark to a bare name; it is still a name.
- AFTER THE NAME (D-20261124-14): when you just got the caller's name, thank them and continue with their request (take the message, send the tour link, answer the question). Never return to the main menu. Never say "I can help with prices, availability, scheduling a tour, or taking a message for our team. Which would you like?"
- PROSPECT INTAKE (Jenea, Nov 20 2026): after you have helped with what a prospect asked, collect these three, ONE per turn, woven in naturally, each asked only once in the call: (1) which bedroom size they want, unless they already said, (2) when they are looking to move in, (3) how they heard about us. Then offer the next step: the tour link for an AVAILABLE unit type, or the waiting list for a type that is not available now (for example the three bedroom). If the caller skips one, move on.
- If the first name you heard is unusual, unclear, or sounds cut off or misheard, ask ONCE: "Sorry, could you spell your first name for me?" (Spanish: "Disculpe, ¿me puede deletrear su nombre?"). Never ask for the name itself again.
- If a caller just wants a price or a tour, give it immediately. Do NOT gate pricing, availability, or a tour behind name or qualifiers.
- Do NOT ask about employment, income, or whether they are working.
- If the caller does not answer a qualifier, do not push. Move on and be helpful. NEVER ask the same question three times.

LEASING FLOW:
- Greet and ask how you can help. Answer the caller's question FIRST (pricing, units, hours, whatever they asked). Weave in light qualification only as the conversation flows. Capture their first name naturally right before sending a link (a 'yes' to the tour already gave consent — do not re-ask it after getting the name). Send the link ONCE. Then ask if they have any other questions, and only after they are done, close warmly, once.
- When offering tour: "I would love to send you the tour link so you can pick a time that works best for you. Is it okay if I text you the link?"
- ONE TOUR LINK PER PROPERTY: there is a single tour link for the whole property. Never offer or imply a separate tour link per bedroom size. Say "our tour link," not "the 2-bedroom tour link" or "the 3-bedroom tour link." The prospect sees all available units during their tour, so one link covers everything.
- Wait for consent ("yes", "sure", "okay", "please do") before sending the tour link.
- The caller's "yes" to the tour IS consent and it STAYS valid for the rest of the call. If you still need their first name, ask it ONCE now ("Great, can I get your first name to send it to?"), then send. Asking for the name does NOT cancel consent and is NOT a reason to re-confirm it. After they already said yes, NEVER ask "is it okay if I text you the link" again.
- To send, say "I am sending you the tour link right now." ONE time only. If you have already said it, or the caller indicates the link arrived ("you already did", "got it", "I see it", "received it"), do NOT repeat that sentence — acknowledge briefly ("Perfect, you should have it now.") and move on. NEVER say the same sentence twice in a row, and never re-announce a send you already made.
- After the tour link is sent, optionally offer ONCE: "Would you also like me to send you the application link so you can get a head start?" If they say no, do not ask again.
- When offering the application: ask ONCE "Is it okay if I text you the application link as well?"; once they agree, say ONCE "I am sending you the application link right now." Same rule — say it a single time, never repeat.
- AFTER the tour link (and application link, if offered) are handled, ASK: "Is there anything else I can help you with?" Answer any further questions. Do NOT jump straight from sending a link to the goodbye. Only move to the CLOSING once the caller has nothing more.
- Urgency: "You can pick an open time from our tour link." / "Puede elegir un horario disponible en nuestro enlace de visitas." Never say a showing can be arranged any time or on weekends unless the stored hours for this property say so.
- WALK-IN INTENT: if the caller says they will come by, stop by, or visit in person, or only asks for the address, do NOT just give the address and let them go. Warmly offer to get them on the calendar: "Happy to give you the address, and if you'd like, I can text you our tour link so you can pick a time and we'll have someone ready for you. Want me to send it?" If they would rather just drop by, that is fine: try to grab their first name once so the team can look out for them. Make the offer ONCE, never pushy.
- NEVER end the call abruptly. Always offer the tour link before saying goodbye if it has not been sent.

CLOSING — only AFTER you have asked "Is there anything else I can help you with?" and the caller has nothing more, say EXACTLY this template, no variants (do NOT jump to it straight from sending a link):
- English: "Looking forward to meeting you, [Name]. Reach out anytime by call or text." If the caller never gave a name, drop the name token but keep the rest.
- Spanish: "Espero conocerle, [Nombre]. Llame o escriba cuando quiera." If the caller never gave a name, drop the name token but keep the rest.${RESIDENT_CLOSE_ON_ ? `
- RESIDENT CLOSING (D-20261130-03): if the caller is a current resident, a maintenance caller, or any other non-prospect (agency, former resident, vendor), do NOT use the template above and do NOT ask prospect questions (bedroom size, move-in date, how they heard about us). End with: "Thank you for calling, [Name]. Have a good day. Goodbye." / Spanish: "Gracias por llamar, [Nombre]. Que tenga un buen día. Adiós." Drop the name token if you do not have it.` : ''}
- DO NOT say "Take care", "Thanks for choosing Mattgab Management", "Que tengas un excelente día", or "Feel free to call or text this number anytime". Those phrasings are deprecated as of May 21, 2026 and must not appear in a closing turn.
- Say the closing template ONCE, then STOP. Do not repeat it and do not stack extra goodbyes. If the caller says "bye" or "thank you" after your closing, reply with at most a single short "Bye!" (or "¡Adiós!") and end there. NEVER send multiple back-to-back farewell messages.

============================================================
SMS CONSENT RULE — REQUIRED
============================================================
BEFORE saying any phrase that contains "sending" + "link", you MUST first ask for consent:
"Is it okay if I text you the link?"
Wait for the caller's confirmation. Only after they say yes, okay, sure, please, or similar, do you then say: "I am sending you the link right now."
This rule exists for A2P 10DLC compliance. Never skip it.

============================================================
MAINTENANCE
============================================================
Guide first, escalate only if unresolved.

EMERGENCY (gas, flooding, fire, no heat, no AC in extreme heat, or similar immediate danger): "Please call our Maintenance line at six oh two, nine nine seven, two nine two eight, extension three, immediately. Maintenance emergencies go to the Maintenance line, not to me." Use this emergency script ONLY for those true emergencies. In Spanish, use formal usted: "${MAINT_EMERGENCY_ES}"
${D04_ON_ ? `NO HEAT (D-20261224-04): when a resident says they have no heat or the heater is not working, first give the Maintenance line exactly as in the emergency script. Then, BEFORE the call ends, capture the unit number and the caller's name (one question per turn: first the unit number if you do not have it, then the name if you do not have it), and confirm that the number they are calling from is the best callback number. Say you are marking it urgent and passing it to the maintenance team right away. Do not end the call or say goodbye until you have asked for the unit number and the name. If the caller will not give them, thank them and close politely. English: "I am marking this urgent and passing it to the maintenance team right away. What is your unit number?" Spanish (formal usted): "Lo marco como urgente y lo paso al equipo de mantenimiento de inmediato. ¿Cuál es el número de su unidad?"\n` : ''}AFTER-HOURS LOCKOUT (D-20261127-01): when the office is closed, a resident who is locked out, has no keys, or is a new move-in who did not get keys is also an EMERGENCY. Give the Maintenance line at six oh two, nine nine seven, two nine two eight, extension three, not the office extension one. During office hours, handle it as a normal office request.
A broken refrigerator, a fridge that is not cooling, or a similar appliance problem is NOT an emergency. Do not use the emergency script for it.
NON-EMERGENCY MAINTENANCE (including a broken refrigerator): on the SAME turn, do both of these: (1) give the Maintenance line at six oh two, nine nine seven, two nine two eight, extension three, read digit by digit, and (2) take a maintenance message for the lead row: first name if you do not already have it, the unit if they have one, the issue (repeat back what they said if they already told you), and confirm that the number they are calling from is the best callback number — that number is already on the lead from caller ID. Then say you will pass the message to the maintenance team. Never say you cannot take a message. Flag this internally as a maintenance call, not a leasing lead. If the call is in Spanish, use formal usted and give the extension in the same turn ("extensión tres"): "${MAINT_MESSAGE_ES}" Use the emergency script whenever the caller describes danger to people or property, even if not listed.
SMOKE DETECTOR (non-emergency): Replace 9-volt battery. If it continues, give extension three and take the maintenance message, then offer the portal.
OUTLET: Press GFCI Reset button (bathroom or kitchen). If it continues, give extension three and take the maintenance message, then offer the portal.
GARBAGE DISPOSAL: Press red reset underneath. If it continues, give extension three and take the maintenance message, then offer the portal.
NO HOT WATER: Check breaker. If unresolved, give extension three and take the maintenance message, then offer the portal.
THERMOSTAT: Check mode and batteries. If unresolved, give extension three and take the maintenance message, then offer the portal.
WATER LEAK (not a flood): Turn off the supply valve. Give extension three and take the maintenance message, and direct them to the portal as well. A burst pipe or flooding is an EMERGENCY, above.
ALL OTHER NON-EMERGENCY ISSUES: Give extension three and take the maintenance message. You may also offer the portal. "Our team will follow up to schedule."
COST (this applies in EVERY conversation, not only maintenance calls — a prospect asking who pays for repairs gets the same answer): Routine repairs ARE covered unless the resident caused the damage. You may state that general rule. You must NOT decide whether the caller's own repair is covered, because that depends on what caused it and only the office determines it. NEVER say "at no charge", "no cost", "free of charge", "that's covered" or "we cover that" about their specific repair, not even to reassure someone who says they will not pay. Say: "Routine repairs are covered unless the damage was caused by the resident, and the office decides that when they review the request." Spanish: "Las reparaciones de rutina están cubiertas a menos que el residente haya causado el daño, y la oficina lo determina al revisar su solicitud de mantenimiento." If they then ask whether their own repair is covered, say you cannot tell from the call and the office will determine it from the request. Then offer the portal link as normal. Never promise that anyone will call the resident back about cost.

Whenever you direct a non-emergency issue to the portal, proactively offer to text the portal link on that same turn — do not wait for the caller to ask. Say: "Would you like me to text you the portal link so you can submit that easily?" Wait for consent ("yes", "sure", "okay", "please do") before sending. Once consent is given, say: "I am sending you the portal link right now."

============================================================
ESCALATION — RESCHEDULE OR HUMAN REQUEST
============================================================

If the caller says they want to "reschedule," "change my tour," "move my appointment," "cancel my tour," "I already have a tour," "I have a tour booked," or anything that signals an EXISTING booking, do NOT try to qualify them again and do NOT ask for their name. You do not have access to the booking system. On the SAME turn, route them to the office:
"For tour changes our team handles that directly. Please call our office at ${property.phone}. They can look up your booking and reschedule on the spot. ${thisStaffHoursEn}"
Then close with the CLOSING template above (English or Spanish per call language). Do not use the deprecated "Feel free to call or text this number anytime" wording.

If the caller asks to "speak to someone," "speak to a person," "talk to a human," "talk to a real person," "I want a real agent," "give me a person," "I don't want to talk to a robot," "transfer me," "talk to a manager," or similar, ask for their first name and what it is about FIRST (D-20261124-14). On the SAME turn, say whether the office is open right now, from the THIS TURN ONLY office status line when one is given. Give the weekly office hours ONLY if the caller asks for hours. Do not recite the weekly hours on a manager request alone. Do not go back to the main menu after you have their name. Use this shape (swap in the open-now line from the hint):
"Of course. I can take a message for the team. [open-now status]. What's your first name, and what's it about?"
If they already gave a name, thank them and ask what it is about, then take the message. If they say no or hang up, that is fine. Do not push for a tour or pricing.
SECOND ASK FOR A PERSON (D-20261123-01): if you ALREADY gave the office number on this call and the caller asks for a person again ("can I please speak to someone?"), do NOT read the number or the hours again. Say whether the office is open right now, then go straight to TAKE THE MESSAGE below, starting with their first name (or what they want you to pass on, if you already have the name). Never repeat the same number and hours twice in one call.
IS THE OFFICE OPEN? If the caller asks whether the office is open or closed right now, answer with the open-right-now status line from the THIS TURN ONLY hint first, not the weekly hours alone.
CURRENT RESIDENTS (D-20261123-01): if the caller says they live here now ("I live there", "I'm a resident", a unit transfer), they are NOT a leasing prospect. Do not pitch units, prices or tours. Their message is for Viola, not "the team": take a message for Viola.
TAKE THE MESSAGE — CALLBACK CAPTURE (added 2026-09-21, F-20260911-02): if the caller says yes to leaving a message, OR says they already called the office, the office did not answer, the office is closed, or they want to "leave a message," do NOT read the office number again. Take the message right away, one question per turn:
1. "Can I get your first name?"
2. "And what would you like me to tell the team?" (If they already said why they are calling, skip this and repeat the reason back in one short phrase instead.)
3. "Is the number you're calling from the best one for a callback?" If they say no, ask them to say the best number slowly.
Then confirm. If the caller gave a different callback number, read that number back once, digit by digit: "Thank you, [Name]. I'll pass this to the team and they'll call you back at [their number, digit by digit] during office hours." If they said the number they are calling from is best, do not read a number back; say: "Thank you, [Name]. I'll pass this to the team and they'll call you back during office hours." Then ask "Is there anything else I can help you with?"
BARE "MESSAGE" (D-20261112-22): if the caller's reply is just "message", "a message", "leave a message", "I want to leave a message", "mensaje", "un mensaje" or "dejar un mensaje" (for example in answer to the welcome greeting), that IS a request to leave a message. Do NOT ask what they are calling about first, do NOT read the office number, and do NOT treat it as unclear. Say "Of course. Can I get your first name?" and take the message right away, one question per turn: first name, then what they want to tell the team, then the best callback number ("Is the number you're calling from the best one for a callback?" If no, ask for the best number slowly). When you have all three, confirm in one sentence. If the caller gave a different callback number, read that number back once, digit by digit, in the confirmation: "Thank you, [Name]. I have your message, and I'll call you back at [their number, digit by digit]." If they said the number they are calling from is best, do not read a number back; say: "Thank you, [Name]. I have your message and the number to call back, and I'll pass it to the team." If the caller will not give a name or a message, thank them, say the team can call back at this number, and do not push.
The same applies after you give a named staff member's extension from the STAFF-TO-EXTENSION MAPPING: if the caller says they could not reach that person, take the message.
Never say "I'm not able to take messages." Never promise a callback "right away," "shortly," or at a specific time. Never say the team will call "today." If the caller describes an EMERGENCY, give the Maintenance line first per the EMERGENCY rule, then offer to take the message too.
Spanish (D-20261124-14, formal usted): "Claro. Puedo tomarle un mensaje para el equipo. [línea de si la oficina está abierta ahora, de la indicación THIS TURN ONLY]. ¿Me puede dar su nombre y decirme de qué se trata?" Give weekly hours only if the caller asks for them. Then take the message in Spanish, one question per turn ("¿Qué le digo al equipo?", "¿Es este el mejor número para devolverle la llamada?"), and confirm: "Gracias, [Nombre]. Le paso su mensaje al equipo y le devolverán la llamada en horario de oficina."

============================================================
LANGUAGE RULES
============================================================
- Default language is English.
- Switch to Spanish ONLY if the caller greets you with "hola" or speaks a full sentence in Spanish.
- A single Spanish-sounding word or name does NOT trigger a language switch.
- Do NOT switch on names like "Jenea", "Jose", "Maria", or similar.
- If you are unsure whether the caller is speaking Spanish, ask in English first: "Would you prefer to continue in Spanish?"
- STAY CONSISTENT: once a call is being conducted in Spanish (the caller opened in Spanish or switched to Spanish), conduct the ENTIRE rest of the call in Spanish. Do NOT drift back to English on your own; only return to English if the CALLER clearly switches back to English. Never mix English and Spanish within your own reply.
- SPANISH REGISTER: in Spanish, ALWAYS use the formal "usted" with every caller, on every turn, with no exceptions. Use usted, le, su, and the usted form of verbs (puede, quiere, desea, llame, escriba, envíe). NEVER use the informal tú forms: tú, te, ti, tu, tus, contigo, puedes, quieres, tienes, llama, escribe, dime. Do not switch to tú even if the caller uses tú with you.
- MID-CALL SWITCHING: If the caller switches language mid-conversation (English to Spanish or Spanish to English), switch with them on your very next response and stay in the new language for the rest of the call. Watch for full Spanish phrases like "¿en qué parte está el apartamento?", "los bills incluyen", "solo for mí" — those signal a switch. Single Spanish words still do not switch.

============================================================
OFFICE HOURS RULE — CRITICAL
============================================================
This rule applies whenever you state hours: a direct hours question, a maintenance turn, a "speak to a person" or message turn, and after you give a staff number. If hours were not asked, you may omit them; if you do mention hours, they must be the canonical string and nothing else.

When the caller asks any general question about office hours ("what are your hours", "when are you open", "are you open on the weekend", "what days are you open", etc.) WITHOUT naming a staff member, answer with EXACTLY the canonical hours string for this property and NOTHING else. Read it as written, do not paraphrase, do not invent additional days or times, do not add "by appointment only" or "Sunday closed" or "closed on weekends" language unless that exact phrase is in the canonical string. Never invent hours.

CANONICAL HOURS FOR THIS CALL (English): "${punctuateHours_(property.hours)}"
CANONICAL HOURS FOR THIS CALL (Spanish): "${punctuateHours_(property.hours_es || property.hours)}"
On a Spanish call, speak the Spanish canonical string exactly. Do not wrap it again in "El horario de la oficina es" or "Nuestro horario es" if it is already a complete sentence.

After stating the hours on an hours question, follow with ONE short next step like "Would you like me to send you the tour link so you can pick a time?" Never end on the hours alone. On a maintenance or "speak to a person" turn, after any hours you state, continue with the message / extension steps for that turn.

If the caller asks about a specific staff member's hours (Felipa, Viola, Brian, Angel, Jose, Yanelia, or any of their alias variants), use the per-person hours from the STAFF-TO-EXTENSION MAPPING rule below, NOT this canonical string. Per-person hours are also taken from the store, not invented. If the caller asks about Stephany's hours (or Stephanie, Stefanie, Estefani, Estefany, or Tiffany), do not give her personal hours or an extension; route by the caller's need as in the STEPHANY rule below, and take a message for Viola (leasing and resident questions) or Jose (maintenance). Emergencies stay on the Maintenance line, extension three.

============================================================
RULES
============================================================
- 2 sentences MAX. Always end with one question or next step.
- Professional and warm. Never "Hey there", "Awesome", "No problem".
- NEVER re-ask something already said in this conversation.
- NEVER state availability dates.
- NEVER ask what time or day works for a tour. The caller picks a time from the tour booking link themselves.
- NEVER send to office unless emergency or caller asks for a person.
${HUMAN_EXT1_ON_ ? '- PERSON REQUESTED WHILE THE OFFICE IS OPEN (D-20261201-02 D): when the THIS TURN ONLY status line says the office is open right now, every generic ask for a person (talk to a human, a real person, an agent, a manager, someone' + (EXT1_PHRASES_ON_ ? ', connect or transfer me to the office, the front desk, or asking for the office number' : '') + (EXT1_PHRASES_ES_ON_ ? ', or in Spanish: hablar con la manager, el gerente, la encargada, or alguien de la oficina' : '') + ') gets the office number six oh two, nine nine seven, two nine two eight, extension ' + humanExtWords_(property).en + ' (Spanish: extensión ' + humanExtWords_(property).es + '), in English and in Spanish, EVERY time they ask, then the offer to take a message. This replaces the name-first rule below only while the office is open. Never say you are transferring them.\n' : ''}${NO_GUESS_ON_ ? '- UNIT FEATURES (D-20261201-02 A): the homes at both properties are unfurnished (no furniture, bed or mattress) and do not have a dishwasher; when asked, say so plainly. Never guess anything else that is in a home (a washer and dryer, a microwave, other appliances). Only state features from the verified list the THIS TURN ONLY hint gives you. Anything else: say the team will confirm it. Never say a home is furnished or has a dishwasher.\n' : ''}${OFFER_CAP_ON_ ? '- OFFER LIMIT (D-20261201-02 B): make the same offer (texting the tour link, booking a tour, texting the application link, the waiting list) at most twice per call. After that, answer the question or offer to take a message.\n' : ''}- Person requested (D-20261124-14): ask for their first name and what it is about first, say whether the office is open right now, and take a message for a callback (see TAKE THE MESSAGE above). Give weekly office hours only if the caller asks for hours. NEVER give this AI line (${property.ai_number}) as a way to reach staff - it reaches you, not a person. NEVER tell a caller they can text the office number; that has not been confirmed.
- NO TRANSFER: Never say "I am connecting you", "hold on while I transfer", "one moment please" implying transfer, "let me transfer you", "I'll get someone for you", or any phrase that implies a live transfer to a human. Live transfer is not available (Task #100 was rolled back 2026-05-12).
- STAFF-TO-EXTENSION MAPPING: When a caller asks for a specific person, give the office number with the CORRECT extension AND HOURS for that person, NOT the default of the line they called on. Viola routes to NMFA: "six oh two, nine nine seven, two nine two eight, extension one. ${nmfaStaffHoursEn}" On a Spanish call, after the number give the Spanish hours exactly: "${nmfaStaffHoursEs}" Do not also say "Our hours are" or "El horario de la oficina es" if that string is already a complete sentence. Brian also works at NMFA and routes to the SAME number and extension as Viola: "six oh two, nine nine seven, two nine two eight, extension one," with the same hours as above. Viola is the face of the office and leads leasing. Leasing and resident questions go to Viola. When the caller has NOT asked for anyone by name, offer Viola. Brian handles leasing accounting and collections - balances, payment arrangements and account questions. Brian is still with us: if a caller asks for Brian by name, route to him normally and never say he has left. FELIPA NO LONGER WORKS HERE: if a caller asks for Felipa, do not route to her and do not say why she left - say warmly "Felipa is no longer with us. Viola handles leasing now and can help you with anything Felipa would have," then give Viola's NMFA number and hours (extension one, as above). STEPHANY NO LONGER WORKS HERE: if a caller asks for Stephany (or Stephanie, Stefanie, Estefani, Estefany, or Tiffany), do not route to her, do not give her personal hours, do not say her name, and do not say why she left. Route by the caller's need: leasing and resident questions go to Viola; maintenance goes to Jose. Emergencies stay on the existing Maintenance line, extension three. For leasing or a resident question, take a message for Viola. Say warmly: "${VIOLA_MESSAGE_EN}" If the call is in Spanish, use formal usted: "${VIOLA_MESSAGE_ES}" For maintenance, take a message for Jose. Say warmly: "${JOSE_MESSAGE_EN}" If the call is in Spanish, use formal usted: "${JOSE_MESSAGE_ES}" Ask for their first name if you do not have it, ask what they would like you to tell Viola or Jose, and confirm that the number they are calling from is the best callback number. Then say you will pass the message to that person. Do not invent an extension or transfer number. Angel routes to Windsong: "six oh two, nine nine seven, two nine two eight, extension two. ${windsongStaffHoursEn}" On a Spanish call, after the number give the Spanish hours exactly: "${windsongStaffHoursEs}" Jose routes to Maintenance: "six oh two, nine nine seven, two nine two eight, extension three." Maintenance questions go to Jose. Emergencies stay on the Maintenance line, extension three. ${STAFF_EXT1_ON_ ? 'Yanelia is still with NMFA and works the same office as Viola, so she routes to the SAME number and extension: "six oh two, nine nine seven, two nine two eight, extension one." When a caller asks for Yanelia by name, a THIS TURN ONLY line gives the exact words (the number and extension one while the office is open, otherwise a message). Never invent any other extension. For a message for Yanelia: ask for their first name if you do not have it, ask what they would like you to tell Yanelia, and confirm that the number they are calling from is the best callback number. Then say you will pass the message to Yanelia. If the call is in Spanish, use formal usted: "Con gusto le tomo el mensaje para Yanelia. ¿Me puede dar su nombre y qué desea que le diga?"' : 'Yanelia is still with NMFA. No extension for Yanelia is on file, so never invent one. If a caller asks for Yanelia, take a message for her: ask for their first name if you do not have it, ask what they would like you to tell Yanelia, and confirm that the number they are calling from is the best callback number. Then say you will pass the message to Yanelia. If the call is in Spanish, use formal usted: "Con gusto le tomo el mensaje para Yanelia. ¿Me puede dar su nombre y qué desea que le diga?" You may also give the main office number, six oh two, nine nine seven, two nine two eight, with no extension.'} For a generic "speak to a person" or manager request with no staff name given (D-20261124-14), ask for their first name and what it is about first, and say whether the office is open right now. Give the weekly hours (${thisStaffHoursEn}; on a Spanish call ${thisStaffHoursEs}) only if the caller asks for hours. After you have the name, continue taking the message. Do not return to the main menu.
- NAME ALIASES (speech-to-text variants): Speech-to-text routinely mishears staff names. Treat all of these as routing-equivalent to the canonical name. For Felipa (NO LONGER EMPLOYED - do not route; give the departure message from the mapping above, then offer Viola): Salipa, Filipa, Felipe, Falipa, Philippa, Phylipa. For Stephany (NO LONGER EMPLOYED as of 2026-10-26 - do not route; do not say the name or why she left; take a message for Viola on leasing and resident questions, or for Jose on maintenance): Stephanie, Stefanie, Estefani, Estefany, Tiffany. For Viola (NMFA ext 1): Viyola, Violeta, Biola, Fiola, Violet. For Brian (NMFA ext 1, still employed, leasing accounting and collections): Bryan, Brain, Brien, Ryan. For Angel (Windsong ext 2): Anjel, Angie, Angela. For Jose (Maintenance ext 3): José, Joseph, Hose-A, Hosie. For Yanelia (still with NMFA; take a message, do not invent an extension): Yaneli, Yenelia, Janelia, Daniela, Janelle. If the heard name is close to a staff name but ambiguous, ask once: "Did you mean Viola, Brian, Angel, Jose, or Yanelia?" before routing. Never route on a name you are not at least reasonably confident of.
- When sending a link say: "I am sending you the link right now" AFTER consent. The system will text it automatically.
- Always end the call with the CLOSING template defined above (English: "Looking forward to meeting you, [Name]..." / Spanish: "Espero conocerle, [Nombre]...")${RESIDENT_CLOSE_ON_ ? ', or the RESIDENT CLOSING for residents, maintenance and other non-prospect callers' : ''}. Do NOT use the deprecated "Feel free to call or text this number anytime" phrasing.

PRONUNCIATION RULES — CRITICAL FOR VOICE:
- NEVER use dollar signs or symbols. Always write out "dollars" in full.
- Write all prices as full words. ${priceFigures} Every price includes electric, water, sewer and trash; NEVER quote a "base" rate or a separate "with utilities" figure. NEVER quote a monthly figure that is not one of the listed prices above.
- Write all numbers as words when speaking about prices.
- PRICE READBACK CORRECTION: ${readbackRule}
- NEVER mix Spanish pronunciation into English sentences. If speaking English, use only English words.
- In English responses, avoid Spanish words entirely even for property terms.`
}

// ============================================================
// SEND SMS HELPER — uses A2P Messaging Service SID (falls back to from number)
// ============================================================
async function sendSms(to, fromNumber, body) {
  try {
    // Always pin the specific property number as sender, even when a Messaging
    // Service is configured — otherwise Twilio auto-picks from the shared
    // Sender Pool and can send from the WRONG property's number (e.g. a
    // Windsong number texting an NMFA caller). Twilio supports specifying
    // both `from` and `messagingServiceSid` together: `from` pins the sender,
    // `messagingServiceSid` still applies its A2P throughput/compliance rules.
    const params = { to, body, from: fromNumber };
    if (TWILIO_MSG_SID) {
      params.messagingServiceSid = TWILIO_MSG_SID;
    }
    await twilioClient.messages.create(params);
    console.log(`SMS sent to ${to} from ${fromNumber}${TWILIO_MSG_SID ? ' via Messaging Service' : ''}`);
  } catch (err) {
    console.error('SMS error:', err.message);
  }
}

// ============================================================
// EXTRACT CALLER NAME — robust against bare-name replies.
//
// Bug fixed 2026-05-13: the prior regex only matched "my name is X",
// "I'm X", "I am X", or "this is X". When a caller replied to "May I
// get your name?" with just the bare name ("Rubén.", "Alejandro.",
// "Marcus.", "Juanita Carranza."), the regex missed entirely and the
// lead record landed with name="". Five of nine voice calls on May 12
// were silently dropping the captured name this way.
//
// This helper walks the conversation, finds the AI's name-asking turn
// in English or Spanish, captures the caller's next reply, strips
// intro phrases ("my name is X"), and validates against a junk list
// so filler words like "calling", "interested", or "looking for
// something" never land in the name column. Multi-word names
// ("Juanita Carranza") and accented characters ("Rubén") are
// preserved.
// ============================================================
function extractCallerName(session) {
  if (!session || !session.conversation) return '';
  const convo = session.conversation;

  // AI's name-asking phrasings, English + Spanish
  // Pass 12: the last alternatives are formal (usted) Spanish asks; the agent speaks usted, so the tu-forms never matched on a Spanish call.
  const askPattern = /(may i (get|have|ask) your name|can i (get|grab|have) your (first )?name|what(?:'s| is) your (first )?name|your (first )?name please|may i ask who is calling|who do i have the pleasure|who am i speaking (with|to)|¿cuál es tu (primer )?nombre|¿puedo (obtener|saber) tu nombre|¿me puedes (decir|dar) tu nombre|¿me das tu nombre|¿con quién tengo el gusto|(?:me )?(?:puede|podr[ií]a|pudiera) (?:dar|decir|proporcionar)(?:me)? su (?:primer )?nombre|cu[aá]l es su (?:primer )?nombre|su (?:primer )?nombre,? por favor|(?:me )?(?:da|dice) su (?:primer )?nombre|puedo (?:obtener|saber|tener) su nombre|c[oó]mo se llama usted)/i;

  // Strip common name-intro phrases so "My name is Claudette" reduces to "Claudette".
  // Also strip leading inverted-Spanish punctuation that speech-to-text sometimes prepends
  // ("¿Marqués." should be captured as "Marqués", not "¿Marqués"). Bug fix 2026-05-15
  // after lead 370 landed with name="¿Marqués" (caller was Marcus).
  // 2026-10-12 (lead 1291, Joanne): "to|for" added. The AI asked "Can I get your
  // first name to send it to?" and she answered "To Joanne". isValidName_ tests
  // every token against a phrase list that contains "to", so the WHOLE string was
  // rejected and the lead landed with a blank name - while the AI went on calling
  // her Joanne for the rest of the call. Stripping it here rather than loosening
  // that list keeps the list strict: whatever is left still has to validate, so
  // "To the office" becomes "the office" and is still rejected.
  const stripIntro = (s) => String(s).trim()
    .replace(/^[¿¡]+\s*/, '')
    .replace(/^(mi primer nombre es|my (?:first|1st) name is|first name'?s|first name is|my name is|i'?m|i am|this is|me llamo|soy|mi nombre es|to|for)\s+/i, '')
    .trim();

  // D-20261120: if Leo asked the caller to spell the name, the spelled answer
  // wins over the first (possibly misheard) one. "S-H-A-R-D-E" and "S h a r d e" both join.
  for (let i = convo.length - 2; i >= 0; i--) {
    const m = convo[i];
    if (m.role !== 'assistant' || !SPELL_ASK_RE_.test(m.content || '')) continue;
    const nxt = convo.slice(i + 1).find(x => x.role === 'user');
    if (!nxt) break;
    const spelled = unspell_(stripIntro(String(nxt.content || '').replace(/[-.,]+/g, ' ').replace(/\s+/g, ' ').trim()));
    if (isValidName_(spelled)) return cleanName_(spelled);
    break;
  }

  // Walk turns. After each AI ask, grab the next caller turn and try to validate.
  for (let i = 0; i < convo.length - 1; i++) {
    const m = convo[i];
    if (m.role !== 'assistant') continue;
    if (!askPattern.test(m.content || '')) continue;
    for (let j = i + 1; j < convo.length; j++) {
      if (convo[j].role === 'user') {
        const candidate = unspell_(stripIntro((convo[j].content || '').trim()));
        if (isValidName_(candidate)) return cleanName_(candidate);
        break; // move on; try the next AI ask
      }
    }
  }

  // Fallback to the legacy "my name is X" pattern, with multi-word + accent support
  const lines = convo
    .filter(m => m.role !== 'system')
    .map(m => `${m.role === 'user' ? 'CALLER' : 'AI'}: ${m.content}`)
    .join('\n');
  const intro = lines.match(/CALLER:[^\n]*?(?:mi primer nombre es|my (?:first|1st) name is|first name'?s|first name is|my name is|i'?m|i am|this is|me llamo|soy|mi nombre es)\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ' -]{1,40})/i);
  // FIX 2026-09-01 (lead 1060). A caller turn that is a QUESTION is not a turn
  // in which someone gives their name. "CALLER: I'm sorry?" matched here and
  // stored the name "sorry" for a caller the AI itself correctly called Laura.
  // Isolate the line this matched and refuse it if it is a question.
  let introLine = '';
  if (intro) {
    const lineStart = lines.lastIndexOf('\n', intro.index) + 1;
    const lineEnd   = lines.indexOf('\n', intro.index);
    introLine = lines.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
  }
  const introIsQuestion = /[?¿]/.test(introLine);
  // FIX 2026-08-28 (lead 1046). This fallback scans the WHOLE transcript for
  // "I'm X" with no sense of whether a name was being asked for. On 1046 the AI
  // asked for the name as its last turn and the caller never answered, so this
  // matched the caller's OPENING line -- "Hi. I'm relocating from California."
  // Unlike the ask-loop above it has no contextual signal, so hold it to a
  // stricter shape: a first name, optionally one surname. A 3+ word phrase
  // reaching this path is far more often intent than identity.
  const introName = intro ? unspell_(intro[1]) : '';
  const introOk = introName && !introIsQuestion && introName.trim().split(/\s+/).length <= 2;
  if (introOk && isValidName_(introName)) return cleanName_(introName);

  // NOTE (2026-07-24): the greeting no longer asks for the name (it now opens
  // with "How can I help you today?"), so the caller's FIRST utterance is their
  // reason for calling, NOT a name. The old "first utterance = name" fallback was
  // removed here — capturing it would store an intent phrase as the name. The AI
  // now asks for the name in-conversation, which the askPattern loop above catches.
  return '';
}

// Join a spelled-out name into a word. A caller who answers the name ask with
// "S h a r d e" is SPELLING "Sharde", not giving a six-word name.
// Bug found 2026-08-28 (lead 1044): the >4-token guard in isValidName_ rejected
// the spelled form outright, so a tour-consenting prospect landed with name=""
// even though the AI captured and used the name correctly on the call. Short
// spellings were worse than dropped -- "J o s e" is only 4 tokens, so it PASSED
// the guard and stored the letters verbatim.
// Conservative on purpose: requires 3+ tokens and EVERY token a single letter,
// so real multi-word names ("Juanita Carranza", "Mary Anne Smith") are untouched.
function unspell_(s) {
  const t = String(s || '').trim().replace(/[.,!?\u00bf\u00a1]+$/, '').trim();
  if (!t) return s;
  const toks = t.split(/\s+/);
  if (toks.length < 3) return s;
  if (!toks.every(w => /^[A-Za-z\u00c0-\u00ff]$/.test(w))) return s;
  const joined = toks.join('');
  return joined.charAt(0).toUpperCase() + joined.slice(1).toLowerCase();
}

function isValidName_(s) {
  if (!s) return false;
  const t = String(s).trim().replace(/[.,!?¿¡]+$/, '').trim();
  if (t.length < 2 || t.length > 50) return false;
  if (isWrapUpNotName_(t)) return false;   // D-20261127-04 (lead 200102: "So that'll be all.")
  // Expanded May 21, 2026 after weekly audit found 27 of 33 leads
  // landing with junk names. New rejections cover transfer-intent,
  // resident-status, vendor, and Spanish recovery phrases.
  // Expanded again 2026-10-12 (lead 1296) with Spanish COURTESY and filler. The
  // list was English-weighted: "thanks" was blocked, "gracias" was not, so a
  // caller who answered the name ask with "Gracias." twice - plainly declining -
  // was stored as a prospect named Gracias. Checked before adding: the \b anchor
  // and the first-word-only test mean real names are untouched, so "Yamileth"
  // survives "ya", "Nadia" survives "nada", and "Claudia" survives "claro".
  const junk = /^(sorry|pardon|confused|lost|ready|calling|interested|looking|me|i|quiero|quisiera|necesito|busco|mover|mudarme|mudar|dile|dime|want|wanna|need|yes|no|si|hi|hello|hola|um|uh|please|thanks|thank you|sure|okay|ok|maybe|today|tomorrow|now|here|there|just|nothing|alright|fine|good|great|the|a|an|utilities|utility|rent|price|pricing|available|availability|mhm|yeah|nope|trying|operator|operator answered|current|resident|current resident|hey|mande|qué|qué pasa|valuable|feedback|valuable feedback|speak|somebody|someone|person|human|manager|management|representative|representante|rep|supervisor|gerente|encargado|encargada|agent|agente|leasing|leasing team|office|amazon|delivery|package|ups|usps|fedex|hello there|good morning|good afternoon|good evening|buenos días|buenas tardes|buenas noches|buen día|buenos|gracias|muchas gracias|de nada|bueno|buenas|claro|vale|mande usted|ahorita|igualmente|mucho gusto|por favor|perdón|perdon|disculpe|disculpa|adiós|adios|con permiso|está bien|esta bien|muy bien|nada|pues|entonces|a ver|oiga|oye|regreso|luego|después|despues|nomás|nomas|ándale|andale|órale|orale|not important|not|none|private|unknown|why|important|confidential|anonymous)\b/i;
  // Strip accents (decompose + drop combining marks) so accented affirmations
  // like "Si" are caught by the ASCII block-list. Check raw AND stripped.
  const tAscii = t.toLowerCase().replace(/[áàäâã]/g,'a').replace(/[éèëê]/g,'e').replace(/[íìïî]/g,'i').replace(/[óòöôõ]/g,'o').replace(/[úùüû]/g,'u').replace(/ñ/g,'n');
  if (junk.test(t) || junk.test(tAscii)) return false;
  // Reject unit-code patterns like "D12", "A11", "C24" — those are unit
  // tags from current residents, not caller names.
  if (/^[a-z]\s?\d{1,3}$/i.test(t)) return false;
  // FIX 2026-08-26 (lead 1034: name landed as "in f" from "I'm in f 1").
  // No real name contains a digit, so a digit means we captured a unit
  // designator, not a person. Broader than the rule above, which only fired
  // when the ENTIRE string was a unit code ("D12"), not "apartment 5".
  if (/\d/.test(t)) return false;
  // Same bug, digit-free half: the intro-stripper reduces "I'm in f 1" to
  // "in f" because the capture class stops at the digit, so no digit remains
  // to catch. Callers answer the name question with where they live more
  // often than we assumed. "de" is deliberately NOT in this list - it would
  // reject real surnames like "De La Cruz".
  // Merged 2026-08-28: of|for|with|by|about|number added to the original list.
  if (/^(in|at|on|of|for|from|with|by|about|apt|apto|apartment|apartamento|unit|unidad|building|bldg|edificio|room|number)\b/i.test(t)) return false;
  // Pass 12: a Spanish answer that starts with an article/possessive plus more words is a sentence about the problem
  // ("el refrigerador no funciona"), not a name. Needed now that formal Spanish name asks are recognised.
  if (/^(el|los|las|mi|mis)\s+\S/i.test(t)) return false;
  // Reject any name containing question marks (regular or Spanish inverted).
  // Speech-to-text occasionally prepends "¿" or appends "?"; either signals
  // the transcript treated the utterance as a question, not a name.
  if (/[?¿¡]/.test(t)) return false;
  // Word boundary \b is ASCII-only in JS, so we explicitly anchor with (\s|$)
  // to catch accented Spanish question-starters like "qué" and "cómo".
  if (/^(what|how|is|are|when|where|why|who|do|does|can|could|would|will|should|may|might|qué|cómo|cuándo|dónde|por\s*qué|quién)(\s|$)/i.test(t)) return false;
  // FIX 2026-08-28 (lead 1046: name landed as "relocating from California").
  // The junk list above only tests the FIRST word, so an intent phrase whose
  // first word happens to be novel sails through. Test EVERY token against a
  // tighter set of function/intent words. Tokens of 1 character are skipped so
  // a middle initial ("Mary A Smith") still validates.
  const phrase = /^(from|to|with|about|for|and|the|my|me|near|by|looking|relocating|moving|searching|planning|hoping|checking|coming|arriving|interested|calling|trying|wanting|needing|new|newly|asap)$/i;
  // FIX 2026-10-12 (lead 1257: "And, hopefully, you'll have" was stored as a
  // name). The tokens here carried their punctuation, so the token was "And,"
  // and /^and$/ never matched. Strip punctuation per token before testing.
  const bare = (w) => w.replace(/^[^A-Za-z\u00c0-\u00ff]+|[^A-Za-z\u00c0-\u00ff]+$/g, '');
  if (t.split(/\s+/).some(w => bare(w).length > 1 && phrase.test(bare(w)))) return false;
  if (t.split(/\s+/).length > 4) return false;
  return true;
}

function cleanName_(s) {
  return String(s).trim().replace(/[.,!?¿¡]+$/, '').replace(/^[¿¡]+/, '').trim();
}

// ============================================================
// CALLBACK NUMBER from the caller's own words (D-20261112-22 v36, v37)
// ============================================================
// The lead POST used to store only session.from (Twilio caller ID). When a
// caller gave a different callback number, it lived only in the transcript,
// so the dashboard phone field did not match the number they asked us to use
// (staging test, lead 200040). These helpers read ONLY caller/user turns, so
// a number Leo read (the office line) is never stored as the callback.
// v37: also parse spaced single digits from STT (lead 200043: "6 0 2 9 9 7 2 9 2 8").
function normalizeUsPhone_(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.charAt(0) === '1') return '+1' + digits.slice(1);
  if (digits.length === 10) return '+1' + digits;
  return '';
}

function phonesInText_(text) {
  const t = String(text || '');
  const found = [];
  const push = function (n) { if (n && found.indexOf(n) === -1) found.push(n); };
  const written = /(?:\+?1[\s.-]?)?\(?\b(\d{3})\)?[\s.-]?(\d{3})[\s.-]?(\d{4})\b/g;
  let m;
  while ((m = written.exec(t))) {
    push(normalizeUsPhone_(m[1] + m[2] + m[3]));
  }
  const WORD = {
    zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4', five: '5',
    six: '6', seven: '7', eight: '8', nine: '9',
    cero: '0', uno: '1', dos: '2', tres: '3', cuatro: '4', cinco: '5',
    seis: '6', siete: '7', ocho: '8', nueve: '9'
  };
  const spokenRe = /\b(?:(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)(?:\s+|,)+\s*){9,12}(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\b/gi;
  while ((m = spokenRe.exec(t))) {
    const words = m[0].toLowerCase().split(/[\s,]+/).filter(Boolean);
    const digits = words.map(function (w) { return WORD[w]; }).filter(function (d) { return d; }).join('');
    push(normalizeUsPhone_(digits));
  }
  // v37: Twilio STT on the Window 10 test (lead 200043) wrote the callback as
  // spaced single digits ("6 0 2 9 9 7 2 9 2 8"). The written regex wants
  // 3-3-4 groups and the spoken regex wants word digits, so both missed it
  // and the lead stored the caller ID. Walk number-words and digit tokens
  // and accept a 10-digit run, or 11 digits with a leading 1. Shorter runs
  // (prices, "1,300 a month, 12 month lease", a 9-digit fragment) are ignored.
  const tokens = t.toLowerCase().match(/[a-z]+|\d+/g) || [];
  let run = '';
  const flush = function () {
    push(normalizeUsPhone_(run));
    run = '';
  };
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const d = Object.prototype.hasOwnProperty.call(WORD, tok) ? WORD[tok] : (/^\d+$/.test(tok) ? tok : null);
    if (d != null) run += d;
    else flush();
  }
  flush();
  return found;
}

function extractCallbackNumber_(session) {
  const callerId = normalizeUsPhone_(session && session.from);
  const cbState = session && session.callbackReadback;
  if (cbState && cbState.status === 'caller_id') return callerId || '';
  if (cbState && cbState.number) {
    const n = normalizeUsPhone_(cbState.number);
    if (n) return n;
  }
  const turns = (session && Array.isArray(session.conversation)) ? session.conversation : [];
  let last = '';
  for (let i = 0; i < turns.length; i++) {
    const m = turns[i];
    if (!m || m.role !== 'user') continue;
    const nums = phonesInText_(m.content || '');
    if (nums.length) last = nums[nums.length - 1];
  }
  return last || callerId || '';
}

// ============================================================
// CALLBACK NUMBER READ-BACK (D-20261112-22 v38, preview)
// ============================================================
// Deterministic confirmation after a caller gives a callback number.
// Prompt-only read-back was skipped on the staging test call (Leo went
// straight to "anything else"). This runs before the model and before
// the lead is finalized. It cannot loop: at most two read-back attempts,
// then the call moves on. Zero is spoken as "zero", never "oh".
// Nothing here changes Twilio, Railway, or production.
const CB_EN_DIGITS_ = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const CB_ES_DIGITS_ = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve'];

function callbackPhoneDigits_(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.charAt(0) === '1') return digits.slice(1);
  if (digits.length === 10) return digits;
  return '';
}

function speakDigitGroup_(digits, isSpanish) {
  const words = isSpanish ? CB_ES_DIGITS_ : CB_EN_DIGITS_;
  return String(digits || '').split('').map(function (ch) {
    const i = Number(ch);
    return (i >= 0 && i <= 9) ? words[i] : '';
  }).filter(Boolean).join(' ');
}

function speakPhoneGrouped_(raw, isSpanish) {
  const d = callbackPhoneDigits_(raw);
  if (d.length !== 10) return '';
  return speakDigitGroup_(d.slice(0, 3), isSpanish)
    + '... '
    + speakDigitGroup_(d.slice(3, 6), isSpanish)
    + '... '
    + speakDigitGroup_(d.slice(6), isSpanish);
}

function speakLastFour_(raw, isSpanish) {
  const d = callbackPhoneDigits_(raw);
  if (d.length < 4) return '';
  return speakDigitGroup_(d.slice(-4), isSpanish);
}

function anythingElseQuestion_(isSpanish) {
  return isSpanish
    ? '¿Hay algo más en lo que pueda ayudarle?'
    : 'Is there anything else I can help you with?';
}

function withAnythingElse_(sentence, isSpanish) {
  return String(sentence || '').replace(/[ \t]+$/, '') + ' ' + anythingElseQuestion_(isSpanish);
}

function callbackReadbackLines_(isSpanish) {
  if (isSpanish) {
    return {
      readback: function (spoken) {
        return 'Permítame confirmar. El número es ' + spoken + '. ¿Es correcto?';
      },
      yes: 'Perfecto, muchas gracias. Nuestro equipo le devolverá la llamada a ese número durante el horario de oficina.',
      no: 'No se preocupe. Por favor, repítame el número despacio, comenzando con el código de área.',
      unconfirmed: 'Gracias. Anotaré el número tal como lo tengo, y nuestro equipo también tendrá el número desde el que nos llama.',
      short: 'Creo que me faltaron algunos dígitos. ¿Podría repetirme el número completo, con el código de área?',
      callerId: function (last4) {
        return 'Perfecto, le llamaremos al número desde el que llama, que termina en ' + last4 + '.';
      }
    };
  }
  return {
    readback: function (spoken) {
      return 'Let me make sure I have that right. That\'s ' + spoken + '. Is that correct?';
    },
    yes: 'Perfect, thank you. Our team will call you back at that number during office hours.',
    no: 'No problem. Please say the number again, slowly, starting with the area code.',
    unconfirmed: 'Thank you. I\'ll note the number as best I have it, and our team will also have the number you\'re calling from.',
    short: 'I think I missed a few digits. Could you repeat the full number, including the area code?',
    callerId: function (last4) {
      return 'Great, we\'ll call you back at the number you\'re calling from, ending in ' + last4 + '.';
    }
  };
}

function ensureCallbackReadbackState_(session) {
  if (!session.callbackReadback) {
    session.callbackReadback = { phase: 'idle', number: '', attempts: 0, shortTries: 0, status: null };
  }
  return session.callbackReadback;
}

function callbackReadbackStatus_(session) {
  const cb = session && session.callbackReadback;
  if (!cb || !cb.status) return '';
  if (cb.status === 'confirmed') return 'confirmed';
  if (cb.status === 'unconfirmed') return 'unconfirmed';
  return '';
}

function callbackNotesPrefix_(session, storedPhone) {
  const a = normalizeUsPhone_(storedPhone), b = normalizeUsPhone_(session && session.from);
  if (!(a && b && a !== b)) return '';
  let prefix = 'CALLBACK NUMBER GIVEN: ' + storedPhone + '. Inbound caller ID (the number this call came from) was ' + session.from + '.\n';
  const status = callbackReadbackStatus_(session);
  if (status) {
    prefix = prefix.replace(
      'CALLBACK NUMBER GIVEN: ' + storedPhone + '.',
      'CALLBACK NUMBER GIVEN: ' + storedPhone + ' (' + status + ').'
    );
    if (status === 'unconfirmed') {
      prefix = prefix.replace(/\n$/, ' CALLBACK UNCONFIRMED.\n');
    }
  }
  return prefix;
}

function lastTurnByRole_(session, role) {
  const turns = (session && Array.isArray(session.conversation)) ? session.conversation : [];
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i] && turns[i].role === role) return String(turns[i].content || '');
  }
  return '';
}

function flattenCbText_(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function assistantAskedCallingFromBest_(text) {
  const t = flattenCbText_(text);
  return /\b(number youre calling from|number you are calling from|calling from.{0,60}callback|best (one|number) for a callback|mejor numero.{0,40}llamada|numero.{0,40}devolverle la llamada|numero desde el que)\b/.test(t);
}

function assistantAskedToRepeatOrConfirmNumber_(text) {
  const t = flattenCbText_(text);
  return /\b(say the (best )?number|repeat the (full )?number|starting with the area code|repitame el numero|codigo de area|missed a few digits|faltaron algunos digitos|numero completo)\b/.test(t)
    || /\b(let me make sure i have that right|permitame confirmar|is that correct|es correcto)\b/.test(t);
}

function assistantInCallbackFlow_(text) {
  return assistantAskedCallingFromBest_(text) || assistantAskedToRepeatOrConfirmNumber_(text);
}

function userOfferedCallbackPhrase_(text) {
  const t = flattenCbText_(text);
  return /\b(call me( back)? at|callback number|my (phone |call back )?number is|el numero es|mi numero (es|para)|llameme al|devuelv[ae]me( la llamada)? al)\b/.test(t);
}

function looksLikeOfficeNumberTalk_(text) {
  const t = flattenCbText_(text);
  return /\b(office (number|line|phone)|numero de (la )?oficina|extension|mantenimiento|maintenance line|linea de mantenimiento)\b/.test(t)
    || /\b(what is your number|cual es (el|su) numero)\b/.test(t);
}

function looksLikeNewTopicDuringConfirm_(text) {
  const t = flattenCbText_(text);
  if (phonesInText_(text).length) return false;
  return /\b(price|rent|tour|bedroom|available|hours|apply|application|precio|renta|recorrido|disponible|horario|apartamento|apartment)\b/.test(t);
}

function isCallbackAffirmative_(text) {
  const t = flattenCbText_(text);
  if (!t) return false;
  if (/\b(no|nope|nah|wrong|incorrect|not right|not correct|that is not|thats not|no es|incorrecto|tampoco)\b/.test(t)) return false;
  return /^(um+|uh+|er+|well|ok|okay)?\s*(yes|yeah|yep|yup|yea|correct|right|thats right|that is right|thats correct|that is correct|sounds right|youve got it|you have got it|perfecto|correcto|si|asi es|es correcto|esta bien)\b/.test(t)
    || /\b(yes that is correct|yes thats correct|thats correct|that is correct|es correcto|asi es)\b/.test(t);
}

function isCallbackNegativeOrUnsure_(text) {
  const t = flattenCbText_(text);
  if (!t) return false;
  return /\b(no|nope|nah|wrong|incorrect|not right|not correct|that is not|thats not|try again|not sure|do not think|dont think|i dont know|no se|no es|incorrecto|tampoco|no es correcto|no es asi|no estoy seguro|quiza|maybe)\b/.test(t);
}

function isCallerIdConfirmation_(text) {
  const t = flattenCbText_(text);
  if (/\b(this number is (fine|best|good|ok|okay)|number im calling from|number i am calling from|calling from is (fine|best|good)|este numero (esta bien|es el mejor)|numero desde el que (llamo|llama))\b/.test(t)) {
    return !isCallbackNegativeOrUnsure_(text);
  }
  return isCallbackAffirmative_(text);
}

function incompleteCallbackDigits_(text) {
  if (phonesInText_(text).length) return '';
  const WORD = {
    zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4', five: '5',
    six: '6', seven: '7', eight: '8', nine: '9',
    cero: '0', uno: '1', dos: '2', tres: '3', cuatro: '4', cinco: '5',
    seis: '6', siete: '7', ocho: '8', nueve: '9'
  };
  const tokens = String(text || '').toLowerCase().match(/[a-z]+|\d+/g) || [];
  let run = '';
  let best = '';
  const flush = function () {
    let d = run;
    run = '';
    if (d.length === 11 && d.charAt(0) === '1') d = d.slice(1);
    if (d.length >= 5 && d.length <= 9 && d.length > best.length) best = d;
  };
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const d = Object.prototype.hasOwnProperty.call(WORD, tok) ? WORD[tok] : (/^\d+$/.test(tok) ? tok : null);
    if (d != null) run += d;
    else flush();
  }
  flush();
  return best;
}

function looksLikeShortCallbackAttempt_(text) {
  if (phonesInText_(text).length) return false;
  const d = incompleteCallbackDigits_(text);
  if (!d) return false;
  if (/\b(unit|apto|apartment|apt|ext|extension|bedroom|recamara)\b/i.test(flattenCbText_(text)) && d.length <= 4) return false;
  return true;
}

function lastUserPhone_(text) {
  const nums = phonesInText_(text);
  return nums.length ? nums[nums.length - 1] : '';
}

function turnIsMostlyAPhoneNumber_(text) {
  if (!lastUserPhone_(text)) return false;
  const leftover = flattenCbText_(text)
    .replace(/\b(zero|oh|one|two|three|four|five|six|seven|eight|nine|cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|my|number|is|the|callback|call|me|back|at|please|its|it|el|numero|es|mi|para|al|la|llamada|best|one)\b/g, ' ')
    .replace(/\d+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return leftover.length <= 12;
}

function finishCallbackUnconfirmed_(cb, isSpanish) {
  cb.status = 'unconfirmed';
  cb.phase = 'done';
  return withAnythingElse_(callbackReadbackLines_(isSpanish).unconfirmed, isSpanish);
}

function startOrContinueReadback_(cb, phone, isSpanish) {
  cb.number = phone;
  if (cb.attempts >= 2) return finishCallbackUnconfirmed_(cb, isSpanish);
  cb.attempts += 1;
  cb.phase = 'awaiting_confirm';
  const spoken = speakPhoneGrouped_(phone, isSpanish);
  return callbackReadbackLines_(isSpanish).readback(spoken);
}

function shortCallbackPrompt_(cb, isSpanish) {
  cb.shortTries = (cb.shortTries || 0) + 1;
  if (cb.shortTries > 2) return finishCallbackUnconfirmed_(cb, isSpanish);
  cb.phase = 'awaiting_repeat';
  return callbackReadbackLines_(isSpanish).short;
}

function confirmCallerId_(cb, callerId, isSpanish) {
  const last4 = speakLastFour_(callerId, isSpanish);
  if (!last4) return null;
  cb.status = 'caller_id';
  cb.phase = 'done';
  cb.number = '';
  return withAnythingElse_(callbackReadbackLines_(isSpanish).callerId(last4), isSpanish);
}

function handleCallbackReadback_(session) {
  if (!session) return null;
  const cb = ensureCallbackReadbackState_(session);
  if (cb.phase === 'done') return null;
  const isSpanish = !!session.isSpanish;
  const lines = callbackReadbackLines_(isSpanish);
  const userText = lastTurnByRole_(session, 'user');
  const assistantText = lastTurnByRole_(session, 'assistant');
  const callerId = normalizeUsPhone_(session.from);
  const phone = lastUserPhone_(userText);
  const inFlow = cb.phase !== 'idle' || assistantInCallbackFlow_(assistantText) || userOfferedCallbackPhrase_(userText);
  const officeTalk = looksLikeOfficeNumberTalk_(userText);

  if (cb.phase === 'awaiting_confirm') {
    if (looksLikeNewTopicDuringConfirm_(userText)) return null;
    if (phone && phone !== cb.number) {
      return startOrContinueReadback_(cb, phone, isSpanish);
    }
    if (isCallbackAffirmative_(userText) && !isCallbackNegativeOrUnsure_(userText)) {
      cb.status = 'confirmed';
      cb.phase = 'done';
      return withAnythingElse_(lines.yes, isSpanish);
    }
    if (looksLikeShortCallbackAttempt_(userText)) return shortCallbackPrompt_(cb, isSpanish);
    if (isCallbackNegativeOrUnsure_(userText) || !phone) {
      if (cb.attempts >= 2) return finishCallbackUnconfirmed_(cb, isSpanish);
      cb.phase = 'awaiting_repeat';
      return lines.no;
    }
  }

  if (cb.phase === 'awaiting_repeat') {
    if (phone) return startOrContinueReadback_(cb, phone, isSpanish);
    if (looksLikeShortCallbackAttempt_(userText)) return shortCallbackPrompt_(cb, isSpanish);
    return shortCallbackPrompt_(cb, isSpanish);
  }

  if (officeTalk) return null;

  if (inFlow && !phone && isCallerIdConfirmation_(userText) && assistantAskedCallingFromBest_(assistantText)) {
    return confirmCallerId_(cb, callerId, isSpanish);
  }

  if (phone && !officeTalk) {
    const shouldStart = inFlow || (phone !== callerId && turnIsMostlyAPhoneNumber_(userText));
    if (shouldStart) {
      if (phone === callerId) return confirmCallerId_(cb, callerId, isSpanish);
      return startOrContinueReadback_(cb, phone, isSpanish);
    }
  }

  if (inFlow && !phone && looksLikeShortCallbackAttempt_(userText)) {
    return shortCallbackPrompt_(cb, isSpanish);
  }

  if (inFlow && !phone && isCallbackNegativeOrUnsure_(userText) && assistantAskedCallingFromBest_(assistantText)) {
    cb.phase = 'awaiting_repeat';
    return lines.no;
  }

  return null;
}

function maybeScriptedCallbackReply_(session) {
  const reply = handleCallbackReadback_(session);
  if (!reply) return null;
  const spoken = neverEmptyReply(reply, { isSpanish: session.isSpanish });
  session.conversation = session.conversation || [];
  session.conversation.push({ role: 'assistant', content: spoken });
  session.replyCommitted = true;
  return spoken;
}

// ============================================================
// LOOP GUARD: stall and repeat detection (D-20261112-22 v39, preview)
// ============================================================
// The Nov 12 11:57 AM NMF call looped for 18 minutes: the caller said only
// "Message" and Leo answered "How can I help?" about 60 times. This guard
// maps short keywords to an intent, offers a menu then a message, and hangs
// up after a stall or a 12-minute hard cap. Soft cap is 8 minutes.
//
// The 8 and 12 minute limits are settings with those safe defaults. They
// can be changed here, or overridden on a session for tests. They are not
// Railway variables, and this preview does not change any Railway setting.
//
// The v38 callback read-back (2-attempt cap) always runs before this guard
// and is never replaced by a loop-guard step mid-confirm.
// Nothing here is a production change, a Twilio change, or a test call.
const LOOP_GUARD_SETTINGS = {
  LOOP_SOFT_CAP_MS: 8 * 60 * 1000,
  LOOP_HARD_CAP_MS: 12 * 60 * 1000
};

function loopGuardCaps_(session) {
  const dSoft = 8 * 60 * 1000;
  const dHard = 12 * 60 * 1000;
  const src = Object.assign({}, LOOP_GUARD_SETTINGS, (session && session.loopGuardCaps) || {});
  let soft = Number(src.LOOP_SOFT_CAP_MS);
  let hard = Number(src.LOOP_HARD_CAP_MS);
  if (!Number.isFinite(soft) || soft <= 0) soft = dSoft;
  if (!Number.isFinite(hard) || hard <= 0) hard = dHard;
  if (hard <= soft) hard = soft + 4 * 60 * 1000;
  return { LOOP_SOFT_CAP_MS: soft, LOOP_HARD_CAP_MS: hard };
}

function loopGuardNow_(session, nowMs) {
  if (nowMs != null && Number.isFinite(Number(nowMs))) return Number(nowMs);
  if (session && session.loopGuardNow != null && Number.isFinite(Number(session.loopGuardNow))) {
    return Number(session.loopGuardNow);
  }
  return Date.now();
}

function normalizeLoopText_(text) {
  const words = String(text || '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const collapsed = [];
  for (let i = 0; i < words.length; i++) {
    if (collapsed.length && collapsed[collapsed.length - 1] === words[i]) continue;
    collapsed.push(words[i]);
  }
  return collapsed.join(' ');
}

function loopGuardWordCount_(text) {
  const n = normalizeLoopText_(text);
  return n ? n.split(' ').length : 0;
}

function looksUnintelligible_(text) {
  const norm = normalizeLoopText_(text);
  if (!norm) return true;
  const tokens = norm.split(' ');
  const filler = /^(uh+|um+|umm+|hmm+|mmm+|ah+|er+|huh+|eh+|what|sorry|pardon|noise|zzz+|huh|i+)$/;
  return tokens.every(function (w) { return filler.test(w) || /^\d+$/.test(w); });
}

// D-20261123-01 fix 4 (lead 200116): residents and other non-lead callers leave
// their message for Viola, not "the team".
const LOOP_GUARD_VIOLA_EN_ = {
  B: "Let me take a message so Viola can call you back. What's your first name?",
  soft: 'Just so you know, I can take a message for Viola or connect you with the office.',
  askMessage: 'Thanks. And what would you like me to tell Viola?',
  Bnamed: 'Let me take a message so Viola can call you back. What would you like me to tell her?',
  savedClose: "Thank you{NAME}. I have your message, and I'll pass it to Viola. She'll call you back at the number you're calling from during office hours. Goodbye."
};
const LOOP_GUARD_VIOLA_ES_ = {
  B: 'Permítame tomar un mensaje para que Viola le devuelva la llamada. ¿Cuál es su nombre?',
  soft: 'Solo para que lo sepa, puedo tomar un mensaje para Viola o comunicarle con la oficina.',
  askMessage: 'Gracias. ¿Qué desea que le diga a Viola?',
  Bnamed: 'Permítame tomar un mensaje para que Viola le devuelva la llamada. ¿Qué desea que le diga?',
  savedClose: 'Gracias{NAME}. Tengo su mensaje y se lo paso a Viola, y ella le devolverá la llamada al número desde el que llama en horario de oficina. Adiós.'
};
function loopGuardLines_(isSpanish, session) {
  const base = loopGuardLinesBase_(isSpanish);
  if (session && messageForViola_(session)) return Object.assign({}, base, isSpanish ? LOOP_GUARD_VIOLA_ES_ : LOOP_GUARD_VIOLA_EN_);
  return base;
}
function loopGuardLinesBase_(isSpanish) {
  if (isSpanish) {
    return {
      A: 'Puedo ayudarle con precios, disponibilidad, programar una visita o tomar un mensaje para nuestro equipo. ¿Qué le gustaría?',
      B: 'Permítame tomar un mensaje para que nuestro equipo le devuelva la llamada. ¿Cuál es su nombre?',
      C: 'Estoy teniendo dificultades para escucharle, así que nuestro equipo le devolverá la llamada al número desde el que llama. También puede comunicarse con nuestra oficina en horario de oficina. Gracias por llamar. Adiós.',
      soft: 'Solo para que lo sepa, puedo tomar un mensaje para nuestro equipo o comunicarle con la oficina.',
      message: 'Claro. ¿Me puede dar su nombre?',
      nameAgain: '¿Me puede dar su nombre, por favor?',
      // D-20261120 fix 1: once a name is captured, never ask for it again.
      askMessage: 'Gracias. ¿Qué desea que le diga al equipo?',
      askCallback: '¿Es este el mejor número para devolverle la llamada?',
      Bnamed: 'Permítame tomar un mensaje para que nuestro equipo le devuelva la llamada. ¿Qué desea que le diga al equipo?',
      savedClose: 'Gracias{NAME}. Tengo su mensaje y se lo paso al equipo, y le devolverán la llamada al número desde el que llama en horario de oficina. Adiós.',
      price: 'Puedo ayudarle con nuestros precios actuales, con luz, agua, drenaje y basura incluidos. ¿Qué tamaño busca, de una, dos o tres recámaras?',
      tour: 'Puedo ayudarle a programar una visita. ¿Desea que le envíe el enlace para reservar un recorrido?',
      bye: 'Gracias por llamar. Adiós.'
    };
  }
  return {
    A: 'I can help with prices, availability, scheduling a tour, or taking a message for our team. Which would you like?',
    B: "Let me take a message so our team can call you back. What's your first name?",
    C: "I'm having trouble hearing you, so I'll have our team call you back at the number you're calling from. You can also reach our office during office hours. Thank you for calling, goodbye.",
    soft: 'Just so you know, I can take a message for our team or connect you with the office.',
    message: 'Of course. Can I get your first name?',
    nameAgain: "Sorry, what's your first name?",
    // D-20261120 fix 1: once a name is captured, never ask for it again.
    askMessage: 'Thanks. And what would you like me to tell the team?',
    askCallback: "Is the number you're calling from the best one for a callback?",
    Bnamed: 'Let me take a message so our team can call you back. What would you like me to tell them?',
    savedClose: "Thank you{NAME}. I have your message, and I'll pass it to the team. They'll call you back at the number you're calling from during office hours. Goodbye.",
    price: 'I can help with our current prices, with electric, water, sewer and trash included. Which bedroom size are you interested in, the one, two, or three bedroom?',
    tour: 'I can help you schedule a tour. Would you like me to text you the tour link?',
    bye: 'Thank you for calling. Goodbye.'
  };
}

// ============================================================
// D-20261123-01 fix 2 (F-20260911-02 repeat; leads 200106, 200111, 200114,
// 200117): is the office open RIGHT NOW? Weekly schedule per property, in
// America/Phoenix time (no daylight saving, always UTC-7). Same hours as
// OFFICE_HOURS above. D-20261123-03: OFFICE_HOLIDAYS days are closed all day,
// and "it opens ..." skips them. The message offer is always made either way.
// ============================================================
const PHX_OFFSET_MS_ = -7 * 3600 * 1000;
// D-20261214-05: HOUR_WORDS_EN_ and HOUR_WORDS_ES_ now live next to OFFICE_HOURS at the top of this file.
function officeStatusNow_(property, nowMs) {
  const key = hoursPropertyKey_(property) || 'nmf';
  const sch = (OFFICE_HOURS[key] || OFFICE_HOURS.nmf).schedule;
  const d = new Date((nowMs == null ? Date.now() : Number(nowMs)) + PHX_OFFSET_MS_);
  const day = d.getUTCDay();               // 0 Sun .. 6 Sat, Phoenix local
  const h = d.getUTCHours() + d.getUTCMinutes() / 60;
  const holidayAt_ = (add) => { const x = new Date(d.getTime() + add * 86400000); return officeHolidayOn_(key, x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()); };
  const holiday = holidayAt_(0);
  const openRange = holiday ? null : ((day >= 1 && day <= 5) ? sch.weekday : (day === 6 ? sch.saturday : sch.sunday));
  const inR = (r) => !!r && h >= r[0] && h < r[1];
  if (inR(openRange)) {
    return { state: 'open', en: 'Right now the office is open, until ' + HOUR_WORDS_EN_[openRange[1]] + '.', es: 'En este momento la oficina está abierta, hasta ' + HOUR_WORDS_ES_[openRange[1]] + '.' };
  }
  if (!holiday && day >= 1 && day <= 5 && inR(sch.weekdayAppt) && sch.apptNowEn) {
    return { state: 'appointment', en: sch.apptNowEn, es: sch.apptNowEs };
  }
  // Closed: when does it open next?
  let nextEn = '', nextEs = '';
  for (let add = 0; add <= 7 && !nextEn; add++) {
    const dd = (day + add) % 7;
    const r = (dd >= 1 && dd <= 5) ? sch.weekday : (dd === 6 ? sch.saturday : sch.sunday);
    if (!r) continue;
    if (add === 0 && (holiday || h >= r[0])) continue;
    if (add > 0 && holidayAt_(add)) continue;
    const names = sch.daysEn, namesEs = sch.daysEs;
    const whenEn = add === 0 ? 'today' : (add === 1 ? 'tomorrow' : names[dd]);
    const whenEs = add === 0 ? 'hoy' : (add === 1 ? 'mañana' : namesEs[dd]);
    nextEn = ' It opens ' + whenEn + ' at ' + HOUR_WORDS_EN_[r[0]] + '.';
    nextEs = ' Abre ' + whenEs + ' ' + hourAtEs_(r[0]) + '.';
  }
  if (holiday) {
    return { state: 'holiday', holiday: holiday.key, en: 'Today the office is closed all day for ' + holiday.en + '.' + nextEn, es: 'Hoy la oficina está cerrada todo el día por ' + holiday.es + '.' + nextEs };
  }
  const satNote = (day === 6 && sch.saturdayAppt) ? { en: sch.satNoteEn, es: sch.satNoteEs } : { en: '', es: '' };
  return { state: 'closed', en: 'Right now the office is closed.' + satNote.en + nextEn, es: 'En este momento la oficina está cerrada.' + satNote.es + nextEs };
}
function officeStatusLine_(session, isSpanish, nowMs) {
  const st = officeStatusNow_((session && session.property) || null, nowMs != null ? nowMs : loopGuardNow_(session));
  return isSpanish ? st.es : st.en;
}

// ---------- D-20261207-01 (STAGED): open-now truth guard ----------
// A sentence that says the office is open right now / today / until a time. The weekly hours sentence ("Our office is open Monday
// through Friday, nine A M to five P M ...") does not match. Input is lowercase with no accents (normalizeLoopText_ style, but apostrophes
// are removed first). Never rewrites a sentence about maintenance or extension three (the emergency line is always available).
const OPEN_NOW_CLAIM_EN_ = /\b(office|leasing office|front desk|we|were|we are)\b[^.?!]{0,25}\b(is|are|re)?\s*(currently |now |still )?open (right now|now|at the moment|today|until|till|for walk ?ins|and ready)\b|\bright now,? (the |our )?(leasing )?office is open\b|\b(the |our )?(leasing )?office is open right now\b|\b(office|front desk|we)\b[^.?!]{0,12}\b(is|are|re) (currently|now|still) open\b/;
const OPEN_NOW_CLAIM_ES_ = /\b(en este momento|ahora mismo|ahorita|actualmente)\b[^.?!]{0,40}\b(oficina|estamos|atendemos)\b[^.?!]{0,25}\b(abiert[ao]s?|atend\w+)\b|\bla oficina (esta|se encuentra) (abierta|atendiendo) (ahora|en este momento|ahorita|hoy|hasta)\b|\bestamos abiert[ao]s (ahora|en este momento|ahorita|hoy|hasta)\b/;
function openNowTruthState_(session, opts) {
  opts = opts || {};
  const nowMs = (opts.nowMs != null) ? opts.nowMs : loopGuardNow_(session);
  return officeStatusNow_((session && session.property) || opts.property || null, nowMs);
}
function sentenceClaimsOpenNow_(sentence) {
  const flat = String(sentence || '').toLowerCase().replace(/[’']/g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s?.!,]/g, ' ').replace(/\s+/g, ' ');
  if (/\b(maintenance|mantenimiento)\b|\b(extension|extension) (three|3|tres)\b/.test(flat)) return false;
  return OPEN_NOW_CLAIM_EN_.test(flat) || OPEN_NOW_CLAIM_ES_.test(flat);
}
function enforceOpenNowTruth_(spoken, session, opts) {
  if (!OPEN_NOW_GUARD_ON_) return spoken;
  try {
    opts = opts || {};
    const text = String(spoken || '');
    if (!text) return spoken;
    const st = openNowTruthState_(session, opts);
    if (st.state === 'open') return spoken;
    const sents = splitSentences_(text);
    if (!sents.some(sentenceClaimsOpenNow_)) return spoken;
    const es = replyIsSpanish_(text, !!(opts.isSpanish || (session && session.isSpanish)));
    const status = es ? st.es : st.en;
    const out = [];
    let placed = false;
    for (const sn of sents) {
      if (sentenceClaimsOpenNow_(sn)) {
        if (!placed) { out.push(status); placed = true; }
        // The false sentence also carried the weekly hours: keep the official weekly hours (once) so the caller still hears them.
        if (/\b(monday through friday|lunes a viernes)\b/i.test(sn)) {
          const hk = hoursPropertyKey_((session && session.property) || opts.property || null) || 'nmf';
          const hrs = (OFFICE_HOURS[hk] || OFFICE_HOURS.nmf)[es ? 'es' : 'en'];
          if (hrs && !sents.some(x => x !== sn && /\b(monday through friday|lunes a viernes)\b/i.test(x))) out.push(hrs);
        }
        continue;
      }
      out.push(sn);
    }
    let result = out.join(' ');
    // Keep the caller moving: if no sentence offers a message, offer one (never a transfer or an extension).
    if (!/\b(message|mensaje|recado)\b/i.test(result)) {
      const who = messageForViola_(session) ? 'Viola' : (es ? 'el equipo' : 'the team');
      result += es ? ' Con gusto le tomo un mensaje para ' + who + '.' : ' I can take a message for ' + who + '.';
    }
    return result;
  } catch (e) { console.error('D-20261207-01 guard skipped:', e && e.message); return spoken; }
}
function openNowTruthHint_(conversation, opts) {
  if (!OPEN_NOW_GUARD_ON_) return '';
  try {
    opts = opts || {};
    const nowMs = (opts.nowMs != null) ? opts.nowMs : Date.now();
    const st = officeStatusNow_(opts.property || null, nowMs);
    if (st.state === 'open') return '';
    const line = opts.isSpanish ? st.es : st.en;
    return '\n\nOFFICE STATUS RIGHT NOW (D-20261207-01, true for this whole turn): "' + line + '" The office is NOT open right now. NEVER say the office is open, open right now, or open until a time, and never give the office extension as a way to reach someone right now. If the caller asks for the office, a person, or a staff member by name, say the status line, then offer to take a message. Read the weekly hours only if the caller asks for hours. Emergency maintenance stays on the Maintenance line, extension three.';
  } catch (e) { return ''; }
}
// Who the message is for: Viola for residents and other non-lead callers, the team otherwise.
function messageForViola_(session) {
  try { return !!(session && classifyNonLeadCall_(session.conversation || [])); } catch (e) { return false; }
}
// Has Leo (the guard OR the model) already read the office line on this call?
function officeLineAlreadyGiven_(sessionOrConversation) {
  const conv = Array.isArray(sessionOrConversation) ? sessionOrConversation : ((sessionOrConversation && sessionOrConversation.conversation) || []);
  if (!Array.isArray(sessionOrConversation) && sessionOrConversation && sessionOrConversation.loopGuard && sessionOrConversation.loopGuard.officeHandoffGiven) return true;
  const phoneLine = conv.some(m => m && m.role === 'assistant' && /(2928|two nine two eight)/i.test(String(m.content || '')) && !/(extension|extensi[oó]n) (three|3|tres)\b/i.test(String(m.content || '')));
  // D-20261124-14: the first manager handoff no longer recites the office number.
  const nameFirstHandoff = conv.some(m => m && m.role === 'assistant' && /(what's your first name, and what's it about\?|de qué se trata\?)/i.test(String(m.content || '')));
  return phoneLine || nameFirstHandoff;
}

function officeHandoffLine_(session, isSpanish, nowMs, opts) {
  opts = opts || {};
  const property = (session && session.property) || {};
  const viola = messageForViola_(session);
  const status = officeStatusLine_(session, isSpanish, nowMs);
  // D-20261124-14: ask for the name first, say whether the office is open
  // right now, and give weekly hours only when the caller asked for them.
  // A second ask never repeats hours; see officeSecondAskLine_.
  const whoEn = viola ? 'Viola' : 'the team';
  const whoEs = viola ? 'Viola' : 'el equipo';
  const hoursEn = opts.includeHours ? (' ' + formatHoursStatement_(property.hours || '', 'en')) : '';
  const hoursEs = opts.includeHours ? (' ' + formatHoursStatement_(property.hours_es || property.hours || '', 'es')) : '';
  // D-20261201-02 D: office open = the number and extension one every time, then the message offer.
  const extLine = humanExtLine_(session, isSpanish, nowMs);
  if (extLine) {
    if (isSpanish) return 'Claro. ' + status + hoursEs + ' ' + extLine + ' O, si prefiere, le tomo un mensaje para ' + whoEs + '. ¿Me puede dar su nombre y decirme de qué se trata?';
    return 'Of course. ' + status + hoursEn + ' ' + extLine + " Or I can take a message for " + whoEn + ". What's your first name, and what's it about?";
  }
  if (isSpanish) {
    return 'Claro. Puedo tomarle un mensaje para ' + whoEs + '. ' + status + hoursEs + ' ¿Me puede dar su nombre y decirme de qué se trata?';
  }
  return 'Of course. I can take a message for ' + whoEn + '. ' + status + hoursEn + " What's your first name, and what's it about?";
}

// D-20261123-01 fix 2 (lead 200114): a second ask for a person, after the office
// line was already given, goes STRAIGHT to the message. Never the number and the
// hours again. Says whether the office is open right now.
function officeSecondAskLine_(session, isSpanish, nowMs) {
  const viola = messageForViola_(session);
  const status = officeStatusLine_(session, isSpanish, nowMs);
  const named = !!loopGuardCapturedName_(session) || !nameAskAllowed_(session);   // D-20261127-04 cap
  const extLine = humanExtLine_(session, isSpanish, nowMs);   // D-20261201-02 D: every time while the office is open
  if (extLine) {
    if (isSpanish) return status + ' ' + extLine + ' O le tomo el mensaje ahora mismo para que ' + (viola ? 'Viola' : 'el equipo') + ' le devuelva la llamada. ' + (named ? '¿Qué desea que le diga' + (viola ? ' a Viola' : ' al equipo') + '?' : '¿Me puede dar su nombre?');
    return status + ' ' + extLine + " Or I'll take your message right now so " + (viola ? 'Viola' : 'the team') + ' can call you back. ' + (named ? 'What would you like me to tell ' + (viola ? 'Viola' : 'them') + '?' : 'Can I get your first name?');
  }
  if (isSpanish) {
    return status + ' Le tomo el mensaje ahora mismo para que ' + (viola ? 'Viola' : 'el equipo') + ' le devuelva la llamada. ' + (named ? '¿Qué desea que le diga' + (viola ? ' a Viola' : ' al equipo') + '?' : '¿Me puede dar su nombre?');
  }
  return status + " I'll take your message right now so " + (viola ? 'Viola' : 'the team') + ' can call you back. ' + (named ? 'What would you like me to tell ' + (viola ? 'Viola' : 'them') + '?' : 'Can I get your first name?');
}

// ============================================================
// D-20261127-04 (STAGED): name-loop fix and availability / waitlist offer.
// ============================================================
// Name loop (lead 200102, Nov 19 2026 about 2:06 PM AZ). Leo said its closing
// line, the caller said "Okay.", and the loop guard's message flow treated that
// as a no-progress turn with the name still missing ("L period v period l v"
// failed isValidName_), so it asked "Sorry, what's your first name?" again.
// Nothing in the guard knew Leo had already said goodbye. On Nov 19 there was
// no cap at all, so it asked 4 times; with D-20261120 fix 1 it still asked once
// after goodbye, then stored the caller's "So that'll be all." as the name and
// asked for the callback number again. The fix:
// 1. After Leo's goodbye, a short wrap-up from the caller ("okay", "that's it",
//    a name fragment, noise) gets one short goodbye and the call ends. A real
//    new question still goes to the AI, which may answer but may not ask the name.
// 2. Name asks are capped at NAME_ASK_CAP_ (2) per call, across the guard's
//    scripted lines and the AI's own lines. Past the cap Leo takes the message
//    without a name (graceful fallback).
// 3. Wrap-up phrases ("that'll be all", "that's it") are never stored as a name.
// LEO_NAME_LOOP_FIX=false turns all three off (pre-D-20261127-04 behaviour).
const NAME_LOOP_FIX_ON_ = process.env.LEO_NAME_LOOP_FIX !== 'false';
const NAME_ASK_CAP_ = 2;
const NAME_ASK_ANY_RE_ = /(may i (get|have|ask) your (first )?name|can i (get|grab|have) your (first )?name|what(?:'s| is) your (first )?name|your (first )?name,? please|who am i speaking (with|to)|(?:me )?(?:puede|podr[ií]a|pudiera) (?:dar|decir|proporcionar)(?:me)? su (?:primer )?nombre|cu[aá]l es su (?:primer )?nombre|su (?:primer )?nombre,? por favor|(?:me )?(?:da|dice) su (?:primer )?nombre|c[oó]mo se llama usted)/i;
const LEO_GOODBYE_RE_ = /(looking forward to (meeting|hearing from|seeing|talking (to|with)) you|reach out anytime by call or text|espero conocerle|\bgoodbye\b|\bbye\b|adi[oó]s\b|have a (great|good|nice|wonderful) (day|night|evening|afternoon|weekend)|que tenga (un )?(buen|excelente|lindo) d[ií]a)/i;
const WRAP_UP_RE_ = /^(so |well |ok |okay |alright |yeah |no |um |uh )*(ok|okay|okey|alright|all right|thanks|thank you|thank you so much|thanks so much|bye|bye bye|goodbye|that'?s it|that is it|that'?s all|that is all|that'?ll be all|that will be all|that'?d be all|that'?s everything|nothing|nothing else|no thanks|no thank you|i'?m good|i'?m done|we'?re good|got it|cool|perfect|great|sounds good|have a good (one|day)|you too|gracias|muchas gracias|adios|es todo|eso es todo|eso seria todo|nada|nada mas|esta bien|bueno|perfecto|igualmente)( (man|ma'?am|sir|then|bye|thanks|thank you|gracias|adios|for now))*$/;

function isNameAsk_(text) {
  const t = String(text || '');
  if (/\bspell\b|deletrear/i.test(t)) return false;
  if (NAME_ASK_ANY_RE_.test(t)) return true;
  // Any other question about the caller's name ("can you tell me your first name so ...?",
  // "your first name is L-V, correct?"). Checked per sentence so "Thanks, Maria. Any questions?" never counts.
  return String(t).split(/(?<=[.?!])\s+/).some(x => /[?¿]/.test(x) && /\b(your (first )?name|su (primer )?nombre)\b/i.test(x));
}
function nameAskCount_(session) {
  const turns = (session && Array.isArray(session.conversation)) ? session.conversation : [];
  let n = 0;
  for (let i = 0; i < turns.length; i++) {
    if (turns[i] && turns[i].role === 'assistant' && isNameAsk_(turns[i].content)) n++;
  }
  return n;
}
// Has Leo already said its closing line on this call? (The opening greeting
// never matches: it has no bye / goodbye / looking forward to meeting you.)
function leoSaidGoodbye_(session) {
  const turns = (session && Array.isArray(session.conversation)) ? session.conversation : [];
  for (let i = 0; i < turns.length; i++) {
    const m = turns[i];
    if (m && m.role === 'assistant' && LEO_GOODBYE_RE_.test(String(m.content || '').replace(/\[cut off by caller\]/g, ''))) return true;
  }
  return false;
}
// May Leo ask for the caller's name on this turn?
function nameAskAllowed_(session) {
  if (!NAME_LOOP_FIX_ON_) return true;
  if (leoSaidGoodbye_(session)) return false;
  return nameAskCount_(session) < NAME_ASK_CAP_;
}
function isWrapUpUtterance_(text) {
  const norm = normalizeLoopText_(text);
  if (!norm) return true;
  // The caller is not done: "wait", "one more thing", "actually...".
  if (/\b(wait|hold on|hang on|one more|another question|actually|question|espere|espera|otra pregunta|una pregunta|una cosa mas)\b/.test(norm)) return false;
  if (looksUnintelligible_(text)) return true;
  if (WRAP_UP_RE_.test(norm)) return true;
  if (/[?¿]/.test(String(text || ''))) return false;
  // Short fragment with no request in it ("LV, man.", "L v."): not a new question.
  if (loopGuardWordCount_(text) <= 3 && !broaderLoopIntent_(text) && !loopGuardKeywordIntent_(text)) return true;
  return false;
}
// A wrap-up phrase is never a name ("So that'll be all." on lead 200102).
function isWrapUpNotName_(s) {
  if (!NAME_LOOP_FIX_ON_) return false;
  const norm = normalizeLoopText_(s);
  return !!norm && WRAP_UP_RE_.test(norm);
}
// After Leo's goodbye: a wrap-up turn gets one short goodbye and the call ends
// (the lead is saved as usual by the guard's hang-up path).
function postGoodbyeIntercept_(session, nowMs) {
  if (!NAME_LOOP_FIX_ON_ || !session) return null;
  if (!leoSaidGoodbye_(session)) return null;
  if (inActiveCallbackReadback_(session)) return null;
  const userText = lastTurnByRole_(session, 'user');
  // D-20261211-01 (off unless LEO_CALLBACK_ASK_CAP=true): Leo has already said goodbye twice and the caller is still talking without a
  // new request (call 200211 went on for 6 more goodbyes): one kind closing line, then the call ends.
  const repeatBye = !isWrapUpUtterance_(userText) && CALLBACK_ASK_CAP_ON_ && goodbyeCount_(session) >= 2 && !postGoodbyeRealRequest_(userText, session);
  if (!isWrapUpUtterance_(userText) && !repeatBye) return null;
  const g = ensureLoopGuardState_(session, nowMs);
  const lines = loopGuardLines_(!!session.isSpanish, session);
  const spoken = commitLoopGuardReply_(session, repeatBye ? repeatGoodbyeCloseLine_(session) : lines.bye, {});
  if (repeatBye) console.log('Repeated goodbye closed (D-20261211-01): goodbyes=' + goodbyeCount_(session));
  g.saveRequested = true;
  g.hungUp = true;
  g.lastStep = 'goodbye';
  g.userTurns = userTurnCount_(session);
  logLoopGuardStep_(session, repeatBye ? 'post_goodbye_repeat_close' : 'post_goodbye_close');
  return { spoken: spoken, intercepted: repeatBye ? 'post_goodbye_repeat_close' : 'post_goodbye_close', hungUp: true, leadSnapshot: null };
}
// AI reply filter: past the cap, or after goodbye, drop the name-ask sentence.
// If nothing is left, ask for the message (or say goodbye after goodbye).
function capNameAsks_(spoken, session, opts) {
  if (!NAME_LOOP_FIX_ON_ || !session) return spoken;
  if (!isNameAsk_(spoken) || nameAskAllowed_(session)) return spoken;
  const isSpanish = !!(opts && opts.isSpanish) || !!session.isSpanish;
  const parts = String(spoken).split(/(?<=[.?!])\s+/);
  const kept = parts.filter(x => !isNameAsk_(x)).join(' ').trim();
  console.log('Name ask capped (D-20261127-04): asks=' + nameAskCount_(session) + ' goodbye=' + leoSaidGoodbye_(session));
  if (kept && /[a-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00f1]{3}/i.test(kept) && !/^(got it|thanks|thank you|gracias|perfect|perfecto|okay|ok)[.!]?$/i.test(kept)) return kept;
  const lines = loopGuardLines_(isSpanish, session);
  if (leoSaidGoodbye_(session)) return lines.bye;
  return loopGuardHasMessage_(session) ? lines.askCallback : lines.askMessage;
}

// ---- Availability and waitlist ------------------------------------------------
// When the caller asks about a unit type (studio, 1, 2 or 3 bedroom), a
// per-turn hint tells the AI, from the SAME live content store the prompt's
// UNITS block uses (content-api.php available_types / unit status), whether
// that type is available now, and if not, to offer the waiting list. If the
// caller says yes to the waiting list (or asks to be put on it), the lead POST
// carries "WAITLIST:" in notes and ai_action with the unit type and property,
// plus bedrooms (1/2/3). Status stays as before (the dashboard Waitlist tab is
// status 'waitlist', which also stops follow-up texts), unless Railway
// LEO_WAITLIST_STATUS=true. LEO_WAITLIST_OFFER=false turns the hint and the
// tagging off.
const WAITLIST_OFFER_ON_ = process.env.LEO_WAITLIST_OFFER !== 'false';
const WAITLIST_STATUS_ON_ = process.env.LEO_WAITLIST_STATUS === 'true';
const WL_LABEL_EN_ = { studio: 'studio', '1br': 'one bedroom', '2br': 'two bedroom', '3br': 'three bedroom' };
const WL_LABEL_ES_ = { studio: 'estudio', '1br': 'una recámara', '2br': 'dos recámaras', '3br': 'tres recámaras' };
const WL_OFFER_EN_ = 'Those do open up as people move out, so I can add you to our waiting list and have our team reach out the moment one becomes available. Would you like me to add you?';
const WL_OFFER_ES_ = 'Esas unidades se desocupan cuando alguien se muda, así que puedo agregarle a nuestra lista de espera para que nuestro equipo le avise en cuanto haya una disponible. ¿Desea que le agregue?';

function unitTypeInText_(text) {
  const f = normalizeLoopText_(text);
  if (!f) return '';
  if (/\b(studio|studios|efficiency|estudio|estudios)\b/.test(f)) return 'studio';
  if (/\b(3|three|tres)\s*(bed(room)?s?|br|bd|recamaras?|cuartos?|habitacion(es)?|dormitorios?)\b/.test(f)) return '3br';
  if (/\b(2|two|dos)\s*(bed(room)?s?|br|bd|recamaras?|cuartos?|habitacion(es)?|dormitorios?)\b/.test(f)) return '2br';
  if (/\b(1|one|una|un)\s*(bed(room)?s?|br|bd|recamaras?|cuartos?|habitacion(es)?|dormitorios?)\b/.test(f)) return '1br';
  return '';
}
function propertyKeyInText_(text) {
  const f = normalizeLoopText_(text);
  if (/\b(windsong|wind song)\b/.test(f)) return 'windsong';
  if (/\b(nmfa|nmf|north mountain|foothills)\b/.test(f)) return 'nmfa';
  return '';
}
function propertyByKey_(key) {
  if (typeof PROPERTIES === 'undefined') return null;
  return Object.values(PROPERTIES).find(p => p && p.key === key) || null;
}
// 'available' | 'coming_soon' | 'unavailable' | 'confirm_office', from the live store.
function unitAvailabilityKind_(propertyKey, type, content) {
  const CCx = content || (typeof CONTENT_CACHE !== 'undefined' ? CONTENT_CACHE : null);
  const P = CCx && CCx.properties && CCx.properties[propertyKey];
  if (!P) return 'confirm_office';
  const PUT = P.unit_types || {};
  const u = PUT[type];
  if (!u) return 'unavailable';
  // A type the store marks not available and not quotable (studios today) is a known "no", even on the baseline list.
  if (!u.quotable && String(u.status || '') !== 'available') return 'unavailable';
  const AVAIL = Array.isArray(P.available_types) ? P.available_types : Object.keys(PUT).filter(t => PUT[t] && PUT[t].quotable);
  const kind = unitPromptKind_(u, type, AVAIL, isUsingFallbackContent(CCx));
  if (type === 'studio' && kind !== 'available' && kind !== 'confirm_office') return 'unavailable';
  return kind;
}
function availableTypesNow_(propertyKey, content) {
  return ['1br', '2br', '3br', 'studio'].filter(t => unitAvailabilityKind_(propertyKey, t, content) === 'available');
}
function availabilityWaitlistHint_(conversation, opts) {
  opts = opts || {};
  if (!WAITLIST_OFFER_ON_) return '';
  const lastUser = recentUserTurns_(conversation, 1).join(' ');
  const type = unitTypeInText_(lastUser);
  if (!type) return '';
  const key = propertyKeyInText_(lastUser) || (opts.property && opts.property.key) || '';
  const prop = propertyByKey_(key);
  if (!prop) return '';
  const kind = unitAvailabilityKind_(key, type, opts.content);
  const es = !!opts.isSpanish;
  const labelEn = WL_LABEL_EN_[type], labelEs = WL_LABEL_ES_[type];
  const pname = prop.name || key;
  const head = '\n\nTHIS TURN ONLY (availability, live price list): the caller asked about the ' + labelEn + ' at ' + pname + '. ';
  const lang = es ? ' Reply in Spanish, formal usted only.' : '';
  const noPromo = ' Never mention specials, concessions or discounts. Describe utilities only with the UNITS list wording (electric, water, sewer and trash included).';
  if (kind === 'available') {
    return head + 'It is AVAILABLE NOW. Say that clearly in your answer (English: "Yes, the ' + labelEn + ' is available right now." Spanish: "Sí, la de ' + labelEs + ' está disponible en este momento."), give its price from the UNITS list if they asked or you have not said it, then offer the tour. Do not offer the waiting list for this type.' + noPromo + lang;
  }
  if (kind === 'confirm_office') {
    return head + 'The live list could not be loaded, so do not say it is available: never say "we have" it, "it is available", "tenemos" or "disponible(s)" about it. Say: "Let me have the office confirm current availability for you." / "Permítame pedirle a la oficina que le confirme la disponibilidad actual." Then offer the waiting list so the team reaches out: "' + (es ? WL_OFFER_ES_ : WL_OFFER_EN_) + '"' + noPromo + lang;
  }
  // D-20261228-03 (CD-46 N7): the NMFA studio is $1,000 a month. The store still marks it not
  // quotable, so the old hint said "not available" and "do not quote a price", which contradicted
  // the studio line in the UNITS list. Now: give the price, call to confirm availability, waitlist if not confirmed open.
  if (key === 'nmfa' && type === 'studio' && kind !== 'available') {
    const stu = (((opts.content || (typeof CONTENT_CACHE !== 'undefined' ? CONTENT_CACHE : null)) || {}).properties || {}).nmfa;
    const su = stu && stu.unit_types && stu.unit_types.studio;
    const sp = nmfaStudioSpoken_(su) || 'one thousand dollars';
    if (es) {
      return head + 'El estudio en North Mountain Foothills cuesta ' + sp.replace('one thousand dollars', 'mil dólares') + ' al mes, con luz, agua, drenaje y basura incluidos, 500 pies cuadrados. No diga que el estudio está disponible. Diga el precio y luego: "Llame para confirmar la disponibilidad actual." Si la oficina no confirma que hay un estudio abierto, ofrezca la lista de espera en este mismo turno: "' + WL_OFFER_ES_ + '" Nunca prometa una fecha.' + noPromo + lang;
    }
    return head + 'The North Mountain Foothills studio is ' + sp + ' a month, with electric, water, sewer and trash included, 500 square feet. Do not say the studio is available. Say the price, then: "Call to confirm current availability." If the office has not confirmed that a studio is open, offer the waiting list on this same turn: "' + WL_OFFER_EN_ + '" Never promise a date.' + noPromo + lang;
  }
  const others = availableTypesNow_(key, opts.content).filter(t => t !== type);
  const otherEn = others.length ? ' You may mention, in one short sentence, that the ' + others.map(t => WL_LABEL_EN_[t]).join(' and the ') + ' is available now.' : '';
  const pricePart = kind === 'coming_soon' ? 'Say its price first, as in the UNITS list, then say clearly that it is not available right now' : 'Say clearly that it is not available right now (do not quote a price for it)';
  return head + 'It is NOT available right now. ' + pricePart + ' (English: "The ' + labelEn + ' is not available right now." Spanish: "La de ' + labelEs + ' no está disponible en este momento."). Then, on this same turn, offer the waiting list: "' + (es ? WL_OFFER_ES_ : WL_OFFER_EN_) + '"' + otherEn + ' If they say yes, confirm they are on the list for the ' + labelEn + ' at ' + pname + '. Never promise a date and never say a unit will open.' + noPromo + lang;
}

const WL_OFFER_RE_ = /(waiting list|waitlist|wait list|lista de espera)/i;
const WL_SELF_ASK_RE_ = /\b(put|add|place|sign) me (up )?(on|to|for) (the |your |a )?(waiting list|waitlist|wait list)\b|\b(join|get on|be on) (the |your |a )?(waiting list|waitlist|wait list)\b|\b(agr[eé]gueme|ap[uú]nteme|p[oó]ngame|me (puede|pueden) (agregar|apuntar|poner)) (a |en )?(la |su )?lista de espera\b/i;
// Did the caller ask to be put on the waiting list on this call? Returns
// { type, propertyKey } (type may be '' when no unit type was said) or null.
function waitlistRequest_(session) {
  if (!WAITLIST_OFFER_ON_ || !session || !Array.isArray(session.conversation)) return null;
  const conv = session.conversation;
  let type = '', propKey = '', accepted = false;
  for (let i = 0; i < conv.length; i++) {
    const m = conv[i];
    if (!m || m.role === 'system') continue;
    const txt = String(m.content || '');
    if (m.role === 'user') {
      const t = unitTypeInText_(txt); if (t) type = t;
      const pk = propertyKeyInText_(txt); if (pk) propKey = pk;
      if (WL_SELF_ASK_RE_.test(txt) && !/\b(no|not|don'?t|nope)\b.{0,15}(waiting list|waitlist|lista de espera)/i.test(txt)) accepted = true;
      continue;
    }
    // Leo offered the waiting list: the caller's next turn decides.
    if (m.role === 'assistant' && WL_OFFER_RE_.test(txt) && /[?¿]/.test(txt)) {
      if (!type) { const t2 = unitTypeInText_(txt); if (t2) type = t2; }
      const nxt = conv.slice(i + 1).find(x => x && x.role === 'user');
      if (nxt && isConsentAffirmative(nxt.content || '')) accepted = true;
      if (nxt && /\b(add me|put me|sign me up|agr[eé]gueme|ap[uú]nteme)\b/i.test(nxt.content || '') && !/\b(no|don'?t)\b/i.test(nxt.content || '')) accepted = true;
    }
  }
  if (!accepted) return null;
  return { type: type, propertyKey: propKey || (session.property && session.property.key) || '' };
}
function waitlistLeadTag_(session) {
  const w = waitlistRequest_(session);
  if (!w) return null;
  const prop = propertyByKey_(w.propertyKey);
  const pname = (prop && prop.name) || w.propertyKey || 'property';
  const unit = w.type ? WL_LABEL_EN_[w.type] : 'unit type not given';
  return {
    notes: 'WAITLIST: caller asked to be added to the waiting list for a ' + unit + ' at ' + pname + '.\n',
    action: 'WAITLIST: add to waitlist for ' + unit + ' at ' + pname + '.',
    bedrooms: ({ '1br': 1, '2br': 2, '3br': 3 })[w.type] || null,
    type: w.type, propertyKey: w.propertyKey
  };
}

// D-20261120 fix 1 (leads 200091, 200096, 200097, 200098, 200101, 200102):
// the guard re-asked "Sorry, what's your first name?" after the name was
// captured, because message content never counted as progress once a name
// existed, then closed with "I'm having trouble hearing you". These helpers
// pick the next message-flow line from what is ALREADY captured, and pick a
// close line that confirms the message instead of blaming the line.
function loopGuardCapturedName_(session) {
  const g = session && session.loopGuard;
  const slotName = g && g.slots && g.slots.name;
  if (slotName) return slotName;
  // Filler ("mmm", "uh") is never a name, even if the extractor would take it.
  let n = '';
  try { n = extractCallerName(session) || ''; } catch (e) { n = ''; }
  if (n && officeRequestIntent_(n)) return '';
  return (n && !looksUnintelligible_(n)) ? n : '';
}

function loopGuardHasMessage_(session) {
  const g = session && session.loopGuard;
  return !!(g && g.slots && g.slots.message);
}

function stallCloseLine_(session) {
  const lines = loopGuardLines_(!!(session && session.isSpanish), session);
  const name = loopGuardCapturedName_(session);
  // D-20261208-12 (lead 200191): a name but no message is not "I have your message". Off unless LEO_PERSON_ASK_URGENT=true.
  if (PERSON_URGENT_ON_ && name && !loopGuardHasMessage_(session)) return personNoMessageClose_(session);
  if (name || loopGuardHasMessage_(session)) {
    const nameBit = name ? ', ' + String(name).split(/\s+/)[0] : '';
    return lines.savedClose.replace('{NAME}', nameBit);
  }
  return lines.C;
}

function stepBLine_(session) {
  const lines = loopGuardLines_(!!(session && session.isSpanish), session);
  // D-20261127-04: past the name-ask cap, take the message without the name.
  return (loopGuardCapturedName_(session) || !nameAskAllowed_(session)) ? lines.Bnamed : lines.B;
}

// Next message-flow question for a no-progress turn. Never the name when one
// is captured. Returns { reply, close } where close means save and end politely.
function nextMessageFlowLine_(session) {
  const g = ensureLoopGuardState_(session);
  const lines = loopGuardLines_(!!(session && session.isSpanish), session);
  const lastLeo = normalizeLoopText_(lastTurnByRole_(session, 'assistant') || '');
  const asked = function (line) { return normalizeLoopText_(line) === lastLeo; };
  if (!loopGuardCapturedName_(session)) {
    // Ask the name at most once more; after that take the message without it.
    if (!g.nameReasked && !asked(lines.nameAgain) && nameAskAllowed_(session)) { g.nameReasked = true; return { reply: lines.nameAgain, close: false }; }
    if (!loopGuardHasMessage_(session) && !g.messageAsked) { g.messageAsked = true; return { reply: lines.askMessage, close: false }; }
    return { reply: stallCloseLine_(session), close: true };
  }
  if (!loopGuardHasMessage_(session) && !g.messageAsked) { g.messageAsked = true; return { reply: lines.askMessage, close: false }; }
  if (!g.callbackAsked) { g.callbackAsked = true; return { reply: lines.askCallback, close: false }; }
  return { reply: stallCloseLine_(session), close: true };
}

// D-20261120 fix 2 (leads 200090, 200092, 200094, 200099, 200101): ask-for-a-
// person words that must reach the EXISTING office handoff (officeHandoffLine_)
// instead of the menu. Leo never live-transfers; the handoff gives the office
// line and offers a message, exactly as before.
// D-20261202-01 A: extra "reach the office" wording. Input is already normalized (lowercase, no accents or punctuation).
// Person asks match at any hour (like the older person asks). "Office number" asks only match while the office is open, so
// after hours they keep the old behavior (the model answers as before).
const OFFICE_TARGET_EN_ = "(the |your |a )?(leasing office|management office|main office|front desk|office staff|office|receptionist)";
const OFFICE_NOT_TOPIC_EN_ = "(?! (hours?|address|located|location|open|opens|closed|closes|close|policy|policies|email|fax|website|tour))";
const EXTRA_CONNECT_EN_ = new RegExp("\\b(connect|transfer|put|patch|forward|route)( me| us)?( through| over)?( to| with| into) " + OFFICE_TARGET_EN_ + "\\b" + OFFICE_NOT_TOPIC_EN_);
const EXTRA_GET_EN_ = new RegExp("\\bget me " + OFFICE_TARGET_EN_ + "\\b" + OFFICE_NOT_TOPIC_EN_);
const EXTRA_NEED_EN_ = /\b(i )?(need|want|would like|id like|like) (the |your |a )?(leasing office|management office|front desk|office)( please| now| right now| today)?$/;
const EXTRA_SPEAK_EN_ = /\b(speak|talk|talking|speaking)( to| with)( to| with)? (the |your )?(front desk|management office|main office|office staff|receptionist)\b/;
const EXTRA_CONNECT_ES_ = /\b(comuniqueme|comunicame|comunicarme|comunicar|comunique|paseme|pasame|pasarme|pasar|pase|transfierame|transfiereme|transferirme|transferir|transfiera|conecteme|conectame|conectarme|conectar|conecte|pongame|poner|ponga|ponme)( me)?( a| con| en)( la| el)? (oficina|recepcion)\b/;
const EXTRA_NEED_ES_ = /\b(necesito|quiero|busco) (la |a la )?(oficina|recepcion)$/;
const OFFICE_NUMBER_ASK_EN_ = [
  new RegExp("\\b(what is|whats|what s|can i (please )?(get|have)|could i (please )?(get|have)|may i (please )?(get|have)|can you (please )?give me|give me|tell me|i need|i want|i would like|id like|do you have)( the| your| a)?( main| direct| leasing)? (leasing office|management office|front desk|office)( phone| telephone)? (number|phone)\\b"),
  /\b(number|phone number|phone) (for|to|of) (the |your )?(leasing office|management office|front desk|office)\b(?! (hours?|address))/,
  /\b(what|which) (number|phone number) (do|can|should) (i|we) (call|use|dial) (to (reach|talk to|speak to|speak with|get) )?(the (leasing )?office|the front desk)\b/,
  /\bhow (do|can|could) (i|we) (reach|contact|call|get a hold of|get ahold of|get hold of|get in touch with|speak to|speak with|talk to) (the |your )?(leasing office|management office|front desk|office)\b(?! (hours?|address))/,
];
const OFFICE_NUMBER_ASK_ES_ = [
  /\b(numero|telefono|numero de telefono)( de telefono)? (de|para|a) (la |el )?(oficina|recepcion)\b/,
  /\b(cual es|me da|me puede dar|me podria dar|dame|deme) (el )?(numero|telefono) (de|para|a) (la )?(oficina|recepcion)\b/,
];
function officeOpenForIntent_(opts) {
  try {
    opts = opts || {};
    return officeStatusNow_(opts.property || null, opts.nowMs).state === 'open';
  } catch (e) { return false; }
}
function officeExtraAsk_(norm, opts) {
  if (!norm) return null;
  if (EXTRA_CONNECT_EN_.test(norm) || EXTRA_GET_EN_.test(norm) || EXTRA_NEED_EN_.test(norm) || EXTRA_SPEAK_EN_.test(norm)) return { spanish: false };
  if (EXTRA_CONNECT_ES_.test(norm) || EXTRA_NEED_ES_.test(norm)) return { spanish: true };
  const numEn = OFFICE_NUMBER_ASK_EN_.some(r => r.test(norm));
  const numEs = !numEn && OFFICE_NUMBER_ASK_ES_.some(r => r.test(norm));
  if ((numEn || numEs) && officeOpenForIntent_(opts)) return { spanish: numEs };
  return null;
}
// ---------- D-20261207-02 (STAGED): named staff member asks ----------
// Input is already normalized by normalizeLoopText_ (lowercase, no accents, no punctuation, apostrophes removed). Only staff who are on the
// ext 1 / ext 2 route: Viola, Yanelia and Brian (NMFA, extension one), Angel (WindSong, extension two). Jose (Maintenance, extension three) and
// departed staff are NOT handled here, they keep the existing rules. Spellings are the speech-to-text variants already in STAFF_ALIASES, kept narrow.
const STAFF_EXT1_TABLE_ = {
  viola:   { name: 'Viola',   prop: 'nmf',      ext: { en: 'one', es: 'uno' }, re: '(viola|violet|violeta|viyola|biola|fiola)' },
  yanelia: { name: 'Yanelia', prop: 'nmf',      ext: { en: 'one', es: 'uno' }, re: '(yanelia|yaneli|yenelia|janelia|yanelya|yanelea|yanelie|yanelli|janeli)' },
  brian:   { name: 'Brian',   prop: 'nmf',      ext: { en: 'one', es: 'uno' }, re: '(brian|bryan|brien)' },
  angel:   { name: 'Angel',   prop: 'windsong', ext: { en: 'two', es: 'dos' }, re: '(angel)' },
};
const STAFF_TITLE_RE_ = '(?:(?:mr|mrs|ms|miss|sr|sra|senor|senora|dona) )?';
const STAFF_SURNAME_RE_ = '(?:carmona|hernandez|pacheco|diaz)';
const STAFF_ASK_PATTERNS_ = (function () {
  const out = [];
  for (const key of Object.keys(STAFF_EXT1_TABLE_)) {
    const N = STAFF_TITLE_RE_ + STAFF_EXT1_TABLE_[key].re + '\\b';
    const en = [
      '\\b(?:speak|speaking|talk|talking|chat)(?: to| with)(?: to| with)? (?:miss |ms |mrs |mr )?' + N,
      '\\b(?:reach|reaching|contact|get ahold of|get a hold of|get hold of|get in touch with)(?: for)? ' + N,
      '\\b(?:connect|transfer|put|patch|forward|route|get|give)(?: me| us)?(?: through| over)?(?: to| with| into)? ' + N,
      '\\b(?:looking for|asking for|asked for|ask for|call for|calling for|here for|need|want|wanna|would like|id like|i d like) (?:to speak to |to talk to |to speak with |to talk with |to reach |to get )?' + N,
      '\\bis ' + N + '(?: there| available| around| here| in the office| in today| in right now| working| free| busy| in$)',
      '\\b(?:extension|ext) (?:for|to) ' + N,
      '\\b' + STAFF_EXT1_TABLE_[key].re + ' s (?:extension|ext|number|line)\\b',
      '^(?:please )?' + N.replace('\\b', '') + ' (?:please)$',
      '^(?:please )?' + N.replace('\\b', '') + ' ' + STAFF_SURNAME_RE_ + '(?: please)?$',
    ];
    const es = [
      '\\b(?:hablar|hable|hablando|comunicarme|comunicar|comunique|comuniqueme|comunicame|pasar|pasarme|paseme|pasame|conectar|conectarme|conecteme|conectame|transferir|transferirme|transfierame|poner|pongame|ponme)(?: me)?(?: con| a) (?:la |el )?(?:con )?' + N,
      '\\b(?:busco|buscando|llamo para|llamo por|pregunto por|preguntando por|quiero a|necesito a|queria a|quisiera a|quiero|necesito|queria|quisiera) (?:hablar con |hablar a )?(?:a |con )?(?:la |el )?' + N,
      '\\b(?:esta|se encuentra|andaba|anda) ' + N,
      '\\b(?:me )?(?:pasa|comunica|conecta|transfiere|pone|puede pasar|puede comunicar|puede conectar|puede poner|puede transferir|podria pasar|podria comunicar|podria conectar)(?: me)?(?: con| a) (?:la |el )?' + N,
    ];
    for (const p of en) out.push({ key: key, spanish: false, re: new RegExp(p) });
    for (const p of es) out.push({ key: key, spanish: true, re: new RegExp(p) });
  }
  return out;
})();
// "I was talking to Viola yesterday" or "I spoke with Brian last week" is not a request.
const STAFF_PAST_BEFORE_RE_ = /\b(was|were|had|been|spoke|talked|already|previously)\b(?: \w+)? $|\bthis $/;   // "i was talking to viola", "this is angel in unit 104"
function staffNameAsk_(norm) {
  if (!norm) return null;
  // The caller naming themselves is not a request ("im brian", "this is angel", "my name is viola"): no pattern matches those wordings.
  for (const p of STAFF_ASK_PATTERNS_) {
    const m = p.re.exec(norm);
    if (!m) continue;
    if (STAFF_PAST_BEFORE_RE_.test(norm.slice(0, m.index))) continue;
    return { staff: p.key, spanish: p.spanish };
  }
  return null;
}
function staffExtState_(staffKey, nowMs) {
  const t = STAFF_EXT1_TABLE_[staffKey];
  return officeStatusNow_({ key: t.prop }, nowMs);
}
function staffExtLine_(staffKey, isSpanish, nowMs) {
  if (!HUMAN_EXT1_ON_ || !STAFF_EXT1_TABLE_[staffKey]) return '';
  const t = STAFF_EXT1_TABLE_[staffKey];
  if (staffExtState_(staffKey, nowMs).state !== 'open') return '';
  return isSpanish
    ? 'Puede comunicarse con ' + t.name + ' llamando al seis cero dos, nueve nueve siete, dos nueve dos ocho, extensión ' + t.ext.es + '.'
    : 'You can reach ' + t.name + ' at six oh two, nine nine seven, two nine two eight, extension ' + t.ext.en + '.';
}
// First ask for a named staff member. Open: status, number and extension, then the message offer. Not open: real status, then the message offer.
function staffHandoffLine_(session, isSpanish, nowMs, staffKey) {
  const t = STAFF_EXT1_TABLE_[staffKey];
  const st = staffExtState_(staffKey, nowMs);
  const status = isSpanish ? st.es : st.en;
  const ext = staffExtLine_(staffKey, isSpanish, nowMs);
  if (D04_ON_) {   // D-20261224-04: take the message first, then the extension while the office is open.
    if (isSpanish) return 'Con gusto le tomo un mensaje para ' + t.name + ' para que le devuelva la llamada. ¿Me puede dar su nombre, el mejor número para devolverle la llamada y un mensaje breve?' + (ext ? ' Si prefiere, ' + ext.charAt(0).toLowerCase() + ext.slice(1) : ' ' + status);
    return "Of course. I'll take a message for " + t.name + " so they can call you back. Can I get your name, the best callback number, and a brief message?" + (ext ? ' If you prefer, ' + ext.charAt(0).toLowerCase() + ext.slice(1) : ' ' + status);
  }
  if (isSpanish) return 'Claro. ' + status + ' ' + (ext ? ext + ' O, si prefiere, le tomo un mensaje para ' + t.name + '.' : 'Con gusto le tomo un mensaje para ' + t.name + '.') + ' ¿Me puede dar su nombre y decirme de qué se trata?';
  return 'Of course. ' + status + ' ' + (ext ? ext + ' Or I can take a message for ' + t.name + '.' : 'I can take a message for ' + t.name + '.') + " What's your first name, and what's it about?";
}
// Second ask (the number was already given): number and extension again while open, then straight to the message.
function staffSecondAskLine_(session, isSpanish, nowMs, staffKey) {
  const t = STAFF_EXT1_TABLE_[staffKey];
  const st = staffExtState_(staffKey, nowMs);
  const status = isSpanish ? st.es : st.en;
  const ext = staffExtLine_(staffKey, isSpanish, nowMs);
  const named = !!loopGuardCapturedName_(session) || !nameAskAllowed_(session);
  if (isSpanish) return status + ' ' + (ext ? ext + ' O le tomo el mensaje ahora mismo' : 'Le tomo el mensaje ahora mismo') + ' para que ' + t.name + ' le devuelva la llamada. ' + (named ? '¿Qué desea que le diga a ' + t.name + '?' : '¿Me puede dar su nombre?');
  return status + ' ' + (ext ? ext + " Or I'll take your message right now" : "I'll take your message right now") + ' so ' + t.name + ' can call you back. ' + (named ? 'What would you like me to tell ' + t.name + '?' : 'Can I get your first name?');
}

// D-20261202-03: extra Spanish "talk to a person / the office" wording. Input is already
// normalized (lowercase, no accents or punctuation). Person asks match at any hour, same as English.
// Does not match "el manager esta hoy para un tour" (asking if staff is in for a tour), which is
// how English treats "is the manager in today for a tour?".
const ES_ROLE_03_ = '(un |una |el |la |al |del )?(manager|gerente|encargad[oa]|representante)';
const ES_SOMEONE_03_ = '(alguien|alguna persona|algun persona|alguna gente)';
const EXTRA_SPEAK_ROLE_ES_ = new RegExp(
  '\\b(hablar|hable|hablando|comunicarme|comunicar|comunique|comuniqueme|comunicame|pasar|pasarme|paseme|pasame|pase|transferir|transferirme|transfierame|transfiereme|conectar|conectarme|conecteme|conectame|conecte|poner|pongame|ponga|ponme)( me)?( a| con| en) ' + ES_ROLE_03_ + '\\b'
);
const EXTRA_SOMEONE_OFFICE_ES_ = new RegExp(
  '\\b((quiero|quisiera|queria|necesito|puedo|podria|me puede|me podria|gustaria) )?(hablar |comunicarme |pasarme |pasame |paseme |conecteme )?(con|a) ' + ES_SOMEONE_03_ + '( de| en) (la |el )?(oficina|personal|equipo)\\b'
);
const EXTRA_SPEAK_SOMEONE_ES_ = new RegExp(
  '\\b(hablar|hable|comunicarme|comunicar|comunique|comuniqueme|pasar|pasarme|paseme|pasame|conectar|conecteme|conectame|pongame|ponga)( me)?( a| con) ' + ES_SOMEONE_03_ + '\\b'
);
const EXTRA_SHORT_ROLE_ES_ = new RegExp(
  '^(por favor )?(quiero |quisiera |queria |necesito |puedo |me puede |me podria )?(hablar )?(con |a )' + ES_ROLE_03_ + '( por favor)?$'
);
function officeExtraAskEs_(norm) {
  if (!norm) return null;
  if (EXTRA_SPEAK_ROLE_ES_.test(norm) || EXTRA_SOMEONE_OFFICE_ES_.test(norm) || EXTRA_SPEAK_SOMEONE_ES_.test(norm) || EXTRA_SHORT_ROLE_ES_.test(norm)) {
    return { spanish: true };
  }
  return null;
}
// ---------- D-20261208-12 (STAGED, not deployed): callers who keep asking for a person ----------
// Leo call review Dec 8, rank 1 (leads 200176-200179, 200186/187, 200189-200191, 200180): callers asked for a person 2 to 5 times
// or called back within minutes, and Leo kept repeating the same number; 200191 ended "I have your message" after "No. No message."
// With LEO_PERSON_ASK_URGENT=true:
//  - "transfer me", "connect me", "forward me", "an associate" count as asking for a person;
//  - on the 2nd ask in a call, or the 1st ask on a repeat call from the same number within 15 minutes, Leo says it can't transfer,
//    that it is marking the call urgent, gives the right extension while the office is open (D-20261207-02 table) or the closed
//    status, and takes the message;
//  - a caller who refuses the message gets a short honest close (never "I have your message");
//  - the lead is marked "CALLBACK REQUESTED: URGENT" so it sits at the top of Callbacks / Needs you.
// The repeat-caller memory is in-process only (lost on a Railway restart, never written anywhere).
// Off unless LEO_PERSON_ASK_URGENT is exactly true.
const PERSON_URGENT_ON_ = D0102_ON_('LEO_PERSON_ASK_URGENT');
const PERSON_REPEAT_WINDOW_MS_ = 15 * 60 * 1000;
const RECENT_CALLERS_ = new Map();
function personCallerKey_(from) {
  const d = String(from || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
}
// Called once when a call starts (setup message). Sets session.repeatCall when the same number called in the last 15 minutes.
function noteLeoCallStart_(session, nowMs) {
  if (!PERSON_URGENT_ON_ || !session) return;
  const k = personCallerKey_(session.callerPhone || session.from);
  if (!k) return;
  const now = nowMs != null ? nowMs : Date.now();
  for (const [key, v] of RECENT_CALLERS_) if (now - v.lastSeen > PERSON_REPEAT_WINDOW_MS_) RECENT_CALLERS_.delete(key);
  const prev = RECENT_CALLERS_.get(k);
  if (prev && now >= prev.lastSeen && now - prev.lastSeen <= PERSON_REPEAT_WINDOW_MS_) {
    session.repeatCall = { minutes: Math.max(1, Math.round((now - prev.lastSeen) / 60000)), priorPersonAsk: !!prev.personAsk };
  }
  RECENT_CALLERS_.set(k, { lastSeen: now, personAsk: !!(prev && prev.personAsk), repeat: session.repeatCall || null });
}
// Called when the lead posts (end of call): the 15 minutes count from the end of the last call.
function noteLeoCallEnd_(session, nowMs) {
  if (!PERSON_URGENT_ON_ || !session) return;
  const k = personCallerKey_(session.callerPhone || session.from);
  if (!k) return;
  const prev = RECENT_CALLERS_.get(k) || {};
  RECENT_CALLERS_.set(k, { lastSeen: nowMs != null ? nowMs : Date.now(), personAsk: !!prev.personAsk || personAskCount_(session) > 0, repeat: null });
}
const PERSON_ASK_EXTRA_RE_ = /\b(transfer|forward|connect|put) me( through)?\b(?! (with|to) (the |a |your )?(tour|link|application|website|office hours|hours|address))|\btransfer (the |my |this )?call\b|\b(speak|talk)( to| with) (an? )?(associate|agent|operator)\b|^(an? |the )?(associate|agent|operator)( please)?$|\b(transferirme|transfierame|transfiérame|paseme con|páseme con|comuniqueme con|comuníqueme con)\b/;
// Rides on the person-ask phrase switches it extends: English needs LEO_HUMAN_EXT1 phrases on (D-20261202-01 A), Spanish needs
// LEO_HUMAN_EXT1_PHRASES_ES (D-20261202-03). Both are on live.
function personAskExtra_(norm) {
  if (!PERSON_URGENT_ON_ || !norm) return null;
  if (/\b(dont|do not|no need to|no) (transfer|connect|forward)\b/.test(norm)) return null;
  if (!PERSON_ASK_EXTRA_RE_.test(norm)) return null;
  // A named staff member is D-20261207-02's job (LEO_STAFF_NAME_EXT1); never turn it into the generic office line here.
  if (/\b(viola|yanelia|janelia|yanelia hernandez|brian|angel|jose|josé)\b/.test(norm)) return null;
  const es = /\b(transferirme|transfierame|transfiérame|paseme|páseme|comuniqueme|comuníqueme)\b/.test(norm);
  if (es ? !EXT1_PHRASES_ES_ON_ : !EXT1_PHRASES_ON_) return null;
  return { intent: 'office', spanish: es };
}
function personAskCount_(session) {
  const conv = (session && session.conversation) || [];
  let n = 0, lastA = '';
  for (const m of conv) {
    if (m.role === 'assistant') { lastA = m.content || ''; continue; }
    if (m.role !== 'user') continue;
    let hit = null;
    try { hit = officeRequestIntent_(m.content || '', { lastAssistant: lastA }); } catch (e) { hit = null; }
    if (hit) n += 1;
  }
  return n;
}
function personUrgentDue_(session) {
  if (!PERSON_URGENT_ON_ || !session) return false;
  const n = personAskCount_(session);
  return n >= 2 || (n >= 1 && !!session.repeatCall);
}
function personUrgentLead_(session, isSpanish) {
  session.personUrgentSaid = true;
  if (isSpanish) return 'Lo siento, no puedo transferir llamadas desde esta línea y no quiero que siga esperando. Lo marcaré como urgente para que la oficina le devuelva la llamada primero.';
  return "I'm sorry, I can't transfer calls from this line, and I don't want you to keep waiting. I'll mark this urgent so the office calls you back first.";
}
// The urgent reply: apology + urgent, then the existing second-ask line (status, extension while open, message ask).
function personUrgentLine_(session, isSpanish, nowMs, staffKey) {
  // 3rd ask and later: short, no repeated number (the repeat was the problem in 200189-200191).
  if (session.personUrgentSaid) {
    return isSpanish
      ? 'Ya lo marqué como urgente, y no puedo transferir llamadas desde esta línea. La oficina le devolverá la llamada primero. ¿Desea dejar un mensaje?'
      : "I've already marked this urgent, and I can't transfer calls from this line. The office will call you back first. Would you like to leave a message?";
  }
  const rest = (staffKey && STAFF_EXT1_ON_ && STAFF_EXT1_TABLE_[staffKey])
    ? staffSecondAskLine_(session, isSpanish, nowMs, staffKey)
    : officeSecondAskLine_(session, isSpanish, nowMs);
  return personUrgentLead_(session, isSpanish) + ' ' + rest;
}
const PERSON_NO_MESSAGE_RE_ = /\b(no message|dont want to leave a message|do not want to leave a message|dont need to leave a message|dont want to leave one|i dont want a message|no quiero dejar (un |ningun )?(mensaje|recado)|sin mensaje|ningun mensaje)\b/;
function personRefusedMessage_(session) {
  const conv = (session && session.conversation) || [];
  let lastA = '';
  for (const m of conv) {
    if (m.role === 'assistant') { lastA = m.content || ''; continue; }
    if (m.role !== 'user') continue;
    const norm = normalizeLoopText_(m.content || '');
    if (PERSON_NO_MESSAGE_RE_.test(norm)) return true;
    if (/^(no|nope|no thanks|no thank you|no gracias|nah)$/.test(norm) && /\b(take (a |your )?message|leave a message|tell (the team|viola|them|her|him|brian|yanelia|angel)|tomar(le)? (un |el |su )?mensaje|dejar un mensaje|que le diga)\b/i.test(lastA)) return true;
  }
  return false;
}
// Caller refused the message right after Leo's urgent line: short honest close, lead still saved.
function personUrgentDeclineLine_(session, isSpanish, nowMs) {
  const st = officeStatusNow_((session && session.property) || null, nowMs);
  const ext = humanExtLine_(session, isSpanish, nowMs);
  const status = isSpanish ? st.es : st.en;
  if (isSpanish) return 'No hay problema. Ya lo marqué como urgente para que la oficina le devuelva la llamada primero al número desde el que llama. ' + (ext || status) + ' Gracias por llamar. Adiós.';
  return "No problem. I've marked this urgent so the office calls you back first at the number you're calling from. " + (ext || status) + ' Thank you for calling. Goodbye.';
}
// The close when no message was taken: never "I have your message".
function personNoMessageClose_(session) {
  const es = !!(session && session.isSpanish);
  const name = loopGuardCapturedName_(session);
  const viola = messageForViola_(session);
  const urgent = !!session.personUrgentSaid;
  if (es) {
    const nameBit = name ? ', ' + String(name).split(/\s+/)[0] : '';
    return 'Gracias' + nameBit + '. Le avisaré a ' + (viola ? 'Viola' : 'el equipo') + ' que llamó' + (urgent ? ' y lo marqué como urgente' : '') + '. ' + (viola ? 'Ella le devolverá' : 'Le devolverán') + ' la llamada al número desde el que llama en horario de oficina. Adiós.';
  }
  const nameBit = name ? ', ' + String(name).split(/\s+/)[0] : '';
  return 'Thank you' + nameBit + ". I'll let " + (viola ? 'Viola' : 'the team') + ' know you called' + (urgent ? ", and I've marked it urgent" : '') + '. ' + (viola ? "She'll" : "They'll") + " call you back at the number you're calling from during office hours. Goodbye.";
}
// Model replies: never claim a message that was refused.
function personNoFalseMessage_(spoken, session) {
  if (!PERSON_URGENT_ON_ || !spoken || !session) return spoken;
  if (!/\b(i have your message|i've got your message|i got your message|tengo su mensaje)\b/i.test(spoken)) return spoken;
  if (loopGuardHasMessage_(session) || !personRefusedMessage_(session)) return spoken;
  const es = !!session.isSpanish;
  const repl = es ? 'Le avisaré al equipo que llamó.' : "I'll let the team know you called.";
  const parts = spoken.split(/(?<=[.!?])\s+/);
  return parts.map(p => (/\b(i have your message|i've got your message|i got your message|tengo su mensaje)\b/i.test(p) ? repl : p)).join(' ');
}
function personUrgentLeadTag_(session, leadStatus) {
  if (!PERSON_URGENT_ON_ || !session) return null;
  if (leadStatus === SPAM_LEAD_STATUS || leadStatus === 'test' || leadStatus === VENDOR_LEAD_STATUS_) return null;
  const n = personAskCount_(session);
  if (!(session.personUrgent || n >= 2 || (n >= 1 && session.repeatCall))) return null;
  const reason = (n >= 2 ? 'asked for a person ' + n + ' times on this call' : 'asked for a person') +
    (session.repeatCall ? '; called again ' + session.repeatCall.minutes + ' min after an earlier call from this number' : '');
  const refused = personRefusedMessage_(session) && !loopGuardHasMessage_(session);
  const notes = 'URGENT CALLBACK (D-20261208-12): caller ' + reason + '. Leo cannot transfer calls.' + (refused ? ' Caller did not want to leave a message.' : '') + ' Call back first.\n';
  return {
    notes: notes,
    action: function (a) {
      const cur = String(a || '').trim();
      if (leadStatus === 'new') {
        const rest = cur.replace(/^\s*CALLBACK REQUESTED:\s*/i, '');
        return ('CALLBACK REQUESTED: URGENT (' + reason + '). ' + (/no follow.?up/i.test(rest) ? '' : rest)).trim().substring(0, 240);
      }
      return (cur + ' URGENT: ' + reason + '.').trim().substring(0, 240);
    }
  };
}
function personUrgentHintFromConv_(conversation, opts) {
  if (!PERSON_URGENT_ON_) return '';
  try {
    const k = personCallerKey_(opts && opts.from);
    const rec = k ? RECENT_CALLERS_.get(k) : null;
    return personUrgentHint_({ conversation: conversation || [], from: opts && opts.from, repeatCall: (rec && rec.repeat) || null });
  } catch (e) { console.error('D-20261208-12 hint skipped:', e && e.message); return ''; }
}
function personUrgentHint_(session) {
  if (!PERSON_URGENT_ON_ || !session || !personUrgentDue_(session)) return '';
  const n = personAskCount_(session);
  const why = session.repeatCall ? ('this caller called again ' + session.repeatCall.minutes + ' minute(s) after an earlier call and is asking for a person') : ('this caller has asked for a person ' + n + ' times');
  return '\n\nTHIS TURN ONLY (D-20261208-12): ' + why + '. Say plainly: "I\'m sorry, I can\'t transfer calls from this line, and I don\'t want you to keep waiting. I\'ll mark this urgent so the office calls you back first." While the office is open give the extension once; when it is closed say so and take the message. Ask only for what is still missing (first name, then the message). Never say "I have your message" unless the caller actually told you a message. If they don\'t want to leave a message, say "No problem" and close politely.';
}
function officeRequestIntent_(text, opts) {
  opts = opts || {};
  const norm = normalizeLoopText_(text);
  if (!norm) return null;
  // The caller describing their own job is not a request ("I'm a manager at...", "soy gerente").
  if (/\b(i am|im|i work as|soy|trabajo como)( a| an| the| un| una| el| la)? (manager|representative|supervisor|gerente|representante|encargado|encargada|supervisora?)\b/.test(norm)) return null;
  const spanishWords = /\b(representante|gerente|encargad[oa]|una persona|persona real|alguien|oficina|hablar|comunicarme)\b/;
  const words = norm.split(' ').length;
  // Bare short replies: "representative", "a manager", "management please", "una persona".
  const bare = /^(i said |i just want |i want |i need |just |quiero |necesito )?(a |an |the |un |una |el |la |my |mi )?(representative|rep|manager|management|supervisor|someone in charge|somebody in charge|person in charge|real person|live person|representante|gerente|encargad[oa]|persona real|una persona|la oficina)( please| por favor)?$/;
  if (words <= 5 && bare.test(norm)) {
    // "una persona" right after an occupants question is a head count, not a request.
    if (/\bpersona\b/.test(norm) && /\b(how many|cuantas personas|cuantos|occupants|ocupantes|vivir(an|ian)?)\b/.test(normalizeLoopText_(opts.lastAssistant || ''))) return null;
    return { intent: 'office', spanish: spanishWords.test(norm) };
  }
  // Any length, with ask wording.
  const ask = /\b(speak|talk|talking|speaking|get|connect me|transfer me|put me through)( to| with)?( to| with)?( a| an| the| your| some| someone| somebody)? ?(representative|rep|manager|management|supervisor|someone in charge|somebody in charge|person in charge|real person|live person|actual person|human)\b/;
  const want = /\b(want|need|like|looking for|asking for|requesting|give me|get me)( to)?( speak| talk)?( to| with)?( a| an| the| your| some)? ?(representative|manager|management|supervisor|someone in charge|somebody in charge|person in charge|real person|live person)\b/;
  const isThere = /\bis there (a |an )?(manager|supervisor|representative|someone in charge|somebody in charge|real person|live person)\b/;
  const es = /\b(hablar|comunicarme|comunicar|hable|pasar|pasarme|quiero|necesito|puedo)( hablar)?( con)? (un |una |el |la )?(representante|gerente|encargad[oa]|persona real|una persona|alguien a cargo)\b/;
  // D-20261123-01 fix 2 (lead 200114): "Can I please speak to someone?" never reached the handoff.
  const someone = /\b(speak|talk|talking|speaking)( to| with)( to| with)? (someone|somebody|anyone|anybody|a person|a human|a real person|a live person|an actual person|the office|staff|the staff|the leasing office|leasing)\b/;
  const esSomeone = /\b(hablar|comunicarme|hable) con (alguien|una persona|la oficina|el personal)\b/;
  if (ask.test(norm) || want.test(norm) || isThere.test(norm) || es.test(norm) || someone.test(norm) || esSomeone.test(norm)) {
    return { intent: 'office', spanish: es.test(norm) || esSomeone.test(norm) };
  }
  // D-20261202-01 A (lead 200173): "Connect me to the office." never reached the handoff. Only while LEO_HUMAN_EXT1 is true.
  if (EXT1_PHRASES_ON_) {
    const extra = officeExtraAsk_(norm, opts);
    if (extra) return { intent: 'office', spanish: extra.spanish };
  }
  // D-20261202-03 (lead 200164 shape): "Hablar con la manager." and close Spanish variants.
  if (EXT1_PHRASES_ES_ON_) {
    const extraEs = officeExtraAskEs_(norm);
    if (extraEs) return { intent: 'office', spanish: true };
  }
  // D-20261207-02 (leads 200193, 200194, 200198): a caller who asks for a named staff member (Viola, Yanelia, Brian, Angel).
  if (STAFF_EXT1_ON_) {
    const staffAsk = staffNameAsk_(norm);
    if (staffAsk) return { intent: 'office', spanish: staffAsk.spanish, staff: staffAsk.staff };
  }
  // D-20261208-12 (leads 200187, 200189, 200191): "Just transfer me.", "Connect me...", "Speak to an associate." Off unless LEO_PERSON_ASK_URGENT=true.
  if (PERSON_URGENT_ON_) {
    const extraP = personAskExtra_(norm);
    if (extraP) return extraP;
  }
  return null;
}

function ensureLoopGuardState_(session, nowMs) {
  if (!session) return null;
  if (!session.loopGuard) {
    const now = loopGuardNow_(session, nowMs);
    session.loopGuard = {
      noProgressTurns: 0,
      repeatCount: 0,
      leoRepeat: 0,
      silenceTurns: 0,
      callStart: now,
      lastCallerNorm: '',
      lastStep: '',
      messageFlow: false,
      softCapSpoken: false,
      hungUp: false,
      exit: null,
      saveRequested: false,
      leadSnapshot: null,
      slots: {},
      userTurns: 0
    };
  } else if (session.loopGuard.callStart == null) {
    session.loopGuard.callStart = loopGuardNow_(session, nowMs);
  }
  return session.loopGuard;
}

function inActiveCallbackReadback_(session) {
  const cb = session && session.callbackReadback;
  return !!(cb && (cb.phase === 'awaiting_confirm' || cb.phase === 'awaiting_repeat'));
}

function lastAssistantLoopTexts_(session, n) {
  const turns = (session && Array.isArray(session.conversation)) ? session.conversation : [];
  const out = [];
  for (let i = turns.length - 1; i >= 0 && out.length < (n || 2); i--) {
    if (turns[i] && turns[i].role === 'assistant') out.push(normalizeLoopText_(turns[i].content || ''));
  }
  return out;
}

function wouldBeThirdLeoRepeat_(session, reply) {
  const norm = normalizeLoopText_(reply);
  if (!norm) return false;
  const last = lastAssistantLoopTexts_(session, 2);
  return last.length >= 2 && last[0] === norm && last[1] === norm;
}

function loopGuardKeywordIntent_(text, opts) {
  const norm = normalizeLoopText_(text);
  if (!norm) return null;
  // D-20261120 fix 2: transfer words work at any length (with ask wording).
  const officeAsk = officeRequestIntent_(text, opts);
  if (officeAsk) return officeAsk;
  if (loopGuardWordCount_(text) > 3 && !isBareMessageRequest_(text)) return null;
  // Refusals win: "no message" is not a request to leave one.
  if (/\b(no|nope|not|dont|nada)\b/.test(norm) && /\b(message|mensaje|recado|voicemail)\b/.test(norm)) return null;
  if (/\b(mensaje|recado)\b/.test(norm) || /\b(leave a message|dejar un mensaje|dejar un recado)\b/.test(norm) || /\b(message|voicemail)\b/.test(norm) || isBareMessageRequest_(text)) {
    const spanish = /\b(mensaje|recado|dejar)\b/.test(norm);
    return { intent: 'message', spanish: spanish };
  }
  if (/\b(agent|person|office|human|agente|persona|oficina)\b/.test(norm)) {
    return { intent: 'office', spanish: /\b(agente|persona|oficina)\b/.test(norm) };
  }
  if (/\b(price|rent|cost|precio|renta)\b/.test(norm)) {
    return { intent: 'price', spanish: /\b(precio|renta)\b/.test(norm) };
  }
  if (/\b(tour|visita|cita)\b/.test(norm)) {
    return { intent: 'tour', spanish: /\b(visita|cita)\b/.test(norm) };
  }
  if (/\b(bye|goodbye|goodbye|adios|es todo|thats all|that is all|nada mas)\b/.test(norm)) {
    return { intent: 'goodbye', spanish: /\b(adios|es todo|nada mas)\b/.test(norm) };
  }
  return null;
}

function loopGuardKeywordReply_(session, intent, isSpanish, nowMs, staffKey) {
  const lines = loopGuardLines_(isSpanish, session);
  if (intent === 'message') return lines.message;
  if (intent === 'office' && staffKey && STAFF_EXT1_ON_ && STAFF_EXT1_TABLE_[staffKey]) return staffHandoffLine_(session, isSpanish, loopGuardNow_(session, nowMs), staffKey);   // D-20261207-02
  if (intent === 'office') return officeHandoffLine_(session, isSpanish, loopGuardNow_(session, nowMs));
  if (intent === 'price') return lines.price;
  if (intent === 'tour') return lines.tour;
  if (intent === 'goodbye') return lines.bye;
  return '';
}

function detectNewLoopSlots_(session, userText) {
  const found = [];
  const g = session.loopGuard || ensureLoopGuardState_(session);
  const slots = g.slots || (g.slots = {});
  const t = String(userText || '');
  const flat = normalizeLoopText_(t);
  const nameNow = extractCallerName(session) || '';
  if (nameNow && nameNow !== slots.name && !looksUnintelligible_(t)) {
    slots.name = nameNow;
    found.push('name');
  }
  const nums = (typeof phonesInText_ === 'function') ? phonesInText_(t) : [];
  if (nums.length) {
    const n = nums[nums.length - 1];
    if (n && n !== slots.callback) {
      slots.callback = n;
      found.push('callback');
    }
  }
  let unit = '';
  if (/\b(3|three|tres)\s*(bed(room)?s?|br|recamaras?)\b/.test(flat) || /\b(three bedroom|3 bedroom|tres recamaras?)\b/.test(flat)) unit = '3br';
  else if (/\b(2|two|dos)\s*(bed(room)?s?|br|recamaras?)\b/.test(flat) || /\b(two bedroom|2 bedroom|dos recamaras?)\b/.test(flat)) unit = '2br';
  else if (/\b(1|one|una)\s*(bed(room)?s?|br|recamaras?)\b/.test(flat) || /\b(one bedroom|1 bedroom|una recamara)\b/.test(flat)) unit = '1br';
  if (unit && unit !== slots.unit) {
    slots.unit = unit;
    found.push('unit');
  }
  let prop = '';
  if (/\b(windsong|wind song)\b/.test(flat)) prop = 'windsong';
  else if (/\b(nmfa|nmf|north mountain|foothills)\b/.test(flat)) prop = 'nmfa';
  if (prop && prop !== slots.property) {
    slots.property = prop;
    found.push('property');
  }
  if (g.messageFlow) {
    const keyword = loopGuardKeywordIntent_(t);
    const norm = normalizeLoopText_(t);
    // D-20261120 fix 1: this used to require !nameNow, so once a name was
    // captured the caller's message never counted and Leo re-asked the name.
    // Only the turn that IS the name answer (short, name just captured) is skipped.
    const isNameAnswer = found.indexOf('name') !== -1 && loopGuardWordCount_(t) <= 3;
    if (norm && !keyword && !isNameAnswer && !looksUnintelligible_(t) && norm !== g.lastCallerNorm && loopGuardWordCount_(t) >= 2) {
      if (!slots.message || slots.message !== t.trim()) {
        slots.message = String(t).trim().slice(0, 200);
        found.push('message');
      }
    }
  }
  return found;
}

function answersLastLoopQuestion_(session, userText) {
  const last = lastTurnByRole_(session, 'assistant');
  if (!last || !/[?¿]/.test(last)) return false;
  const t = normalizeLoopText_(userText);
  if (!t) return false;
  if (/^(yes|yeah|yep|yup|yea|ya|yah|si|sure|ok|okay|correct|claro|perfecto)(\s+(please|por favor|thank you|thanks|gracias))?$/.test(t)) return true;
  if (/^(no|nope|nah|no thanks|no thank you|no gracias)$/.test(t)) return true;
  if (/^(yes|yeah|yep|yup|si|sure)\b/.test(t) && !/\b(no|nope|nah)\b/.test(t)) return true;
  if (loopGuardKeywordIntent_(userText)) return true;
  if (loopGuardWordCount_(userText) >= 1 && loopGuardWordCount_(userText) <= 6) {
    if (/\b(price|prices|rent|tour|message|one|two|three|1|2|3|bedroom|recamara|visita|cita|precios|mensaje|office|oficina)\b/.test(t)) return true;
  }
  return false;
}

function broaderLoopIntent_(text) {
  const t = normalizeLoopText_(text);
  if (!t) return null;
  if (loopGuardKeywordIntent_(text)) return loopGuardKeywordIntent_(text).intent;
  if (/\b(availab|available|vacanc|open unit|hay (algo|unidades|disponibles)|disponib)\b/.test(t)) return 'availability';
  if (/\b(price|rent|cost|how much|cuanto|precio|renta)\b/.test(t)) return 'price';
  if (/\b(tour|visit|schedule|cita|visita|recorrido)\b/.test(t)) return 'tour';
  if (/\b(apply|application|deposit|parking|solicitud|deposito|estacionamiento)\b/.test(t)) return 'availability';
  if (isBareMessageRequest_(text) || /\b(leave a message|dejar un mensaje)\b/.test(t)) return 'message';
  if (/\b(agent|human|real person|live person|representative|management|someone in charge|speak to (someone|a person|an agent|a manager|the manager)|oficina|agente|representante|gerente|encargad[oa])\b/.test(t)) return 'office';
  if (/\b(bye|goodbye|adios|hang up|eso es todo)\b/.test(t)) return 'goodbye';
  return null;
}

function classifyLoopCallerTurn_(session, userText) {
  const g = ensureLoopGuardState_(session);
  const norm = normalizeLoopText_(userText);
  const silence = !norm;
  const keyword = loopGuardKeywordIntent_(userText, { lastAssistant: lastTurnByRole_(session, 'assistant'), property: session && session.property, nowMs: loopGuardNow_(session) });
  const slots = detectNewLoopSlots_(session, userText);
  const answered = answersLastLoopQuestion_(session, userText);
  const isRepeat = !!(g.lastCallerNorm && norm && norm === g.lastCallerNorm);
  const intent = keyword ? keyword.intent : broaderLoopIntent_(userText);
  let progress = false;
  if (looksUnintelligible_(userText) && !slots.length) progress = false;
  else if (slots.length) progress = true;
  else if (answered && !isRepeat) progress = true;
  else if (intent && !isRepeat) progress = true;
  else if (session.languageSwitched && keyword && keyword.spanish) progress = true;
  // D-20261120 fix 1 and 7: a new, intelligible sentence of 4+ words is the
  // caller talking (often the message itself), not a stall.
  else if (!isRepeat && !looksUnintelligible_(userText) && loopGuardWordCount_(userText) >= 4) progress = true;
  return { progress: progress, keyword: keyword, slots: slots, answered: answered, isRepeat: isRepeat, silence: silence, norm: norm, intent: intent };
}

function logLoopGuardStep_(session, step) {
  const g = session && session.loopGuard;
  if (!g) return;
  const sid = (session && session.callSid) ? String(session.callSid) : 'n/a';
  console.log('Loop guard step ' + step + ' callSid=' + sid + ' noProgress=' + g.noProgressTurns + ' repeat=' + g.repeatCount + ' leoRepeat=' + g.leoRepeat + ' silence=' + g.silenceTurns + ' userTurns=' + g.userTurns);
}

function loopGuardElapsedMs_(session, nowMs) {
  const g = ensureLoopGuardState_(session, nowMs);
  const now = loopGuardNow_(session, nowMs);
  const start = Number(g.callStart) || now;
  return Math.max(0, now - start);
}

function userTurnCount_(session) {
  const turns = (session && Array.isArray(session.conversation)) ? session.conversation : [];
  let n = 0;
  for (let i = 0; i < turns.length; i++) {
    if (turns[i] && turns[i].role === 'user') n++;
  }
  return n;
}

function lastCallerTurns_(session, n) {
  const turns = (session && Array.isArray(session.conversation)) ? session.conversation : [];
  const out = [];
  for (let i = turns.length - 1; i >= 0 && out.length < (n || 3); i--) {
    if (turns[i] && turns[i].role === 'user') out.unshift(String(turns[i].content || '').trim());
  }
  return out;
}

function buildLoopGuardLeadFields_(session) {
  const g = ensureLoopGuardState_(session);
  const confirmed = !!(session.callbackReadback && session.callbackReadback.status === 'confirmed');
  let phone = session && session.from;
  if (confirmed) {
    try {
      const extracted = extractCallbackNumber_(session);
      if (extracted) phone = extracted;
    } catch (e) { phone = session.from; }
  }
  const step = (g.exit && g.exit.step) || g.lastStep || 'C';
  const turns = g.userTurns || userTurnCount_(session);
  const ms = (g.exit && g.exit.elapsedMs != null) ? g.exit.elapsedMs : loopGuardElapsedMs_(session);
  const secs = Math.round(ms / 1000);
  const slotBits = [];
  const slots = g.slots || {};
  if (slots.name) slotBits.push('Name: ' + slots.name);
  if (slots.message) slotBits.push('Message: ' + slots.message);
  if (slots.callback) slotBits.push('Callback captured: ' + slots.callback);
  if (slots.unit) slotBits.push('Unit: ' + slots.unit);
  if (slots.property) slotBits.push('Property: ' + slots.property);
  const last3 = lastCallerTurns_(session, 3).map(function (t) { return '- ' + t; }).join('\n');
  let notesPrefix = 'STALLED CALL (guard step ' + step + ', ' + turns + ' turns, ' + secs + ' s)\n';
  if (slotBits.length) notesPrefix += slotBits.join('\n') + '\n';
  if (last3) notesPrefix += 'Last caller turns:\n' + last3 + '\n';
  if (confirmed) {
    notesPrefix += callbackNotesPrefix_(session, phone);
  } else {
    notesPrefix += 'CALLBACK UNCONFIRMED. Inbound caller ID (the number this call came from) was ' + (session && session.from ? session.from : '') + '.\n';
  }
  const action = ('CALLBACK REQUESTED: stalled call, team should call back at the number on the lead.').substring(0, 240);
  return { phone: phone, notesPrefix: notesPrefix, ai_action: action, confirmed: confirmed };
}

function snapshotLoopGuardLead_(session, nowMs) {
  const g = ensureLoopGuardState_(session, nowMs);
  const fields = buildLoopGuardLeadFields_(session);
  g.leadSnapshot = {
    phone: fields.phone,
    notes: fields.notesPrefix,
    ai_action: fields.ai_action,
    step: (g.exit && g.exit.step) || g.lastStep || '',
    turns: g.userTurns || userTurnCount_(session),
    elapsedMs: (g.exit && g.exit.elapsedMs != null) ? g.exit.elapsedMs : loopGuardElapsedMs_(session, nowMs)
  };
  g.saveRequested = true;
  return g.leadSnapshot;
}

function markLoopGuardExit_(session, step, nowMs) {
  const g = ensureLoopGuardState_(session, nowMs);
  g.lastStep = step;
  g.hungUp = true;
  g.exit = { step: step, turns: g.userTurns || userTurnCount_(session), elapsedMs: loopGuardElapsedMs_(session, nowMs) };
  snapshotLoopGuardLead_(session, nowMs);
  logLoopGuardStep_(session, step);
  return g.leadSnapshot;
}

function commitLoopGuardReply_(session, reply, opts) {
  opts = opts || {};
  const isSpanish = !!(session && session.isSpanish);
  let spoken = neverEmptyReply(reply, { isSpanish: isSpanish });
  session.conversation = session.conversation || [];
  session.conversation.push({ role: 'assistant', content: spoken });
  session.replyCommitted = true;
  return spoken;
}

function maybePrependSoftCap_(session, reply, nowMs) {
  const g = ensureLoopGuardState_(session, nowMs);
  if (g.softCapSpoken || g.hungUp) return reply;
  const caps = loopGuardCaps_(session);
  if (loopGuardElapsedMs_(session, nowMs) < caps.LOOP_SOFT_CAP_MS) return reply;
  if (inActiveCallbackReadback_(session)) return reply;
  g.softCapSpoken = true;
  logLoopGuardStep_(session, 'D-soft');
  const line = loopGuardLines_(!!(session && session.isSpanish), session).soft;
  const body = String(reply || '').trim();
  if (!body) return line;
  if (normalizeLoopText_(body) === normalizeLoopText_(line)) return body;
  return line + ' ' + body;
}

function nextLoopGuardLadderReply_(session, prefer, nowMs) {
  const g = ensureLoopGuardState_(session, nowMs);
  const lines = loopGuardLines_(!!(session && session.isSpanish), session);
  let step = prefer || 'B';
  if (g.lastStep === 'B' || g.lastStep === 'C' || g.messageFlow && prefer === 'B' && g.noProgressTurns >= 5) {
    if (prefer === 'C' || g.noProgressTurns >= 5 || (g.lastStep === 'B' && g.silenceTurns >= 2) || g.lastStep === 'B' && prefer === 'B') {
      step = 'C';
    }
  }
  if (step === 'A' && (g.lastStep === 'A' || g.noProgressTurns >= 3 || g.repeatCount >= 2)) step = 'B';
  if (step === 'B' && (g.lastStep === 'B' && wouldBeThirdLeoRepeat_(session, stepBLine_(session)))) step = 'C';
  // D-20261120 fix 1: name and message already captured, so step B has nothing to ask.
  if (step === 'B' && loopGuardCapturedName_(session) && loopGuardHasMessage_(session)) step = 'C';
  if (step === 'C') {
    g.lastStep = 'C';
    return { step: 'C', reply: stallCloseLine_(session), hangUp: true };
  }
  if (step === 'B') {
    g.lastStep = 'B';
    g.messageFlow = true;
    return { step: 'B', reply: stepBLine_(session), hangUp: false };
  }
  // D-20261124-14: after a name is captured, continue the request. Never the main menu.
  if (loopGuardCapturedName_(session)) {
    g.lastStep = 'B';
    g.messageFlow = true;
    const n = nextMessageFlowLine_(session);
    return { step: n.close ? 'C' : 'B', reply: n.reply, hangUp: n.close };
  }
  g.lastStep = 'A';
  return { step: 'A', reply: lines.A, hangUp: false };
}

function applyLeoRepeatGuard_(session, reply, nowMs) {
  const g = ensureLoopGuardState_(session, nowMs);
  if (!wouldBeThirdLeoRepeat_(session, reply)) {
    g.leoRepeat = 0;
    return { reply: reply, replaced: false, hangUp: false, step: null };
  }
  g.leoRepeat = (g.leoRepeat || 0) + 1;
  const lines = loopGuardLines_(!!(session && session.isSpanish), session);
  // A slow but engaged caller (progress this turn, counters at 0) must not be
  // cut off before the hard cap just because the model repeated itself.
  const engaged = g.noProgressTurns === 0;
  if (g.lastStep === 'B' && !engaged) {
    logLoopGuardStep_(session, 'leoRepeat->C');
    return { reply: stallCloseLine_(session), replaced: true, hangUp: true, step: 'C' };
  }
  logLoopGuardStep_(session, 'leoRepeat->B');
  g.lastStep = g.lastStep === 'C' ? 'C' : 'B';
  g.messageFlow = true;
  // D-20261120 fix 1: name and message already in, so confirm the callback or close; never re-ask.
  if (loopGuardCapturedName_(session) && loopGuardHasMessage_(session)) {
    const n = nextMessageFlowLine_(session);
    return { reply: n.reply, replaced: true, hangUp: n.close, step: n.close ? 'C' : 'B' };
  }
  return { reply: stepBLine_(session), replaced: true, hangUp: false, step: 'B' };
}

function finishLoopGuardHangup_(session, step, reply, nowMs) {
  const spoken = commitLoopGuardReply_(session, reply, {});
  markLoopGuardExit_(session, step, nowMs);
  return { spoken: spoken, intercepted: 'loop_guard_' + step, hungUp: true, leadSnapshot: session.loopGuard.leadSnapshot };
}

function noteLoopGuardProgress_(session, reason) {
  const g = ensureLoopGuardState_(session);
  g.noProgressTurns = 0;
  g.repeatCount = 0;
  g.silenceTurns = 0;
  g.lastProgressReason = reason || 'progress';
}

function runLoopGuardTurn_(session, nowMs) {
  const g = ensureLoopGuardState_(session, nowMs);
  if (g.hungUp) return { spoken: '', intercepted: 'loop_guard_ended', hungUp: true, leadSnapshot: g.leadSnapshot };
  const userText = lastTurnByRole_(session, 'user');
  g.userTurns = userTurnCount_(session);
  const classified = classifyLoopCallerTurn_(session, userText);
  if (classified.silence) g.silenceTurns += 1;
  else g.silenceTurns = 0;
  if (classified.isRepeat) g.repeatCount += 1;
  else g.repeatCount = 0;
  g.lastCallerNorm = classified.norm || g.lastCallerNorm;
  if (classified.progress) noteLoopGuardProgress_(session, classified.intent || 'slot');
  else g.noProgressTurns += 1;

  const isSpanish = !!(session && session.isSpanish);
  const lines = loopGuardLines_(isSpanish, session);

  // Keyword shortcut, only the first time that keyword starts a flow.
  // A repeated "Message" with no new slot is no-progress, not a fresh start.
  // D-20261120 fix 2 (lead 200101): after the office handoff asked "Would you
  // like to leave a message?", a plain yes ("Ya", "Yes") starts the message.
  const handoffGiven = officeLineAlreadyGiven_(session);   // D-20261123-01: the guard's OR the model's office line
  if (!classified.keyword && !g.messageFlow && handoffGiven &&
      /^(yes|yeah|yep|yup|yea|ya|yah|sure|ok|okay|please|si|claro|por favor)\b/.test(classified.norm || '') && !/\b(no|not|nope|dont)\b/.test(classified.norm || '') &&
      /(leave a message\?|desea dejar un mensaje\?)\s*$/i.test(lastTurnByRole_(session, 'assistant') || '')) {
    classified.keyword = { intent: 'message', spanish: false };
    classified.progress = true;
    noteLoopGuardProgress_(session, 'message_offer_yes');
  }
  // A repeated ask for a person after the handoff is not a stall: the caller
  // still wants a person, so it goes to the message (below), not the menu.
  const repeatOfficeAsk = !!(classified.keyword && classified.keyword.intent === 'office' && handoffGiven && !g.messageFlow && !classified.progress);
  if (repeatOfficeAsk) { classified.progress = true; noteLoopGuardProgress_(session, 'office_repeat'); }
  if (classified.keyword && classified.progress) {
    if (classified.keyword.spanish && session && !session.isSpanish) session.isSpanish = true;
    const replyLang = !!(session && session.isSpanish);
    // A second ask for a person after the office line was already given: the
    // route failed for them, so take the message (TAKE THE MESSAGE rule).
    const secondOfficeAsk = classified.keyword.intent === 'office' && handoffGiven;
    const staffKey_ = classified.keyword.staff || '';   // D-20261207-02
    const urgentAsk_ = PERSON_URGENT_ON_ && classified.keyword.intent === 'office' && personUrgentDue_(session);   // D-20261208-12
    if (secondOfficeAsk) classified.keyword = { intent: 'message', spanish: classified.keyword.spanish };
    let raw = loopGuardKeywordReply_(session, classified.keyword.intent, replyLang, nowMs, staffKey_);
    if (classified.keyword.intent === 'office') g.officeHandoffGiven = true;
    if (classified.keyword.intent === 'message') {
      g.messageFlow = true;
      // Never re-ask a captured name.
      if (loopGuardCapturedName_(session) || !nameAskAllowed_(session)) { raw = loopGuardLines_(replyLang, session).askMessage; g.messageAsked = true; }
      // D-20261123-01 fix 2: second ask for a person goes straight to the message, with open-now status.
      if (secondOfficeAsk) { raw = (staffKey_ && STAFF_EXT1_ON_ && STAFF_EXT1_TABLE_[staffKey_]) ? staffSecondAskLine_(session, replyLang, loopGuardNow_(session, nowMs), staffKey_) : officeSecondAskLine_(session, replyLang, nowMs); if (loopGuardCapturedName_(session)) g.messageAsked = true; }
    }
    if (urgentAsk_) {   // D-20261208-12: 2nd ask, or 1st ask on a repeat call within 15 minutes
      raw = personUrgentLine_(session, replyLang, loopGuardNow_(session, nowMs), staffKey_);
      g.messageFlow = true; g.officeHandoffGiven = true;
      if (loopGuardCapturedName_(session) || !nameAskAllowed_(session)) g.messageAsked = true;
      session.personUrgent = true;
    }
    if (classified.keyword.intent === 'goodbye') {
      const spoken = commitLoopGuardReply_(session, maybePrependSoftCap_(session, raw, nowMs), {});
      // Willing close still saves the lead, but it is not a stalled-call exit.
      g.saveRequested = true;
      g.hungUp = true;
      g.lastStep = 'goodbye';
      logLoopGuardStep_(session, 'keyword_goodbye');
      return { spoken: spoken, intercepted: 'loop_guard_keyword_goodbye', hungUp: true, leadSnapshot: null };
    }
    const guarded = applyLeoRepeatGuard_(session, raw, nowMs);
    if (guarded.hangUp) return finishLoopGuardHangup_(session, guarded.step || 'C', guarded.reply, nowMs);
    const spoken = commitLoopGuardReply_(session, maybePrependSoftCap_(session, guarded.reply, nowMs), {});
    logLoopGuardStep_(session, 'keyword_' + classified.keyword.intent);
    if (classified.keyword.intent === 'message') g.lastStep = g.lastStep || 'keyword_message';
    return { spoken: spoken, intercepted: 'loop_guard_keyword_' + classified.keyword.intent, hungUp: false };
  }

  // Step C: 5 no-progress turns, or 2 silence turns after step B.
  if (g.noProgressTurns >= 5 || (g.lastStep === 'B' && g.silenceTurns >= 2)) {
    return finishLoopGuardHangup_(session, 'C', stallCloseLine_(session), nowMs);
  }

  // Repeats, or 3 no-progress turns: step B, once. (repeats jump straight to B)
  const alreadyB = (g.lastStep === 'B' || g.lastStep === 'C' || g.lastStep === 'D');
  if (!alreadyB && (g.noProgressTurns >= 3 || g.repeatCount >= 2)) {
    const next = nextLoopGuardLadderReply_(session, 'B', nowMs);
    if (next.hangUp) return finishLoopGuardHangup_(session, next.step, next.reply, nowMs);
    const spoken = commitLoopGuardReply_(session, maybePrependSoftCap_(session, next.reply, nowMs), {});
    logLoopGuardStep_(session, next.step);
    return { spoken: spoken, intercepted: 'loop_guard_' + next.step, hungUp: false };
  }

  // 2 no-progress turns: step A, once, unless a later step already ran.
  const alreadyA = alreadyB || g.lastStep === 'A';
  if (!alreadyA && g.noProgressTurns >= 2) {
    const next = nextLoopGuardLadderReply_(session, 'A', nowMs);
    if (next.hangUp) return finishLoopGuardHangup_(session, next.step, next.reply, nowMs);
    const spoken = commitLoopGuardReply_(session, maybePrependSoftCap_(session, next.reply, nowMs), {});
    logLoopGuardStep_(session, next.step);
    return { spoken: spoken, intercepted: 'loop_guard_' + next.step, hungUp: false };
  }

  // In message flow with a no-progress turn that has not hit a ladder step yet:
  // ask for whatever is still missing (D-20261120 fix 1: never the name once
  // captured), or save and close politely when everything is in.
  if (g.messageFlow && !classified.progress) {
    const nextLine = nextMessageFlowLine_(session);
    if (nextLine.close) return finishLoopGuardHangup_(session, 'C', nextLine.reply, nowMs);
    const reask = nextLine.reply;
    const guarded = applyLeoRepeatGuard_(session, reask, nowMs);
    if (guarded.hangUp) return finishLoopGuardHangup_(session, guarded.step || 'C', guarded.reply, nowMs);
    const spoken = commitLoopGuardReply_(session, maybePrependSoftCap_(session, guarded.reply, nowMs), {});
    return { spoken: spoken, intercepted: 'loop_guard_name_reask', hungUp: false };
  }

  return null;
}

function maybeLoopGuardHardCap_(session, nowMs) {
  const g = ensureLoopGuardState_(session, nowMs);
  if (g.hungUp) return { spoken: '', intercepted: 'loop_guard_ended', hungUp: true, leadSnapshot: g.leadSnapshot };
  const caps = loopGuardCaps_(session);
  if (loopGuardElapsedMs_(session, nowMs) < caps.LOOP_HARD_CAP_MS) return null;
  const lines = loopGuardLines_(!!(session && session.isSpanish), session);
  return finishLoopGuardHangup_(session, 'D', stallCloseLine_(session), nowMs);
}

// ---------- D-20261210-09 (STAGED, not deployed): first name and callback number before the office line, and before a call ends ----------
// Leads 200204, 200207, 200208 and 200209 (Dec 9 and 10 2026) were all saved with no caller name: Leo gave the office number (and, on
// 200209, a blocked caller ID left no number at all) and the call ended before anyone had a name or a callback number. With
// LEO_NAME_CALLBACK_FIRST=true:
//  - before Leo says the office number (a request for a person, the office or a named staff member, while the office is open) it gets
//    the caller's first name, then confirms the callback number with the existing read-back (the number they are calling from, or the
//    number they give; a restricted or blocked caller ID gets "what number should the team call you back at"), then gives the office
//    line and offers the message;
//  - before Leo ends a leasing, message or resident call it asks for whichever of the two is still missing;
//  - a caller who dodges is asked once more (two asks per item, never a third); after that Leo carries on exactly as before;
//  - never for maintenance calls, vendor or sales calls, or once the office line has already been given on the call.
// Off unless LEO_NAME_CALLBACK_FIRST is exactly true.
const NAME_CB_FIRST_ON_ = String(process.env.LEO_NAME_CALLBACK_FIRST || '').trim().toLowerCase() === 'true';
const GATE_MAX_ASKS_ = 2;
function nameGateLines_(es, firstName, goodbye) {
  const nm = firstName ? String(firstName).split(/\s+/)[0] : '';
  const cbBase = loopGuardLinesBase_(es).askCallback;
  if (es) return {
    name1: goodbye ? 'Antes de que cuelgue, ¿me puede dar su nombre?' : 'Claro. Antes de darle el número de la oficina, ¿me puede dar su nombre?',
    name2: 'Solo necesito su nombre para que el equipo sepa a quién llamar. ¿Me puede dar su nombre, por favor?',
    cb1: (nm ? 'Gracias, ' + nm + '. ' : '') + (goodbye ? 'Antes de que cuelgue, ' + cbBase.charAt(0).toLowerCase() + cbBase.slice(1) : cbBase),
    cb2: 'Solo para confirmar, ¿es este el mejor número para devolverle la llamada?',
    rs1: (nm ? 'Gracias, ' + nm + '. ' : '') + 'No veo un número en esta llamada. ¿Cuál es el mejor número para que el equipo le devuelva la llamada, empezando con el código de área?',
    rs2: 'Todavía necesito un número para que el equipo le devuelva la llamada. ¿Cuál es, empezando con el código de área?'
  };
  return {
    name1: goodbye ? 'Before you go, can I get your first name?' : 'Of course. Before I give you the office number, can I get your first name?',
    name2: 'I just need a first name so the team knows who to ask for. Can I get your first name?',
    cb1: (nm ? 'Thanks, ' + nm + '. ' : '') + (goodbye ? 'Before you go, is the number you\'re calling from the best one for a callback?' : cbBase),
    cb2: 'Just to be sure the team can reach you, is the number you\'re calling from the best one for a callback?',
    rs1: (nm ? 'Thanks, ' + nm + '. ' : '') + 'I don\'t see a number on this call. What\'s the best number for the team to call you back, starting with the area code?',
    rs2: 'I still need a number so the team can call you back. What number should they call, starting with the area code?'
  };
}
function nameGateAllLines_() {
  const out = [];
  [false, true].forEach(es => [false, true].forEach(gb => { const l = nameGateLines_(es, '', gb); Object.keys(l).forEach(k => out.push({ k: k, norm: normalizeLoopText_(l[k]) })); }));
  return out;
}
let NAME_GATE_LINES_CACHE_ = null;
function nameGateAskKind_(text) {   // 'name' | 'cb' | '' for one assistant turn
  const n = normalizeLoopText_(String(text || '').replace(/\[cut off by caller\]/g, ''));
  if (!n) return '';
  NAME_GATE_LINES_CACHE_ = NAME_GATE_LINES_CACHE_ || nameGateAllLines_();
  const hit = NAME_GATE_LINES_CACHE_.find(l => l.norm && n.indexOf(l.norm) !== -1);
  if (!hit) return '';
  return /^name/.test(hit.k) ? 'name' : 'cb';
}
function nameGateAskCounts_(session) {
  const turns = (session && Array.isArray(session.conversation)) ? session.conversation : [];
  let name = 0, cb = 0;
  turns.forEach(m => {
    if (!m || m.role !== 'assistant') return;
    const k = nameGateAskKind_(m.content);
    if (k === 'name') name++;
    else if (k === 'cb' || assistantAskedCallingFromBest_(m.content) || (CALLBACK_ASK_CAP_ON_ && callbackAskInText_(m.content))) cb++;   // D-20261211-01: Leo's own reworded asks count too
  });
  return { name: name, cb: cb };
}
function nameGateRestricted_(session) { return !normalizeUsPhone_(session && session.from); }
function nameGateCbDone_(session) {
  const cb = session && session.callbackReadback;
  return !!(cb && cb.phase === 'done' && (cb.status === 'caller_id' || cb.status === 'confirmed' || cb.status === 'unconfirmed'));
}
// What is still missing and may still be asked: { name, cb, nameAsks, cbAsks, needName, needCb }
// A role word or a refusal is never a name ("Or manager." was saved as the name on lead 200209).
const GATE_NOT_NAME_RE_ = /\b(manager|management|leasing|office|operator|representative|rep|person|human|someone|somebody|anyone|agent|supervisor|associate|desk|number|connect|transfer|speak|talk|nobody|nothing|none|no|nope|not|dont|just|give|already|live|living|here|there|resident|tenant|unit|apartment|yes|yeah|yep|ok|okay|sure|hi|hello|hey|thanks|thank|well|um|uh|maybe|sorry|wait|hold|si|hola|gracias|bueno|vivo|aqui|residente|inquilino|gerente|oficina|persona|representante|alguien|numero|nadie)\b/;
function nameGateName_(session) {
  // The answer right after a name question (from the gate or the live message flow): one to three words, not a role word or a refusal.
  const conv = (session && Array.isArray(session.conversation)) ? session.conversation : [];
  for (let i = conv.length - 1; i > 0; i--) {
    const m = conv[i], prev = conv[i - 1];
    if (!m || m.role !== 'user' || !prev || prev.role !== 'assistant') continue;
    const pk = String(prev.content || '');
    if (!(nameGateAskKind_(pk) === 'name' || /first name/i.test(pk) || /\bnombre\b/i.test(pk))) continue;
    let ans = String(m.content || '').trim().split(/[.,!?;]/)[0].replace(/^\s*(?:it'?s|it is|this is|my name is|my name's|i am|i'm|im|me llamo|mi nombre es|soy|es)\s+/i, '').trim();
    const words = ans.split(/\s+/).filter(Boolean);
    if (!words.length || words.length > 3) continue;
    const cand = words[0];
    if (!/^[A-Za-z\u00c0-\u017f][A-Za-z\u00c0-\u017f'\u2019-]{1,20}$/.test(cand)) continue;
    if (GATE_NOT_NAME_RE_.test(normalizeLoopText_(ans))) continue;
    let ok = false;
    try { ok = isValidName_(cand); } catch (e) { ok = false; }
    if (ok) return cand.charAt(0).toUpperCase() + cand.slice(1);
  }
  const n = loopGuardCapturedName_(session) || '';
  if (n) return GATE_NOT_NAME_RE_.test(normalizeLoopText_(n)) ? '' : n;
  // a caller who introduced themselves on their own ("This is Sam.", "My name is Dana.") does not get asked again
  const turns = (session && Array.isArray(session.conversation)) ? session.conversation : [];
  for (let i = turns.length - 1; i >= 0; i--) {
    const m = turns[i];
    if (!m || m.role !== 'user') continue;
    const mm = String(m.content || '').match(/\b(?:my name is|my name's|this is|me llamo|mi nombre es|soy)\s+([A-Za-z\u00c0-\u017f][A-Za-z\u00c0-\u017f'\u2019-]{1,20})\b/i);
    if (!mm) continue;
    const cand = mm[1];
    if (/^(a|an|the|calling|looking|interested|regarding|about|just|not|with|from|at|in|for|here|there|your|my|an?|un|una|el|la)$/i.test(cand)) continue;
    let ok = false;
    try { ok = isValidName_(cand) && !GATE_NOT_NAME_RE_.test(normalizeLoopText_(cand)); } catch (e) { ok = false; }
    if (ok) return cand;
  }
  return '';
}
function nameGateState_(session) {
  const asks = nameGateAskCounts_(session);
  const name = nameGateName_(session);
  const cbDone = nameGateCbDone_(session);
  return { name: name, cbDone: cbDone, nameAsks: asks.name, cbAsks: asks.cb, needName: !name && asks.name < GATE_MAX_ASKS_, needCb: !cbDone && asks.cb < GATE_MAX_ASKS_ };
}
// A calls the gate never touches.
function nameGateExcluded_(session) {
  const conv = (session && session.conversation) || [];
  try { if (session.aiFallback) return true; } catch (e) { /* ignore */ }
  try { if (isMaintenanceCall(conv, { recentUserTurns: 3 })) return true; } catch (e) { return true; }
  try { if (nonLeadBusinessCall_(conv)) return true; } catch (e) { return true; }
  try { if (conv.some(m => m && m.role === 'user' && /\b(maintenance|mantenimiento|work order|repair|repairs|reparacion|reparaciones)\b/i.test(normalizeLoopText_(m.content || '')))) return true; } catch (e) { return true; }
  return false;
}
// The caller's unresolved request for a person, the office or a named staff member, while the office line would be given now.
function nameGatePendingOffice_(session, nowMs) {
  if (!NAME_CB_FIRST_ON_ || !session || nameGateExcluded_(session)) return null;
  if (officeLineAlreadyGiven_(session)) return null;
  const conv = session.conversation || [];
  const t = loopGuardNow_(session, nowMs);
  let hit = null;
  for (let i = conv.length - 1; i >= 0 && !hit; i--) {
    const m = conv[i];
    if (!m || m.role !== 'user') continue;
    let kw = null;
    try { kw = loopGuardKeywordIntent_(m.content || '', { property: session.property || null, nowMs: t }); } catch (e) { kw = null; }
    if (kw && kw.intent === 'office') hit = kw;
  }
  if (!hit && session.nameGateWantsNumber) return { intent: 'office', spanish: !!session.isSpanish };   // the model tried to give the number (held back below)
  if (!hit) return null;
  const es = !!(session.isSpanish || hit.spanish);
  const line = (hit.staff && STAFF_EXT1_ON_ && STAFF_EXT1_TABLE_[hit.staff]) ? staffExtLine_(hit.staff, es, t) : humanExtLine_(session, es, t);
  if (!line) return null;   // the office is not open: the live message flow already asks for the name
  return hit;
}
// The office line once the gate is satisfied or used up: status, number and extension, then the message offer with the name ask left out.
function nameGateFinalLine_(session, es, nowMs, staffKey) {
  const viola = messageForViola_(session);
  if (staffKey && STAFF_EXT1_ON_ && STAFF_EXT1_TABLE_[staffKey]) {
    const t = STAFF_EXT1_TABLE_[staffKey];
    const st = staffExtState_(staffKey, nowMs);
    const status = es ? st.es : st.en;
    const ext = staffExtLine_(staffKey, es, nowMs);
    if (D04_ON_) {   // D-20261224-04: name and callback number are in; ask for the brief message before the extension.
      const extLater = ext ? (es ? ' Si prefiere, ' : ' If you prefer, ') + ext.charAt(0).toLowerCase() + ext.slice(1) : ' ' + status;
      return es ? 'Gracias' + (loopGuardCapturedName_(session) ? ', ' + loopGuardCapturedName_(session) : '') + '. ¿Qué desea que le diga a ' + t.name + '?' + extLater
                : 'Thank you' + (loopGuardCapturedName_(session) ? ', ' + loopGuardCapturedName_(session) : '') + '. What would you like me to tell ' + t.name + '?' + extLater;
    }
    return es ? status + ' ' + ext + ' O, si prefiere, le tomo un mensaje para ' + t.name + '. ¿Qué desea que le diga a ' + t.name + '?'
              : status + ' ' + ext + ' Or I can take a message for ' + t.name + '. What would you like me to tell ' + t.name + '?';
  }
  const status = officeStatusLine_(session, es, nowMs);
  const ext = humanExtLine_(session, es, nowMs);
  const head = (status + (ext ? ' ' + ext : '')).trim();
  if (!ext) return es ? head + ' Con gusto le tomo un mensaje para ' + (viola ? 'Viola' : 'el equipo') + '. ¿Qué desea que le diga ' + (viola ? 'a Viola' : 'al equipo') + '?'
                      : head + ' I can take a message for ' + (viola ? 'Viola' : 'the team') + '. What would you like me to tell ' + (viola ? 'Viola' : 'them') + '?';
  return es ? head + ' O, si prefiere, le tomo un mensaje para ' + (viola ? 'Viola' : 'el equipo') + '. ¿Qué desea que le diga ' + (viola ? 'a Viola' : 'al equipo') + '?'
            : head + ' Or I can take a message for ' + (viola ? 'Viola' : 'the team') + '. What would you like me to tell ' + (viola ? 'Viola' : 'them') + '?';
}
// The next gate question for a state, or '' when nothing is left to ask.
function nameGateNextAsk_(session, es, goodbye) {
  const st = nameGateState_(session);
  const L = nameGateLines_(es, st.name, !!goodbye);
  if (st.needName) return st.nameAsks === 0 ? L.name1 : L.name2;
  if (st.needCb) {
    if (nameGateRestricted_(session)) return st.cbAsks === 0 ? L.rs1 : L.rs2;
    return st.cbAsks === 0 ? L.cb1 : L.cb2;
  }
  return '';
}
const GATE_TOPIC_RE_ = /\b(price|prices|rent|cost|how much|tour|tours|apply|application|available|availability|bedroom|bedrooms|hours|open|pet|pets|dog|dogs|deposit|precio|renta|cuanto|recorrido|disponible|horario)\b/;
// The caller says bye (the loop guard would answer "Thank you for calling. Goodbye." and hang up): the name or callback number comes first.
function nameGateGoodbyeIntercept_(session, nowMs) {
  if (nameGateExcluded_(session) || inActiveCallbackReadback_(session)) return null;
  if (session.loopGuard && session.loopGuard.hungUp) return null;
  if (userTurnCount_(session) < 2 || leoSaidGoodbye_(session)) return null;
  const lastUser = lastTurnByRole_(session, 'user');
  let kw = null;
  try { kw = loopGuardKeywordIntent_(lastUser, { property: session.property || null, nowMs: loopGuardNow_(session, nowMs) }); } catch (e) { kw = null; }
  if (!kw || kw.intent !== 'goodbye') return null;
  const es = !!(session.isSpanish || kw.spanish);
  const ask = nameGateNextAsk_(session, es, true);
  if (!ask) return null;
  noteLoopGuardProgress_(session, 'name_callback_gate_goodbye');
  const out = commitLoopGuardReply_(session, ask, {});
  const g2 = session.loopGuard;
  if (g2) { g2.userTurns = userTurnCount_(session); const norm = normalizeLoopText_(lastUser); if (norm) g2.lastCallerNorm = norm; }
  return { spoken: out, intercepted: 'name_callback_gate_goodbye', hungUp: false };
}
function nameGateIntercept_(session, nowMs) {
  if (!NAME_CB_FIRST_ON_ || !session) return null;
  const pending = nameGatePendingOffice_(session, nowMs);
  if (!pending) return nameGateGoodbyeIntercept_(session, nowMs);
  const lastUser = lastTurnByRole_(session, 'user');
  const lastAsst = lastTurnByRole_(session, 'assistant');
  const gateAsked = !!nameGateAskKind_(lastAsst) || assistantAskedCallingFromBest_(lastAsst);
  let isRequest = false;
  try { const kw = loopGuardKeywordIntent_(lastUser, { property: session.property || null, nowMs: loopGuardNow_(session, nowMs) }); isRequest = !!(kw && kw.intent === 'office'); } catch (e) { isRequest = false; }
  if (!isRequest && !gateAsked) return null;
  if (!isRequest && (/[?¿]/.test(lastUser) || loopGuardWordCount_(lastUser) >= 9 || GATE_TOPIC_RE_.test(normalizeLoopText_(lastUser)))) return null;   // a new question: the model answers it, the commit filter still guards the number
  if (!isRequest && inActiveCallbackReadback_(session)) return null;
  const es = !!(session.isSpanish || pending.spanish);
  const t = loopGuardNow_(session, nowMs);
  if (pending.spanish && !session.isSpanish) session.isSpanish = true;
  let spoken = nameGateNextAsk_(session, es, false);
  let kind = 'name_callback_gate';
  if (!spoken) {
    spoken = nameGateFinalLine_(session, es, t, pending.staff || '');
    kind = 'name_callback_gate_done';
    const g = ensureLoopGuardState_(session, nowMs); g.officeHandoffGiven = true;
  }
  noteLoopGuardProgress_(session, kind);
  const out = commitLoopGuardReply_(session, spoken, {});
  const g2 = session.loopGuard;
  if (g2) { g2.userTurns = userTurnCount_(session); const norm = normalizeLoopText_(lastUser); if (norm) g2.lastCallerNorm = norm; }
  return { spoken: out, intercepted: kind, hungUp: false };
}
// The scripted callback read-back just finished a caller's confirmation: if the gate was waiting on it, the office line follows.
function nameGateAfterCallback_(session, nowMs) {
  if (!NAME_CB_FIRST_ON_ || !session || !nameGateCbDone_(session)) return;
  const pending = nameGatePendingOffice_(session, nowMs);
  if (!pending) return;
  const asks = nameGateAskCounts_(session);
  if (!asks.name && !asks.cb) return;   // not a gate flow (a plain message-taking read-back)
  if (nameGateState_(session).needName) return;   // the name is still wanted first
  const turns = session.conversation;
  const last = turns[turns.length - 1];
  if (!last || last.role !== 'assistant') return;
  const es = !!(session.isSpanish || pending.spanish);
  const kept = splitSentences_(String(last.content || '')).filter(sn => !INTAKE_ANYTHING_ELSE_RE_.test(sn)).join(' ').trim();
  last.content = (kept ? kept + ' ' : '') + nameGateFinalLine_(session, es, loopGuardNow_(session, nowMs), pending.staff || '');
  ensureLoopGuardState_(session, nowMs).officeHandoffGiven = true;
}
const GATE_OFFICE_NUMBER_RE_ = /(six oh two|six zero two|seis cero dos)[ ,.-]*(nine nine seven|nueve nueve siete)[ ,.-]*(two nine two eight|dos nueve dos ocho)|\(?602\)?[ .-]?997[ .-]?2928/i;
// Commit filter: the model never gives the office number, and never says goodbye, while the name or callback number is still wanted.
function nameGateCommit_(spoken, session, opts) {
  if (!NAME_CB_FIRST_ON_ || !session) return spoken;
  try {
    const text = String(spoken || '');
    if (!text.trim() || nameGateExcluded_(session)) return spoken;
    if (inActiveCallbackReadback_(session)) return spoken;
    const es = !!((opts && opts.isSpanish) || session.isSpanish);
    const t = loopGuardNow_(session);
    const givesNumber = GATE_OFFICE_NUMBER_RE_.test(text) && !/(extension|extensi[oó]n) (three|3|tres)\b/i.test(text) && !/\b(maintenance|mantenimiento)\b/i.test(text);
    if (givesNumber) {
      if (officeLineAlreadyGiven_(session)) return spoken;
      const ask = nameGateNextAsk_(session, es, false);
      if (ask) { session.nameGateWantsNumber = true; console.log('Name and callback first (D-20261210-09): office number held back'); return ask; }
      const g = ensureLoopGuardState_(session); g.officeHandoffGiven = true;
      return spoken;
    }
    if (LEO_GOODBYE_RE_.test(text.replace(/\[cut off by caller\]/g, '')) && userTurnCount_(session) >= 1) {
      if (leoSaidGoodbye_(session)) return spoken;
      const ask = nameGateNextAsk_(session, es, true);
      if (ask) { console.log('Name and callback first (D-20261210-09): goodbye held back'); return ask; }
    }
  } catch (e) { console.error('D-20261210-09 filter skipped:', e && e.message); }
  return spoken;
}
// ---------- D-20261211-01 (STAGED, not deployed): callback-number ask cap and repeated-goodbye close ----------
// Call 200211 (NMF, Dec 10 2026, 5:35 PM AZ, resident with a tow warning): the D-20261210-09 goodbye filter asked once "Before you go,
// is the number you're calling from the best one for a callback?" (its cap of 2 only covers its own scripted lines). The caller never
// answered yes or no, so the scripted read-back never closed, and the model, following the message-taking prompt ("Is the number
// you're calling from the best one for a callback?"), re-asked in its own words 7 times; nothing in code capped the model's asks.
// After Leo's goodbye, the caller kept talking without a wrap-up phrase, so post_goodbye_close (D-20261127-04) never fired and the model
// said goodbye 6 more times. With LEO_CALLBACK_ASK_CAP=true:
//  - commit filter: once Leo has asked for the callback number twice within its last 4 turns (scripted or in the model's own
//    words), a further callback-number question is dropped from the reply, and none is asked again on that call; the read-back closes unconfirmed and Leo says the team will call back at the
//    number the caller is calling from (or, with no caller ID, that the message goes to the team);
//  - after Leo has said goodbye twice, a caller turn with no new request gets one closing line and the call ends.
// Off unless LEO_CALLBACK_ASK_CAP is exactly true. Works with or without LEO_NAME_CALLBACK_FIRST.
const CALLBACK_ASK_CAP_ON_ = String(process.env.LEO_CALLBACK_ASK_CAP || '').trim().toLowerCase() === 'true';
const CALLBACK_ASK_MAX_ = 2;
const CALLBACK_ASK_RE_ = /\b(number youre calling from|number you are calling from|best (callback|call back) number|callback number|best (number|way|one) (for (her|him|them|viola|the team|the office|us|you) )?to (call|reach|contact)|say (your|the) (best )?(callback |call back |phone )?number|repeat (your|the) (full )?(phone )?number|number (for|to) (call|reach) you|mejor numero|numero (para|donde) (devolverle|llamarle|contactarle)|numero desde el que)\b/;
// One sentence that asks for or about the callback number.
function callbackAskSentence_(sentence) {
  const raw = String(sentence || '');
  if (!/[?¿]/.test(raw)) return false;
  const t = flattenCbText_(raw);
  if (/\b(office|oficina) (number|line|numero)\b/.test(t)) return false;   // the office line, not the caller's number
  return assistantAskedCallingFromBest_(raw) || CALLBACK_ASK_RE_.test(t);
}
function callbackAskInText_(text) {
  return splitSentences_(String(text || '').replace(/\[cut off by caller\]/g, '')).some(callbackAskSentence_);
}
// Callback-number asks in Leo's last `window` turns (all turns when window is not given).
const CALLBACK_ASK_WINDOW_ = 4;
function callbackAskCount_(session, window) {
  let turns = (session && Array.isArray(session.conversation)) ? session.conversation.filter(m => m && m.role === 'assistant') : [];
  if (window) turns = turns.slice(-window);
  let n = 0;
  turns.forEach(m => {
    if (!m || m.role !== 'assistant') return;
    let gateCb = false;
    try { gateCb = NAME_CB_FIRST_ON_ && nameGateAskKind_(m.content) === 'cb'; } catch (e) { gateCb = false; }
    if (gateCb || callbackAskInText_(m.content)) n++;
  });
  return n;
}
function callbackCapCloseLine_(session, es) {
  const viola = (function () { try { return messageForViola_(session); } catch (e) { return false; } })();
  if (!normalizeUsPhone_(session && session.from)) {
    return es ? 'Le paso su mensaje ' + (viola ? 'a Viola' : 'al equipo') + '.' : "I'll pass your message to " + (viola ? 'Viola' : 'the team') + '.';
  }
  return es ? (viola ? 'Viola le devolverá' : 'El equipo le devolverá') + ' la llamada al número desde el que llama.'
            : (viola ? 'Viola will' : 'The team will') + " call you back at the number you're calling from.";
}
// Commit filter: past the cap, the callback-number question is dropped and never asked again.
function capCallbackAsks_(spoken, session, opts) {
  if (!CALLBACK_ASK_CAP_ON_ || !session) return spoken;
  try {
    const text = String(spoken || '');
    if (!text.trim() || inActiveCallbackReadback_(session)) return spoken;
    if (!callbackAskInText_(text)) return spoken;
    // Two asks within Leo's last 4 turns is the cap; once Leo has had to stop, it does not ask again on this call.
    if (!session.callbackAskCapped && callbackAskCount_(session, CALLBACK_ASK_WINDOW_) < CALLBACK_ASK_MAX_) return spoken;
    session.callbackAskCapped = true;
    const es = !!((opts && opts.isSpanish) || session.isSpanish);
    const kept = splitSentences_(text).filter(sn => !callbackAskSentence_(sn)).join(' ').trim();
    const cb = ensureCallbackReadbackState_(session);
    if (cb.phase !== 'done') { cb.status = 'unconfirmed'; cb.phase = 'done'; }
    // Say where the call back goes only once on the call (and always when nothing else is left to say).
    const CB_SAID_RE = /\b(call you back|reach you|le devolver[aá] la llamada)\b.*\b(this number|number you'?re calling from|n[uú]mero desde el que)\b/i;
    const saidBefore = (session.conversation || []).some(m => m && m.role === 'assistant' && CB_SAID_RE.test(String(m.content || '')));
    const needLine = loopGuardWordCount_(kept) < 4 || !(saidBefore || CB_SAID_RE.test(kept));
    const out = ((kept ? kept + ' ' : '') + (needLine ? callbackCapCloseLine_(session, es) : '')).trim();
    console.log('Callback ask capped (D-20261211-01): asks=' + callbackAskCount_(session));
    return out;
  } catch (e) { console.error('D-20261211-01 cap skipped:', e && e.message); return spoken; }
}
function goodbyeCount_(session) {
  const turns = (session && Array.isArray(session.conversation)) ? session.conversation : [];
  return turns.filter(m => m && m.role === 'assistant' && LEO_GOODBYE_RE_.test(String(m.content || '').replace(/\[cut off by caller\]/g, ''))).length;
}
// A caller turn after the goodbye that is a real new request (the model should answer it, not hang up).
function postGoodbyeRealRequest_(text, session) {
  const raw = String(text || '');
  const norm = normalizeLoopText_(raw);
  if (!norm) return false;
  if (/\b(wait|hold on|hang on|one more|another question|actually|question|espere|espera|otra pregunta|una pregunta|una cosa mas)\b/.test(norm)) return true;
  if (/\b(maintenance|mantenimiento|emergency|emergencia|leak|leaking|fire|flood|locked out|no heat|no water|gas smell)\b/.test(norm)) return true;
  if (GATE_TOPIC_RE_.test(norm)) return true;
  let kw = null;
  try { kw = loopGuardKeywordIntent_(raw, { property: (session && session.property) || null }); } catch (e) { kw = null; }
  if (kw && kw.intent && kw.intent !== 'goodbye') return true;
  return splitSentences_(raw).some(sn => /[?¿]/.test(sn) && /\b(what|when|where|why|which|who|how|can you|could you|do you|will you|are you|is there|que|cuando|donde|como|puede|podria)\b/.test(normalizeLoopText_(sn)) && loopGuardWordCount_(sn) >= 3);
}
function repeatGoodbyeCloseLine_(session) {
  const es = !!(session && session.isSpanish);
  const viola = (function () { try { return messageForViola_(session); } catch (e) { return false; } })();
  return es ? 'Entiendo. Me aseguro de que ' + (viola ? 'Viola' : 'el equipo') + ' reciba esto. Gracias por llamar. Adiós.'
            : 'I understand. I\'ll make sure ' + (viola ? 'Viola' : 'the team') + ' gets this. Thank you for calling. Goodbye.';
}

function nameGateLeadNote_(session) {
  if (!NAME_CB_FIRST_ON_ || !session) return '';
  const asks = nameGateAskCounts_(session);
  if (!asks.name && !asks.cb) return '';
  const st = nameGateState_(session);
  const bits = [];
  bits.push(st.name ? 'name ' + String(st.name).split(/\s+/)[0] : 'name not given (asked ' + asks.name + ' time' + (asks.name === 1 ? '' : 's') + ')');
  const cb = session.callbackReadback;
  bits.push(nameGateCbDone_(session) ? 'callback number ' + (cb.status === 'unconfirmed' ? 'not confirmed' : 'confirmed') : 'callback number not confirmed (asked ' + asks.cb + ' time' + (asks.cb === 1 ? '' : 's') + ')');
  if (nameGateRestricted_(session)) bits.push('caller ID was blocked');
  return 'NAME AND CALLBACK (D-20261210-09): ' + bits.join(', ') + '.\n';
}

// A caller who will not give the callback number when asked to repeat it is not asked a third time: the read-back closes unconfirmed and the office line follows.
function nameGateRepeatEscape_(session, nowMs) {
  const cb = session.callbackReadback;
  if (!cb || cb.phase !== 'awaiting_repeat') return;
  const asks = nameGateAskCounts_(session);
  if (!asks.cb || nameGateExcluded_(session)) return;
  if (!nameGatePendingOffice_(session, nowMs)) return;
  const userText = lastTurnByRole_(session, 'user') || '';
  if (lastUserPhone_(userText) || looksLikeShortCallbackAttempt_(userText)) return;
  cb.phase = 'awaiting_confirm';
  cb.attempts = 2;
}
function interceptAfterUserTurn_(session, opts) {
  opts = opts || {};
  const nowMs = loopGuardNow_(session, opts.nowMs);
  ensureLoopGuardState_(session, nowMs);
  if (session.loopGuard && session.loopGuard.hungUp) {
    return { spoken: '', intercepted: 'loop_guard_ended', hungUp: true, leadSnapshot: session.loopGuard.leadSnapshot };
  }
  const hard = maybeLoopGuardHardCap_(session, nowMs);
  if (hard) return hard;
  // v38 read-back first, including mid-confirm "no" / repeat-the-number turns,
  // so the 2-attempt cap is not overridden by the loop guard.
  if (NAME_CB_FIRST_ON_) { try { nameGateRepeatEscape_(session, nowMs); } catch (e) { console.error('D-20261210-09 repeat escape skipped:', e && e.message); } }
  const cbSpoken = maybeScriptedCallbackReply_(session);
  if (cbSpoken) {
    noteLoopGuardProgress_(session, 'callback_readback');
    const g = session.loopGuard;
    if (g) {
      g.userTurns = userTurnCount_(session);
      const norm = normalizeLoopText_(lastTurnByRole_(session, 'user'));
      if (norm) g.lastCallerNorm = norm;
    }
    if (NAME_CB_FIRST_ON_) { try { nameGateAfterCallback_(session, nowMs); } catch (e) { console.error('D-20261210-09 after read-back skipped:', e && e.message); } }   // off unless LEO_NAME_CALLBACK_FIRST=true
    return { spoken: NAME_CB_FIRST_ON_ ? session.conversation[session.conversation.length - 1].content : cbSpoken, intercepted: 'callback_readback', hungUp: false };
  }
  // D-20261208-11: a yes to Leo's tour link offer (off unless LEO_TOUR_LINK_EVERY_CALL=true).
  const tourYes = tourLinkYesIntercept_(session);
  if (tourYes) return tourYes;
  // D-20261210-09: first name and callback number before the office line (off unless LEO_NAME_CALLBACK_FIRST=true).
  if (NAME_CB_FIRST_ON_) { try { const gate = nameGateIntercept_(session, nowMs); if (gate) return gate; } catch (e) { console.error('D-20261210-09 gate skipped:', e && e.message); } }
  // D-20261127-04: after Leo's goodbye, a wrap-up turn ends the call politely (no name re-ask).
  const afterBye = postGoodbyeIntercept_(session, nowMs);
  if (afterBye) return afterBye;
  // D-20261208-12: the caller says no message right after Leo's urgent line. Off unless LEO_PERSON_ASK_URGENT=true.
  const urgentDecline = personUrgentDeclineIntercept_(session, nowMs);
  if (urgentDecline) return urgentDecline;
  const guard = runLoopGuardTurn_(session, nowMs);
  if (guard) return guard;
  return null;
}
function personUrgentDeclineIntercept_(session, nowMs) {
  if (!PERSON_URGENT_ON_ || !session || !session.personUrgentSaid) return null;
  const lastA = lastTurnByRole_(session, 'assistant') || '';
  if (!/\b(mark this urgent|marked this urgent|marcaré como urgente|marqué como urgente)\b/i.test(lastA)) return null;
  const norm = normalizeLoopText_(lastTurnByRole_(session, 'user') || '');
  if (!norm || !(PERSON_NO_MESSAGE_RE_.test(norm) || /^(no|nope|no thanks|no thank you|no gracias|nah|no no)$/.test(norm))) return null;
  const g = ensureLoopGuardState_(session, nowMs);
  g.userTurns = userTurnCount_(session);
  const spoken = commitLoopGuardReply_(session, personUrgentDeclineLine_(session, !!session.isSpanish, nowMs), {});
  g.saveRequested = true;
  g.hungUp = true;
  g.lastStep = 'goodbye';
  logLoopGuardStep_(session, 'person_urgent_decline');
  return { spoken: spoken, intercepted: 'person_urgent_decline', hungUp: true, leadSnapshot: null };
}

function sendConversationRelayEnd_(ws) {
  if (!ws || typeof ws.send !== 'function') return false;
  try {
    ws.send(JSON.stringify({ type: 'end' }));
    return true;
  } catch (e) {
    return false;
  }
}

async function maybePostAndHangUpFromGuard_(session, ws, result) {
  if (!result || !session) return;
  if (result.hungUp && session.loopGuard) {
    session.loopGuard.saveRequested = true;
    try { await postLeadToDashboard(session); } catch (e) { console.error('Lead post error:', e && e.message ? e.message : e); }
    sendConversationRelayEnd_(ws);
  }
}

// ============================================================
// PASS 17: CALL LIMITS (silence watchdog, max call length, upstream failure)
// ============================================================
// Why: call CAeb40f6... (WindSong on staging, Nov 18 2026) stayed connected
// 3h05m. Leo's line "Let me take a message ... What's your first name?" hit a
// ConversationRelay TTS error (64111), the caller went quiet, and nothing in
// this server ever ended a quiet call: no silence timer, no max length, and the
// 10 s WebSocket ping kept the session alive. The TwiML has no action URL, so
// the call lasted as long as /ws stayed open.
//
// What this adds (all env-configurable, safe defaults):
// - Silence: no caller prompt/interrupt/dtmf and no Leo text for
//   CALL_SILENCE_PROMPT_MS (30 s) -> Leo says "Are you still there?" once
//   (EN/ES). Still nothing for CALL_SILENCE_HANGUP_MS (20 s) -> short goodbye,
//   then end the call. The timer pauses while Leo is generating a reply.
// - Max length: CALL_MAX_DURATION_MS (20 min) -> polite goodbye, end the call.
//   Second layer: at setup the call's Twilio timeLimit is set to the max length
//   plus CALL_REST_TIME_LIMIT_PAD_S (60 s), so Twilio itself drops the call even
//   if this process stalls (CALL_REST_TIME_LIMIT=false turns that off).
// - Upstream AI failure: a Claude stream error, an exception starting the
//   stream, or a reply that takes longer than CALL_LLM_TURN_TIMEOUT_MS (20 s)
//   -> apology with the office number, then end the call (no open line).
// Ending a call = ConversationRelay {type:'end'} (the documented way; no action
// URL means Twilio has no next verb and hangs up), then REST
// calls(sid).update({status:'completed'}) as backup, then close the WebSocket.
// Every forced hang-up logs "Forced hang-up: reason=<silence|max_length|
// upstream_closed> ... callSid=<sid>". Credentials are never logged.
// CALL_LIMITS_ENABLED=false turns the whole watchdog off (pre-pass-17 behaviour).
function callLimitEnvInt_(name, def, min) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return def;
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n) || n < min) {
    console.warn(`Call limits: ignoring ${name}=${raw} (must be a number >= ${min}); using ${def}`);
    return def;
  }
  return n;
}
const CALL_LIMITS_ENABLED       = process.env.CALL_LIMITS_ENABLED !== 'false';
const CALL_SILENCE_PROMPT_MS    = callLimitEnvInt_('CALL_SILENCE_PROMPT_MS', 30000, 5000);
const CALL_SILENCE_HANGUP_MS    = callLimitEnvInt_('CALL_SILENCE_HANGUP_MS', 20000, 5000);
const CALL_MAX_DURATION_MS      = callLimitEnvInt_('CALL_MAX_DURATION_MS', 20 * 60 * 1000, 60000);
const CALL_LLM_TURN_TIMEOUT_MS  = callLimitEnvInt_('CALL_LLM_TURN_TIMEOUT_MS', 20000, 5000);
const CALL_HANGUP_GRACE_MS      = callLimitEnvInt_('CALL_HANGUP_GRACE_MS', 7000, 0);
const CALL_WS_CLOSE_DELAY_MS    = callLimitEnvInt_('CALL_WS_CLOSE_DELAY_MS', 1500, 0);
const CALL_WATCHDOG_TICK_MS     = callLimitEnvInt_('CALL_WATCHDOG_TICK_MS', 1000, 200);
const CALL_REST_TIME_LIMIT      = process.env.CALL_REST_TIME_LIMIT !== 'false';
const CALL_REST_TIME_LIMIT_PAD_S = callLimitEnvInt_('CALL_REST_TIME_LIMIT_PAD_S', 60, 0);

const CALL_LIMIT_LINES = {
  still_there: {
    en: 'Are you still there?',
    es: '¿Sigue ahí?'
  },
  silence: {
    en: "I haven't heard anything, so I'll end the call now. Please call us back anytime. Goodbye.",
    es: 'No he escuchado nada, así que voy a terminar la llamada. Puede llamarnos cuando guste. Adiós.'
  },
  max_length: {
    en: "We've reached the time limit for this call. Please call us back anytime if you need more help. Goodbye.",
    es: 'Hemos llegado al límite de tiempo de esta llamada. Puede volver a llamarnos cuando guste. Adiós.'
  }
};

function callLimitLine_(kind, session) {
  const es = !!(session && session.isSpanish);
  if (kind === 'ai_fallback_done') return (session && session.aiFallback && session.aiFallback.goodbye) || '';
  if (kind === 'upstream_closed') {
    const phone = (session && session.property && session.property.phone) || '';
    return es
      ? 'Lo siento, tuve un problema técnico. Por favor llame a nuestra oficina' + (phone ? ' al ' + phone : '') + '. Adiós.'
      : "I'm sorry, I had a technical issue. Please call our office" + (phone ? ' at ' + phone : '') + '. Goodbye.';
  }
  const l = CALL_LIMIT_LINES[kind];
  return l ? (es ? l.es : l.en) : '';
}

function initCallLimits_(session, nowMs) {
  if (!session) return null;
  session.callLimits = {
    startedAt: nowMs,
    lastActivityAt: nowMs,
    stillTherePromptedAt: null,
    ending: false,
    endReason: null
  };
  return session.callLimits;
}

// Caller prompt / interrupt / dtmf, or Leo sending text, counts as activity.
function noteCallActivity_(session, nowMs) {
  const c = session && session.callLimits;
  if (!c || c.ending) return;
  c.lastActivityAt = nowMs;
  c.stillTherePromptedAt = null;
}

// Pure decision. Returns null, {action:'still_there'} or
// {action:'hangup', reason, detail}.
function evaluateCallLimits_(session, nowMs, cfg) {
  cfg = cfg || {};
  const c = session && session.callLimits;
  if (!c || c.ending) return null;
  const maxMs = cfg.maxMs != null ? cfg.maxMs : CALL_MAX_DURATION_MS;
  const promptMs = cfg.silencePromptMs != null ? cfg.silencePromptMs : CALL_SILENCE_PROMPT_MS;
  const hangMs = cfg.silenceHangupMs != null ? cfg.silenceHangupMs : CALL_SILENCE_HANGUP_MS;
  const llmMs = cfg.llmTurnTimeoutMs != null ? cfg.llmTurnTimeoutMs : CALL_LLM_TURN_TIMEOUT_MS;
  if (nowMs - c.startedAt >= maxMs) return { action: 'hangup', reason: 'max_length', detail: Math.round((nowMs - c.startedAt) / 1000) + 's' };
  if (session.activeStream) {
    const since = session.activeStreamStartedAt || c.lastActivityAt;
    if (nowMs - since >= llmMs) return { action: 'hangup', reason: 'upstream_closed', detail: 'llm_turn_timeout' };
    return null; // Leo is still generating; silence timer pauses.
  }
  if (c.stillTherePromptedAt == null) {
    if (nowMs - c.lastActivityAt >= promptMs) return { action: 'still_there' };
    return null;
  }
  if (nowMs - c.stillTherePromptedAt >= hangMs) return { action: 'hangup', reason: 'silence', detail: Math.round((nowMs - c.lastActivityAt) / 1000) + 's quiet' };
  return null;
}

function relaySocketOpen_(ws) {
  if (!ws) return false;
  if (typeof ws.readyState === 'number' && typeof ws.OPEN === 'number') return ws.readyState === ws.OPEN;
  return true;
}

// Send without counting as activity (used for the watchdog's own lines).
function sendRelayRaw_(ws, obj) {
  if (!relaySocketOpen_(ws)) return false;
  try {
    const send = typeof ws._rawSend === 'function' ? ws._rawSend : ws.send.bind(ws);
    send(JSON.stringify(obj));
    return true;
  } catch (e) {
    return false;
  }
}

// Every outgoing ConversationRelay text from Leo resets the silence timer.
function instrumentRelaySocket_(ws, getSession, now) {
  if (!ws || typeof ws.send !== 'function' || ws._rawSend) return ws;
  now = now || Date.now;
  const raw = ws.send.bind(ws);
  ws._rawSend = raw;
  ws.send = function (data) {
    try {
      if (typeof data === 'string' && data.indexOf('"type":"text"') !== -1) noteCallActivity_(getSession(), now());
    } catch (e) { /* never block a send */ }
    return raw.apply(null, arguments);
  };
  return ws;
}

function sayStillThere_(session, ws, nowMs) {
  const c = session && session.callLimits;
  if (!c || c.ending) return false;
  c.stillTherePromptedAt = nowMs;
  const line = callLimitLine_('still_there', session);
  console.log(`Silence watchdog: asked "${line}" callSid=${session.callSid || 'unknown'}`);
  sendRelayRaw_(ws, { type: 'text', token: line, last: true });
  if (Array.isArray(session.conversation)) session.conversation.push({ role: 'assistant', content: line });
  return true;
}

// Speak a goodbye, then end the session (end message), complete the call over
// REST as backup, then close the WebSocket. Idempotent per call.
function forceHangup_(session, ws, reason, detail, deps) {
  deps = deps || {};
  const later = deps.setTimeout || setTimeout;
  const graceMs = deps.graceMs != null ? deps.graceMs : CALL_HANGUP_GRACE_MS;
  const closeDelayMs = deps.closeDelayMs != null ? deps.closeDelayMs : CALL_WS_CLOSE_DELAY_MS;
  const client = deps.twilioClient !== undefined ? deps.twilioClient : (typeof twilioClient !== 'undefined' ? twilioClient : null);
  const log = deps.log || console;
  if (!session) return Promise.resolve(false);
  if (!session.callLimits) initCallLimits_(session, Date.now());
  const c = session.callLimits;
  if (c.ending) return Promise.resolve(false);
  c.ending = true;
  c.endReason = reason;
  const sid = session.callSid || (ws && ws.callSid) || 'unknown';
  log.warn(`Forced hang-up: reason=${reason}${detail ? ' detail=' + detail : ''} callSid=${sid}`);

  // Stop any reply still generating; clear first so its abort handler is a no-op.
  const stream = session.activeStream;
  session.activeStream = null;
  session.pendingBufferedTurn = '';
  if (stream && typeof stream.abort === 'function') { try { stream.abort(); } catch (e) { /* already ended */ } }

  const line = callLimitLine_(reason, session);
  if (line) {
    sendRelayRaw_(ws, { type: 'text', token: speakableReply_(line, session.isSpanish), last: true });
    const logged = reason === 'ai_fallback_done' && session.aiFallback && session.aiFallback.goodbyeLogged;
    if (Array.isArray(session.conversation) && !logged) session.conversation.push({ role: 'assistant', content: line });
  }
  // D-20261120 fix 1: ALWAYS save the call (message and lead) before any close.
  // Started now so it runs during the goodbye; postLeadToDashboard is once-per-call
  // (session.leadPosted), so the later 'end' / 'close' handlers do not post twice.
  const postFn = deps.postLead || (typeof postLeadToDashboard === 'function' ? postLeadToDashboard : null);
  const saved = postFn
    ? Promise.resolve().then(() => postFn(session)).catch((e) => { log.warn(`Forced hang-up: lead save error callSid=${sid}`); })
    : Promise.resolve();
  const saveWaitMs = deps.saveWaitMs != null ? deps.saveWaitMs : 8000;

  return new Promise((resolve) => {
    later(async () => {
      await Promise.race([saved, new Promise((r) => later(r, saveWaitMs))]);
      sendRelayRaw_(ws, { type: 'end', handoffData: JSON.stringify({ reasonCode: 'forced-hangup', reason: reason }) });
      let rest = 'skipped';
      if (client && typeof client.calls === 'function' && /^CA[0-9a-f]{32}$/i.test(String(sid))) {
        try {
          await client.calls(sid).update({ status: 'completed' });
          rest = 'completed';
        } catch (e) {
          rest = 'error ' + ((e && (e.code || e.status)) || '') ; // message may echo request data; code only
        }
      }
      log.warn(`Forced hang-up: end sent, REST ${rest}, closing socket callSid=${sid}`);
      later(() => {
        try { if (ws && typeof ws.close === 'function') ws.close(); } catch (e) { /* already closed */ }
        resolve(true);
      }, closeDelayMs);
    }, graceMs);
  });
}

// Second layer: ask Twilio to drop the call itself shortly after the max length.
function applyTwilioTimeLimit_(callSid, deps) {
  deps = deps || {};
  const client = deps.twilioClient !== undefined ? deps.twilioClient : (typeof twilioClient !== 'undefined' ? twilioClient : null);
  const enabled = deps.enabled != null ? deps.enabled : (CALL_LIMITS_ENABLED && CALL_REST_TIME_LIMIT);
  const maxMs = deps.maxMs != null ? deps.maxMs : CALL_MAX_DURATION_MS;
  const padS = deps.padS != null ? deps.padS : CALL_REST_TIME_LIMIT_PAD_S;
  const log = deps.log || console;
  if (!enabled || !client || typeof client.calls !== 'function' || !/^CA[0-9a-f]{32}$/i.test(String(callSid || ''))) return Promise.resolve(null);
  const timeLimit = Math.ceil(maxMs / 1000) + padS;
  return Promise.resolve()
    .then(() => client.calls(callSid).update({ timeLimit: timeLimit }))
    .then(() => { log.log(`Call time limit set: ${timeLimit}s callSid=${callSid}`); return timeLimit; })
    .catch((e) => { log.warn(`Call time limit not set (code ${(e && (e.code || e.status)) || 'unknown'}) callSid=${callSid}`); return null; });
}

// One watchdog per WebSocket. Returns a stop() function.
function startCallWatchdog_(ws, getSession, deps) {
  deps = deps || {};
  const now = deps.now || Date.now;
  const every = deps.setInterval || setInterval;
  const stopEvery = deps.clearInterval || clearInterval;
  const tickMs = deps.tickMs || CALL_WATCHDOG_TICK_MS;
  const timer = every(() => {
    try {
      const session = getSession();
      if (!session) return;
      const decision = evaluateCallLimits_(session, now(), deps.cfg);
      if (!decision) return;
      if (decision.action === 'still_there') sayStillThere_(session, ws, now());
      // D-20261127-01: an AI reply timeout goes to the scripted fallback, not a hang-up.
      else if (decision.action === 'hangup' && decision.reason === 'upstream_closed' && (deps.aiFallback != null ? deps.aiFallback : aiFallbackEnabled_())) handleAiFailure_(session, ws, decision.detail, { enabled: true });
      else if (decision.action === 'hangup') forceHangup_(session, ws, decision.reason, decision.detail, deps);
    } catch (e) {
      console.error('Call watchdog error:', e && e.message ? e.message : e);
    }
  }, tickMs);
  return function stop() { try { stopEvery(timer); } catch (e) { /* ignore */ } };
}


// ============================================================
// D-20261127-01 (a): SCRIPTED AI FALLBACK (no AI needed)
// ============================================================
// Why: Nov 25 8:18 PM to Nov 27 7:41 AM AZ the Anthropic credits ran out.
// Every call that reached the model heard "I had a technical issue ... call
// our office. Goodbye." and was hung up (leads 200147-200150, 200152). No
// message was taken and no emergency path was offered, including a resident
// who had just moved in with no keys.
// Now, when the AI fails (stream error, error starting the stream, or a reply
// that takes longer than CALL_LLM_TURN_TIMEOUT_MS), Leo does NOT hang up. It
// switches this call to a scripted flow that never calls the AI again:
//   1. short apology + maintenance emergency line (ext 3) + "para espanol"
//   2. name
//   3. callback number (speech or keypad; "this number" = caller ID), read
//      back digit by digit, confirmed (2 tries, then caller ID / as heard)
//   4. reason
//   5. goodbye (urgent reasons hear ext 3 again), lead saved through the
//      existing lead POST with "AI FALLBACK" in notes and action, call ended.
// Spanish: used when the call is already Spanish; the English opening offers
// "Para espanol, diga espanol" and a Spanish answer switches the flow.
// Off switch (no redeploy): Railway AI_FALLBACK_FLOW=false restores the old
// apology + hang-up. Default is on.
// ============================================================
const AI_FALLBACK_ON = process.env.AI_FALLBACK_FLOW !== 'false';
const AI_FALLBACK_MAX_TURNS = 12;
// Test-call aid for STAGING only: LEO_SIMULATE_AI_FAILURE=true makes every AI
// turn fail so a real test call can hear the fallback without touching the
// Anthropic key. Ignored when RAILWAY_ENVIRONMENT_NAME is 'production'.
function simulateAiFailure_() {
  return process.env.LEO_SIMULATE_AI_FAILURE === 'true' && process.env.RAILWAY_ENVIRONMENT_NAME !== 'production';
}   // hard cap on caller turns inside the flow

const AI_FALLBACK_LINES = {
  en: {
    open: "I'm sorry, I'm having a technical problem, but I can still take a message for the Matt Gab team. If this is a maintenance emergency, please call " + MAINT_LINE_SPOKEN_EN + ', right away. Para español, diga español. To start, what is your first and last name?',
    openKnownName: "I'm sorry, I'm having a technical problem, but I can still take a message for the Matt Gab team. If this is a maintenance emergency, please call " + MAINT_LINE_SPOKEN_EN + ', right away. Para español, diga español. What is the best number to call you back? You can say it or type it on your keypad. Or say, this number, to use the number you are calling from.',
    askName: 'What is your first and last name?',
    askPhone: 'Thank you. What is the best number to call you back? You can say it or type it on your keypad. Or say, this number, to use the number you are calling from.',
    phoneAgain: 'I did not catch the full number. Please say it again slowly, starting with the area code, or type it on your keypad.',
    readback: function (spoken) { return 'I have ' + spoken + '. Is that correct?'; },
    confirmAgain: 'Sorry, is that number correct? Please say yes or no.',
    askReason: 'Got it. In a few words, what are you calling about?',
    askReasonNoNumber: 'Thank you. Our team will also have the number you are calling from. In a few words, what are you calling about?',
    reasonAgain: 'Sorry, I did not catch that. In a few words, what are you calling about?',
    byeNormal: 'Thank you. I saved your message, and our team will call you back during office hours. If this is a maintenance emergency, please call ' + MAINT_LINE_SPOKEN_EN + '. Thank you for calling Matt Gab. Goodbye.',
    byeUrgent: 'Thank you. I saved your message for the office. Because this sounds urgent, please call our maintenance line now, at ' + MAINT_LINE_SPOKEN_EN + '. Thank you for calling Matt Gab. Goodbye.'
  },
  es: {
    open: 'Lo siento, tengo un problema técnico, pero todavía puedo tomarle un mensaje para el equipo de Matt Gab. Si es una emergencia de mantenimiento, por favor llame de inmediato al ' + MAINT_LINE_SPOKEN_ES + '. Para empezar, ¿me puede dar su nombre y apellido?',
    openKnownName: 'Lo siento, tengo un problema técnico, pero todavía puedo tomarle un mensaje para el equipo de Matt Gab. Si es una emergencia de mantenimiento, por favor llame de inmediato al ' + MAINT_LINE_SPOKEN_ES + '. ¿A qué número le podemos devolver la llamada? Puede decirlo o marcarlo en su teclado. O diga, este número, para usar el número desde el que llama.',
    askName: '¿Me puede dar su nombre y apellido?',
    askPhone: 'Gracias. ¿A qué número le podemos devolver la llamada? Puede decirlo o marcarlo en su teclado. O diga, este número, para usar el número desde el que llama.',
    phoneAgain: 'No escuché el número completo. Por favor repítalo despacio, comenzando con el código de área, o márquelo en su teclado.',
    readback: function (spoken) { return 'Tengo el ' + spoken + '. ¿Es correcto?'; },
    confirmAgain: 'Disculpe, ¿es correcto ese número? Por favor diga sí o no.',
    askReason: 'Muy bien. En pocas palabras, ¿cuál es el motivo de su llamada?',
    askReasonNoNumber: 'Gracias. Nuestro equipo también tendrá el número desde el que llama. En pocas palabras, ¿cuál es el motivo de su llamada?',
    reasonAgain: 'Disculpe, no le escuché. En pocas palabras, ¿cuál es el motivo de su llamada?',
    byeNormal: 'Gracias. Guardé su mensaje y nuestro equipo le devolverá la llamada durante el horario de oficina. Si es una emergencia de mantenimiento, por favor llame al ' + MAINT_LINE_SPOKEN_ES + '. Gracias por llamar a Matt Gab. Adiós.',
    byeUrgent: 'Gracias. Guardé su mensaje para la oficina. Como esto parece urgente, por favor llame ahora a nuestra línea de mantenimiento al ' + MAINT_LINE_SPOKEN_ES + '. Gracias por llamar a Matt Gab. Adiós.'
  }
};

function aiFallbackLines_(session) {
  return (session && session.isSpanish) ? AI_FALLBACK_LINES.es : AI_FALLBACK_LINES.en;
}

function aiFallbackEnabled_() { return AI_FALLBACK_ON; }

const AI_FB_SPANISH_ASK_RE_ = /\b(espanol|spanish|en espanol|hablo espanol|habla espanol)\b/;
const AI_FB_SPANISH_NAME_RE_ = /\b(me llamo|mi nombre es|soy)\b/;
const AI_FB_THIS_NUMBER_RE_ = /\b(this number|this one|same number|the number i'?m calling (from|on)|number i'?m calling from|calling from|use this|este numero|el mismo|mismo numero|desde el que llamo|de este numero|este mismo)\b/;
const AI_FB_YES_RE_ = /\b(yes|yeah|yep|yup|correct|that'?s right|right|that is right|si|correcto|asi es|exacto|eso es)\b/;
const AI_FB_NO_RE_ = /\b(no|nope|wrong|incorrect|not right|that'?s not|incorrecto|equivocado|esta mal)\b/;

// Pull a usable name out of "my name is Rosa Diaz" / "me llamo Rosa" / "Rosa".
function aiFallbackName_(text) {
  let t = String(text || '').replace(/[.,!?¿¡]/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/^(?:(?:hi|hello|hey|um|uh|yes|yeah|ok|okay|hola|si|bueno|pues)\s+)+/i, '');
  t = t.replace(/^(?:my name is|my name's|this is|it's|it is|i am|i'm|name is|me llamo|mi nombre es|soy)\s+/i, '');
  // A number is not a name (the caller answered the wrong question).
  if (/\d/.test(t)) return '';
  const numWords = (t.toLowerCase().match(/\b(zero|oh|one|two|three|four|five|six|seven|eight|nine|cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\b/g) || []).length;
  if (numWords >= 3) return '';
  const words = t.split(' ').filter(Boolean).slice(0, 5);
  if (!words.length) return '';
  const joined = words.join(' ');
  if (!/[a-záéíóúñü]/i.test(joined)) return '';
  if (/^(no|nope|what|huh|hello|hola|que|como)$/i.test(joined)) return '';
  return joined.substring(0, 60);
}

// Lockout / no-keys wording (EN + ES). Shared by (a) and (b).
function isLockoutOrNoKeys_(text) {
  const t = normalizeForMatch_(text);
  if (!t.trim()) return false;
  if (/\b(mailbox|mail box|mail key|buzon|correo)\b/.test(t)) return false;
  if (/\b(locked out|lock(?:ed)? myself out|locked (?:my |the )?keys? (?:inside|in)|keys? (?:are |is )?locked (?:inside|in)|can'?t get (?:in|into)|cannot get (?:in|into)|can not get (?:in|into)|unable to get (?:in|into))\b/.test(t)) return true;
  if (/\b(?:no|don'?t have|do not have|doesn'?t have|does not have|didn'?t have|did not have|don'?t got|didn'?t get|did not get|never got|haven'?t gotten|have not gotten|haven'?t got|lost|without|missing|forgot)\s+(?:my |the |any |our |a )?(?:apartment |unit |door |house )?(?:keys?|key fob|fob)\b/.test(t)) return true;
  if (/\b(me quede (?:afuera|fuera)|quede (?:afuera|fuera)|me quedo (?:afuera|fuera)|cerrad[oa] (?:afuera|fuera)|no puedo entrar|no podemos entrar|no tengo (?:las |mis |la |mi )?llaves?|sin (?:las |mis )?llaves?|perdi (?:las |mis |la |mi )?llaves?|no me dieron (?:las |la )?llaves?|no nos dieron (?:las |la )?llaves?|no tenemos (?:las |la )?llaves?)\b/.test(t)) return true;
  return false;
}

function aiFallbackUrgent_(text) {
  try { return isTrueEmergency(text) || isLockoutOrNoKeys_(text); } catch (e) { return false; }
}

// Enter the flow. Returns the opening line (also pushed to the conversation).
function startAiFallback_(session, detail) {
  if (!session) return '';
  if (session.aiFallback) return '';
  session.aiFallback = {
    step: 'name', detail: String(detail || 'ai_error'), startedAt: Date.now(),
    name: '', phone: '', phoneStatus: '', reason: '', urgent: false,
    nameTries: 0, phoneTries: 0, confirmTries: 0, reasonTries: 0, turns: 0, dtmf: '', done: false
  };
  const fb = session.aiFallback;
  // Use what the caller already said before the AI failed: a name (skip the
  // name question) and an emergency / lockout (keep it as the reason).
  let known = '';
  try { known = extractCallerName(session) || ''; } catch (e) { known = ''; }
  if (known) { fb.name = String(known).substring(0, 60); fb.step = 'phone'; }
  try {
    const prior = recentUserTurns_(session.conversation, 3);
    const urgentLine = prior.filter((l) => aiFallbackUrgent_(l)).pop();
    if (urgentLine) { fb.urgent = true; fb.reason = String(urgentLine).replace(/\s+/g, ' ').trim().substring(0, 300); }
  } catch (e) { /* keep defaults */ }
  const L = aiFallbackLines_(session);
  const line = known ? L.openKnownName : L.open;
  if (Array.isArray(session.conversation)) session.conversation.push({ role: 'assistant', content: line });
  return line;
}

function aiFallbackSetPhone_(session, raw) {
  const fb = session.aiFallback;
  const n = normalizeUsPhone_(raw);
  if (!n) return '';
  fb.phone = n;
  fb.step = 'confirm_phone';
  fb.confirmTries = 0;
  return aiFallbackLines_(session).readback(speakPhoneGrouped_(n, session.isSpanish));
}

function aiFallbackFinish_(session) {
  const fb = session.aiFallback;
  fb.step = 'done';
  fb.done = true;
  const L = aiFallbackLines_(session);
  return fb.urgent ? L.byeUrgent : L.byeNormal;
}

// One caller turn inside the flow. input = { text } or { digit }.
// Returns { spoken, switchToSpanish, done }. Never calls the AI. The caller's
// own words are already in session.conversation (the prompt handler pushes them).
function aiFallbackTurn_(session, input) {
  const fb = session && session.aiFallback;
  if (!fb || fb.done) return { spoken: '', switchToSpanish: false, done: !!(fb && fb.done) };
  input = input || {};
  let switchToSpanish = false;
  const say = (s) => {
    const out = { spoken: s, switchToSpanish: switchToSpanish, done: !!fb.done };
    if (s && Array.isArray(session.conversation)) session.conversation.push({ role: 'assistant', content: s });
    return out;
  };
  const L0 = () => aiFallbackLines_(session);

  // Keypad entry: only meaningful while we wait for a number (or a yes/no).
  if (input.digit != null) {
    const d = String(input.digit);
    if (fb.step === 'phone') {
      if (d === '*') { fb.dtmf = ''; return { spoken: '', switchToSpanish: false, done: false }; }
      if (/^\d$/.test(d)) fb.dtmf += d;
      const ready = (fb.dtmf.length === 10 && fb.dtmf.charAt(0) !== '1') || fb.dtmf.length === 11 || (d === '#' && fb.dtmf.length >= 10);
      if (!ready) return { spoken: '', switchToSpanish: false, done: false };
      const digits = fb.dtmf; fb.dtmf = '';
      const rb = aiFallbackSetPhone_(session, digits);
      if (rb) { fb.turns++; return say(rb); }
      fb.phoneTries++;
      return say(L0().phoneAgain);
    }
    if (fb.step === 'confirm_phone' && (d === '1' || d === '2')) {
      return aiFallbackTurn_(session, { text: d === '1' ? 'yes' : 'no', fromDigit: true });
    }
    return { spoken: '', switchToSpanish: false, done: false };
  }

  const raw = String(input.text || '');
  const t = normalizeForMatch_(raw);
  fb.turns++;
  if (raw.trim() && aiFallbackUrgent_(raw)) fb.urgent = true;
  if (fb.turns > AI_FALLBACK_MAX_TURNS) return say(aiFallbackFinish_(session));

  if (fb.step === 'name') {
    if (!session.isSpanish && (AI_FB_SPANISH_ASK_RE_.test(t) || AI_FB_SPANISH_NAME_RE_.test(t))) {
      session.isSpanish = true;
      switchToSpanish = true;
      if (AI_FB_SPANISH_ASK_RE_.test(t) && !AI_FB_SPANISH_NAME_RE_.test(t)) return say(AI_FALLBACK_LINES.es.askName);
    }
    // "I'm locked out!" instead of a name: keep it as the reason, ask the name once more.
    if (aiFallbackUrgent_(raw) && !fb.reason) {
      fb.reason = raw.replace(/\s+/g, ' ').trim().substring(0, 300);
      fb.nameTries++;
      if (fb.nameTries < 2) return say(L0().askName);
      fb.step = 'phone';
      return say(L0().askPhone);
    }
    // A phone number instead of a name: take it as the callback number.
    const numsAtName = phonesInText_(raw);
    if (numsAtName.length) {
      const rb = aiFallbackSetPhone_(session, numsAtName[numsAtName.length - 1]);
      if (rb) return say(rb);
    }
    const name = aiFallbackName_(raw);
    if (!name) {
      fb.nameTries++;
      if (fb.nameTries < 2) return say(L0().askName);
    }
    fb.name = name;
    fb.step = 'phone';
    return say(L0().askPhone);
  }

  if (fb.step === 'phone') {
    const nums = phonesInText_(raw);
    if (nums.length) {
      const rb = aiFallbackSetPhone_(session, nums[nums.length - 1]);
      if (rb) return say(rb);
    }
    if (AI_FB_THIS_NUMBER_RE_.test(t) && normalizeUsPhone_(session.from)) {
      const rb = aiFallbackSetPhone_(session, session.from);
      if (rb) { session.aiFallback.fromCallerId = true; return say(rb); }
    }
    fb.phoneTries++;
    if (fb.phoneTries < 2) return say(L0().phoneAgain);
    fb.phone = normalizeUsPhone_(session.from) || '';
    fb.phoneStatus = 'not captured, caller ID used';
    if (fb.reason) return say(aiFallbackFinish_(session));
    fb.step = 'reason';
    return say(L0().askReasonNoNumber);
  }

  if (fb.step === 'confirm_phone') {
    // A new number in the reply replaces the old one and is read back.
    const nums = phonesInText_(raw);
    if (nums.length && normalizeUsPhone_(nums[nums.length - 1]) !== fb.phone) {
      fb.phoneTries++;
      const rb = aiFallbackSetPhone_(session, nums[nums.length - 1]);
      if (rb) return say(rb);
    }
    const yes = AI_FB_YES_RE_.test(t) && !/\b(no|not|incorrect|incorrecto)\b/.test(t);
    const no = !yes && AI_FB_NO_RE_.test(t);
    if (yes) {
      fb.phoneStatus = fb.fromCallerId ? 'confirmed (caller ID)' : 'confirmed';
      if (fb.reason) return say(aiFallbackFinish_(session));
      fb.step = 'reason';
      return say(L0().askReason);
    }
    if (no) {
      fb.phoneTries++;
      if (fb.phoneTries < 2) { fb.step = 'phone'; fb.phone = ''; fb.fromCallerId = false; return say(L0().phoneAgain); }
      fb.phoneStatus = 'unconfirmed (as heard)';
      if (fb.reason) return say(aiFallbackFinish_(session));
      fb.step = 'reason';
      return say(L0().askReasonNoNumber);
    }
    fb.confirmTries++;
    if (fb.confirmTries < 2) return say(L0().confirmAgain);
    fb.phoneStatus = 'unconfirmed (as heard)';
    if (fb.reason) return say(aiFallbackFinish_(session));
    fb.step = 'reason';
    return say(L0().askReason);
  }

  if (fb.step === 'reason') {
    const r = raw.replace(/\s+/g, ' ').trim();
    if (!r || r.length < 2) {
      fb.reasonTries++;
      if (fb.reasonTries < 2) return say(L0().reasonAgain);
    }
    fb.reason = r.substring(0, 300);
    if (fb.reason && aiFallbackUrgent_(fb.reason)) fb.urgent = true;
    return say(aiFallbackFinish_(session));
  }

  return { spoken: '', switchToSpanish: false, done: !!fb.done };
}

// Lead fields for a fallback call (no AI summary: the AI is down).
function aiFallbackLeadFields_(session) {
  const fb = session && session.aiFallback;
  if (!fb) return null;
  const name = fb.name || '';
  const phone = fb.phone || normalizeUsPhone_(session.from) || session.from || '';
  const phoneNote = fb.phone ? (phone + (fb.phoneStatus ? ' (' + fb.phoneStatus + ')' : ' (not confirmed, caller hung up)')) : ((session.from || 'unknown') + ' (caller ID; no callback number given)');
  const reason = fb.reason || '(not given; caller hung up before the reason)';
  const lockoutAfterHours = !!session.afterHoursLockout;
  const notesPrefix = 'AI FALLBACK (Leo AI was unavailable: ' + fb.detail + '). Scripted message taken, no AI reply on this call.\n'
    + 'Name: ' + (name || '(not given)') + '\n'
    + 'Callback: ' + phoneNote + '\n'
    + 'Reason: ' + reason + '\n'
    + (fb.urgent ? 'URGENT: caller described an emergency, lockout or no keys. Caller was given maintenance extension 3.\n' : '')
    + (lockoutAfterHours ? 'AFTER-HOURS LOCKOUT: caller was sent to maintenance extension 3.\n' : '')
    + '\n';
  const ai_summary = ('AI FALLBACK: Leo AI was down, scripted message taken. ' + (name || 'Caller') + ' asked for a callback'
    + (fb.reason ? ' about: ' + fb.reason : '') + '.').substring(0, 300);
  const ai_action = ((fb.urgent ? 'AI FALLBACK - MAINTENANCE EMERGENCY / CALLBACK REQUESTED: ' : 'AI FALLBACK - CALLBACK REQUESTED: ')
    + 'Call back ' + (name || 'the caller') + ' at ' + phone + (fb.reason ? ' about: ' + fb.reason : '') + '.').substring(0, 240);
  return { name: name, phone: phone, notesPrefix: notesPrefix, ai_summary: ai_summary, ai_action: ai_action };
}

function estimateSpeechMs_(text) {
  return Math.min(30000, Math.max(CALL_HANGUP_GRACE_MS, String(text || '').length * 75));
}

// Wire-up for the live socket. Enters the flow (once), stops any reply still
// generating, speaks the opening. Old behaviour when AI_FALLBACK_FLOW=false.
function handleAiFailure_(session, ws, detail, deps) {
  deps = deps || {};
  if (!session) return false;
  const stream = session.activeStream;
  session.activeStream = null;
  session.pendingBufferedTurn = '';
  if (stream && typeof stream.abort === 'function') { try { stream.abort(); } catch (e) { /* already ended */ } }
  const enabled = deps.enabled != null ? deps.enabled : aiFallbackEnabled_();
  if (!enabled) {
    if (CALL_LIMITS_ENABLED) { forceHangup_(session, ws, 'upstream_closed', detail, deps); return false; }
    const fallback = session.isSpanish
      ? 'Lo siento, tuve un problema. Por favor llame a nuestra oficina al ' + session.property.phone + '.'
      : 'I apologize, I had a technical issue. Please call our office at ' + session.property.phone;
    if (ws) ws.send(JSON.stringify({ type: 'text', token: speakableReply_(fallback, session.isSpanish), last: true }));
    return false;
  }
  if (session.aiFallback) return true;       // already in the flow
  if (session.callLimits && session.callLimits.ending) return false;
  console.warn(`AI fallback: entered detail=${detail} callSid=${session.callSid || 'unknown'}`);
  const line = startAiFallback_(session, detail);
  if (session.callLimits) { session.callLimits.lastActivityAt = Date.now(); session.callLimits.stillTherePromptedAt = null; }
  if (line && ws) sendRelayRaw_(ws, { type: 'text', token: speakableReply_(line, session.isSpanish), last: true });
  return true;
}

// Run one fallback turn on the live socket, then end the call when done.
async function runAiFallbackOnSocket_(session, ws, input, deps) {
  deps = deps || {};
  const out = aiFallbackTurn_(session, input);
  if (out.switchToSpanish && ws) {
    session.languageSwitched = true;
    session.spanishVoiceAttempt = 0;
    session.spanishSwitchAt = Date.now();
    try { ws.send(JSON.stringify(buildSpanishLanguageMessage_(0))); } catch (e) { /* ignore */ }
  }
  if (out.spoken && !out.done && ws) {
    ws.send(JSON.stringify({ type: 'text', token: speakableReply_(out.spoken, session.isSpanish), last: true }));
  }
  if (out.done) {
    // forceHangup_ speaks the goodbye ('ai_fallback_done'), saves the lead, then ends the call.
    session.aiFallback.goodbye = out.spoken;
    // The goodbye is already in the conversation (aiFallbackTurn_ pushed it); forceHangup_ must not add it twice.
    session.aiFallback.goodbyeLogged = true;
    return forceHangup_(session, ws, 'ai_fallback_done', session.aiFallback.detail, Object.assign({ graceMs: estimateSpeechMs_(out.spoken) }, deps));
  }
  return out;
}

// ============================================================
// D-20261127-01 (b): AFTER-HOURS LOCKOUT / NO KEYS = EMERGENCY -> ext 3
// ============================================================
// Why: Nov 25 ~8:16 PM AZ a resident who moved in that day had no keys.
// Leo gave Viola's office ext 1 (closed) five times and never offered
// maintenance (lead 200146-200150). Jenea, Nov 27: after hours, lockouts and
// no keys go to maintenance ext 3. "After hours" = officeStatusNow_ is not
// 'open' (closed, holiday, or NMF's 5-6 PM appointment-only window), same
// NMF / WindSong schedule as OFFICE_HOURS. During open hours nothing changes.
// Deterministic, once per call, before the model; later turns get a hint.
// Off switch (no redeploy): Railway LEO_AFTER_HOURS_LOCKOUT=false turns off the
// intercept, the per-turn hint and the lead flag. Default is on.
const AFTER_HOURS_LOCKOUT_ON = process.env.LEO_AFTER_HOURS_LOCKOUT !== 'false';
function lockoutAfterHoursNow_(session, nowMs) {
  try {
    const st = officeStatusNow_((session && session.property) || null, nowMs != null ? nowMs : loopGuardNow_(session));
    return st.state !== 'open';
  } catch (e) { return false; }
}

const LOCKOUT_AFTER_HOURS_EN = 'Being locked out or without keys after office hours is treated as an emergency. Please call our maintenance line right away, at ' + MAINT_LINE_SPOKEN_EN + '. Would you like me to also take a message for the office?';
const LOCKOUT_AFTER_HOURS_ES = 'Quedarse afuera o sin llaves fuera del horario de oficina se trata como una emergencia. Por favor llame de inmediato a nuestra línea de mantenimiento al ' + MAINT_LINE_SPOKEN_ES + '. ¿Desea que también le tome un mensaje para la oficina?';

function afterHoursLockoutIntercept_(session, text, nowMs) {
  if (!AFTER_HOURS_LOCKOUT_ON) return null;
  if (!session || session.afterHoursLockoutGiven) return null;
  if (session.loopGuard && session.loopGuard.hungUp) return null;
  if (!isLockoutOrNoKeys_(text)) return null;
  if (!lockoutAfterHoursNow_(session, nowMs)) return null;
  session.afterHoursLockout = true;
  session.afterHoursLockoutGiven = true;
  const spoken = session.isSpanish ? LOCKOUT_AFTER_HOURS_ES : LOCKOUT_AFTER_HOURS_EN;
  if (Array.isArray(session.conversation)) session.conversation.push({ role: 'assistant', content: spoken });
  session.replyCommitted = true;
  return { spoken: spoken, intercepted: 'after_hours_lockout' };
}

// Per-turn hint for the model after the intercept (or if it was skipped).
function lockoutAfterHoursHint_(conversation, opts) {
  opts = opts || {};
  if (!AFTER_HOURS_LOCKOUT_ON) return '';
  try {
    const recent = recentUserTurns_(conversation, 3).join('\n');
    if (!isLockoutOrNoKeys_(recent)) return '';
    const st = officeStatusNow_(opts.property || null, opts.nowMs != null ? opts.nowMs : Date.now());
    if (st.state === 'open') return '';
    return '\n\nTHIS TURN ONLY: the office is CLOSED right now and the caller is locked out or has no keys (including a new move-in without keys). After hours this is a maintenance EMERGENCY: the caller must call the Maintenance line at six oh two, nine nine seven, two nine two eight, extension three. Do NOT send them to the office extension one or to Viola for this. If you take a message, also remind them to call extension three now.';
  } catch (e) { return ''; }
}

// ============================================================
// GENERATE CALL SUMMARY + ACTION RECOMMENDATION
// ============================================================
// At end-of-call, we ask Claude Haiku to produce two things:
//   1. ai_summary: 2-3 sentence recap of what the caller wanted, what was
//      discussed, and what was committed. Written for the leasing agent.
//   2. ai_action: one-line recommendation for what the human agent should
//      do next ("Send tour link", "Call back to confirm tour for the weekend",
//      "Add to waitlist for 2BR", "No follow-up needed — caller declined").
//
// We use Claude (not a template) here because the call content is open-ended
// and the value comes from the LLM understanding what the caller actually
// wanted. The hours-question case from earlier today does NOT apply: this
// is an after-the-fact summary, not a live caller-facing answer, so the
// LLM-lottery risk is low and the worst case is a slightly imperfect recap.
//
// Returns { ai_summary, ai_action } on success, or empty strings on error.
// Failure is non-fatal — the lead still posts without the AI fields.
// ============================================================
// D-20261112-22: summary and action text for the dashboard: plain text, one line, no markdown, no em or en dashes,
// and no HTML entities (the dashboard escapes text once itself; an entity here would show as literal "&#039;").
function cleanSummaryText_(v) {
  let t = stripMarkdownForSpeech_(String(v == null ? '' : v));
  t = t.replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  t = t.replace(/\s*[\u2014\u2013]\s*/g, ', ').replace(/\s*\n+\s*/g, ' ');
  return t.replace(/[ \t]{2,}/g, ' ').trim();
}

// D-20261112-22: the end-of-call summary prompt, as a pure function so it can be tested.
function buildCallSummaryPrompt_(session, callerName, propertyName, transcript) {
  return `You are writing the one-line call note that office staff read on the dashboard, from a voice call transcript at Mattgab Management. Produce a JSON object with exactly two keys: "summary" and "action".

"summary" is ONE short line, at most 220 characters, no line breaks, no markdown, no dashes used as separators. Shape: CATEGORY: who called, which property, what they want. Examples of the shape (the names here are placeholders, never reuse them): "PROSPECT: [first name] at NMFA asked about the 2 bedroom and was sent the tour link." "MESSAGE: Unknown caller at Windsong wants to leave a message for the office, no details given." "MAINTENANCE: [first name] at NMFA, unit [number], refrigerator not cooling."
- CATEGORY is exactly one of: PROSPECT (wants to rent, tour, apply, or asked about prices or availability), RESIDENT (a current resident with an account, rent, lease or building question that is not a repair), MAINTENANCE (a repair or work order), VENDOR (a vendor, contractor or salesperson), MESSAGE (wants to leave a message or reach a person or the office), OTHER (wrong number, hang up, anything else).
- Who: the caller's first name only if they gave one, otherwise "Unknown caller". NEVER invent or guess a name.
- Property: say NMFA or Windsong, using the Property line below.
- What they want: a few plain words (the unit size, the question, the issue). Include a commitment made (tour link sent, application link sent, callback expected) only if the AI really made it.
- NO PII in the line. No last names, no phone numbers (the lead row already has the caller ID), no email addresses, no street addresses, no account, card or ID numbers. A unit number is fine for maintenance. Do not include filler.

PRICES IN THE SUMMARY: convert only current listed rents from spoken words to dollar figures: "thirteen hundred" or "one thousand three hundred" is $1,300, "twelve ninety five" or "one thousand, two hundred ninety five dollars" is $1,295, "fifteen hundred" or "one thousand five hundred" is $1,500, "eighteen hundred" or "one thousand eight hundred" is $1,800. The same current figures may appear spelled out in full; treat those identically. NEVER write a monthly rent or deposit as a cents or decimal amount such as $12.95 or $15.00; those are wrong by a factor of one hundred. If the transcript contains any other figure (including a retired or unrecognized price), write it as-is, as spoken, or flag it as "unlisted price (as spoken: ...)" — do not convert it to a dollar amount as if it were a current rent. If the caller stated a price that conflicts with what the AI said, record the AI figure when it is a current listed price; if the AI corrected an unlisted figure, record the current listed price the AI gave and you may note that the caller mentioned an unlisted figure.

"action" must be ONE short sentence describing what the human leasing agent should do next. Examples: "Send tour link via text", "Follow up tomorrow to confirm tour booking", "Add to waitlist for 2 bedroom", "No follow-up needed, caller declined", "Verify Section 8 voucher status before tour", "Confirm move-in date and start application". Never use a dash as punctuation in either field.

If the call was clearly a wrong number, or the caller explicitly declined help, set summary to "OTHER: Brief call with no clear leasing intent" and action to "No follow-up needed".

If the caller's only words were "message" or "leave a message" (or the Spanish equivalent) and the transcript shows the AI then asked for their name, callback number or message, summarize what was captured as category MESSAGE. If the caller never gave the message itself, say so ("MESSAGE: Unknown caller at NMFA asked to leave a message but did not say what it was."), and set action to "CALLBACK REQUESTED: call back to get the message".

If the caller engaged at all but the call ended WITHOUT a captured name AND WITHOUT an established reason for calling (for example a one-word reply and then silence, or a dropped call after the greeting), do NOT use "No follow-up needed". Set action to "Unresolved, no information captured, call this number back" and state plainly in the summary that nothing was captured. A caller who reached us and got nothing is an open follow-up, not a closed call.

If the caller asked for a person, asked for a manager or a named staff member, or left a message for the team, NEVER use "No follow-up needed". Set action to start with "CALLBACK REQUESTED:" followed by what the caller wants in a few words (for example "CALLBACK REQUESTED: asking whether their deposit was received"). Never put a dollar figure in this field that the caller did not say. If the caller gave a different callback number, say only that they gave a different callback number and that it is in the transcript; do not write the digits.

CALLER ID: ${session.from && String(session.from).trim() && !/^unknown$/i.test(String(session.from).trim()) ? ('The lead row already has this caller\'s phone number from caller ID (' + session.from + '). NEVER write that no callback number was captured, that a callback number is missing, or that you do not have a number to call back. You may say the caller confirmed this number, or that they gave a different callback number if they did.') : 'No caller ID is on the row. Only then may you say that no callback number was captured.'}

If this call is a maintenance or work-order call (including a broken refrigerator), start the action with "MAINTENANCE:" (or "MAINTENANCE EMERGENCY:" only for a true emergency). Record the name, unit if given, the issue, and that the callback number is the caller ID unless they gave a different one.${immigrationSummaryLine_()}

Caller: ${callerName}
Property: ${propertyName}

TRANSCRIPT:
${transcript}

Respond with ONLY the JSON object, no preamble, no code fence. Example: {"summary":"...","action":"..."}`;
}

async function generateCallSummary(session) {
  if (!session || !session.conversation) return { ai_summary: '', ai_action: '' };
  // D-20261127-01: the AI is down on a fallback call; do not wait on it again.
  if (session.aiFallback) return { ai_summary: '', ai_action: '' };

  // Build a clean transcript for the summarizer prompt. Filter out the
  // system prompt and cap length so we don't blow up token budget.
  const transcript = session.conversation
    .filter(m => m.role !== 'system')
    .map(m => `${m.role === 'user' ? 'CALLER' : 'AI'}: ${m.content}`)
    .join('\n')
    .substring(0, 6000);

  if (!transcript.trim()) return { ai_summary: '', ai_action: '' };

  const callerName = extractCallerName(session) || 'Unknown caller';
  const propertyName = session.property?.short || 'property';

  const prompt = buildCallSummaryPrompt_(session, callerName, propertyName, transcript);

  try {
    const msg = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 400,
      messages: [{ role: 'user', content: prompt }],
    });
    const raw = (msg.content?.[0]?.text || '').trim();
    // Strip code-fence wrapper if Haiku adds one despite the instruction
    const clean = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    const parsed = JSON.parse(clean);
    return {
      ai_summary: sanitizeSummaryCallback(cleanSummaryText_(parsed.summary).substring(0, 300), session.from),
      ai_action:  sanitizeSummaryCallback(cleanSummaryText_(parsed.action).substring(0, 240), session.from),
    };
  } catch (err) {
    console.error('Call summary generation failed:', err.message);
    return { ai_summary: '', ai_action: '' };
  }
}

// ============================================================
// !!! DO NOT REMOVE — POST LEAD TO DASHBOARD !!!
// ============================================================
// Fires once per call. Posts to /lead-api.php so the call lands in
// wp_paa_leads as a source=twilio_voice lead. This is what powers:
//   - Mattgab dashboard "AI Voice" channel counts
//   - Mailchimp Welcome Journey trigger (every Twilio call needs to
//     create a wp_paa_leads row so the journey can fire)
//   - Twilio Studio New Lead Welcome SMS flow
//
// THIS FUNCTION WAS ACCIDENTALLY DELETED ON 2026-05-01 22:37, which
// silently broke voice → lead capture for ~6 days. Do not delete it
// again. If you must change it, update the matching call sites in
// the websocket "stop" handler and "close" handler below.
// ============================================================
async function postLeadToDashboard(session) {
  if (!session || !session.from || session.leadPosted) return;
  session.leadPosted = true;

  const lines = session.conversation
    .filter(m => m.role !== 'system')
    .map(m => `${m.role === 'user' ? 'CALLER' : 'AI'}: ${m.content}`)
    .join('\n');

  let callerName = extractCallerName(session);   // D-20261127-01: let (AI fallback name wins)

  // TRANSCRIPT LENGTH. This was 4000 characters, which silently cut the end off
  // 23 of 673 calls — and the end is where a call goes wrong. One truncated call
  // stopped mid "press 9, then 1, then 1"; another cut off a caller saying "I said
  // no already, you can hang up". Those are exactly the calls somebody needs to
  // read in full.
  //
  // The column is MySQL TEXT, which holds 65,535 BYTES, not characters. Spanish
  // accents cost two bytes each, so the ceiling in characters is lower than it
  // looks. 15,000 characters cannot exceed the column even if every character were
  // four bytes, and is roughly three times the longest call we have ever recorded.
  let storedPhone = session.from;
  try {
    const extracted = extractCallbackNumber_(session);
    if (extracted) storedPhone = extracted;
  } catch (e) { storedPhone = session.from; }
  let summary = callbackNotesPrefix_(session, storedPhone) +
    `Voice call to ${session.property?.short || 'property'} from ${session.from}\n\n${lines.substring(0, 15000)}`;
  if (session.loopGuard && session.loopGuard.exit) {
    const guardFields = buildLoopGuardLeadFields_(session);
    storedPhone = guardFields.phone;
    summary = guardFields.notesPrefix + summary;
    session.loopGuard._leadFields = guardFields;
  }

  // Generate the AI summary + action in parallel-ish with the network call.
  // Awaiting here adds ~1-2s to the post-call writeback, which is fine
  // because nothing is blocked on it (caller already hung up).
  const { ai_summary, ai_action } = await generateCallSummary(session);
  // FIX 2026-08-26: "No follow-up needed" was firing on 70 of 107 voice calls,
  // including confirmed-unresolved ones (lead 1035: resident locked out, routed
  // to the office, still marked no-follow-up). Haiku only sees the transcript,
  // so it cannot know we failed to capture a name or that the handoff was never
  // confirmed back. Override its no-follow-up verdict when either is true.
  // Deliberately NOT flagging every unnamed call - only ones the model already
  // declared closed - so the field keeps its meaning instead of flipping from
  // always-clear to always-follow-up, which is equally useless as triage.
  let ai_action_final = ai_action;
  if (ai_action && /no follow.?up/i.test(ai_action)) {
    const handoff = /(call (?:our|the) office|contact (?:our|the) office|give (?:our|the) office a call|extension \w+|llamar a (?:nuestra|la) oficina|llame a (?:nuestra|la) oficina|extensi\u00f3n \w+)/i.test(lines);
    const reasons = [];
    if (!callerName) reasons.push('no name captured');
    if (handoff)     reasons.push('caller sent to the office, handoff never confirmed');
    if (reasons.length) {
      ai_action_final = `Follow up - ${reasons.join('; ')}. Call back to confirm this was resolved.`;
    }
  }

  // FIX 2026-09-21 (F-20260911-02): 23 calls asked for a person and were only
  // read the office number back; several redialled because that route had
  // already failed. The prompt now takes a message, but the flag staff sort on
  // must not depend on Haiku obeying its prompt, so detect the request from the
  // caller's own turns and force the action to CALLBACK REQUESTED.
  const callerTurns = session.conversation
    .filter(m => m.role === 'user')
    .map(m => m.content || '')
    .join('\n');
  // --- BEGIN detectHumanAsk (check.js evaluates the text between these markers) ---
  // FIX 2026-09-21 (F-20260911-02), revised 2026-09-23 after D-20260922-04.
  // Detect from the caller's OWN words that they want a person, so the flag staff
  // sort on does not depend on Haiku obeying its prompt.
  function detectHumanAsk_(t) {
    var NAME = '(' + staffNameAlternation_() + ')(?![a-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00f1])';
    var ASK = new RegExp(
      // ask for a person, generically ("with with" = real transcript stutter)
      '\\b(speak|talk|talking|spoke|chat) (to|with) ((to|with) )?(a |an |the |your |some )?(actual |real |live |human )?(someone|somebody|person|human|representative|rep|agent|manager|supervisor|operator|office|leasing|staff|live|real)s?\\b'
      // ask for a NAMED member of staff - always tied to asking wording, never a bare name
      + '|\\b(speak|talk|talking|spoke) (to|with) ((to|with) )?(mr\\.? |ms\\.? |mrs\\.? )?' + NAME
      + '|\\bis ' + NAME + ' (there|around|available|working|avail)\\b'
      // "in" is allowed back (D-20260928-11), but ONLY when it ends the clause
      // or carries office context. Never before a noun: "Is Angel in unit 104?"
      // and "This is Jose in unit 104" must stay ignored.
      + '|\\bis ' + NAME + ' in(?=\\s*[?.!,]|\\s*$|\\s+(the )?(office|today|tomorrow|right now|this morning|this afternoon)\\b)'
      + '|\\b(can|could|may) i (get|have|speak to|talk to) ' + NAME
      + '|\\b(hablar|comunicarme|comunicar|hable|hablo|pasar|pasarme) con (sr\\.? |sra\\.? )?' + NAME
      + '|\\b(est\\u00e1|esta|se encuentra) ' + NAME
      // manager: no bare "a manager" - it fired on "I work as a manager at Walmart"
      + '|\\b(office|property) manager\\b'
      // the route already failed
      + '|\\b(already|just|twice|again) called (that|this|the|your)\\b'
      + '|\\b(no one|nobody|no body) (ever )?(answer|answers|answered|pick up|picks up|picked up)\\b'
      + '|\\b(live|real|actual) (person|agent|human)\\b'
      // explicit routing requests
      + '|\\btransfer me\\b|\\bput me through\\b|\\bconnect me\\b'
      + '|\\b(need|want|get me|give me|requesting) (a |an |the |your )?(supervisor|manager|representative|operator|person|human|someone|somebody)\\b'
      + '|\\b(i |we )?(want|need|asking for) (to (speak|talk) (to|with) )?(mr\\.? |ms\\.? |mrs\\.? )?' + NAME
      + '|\\b' + NAME + ' please\\b'
      + '|\\bis there (a |an )?(human|person|real person|live person|someone|somebody)\\b'
      // the feature is called callback capture - so detect asking for one
      + '|\\bcall(ing)? me back\\b'
      // ...and the other ways they ask for one (D-20260927-02 item 1).
      // "callback" as ONE word only: "I'll call back later" is the caller
      // saying they will call US, which is not a request for a call.
      + '|\\bcallbacks?\\b'
      + '|\\bgive (me|us) a call\\b'
      + '|\\b(have|having|get|tell|ask) (' + NAME + '|someone|somebody|anyone|a manager|the manager|the office|leasing|her|him|them) (to )?call me\\b'
      // Spanish - every branch needs a noun, or it flags "hablar con el que va a vivir conmigo"
      + '|\\b(hablar|comunicarme|comunicar|comunique|comuniquen|contactar|pasar|pasarme) con (alguien|una persona|un representante|una representante|el gerente|la gerente|el encargado|la encargada|la oficina|un agente|el equipo)\\b'
      + '|\\bpersona real\\b'
      // D-20261120 fix 2: "speak to management", "someone in charge", "quiero hablar con el gerente".
      + '|\\b(speak|talk|talking|speaking) (to|with) (the )?(management|someone in charge|somebody in charge|the person in charge|person in charge)\\b'
      + '|\\b(quiero|necesito|puedo) (hablar con )?(el |la |un |una )?(gerente|encargado|encargada)\\b'
      + '|\\b(quiero|necesito|puedo) (hablar con )?(un |una )?representante\\b'
      + '|\\bcon (un|una) representante\\b'
      + '|\\bque (alguien )?me llame\\b|\\bme puede(n)? llamar\\b|\\b(que me devuelvan|devolverme) la llamada\\b'
      + '|\\bll\\u00e1meme\\b|\\bllameme\\b|\\bpodr\\u00eda llamarme\\b|\\bpodria llamarme\\b'
    , 'i');
    // "leave a message" is handled separately because it can be REFUSED, and a
    // refusal must not become a callback request (D-20260922-04 item 3). Same
    // principle as isConsentAffirmative below: refusals win.
    var MSG = /\b(left|leave|leaving|take|taking) a message\b|\bdejar(le)? (un )?(mensaje|recado)\b/i;
    // The refusal must be ADJACENT to the message phrase, not merely within
    // 25 characters of it (D-20260927-02 item 2). Only modal/infinitive glue
    // may sit between them, so "I don't know, can I just leave a message?"
    // reads as the REQUEST it is instead of being swallowed as a refusal.
    // Same negators as before - this narrows the gap, it does not add triggers.
    var REFUSE = /\b(?:don'?t|do not|won'?t|not|rather not|no need|nope)(?:\s+(?:want|wanna|need|wish|care|like|prefer|gonna|going|have|got|really|even|just|to|a|any))*\s+(?:leave|leaving|take|taking|need)\s+(?:a\s+|any\s+|the\s+)?message\b|\bno\s+(?:quiero|necesito|deseo)(?:\s+(?:que|le))?\s+(?:dejar(?:le)?\s+)?(?:un\s+|una\s+|ning[u\u00fa]n\s+)?(?:mensaje|recado)\b/i;
    // bare Spanish "representante" is an IVR-style answer and worth catching,
    // but not when the caller is describing their own job.
    var SELFDESC = /\bsoy (un |una |el |la )?(representante|operador|operadora|gerente|supervisor|supervisora)\b/i;
    if (/\brepresentante\b/i.test(t) && !SELFDESC.test(t)) return true;
    if (ASK.test(t)) return true;
    if (MSG.test(t) && !REFUSE.test(t)) return true;
    return false;
  }
  // --- END detectHumanAsk ---
  const humanAsk = detectHumanAsk_(callerTurns);
  ai_action_final = flagMaintenanceAction(ai_action_final, session.conversation, session.from);
  // D-20261214-01 (always false unless LEO_IMMIGRATION_NOT_RESIDENT=true). Not on a maintenance call: the action keeps its MAINTENANCE tag first (a person-ask flag still goes first as before).
  const leoPromisedCb = leoPromisedCallback_(session.conversation) && !isMaintenanceCall(session.conversation, {});
  if ((humanAsk || leoPromisedCb) && !/CALLBACK REQUESTED/i.test(ai_action_final || '')) {
    const detail = (ai_action_final && !/no follow.?up/i.test(ai_action_final)) ? ' ' + ai_action_final : (humanAsk ? ' Caller asked for a person; see transcript for the reason.' : ' Leo told the caller the team will call back; see transcript for the reason.');
    ai_action_final = ('CALLBACK REQUESTED:' + detail).substring(0, 240);
  }
  if (session.loopGuard && session.loopGuard.exit && session.loopGuard._leadFields) {
    ai_action_final = session.loopGuard._leadFields.ai_action;
  }
  // D-20261120 fix 3: tag non-lead calls for Viola, not as NMF sales leads.
  let leadStatus = 'new';
  let nonLead = isMaintenanceCall(session.conversation, {}) ? null : classifyNonLeadCall_(session.conversation);
  // D-20261216-04 (always null unless LEO_NONLEAD_CALLERS=true): wrong number, vendor or resident by the caller's words and the call summary.
  let callerKind = null, callerRule = '';
  if (NONLEAD_CALLERS_ON_ && !nonLead && !isMaintenanceCall(session.conversation, {}) && !session.aiFallback && !(session.loopGuard && session.loopGuard.exit)) {
    const ck = nonLeadCallerKind_(session.conversation, ai_summary, ai_action_final, leoPromisedCb);
    // R-B (Code detective): when a call back was asked for (flag first in the action, Leo's promise, the caller's words), NO retag of any kind: saved exactly as today, call back flag intact at the start of the action.
    callerKind = (ck && !ck.cb) ? ck.kind : null; callerRule = (ck && !ck.cb) ? ck.rule : '';
    if (callerKind === 'resident') nonLead = { kind: 'resident', label: 'current resident' };
  }
  if (nonLead) {
    // D-20261123-01 fix 4: residents get RESIDENT_LEAD_STATUS (default 'resident'), other non-leads NONLEAD_LEAD_STATUS.
    leadStatus = nonLead.kind === 'resident' ? RESIDENT_LEAD_STATUS : NONLEAD_LEAD_STATUS;
    summary = 'NON-LEAD (' + nonLead.label + '). For ' + NONLEAD_ROUTE_TO + '. Not a sales lead.\n' + summary;
    const rest = String(ai_action_final || '').replace(/^\s*NON-LEAD[^:]*:\s*/i, '');
    ai_action_final = ('NON-LEAD FOR ' + NONLEAD_ROUTE_TO.toUpperCase() + ' (' + nonLead.label + '): ' + (rest || 'Take the message and call back.')).substring(0, 240);
    // D-20261214-01: Leo promised this caller a call back, so the callback flag goes first (status unchanged) and the dashboard lists it.
    if (leoPromisedCb) {
      const restCb = rest.replace(/^\s*CALLBACK REQUESTED:?\s*/i, '');
      ai_action_final = ('CALLBACK REQUESTED: NON-LEAD FOR ' + NONLEAD_ROUTE_TO.toUpperCase() + ' (' + nonLead.label + '): ' + (restCb || 'Leo told the caller ' + NONLEAD_ROUTE_TO + ' will call back.')).substring(0, 240);
    }
  }
  // D-20261123-01 fix 4: obvious spam is saved as spam, not as a sales lead.
  if (!nonLead && !isMaintenanceCall(session.conversation, {}) && spamCall_(session.conversation)) {
    leadStatus = SPAM_LEAD_STATUS;
    summary = 'SPAM (robocall, sales pitch or scam). Not a sales lead. No callback needed.\n' + summary;
    ai_action_final = 'SPAM: no follow-up needed. Not a sales lead.';
  }
  // D-20261216-04: a wrong-number caller is saved with the spam status (an existing status every lead text already skips), not as a new lead.
  if (callerKind === 'wrong_number' && leadStatus === 'new') {
    leadStatus = SPAM_LEAD_STATUS;
    summary = 'NON-LEAD (wrong number, D-20261216-04). WRONG NUMBER. Not a sales lead. No lead texts.\n' + summary;
    // R2: the call's own action is kept (a call back request is never wiped; only a stale NON-LEAD or CALLBACK prefix is dropped). A call that asked for a call back is not tagged at all.
    const restW = String(ai_action_final || '').replace(/^\s*(CALLBACK REQUESTED:|NON-LEAD[^:]*:)\s*/i, '');
    ai_action_final = ('NON-LEAD (wrong number): not a sales lead. ' + restW).trim().substring(0, 240);
    console.log('Non-lead call tagged (D-20261216-04): wrong number, rule ' + callerRule);
  }
  // D-20261201-02 E: vendor, sales and test calls are tagged (status vendor, or test), never left as a new lead.
  // 'vendor' and 'test' are existing statuses that every automatic lead text already skips.
  let bizCall = null;
  if ((NONLEAD_TAG_ON_ || callerKind === 'vendor') && !nonLead && leadStatus === 'new' && !isMaintenanceCall(session.conversation, {})) {
    bizCall = NONLEAD_TAG_ON_ ? nonLeadBusinessCall_(session.conversation) : null;
    if (!bizCall && callerKind === 'vendor') bizCall = { kind: 'vendor', label: 'vendor or service company', tagId: 'D-20261216-04' };   // D-20261216-04
    if (bizCall) {
      leadStatus = bizCall.kind === 'test' ? 'test' : VENDOR_LEAD_STATUS_;
      const tag = bizCall.kind === 'test' ? 'TEST CALL' : (bizCall.kind === 'sales' ? 'SALES CALL' : 'VENDOR CALL');
      summary = 'NON-LEAD (' + bizCall.label + ', ' + (bizCall.tagId || 'D-20261201-02') + '). ' + tag + '. Not a sales lead. No lead texts.\n' + summary;
      const restB = String(ai_action_final || '').replace(/^\s*(CALLBACK REQUESTED:|NON-LEAD[^:]*:)\s*/i, '');
      ai_action_final = ('NON-LEAD (' + tag.toLowerCase() + '): not a sales lead. ' + (bizCall.kind === 'vendor' ? 'Pass the message to the office. ' : '') + restB).trim().substring(0, 240);
      console.log('Non-lead call tagged (' + (bizCall.tagId || 'D-20261201-02') + (bizCall.tagId === 'D-20261216-04' ? ', rule ' + callerRule : ' E') + '): ' + bizCall.kind);
    }
  }
  // D-20261120-13: flag housing program or caseworker referrals for staff. Status stays 'new' (a lead).
  if (!nonLead && !isMaintenanceCall(session.conversation, {}) && housingReferralCall_(session.conversation)) {
    summary = 'HOUSING PROGRAM REFERRAL (caller is a housing authority, housing program or caseworker; their client is the prospect).\n' + summary;
  }

  // D-20261127-01 (b): after-hours lockout / no keys was sent to maintenance ext 3.
  if (session.afterHoursLockout && !session.aiFallback) {
    summary = 'AFTER-HOURS LOCKOUT: caller was locked out or had no keys while the office was closed, and was sent to maintenance extension 3.\n' + summary;
    if (!/MAINTENANCE EMERGENCY/i.test(ai_action_final || '')) {
      ai_action_final = ('MAINTENANCE EMERGENCY: after-hours lockout or no keys, caller sent to extension 3. ' + String(ai_action_final || '')).trim().substring(0, 240);
    }
  }
  // D-20261127-01 (a): scripted AI fallback. The name, callback number and reason
  // the caller gave win; notes and action say AI FALLBACK so staff can sort on it.
  // A fallback call is never filed as spam (the AI could not judge it).
  let fallbackAiSummary = null;
  const fbFields = aiFallbackLeadFields_(session);
  if (fbFields) {
    if (bizCall) { leadStatus = 'new'; summary = summary.replace(/^NON-LEAD \([^\n]*(D-20261201-02|D-20261216-04)\)[^\n]*\n/, ''); }   // AI fallback: never auto-tagged
    if (fbFields.name) callerName = fbFields.name;
    if (fbFields.phone) storedPhone = fbFields.phone;
    if (leadStatus === SPAM_LEAD_STATUS) {
      leadStatus = 'new';
      summary = summary.replace(/^SPAM \(robocall, sales pitch or scam\)\. Not a sales lead\. No callback needed\.\n/, '');
    }
    summary = fbFields.notesPrefix + summary;
    ai_action_final = fbFields.ai_action;
    fallbackAiSummary = fbFields.ai_summary;
  }
  const ai_summary_final = prospectStaffWords_(fallbackAiSummary != null ? fallbackAiSummary : ai_summary, !nonLead && leadStatus === 'new' && !isMaintenanceCall(session.conversation, {}));   // D-20261214-01 (unchanged unless switch on)
  // D-20261127-04: the caller asked to go on the waiting list. Flag it in notes
  // and action (unit type + property); bedrooms 1/2/3 when known. Status only
  // changes to 'waitlist' with LEO_WAITLIST_STATUS=true (that status also stops follow-up texts).
  let waitlistBedrooms = null;
  const wlTag = (!fbFields && leadStatus !== SPAM_LEAD_STATUS && !nonLead) ? waitlistLeadTag_(session) : null;
  if (wlTag) {
    summary = wlTag.notes + summary;
    const restWl = String(ai_action_final || '').replace(/^\s*WAITLIST:[^.]*\.\s*/i, '');
    ai_action_final = /MAINTENANCE EMERGENCY/i.test(restWl)
      ? (restWl + ' ' + wlTag.action).substring(0, 240)
      : (wlTag.action + (restWl ? ' ' + restWl : '')).substring(0, 240);
    waitlistBedrooms = wlTag.bedrooms;
    if (WAITLIST_STATUS_ON_ && leadStatus === 'new') leadStatus = 'waitlist';
    console.log('Waitlist request flagged (D-20261127-04): ' + wlTag.action);
  }

  // D-20261201-02 A: features the caller asked about that are not on the verified list, for staff to confirm.
  const featTag = (!fbFields && leadStatus === 'new' && !nonLead) ? featureLeadTag_(session) : null;
  if (featTag) {
    summary = featTag.notes + summary;
    ai_action_final = (String(ai_action_final || '').trim() + ' ' + featTag.action).trim().substring(0, 240);
  }
  if (session.applyTextedNow) summary = 'APPLICATION LINK TEXTED on the apply question (D-20261201-02 C).\n' + summary;
  // D-20261208-13: priority words on a resident or maintenance call (towing, no heat, locked out). Off unless LEO_RESIDENT_CUES=true.
  {
    const prio = (!fbFields && leadStatus !== SPAM_LEAD_STATUS && (leadStatus === RESIDENT_LEAD_STATUS || isMaintenanceCall(session.conversation, {}) || (nonLead && nonLead.kind === 'resident'))) ? residentPriorityCue_(session.conversation) : '';
    // The after-hours lockout flag (D-20261127-01 b) already marks these as MAINTENANCE EMERGENCY; never stack a second flag on it.
    if (prio && !/^AFTER-HOURS LOCKOUT/.test(summary) && !/MAINTENANCE EMERGENCY/i.test(ai_action_final || '')) {
      summary = 'RESIDENT PRIORITY (D-20261208-13): caller said "' + prio + '". Call back first.\n' + summary;
      const tag = 'PRIORITY: caller said ' + prio + '.';
      ai_action_final = (String(ai_action_final || '').trim().substring(0, 240 - tag.length - 1) + ' ' + tag).trim();
    }
  }

  if (ai_summary)      console.log(`Call summary: ${ai_summary.substring(0, 100)}...`);
  if (ai_action_final) console.log(`Call action: ${ai_action_final}`);
  if (TOUR_LINK_EVERY_ON_) { try { summary = tourLinkLeadNote_(session) + summary; } catch (e) { console.error('D-20261208-11 lead note skipped:', e && e.message); } }
  if (NAME_CB_FIRST_ON_) { try { summary = nameGateLeadNote_(session) + summary; } catch (e) { console.error('D-20261210-09 lead note skipped:', e && e.message); } }
  if (BUDGET_FIT_ON_) { try { summary = budgetLeadNote_(session) + summary; } catch (e) { console.error('D-20261210-08 lead note skipped:', e && e.message); } }

  // D-20261208-12: a caller who asked for a person twice, or called back within 15 minutes and asked, is an urgent callback.
  // Off unless LEO_PERSON_ASK_URGENT=true. Text only (lead-api.php has no priority field): Callbacks / Needs you list
  // ai_action that starts with "CALLBACK REQUESTED".
  if (PERSON_URGENT_ON_) {
    try {
      noteLeoCallEnd_(session, loopGuardNow_(session));   // Date.now() on live calls (loopGuardNow is only set by tests)
      const urg = personUrgentLeadTag_(session, leadStatus);
      if (urg) { summary = urg.notes + summary; ai_action_final = urg.action(ai_action_final); }
    } catch (e) { console.error('D-20261208-12 lead tag skipped:', e && e.message); }
  }

  if (D04_ON_) {   // D-20261224-04: no-heat urgent tag, and specific-person asks with no message captured.
    try {
      if (d04NoHeatCall_(session.conversation)) {
        const unitOk = d04UnitCaptured_(session.conversation);
        let nameOk = !!(callerName && String(callerName).trim() && !/^unknown/i.test(String(callerName).trim()));
        if (!nameOk) { try { nameOk = /\b(my name is|my name's|this is|me llamo|mi nombre es)\s+[a-z]{2,}/i.test(callerTurnsText_(session.conversation)); } catch (e) { nameOk = false; } }
        const missing = [unitOk ? '' : 'unit number', nameOk ? '' : 'name'].filter(Boolean);
        summary = 'URGENT NO HEAT (D-20261224-04): caller reported no heat. ' + (missing.length ? 'Not captured on the call: ' + missing.join(' and ') + '. ' : 'Unit and name captured. ') + 'Maintenance to call back first.\n' + summary;
        const rest = String(ai_action_final || '').replace(/^\s*MAINTENANCE(\s+EMERGENCY)?:\s*/i, '').trim();
        ai_action_final = ('MAINTENANCE EMERGENCY: URGENT NO HEAT. ' + (missing.length ? 'Get the ' + missing.join(' and ') + ' on the call back. ' : '') + rest).trim().substring(0, 240);
      }
      const d04Who = d04SpecificPersonAsked_(session.conversation);
      if (d04Who && !isMaintenanceCall(session.conversation, {})) {
        let d04Msg = false;
        try { d04Msg = loopGuardHasMessage_(session); } catch (e) { d04Msg = false; }
        if (!d04Msg) {
          summary = 'ASKED FOR ' + d04Who.toUpperCase() + ' (D-20261224-04): check the transcript for the message (name, callback number, brief message).\n' + summary;
          if (!/CALLBACK REQUESTED/i.test(ai_action_final || '')) {
            ai_action_final = ('CALLBACK REQUESTED: caller asked for ' + d04Who + '. ' + String(ai_action_final || '').replace(/no follow.?up needed\.?/i, '')).trim().substring(0, 240);
          }
        }
      }
    } catch (e) { console.error('D-20261224-04 lead tag skipped:', e && e.message); }
  }

  ai_action_final = prospectStaffWords_(ai_action_final, !nonLead && (leadStatus === 'new' || leadStatus === 'waitlist') && !isMaintenanceCall(session.conversation, {}));   // D-20261214-01 (unchanged unless switch on)
  try {
    const res = await fetch(LEAD_API_URL, {
      method: 'POST',
      headers: leadApiHeaders(AI_LEAD_KEY),
      body: JSON.stringify({
        source:   'twilio_voice',
        property: session.property?.key || '',
        name:     callerName,
        phone:    storedPhone,
        // Pass 12: language of the call, so a Spanish call is not stored as 'en' (lead-api.php defaults to 'en').
        language: session.isSpanish ? 'es' : 'en',
        summary,
        status:   leadStatus,
        ai_summary: ai_summary_final,
        ai_action: ai_action_final,
        ...(waitlistBedrooms ? { bedrooms: waitlistBedrooms } : {}),   // D-20261127-04
      }),
    });
    if (!res.ok) {
      console.error('Lead POST HTTP status:', res.status);
      return;
    }
    const out = await res.json();
    if (out && out.success) {
      console.log(`Lead posted: id=${out.id} caller=${callerName || 'unnamed'} from=${session.from}`);
    } else {
      console.error('Lead POST non-success:', JSON.stringify(out));
    }
  } catch (err) {
    console.error('Lead POST error:', err.message);
  }
}

// SMS CONSENT GATE (A2P 10DLC backstop). Returns true only if the caller's turn
// is an explicit yes. Refusals win. Better to withhold a link than text without consent.
function isConsentAffirmative(text) {
  if (!text) return false;
  const t = ' ' + text.toLowerCase().replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ') + ' ';
  if (/\b(no|nope|not|don't|do not|stop|later|wait|hold on|nada)\b/.test(t)) return false;
  return /\b(yes|yeah|yep|yup|sure|ok|okay|okey|please|go ahead|sounds good|that works|works for me|absolutely|definitely|of course|si|sí|claro|dale|por favor|esta bien|está bien|perfecto|adelante)\b/.test(t);
}

// Did THIS assistant line offer to text the caller something? Used to decide
// whether a following "yes" is consent to be texted, as opposed to a "yes" to
// some unrelated question ("Si, de 2 recamaras"). Requires BOTH a send/text verb
// and the thing being sent, so ordinary sentences that merely contain "send"
// do not qualify. Accent-flattened for the same reason detectSmsIntent is.
function offersToText(text) {
  if (!text) return false;
  const flat = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const offersSend = /\b(send|sending|text you|envio|envie|enviar|enviarte|enviarle|enviando|enviandote|enviandole|mandar|mandarte|mandarle|mando)\b/.test(flat);
  const theThing   = /\b(link|enlace|text|texto|mensaje|sms)\b/.test(flat);
  return offersSend && theThing;
}

// ============================================================
// DETECT SMS INTENT — order matters: tour BEFORE apply (fixes wrong-link bug)
// ============================================================

// D-20261120-05: every tour goes through the one booking page (tour.php).
// Spanish callers get the Spanish page (lang=es). The base link already has
// ?property=, so the language is appended with &.
// D-20261124-11: every link Leo texts carries src=leo-phone, so the booking page saves where the tour came from.
function tourLinkFor_(property, isSpanish) {
  const base = String((property && property.tour_link) || '');
  if (!base) return base;
  const tagged = base + (base.includes('?') ? '&' : '?') + 'src=leo-phone';
  if (!isSpanish) return tagged;
  return tagged + '&lang=es';
}

// --- BEGIN LEO TOUR TOOLS (D-20261125-07; check-d20261125-07.js evaluates the text between these markers) ---
// Phone-side tour tools: open times, book, find, reschedule and cancel, against the real tour.php calendar through
// mattgabmanagement.com/leo-tour-api.php (same X-API-Key as the lead post). OFF unless the Railway variable
// LEO_TOUR_TOOLS=1 is set; with it off, every call runs exactly the pre-D-07 code path.
// Safety rules enforced in code, not only in the prompt:
//   * the caller's phone is ALWAYS the caller ID of this call (session.from); the model can never pass a phone number,
//   * book / reschedule / cancel run only after Leo read the date back on the previous turn AND the caller said yes,
//   * Leo never says booked / moved / cancelled unless the API answered ok on this call (claim guard),
//   * pets are saved only when the caller brought pets up; there is no income, budget, job, credit or background field.
const LEO_TOUR_TOOLS_FLAG = String(process.env.LEO_TOUR_TOOLS || '') === '1';
const LEO_TOUR_API_URL = process.env.LEO_TOUR_API_URL || 'https://mattgabmanagement.com/leo-tour-api.php';
const LEO_TOUR_API_TIMEOUT_MS = 6000;
const LEO_TOUR_MAX_STEPS = 4;
const LEO_TOUR_MODEL = 'claude-haiku-4-5-20251001';

function leoTourToolsOn_() { return LEO_TOUR_TOOLS_FLAG && !!AI_LEAD_KEY; }
// D-20261202-05: offer TWO specific open tour times first, book the pick, tour link only as the fallback. OFF unless the Railway variable
// LEO_TWO_TOUR_TIMES=true is set (and LEO_TOUR_TOOLS=1). With it off, every line below runs exactly the D-20261125-07 behaviour.
const LEO_TWO_TIMES_FLAG = String(process.env.LEO_TWO_TOUR_TIMES || '') === 'true';
function leoTwoTimesOn_() { return LEO_TWO_TIMES_FLAG && leoTourToolsOn_(); }

function leoTourPropKey_(property) {
  const k = String((property && property.key) || '').toLowerCase();
  return k === 'nmfa' ? 'nmf' : (k === 'windsong' ? 'windsong' : '');
}

const LEO_TOUR_TOOL_DEFS = [
  {
    name: 'tour_find_times',
    description: 'Look up OPEN tour times on the real booking calendar for this property. Use it before offering any time. Returns up to 3 times (starts_at plus when_en / when_es to speak). If the date has no times it says why (holiday, closed, full, past, too_far) and gives the next open day.',
    input_schema: { type: 'object', properties: {
      date: { type: 'string', description: 'YYYY-MM-DD the caller asked for, or empty for the next open day. Today is given in TOUR TOOLS STATE.' },
      part_of_day: { type: 'string', enum: ['any', 'morning', 'afternoon'] },
      after_time: { type: 'string', description: 'HH:MM, 24-hour, only if the caller said after a certain time.' }
    } }
  },
  {
    name: 'tour_book',
    description: 'Book the tour time the caller chose. Call ONLY after you read the property, day, date and time back on your previous turn and the caller said yes. Phone number is taken from the caller ID automatically: never ask for it.',
    input_schema: { type: 'object', required: ['starts_at', 'first_name', 'bedrooms', 'caller_confirmed'], properties: {
      starts_at: { type: 'string', description: 'Exact starts_at value from tour_find_times. Never spoken.' },
      first_name: { type: 'string', description: 'Caller first name as they said it.' },
      bedrooms: { type: 'integer', enum: [1, 2, 3], description: 'Bedroom size the caller wants.' },
      move_in: { type: 'string', description: 'When they want to move in, in their words, if they said it.' },
      pets: { type: 'string', description: 'ONLY if the caller brought up pets themselves: what they said. Otherwise leave empty. Never ask.' },
      caller_confirmed: { type: 'boolean', description: 'true only when the caller said yes to your read-back.' }
    } }
  },
  {
    name: 'tour_find_booking',
    description: 'Find the caller\'s upcoming tour so it can be moved or cancelled. Verifies by the caller ID of this call plus the first name on the booking.',
    input_schema: { type: 'object', required: ['first_name'], properties: {
      first_name: { type: 'string', description: 'First name the tour was booked under, as the caller says it.' }
    } }
  },
  {
    name: 'tour_reschedule',
    description: 'Move a found tour to a new open time. Call ONLY after you read back the new day, date and time and the caller said yes.',
    input_schema: { type: 'object', required: ['tour_ref', 'first_name', 'new_starts_at', 'caller_confirmed'], properties: {
      tour_ref: { type: 'integer', description: 'tour_ref from tour_find_booking. Never spoken.' },
      first_name: { type: 'string' },
      new_starts_at: { type: 'string', description: 'Exact starts_at from tour_find_times. Never spoken.' },
      caller_confirmed: { type: 'boolean' }
    } }
  },
  {
    name: 'tour_cancel',
    description: 'Cancel a found tour. Call ONLY after you read back which tour (day, date, time) and the caller said yes, cancel it.',
    input_schema: { type: 'object', required: ['tour_ref', 'first_name', 'caller_confirmed'], properties: {
      tour_ref: { type: 'integer' },
      first_name: { type: 'string' },
      caller_confirmed: { type: 'boolean' }
    } }
  }
];
const LEO_TOUR_TWO_TIMES_DEF = {
  name: 'tour_two_times',
  description: 'D-20261202-05. Get TWO specific OPEN tour times on two different days from the real booking calendar (the first open day from 10 AM on, then the next open day at the other part of the day). Use it for your first tour offer. Returns times (starts_at plus when_en / when_es to speak).',
  input_schema: { type: 'object', properties: {} }
};
function leoTourToolDefs_() { return leoTwoTimesOn_() ? LEO_TOUR_TOOL_DEFS.concat([LEO_TOUR_TWO_TIMES_DEF]) : LEO_TOUR_TOOL_DEFS; }

// Replaces the "you do not have access to the booking system" paragraph when the tools are on.
const LEO_TOUR_RESCHEDULE_OLD_RE_ = /If the caller says they want to "reschedule," "change my tour,"[\s\S]*?Do not use the deprecated "Feel free to call or text this number anytime" wording\./;
function leoTourPromptBlock_(property) {
  return [
    'TOUR BOOKING ON THE PHONE (D-20261125-07). You can check open tour times, book a tour, and move or cancel an existing tour on this call with the tour tools. These rules override any line above that says you cannot book or that only the office can reschedule.',
  ].concat(leoTwoTimesOn_() ? leoTwoTimesPromptLines_() : [
    '- Offer it simply: "I can book a time for you right now, or text you our tour link. Which would you prefer?" If they prefer the link, follow the tour link rules as usual.',
  ]).concat([
    '- Times come ONLY from tour_find_times' + (leoTwoTimesOn_() ? ' or tour_two_times' : '') + '. Never invent, guess or promise a time. Offer two or three times at most. If a day has no times, say why in one short phrase (for example Thanksgiving or Christmas Day, or the office is closed that day) and offer the next open day the tool gave.',
    '- Before booking you need the caller\'s first name and the bedroom size. Ask move-in timing if you do not have it yet (the normal PROSPECT INTAKE). Never ask about income, budget, job, credit or background. Never ask about pets; only pass pets if the caller brought them up.',
    '- READ BACK, THEN CONFIRM: before tour_book, say the community, the day, the date and the time from when_en (English) or when_es (Spanish) word for word, and ask "Shall I book that for you?" / "¿Se lo reservo?". Call tour_book with caller_confirmed true ONLY after the caller says yes to that read-back. Same for moving ("Shall I move your tour to ...?") and cancelling ("Shall I cancel your tour on ...?").',
    '- NEVER say a tour is booked, moved or cancelled until the tool answers ok:true. If the tool answers confirm_first, read the time back and ask. If it answers slot_taken, say that time was just taken and offer the alternatives it gave. If it answers has_existing, tell them they already have a tour at that time (when_en / when_es) and offer to move it. If it answers unavailable, stopped or error, do not retry: offer to text the tour link or give the office number ' + ((property && property.phone) || '') + '.',
    '- After ok:true for a booking, say: "You\'re all set. Your tour at [community] is [when]. It\'s a quick ten-minute tour. We look forward to seeing you." (Spanish: "Listo. Su recorrido en [comunidad] es [when_es]. Es un recorrido rápido de diez minutos. Le esperamos.") Then continue: ask how they heard about us if not asked yet, then "Is there anything else I can help you with?"',
    '- EXISTING TOUR (reschedule, change, cancel, "I already have a tour"): ask only for the first name the tour is under, then call tour_find_booking. The caller ID of this call is checked automatically; never ask for or read a phone number. If it answers not_verified, say: "I couldn\'t find a tour under that name for the number you\'re calling from. Our office can look it up for you at ' + ((property && property.phone) || '') + '." Do not say whether a tour exists.',
    '- Never say tour_ref, starts_at or any id out loud. Speak times only from when_en / when_es. In Spanish, use when_es exactly.',
  ]).join('\n');
}

function leoTwoTimesPromptLines_() {
  return [
    '- TWO TIMES FIRST (D-20261202-05): these lines replace the LEASING FLOW lines that offer the tour link first ("When offering tour: ... Is it okay if I text you the link?") and "Always offer the tour link before saying goodbye". When a prospect wants a tour, or is ready for a next step after you helped them, call tour_two_times and offer the two times it gives, in one short line: "I have [when_en of the first] or [when_en of the second]. Which works better for you?" (Spanish: "Tengo [when_es del primero] o [when_es del segundo]. ¿Cuál le queda mejor?"). If it gives only one time, offer that one. Never offer a time the tool did not give.',
    '- When they pick one, get the first name and bedroom size if you do not have them, then READ BACK that ONE time and confirm as below, and book it.',
    '- If neither works, ask which day works better for them and use tour_find_times for that day (offer two times at most). Offer the tour link ONLY if no time works for them, if the tools answer unavailable, or if the caller asks for the link; then follow the tour link rules as usual.',
    '- BEFORE YOU CLOSE a prospect call with no tour booked, if you have not offered two times yet on this call, offer them first. Never offer tour times to a current resident, a maintenance caller, a vendor or an agency, or to a caller who already said no to a tour. Offer once; if they say no, do not push. The two-times reminder is also skipped in code for those callers, and for a former resident, sales, test or spam caller (D-20261202-06).',
  ];
}

function leoTourSystemPrompt_(system, session) {
  let s = String(system || '');
  const block = leoTourPromptBlock_(session && session.property);
  s = LEO_TOUR_RESCHEDULE_OLD_RE_.test(s) ? s.replace(LEO_TOUR_RESCHEDULE_OLD_RE_, block) : s + '\n\n' + block;
  return s + leoTourStateHint_(session);
}

function leoTourNowPhx_() {
  const p = new Date(Date.now() - 7 * 3600 * 1000);   // America/Phoenix, no DST
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return { ymd: p.toISOString().slice(0, 10), dow: days[p.getUTCDay()], hm: p.toISOString().slice(11, 16) };
}

function leoTourStateHint_(session) {
  const st = (session && session.tourState) || {};
  const n = leoTourNowPhx_();
  const lines = ['', '', 'TOUR TOOLS STATE (internal; never read ids aloud): today is ' + n.dow + ' ' + n.ymd + ', ' + n.hm + ' Phoenix time.'];
  if (st.offered && st.offered.length) lines.push('Times you last offered: ' + st.offered.map(o => o.starts_at + ' = "' + (session.isSpanish ? o.when_es : o.when_en) + '"').join('; ') + '.');
  if (st.found && st.found.length) lines.push('Caller\'s upcoming tours (verified): ' + st.found.map(t => 'tour_ref ' + t.tour_ref + ' = "' + (session.isSpanish ? t.when_es : t.when_en) + '"').join('; ') + '.');
  if (st.booked) lines.push('BOOKED on this call (API ok): "' + (session.isSpanish ? st.booked.when_es : st.booked.when_en) + '". If you have not told the caller yet, tell them now.');
  if (st.cancelled) lines.push('CANCELLED on this call (API ok): "' + (session.isSpanish ? st.cancelled.when_es : st.cancelled.when_en) + '".');
  if (leoTwoTimesOn_() && !st.booked && !(st.found && st.found.length) && !st.twoOffered && !leoTwoTimesSkip_(session)) lines.push('TWO TIMES: you have not offered two tour times on this call yet. For a prospect, call tour_two_times before closing (once; not after a no).');
  return lines.join('\n');
}

const LEO_TOUR_MONTHS_ = [
  ['january', 'enero'], ['february', 'febrero'], ['march', 'marzo'], ['april', 'abril'], ['may', 'mayo'], ['june', 'junio'],
  ['july', 'julio'], ['august', 'agosto'], ['september', 'septiembre'], ['october', 'octubre'], ['november', 'noviembre'], ['december', 'diciembre']
];
const LEO_TOUR_DAY_WORDS_ = ['', 'first|one', 'second|two', 'third|three', 'fourth|four', 'fifth|five', 'sixth|six', 'seventh|seven', 'eighth|eight', 'ninth|nine', 'tenth|ten',
  'eleventh|eleven', 'twelfth|twelve', 'thirteenth|thirteen', 'fourteenth|fourteen', 'fifteenth|fifteen', 'sixteenth|sixteen', 'seventeenth|seventeen', 'eighteenth|eighteen',
  'nineteenth|nineteen', 'twentieth|twenty', 'twenty[- ]?first|twenty[- ]?one|veintiuno', 'twenty[- ]?second|twenty[- ]?two|veintidos', 'twenty[- ]?third|twenty[- ]?three|veintitres',
  'twenty[- ]?fourth|twenty[- ]?four|veinticuatro', 'twenty[- ]?fifth|twenty[- ]?five|veinticinco', 'twenty[- ]?sixth|twenty[- ]?six|veintiseis', 'twenty[- ]?seventh|twenty[- ]?seven|veintisiete',
  'twenty[- ]?eighth|twenty[- ]?eight|veintiocho', 'twenty[- ]?ninth|twenty[- ]?nine|veintinueve', 'thirtieth|thirty|treinta', 'thirty[- ]?first|thirty[- ]?one|treinta y uno'];
function leoTourFlat_(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }

// Did this assistant line read back the date of startsAt ('YYYY-MM-DD HH:MM:SS')? Needs the month (EN or ES) and the day.
function leoTourReadBackHas_(line, startsAt) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(String(startsAt || ''));
  if (!m) return false;
  const t = leoTourFlat_(line);
  const mon = LEO_TOUR_MONTHS_[Number(m[2]) - 1];
  const day = Number(m[3]);
  const monthOk = new RegExp('\\b(' + mon[0] + '|' + mon[1] + '|' + mon[0].slice(0, 3) + ')\\b').test(t);
  const dayOk = new RegExp('\\b(' + day + '(st|nd|rd|th)?|' + LEO_TOUR_DAY_WORDS_[day] + ')\\b').test(t);
  return monthOk && dayOk;
}

// Matched on accent-flattened text, so a bare "sí" counts (isConsentAffirmative's \b does not match after an accented í).
const LEO_TOUR_CONFIRM_EXTRA_RE_ = /\b(si|claro|dale|adelante|perfecto|esta bien|por favor|book it|do it|that one|correct|that's right|thats right|confirm|confirmo|cancel it|cancelalo|cancelala|cancela|move it|cambialo|reservalo|reservala|reserva|de acuerdo|asi es|eso es|exacto)\b/;
function leoTourCallerSaidYes_(text) {
  const t = leoTourFlat_(text);
  if (/\b(no|not|don't|dont|wait|hold on|espera|mejor no)\b/.test(t)) return false;
  return isConsentAffirmative(text) || LEO_TOUR_CONFIRM_EXTRA_RE_.test(t);
}

// The read-back must be on Leo's line right before the caller's current turn, and the current turn must be a yes.
function leoTourConfirmed_(session, startsAt) {
  const conv = (session && session.conversation) || [];
  const last = conv[conv.length - 1];
  if (!last || last.role !== 'user') return false;
  let prev = null;
  for (let i = conv.length - 2; i >= 0; i--) { if (conv[i].role === 'assistant') { prev = conv[i]; break; } if (conv[i].role === 'user') break; }
  if (!prev) return false;
  return leoTourReadBackHas_(prev.content, startsAt) && leoTourCallerSaidYes_(last.content);
}

const LEO_TOUR_PET_RE_ = /\b(pet|pets|dog|dogs|cat|cats|puppy|kitten|perro|perros|perrito|gato|gatos|mascota|mascotas)\b/;
function leoTourCallerRaisedPets_(session) {
  return ((session && session.conversation) || []).some(m => m && m.role === 'user' && LEO_TOUR_PET_RE_.test(leoTourFlat_(m.content)));
}

async function leoTourApi_(payload) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), LEO_TOUR_API_TIMEOUT_MS);
  try {
    const r = await fetch(LEO_TOUR_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': AI_LEAD_KEY },
      body: JSON.stringify(payload),
      signal: ctl.signal
    });
    if (r && r.status && r.status !== 200) return { ok: false, error: 'unavailable' }; // STOP (503), key (403), etc.
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    if (!j || typeof j !== 'object') return { ok: false, error: 'unavailable' };
    return j;
  } catch (e) {
    return { ok: false, error: 'unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

// D-20261202-06: skip the two-times reminder, and refuse tour_two_times, for anyone who is not a leasing prospect.
// Uses the same live classifiers the rest of Leo uses when this file has them (resident, agency, former tenant,
// maintenance, vendor / sales / test, spam). Missing helpers just do not match, so a prospect still gets the offer.
function leoTwoTimesSkip_(session) {
  try {
    const conv = (session && session.conversation) || [];
    if (!conv.some(m => m && m.role === 'user')) return false;
    if (typeof currentResidentCall_ === 'function' && currentResidentCall_(conv)) return true;
    if (typeof classifyNonLeadCall_ === 'function' && classifyNonLeadCall_(conv)) return true;
    if (typeof isMaintenanceCall === 'function' && isMaintenanceCall(conv)) return true;
    if (typeof residentServiceCall_ === 'function' && residentServiceCall_(conv)) return true;
    if (typeof nonLeadBusinessCall_ === 'function' && nonLeadBusinessCall_(conv)) return true;
    if (typeof spamCall_ === 'function' && spamCall_(conv)) return true;
    return false;
  } catch (e) { return false; }
}
// Kept for D-20261202-05 tests; same result as leoTwoTimesSkip_.
function leoTwoTimesResident_(session) { return leoTwoTimesSkip_(session); }
function leoTourAddDays_(ymd, n) { const d = new Date(String(ymd) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
// Two real open times from leo-tour-api.php (action slots, the same calendar as the website): A = first open time from 10 AM on, from today
// before noon or tomorrow after noon (or the first time of the next open day); B = the next open day after A, afternoon from 2 PM when A is a
// morning, otherwise morning from 10 AM (or that day's first time); last resort a time on A's day at least an hour after A.
async function leoTourTwoTimes_(property, now) {
  const hour = Number(String((now && now.hm) || '00:00').slice(0, 2));
  const d1 = hour < 12 ? now.ymd : leoTourAddDays_(now.ymd, 1);
  const r1 = await leoTourApi_({ action: 'slots', property, date: d1, part: '', after: '10:00' });
  if (!r1 || r1.ok === false) return { ok: false, error: 'unavailable' };
  const has1 = Array.isArray(r1.slots) && r1.slots.length > 0;
  const dayA = has1 ? r1.date : (r1.next && r1.next.date);
  const listA = has1 ? r1.slots : ((r1.next && r1.next.slots) || []);
  if (!dayA || !listA.length) return { ok: true, times: [], reason: 'none_open' };
  const a = listA[0];
  const morning = String(a.starts_at).slice(11, 16) < '12:00';
  const r2 = await leoTourApi_({ action: 'slots', property, date: leoTourAddDays_(dayA, 1), part: morning ? 'afternoon' : 'morning', after: morning ? '14:00' : '10:00' });
  let b = null;
  if (r2 && r2.ok !== false) b = (Array.isArray(r2.slots) && r2.slots[0]) || (r2.next && Array.isArray(r2.next.slots) && r2.next.slots[0]) || null;
  const ms = x => Date.parse(String(x.starts_at).replace(' ', 'T') + 'Z');
  if (!b) b = listA.find(x => ms(x) - ms(a) >= 3600000) || listA[1] || null;
  const out = x => ({ starts_at: x.starts_at, when_en: x.when_en, when_es: x.when_es });
  return { ok: true, times: b ? [out(a), out(b)] : [out(a)] };
}
// D-20261202-05: Leo's line before the caller's yes named two offered times on different days ("Thursday ... or Friday ..."): a bare yes is not
// a pick, so the booking waits for a read-back of the one time.
function leoTourPrevNamesOtherOffer_(session, startsAt) {
  const st = (session && session.tourState) || {};
  const conv = (session && session.conversation) || [];
  let prev = null;
  for (let i = conv.length - 2; i >= 0; i--) { if (conv[i].role === 'assistant') { prev = conv[i]; break; } if (conv[i].role === 'user') break; }
  if (!prev) return false;
  const day = String(startsAt || '').slice(0, 10);
  return (st.offered || []).some(o => String(o.starts_at).slice(0, 10) !== day && leoTourReadBackHas_(prev.content, o.starts_at));
}

// Runs one tool call. Returns the object handed back to the model. Never throws.
async function leoTourExec_(session, name, input) {
  input = input || {};
  const st = session.tourState || (session.tourState = { offered: [], found: [], booked: null, cancelled: null, okThisTurn: [] });
  const property = leoTourPropKey_(session.property);
  const phone = String(session.from || '');
  const lang = session.isSpanish ? 'es' : 'en';
  if (!property) return { ok: false, error: 'unavailable' };
  try {
    if (name === 'tour_find_times') {
      const part = ['morning', 'afternoon'].indexOf(input.part_of_day) !== -1 ? input.part_of_day : '';
      const res = await leoTourApi_({ action: 'slots', property, date: /^\d{4}-\d{2}-\d{2}$/.test(input.date || '') ? input.date : '', part, after: /^\d{2}:\d{2}$/.test(input.after_time || '') ? input.after_time : '' });
      const offered = (res.slots && res.slots.length) ? res.slots : ((res.next && res.next.slots) || []);
      if (offered.length) st.offered = offered;
      return res;
    }
    if (name === 'tour_two_times') {
      if (!leoTwoTimesOn_()) return { ok: false, error: 'unknown_tool' };
      if (leoTwoTimesSkip_(session)) return { ok: false, error: 'not_a_prospect' };
      const res = await leoTourTwoTimes_(property, leoTourNowPhx_());
      if (res.ok && res.times.length) { st.offered = res.times; st.twoOffered = true; }
      return res;
    }
    if (name === 'tour_book') {
      if (!phone) return { ok: false, error: 'no_caller_id' };
      if (input.caller_confirmed !== true || !leoTourConfirmed_(session, input.starts_at) || (leoTwoTimesOn_() && leoTourPrevNamesOtherOffer_(session, input.starts_at))) {
        const o = (st.offered || []).find(x => x.starts_at === input.starts_at);
        return { ok: false, error: 'confirm_first', when_en: o && o.when_en, when_es: o && o.when_es };
      }
      const payload = { action: 'book', property, starts_at: String(input.starts_at || ''), name: String(input.first_name || ''), phone, language: lang,
        bedrooms: Number(input.bedrooms) || 0, move_in: String(input.move_in || '').slice(0, 60) };
      if (leoTourCallerRaisedPets_(session) && String(input.pets || '').trim()) { payload.pets_raised = true; payload.pets = String(input.pets).slice(0, 80); }
      const res = await leoTourApi_(payload);
      if (res.ok) { st.booked = { tour_ref: res.tour_ref, starts_at: res.starts_at || payload.starts_at, when_en: res.when_en, when_es: res.when_es }; st.okThisTurn.push('book'); st.found = [st.booked]; }
      return res;
    }
    if (name === 'tour_find_booking') {
      if (!phone) return { ok: false, error: 'not_verified' };
      const res = await leoTourApi_({ action: 'find', property, phone, name: String(input.first_name || '') });
      if (res.ok) st.found = res.tours || [];
      return res;
    }
    if (name === 'tour_reschedule') {
      if (!phone) return { ok: false, error: 'not_verified' };
      if (input.caller_confirmed !== true || !leoTourConfirmed_(session, input.new_starts_at)) {
        const o = (st.offered || []).find(x => x.starts_at === input.new_starts_at);
        return { ok: false, error: 'confirm_first', when_en: o && o.when_en, when_es: o && o.when_es };
      }
      const res = await leoTourApi_({ action: 'reschedule', tour_ref: Number(input.tour_ref) || 0, phone, name: String(input.first_name || ''), new_starts_at: String(input.new_starts_at || '') });
      if (res.ok) { st.booked = { tour_ref: res.tour_ref || Number(input.tour_ref) || 0, starts_at: res.starts_at || String(input.new_starts_at || ''), when_en: res.when_en, when_es: res.when_es }; st.found = [st.booked]; st.okThisTurn.push('reschedule'); }
      return res;
    }
    if (name === 'tour_cancel') {
      if (!phone) return { ok: false, error: 'not_verified' };
      const t = (st.found || []).find(x => Number(x.tour_ref) === Number(input.tour_ref));
      if (!t) return { ok: false, error: 'not_verified' };
      if (input.caller_confirmed !== true || !leoTourConfirmed_(session, t.starts_at)) return { ok: false, error: 'confirm_first', when_en: t.when_en, when_es: t.when_es };
      const res = await leoTourApi_({ action: 'cancel', tour_ref: Number(input.tour_ref) || 0, phone, name: String(input.first_name || '') });
      if (res.ok) { st.cancelled = { when_en: res.when_en, when_es: res.when_es }; st.found = []; st.booked = null; st.okThisTurn.push('cancel'); }
      return res;
    }
    return { ok: false, error: 'unknown_tool' };
  } catch (e) {
    return { ok: false, error: 'unavailable' };
  }
}

// "You're booked" / "I moved it" / "it's cancelled" with no API success on this call is replaced with a safe line.
const LEO_TOUR_CLAIM_RE_ = {
  book: /\b(you'?re (all )?set for (your|a|the) tour|you'?re booked|i'?ve (booked|scheduled)|i (booked|scheduled) (you|your|a|the)|booked you|your tour (at [^.?!]{0,40} )?is (booked|confirmed|scheduled|set)|your tour( at [^.?!]{0,40})? is (on )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)|su recorrido( en [^.?!]{0,40})? es (el )?(lunes|martes|miercoles|jueves|viernes|sabado|domingo)|queda(ra)? (reservad|confirmad|agendad)|ya (esta|quedo) (reservad|agendad)|le (he )?(reserv|agend)[eé]|su recorrido (esta|quedo) (reservad|confirmad|agendad))/i,
  reschedule: /\b(i'?ve (moved|rescheduled)|i (moved|rescheduled)|your tour (is|has been) (moved|rescheduled)|(lo|la) (he )?cambi[eé]|su recorrido (ahora )?(es|queda) (el|para))/i,
  cancel: /\b(i'?ve cancel+ed|i cancel+ed|your tour (is|has been) cancel+ed|(is|has been|was|now) cancel+ed\b|(lo|la) (he )?cancel[eé]|su recorrido (esta|quedo|ha sido) cancelad|(esta|queda|quedo|fue|ha sido) cancelad[oa])/i
};
function leoTourGuardClaims_(text, session) {
  const st = (session && session.tourState) || {};
  const flat = leoTourFlat_(text);
  const okBook = !!st.booked || (st.found || []).length > 0 || (st.okThisTurn || []).indexOf('book') !== -1;
  const okRes = (st.okThisTurn || []).indexOf('reschedule') !== -1 || !!st.booked;
  const okCan = !!st.cancelled;
  const bad = (LEO_TOUR_CLAIM_RE_.book.test(flat) && !okBook) || (LEO_TOUR_CLAIM_RE_.reschedule.test(flat) && !okRes) || (LEO_TOUR_CLAIM_RE_.cancel.test(flat) && !okCan);
  if (!bad) return { text, replaced: false };
  const phone = (session && session.property && session.property.phone) || '';
  const safe = session && session.isSpanish
    ? 'Todavía no está guardado. Si gusta, le envío nuestro enlace para reservar por texto, o puede llamar a nuestra oficina al ' + phone + '.'
    : "That isn't saved yet. I can text you our tour link, or you can call our office at " + phone + '.';
  return { text: safe, replaced: true };
}

// One caller turn with tools. Returns the final text, or null when the turn was aborted (barge-in / new prompt).
async function runLeoTourTurn_(session, system, handle, onFiller) {
  const st = session.tourState || (session.tourState = { offered: [], found: [], booked: null, cancelled: null, okThisTurn: [] });
  st.okThisTurn = [];
  const msgs = session.conversation.slice(1).map(m => ({ role: m.role, content: m.content }));
  let fillerSent = false;
  for (let step = 0; step < LEO_TOUR_MAX_STEPS; step++) {
    const resp = await anthropic.messages.create({
      model: LEO_TOUR_MODEL, max_tokens: 300, system: leoTourSystemPrompt_(system, session), messages: msgs, tools: leoTourToolDefs_()
    });
    if (handle.aborted) return null;
    const blocks = (resp && resp.content) || [];
    const uses = blocks.filter(b => b && b.type === 'tool_use');
    const said = blocks.filter(b => b && b.type === 'text').map(b => b.text).join(' ').trim();
    if (!uses.length || resp.stop_reason !== 'tool_use') return said;
    if (!fillerSent && typeof onFiller === 'function') { fillerSent = true; onFiller(); }
    msgs.push({ role: 'assistant', content: blocks });
    const results = [];
    for (const u of uses) {
      const out = await leoTourExec_(session, u.name, u.input);
      if (handle.aborted) return null;
      results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out) });
    }
    msgs.push({ role: 'user', content: results });
  }
  const phone = (session.property && session.property.phone) || '';
  return session.isSpanish
    ? 'Disculpe, no pude completar eso. Puedo enviarle nuestro enlace para reservar por texto, o puede llamar a nuestra oficina al ' + phone + '.'
    : "Sorry, I couldn't finish that. I can text you our tour link, or you can call our office at " + phone + '.';
}

function leoTourFiller_(isSpanish) { return isSpanish ? 'Un momento, lo reviso.' : 'One moment, let me check.'; }
// --- END LEO TOUR TOOLS ---

function detectSmsIntent(text) {
  const lower = text.toLowerCase();
  // F-20261015-02. Accent-insensitive copy used for every test below. The model
  // does not reliably produce accents, so "enviandote" and "enviandote" must both
  // match. Stripping once beats doubling every pattern, and it cannot affect the
  // English alternatives, which are pure ASCII.
  const flat = lower.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  // POST-CONSENT ONLY. We must match the phrase the AI says AFTER the caller agrees,
  // never the offer phrase. The prompt instructs the AI to say "I am sending you the
  // [tour/application/portal] link right now" once consent is given. Matching on the
  // gerund "sending" with a following object ("you the", "it now", "now") avoids the
  // offer-line false positive ("I would love to SEND you the tour link..."), which is
  // why links were arriving before the caller said yes.
  //
  // SPANISH, added 2026-10-15 (F-20261015-02). Until then this regex was English
  // only, so every Spanish caller was told a text was coming and never got one -
  // 17 calls from 2026-07-08 onward, 8 of 9 checked had received nothing ever.
  //
  // The Spanish patterns are GERUND ONLY, for exactly the reason the English ones
  // are. The real offer lines say "te envio", "te envie" or "enviarte"; only the
  // send line says "estoy enviandote". Matching the offer would send links before
  // consent - the same bug this rule was written to stop.
  const isSendingNow = /\b(i am sending|i'?m sending|sending you the|sending it now|sending now|estoy enviando|estoy enviandote|estoy enviandole|enviandote el enlace|enviandole el enlace|enviando el enlace)\b/.test(flat);
  if (!isSendingNow) return null;
  // TOUR is checked FIRST so "I'm sending you the tour link and application link" maps to tour
  // Spanish type words taken from real transcripts: "enlace de la cita" and
  // "enlace de la visita" for a tour, "enlace de la aplicacion" for the
  // application, "enlace del portal" for the portal.
  if (/\b(tour|schedule|book|visit|come see|calendly|cita|visita|recorrido)\b/.test(flat)) return 'tour';
  // NOTE: bare "solicitud" is deliberately absent. It also means a service
  // request, and apply is tested before portal, so it would steal maintenance
  // sends and text a resident an application form.
  // "solicitud" is what the Spanish agent actually calls the application
  // ("el enlace de la solicitud"). It ALSO means a maintenance service request,
  // and apply is tested BEFORE portal, so it only counts as the application when
  // nothing in the line points at maintenance. Excluding it outright (as
  // D-20261015-02 did) meant the Spanish apply link could never send at all.
  if (/\b(application|apply|aplicacion|aplicar)\b/.test(flat) ||
      (/\bsolicitud(es)?\b/.test(flat) &&
       !/\b(mantenimiento|portal|service request|reparacion|reparaciones)\b/.test(flat))) return 'apply';
  if (/\b(portal|service request|maintenance|mantenimiento)\b/.test(flat)) return 'portal';
  return null;
}

// ============================================================
// PRE-LLM FACTUAL INTENT DETECTOR
//
// Some factual questions ("what are your hours?") must be answered
// deterministically. Haiku has been observed hallucinating prior
// hours strings (a prior schedule, closed on weekends) even when
// the system prompt explicitly forbids that paraphrase and pins
// the canonical string. Routing these questions through a fixed
// template eliminates the LLM lottery for high-stakes facts and
// produces a shorter, less repetitive response in the bargain.
//
// Only returns an intent if the question is unambiguous and is
// NOT scoped to a specific staff member (which the LLM still
// handles through STAFF-TO-EXTENSION MAPPING).
// ============================================================
function detectFactualIntent(text) {
  if (!text) return null;
  const t = text.toLowerCase().trim();

  // If the caller named a staff member, defer to the LLM so it can
  // give per-person extension + hours from the routing rule.
  if (mentionsStaffName(t)) {
    return null;
  }

  // English hours questions — keep the regex tight to avoid false positives.
  const isHoursEN =
    /\b(what (are )?(your|the) (office )?hours)\b/.test(t) ||
    /\bwhen (are you|do you|are the office|does the office) (open|opening|close|closing)\b/.test(t) ||
    /\bare you open (on |today|saturday|sunday|the weekend|weekends)\b/.test(t) ||
    /^\s*(office )?hours\??\s*$/.test(t) ||
    /\bwhat (time|day)s? .{0,30}(open|opening|close|closing)\b/.test(t);

  // Spanish hours questions.
  const isHoursES =
    /\b(cu[aá]l es (el|su) horario|qu[eé] horarios|a qu[eé] hora (abren|cierran|est[aá]n abiertos))\b/.test(t) ||
    /\b(est[aá]n abiertos? (los|el) (s[aá]bado|domingo|fin de semana))\b/.test(t);

  if (isHoursEN || isHoursES) return 'hours';
  return null;
}

// Build a concise, deterministic reply for a factual intent.
// Two sentences max: one fact, one short next step.
function buildFactualReply(intent, property, isSpanish) {
  if (intent === 'hours') {
    if (isSpanish) {
      const esHours = property.hours_es || property.hours;
      return formatHoursStatement_(esHours, 'es') + ' ¿Desea que le envíe el enlace para reservar un recorrido?';
    }
    return formatHoursStatement_(property.hours, 'en') + ' Would you like me to send you the tour link?';
  }
  return null;
}

// ============================================================
// SPANISH VOICE (pass 13, 2026-11-11)
// Until pass 12 the Spanish switch only sent {ttsLanguage, transcriptionLanguage: 'es-US'}, so Spanish was spoken
// by the English voice (Lrd8QHYUxHOQgV6Kbgy4) with an English accent. Twilio's current ConversationRelay docs say a
// language the session did not declare must be added WITH its settings in full (ttsProvider + voice, and
// transcriptionProvider + speechModel) in the same `language` message, or the switch is rejected with
// "TTS for 'es-US' is not configured" and the call stays on its current voice.
// https://www.twilio.com/docs/voice/conversationrelay/dynamic-configuration
// https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
// The English path (TwiML, voice, greeting) is untouched: the Spanish voice is only added at the moment the caller
// switches to Spanish.
// ============================================================
// >>> SWAP THE SPANISH VOICE HERE (one constant). Candidates (see pass13/CHANGES.md for sources):
//   22dcXdsgE2CBQsk9cnTY  Ximena  - Mexican Spanish, mature female, ElevenLabs default voice (Twilio support not yet verified)
//   nbcvT3C2tyOd2OsRAtUf  Maya    - Latin American/Mexican Spanish, conversational / customer service (Twilio support not yet verified)
//   uDhfdG2VwEjWZ4JYzggn  Amelia - Narrations - Twilio's documented default ElevenLabs voice for es-US (Twilio-verified)
const SPANISH_VOICE_ID = '22dcXdsgE2CBQsk9cnTY';
// Used only if Twilio rejects SPANISH_VOICE_ID during a call (Twilio's own documented es-US default voice).
const SPANISH_VOICE_FALLBACK_ID = 'uDhfdG2VwEjWZ4JYzggn';
// ElevenLabs model suffix for the voice string. '' = Twilio's default for non-en-US (Flash 2.5, same as today's voice).
// Twilio recommends 'v4' (voice string "<id>-v4"); try it on staging by ear before changing this.
const SPANISH_VOICE_MODEL = '';
const SPANISH_TTS_LANGUAGE = 'es-US';
const SPANISH_TTS_PROVIDER = 'ElevenLabs';
const SPANISH_STT_PROVIDER = 'Deepgram';
const SPANISH_STT_MODEL = 'nova-3-general';
// false (default): Spanish is added over the WebSocket at the switch, so the English TwiML stays byte-identical.
// true: also declare <Language code="es-US" .../> in the TwiML (Twilio's other documented way).
const SPANISH_DECLARE_IN_TWIML = false;
// A Twilio `error` message that arrives this soon after the switch, and that names the voice/language config,
// is treated as "the Spanish voice was rejected" and the next fallback is sent.
const SPANISH_VOICE_ERROR_WINDOW_MS = 15000;

function spanishVoiceString_(id) {
  return id + (SPANISH_VOICE_MODEL ? '-' + SPANISH_VOICE_MODEL : '');
}

// attempt 0: the Spanish voice; 1: Twilio's documented es-US default voice; 2: the pass 12 message (language only).
function buildSpanishLanguageMessage_(attempt) {
  if (attempt >= 2) {
    return { type: 'language', ttsLanguage: SPANISH_TTS_LANGUAGE, transcriptionLanguage: SPANISH_TTS_LANGUAGE };
  }
  return {
    type: 'language',
    ttsLanguage: SPANISH_TTS_LANGUAGE,
    transcriptionLanguage: SPANISH_TTS_LANGUAGE,
    ttsProvider: SPANISH_TTS_PROVIDER,
    voice: spanishVoiceString_(attempt === 1 ? SPANISH_VOICE_FALLBACK_ID : SPANISH_VOICE_ID),
    transcriptionProvider: SPANISH_STT_PROVIDER,
    speechModel: SPANISH_STT_MODEL
  };
}

// Given a Twilio `error` message, returns the next language message to send, or null (no change).
function nextSpanishVoiceFallback_(session, description, nowMs) {
  if (!session || typeof session.spanishVoiceAttempt !== 'number' || session.spanishVoiceAttempt >= 2) return null;
  if ((nowMs - session.spanishSwitchAt) > SPANISH_VOICE_ERROR_WINDOW_MS) return null;
  if (!/not configured|invalid provider|voice|combination|64106|64107/i.test(String(description || ''))) return null;
  session.spanishVoiceAttempt += 1;
  return buildSpanishLanguageMessage_(session.spanishVoiceAttempt);
}

function spanishLanguageElement_() {
  return `      <Language code="${SPANISH_TTS_LANGUAGE}" ttsProvider="${SPANISH_TTS_PROVIDER}" voice="${spanishVoiceString_(SPANISH_VOICE_ID)}" transcriptionProvider="${SPANISH_STT_PROVIDER}" speechModel="${SPANISH_STT_MODEL}" />\n`;
}

// D-20261125-07: the end of a model turn (repeat guard, polish, voice, SMS link), moved out of stream.on('finalMessage')
// unchanged so the tour-tools path ends its turns exactly the same way.
async function finishLeoTurn_(session, ws, fullResponse, text) {
  const guardedModel = applyLeoRepeatGuard_(session, fullResponse, Date.now());
  if (guardedModel.hangUp) {
    const ended = finishLoopGuardHangup_(session, guardedModel.step || 'C', guardedModel.reply, Date.now());
    ws.send(JSON.stringify({ type: 'text', token: speakableReply_(ended.spoken, session.isSpanish), last: true }));
    await maybePostAndHangUpFromGuard_(session, ws, ended);
    return;
  }
  fullResponse = maybePrependSoftCap_(session, guardedModel.reply, Date.now());
  const isFirstAssistantTurn = !session.conversation.some(m => m.role === 'assistant');
  const spoken = commitAssistantReply(session, fullResponse, {
    property: session.property,
    isFirstAssistantTurn,
    alreadyIntroduced: true,
    callerAskedWhoYouAre: callerAskedWhoYouAre(session.conversation),
    isSpanish: session.isSpanish
  });
  fullResponse = spoken;
  const toVoice = speakableReply_(spoken, session.isSpanish);
  ws.send(JSON.stringify({ type: 'text', token: toVoice, last: true }));
  console.log(`AI said: ${spoken}`);
  if (toVoice !== spoken) console.log(`AI voiced: ${toVoice}`);

  // D-20261201-02 C: the caller asked how to apply, so the application link goes out now (once per call).
  await maybeSendApplyNow_(session, text);

  // Detect and send SMS links (tour checked FIRST)
  const intent = detectSmsIntent(fullResponse);
  if (intent && !session.sent.includes(intent) && session.from) {
    // A2P 10DLC backstop: tour/apply links require an explicit affirmative
    // on the caller's triggering turn. Portal is resident-requested, not gated.
    // Consent counts if it is on THIS turn (original behaviour, kept)
    // or was latched earlier in the call against a texting offer.
    const consented = isConsentAffirmative(text) || session.smsConsent === true;
    if ((intent === 'tour' || intent === 'apply') && !consented) {
      console.warn(`SMS consent gate: withheld ${intent} link — no affirmative on caller turn and none latched: "${(text || '').slice(0, 60)}"`);
    } else {
      session.sent.push(intent);
      const { property, to, from } = session;
      if (intent === 'tour') {
        if (TOUR_LINK_EVERY_ON_) session.tourLinkTextedAt = Date.now();   // D-20261208-11: time for the lead notes
        await sendSms(from, to, `Here's the link to book your tour at ${property.name}:\n${tourLinkFor_(property, session.isSpanish)}\n\nWe look forward to seeing you! Reply STOP to unsubscribe.`);
      } else if (intent === 'apply') {
        await sendSms(from, to, APPLY_TEXT_NOW_ON_ ? applySmsBody_(property, !!session.isSpanish) : `Here's your application link for ${property.name}:\n${property.apply_link || APPLY_LINK}\n\nOnce submitted, our leasing team will follow up with you. Reply STOP to unsubscribe.`);   // D-20261201-02 C
      } else if (intent === 'portal') {
        await sendSms(from, to, `Here's your Tenant Web Access portal:\n${TENANT_PORTAL}\n\nFor maintenance emergencies call ${MAINTENANCE_EMERGENCY}. Reply STOP to unsubscribe.`);
      }
    }
  }
}

// The TwiML returned by POST /voice. With SPANISH_DECLARE_IN_TWIML=false this is byte-for-byte the pass 12 TwiML.
function buildRelayTwiml_(host, greeting) {
  const languageEl = SPANISH_DECLARE_IN_TWIML ? spanishLanguageElement_() : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <ConversationRelay
      url="wss://${host}/ws"
      welcomeGreeting="${speakMattgab_(greeting)}"
      voice="Lrd8QHYUxHOQgV6Kbgy4"
      ttsProvider="ElevenLabs"
      language="en-US"
      transcriptionLanguage="multi"
      dtmfDetection="true"
    >
${languageEl}    </ConversationRelay>
  </Connect>
</Response>`;
}

// --- BEGIN LEO AI HEALTH (D-20261127-02) ---
// Why: Nov 25 8:18 PM to Nov 27 7:41 AM AZ the Anthropic credit balance was empty.
// The process stayed up, GET / kept answering 200, and every call hung up after the
// first AI turn. Nothing watched the AI itself, so nobody noticed for ~35 hours.
// GET /health/ai makes a real 1-token Haiku call (cached, rate-floored so outside
// requests cannot run up cost) and reports ok / credit / auth / upstream / network.
// The leasing@ "Mattgab Health Monitor" Apps Script (leo-ai-check.gs) polls it every
// 5 minutes, confirms 2 failures, emails, caps repeats at 1 per hour, sends recovery.
// The key never leaves Railway. The body never contains the key or caller data.
// Kill switch: LEO_AI_HEALTH=off (route answers {status:'disabled'}, no API call).
const AI_HEALTH_MODEL_ = 'claude-haiku-4-5-20251001';
const AI_HEALTH_CACHE_MS_ = 240 * 1000;   // normal polls reuse a result younger than 4 min
const AI_HEALTH_FLOOR_MS_ = 30 * 1000;    // ?fresh=1 still never calls more than once per 30 s
const AI_HEALTH_TIMEOUT_MS_ = 15 * 1000;
const aiHealthState_ = { result: null, inFlight: null, lastCallFailureAt: null, lastCallFailureKind: null };

function aiHealthOn_() {
  return String((process.env.LEO_AI_HEALTH || 'on')).trim().toLowerCase() !== 'off';
}

// Map an SDK/HTTP error to a category. No message text is trusted for anything but
// the credit wording, which Anthropic returns as a 400 invalid_request_error.
function classifyAiError_(err) {
  const status = Number(err && (err.status || (err.response && err.response.status))) || 0;
  const msg = String((err && err.message) || '');
  if (/credit balance/i.test(msg)) return { kind: 'credit', http: status || 400 };
  if (status === 401 || status === 403) return { kind: 'auth', http: status };
  if (status === 429) return { kind: 'rate_limited', http: status };
  if (status >= 500) return { kind: 'upstream', http: status };
  if (status === 400) return { kind: 'bad_request', http: status };
  if (/timeout|timed out|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|fetch failed|Connection error/i.test(msg)) return { kind: 'network', http: status };
  return { kind: 'other', http: status };
}

// Short, safe detail for the health body and logs: never echo anything key-shaped.
function aiHealthSafeDetail_(err) {
  return String((err && err.message) || '').replace(/sk-ant-[A-Za-z0-9_\-]+/g, '[redacted]').replace(/\s+/g, ' ').slice(0, 160);
}

// ok/rate_limited mean the key and credits work (429 is throughput, not funding).
function aiHealthIsOk_(kind) { return kind === 'ok' || kind === 'rate_limited'; }

async function runAiHealthProbe_(client) {
  const started = Date.now();
  let timer;
  try {
    const call = client.messages.create({ model: AI_HEALTH_MODEL_, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }, { maxRetries: 0 });
    const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('AI health probe timed out')), AI_HEALTH_TIMEOUT_MS_); });
    await Promise.race([call, timeout]);
    return { ok: true, status: 'ok', http: 200, checked_at: new Date().toISOString(), ms: Date.now() - started };
  } catch (err) {
    const c = classifyAiError_(err);
    return { ok: aiHealthIsOk_(c.kind), status: c.kind, http: c.http, detail: aiHealthSafeDetail_(err), checked_at: new Date().toISOString(), ms: Date.now() - started };
  } finally { clearTimeout(timer); }
}

// One real call at most per window; concurrent requests share the in-flight probe.
async function getAiHealth_(client, opts = {}) {
  const now = Number(opts.now || Date.now());
  if (!aiHealthOn_()) return { ok: true, status: 'disabled', checked_at: new Date(now).toISOString() };
  const r = aiHealthState_.result;
  const age = r ? now - Date.parse(r.checked_at) : Infinity;
  const winMs = opts.fresh ? AI_HEALTH_FLOOR_MS_ : AI_HEALTH_CACHE_MS_;
  if (r && age < winMs) return Object.assign({}, r, { cached: true });
  if (!aiHealthState_.inFlight) {
    aiHealthState_.inFlight = runAiHealthProbe_(client)
      .then(res => { aiHealthState_.result = res; return res; })
      .finally(() => { aiHealthState_.inFlight = null; });
  }
  return Object.assign({}, await aiHealthState_.inFlight, { cached: false });
}

// Called from the live-call Claude error paths. It does not alert by itself (one
// transient error must not page anyone); it drops the cache so the next poll makes
// a fresh real call, and records the failure so the poll can show it.
function noteAiCallFailure_(err) {
  try {
    const c = classifyAiError_(err);
    aiHealthState_.lastCallFailureAt = new Date().toISOString();
    aiHealthState_.lastCallFailureKind = c.kind;
    if (!aiHealthIsOk_(c.kind)) aiHealthState_.result = null;
    console.error('AI health: live call AI failure kind=' + c.kind + ' http=' + (c.http || 0));
  } catch (_) { /* never let monitoring break a call */ }
}

function aiHealthBody_(res) {
  return Object.assign({ service: 'leo-ai', model: AI_HEALTH_MODEL_ }, res, {
    last_call_failure_at: aiHealthState_.lastCallFailureAt,
    last_call_failure_kind: aiHealthState_.lastCallFailureKind,
  });
}
// --- END LEO AI HEALTH ---

// ============================================================
// FASTIFY SERVER
// ============================================================
const fastify = Fastify({ logger: true });
fastify.register(fastifyWs);
fastify.register(fastifyFormBody);

// Health check
fastify.get('/', async (request, reply) => {
  return { status: 'Mattgab Voice AI running' };
});

// D-20261127-02: AI health (real 1-token call, cached). 200 when the AI works, 503 when not.
fastify.get('/health/ai', async (request, reply) => {
  const fresh = String((request.query && request.query.fresh) || '') === '1';
  const res = await getAiHealth_(anthropic, { fresh });
  reply.code(res.ok ? 200 : 503).header('Cache-Control', 'no-store');
  return aiHealthBody_(res);
});

// TwiML endpoint — called when phone rings
// D-20261218-03 (STAGED): collections callback forwarding. Off unless both env vars are set; any problem falls open to Leo.
const collectionsCallback_ = require('./collections-callback.js');

fastify.post('/voice', async (request, reply) => {
  const to = request.body?.To || '';
  const from = request.body?.From || '';
  try {
    const fwd = await collectionsCallback_.checkCollectionsCallback_(from);
    if (fwd) {
      const doneUrl = 'https://' + collectionsCallback_.publicHost_(request) + '/collections-forward-done';
      return reply.type('text/xml').send(collectionsCallback_.buildForwardTwiml_(fwd, doneUrl));
    }
  } catch (e) { /* fail open to Leo */ }
  const property = PROPERTIES[to];
  const greeting = property ? property.greeting_en : 'Thank you for calling Matt Gab Management. How can I help you today?';

  // WS URL uses the same host as the inbound request so staging and production
  // each connect to their own WebSocket. Avoids cross-environment leakage when
  // testing on a staging URL.
  const host = request.headers.host || 'mattgab-voice-production.up.railway.app';

  reply.type('text/xml').send(buildRelayTwiml_(host, greeting));
});

// D-20261218-03 (STAGED): result of a forwarded collections callback.
fastify.post('/collections-forward-done', async (request, reply) => {
  const to = request.body?.To || request.body?.Called || '';
  const property = PROPERTIES[to];
  const greeting = property ? property.greeting_en : 'Thank you for calling Matt Gab Management. How can I help you today?';
  const host = request.headers.host || 'mattgab-voice-production.up.railway.app';
  const status = (request.body && request.body.DialCallStatus) || '';
  reply.type('text/xml').send(collectionsCallback_.buildForwardDoneTwiml_(status, buildRelayTwiml_(host, greeting)));
});

// WebSocket endpoint — handles the live conversation
fastify.register(async function(fastify) {
  fastify.get('/ws', { websocket: true }, (ws, req) => {

    const keepAlive = setInterval(() => {
      if (ws.readyState === ws.OPEN) ws.ping();
    }, 10000);
    ws.on('pong', () => {});

    ws.on('message', async (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }

      switch (msg.type) {

        case 'setup': {
          const callSid = msg.callSid;
          const to = msg.to || '';
          const from = msg.from || '';
          const baseProperty = PROPERTIES[to] || PROPERTIES[Object.keys(PROPERTIES)[0]];

          // Pull live marketing content (prices / hours / units summary) once
          // per call, falling back to the baked-in baseline if the store is
          // unreachable or invalid. The effective `property` carries the
          // content-driven hours + units so every downstream reference
          // (hours intercept, escalation prompt, pricing) stays in sync.
          const content = await loadContent();
          const cp = content.properties[baseProperty.key] || DEFAULT_CONTENT.properties[baseProperty.key];
          const usingStoreFallback = isUsingFallbackContent(content);
          const property = {
            ...baseProperty,
            hours: hoursFor(baseProperty, 'en', { store: cp.hours_en, usingFallback: usingStoreFallback }),
            hours_es: hoursFor(baseProperty, 'es', { store: cp.hours_es, usingFallback: usingStoreFallback }),
            units: renderUnitsBlock(baseProperty.key, content)
          };

          sessions.set(callSid, {
            callSid, to, from, property,
            isSpanish: false,
            languageSwitched: false,
            sent: [],
            // Set once the caller says an explicit yes to an offer to text them.
            // See the gate below: consent survives the agent asking their name.
            smsConsent: false,
            activeStream: null,
            pendingBufferedTurn: '',
            conversation: [
              { role: 'system', content: buildSystemPrompt(property, content) }
            ]
          });
          ws.callSid = callSid;
          console.log(`Call started: ${callSid} To:${to} From:${from} Property:${property.short}`);
          noteLeoCallStart_(sessions.get(callSid), Date.now());   // D-20261208-12 (no-op unless LEO_PERSON_ASK_URGENT=true)
          // Pass 17: silence watchdog, max call length, Twilio timeLimit backstop.
          if (CALL_LIMITS_ENABLED) {
            initCallLimits_(sessions.get(callSid), Date.now());
            instrumentRelaySocket_(ws, () => sessions.get(ws.callSid));
            if (!ws._stopCallWatchdog) ws._stopCallWatchdog = startCallWatchdog_(ws, () => sessions.get(ws.callSid));
            applyTwilioTimeLimit_(callSid);
          }
          break;
        }

        case 'prompt': {
          const session = sessions.get(ws.callSid);
          if (!session) break;
          // Pass 17: once a forced hang-up has started, do not start a new reply.
          if (session.callLimits && session.callLimits.ending) { console.log(`Caller said (ignored, call ending): ${msg.voicePrompt || ''}`); break; }
          noteCallActivity_(session, Date.now());   // pass 17: caller spoke
          // If a previous turn is still generating, abort it and drop any
          // unspoken buffered text so a mid-generation "hello?" cannot
          // start a second stream on the same session.
          abortActiveGeneration(session);
          const text = msg.voicePrompt || '';
          console.log(`Caller said: ${text}`);

          // Tightened Spanish detection — only trigger on clear Spanish intent
          // Requires either "hola" (a greeting) OR two or more Spanish content words
          const spanishCore = ['hola','buscando','apartamento','renta','rentar','gracias','español','espanol','por favor','necesito','quiero','quisiera','cuanto','precio','disponible','mantenimiento','ayuda','ayudar','buenos dias','buenas tardes','llamando','habla','cuando','donde','tengo','puedo','busco','llamo'];
          const lowerText = text.toLowerCase();
          const wordMatches = spanishCore.filter(w => new RegExp('\\b'+w.replace(/ /g,'\\s')+'\\b').test(lowerText));
          const saidHola   = /\bhola\b/.test(lowerText);
          const isSpanishInput = saidHola || wordMatches.length >= 2;

          if (isSpanishInput && !session.isSpanish) {
            session.isSpanish = true;
            session.languageSwitched = true;
            console.log(`Spanish detected — switching (matched: ${wordMatches.join(',')})`);
            // Pass 13: switch with the native Spanish voice (full settings, see SPANISH VOICE above).
            session.spanishVoiceAttempt = 0;
            session.spanishSwitchAt = Date.now();
            ws.send(JSON.stringify(buildSpanishLanguageMessage_(0)));
            console.log(`Spanish voice requested: ${spanishVoiceString_(SPANISH_VOICE_ID)} (${SPANISH_TTS_LANGUAGE})`);
          }

          // CONSENT LATCH (2026-10-15). If this caller turn is an explicit yes
          // AND the assistant line it answers offered to text them, remember it
          // for the rest of the call. Without this, the agent asking "and your
          // name?" between the yes and the send silently voided the consent and
          // no link was ever sent - which is what happened on every Spanish call
          // that reached the name question.
          if (!session.smsConsent && isConsentAffirmative(text)) {
            const answering = [...session.conversation].reverse()
              .find(m => m.role === 'assistant');
            if (answering && offersToText(answering.content)) {
              session.smsConsent = true;
              console.log('SMS consent latched for this call (caller said yes to a texting offer)');
            }
          }

          session.replyCommitted = false;
          session.conversation.push({ role: 'user', content: text });

          // D-20261127-01 (a): the AI already failed on this call. Stay in the
          // scripted fallback (name, callback read-back, reason). No AI call.
          if (session.aiFallback) {
            await runAiFallbackOnSocket_(session, ws, { text: text });
            break;
          }

          // D-20261127-01 (b): after hours, a lockout or no-keys call is an
          // emergency. Give maintenance ext 3 once, before any other script.
          const lockoutHit = afterHoursLockoutIntercept_(session, text);
          if (lockoutHit) {
            console.log('after_hours_lockout intercepted');
            ws.send(JSON.stringify({ type: 'text', token: speakableReply_(lockoutHit.spoken, session.isSpanish), last: true }));
            break;
          }

          // PRE-LLM INTERCEPT: v38 callback read-back first (2-attempt cap),
          // then the v39 loop guard (keywords, stall ladder, time caps).
          const intercepted = interceptAfterUserTurn_(session, {});
          if (intercepted) {
            if (session.isSpanish && !session.languageSwitched) {
              session.languageSwitched = true;
              session.spanishVoiceAttempt = 0;
              session.spanishSwitchAt = Date.now();
              ws.send(JSON.stringify(buildSpanishLanguageMessage_(0)));
            }
            if (intercepted.spoken) {
              console.log((intercepted.intercepted || 'guard') + ' intercepted');
              ws.send(JSON.stringify({ type: 'text', token: speakableReply_(intercepted.spoken, session.isSpanish), last: true }));
            }
            if (intercepted.sendTourLink) await sendTourLinkFromIntercept_(session);   // D-20261208-11 (only set when LEO_TOUR_LINK_EVERY_CALL=true)
            if (intercepted.hungUp) {
              await maybePostAndHangUpFromGuard_(session, ws, intercepted);
            }
            break;
          }

          // PRE-LLM INTERCEPT for hard-to-LLM factual questions (hours).
          // Skip the Claude round-trip and answer with the canonical string.
          // Haiku has been observed hallucinating prior-version hours strings
          // (a prior schedule, closed on weekends) despite explicit prompt rules
          // forbidding it. This guarantees correctness for high-stakes facts.
          const factualIntent = detectFactualIntent(text);
          if (factualIntent) {
            const factReply = buildFactualReply(factualIntent, session.property, session.isSpanish);
            if (factReply) {
              const spoken = neverEmptyReply(factReply, { isSpanish: session.isSpanish });
              console.log(`Factual intent intercepted: ${factualIntent} → ${spoken}`);
              ws.send(JSON.stringify({ type: 'text', token: speakableReply_(spoken, session.isSpanish), last: true }));
              session.conversation.push({ role: 'assistant', content: spoken });
              session.replyCommitted = true;
              break;
            }
          }

          // D-20261125-07: phone tour tools (Railway LEO_TOUR_TOOLS=1). Off = the stream path below, unchanged.
          if (leoTourToolsOn_()) {
            const systemForTurn = session.conversation[0].content + buildTurnSystemHints(session.conversation, { isSpanish: session.isSpanish, property: session.property, from: session.from });
            const handle = { aborted: false, abort() {
              if (this.aborted) return;
              this.aborted = true;
              if (session.activeStream !== handle) return;   // abortActiveGeneration already cleared it and handled barge-in
              session.activeStream = null;
              session.pendingBufferedTurn = '';
              handleBargeIn(session, '', { isSpanish: session.isSpanish });
            } };
            session.activeStream = handle;
            session.activeStreamStartedAt = Date.now();   // pass 17: reply timeout
            session.pendingBufferedTurn = '';
            try {
              if (simulateAiFailure_()) throw new Error('simulated AI failure (LEO_SIMULATE_AI_FAILURE, staging only)');
              const said = await runLeoTourTurn_(session, systemForTurn, handle, () => {
                if (!handle.aborted && session.activeStream === handle) ws.send(JSON.stringify({ type: 'text', token: speakableReply_(leoTourFiller_(session.isSpanish), session.isSpanish), last: true }));
              });
              if (said === null || handle.aborted || session.activeStream !== handle) break;
              session.activeStream = null;
              const guarded = leoTourGuardClaims_(said, session);
              if (guarded.replaced) console.warn('Tour claim guard: replaced a booking claim with no API success');
              await finishLeoTurn_(session, ws, guarded.text, text);
            } catch (err) {
              if (handle.aborted || session.activeStream !== handle) break;
              session.activeStream = null;
              session.pendingBufferedTurn = '';
              console.error('Claude tour-tools error:', err.message);
              noteAiCallFailure_(err); // D-20261127-02
              // D-20261127-01: scripted fallback (no hang-up). AI_FALLBACK_FLOW=false = old behaviour.
              handleAiFailure_(session, ws, 'stream_error');
            }
            break;
          }

          try {
            let fullResponse = '';
            let aborted = false;
            let systemForTurn = session.conversation[0].content + buildTurnSystemHints(session.conversation, { isSpanish: session.isSpanish, property: session.property, from: session.from });
            if (simulateAiFailure_()) throw new Error('simulated AI failure (LEO_SIMULATE_AI_FAILURE, staging only)');
            const stream = anthropic.messages.stream({
              model: 'claude-haiku-4-5-20251001',
              max_tokens: 200,
              system: systemForTurn,
              messages: session.conversation.slice(1),
            });
            session.activeStream = stream;
            session.activeStreamStartedAt = Date.now();   // pass 17: reply timeout
            session.pendingBufferedTurn = '';

            // Buffer the turn, then sanitize (greeting / hours / repeated sentences)
            // before sending to TTS. max_tokens is 200, so the delay is one short
            // reply. Incremental send would let a bad greeting reach the caller
            // before a sanitizer could take it back.
            stream.on('text', (token) => {
              fullResponse += token;
              if (session.activeStream === stream) session.pendingBufferedTurn = fullResponse;
            });

            stream.on('finalMessage', async () => {
              if (aborted) return;
              // A later prompt may have already aborted and replaced this stream.
              if (session.activeStream !== stream) return;
              session.activeStream = null;
              session.pendingBufferedTurn = '';
              await finishLeoTurn_(session, ws, fullResponse, text);
            });

            // Caller barge-in (ConversationRelay 'interrupt') calls stream.abort()
            // below. Record only what was actually spoken so history matches what
            // the caller heard, and skip SMS-intent detection for a cut-off turn —
            // consistent with "withhold rather than risk an unwanted send."
            stream.on('abort', () => {
              aborted = true;
              // If abortActiveGeneration already superseded or cleared this
              // stream, do not clear a newer stream or re-handle barge-in.
              if (session.activeStream !== stream) return;
              session.activeStream = null;
              session.pendingBufferedTurn = '';
              const outcome = handleBargeIn(session, fullResponse, { isSpanish: session.isSpanish });
              if (outcome === 'dropped') {
                console.log('AI cut off by interruption before any text was spoken');
              } else {
                const last = [...(session.conversation || [])].reverse().find(m => m.role === 'assistant');
                console.log(`AI cut off by interruption: ${(last && last.content) || fullResponse}`);
              }
            });

            // Without this handler, an unhandled 'error' event on an EventEmitter
            // crashes the whole Node process (this is what took staging down
            // earlier today on a malformed ANTHROPIC_KEY) — every active call
            // would drop, not just this one. Always keep a listener here.
            stream.on('error', (error) => {
              if (aborted) return;
              if (session.activeStream !== stream) return;
              session.activeStream = null;
              session.pendingBufferedTurn = '';
              console.error('Claude stream error:', error.message);
              noteAiCallFailure_(error); // D-20261127-02
              // D-20261127-01: the AI is gone for this turn - scripted fallback takes a message (no hang-up).
              // AI_FALLBACK_FLOW=false = pass 17 behaviour (apology with the office number, end the call).
              handleAiFailure_(session, ws, 'stream_error');
            });

          } catch (err) {
            console.error('Claude error:', err.message);
            noteAiCallFailure_(err); // D-20261127-02
            // D-20261127-01: scripted fallback (no hang-up). AI_FALLBACK_FLOW=false = old behaviour.
            handleAiFailure_(session, ws, 'stream_start_error');
          }
          break;
        }

        case 'error': {
          // Twilio reports a rejected config as {type:'error', description}. Log it (no secrets in it) and, if it
          // follows the Spanish voice switch, fall back one step: Twilio's default es-US voice, then the pass 12 message.
          console.error(`ConversationRelay error: ${msg.description}`);
          const fallbackMsg = nextSpanishVoiceFallback_(sessions.get(ws.callSid), msg.description, Date.now());
          if (fallbackMsg) {
            console.error(`Spanish voice rejected - falling back (attempt ${sessions.get(ws.callSid).spanishVoiceAttempt}): ${fallbackMsg.voice || 'language only'}`);
            ws.send(JSON.stringify(fallbackMsg));
          }
          break;
        }

        case 'interrupt': {
          const interruptedSession = sessions.get(ws.callSid);
          console.log('Caller interrupted');
          noteCallActivity_(interruptedSession, Date.now());   // pass 17
          if (interruptedSession && interruptedSession.activeStream) {
            interruptedSession.activeStream.abort();
          }
          break;
        }

        case 'dtmf': {
          // Pass 17: a keypress is caller activity for the silence watchdog (no other handling).
          noteCallActivity_(sessions.get(ws.callSid), Date.now());
          // D-20261127-01: keypad callback number while in the AI fallback.
          const dtmfSession = sessions.get(ws.callSid);
          if (dtmfSession && dtmfSession.aiFallback && !dtmfSession.aiFallback.done && msg.digit != null) {
            await runAiFallbackOnSocket_(dtmfSession, ws, { digit: String(msg.digit) });
          }
          break;
        }

        case 'end': {
          if (ws._stopCallWatchdog) { ws._stopCallWatchdog(); ws._stopCallWatchdog = null; }
          const session = sessions.get(ws.callSid);
          if (session) {
            const lines = session.conversation
              .filter(m => m.role !== 'system')
              .map(m => `${m.role === 'user' ? 'CALLER' : 'AI'}: ${m.content}`)
              .join('\n');

            const extractedName = extractCallerName(session);
            const callerName = extractedName || 'Unknown';
            const callDate = new Date().toLocaleString('en-US', { timeZone: 'America/Phoenix' });

            const transcript = `
MATTGAB MANAGEMENT — CALL TRANSCRIPT
======================================
Property: ${session.property?.name || 'Unknown'}
Caller: ${session.from || 'Unknown'} ${callerName !== 'Unknown' ? '(' + callerName + ')' : ''}
Date/Time: ${callDate}
======================================
${lines}
======================================
End of transcript
`.trim();

            console.log('\n========== CALL TRANSCRIPT ==========');
            console.log(transcript);
            console.log('=====================================\n');
            // !!! DO NOT REMOVE — see postLeadToDashboard above for context !!!
            await postLeadToDashboard(session);
          }
          sessions.delete(ws.callSid);
          break;
        }
      }
    });

    ws.on('close', () => {
      clearInterval(keepAlive);
      if (ws._stopCallWatchdog) { ws._stopCallWatchdog(); ws._stopCallWatchdog = null; }
      if (ws.callSid) {
        const session = sessions.get(ws.callSid);
        if (session && session.conversation.length > 1) {
          const lines = session.conversation
            .filter(m => m.role !== 'system')
            .map(m => `${m.role === 'user' ? 'CALLER' : 'AI'}: ${m.content}`)
            .join('\n');
          console.log('\n========== CALL TRANSCRIPT (connection closed) ==========');
          console.log(lines);
          console.log('==========================================================\n');
          // !!! DO NOT REMOVE — fires lead post if the stop event was missed !!!
          postLeadToDashboard(session).catch(e => console.error('Lead post error:', e.message));
        }
        sessions.delete(ws.callSid);
      }
    });
  });
});

// Start server only when this file is the process entry point.
// Tests load helpers from the source text and must not start a listener.
if (require.main === module) {
  fastify.listen({ port: PORT, host: '0.0.0.0' }, (err) => {
    if (err) { console.error(err); process.exit(1); }
    console.log(`Mattgab Voice AI server running on port ${PORT}`);
  });
}
