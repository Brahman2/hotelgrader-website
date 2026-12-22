// How hotels and days are named in the stores. No imports, so anything can use it, tests included.

/** Lower case, no accents, words joined by hyphens. */
export const slug = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** A hotel by the name and place it was asked for. The scan caches use this. */
export const scanKey = (t) => [slug(t.hotel), slug(t.city), slug(t.state)].join('_');

/** A hotel in the history: Google's listing id when we have one (the same however the name was typed), else the scan key. */
export const hotelKey = (token, t) => String(token ?? '').replace(/[^A-Za-z0-9_-]/g, '') || scanKey(t);

/** A date as YYYY-MM-DD, in UTC. Every day in the stores is a UTC day. */
export const dayOf = (d = new Date()) => d.toISOString().slice(0, 10);

/** True for a real calendar day written as YYYY-MM-DD. */
export function isDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s ?? ''))) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && dayOf(d) === s;
}

/** Part of a key that keeps two writes in the same millisecond apart. */
export const randomId = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');
