// The whole reading of one hotel for a batch: what the page does over a minute, in one go. The monthly re-scan and
// the outreach batches both use it, so a grade in an email rests on the same readings as the grade on the page.

import { scanFor } from './scan.mjs';
import { lookFor } from './look.mjs';
import { speedFor } from './speed.mjs';
import { unitCosts } from './meter.mjs';
import { themesFor } from './themes.mjs';

/** What the model reads done since `sinceIso` cost, in dollars. Searches are counted by the caller. */
export function readsUsd(scan, sinceIso) {
  const unit = unitCosts();
  const fresh = (x) => !!x && (x.fetchedAt ?? '') >= sinceIso;
  return (fresh(scan?.live?.look) ? unit.photoReads : 0) + (fresh(scan?.live?.themes) ? unit.themeReads : 0);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** When a batch stops starting new hotels: a background function gets 15 minutes, and a slow hotel takes up to six. */
export const BATCH_MS = 8 * 60 * 1000;
const ASKS = 6;
const CALLS = 10; // a reading that failed is tried again, and paid for, on every call
const LONGEST = 200_000;

/**
 * Asks until the scan is whole. Bright Data's reviews and social pages can take a minute or two, and asking again for
 * those costs nothing, so those calls don't count towards the six. `read` and `pause` are there for the tests.
 */
export async function wholeScan(target, { pro = false, read = scanFor, pause = wait, longest = LONGEST } = {}) {
  const until = Date.now() + longest;
  let scan = null;
  for (let asks = 0, calls = 0; asks < ASKS && calls < CALLS && Date.now() < until; calls++) {
    // `monthly: true` lifts the daily new-hotel cap; the batch's own dollar cap applies instead.
    scan = (await read(target, { fresh: true, monthly: true, pro }).catch(() => null)) ?? scan;
    if (scan && !scan.pending) break;
    if (!scan?.working) asks += 1;
    await pause(scan?.working ? 5000 : 2500);
  }
  return scan;
}

/** The scan plus its side readings (speed, review themes, photos), so the grade matches the page. `pro` may use the searches kept for Pro. */
export async function fullScan(target, { pro = false } = {}) {
  const scan = await wholeScan(target, { pro });
  // Nothing found, or we ran out of searches part-way: the row is skipped or scanned again later, so no model reads yet.
  if (!scan?.base || scan.refused) return scan;
  const key = scan.key;
  const site = scan.crawl?.elsewhere ? '' : scan.crawl?.finalUrl || scan.identity?.website || '';
  await Promise.all([
    site ? speedFor(site, { fresh: true, background: true }).catch(() => null) : null,
    scan.live?.reviews?.ok ? themesFor(key, scan.live.reviews.reviews, { fresh: true, batch: true }).catch(() => null) : null,
    lookFor(key, scan, target, { fresh: true }).catch(() => null),
  ]);
  // Read once more from cache so the side readings are in the grade.
  return (await scanFor(target, { fresh: false }).catch(() => null)) ?? scan;
}

