process.env.BRIGHTDATA_WAIT_MS = '5';
process.env.BRIGHTDATA_AGAIN_MS = '5';
process.env.BRIGHTDATA_SPARE_MS = '20';
// Bright Data beside SerpApi. The answers follow Bright Data's documentation, with a made-up hotel; they aren't recorded calls.
import test from 'node:test';
import assert from 'node:assert/strict';

const { beside, provider, search, searchesLeft, skips, takeDown, takePlain, takeSearches, takeWorking } = await import('../scanner/serpapi.mjs');
const { keepJobsIn, reviewDays, sellsItself, uule } = await import('../scanner/brightdata.mjs');
const { areaQuotes, nightQuote, scanPrices, townRanking } = await import('../scanner/prices.mjs');
const { searchCode } = await import('../scanner/hotel-list.mjs');
const { rivalRates } = await import('../netlify/lib/scan.mjs');
const { recentReviews } = await import('../scanner/reviews.mjs');
const { googleProfile } = await import('../scanner/profile.mjs');
const { brandSearch } = await import('../scanner/search.mjs');
const { aiAnswer } = await import('../scanner/ai.mjs');
const { facebookProfile, instagramProfile, socialProfiles } = await import('../scanner/social.mjs');
const { plainIn } = await import('../netlify/lib/meter.mjs');
const { checkBudget } = await import('../netlify/lib/budget.mjs');
const { storeName } = await import('../netlify/lib/blobs.mjs');

const ON = { SERPAPI_KEY: 'serp', SEARCH_PROVIDER: 'brightdata', BRIGHTDATA_KEY: 'bd', BRIGHTDATA_ZONE: 'zone1' };
const VARS = ['SERPAPI_KEY', 'SEARCHAPI_KEY', 'SEARCH_PROVIDER', 'BRIGHTDATA_KEY', 'BRIGHTDATA_ZONE', 'LEADS_TO', 'RESEND_API_KEY', 'CONTEXT'];
/** Runs with these settings. `bright` answers Bright Data: a page, or a scraper's rows (and `job`, its state). `serp` answers SerpApi. */
async function online({ env = ON, bright = () => ({}), serp = () => ({}), jobs = new Map() }, run) {
  keepJobsIn({ get: async (k) => jobs.get(k) ?? null, setJSON: async (k, v) => { jobs.set(k, v); } });
  let started;
  const had = { fetch: globalThis.fetch, env: Object.fromEntries(VARS.map((k) => [k, process.env[k]])) };
  for (const k of VARS) delete process.env[k];
  Object.assign(process.env, env);
  const asked = [];
  globalThis.fetch = async (u, init) => {
    const url = new URL(String(u)), body = init?.body ? JSON.parse(init.body) : null;
    const q = url.hostname === 'api.brightdata.com'
      ? { to: 'bright', path: url.pathname, auth: init.headers.Authorization, zone: body?.zone, page: body?.url && new URL(body.url), scrape: url.searchParams.get('dataset_id'), input: body?.input?.[0] }
      : { to: url.hostname === 'serpapi.com' ? 'serp' : url.hostname, path: url.pathname, ...Object.fromEntries(url.searchParams) };
    if (/progress|snapshot/.test(q.path)) {
      const { job = 'ready', body } = bright(started ?? {});
      return new Response(JSON.stringify(q.path.includes('progress') ? { status: job } : body), { status: 200 });
    }
    asked.push(q);
    if (q.scrape && !bright(q).status) { started = q; q.most = url.searchParams.get('limit_per_input'); return new Response(JSON.stringify({ snapshot_id: 's1' }), { status: 200 }); }
    const { status = 200, text, headers, wait, ...rest } = (q.to === 'bright' ? bright : serp)(q);
    if (wait) await new Promise((r) => { setTimeout(r, wait); });
    return new Response(text ?? JSON.stringify(rest.body ?? rest), { status, headers });
  };
  takeSearches(); takePlain();
  try { return { got: await run(), asked, spent: takeSearches(), plain: takePlain() }; } finally {
    globalThis.fetch = had.fetch;
    for (const k of VARS) { if (had.env[k] == null) delete process.env[k]; else process.env[k] = had.env[k]; }
  }
}

const target = { hotel: 'The Marlow Hotel', city: 'Portland', state: 'ME' };
const night = { kind: 'midweek', nights: 1, checkIn: '2027-01-26', checkOut: '2027-01-27' };
const address = '31 Halfmoon Row, Portland, ME 04101, United States';
const usd = (value) => ({ value, currency: 'USD' });
const cost = (before, all, nights = 1) => ({ price: usd(before), price_with_tax: usd(all), cost: usd(before * nights), cost_with_tax: usd(all * nights) });
// As it answers: amounts with their currency, and a sponsored row whose cost has the tax in it already.
const page = { overview: { title: 'The Marlow Hotel', address, phone: '+1 207-555-0142', coordinates: { latitude: 43.65, longitude: -70.25 } },
  prices: [
    { title: 'Booking.com', link: 'https://www.google.com/aclk?x=1&adurl=', price: usd(222), cost: usd(251), price_with_tax: usd(251), rooms: [{ title: 'King', price: usd(222), price_with_tax: usd(251), extensions: '1 king bed' }] },
    { title: 'Marlow Direct', link: 'https://www.google.com/travel/lodging/clk?pcurl=https%3A%2F%2Fengine.example%2Fbook', ...cost(230, 260), rooms: [{ title: 'King', price: usd(230), price_with_tax: usd(260), extensions: ['1 king bed Free cancellation until Jan 24'] }] },
    { title: 'Booking.com', link: 'https://www.google.com/travel/lodging/clk?pcurl=https%3A%2F%2Fwww.booking.com%2Fx', ...cost(222, 251) }],
  reviews: { rating: 4.7, reviews_cnt: 812 } };
const serpHotel = { name: 'The Marlow Hotel', property_token: 'T1', address, extracted_hotel_class: 4, overall_rating: 4.7, reviews: 812, amenities: ['Wi-Fi'], link: 'https://themarlow.example/', gps_coordinates: { latitude: 43.65, longitude: -70.25 },
  featured_prices: [{ source: 'Marlow Direct', official: true, rate_per_night: { extracted_lowest: 255 } }] };

test('it takes the setting, both Bright Data values and SerpApi’s key; otherwise SerpApi answers alone', async () => {
  const id = async (env) => (await online({ env }, async () => [provider().id, !!beside(), skips('ads')])).got;
  assert.deepEqual(await id(ON), ['brightdata', true, true]);
  for (const k of ['SEARCH_PROVIDER', 'BRIGHTDATA_KEY', 'BRIGHTDATA_ZONE']) { const { [k]: _, ...rest } = ON; assert.deepEqual(await id(rest), ['serpapi', false, false], k); }
  assert.equal((await online({ env: { ...ON, SERPAPI_KEY: '' } }, async () => provider().id)).got, 'serpapi');
  assert.equal((await online({ env: { ...ON, CONTEXT: 'deploy-preview' } }, async () => storeName('site'))).got, 'deploy-preview--brightdata--site');
});

test('rates by seller, for a hotel whose details aren’t needed', async () => {
  const { got, asked, spent, plain } = await online({ bright: () => page }, () => nightQuote({ ...target, token: 'T1' }, night, { ratesOnly: true }));
  assert.deepEqual(got.rates.map((r) => [r.source, r.rate, r.beforeTax, r.total, r.official, r.sellerCancel, r.freeCancelBy, r.rooms.length]), [['Booking.com', 251, 222, 251, false, null, '', 1], ['Marlow Direct', 260, 230, 260, true, true, 'Jan 24', 1]]);
  assert.deepEqual([got.hotel.token, got.hotel.link, got.hotel.reviews, got.by], ['T1', '', 812, 'brightdata']);
  const p = asked[0].page;
  assert.deepEqual([asked[0].path, asked[0].zone, asked[0].auth, p.pathname, p.searchParams.get('brd_dates'), p.searchParams.get('brd_currency'), p.searchParams.get('brd_json')], ['/request', 'zone1', 'Bearer bd', '/travel/hotels/entity/T1/prices', '2027-01-26,2027-01-27', 'USD', '1']);
  assert.deepEqual([spent, plain], [1, 0]);
  // Two nights: the rate is one night's, the total both.
  const two = (await online({ bright: () => ({ ...page, prices: [{ title: 'Marlow Direct', ...cost(230, 260, 2) }] }) }, () => nightQuote({ ...target, token: 'T1' }, { ...night, nights: 2, checkOut: '2027-01-28' }, { ratesOnly: true }))).got.rates[0];
  assert.deepEqual([two.rate, two.beforeTax, two.total, two.totalBeforeTax], [260, 230, 520, 460]);
  // Said as a number, on the seller's sponsored row.
  const flag = (n) => ({ ...page, prices: [{ title: 'Booking.com', ...cost(222, 251) }, { title: 'Booking.com', ...cost(222, 251), rooms: [{ title: 'King', ...cost(222, 251), free_cancellation: n }] }] });
  for (const n of [1, 0]) assert.equal((await online({ bright: () => flag(n) }, () => nightQuote({ ...target, token: 'T1' }, night, { ratesOnly: true }))).got.rates[0].sellerCancel, n ? true : null);
  // Sellers whose prices can't be read are a changed page, so SerpApi is asked.
  const odd = await online({ bright: () => ({ ...page, prices: [{ title: 'Booking.com', price: { text: '?' } }] }), serp: () => serpHotel }, () => nightQuote({ ...target, token: 'T1' }, night, { ratesOnly: true }));
  assert.deepEqual([odd.got.by, odd.got.rates.length, !!odd.got.instead], ['serpapi', 1, true]);
});

test('a search Google blocked is sent once more before SerpApi is asked', async () => {
  for (const [works, want] of [[true, ['bright', 'bright']], [false, ['bright', 'bright', 'serp']]]) {
    let n = 0;
    const { got, asked } = await online({ bright: () => (n++ && works ? { organic: [{ rank: 1, title: 'x', link: 'https://x.example/' }] } : { text: '', headers: { 'x-brd-status-code': '502', 'x-brd-error': 'captcha or protection page found' } }), serp: () => ({ organic_results: [] }) }, () => search({ engine: 'google', q: 'hotels in Portland' }));
    assert.deepEqual([got.ok, asked.map((q) => q.to)], [true, want]);
  }
});

test('a second look at a rate, and any stay that needs the hotel’s details, are SerpApi’s', async () => {
  for (const [t, opts] of [[{ noCache: true }, { ratesOnly: true }], [{}, {}]]) {
    const { asked, plain } = await online({ serp: () => serpHotel }, () => nightQuote({ ...target, token: 'T1', ...t }, night, opts));
    assert.deepEqual([asked.map((q) => q.to), plain], [['serp'], 1]);
  }
});

// A page of Google's hotel search, cut down to what's read from it. The hotels are made up.
const listed = (name, o = {}) => {
  const r = [];
  r[1] = name; r[2] = [[o.lat ?? 43.651, -70.25]]; r[2][29] = [null, null, `https://${name.toLowerCase().replace(/\W/g, '')}.example/`];
  if (o.stars !== 0) r[3] = [`${o.stars ?? 4}-star hotel`, o.stars ?? 4];
  r[6] = [null, [[150, 0], null, null, o.currency ?? 'USD', [[2027, 1, 26], o.out ?? [2027, 1, 27], 1, null, 0]], [null, o.price === null ? null : o.price ?? ['$1,080', '$1,250']]];
  r[7] = [[4.4, 612]]; r[10] = []; r[10][8] = [[1, 29], [0, 15], [1, 17], [1, 9999]]; r[11] = ['A hotel.']; r[14] = o.rental ? 2 : 1; r[20] = `tok-${name}`;
  return r;
};
const listHtml = (rows) => `<html><script>AF_initDataCallback({key: 'ds:1', hash: '1', data:[], sideChannel: {}});</script><script>AF_initDataCallback({key: 'ds:0', hash: '2', data:${JSON.stringify([[[[null, [[null, { 416343588: [9] }], ...rows.map((r) => [null, { 397419284: [r] }])]]]]])}, sideChannel: {}});</script>`;
const five = () => ['Ada House', 'Bell Inn', 'Cove Hotel', 'Dune Lodge', 'Elm Court'].map((n) => listed(n));

test('hotels nearby and the town’s list are read from Google’s own page', async () => {
  const near = () => areaQuotes({ ...target, address }, night);
  const { got, asked, spent, plain } = await online({ bright: () => ({ text: listHtml([listed('Loft 9', { rental: true, stars: 0 }), ...five(), listed('Gull', { price: ['$90'], stars: 3 }), listed('Full', { price: null })]) }) }, near);
  assert.deepEqual([got.ok, got.hotels.length, got.plain, spent, plain], [true, 7, 0, 1, 0]);
  assert.deepEqual(got.hotels[0], { name: 'Ada House', token: 'tok-Ada House', type: 'hotel', rate: 1250, rating: 4.4, reviews: 612, link: 'https://adahouse.example/', hotelClass: 4, lat: 43.651, lng: -70.25, amenities: ['Free Wi-Fi', 'Parking ($)'], description: 'A hotel.' });
  assert.deepEqual(got.hotels.slice(-2).map((h) => h.rate), [90, null]);
  const p = asked[0].page;
  assert.deepEqual([p.pathname, p.searchParams.get('q'), p.searchParams.get('gl')], ['/travel/search', `hotels near ${address}`, 'us']);
  // The code Google made for this search, seen in one of its own links.
  assert.equal(searchCode({ check_in_date: '2027-01-06', check_out_date: '2027-01-07', currency: 'USD' }), 'CAESCgoCCAMKAggDEAAaHBIaEhQKBwjrDxABGAYSBwjrDxABGAcYATICEAAqCQoFOgNVU0QoCA');
  // One star class, asked in words, and nothing else let in.
  const cls = await online({ bright: () => ({ text: listHtml([...five(), listed('Gull', { stars: 3 })]) }) }, () => areaQuotes({ ...target, address }, night, 3));
  assert.deepEqual([cls.asked[0].page.searchParams.get('q'), cls.got.hotels.map((h) => h.name)], [`3-star hotels near ${address}`, ['Gull']]);
  const town = (await online({ bright: () => ({ text: listHtml([listed('Loft 9', { rental: true, stars: 0 }), ...five()]) }) }, () => townRanking(target, night))).got;
  assert.deepEqual([town.ok, town.by, town.list.length, town.list[0].position, town.rentals], [true, 'brightdata', 5, 1, ['tok-Loft 9']]);
});

test('a list that isn’t the one asked for, or that Google has laid out another way, goes to SerpApi', async () => {
  const moved = five().map((r) => { const x = [...r]; x[7] = null; return x; });
  const other = { text: listHtml(five().map((_, i) => listed(`X${i}`, { currency: 'RUB' }))) }, dates = { text: listHtml(five().map((_, i) => listed(`X${i}`, { out: [2027, 1, 28] }))) };
  for (const bad of [{ text: '<html>' }, { text: listHtml([]) }, { text: listHtml(moved) }, other, dates, { text: 'x', headers: { 'x-brd-status-code': '502' } }]) {
    const { got, asked } = await online({ bright: () => bad, serp: () => ({ properties: [{ name: 'A', property_token: 'a', type: 'hotel' }] }) }, () => areaQuotes({ ...target, address }, night));
    assert.deepEqual([got.ok, got.plain, asked.map((q) => q.to)], [true, 1, ['bright', 'bright', 'serp']]);
  }
  // A list of hotels somewhere else isn't this hotel's, however well it reads.
  for (const [at, by] of [[{ lat: 43.65, lng: -70.25 }, ['bright']], [{ lat: 29.4, lng: -98.5 }, ['bright', 'bright', 'serp']]]) {
    assert.deepEqual((await online({ bright: () => ({ text: listHtml(five()) }) }, () => areaQuotes({ ...target, address }, night, null, { at }))).asked.map((q) => q.to), by);
  }
  // A refused key isn't tried twice, and SerpApi isn't asked.
  assert.deepEqual((await online({ bright: () => ({ status: 401, text: 'no' }) }, () => areaQuotes({ ...target, address }, night))).asked.map((q) => q.to), ['bright']);
});

test('a slow page gets a second try beside it, and the first answer is used', async () => {
  let n = 0;
  const { got, asked, spent } = await online({ bright: () => (n++ ? page : { ...page, wait: 400 }) }, () => nightQuote({ ...target, token: 'T1' }, night, { ratesOnly: true }));
  assert.deepEqual([got.by, got.rates.length, asked.map((q) => q.to), spent], ['brightdata', 2, ['bright', 'bright'], 2]);
  // The slow one can still be the one that answers.
  let m = 0;
  const slow = await online({ bright: () => (m++ ? { status: 502, text: 'no', wait: 30 } : { ...page, wait: 60 }) }, () => nightQuote({ ...target, token: 'T1' }, night, { ratesOnly: true }));
  assert.deepEqual([slow.got.by, slow.asked.length], ['brightdata', 2]);
});

test('a rival’s rates that aren’t in yet are asked for again on the next call, and SerpApi only after that', async () => {
  const jobs = new Map();
  const hotels = ['a', 'b', 'c'].map((t) => ({ name: `Hotel ${t}`, token: t, link: '', rate: 250, rating: 4.5, reviews: 500, hotelClass: 4, lat: 43.651, lng: -70.251, amenities: [], type: 'hotel' }));
  const prices = { ok: true, hotel: { name: 'The Marlow Hotel', token: 'T1', hotelClass: 4, rating: 4.7, reviews: 812, lat: 43.65, lng: -70.25, amenities: [] }, nights: [{ checkIn: night.checkIn, ok: true, rates: [{ rate: 255, source: 'x', official: true }] }], area: { checkIn: night.checkIn, hotels } };
  const late = (q) => (/\/b\//.test(q.page.pathname) ? { status: 502, text: 'no' } : page);
  const ask = (bright) => online({ jobs, bright, serp: () => serpHotel }, async () => [await rivalRates(prices, target), takeWorking()]);
  const one = await ask(late);
  assert.deepEqual([one.got[0].ok, one.got[0].done, one.got[1], one.asked.map((q) => q.to)], [false, false, true, ['bright', 'bright', 'bright', 'bright']]);
  const two = await ask(late);
  assert.deepEqual([two.got[0].ok, two.got[0].hotels.map((h) => h.by), two.got[1], two.asked.map((q) => q.to), two.spent, two.plain], [true, ['brightdata', 'serpapi', 'brightdata'], false, ['bright', 'bright', 'serp'], 1, 1]);
});

test('a Google profile that isn’t in yet waits for the next call too, but never a suggestion', async () => {
  const jobs = new Map(), spot = { title: 'The Marlow Hotel', map_id_encoded: 'ChIJ1', address, claimed: true };
  const ask = (bright) => online({ jobs, bright, serp: () => ({ place_results: {} }) }, async () => [await googleProfile(target), takeWorking()]);
  const one = await ask(() => ({ status: 502, text: 'no' }));
  assert.deepEqual([one.got[0].ok, one.got[1], one.asked.map((q) => q.to)], [false, true, ['bright']]);
  const two = await ask(() => ({ organic: [spot] }));
  assert.deepEqual([two.got[0].placeId, two.got[1], two.plain], ['ChIJ1', false, 0]);
  const typing = await online({ bright: () => ({ status: 502, text: 'no' }) }, async () => [await search({ engine: 'google_maps', q: 'mar', ll: '@1,2,12z' }), takeWorking()]);
  assert.deepEqual([typing.got[0].ok, typing.got[1]], [false, false]);
});

test('one grade’s prices: the first stay from SerpApi, the lists and the other stays from Bright Data', async () => {
  // SerpApi says who the hotel’s own seller is, and the other stays follow it, whatever the seller is called.
  const renamed = { ...page, prices: page.prices.map((p) => (p.title === 'Marlow Direct' ? { ...p, title: 'Harbor Stays' } : p)) };
  const first = { ...serpHotel, featured_prices: [{ ...serpHotel.featured_prices[0], source: 'Harbor Stays' }] };
  const { got, asked } = await online({ bright: (q) => (q.page.pathname === '/travel/search' ? { text: listHtml(five()) } : renamed), serp: (q) => (q.q?.startsWith('hotels') ? { properties: [] } : first) }, () => scanPrices(target, { today: new Date('2027-01-02T00:00:00Z') }));
  assert.equal(got.ok, true);
  assert.equal(got.hotel.hotelClass, 4);
  assert.deepEqual(got.nights.map((n) => [n.by, n.rates.find((r) => r.official)?.source]), [['serpapi', 'Harbor Stays'], ['brightdata', 'Harbor Stays'], ['brightdata', 'Harbor Stays']]);
  const serp = asked.filter((q) => q.to === 'serp').length;
  assert.equal(serp, 1);
  assert.deepEqual([got.searches, got.plainSearches], [asked.length, serp]);
  assert.equal(plainIn({ live: { prices: got } }, '2000-01-01'), serp);
});

test('a stay that isn’t in yet is the only thing the next call asks for, and SerpApi only after that', async () => {
  const jobs = new Map(), when = { today: new Date('2027-01-02T00:00:00Z') };
  const lists = (q) => (q.page.pathname === '/travel/search' ? { text: listHtml(five()) } : null);
  const stuck = (q) => lists(q) ?? { status: 502, text: 'no' };
  const ask = (bright, had) => online({ jobs, bright, serp: () => serpHotel }, async () => [await scanPrices(target, { ...when, had }), takeWorking()]);
  const { got: [one, working], asked } = await ask(stuck);
  assert.deepEqual([one.ok, one.done, working, one.nights.map((n) => n.ok), one.plainSearches, asked.filter((q) => q.to === 'serp').length], [true, false, true, [true, false, false], 1, 1]);
  // In now: nothing else is read again, and SerpApi isn’t asked.
  const two = await ask(() => page, one);
  assert.deepEqual([two.got[0].done, two.got[0].nights.map((n) => n.ok), two.got[0].area, two.got[0].hotel, two.got[0].plainSearches, two.asked.map((q) => q.to)], [true, [true, true, true], one.area, one.hotel, 1, ['bright', 'bright']]);
  // Still stuck: SerpApi answers, and that settles it.
  const again = new Map();
  const first = await online({ jobs: again, bright: stuck, serp: () => serpHotel }, () => scanPrices(target, when));
  const last = await online({ jobs: again, bright: stuck, serp: () => serpHotel }, () => scanPrices(target, { ...when, had: first.got }));
  assert.deepEqual([last.got.done, last.got.nights.map((n) => n.by), last.plain], [true, ['serpapi', 'serpapi', 'serpapi'], 2]);
  // Read in another currency, it can’t be added to.
  assert.ok((await online({ bright: stuck, serp: () => serpHotel }, () => scanPrices(target, { ...when, had: { ...one, currency: 'GBP' } }))).asked.length > 4);
  // Yesterday’s reading is for other nights, so it’s read from the start.
  const old = await online({ bright: (q) => lists(q) ?? page, serp: () => serpHotel }, () => scanPrices(target, { today: new Date('2027-01-20T00:00:00Z'), had: one }));
  assert.deepEqual([old.asked[0].to, old.got.nights[0].checkIn > one.nights[0].checkIn, old.got.nights.every((n) => n.ok)], ['serp', true, true]);
});

test('a seller Bright Data spells another way isn’t taken for a missing one', async () => {
  const first = { ...serpHotel, featured_prices: [{ ...serpHotel.featured_prices[0], source: 'themarlow.example' }] };
  const { got } = await online({ bright: () => page, serp: (q) => (q.q?.startsWith('hotels') ? { properties: [] } : first) }, () => scanPrices(target, { today: new Date('2027-01-02T00:00:00Z') }));
  assert.deepEqual(got.nights.map((n) => n.rates.find((r) => r.official)?.source), ['themarlow.example', 'Marlow Direct', 'Marlow Direct']);
});

test('without the first stay there is no hotel to grade', async () => {
  const { got } = await online({ bright: () => page, serp: () => ({ status: 429, body: { error: 'Your account has run out of searches.' } }) }, () => scanPrices({ ...target, token: 'T1' }));
  assert.deepEqual([got.ok, got.hotel], [false, null]);
  assert.match(got.errors[0], /run out/);
  // Nor when only the third stay came through.
  let n = 0;
  const third = await online({ bright: () => (n++ ? page : { body: {} }), serp: () => ({ status: 500, body: {} }) }, () => scanPrices({ ...target, token: 'T1' }));
  assert.equal(third.got.ok, false);
});

test('SerpApi steps in when Bright Data can’t read a page, but not for a profile', async () => {
  for (const bad of [{ status: 502, text: 'no' }, { text: '<html>' }, { body: {} }]) {
    const r = await online({ bright: () => bad, serp: () => serpHotel }, () => nightQuote({ ...target, token: 'T1' }, night, { ratesOnly: true }));
    assert.deepEqual([r.got.ok, r.asked.map((q) => q.to)], [true, ['bright', 'bright', 'serp']]);
  }
  const ig = await online({ bright: () => ({ status: 500, text: 'no' }) }, () => instagramProfile('marlow'));
  assert.deepEqual([ig.got.ok, ig.asked.map((q) => q.to), ig.spent], [false, ['bright'], 0]);
});

test('a scraper that takes longer than a call is started once, paid once, and read on the next', async () => {
  const jobs = new Map(), run = () => instagramProfile('marlow');
  const rows = { body: [{ account: 'marlow', followers: 1200 }] };
  const one = await online({ jobs, bright: () => ({ ...rows, job: 'running' }) }, async () => [await run(), takeWorking(), takeWorking()]);
  assert.deepEqual([one.got[0].error, one.got[1], one.got[2], one.asked.length, one.spent], ['working', true, false, 1, 0]);
  const two = await online({ jobs, bright: () => rows }, run);
  assert.deepEqual([two.got.followers, two.asked.length, two.spent], [1200, 0, 1]);
  const three = await online({ jobs, bright: () => rows }, run);
  assert.deepEqual([three.got.followers, three.asked.length, three.spent], [1200, 0, 0]);
  // With only one of the two profiles in, the reading says it isn't finished.
  const half = await online({ bright: (q) => (/facebook/.test(q.input?.url) ? { job: 'running' } : { status: 500, text: 'no' }) }, () => socialProfiles({ instagram: 'marlow', facebook: 'marlow' }));
  assert.deepEqual([half.got.ok, half.got.done], [false, false]);
  // One that failed isn't started again.
  const bad = new Map();
  for (const want of [1, 0]) assert.equal((await online({ jobs: bad, bright: () => ({ job: 'failed' }) }, run)).asked.length, want);
});

test('a refused key, zone or empty account doesn’t spend SerpApi’s searches', async () => {
  for (const [status, text] of [[401, 'Invalid credentials'], [400, 'zone not found'], [402, 'x'], [403, 'account suspended'], [200, '']]) {
    const r = await online({ bright: () => ({ status, text, ...(text ? {} : { headers: { 'x-brd-status-code': '402', 'x-brd-error': 'not enough balance' } }) }), serp: () => serpHotel }, async () => [await nightQuote({ ...target, token: 'T1' }, night, { ratesOnly: true }), takeDown(), takeDown()]);
    assert.deepEqual([r.got[0].ok, r.asked.map((q) => q.to), !!r.got[1], r.got[2]], [false, ['bright'], true, ''], text);
  }
});

test('who sells the room is told from the name, and a town in it proves nothing', () => {
  const hotel = (title) => ({ title, address: '1 Bay St, Savannah, GA 31401, United States' });
  for (const [seller, title, want] of [['Hilton.com', 'Hilton Savannah Desoto', true], ['Marriott', 'Courtyard by Marriott Savannah', true], ['Savannah Hotels', 'Hampton Inn Savannah', false], ['Hotels.com', 'Hotel Emma', false], ['Booking.com', 'Hotel Emma', false], ['Hotel Emma', 'Hotel Emma', true], ['Super.com', 'Super 8 by Wyndham Savannah', false], ['Trip.com', 'Road Trip Inn', false]]) assert.equal(sellsItself(seller, hotel(title)), want, seller);
});

test('the brand search is run from the town, and SerpApi settles whether the hotel’s own site is missing', async () => {
  const web = (first) => ({ organic: [first, 'booking.com', 'expedia.com', 'yelp.com', 'facebook.com', 'youtube.com'].filter(Boolean).map((d, i) => ({ rank: i + 1, title: d, link: `https://${d}/x`, description: 's' })),
    top_ads: [{ title: 'Expedia', link: 'https://www.expedia.com/x' }], knowledge: { name: 'The Marlow Hotel', rating: 4.7 }, people_also_ask: [{ question: 'Is it nice?' }], snack_pack: [{ name: 'The Marlow Hotel', rating: 4.7, reviews_cnt: 812 }] });
  const run = () => brandSearch({ ...target, site: 'https://themarlow.example/' });
  const { got, asked } = await online({ bright: () => web('themarlow.example') }, run);
  assert.deepEqual([got.brandRank, got.adsByOthers, got.hasKnowledgePanel, got.localPack.length, got.questions.length, got.by], [1, 1, true, 1, 1, 'brightdata']);
  assert.equal(asked[0].page.searchParams.get('uule'), uule('Portland,Maine,United States'));
  assert.equal(uule('New York, New York, United States'), 'w+CAIQICIfTmV3IFlvcmssTmV3IFlvcmssVW5pdGVkIFN0YXRlcw==');
  assert.deepEqual(asked.map((q) => q.to), ['bright']);
  const gram = { rank: 2, title: 'The Marlow Hotel (@marlow)', source: 'Instagram · marlow', link: 'https://www.google.com/goto?url=C', display_link: '14.3K+ followers' };
  assert.equal((await online({ bright: () => ({ organic: [...web('themarlow.example').organic, gram] }) }, run)).got.results.at(-1).link, 'https://www.instagram.com/marlow/');
  const poor = () => ({ ...web(), knowledge: undefined });
  const seen = await online({ bright: poor, serp: () => ({ organic_results: [{ position: 1, link: 'https://themarlow.example/' }] }) }, run);
  assert.deepEqual([seen.got.brandRank, seen.got.by, seen.asked.map((q) => q.to), seen.spent, seen.plain], [1, 'serpapi', ['bright', 'bright', 'serp'], 3, 1]);
  // The second page had it: nothing of SerpApi's is spent.
  let n = 0;
  const better = await online({ bright: () => (n++ ? web('themarlow.example') : poor()) }, run);
  assert.deepEqual([better.got.brandRank, better.asked.map((q) => q.to)], [1, ['bright', 'bright']]);
  // SerpApi can't say either: not known, and never held against the hotel.
  const bare = (await online({ bright: poor, serp: () => ({ status: 500, body: {} }) }, run)).got;
  assert.deepEqual([bare.found, bare.hasKnowledgePanel, bare.by], [null, null, 'brightdata']);
});

test('a Google profile is the place that was picked, and one not marked as claimed is checked with SerpApi', async () => {
  const spot = { title: 'The Marlow Hotel', map_id_encoded: 'ChIJ1', address, phone: '1', link: 'https://themarlow.example/', latitude: 43.65, longitude: -70.25, rating: 4.7, reviews_cnt: 812, claimed: true };
  for (const pid of ['ChIJ1', '']) {
    const { got } = await online({ bright: () => ({ organic: [{ ...spot, title: 'The Marlow Hotel Annex', map_id_encoded: 'ChIJ2' }, spot].slice(pid ? 0 : 1) }) }, () => googleProfile({ ...target, pid }));
    assert.deepEqual([got.found, got.placeId, got.unclaimed, got.website, got.lat], [true, 'ChIJ1', false, 'https://themarlow.example/', 43.65]);
  }
  // The picked place isn't among them: SerpApi opens it by its id.
  const { got, asked } = await online({ bright: () => ({ organic: [spot] }), serp: () => ({ place_results: { title: 'The Marlow Hotel', place_id: 'ChIJ9' } }) }, () => googleProfile({ ...target, pid: 'ChIJ9' }));
  assert.deepEqual([got.placeId, got.unclaimed, asked.at(-1).place_id], ['ChIJ9', false, 'ChIJ9']);
  const open = await online({ bright: () => ({ organic: [{ ...spot, claimed: false }] }), serp: () => ({ place_results: { title: 'The Marlow Hotel', place_id: 'ChIJ1', unclaimed_listing: true } }) }, () => googleProfile(target));
  assert.deepEqual([open.got.unclaimed, open.asked.map((q) => q.to)], [true, ['bright', 'serp']]);
});

test('reviews: about 20 credits a hotel, newest first, with replies, and SerpApi when there are too few', async () => {
  assert.deepEqual([reviewDays(100), reviewDays(812), reviewDays(5000), reviewDays(60000), reviewDays(null)], [180, 180, 30, 7, 100]);
  const ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
  const rows = [9, 2, 5, 30, 14].map((d) => ({ review_rating: 4, review: `r${d}<br>x`, review_date: ago(d), response_of_owner: d === 2 ? 'Thanks' : null }));
  const run = () => recentReviews({ token: 'T1', place: 'ChIJ1', total: 5000 });
  const { got, asked, spent } = await online({ bright: () => ({ body: rows }) }, run);
  assert.deepEqual([got.reviews.map((r) => r.days), got.replied, got.searches, spent, asked[0].most], [[2, 5, 9, 14, 30], 1, 5, 5, '20']);
  assert.equal(got.reviews[0].text, 'r2 x');
  // A hotel with few reviews goes straight to SerpApi.
  assert.deepEqual((await online({ serp: () => ({ reviews: [{ rating: 5, date: '3 days ago', snippet: 'x' }] }) }, () => recentReviews({ token: 'T1', place: 'ChIJ1', total: 90 }))).asked.map((q) => q.to), ['serp']);
  assert.deepEqual(asked[0].input, { url: 'https://www.google.com/maps/place/?q=place_id:ChIJ1', days_limit: 30 });
  const few = await online({ bright: () => ({ body: rows.slice(0, 2) }), serp: () => ({ reviews: [{ rating: 5, date: '3 days ago', snippet: 'x' }] }) }, run);
  assert.deepEqual([few.got.total, few.got.by, few.spent], [1, 'serpapi', 3]);
});

test('an AI answer and the social profiles', async () => {
  const ai = await online({ bright: () => ({ body: [{ answer_text_markdown: '- [The Marlow](https://x.example)', citations: [{ url: 'https://www.booking.com/a' }] }] }) }, () => aiAnswer({ ...target, hotelClass: 4 }));
  assert.deepEqual([ai.got.records[0].response_text, ai.got.records[0].sources, ai.asked[0].input.country], ['- The Marlow', ['booking.com'], 'US']);
  const ig = await online({ bright: () => ({ body: [{ account: 'marlow', full_name: 'Marlow', followers: 1200, is_verified: true, external_url: 'https://themarlow.example', posts: [{ datetime: '2026-12-20T12:00:00.000Z', content_type: 'Video' }] }] }) }, () => instagramProfile('marlow'));
  assert.deepEqual([ig.got.followers, ig.got.lastPost, ig.got.videos, ig.got.link], [1200, '2026-12-20', 1, 'https://themarlow.example']);
  const fb = await online({ bright: () => ({ body: [{ page_name: 'Marlow', followers: 870, primary_category: 'Hotel', contact_and_basic_info: { contact_info: { websites: ['https://themarlow.example/'] } } }] }) }, () => facebookProfile('marlow'));
  assert.deepEqual([fb.got.followers, fb.got.links, fb.got.category], [870, ['https://themarlow.example/'], 'Hotel']);
  assert.equal((await online({ bright: () => ({ body: [{ error: 'dead_page' }] }) }, () => facebookProfile('gone'))).got.ok, false);
});

test('credits left, and the mail when SerpApi’s share runs out', async () => {
  const free = (left, enabled = true, balance = 0) => (q) => (q.path === '/customer/balance' ? { balance } : { is_enabled: enabled, left_credits: left });
  const read = async (b) => (await online({ bright: b }, searchesLeft)).got;
  assert.deepEqual([await read(free(4997)), await read(free(0)), await read(free(0, true, 12)), await read(free(0, false)), await read(() => ({ status: 403, body: {} }))], [4997, 0, null, null, null]);
  const { asked } = await online({ env: { ...ON, LEADS_TO: 'team@site.example', RESEND_API_KEY: 'made-up' }, bright: free(4000), serp: () => ({ total_searches_left: 5 }) }, checkBudget);
  assert.equal(asked.filter((q) => q.to === 'api.resend.com').length, 1);
});

test('questions Bright Data can’t answer go to SerpApi', async () => {
  for (const engine of ['tripadvisor', 'constructor']) assert.deepEqual((await online({}, () => search({ engine }))).asked.map((q) => q.to), ['serp']);
});
