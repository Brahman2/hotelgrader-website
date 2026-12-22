// POST /api/look  { hotel, city, state }
// The photo and positioning read. It takes longer than a request may run, so this starts it as a
// background function and answers `pending: true`; the page asks again until it's in.

import { clean, json } from '../lib/verify.mjs';
import { scanFor } from '../lib/scan.mjs';
import { allow } from '../lib/limits.mjs';
import { lookState, markLook } from '../lib/look.mjs';
import { hasLookKey } from '../../scanner/look.mjs';
import { internalToken } from '../lib/monthly.mjs';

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
  const key = scan.key;
  const { hit, running, failed } = await lookState(key);
  if (hit) return json(200, { look: hit, why: '', pending: false });
  if (failed) return json(200, { look: null, why: 'failed', pending: false });
  if (running) return json(200, { look: null, why: '', pending: true });
  // The dearest reading we buy. One start per hotel however many ask at once, and so many a day for the whole site.
  if (!(await allow('look', key, [{ max: 1, minutes: 5 }], { ifDown: false }))) return json(200, { look: null, why: '', pending: true });
  if (!(await allow('look', 'site', [{ max: Number(process.env.LOOK_DAILY_CAP || 60) }], { ifDown: false }))) return json(200, { look: null, why: 'daily', pending: false });
  let started = false;
  await markLook(key); // before the start, so asks that come meanwhile wait for this one
  try {
    const res = await fetch(new URL('/.netlify/functions/look-run-background', req.url), {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hg-internal': internalToken(process.env.VERIFY_SECRET) }, body: JSON.stringify(target), signal: AbortSignal.timeout(5000),
    });
    started = res.status === 202;
  } catch { started = false; }
  if (!started) await markLook(key, { failed: true, why: 'not-started' });
  return json(200, { look: null, why: started ? '' : 'not-started', pending: started });
};

export const config = {
  path: '/api/look',
};
