// D-20261218-03 (STAGED, NOT DEPLOYED): collections callback forwarding for mattgab-voice.
// When a caller dials an AI line (NMF 520-600-6936 or WindSong 520-800-0759) and the caller's number is a
// Collections contact, the website check answers forward:true and the call is dialed to Brian.
// FAIL OPEN: if the check is not configured, errors, times out, answers badly, or says forward:false,
// /voice returns exactly the same Leo TwiML as before.
'use strict';

const DEFAULT_TIMEOUT_MS = 1500;
const DIAL_TIMEOUT_S = 25;

function xmlEscape_(s) {
  return String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
}

function config_(env) {
  const url = String(env.COLLECTIONS_CALLBACK_CHECK_URL || '').trim();
  const token = String(env.COLLECTIONS_CALLBACK_CHECK_TOKEN || '').trim();
  if (!url || !token || !/^https:\/\//i.test(url)) return null;
  let ms = parseInt(env.COLLECTIONS_CALLBACK_CHECK_TIMEOUT_MS || '', 10);
  if (!Number.isFinite(ms) || ms < 200 || ms > 5000) ms = DEFAULT_TIMEOUT_MS;
  return { url, token, ms };
}

/** Ask the website. Resolves to a forward instruction or null (null = behave as today). Never throws. */
async function checkCollectionsCallback_(from, opts) {
  const env = (opts && opts.env) || process.env;
  const fetchFn = (opts && opts.fetch) || globalThis.fetch;
  const cfg = config_(env);
  if (!cfg) return null;
  const digits = String(from || '').replace(/\D+/g, '');
  if (digits.length < 10) return null; // anonymous, restricted, short codes
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.ms);
  try {
    const res = await fetchFn(cfg.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Collections-Token': cfg.token },
      body: new URLSearchParams({ phone: String(from) }).toString(),
      signal: ctrl.signal,
    });
    if (!res || res.status !== 200) return null;
    const j = await res.json();
    if (!j || j.forward !== true) return null;
    const to = String(j.to || '');
    if (!/^\+1\d{10}$/.test(to)) return null;
    const sd = String(j.send_digits || '');
    if (sd && !/^[0-9wW*#]{1,20}$/.test(sd)) return null;
    return { to, sendDigits: sd };
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** TwiML that dials Brian. If he does not answer, Twilio posts to doneUrl and the caller continues to Leo. */
function buildForwardTwiml_(fwd, doneUrl) {
  const num = fwd.sendDigits
    ? '<Number sendDigits="' + xmlEscape_(fwd.sendDigits) + '">' + xmlEscape_(fwd.to) + '</Number>'
    : '<Number>' + xmlEscape_(fwd.to) + '</Number>';
  return '<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n  <Dial timeout="' + DIAL_TIMEOUT_S + '" record="do-not-record" action="' + xmlEscape_(doneUrl) + '" method="POST">\n    ' + num + '\n  </Dial>\n</Response>';
}

/** After the dial: answered calls hang up; anything else (no-answer, busy, failed, canceled) goes to Leo as usual. */
function buildForwardDoneTwiml_(dialCallStatus, leoTwiml) {
  return String(dialCallStatus || '') === 'completed' ? '<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n  <Hangup/>\n</Response>' : leoTwiml;
}

function publicHost_(request) {
  return request.headers.host || 'mattgab-voice-production.up.railway.app';
}

module.exports = { checkCollectionsCallback_, buildForwardTwiml_, buildForwardDoneTwiml_, publicHost_, DEFAULT_TIMEOUT_MS };
