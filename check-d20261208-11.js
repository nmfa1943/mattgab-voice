// D-20261208-11 (STAGED, not deployed): tour link by text on every leasing call. After leasing interest (price, availability,
// a tour ask) Leo offers once to text the tour booking link; a leasing call about to close without it gets the offer instead
// of the close; a yes gets "Great, I am sending you the tour link right now." plus the first name ask, and the same tour text
// the live code sends goes out; the lead notes record the time and link. Marketing plan Dec 9-15 top priority; Leo call review
// Dec 8 (leads 200129, 200133, 200162, 200165, 200194). Off unless LEO_TOUR_LINK_EVERY_CALL is exactly true. Loads the real
// server.js with stubbed Fastify, Anthropic and Twilio (texts are recorded in memory, never sent). Fictional callers only.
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
const X = 'tourLinkEveryHint_, ensureTourLinkBeforeClose_, tourLinkYesIntercept_, sendTourLinkFromIntercept_, tourLinkLeadNote_, tourLinkState_, tourLinkLeasingCall_, detectSmsIntent, offersToText, isConsentAffirmative';
const ON = Object.assign({}, LIVE, { LEO_TOUR_LINK_EVERY_CALL: 'true' });
const on = quiet(() => loadHelpers(ON, null, X));
const off = quiet(() => loadHelpers(Object.assign({}, LIVE), null, X));
const base = baseSrc ? quiet(() => loadHelpers(Object.assign({}, LIVE), baseSrc)) : null;
const OFFER = 'Would you like me to text you the tour booking link so you can pick a time?';
const T = phx(2026, 12, 10, 14, 5);
const hint = (api, conv, es) => api.buildTurnSystemHints([{ role: 'system', content: 'x' }].concat(conv), { property: prop(api, 'nmfa'), isSpanish: !!es, from: '+16025550123' });
const P1 = [U('How much is a 1 bedroom?'), A('Our one bedroom is one thousand, three hundred dollars a month on a twelve-month lease, and it is available now. When are you looking to move in?'), U('Next month.')];

test('the yes line and the offer line work with the live sender: detectSmsIntent says "tour" and the offer latches consent', () => {
  assert.equal(on.detectSmsIntent('Great, I am sending you the tour link right now.'), 'tour');
  assert.equal(on.detectSmsIntent('Perfecto, estoy enviándole el enlace del recorrido ahora mismo.'), 'tour');
  assert.ok(on.offersToText(OFFER));
  assert.ok(on.offersToText('¿Quiere que le envíe por mensaje de texto el enlace para reservar su recorrido?'));
  assert.equal(on.detectSmsIntent(OFFER), null, 'the offer itself never sends');
});
test('hint after leasing interest (English and Spanish, lead 200129), only with the switch on', () => {
  assert.match(hint(on, P1), /D-20261208-11\): this caller is interested in leasing\. .*"Would you like me to text you the tour booking link so you can pick a time\?"/);
  assert.match(hint(on, P1), /say exactly "Great, I am sending you the tour link right now\."/);
  const es = [U('Quería saber si está una renta disponible.'), A('Claro. Tenemos disponibilidad en una, dos y tres recámaras. ¿Qué tamaño busca?'), U('¿Y cuánto está la renta de una recámara?')];
  assert.match(hint(on, es, true), /"¿Quiere que le envíe por mensaje de texto el enlace para reservar su recorrido\?"/);
  assert.doesNotMatch(hint(off, P1), /D-20261208-11/);
  if (base) assert.equal(hint(off, P1), hint(base, P1));
});
test('no hint and no offer for residents, maintenance, applicants already past the tour, or once the link is sent, declined or a tour booked', () => {
  const none = [
    [U('This is apartment B05.'), A('How can I help?'), U('Letting them know we will be paying the other portion of the rent before Friday.')],   // 200131
    [U('I need a screen cover for my front window.'), A('Our maintenance line is extension three.'), U('And a filter for my AC unit.')],          // 200169
    [U('I already moved in. How much is a parking spot?')],
    [U('Yes I\'m scheduled to move in on the first.')],                                                                                            // 200134
    [U('I have submitted my application.')],                                                                                                       // 200154
    P1.concat([A(OFFER), U('No thanks.')]),
    P1.concat([A('Great, I am sending you the tour link right now.'), U('Ok.')]),
    P1.concat([A("You're all set for Thursday at two P M."), U('Thanks.')]),
  ];
  for (const c of none) assert.doesNotMatch(hint(on, c), /D-20261208-11/, JSON.stringify(c[c.length - 1]));
});
test('lead 200133 shape: a leasing reply that closes without the link becomes the offer, once; anything else is untouched', () => {
  const close = 'Thank you for calling North Mountain Foothills. Is there anything else I can help you with?';
  const s = sess(on, 'nmfa', T, P1.slice());
  assert.equal(quiet(() => on.commitAssistantReply(s, close, { property: s.property })), 'Thank you for calling North Mountain Foothills. Before you go, would you like me to text you the tour booking link so you can pick a time?'.replace('Thank you for calling North Mountain Foothills. ', ''));
  s.conversation.push(U('Hmm.'));
  assert.doesNotMatch(quiet(() => on.commitAssistantReply(s, close, { property: s.property })), /tour booking link/);
  // switch off: same as live
  const s0 = sess(off, 'nmfa', T, P1.slice());
  const out0 = quiet(() => off.commitAssistantReply(s0, close, { property: s0.property }));
  if (base) { const sb = sess(base, 'nmfa', T, P1.slice()); assert.equal(out0, quiet(() => base.commitAssistantReply(sb, close, { property: sb.property }))); }
  assert.doesNotMatch(out0, /tour booking link/);
  // a reply that already offers, or a non-close, is untouched
  for (const r of ['Sure. Would you like me to text you our tour link?', 'Our two bedroom is one thousand, five hundred dollars a month.']) {
    const s2 = sess(on, 'nmfa', T, P1.slice());
    assert.equal(on.ensureTourLinkBeforeClose_(r, s2, {}), r);
  }
});
test('a yes to the offer is answered before the model, the tour text goes out once, the lead notes record it', async () => {
  const api = quiet(() => loadHelpers(ON, null, X));
  const s = sess(api, 'nmfa', T, P1.concat([A('Before you go, ' + OFFER.replace(/^Would/, 'would')), U('Yes, please.')]), { from: '+16025550123', to: '+15206006936' });
  const r = quiet(() => api.interceptAfterUserTurn_(s, { nowMs: T }));
  assert.equal(r.intercepted, 'tour_link_yes');
  assert.equal(r.spoken, "Great, I am sending you the tour link right now. And what's your first name?");
  assert.equal(r.sendTourLink, true);
  assert.equal(s.smsConsent, true);
  assert.equal(await quietAsync(() => api.sendTourLinkFromIntercept_(s)), true);
  assert.equal(await quietAsync(() => api.sendTourLinkFromIntercept_(s)), false, 'never twice');
  assert.equal(api.__sms.length, 1);
  assert.equal(api.__sms[0].to, '+16025550123');
  assert.equal(api.__sms[0].from, '+15206006936');
  assert.equal(api.__sms[0].body, "Here's the link to book your tour at " + prop(api, 'nmfa').name + ":\nhttps://mattgabmanagement.com/tour.php?property=nmf&src=leo-phone\n\nWe look forward to seeing you! Reply STOP to unsubscribe.");
  s.tourLinkTextedAt = T;
  assert.equal(api.tourLinkLeadNote_(s), 'TOUR LINK TEXTED (D-20261208-11) at 2:05 PM AZ: https://mattgabmanagement.com/tour.php?property=nmf&src=leo-phone\n');
  // a caller whose name Leo has: "anything else" instead of the name
  const s2 = sess(api, 'nmfa', T, [U('How much is a 2 bedroom? My name is Dana.'), A('Thanks, Dana. ' + OFFER), U('Yes.')], { loopGuard: undefined });
  s2.loopGuard = { slots: { name: 'Dana' } };
  assert.equal(quiet(() => api.interceptAfterUserTurn_(s2, { nowMs: T })).spoken, 'Great, I am sending you the tour link right now. Is there anything else I can help you with?');
});
test('no intercept for an unclear yes, a yes to something else, a no, or with the switch off; Spanish yes in Spanish', () => {
  for (const [lastA, said] of [[OFFER, 'Yes, or can you book it for me?'], ['When are you looking to move in?', 'Yes.'], [OFFER, 'No thanks.'], [OFFER, 'Not right now, maybe later.']]) {
    const s = sess(on, 'nmfa', T, P1.concat([A(lastA), U(said)]));
    const r = quiet(() => on.interceptAfterUserTurn_(s, { nowMs: T }));
    assert.ok(!r || r.intercepted !== 'tour_link_yes', said);
  }
  const s0 = sess(off, 'nmfa', T, P1.concat([A(OFFER), U('Yes, please.')]));
  const r0 = quiet(() => off.interceptAfterUserTurn_(s0, { nowMs: T }));
  assert.ok(!r0 || r0.intercepted !== 'tour_link_yes');
  const es = sess(on, 'nmfa', T, [U('¿Cuánto está la renta de una recámara?'), A('Mil trescientos dólares al mes. ¿Quiere que le envíe por mensaje de texto el enlace para reservar su recorrido?'), U('Sí, por favor.')], { isSpanish: true });
  assert.equal(quiet(() => on.interceptAfterUserTurn_(es, { nowMs: T })).spoken, 'Perfecto, estoy enviándole el enlace del recorrido ahora mismo. ¿Me puede dar su nombre?');
});
test('switch off: no texts from the intercept path and no lead note; the lead post equals live', async () => {
  const s = sess(off, 'nmfa', T, P1.slice(), { from: '+16025550123' });
  assert.equal(await quietAsync(() => off.sendTourLinkFromIntercept_(s)), false);
  assert.equal(off.__sms.length, 0);
  assert.equal(off.tourLinkLeadNote_(Object.assign(s, { tourLinkTextedAt: T })), '');
  const post = async (api) => { const bodies = []; globalThis.fetch = async (u, i) => { bodies.push(JSON.parse(i.body)); return { ok: true, json: async () => ({ success: true, id: 1 }) }; }; const ss = sess(api, 'nmfa', T, P1.concat([A(OFFER), U('No thanks.')]), { from: '+16025550123' }); await quietAsync(() => api.postLeadToDashboard(ss)); return bodies[0]; };
  if (base) assert.deepEqual(await post(off), await post(base));
  const n = await post(on);
  assert.match(n.summary, /^TOUR LINK OFFERED \(D-20261208-11\): caller said no to the text\.\n/);
});
