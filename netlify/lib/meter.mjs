// The usage meter: how many scans, searches, model reads and emails a day, and what a finished grade costs.
//
// Netlify Blobs can't add to a number: two functions that read 7 and each write 8 lose a count. So nothing here
// is ever updated. Each function call adds up what it spent and writes one small new key when it's done, and
// reading a day means listing its keys and adding them up. The counts are in the key itself, so one list call
// reads a whole day without opening anything:
//
//   2026-12-21/k3j9x2ab.searches-14.emails-1                what one function call spent
//   2026-12-21/example-hotel_austin_tx.started-1            how one hotel's scan went that day
//
// The second kind is named after the hotel, so the page asking five times, or a second visitor, writes the same
// key again and the hotel still counts once a day. Days are UTC. No personal data is stored.

import { beside, provider, takePlain, takeSearches } from '../../scanner/serpapi.mjs';
import { blobStore } from './blobs.mjs';
import { dayOf, randomId } from './keys.mjs';

export const STORE = 'meter-v1';
const open = () => blobStore({ name: STORE, consistency: 'strong' });

/**
 * What is counted. The first five count hotels, once each a day: started (we began spending on it), completed (it got
 * a grade), limited (turned away because the plan or the daily cap was used up), failed (no grade), conflicts (two
 * different properties behind one name). The rest count every one. `plainSearches` are the
 * ones among `searches` that SerpApi answered beside another provider, at its own price.
 */
export const COUNTERS = ['started', 'completed', 'limited', 'failed', 'conflicts', 'searches', 'plainSearches', 'photoReads', 'themeReads', 'emails'];

// What one of each costs us, in dollars. A search costs what its provider charges. The two model reads are estimates. Each can be set in Netlify.
const UNIT_COSTS = {
  searches: { env: 'COST_PER_SEARCH', get usd() { return provider().usdPerSearch; } },
  photoReads: { env: 'COST_PER_PHOTO_READ', usd: 0.08 },
  themeReads: { env: 'COST_PER_THEMES_READ', usd: 0.01 },
};
/** The unit costs in use: the ones above, or the environment's. */
export function unitCosts() {
  return Object.fromEntries(Object.entries(UNIT_COSTS).map(([name, c]) => {
    const set = process.env[c.env];
    const v = Number(set);
    return [name, set && Number.isFinite(v) && v >= 0 ? v : c.usd];
  }));
}

/** What a plain Google search costs, when SerpApi answers those beside another provider. Null when every search costs the same. */
export function plainCost() {
  const other = beside();
  if (!other) return null;
  const set = process.env.COST_PER_PLAIN_SEARCH;
  const v = Number(set);
  return set && Number.isFinite(v) && v >= 0 ? v : other.usdPerSearch;
}
/** What `n` searches cost, `plain` of them answered by SerpApi beside another provider. */
export function searchesUsd(n, plain = 0) {
  const each = unitCosts().searches, p = Math.min(plain, n);
  return (n - p) * each + p * (plainCost() ?? each);
}
/** How many of a scan's new searches SerpApi answered beside another provider. */
export const plainIn = (scan, sinceIso) => [scan?.live?.search, scan?.live?.prices, scan?.live?.reviews, scan?.live?.gbp, ...(scan?.live?.market?.readings ?? [])]
  .filter((r) => r && (r.checkedAt ?? r.fetchedAt ?? '') >= sinceIso).reduce((n, r) => n + (r.plainSearches ?? (r.by === 'serpapi' ? r.searches ?? 0 : 0)), 0);
/** The most the searches of one full reading can cost. */
export const worstSearchesUsd = (n) => Math.max(searchesUsd(n), searchesUsd(n, beside()?.perScan ?? 0));

// ---------- counting ----------

let buffer = {};
let once = [];

/** Count something this function call did. Written by the next flush(). */
export function count(name, n = 1) { if (n > 0) buffer[name] = (buffer[name] ?? 0) + n; }

// Reads that were never sent to the model, or that it turned away. They cost nothing.
const UNSENT = /^(no-key|too-little|too-few-reviews|bad-key|rate-limited|api-)/;
/** Count one model read (`photoReads` or `themeReads`) from its result. */
export function countRead(name, got) { if (got.ok || !UNSENT.test(got.error)) count(name); }

/** Count a step in one hotel's scan. The same hotel, step and day only ever count once. */
export function countOnce(name, id, day = dayOf()) { once.push({ name, id, day }); }

/** Write what has been counted since the last flush. Best effort: anything that couldn't be written waits for the next one. */
export async function flush({ store, now = new Date() } = {}) {
  count('searches', takeSearches());
  count('plainSearches', takePlain());
  const counts = buffer;
  const events = once;
  buffer = {};
  once = [];
  const parts = COUNTERS.filter((n) => counts[n]).map((n) => `${n}-${counts[n]}`);
  if (!parts.length && !events.length) return;
  const s = store ?? (await open());
  if (!s) return; // not on Netlify: there is nowhere to keep it
  const write = async (key, putBack) => { try { await s.setJSON(key, { at: now.toISOString() }); } catch { putBack(); } };
  await Promise.all([
    parts.length ? write(`${dayOf(now)}/${randomId()}.${parts.join('.')}`, () => { for (const [name, n] of Object.entries(counts)) count(name, n); }) : null,
    ...events.map((e) => write(`${e.day}/${e.id}.${e.name}-1`, () => once.push(e))),
  ]);
}

/** Run something after the answer has gone, so it never slows one down. Never throws. Netlify keeps the function alive for it when it can. */
export function later(context, work) {
  const p = new Promise((r) => { setTimeout(r, 0); }).then(() => work()).catch(() => null);
  try { context?.waitUntil?.(p); } catch { /* it still runs, just without a promise that it finishes */ }
  return p;
}

// ---------- reading ----------

/** "2026-12-21/k3j9x2ab.searches-14.started-1" as { day, id, counts }. */
export function parseKey(key) {
  const [day, rest = ''] = String(key).split('/');
  const [id, ...parts] = rest.split('.');
  const counts = {};
  for (const p of parts) {
    const m = p.match(/^([A-Za-z]+)-(\d+)$/);
    if (m && COUNTERS.includes(m[1])) counts[m[1]] = (counts[m[1]] ?? 0) + Number(m[2]);
  }
  return { day, id, counts };
}

const round = (n) => Math.round(n * 10000) / 10000;

/** Adds the cost, and the cost per completed grade: null when nothing was completed, never a division by zero. */
function costed(counts, unit) {
  const reads = Object.entries(unit).reduce((n, [name, each]) => n + (name === 'searches' ? 0 : counts[name] * each), 0);
  const usd = reads + searchesUsd(counts.searches, counts.plainSearches);
  return { ...counts, usd: round(usd), perGrade: counts.completed > 0 ? round(usd / counts.completed) : null };
}

/** The sum of a day's keys. */
export function sumKeys(keys) {
  const out = Object.fromEntries(COUNTERS.map((n) => [n, 0]));
  const parsed = keys.map(parseKey);
  // Page speed, review themes and the photo read arrive after the scan. A hotel can fall short of a grade at
  // first and get one a minute later: that is one completed scan, not a failed one as well.
  const graded = new Set(parsed.filter((k) => k.counts.completed).map((k) => k.id));
  for (const { id, counts } of parsed) {
    for (const [name, n] of Object.entries(counts)) if (name !== 'failed' || !graded.has(id)) out[name] += n;
  }
  return out;
}

/**
 * The last `days` days, newest first, with the total. Throws when the store can't be read.
 * Each day and the total carry every counter, `usd` and `perGrade` (cost per completed grade, or null).
 */
export async function usage(days = 14, { store, now = new Date() } = {}) {
  const s = store ?? (await open());
  const unit = unitCosts();
  const list = Array.from({ length: days }, (_, i) => dayOf(new Date(now.getTime() - i * 864e5)));
  const sums = await Promise.all(list.map(async (day) => sumKeys(s ? (await s.list({ prefix: `${day}/` })).blobs.map((b) => b.key) : [])));
  const total = Object.fromEntries(COUNTERS.map((n) => [n, sums.reduce((t, d) => t + d[n], 0)]));
  return { days: list.map((day, i) => ({ day, ...costed(sums[i], unit) })), total: costed(total, unit), unit, plainCost: plainCost() };
}
