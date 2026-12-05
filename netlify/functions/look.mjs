// POST /api/look  { hotel, city, state }
// The photo and positioning read. It takes longer than a request may run, so this starts it as a
// background function and answers `pending: true`; the page asks again until it's in.

import { clean, json } from '../lib/verify.mjs';
import { scanFor, scanKey } from '../lib/scan.mjs';
import { lookState, markLook } from '../lib/look.mjs';
import { hasLookKey } from '../../scanner/look.mjs';

export default async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  let body;
  try { body = await req.json(); } catch { return json(400, { error: 'Bad request.' }); }
  const target = { hotel: clean(body.hotel).slice(0, 120), city: clean(body.city).slice(0, 80), state: clean(body.state).slice(0, 80) };
  if (target.hotel.length < 3) return json(400, { error: 'Bad request.' });
  if (!hasLookKey()) return json(200, { look: null, why: 'no-key', pending: false });
  // Only for a hotel the scan already knows, so this can't be pointed at any images.
  const scan = await scanFor(target, { fresh: false }).catch(() => null);
  if (!scan?.live?.prices?.ok && !scan?.crawl?.ok) return json(200, { look: null, why: 'no-scan', pending: false });
  const key = scanKey(target);
  const { hit, running, failed } = await lookState(key);
  if (hit) return json(200, { look: hit, why: '', pending: false });
  if (failed) return json(200, { look: null, why: 'failed', pending: false });
  if (running) return json(200, { look: null, why: '', pending: true });
  let started = false;
  try {
    const res = await fetch(new URL('/.netlify/functions/look-run-background', req.url), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(target), signal: AbortSignal.timeout(5000),
    });
    started = res.status === 202;
  } catch { started = false; }
  if (started) await markLook(key);
  return json(200, { look: null, why: started ? '' : 'not-started', pending: started });
};

export const config = {
  path: '/api/look',
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
