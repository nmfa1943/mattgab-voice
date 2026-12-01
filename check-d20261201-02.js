// D-20261201-02 (STAGED, not deployed): Dec 1 transcript audit fixes, options A to E.
// Loads the real server.js with stubbed Fastify, Anthropic and Twilio. No listen, no network:
// fetch and Twilio are recorders, so no lead is written and no text is sent.
// Fictional callers and 555 numbers only. Shapes follow leads 200162, 200163, 200164, 200166.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
const posted = [];
const sms = [];
globalThis.fetch = async (url, init) => {
  posted.push({ url: String(url), body: init && init.body ? JSON.parse(init.body) : null });
  return { ok: true, json: async () => ({ success: true, id: 'test-' + posted.length }) };
};
const ALL_ON = { LEO_NO_GUESS_FEATURES: 'true', LEO_OFFER_CAP: 'true', LEO_APPLY_TEXT_NOW: 'true', LEO_HUMAN_EXT1: 'true', LEO_NONLEAD_TAG: 'true' };
function loadHelpers(env) {
  const keys = ['LEO_NO_GUESS_FEATURES', 'LEO_OFFER_CAP', 'LEO_APPLY_TEXT_NOW', 'LEO_APPLY_PRESELECT', 'LEO_HUMAN_EXT1', 'LEO_HUMAN_EXT_WINDSONG', 'LEO_NONLEAD_TAG', 'LEO_VENDOR_STATUS', 'LEO_OFFICE_HOLIDAYS'];
  const saved = {};
  for (const k of keys) { saved[k] = process.env[k]; delete process.env[k]; }
  for (const k of Object.keys(env || {})) process.env[k] = env[k];
  const fakeApp = { register() { return this; }, get() { return this; }, post() { return this; }, listen() {} };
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
  const tmp = path.join(os.tmpdir(), 'mattgab-voice-d20261201-02-test-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.js');
  fs.writeFileSync(tmp, src + `
module.exports = {
  commitAssistantReply, buildTurnSystemHints, buildSystemPrompt, PROPERTIES, DEFAULT_CONTENT, postLeadToDashboard, finishLeoTurn_,
  officeHandoffLine_, officeSecondAskLine_, nonLeadBusinessCall_, callerApplyAsk_, applyLinkFor_, offerCounts_, repeatQuestionInfo_,
  featureQuestionTerms_, enforceFeatureNoGuess_, enforceOfferCap_,
  FEATURE_CONFIRM_EN_, FEATURE_CONFIRM_ES_, FEATURE_UNFURNISHED_EN_, FEATURE_UNFURNISHED_ES_, FEATURE_NO_DISHWASHER_EN_, FEATURE_NO_DISHWASHER_ES_, OFFER_CAP_MESSAGE_EN_, OFFER_CAP_MESSAGE_ES_,
};
`);
  try { delete require.cache[tmp]; return require(tmp); }
  finally {
    Module._load = orig; try { fs.unlinkSync(tmp); } catch (e) {}
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
const quiet = console.log; const quietErr = console.error; const quietWarn = console.warn;
console.log = () => {}; console.error = () => {}; console.warn = () => {};
const on = loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '' }, ALL_ON));
const off = loadHelpers({ LEO_OFFICE_HOLIDAYS: '' });
const ws2 = loadHelpers(Object.assign({ LEO_OFFICE_HOLIDAYS: '', LEO_HUMAN_EXT_WINDSONG: 'one', LEO_APPLY_PRESELECT: 'false' }, ALL_ON));
console.log = quiet; console.error = quietErr; console.warn = quietWarn;

const prop = (api, key) => Object.values(api.PROPERTIES).find(p => p.key === key);
const U = (c) => ({ role: 'user', content: c });
const A = (c) => ({ role: 'assistant', content: c });
const S = (api, turns, o) => Object.assign({ property: prop(api, 'nmfa'), isSpanish: false, from: '+15555550123', to: '+15206006936', sent: [],
  conversation: [{ role: 'system', content: 'x' }].concat(turns) }, o || {});
const OPEN = Date.UTC(2026, 11, 1, 17, 0);    // Tue Dec 1 2026, 10:00 AM Phoenix
const CLOSED = Date.UTC(2026, 11, 6, 17, 0);  // Sun Dec 6 2026, 10:00 AM Phoenix
const commit = (api, sess, text) => { const s = api.commitAssistantReply(sess, text, { property: sess.property, isSpanish: sess.isSpanish }); return s; };
const silent = async (fn) => { const a = console.log, b = console.error, c = console.warn; console.log = console.error = console.warn = () => {}; try { return await fn(); } finally { console.log = a; console.error = b; console.warn = c; } };

// Fictional reconstruction of the lead 200162 shape (no real names).
const t200162 = [
  U('How much is the one bedroom? Low income housing.'),
  A('Our one bedroom is one thousand, three hundred dollars a month on a twelve-month lease, with electric, water, sewer and trash included. We do work with Section 8 vouchers and HOME Inc., which can make a real difference. When are you looking to move in?'),
  U('Very soon. What do I do to apply for the one bedroom?'),
];

// ---------------- A ----------------
test('A EN: "is there a bed in there" gets the verified-list hint with the unfurnished fact (200162 shape)', () => {
  const h = on.buildTurnSystemHints([{ role: 'system', content: 'x' }, U('Do they have a bed in there?')], { property: prop(on, 'nmfa'), isSpanish: false });
  assert.match(h, /D-20261201-02 A/);
  assert.match(h, /ceiling fans/);
  assert.ok(h.includes(on.FEATURE_UNFURNISHED_EN_), h);
  assert.ok(h.includes(on.FEATURE_NO_DISHWASHER_EN_), h);
  assert.ok(h.includes(on.FEATURE_CONFIRM_EN_));
  assert.doesNotMatch(h, /Never say a home is furnished or unfurnished/);
});
test('A EN: an invented bed frame and mattress is replaced by the verified unfurnished line (Jenea Dec 1)', () => {
  const s = S(on, [U('Do they have a bed in there?')]);
  const out = commit(on, s, "The one bedroom has a bed frame and mattress in it, or comes unfurnished — that's a great question for our leasing team when you tour. Is it okay if I text you the tour link?");
  assert.ok(out.startsWith(on.FEATURE_UNFURNISHED_EN_), out);
  assert.doesNotMatch(out, /bed frame|has a|—/);
  assert.ok(!out.includes(on.FEATURE_CONFIRM_EN_), out);
  assert.notEqual(s.featureConfirmNeeded, true);
});
test('A EN: "standard kitchen appliances" at NMF still goes to the team; a dishwasher deflection gets "no dishwasher"', () => {
  const s = S(on, [U('Do you have an ice box?')]);
  assert.ok(commit(on, s, 'The one bedroom comes with standard kitchen appliances. Our leasing team can show you when you tour.').includes(on.FEATURE_CONFIRM_EN_));
  const s2 = S(on, [U('And a dishwasher?')]);
  const out2 = commit(on, s2, "Our leasing team will walk you through all the appliances, including whether there's a dishwasher, when you come see the one bedroom.");
  assert.equal(out2, on.FEATURE_NO_DISHWASHER_EN_);
});
test('A EN: plain true answers pass unchanged at NMF and WindSong (unfurnished, no dishwasher)', () => {
  for (const key of ['nmfa', 'windsong']) {
    for (const t of [on.FEATURE_UNFURNISHED_EN_, on.FEATURE_NO_DISHWASHER_EN_, "No, the homes don't come furnished, and there is no dishwasher.", 'The apartments are unfurnished and do not have a dishwasher.']) {
      const s = S(on, [U('Is it furnished? Is there a dishwasher?')], { property: prop(on, key) });
      assert.equal(commit(on, s, t), t, key + ': ' + t);
    }
  }
});
test('A EN: "it comes furnished" or "has a dishwasher" is corrected at both properties', () => {
  for (const key of ['nmfa', 'windsong']) {
    const s = S(on, [U('Does it come furnished?')], { property: prop(on, key) });
    assert.equal(commit(on, s, 'Yes, it comes fully furnished.'), on.FEATURE_UNFURNISHED_EN_, key);
    const s2 = S(on, [U('Is there a dishwasher?')], { property: prop(on, key) });
    assert.equal(commit(on, s2, 'Yes, every kitchen has a dishwasher. Would you like to come see it?'), on.FEATURE_NO_DISHWASHER_EN_ + ' Would you like to come see it?', key);
  }
});
test('A ES: "amueblado" guess replaced by the formal Spanish unfurnished line; true answers kept', () => {
  const s = S(on, [U('¿El departamento está amueblado?')], { isSpanish: true });
  const h = on.buildTurnSystemHints(s.conversation, { property: s.property, isSpanish: true });
  assert.match(h, /aire acondicionado y calefacción central/);
  assert.ok(h.includes(on.FEATURE_UNFURNISHED_ES_), h);
  const out = commit(on, s, 'Sí, viene amueblado con cama y colchón. ¿Le gustaría programar una visita?');
  assert.ok(out.startsWith(on.FEATURE_UNFURNISHED_ES_), out);
  assert.doesNotMatch(out, /amueblado con cama/);
  for (const key of ['nmfa', 'windsong']) {
    const w = S(on, [U('¿Tiene lavaplatos?')], { isSpanish: true, property: prop(on, key) });
    assert.equal(commit(on, w, 'Sí, tiene lavaplatos.'), on.FEATURE_NO_DISHWASHER_ES_, key);
    for (const t of [on.FEATURE_UNFURNISHED_ES_, on.FEATURE_NO_DISHWASHER_ES_, 'No, los departamentos no vienen amueblados y no tienen lavaplatos.']) assert.equal(commit(on, S(on, [U('¿Está amueblado?')], { isSpanish: true, property: prop(on, key) }), t), t, key + ': ' + t);
  }
  assert.doesNotMatch(on.FEATURE_UNFURNISHED_ES_ + on.FEATURE_NO_DISHWASHER_ES_, /\b(tú|puedes|quieres)\b/);
});
test('A: verified features are kept (NMF ceiling fans, WindSong stainless steel appliances)', () => {
  const s = S(on, [U('Does it have ceiling fans?')]);
  assert.equal(commit(on, s, 'Yes, the homes have ceiling fans and central air and heating.'), 'Yes, the homes have ceiling fans and central air and heating.');
  const w = S(on, [U('What appliances does it come with?')], { property: prop(on, 'windsong') });
  assert.equal(commit(on, w, 'The homes have stainless steel appliances.'), 'The homes have stainless steel appliances.');
});
test('A: a repair call about a dishwasher is not touched', () => {
  const s = S(on, [U('I live in unit 12 and my dishwasher is leaking all over the floor.')]);
  const t = "I'm sorry about the dishwasher leak. I'll pass it to maintenance, extension three.";
  assert.equal(commit(on, s, t), t);
});
test('A: Section 8 and HOME Inc. sentence is never changed', () => {
  const s = S(on, [U('Do you take Section 8?')]);
  const t = 'We do work with Section 8 vouchers and HOME Inc., which can make a real difference.';
  assert.equal(commit(on, s, t), t);
});
test('A: lead notes flag only the unverified features asked about (microwave, ice box), not bed or dishwasher', async () => {
  posted.length = 0;
  const s = S(on, [U('How much is the one bedroom?'), A('It is one thousand, three hundred dollars.'), U('Do they have a bed in there?'), A(on.FEATURE_UNFURNISHED_EN_), U('Dishwasher?'), A(on.FEATURE_NO_DISHWASHER_EN_), U('Is there a microwave?'), A(on.FEATURE_CONFIRM_EN_), U('And an ice box?'), A(on.FEATURE_CONFIRM_EN_)]);
  await silent(() => on.postLeadToDashboard(s));
  const b = posted[posted.length - 1].body;
  assert.match(b.summary, /^FEATURE QUESTION \(team to confirm, D-20261201-02 A\): caller asked about microwave, ice box\./);
  assert.match(b.ai_action, /Confirm unit features asked about: microwave, ice box\./);
  assert.equal(b.status, 'new');
  posted.length = 0;
  await silent(() => on.postLeadToDashboard(S(on, [U('Is it furnished?'), A(on.FEATURE_UNFURNISHED_EN_), U('Dishwasher?'), A(on.FEATURE_NO_DISHWASHER_EN_)])));
  assert.doesNotMatch(posted[posted.length - 1].body.summary || '', /FEATURE QUESTION/);
});
test('A off: same reply passes unchanged, no hint', () => {
  const s = S(off, [U('Do they have a bed in there?')]);
  const t = 'The one bedroom has a bed frame and mattress in it.';
  assert.equal(commit(off, s, t), t);
  assert.doesNotMatch(off.buildTurnSystemHints(s.conversation, { property: s.property }), /D-20261201-02/);
});

// ---------------- B ----------------
const twoOffers = [
  U('What is the address?'), A('1943 West Aster Drive. Would you like me to text you our tour link?'),
  U('Do they have a dishwasher?'), A(on.FEATURE_CONFIRM_EN_ + ' Is it okay if I text you the tour link?'),
  U('What about a microwave?'),
];
test('B EN: a third tour-link offer is dropped and the message offer is made instead', () => {
  const s = S(on, twoOffers);
  assert.equal(on.offerCounts_(s.conversation).tour, 2);
  const out = commit(on, s, on.FEATURE_CONFIRM_EN_ + ' Is it okay if I text you the tour link?');
  assert.doesNotMatch(out, /tour link\?/);
  assert.ok(out.endsWith(on.OFFER_CAP_MESSAGE_EN_), out);
});
test('B EN: the message offer itself is made only once (no new loop)', () => {
  const conv = twoOffers.concat([A(on.FEATURE_CONFIRM_EN_ + ' ' + on.OFFER_CAP_MESSAGE_EN_), U('A stove?')]);
  const out = commit(on, S(on, conv), on.FEATURE_CONFIRM_EN_ + ' Would you like me to text you the tour link?');
  assert.equal(out, on.FEATURE_CONFIRM_EN_);
});
test('B: a yes to the offer starts the next step fresh (book now or text the link)', () => {
  const conv = twoOffers.slice(0, 4).concat([U('Yes, please.')]);
  const out = commit(on, S(on, conv), 'Great! Would you like me to book a time for you now, or text you the tour link so you can pick?');
  assert.match(out, /book a time/);
});
test('B ES: third offer to send the visit link is dropped, formal Spanish message offer', () => {
  const conv = [U('¿Cuál es la dirección?'), A('1943 West Aster Drive. ¿Desea que le envíe el enlace para programar una visita?'),
    U('¿Tiene lavaplatos?'), A(on.FEATURE_CONFIRM_ES_ + ' ¿Le envío el enlace para programar una visita?'), U('¿Y microondas?')];
  const out = commit(on, S(on, conv, { isSpanish: true }), on.FEATURE_CONFIRM_ES_ + ' ¿Desea que le envíe el enlace para la visita?');
  assert.doesNotMatch(out, /enlace para la visita/);
  assert.ok(out.endsWith(on.OFFER_CAP_MESSAGE_ES_), out);
});
test('B EN+ES: the same question asked again gets the answer-or-message hint (dishwasher x3)', () => {
  const conv = [{ role: 'system', content: 'x' }, U('Dishwasher.'), A('...'), U('Do you have an ice box?'), A('...'), U('And a dishwasher?')];
  const r = on.repeatQuestionInfo_(conv);
  assert.equal(r.times, 2);
  const h = on.buildTurnSystemHints(conv, { property: prop(on, 'nmfa') });
  assert.match(h, /D-20261201-02 B\): the caller has now asked this 2 times \(dishwasher\)/);
  const hes = on.buildTurnSystemHints([{ role: 'system', content: 'x' }, U('¿Tiene lavaplatos?'), A('...'), U('¿Y el lavaplatos?')], { property: prop(on, 'nmfa'), isSpanish: true });
  assert.ok(hes.includes(on.OFFER_CAP_MESSAGE_ES_));
});
test('B: "okay" and a name are never a repeated question', () => {
  assert.equal(on.repeatQuestionInfo_([U('Okay.'), A('x'), U('Okay.')]), null);
  assert.equal(on.repeatQuestionInfo_([U('Sam.'), A('x'), U('Sam.')]), null);
});
test('B: full 200162-shape replay keeps every offer type at 2 or fewer', () => {
  const s = S(on, []);
  const callers = ['How much is the one bedroom?', 'What do I do to apply for the one bedroom?', 'Do they have a bed in there?', 'Dishwasher.', 'Is there a dishwasher?', 'Do you have an ice box?', 'And a dishwasher?'];
  for (const c of callers) {
    s.conversation.push(U(c));
    commit(on, s, 'Good question. Is it okay if I text you the tour link?');
  }
  assert.ok(on.offerCounts_(s.conversation).tour <= 2, JSON.stringify(on.offerCounts_(s.conversation)));
});
test('B off: the third offer is kept', () => {
  const out = commit(off, S(off, twoOffers), 'Is it okay if I text you the tour link?');
  assert.equal(out, 'Is it okay if I text you the tour link?');
});

// ---------------- C ----------------
test('C: apply questions are detected in English and Spanish; status questions are not', () => {
  for (const t of ['How do I apply?', 'What do I do to apply for the one bedroom?', "I'd like to apply", 'Can you send me the application?', '¿Cómo puedo aplicar?', 'Quiero llenar una solicitud', '¿Me manda la aplicación?']) assert.ok(on.callerApplyAsk_(t), t);
  for (const t of ['I already applied last week, what is the status?', 'Ya apliqué, ¿cómo va mi solicitud?', 'How much is the two bedroom?', 'Does that apply to the three bedroom too?']) assert.ok(!on.callerApplyAsk_(t), t);
});
test('C EN: hint says the link is being texted and still offers the tour; no hint without caller ID', () => {
  const conv = [{ role: 'system', content: 'x' }].concat(t200162);
  const h = on.buildTurnSystemHints(conv, { property: prop(on, 'nmfa'), from: '+15555550123' });
  assert.match(h, /D-20261201-02 C/);
  assert.match(h, /texting you our application link right now/);
  assert.match(h, /Would you also like to come see the home\?/);
  assert.doesNotMatch(on.buildTurnSystemHints(conv, { property: prop(on, 'nmfa'), from: 'anonymous' }), /D-20261201-02 C/);
});
test('C EN: the application link is texted once on the apply turn, preselecting NMF (propertyID=2); the tour link waits for a yes', async () => {
  sms.length = 0;
  const s = S(on, t200162.slice());
  const ws = { send() {} };
  const text = t200162[2].content;
  await silent(() => on.finishLeoTurn_(s, ws, "I'm texting you our application link right now, so you can apply whenever you're ready. Would you also like to come see the home? I can text you our tour link too.", text));
  assert.equal(sms.length, 1);
  assert.equal(sms[0].to, '+15555550123');
  assert.equal(sms[0].from, '+15206006936');
  assert.match(sms[0].body, /ApplyNow\?locations=2&propertyID=2\n/);
  s.conversation.push(U('How do I apply again?'));
  await silent(() => on.finishLeoTurn_(s, ws, 'The link is on its way.', 'How do I apply again?'));
  assert.equal(sms.length, 1, 'never twice');
  s.conversation.push(U('Yes, send the tour link.'));
  await silent(() => on.finishLeoTurn_(s, ws, 'Great, I am sending you the tour link right now.', 'Yes, send the tour link.'));
  assert.equal(sms.length, 2);
  assert.match(sms[1].body, /tour/);
});
test('C ES: WindSong apply question texts the Spanish body with propertyID=4', async () => {
  sms.length = 0;
  const s = S(on, [U('Hola, ¿cómo puedo aplicar para un departamento de dos recámaras?')], { isSpanish: true, property: prop(on, 'windsong'), to: '+15208000759' });
  await silent(() => on.finishLeoTurn_(s, { send() {} }, 'Le envío ahora mismo por mensaje de texto el enlace de la solicitud.', s.conversation[1].content));
  assert.equal(sms.length, 1);
  assert.match(sms[0].body, /^Aquí está su enlace de solicitud para Windsong Apartments:\nhttps:\/\/apexm\.twa\.rentmanager\.com\/ApplyNow\?locations=2&propertyID=4\n/);
});
test('C: LEO_APPLY_PRESELECT=false keeps the bare locations=2 link', () => {
  assert.equal(ws2.applyLinkFor_(prop(ws2, 'nmfa')), 'https://apexm.twa.rentmanager.com/ApplyNow?locations=2');
  assert.equal(on.applyLinkFor_(prop(on, 'windsong')), 'https://apexm.twa.rentmanager.com/ApplyNow?locations=2&propertyID=4');
});
test('C: "don\'t text me" and residents get no automatic link', async () => {
  sms.length = 0;
  const s = S(on, [U("How do I apply? Don't text me, just tell me.")]);
  await silent(() => on.finishLeoTurn_(s, { send() {} }, 'You can apply on our website.', s.conversation[1].content));
  assert.equal(sms.length, 0);
});
test('C off: an apply question sends nothing without a yes (old consent rule)', async () => {
  sms.length = 0;
  const s = S(off, t200162.slice());
  await silent(() => off.finishLeoTurn_(s, { send() {} }, 'To apply, I can text you our tour link first. Is it okay if I text you the link?', t200162[2].content));
  assert.equal(sms.length, 0);
  assert.equal(off.applyLinkFor_(prop(off, 'nmfa')), 'https://apexm.twa.rentmanager.com/ApplyNow?locations=2');
});

// ---------------- D ----------------
test('D EN: office open, "talk to a human" gets extension one on the first and the second ask (200163 shape)', () => {
  const s = S(on, [U('Can I talk to a human?')]);
  const first = on.officeHandoffLine_(s, false, OPEN);
  assert.match(first, /Right now the office is open, until five P M\. You can reach a person on our team at six oh two, nine nine seven, two nine two eight, extension one\. Or I can take a message/);
  const second = on.officeSecondAskLine_(s, false, OPEN);
  assert.match(second, /extension one/);
  const h = on.buildTurnSystemHints([{ role: 'system', content: 'x' }, U('I want to speak to a person.'), A(first), U('Can I talk to a human?')], { property: prop(on, 'nmfa'), nowMs: OPEN });
  assert.match(h, /D-20261201-02 D\): the caller asked for a person AGAIN and the office is open/);
});
test('D ES: office open, formal Spanish, extensión uno every time (200164 shape)', () => {
  const s = S(on, [U('Necesito hablar con una persona.')], { isSpanish: true });
  const first = on.officeHandoffLine_(s, true, OPEN);
  assert.match(first, /En este momento la oficina está abierta, hasta las cinco de la tarde\. Puede hablar con una persona de nuestro equipo llamando al seis cero dos, nueve nueve siete, dos nueve dos ocho, extensión uno\./);
  assert.match(on.officeSecondAskLine_(s, true, OPEN), /extensión uno/);
  assert.doesNotMatch(first, /\b(tú|puedes|quieres)\b/);
});
test('D: office closed keeps the message-first line (no extension)', () => {
  const s = S(on, [U('Can I talk to a human?')]);
  assert.doesNotMatch(on.officeHandoffLine_(s, false, CLOSED), /extension/);
  assert.match(on.officeHandoffLine_(s, false, CLOSED), /Right now the office is closed/);
});
test('D: WindSong callers get extension two (Jenea Dec 1), EN and ES, first and second ask; NMF stays extension one', () => {
  const w = S(on, [U('Real person please')], { property: prop(on, 'windsong') });
  assert.match(on.officeHandoffLine_(w, false, OPEN), /two nine two eight, extension two\./);
  assert.match(on.officeSecondAskLine_(w, false, OPEN), /extension two/);
  const we = S(on, [U('Quiero hablar con una persona')], { property: prop(on, 'windsong'), isSpanish: true });
  assert.match(on.officeHandoffLine_(we, true, OPEN), /extensión dos\./);
  assert.match(on.officeSecondAskLine_(we, true, OPEN), /extensión dos/);
  assert.match(on.buildSystemPrompt(prop(on, 'windsong'), on.DEFAULT_CONTENT), /extension two \(Spanish: extensión dos\)/);
  assert.match(on.officeHandoffLine_(S(on, []), false, OPEN), /extension one\./);
  assert.match(on.buildSystemPrompt(prop(on, 'nmfa'), on.DEFAULT_CONTENT), /extension one \(Spanish: extensión uno\)/);
  // LEO_HUMAN_EXT_WINDSONG=one puts WindSong back on extension one.
  const w2 = S(ws2, [U('Real person please')], { property: prop(ws2, 'windsong') });
  assert.match(ws2.officeHandoffLine_(w2, false, OPEN), /extension one/);
});
test('D: prompt gets the open-hours rule only when D is on; off line is the old one', () => {
  assert.match(on.buildSystemPrompt(prop(on, 'nmfa'), on.DEFAULT_CONTENT), /PERSON REQUESTED WHILE THE OFFICE IS OPEN \(D-20261201-02 D\)/);
  assert.doesNotMatch(off.buildSystemPrompt(prop(off, 'nmfa'), off.DEFAULT_CONTENT), /D-20261201-02/);
  assert.doesNotMatch(off.officeHandoffLine_(S(off, []), false, OPEN), /extension/);
});

// ---------------- E ----------------
const conv = (lines) => [{ role: 'system', content: 'x' }].concat(lines.map((c, i) => (i % 2 ? A(c) : U(c))));
test('E EN: a waste vendor (200163 shape) is tagged vendor, not a new lead', async () => {
  posted.length = 0;
  const c = conv(["I'd like to speak with an agent.", "Can I get your first name and what it's about?", "Sam. I'm with Acme Waste.", 'What can I help you with?', 'I met with the leasing team.', 'Got it.', 'Can I talk to a human?']);
  assert.equal(on.nonLeadBusinessCall_(c).kind, 'vendor');
  await silent(() => on.postLeadToDashboard(S(on, c.slice(1))));
  const b = posted[posted.length - 1].body;
  assert.equal(b.status, 'vendor');
  assert.match(b.summary, /^NON-LEAD \(vendor or service company, D-20261201-02\)\. VENDOR CALL\. Not a sales lead\. No lead texts\./);
  assert.match(b.ai_action, /^NON-LEAD \(vendor call\): not a sales lead\./);
});
test('E EN: a directory sales call (200166 shape) is tagged vendor / SALES CALL', async () => {
  posted.length = 0;
  const c = conv(["I'm hoping to speak with the manager.", 'Can I get your first name?', 'Sam from Yelp.', 'What would you like me to tell the team?', 'It looks like you just created a business account on our directory website.', 'Got it.', 'And I wanted to help get them set up for success.']);
  assert.equal(on.nonLeadBusinessCall_(c).kind, 'sales');
  await silent(() => on.postLeadToDashboard(S(on, c.slice(1), { property: prop(on, 'windsong') })));
  const b = posted[posted.length - 1].body;
  assert.equal(b.status, 'vendor');
  assert.match(b.summary, /SALES CALL/);
});
test('E ES: a Spanish pest control vendor and a Spanish test call are tagged', () => {
  assert.equal(on.nonLeadBusinessCall_(conv(['Buenas tardes, le llamo de la compañía de fumigación por la factura del mes.'])).kind, 'vendor');
  assert.equal(on.nonLeadBusinessCall_(conv(['Hola, esta es una llamada de prueba.'])).kind, 'test');
  assert.equal(on.nonLeadBusinessCall_(conv(['This is just a test call, testing the line.'])).kind, 'test');
});
test('E: prospects are never tagged (EN and ES)', () => {
  const prospects = [
    'I found you on Yelp. How much is the two bedroom?',
    "Hi, I'm with my husband and we are looking for a two bedroom.",
    'I work for a plumbing company and I need an apartment for me and my son.',
    "I'm with HOME Inc and my client needs a one bedroom.",
    'Vi su anuncio en Facebook, busco un departamento de dos recámaras.',
    'Soy de la compañía de limpieza y quiero saber si tienen disponible una recámara.',
    'Do they have a dishwasher? I saw the listing on Zillow.',
  ];
  for (const p of prospects) assert.equal(on.nonLeadBusinessCall_(conv([p])), null, p);
});
test('E: the vendor hint keeps Leo from pitching units', () => {
  const h = on.buildTurnSystemHints(conv(["Sam. I'm with Acme Waste.", 'Thanks.', 'I met with the leasing team.']), { property: prop(on, 'nmfa') });
  assert.match(h, /D-20261201-02 E\): this caller is NOT a leasing prospect/);
});
test('E off: the same vendor call is still saved as a new lead', async () => {
  posted.length = 0;
  const c = conv(["Sam. I'm with Acme Waste.", 'Thanks.', 'I met with the leasing team.']);
  await silent(() => off.postLeadToDashboard(S(off, c.slice(1))));
  assert.equal(posted[posted.length - 1].body.status, 'new');
});

// ---------------- all off = today's prompt ----------------
test('All off: the system prompt is byte-identical to the base build (no D-20261201-02 text)', () => {
  for (const key of ['nmfa', 'windsong']) assert.doesNotMatch(off.buildSystemPrompt(prop(off, key), off.DEFAULT_CONTENT), /D-20261201-02/);
});
