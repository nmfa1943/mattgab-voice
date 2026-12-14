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
  'LEO_TOUR_LINK_EVERY_CALL', 'LEO_PERSON_ASK_URGENT', 'LEO_RESIDENT_CUES', 'LEO_SPECIAL_HOURS', 'LEO_SPECIAL_HOURS_LIST', 'LEO_NAME_CALLBACK_FIRST', 'LEO_CALLBACK_ASK_CAP'];
// Railway production LEO_* values read Dec 10 2026 (names and non-secret values only); D-20261210-09 is on in production since Dec 10 3:49 PM AZ.
const LIVE = { LEO_TOUR_LINK_EVERY_CALL: 'true', LEO_PERSON_ASK_URGENT: 'true', LEO_RESIDENT_CUES: 'true', LEO_OPEN_NOW_GUARD: 'true', LEO_NO_GUESS_FEATURES: 'true', LEO_OFFER_CAP: 'true', LEO_APPLY_TEXT_NOW: 'true', LEO_HUMAN_EXT1: 'true', LEO_HUMAN_EXT1_PHRASES_ES: 'true', LEO_HUMAN_EXT1_RESIDENT: 'true', LEO_RESIDENT_ALREADY: 'true', LEO_NONLEAD_TAG: 'true', LEO_STAFF_NAME_EXT1: 'true', LEO_TWO_TOUR_TIMES: 'true', LEO_OFFICE_HOLIDAYS: '' };
const EXPORTS = 'officeRequestIntent_, officeTurnHints_, buildTurnSystemHints, buildSystemPrompt, PROPERTIES, DEFAULT_CONTENT, runLoopGuardTurn_, loopGuardKeywordIntent_, officeStatusNow_, commitAssistantReply, interceptAfterUserTurn_, buildFactualReply, detectFactualIntent, postLeadToDashboard, finishLeoTurn_, classifyNonLeadCall_, currentResidentCall_, stallCloseLine_, ensureLoopGuardState_, runPromptPipeline, maybeScriptedCallbackReply_, nameGateName_, nameGateState_, nameGateLeadNote_, nameGateAskKind_, nameGateAskCounts_, NAME_CB_FIRST_ON_, capCallbackAsks_, callbackAskSentence_, callbackAskCount_, postGoodbyeIntercept_, goodbyeCount_, CALLBACK_ASK_CAP_ON_';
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
  const tmp = path.join(os.tmpdir(), 'mattgab-voice-d20261211-01-test-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.js');
  const exp = (extra ? EXPORTS + ', ' + extra : EXPORTS).split(',').map(x => x.trim()).filter(Boolean).map(n => n + ': (typeof ' + n + " !== 'undefined' ? " + n + ' : undefined)').join(', ');
  fs.writeFileSync(tmp, (source || src) + '\nglobalThis.__setContent_ = (c) => { CONTENT_CACHE = c; };\nmodule.exports = { ' + exp + ' };\n');
  try { delete require.cache[tmp]; const api = require(tmp); api.__sms = sms; api.setContent = globalThis.__setContent_; return api; }
  finally {
    Module._load = orig; try { fs.unlinkSync(tmp); } catch (e) {}
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
let baseSrc = null;
try { baseSrc = require('child_process').execSync('git show 3261549:server.js', { cwd: __dirname, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8'); } catch (e) { baseSrc = null; }
const q = console.log, qe = console.error, qw = console.warn;
const quiet = (fn) => { console.log = console.error = console.warn = () => {}; try { return fn(); } finally { console.log = q; console.error = qe; console.warn = qw; } };
const quietAsync = async (fn) => { console.log = console.error = console.warn = () => {}; try { return await fn(); } finally { console.log = q; console.error = qe; console.warn = qw; } };
const prop = (api, key) => Object.values(api.PROPERTIES).find(p => p.key === key);
const phx = (y, mo, d, h, mi, s) => Date.UTC(y, mo - 1, d, h + 7, mi || 0, s || 0);
const U = (c) => ({ role: 'user', content: c }), A = (c) => ({ role: 'assistant', content: c });
const sess = (api, key, nowMs, convo, more) => Object.assign({ property: prop(api, key || 'nmfa'), isSpanish: false, loopGuardNow: nowMs, sent: [], from: '+16025550100', to: '+15206006936', conversation: [{ role: 'system', content: 'x' }].concat(convo) }, more || {});
// ---- D-20261211-01 tests: callback-number ask cap and repeated-goodbye close (call 200211, Dec 10 2026) ----
const ON09 = Object.assign({}, LIVE, { LEO_NAME_CALLBACK_FIRST: 'true' });
const fix = quiet(() => loadHelpers(Object.assign({}, ON09, { LEO_CALLBACK_ASK_CAP: 'true' })));
const fixNo09 = quiet(() => loadHelpers(Object.assign({}, LIVE, { LEO_CALLBACK_ASK_CAP: 'true' })));
const capOff = quiet(() => loadHelpers(ON09));
const live = baseSrc ? quiet(() => loadHelpers(ON09, baseSrc)) : null;   // live main 3261549 with the live switches
const T211 = phx(2026, 12, 10, 17, 35), T194 = phx(2026, 12, 10, 17, 16), T = phx(2026, 12, 9, 15, 47);
const FROM = '+14805550193';
const CB_ASK = /(number you'?re calling from|best (callback|call back) number|callback number slowly|best (one|number|way) for (her|him|them|viola|the team)? ?to (reach|call)|best one for a callback)/i;
const BYE = /\b(goodbye|bye|take care)\b|have a (good|great|nice) (day|night)/i;
const askTurns = (said) => said.filter(x => String(x.leo).split(/(?<=[.!?])\s+/).some(sn => /\?/.test(sn) && CB_ASK.test(sn))).length;
// Recorded call 200211 (read-only pull of mg_conversations; the caller's number is replaced with a fake 480 number). Leo's reply to
// "Ok. Nowadays..." was replaced live by the D-20261210-09 goodbye filter, so a model goodbye stands in for it.
const C211 = [
  ['Hello?', 'Hi there! How can I help you today?'],
  ["Yes. I'm at J 25. I was waiting for Joan to give me the parking thing.", 'I want to make sure I understand—are you a current resident calling about something at your unit, or are you looking to tour or apply for an apartment?'],
  ['The new parking permit.', "I don't have the parking pass details, so I'll have Viola confirm with you. Can I get your first name?"],
  ["It's Gerard Gonzales.", "Thanks, Gerard. What's your unit number at J 25?"],
  ['I gave her the information. I gave her I gave her the warnings on my car that they were gonna tow it within 24 hours.', "Got it, I'll mark that as a priority for Viola. Just to confirm, your unit is J 25, and you need the parking permit because of the towing warning on your car?"],
  ["So I put my license plate number on there, and my apartment number. I left it with her and she goes, I'm out of them. I'll be out giving' out.", "I understand—you left your information with Joan and she said she was out of the permits but would be getting more. I'll pass that to Viola and the team as a priority. They'll call you back during office hours at this number."],
  ["And then I called again, and Brian said she's out there.", "I've got it all noted down, Gerard. Viola and the team will follow up with you on the parking permit right away. They'll call you back during office hours at this number."],
  ["So what's going on?", "I understand this is frustrating with the towing warning. Our office is open Monday through Friday, nine A M to five P M, with appointments available from five to six P M. Saturdays are by appointment, and we're closed on Sundays. I've marked your situation as a priority for Viola, and she'll call you back during office hours to get you that parking permit sorted out."],
  ['Ok. Nowadays...', 'Thanks, Gerard. Viola will call you back during office hours about the parking permit. Have a good night. Goodbye.'],
  ['Go by by old 1. Right? I have the other... The Kiwi 1.', 'Sorry, I want to make sure I get this right—could you say your best callback number slowly for me?'],
  ["I mean, you know, I mean, we're on the lease.", "I understand. Is the number you're calling from right now the best one for Viola to call you back at?"],
  ["He shouldn't shouldn't take my car, you know.", "I completely understand your concern about the car. I've flagged this as urgent for Viola. Is the number you're calling from the best one for her to reach you?"],
  ["It's in a handicapped spot too. So it's an emergency.", "I hear you—that's important information. I'll make sure Viola knows it's in a handicapped spot and urgent. Is the number you're calling from right now the best way for her to call you back?"],
  ["I've been here 6 years. I've never had a problem with this. You're not Jose?", "I'm not Jose—he handles maintenance. But I've got your message for Viola, and I'm marking this as urgent because of the handicapped spot and the towing warning. Is the number you're calling from the best one for Viola to reach you back?"],
  ['Is this Jose?', "No, Jose is on the maintenance line. But your message about the parking permit and the towing warning is going straight to Viola, and I've marked it urgent. Is the number you're calling from right now the best callback number for her?"],
  ['Who am I speaking to now? I talked to Brian. Is this Brian?', "I'm the AI leasing assistant for Mattgab Management. You're calling the right place, and I've got your message for Viola about the parking permit and the towing warning on your car in the handicapped spot. Is the number you're calling from the best one for her to reach you?"],
  ['Ok. This number here, 4 8 0 5 5 5 0 1 9 3.', "Great, we'll call you back at the number you're calling from, ending in zero one nine three. Is there anything else I can help you with?"],
  ['Either, please.', "Thank you, Gerard. I'll pass this to Viola and the team. They'll call you back during office hours at this number. Have a good day. Goodbye."],
  ["Appreciate it very much because, I mean, you know, the guy around, I see a tow truck. How am gonna tell him that I'm on the lease yet? Know what mean?", 'I completely understand, Gerard. Viola will get back to you right away with that parking permit. Have a good day. Goodbye.'],
  ["It's a I went I did my fault.", "I hear you. Viola's got your message and will call you back during office hours. Take care."],
  ['You know?', 'I got it all, Gerard. Goodbye.'],
  ['So, anyway, just have the toll guy eliminate this this this particular situation then.', 'Viola will take care of it when she calls you back. Goodbye, Gerard.'],
  ['Cause I I see him out there at night You know?', 'I understand. Viola will reach out to you during office hours. Goodbye.'],
  ['So...', 'Thank you for calling. Goodbye.'],
];
// Each caller turn through the live pipeline (pre-model intercepts, then Leo's recorded reply through the commit filters).
function replay(api, turns, nowMs, from) {
  const s = sess(api, 'nmfa', nowMs, [], { from });
  const said = []; let hungUp = false;
  for (const [u, model] of turns) {
    const r = quiet(() => api.runPromptPipeline(s, u, model, { nowMs }));
    said.push({ caller: u, leo: r.spoken, how: r.intercepted || 'model', hungUp: !!r.hungUp });
    if (r.hungUp) { hungUp = true; break; }
  }
  return { s, said, hungUp };
}

test('200211 replay, live code with D-20261210-09 on: reproduces the live loop (8 callback asks, 7 goodbye lines)', () => {
  if (!live) return;
  const r = replay(live, C211, T211, FROM);
  assert.equal(r.said[8].leo, "Thanks, Gerard. Before you go, is the number you're calling from the best one for a callback?");
  assert.equal(askTurns(r.said), 8);
  assert.equal(r.said.filter(x => BYE.test(x.leo)).length, 7);
  assert.equal(r.said[r.said.length - 1].how, 'post_goodbye_close');
});
test('200211 replay with the fix: callback number asked at most twice, goodbye does not loop, the call ends', () => {
  const r = replay(fix, C211, T211, FROM);
  assert.ok(askTurns(r.said) <= 2, 'asks=' + askTurns(r.said));
  const firstBye = r.said.findIndex(x => BYE.test(x.leo));
  const byes = r.said.filter(x => BYE.test(x.leo)).length;
  assert.ok(byes <= 3, 'goodbye lines=' + byes);
  assert.ok(r.said.length - 1 - firstBye <= 2, 'turns after first goodbye=' + (r.said.length - 1 - firstBye));
  assert.ok(r.hungUp);
  const end = r.said[r.said.length - 1];
  assert.equal(end.how, 'post_goodbye_repeat_close');
  assert.equal(end.leo, "I understand. I'll make sure Viola gets this. Thank you for calling. Goodbye.");
  // the empathy in Leo's replies stays; only the question goes
  assert.equal(r.said[11].leo, "I completely understand your concern about the car. I've flagged this as urgent for Viola.");
  assert.equal(r.said[10].leo, "I understand. Viola will call you back at the number you're calling from.");
  assert.equal(r.s.callbackReadback.status, 'unconfirmed');
  assert.ok(r.said.slice(10).every(x => !(String(x.leo).split(/(?<=[.!?])\s+/).some(sn => /\?/.test(sn) && CB_ASK.test(sn)))));
});
test('200211 replay with the fix and D-20261210-09 off: still at most two callback asks', () => {
  const r = replay(fixNo09, C211, T211, FROM);
  assert.ok(askTurns(r.said) <= 2, 'asks=' + askTurns(r.said));
});
test('LEO_CALLBACK_ASK_CAP unset: identical to live main 3261549 on 200211 (word for word, every turn)', () => {
  if (!live) return;
  assert.equal(capOff.CALLBACK_ASK_CAP_ON_, false);
  const a = replay(live, C211, T211, FROM).said, b = replay(capOff, C211, T211, FROM).said;
  assert.deepEqual(b, a);
});
test('200194 Dec 10 5:16 PM ("Well, ****." then the caller hung up): no D-20261210-09 or D-20261211-01 effect', () => {
  const turns = [['Well, ****.', "I'm sorry, I didn't quite catch that—can you tell me what you're calling about today?"]];
  for (const api of [fix, capOff, fixNo09].concat(live ? [live] : [])) {
    const r = replay(api, turns, T194, '+16025550194');
    assert.equal(r.said.length, 1);
    assert.equal(r.said[0].leo, turns[0][1]);
    assert.equal(r.said[0].how, 'model');
    assert.equal(r.hungUp, false);
  }
});
test('200194 Dec 3 shape (asks for Viola, gives name): the D-20261210-09 gate behaves exactly as before with the fix on', () => {
  const turns = [['Yes. I am trying to reach Viola, please.', "I'd be happy to help you reach Viola. Can I get your first name and what this is about?"], ["This is Jason Brown, and it's about a application.", 'Thank you, Jason.'], ['Yes.', 'Sure.'], ['Thank you.', "You're welcome, Jason. Is there anything else I can help you with?"], ["That's all. Thank you, sir.", 'Have a good day. Goodbye.']];
  const a = replay(capOff, turns, T, '+16025550194').said, b = replay(fix, turns, T, '+16025550194').said;
  assert.deepEqual(b, a);
  assert.ok(askTurns(b) <= 2);
});
test('Normal message flow: one callback ask, a yes, nothing stripped', () => {
  const s = sess(fix, 'nmfa', T, [U('I want to leave a message.'), A('Of course. Can I get your first name?'), U('Sam'), A('Thanks, Sam. What would you like me to tell the team?'), U('Call me about the two bedroom.')]);
  const out = quiet(() => fix.commitAssistantReply(s, "Got it. Is the number you're calling from the best one for a callback?", { property: s.property }));
  assert.equal(out, "Got it. Is the number you're calling from the best one for a callback?");
});
test('Third ask in a row is dropped; with nothing left, Leo says where the call back goes', () => {
  const s = sess(fix, 'nmfa', T, [U('Message'), A("Is the number you're calling from the best one for a callback?"), U('Huh'), A('Could you say your best callback number slowly for me?'), U('The thing')]);
  const out = quiet(() => fix.commitAssistantReply(s, "Is the number you're calling from the best one for the team to reach you?", { property: s.property }));
  assert.equal(out, "The team will call you back at the number you're calling from.");
  assert.equal(s.callbackReadback.status, 'unconfirmed');
});
test('Restricted caller ID: past the cap, no promise to call a number we do not have', () => {
  const s = sess(fix, 'nmfa', T, [U('Message'), A("What's the best number for the team to call you back, starting with the area code?"), U('Huh'), A('What number should they call, starting with the area code? I still need a number so the team can call you back. What is the best callback number?'), U('No')], { from: 'Restricted' });
  const out = quiet(() => fix.commitAssistantReply(s, "Okay. What's the best callback number for you?", { property: s.property }));
  assert.equal(out, "Okay. I'll pass your message to the team.");
});
test('Spanish: past the cap the Spanish question is dropped too', () => {
  const s = sess(fix, 'nmfa', T, [U('Mensaje'), A('¿Es este el mejor número para devolverle la llamada?'), U('Eh'), A('Solo para confirmar, ¿es este el mejor número para devolverle la llamada?'), U('No sé')], { isSpanish: true });
  const out = quiet(() => fix.commitAssistantReply(s, 'Entiendo. ¿Cuál es el mejor número para devolverle la llamada?', { property: s.property, isSpanish: true }));
  assert.ok(!/[?¿]/.test(out), out);
  assert.match(out, /^Entiendo\./);
});
test('Office-number questions and read-back confirmations are not callback asks', () => {
  assert.equal(fix.callbackAskSentence_('Would you like the office number?'), false);
  assert.equal(fix.callbackAskSentence_("Let me make sure I have that right. That's six zero two. Is that correct?"), false);
  assert.equal(fix.callbackAskSentence_('Is there anything else I can help you with?'), false);
  assert.equal(fix.callbackAskSentence_("Is the number you're calling from the best one for a callback?"), true);
  assert.equal(fix.callbackAskSentence_('Could you say your best callback number slowly for me?'), true);
  assert.equal(fix.callbackAskSentence_('Is the number you are calling from right now the best way for her to call you back?'), true);
});
test('Once capped, Leo does not ask again later on the call; asks far apart (outside 4 turns) are allowed before any cap', () => {
  const s = sess(fix, 'nmfa', T, [U('Message'), A("Is the number you're calling from the best one for a callback?"), U('Huh'), A("Is the number you're calling from the best one for a callback?"), U('Eh')]);
  quiet(() => fix.commitAssistantReply(s, "Is the number you're calling from the best one for a callback?", { property: s.property }));
  s.conversation.push(U('ok'), A('Sure.'), U('ok'), A('Sure.'), U('ok'), A('Sure.'), U('ok'), A('Sure.'), U('ok'));
  const later = quiet(() => fix.commitAssistantReply(s, "Okay. Is the number you're calling from the best one for a callback?", { property: s.property }));
  assert.ok(!/\?/.test(later), later);
  const s2 = sess(fix, 'nmfa', T, [U('Message'), A("Is the number you're calling from the best one for a callback?"), U('Huh'), A('Sure.'), U('ok'), A('Sure.'), U('ok'), A('Sure.'), U('ok'), A('Sure.'), U('ok')]);
  const ok2 = quiet(() => fix.commitAssistantReply(s2, "Is the number you're calling from the best one for a callback?", { property: s2.property }));
  assert.equal(ok2, "Is the number you're calling from the best one for a callback?");
});
test('After two goodbyes: a real new request still goes to the model; venting gets one close and the call ends', () => {
  const pre = [U('Message'), A('Thank you. Goodbye.'), U('One thing'), A('Sure. Have a good day. Goodbye.')];
  for (const q of ['Wait, what time do you open tomorrow?', 'My sink is leaking.', 'How much is the two bedroom?', 'Can I speak to a person?']) {
    const s = sess(fix, 'nmfa', T, pre.concat([U(q)]));
    assert.equal(quiet(() => fix.postGoodbyeIntercept_(s, T)), null, q);
  }
  const s = sess(fix, 'nmfa', T, pre.concat([U('I see him out there at night, you know?')]));
  const r = quiet(() => fix.postGoodbyeIntercept_(s, T));
  assert.ok(r && r.hungUp && r.intercepted === 'post_goodbye_repeat_close');
  const w = quiet(() => fix.postGoodbyeIntercept_(sess(fix, 'nmfa', T, pre.concat([U('Thanks, bye.')])), T));
  assert.equal(w.intercepted, 'post_goodbye_close');   // the existing wrap-up close is unchanged
});
test('After only one goodbye, a venting turn is not cut off (the model answers once more, as before)', () => {
  const s = sess(fix, 'nmfa', T, [U('Message'), A('Thank you. Goodbye.'), U('I see him out there at night, you know?')]);
  assert.equal(quiet(() => fix.postGoodbyeIntercept_(s, T)), null);
  assert.equal(fix.goodbyeCount_(s), 1);
});
test('Switch off: no D-20261211-01 behavior (post-goodbye venting goes to the model, third ask kept)', () => {
  const s = sess(capOff, 'nmfa', T, [U('Message'), A('Thank you. Goodbye.'), U('One thing'), A('Sure. Goodbye.'), U('I see him out there at night, you know?')]);
  assert.equal(quiet(() => capOff.postGoodbyeIntercept_(s, T)), null);
  const s2 = sess(capOff, 'nmfa', T, [U('Message'), A("Is the number you're calling from the best one for a callback?"), U('Huh'), A("Is the number you're calling from the best one for a callback?"), U('Eh')]);
  const out = quiet(() => capOff.commitAssistantReply(s2, "Okay. Is the number you're calling from the best one for the team to reach you?", { property: s2.property }));
  assert.match(out, /\?$/);
});
