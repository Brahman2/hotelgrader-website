// Hotels outside the US: which country a hotel is in, what Google is asked, and what the money is called.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'node-html-parser';
import { countryOf, isHoliday, localeOf, moneyIn, placeOf, regionOf, searchPlaces, stateFor, withCountry, COUNTRIES, saidIn } from '../shared/locale.mjs';
import { assess, parityRow } from '../shared/assess.mjs';
import { ownSite } from '../shared/match.mjs';
import { sameAddress } from '../shared/listing.mjs';
import { freshSample } from '../src/data/sample.mjs';
import { matchIdentity, stripPlace } from '../scanner/identity.mjs';
import { nightQuote, sampleNights, scanPrices, townOf } from '../scanner/prices.mjs';
import { brandSearch } from '../scanner/search.mjs';
import { changesBetween } from '../netlify/lib/monthly.mjs';
import { engineShows, showsPhone } from '../scanner/site.mjs';
import { queueRow } from '../netlify/lib/outreach.mjs';
import { metaAds } from '../scanner/ads.mjs';
import { rivalRates } from '../netlify/lib/scan.mjs';
import autocomplete from '../netlify/functions/autocomplete.mjs';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; delete process.env.SERPAPI_KEY; });
/** Answers every search with `reply(params)` and returns the list of what was asked. */
function searches(reply, places = []) {
  const asked = [];
  process.env.SERPAPI_KEY = 'test';
  globalThis.fetch = async (url) => {
    const p = Object.fromEntries(new URL(url).searchParams);
    if (new URL(url).pathname === '/locations.json') return new Response(JSON.stringify(places));
    asked.push(p);
    const body = reply(p);
    return new Response(JSON.stringify(body), { status: body.error ? 400 : 200 });
  };
  return asked;
}

test('a state says which country the hotel is in, and US states win a tie', () => {
  for (const [state, code] of [['TX', 'US'], ['CA', 'US'], ['WA', 'US'], ['Georgia', 'US'], ['', 'US'], ['France', 'US'], ['USA', 'US'],
    ['ON', 'CA'], ['ON, Canada', 'CA'], ['Québec', 'CA'], ['WA, Australia', 'AU'], ['NSW', 'AU'], ['UK', 'GB'], ['United Kingdom', 'GB'], ['Scotland', 'GB'], ['Northern Ireland', 'GB'],
    ['Ireland', 'IE'], ['Co. Kerry, Ireland', 'IE'], ['New Zealand', 'NZ']]) assert.equal(localeOf(state).code, code, state);
  assert.equal(countryOf('CA').code, 'CA'); // in a country column, CA is Canada
  assert.equal(countryOf('France'), null);
  assert.equal(regionOf('ON, Canada'), 'ON');
  assert.equal(regionOf('UK'), '');
  assert.equal(regionOf('TX'), 'TX');
});

test('the town and state come out of an address in each country’s form', () => {
  for (const [address, city, state] of [
    ['Stockton Street, San Francisco, CA, USA', 'San Francisco', 'CA'],
    ['Strand, London, UK', 'London', 'UK'],
    ['Strand, London WC2R 0EZ, United Kingdom', 'London', 'UK'],
    ['Front Street West, Toronto, ON, Canada', 'Toronto', 'ON, Canada'],
    ['100 Front St W, Toronto, ON M5J 1E3, Canada', 'Toronto', 'ON, Canada'],
    ['George Street, Sydney NSW, Australia', 'Sydney', 'NSW, Australia'],
    ['89 Macquarie St, The Rocks NSW 2000, Australia', 'The Rocks', 'NSW, Australia'],
    ['1 Eichardt Lane, Queenstown 9300, New Zealand', 'Queenstown', 'New Zealand'],
    ['27 St Stephen’s Green, Dublin 2, D02 X361, Ireland', 'Dublin', 'Ireland'],
    ['High Street, Killarney, Co. Kerry, V93 X3CK, Ireland', 'Killarney', 'Ireland'],
    ['1 Princes St, Edinburgh, Scotland, UK', 'Edinburgh', 'UK'],
    ['136 E Grayson St, San Antonio, TX 78215, United States', 'San Antonio', 'TX'],
    ['Rue de Rivoli, Paris, France', 'Paris', 'France'],
  ]) assert.deepEqual(placeOf(address), { city, state }, address);
  assert.equal(townOf({}, 'Strand, London WC2R 0EZ, United Kingdom'), 'London, UK');
});

test('an address Google wrote for a local gets its country back, and no other', () => {
  assert.equal(withCountry('Strand, London WC2R 0EZ', COUNTRIES.GB), 'Strand, London WC2R 0EZ, UK');
  assert.equal(withCountry('89 Macquarie St, The Rocks NSW 2000', COUNTRIES.AU), '89 Macquarie St, The Rocks NSW 2000, Australia');
  assert.equal(withCountry('Eyre Square, Galway', COUNTRIES.IE), 'Eyre Square, Galway, Ireland');
  assert.equal(withCountry('136 E Grayson St, San Antonio, TX 78215, United States', COUNTRIES.GB), '136 E Grayson St, San Antonio, TX 78215, United States');
  assert.equal(withCountry('136 E Grayson St, San Antonio, TX 78215', COUNTRIES.US), '136 E Grayson St, San Antonio, TX, USA');
  assert.equal(withCountry('228 Rue de Rivoli, 75001 Paris, France', COUNTRIES.GB), '228 Rue de Rivoli, 75001 Paris, France');
});

test('a typed name says which country to look in', () => {
  const code = (q, home) => saidIn(q, COUNTRIES[home])?.code ?? null;
  assert.equal(code('Hotel Zetta, San Francisco, CA', 'US'), 'US');
  assert.equal(code('Hotel Emma, San Antonio, TX', 'GB'), 'US');
  assert.equal(code('The Savoy, London, UK', 'US'), 'GB');
  assert.equal(code('Hilton, Darwin, NT', 'AU'), 'AU');
  assert.equal(code('Fairmont, Toronto, Ontario', 'US'), 'CA');
  assert.equal(code('Hotel Emma', 'US'), null);
});

test('an outreach row’s region and country become one state', () => {
  assert.equal(stateFor('Ontario', 'Canada'), 'ON, Canada');
  assert.equal(stateFor('', 'United Kingdom'), 'UK');
  assert.equal(stateFor('Scotland', 'GB'), 'UK');
  assert.equal(stateFor('ON, Canada', 'Canada'), 'ON, Canada');
  assert.equal(stateFor('TX', ''), 'TX');
  assert.equal(stateFor('NSW', ''), 'NSW, Australia');
  assert.equal(stateFor('', 'France'), null);
  const row = (state, country) => { const r = queueRow({ hotel: 'X', city: 'Y', state, country }); return [r.state, r.country, r.status]; };
  assert.deepEqual(row('TX', ''), ['TX', 'United States', 'queued']);
  assert.deepEqual(row('Ontario', 'Canada'), ['ON, Canada', 'Canada', 'queued']);
  assert.deepEqual(row('', 'France'), ['', 'France', 'skipped-country']);
});

test('hotel prices are asked for on the hotel’s own Google, in its own money', async () => {
  const asked = searches((p) => (p.property_token ? { name: 'The Savoy', property_token: 'tok', overall_rating: 4.7, reviews: 5000, address: 'Strand, London', prices: [] } : { properties: [] }));
  const got = await scanPrices({ hotel: 'The Savoy', city: 'London', state: 'UK', token: 'tok' });
  assert.equal(got.currency, 'GBP');
  assert.ok(asked.length >= 3);
  for (const p of asked) assert.deepEqual([p.gl, p.currency], ['uk', 'GBP']);
  asked.length = 0;
  await nightQuote({ hotel: 'Hotel Emma', city: 'San Antonio', state: 'TX', token: 't' }, sampleNights()[0]);
  assert.deepEqual([asked[0].gl, asked[0].currency], ['us', 'USD']);
});

test('competitors are priced in the hotel’s money too', async () => {
  const asked = searches(() => ({ name: 'X', property_token: 'x', prices: [{ source: 'Booking.com', rate_per_night: { extracted_lowest: 200 } }] }));
  const near = (name, i) => ({ name, token: `t${i}`, rate: 200 + i, rating: 4.5, reviews: 900, hotelClass: 4, lat: 51.51 + i / 1000, lng: -0.12, amenities: [], type: 'hotel', description: '' });
  const prices = { ok: true, currency: 'GBP', hotel: { name: 'Example House', rating: 4.5, reviews: 800, hotelClass: 4, lat: 51.51, lng: -0.12, amenities: [], description: '' },
    nights: [{ ok: true, checkIn: '2027-01-19', rates: [{ source: 'Example House', rate: 210, official: true }] }],
    area: { checkIn: '2027-01-19', hotels: ['Alder', 'Birch', 'Cedar', 'Damson', 'Elm'].map((n, i) => near(`${n} Hotel`, i)) } };
  const r = await rivalRates(prices, { hotel: 'Example House', city: 'London', state: 'UK' });
  assert.equal(r.currency, 'GBP');
  assert.ok(asked.length > 0);
  for (const p of asked) assert.deepEqual([p.gl, p.currency], ['uk', 'GBP']);
});

test('a web search runs from the town, and from the country when Google has no such place', async () => {
  assert.deepEqual(searchPlaces({ city: 'San Antonio', state: 'TX' }), ['San Antonio, Texas, United States', 'United States']);
  assert.deepEqual(searchPlaces({ city: 'Sydney', state: 'NSW, Australia' }), ['Sydney, New South Wales, Australia', 'Australia']);
  assert.deepEqual(searchPlaces({ city: 'Killarney', state: 'Co. Kerry, Ireland' }), ['Killarney, Ireland', 'Ireland']);
  assert.deepEqual(searchPlaces({ city: 'Springfield', state: '' }), ['United States']);
  const asked = searches((p) => (p.location === 'Portree, United Kingdom' ? { error: 'Unsupported `Portree, United Kingdom` location - location parameter.' } : { organic_results: [] }));
  const r = await brandSearch({ hotel: 'Cuillin Hills', city: 'Portree', state: 'UK', site: '' });
  assert.equal(r.ok, true);
  assert.equal(r.location, 'United Kingdom');
  assert.deepEqual(asked.map((p) => [p.gl, p.google_domain, p.location]), [['uk', 'google.co.uk', 'Portree, United Kingdom'], ['uk', 'google.co.uk', 'United Kingdom']]);
});

test('a town abroad is searched by Google’s own full name for it', async () => {
  const place = (name, rest, country_code, target_type = 'City') => ({ name, canonical_name: `${name},${rest}`, country_code, target_type });
  const list = [place('Hamilton', 'Ontario,Canada', 'CA'), place('Hamilton', 'Waikato,New Zealand', 'NZ'), place('Hamilton East', 'Waikato,New Zealand', 'NZ', 'City Region')];
  const asked = searches(() => ({ organic_results: [] }), list);
  assert.equal((await brandSearch({ hotel: 'Novotel', city: 'Hamilton', state: 'New Zealand' })).location, 'Hamilton,Waikato,New Zealand');
  // A town of that name in another state isn't it.
  assert.equal((await brandSearch({ hotel: 'Novotel', city: 'Hamilton', state: 'VIC, Australia' })).location, 'Hamilton, Victoria, Australia');
  assert.equal(asked.length, 2);
});

test('outside North America parity is judged against Agoda, and a missing Priceline is no finding', () => {
  const run = (state) => assess({ hotelName: 'Example House', city: 'X', state, categories: {}, _meta: { ownScan: true } }, null, { prices: { ok: true, hotel: { name: 'Example House' }, area: null,
    nights: [{ ok: true, checkIn: '2027-01-19', rates: [{ source: 'Example House', rate: 300, official: true }, { source: 'Agoda', rate: 300 }, { source: 'Booking.com', rate: 300 }] }] } });
  const uk = run('UK'), us = run('TX');
  assert.deepEqual(uk.prices.parity.channels, ['Booking.com', 'Expedia', 'Agoda']);
  assert.equal(uk.prices.parity.compared, 2);
  assert.ok(!uk.listings.majors.some((m) => m.name === 'Priceline'));
  assert.deepEqual(us.prices.parity.channels, ['Booking.com', 'Expedia', 'Priceline']);
  assert.ok(us.listings.majors.some((m) => m.name === 'Priceline'));
});

test('a first reading in local money isn’t reported as the hotel’s own change', () => {
  const snap = { version: '2.8', coverage: 80, score: 80, letter: 'B', sections: [], rank: null, recent: null, fixes: [] };
  const { items } = changesBetween(snap, { ...snap, score: 70, letter: 'C', country: 'GB', currency: 'GBP' });
  assert.match(items[0].text, /own country’s Google/);
  assert.doesNotMatch(JSON.stringify(items), /went down/);
  assert.match(changesBetween(snap, { ...snap, score: 70, letter: 'C', country: 'US', currency: 'USD' }).items[0].text, /went down/);
});

test('any other search error is not asked twice', async () => {
  const asked = searches(() => ({ error: 'Your account has run out of searches.' }));
  assert.equal((await brandSearch({ hotel: 'X House', city: 'Bath', state: 'UK', site: '' })).ok, false);
  assert.equal(asked.length, 1);
});

test('Meta ads are looked up in the hotel’s country', async () => {
  const asked = searches(() => ({ ads: [] }));
  await metaAds({ hotel: 'The Savoy', state: 'UK' });
  await metaAds({ hotel: 'Hotel Emma', state: 'TX' });
  assert.deepEqual(asked.map((p) => p.country), ['GB', 'US']);
});

test('the report writes money in the currency it was read in', () => {
  assert.equal(moneyIn('GBP')(1204.4), '£1,204');
  assert.equal(moneyIn('AUD')(300), 'A$300');
  assert.equal(moneyIn(undefined)(300), '$300');
  const audit = { hotelName: 'Example House', city: 'London', state: 'UK', categories: {}, _meta: { ownScan: true } };
  const rates = [{ source: 'Example House', rate: 300, official: true }, { source: 'Booking.com', rate: 260 }, { source: 'Expedia.co.uk', rate: 300 }, { source: 'Cheapo', rate: 240 }];
  const live = { prices: { ok: true, currency: 'GBP', fetchedAt: '2026-12-27T00:00:00Z', hotel: { name: 'Example House', rating: 4.5, reviews: 800 }, nights: [{ ok: true, checkIn: '2027-01-19', nights: 1, rates }], area: null } };
  const a = assess(audit, null, live);
  assert.deepEqual([a.currency, a.country], ['GBP', 'GB']);
  const text = JSON.stringify(a);
  assert.match(text, /£260 against your £300/);
  assert.doesNotMatch(text, /\$\d/);
  // Saved before currencies were read: dollars.
  assert.equal(assess(audit, null, { prices: { ...live.prices, currency: undefined } }).currency, 'USD');
});

test('a booking site under a country’s own ending is still that booking site', () => {
  const night = (source) => ({ night: '2027-01-19', nights: 1, direct: { source: 'x', rate: 300 }, rates: [{ source, rate: 300 }] });
  for (const s of ['Expedia.co.uk', 'Expedia.com.au', 'Expedia.co.nz', 'Expedia.ie', 'Expedia.ca']) assert.equal(parityRow('Expedia', night(s)).listed, true, s);
  assert.equal(ownSite('https://www.tripadvisor.com.au/Hotel_Review'), '');
  assert.equal(ownSite('https://www.thesavoy.co.uk/'), 'https://www.thesavoy.co.uk/');
});

test('a renamed hotel is matched by phone however the country code is written', () => {
  const at = { lat: -36.8485, lng: 174.7633 };
  const pair = (a, b) => matchIdentity({ name: 'Old Quay', ...at, link: '', phone: a }, { name: 'Harbour House', ...at, website: '', phone: b }).status;
  assert.equal(pair('+64 9 123 4567', '09 123 4567'), 'confirmed');
  assert.equal(pair('+61 2 9250 7111', '(02) 9250 7111'), 'confirmed');
  assert.equal(pair('+44 20 7836 4343', '020 7836 9999'), 'conflict');
  assert.equal(stripPlace('The Grand Brighton UK', 'Brighton', 'UK'), 'The Grand');
  assert.equal(stripPlace('Drake Toronto Ontario', 'Toronto', 'ON, Canada'), 'Drake Toronto Ontario'.replace(' Toronto Ontario', ''));
});

test('Australian business numbers count as a phone number, and bare figures don’t', () => {
  for (const s of ['Call 1300 555 123', 'Phone: 1800 123 456', 'Bookings 13 12 34']) assert.equal(showsPhone(s), true, s);
  for (const s of ['1300 555 123 guests', 'built in 1800 with 123 rooms', 'phone 1300 watts']) assert.equal(showsPhone(s), false, s);
});

test('sample dates step past the hotel’s own holidays', () => {
  const on = (day, code) => isHoliday(new Date(`${day}T00:00:00Z`), code);
  assert.ok(on('2027-03-26', 'GB') && on('2027-03-29', 'IE')); // Easter 2027 is 28 March
  assert.ok(!on('2027-07-04', 'GB') && on('2027-07-04', 'US'));
  assert.ok(on('2027-08-28', 'GB') && !on('2027-08-28', 'AU')); // August bank holiday weekend
  assert.ok(on('2027-05-24', 'CA') && on('2027-05-22', 'CA') && !on('2027-05-17', 'CA')); // Victoria Day
  assert.ok(on('2028-05-22', 'CA') && !on('2028-05-15', 'CA'));
  assert.ok(on('2027-10-11', 'CA') && on('2027-02-06', 'NZ') && on('2027-01-26', 'AU') && on('2032-01-23', 'AU') && on('2027-03-17', 'IE'));
});

test('the free search box lookup leans toward the visitor’s country', async () => {
  let url;
  globalThis.fetch = async (u) => { url = new URL(u); return new Response(JSON.stringify({ features: [
    { properties: { name: 'Royal', city: 'Austin', state: 'Texas', countrycode: 'US', country: 'United States' } },
    { properties: { name: 'Royal', city: 'Toronto', state: 'Ontario', countrycode: 'CA', country: 'Canada' } },
    { properties: { name: 'Royal', city: 'Bath', state: 'England', countrycode: 'GB', country: 'United Kingdom' } }] })); };
  const ask = async (code) => (await (await autocomplete(new Request('https://x.test/api/autocomplete?query=royal'), { geo: { country: { code } } })).json()).suggestions.map((s) => s.secondary_text);
  assert.deepEqual(await ask('CA'), ['Toronto, ON, Canada', 'Austin, TX, USA', 'Bath, UK']);
  assert.equal(url.searchParams.get('lat'), '56');
  assert.equal((await ask('FR'))[0], 'Austin, TX, USA');
});

// ---------- the checks added in method 2.9, abroad ----------

test('addresses abroad: a postcode is not a house number, and a British one places a hotel with no number', () => {
  const same = [
    ['Strand, London WC2R 0EZ, UK', 'The Strand, London, WC2R0EZ, GB'],
    ['27 St Stephen’s Green, Dublin 2, D02 X8N2, Ireland', '27 St Stephens Green, Dublin'],
    ['100 Front St W, Toronto, ON M5J 1E3, Canada', '100 Front Street West, Toronto'],
    ['93 Macquarie St, Sydney NSW 2000, Australia', '93 Macquarie Street, Sydney, NSW 2000, AU'],
    ['85 Beach Rd, Auckland 1010, New Zealand', '85 Beach Road, Auckland 1010'],
  ];
  for (const [a, b] of same) assert.equal(sameAddress(a, b), true, a);
  const other = [
    ['93 Macquarie St, Sydney NSW 2000, Australia', '61 Phillip St, Sydney NSW 2000, Australia'],
    ['85 Beach Rd, Auckland 1010', '12 Queen St, Auckland 1010'],
    ['27 St Stephen’s Green, Dublin 2, Ireland', '10 Dawson St, Dublin 2, Ireland'],
    ['Strand, London WC2R 0EZ, UK', 'Park Lane, London W1K 7TN, UK'],
  ];
  for (const [a, b] of other) assert.equal(sameAddress(a, b), false, a);
  assert.equal(sameAddress('Circular Quay, Sydney NSW 2000, Australia', '61 Phillip St, Sydney NSW 2000, Australia'), null);
});

test('all three stays are asked for on the hotel’s own Google, in its own currency', async () => {
  process.env.SERPAPI_KEY = 'test';
  const asked = [];
  globalThis.fetch = async (u) => {
    const q = Object.fromEntries(new URL(String(u)).searchParams); asked.push(q);
    return new Response(JSON.stringify(q.property_token ? { name: 'The Savoy', property_token: 't', address: 'Strand, London WC2R 0EZ', prices: [{ source: 'Agoda', rate_per_night: { extracted_lowest: 400 } }] } : { properties: [] }));
  };
  const got = await scanPrices({ hotel: 'The Savoy', city: 'London', state: 'UK', token: 't' }, { today: new Date('2027-01-09T00:00:00Z') });
  assert.equal(got.nights.length, 3);
  assert.equal(got.currency, 'GBP');
  const stays = asked.filter((q) => q.property_token);
  assert.equal(stays.length, 3);
  for (const q of asked.filter((x) => x.engine === 'google_hotels')) assert.deepEqual([q.gl, q.currency], ['uk', 'GBP']);
  // Ten weeks on from 14 February 2029 is Anzac Day.
  const third = (code) => sampleNights(new Date('2029-02-14T00:00:00Z'), code)[2].checkIn;
  assert.deepEqual([third('US'), third('AU')], ['2029-04-25', '2029-05-02']);
});

test('terms are compared with Agoda abroad and Priceline at home', () => {
  const file = JSON.parse(readFileSync(new URL('../src/data/sample-hotel.json', import.meta.url), 'utf8'));
  const terms = (state, currency) => {
    const s = freshSample(file, new Date('2026-12-22T00:00:00Z'));
    s.audit.state = state; s.live.prices.currency = currency;
    if (state === 'UK') for (const n of s.live.prices.nights) for (const r of n.rates) if (r.source === 'Priceline') r.source = 'Agoda';
    return assess(s.audit, s.crawl, s.live).prices;
  };
  const uk = terms('UK', 'GBP'), us = terms('ME', 'USD');
  for (const n of uk.terms.nights) assert.deepEqual(n.channels.map((c) => c.channel), uk.parity.channels);
  assert.equal(uk.terms.nights[0].channels[2].channel, 'Agoda');
  assert.ok(uk.terms.nights.some((n) => n.channels[2].listed));
  assert.equal(us.terms.nights[0].channels[2].channel, 'Priceline');
});

test('a booking page in pounds or Australian dollars shows prices and tax', () => {
  const see = (t) => { const s = engineShows(parse('<p></p>'), t); return [s.prices, s.fees]; };
  assert.deepEqual(see('Deluxe room from £240 per night including VAT'), [true, true]);
  assert.deepEqual(see('Deluxe room AUD 320 per night, incl. GST'), [true, true]);
  assert.deepEqual(see('Save on spa treatments this winter'), [false, false]);
});
