// Types for sample.mjs.

import type { Audit } from '../lib/hg';

export interface Sample {
  audit: Audit;
  crawl: unknown;
  live: { prices: { hotel: { lat: number; lng: number } } };
}

/** The sample as if it had been scanned in the last few days, with drawings in place of photos. */
export function freshSample(sample: unknown, now?: Date): Sample;
