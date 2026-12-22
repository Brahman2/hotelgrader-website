// The photo and positioning read for one hotel, cached for a week. The model call takes 20 to 60
// seconds, so the scan only reads the cache; the page asks /api/look, which runs it in the background.

import { lookAt, hasLookKey } from '../../scanner/look.mjs';
import { blobStore } from './blobs.mjs';
import { countRead } from './meter.mjs';

const WEEK = 7 * 24 * 60 * 60 * 1000;

async function store() {
  try { return blobStore({ name: 'site-looks-v4', consistency: 'strong' }); } catch { return null; }
}
const freshHit = (hit) => (hit?.ok && hit.fetchedAt && Date.now() - Date.parse(hit.fetchedAt) < WEEK ? hit : null);

/** What the cache holds for a hotel, and whether a run started in the last three minutes or failed recently. */
export async function lookState(key) {
  const s = await store();
  let hit = null; let running = false; let failed = false;
  try { hit = freshHit(s ? await s.get(key, { type: 'json' }) : null); } catch { hit = null; }
  try {
    const r = s ? await s.get(`${key}:running`, { type: 'json' }) : null;
    const age = r?.at ? Date.now() - Date.parse(r.at) : Infinity;
    failed = !!r?.failed && age < 600000;
    running = !r?.failed && age < 180000;
  } catch { running = false; }
  return { hit, running, failed };
}

export async function markLook(key, { failed = false, why = '' } = {}) {
  const s = await store();
  try { if (s) await s.setJSON(`${key}:running`, { at: new Date().toISOString(), failed, why }); } catch { /* best effort */ }
}

/** The cached read, or (with fresh) a new one built from what the scan already collected. */
export async function lookFor(key, scan, target, { fresh = false } = {}) {
  const { hit } = await lookState(key);
  if (hit || !fresh || !hasLookKey()) return hit;
  const px = scan?.live?.prices;
  const crawl = scan?.crawl?.ok ? scan.crawl : null;
  const got = await lookAt({
    hotel: px?.hotel?.name || target.hotel,
    listing: px?.hotel?.originals ?? [],
    site: crawl?.photos ?? [],
    page: crawl ? { title: crawl.title, description: crawl.description, h1: crawl.h1, excerpt: crawl.excerpt } : null,
  });
  countRead('photoReads', got);
  if (!got.ok) { await markLook(key, { failed: true, why: got.error }); return null; }
  const s = await store();
  try { if (s) await s.setJSON(key, got); } catch { /* the reading still stands */ }
  return got;
}
