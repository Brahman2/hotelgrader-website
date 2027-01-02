// The checks added in method 2.9: a third stay, terms and fees by channel, the booking engine's first page, details
// across listings, and followers against the comp set. Each says only what the readings hold.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assess } from '../shared/assess.mjs';
import { CHECKS } from '../shared/checks.mjs';
import { clock, compareListings, sameAddress } from '../shared/listing.mjs';
import { rateRows, sampleNights, scanPrices } from '../scanner/prices.mjs';
import { scanSite, socialLinks } from '../scanner/site.mjs';
import { peerFollowing } from '../scanner/social.mjs';
import { tripadvisorPage } from '../scanner/tripadvisor.mjs';
import { freshSample } from '../src/data/sample.mjs';

const file = JSON.parse(readFileSync(new URL('../src/data/sample-hotel.json', import.meta.url), 'utf8'));
const sample = () => freshSample(file, new Date('2026-12-22T00:00:00Z'));
const grade = ({ audit, crawl, live }) => assess(audit, crawl, live);
const find = (a, id) => { const [fn, c] = id.split('.'); return a.functions.find((f) => f.key === fn).checks.find((x) => x.id === c); };

/** Answers SerpApi by engine and web pages by address, and records what was asked. */
async function online({ engines = {}, pages = {} }, run) {
  const real = globalThis.fetch, key = process.env.SERPAPI_KEY;
  process.env.SERPAPI_KEY = 'test';
  const asked = [];
  globalThis.fetch = async (u) => {
    const url = new URL(String(u));
    if (url.hostname === 'serpapi.com') {
      const q = Object.fromEntries(url.searchParams);
      asked.push(q);
      const data = await engines[q.engine]?.(q);
      return { ok: !!data, status: data ? 200 : 500, json: async () => data ?? null };
    }
    const body = pages[url.toString()];
    return { ok: body != null, status: body != null ? 200 : 404, url: url.toString(), headers: { get: (k) => (/content-type/i.test(k) ? 'text/html' : null) }, arrayBuffer: async () => new TextEncoder().encode(body ?? '').buffer };
  };
  try { return { got: await run(), asked }; } finally { globalThis.fetch = real; if (key == null) delete process.env.SERPAPI_KEY; else process.env.SERPAPI_KEY = key; }
}

// ---------- the third stay ----------

test('the third stay is one Wednesday night about ten weeks out, clear of holidays', () => {
  for (const day of ['2027-01-02', '2026-10-14', '2027-04-23', '2027-09-15']) {
    const later = sampleNights(new Date(`${day}T15:00:00Z`))[2];
    assert.equal(later.kind, 'later');
    assert.equal(later.nights, 1);
    assert.equal(new Date(later.checkIn).getUTCDay(), 3);
    const out = (Date.parse(later.checkIn) - Date.parse(day)) / 864e5;
    assert.ok(out >= 70 && out <= 98, `${day}: ${out}`);
    assert.doesNotMatch(later.checkIn, /-12-(1[89]|2|3)|-01-0[1-4]/);
  }
});

const listing = (q) => ({ name: 'The Marlow Hotel', property_token: 'T1', address: '31 Halfmoon Row, Portland, ME 04101', link: 'https://themarlow.test.com/', extracted_hotel_class: 4,
  prices: [{ source: 'Booking.com', rate_per_night: { extracted_lowest: 200 + Number(q.check_in_date.slice(-1)) } }] });
const hotels = (q) => (q.property_token ? listing(q) : { properties: [] });

test('three stays are priced, and each search is counted', async () => {
  const { got, asked } = await online({ engines: { google_hotels: hotels } }, () => scanPrices({ hotel: 'The Marlow Hotel', city: 'Portland', state: 'ME', token: 'T1' }, { today: new Date('2027-01-02T00:00:00Z') }));
  assert.deepEqual(got.nights.map((n) => [n.kind, n.ok]), [['midweek', true], ['weekend', true], ['later', true]]);
  assert.equal(got.searches, asked.length);
  assert.ok(asked.length <= 6);
});

test('a third stay that fails leaves the reading finished on the other two', async () => {
  const late = sampleNights(new Date('2027-01-02T00:00:00Z'))[2].checkIn;
  const { got } = await online({ engines: { google_hotels: (q) => { if (q.check_in_date === late) throw Object.assign(new Error('slow'), { name: 'TimeoutError' }); return hotels(q); } } },
    () => scanPrices({ hotel: 'The Marlow Hotel', city: 'Portland', state: 'ME', token: 'T1' }, { today: new Date('2027-01-02T00:00:00Z') }));
  assert.equal(got.ok, true);
  assert.equal(got.done, true);
  assert.deepEqual(got.nights.map((n) => n.ok), [true, true, false]);
});

test('your own rate missing on one stay of three costs less than on two', () => {
  const without = (...gone) => {
    const s = sample();
    for (const i of gone) s.live.prices.nights[i].rates = s.live.prices.nights[i].rates.filter((r) => !r.official);
    return find(grade(s), 'rates.direct-listed').earned;
  };
  assert.deepEqual([without(), without(1), without(1, 2), without(0, 1, 2)], [1, 0.75, 0.6, 0.4]);
});

test('a reading saved with two stays still grades', () => {
  const s = sample();
  s.live.prices.nights.length = 2;
  const a = grade(s);
  assert.match(a.confidence.why, /two sampled stays/);
  assert.equal(a.prices.parity.nights.length, 2);
});

// ---------- terms and fees ----------

test('a deadline is the shown rate’s own, never a dearer room’s', () => {
  const rows = rateRows({
    prices: [{ source: 'Booking.com', free_cancellation: true, free_cancellation_until_date: 'Jan 4', free_cancellation_until_time: '6:00 PM', rate_per_night: { extracted_lowest: 200 } }],
    featured_prices: [{ source: 'Hotel Test', official: true, rate_per_night: { extracted_lowest: 210 }, rooms: [{ name: 'King', rate_per_night: { extracted_lowest: 210 }, rates: [{ free_cancellation: true, free_cancellation_until_date: 'Jan 3' }] }] },
      { source: 'Expedia', rate_per_night: { extracted_lowest: 205 } }],
  });
  assert.deepEqual(rows.map((r) => [r.source, r.freeCancel, r.freeCancelBy]), [['Booking.com', true, 'Jan 4, 6:00 PM'], ['Expedia', null, ''], ['Hotel Test', true, '']]);
});

test('terms differ only when both sides said something, and never move the grade', () => {
  const s = sample();
  const before = grade(s);
  const own = s.live.prices.nights[0].rates.find((r) => r.official), bdc = s.live.prices.nights[0].rates.find((r) => r.source === 'Booking.com');
  // A different hour on the same day, and a seller that doesn't state its terms, aren't differences.
  own.freeCancelBy = 'Jan 10, 4:00 PM'; bdc.freeCancelBy = 'Jan 10, 11:59 PM';
  let t = find(grade(s), 'rates.terms');
  assert.equal(t.differs, false, t.observed);
  bdc.sellerCancel = null; bdc.freeCancelBy = '';
  assert.equal(find(grade(s), 'rates.terms').differs, false);
  bdc.sellerCancel = true; bdc.freeCancelBy = 'Jan 11, 12:00 AM';
  assert.equal(find(grade(s), 'rates.terms').differs, false, 'midnight is the end of the day before');
  // Taxes and fees of 9% on one site and 25% on the other.
  bdc.rate = 262;
  t = find(grade(s), 'rates.terms');
  assert.equal(t.differs, true);
  assert.match(t.observed, /taxes and fees add 9% on your site and 25% on Booking\.com/);
  assert.equal(t.max, 0);
  assert.equal(find(before, 'rates.terms').earned, null);
});

// ---------- details across listings ----------

test('times and addresses written two ways are the same', () => {
  assert.deepEqual(['3:00 PM', '3 pm', '15:00', 'T15:00:00-10:00', '15:00:00', 'noon', '12:00 AM', 'after 3', '25:00', '07:00-11:00', '2026-01-01T16:00:00Z'].map(clock), [900, 900, 900, 900, 900, 720, 0, null, null, null, null]);
  assert.equal(sameAddress('136 E Grayson St, San Antonio, TX 78215', '136 East Grayson Street, San Antonio 78215-1234'), true);
  assert.equal(sameAddress('138 E Grayson St, San Antonio, TX 78215', '136 East Grayson Street, San Antonio, TX 78215'), false);
  assert.equal(sameAddress('136 E Grayson St, TX 78215', '136 E Grayson St, TX 78205'), false);
  assert.equal(sameAddress('75-5852 Alii Dr, Kailua-Kona, HI 96740', '75-5852 Aliʻi Drive, Kailua-Kona, HI 96740'), true);
  assert.equal(sameAddress('10 5th Ave, New York, NY 10011', '10 Fifth Avenue, New York, NY 10011'), true);
  const alike = [['Westfield Century City, 10250 Santa Monica Blvd, Los Angeles, CA', '10250 Santa Monica Blvd, Los Angeles, CA 90067'], ['98-102 Main St', '100 Main St'], ['Via Roma 12345, Roma', 'Via Roma 12345, 00100 Roma']];
  for (const [a, b] of alike) assert.equal(sameAddress(a, b), true, a);
  const unsure = [['Highway 1, Big Sur, CA 93920', '48123 Highway One, Big Sur, CA 93920'], ['Rte 9, Kennebunkport, ME 04046', '208 Ocean Ave, Kennebunkport, ME 04046'], ['PO Box 123, Stowe, VT 05672', '4000 Mountain Rd, Stowe, VT 05672'], ['Mile Marker 82, Islamorada', '82100 Overseas Hwy, Islamorada'], ['Km 12500 Carretera Tulum', 'Carretera Tulum Km 12.5']];
  for (const [a, b] of unsure) assert.equal(sameAddress(a, b), null, a);
  assert.equal(sameAddress('Waterfront, Portland, ME 04101', '31 Halfmoon Row, Portland, ME 04101'), null);
});

test('a detail differs only when two values can’t both be right, and one source alone is no comparison', () => {
  const rows = compareListings([
    { source: 'Google', name: 'The Marlow Hotel', phone: '+1 207-555-0142', checkIn: '4:00 PM', checkOut: '11:00 AM' },
    { source: 'Site', name: 'The Marlow', phones: ['8005550100', '2075550142'], checkIn: '15:00' },
    { source: 'Tripadvisor', name: 'The Marlow Hotel, Portland', phone: '(207) 555-0142' },
  ], 'Portland ME');
  assert.deepEqual(rows.map((r) => [r.key, r.state]), [['name', 'same'], ['phone', 'same'], ['checkIn', 'differs']]);
  assert.deepEqual(rows[2].values.map((v) => v.value), ['4:00 PM', '3:00 PM']);
});

test('a site’s markup about a sister hotel isn’t compared', () => {
  const s = sample();
  s.crawl.schema.lodging = { type: 'Hotel', name: 'Harbor Pines Inn', has: {}, address: '9 Other St, Bangor, ME 04401', telephone: '', checkIn: '14:00', checkOut: '' };
  const facts = grade(s).facts;
  assert.equal(facts.find((f) => f.key === 'address').state, 'same');
  assert.ok(!facts.some((f) => f.key === 'checkIn'));
  s.crawl.schema.lodging.name = 'The Marlow Hotel';
  assert.equal(grade(s).facts.find((f) => f.key === 'checkIn').state, 'differs');
});

test('a sample number left in a site’s code isn’t reported as the number the site shows', () => {
  const s = sample();
  const line = () => grade(s).functions.flatMap((f) => f.checks).find((c) => c.id === 'accuracy').observed;
  const listed = s.live.prices.hotel.phone;
  delete s.live.tripadvisor;
  s.crawl.schema.lodging = { type: 'Hotel', name: 'The Marlow Hotel', has: {}, address: '', telephone: '+555-555-1234', checkIn: '', checkOut: '' };
  s.crawl.inScripts = { ...s.crawl.inScripts, phone: true };
  s.crawl.contact = { ...s.crawl.contact, phones: ['8005550100', listed] };
  assert.equal(grade(s).facts.find((f) => f.key === 'phone').state, 'same');
  assert.match(line(), /code gives search engines list \+555-555-1234, which we didn’t see anywhere else/);
  // A call-tracking line on Google: the number that differs is the one the site shows.
  s.crawl.contact.phones = ['2075550199'];
  assert.match(line(), /\(207\) 555-0199 on your website/);
  // A real second line, known to another source, is left alone.
  s.crawl.contact.phones = [listed];
  s.crawl.schema.lodging.telephone = '+1-800-555-0100';
  s.live.tripadvisor = { ok: true, found: true, name: 'The Marlow Hotel', address: '', phone: '(800) 555-0100' };
  assert.doesNotMatch(line(), /code gives search engines/);
  delete s.live.tripadvisor;
  s.crawl.contact.phones = [];
  assert.equal(grade(s).facts.find((f) => f.key === 'phone').state, 'differs');
  assert.doesNotMatch(line(), /code gives search engines/);
});

test('a booking link to a spot on the same page says so, and an app route doesn’t', () => {
  const s = sample();
  const line = (main) => { s.crawl.finalUrl = 'https://marlow.example/'; s.crawl.booking = { ...s.crawl.booking, main, engine: '', engines: [] }; return find(grade(s), 'booking.engine').observed; };
  assert.match(line('https://marlow.example/#bookingForm'), /a spot on your own page/);
  for (const other of ['https://marlow.example/#/book', 'https://marlow.example/rooms#book', 'https://marlow.example/book']) assert.match(line(other), /lead to marlow\.example/, other);
});

const place = { name: 'The Marlow Hotel', address: '31 Halfmoon Row, Portland, ME 04101', phone: '(207) 555-0142' };
const here = { hotel: 'The Marlow Hotel', city: 'Portland', state: 'ME', address: '31 Halfmoon Row, Portland, ME 04101', phone: '(207) 555-0142' };
test('a Tripadvisor page counts only when it is this hotel, in this place', async () => {
  const engines = (p, places = [{ title: 'The Marlow Hotel', place_id: '9', place_type: 'ACCOMMODATION', location: 'Portland, Maine' }]) => ({ engines: { tripadvisor: () => ({ places }), tripadvisor_place: () => ({ place_result: p }) } });
  assert.equal((await online(engines(place), () => tripadvisorPage(here))).got.found, true);
  assert.equal((await online(engines({ ...place, address: '5 SW Oak St, Portland, OR 97204', phone: '(503) 555-0100' }), () => tripadvisorPage(here))).got.found, false);
  const other = await online(engines(place, [{ title: 'Harbor Pines Inn', place_id: '8', place_type: 'ACCOMMODATION', location: 'Portland, Maine' }]), () => tripadvisorPage(here));
  assert.equal(other.got.found, false);
  assert.equal(other.asked.length, 1, 'no second search for another hotel');
  const exact = await online(engines(place, [{ title: 'Marlow Hotel & Suites Airport', place_id: '7', location: 'Portland, Maine' }, { title: 'The Marlow Hotel', place_id: '9', location: 'Portland, Maine' }]), () => tripadvisorPage(here));
  assert.equal(exact.asked[1].place_id, '9');
});

// ---------- the booking engine's first page ----------

const words = '<p>' + 'A small hotel by the river with twelve quiet places to sleep and a garden. '.repeat(12) + '</p>';
const home = (body) => `<!doctype html><html lang="en"><head><title>Hotel Test</title></head><body>${body}${words}</body></html>`;
test('the engine’s first page is described by what it shows, and a script-drawn one as unread', async () => {
  const open = async (engine) => (await online({ pages: { 'https://hotel.test.com/': home('<a href="https://hotels.cloudbeds.com/reservation/abc">Book now</a>'), 'https://hotels.cloudbeds.com/reservation/abc': engine } },
    () => scanSite('https://hotel.test.com/', { now: new Date('2026-12-22T06:00:00Z') }))).got;
  const seen = await open(home('<h1>Hotel Test</h1><input name="checkin"><p>Deluxe King Room $240 plus taxes.  Free cancellation, cancel by noon the day before.</p>'));
  assert.deepEqual(seen.booking.firstStep.shows, { dates: true, rooms: true, prices: true, fees: true, cancel: true });
  assert.match(seen.booking.firstStep.heads, /Hotel Test/);
  const loose = await open(home('<p>Arrive in style. Save $50 on spa. We do not charge a resort fee. Non-refundable deposit for pets.</p>'));
  assert.deepEqual(loose.booking.firstStep.shows, { dates: false, rooms: false, prices: false, fees: false, cancel: false });
  const app = await open('<!doctype html><html><head><title>Book</title></head><body><div id="root"></div><script src="/a.js"></script></body></html>');
  assert.equal(app.booking.firstStep.shows, null);

  const s = sample();
  s.crawl.booking.firstStep = { ...seen.booking.firstStep, heads: 'The Marlow Hotel' };
  const c = find(grade(s), 'booking.journey');
  assert.match(c.observed, /shows dates to pick, room types, prices, taxes or fees and cancellation terms, under your hotel’s name/);
  assert.equal(c.seen, true);
  s.crawl.booking.firstStep = app.booking.firstStep;
  const blank = find(grade(s), 'booking.journey');
  assert.match(blank.observed, /drawn by script, so we couldn’t read what/);
  assert.equal(blank.seen, false);
});

// ---------- followers against the comp set ----------

test('a comp-set hotel’s account is the one its own website links to', async () => {
  const pages = { 'https://tide.test.com/': home('<a href="https://www.instagram.com/tidewright/">Instagram</a>') };
  assert.equal((await online({ pages }, () => socialLinks('https://tide.test.com/'))).got.social.instagram.handle, 'tidewright');
  const read = await online({ pages, engines: { instagram_profile: () => ({ profile_results: { username: 'tidewright', full_name: 'The Tidewright', followers: 5000 } }) } }, () => peerFollowing({ name: 'The Tidewright', token: 'a', link: 'https://tide.test.com/' }));
  assert.deepEqual([read.got.followers, read.got.searches], [5000, 1]);
  const chain = await online({}, () => peerFollowing({ name: 'Some Hilton', token: 'b', link: 'https://www.hilton.com/en/hotels/abc/' }));
  assert.deepEqual([chain.got.why, chain.asked.length], ['brand-site', 0]);
  // A website that didn't answer isn't a hotel without Instagram, so it isn't kept as one.
  assert.equal((await online({}, () => peerFollowing({ name: 'The Tidewright', token: 'a', link: 'https://down.test.com/' }))).got.ok, false);
});

test('followers are scored against the middle of the set, and only with three hotels to compare', () => {
  const at = (own, change = () => {}) => { const s = sample(); s.live.social.instagram.followers = own; change(s.live); const a = grade(s); return { ...find(a, 'social.followers'), view: a.followers, social: a.functions.find((f) => f.key === 'social') }; };
  // The other four have 9,340, 6,120, 5,210 and 2,890: the middle is 5,665.
  assert.equal(at(5665).earned, 1);
  assert.equal(at(50000).earned, 1);
  assert.equal(at(300).earned, 0);
  assert.equal(at(4180).view.rank, 4);
  const few = at(4180, (l) => { for (const h of l.peers.hotels.slice(0, 2)) h.followers = null; });
  assert.deepEqual([few.earned, few.status, few.max], [null, 'na', 0]);
  assert.match(few.observed, /for only 2 of the hotels/);
  // A group's account, for a rival or for the hotel, isn't that hotel's following.
  const group = at(4180, (l) => { Object.assign(l.peers.hotels[0], { username: 'bigresorts', profileName: 'Big Resorts', followers: 2e6 }); });
  assert.equal(group.view.hotels.length, 3);
  const mine = at(9e6, (l) => { Object.assign(l.social.instagram, { username: 'bigresorts', name: 'Big Resorts' }); });
  assert.deepEqual([mine.status, mine.max], ['na', 0]);
  // Never read: that is a gap in our reading, so it lowers coverage.
  const unread = at(4180, (l) => { l.peers = null; });
  assert.deepEqual([unread.status, unread.max], ['unknown', 15]);
});

// ---------- shown, not graded ----------

test('a check that is only shown carries no points, on the page and in the registry', () => {
  const a = grade(sample());
  const shown = a.functions.flatMap((f) => f.checks).filter((c) => c.shownOnly);
  assert.equal(shown.length, a.counts.shownOnly);
  assert.deepEqual(Object.keys(CHECKS).filter((k) => CHECKS[k].shownOnly).sort(), ['booking.journey', 'profiles.accuracy', 'rates.terms']);
  for (const c of shown) assert.deepEqual([c.max, c.earned, c.status, !!c.notBuilt], [0, null, 'na', false], c.id);
});

test('one phone number written two ways is told once, and numbers abroad keep their form', () => {
  const [phone] = compareListings([{ source: 'A', phone: '+61 2 9906 1234' }, { source: 'B', phone: '0299061234' }, { source: 'C', phone: '02 8000 5555' }]);
  assert.equal(phone.state, 'differs');
  assert.deepEqual(phone.values.map((v) => v.value), ['+61 2 9906 1234', '0299061234', '02 8000 5555']);
  assert.deepEqual([...new Set(phone.values.map((v) => v.as))], ['+61 2 9906 1234', '02 8000 5555']);
});

// ---------- a hotel's café listed under the hotel's name ----------

const cafe = { name: 'The Marlow Book Cafe', property_token: 'CAFE', address: '31 Halfmoon Row, Portland, ME', gps_coordinates: { latitude: 43.65, longitude: -70.25 } };
const around = (over = {}) => ({ name: 'Marlow Hotel', property_token: 'T1', overall_rating: 4.1, reviews: 298, extracted_hotel_class: 4, gps_coordinates: { latitude: 43.6501, longitude: -70.2501 }, ...over });
const byName = (near) => (q) => (q.property_token === 'CAFE' ? cafe : q.property_token === 'T1' ? { ...listing(q), name: 'Marlow Hotel', overall_rating: 4.1, reviews: 298 } : /near|in /.test(q.q ?? '') ? { properties: [near] } : cafe);
const readMarlow = (near, token = '') => online({ engines: { google_hotels: byName(near) } }, () => scanPrices({ hotel: 'The Marlow Boutique Hotel', city: 'Portland', state: 'ME', token }, { today: new Date('2027-01-02T00:00:00Z') }));

test('a bare listing for the hotel’s café gives way to the hotel’s own listing next to it', async () => {
  for (const token of ['', 'CAFE']) {
    const { got, asked } = await readMarlow(around(), token);
    assert.equal(got.hotel.token, 'T1');
    assert.deepEqual(got.nights.map((n) => n.rates.length), [1, 1, 1]);
    assert.equal(got.searches, asked.length);
  }
});

test('a neighbour, a sister property or a place with no reviews never replaces the matched listing', async () => {
  for (const near of [around({ name: 'Marlow Beach Hotel' }), around({ gps_coordinates: { latitude: 43.66, longitude: -70.25 } }), around({ gps_coordinates: undefined }), around({ reviews: 0 })]) {
    const { got, asked } = await readMarlow(near);
    assert.equal(got.hotel.token, 'CAFE');
    assert.equal(got.nights.length, 3);
    assert.equal(got.searches, asked.length);
  }
});

test('the hotel’s own listing is found under a longer name, and a listing with rates is never replaced', async () => {
  for (const name of ['The Marlow Boutique Hotel Portland', 'The Marlow Boutique Hotel, Autograph Collection', 'The Marlow Hotel & Spa']) {
    assert.equal((await readMarlow(around({ name }))).got.hotel.token, 'T1', name);
  }
  cafe.prices = [{ source: 'Official site', official: true, rate_per_night: { extracted_lowest: 180 } }];
  try { assert.equal((await readMarlow(around())).got.hotel.token, 'CAFE'); } finally { delete cafe.prices; }
});
