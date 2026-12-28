// The data stores: assessment history, usage meter, feedback, deletion and retention. Everything runs against an
// in-memory store and made-up people, so nothing here reads or writes a real one, searches or sends mail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assess } from '../shared/assess.mjs';
import { search, takeSearches } from '../scanner/serpapi.mjs';
import { dayOf, hotelKey, isDay, randomId, scanKey } from '../netlify/lib/keys.mjs';
import { addReading, finishScan, history, latest, outcomeOf, recordOf, regrade } from '../netlify/lib/assessments.mjs';
import { count, countOnce, countRead, flush, later, sumKeys, unitCosts, usage } from '../netlify/lib/meter.mjs';
import { listFeedback, readFeedback, saveFeedback } from '../netlify/lib/feedback.mjs';
import { eraseContact } from '../netlify/lib/erase.mjs';
import { RULES, keptFrom, prune, pruneAll } from '../netlify/lib/retention.mjs';
import { snapshotOf } from '../netlify/lib/monthly.mjs';

globalThis.process ??= { env: {} };
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
// Real prices, under a made-up name and address: everything else these tests say about the hotel is invented.
const fixture = JSON.parse(read('./fixtures/halekulani-2026-12.json').replace(/halekulani\.com/gi, 'example-house.example').replace(/halek[uū]lani/gi, 'Example House'));
const copy = (x) => JSON.parse(JSON.stringify(x));
const NOW = new Date('2026-12-21T18:00:00Z');

/** A store like Netlify's: JSON in and out, list by prefix, folders one level down. */
function memory(initial = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    keys: () => [...map.keys()].sort(),
    get: async (key) => (map.has(key) ? JSON.parse(map.get(key)) : null),
    setJSON: async (key, v) => { map.set(key, JSON.stringify(v)); },
    delete: async (key) => { map.delete(key); },
    list: async ({ prefix = '', directories = false } = {}) => {
      const keys = [...map.keys()].filter((k) => k.startsWith(prefix)).sort();
      const inner = (k) => k.slice(prefix.length).includes('/');
      return {
        blobs: keys.filter((k) => !directories || !inner(k)).map((key) => ({ key, etag: 'x' })),
        directories: directories ? [...new Set(keys.filter(inner).map((k) => prefix + k.slice(prefix.length).split('/')[0]))] : [],
      };
    },
  };
}
const broken = { get: async () => { throw new Error('down'); }, setJSON: async () => { throw new Error('down'); }, list: async () => { throw new Error('down'); } };

// Twelve made-up reviews, with names and links the collector wouldn't have kept, to prove the history drops them anyway.
// Two are from this week, three are low and unanswered: losing an age, a rating or a reply changes what assess() says.
const reviews = {
  ok: true, error: '', searches: 2, fetchedAt: '2026-12-13T00:50:40.000Z', source: 'Google reviews, newest first', total: 12, replied: 5, more: true,
  reviews: Array.from({ length: 12 }, (_, i) => ({
    source: 'Google', rating: i % 4 ? 5 : 3, when: i < 2 ? 'a day ago' : `${i} weeks ago`, days: i < 2 ? 1 : i * 7, sub: { rooms: 4 },
    text: `Review ${i}: the pool was lovely. Write to me at guest${i}@mail.example if you want more.`,
    user: { name: `Reviewer Surname${i}`, link: `https://www.google.com/maps/contrib/10000${i}`, thumbnail: `https://lh3.example/face${i}` },
    author: `Reviewer Surname${i}`,
    reply: i > 1 && i % 2 ? { when: '1 day ago', text: `Dear Reviewer Surname${i}, thank you.` } : null,
  })),
};
const speed = {
  ok: true, fetchedAt: '2026-12-13T00:52:00.000Z', url: 'https://www.example-house.example/', screenshot: 'data:image/jpeg;base64,AAAA',
  mobile: { score: 91, fcp: 1200, lcp: 2100, tbt: 90, cls: 0.01, si: 2000, bytes: 1200000 }, desktop: { score: 97, fcp: 500, lcp: 900, tbt: 20, cls: 0.01, si: 700, bytes: 1200000 }, field: null,
};
const themes = {
  ok: true, fetchedAt: '2026-12-13T00:53:00.000Z', read: 12,
  positive: [{ theme: 'Pool', mentions: 9, quote: 'the pool was lovely' }],
  negative: [{ theme: 'Parking', mentions: 5, quote: 'the pool was lovely but parking took a while', severity: 'serious' }],
};
const TOKEN = fixture.live.prices.hotel.token;

/** A finished scan in the shape scanFor returns. `at` is when its prices were read. */
function scanOf({ at = '2026-12-13T00:50:23.052Z', live = {}, crawl, ...over } = {}) {
  const f = copy(fixture);
  f.base._meta.generatedAt = at;
  return {
    key: 'example-house_honolulu_hi',
    identity: { status: 'confirmed', distance: 12, reason: 'name-and-location', name: 'Example House Hotel', address: '1 Example St, Honolulu, HI', lat: 21.278, lng: -157.831, token: TOKEN, placeId: 'ChIJ-example', website: 'https://www.example-house.example/', asked: 'Example House' },
    base: f.base,
    crawl: crawl === undefined ? { ...f.crawl, contact: { ...f.crawl.contact, emails: ['jane.manager@example-house.example'] } } : crawl,
    live: { ...f.live, reviews: copy(reviews), ...live },
    pending: false, limited: '', refused: '', ...over,
  };
}
const TARGET = { hotel: 'Example House', city: 'Honolulu', state: 'HI' };

// The meter counts in module state, so each test that reads it starts from empty.
const drain = () => flush({ store: memory() });

// ---------- keys ----------

test('a hotel is filed under its Google listing id, or its name and town without one', () => {
  assert.equal(hotelKey('ChYIo9/71:95', TARGET), 'ChYIo97195');
  assert.equal(hotelKey('', { hotel: 'Hôtel Émile', city: 'San José', state: 'CA' }), 'hotel-emile_san-jose_ca');
  assert.equal(scanKey({ hotel: '  The Example-House, Harbor ', city: 'Lahaina', state: 'HI' }), 'the-example-house-harbor_lahaina_hi');
});

test('only a real calendar day counts as a day', () => {
  assert.equal(dayOf(new Date('2026-12-21T23:59:59Z')), '2026-12-21');
  assert.ok(isDay('2028-02-29'));
  for (const bad of ['2027-02-29', '2026-13-01', '2026-1-1', 'index', '', null]) assert.ok(!isDay(bad), String(bad));
  assert.match(randomId(), /^[a-z0-9]{8}$/);
});

// ---------- the assessment history ----------

test('a record holds the grade, every check and the readings behind them', () => {
  const scan = scanOf({ live: { speed } });
  const rec = recordOf(scan, NOW);
  const a = assess(scan.base, scan.crawl, scan.live);
  assert.equal(rec.key, TOKEN);
  assert.equal(rec.day, '2026-12-13');
  assert.equal(rec.method, a.version);
  assert.equal(rec.identity.asked, 'Example House');
  assert.equal(rec.identity.city, 'Honolulu');
  assert.equal(rec.identity.scanKey, 'example-house_honolulu_hi');
  assert.equal(rec.checks.length, a.functions.reduce((n, f) => n + f.checks.length, 0));
  assert.equal(new Set(rec.checks.map((c) => c.id)).size, rec.checks.length);
  for (const c of rec.checks) for (const k of ['id', 'max', 'earned', 'status', 'observed', 'source', 'when']) assert.ok(k in c, `${c.id} has no ${k}`);
  assert.ok(rec.checks.some((c) => c.id === 'rates.parity'));
  assert.ok(rec.compSet.top_competitors.length >= 3);
  assert.ok(rec.parity.length > 0 && rec.parity.every((r) => r.night));
  assert.ok(rec.priorities.length > 0 && rec.priorities.every((p) => p.id && Number.isFinite(p.points)));
  for (const k of ['prices', 'rivals', 'search', 'gbp', 'reviews', 'market', 'social', 'speed', 'themes', 'look']) assert.ok(k in rec.evidence.live, `no ${k}`);
});

test('a record holds none of the guests’ own words, and grades the same without them', () => {
  const scan = scanOf({ live: { speed, themes } });
  scan.live.search.results[0].snippet = 'One guest wrote: the pool was lovely.';
  const a = assess(scan.base, scan.crawl, scan.live);
  // The words are in the scan and on its page, and the themes do count towards the grade.
  for (const shown of [scan.live.reviews, scan.live.search, a.recent, a.themes]) assert.match(JSON.stringify(shown), /the pool was lovely/);
  assert.ok(a.counts.observed > assess(scan.base, scan.crawl, { ...scan.live, themes: null }).counts.observed);
  const rec = copy(recordOf(scan, NOW)); // as it comes back from the store
  assert.doesNotMatch(JSON.stringify(rec), /the pool was lovely/);
  assert.deepEqual(rec.evidence.live.themes.negative, [{ theme: 'Parking', mentions: 5, severity: 'serious' }]);
  // The record says what the visitor saw, and grading it again says the same, check by check.
  const again = regrade(rec);
  const marks = (x) => x.functions.flatMap((f) => f.checks.map((c) => [`${f.key}.${c.id}`, c.earned, c.max, c.status]));
  assert.deepEqual(marks(again), marks(a));
  assert.deepEqual(rec.checks.map((c) => [c.id, c.earned, c.max, c.status]), marks(a));
  for (const x of [rec, again]) { assert.equal(x.score, a.score); assert.equal(x.letter, a.letter); }
  // The page's figures about reviews are the same too. Only its example reviews are gone.
  const figures = ({ recent: { rows, ...rest } }) => rest;
  assert.deepEqual(figures(again), figures(a));
  assert.equal(a.recent.lowUnanswered, 3);
  assert.equal(again.recent.rows.length, 0);
  assert.equal(rec.coverage, Math.round(a.coverage * 1000) / 1000);
});

test('a monthly snapshot holds none of the guests’ own words either, and is otherwise the same', () => {
  const scan = scanOf({ live: { speed, themes } });
  const a = assess(scan.base, scan.crawl, scan.live);
  assert.match(a.priorities.find((p) => p.id === 'theme').evidence, /the pool was lovely/); // the page quotes a guest
  const snap = snapshotOf({ hotel: 'Example House', city: 'Honolulu', state: 'HI' }, scan);
  assert.doesNotMatch(JSON.stringify(snap), /the pool was lovely/);
  assert.equal(snap.fixes.find((f) => f.id === 'theme').evidence, 'It came up 5 times in 12 recent reviews.');
  assert.deepEqual([snap.score, snap.letter, snap.fixes.map((f) => f.id)], [a.score, a.letter, a.priorities.map((p) => p.id)]);
});

test('a record holds no reviewer names, profile links, replies’ words or email addresses', () => {
  const text = JSON.stringify(recordOf(scanOf({ live: { speed } }), NOW));
  assert.doesNotMatch(text, /Surname/);
  assert.doesNotMatch(text, /maps\/contrib|lh3\.example/);
  assert.doesNotMatch(text, /@mail\.example|jane\.manager/);
  assert.doesNotMatch(text, /base64,AAAA/);
  const rec = recordOf(scanOf(), NOW);
  assert.deepEqual(Object.keys(rec.evidence.live.reviews.reviews[3]).sort(), ['days', 'rating', 'reply', 'source', 'sub', 'when']);
  assert.deepEqual(rec.evidence.live.reviews.reviews[3].reply, { when: '1 day ago' });
  // How many addresses the site shows is graded; the addresses aren't kept.
  assert.equal(rec.evidence.crawl.contact.emails.length, 1);
  assert.ok(!('excerpt' in rec.evidence.crawl));
});

test('only a finished scan of one known hotel is kept', async () => {
  const store = memory();
  const conflict = scanOf({ base: null, identity: { status: 'conflict', distance: 900, reason: 'too-far', token: TOKEN, asked: 'Example House' } });
  const cases = [
    [null, 'failed'],
    [scanOf({ pending: true }), ''],
    [{ ...scanOf(), base: null, identity: { status: 'need-location' } }, ''],
    [conflict, 'conflicts'],
    [{ ...scanOf(), base: null, limited: 'monthly' }, 'limited'],
    [{ ...scanOf(), limited: 'daily' }, 'limited'],
    [{ ...scanOf(), base: null }, 'failed'],
    [scanOf(), 'assessed'],
  ];
  for (const [scan, want] of cases) assert.equal(outcomeOf(scan), want);
  for (const [scan] of cases.slice(0, -1)) await finishScan(TARGET, scan, { store, now: NOW });
  assert.deepEqual(store.keys(), []);
  assert.equal((await finishScan(TARGET, scanOf(), { store, now: NOW })).status, 'new');
  assert.equal(store.keys().length, 1);
  assert.match(store.keys()[0], new RegExp(`^${TOKEN}/2026-12-13_\\d+(\\.\\d+)*$`));
  await drain();
});

test('a poorer scan the same day never replaces a fuller one', async () => {
  const store = memory();
  const full = await finishScan(TARGET, scanOf(), { store, now: NOW });
  const poor = await finishScan(TARGET, scanOf({ crawl: null, live: { reviews: null } }), { store, now: NOW });
  assert.equal(poor.status, 'kept');
  assert.equal(poor.record.counts.observed, full.record.counts.observed);
  assert.equal((await latest(TOKEN, { store })).counts.observed, full.record.counts.observed);
  await drain();
});

test('a fuller scan the same day replaces the thinner one, and the next day starts a new record', async () => {
  const store = memory();
  await finishScan(TARGET, scanOf({ crawl: null, live: { reviews: null } }), { store, now: NOW });
  const fuller = await finishScan(TARGET, scanOf(), { store, now: NOW });
  assert.equal(fuller.status, 'replaced');
  assert.equal(store.keys().length, 1);
  assert.equal((await latest(TOKEN, { store })).evidence.crawl.ok, true);
  // The same readings opened again after midnight are the same scan.
  await finishScan(TARGET, scanOf(), { store, now: new Date('2026-12-14T00:10:00Z') });
  assert.equal(store.keys().length, 1);
  await finishScan(TARGET, scanOf({ at: '2026-12-14T09:00:00.000Z' }), { store, now: NOW });
  assert.deepEqual((await history(TOKEN, { store })).map((r) => r.day), ['2026-12-14', '2026-12-13']);
  await drain();
});

test('history is newest first, and method 2.10 is newer than 2.9', async () => {
  const rec = (day, method) => [`h/${day}_${method}`, { day, method }];
  const store = memory(Object.fromEntries([rec('2026-12-01', '2.9'), rec('2026-12-21', '2.9'), rec('2026-12-21', '2.10'), rec('2025-06-30', '2.7'), ['h2/2026-12-22_2.9', { day: 'another hotel' }]]));
  assert.deepEqual((await history('h', { store })).map((r) => `${r.day} ${r.method}`), ['2026-12-21 2.10', '2026-12-21 2.9', '2026-12-01 2.9', '2025-06-30 2.7']);
  assert.equal((await history('h', { store, limit: 2 })).length, 2);
  assert.equal((await latest('h', { store })).method, '2.10');
  assert.equal(await latest('nobody', { store }), null);
  assert.deepEqual(await history('', { store }), []);
});

test('a store that is down never breaks a scan', async () => {
  const say = console.error;
  console.error = () => {};
  try {
    assert.equal((await finishScan(TARGET, scanOf(), { store: broken, now: NOW })).status, 'error');
    assert.equal((await addReading(scanOf(), 'speed', speed, { store: broken, now: NOW })).status, 'error');
  } finally { console.error = say; }
  await drain();
});

test('page speed arriving after the scan is added to its record, and never makes one', async () => {
  const store = memory();
  assert.equal((await addReading(scanOf(), 'speed', speed, { store, now: NOW })).status, 'no-record');
  assert.deepEqual(store.keys(), []);
  const before = (await finishScan(TARGET, scanOf(), { store, now: NOW })).record;
  assert.equal((await addReading(scanOf(), 'speed', speed, { store, now: NOW })).status, 'replaced');
  const after = await latest(TOKEN, { store });
  assert.ok(after.counts.observed > before.counts.observed);
  assert.equal(after.evidence.live.speed.mobile.score, 91);
  assert.ok(!('screenshot' in after.evidence.live.speed));
  assert.equal((await addReading(scanOf(), 'speed', speed, { store, now: NOW })).status, 'kept');
  assert.equal((await addReading(scanOf(), 'speed', null, { store, now: NOW })).status, 'skipped');
  assert.equal((await addReading({ ...scanOf(), base: null }, 'speed', speed, { store, now: NOW })).status, 'skipped');
  await drain();
});

test('two late readings at the same moment both end up in the record', async () => {
  const store = memory();
  await finishScan(TARGET, scanOf(), { store, now: NOW });
  await Promise.all([addReading(scanOf(), 'speed', speed, { store, now: NOW }), addReading(scanOf(), 'themes', themes, { store, now: NOW })]);
  const { live } = (await latest(TOKEN, { store })).evidence;
  assert.ok(live.speed?.ok && live.themes?.ok);
  await drain();
});

// ---------- the meter ----------

test('one function call writes one key, and a day is the sum of its keys', async () => {
  await drain();
  const store = memory();
  count('searches', 14); count('emails'); count('emails');
  await flush({ store, now: NOW });
  count('searches', 3); count('photoReads');
  await flush({ store, now: NOW });
  await flush({ store, now: NOW }); // nothing new: nothing written
  assert.equal(store.keys().length, 2);
  for (const k of store.keys()) assert.match(k, /^2026-12-21\/[a-z0-9]{8}(\.[A-Za-z]+-\d+)+$/);
  const day = sumKeys(store.keys());
  assert.equal(day.searches, 17);
  assert.equal(day.emails, 2);
  assert.equal(day.photoReads, 1);
  assert.equal(day.completed, 0);
});

test('a hotel counts once a day however often its page asks', async () => {
  await drain();
  const store = memory();
  for (let i = 0; i < 4; i++) { await finishScan(TARGET, scanOf({ live: { speed } }), { store: memory(), now: NOW }); await flush({ store, now: NOW }); }
  assert.equal(store.keys().length, 1);
  for (let i = 0; i < 3; i++) { await finishScan(TARGET, { ...scanOf(), base: null, limited: 'daily' }, { store: memory(), now: NOW }); await flush({ store, now: NOW }); }
  assert.equal(sumKeys(store.keys()).limited, 1);
});

test('a hotel that falls short and gets its grade later that day is one completed scan', async () => {
  await drain();
  const store = memory();
  countOnce('failed', 'h1', '2026-12-21'); countOnce('failed', 'h2', '2026-12-21');
  await flush({ store, now: NOW });
  countOnce('completed', 'h1', '2026-12-21');
  await flush({ store, now: NOW });
  const day = sumKeys(store.keys());
  assert.equal(day.completed, 1);
  assert.equal(day.failed, 1);
});

test('usage prices each day and each completed grade, and never divides by zero', async () => {
  const store = memory({
    '2026-12-21/a.searches-20.photoReads-1.themeReads-1': {}, '2026-12-21/b.searches-22': {}, '2026-12-21/h1.completed-1': {}, '2026-12-21/h2.completed-1': {}, '2026-12-21/h1_x_y.started-1': {},
    '2026-12-20/c.searches-10': {}, '2026-12-20/h3.limited-1': {},
    '2026-12-07/d.searches-1000': {}, '2026-12-21/odd-key': {}, '2026-12-21/e.unknown-5': {},
  });
  const u = await usage(14, { store, now: NOW });
  assert.equal(u.days.length, 14);
  assert.equal(u.days[0].day, '2026-12-21');
  assert.equal(u.days[13].day, '2026-12-08');
  assert.equal(u.days[0].usd, 0.72); // 42 searches, one photo read, one themes read
  assert.equal(u.days[0].perGrade, 0.36);
  assert.equal(u.days[1].usd, 0.15);
  assert.equal(u.days[1].perGrade, null);
  assert.equal(u.days[2].usd, 0);
  assert.equal(u.days[2].perGrade, null);
  assert.equal(u.total.searches, 52); // the 15th day back isn't in it
  assert.equal(u.total.started, 1);
  assert.equal(u.total.limited, 1);
  assert.equal(u.total.perGrade, 0.435);
});

test('each unit cost can be set, and a bad value is ignored', () => {
  const env = process.env;
  const set = (o) => { process.env = o; };
  try {
    set({});
    assert.deepEqual(unitCosts(), { searches: 0.015, photoReads: 0.08, themeReads: 0.01 });
    set({ COST_PER_SEARCH: '0.01', COST_PER_PHOTO_READ: '0', COST_PER_THEMES_READ: 'lots' });
    assert.deepEqual(unitCosts(), { searches: 0.01, photoReads: 0, themeReads: 0.01 });
    set({ COST_PER_SEARCH: '', COST_PER_PHOTO_READ: '-1' });
    assert.deepEqual(unitCosts(), { searches: 0.015, photoReads: 0.08, themeReads: 0.01 });
  } finally { set(env); }
});

test('counts that couldn’t be written wait for the next time', async () => {
  await drain();
  count('emails', 2); countOnce('conflicts', 'h9', '2026-12-21');
  await flush({ store: broken, now: NOW });
  const store = memory();
  await flush({ store, now: NOW });
  const day = sumKeys(store.keys());
  assert.equal(day.emails, 2);
  assert.equal(day.conflicts, 1);
});

test('a model read counts once it was sent, not when it was never asked', async () => {
  await drain();
  countRead('photoReads', { ok: true });
  countRead('photoReads', { ok: false, error: 'cut-short' });
  countRead('photoReads', { ok: false, error: 'too-little' });
  countRead('themeReads', { ok: false, error: 'no-key' });
  countRead('themeReads', { ok: false, error: 'rate-limited' });
  const store = memory();
  await flush({ store, now: NOW });
  const day = sumKeys(store.keys());
  assert.equal(day.photoReads, 2);
  assert.equal(day.themeReads, 0);
});

test('work after the answer is handed to Netlify and never throws', async () => {
  let kept = null;
  let ran = false;
  await later({ waitUntil: (p) => { kept = p; } }, async () => { ran = true; throw new Error('late trouble'); });
  assert.ok(ran);
  assert.equal(await kept, null);
  await later(undefined, async () => {}); // a local run has no context
});

test('a search is counted when SerpApi bills it, and search() answers as before', async () => {
  const had = { fetch: globalThis.fetch, env: process.env };
  if (typeof AbortSignal === 'undefined') globalThis.AbortSignal = { timeout: () => undefined };
  if (typeof URLSearchParams === 'undefined') globalThis.URLSearchParams = class { toString() { return ''; } };
  const answer = (status, body) => { globalThis.fetch = async () => ({ ok: status < 400, status, json: async () => body }); };
  const stop = (name) => { globalThis.fetch = async () => { throw Object.assign(new Error(name), { name }); }; };
  try {
    process.env = { SERPAPI_KEY: 'made-up' };
    takeSearches();
    answer(200, { organic_results: [] });
    assert.ok((await search({ q: 'x' })).ok);
    assert.equal(takeSearches(), 1);
    assert.equal(takeSearches(), 0);
    answer(200, { error: 'Google hasn\'t returned any results for this query.' });
    assert.equal((await search({ q: 'x' })).ok, false);
    assert.equal(takeSearches(), 1);
    answer(429, { error: 'Your account has run out of searches.' });
    assert.equal((await search({ q: 'x' })).error, 'Your account has run out of searches.');
    answer(200, { error: 'Something else went wrong.' });
    assert.equal((await search({ q: 'x' })).ok, false);
    stop('TypeError');
    assert.equal((await search({ q: 'x' })).error, 'network');
    assert.equal(takeSearches(), 0);
    stop('TimeoutError');
    assert.equal((await search({ q: 'x' })).error, 'timeout');
    assert.equal(takeSearches(), 1);
    process.env = {};
    assert.equal((await search({ q: 'x' })).ok, false);
    assert.equal(takeSearches(), 0);
  } finally { globalThis.fetch = had.fetch; process.env = had.env; }
});

// ---------- feedback ----------

const fb = (o) => readFeedback({ hotel: 'Hotel Example', city: 'Austin', state: 'TX', ...o }, NOW);

test('a finding with a verdict needs no note; anything else needs a few words', () => {
  const { entry } = fb({ finding: 'rates.parity', verdict: 'wrong', message: '', version: '2.8' });
  assert.deepEqual(entry, { at: '2026-12-21T18:00:00.000Z', hotelKey: 'hotel-example_austin_tx', hotel: 'Hotel Example', city: 'Austin', state: 'TX', finding: 'rates.parity', verdict: 'wrong', note: '', version: '2.8' });
  assert.ok(fb({ message: 'The pool is open all year.' }).entry);
  for (const o of [{}, { message: 'no' }, { finding: 'rates.parity' }, { verdict: 'wrong' }, { finding: 'rates.parity', verdict: 'nonsense' }, { hotel: '', message: 'The pool is open.' }]) assert.ok(fb(o).error, JSON.stringify(o));
  for (const bad of [null, undefined, 'x', []]) assert.ok(readFeedback(bad).error);
});

test('feedback is capped and cleaned, and what isn’t recognised is dropped', () => {
  const { entry } = fb({ hotel: 'H'.repeat(500), city: 'C'.repeat(500), message: 'n'.repeat(9000), finding: '<script>', verdict: 'maybe', version: 'latest' });
  assert.equal(entry.hotel.length, 120);
  assert.equal(entry.city.length, 80);
  assert.equal(entry.note.length, 2000);
  assert.equal(entry.finding, '');
  assert.equal(entry.verdict, '');
  assert.ok(!('version' in entry));
  assert.equal(fb({ hotel: 'Hotel\r\nBcc: someone', message: 'Five words are enough.' }).entry.hotel, 'Hotel Bcc: someone');
  assert.equal(fb({ message: { not: 'text' }, finding: 'a.b', verdict: 'fixed' }).entry.note, '');
});

test('an email address is kept only when it was typed for this', () => {
  const body = { message: 'The pool is open.', name: 'Ann', email: 'Ann@Example.com' };
  assert.doesNotMatch(JSON.stringify(fb(body).entry), /ann/i);
  assert.equal(fb({ ...body, emailTyped: true }).entry.email, 'ann@example.com');
  assert.ok(!('email' in fb({ ...body, email: 'not an address', emailTyped: true }).entry));
});

test('every check and recommendation in a report can be the subject of feedback', () => {
  const a = assess(fixture.base, fixture.crawl, fixture.live);
  const ids = [...a.functions.flatMap((f) => f.checks.map((c) => `${f.key}.${c.id}`)), ...a.priorities.map((p) => p.id)];
  assert.ok(ids.length > 40);
  for (const finding of ids) assert.equal(fb({ finding, verdict: 'intentional' }).entry?.finding, finding);
});

test('feedback is only added to, and lists newest first', async () => {
  const store = memory();
  const at = (iso, note) => saveFeedback(readFeedback({ hotel: 'H Hotel', message: note }, new Date(iso)).entry, { store });
  await at('2026-12-20T09:00:00.000Z', 'second');
  await at('2026-11-02T09:00:00.000Z', 'first');
  await at('2026-12-21T07:30:00.120Z', 'third');
  await at('2026-12-21T07:30:00.121Z', 'fourth');
  assert.equal(store.keys().length, 4);
  assert.match(store.keys()[2], /^2026-12-21\/073000120-[a-z0-9]{8}$/);
  assert.deepEqual((await listFeedback(50, { store })).map((f) => f.note), ['fourth', 'third', 'second', 'first']);
  assert.deepEqual((await listFeedback(3, { store })).map((f) => f.note), ['fourth', 'third', 'second']);
});

// ---------- deleting a contact ----------

test('deleting a contact removes that address everywhere and nobody else', async () => {
  const contacts = memory({
    id1: { email: 'ann@example.com', name: 'Ann', hotels: [{ key: 'a' }, { key: 'b' }], consent: { monthly: true } },
    id2: { email: 'joann@example.com', name: 'Jo', hotels: [], consent: null },
  });
  const note = (o) => ({ hotel: 'H', note: '', ...o });
  const feedback = memory({
    '2026-12-01/1-a': note({ email: 'ann@example.com', finding: 'rates.parity', verdict: 'wrong' }),
    '2026-12-01/2-b': note({ note: 'Call me, or write to ANN@example.com. Thanks.' }),
    '2026-12-02/3-c': note({ email: 'joann@example.com' }),
    '2026-12-02/4-d': note({ note: 'Write to joann@example.com or ann@example.com.au' }),
    '2026-12-03/5-e': note({ note: 'No address here.' }),
  });
  const monthly = memory({
    settings: { mode: 'test', note: 'ann@example.com' },
    'send-2026-12': { sent: { 'ann@example.com': { to: 'ann@example.com' }, 'joann@example.com': {} }, skipped: {}, count: 2 },
    'send-2026-11-test': { sent: {}, skipped: { 'ann@example.com': 'no snapshot' } },
    'send-2026-10': { sent: { 'joann@example.com': {} }, skipped: {} },
    'rescan-2026-12': { hotels: {} },
  });
  const open = async ({ name }) => ({ contacts, 'feedback-v1': feedback, monthly })[name];
  assert.deepEqual(await eraseContact(' Ann@Example.com ', 'id1', { open }), { contact: true, consent: true, hotels: 2, feedback: 2, sendRecords: 2 });
  assert.deepEqual(contacts.keys(), ['id2']);
  assert.deepEqual(feedback.keys(), ['2026-12-02/3-c', '2026-12-02/4-d', '2026-12-03/5-e']);
  assert.deepEqual(Object.keys((await monthly.get('send-2026-12')).sent), ['joann@example.com']);
  assert.deepEqual((await monthly.get('send-2026-11-test')).skipped, {});
  assert.equal((await monthly.get('settings')).mode, 'test');
  // Again: nothing is left, and nothing else is touched.
  assert.deepEqual(await eraseContact('ann@example.com', 'id1', { open }), { contact: false, consent: false, hotels: 0, feedback: 0, sendRecords: 0 });
  assert.equal(feedback.keys().length, 3);
});

test('a key that belongs to another address is never deleted, and a failure keeps the contact on the list', async () => {
  const contacts = memory({ id2: { email: 'joann@example.com' } });
  const open = async ({ name }) => ({ contacts, 'feedback-v1': memory(), monthly: memory() })[name];
  assert.equal((await eraseContact('ann@example.com', 'id2', { open })).contact, false);
  assert.deepEqual(contacts.keys(), ['id2']);
  let failed = false;
  await eraseContact('joann@example.com', 'id2', { open: async ({ name }) => (name === 'monthly' ? broken : open({ name })) }).catch(() => { failed = true; });
  assert.ok(failed);
  assert.deepEqual(contacts.keys(), ['id2']);
});

// ---------- retention ----------

test('the limit is counted in calendar months, and a short month ends early', () => {
  assert.equal(keptFrom(24, new Date('2026-12-21T16:00:00Z')), '2024-12-21');
  assert.equal(keptFrom(13, new Date('2026-12-21T16:00:00Z')), '2025-11-21');
  assert.equal(keptFrom(13, new Date('2026-03-31T16:00:00Z')), '2025-02-28');
  assert.equal(keptFrom(24, new Date('2028-02-29T16:00:00Z')), '2026-02-28');
  assert.deepEqual(RULES.map((r) => [r.store, r.months ?? `${r.days} day`]), [['assessments-v1', 24], ['feedback-v1', 24], ['meter-v1', 13], ['limits-v1', '1 day'], ['pro-v1', 24]]);
});

test('what is a day past its limit goes, and nothing newer or unreadable does', async () => {
  const stores = {
    'assessments-v1': memory({ 'h1/2024-12-20_2.7': {}, 'h1/2024-12-21_2.7': {}, 'h1/2026-12-21_2.8': {}, 'a_b_c/2023-01-01_2.1': {}, 'h1/notes': {}, 'h1/2024-02-31_2.7': {}, 'h1/2099-01-01_2.8': {} }),
    'feedback-v1': memory({ '2024-12-20/235959999-a': {}, '2024-12-21/000000000-b': {}, '2026-12-21/1-c': {}, 'odd/key': {}, index: {} }),
    'meter-v1': memory({ '2025-11-20/a.searches-1': {}, '2025-11-21/b.searches-1': {}, '2026-12-21/c.searches-1': {} }),
  };
  const open = async ({ name }) => stores[name] ?? memory({});
  assert.deepEqual(await pruneAll({ open, now: NOW }), { 'assessments-v1': 2, 'feedback-v1': 1, 'meter-v1': 1, 'limits-v1': 0, 'pro-v1': 0 });
  assert.deepEqual(stores['assessments-v1'].keys(), ['h1/2024-02-31_2.7', 'h1/2024-12-21_2.7', 'h1/2026-12-21_2.8', 'h1/2099-01-01_2.8', 'h1/notes']);
  assert.deepEqual(stores['feedback-v1'].keys(), ['2024-12-21/000000000-b', '2026-12-21/1-c', 'index', 'odd/key']);
  assert.deepEqual(stores['meter-v1'].keys(), ['2025-11-21/b.searches-1', '2026-12-21/c.searches-1']);
  assert.deepEqual(await pruneAll({ open, now: NOW }), { 'assessments-v1': 0, 'feedback-v1': 0, 'meter-v1': 0, 'limits-v1': 0, 'pro-v1': 0 });
});

test('one run deletes only so many, the oldest first, and one store failing doesn’t stop the rest', async () => {
  const old = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`2020-01-${String(i + 1).padStart(2, '0')}/k`, {}]));
  const store = memory(old);
  const [, feedbackRule] = RULES;
  assert.equal(await prune(feedbackRule, { store, now: NOW, max: 25 }), 25);
  assert.deepEqual(store.keys(), ['2020-01-26/k', '2020-01-27/k', '2020-01-28/k', '2020-01-29/k', '2020-01-30/k']);
  const byHotel = memory({ 'a/2021-05-01_2.1': {}, 'b/2019-05-01_2.1': {}, 'c/2020-05-01_2.1': {} });
  assert.equal(await prune(RULES[0], { store: byHotel, now: NOW, max: 2 }), 2);
  assert.deepEqual(byHotel.keys(), ['a/2021-05-01_2.1']);
  const open = async ({ name }) => (name === 'assessments-v1' ? broken : memory(name === 'meter-v1' ? { '2020-01-01/k': {} } : {}));
  assert.deepEqual(await pruneAll({ open, now: NOW }), { 'assessments-v1': null, 'feedback-v1': 0, 'meter-v1': 1, 'limits-v1': 0, 'pro-v1': 0 });
});

// ---------- nothing about people reaches a grade ----------

/** Every file a module can reach through its own imports. */
function reach(file, seen = new Set()) {
  if (seen.has(file)) return [...seen];
  seen.add(file);
  for (const [, to] of read(`../${file}`).matchAll(/(?:from|import\()\s*['"](\.[^'"]+)['"]/g)) {
    const parts = file.split('/').slice(0, -1);
    for (const p of to.split('/')) { if (p === '..') parts.pop(); else if (p !== '.') parts.push(p); }
    reach(parts.join('/'), seen);
  }
  return [...seen];
}

test('scoring and scanning have no way to read contacts, leads, feedback or payment', () => {
  const scoring = reach('shared/assess.mjs');
  assert.ok(scoring.length >= 3);
  for (const f of scoring) assert.match(f, /^shared\//);
  const scanning = reach('netlify/lib/scan.mjs');
  assert.ok(scanning.includes('netlify/lib/meter.mjs') && scanning.includes('scanner/serpapi.mjs'));
  for (const f of scanning) assert.doesNotMatch(f, /contacts|sheet|feedback|erase|outreach|monthly|assessments|stripe|payment|checkout/i);
});
