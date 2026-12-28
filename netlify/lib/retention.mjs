// How long the stores keep things (see docs/data.md). Runs once a day from search-budget-cron.mjs.
//
// Only what's listed here is ever deleted, and only when the date in its key is past the limit. A key whose date
// can't be read is left alone. Each run deletes at most MAX_PER_STORE from each store, oldest first, so a backlog
// clears over a few days instead of running a function out of time.

import { blobStore } from './blobs.mjs';
import { dayOf, isDay } from './keys.mjs';

export const MAX_PER_STORE = 500;

export const RULES = [
  // <hotel>/<day>_<method version>
  { store: 'assessments-v1', months: 24, dayIn: (key) => key.slice(key.lastIndexOf('/') + 1).split('_')[0] },
  // <day>/<anything>
  { store: 'feedback-v1', months: 24, byDay: true, dayIn: (key) => key.split('/')[0] },
  { store: 'meter-v1', months: 13, byDay: true, dayIn: (key) => key.split('/')[0] },
  // Uses counted against the day's limits (limits.mjs): today's and yesterday's.
  { store: 'limits-v1', days: 1, byDay: true, max: 3000, dayIn: (key) => key.split('/')[0] },
  // Pro's weekly checks and what each subscriber was sent: check/<hotel>/<day>, sent/<person>/<hotel>/<day>.
  { store: 'pro-v1', months: 24, dayIn: (key) => (/^(check|sent|test-sent)\//.test(key) ? key.slice(key.lastIndexOf('/') + 1) : '') },
];

/** The first day that is still kept: the same date `months` months ago, or that month's last day when it has no such date. */
export function keptFrom(months, now = new Date()) {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() - months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return dayOf(new Date(Date.UTC(y, m, Math.min(now.getUTCDate(), lastDay))));
}

/** Deletes what is past one rule's limit. Returns how many keys went. */
export async function prune(rule, { store, now = new Date(), max = MAX_PER_STORE }) {
  const from = rule.days != null ? dayOf(new Date(now.getTime() - rule.days * 864e5)) : keptFrom(rule.months, now);
  const old = (key) => { const day = rule.dayIn(key); return isDay(day) && day < from; };
  const keysIn = async (query) => (await store.list(query)).blobs.map((b) => b.key);
  let keys = [];
  if (rule.byDay) {
    // The day comes first in these keys, so the old days are found without listing the rest.
    const { directories = [] } = await store.list({ directories: true });
    const days = directories.map((d) => d.replace(/\/$/, '')).filter((d) => old(`${d}/`)).sort();
    for (const day of days) if (keys.length < max) keys.push(...(await keysIn({ prefix: `${day}/` })));
  } else {
    keys = (await keysIn({})).sort((a, b) => (rule.dayIn(a) < rule.dayIn(b) ? -1 : 1));
  }
  keys = keys.filter(old).slice(0, max);
  for (let i = 0; i < keys.length; i += 20) await Promise.all(keys.slice(i, i + 20).map((k) => store.delete(k)));
  return keys.length;
}

/** Every rule in turn. One store failing doesn't stop the others. Returns { store: deleted } with null for a failure. */
export async function pruneAll({ open = blobStore, now = new Date(), max = MAX_PER_STORE } = {}) {
  const done = {};
  for (const rule of RULES) {
    try {
      const store = await open({ name: rule.store, consistency: 'strong' });
      done[rule.store] = store ? await prune(rule, { store, now, max: rule.max ?? max }) : 0;
    } catch { done[rule.store] = null; }
  }
  return done;
}
