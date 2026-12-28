// The public sample report at /sample. Its hotel is made up, so these make sure that it stays made up, that the
// dates stay fresh whenever someone opens it, and that it reads like a real report.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assess } from '../shared/assess.mjs';
import { brandOf, softBrandOf } from '../shared/brands.mjs';
import { freshSample } from '../src/data/sample.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const text = read('../src/data/sample-hotel.json');
const sample = JSON.parse(text);
const DAY = 864e5;

test('it reads like a real report: a middling grade, a comp set, rate parity and things to fix', () => {
  const { audit, crawl, live } = freshSample(sample);
  const a = assess(audit, crawl, live);
  assert.equal(a.gradeState, 'full');
  assert.match(a.letter, /^[BC]/);
  assert.ok(a.coverage < 1, 'something should be left out, as in a real scan');
  assert.deepEqual(a.identity.flags, []);

  assert.ok(a.choice.peers >= 5 && a.choice.setSize >= 8, `${a.choice.peers} of ${a.choice.setSize}`);

  const { nights } = a.prices.parity;
  assert.deepEqual(nights.map((n) => n.channels.map((c) => `${c.channel} ${c.status}`)), [
    ['Booking.com in', 'Expedia ota-unavailable', 'Priceline direct-cheaper'],
    ['Booking.com not-comparable', 'Expedia ota-cheaper', 'Priceline ota-unavailable'],
    ['Booking.com in', 'Expedia ota-cheaper', 'Priceline direct-cheaper'],
  ]);
  assert.equal(Math.round(nights[1].channels[1].diff * 100), -7);

  const fixes = a.priorities.map((p) => p.id);
  assert.ok(fixes.length >= 4, fixes.join(' '));
  for (const id of ['stale-buttons', 'schema', 'parity']) assert.ok(fixes.includes(id), id);
});

test('whenever it is opened, the scan is days old, the stays are ahead and the rest is recent', () => {
  const scanned = Date.parse(sample.audit._meta.generatedAt);
  const moments = [-1, 0, 3, 6.9, 7, 45, 400, 2000].map((days) => new Date(scanned + days * DAY));
  for (const now of [...moments, new Date()]) {
    const fresh = freshSample(sample, now);
    const daysAgo = (date) => (now - Date.parse(date)) / DAY;
    const at = `opened ${now.toISOString()}`;

    const age = daysAgo(fresh.audit._meta.generatedAt);
    assert.ok(age >= 0 && age < 7, `${at}: scanned ${age} days ago`);

    // A Tuesday night, a weekend from a Friday, and a Wednesday night further out.
    const { nights } = fresh.live.prices;
    assert.deepEqual(nights.map((n) => [new Date(n.checkIn).getUTCDay(), n.nights]), [[2, 1], [5, 2], [3, 1]]);
    assert.ok(nights.every((n) => daysAgo(n.checkIn) < -7), at);

    // The site's photo files are meant to be old. Every other date is upcoming or from the last few months.
    const { media } = fresh.crawl;
    assert.ok(Math.abs(daysAgo(media.medianDate) / 30.4 - media.medianMonths) < 1, `${at}: photos from ${media.medianDate}`);
    const dates = JSON.stringify({ ...fresh, crawl: { ...fresh.crawl, media: null } }).match(/20\d\d-\d\d-\d\d/g);
    assert.ok(dates.length > 20);
    for (const date of dates) assert.ok(daysAgo(date) > -80 && daysAgo(date) < 120, `${at}: ${date}`);
  }
});

test('nobody real is in it', () => {
  const names = [sample.audit.hotelName, ...sample.live.prices.area.hotels.map((h) => h.name)];
  assert.equal(names.length, 12);
  for (const name of names) assert.equal(softBrandOf(name), null, name);
  assert.equal(brandOf(sample.crawl.url), null);
  // Big chains, and hotels in the real Portland. None of these names may be used for a made-up hotel.
  assert.doesNotMatch(text, /hilton|marriott|hyatt|sheraton|westin|holiday inn|hampton|wyndham|best western|four seasons|ritz|canopy|press hotel|portland harbor|regency|longfellow/i);

  // Nobody can register a .example address. The rest are booking, review and social sites.
  const SITES = ['booking.com', 'expedia.com', 'hotels.com', 'kayak.com', 'tripadvisor.com', 'facebook.com', 'instagram.com'];
  const hosts = [...text.matchAll(/(?:https?:\/\/|"domain": "|@)(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)/g)].map((m) => m[1]);
  assert.ok(hosts.length > 40);
  for (const host of hosts) assert.ok(host.endsWith('.example') || SITES.includes(host), host);
  // Facebook and Instagram don't allow a hyphen in a handle, so no real account can have this one.
  for (const { handle } of Object.values(sample.crawl.social)) assert.match(handle, /-/);
  // 555-0100 to 555-0199 are kept for fiction.
  const phones = text.match(/\(\d{3}\) \d{3}-\d{4}|"\d{10}"/g);
  assert.ok(phones.length >= 3);
  for (const phone of phones) assert.match(phone.replace(/\D/g, ''), /^20755501\d\d$/);
});

test('drawings stand in for the photos', () => {
  const { photos } = freshSample(sample).live.look;
  // A subject with no drawing of its own would leave the last path empty.
  for (const p of photos) assert.match(decodeURIComponent(p.url), /^data:image\/svg\+xml,<svg .* d="M[^"]{60,}"\/><\/svg>$/, p.subject);
  assert.equal(photos.filter((p) => p.issues.length).length, 1);
  assert.ok(!photos.some((p) => p.subject === 'bathroom'));
  assert.ok(sample.live.look.photos.every((p) => p.url === ''), 'the file itself should hold no picture address');
});

test('the reviews agree with their counts and themes', () => {
  const { reviews, themes } = sample.live;
  assert.equal(reviews.reviews.length, 12);
  assert.equal(reviews.total, 12);
  assert.equal(reviews.reviews.filter((r) => r.reply).length, 5);
  assert.equal(reviews.replied, 5);
  const written = reviews.reviews.map((r) => r.text).join('\n');
  for (const { quote } of [...themes.positive, ...themes.negative]) assert.ok(written.includes(quote), quote);
});

test('the page says the hotel is made up, and nothing on it can be sent', () => {
  const page = read('../src/pages/sample.astro');
  assert.match(page, /The Marlow is a made-up hotel; every number here is an example\./);
  assert.doesNotMatch(page, /noindex/);
  const report = read('../src/components/SampleReport.tsx');
  assert.match(report, /onSubmitCapture=\{\(e\) => stop\(/);
  assert.match(report, /onClickCapture=\{stopLink\}/);
  assert.doesNotMatch(report, /fetch\(|\/api\/|onRecheck|lib\/(hg|verify|geo)/);
});
