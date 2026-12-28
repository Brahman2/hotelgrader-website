// The scoring rules a hotel's grade rests on: what carries points, what counts as seen, when there is a letter,
// and that a missing reading is never scored as a fault.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assess, FUNCTIONS, MIN_COVERAGE, METHOD_VERSION, BIG_PART } from '../shared/assess.mjs';
import { BASIC_CREDIT, CHECKS, FIXES, OWNERS, checksIn, countsFor } from '../shared/checks.mjs';
import { softBrandOf, BRAND_RUN_CHECKS } from '../shared/brands.mjs';

const real = JSON.parse(readFileSync(new URL('./fixtures/halekulani-2026-12.json', import.meta.url)));
const copy = (x) => JSON.parse(JSON.stringify(x));
const part = (a, key) => a.functions.find((f) => f.key === key);
const find = (a, fn, id) => part(a, fn).checks.find((c) => c.id === id);
/** The saved reading with the slower readings filled in, so every part has evidence. */
const full = () => {
  const r = copy(real);
  r.live.speed = { ok: true, fetchedAt: '2026-12-16T00:00:00Z', mobile: { score: 82 }, desktop: { score: 95 }, field: null };
  const subjects = ['guest room', 'bathroom', 'view', 'exterior', 'pool'];
  r.live.look = { ok: true, fetchedAt: '2026-12-16T00:00:00Z', photos: Array.from({ length: 10 }, (_, i) => ({ n: i + 1, src: 'listing', subject: subjects[i % 5], issues: [], note: '' })), positioning: { clarity: 'clear', suits: 'couples', reasons: ['on the beach', 'quiet'] } };
  return r;
};
const run = (r) => assess(r.base, r.crawl, r.live);

test('every part’s checks add up to 100 points, and the parts to 100', () => {
  for (const f of FUNCTIONS) assert.equal(checksIn(f.key).reduce((n, c) => n + c.points, 0), 100, f.key);
  assert.equal(FUNCTIONS.reduce((n, f) => n + f.weight, 0), 100);
  assert.deepEqual(FUNCTIONS.map((f) => f.weight), FUNCTIONS.map((f) => f.weight).sort((a, b) => b - a), 'the report says the parts are in order of weight');
});

test('a basic earns half its points when passed and costs all of them when failed', () => {
  assert.equal(BASIC_CREDIT, 0.5);
  const basic = { max: 20, basic: true }, other = { max: 20 };
  assert.equal(countsFor({ ...basic, earned: 1 }), 10);
  assert.equal(countsFor({ ...basic, earned: 0 }), 20);
  assert.equal(countsFor({ ...basic, earned: 0.5 }), 15);
  for (const earned of [0, 0.5, 1]) assert.equal(countsFor({ ...other, earned }), 20);
  for (const [key, c] of Object.entries(CHECKS)) if (c.basic) assert.ok(c.points > 0, `${key} is a basic with no points`);
});

test('the grade is what the checks earned over what they count for', () => {
  const a = run(full());
  const seen = a.functions.flatMap((f) => f.checks.filter((c) => c.max > 0 && c.earned != null).map((c) => ({ ...c, share: f.weight / f.checks.reduce((n, x) => n + x.max, 0) })));
  const by = (of) => seen.reduce((n, c) => n + c.share * of(c), 0);
  const want = (100 * by((c) => countsFor(c) * c.earned)) / by(countsFor);
  assert.ok(Math.abs(a.rawScore - want) <= 1, `${a.rawScore} against ${want}`);
  assert.ok(want < (100 * by((c) => c.max * c.earned)) / by((c) => c.max), 'passed basics lift the grade less than their full points would');
  // Halving a passed basic isn't a gap in what we read.
  const booking = part(a, 'booking');
  assert.equal(booking.coverage, 1);
  assert.equal(booking.score, 100);
  assert.equal(booking.counted, 0.5);
});

test('passing a basic never scores below failing it', () => {
  const r = full();
  const good = run(r);
  r.live.prices.hotel.phone = ''; if (r.live.gbp) r.live.gbp.phone = '';
  const bad = run(r);
  assert.equal(find(good, 'profiles', 'gbp-phone').earned, 1);
  assert.equal(find(bad, 'profiles', 'gbp-phone').earned, 0);
  assert.equal(part(bad, 'profiles').score, Math.round((100 * 45) / 55), 'the failed 10 points cost in full against 90 halved');
  assert.ok(bad.rawScore < good.rawScore);
});

test('the report and the registry describe the same checks', () => {
  for (const crawl of [real.crawl, { ok: false, error: 'http-403' }, null]) {
    const a = assess(real.base, crawl, real.live);
    const shown = a.functions.flatMap((f) => f.checks.map((c) => `${f.key}.${c.id}`));
    for (const key of shown) assert.ok(CHECKS[key], `no registry entry for ${key}`);
    assert.equal(new Set(shown).size, shown.length, 'a check is listed twice');
    for (const f of a.functions) for (const c of f.checks) {
      const def = CHECKS[`${f.key}.${c.id}`];
      assert.equal(c.label, def.label);
      assert.ok(c.max === def.points || c.max === 0, `${f.key}.${c.id} carries ${c.max}`);
      assert.ok(OWNERS[c.owner] && c.why && c.reliability, `${f.key}.${c.id} has no owner, reason or reliability`);
    }
  }
});

test('every check in the registry is shown, read or not', () => {
  const quiet = new Set(['ai.breadth']); // left out once four or more questions are asked
  for (const crawl of [real.crawl, null]) {
    const shown = new Set(assess(real.base, crawl, real.live).functions.flatMap((f) => f.checks.map((c) => `${f.key}.${c.id}`)));
    for (const key of Object.keys(CHECKS)) assert.ok(shown.has(key) || quiet.has(key), `${key} is missing from the report`);
  }
});

test('a check we never built carries no points and never counts as unseen', () => {
  const a = run(real);
  const never = a.functions.flatMap((f) => f.checks).filter((c) => c.notBuilt);
  assert.equal(never.length, a.counts.notBuilt);
  assert.ok(never.length >= 4);
  for (const c of never) { assert.equal(c.max, 0); assert.equal(c.earned, null); assert.equal(c.status, 'na'); }
  assert.equal(part(a, 'booking').coverage, 1);
  assert.equal(part(a, 'rates').coverage, 1);
});

test('a full reading reads as full, with a letter and high confidence', () => {
  const a = run(full());
  assert.equal(a.version, METHOD_VERSION);
  assert.equal(a.gradeState, 'full', JSON.stringify(a.gaps));
  assert.ok(a.coverage >= 0.8, String(a.coverage));
  assert.match(a.letter, /^[A-F]/);
  assert.notEqual(a.confidence.level, 'Low');
});

test('no letter when too little was read, and the score is withheld too', () => {
  const a = assess(real.base, { ok: false, error: 'http-403' }, real.live);
  assert.ok(a.coverage < MIN_COVERAGE, String(a.coverage));
  assert.equal(a.gradeState, 'incomplete');
  assert.equal(a.letter, '-');
  assert.equal(a.score, null);
  assert.equal(a.graded, false);
  assert.equal(a.confidence.level, 'Low');
  assert.ok(a.gaps.some((g) => g.key === 'booking' && g.weight === 19));
  assert.ok(a.functions.some((f) => f.score != null), 'what was seen is still shown');
});

test('a letter with a big part unread is called partial and names the part', () => {
  const r = full();
  r.live.look = null;
  const a = run(r);
  assert.equal(a.graded, true);
  assert.equal(a.gradeState, 'partial');
  assert.deepEqual(a.gaps.map((g) => g.key), ['media']);
  assert.ok(a.gaps.every((g) => g.weight >= BIG_PART && /\.$/.test(g.why)));
  assert.notEqual(a.confidence.level, 'High');
});

test('a reading that failed never lowers the score of its part', () => {
  const r = full();
  const before = run(r);
  r.live.speed = null;
  const after = run(r);
  assert.equal(part(after, 'speed').score, null);
  for (const f of before.functions) if (f.key !== 'speed') assert.equal(part(after, f.key).score, f.score, f.key);
});

test('a hotel sold out on both sampled dates keeps its listing, and its rates are unread, not failed', () => {
  const r = full();
  r.live.prices.nights = r.live.prices.nights.map((n) => ({ ...n, rates: [], rooms: [] }));
  const a = run(r);
  assert.ok(a.availability.length === 2 && a.availability.every((n) => n.state === 'no-rates'));
  assert.equal(part(a, 'rates').score, null);
  assert.equal(find(a, 'booking', 'site-linked').status, 'pass');
  assert.equal(find(a, 'profiles', 'gbp-exists').status, 'pass');
  assert.equal(find(a, 'profiles', 'gbp-phone').status, 'pass');
  assert.ok(!a.priorities.some((p) => ['no-direct', 'gbp-basics', 'parity'].includes(p.id)), 'no fault is invented from empty dates');
  assert.ok(a.gaps.some((g) => g.key === 'rates' && /sold out/.test(g.why)));
  assert.equal(a.gradeState, a.graded ? 'partial' : 'incomplete');
});

test('own rate missing on one date is a question about that date, not a fault', () => {
  const r = full();
  r.live.prices.nights[1].rates = r.live.prices.nights[1].rates.filter((x) => !x.official);
  const a = run(r);
  assert.deepEqual(a.availability.map((n) => n.state), ['listed', 'own-missing']);
  assert.equal(find(a, 'rates', 'direct-listed').status, 'partial');
  assert.match(find(a, 'rates', 'direct-listed').observed, /availability/);
  assert.ok(!a.priorities.some((p) => p.id === 'no-direct'));
});

test('a flagged hotel isn’t graded on its brand’s website, and that is never called a gap', () => {
  const r = full();
  r.live.prices.hotel.link = 'https://www.hilton.com/en/hotels/hnlhhhh/';
  const a = assess(r.base, null, r.live);
  assert.equal(a.identity.flag.parent, 'Hilton');
  for (const key of ['booking', 'speed', 'contact']) assert.equal(part(a, key).brandRun, true, key);
  assert.ok(!a.gaps.some((g) => ['booking', 'speed', 'contact'].includes(g.key)));
  assert.ok(a.counts.brandRun >= BRAND_RUN_CHECKS.length);
  assert.ok(!a.functions.flatMap((f) => f.checks).some((c) => c.brandRun && c.notBuilt), 'a check is one or the other');
  assert.ok(a.functions.flatMap((f) => f.checks).filter((c) => c.brandRun).every((c) => c.max === 0 && c.owner === 'brand'));
  assert.ok(a.priorities.every((p) => p.ownerKey !== 'web'), 'nothing asks the property to change the brand’s site');
});

test('recommendations carry an owner, a size, an impact, a next step and a way to check', () => {
  const r = full();
  r.crawl.booking = { ...r.crawl.booking, staleCount: 2, stale: [{ pastDate: '2025-01-04', text: 'Book now' }] };
  r.crawl.schema = { ...r.crawl.schema, lodging: null };
  r.live.speed.mobile.score = 31;
  const a = run(r);
  assert.ok(a.priorities.length >= 3);
  for (const p of a.priorities) {
    assert.ok(FIXES[p.id], p.id);
    assert.ok(OWNERS[p.ownerKey], p.id);
    assert.ok(['S', 'M', 'L'].includes(p.effortSize) && ['High', 'Medium', 'Low'].includes(p.impact), p.id);
    assert.ok(p.next && p.proof && p.outcome && p.evidence, p.id);
  }
  assert.deepEqual(a.summary.findings.map((x) => x.id), a.priorities.slice(0, 3).map((p) => p.id));
  const points = a.priorities.map((p) => p.points);
  assert.deepEqual(points, [...points].sort((x, y) => y - x));
});

test('fixing the top recommendation raises the grade by about what we said it was worth', () => {
  const r = full();
  r.crawl.booking = { ...r.crawl.booking, staleCount: 6, stale: [{ pastDate: '2025-01-04', text: 'Book now' }] };
  const before = run(r);
  const p = before.priorities.find((x) => x.id === 'stale-buttons');
  r.crawl.booking = { ...r.crawl.booking, staleCount: 0, stale: [] };
  const after = run(r);
  const gain = after.score - before.score;
  assert.ok(Math.abs(gain - p.points / before.coverage) <= 1.5, `said ${p.points}, gained ${gain}`);
});

test('standing in the comp set says it is a guest-rating rank', () => {
  assert.match(run(full()).summary.position, /^\d+(st|nd|rd|th) of \d+ on Google guest rating, among .+ near you\.$/);
});

test('soft brands are named without changing how the hotel is graded', () => {
  assert.deepEqual(softBrandOf('Hotel Marlow, Autograph Collection'), { name: 'Autograph Collection', parent: 'Marriott' });
  assert.deepEqual(softBrandOf('The Marlow, an Ascend Hotel Collection Member'), { name: 'Ascend Hotel Collection', parent: 'Choice Hotels' });
  assert.equal(softBrandOf('Ascend Lodge'), null);
  assert.equal(softBrandOf(''), null);
});

test('no copy blames the hotel for lost money', () => {
  const text = JSON.stringify(run(full())) + JSON.stringify(CHECKS);
  assert.doesNotMatch(text, /losing (revenue|money|bookings)|guarantee/i);
  assert.doesNotMatch(text, /—/);
});

test('a few old offer links cost less than an old date on every booking button', () => {
  const withStale = (stale, all) => { const r = full(); Object.assign(r.crawl.booking, { buttons: all, staleCount: stale, stale: stale ? [{ url: 'https://be.synxis.com/?arrive=2026-06-01', text: 'Book now', pastDate: '2026-06-01' }] : [] }); return run(r); };
  const [none, few, every] = [[0, 36], [9, 36], [6, 6]].map((x) => find(withStale(...x), 'booking', 'buttons').earned);
  assert.equal(none, 1);
  assert.ok(few > every && few < 1, `${few} ${every}`);
  // We can read the date in a link. We often can't see what the engine does with it, so the report must not say.
  const top = withStale(9, 36).priorities.find((p) => p.id === 'stale-buttons');
  assert.match(top.evidence, /^9 of 36 booking links on your home page carry a check-in date/);
  assert.doesNotMatch(`${top.title} ${top.evidence}`, /opens? the booking engine/);
});

test('a booking button run by script counts as a way to book', () => {
  const r = full();
  Object.assign(r.crawl.booking, { links: [], buttons: 0, staleCount: 0, stale: [], main: '', engine: '', firstStep: null, scripted: 2, scriptedText: 'Book' });
  const c = find(run(r), 'booking', 'engine');
  assert.equal(c.earned, 1);
  assert.match(c.observed, /“Book” button/);
});

test('a home page with few photos is not a fault when no gallery page was read', () => {
  const r = full();
  Object.assign(r.crawl.media, { count: 9, galleryRead: false });
  assert.equal(find(run(r), 'media', 'site-count').earned, null);
  Object.assign(r.crawl.media, { count: 9, galleryRead: true });
  assert.ok(find(run(r), 'media', 'site-count').earned < 0.85);
});

test('a page marked up as a local business gets part of the credit for hotel markup', () => {
  const r = full();
  Object.assign(r.crawl.schema, { lodging: null, types: ['WebSite', 'LocalBusiness'] });
  const c = find(run(r), 'discovery', 'schema-hotel');
  assert.ok(c.earned > 0 && c.earned < 1, String(c.earned));
});

test('what a page draws by script is never called missing', () => {
  const r = full();
  Object.assign(r.crawl, { h1: [], signup: { found: false, form: false, link: '', provider: '' }, chat: false, contact: { phones: [], emails: [], page: '', phoneInText: false } });
  const missing = run(r);
  for (const [fn, id] of [['contact', 'phone'], ['contact', 'reach'], ['contact', 'signup'], ['discovery', 'h1']]) assert.equal(find(missing, fn, id).earned, 0, id);
  r.crawl.inScripts = { phone: true, reach: true, signup: true, h1: true };
  const drawn = run(r);
  for (const [fn, id] of [['contact', 'phone'], ['contact', 'reach'], ['contact', 'signup'], ['discovery', 'h1']]) {
    assert.equal(find(drawn, fn, id).earned, null, id);
    assert.match(find(drawn, fn, id).observed, /drawn by script|isn’t scored/);
  }
});

test('the report never advises checking for a booking link it has just seen', () => {
  const bare = { links: [], buttons: 0, staleCount: 0, stale: [], main: '', engine: '', firstStep: null, scripted: 0, scriptedText: '' };
  const advice = (booking) => { const r = full(); Object.assign(r.crawl.booking, bare, booking); return run(r).priorities.some((p) => p.id === 'no-engine'); };
  assert.equal(advice({}), true);
  assert.equal(advice({ scripted: 1, scriptedText: 'Book' }), false);
  assert.equal(advice({ engine: 'Amadeus iHotelier' }), false);
});

test('broken hotel markup is reported as broken, not as missing', () => {
  const r = full();
  Object.assign(r.crawl.schema, { lodging: null, types: ['WebPage'], broken: true });
  const a = run(r);
  assert.match(find(a, 'discovery', 'schema-hotel').observed, /doesn’t parse/);
  const p = a.priorities.find((x) => x.id === 'schema');
  assert.match(p.title, /^Fix the mistake/);
  assert.doesNotMatch(p.evidence, /carries no/);
});

test('links to two booking engines are reported as two, and cost nothing', () => {
  const r = full();
  r.crawl.booking.engines = ['Mews', 'Sabre SynXis'];
  const a = run(r), c = find(a, 'booking', 'engine');
  assert.match(c.observed, /two booking engines: Mews and Sabre SynXis/);
  assert.equal(c.earned, 1);
  assert.equal(a.identity.bookingEngine, 'Mews and Sabre SynXis');
  // Readings saved before the crawler listed them, and pages with one engine, read as they always did.
  for (const engines of [undefined, ['Sabre SynXis']]) {
    r.crawl.booking.engines = engines;
    assert.equal(find(run(r), 'booking', 'engine').observed, find(run(full()), 'booking', 'engine').observed);
  }
});

test('a large photo count is given as "30 or more", a small one exactly', () => {
  const r = full();
  const says = (count) => { r.crawl.media = { ...r.crawl.media, count, galleryRead: true }; return find(run(r), 'media', 'site-count').observed; };
  assert.match(says(416), /^30 or more different photos/);
  assert.match(says(12), /^12 different photos/);
  assert.match(says(1), /^1 different photo found/);
});

test('on a page in another language, a word we didn’t find is not a fault', () => {
  const bare = (english) => {
    const r = full();
    r.crawl = { ...copy(real.crawl), english, inScripts: {}, chat: false, signup: { found: false, form: false, link: '', provider: '' },
      booking: { links: [], buttons: 0, scripted: 0, scriptedText: '', engine: '', engines: [], main: null, stale: [], staleCount: 0, firstStep: null },
      contact: { phones: [], emails: [], page: '', phoneInText: true } };
    return run(r);
  };
  const [en, es] = [bare(true), bare(false)];
  for (const [part, id] of [['booking', 'engine'], ['contact', 'reach'], ['contact', 'signup']]) {
    assert.equal(find(en, part, id).earned, 0, `${id} in English`);
    assert.equal(find(es, part, id).earned, null, `${id} in Spanish`);
    assert.match(find(es, part, id).observed, /isn’t in English/);
  }
  assert.ok(en.priorities.some((p) => p.id === 'no-engine'));
  assert.ok(!es.priorities.some((p) => p.id === 'no-engine'));
  assert.match(es.siteNote, /isn’t in English/);
  // A crawl saved before this was read counts as English, as it did then.
  assert.equal(find(bare(undefined), 'booking', 'engine').earned, 0);
});

test('how long ago Instagram posted is counted from the day it was read', () => {
  const r = full();
  r.live.social = { ok: true, checkedAt: '2026-12-16T00:00:00Z', instagram: { username: 'hoteltest', lastPost: '2026-12-13T00:00:00Z', posts90: 9, link: '', checkedAt: '2026-12-16T00:00:00Z' }, facebook: null };
  assert.match(find(run(r), 'social', 'current').observed, /last posted on Dec 13, 2026, 3 days before we looked/);
  r.live.social.instagram.lastPost = '2021-12-10T00:00:00Z';
  assert.match(find(run(r), 'social', 'current').observed, /last posted on Dec 10, 2021, more than 5 years before we looked/);
  r.live.social.instagram.lastPost = '2024-12-16T00:00:00Z';
  assert.match(find(run(r), 'social', 'current').observed, /about 2 years before we looked/);
});

test('the description Google writes for a hotel is never scored or turned into advice', () => {
  const c = find(run(real), 'brand', 'listing-desc');
  assert.equal(c.status, 'na');
  assert.equal(c.max, 0);
  assert.match(c.observed, /Google writes the description/);
});
