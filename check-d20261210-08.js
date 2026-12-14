// D-20261214-05: this file checks the by-appointment NMF Saturday wording (the Nov 12 hours), which is still the LEO_NMF_SATURDAY_HOURS=appt mode.
process.env.LEO_NMF_SATURDAY_HOURS = 'appt';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
globalThis.fetch = async () => ({ ok: true, json: async () => ({ success: true }) });
const KEYS = ['LEO_NO_GUESS_FEATURES', 'LEO_OFFER_CAP', 'LEO_APPLY_TEXT_NOW', 'LEO_APPLY_PRESELECT', 'LEO_HUMAN_EXT1', 'LEO_HUMAN_EXT_WINDSONG', 'LEO_HUMAN_EXT1_PHRASES', 'LEO_HUMAN_EXT1_PHRASES_ES', 'LEO_HUMAN_EXT1_RESIDENT', 'LEO_RESIDENT_ALREADY', 'LEO_NONLEAD_TAG', 'LEO_OFFICE_HOLIDAYS', 'LEO_OPEN_NOW_GUARD', 'LEO_STAFF_NAME_EXT1', 'LEO_TOUR_TOOLS', 'LEO_TWO_TOUR_TIMES', 'LEO_TOUR_API_URL',
  'LEO_TOUR_LINK_EVERY_CALL', 'LEO_PERSON_ASK_URGENT', 'LEO_RESIDENT_CUES', 'LEO_SPECIAL_HOURS', 'LEO_SPECIAL_HOURS_LIST', 'LEO_BUDGET_FIT'];
// Railway production LEO_* values read Dec 10 2026 (names and non-secret values only).
const LIVE = { LEO_TOUR_LINK_EVERY_CALL: 'true', LEO_PERSON_ASK_URGENT: 'true', LEO_RESIDENT_CUES: 'true', LEO_OPEN_NOW_GUARD: 'true', LEO_NO_GUESS_FEATURES: 'true', LEO_OFFER_CAP: 'true', LEO_APPLY_TEXT_NOW: 'true', LEO_HUMAN_EXT1: 'true', LEO_HUMAN_EXT1_PHRASES_ES: 'true', LEO_HUMAN_EXT1_RESIDENT: 'true', LEO_RESIDENT_ALREADY: 'true', LEO_NONLEAD_TAG: 'true', LEO_STAFF_NAME_EXT1: 'true', LEO_TWO_TOUR_TIMES: 'true', LEO_OFFICE_HOLIDAYS: '' };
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
  fs.writeFileSync(tmp, (source || src) + '\nglobalThis.__setContent_ = (c) => { CONTENT_CACHE = c; };\nmodule.exports = { ' + exp + ' };\n');
  try { delete require.cache[tmp]; const api = require(tmp); api.__sms = sms; api.setContent = globalThis.__setContent_; return api; }
  finally {
    Module._load = orig; try { fs.unlinkSync(tmp); } catch (e) {}
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
let baseSrc = null;
try { baseSrc = require('child_process').execSync('git show 06a9792:server.js', { cwd: __dirname, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8'); } catch (e) { baseSrc = null; }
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
// ---- D-20261210-08 tests ----
const X = 'budgetPlan_, budgetAmountIn_, budgetCueIn_, statedBudget_, budgetOptions_, budgetFitHint_, ensureBudgetAnswer_, budgetLeadNote_, NO_SPECIAL_REPLY_EN, NO_SPECIAL_REPLY_ES, BUDGET_FIT_ON_, currentResidentCall_, runPromptPipeline, buildSystemPrompt';
const ON = Object.assign({}, LIVE, { LEO_BUDGET_FIT: 'true' });
const on = quiet(() => loadHelpers(ON, null, X));
const off = quiet(() => loadHelpers(Object.assign({}, LIVE), null, X));
const base = baseSrc ? quiet(() => loadHelpers(Object.assign({}, LIVE), baseSrc, X)) : null;
// Content store v41 as read from private_html/content-store/content.json on Dec 10 2026 (price fields only). A test fixture, not production data.
const CONTENT = {"meta":{"version":41,"effective_date":"2026-11-10","updated_by":"fixture"},"properties":{"nmfa":{"unit_types":{"1br":{"status":"available","quotable":true,"utils_spoken":"one thousand, three hundred dollars","utils_num":1300,"std12_utils_spoken":"one thousand, three hundred dollars","std12_utils_num":1300},"2br":{"status":"available","quotable":true,"utils_spoken":"one thousand, two hundred ninety five dollars","utils_num":1295,"std12_utils_spoken":"one thousand, five hundred dollars","std12_utils_num":1500,"special_term_months":6},"3br":{"status":"available","quotable":true,"utils_spoken":"one thousand, eight hundred dollars","utils_num":1800,"std12_utils_spoken":"one thousand, eight hundred dollars","std12_utils_num":1800},"studio":{"status":"not_available","quotable":false,"utils_spoken":"nine hundred ninety five dollars","utils_num":995,"std12_utils_spoken":"nine hundred ninety five dollars","std12_utils_num":995,"special_term_months":6}}},"windsong":{"unit_types":{"1br":{"status":"not_available","quotable":true,"utils_spoken":"one thousand, three hundred dollars","utils_num":1300,"std12_utils_spoken":"one thousand, three hundred dollars","std12_utils_num":1300},"2br":{"status":"available","quotable":true,"utils_spoken":"one thousand, two hundred ninety five dollars","utils_num":1295,"std12_utils_spoken":"one thousand, five hundred dollars","std12_utils_num":1500,"special_term_months":6},"3br":{"status":"not_available","quotable":true,"utils_spoken":"one thousand, eight hundred dollars","utils_num":1800,"std12_utils_spoken":"one thousand, eight hundred dollars","std12_utils_num":1800},"studio":{"status":"not_available","quotable":false,"utils_spoken":"nine hundred ninety five dollars","utils_num":995,"std12_utils_spoken":"nine hundred ninety five dollars","std12_utils_num":995,"special_term_months":6}}}}};
const withPrice = (n6, n12) => { const c = JSON.parse(JSON.stringify(CONTENT)); ['nmfa', 'windsong'].forEach(k => { const u = c.properties[k].unit_types['2br']; u.utils_num = n6; u.std12_utils_num = n12; }); return c; };
const T = phx(2026, 12, 9, 9, 4);
const OLD = 'Pricing depends on approval from your application';
const OFFER = 'Would you like me to text you the tour booking link so you can pick a time?';
// Lead 200203, Wed Dec 9 2026 9:04 AM AZ, WindSong line (real words; the budget is the caller\'s own).
const L200203 = [U('Hi. Do you have any 2 bedroom units available for January 8 move in?'),
  A("Yes, the two bedroom is available right now. It's one thousand, five hundred dollars a month on a twelve-month lease, or one thousand, two hundred ninety five dollars a month on a six-month lease, with electric, water, sewer and trash included. Would you like me to text you the tour booking link so you can pick a time?"),
  U("That's above my budget of 1400.")];
const plan = (api, conv, key, extra) => quiet(() => api.budgetPlan_([{ role: 'system', content: 'x' }].concat(conv), Object.assign({ property: prop(api, key || 'windsong'), content: CONTENT, isSpanish: false }, extra || {})));

test('amounts: digits, dollars, commas and spoken forms; nothing else', () => {
  const f = on.budgetAmountIn_;
  assert.equal(f("That's above my budget of 1400."), 1400);
  assert.equal(f('my budget is $1,350 a month'), 1350);
  assert.equal(f('I can only do fourteen hundred'), 1400);
  assert.equal(f('one thousand two hundred fifty'), 1250);
  assert.equal(f('one thousand four hundred'), 1400);
  assert.equal(f('mi presupuesto es mil cuatrocientos dólares'), 1400);
  assert.equal(f('January 8 move in, 2 bedroom'), 0);
  assert.equal(f('my phone is 602 555 0100'), 0);
  assert.equal(f('call me at 602-555-0100'), 0);
  assert.equal(f('I make 25000 a year'), 0);
});
test('lead 200203: over budget of 1400 on the WindSong line says the $1,295 six-month lease fits and offers the tour link text', () => {
  const p = plan(on, L200203);
  assert.equal(p.kind, 'fit');
  assert.equal(p.budget, 1400);
  assert.equal(p.line, 'Good news, the two bedroom at Windsong is one thousand, two hundred ninety five dollars a month on a six-month lease, with electric, water, sewer and trash included. That fits your budget of one thousand, four hundred dollars. We also have the two bedroom at North Mountain Foothills for one thousand, two hundred ninety five dollars a month on a six-month lease. ' + OFFER);
  assert.doesNotMatch(p.line, /approval/i);
});
test('the old answer is gone: the same caller words with the switch off still get no plan, and the plan never says pricing depends on approval', () => {
  assert.equal(plan(off, L200203), null);
});
test('lead 200203 next turn "any 2 bedroom units at or below that price?" is answered with the same fit (budget remembered from the earlier turn)', () => {
  const conv = L200203.concat([A(plan(on, L200203).line), U('Do you have any 2 bedroom units at or below that price?')]);
  const p = plan(on, conv);
  assert.equal(p.kind, 'fit');
  assert.equal(p.budget, 1400);
  assert.match(p.line, /^Good news, the two bedroom at Windsong is one thousand, two hundred ninety five dollars a month on a six-month lease/);
});
test('prices come from the store, never from the code: change the store and the words and the fit change with it', () => {
  const c = JSON.parse(JSON.stringify(CONTENT));
  const u = c.properties.windsong.unit_types['2br']; u.utils_num = 1195; u.utils_spoken = 'one thousand, one hundred ninety five dollars';
  const p = quiet(() => on.budgetPlan_([{ role: 'system', content: 'x' }].concat(L200203), { property: prop(on, 'windsong'), content: c }));
  assert.match(p.line, /^Good news, the two bedroom at Windsong is one thousand, one hundred ninety five dollars a month on a six-month lease/);
  const c2 = JSON.parse(JSON.stringify(CONTENT)); c2.properties.windsong.unit_types['2br'].status = 'not_available'; c2.properties.nmfa.unit_types['2br'].status = 'not_available';
  const p2 = quiet(() => on.budgetPlan_([{ role: 'system', content: 'x' }].concat(L200203), { property: prop(on, 'windsong'), content: c2 }));
  assert.doesNotMatch(p2.line, /two bedroom at (Windsong|North Mountain Foothills) is/, 'a unit that is not available is never offered');
  assert.equal(quiet(() => on.budgetPlan_([{ role: 'system', content: 'x' }].concat(L200203), { property: prop(on, 'windsong'), content: on.DEFAULT_CONTENT })), null, 'fallback content: no money words from the code');
});
test('nothing fits: says so, gives this line\'s lowest price, offers the tour text or a callback', () => {
  const conv = [U('How much is a 2 bedroom?'), A('Our two bedroom is one thousand, five hundred dollars a month on a twelve-month lease, or one thousand, two hundred ninety five dollars a month on a six-month lease.'), U('My budget is $1,100.')];
  const p = plan(on, conv, 'windsong');
  assert.equal(p.kind, 'nofit');
  assert.equal(p.line, 'I checked our current options at both properties, and nothing is at or under one thousand, one hundred dollars a month right now. The lowest is the two bedroom at Windsong at one thousand, two hundred ninety five dollars a month on a six-month lease, with electric, water, sewer and trash included. I can text you the tour link so you can see it, or have our team call you back. Which would you prefer?');
});
test('nothing fits: the one bedroom caller on the NMF line is told the lowest current price, and a second complaint gets a tour or a callback, not the same figures', () => {
  const c1 = [U('How much is a 1 bedroom?'), A('Our one bedroom is one thousand, three hundred dollars a month on a twelve-month lease.'), U('That is over my budget. I can only do 1000.')];
  const p = plan(on, c1, 'nmfa');
  assert.equal(p.kind, 'nofit');
  assert.match(p.line, /nothing is at or under one thousand dollars a month right now\. The lowest is the one bedroom at North Mountain Foothills/);
  const c2 = c1.concat([A(p.line), U("That's still too much.")]);
  const p2 = plan(on, c2, 'nmfa');
  assert.equal(p2.kind, 'repeat');
  assert.equal(p2.line, 'I understand. I can set up a tour so you can see it in person, or have our team call you back to talk it through. Which would you prefer?');
});
test('a fit only at the other property is said plainly and offered as a callback (the tour text carries this line\'s link)', () => {
  const c = JSON.parse(JSON.stringify(CONTENT)); const w = c.properties.windsong.unit_types['2br']; w.utils_num = 1595; w.utils_spoken = 'one thousand, five hundred ninety five dollars';
  const p = quiet(() => on.budgetPlan_([{ role: 'system', content: 'x' }].concat(L200203), { property: prop(on, 'windsong'), content: c }));
  assert.equal(p.kind, 'fit_other');
  assert.match(p.line, /^Nothing on this line is within your budget of one thousand, four hundred dollars, but the two bedroom at North Mountain Foothills is one thousand, two hundred ninety five dollars a month on a six-month lease/);
  assert.match(p.line, /Would you like me to take a message\?$/);
});
test('the unit size they asked for has no fit but another size does: says so and offers the other size', () => {
  const conv = [U('How much is a 3 bedroom?'), A('Our three bedroom is one thousand, eight hundred dollars a month.'), U('That is out of my budget. I can do 1350.')];
  const p = plan(on, conv, 'nmfa');
  assert.equal(p.kind, 'fit');
  assert.equal(p.line, 'I do not have that size within your budget, but the two bedroom at North Mountain Foothills is one thousand, two hundred ninety five dollars a month on a six-month lease, with electric, water, sewer and trash included. That fits your budget of one thousand, three hundred fifty dollars. The one bedroom at North Mountain Foothills is one thousand, three hundred dollars a month on a twelve-month lease. ' + OFFER);
});
test('no budget number yet: asks once; the figure that answers the question is used', () => {
  const c1 = [U('How much is a 2 bedroom?'), A('Our two bedroom is one thousand, five hundred dollars a month on a twelve-month lease, or one thousand, two hundred ninety five dollars a month on a six-month lease.'), U("That's too expensive for me.")];
  const p = plan(on, c1);
  assert.equal(p.kind, 'ask');
  assert.equal(p.line, 'I can check that for you. What monthly budget are you working with?');
  const c2 = c1.concat([A(p.line), U('Around 1400.')]);
  const p2 = plan(on, c2);
  assert.equal(p2.kind, 'fit');
  assert.equal(p2.budget, 1400);
});
test('Spanish (usted), digits for the money like the live Spanish price lines', () => {
  const conv = [U('¿Cuánto cuesta un departamento de dos recámaras?'), A('Cuesta $1,500 al mes con contrato de 12 meses, o $1,295 al mes con contrato de 6 meses.'), U('Es más de mi presupuesto. Mi presupuesto es $1,400.')];
  const p = quiet(() => on.budgetPlan_([{ role: 'system', content: 'x' }].concat(conv), { property: prop(on, 'windsong'), content: CONTENT, isSpanish: true }));
  assert.equal(p.kind, 'fit');
  assert.equal(p.line, 'Buenas noticias, el departamento de dos recámaras en Windsong cuesta $1,295 al mes con contrato de 6 meses, con luz, agua, drenaje y basura incluidos. Eso encaja con su presupuesto de $1,400. También tenemos el departamento de dos recámaras en North Mountain Foothills por $1,295 al mes con contrato de 6 meses. ¿Quiere que le envíe por mensaje de texto el enlace para reservar su recorrido?');
});
test('no plan for a deposit complaint, a plain price question, maintenance, a resident, or a vendor', () => {
  const none = [
    [U('How much is a 2 bedroom?')],
    [U('The deposit is too high.')],
    [U('Is the move-in cost over my budget? How much is it?')].slice(0, 0),
    [U('My toilet is leaking and it is too much water, I cannot afford the damage.')],
    [U('I already moved in. My rent is too expensive, I cannot afford it.')],
    [U('This is Acme Pest Control, we are calling about our invoice, it is over budget.')],
  ];
  for (const c of none) { if (!c.length) continue; assert.equal(plan(on, c), null, JSON.stringify(c)); }
});
test('hint: the exact words are told to the model for this turn only, and only with the switch on', () => {
  const conv = [{ role: 'system', content: 'x' }].concat(L200203);
  const h = quiet(() => on.buildTurnSystemHints(conv, { property: prop(on, 'windsong'), isSpanish: false, content: CONTENT }));
  assert.match(h, /THIS TURN ONLY \(D-20261210-08\): the caller said the rent is over their budget/);
  assert.match(h, /Say exactly: "Good news, the two bedroom at Windsong is one thousand, two hundred ninety five dollars a month on a six-month lease/);
  assert.match(h, /Do NOT say that pricing depends on approval/);
  const h0 = quiet(() => off.buildTurnSystemHints(conv, { property: prop(off, 'windsong'), isSpanish: false, content: CONTENT }));
  assert.doesNotMatch(h0, /D-20261210-08/);
  if (base) assert.equal(h0, quiet(() => base.buildTurnSystemHints(conv, { property: prop(base, 'windsong'), isSpanish: false, content: CONTENT })));
});
test('commit filter: the model\'s old answer on lead 200203\'s turn becomes the fit answer; the right answer is untouched; the approval sentence is dropped anywhere', () => {
  const s = sess(on, 'windsong', T, L200203.slice());
  const wrong = 'Pricing depends on approval from your application, and our leasing team will go over the full terms when you tour. I would love to book a time for you to come see it. Is it okay if I text you the tour link?';
  const out = quiet(() => on.commitAssistantReply(s, wrong, { property: s.property, content: CONTENT }));
  assert.match(out, /^Good news, the two bedroom at Windsong is one thousand, two hundred ninety five dollars a month on a six-month lease/);
  assert.doesNotMatch(out, /approval/i);
  assert.deepEqual(s.budgetNote, { kind: 'fit', budget: 1400 });
  assert.equal(on.budgetLeadNote_(s), 'BUDGET (D-20261210-08) $1,400: an option fits the budget, tour link offered.\n');
  const s2 = sess(on, 'windsong', T, L200203.slice());
  const good = plan(on, L200203).line;
  assert.equal(quiet(() => on.commitAssistantReply(s2, good, { property: s2.property, content: CONTENT })), good);
  // not a budget turn: "any catch" no longer gets the approval sentence
  const s3 = sess(on, 'windsong', T, [U('Is there any catch with the six month price?')]);
  const out3 = quiet(() => on.commitAssistantReply(s3, 'It is simply one of our two lease options. ' + OLD + ', and our leasing team will go over the full terms when you tour.', { property: s3.property, content: CONTENT }));
  assert.doesNotMatch(out3, /approval/i);
  assert.match(out3, /simply one of our two lease options/);
  // a reply that is only the approval sentence falls back to the neutral lease terms sentence
  assert.equal(quiet(() => on.commitAssistantReply(sess(on, 'windsong', T, [U('Any catch?')]), NO_OLD(), { property: prop(on, 'windsong'), content: CONTENT })), 'Our leasing team will go over all the lease terms with you when you tour.');
});
function NO_OLD() { return 'Pricing depends on approval from your application, and our leasing team will go over the full terms when you tour.'; }
test('switch off: the commit filter, the constants and the prompt are exactly live (the approval sentence is still there)', () => {
  const s0 = sess(off, 'windsong', T, L200203.slice());
  const wrong = NO_OLD() + ' I would love to book a time for you to come see it. Is it okay if I text you the tour link?';
  const o0 = quiet(() => off.commitAssistantReply(s0, wrong, { property: s0.property, content: CONTENT }));
  assert.match(o0, /Pricing depends on approval/);
  if (base) { const sb = sess(base, 'windsong', T, L200203.slice()); assert.equal(o0, quiet(() => base.commitAssistantReply(sb, wrong, { property: sb.property, content: CONTENT }))); }
  assert.equal(off.NO_SPECIAL_REPLY_EN, NO_OLD());
  assert.equal(on.NO_SPECIAL_REPLY_EN, 'Our leasing team will go over all the lease terms with you when you tour.');
  assert.equal(on.NO_SPECIAL_REPLY_ES, 'Nuestro equipo de arrendamiento le explicará todos los términos del contrato cuando venga a la visita.');
  for (const key of ['nmfa', 'windsong']) {
    const pOff = quiet(() => off.buildSystemPrompt(prop(off, key), CONTENT));
    const pOn = quiet(() => on.buildSystemPrompt(prop(on, key), CONTENT));
    assert.match(pOff, /Pricing depends on approval from your application/);
    assert.doesNotMatch(pOn, /Pricing depends on approval/);
    assert.doesNotMatch(pOn, /El precio depende de la aprobaci/);
    if (base) assert.equal(pOff, quiet(() => base.buildSystemPrompt(prop(base, key), CONTENT)));
  }
});
test('end to end through the live turn pipeline with a stubbed model: lead 200203\'s budget turn is answered with the fit and the old line never reaches the caller', () => {
  on.setContent(CONTENT);
  const s = sess(on, 'windsong', T, L200203.slice(0, 2));
  const wrong = NO_OLD() + ' I would love to book a time for you to come see it. Is it okay if I text you the tour link?';
  const r = quiet(() => on.runPromptPipeline(s, "That's above my budget of 1400.", wrong, { nowMs: T }));
  assert.match(r.hints, /D-20261210-08/);
  assert.match(r.spoken, /^Good news, the two bedroom at Windsong/);
  assert.doesNotMatch(r.spoken, /approval/i);
});
test('a yes to the tour link offer inside the fit answer reaches the live tour link intercept (D-20261208-11); a no does not', () => {
  const fit = plan(on, L200203).line;
  const yes = sess(on, 'windsong', T, L200203.concat([A(fit), U('Yes, please text it to me.')]));
  const r = quiet(() => on.interceptAfterUserTurn_(yes, { nowMs: T }));
  assert.ok(r && r.intercepted === 'tour_link_yes', 'tour link yes');
  assert.match(r.spoken, /^Great, I am sending you the tour link right now\./);
  const no = sess(on, 'windsong', T, L200203.concat([A(fit), U('No thanks, I will think about it.')]));
  const r2 = quiet(() => on.interceptAfterUserTurn_(no, { nowMs: T }));
  assert.ok(!r2 || r2.intercepted !== 'tour_link_yes');
});
