// Searches the free report cards leave alone, so that hotels on Pro get their weekly checks.
//
// It only matters while the two small plans, Bright Data's and SerpApi's, share every grade: a burst of free grades
// could empty the month in a few days, and a hotel that pays would go without its checks until they reset.
//
// The count is written down by pro.mjs, which knows who is on Pro. It's in a file of its own because the scan reads it
// and pro.mjs runs the scan.

import { blobStore } from './blobs.mjs';

const KEY = 'watched';
const DAY = 864e5;
/** What one weekly check takes from SerpApi: the hotel's listing, and up to three second looks at a rate. Three more for what Bright Data can't read or settle. */
export const PER_CHECK = 7;
/** And from Bright Data: about 45 credits, a few more when a page is slow and asked for twice. */
export const CREDITS_PER_CHECK = 60;
/** A month with five weekly checks in it. */
const MOST_WEEKS = 5;
/** Pro won't start a check with fewer than these left on the two plans. */
export const PRO_FLOOR = 12;
export const CREDIT_FLOOR = 100;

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

/** The same in Bright Data's credits, which start again on the 1st of each month (UTC). */
export function creditsKeptFor({ hotels = 0 } = {}, now = new Date()) {
  const weeks = Math.min(MOST_WEEKS, Math.ceil((Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) - now.getTime()) / (7 * DAY)));
  return hotels > 0 ? hotels * weeks * CREDITS_PER_CHECK + CREDIT_FLOOR - CREDITS_PER_CHECK : 0;
}

/** What to leave for Pro now: { searches, credits }. Nothing when the count can't be read, so a fault never stops the free site. */
export async function keptForPro() {
  try {
    const s = await blobStore({ name: 'pro-v1', consistency: 'strong' });
    const watched = (await s?.get(KEY, { type: 'json' })) ?? {};
    return { searches: keptFor(watched), credits: creditsKeptFor(watched) };
  } catch { return { searches: 0, credits: 0 }; }
}
