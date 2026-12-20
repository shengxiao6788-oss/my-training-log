const { getSecret, safeEqual, makeSessionCookie } = require('./_auth');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const secret = getSecret();
  if (!secret) {
    return res.status(500).json({ error: '请先在 Vercel 项目环境变量中设置 ACCESS_PASSWORD' });
  }
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (_) { body = {}; }
  }
  const pwd = String((body && body.password) || '').trim();
  if (!pwd || !safeEqual(pwd, secret)) {
    return res.status(401).json({ error: '密码不正确，请重试' });
  }
  res.setHeader('Set-Cookie', makeSessionCookie(secret));
  return res.status(200).json({ ok: true });
};
