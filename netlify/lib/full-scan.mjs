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

/** The scan plus its side readings (speed, review themes, photos), so the grade matches the page. `pro` may use the searches kept for Pro. */
export async function fullScan(target, { pro = false } = {}) {
  let scan = null;
  for (let i = 0; i < 6; i++) {
    // `monthly: true` lifts the daily new-hotel cap; the batch's own dollar cap applies instead.
    scan = await scanFor(target, { fresh: true, monthly: true, pro }).catch(() => null);
    if (!scan?.pending) break;
    await wait(2500);
  }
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

