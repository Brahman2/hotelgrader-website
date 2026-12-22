// POST /.netlify/functions/monthly-rescan-background
// Re-scans every unlocked hotel within the monthly spend cap. Started by monthly-rescan-cron or the admin.
// Only internal calls (signed with VERIFY_SECRET) are accepted.

import { rescanAll, trigger, validInternal } from '../lib/monthly.mjs';

export default async (req) => {
  if (!validInternal(process.env.VERIFY_SECRET, req.headers.get('x-hg-internal'))) return;
  const run = await rescanAll();
  // Out of time with hotels still to read: carry on in a new run, which skips the ones already done.
  if (run?.paused) await trigger('monthly-rescan-background', {}, new URL(req.url).origin);
};
