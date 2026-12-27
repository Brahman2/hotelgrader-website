// The assessment history: what each finished scan found, kept for two years (see docs/data.md).
//
// The scan's own caches forget a hotel after a day or a week. This store keeps one record per hotel, per day, per
// method version: the grade, every check, and the readings behind them. So a grade can be shown over time, and an
// old scan can be graded again under a newer method without paying for new searches.
//
// Records are only ever added. The one exception is a fuller scan of the same hotel on the same day, which
// replaces the thinner one. It holds nothing about visitors: no names, no email addresses, no contacts. And it is
// one way: a record is made from a grade, and nothing here goes back into one.

import { METHOD_VERSION, assess, compSet } from '../../shared/assess.mjs';
import { blobStore } from './blobs.mjs';
import { dayOf, hotelKey, isDay, scanKey } from './keys.mjs';
import { countOnce } from './meter.mjs';

export const STORE = 'assessments-v1';
const open = () => blobStore({ name: STORE, consistency: 'strong' });

/**
 * How a scan ended: 'assessed', 'conflicts' (two different properties behind one name), 'limited' (we were out of
 * searches), 'failed' (nothing to grade), or '' while it's still running or waiting for the visitor to pick a hotel.
 */
export function outcomeOf(scan) {
  if (!scan) return 'failed';
  if (scan.pending || scan.identity?.status === 'need-location') return '';
  if (scan.identity?.status === 'conflict') return 'conflicts';
  if (scan.limited) return 'limited';
  return scan.base ? 'assessed' : 'failed';
}

// ---------- the record ----------

/** A list without one field of each item. */
const without = (list, field) => (list ?? []).map(({ [field]: _, ...rest }) => rest);
/** Review themes without the guest's phrase each one carries. The name and the count are what's graded. */
export const unquoted = (themes) => (themes ? { ...themes, positive: without(themes.positive, 'quote'), negative: without(themes.negative, 'quote') } : null);

/**
 * The readings worth keeping, with everything about people taken out.
 *  - Guests' own words stay out: a grade never reads them, and the reviews aren't ours to archive. A review keeps only
 *    the fields named here, so a name or profile link can't slip in either. A theme keeps its name and count without
 *    the example phrase, and a search result loses Google's extract, which can quote a review.
 *  - The hotel's reply keeps its date and not its words, because replies greet guests by name.
 *  - Email addresses found on the hotel's site are counted, not kept: some are a person's own.
 *  - The page's opening text, the screenshot and the ad libraries aren't graded, and are left out for size.
 */
export function evidenceOf({ base, crawl, live }) {
  const { prices = null, rivals = null, search = null, ai = null, market = null, gbp = null, reviews, social = null, peers = null, tripadvisor = null, speed, themes = null, look = null } = live ?? {};
  const { excerpt, ...site } = crawl ?? {};
  const { screenshot, ...run } = speed ?? {};
  return {
    base,
    crawl: crawl ? { ...site, ...(site.contact ? { contact: { ...site.contact, emails: (site.contact.emails ?? []).map(() => 'not kept') } } : {}) } : null,
    live: {
      prices, rivals, ai, market, gbp, social, peers, tripadvisor, look,
      search: search ? { ...search, results: without(search.results, 'snippet') } : null,
      themes: unquoted(themes),
      speed: speed ? run : null,
      reviews: reviews ? {
        ok: !!reviews.ok, fetchedAt: reviews.fetchedAt ?? null, source: reviews.source ?? '', total: reviews.total ?? null, replied: reviews.replied ?? null, more: !!reviews.more,
        reviews: (reviews.reviews ?? []).map((r) => ({
          source: r.source, rating: r.rating ?? null, when: r.when ?? '', days: r.days ?? null, sub: r.sub ?? null, reply: r.reply ? { when: r.reply.when ?? '' } : null,
        })),
      } : null,
    },
  };
}

const identityOf = (scan) => ({ ...scan.identity, asked: scan.base.hotelName, city: scan.base.city, state: scan.base.state, scanKey: scan.key });

/**
 * Where a scan belongs: the hotel, the day and the method. The day is when the prices were read, not when the page
 * was opened, so a report opened again the next morning is still the same scan.
 */
function placeOf(identity, base, now) {
  const read = String(base._meta?.generatedAt ?? '').slice(0, 10);
  return { key: hotelKey(identity.token, { hotel: identity.asked, city: identity.city, state: identity.state }), day: isDay(read) ? read : dayOf(now), method: METHOD_VERSION };
}
const idOf = (place) => `${place.key}/${place.day}_${place.method}`;

/** A kept scan, graded again under the method in this code. Spends nothing. */
export const regrade = (record) => assess(record.evidence.base, record.evidence.crawl, record.evidence.live);

/** The record for one set of readings. Graded from the cleaned readings, so it can always be worked out again from what's kept. */
function build(identity, evidence, now) {
  const a = regrade({ evidence });
  return {
    v: 1, ...placeOf(identity, evidence.base, now), at: a.scannedAt, savedAt: now.toISOString(),
    identity,
    score: a.score, letter: a.letter, graded: a.graded, gradeState: a.gradeState, confidence: a.confidence,
    coverage: Math.round(a.coverage * 1000) / 1000,
    counts: a.counts,
    parts: a.functions.map((f) => ({ key: f.key, weight: f.weight, score: f.score, coverage: Math.round(f.coverage * 1000) / 1000, brandRun: f.brandRun })),
    checks: a.functions.flatMap((f) => f.checks.map((c) => ({
      id: `${f.key}.${c.id}`, max: c.max, earned: c.earned, status: c.status, observed: c.observed, source: c.source, when: c.when, brandRun: c.brandRun, shownOnly: c.shownOnly, notBuilt: c.notBuilt,
    }))),
    compSet: compSet(evidence.base, evidence.live),
    parity: (a.prices?.parity?.nights ?? []).flatMap((n) => n.channels.map((c) => ({ ...c, night: n.night, kind: n.kind, nights: n.nights }))),
    priorities: a.priorities.map((p) => ({ id: p.id, points: p.points, title: p.title })),
    evidence,
  };
}

/** The record a finished scan leaves. */
export const recordOf = (scan, now = new Date()) => build(identityOf(scan), evidenceOf(scan), now);

// ---------- writing ----------

/** Saves a record, unless the one already there for that hotel, day and method observed more. */
async function save(rec, had, s) {
  if (had && rec.counts.observed < had.counts.observed) return { status: 'kept', record: had };
  await s.setJSON(idOf(rec), rec);
  return { status: had ? 'replaced' : 'new', record: rec };
}

const countGrade = (rec) => countOnce(rec.graded ? 'completed' : 'failed', rec.key, rec.day);

/**
 * What to do once a scan has answered: keep the assessment if there is one, and count how the scan ended.
 * Never throws, because it runs after the visitor has their answer. Returns { status, record? }.
 */
export async function finishScan(target, scan, { store, now = new Date() } = {}) {
  try {
    const how = outcomeOf(scan);
    if (!how) return { status: 'pending' };
    if (how !== 'assessed') {
      countOnce(how, scan?.key || scanKey(target), dayOf(now));
      return { status: how };
    }
    const rec = recordOf(scan, now);
    countGrade(rec);
    const s = store ?? (await open());
    if (!s) return { status: 'no-store', record: rec };
    return await save(rec, await s.get(idOf(rec), { type: 'json' }), s);
  } catch (err) {
    console.error(`assessment not kept: ${String(err?.message || err).slice(0, 200)}`);
    return { status: 'error' };
  }
}

/**
 * Adds a reading that finishes after the scan has answered (`speed`, `themes` or `look`) to the record that scan
 * left, and grades it again. Without this the history would miss the parts those readings carry.
 * It only updates a record that exists, so a scan held back for a conflict still leaves none. Never throws.
 */
export async function addReading(scan, name, reading, { store, now = new Date() } = {}) {
  try {
    if (!reading?.ok || !scan?.base) return { status: 'skipped' };
    const s = store ?? (await open());
    if (!s) return { status: 'no-store' };
    const { [name]: clean } = evidenceOf({ live: { [name]: reading } }).live;
    const id = idOf(placeOf(identityOf(scan), scan.base, now));
    let got = { status: 'no-record' };
    // Two of these can finish at the same moment and one write would lose the other, so look again after writing.
    for (let i = 0; i < 2; i++) {
      const had = await s.get(id, { type: 'json' });
      if (!had) return got;
      if (had.evidence.live[name]?.fetchedAt === clean.fetchedAt) return i ? got : { status: 'kept', record: had };
      const rec = build(had.identity, { ...had.evidence, live: { ...had.evidence.live, [name]: clean } }, now);
      got = await save(rec, had, s);
      if (got.status === 'kept') return got;
      countGrade(rec);
    }
    return got;
  } catch (err) {
    console.error(`reading not added to the assessment: ${String(err?.message || err).slice(0, 200)}`);
    return { status: 'error' };
  }
}

// ---------- reading ----------

// "2026-12-21_2.10" is newer than "2026-12-21_2.9".
const order = (key) => { const [day, version = ''] = key.slice(key.lastIndexOf('/') + 1).split('_'); return [day, ...version.split('.').map((n) => n.padStart(6, '0'))].join('.'); };
const newestFirst = (a, b) => (order(a) < order(b) ? 1 : -1);

/** A hotel's records, newest first. `key` is hotelKey(listing token, { hotel, city, state }) from keys.mjs. Throws when the store can't be read. */
export async function history(key, { limit = 24, store } = {}) {
  const s = key ? store ?? (await open()) : null;
  if (!s) return [];
  const keys = (await s.list({ prefix: `${key}/` })).blobs.map((b) => b.key).sort(newestFirst).slice(0, limit);
  return (await Promise.all(keys.map((k) => s.get(k, { type: 'json' })))).filter(Boolean);
}

/** A hotel's newest record, or null. */
export const latest = async (key, { store } = {}) => (await history(key, { limit: 1, store }))[0] ?? null;
