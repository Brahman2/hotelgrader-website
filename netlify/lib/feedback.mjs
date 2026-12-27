// What people tell us about a report: a note, or a verdict on one finding ("wrong", "intentional", "fixed").
//
// Every one is kept in "feedback-v1" and never changed, one key each:
//
//   2026-12-21/201530123-k3j9x2ab
//
// The key is the UTC day and time it came in, so the newest are found without opening the rest. Feedback is read by
// people in the admin. It has no way into a grade: a correction changes a score only when someone changes the method.

import { blobStore } from './blobs.mjs';
import { dayOf, isDay, randomId, scanKey } from './keys.mjs';

export const STORE = 'feedback-v1';
const open = () => blobStore({ name: STORE, consistency: 'strong' });

export const VERDICTS = ['wrong', 'intentional', 'fixed'];
// A check ("rates.parity") or a recommendation ("stale-buttons").
const FINDING = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
const VERSION = /^\d{1,3}(\.\d{1,3}){0,2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max) : '');
const line = (v, max) => text(typeof v === 'string' ? v.replace(/\s+/g, ' ') : v, max);

/**
 * Checks what the page sent. Returns { entry } to store, or { error } to show.
 * Valid: a note of five characters or more, or a finding with a verdict (the note can be empty then). A finding or
 * verdict we don't recognise is dropped, and a note sent with it still counts.
 * The visitor's email is kept only when they typed it on that form (`emailTyped`): the page also sends the address
 * someone signed in with, and that is for the team's reply, not for this store.
 */
export function readFeedback(body, now = new Date()) {
  const hotel = line(body?.hotel, 120);
  const note = text(body?.message, 2000);
  const finding = FINDING.test(line(body?.finding, 100)) ? line(body.finding, 100) : '';
  const verdict = VERDICTS.includes(body?.verdict) ? body.verdict : '';
  if (!hotel || (note.length < 5 && !(finding && verdict))) return { error: 'Tell us what is wrong.' };
  const city = line(body.city, 80);
  const state = line(body.state, 80);
  const version = line(body.version, 12);
  const email = line(body.email, 200).toLowerCase();
  // A request for an audit is no use without a way to answer it.
  if (finding === 'security-audit' && !(body.emailTyped === true && EMAIL.test(email))) return { error: 'Add your email so we can answer.' };
  return {
    entry: {
      at: now.toISOString(), hotelKey: scanKey({ hotel, city, state }), hotel, city, state, finding, verdict, note,
      ...(VERSION.test(version) ? { version } : {}),
      ...(body.emailTyped === true && EMAIL.test(email) ? { email } : {}),
    },
  };
}

/** Keeps one entry. True once it's stored. */
export async function saveFeedback(entry, { store } = {}) {
  const s = store ?? (await open());
  if (!s) return false;
  await s.setJSON(`${entry.at.slice(0, 10)}/${entry.at.slice(11, 23).replace(/\D/g, '')}-${randomId()}`, entry);
  return true;
}

/** The newest entries, newest first. Throws when the store can't be read. */
export async function listFeedback(limit = 50, { store } = {}) {
  const s = store ?? (await open());
  if (!s) return [];
  const { directories = [] } = await s.list({ directories: true });
  const days = directories.map((d) => d.replace(/\/$/, '')).filter(isDay).sort().reverse();
  const keys = [];
  for (const day of days) {
    if (keys.length >= limit) break;
    keys.push(...(await s.list({ prefix: `${day}/` })).blobs.map((b) => b.key).sort().reverse());
  }
  return (await Promise.all(keys.slice(0, limit).map((k) => s.get(k, { type: 'json' })))).filter(Boolean);
}
