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
const EXPORTS = 'nonLeadCallerClassify_, nonLeadCallerKindFromText_, nonLeadCallerKind_, NONLEAD_CALLERS_ON_, PROPERTIES, classifyNonLeadCall_, currentResidentCall_, postLeadToDashboard, commitAssistantReply, interceptAfterUserTurn_, buildTurnSystemHints, buildCallSummaryPrompt_, leoPromisedCallback_, stripImmigrationStatus_, noteLeoCallStart_, residentAnswerToLeo_, immigrationNotResidentHint_, prospectStaffWords_, isMaintenanceCall';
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
const WRONG_EN = [U('Hello?'), A('Hello, this is the AI leasing assistant for Mattgab Management at North Mountain Foothills. Are you calling about an apartment?'), U("Oh no, sorry, wrong number."), A('No problem. Have a good day. Goodbye.')];
const WRONG_STUTTER = [U('Ok.'), A('How can I help you today?'), U("I'm at the wrong wrong number."), A('No problem! What number were you trying to reach?'), U('I meant wrong number.')];
const WRONG_ES = [U('Hola, buenas tardes.'), A('Hola, gracias por llamar a North Mountain Foothills. En que puedo ayudarle?'), U('Perdon, me equivoque de numero.')];
const WRONG_BUT_PROSPECT = [U("Sorry, I think I have the wrong number. I'm looking for a two bedroom apartment."), A('You have the right place for that. We have two bedrooms at North Mountain Foothills.'), U('Great, can I tour this week?')];
const NOT_WRONG = [U('Is this the leasing office?'), A('Yes it is.'), U("Great, it's not the wrong number then. I had a question about my invoice."), A('I can take a message for the office.')];
const NOTHING_WRONG = [U('I am calling about my account.'), A('Of course, can I get your name?'), U("It's nothing wrong, I just got confused about the payment."), A('No problem.')];
const VENDOR_INV = [U("I'd like to speak to the manager regarding invoices and statements."), A('Of course. Before I give you the office number, can I get your first name?'), U('Dave.'), A('Thanks Dave. What would you like me to tell the team?'), U('We would like a callback.')];
const VENDOR_PITCH = [U('You may be missing out on customers searching for your business.'), A('I can take a message for the office. What is it about?'), U('A marketing opportunity.')];
const VENDOR_TAG = [U('Hi, my name is Tom. I am with Granite Asphalt and we have leftover material from a job next door.'), A('I can take a message for the team.'), U('Call me at this number.')];
// R-B: the same calls without any call back request (retag happens) and with one (never retagged)
const VENDOR_INV_NOCB = [U('Hi, I have a question about the invoices and statements we sent.'), A('Of course. Can I get your first name?'), U('Dave.'), A('Thanks Dave. What would you like me to tell the team?'), U('Just the invoice number, thanks.')];
const VENDOR_TAG_NOCB = [U('Hi, my name is Tom. I am with Granite Asphalt and we have leftover material from a job next door.'), A('I can take a message for the team.'), U('That is all, thanks.')];
// RESIDENT_ASK asks to speak with someone: main already saves it with CALLBACK REQUESTED first. RESIDENT_TAG only passes a word along (no call back).
const RESIDENT_ASK = [U('Hi, I need to speak with someone about my account.'), A('Can I get your first name?'), U('Lena, I am in building B.'), A('Thanks Lena. I will pass that to the team.')];
const RESIDENT_TAG = [U('Hi, this is Lena in building B. I just wanted to let the team know about my account.'), A('Thanks Lena. I will pass that to the team.'), U('That is all, thank you.')];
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
  assert.equal(K(on, 'Sorry, I&#039;m at the wrong number', ''), 'wrong_number');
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
    assert.match(b.ai_action, /^NON-LEAD \(wrong number\): not a sales lead\. /);   // R2: the call's own action text is kept after the prefix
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
  for (const [msgs, sum] of [[VENDOR_INV_NOCB, SUM('MESSAGE: Unknown caller at NMFA asking for manager regarding invoices and statements.', 'Take a message for the office')], [VENDOR_PITCH, SUM('MESSAGE: Unknown caller, possible vendor or marketing pitch, wants to leave a message about business opportunity.', 'Take a message for the office')], [VENDOR_TAG_NOCB, SUM('VENDOR: Tom with Granite Asphalt offering leftover material', 'Pass the message to facilities')]]) {
    const a = await post(off, msgs, sum);
    assert.equal(a.status, 'new');
    const b = await post(on, msgs, sum);
    assert.equal(b.status, 'vendor');
    assert.match(String(b.notes || b.summary || ''), /(^|\n)NON-LEAD \(vendor or service company, D-20261216-04\)\. VENDOR CALL\. Not a sales lead\. No lead texts\./);
    assert.match(b.ai_action, /^NON-LEAD \(vendor call\): not a sales lead\. Pass the message to the office\./);
  }
});
test('D-20261216-04 resident by summary tag: OFF new, ON resident for Viola', async () => {
  const sum = SUM('RESIDENT: Lena at NMFA needs to speak with someone about her account.', 'Pass the message to the office');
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

// ===== Code detective review fixes (R1 protect list, R2 callback) =====
// Probes from /workspace/cd-review-D-20261216-04/probes/probe.php and probe2.php (copied into the package, tests/cd-probes), made-up phrases only.
const PROBE1 = [["Hi, sorry I called the wrong number earlier, I am calling about the property on Aster","OTHER: caller asked about property",""],["Hi I think I dialed the wrong number before. Is this North Mountain Foothills? My sister lives there","OTHER: caller",""],["Hello, can you tell me the pet policy? Sorry if this is the wrong number","MESSAGE: pets",""],["Do you accept dogs? I may have the wrong number","OTHER: x",""],["I am looking at your listing on Zillow. Wrong number? no","OTHER: x",""],["I need housing for my family, we got evicted. Is this the right place? wrong number maybe","OTHER: x",""],["Yes I want to rent","MESSAGE: Caller is from a cleaning company wants to speak to the manager about services",""],["I have an invoice question","MESSAGE: Caller asked about an invoice for their rent",""],["hi I want to know if you have any openings, my sales job moved me here","OTHER: sales rep relocating wants openings",""],["Is this the leasing office? I got a call from this number","OTHER: Caller reached by mistake",""],["no hablo ingles, numero equivocado? busco casa","OTHER: x",""],["numero equivocado","RESIDENT: tenant",""],["yes I live there, my rent is late, I want to apply for a transfer","RESIDENT: resident",""],["I am a vendor of cleaning and I also need a place for my mom","VENDOR: vendor",""],["hello","VENDOR: Caller wanted to rent a unit",""],["I would like to move to Phoenix","VENDOR: x",""],["I lost my job, and I was told to call about assistance with rent","MESSAGE: caller from a program, vendor payment for rent",""],["I called by accident, hello? I would like info about the community","OTHER: x",""],["we are interested in the community","OTHER: wrong place call",""],["Is this Windsong? I wanted a two bed","OTHER: marketing pitch for a two bedroom",""],["My landlord told me to call - I am looking for an affordable home","MESSAGE: x","solicitation of a flyer"],["hello hello","MESSAGE: Caller wanted information about business owners account?",""]];
const PROBE2 = ["Perdon, me equivoque de numero, quiero rentar un apartamento","Perdon, numero equivocado? quiero informacion sobre las rentas","Hola, llame por error, me gustaria saber el precio de la renta","Hola me equivoque pero estoy interesada en un departamento de dos recamaras","Hola llame por error, necesito vivienda para mi familia","Sorry I called by mistake, I want to rent an apartment","Sorry, wrong number, I would like to rent something there","wrong number sorry, what are your move in specials and rent","I dialed the wrong number first, now I want information about your community","wrong number. do you take pets","wrong number. is there a lease option","I misdialed earlier, I am looking at a unit on Zillow"];
const PAIRS = [["rent","renta"],["rent","rentar"],["rent","alquiler"],["rental","alquilar"],["lease","arrendamiento"],["lease","contrato"],["apartment","apartamento"],["apartment","departamento"],["apartments","apartamentos"],["apt","apto"],["unit","unidad"],["condo","condominio"],["house","casa"],["housing","vivienda"],["home","hogar"],["place to live","lugar para vivir"],["room","cuarto"],["bedroom","recamara"],["bedrooms","habitaciones"],["bedroom","habitacion"],["studio","estudio"],["bathroom","bano"],["tour","recorrido"],["visit","visitar"],["showing","mostrar"],["appointment","cita"],["see the apartment","ver el apartamento"],["apply","aplicar"],["applying","aplicando"],["application","solicitud"],["application","aplicacion"],["applicant","solicitante"],["move in","mudarme"],["moving","mudanza"],["relocating","reubicando"],["available","disponible"],["availability","disponibilidad"],["vacancy","vacante"],["openings","vacantes"],["listing","anuncio"],["ad","letrero"],["flyer","volante"],["sign","cartel"],["zillow","zillow"],["info","info"],["information","informacion"],["interested","interesado"],["interested","interesada"],["community","comunidad"],["neighborhood","vecindario"],["property","propiedad"],["pets","mascotas"],["pet","mascota"],["dog","perro"],["cat","gato"],["eviction","desalojo"],["evicted","desalojado"],["family","familia"],["kids","ninos"],["affordable","accesible"],["affordable","economico"],["income","ingresos"],["credit","credito"],["background check","antecedentes"],["deposit","deposito"],["fee","cuota"],["price","precio"],["pricing","precios"],["cost","costo"],["how much","cuanto cuesta"],["special","oferta"],["discount","descuento"],["floor plan","plano"],["parking","estacionamiento"],["laundry","lavanderia"],["amenities","amenidades"],["utilities","servicios"],["section 8","seccion 8"],["voucher","vale"],["vouchers","vales"],["waitlist","lista de espera"],["waiting list","lista de espera"],["caseworker","trabajador social"],["housing program","programa de vivienda"],["leasing office","oficina de renta"],["leasing","arrendar"],["office hours","horario de oficina"],["call me back","llamenme"],["call back","devolver la llamada"],["callback","regresar la llamada"],["do you take pets","aceptan mascotas"],["do you have","tienen"],["is there","hay"],["how many","cuantos"],["what is the rent","cual es la renta"],["move in specials","ofertas de mudanza"],["sister","hermana"],["brother","hermano"],["friend","amigo"],["mom","mama"],["dad","papa"],["son","hijo"],["daughter","hija"],["husband","esposo"],["wife","esposa"],["hud","hud"],["income requirements","requisitos de ingresos"]];
test('D-20261216-04 R1: probe.php, every prospect-like call is NOT tagged (only invoice 7, plain wrong number 11 and the business-owners pitch 21 are)', () => {
  const bad = [];
  PROBE1.forEach((c, i) => { const want = ({ 7: 'vendor', 11: 'wrong_number', 21: 'vendor' })[i] || null; const got = K(on, c[0], c[1], c[2]); if (got !== want) bad.push(i + '=' + got); });
  assert.deepEqual(bad, []);
});
test('D-20261216-04 R1: probe2.php, English and Spanish rent / price / pets / Zillow / community / lease are NOT tagged', () => {
  assert.equal(PROBE2.length, 12);
  assert.deepEqual(PROBE2.map((c, i) => [i, K(on, c, 'OTHER: x')]).filter(x => x[1] !== null), []);
});
test('D-20261216-04 R1: Spanish parity, every English protect word alone and its Spanish partner alone keep a wrong number call from being tagged', () => {
  assert.ok(PAIRS.length >= 100);
  assert.deepEqual(PAIRS.filter(p => K(on, 'sorry wrong number ' + p[0], '') !== null).map(p => p[0]), []);
  assert.deepEqual(PAIRS.filter(p => K(on, 'perdon numero equivocado ' + p[1], '') !== null).map(p => p[1]), []);
  assert.equal(PAIRS.filter(p => !String(p[1]).trim()).length, 0);
});
test('D-20261216-04 R1: plain wrong numbers are still tagged; word caps; summary-only rule needs a short call', () => {
  for (const c of ['Sorry, wrong number.', 'Oops, I called by mistake, sorry.', 'Perdon, numero equivocado.', 'Hello? Hello? I think I have the wrong number, sorry to bother you']) assert.equal(K(on, c, 'OTHER: x'), 'wrong_number', c);
  assert.equal(K(on, 'Hello? I was trying to reach my pharmacy, wrong number, sorry', 'OTHER: x'), null);   // R-A: words left over = not tagged
  assert.equal(K(on, 'sorry '.repeat(41) + ' wrong number', ''), null);
  assert.equal(K(on, 'sorry '.repeat(37) + ' wrong number', ''), 'wrong_number');
  assert.equal(K(on, 'sorry '.repeat(26), 'OTHER: Caller reached wrong number'), null);
  assert.equal(K(on, 'sorry '.repeat(25), 'OTHER: Caller reached wrong number'), 'wrong_number');
  assert.equal(K(on, 'we are interested in the community', 'OTHER: wrong place call'), null);
  assert.equal(K(on, 'any openings', 'OTHER: sales rep relocating wants openings'), null);
  assert.equal(K(on, 'ok', 'OTHER: Wrong number but the caller stayed on the line and asked about the community'), null);
  assert.equal(K(on, 'Por favor hable o ingrese el numero de confirmacion en el teclado. Buzon de voz. ' + 'x '.repeat(40), 'OTHER: Wrong number, a recording answered'), 'wrong_number');
  assert.equal(K(on, 'I was calling about contact information for my billing', 'MESSAGE: invoice and statements question, vendor'), 'vendor');
  assert.equal(K(on, 'I need information', 'MESSAGE: vendor invoice'), null);
  for (const c of ['Perdon, me equivoque de numero, quiero rentar un apartamento', 'Hola, llame por error, me gustaria saber el precio de la renta', 'Hola llame por error, necesito vivienda para mi familia']) assert.equal(K(on, c, 'OTHER: x'), null, c);
});
test('D-20261216-04 R2: a wrong number is never tagged when a call back was asked for, and the call back is not wiped', async () => {
  assert.equal(K(on, 'wrong number, please call this number back', ''), null);
  assert.equal(K(on, 'ok', 'OTHER: Unknown caller initially reached wrong number', 'Unresolved, no information captured, call this number back'), null);
  assert.equal(K(on, 'Can place an order for?', 'Unknown caller initially reached wrong number but stayed on the line. After clarification about leasing services, the caller said Go ahead', 'Unresolved, call this number back'), null);
  assert.equal(K(on, 'wrong number', 'OTHER: Caller reached wrong number', 'CALLBACK REQUESTED: caller asked to speak to someone'), null);
  assert.equal(on.nonLeadCallerKindFromText_('wrong number', 'OTHER: Caller reached wrong number', '', false, true), null);   // Leo promised a call back
  assert.equal(K(on, 'wrong number', 'OTHER: Caller reached wrong number', 'Follow up - no name captured. Call back to confirm this was resolved.'), 'wrong_number');   // stock action
  assert.equal(K(on, 'wrong number', 'OTHER: Caller reached wrong number', 'No callback needed, no follow-up'), 'wrong_number');
  assert.equal(K(on, 'invoices please, call us back', 'MESSAGE: caller asked about an invoice', 'CALLBACK REQUESTED: invoice'), 'vendor');   // vendor calls keep their call back in the action
  // whole call through postLeadToDashboard
  // Leo's own promise is only read when LEO_IMMIGRATION_NOT_RESIDENT is true (not set on Railway today); the callback words in the caller's lines, summary and action work without it.
  const onP = loadHelpers(Object.assign({}, LIVE, { LEO_NONLEAD_CALLERS: 'true', LEO_IMMIGRATION_NOT_RESIDENT: 'true' }));
  const cb = await post(onP, [U('Sorry, wrong number.'), A('No problem. I will pass your message to Viola and she will call you back at this number.'), U('Ok thanks.')], OTHER_BRIEF);
  assert.equal(cb.status, 'new');
  assert.doesNotMatch(String(cb.notes || cb.summary || ''), /D-20261216-04/);
  const cb2 = await post(on, WRONG_EN, SUM('OTHER: Unknown caller initially reached wrong number', 'Unresolved, call this number back'));
  assert.equal(cb2.status, 'new');
  assert.match(cb2.ai_action, /call this number back/);
  const keep = await post(on, WRONG_EN, SUM('OTHER: Caller reached wrong number', 'Follow up - no name captured. Call back to confirm this was resolved.'));
  assert.equal(keep.status, 'spam');
  assert.match(keep.ai_action, /^NON-LEAD \(wrong number\): not a sales lead\. Follow up - no name captured\. Call back to confirm this was resolved\./);
});
test('D-20261216-04 R1: a resident who gives a unit number is not tagged by this rule (doubt, the live summary-tag rules still stop the texts)', async () => {
  const c = [U('Hi, I need to speak with someone about my account.'), A('Can I get your first name?'), U('Lena, unit B12.'), A('Thanks Lena. I will pass that to the team.')];
  const p = await post(on, c, SUM('RESIDENT: Lena at NMFA, unit B12, needs to speak with someone about her account.', 'CALLBACK REQUESTED: account question'));
  assert.equal(p.status, 'new');
});


// ===== ROUND 3 (Code detective): R-A the wrong-number rule is structural; R-B no vendor or resident retag when a call back was asked for =====
// Code detective's probe-r2.php: 61 English/Spanish pairs (made-up phrases). exp: P = prospect-ish (never tagged), M = call back (never tagged), N = a true non-lead (may be tagged).
const PROBE_R2 = [{"label":"A1 wn+rent apt","en":"Sorry I called by mistake, I want to rent an apartment","es":"Perdon, llame por error, quiero rentar un apartamento","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"A2 wn+somewhere to live","en":"Wrong number, but I am looking for somewhere to live","es":"Numero equivocado, pero busco donde vivir","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"A3 wn+roof","en":"Oops wrong number. Actually I need a roof over my head for me and my kids","es":"Ay, numero equivocado. Necesito un techo para mis hijos y para mi","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"A4 wn+cheap","en":"Sorry wrong number, do you have anything cheap","es":"Perdon numero equivocado, tienen algo barato","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"A5 wn+how much monthly","en":"Wrong number sorry, what is it per month","es":"Numero equivocado, cuanto es por mes","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"A6 wn+cost","en":"I dialed the wrong number but how much does it cost","es":"Marque el numero equivocado pero cuanto cuesta","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"A7 wn+section eight","en":"Wrong number. Do you take section eight","es":"Numero equivocado. Aceptan seccion ocho","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"A8 wn+hud","en":"I misdialed. Do you accept HUD","es":"Marque mal. Aceptan HUD","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"A9 wn+move out","en":"Wrong number. I want to move out of my parents house soon","es":"Numero equivocado. Quiero salir de la casa de mis padres pronto","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"A10 wn+tell me more","en":"Wrong number, but tell me more about what you offer","es":"Numero equivocado, pero digame mas de lo que ofrecen","sum":"OTHER: Caller reached wrong number then asked what we offer","act":"","exp":"P"},{"label":"A11 wn+do you have space","en":"Wrong number sorry, do you have any space","es":"Numero equivocado, tienen espacio","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"A12 wn+senior","en":"Wrong number. Is this a senior place","es":"Numero equivocado. Es un lugar para personas mayores","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"A13 wn+my brother","en":"Called by mistake, but my brother needs a place close to work","es":"Llame por error, pero mi hermano necesita un lugar cerca del trabajo","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"A14 wn+credit","en":"Wrong number sorry, is there a credit check","es":"Numero equivocado, hacen revision de credito","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"A15 wn+when can I see it","en":"Wrong number, when can I come by","es":"Numero equivocado, cuando puedo pasar","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"A16 wn+emergency housing","en":"Mistake, we lost our home in a fire and need somewhere now","es":"Fue un error, perdimos nuestra casa en un incendio y necesitamos un lugar ahora","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"B1 contractor+needs place","en":"I am a contractor, I also need a place to live in the area","es":"Soy contratista, tambien necesito un lugar donde vivir en la zona","sum":"VENDOR: contractor","act":"","exp":"P"},{"label":"B2 vendor employee relocating","en":"My company is relocating me and I would like to know what you have","es":"Mi empresa me esta mudando y quisiera saber que tienen","sum":"VENDOR: Caller from a company","act":"","exp":"P"},{"label":"B3 vendor summary but caller wants a place","en":"I want to live there","es":"Quiero vivir ahi","sum":"VENDOR: Caller wanted to live at the property","act":"","exp":"P"},{"label":"B4 sales rep prospect","en":"I am a sales rep and I am moving to Phoenix next month","es":"Soy representante de ventas y me mudo a Phoenix el proximo mes","sum":"OTHER: sales rep relocating wants options","act":"","exp":"P"},{"label":"C1 invoice+tour","en":"I have an invoice from my mover, and I want to tour","es":"Tengo una factura de mi mudanza y quiero un recorrido","sum":"MESSAGE: Caller asked about an invoice","act":"","exp":"P"},{"label":"C2 invoice from old landlord","en":"My old landlord sent me an invoice and I am looking for a new place","es":"Mi antiguo arrendador me mando una factura y busco un lugar nuevo","sum":"MESSAGE: caller mentioned an invoice","act":"","exp":"P"},{"label":"C3 invoice but no housing word","en":"I got an invoice and I would like to talk to someone about the next step to join","es":"Recibi una factura y quisiera hablar con alguien sobre el siguiente paso para unirme","sum":"MESSAGE: Caller asked about an invoice","act":"","exp":"P"},{"label":"C4 true invoice","en":"I would like to speak to the manager regarding invoices and statements","es":"Quisiera hablar con el gerente sobre facturas y estados de cuenta","sum":"MESSAGE: Caller asking for manager regarding invoices and statements","act":"CALLBACK REQUESTED: invoices","exp":"N"},{"label":"D1 own business+bedroom","en":"I own a business and I want a two bedroom","es":"Tengo un negocio y quiero un departamento de dos recamaras","sum":"MESSAGE: business owner","act":"","exp":"P"},{"label":"D2 business+live","en":"I run a small business and I am looking to live closer to it","es":"Tengo un negocio pequeno y busco vivir mas cerca","sum":"MESSAGE: business owner account","act":"","exp":"P"},{"label":"D3 business no housing word","en":"I have a business and my employee wants to join your community","es":"Tengo un negocio y mi empleado quiere unirse a su comunidad","sum":"MESSAGE: business owner","act":"","exp":"P"},{"label":"E1 someone pitched me","en":"Someone pitched your place to me and I am interested","es":"Alguien me hablo de su lugar y me interesa","sum":"OTHER: marketing pitch","act":"","exp":"P"},{"label":"E2 saw a pitch online","en":"I saw your marketing and I want to know about prices","es":"Vi su publicidad y quiero saber los precios","sum":"OTHER: caller responding to marketing pitch","act":"","exp":"P"},{"label":"E3 pitch no housing word","en":"I saw your promotion and want to take advantage of the special","es":"Vi su promocion y quiero aprovechar la oferta","sum":"OTHER: marketing offer","act":"","exp":"P"},{"label":"E4 true pitch","en":"You may be missing out on customers searching for your business","es":"Podria estar perdiendo clientes que buscan su negocio","sum":"MESSAGE: marketing pitch for business","act":"","exp":"N"},{"label":"F1 plain wn","en":"Wrong number","es":"Numero equivocado","sum":"OTHER: Caller reached wrong number","act":"","exp":"N"},{"label":"F2 sorry","en":"Oh sorry","es":"Ay perdon","sum":"OTHER: Caller reached wrong number","act":"","exp":"N"},{"label":"F3 hello only","en":"Hello","es":"Hola","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"F4 hello hello","en":"Hello hello are you there","es":"Hola hola esta ahi","sum":"OTHER: caller said hello, no information captured","act":"","exp":"P"},{"label":"F5 short ask","en":"Who is this","es":"Quien habla","sum":"OTHER: Caller reached wrong place","act":"","exp":"N"},{"label":"F6 yes please","en":"Yes please","es":"Si por favor","sum":"OTHER: Caller reached wrong number but said yes please when offered help","act":"","exp":"P"},{"label":"F7 ok go ahead","en":"Ok go ahead","es":"Ok adelante","sum":"OTHER: Caller reached wrong number, stayed on the line","act":"","exp":"P"},{"label":"F8 short wn+callback","en":"Wrong number but call me","es":"Numero equivocado pero llamenme","sum":"OTHER: wrong number","act":"","exp":"M"},{"label":"F9 short wn + spanish word in EN call","en":"Wrong number","es":"Equivocado","sum":"OTHER: Caller reached wrong number","act":"","exp":"N"},{"label":"F10 hang up","en":"Hello? Hello?","es":"Bueno? Bueno?","sum":"OTHER: call dropped, no information captured","act":"","exp":"P"},{"label":"G1 my daughter","en":"My daughter is a student and needs a spot near the college","es":"Mi hija es estudiante y necesita un lugar cerca de la universidad","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G2 spot","en":"Wrong number, do you have a spot for us","es":"Numero equivocado, tienen lugar para nosotros","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G3 stay","en":"Wrong number sorry, we need somewhere to stay this month","es":"Numero equivocado, necesitamos donde quedarnos este mes","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G4 rooms ES","en":"Wrong number, is there a room","es":"Numero equivocado, hay un cuarto","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G5 move","en":"Wrong number, we want to move here","es":"Numero equivocado, queremos venir a vivir aqui","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G6 lease","en":"Sorry wrong number, how long is the lease","es":"Perdon numero equivocado, de cuanto es el contrato","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G7 qualify","en":"Wrong number, what do I need to qualify","es":"Numero equivocado, que necesito para calificar","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G8 requirements","en":"Mistake. What are the requirements","es":"Fue un error. Cuales son los requisitos","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G9 low income","en":"Wrong number. Is this low income","es":"Numero equivocado. Es para bajos ingresos","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G10 utilities","en":"Wrong number sorry. Are utilities included","es":"Numero equivocado. Incluye los servicios","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G11 parking","en":"Wrong number, is there parking","es":"Numero equivocado, hay estacionamiento","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G12 laundry","en":"Wrong number, do you have laundry","es":"Numero equivocado, tienen lavanderia","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G13 gated","en":"Wrong number, is it a safe gated area","es":"Numero equivocado, es una zona segura con porton","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G14 disabled","en":"Wrong number, do you have accessible ground floor","es":"Numero equivocado, tienen planta baja accesible","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G15 service animal","en":"Wrong number, I have a service animal","es":"Numero equivocado, tengo un animal de servicio","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G16 kids","en":"Wrong number, are kids allowed","es":"Numero equivocado, permiten ninos","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G17 smoking","en":"Wrong number, is smoking allowed","es":"Numero equivocado, se permite fumar","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G18 language","en":"Wrong number. Does anyone speak Spanish there","es":"Numero equivocado. Alguien habla ingles ahi","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G19 rates","en":"Wrong number, what are your rates","es":"Numero equivocado, cuales son sus tarifas","sum":"OTHER: Brief call","act":"","exp":"P"},{"label":"G20 sq ft","en":"Wrong number, how big are they","es":"Numero equivocado, que tan grandes son","sum":"OTHER: Brief call","act":"","exp":"P"}];
const PAIRS3 = [["rent","renta"],["rent","rentar"],["rent","alquiler"],["rental","alquilar"],["lease","arrendamiento"],["lease","contrato"],["apartment","apartamento"],["apartment","departamento"],["apartments","apartamentos"],["apt","apto"],["unit","unidad"],["condo","condominio"],["house","casa"],["housing","vivienda"],["home","hogar"],["place to live","lugar para vivir"],["room","cuarto"],["bedroom","recamara"],["bedrooms","habitaciones"],["bedroom","habitacion"],["studio","estudio"],["bathroom","bano"],["tour","recorrido"],["visit","visitar"],["showing","mostrar"],["appointment","cita"],["see the apartment","ver el apartamento"],["apply","aplicar"],["applying","aplicando"],["application","solicitud"],["application","aplicacion"],["applicant","solicitante"],["move in","mudarme"],["moving","mudanza"],["relocating","reubicando"],["available","disponible"],["availability","disponibilidad"],["vacancy","vacante"],["openings","vacantes"],["listing","anuncio"],["ad","letrero"],["flyer","volante"],["sign","cartel"],["zillow","zillow"],["info","info"],["information","informacion"],["interested","interesado"],["interested","interesada"],["community","comunidad"],["neighborhood","vecindario"],["property","propiedad"],["pets","mascotas"],["pet","mascota"],["dog","perro"],["cat","gato"],["eviction","desalojo"],["evicted","desalojado"],["family","familia"],["kids","ninos"],["affordable","accesible"],["affordable","economico"],["income","ingresos"],["credit","credito"],["background check","antecedentes"],["deposit","deposito"],["fee","cuota"],["price","precio"],["pricing","precios"],["cost","costo"],["how much","cuanto cuesta"],["special","oferta"],["discount","descuento"],["floor plan","plano"],["parking","estacionamiento"],["laundry","lavanderia"],["amenities","amenidades"],["utilities","servicios"],["section 8","seccion 8"],["voucher","vale"],["vouchers","vales"],["waitlist","lista de espera"],["waiting list","lista de espera"],["caseworker","trabajador social"],["housing program","programa de vivienda"],["leasing office","oficina de renta"],["leasing","arrendar"],["office hours","horario de oficina"],["somewhere to live","donde vivir"],["somewhere to stay","donde quedarnos"],["live","vivir"],["living","viviendo"],["new place","lugar nuevo"],["rates","tarifas"],["per month","por mes"],["monthly","mensual"],["how big","que tan grande"],["qualify","calificar"],["requirements","requisitos"],["smoking","fumar"],["gated","porton"],["safe area","zona segura"],["senior","mayores"],["come by","puedo pasar"],["tell me more","digame mas"],["join","unirme"],["sign up","inscribirme"],["next step","siguiente paso"],["speak english","habla ingles"],["ground floor","planta baja"],["wheelchair","silla de ruedas"],["service animal","animal de servicio"],["disabled","discapacidad"],["call me back","llamenme"],["call back","devolver la llamada"],["callback","regresar la llamada"],["do you take pets","aceptan mascotas"],["do you have","tienen"],["is there","hay"],["how many","cuantos"],["what is the rent","cual es la renta"],["move in specials","ofertas de mudanza"],["sister","hermana"],["brother","hermano"],["friend","amigo"],["mom","mama"],["dad","papa"],["son","hijo"],["daughter","hija"],["husband","esposo"],["wife","esposa"],["hud","hud"],["income requirements","requisitos de ingresos"]];
const FILLER_PAIRS = [["sorry","perdon"],["sorry","disculpe"],["sorry","lo siento"],["hello","hola"],["hi","hola"],["oh","ay"],["oops","ups"],["thanks","gracias"],["thank you","gracias"],["bye","adios"],["goodbye","adios"],["good morning","buenos dias"],["good afternoon","buenas tardes"],["my mistake","mi error"],["no problem","no hay problema"],["never mind","no importa"],["sorry to bother you","perdon por la molestia"],["have a good day","que tenga buen dia"],["is this","es este"],["who is this","quien habla"],["what number is this","que numero es este"],["number","numero"],["phone","telefono"],["i think","creo que"],["i have","tengo"],["i called","llame"],["i dialed","marque"],["at","en"],["wrong","equivocado"],["right","correcto"],["meant","quise"]];
test('D-20261216-04 R-A: probe-r2.php, 61 English/Spanish pairs: no prospect or call back is tagged, and English and Spanish always agree', () => {
  const rows = PROBE_R2;
  assert.equal(rows.length, 61);
  const bad = [], diff = [];
  for (const r of rows) {
    const ke = K(on, r.en, r.sum, r.act), ks = K(on, r.es, r.sum, r.act);
    if ((r.exp === 'P' || r.exp === 'M') && (ke || ks)) bad.push(r.label + ' EN=' + ke + ' ES=' + ks);
    if (ke !== ks) diff.push(r.label + ' EN=' + ke + ' ES=' + ks);
  }
  assert.deepEqual(bad, []);
  assert.deepEqual(diff, []);
});
test('D-20261216-04 R-A: a wrong number needs nothing left after the phrase and filler; plain ones are still tagged', () => {
  for (const c of ['Wrong number, sorry', 'Oh sorry, wrong number, thanks, bye', 'Hello? Hello? I think I have the wrong number, sorry to bother you', 'I dialed the wrong number, my mistake', 'Ay perdon, numero equivocado, gracias', 'Hola, creo que tengo el numero equivocado, disculpe la molestia', 'This is not the right number, sorry', 'Hello, who is this? wrong number']) assert.equal(K(on, c, ''), 'wrong_number', c);
  for (const c of ['Wrong number, yes please', 'Wrong number, what time do you close', 'Wrong number but do you take dogs', 'Wrong number, is anyone there who speaks Spanish', 'Numero equivocado, hablan ingles', 'Wrong number, I am looking for Dr Smith', 'Wrong number 555 0123', 'Wrong number. Actually, can I ask something', 'Wrong number but call me', 'Numero equivocado pero llamenme', 'Hi, is this Rosa Pizza? Oh no, sorry, wrong number.']) assert.equal(K(on, c, ''), null, c);
  assert.equal(K(on, 'Yes please', 'OTHER: Caller reached wrong number but said yes please when offered help'), null);
  assert.equal(K(on, 'Hello', 'OTHER: Brief call'), null);
  assert.equal(K(on, 'Oh sorry', 'OTHER: Caller reached wrong number'), 'wrong_number');
});
test('D-20261216-04 R-A: English and Spanish agree: every pair word (132) keeps a wrong number a lead; every filler pair keeps it a wrong number', () => {
  const sp = PAIRS3, fp = FILLER_PAIRS;
  assert.ok(sp.length >= 130 && fp.length >= 20);
  assert.deepEqual(sp.flatMap(p => [p[0], p[1]]).filter(w => K(on, 'sorry wrong number ' + w, '') !== null), []);
  assert.deepEqual(fp.flatMap(p => [p[0], p[1]]).filter(w => K(on, w + ' wrong number ' + w, '') !== 'wrong_number'), []);
});
test('D-20261216-04 R-B: a vendor call that asked for a call back is saved EXACTLY as today (status, summary, action, flag first); the classifier still says vendor with cb for the website', async () => {
  const sums = [[VENDOR_INV, SUM('MESSAGE: Unknown caller at NMFA asking for manager regarding invoices and statements.', 'CALLBACK REQUESTED: invoices and statements')], [VENDOR_TAG, SUM('VENDOR: Tom with Granite Asphalt offering leftover material', 'CALLBACK REQUESTED: pass message to facilities')], [VENDOR_PITCH, SUM('MESSAGE: Unknown caller, possible vendor or marketing pitch, wants to leave a message.', 'CALLBACK REQUESTED: marketing opportunity')]];
  for (const [msgs, sum] of sums) {
    const a = await post(off, msgs, sum), b = await post(on, msgs, sum);
    assert.deepEqual(b, a);   // whole posted lead identical to the switch OFF save (= main today)
    assert.equal(b.status, 'new');
    assert.match(b.ai_action, /^CALLBACK REQUESTED:/);
    assert.doesNotMatch(JSON.stringify(b), /D-20261216-04/);
  }
  const c = on.nonLeadCallerClassify_ ? on.nonLeadCallerClassify_('invoices please, call us back', 'MESSAGE: caller asked about an invoice', 'CALLBACK REQUESTED: invoice') : null;
  assert.ok(c && c.kind === 'vendor' && c.cb === true);
});
test('D-20261216-04 R-B: a resident call that asked for a call back is saved EXACTLY as today (flag first), also when the caller asked in words', async () => {
  const sum = SUM('RESIDENT: Lena at NMFA needs to speak with someone about her account.', 'CALLBACK REQUESTED: account question');
  const a = await post(off, RESIDENT_ASK, sum), b = await post(on, RESIDENT_ASK, sum);
  assert.deepEqual(b, a);
  assert.equal(b.status, 'new');
  assert.match(b.ai_action, /^CALLBACK REQUESTED:/);
  const RES_CB = [U('Hi, I need to speak with someone about my account.'), A('Can I get your first name?'), U('Lena, I am in building B. Please call me back.'), A('Thanks Lena. I will pass that to the team.')];
  const sum2 = SUM('RESIDENT: Lena at NMFA needs to speak with someone about her account.', 'Pass the message to the office');
  const a2 = await post(off, RES_CB, sum2), b2 = await post(on, RES_CB, sum2);
  assert.deepEqual(b2, a2);   // the caller's own words ask for a call back: no retag even though the action has no flag
  const a3 = await post(off, RESIDENT_TAG, sum2), b3 = await post(on, RESIDENT_TAG, sum2);
  assert.equal(a3.status, 'new');
  assert.equal(b3.status, 'resident');   // no call back asked: still retagged
});
test('D-20261216-04 R-B: without a call back request the vendor retag still happens', async () => {
  const v = await post(on, VENDOR_INV_NOCB, SUM('MESSAGE: Unknown caller asking for manager regarding invoices.', 'Take a message for the office'));
  assert.equal(v.status, 'vendor');
});

test('D-20261216-04 round 3 review: "place" is not filler; asking whether this is the right place keeps a call a lead (English and Spanish)', () => {
  for (const [en, es, sum] of [['wrong number, is this the right place?', 'numero equivocado, es este el lugar correcto?', ''], ['Is this the place', 'Es este el lugar', 'OTHER: Caller reached wrong number']]) {
    for (const sm of [sum, 'OTHER: Caller reached wrong number']) { assert.equal(K(on, en, sm), null, en); assert.equal(K(on, es, sm), null, es); }
  }
  assert.equal(K(on, 'I dialed the wrong place', ''), 'wrong_number');
});
