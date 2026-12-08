// D-20261208-13 (STAGED, not deployed): resident cues. Paying rent, rent due, the rent portal, a parking pass or permit, a work
// order, "my unit" with a number, or "I already moved in" make the caller a current resident: no prospect questions, no tour,
// price or covered-parking pitch, Leo asks for first name, unit number and what they need, and priority words (towed, no heat,
// locked out) flag the lead. Leo call review Dec 8, rank 3 and 4 (leads 200093, 1039, 200199, 200136, 200173, 513, 200138,
// 200169, 200179). Off unless LEO_RESIDENT_CUES is exactly true. Loads the real server.js with stubbed Fastify, Anthropic and
// Twilio. No listen, no network, no calls, no texts. Fictional callers only.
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
const X = 'residentCue_, residentNoPitch_, residentCueHint_, residentPriorityCue_';
const off = quiet(() => loadHelpers(Object.assign({}, LIVE), null, X));
const on = quiet(() => loadHelpers(Object.assign({}, LIVE, { LEO_RESIDENT_CUES: 'true' }), null, X));
const base = baseSrc ? quiet(() => loadHelpers(Object.assign({}, LIVE), baseSrc)) : null;
const C = (...turns) => turns.map((t, i) => (i % 2 === 0 ? U(t) : A(t)));
const kind = (api, conv) => { const r = quiet(() => api.classifyNonLeadCall_(conv)); return r ? r.kind : null; };

test('resident cues (English and Spanish) make the caller a current resident only with the switch on', () => {
  const yes = ['Do I need a A parking pass.', "I need to pick up my parking slip pass before the 7th, which is Monday.", 'We can\'t pay rent the portal?', 'How do I pay rent?', 'Question about amount of rent due.',
    'My rent is late, can I still pay it?', 'I put in a work order last week.', 'My unit number is H18.', "I'm in unit 204 and my sink is fine, I have a question.", 'I already moved in.', 'The tenant portal says not available.',
    'Bueno, tengo un pago de la renta pendiente, ¿a qué hora lo puedo llevar?', 'Necesito un permiso de estacionamiento.', 'Ya me mudé, tengo una pregunta.', 'Mi apartamento es el 12.'];
  for (const t of yes) {
    assert.equal(kind(on, [U(t)]), 'resident', t);
    if (base) assert.equal(kind(off, [U(t)]), kind(base, [U(t)]), 'off == live: ' + t);
  }
  // Already a resident in live code (D-20261130-03 "my unit number"); every other cue above is new with the switch on.
  const alreadyLive = ['My unit number is H18.'];
  for (const t of yes.filter(x => !alreadyLive.includes(x))) assert.notEqual(kind(off, [U(t)]), 'resident', 'switch off: ' + t);
});
test('prospect wording is NOT a resident cue', () => {
  const no = ['How much is rent for a 2 bedroom?', 'What is the rent?', 'My apartment lease ends in January.', 'Is unit 204 available?', 'I can pay rent on time, I am looking for a 2 bedroom.',
    'Do I need a parking permit if I rent the 2 bedroom? I want to schedule a tour.', 'I pay $1,200 rent now and want something cheaper.', 'I used to live there and I want my deposit back.', '¿Cuánto es la renta de una recámara?', 'Busco un apartamento de dos recámaras, ¿hay estacionamiento?'];
  for (const t of no) assert.notEqual(kind(on, [U(t)]), 'resident', t);
});
test('lead 200093 (Sat Dec 5 4:07 PM): parking pass question gets no covered-parking or tour pitch', () => {
  const said = 'I don\'t want to guess on that, so I\'ll have our team confirm it for you. What I can tell you is that we have covered parking available in the community, and the office can go over the details and any costs when you tour. Are you interested in scheduling a tour to see the property?';
  const s = sess(on, 'nmfa', phx(2026, 12, 5, 16, 7), [U('Do I need a A parking pass.')]);
  const out = quiet(() => on.commitAssistantReply(s, said, { property: s.property }));
  assert.equal(out, "I don't want to guess on that, so I'll have our team confirm it for you. I'll pass that to Viola and the team. What's your first name?");
  const s0 = sess(off, 'nmfa', phx(2026, 12, 5, 16, 7), [U('Do I need a A parking pass.')]);
  assert.equal(quiet(() => off.commitAssistantReply(s0, said, { property: s0.property })), said);
  const h = on.buildTurnSystemHints([{ role: 'system', content: 'x' }, U('Do I need a A parking pass.')], { property: prop(on, 'nmfa') });
  assert.match(h, /CURRENT RESIDENT/);
  assert.match(h, /I don't have the parking pass details, so I'll have Viola confirm with you\./);
  assert.doesNotMatch(on.buildTurnSystemHints([{ role: 'system', content: 'x' }, U('Do I need a A parking pass.')], { property: prop(on, 'nmfa') }), /how did you hear about us\?"/);
});
test('lead 200173 (Tue Dec 1 4:49 PM): "How do I pay rent?" is a resident question, no tour pitch, the payment wording is a deferral (no invented policy)', () => {
  const said = 'You would set up payment with our leasing team when you move in — they handle all the payment details during the application and lease signing process. Are you interested in touring one of our units so our team can walk you through everything?';
  const s = sess(on, 'nmfa', phx(2026, 12, 1, 16, 49), [U('How do I pay rent?')]);
  const out = quiet(() => on.commitAssistantReply(s, said, { property: s.property }));
  assert.doesNotMatch(out, /tour/i);
  const h = on.buildTurnSystemHints([{ role: 'system', content: 'x' }, U('How do I pay rent?')], { property: prop(on, 'nmfa') });
  assert.match(h, /I don't have the payment details here, so I'll have Viola confirm how to pay\./);
});
test('a resident who already gave a name is asked the unit number, then the resident close; Spanish too', () => {
  const s = sess(on, 'nmfa', phx(2026, 12, 3, 10, 0), [U('Do I need a parking pass?'), A("I can help. Can I get your first name?"), U('Maria.')]);
  assert.match(quiet(() => on.commitAssistantReply(s, 'We have covered parking. Want to schedule a tour?', { property: s.property })), /What's your unit number\?$/);
  const s2 = sess(on, 'nmfa', phx(2026, 12, 3, 10, 0), [U('Necesito un permiso de estacionamiento.')], { isSpanish: true });
  assert.equal(quiet(() => on.commitAssistantReply(s2, 'Tenemos estacionamiento techado. ¿Le gustaría agendar un recorrido?', { property: s2.property, isSpanish: true })), 'Le paso esto a Viola y al equipo. ¿Me puede dar su nombre?');
});
test('the pitch trim never touches a prospect call, maintenance extension lines, or the switch-off path', () => {
  const said = 'Our two bedroom is one thousand, five hundred dollars a month on a twelve-month lease. Want me to text you the tour link?';
  const s = sess(on, 'nmfa', phx(2026, 12, 3, 10, 0), [U('How much is the 2 bedroom?')]);
  assert.equal(quiet(() => on.commitAssistantReply(s, said, { property: s.property })), quiet(() => off.commitAssistantReply(sess(off, 'nmfa', phx(2026, 12, 3, 10, 0), [U('How much is the 2 bedroom?')]), said, { property: prop(off, 'nmfa') })));
  assert.equal(on.residentNoPitch_('For maintenance, please call six oh two, nine nine seven, two nine two eight, extension three.', sess(on, 'nmfa', 0, [U('I already moved in and my heater is broken.')]), {}), 'For maintenance, please call six oh two, nine nine seven, two nine two eight, extension three.');
  assert.equal(off.residentNoPitch_('Want to schedule a tour?', sess(off, 'nmfa', 0, [U('How do I pay rent?')]), {}), 'Want to schedule a tour?');
});
test('lead 200199 (Sat Dec 5 2:02 PM): towing deadline flags the lead as a resident priority; switch off posts exactly as live', async () => {
  const conv = [U('My name is Samuel. I made an appointment for Saturday at 2PM. No one is at the office.'), A('I understand, Samuel. What would you like me to tell the team?'), U('I need to pick up my parking slip pass before the 7th, which is Monday.'), A('Got it. Is the number you are calling from the best one for a callback?'), U("So I don't get my car towed for the spot that I'm paying for."), A('Great. Is there anything else?'), U('No.')];
  const post = async (api) => { const bodies = []; globalThis.fetch = async (u, i) => { bodies.push(JSON.parse(i.body)); return { ok: true, json: async () => ({ success: true, id: 1 }) }; }; const s = sess(api, 'nmfa', phx(2026, 12, 5, 14, 2), conv); await quietAsync(() => api.postLeadToDashboard(s)); return bodies[0]; };
  const n = await post(on), o = await post(off);
  assert.equal(n.status, 'resident');
  assert.match(n.summary, /^RESIDENT PRIORITY \(D-20261208-13\): caller said "(towed|parking slip)?.*"\. Call back first\./);
  assert.match(n.ai_action, /PRIORITY: caller said towed\.$/);
  assert.ok(n.ai_action.length <= 240);
  if (base) { const b = await post(base); assert.deepEqual(o, b); }
  assert.equal(o.status, 'new');
});
