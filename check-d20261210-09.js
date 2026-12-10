const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
globalThis.fetch = async () => ({ ok: true, json: async () => ({ success: true }) });
const KEYS = ['LEO_NO_GUESS_FEATURES', 'LEO_OFFER_CAP', 'LEO_APPLY_TEXT_NOW', 'LEO_APPLY_PRESELECT', 'LEO_HUMAN_EXT1', 'LEO_HUMAN_EXT_WINDSONG', 'LEO_HUMAN_EXT1_PHRASES', 'LEO_HUMAN_EXT1_PHRASES_ES', 'LEO_HUMAN_EXT1_RESIDENT', 'LEO_RESIDENT_ALREADY', 'LEO_NONLEAD_TAG', 'LEO_OFFICE_HOLIDAYS', 'LEO_OPEN_NOW_GUARD', 'LEO_STAFF_NAME_EXT1', 'LEO_TOUR_TOOLS', 'LEO_TWO_TOUR_TIMES', 'LEO_TOUR_API_URL',
  'LEO_TOUR_LINK_EVERY_CALL', 'LEO_PERSON_ASK_URGENT', 'LEO_RESIDENT_CUES', 'LEO_SPECIAL_HOURS', 'LEO_SPECIAL_HOURS_LIST', 'LEO_NAME_CALLBACK_FIRST'];
// Railway production LEO_* values read Dec 10 2026 (names and non-secret values only).
const LIVE = { LEO_TOUR_LINK_EVERY_CALL: 'true', LEO_PERSON_ASK_URGENT: 'true', LEO_RESIDENT_CUES: 'true', LEO_OPEN_NOW_GUARD: 'true', LEO_NO_GUESS_FEATURES: 'true', LEO_OFFER_CAP: 'true', LEO_APPLY_TEXT_NOW: 'true', LEO_HUMAN_EXT1: 'true', LEO_HUMAN_EXT1_PHRASES_ES: 'true', LEO_HUMAN_EXT1_RESIDENT: 'true', LEO_RESIDENT_ALREADY: 'true', LEO_NONLEAD_TAG: 'true', LEO_STAFF_NAME_EXT1: 'true', LEO_TWO_TOUR_TIMES: 'true', LEO_OFFICE_HOLIDAYS: '' };
const EXPORTS = 'officeRequestIntent_, officeTurnHints_, buildTurnSystemHints, buildSystemPrompt, PROPERTIES, DEFAULT_CONTENT, runLoopGuardTurn_, loopGuardKeywordIntent_, officeStatusNow_, commitAssistantReply, interceptAfterUserTurn_, buildFactualReply, detectFactualIntent, postLeadToDashboard, finishLeoTurn_, classifyNonLeadCall_, currentResidentCall_, stallCloseLine_, ensureLoopGuardState_, runPromptPipeline, maybeScriptedCallbackReply_, nameGateName_, nameGateState_, nameGateLeadNote_, nameGateAskKind_, nameGateAskCounts_, NAME_CB_FIRST_ON_';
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
  const tmp = path.join(os.tmpdir(), 'mattgab-voice-d20261210-09-test-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.js');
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
// ---- D-20261210-09 tests: name and callback number first ----
const X = '';
const ON = Object.assign({}, LIVE, { LEO_NAME_CALLBACK_FIRST: 'true' });
const on = quiet(() => loadHelpers(ON, null, X));
const off = quiet(() => loadHelpers(Object.assign({}, LIVE), null, X));
const base = baseSrc ? quiet(() => loadHelpers(Object.assign({}, LIVE), baseSrc, X)) : null;
const T = phx(2026, 12, 9, 15, 47);       // Wed 3:47 PM AZ, office open
const TC = phx(2026, 12, 9, 19, 0);       // Wed 7:00 PM AZ, office closed
const NAME_Q = 'Before I give you the office number, can I get your first name?';
const CB_Q = "Is the number you're calling from the best one for a callback?";
// Plays the caller side of a call through the real intercept + commit chain with a stubbed model reply.
function play(api, key, nowMs, from, turns, more) {
  const s = sess(api, key, nowMs, [], Object.assign({ from }, more || {}));
  const out = [];
  for (const t of turns) {
    const u = Array.isArray(t) ? t[0] : t, model = Array.isArray(t) ? t[1] : 'Sure, how can I help?';
    const r = quiet(() => api.runPromptPipeline(s, u, model, { nowMs }));
    out.push({ caller: u, spoken: r.spoken, how: r.intercepted || 'model' });
  }
  return { s, out };
}
const last = (p) => p.out[p.out.length - 1];
const OFFICE_NUM = /two nine two eight/;

test('A caller who asks for a person while the office is open is asked for a first name before the number', () => {
  const p = play(on, 'nmfa', T, '+16025550100', [["I'm looking for Jeremiah Cox."], ['Operator.']]);
  assert.equal(last(p).how, 'name_callback_gate');
  assert.equal(last(p).spoken, 'Of course. ' + NAME_Q);
  assert.ok(!OFFICE_NUM.test(last(p).spoken));
});
test('Name, then the caller-ID yes, then the number (lead 200207 shape)', () => {
  const p = play(on, 'nmfa', T, '+16025550100', [['Operator.'], ['Mike'], ['Yes.']]);
  assert.equal(p.out[1].spoken, 'Thanks, Mike. ' + CB_Q);
  assert.ok(!OFFICE_NUM.test(p.out[1].spoken));
  const f = p.out[2].spoken;
  assert.match(f, /^Great, we'll call you back at the number you're calling from, ending in zero one zero zero\./);
  assert.match(f, /You can reach a person on our team at six oh two, nine nine seven, two nine two eight, extension one\./);
  assert.match(f, /What would you like me to tell them\?$/);
  assert.ok(['caller_id', 'confirmed'].includes(p.s.callbackReadback.status));
});
test('A different callback number goes through the read-back before the office line', () => {
  const p = play(on, 'nmfa', T, '+16025550100', [['Can I speak to a person?'], ['Lucy'], ['No it is a different number'], ['602 555 0177'], ['yes']]);
  assert.match(p.out[3].spoken, /six zero two\.\.\. five five five\.\.\. zero one seven seven\. Is that correct\?/);
  assert.ok(!OFFICE_NUM.test(p.out[3].spoken));
  assert.match(last(p).spoken, /number\. Right now the office is open|at that number during office hours\./);
  assert.match(last(p).spoken, OFFICE_NUM);
});
test('A restricted caller ID is asked for a number to call back (lead 200209 shape); "Or manager." is not taken as a name', () => {
  const p = play(on, 'nmfa', T, 'Restricted', [['The leasing person.'], ['Or manager.'], ['Dana'], ['Six zero two five five five zero one nine nine'], ['Yes']]);
  assert.equal(p.out[1].spoken, 'I just need a first name so the team knows who to ask for. Can I get your first name?');
  assert.equal(p.out[2].spoken, "Thanks, Dana. I don't see a number on this call. What's the best number for the team to call you back, starting with the area code?");
  assert.match(p.out[3].spoken, /Is that correct\?$/);
  assert.match(last(p).spoken, OFFICE_NUM);
  assert.equal(on.nameGateName_(p.s), 'Dana');
});
test('A caller who dodges is asked once more, then gets the office line after the callback question is also answered or dodged', () => {
  const p = play(on, 'nmfa', T, '+16025550100', [['I want to speak to Viola.'], ['Just give me the number.'], ['No. The number please.'], ['no'], ['no']]);
  assert.equal(p.out[1].spoken, 'I just need a first name so the team knows who to ask for. Can I get your first name?');
  assert.equal(p.out[2].spoken, CB_Q);
  // two asks for each item is the cap: nothing is asked a third time
  const asks = on.nameGateAskCounts_(p.s);
  assert.ok(asks.name <= 2 && asks.cb <= 2, JSON.stringify(asks));
  assert.match(last(p).spoken, OFFICE_NUM);
});
test('A named staff request keeps the staff name in the final line', () => {
  const p = play(on, 'nmfa', T, '+16025550100', [['Can I speak to Viola?'], ['Lucy'], ['yes']]);
  assert.match(last(p).spoken, /You can reach Viola at six oh two, nine nine seven, two nine two eight, extension one\./);
  assert.match(last(p).spoken, /What would you like me to tell Viola\?$/);
});
test('Spanish: same gate in Spanish', () => {
  const p = play(on, 'nmfa', T, '+16025550100', [['Quiero hablar con una persona.'], ['Carlos'], ['Sí']], { isSpanish: false });
  assert.equal(p.out[0].spoken, 'Claro. Antes de darle el número de la oficina, ¿me puede dar su nombre?');
  assert.equal(p.out[1].spoken, 'Gracias, Carlos. ¿Es este el mejor número para devolverle la llamada?');
  assert.match(last(p).spoken, /extensión uno/);
});
test('The model giving the office number on its own is held back until the name and callback are in', () => {
  const p = play(on, 'nmfa', T, '+16025550100', [['What is your phone number?', 'You can reach us at six oh two, nine nine seven, two nine two eight, extension one.']]);
  assert.ok(!OFFICE_NUM.test(last(p).spoken));
  assert.equal(last(p).spoken, 'Of course. ' + NAME_Q);
  const p2 = play(on, 'nmfa', T, '+16025550100', [['What is your phone number?', 'You can reach us at six oh two, nine nine seven, two nine two eight, extension one.'], ['Mike'], ['yes']]);
  assert.match(last(p2).spoken, OFFICE_NUM);
});
test('The goodbye comes after the name and callback question (lead 200203 shape)', () => {
  const p = play(on, 'windsong', phx(2026, 12, 9, 9, 4), '+16025550100', [['Hi, this is Sam. How much is a two bedroom?', 'Our two bedroom is one thousand five hundred a month.'], ['Ok thanks, bye.', 'Thank you for calling. Goodbye.']]);
  assert.equal(last(p).how, 'name_callback_gate_goodbye');
  assert.equal(last(p).spoken, 'Thanks, Sam. Before you go, ' + CB_Q.charAt(0).toLowerCase() + CB_Q.slice(1));
  const p2 = play(on, 'windsong', phx(2026, 12, 9, 9, 4), '+16025550100', [["I'll think about it and get back.", 'Sounds good. Thank you for calling. Goodbye.']]);
  assert.equal(last(p2).spoken, 'Before you go, can I get your first name?');
});
test('A caller who says bye as the very first words is not held up', () => {
  const p = play(on, 'nmfa', T, '+16025550100', [['Bye.']]);
  assert.ok(!/name_callback_gate/.test(last(p).how));
});
test('Once the name and callback are done the goodbye is normal', () => {
  const p = play(on, 'nmfa', T, '+16025550100', [['Operator.'], ['Mike'], ['Yes.'], ['No, thanks. Bye.']]);
  assert.ok(!/name_callback_gate/.test(last(p).how));
});
test('Closed hours: the office number is not given, so the live message flow runs unchanged', () => {
  const a = play(on, 'nmfa', TC, '+16025550100', [['I want to speak to a manager.']]);
  const b = play(base, 'nmfa', TC, '+16025550100', [['I want to speak to a manager.']]);
  assert.equal(last(a).spoken, last(b).spoken);
});
test('Maintenance calls are not gated', () => {
  const m = play(on, 'nmfa', T, '+16025550100', [['My toilet is leaking and I need maintenance.', 'Please call maintenance at six oh two, nine nine seven, two nine two eight, extension three. Goodbye.']]);
  assert.match(last(m).spoken, OFFICE_NUM);
  const mb = play(base, 'nmfa', T, '+16025550100', [['My toilet is leaking and I need maintenance.', 'Please call maintenance at six oh two, nine nine seven, two nine two eight, extension three. Goodbye.']]);
  assert.equal(last(m).spoken, last(mb).spoken);
});
test('Topic change after the ask: the caller is answered, the gate does not loop', () => {
  const p = play(on, 'nmfa', T, '+16025550100', [['I need to speak to someone.'], ['How much is a two bedroom?', 'Our two bedroom is one thousand five hundred dollars a month on a twelve-month lease. Would you like a tour?']]);
  assert.match(last(p).spoken, /^Our two bedroom/);
});
test('No em dashes or en dashes in anything the caller hears', () => {
  const lines = quiet(() => on.nameGateAskKind_ && true);
  const src9 = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  const a = src9.indexOf('function nameGateLines_'), b = src9.indexOf('function nameGateLeadNote_');
  assert.ok(a > 0 && b > a);
  assert.ok(!/[\u2014\u2013]/.test(src9.slice(a, b)));
});
test('The lead note says what was gathered', () => {
  const p = play(on, 'nmfa', T, 'Restricted', [['The leasing person.'], ['Dana'], ['602 555 0199'], ['yes']]);
  const note = quiet(() => on.nameGateLeadNote_(p.s));
  assert.match(note, /name Dana/);
  assert.match(note, /caller ID was blocked/);
});
test('Switch off: every reply is identical to the unmodified server', () => {
  const calls = [['Operator.'], ['Mike'], ['Yes.'], ['How much is a two bedroom?', 'It is one thousand five hundred a month.'], ['Ok thanks, bye.', 'Goodbye.']];
  const a = play(off, 'nmfa', T, '+16025550100', calls), b = play(base, 'nmfa', T, '+16025550100', calls);
  assert.deepEqual(a.out, b.out);
  const c = play(off, 'nmfa', T, 'Restricted', calls), d = play(base, 'nmfa', T, 'Restricted', calls);
  assert.deepEqual(c.out, d.out);
});

// ---- Residents are included (Jenea, Dec 10 2026: "Yes, ask residents too") ----
test('Resident asking for management (lead 200060 shape) gets the name and callback questions first', () => {
  const p = play(on, 'nmfa', T, '+16025550100', [["I live here, I'm a resident."], ['Talk to management.'], ['Rosa'], ['yes']]);
  assert.equal(p.out[1].spoken, 'Of course. ' + NAME_Q);
  assert.equal(p.out[2].spoken, 'Thanks, Rosa. ' + CB_Q);
  assert.match(last(p).spoken, OFFICE_NUM);
});
test('Spanish resident close (check-d20261130-03 R3 shape): the name is asked before the goodbye', () => {
  const s = sess(on, 'nmfa', T, [U('Soy residente y tengo una pregunta sobre mi renta.'), A('Claro.'), U('Eso es todo, gracias.')], { isSpanish: true });
  const out = quiet(() => on.commitAssistantReply(s, 'Espero conocerle, Ana. Llame o escriba cuando quiera.', { property: s.property, isSpanish: true }));
  assert.match(out, /nombre/);
  assert.doesNotMatch(out, /Adiós/);
});
test('Resident (lead 200093 shape): "Already live here." is never taken as a name', () => {
  const p = play(on, 'nmfa', T, '+16025550100', [['Can I speak to someone?'], ['Already live here.']]);
  assert.doesNotMatch(last(p).spoken, /Already/);
  assert.equal(on.nameGateName_(p.s), '');
});
test('A resident maintenance call (check-d20261130-03 R2 pool shape) is still not gated', () => {
  const conv = [U('I need to speak to maintenance.'), A('I can help with that. Is there an emergency?'), U("No. There's a problem with the pool."), A("Can I get your first name and what's going on with the pool?"), U('Sam. The pool filter is making a noise.'), A('Thank you, Sam. Is the number you are calling from the best one for a callback?'), U('Yes. Thanks, bye.')];
  const a = quiet(() => on.commitAssistantReply(sess(on, 'nmfa', T, conv), 'Looking forward to meeting you, Sam. Reach out anytime by call or text.', {}));
  const b = quiet(() => base.commitAssistantReply(sess(base, 'nmfa', T, conv), 'Looking forward to meeting you, Sam. Reach out anytime by call or text.', {}));
  assert.equal(a, b);
});
