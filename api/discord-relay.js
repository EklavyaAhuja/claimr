// Vercel Serverless Relay for Discord Webhooks
// Bypasses Cloudflare shared-IP 1015 blocks on Render free tier by forwarding signed webhook posts from Vercel.
import crypto from 'crypto';

const DISCORD_WEBHOOK_RE = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{15,22}\/[A-Za-z0-9._-]+(?:\/messages\/\d{15,22})?(?:\?wait=true)?$/i;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const expectedToken = String(process.env.DISCORD_RELAY_SECRET || '').trim();
  if (!expectedToken) {
    return res.status(503).json({ error: 'Relay secret not configured' });
  }
  const providedToken = String(req.headers['x-claimr-relay'] || '').trim();
  const a = Buffer.from(providedToken, 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  if (a.length === 0 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  try {
    let bodyObj = req.body;
    if (typeof bodyObj === 'string') {
      try {
        bodyObj = JSON.parse(bodyObj);
      } catch {
        return res.status(400).json({ error: 'Invalid JSON body' });
      }
    }
    if (!bodyObj || typeof bodyObj !== 'object') {
      return res.status(400).json({ error: 'Missing JSON payload' });
    }

    const webhookUrl = String(bodyObj.webhookUrl || '').trim();
    const method = String(bodyObj.method || 'POST').toUpperCase().trim();
    if (!DISCORD_WEBHOOK_RE.test(webhookUrl)) {
      return res.status(400).json({ error: 'Invalid Discord webhook URL' });
    }
    if (method !== 'POST' && method !== 'DELETE') {
      return res.status(400).json({ error: 'Unsupported relay method' });
    }

    const headers = {
      'User-Agent': 'DiscordBot (https://claimr-app.vercel.app, 1.0)',
      'Accept': 'application/json',
    };
    const fetchOpts = {
      method,
      headers,
      signal: AbortSignal.timeout(9000),
    };
    if (method === 'POST') {
      headers['Content-Type'] = 'application/json';
      fetchOpts.body = typeof bodyObj.payload === 'string'
        ? bodyObj.payload
        : JSON.stringify(bodyObj.payload || {});
    }

    const upstream = await fetch(webhookUrl, fetchOpts);
    const status = upstream.status;
    const text = status === 204 ? '' : await upstream.text().catch(() => '');
    const contentType = upstream.headers.get('content-type') || 'application/json';

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', contentType.includes('json') ? 'application/json' : 'text/plain; charset=utf-8');
    if (status === 204) {
      return res.status(204).end();
    }
    return res.status(status).send(text);
  } catch (err) {
    return res.status(502).json({ error: err?.message || 'Discord relay failed' });
  }
}
