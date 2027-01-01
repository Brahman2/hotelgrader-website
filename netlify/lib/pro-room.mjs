// Searches the free report cards leave alone, so that hotels on Pro get their weekly checks.
//
// It only matters while SerpApi's small plan answers part of every grade beside Bright Data: a burst of free grades
// could empty the month in a few days, and a hotel that pays would go without its checks until the plan resets.
//
// The count is written down by pro.mjs, which knows who is on Pro. It's in a file of its own because the scan reads it
// and pro.mjs runs the scan.

import { blobStore } from './blobs.mjs';

const KEY = 'watched';
const DAY = 864e5;
/** What one weekly check takes from that plan: 5 to 7 searches in the first real grades, and more when a rate is read twice. */
export const PER_CHECK = 8;
/** A month with five weekly checks in it. */
const MOST_WEEKS = 5;
/** Pro won't start a check with fewer than this left on that plan: a grade's share, three second looks, and a little over. */
export const PRO_FLOOR = 31;

/**
 * Writes down how many hotels Pro is watching. `s` is the Pro store. `left` is what the plan has today, given by the
 * daily run: SerpApi doesn't say when a plan renews, but its balance going up shows it.
 */
export async function saveWatched(s, hotels, { left = null, now = new Date() } = {}) {
  const was = (await s.get(KEY, { type: 'json' }).catch(() => null)) ?? {};
  const renewed = left != null && was.left != null && left > was.left;
  await s.setJSON(KEY, { hotels, left: left ?? was.left ?? null, renewedAt: renewed ? now.toISOString() : was.renewedAt ?? null, at: now.toISOString() });
}

/** Searches to keep for so many hotels: fewer as the month runs out, so none are held back that nobody will use. All five weeks when we haven't seen it renew. */
export function keptFor({ hotels = 0, renewedAt = null } = {}, now = new Date()) {
  const ends = renewedAt ? Date.parse(renewedAt) + 31 * DAY : NaN;
  // Past the end: it renewed and we missed it, so a whole month is ahead again.
  const weeks = ends > now.getTime() ? Math.min(MOST_WEEKS, Math.ceil((ends - now.getTime()) / (7 * DAY))) : MOST_WEEKS;
  // The last check of the month still needs Pro's floor under it.
  return hotels > 0 ? hotels * weeks * PER_CHECK + PRO_FLOOR - PER_CHECK : 0;
}

/** Searches to leave for Pro now. 0 when the count can't be read, so a fault never stops the free site. */
export async function keptForPro() {
  try {
    const s = await blobStore({ name: 'pro-v1', consistency: 'strong' });
    return keptFor((await s?.get(KEY, { type: 'json' })) ?? {});
  } catch { return 0; }
}
