// TEMPORARY, for draft PR 57. Shows what Bright Data answers to a Google address, so the adapter can be checked without
// spending SerpApi's searches. Previews only, Google pages only, 80 a day. Remove before merging.
import { isProduction } from '../lib/blobs.mjs';
import { allow } from '../lib/limits.mjs';

const reply = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export default async (req) => {
  if (isProduction() || req.method !== 'POST') return reply(404, {});
  const { url = '', from = 0, size = 6000 } = await req.json().catch(() => ({}));
  if (!/^https:\/\/www\.google\.com\/(search|travel|maps)[/?]/.test(url)) return reply(400, { error: 'google pages only' });
  if (!(await allow('bright-probe', 'site', [{ max: 80 }], { ifDown: false }))) return reply(429, { error: 'enough for today' });
  const started = Date.now();
  try {
    const res = await fetch('https://api.brightdata.com/request', { method: 'POST', headers: { Authorization: `Bearer ${process.env.BRIGHTDATA_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ zone: process.env.BRIGHTDATA_ZONE, url, format: 'raw' }), signal: AbortSignal.timeout(24000) });
    const text = await res.text();
    const told = [...res.headers].filter(([k]) => /^x-(brd|luminati)/i.test(k));
    let keys = null;
    try { const d = JSON.parse(text); keys = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, Array.isArray(v) ? `list of ${v.length}` : typeof v])); } catch { /* not JSON */ }
    return reply(200, { status: res.status, ms: Date.now() - started, told, length: text.length, keys, text: text.slice(from, from + Math.min(size, 60000)) });
  } catch (e) { return reply(200, { failed: e?.name, ms: Date.now() - started }); }
};

export const config = { path: '/api/bright-probe' };
