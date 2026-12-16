// D-20261216-04 (STAGED, not deployed): callers who are not leads (wrong number, vendor or sales, current resident) are not saved as new leads.
// Switch: LEO_NONLEAD_CALLERS (default OFF). All transcripts, names and phone numbers in this file are made up.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), Module = require('module');
const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
const KEYS = ['LEO_NO_GUESS_FEATURES', 'LEO_OFFER_CAP', 'LEO_APPLY_TEXT_NOW', 'LEO_APPLY_PRESELECT', 'LEO_HUMAN_EXT1', 'LEO_HUMAN_EXT_WINDSONG', 'LEO_HUMAN_EXT1_PHRASES', 'LEO_HUMAN_EXT1_PHRASES_ES', 'LEO_HUMAN_EXT1_RESIDENT', 'LEO_RESIDENT_ALREADY', 'LEO_NONLEAD_TAG', 'LEO_OFFICE_HOLIDAYS', 'LEO_OPEN_NOW_GUARD', 'LEO_STAFF_NAME_EXT1', 'LEO_TOUR_TOOLS', 'LEO_TWO_TOUR_TIMES', 'LEO_TOUR_API_URL',
  'LEO_TOUR_LINK_EVERY_CALL', 'LEO_PERSON_ASK_URGENT', 'LEO_RESIDENT_CUES', 'LEO_SPECIAL_HOURS', 'LEO_SPECIAL_HOURS_LIST', 'LEO_NAME_CALLBACK_FIRST', 'LEO_CALLBACK_ASK_CAP', 'LEO_BUDGET_FIT', 'LEO_IMMIGRATION_NOT_RESIDENT', 'LEO_NONLEAD_CALLERS'];
// Railway production LEO_* values read Dec 14 2026 (names and non-secret values only).
const LIVE = { LEO_TOUR_LINK_EVERY_CALL: 'true', LEO_PERSON_ASK_URGENT: 'true', LEO_RESIDENT_CUES: 'true', LEO_OPEN_NOW_GUARD: 'true', LEO_NO_GUESS_FEATURES: 'true', LEO_OFFER_CAP: 'true', LEO_APPLY_TEXT_NOW: 'true', LEO_HUMAN_EXT1: 'true', LEO_HUMAN_EXT1_PHRASES_ES: 'true', LEO_HUMAN_EXT1_RESIDENT: 'true', LEO_RESIDENT_ALREADY: 'true', LEO_NONLEAD_TAG: 'true', LEO_STAFF_NAME_EXT1: 'true', LEO_TWO_TOUR_TIMES: 'true', LEO_NAME_CALLBACK_FIRST: 'true', LEO_CALLBACK_ASK_CAP: 'true', LEO_BUDGET_FIT: 'true', LEO_OFFICE_HOLIDAYS: '' };
const EXPORTS = 'nonLeadCallerKindFromText_, nonLeadCallerKind_, NONLEAD_CALLERS_ON_, PROPERTIES, classifyNonLeadCall_, currentResidentCall_, postLeadToDashboard, commitAssistantReply, interceptAfterUserTurn_, buildTurnSystemHints, buildCallSummaryPrompt_, leoPromisedCallback_, stripImmigrationStatus_, noteLeoCallStart_, residentAnswerToLeo_, immigrationNotResidentHint_, prospectStaffWords_, isMaintenanceCall';
function loadHelpers(env) {
  const saved = {};
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, env || {});
  const fakeApp = { register() { return this; }, get() { return this; }, post() { return this; }, listen() {} };
  const stubs = { fastify: () => fakeApp, '@fastify/websocket': () => {}, '@fastify/formbody': () => {},
    '@anthropic-ai/sdk': class { constructor() { this.messages = { create: async () => { if (globalThis.__sum) return { content: [{ text: JSON.stringify(globalThis.__sum) }] }; throw new Error('stubbed'); }, stream: () => { throw new Error('stubbed'); } }; } },
    twilio: () => ({ messages: { create: async () => ({ sid: 'SMtest' }) } }) };
  const orig = Module._load;
  Module._load = function (r) { return Object.prototype.hasOwnProperty.call(stubs, r) ? stubs[r] : orig.apply(this, arguments); };
  const tmp = path.join(os.tmpdir(), 'mattgab-voice-d20261216-04-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.js');
  fs.writeFileSync(tmp, src + '\nmodule.exports = { ' + EXPORTS.split(',').map(x => x.trim()).map(n => n + ': (typeof ' + n + " !== 'undefined' ? " + n + ' : undefined)').join(', ') + ' };\n');
  const q = [console.log, console.error, console.warn]; console.log = console.error = console.warn = () => {};
  try { return require(tmp); }
  finally { Module._load = orig; [console.log, console.error, console.warn] = q; try { fs.unlinkSync(tmp); } catch (e) {} for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
}
const quiet = (fn) => { const q = [console.log, console.error, console.warn]; console.log = console.error = console.warn = () => {}; try { return fn(); } finally { [console.log, console.error, console.warn] = q; } };
const quietAsync = async (fn) => { const q = [console.log, console.error, console.warn]; console.log = console.error = console.warn = () => {}; try { return await fn(); } finally { [console.log, console.error, console.warn] = q; } };
const U = (c) => ({ role: 'user', content: c }), A = (c) => ({ role: 'assistant', content: c });
const phx = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, h + 7, mi || 0);
// A made-up prospect call (invented caller, no real data): the caller states their immigration status, then leaves a message.
const CMADE = [
  U("Hi, I am calling about an apartment"),
  A("Hello, thanks for calling North Mountain Foothills. How can I help you today?"),
  U("What is the price for a one bedroom?"),
  A("Our one bedrooms start at $1,300 a month with electric, water, sewer and trash included. Would you like to schedule a tour?"),
  U("Maybe later. I am resident permanent and I want to apply."),
  A("Thank you for letting me know. Everyone is welcome to apply. What can I help you with today?"),
  U("Can someone call me about the application?"),
  A("Of course. May I have your first name?"),
  U("Dana."),
  A("Thank you, Dana. I have your message and I will pass it to Viola. She'll call you back at the number you're calling from during office hours. Goodbye.")];
async function replayPost(api, msgs, t) {
  const s = { property: Object.values(api.PROPERTIES).find(p => p.key === 'nmfa'), isSpanish: false, loopGuardNow: t, sent: [], from: '+14805550142', to: '+15206006936', callSid: 'CAtest', conversation: [{ role: 'system', content: 'x' }] };
  if (api.noteLeoCallStart_) quiet(() => api.noteLeoCallStart_(s, t));
  for (let i = 0; i < msgs.length; i++) {
    if (msgs[i].role !== 'user') continue;
    s.conversation.push(msgs[i]); s.replyCommitted = false;
    const r = quiet(() => api.interceptAfterUserTurn_(s, { nowMs: t }));
    if (r && r.intercepted) { if (r.hungUp) break; continue; }
    const nxt = msgs[i + 1] && msgs[i + 1].role === 'assistant' ? msgs[i + 1].content : null;
    if (nxt != null) quiet(() => api.commitAssistantReply(s, nxt, { property: s.property, isSpanish: /[áéíóúñ¿¡]/.test(nxt) }));
  }
  const bodies = []; globalThis.fetch = async (u, i) => { bodies.push(JSON.parse(i.body)); return { ok: true, json: async () => ({ success: true, id: 1 }) }; };
  if (s.loopGuard) s.loopGuard.saveRequested = true; s.leadPosted = false;
  await quietAsync(() => api.postLeadToDashboard(s));
  return bodies[bodies.length - 1] || {};
}
// Direct post: the conversation is set as is; the (stubbed) summary model returns the given summary and action.
async function post(api, msgs, sum, extra) {
  const s = Object.assign({ property: Object.values(api.PROPERTIES).find(p => p.key === 'nmfa'), isSpanish: false, loopGuardNow: T_CALL, sent: [], from: '+14805550142', to: '+15206006936', callSid: 'CAtest', conversation: [{ role: 'system', content: 'x' }].concat(msgs) }, extra || {});
  globalThis.__sum = sum || null;
  const bodies = []; globalThis.fetch = async (u, i) => { bodies.push(JSON.parse(i.body)); return { ok: true, json: async () => ({ success: true, id: 1 }) }; };
  s.leadPosted = false;
  try { await quietAsync(() => api.postLeadToDashboard(s)); } finally { globalThis.__sum = null; }
  return bodies[bodies.length - 1] || {};
}
const T_CALL = phx(2026, 12, 9, 15, 20);
const off = loadHelpers(LIVE), on = loadHelpers(Object.assign({}, LIVE, { LEO_NONLEAD_CALLERS: 'true' }));
const K = (api, c, s, a, ref) => api.nonLeadCallerKindFromText_(c, s, a || '', !!ref);

// ---- made-up calls (invented callers and numbers) ----
const WRONG_EN = [U('Hi, is this Rosa Pizza?'), A('Hello, this is the AI leasing assistant for Mattgab Management at North Mountain Foothills. Are you calling about an apartment?'), U("Oh no, sorry, wrong number."), A('No problem. Have a good day. Goodbye.')];
const WRONG_STUTTER = [U('Ok.'), A('How can I help you today?'), U("I'm at the wrong wrong number."), A('No problem! What number were you trying to reach?'), U('I meant wrong number.')];
const WRONG_ES = [U('Hola, buenas tardes.'), A('Hola, gracias por llamar a North Mountain Foothills. En que puedo ayudarle?'), U('Perdon, me equivoque de numero.')];
const WRONG_BUT_PROSPECT = [U("Sorry, I think I have the wrong number. I'm looking for a two bedroom apartment."), A('You have the right place for that. We have two bedrooms at North Mountain Foothills.'), U('Great, can I tour this week?')];
const NOT_WRONG = [U('Is this the leasing office?'), A('Yes it is.'), U("Great, it's not the wrong number then. I had a question about my invoice."), A('I can take a message for the office.')];
const NOTHING_WRONG = [U('I am calling about my account.'), A('Of course, can I get your name?'), U("It's nothing wrong, I just got confused about the payment."), A('No problem.')];
const VENDOR_INV = [U("I'd like to speak to the manager regarding invoices and statements."), A('Of course. Before I give you the office number, can I get your first name?'), U('Dave.'), A('Thanks Dave. What would you like me to tell the team?'), U('We would like a callback.')];
const VENDOR_PITCH = [U('You may be missing out on customers searching for your business.'), A('I can take a message for the office. What is it about?'), U('A marketing opportunity.')];
const VENDOR_TAG = [U('Hi, my name is Tom. I am with Granite Asphalt and we have leftover material from a job next door.'), A('I can take a message for the team.'), U('Call me at this number.')];
const RESIDENT_TAG = [U('Hi, I need to speak with someone about my account.'), A('Can I get your first name?'), U('Lena, unit B12.'), A('Thanks Lena. I will pass that to the team.')];
const PROSPECT_CALL = [U('Do you have any two bedroom apartments available?'), A('Yes, we do. Would you like to tour?'), U('Yes please. My name is Sam.')];
const REFERRAL = [U("Hi, I'm a caseworker with a housing program calling for a client. It's a wrong number if you do not take vouchers."), A('We do take vouchers. How can I help?')];

const SUM = (summary, action) => ({ summary, action });
const OTHER_BRIEF = SUM('OTHER: Brief call with no clear leasing intent', 'No follow-up needed');

test('D-20261216-04 pure kind: wrong number words, English, stutter and Spanish', () => {
  assert.equal(K(on, 'Oh no, sorry, wrong number.', ''), 'wrong_number');
  assert.equal(K(on, "I'm at the wrong wrong number.\nI meant wrong number.", ''), 'wrong_number');
  assert.equal(K(on, 'Perdon, me equivoque de numero.', ''), 'wrong_number');
  assert.equal(K(on, 'Es un numero equivocado.', ''), 'wrong_number');
  assert.equal(K(on, 'I misdialed, sorry', ''), 'wrong_number');
  assert.equal(K(on, 'I dialed the wrong place', ''), 'wrong_number');
  assert.equal(K(on, 'I called by mistake', ''), 'wrong_number');
  assert.equal(K(on, 'Sorry, I &#039;m at the wrong number', ''), 'wrong_number');
});
test('D-20261216-04 pure kind: never a prospect (veto words, PROSPECT tag, referral, negation, long calls)', () => {
  assert.equal(K(on, "Sorry, wrong number. Actually I'm looking for a two bedroom", ''), null);
  assert.equal(K(on, 'wrong number, but can I tour', ''), null);
  assert.equal(K(on, 'Do you take vouchers? wrong number maybe', ''), null);
  assert.equal(K(on, 'wrong number', 'PROSPECT: Wanted a tour of a one bedroom'), null);
  assert.equal(K(on, 'wrong number', 'MAINTENANCE: Sink leaking'), null);
  assert.equal(K(on, 'wrong number, what is the pricing', ''), null);
  assert.equal(K(on, 'wrong number, do you have a waitlist', ''), null);
  assert.equal(K(on, 'wrong number', 'OTHER: x', '', true), null);
  assert.equal(K(on, "it's not the wrong number", ''), null);
  assert.equal(K(on, "It's nothing wrong, I just got confused", ''), null);
  assert.equal(K(on, 'wrong number ' + 'blah '.repeat(90), ''), null);
  assert.equal(K(on, '', ''), null);
  assert.equal(K(on, '', 'PROSPECT: vendor invoice wrong number'), null);
});
test('D-20261216-04 pure kind: summary words', () => {
  assert.equal(K(on, 'ok', 'OTHER: Wrong number, caller attempting to reach a different service'), 'wrong_number');
  assert.equal(K(on, 'ok', 'OTHER: Caller reached wrong number'), 'wrong_number');
  assert.equal(K(on, 'ok', 'MESSAGE: Unknown caller asking for manager regarding invoices, statements, and updating contact information.'), 'vendor');
  assert.equal(K(on, 'ok', 'MESSAGE: Unknown caller, possible vendor or marketing pitch, wants to leave a message about business opportunity.'), 'vendor');
  assert.equal(K(on, 'ok', 'MESSAGE: Marquesa from Yelp asked to speak with Mrs. Sanchez'), 'vendor');
  assert.equal(K(on, 'ok', 'VENDOR: Trent with Synergy Asphalt offering resurfacing'), 'vendor');
  assert.equal(K(on, 'ok', 'RESIDENT: Unknown caller at NMFA, needs to speak with someone about their account'), 'resident');
  // not tagged: prospect-like and unrelated summaries
  assert.equal(K(on, 'ok', 'PROSPECT: Wants a two bedroom, asked about vendor payments'), null);
  assert.equal(K(on, 'ok', 'MESSAGE: Caller asked for Viola about an application'), null);
  assert.equal(K(on, 'ok', 'OTHER: Brief call with no clear leasing intent'), null);
  assert.equal(K(on, 'ok', 'MESSAGE: Caller wants a callback about availability'), null);
  assert.equal(K(on, 'ok', 'MESSAGE: Caller found us on Yelp and wants to tour'), null);
  assert.equal(K(on, 'ok', 'OTHER: Caller found us on Google and asked about pricing'), null);
  assert.equal(K(on, 'I want to tour', 'VENDOR: x'), null);
});
test('D-20261216-04 switch OFF: helpers are inert', () => {
  assert.equal(off.NONLEAD_CALLERS_ON_, false);
  assert.equal(off.nonLeadCallerKind_(WRONG_EN, 'OTHER: Wrong number', ''), null);
  assert.equal(on.NONLEAD_CALLERS_ON_, true);
});
for (const v of ['', 'false', 'TRUE ', 'yes', '1']) {
  test('D-20261216-04 switch value ' + JSON.stringify(v) + ' is parsed like every other Leo switch', () => {
    const api = loadHelpers(Object.assign({}, LIVE, { LEO_NONLEAD_CALLERS: v }));
    assert.equal(api.NONLEAD_CALLERS_ON_, v.trim().toLowerCase() === 'true');
  });
}

test('D-20261216-04 wrong number call: OFF is saved as a new lead (today); ON is saved as spam, no lead texts', async () => {
  for (const msgs of [WRONG_EN, WRONG_STUTTER, WRONG_ES]) {
    const a = await post(off, msgs, OTHER_BRIEF);
    assert.equal(a.status, 'new');
    assert.doesNotMatch(String(a.notes || a.summary || ''), /D-20261216-04/);
    const b = await post(on, msgs, OTHER_BRIEF);
    assert.equal(b.status, 'spam');
    assert.match(String(b.notes || b.summary || ''), /(^|\n)NON-LEAD \(wrong number, D-20261216-04\)\. WRONG NUMBER\. Not a sales lead\. No lead texts\./);
    assert.match(b.ai_action, /^NON-LEAD \(wrong number\): not a sales lead\. No follow-up needed\.$/);
  }
});
test('D-20261216-04 prospects stay leads with the switch ON', async () => {
  for (const [msgs, sum] of [[WRONG_BUT_PROSPECT, OTHER_BRIEF], [PROSPECT_CALL, SUM('PROSPECT: Sam wants a two bedroom and a tour', 'Send tour link')], [PROSPECT_CALL, SUM('MESSAGE: Sam wants a callback about availability', 'CALLBACK REQUESTED: availability')], [NOT_WRONG, SUM('OTHER: Brief call', 'No follow-up needed')]]) {
    const p = await post(on, msgs, sum);
    assert.equal(p.status, 'new', JSON.stringify(sum));
  }
  const q = await post(on, NOTHING_WRONG, SUM('MESSAGE: Caller has a payment question', 'CALLBACK REQUESTED: payment question'));
  assert.equal(q.status, 'new');
});
test('D-20261216-04 vendor by summary: OFF new, ON vendor (same wording as D-20261201-02 E)', async () => {
  for (const [msgs, sum] of [[VENDOR_INV, SUM('MESSAGE: Unknown caller at NMFA asking for manager regarding invoices and statements.', 'CALLBACK REQUESTED: invoices')], [VENDOR_PITCH, SUM('MESSAGE: Unknown caller, possible vendor or marketing pitch, wants to leave a message about business opportunity.', 'CALLBACK REQUESTED: marketing opportunity')], [VENDOR_TAG, SUM('VENDOR: Tom with Granite Asphalt offering leftover material', 'CALLBACK REQUESTED: pass message to facilities')]]) {
    const a = await post(off, msgs, sum);
    assert.equal(a.status, 'new');
    const b = await post(on, msgs, sum);
    assert.equal(b.status, 'vendor');
    assert.match(String(b.notes || b.summary || ''), /(^|\n)NON-LEAD \(vendor or service company, D-20261216-04\)\. VENDOR CALL\. Not a sales lead\. No lead texts\./);
    assert.match(b.ai_action, /^NON-LEAD \(vendor call\): not a sales lead\. Pass the message to the office\./);
  }
});
test('D-20261216-04 resident by summary tag: OFF new, ON resident for Viola', async () => {
  const sum = SUM('RESIDENT: Lena at NMFA, unit B12, needs to speak with someone about her account.', 'CALLBACK REQUESTED: account question');
  const a = await post(off, RESIDENT_TAG, sum);
  assert.equal(a.status, 'new');
  const b = await post(on, RESIDENT_TAG, sum);
  assert.equal(b.status, 'resident');
  assert.match(b.ai_action, /NON-LEAD FOR VIOLA \(current resident\)/);
});
test('D-20261216-04 a RESIDENT or VENDOR summary on a call that asked about a home is still a lead', async () => {
  const c = [U('Hi, I am a current resident but my friend wants to tour a two bedroom.'), A('Happy to help.'), U('Can he apply online?')];
  for (const t of ['RESIDENT: caller is a resident', 'VENDOR: caller mentions a vendor', 'MESSAGE: invoice question']) {
    const p = await post(on, c, SUM(t, 'No follow-up needed'));
    assert.notEqual(p.status, 'vendor'); assert.notEqual(p.status, 'spam');
  }
});
test('D-20261216-04 never applies on an AI fallback call or a maintenance call', async () => {
  const f = await post(on, WRONG_EN, OTHER_BRIEF, { aiFallback: { detail: 'test', reason: 'x' } });
  assert.notEqual(f.status, 'spam');
  const m = await post(on, [U('My sink is leaking in unit B12, wrong number if this is not maintenance'), A('I will give you the maintenance line.')], SUM('MAINTENANCE: sink leaking', 'MAINTENANCE: ext 3'));
  assert.notEqual(m.status, 'spam');
});
test('D-20261216-04 with the switch ON, calls the old rules already tag are unchanged', async () => {
  const sp = [U('This is a recorded message about your car warranty. Press 1.'), A('Goodbye.')];
  const x = await post(on, sp, SUM('OTHER: Robocall', 'No follow-up needed'));
  const y = await post(off, sp, SUM('OTHER: Robocall', 'No follow-up needed'));
  assert.equal(x.status, y.status);
  const ven = [U("Hi, this is Ashley. I'm calling from Ally Waste about the pickup."), A('I can take a message.'), U('Please call me back.')];
  const v1 = await post(on, ven, SUM('MESSAGE: Ashley from a waste company', 'CALLBACK REQUESTED: pickup'));
  const v0 = await post(off, ven, SUM('MESSAGE: Ashley from a waste company', 'CALLBACK REQUESTED: pickup'));
  assert.equal(v1.status, v0.status);
  assert.match(String(v1.notes || v1.summary || ''), /D-20261201-02/);
});
test('D-20261216-04 switch OFF: whole posted lead is identical for every made-up call (summary and action included)', async () => {
  const all = [[WRONG_EN, OTHER_BRIEF], [WRONG_STUTTER, OTHER_BRIEF], [WRONG_ES, OTHER_BRIEF], [VENDOR_INV, SUM('VENDOR: x', 'CALLBACK REQUESTED: y')], [RESIDENT_TAG, SUM('RESIDENT: x', 'CALLBACK REQUESTED: y')], [PROSPECT_CALL, SUM('PROSPECT: x', 'Send tour link')]];
  const plain = loadHelpers(LIVE);
  for (const [m, s] of all) {
    const a = await post(off, m, s), b = await post(plain, m, s);
    assert.deepEqual(a, b);
    assert.doesNotMatch(JSON.stringify(a), /D-20261216-04/);
  }
});
