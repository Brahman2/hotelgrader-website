// POST /api/scan  { hotel, city, state, pid? }
// Our own scan of one hotel: prices on three stays, the hotels around it, its
// website and booking path, the brand search and one AI question. The page
// calls this while the slower grading API is still working, and again until
// `pending` is false. `limited` ('monthly' or 'daily') means we were out of
// searches and have no reading of this hotel.

import { clean, json } from '../lib/verify.mjs';
import { scanFor } from '../lib/scan.mjs';
import { finishScan } from '../lib/assessments.mjs';
import { flush, later } from '../lib/meter.mjs';

export default async (req, context) => {
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  let body;
  try { body = await req.json(); } catch { return json(400, { error: 'Bad request.' }); }
  const hotel = clean(body.hotel).slice(0, 120);
  if (hotel.length < 3) return json(400, { error: 'Bad request.' });
  const pid = /^[A-Za-z0-9_-]{10,300}$/.test(String(body.pid ?? '')) ? String(body.pid) : '';
  const target = { hotel, city: clean(body.city).slice(0, 80), state: clean(body.state).slice(0, 80) };
  const scan = await scanFor({ ...target, pid }).catch(() => null);
  // Once the answer has gone: keep the finished assessment, and count what this call spent and how it ended.
  later(context, async () => { await finishScan(target, scan); await flush(); });
  return json(200, { scan });
};

export const config = {
  path: '/api/scan',
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
