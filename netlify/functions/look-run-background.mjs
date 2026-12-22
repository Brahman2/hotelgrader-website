// POST /.netlify/functions/look-run-background  { hotel, city, state }
// Runs the photo and positioning read and writes it to the cache. /api/look starts it; the page polls /api/look.

import { clean } from '../lib/verify.mjs';
import { scanFor } from '../lib/scan.mjs';
import { lookFor, markLook } from '../lib/look.mjs';
import { addReading } from '../lib/assessments.mjs';
import { flush } from '../lib/meter.mjs';
import { validInternal } from '../lib/monthly.mjs';

export default async (req) => {
  if (!validInternal(process.env.VERIFY_SECRET, req.headers.get('x-hg-internal'))) return;
  let body;
  try { body = await req.json(); } catch { return; }
  const target = { hotel: clean(body.hotel).slice(0, 120), city: clean(body.city).slice(0, 80), state: clean(body.state).slice(0, 80) };
  if (target.hotel.length < 3) return;
  const scan = await scanFor(target, { fresh: false }).catch(() => null);
  if (!scan?.key) return;
  const got = await lookFor(scan.key, scan, target, { fresh: true }).catch(() => null);
  if (!got) await markLook(scan.key, { failed: true, why: 'no-result' });
  await addReading(scan, 'look', got);
  await flush();
};
