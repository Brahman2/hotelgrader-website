// Deleting a person's data by email address, for the admin (see docs/data.md).
//
// Removes everything our own stores hold under that address: their contact record (name, country, hotels and
// consent), any feedback that carries the address, and their line in the monthly send records. Readings about
// hotels stay: they aren't about the person. Copies outside our stores have to be deleted by hand: ELSEWHERE.

import { blobStore } from './blobs.mjs';
import { STORE as FEEDBACK } from './feedback.mjs';

/** Where else an address can be. The admin shows this after a deletion. */
export const ELSEWHERE = 'the leads sheet, the “report-card” form in Netlify, the team’s inbox, their customer record in Stripe if they paid for Pro, and any outreach batch you uploaded with that address';

const tidy = (email) => String(email ?? '').trim().toLowerCase();

/** True when the text holds exactly this address: "ann@x.com" is not in "joann@x.com" or "ann@x.com.au". */
function mentions(text, email) {
  const found = String(text ?? '').toLowerCase().match(/[^\s@<>()[\]",;:]+@[^\s@<>()[\]",;:]+/g) ?? [];
  return found.some((x) => x.replace(/[.!?'’]+$/, '') === email);
}

/**
 * Deletes one address. `id` is its key in the contacts store. The contact record goes last, so if a store fails
 * part-way the person is still on the list and the deletion can be run again.
 * Returns what was deleted: { contact, consent, hotels, feedback, sendRecords }. Throws when a store can't be read.
 */
export async function eraseContact(email, id, { open = blobStore } = {}) {
  const who = tidy(email);
  if (!who || !id) throw new Error('no address');
  const [contacts, feedback, monthly] = await Promise.all(['contacts', FEEDBACK, 'monthly'].map((name) => open({ name, consistency: 'strong' })));
  const out = { contact: false, consent: false, hotels: 0, feedback: 0, sendRecords: 0 };

  const notes = (await feedback.list()).blobs.map((b) => b.key);
  for (let i = 0; i < notes.length; i += 20) {
    await Promise.all(notes.slice(i, i + 20).map(async (key) => {
      const f = await feedback.get(key, { type: 'json' });
      if (!f || (tidy(f.email) !== who && !mentions(f.note, who))) return;
      await feedback.delete(key);
      out.feedback += 1;
    }));
  }

  // The send records list who got each month's email and who was skipped.
  for (const { key } of (await monthly.list({ prefix: 'send-' })).blobs) {
    const run = await monthly.get(key, { type: 'json' });
    const lists = [run?.sent, run?.skipped].filter((x) => x && Object.hasOwn(x, who));
    if (!lists.length) continue;
    for (const x of lists) delete x[who];
    await monthly.setJSON(key, run);
    out.sendRecords += 1;
  }

  const c = await contacts.get(id, { type: 'json' });
  if (c && tidy(c.email) === who) {
    await contacts.delete(id);
    Object.assign(out, { contact: true, consent: !!c.consent, hotels: c.hotels?.length ?? 0 });
  }
  return out;
}
