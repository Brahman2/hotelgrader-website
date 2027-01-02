// TEMPORARY, for a draft PR. Shows what Bright Data answers to a Google address, so the hotel lists can be read there
// instead of with SerpApi's searches. Previews only, Google pages only, 150 a day. Remove before merging.
import { isProduction } from '../lib/blobs.mjs';
import { allow } from '../lib/limits.mjs';

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const API = 'https://api.brightdata.com';

export default async (req) => {
  if (isProduction() || req.method !== 'POST') return reply(404, {});
  const { url = '', from = 0, size = 6000, list = null, job = '' } = await req.json().catch(() => ({}));
  if (!list && !job && !/^https:\/\/www\.google\.com\/(search|travel|maps)[/?]/.test(url)) return reply(400, { error: 'google pages only' });
  if (!(await allow('bright-probe', 'site', [{ max: 150 }], { ifDown: false }))) return reply(429, { error: 'enough for today' });
  const headers = { Authorization: `Bearer ${process.env.BRIGHTDATA_KEY}`, 'Content-Type': 'application/json' };
  const started = Date.now();
  try {
    const res = job ? await fetch(`${API}/datasets/v3/${/^s\w+$/.test(job) ? `snapshot/${job}?format=json` : 'none'}`, { headers, signal: AbortSignal.timeout(20000) })
      : list ? await fetch(`${API}/datasets/v3/trigger?dataset_id=gd_mg3gjfmg12tc2n5d4d&type=discover_new&discover_by=search&format=json&include_errors=true&limit_per_input=10&limit_multiple_results=10`, { method: 'POST', headers, body: JSON.stringify({ input: [list], limit_per_input: 10 }), signal: AbortSignal.timeout(20000) })
        : await fetch(`${API}/request`, { method: 'POST', headers, body: JSON.stringify({ zone: process.env.BRIGHTDATA_ZONE, url, format: 'raw' }), signal: AbortSignal.timeout(50000) });
    const text = await res.text();
    const told = [...res.headers].filter(([k]) => /^x-(brd|luminati)/i.test(k));
    let keys = null;
    try { const d = JSON.parse(text); keys = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, Array.isArray(v) ? `list of ${v.length}` : typeof v])); } catch { /* not JSON */ }
    return reply(200, { status: res.status, ms: Date.now() - started, told, length: text.length, keys, text: text.slice(from, from + Math.min(size, 4e6)) });
  } catch (e) { return reply(200, { failed: e?.name, ms: Date.now() - started }); }
};

export const config = { path: '/api/bright-probe' };
