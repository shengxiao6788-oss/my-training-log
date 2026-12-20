const crypto = require('crypto');

const COOKIE_NAME = 'ppl_session';
const MAX_AGE_SEC = 180 * 24 * 3600;

function getSecret() {
  return (process.env.ACCESS_PASSWORD || '').trim();
}

function signToken(secret, exp) {
  const payload = String(exp);
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function isAuthorized(req) {
  const secret = getSecret();
  if (!secret) return true; // 未设置 ACCESS_PASSWORD 时允许免密直接同步
  const cookies = parseCookies(req.headers.cookie || '');
  const token = cookies[COOKIE_NAME];
  if (!token || !token.includes('.')) return false;
  const [expStr, sig] = token.split('.');
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const expected = crypto.createHmac('sha256', secret).update(expStr).digest('base64url');
  return safeEqual(sig, expected);
}

function makeSessionCookie(secret) {
  const exp = Date.now() + MAX_AGE_SEC * 1000;
  const token = signToken(secret, exp);
  const secure = process.env.VERCEL ? '; Secure' : '';
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_SEC}${secure}`;
}

module.exports = { getSecret, safeEqual, isAuthorized, makeSessionCookie };
