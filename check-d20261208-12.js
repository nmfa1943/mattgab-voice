// D-20261208-12 (STAGED, not deployed): callers who keep asking for a person. On the 2nd ask in a call, or the 1st ask on a
// repeat call from the same number within 15 minutes, Leo says it can't transfer, marks the call urgent, gives the right
// extension while the office is open (D-20261207-02) or the closed status, and takes the message. A caller who refuses the
// message gets an honest close; Leo never says "I have your message" without one. The lead is "CALLBACK REQUESTED: URGENT".
// Leo call review Dec 8, rank 1 (leads 200176-200179, 200180, 200186/187, 200189-200191). Off unless LEO_PERSON_ASK_URGENT is
// exactly true. Loads the real server.js with stubbed Fastify, Anthropic and Twilio. No listen, no network, no calls, no texts.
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
const X = 'noteLeoCallStart_, noteLeoCallEnd_, personAskCount_, personUrgentDue_, stallCloseLine_, personNoFalseMessage_, personUrgentLeadTag_, RECENT_CALLERS_, officeRequestIntent_';
const ON = Object.assign({}, LIVE, { LEO_PERSON_ASK_URGENT: 'true' });
const mk = () => quiet(() => loadHelpers(ON, null, X));
const off = quiet(() => loadHelpers(Object.assign({}, LIVE), null, X));
const base = baseSrc ? quiet(() => loadHelpers(Object.assign({}, LIVE), baseSrc)) : null;
const OPEN = phx(2026, 12, 3, 12, 0), CLOSED = phx(2026, 12, 3, 19, 0);
const OFFICE1 = 'Of course. Right now the office is open, until five P M. You can reach a person on our team at six oh two, nine nine seven, two nine two eight, extension one. Or I can take a message for the team. What\'s your first name, and what\'s it about?';
const URGENT = "I'm sorry, I can't transfer calls from this line, and I don't want you to keep waiting. I'll mark this urgent so the office calls you back first.";

test('"Just transfer me", "connect me", "an associate" count as asking for a person only with the switch on', () => {
  const on = mk();
  for (const t of ['Just transfer me.', 'Can you just transfer me?', 'Please transfer me.', 'Could you please connect me to the phone number that I called that you keep repeating to me?', 'Can you just forward me to the front office, please?', 'Speak to an associate.', 'Operator.', '¿Me puede transferir? Transfiérame por favor.']) {
    assert.ok(on.officeRequestIntent_(t), 'on: ' + t);
    assert.equal(off.officeRequestIntent_(t), base ? base.officeRequestIntent_(t) : null, 'off == live: ' + t);
  }
  for (const t of ['Can you connect me with the tour link?', "Don't transfer me, I just have a question.", 'How much is the 2 bedroom?', 'I want to schedule a tour.']) assert.equal(on.officeRequestIntent_(t), null, t);
});
test('lead 200180 (Wed Dec 2 9:30 AM, office open): 2nd ask gets "can\'t transfer", urgent, extension one, then the name', () => {
  const on = mk();
  const conv = [U('Speak to representative.'), A(OFFICE1), U('Speak to a representative.')];
  const r = turn(on, 'nmfa', phx(2026, 12, 2, 9, 30), conv);
  assert.equal(r.spoken, URGENT + ' Right now the office is open, until five P M. You can reach a person on our team at six oh two, nine nine seven, two nine two eight, extension one. Or I\'ll take your message right now so the team can call you back. Can I get your first name?');
  const o = turn(off, 'nmfa', phx(2026, 12, 2, 9, 30), conv);
  assert.doesNotMatch(o.spoken, /urgent/);
  if (base) assert.equal(o.spoken, turn(base, 'nmfa', phx(2026, 12, 2, 9, 30), conv).spoken);
});
test('office closed (Thu 7 PM): no extension, the closed status and the message; Spanish too', () => {
  const on = mk();
  const r = turn(on, 'nmfa', CLOSED, [U('I need to speak to a manager.'), A('Of course. I can take a message for the team. Right now the office is closed. It opens tomorrow at nine A M. What\'s your first name, and what\'s it about?'), U('Just transfer me to a manager.')]);
  assert.equal(r.spoken, URGENT + ' Right now the office is closed. It opens tomorrow at nine A M. I\'ll take your message right now so the team can call you back. Can I get your first name?');
  assert.doesNotMatch(r.spoken, /extension/);
  const es = turn(on, 'nmfa', CLOSED, [U('Quiero hablar con el gerente.'), A('Claro. Le puedo tomar un mensaje para el equipo. Ahora mismo la oficina está cerrada. Abre mañana a las nueve de la mañana. ¿Cuál es su nombre y de qué se trata?'), U('Necesito hablar con el gerente.')], { isSpanish: true });
  assert.match(es.spoken, /^Lo siento, no puedo transferir llamadas desde esta línea y no quiero que siga esperando\. Lo marcaré como urgente para que la oficina le devuelva la llamada primero\. /);
  assert.match(es.spoken, /¿Me puede dar su nombre\?$/);
});
test('a named staff ask uses the D-20261207-02 extension (Viola ext 1; Angel at WindSong ext 2)', () => {
  const on = mk();
  const v = turn(on, 'nmfa', OPEN, [U('May I talk to Viola?'), A('Of course. Right now the office is open, until five P M. You can reach Viola at six oh two, nine nine seven, two nine two eight, extension one. Or I can take a message for Viola. What\'s your first name, and what\'s it about?'), U('Can I please just talk to Viola?')]);
  assert.match(v.spoken, /urgent .*You can reach Viola at six oh two, nine nine seven, two nine two eight, extension one\./);
  const a = turn(on, 'windsong', OPEN, [U('Can I talk to Angel?'), A('Of course. Right now the office is open, until five P M. You can reach Angel at six oh two, nine nine seven, two nine two eight, extension two. Or I can take a message for Angel. What\'s your first name, and what\'s it about?'), U('Can I please talk to Angel?')], { to: '+15208000759' });
  assert.match(a.spoken, /urgent .*extension two\./);
});
test('leads 200176-200179 (same number 9:22 to 9:28 AM): a repeat call within 15 minutes is urgent on its first ask; 20 minutes later it is not', () => {
  const on = mk();
  const t0 = phx(2026, 12, 2, 9, 22);
  const s1 = sess(on, 'nmfa', t0, [U('I need to speak with somebody.')], { from: '+14805550111' });
  on.noteLeoCallStart_(s1, t0);
  assert.equal(s1.repeatCall, undefined);
  assert.doesNotMatch(quiet(() => on.interceptAfterUserTurn_(s1, { nowMs: t0 })).spoken, /urgent/);
  on.noteLeoCallEnd_(s1, t0 + 60000);
  const t1 = phx(2026, 12, 2, 9, 24);
  const s2 = sess(on, 'nmfa', t1, [U('Need to speak with management about rent')], { from: '+14805550111' });
  on.noteLeoCallStart_(s2, t1);
  assert.deepEqual(s2.repeatCall, { minutes: 1, priorPersonAsk: true });
  assert.match(quiet(() => on.interceptAfterUserTurn_(s2, { nowMs: t1 })).spoken, /^I'm sorry, I can't transfer calls from this line/);
  const t2 = t1 + 20 * 60000;
  const s3 = sess(on, 'nmfa', t2, [U('Need to speak with somebody.')], { from: '+14805550111' });
  on.noteLeoCallStart_(s3, t2);
  assert.equal(s3.repeatCall, undefined);
  // switch off: nothing is remembered
  const s4 = sess(off, 'nmfa', t1, [U('Need to speak with somebody.')], { from: '+14805550111' });
  off.noteLeoCallStart_(s4, t0); off.noteLeoCallStart_(s4, t1);
  assert.equal(s4.repeatCall, undefined);
  assert.equal(off.RECENT_CALLERS_.size, 0);
});
test('lead 200191 (Wed Dec 2 4:53 PM): "No." after the urgent line closes honestly, never "I have your message"', () => {
  const on = mk();
  const conv = [U('Can you transfer me to the manager?'), A(OFFICE1), U('Janae.'), A('Thanks, Janae. What would you like me to tell the team?'), U('Can you just transfer me?')];
  const s = sess(on, 'nmfa', phx(2026, 12, 2, 16, 53), conv);
  const r1 = quiet(() => on.interceptAfterUserTurn_(s, { nowMs: s.loopGuardNow }));
  assert.match(r1.spoken, /^I'm sorry, I can't transfer calls from this line/);
  s.conversation.push(U('Please transfer me.'));
  const r2 = quiet(() => on.interceptAfterUserTurn_(s, { nowMs: s.loopGuardNow }));
  assert.equal(r2.spoken, "I've already marked this urgent, and I can't transfer calls from this line. The office will call you back first. Would you like to leave a message?");
  s.conversation.push(U('No.'));
  const r3 = quiet(() => on.interceptAfterUserTurn_(s, { nowMs: s.loopGuardNow }));
  assert.equal(r3.intercepted, 'person_urgent_decline');
  assert.equal(r3.hungUp, true);
  assert.equal(r3.spoken, "No problem. I've marked this urgent so the office calls you back first at the number you're calling from. You can reach a person on our team at six oh two, nine nine seven, two nine two eight, extension one. Thank you for calling. Goodbye.");
  assert.doesNotMatch(r3.spoken, /have your message/);
});
test('stalled-call close with a name but no message: "I\'ll let the team know you called" (switch off keeps the live line)', () => {
  const on = mk();
  const mkS = (api) => sess(api, 'nmfa', OPEN, [U('Can you transfer me to the manager?'), A('Can I get your first name?'), U('Janae.')]);
  assert.equal(on.stallCloseLine_(mkS(on)), "Thank you, Janae. I'll let the team know you called. They'll call you back at the number you're calling from during office hours. Goodbye.");
  assert.equal(off.stallCloseLine_(mkS(off)), "Thank you, Janae. I have your message, and I'll pass it to the team. They'll call you back at the number you're calling from during office hours. Goodbye.");
  const withMsg = mkS(on); withMsg.loopGuard = { slots: { name: 'Janae', message: 'Rent question' } };
  assert.match(on.stallCloseLine_(withMsg), /I have your message/);
});
test('model reply "I have your message" after "No message" is rewritten; a real message is untouched', () => {
  const on = mk();
  const s = sess(on, 'nmfa', OPEN, [U('Just transfer me.'), A('Would you like me to take a message?'), U('No. No message. Just take me there.')]);
  assert.equal(on.personNoFalseMessage_('Thank you, Janae. I have your message, and I\'ll pass it to the team. Goodbye.', s), "Thank you, Janae. I'll let the team know you called. Goodbye.");
  const s2 = sess(on, 'nmfa', OPEN, [U('Please tell Viola my sink is leaking.')]); s2.loopGuard = { slots: { message: 'sink leaking' } };
  assert.equal(on.personNoFalseMessage_('I have your message. Goodbye.', s2), 'I have your message. Goodbye.');
  assert.equal(off.personNoFalseMessage_('Thank you. I have your message. Goodbye.', s), 'Thank you. I have your message. Goodbye.');
});
test('lead post: "CALLBACK REQUESTED: URGENT" for a new lead, appended for a resident, never on spam; switch off posts exactly as live', async () => {
  const conv = [U('Can you transfer me to the manager?'), A(OFFICE1), U('My name is Janae.'), A('Thanks, Janae. What would you like me to tell the team?'), U('Can you just transfer me?'), A('I can\'t transfer calls. Would you like me to take a message?'), U('No.')];
  const post = async (api) => { const bodies = []; globalThis.fetch = async (u, i) => { bodies.push(JSON.parse(i.body)); return { ok: true, json: async () => ({ success: true, id: 1 }) }; }; const s = sess(api, 'nmfa', phx(2026, 12, 2, 16, 53), conv, { from: '+16025550142' }); await quietAsync(() => api.postLeadToDashboard(s)); return bodies[0]; };
  const n = await post(mk()), o = await post(off);
  assert.match(n.ai_action, /^CALLBACK REQUESTED: URGENT \(asked for a person 2 times on this call\)\./);
  assert.ok(n.ai_action.length <= 240);
  assert.match(n.summary, /^URGENT CALLBACK \(D-20261208-12\): caller asked for a person 2 times on this call\. Leo cannot transfer calls\. Caller did not want to leave a message\. Call back first\./);
  if (base) assert.deepEqual(o, await post(base));
  assert.doesNotMatch(o.ai_action, /URGENT/);
  const on = mk();
  const tag = on.personUrgentLeadTag_(sess(on, 'nmfa', OPEN, conv), 'resident');
  assert.match(tag.action('NON-LEAD FOR VIOLA (current resident): Take the message and call back.'), /^NON-LEAD FOR VIOLA \(current resident\): Take the message and call back\. URGENT: asked for a person 2 times on this call\.$/);
  assert.equal(on.personUrgentLeadTag_(sess(on, 'nmfa', OPEN, conv), 'spam'), null);
  assert.equal(on.personUrgentLeadTag_(sess(on, 'nmfa', OPEN, [U('How much is the 2 bedroom?')]), 'new'), null);
});
test('per-turn hint only when urgent is due, and only with the switch on', () => {
  const on = mk();
  const conv = [{ role: 'system', content: 'x' }, U('Speak to a representative.'), A(OFFICE1), U('Can you just transfer me?')];
  assert.match(on.buildTurnSystemHints(conv, { property: prop(on, 'nmfa'), from: '+16025550199' }), /D-20261208-12\): this caller has asked for a person 2 times/);
  assert.doesNotMatch(on.buildTurnSystemHints(conv.slice(0, 2), { property: prop(on, 'nmfa'), from: '+16025550199' }), /D-20261208-12/);
  assert.doesNotMatch(off.buildTurnSystemHints(conv, { property: prop(off, 'nmfa'), from: '+16025550199' }), /D-20261208-12/);
});
