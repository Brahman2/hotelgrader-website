// How often one caller may do something that sends mail or costs money, and how much of it the site does in a day.
//
// Nothing here is a number that is read, added to and written back: two calls at once would lose each other's count
// (the same reason as in meter.mjs). Each use is a small key of its own, and counting is listing the keys. A key
// says when and what. "Who" is a keyed hash, so no address and no email is kept. They are deleted within three days
// (netlify/lib/retention.mjs).
//
//   2026-12-22/send-code-to/3f9a…/1766390400000-k3j9x2ab       one use, by the time it happened
//   2026-12-22/new-hotels/1766390400000-k3j9x2ab_<scan key>    one of the day's places for a new hotel

import { createHmac } from 'node:crypto';
import { blobStore } from './blobs.mjs';
import { dayOf, randomId } from './keys.mjs';

export const STORE = 'limits-v1';
const open = () => blobStore({ name: STORE, consistency: 'strong' });
const hash = (name, who) => createHmac('sha256', process.env.VERIFY_SECRET || 'local').update(`${name}|${who}`).digest('hex').slice(0, 24);

/** The network a call came from: the address itself, or for IPv6 the first half, since one connection owns all of it. */
export function networkOf(ip) {
  const s = String(ip ?? '').trim().toLowerCase();
  if (!s.includes(':')) return s;
  if (s.includes('.')) return s.slice(s.lastIndexOf(':') + 1); // an IPv4 address written as IPv6
  const [head, tail] = s.split('::');
  const h = head.split(':').filter(Boolean);
  const t = (tail ?? '').split(':').filter(Boolean);
  const full = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return full.slice(0, 4).map((x) => x.padStart(4, '0')).join(':');
}
/** Who is calling, for `allow`. Empty when the platform didn't say. */
export const callerOf = (req, context) => networkOf(context?.ip || req?.headers?.get?.('x-nf-client-connection-ip') || '');

/**
 * Counts one use and says whether it may go ahead. `rules` is a list of { max, minutes }: at most `max` uses in the
 * last `minutes`, or since midnight UTC when `minutes` is left out. A refused use isn't stored, so asking again and
 * again costs nothing. When many arrive at once, the first ones through keep their places.
 * `ifDown` is the answer when the store can't be read: true for a visitor waiting for a code, false for spending.
 */
export async function allow(name, who, rules, { store, now = new Date(), ifDown = true } = {}) {
  if (!who) return true;
  try {
    const s = store ?? (await open());
    if (!s) return true; // a local run: nowhere to count
    const at = now.getTime();
    const dirOn = (d) => `${dayOf(d)}/${name}/${hash(name, who)}/`;
    const dir = dirOn(now);
    // Just after midnight, a window of minutes also covers the end of yesterday.
    const dirs = [...new Set([dirOn(new Date(at - Math.max(0, ...rules.map((r) => r.minutes ?? 0)) * 60000)), dir])];
    const midnight = Date.parse(`${dayOf(now)}T00:00:00Z`);
    const mine = `${at}-${randomId()}`;
    const used = async () => (await Promise.all(dirs.map(async (d) => (await s.list({ prefix: d })).blobs.map((b) => b.key.slice(d.length))))).flat().sort();
    const inWindow = (keys, r) => keys.filter((k) => Number(k.split('-')[0]) >= (r.minutes ? at - r.minutes * 60000 + 1 : midnight));
    const before = await used();
    if (rules.some((r) => inWindow(before, r).length >= r.max)) return false;
    await s.set(dir + mine, '1');
    const after = await used();
    return rules.every((r) => inWindow(after, r).indexOf(mine) < r.max);
  } catch { return ifDown; }
}

/**
 * One of today's `cap` places for a new hotel. A hotel keeps its place all day, so asking again is free, and when
 * more arrive at once than there are places left, the first ones get them. False when the count can't be read:
 * a scan that can't be counted isn't started.
 */
export async function takeSlot(id, cap, { store, now = new Date() } = {}) {
  try {
    const s = store ?? (await open());
    if (!s) return true; // a local run
    const dir = `${dayOf(now)}/new-hotels/`;
    // The hotels holding a place, in the order they came.
    const held = async () => [...new Set((await s.list({ prefix: dir })).blobs.map((b) => b.key.slice(dir.length)).sort().map((k) => k.slice(k.indexOf('_') + 1)))];
    const before = await held();
    if (before.includes(id)) return true;
    if (before.length >= cap) return false;
    const mine = `${dir}${now.getTime()}-${randomId()}_${id}`;
    await s.set(mine, '1');
    if ((await held()).indexOf(id) < cap) return true;
    await s.delete(mine);
  } catch { /* can't count: don't spend */ }
  return false;
}
