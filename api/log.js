const { isAuthorized, getSecret } = require('./_auth');

const STORE_KEY = 'ppl_training_log:v1';

function getRedisConfig() {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').replace(/\/+$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
  return { url, token };
}

async function redisCmd(args) {
  const { url, token } = getRedisConfig();
  if (!url || !token) {
    throw new Error('MISSING_REDIS_ENV');
  }
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  if (!resp.ok) {
    throw new Error(`REDIS_HTTP_${resp.status}`);
  }
  const data = await resp.json();
  if (data.error) throw new Error(data.error);
  return data.result;
}

async function readRecord() {
  const raw = await redisCmd(['GET', STORE_KEY]);
  if (!raw) return { revision: 0, touched: 0, body: null };
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return {
      revision: Number.isSafeInteger(parsed.revision) ? parsed.revision : 0,
      touched: Number(parsed.touched) || 0,
      body: parsed.body || null,
    };
  } catch (_) {
    return { revision: 0, touched: 0, body: null };
  }
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!getSecret()) {
    return res.status(500).json({ error: '请先在 Vercel 环境变量中配置 ACCESS_PASSWORD' });
  }
  if (!isAuthorized(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    if (req.method === 'GET') {
      const rec = await readRecord();
      const clientRev = req.headers['x-log-revision'];
      if (clientRev !== undefined && /^\d+$/.test(String(clientRev)) && Number(clientRev) === rec.revision && rec.revision > 0) {
        return res.status(200).json({ same: true, revision: rec.revision, touched: rec.touched });
      }
      return res.status(200).json({
        same: false,
        revision: rec.revision,
        touched: rec.touched,
        body: rec.body,
      });
    }

    if (req.method === 'PUT') {
      let payload = req.body;
      if (typeof payload === 'string') {
        try { payload = JSON.parse(payload); } catch (_) { return res.status(400).json({ error: 'Invalid JSON' }); }
      }
      if (!payload || typeof payload !== 'object' || !payload.body) {
        return res.status(400).json({ error: 'Missing body' });
      }
      const cur = await readRecord();
      const reqRev = Number(payload.revision || 0);
      if (reqRev !== cur.revision) {
        return res.status(409).json({ error: 'Revision conflict', revision: cur.revision });
      }
      const nextRev = cur.revision + 1;
      const touched = Date.now();
      const record = { revision: nextRev, touched, body: payload.body };
      await redisCmd(['SET', STORE_KEY, JSON.stringify(record)]);
      return res.status(200).json({ revision: nextRev, touched });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    if (err.message === 'MISSING_REDIS_ENV') {
      return res.status(500).json({ error: '请先在 Vercel Storage 中连接免费的 Upstash Redis 数据库' });
    }
    return res.status(502).json({ error: '云端存储暂时不可用，本机记录已保留' });
  }
};
