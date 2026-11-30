// D-20261130-03 (STAGED, not deployed): resident and maintenance calls get no
// prospect questions and a resident goodbye (Nov 30 audit, leads 200156, 200157). Loads the real
// server.js with stubbed Fastify, Anthropic and Twilio. No listen, no network:
// fetch is a recorder, so no lead is ever written. Fictional callers and 555
// numbers only. No calls, no texts.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
const posted = [];
globalThis.fetch = async (url, init) => {
  posted.push({ url: String(url), body: init && init.body ? JSON.parse(init.body) : null });
  return { ok: true, json: async () => ({ success: true, id: 'test-' + posted.length }) };
};

function loadHelpers(env) {
  const saved = {};
  for (const k of Object.keys(env || {})) { saved[k] = process.env[k]; process.env[k] = env[k]; }
  const fakeApp = { register() { return this; }, get() { return this; }, post() { return this; }, listen() {} };
  const stubs = {
    fastify: function Fastify() { return fakeApp; },
    '@fastify/websocket': function () {},
    '@fastify/formbody': function () {},
    '@anthropic-ai/sdk': class Anthropic { constructor() { this.messages = { create: async () => { throw new Error('stubbed'); }, stream: () => { throw new Error('stubbed'); } }; } },
    twilio: function () { return {}; },
  };
  const orig = Module._load;
  Module._load = function (request) {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
    return orig.apply(this, arguments);
  };
  const tmp = path.join(os.tmpdir(), 'mattgab-voice-d20261130-03-test-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.js');
  fs.writeFileSync(tmp, src + `
module.exports = {
  commitAssistantReply, ensureResidentClose_, currentResidentCall_, classifyNonLeadCall_, residentServiceCall_,
  buildTurnSystemHints, buildSystemPrompt, PROPERTIES, DEFAULT_CONTENT, RESIDENT_CLOSE_ON_,
};
`);
  try { delete require.cache[tmp]; return require(tmp); }
  finally {
    Module._load = orig; try { fs.unlinkSync(tmp); } catch (e) {}
    for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
const quiet = console.log; console.log = () => {};
const api = loadHelpers({ LEO_OFFICE_HOLIDAYS: '' });
const off = loadHelpers({ LEO_OFFICE_HOLIDAYS: '', LEO_RESIDENT_CLOSE: 'false' });
console.log = quiet;
const NMF = Object.values(api.PROPERTIES).find(p => p.key === 'nmfa');
const NMF_OFF = Object.values(off.PROPERTIES).find(p => p.key === 'nmfa');
const S = (turns, prop) => ({ property: prop || NMF, isSpanish: false, conversation: [{ role: 'system', content: 'x' }].concat(turns) });
const U = (c) => ({ role: 'user', content: c });
const A = (c) => ({ role: 'assistant', content: c });

// Fictional reconstruction of the lead 200156 shape (no real names).
const t200156 = [
  U("I'm talking paperwork for your apartment."),
  A('Are you asking about the application paperwork to lease an apartment with us, or is there something else I can help you with?'),
  U("Hi. I'm trying to figure out exactly what the apartment number is."),
  A("I'd be happy to help with that. Are you a current resident looking for your unit number, or are you interested in touring one of our available apartments?"),
  U('That I live at.'),
  A("Got it, you're a current resident. What's your first name?"),
  U('Sam.'),
  U("What's the address for that unit?"),
];
// Fictional reconstruction of the lead 200157 shape.
const t200157 = [
  U('I need to speak to maintenance.'),
  A('I can help with that. Is there an emergency, like gas, flooding, fire, no heat, or no air conditioning in extreme heat?'),
  U("No. There's a problem with the pool."),
  A("Can I get your first name and what's going on with the pool?"),
  U('Sam. The pool filter is making a noise.'),
  A('Thank you, Sam. Is the number you are calling from the best one for a callback?'),
  U('Sure.'),
  A('Is there anything else I can help you with?'),
  U('No. Thank you.'),
];

test('R1 lead 200156 shape: caller is a resident, no move-in question appended', () => {
  assert.equal(api.currentResidentCall_(t200156), true);
  const reply = 'The address for North Mountain Foothills Apartments is 1943 West Aster Drive, Phoenix Arizona.';
  const out = api.commitAssistantReply(S(t200156), reply, { property: NMF });
  assert.equal(out, reply);
  assert.doesNotMatch(out, /move in/i);
  // even if the model itself asks it, it is dropped
  const out2 = api.commitAssistantReply(S(t200156), reply + ' Before you go, when are you looking to move in?', { property: NMF });
  assert.equal(out2, reply);
});

test('R2 lead 200157 shape: maintenance call gets the resident goodbye with the name', () => {
  const out = api.commitAssistantReply(S(t200157), 'Looking forward to meeting you, Sam. Reach out anytime by call or text.', { property: NMF });
  assert.equal(out, 'Thank you for calling, Sam. Have a good day. Goodbye.');
});

test('R3 Spanish resident close is formal', () => {
  const conv = [U('Soy residente y tengo una pregunta sobre mi renta.'), A('Claro.'), U('Eso es todo, gracias.')];
  const out = api.commitAssistantReply(S(conv), 'Espero conocerle, Ana. Llame o escriba cuando quiera.', { property: NMF, isSpanish: true });
  assert.equal(out, 'Gracias por llamar, Ana. Que tenga un buen día. Adiós.');
});

test('R4 prospects are unchanged: close template and intake still apply', () => {
  const conv = [U('How much is a two bedroom?'), A('It is one thousand five hundred dollars.'), U('I want to move in next month, I saw you on Zillow.'), A('Anything else?'), U('No thanks.')];
  const close = 'Looking forward to meeting you, Sam. Reach out anytime by call or text.';
  assert.equal(api.commitAssistantReply(S(conv), close, { property: NMF }), close);
  // "are you a resident" answered with tour intent is NOT a resident
  const c2 = [U('Hi, question about an apartment.'), A('Are you a current resident, or are you interested in touring one of our apartments?'), U('Touring, I am looking for a two bedroom.')];
  assert.equal(api.currentResidentCall_(c2), false);
  const c3 = [U('Hi.'), A('Are you a current resident?'), U('No, I am looking for a place.')];
  assert.equal(api.currentResidentCall_(c3), false);
  // a prospect asking about maintenance service is still a prospect
  assert.equal(api.residentServiceCall_([U('How much is a two bedroom, and do you have 24 hour maintenance?')]), false);
  assert.equal(api.residentServiceCall_([U('I need to speak to maintenance.')]), true);
  // "I live in Phoenix" stays a prospect
  assert.equal(api.currentResidentCall_([U('I live in Phoenix and I need a one bedroom.')]), false);
});

test('R5 intake hint is not given on resident or maintenance calls', () => {
  const h = api.buildTurnSystemHints([{ role: 'system', content: 'x' }].concat(t200156), { property: NMF });
  assert.doesNotMatch(h, /When are you looking to move in/);
  const h2 = api.buildTurnSystemHints([{ role: 'system', content: 'x' }].concat(t200157), { property: NMF });
  assert.doesNotMatch(h2, /When are you looking to move in/);
});

test('R6 system prompt carries the RESIDENT CLOSING rule; off switch removes it', () => {
  const p = api.buildSystemPrompt(NMF, api.DEFAULT_CONTENT);
  assert.match(p, /RESIDENT CLOSING \(D-20261130-03\)/);
  const p0 = off.buildSystemPrompt(NMF_OFF, off.DEFAULT_CONTENT);
  assert.doesNotMatch(p0, /RESIDENT CLOSING/);
});

test('R7 off switch LEO_RESIDENT_CLOSE=false restores the old behaviour', () => {
  assert.equal(off.RESIDENT_CLOSE_ON_, false);
  const close = 'Looking forward to meeting you, Sam. Reach out anytime by call or text.';
  assert.equal(off.commitAssistantReply(S(t200157, NMF_OFF), close, { property: NMF_OFF }), close);
  assert.equal(off.currentResidentCall_(t200156), false);
});

test('R8 new text has no em or en dashes', () => {
  const added = require('fs').readFileSync(require('path').join(__dirname, 'server.js'), 'utf8').split('\n').filter(l => /D-20261130-03|RESIDENT_CLOSE|RESIDENT_MORE|residentAnswerToLeo_|PROSPECT_(CLOSE|INTAKE)/.test(l));
  for (const l of added) assert.doesNotMatch(l, /[\u2013\u2014]/);
});
