// Two questions the report asks before it says something about a hotel: "is this the same phone number?" and "does this
// text name the hotel?" Both have a careful answer and a wrong one, so the rules live here once, for the report and the
// notes alike. Runs in the browser, on the server and in the tests.

/** A phone number's digits, without leading zeros. */
export const digits = (p) => String(p ?? '').replace(/\D/g, '').replace(/^0+/, '');

/**
 * Whether two phone numbers could be one number written two ways. A country code, a leading zero and an extension come
 * and go between Google and a tap-to-call link, so eight digits in a row in common are enough.
 */
export const sameNumber = (p, q) => { const [a, b] = [digits(p), digits(q)]; return a.includes(b.slice(-8)) || b.includes(a.slice(-8)); };

const plain = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const words = (s) => plain(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
const inARow = (all, some) => some.length > 0 && ` ${all.join(' ')} `.includes(` ${some.join(' ')} `);

// Words any hotel's name can have, so they never tell one hotel from another.
const FILLER = new Set(['the', 'a', 'an', 'and', 'by', 'at', 'of', 'hotel', 'hotels', 'resort', 'resorts']);
const LODGING = new Set(['inn', 'lodge', 'motel', 'suites', 'spa', 'hostel', 'club', 'house']);

/**
 * Whether a text names a hotel: true, false, or null when we can't tell. `place` is its town and state.
 *
 * People and assistants shorten a name: "The Marlow" for "The Marlow Hotel, a Group Resort". And a name's one word of its
 * own can be an ordinary word ("plaza"). So the short forms count as the name, and "no" needs more than a missing name:
 * if the hotel's own words are all in the text but not as its name, the answer is null.
 */
export function namedIn(text, name, place = '') {
  const town = new Set(words(place));
  const bare = (ws) => ws.filter((w) => !FILLER.has(w) && !town.has(w));
  const own = (ws) => bare(ws).filter((w) => !LODGING.has(w));
  const raw = plain(text), said = words(text);
  // The whole name, then the part before a comma, a bracket, a dash or "by", then the part before "at".
  const forms = [...new Set([/$^/, /[,(|]|\s[-–—]\s|\sby\s/i, /[,(|]|\s[-–—]\s|\s(?:by|at)\s/i].map((cut) => plain(name).split(cut)[0].trim()))].filter(Boolean);
  if (!words(name).length || !said.length) return null; // a name in another script, or nothing to read

  /** Every time the word stands in the text with a capital letter, as a name would: the words either side of it. */
  const capitals = (w) => [...raw.matchAll(new RegExp(`(\\bthe\\s+)?\\b(${w})\\b(\\s+(?:hotel|inn|resort|lodge|motel|suites)\\b)?`, 'gi'))].filter((m) => /^[A-Z0-9]/.test(m[2]));

  for (const [i, form] of forms.entries()) {
    const the = /^the\s/i.test(form);
    const ws = words(form).slice(the ? 1 : 0);
    const tells = own(ws).length > 0;
    if (ws.length > 1 && (i === 0 || tells || ws.some((w) => town.has(w))) && inARow(said, ws)) return true;
    if (tells && bare(ws).length > 1 && inARow(bare(said), bare(ws))) return true;
    if (tells && bare(ws).length === 1 && capitals(bare(ws)[0]).some((m) => /^\s+[A-Z]/.test(m[3] ?? '') || (the && /^T/.test(m[1] ?? '')) || (ws.length === 1 && !the))) return true;
  }
  const short = words([...forms].reverse().find((f) => own(words(f)).length) ?? name).filter((w, i) => i || w !== 'the');
  const mine = own(short);
  if (mine.length === 1 ? capitals(mine[0]).length > 0 : mine.length > 1 && mine.every((w) => said.includes(w))) return null;
  // "Crane Hotel" for the Crane Hotel Golf Resort: likely this one, but not surely.
  const pair = short.slice(0, 2);
  if (own(pair).length === 1 && pair.some((w) => /^(hotel|resort)s?$/.test(w) || LODGING.has(w)) && inARow(said, pair)) return null;
  return false;
}
