// POST /.netlify/functions/pro-run-background  { only? }
// The daily Pro run, or one new subscriber's first check (see netlify/lib/pro.mjs).
// Only internal calls (signed with VERIFY_SECRET) are accepted.

import { trigger, validInternal } from '../lib/monthly.mjs';
import { runPro } from '../lib/pro.mjs';
import { flush } from '../lib/meter.mjs';

export default async (req) => {
  if (!validInternal(process.env.VERIFY_SECRET, req.headers.get('x-hg-internal'))) return;
  const { only = '' } = await req.json().catch(() => ({}));
  const run = await runPro({ only: String(only) });
  await flush();
  console.log(`pro run: ${JSON.stringify(run)}`);
  // Out of time with hotels still to read: carry on in a new run, which skips the ones already done.
  if (run.paused) await trigger('pro-run-background', {}, new URL(req.url).origin);
};
