// POST /.netlify/functions/outreach-batch-background  { id }
// Scans one outreach batch (see netlify/lib/outreach.mjs). Started from the admin, and by itself when a run
// nears the time limit. Only internal calls (signed with VERIFY_SECRET) are accepted, and only on the live site.

import { isProduction } from '../lib/blobs.mjs';
import { validInternal } from '../lib/monthly.mjs';
import { runBatch } from '../lib/outreach.mjs';

export default async (req) => {
  if (!isProduction()) return;
  const secret = process.env.VERIFY_SECRET;
  if (!validInternal(secret, req.headers.get('x-hg-internal'))) return;
  let body;
  try { body = await req.json(); } catch { return; }
  const id = typeof body?.id === 'string' ? body.id.slice(0, 80) : '';
  if (!id) return;
  await runBatch(id, { secret, origin: new URL(req.url).origin });
};
