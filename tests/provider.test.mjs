// The switch between SerpApi and SearchApi. The same facts, in each provider's own form, have to give the same
// reading. The SearchApi answers here follow its documentation, with a made-up hotel; they aren't recorded calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hasKey, placeNamed, provider, search, searchesLeft, takeDry, takePlain, takeSearches } from '../scanner/serpapi.mjs';
import { translate } from '../scanner/searchapi.mjs';
import { nightQuote, scanPrices, townRanking } from '../scanner/prices.mjs';
import { recentReviews } from '../scanner/reviews.mjs';
import { googleProfile } from '../scanner/profile.mjs';
import { brandSearch } from '../scanner/search.mjs';
import { aiAnswer } from '../scanner/ai.mjs';
import { googleAds, metaAds } from '../scanner/ads.mjs';
import { tripadvisorPage } from '../scanner/tripadvisor.mjs';
import { facebookProfile, instagramProfile } from '../scanner/social.mjs';
import { storeName } from '../netlify/lib/blobs.mjs';
import { plainCost, plainIn, searchesUsd, unitCosts, worstSearchesUsd } from '../netlify/lib/meter.mjs';
import { checkBudget, plainLeft } from '../netlify/lib/budget.mjs';
import { COUNTRIES } from '../shared/locale.mjs';

const VARS = ['SERPAPI_KEY', 'SEARCHAPI_KEY', 'SEARCH_PROVIDER', 'COST_PER_SEARCH', 'COST_PER_PLAIN_SEARCH', 'LEADS_TO', 'RESEND_API_KEY'];
/** Runs with these settings and this answer to every call, then puts things back. Returns what `run` gave and what was asked. */
async function online(env, reply, run) {
  const had = { fetch: globalThis.fetch, env: Object.fromEntries(VARS.map((k) => [k, process.env[k]])) };
  for (const k of VARS) delete process.env[k];
  Object.assign(process.env, env);
  const asked = [];
  globalThis.fetch = async (u, init) => {
    const url = new URL(String(u));
    const q = { ...Object.fromEntries(url.searchParams), path: url.pathname, host: url.hostname, auth: init?.headers?.Authorization };
    asked.push(q);
    const { status = 200, body } = reply(q);
    return new Response(JSON.stringify(body), { status });
  };
  takeSearches();
  try { return { got: await run(), asked, spent: takeSearches() }; } finally {
    globalThis.fetch = had.fetch;
    for (const k of VARS) { if (had.env[k] == null) delete process.env[k]; else process.env[k] = had.env[k]; }
  }
}
const SERP = { SERPAPI_KEY: 'serp' };
const SEARCHAPI = { SERPAPI_KEY: 'serp', SEARCHAPI_KEY: 'sa', SEARCH_PROVIDER: 'searchapi' };
/** SearchApi with no SerpApi key beside it, so it answers the plain Google searches too. */
const ALONE = { SEARCHAPI_KEY: 'sa', SEARCH_PROVIDER: 'searchapi' };
/** The same reading through both providers, without the time it was taken. */
async function both(serp, sa, run) {
  const a = await online(SERP, (q) => ({ body: serp(q) }), run), b = await online(ALONE, (q) => ({ body: sa(q) }), run);
  const still = (x) => JSON.parse(JSON.stringify(x, (k, v) => (/^(checkedAt|fetchedAt|fetched_at|shape)$/.test(k) ? undefined : v)));
  assert.ok(b.asked.every((q) => q.host === 'www.searchapi.io' && q.auth === 'Bearer sa' && !q.api_key));
  assert.ok(a.asked.every((q) => q.host === 'serpapi.com'));
  return [still(a.got), still(b.got), b];
}

test('SerpApi answers until both the setting and the key say otherwise', async () => {
  const id = (env) => online(env, () => ({ body: {} }), async () => [provider().id, hasKey(), unitCosts().searches]);
  assert.deepEqual((await id(SERP)).got, ['serpapi', true, 0.015]);
  assert.deepEqual((await id({ ...SERP, SEARCHAPI_KEY: 'sa' })).got, ['serpapi', true, 0.015]);
  assert.deepEqual((await id({ ...SERP, SEARCH_PROVIDER: 'searchapi' })).got, ['serpapi', true, 0.015]);
  assert.deepEqual((await id(SEARCHAPI)).got, ['searchapi', true, 0.004]);
  assert.deepEqual((await id({ SEARCHAPI_KEY: 'sa', SEARCH_PROVIDER: ' SearchApi ' })).got, ['searchapi', true, 0.004]);
});

test('a preview on SearchApi doesn’t read SerpApi’s saved answers, and the live site’s stores keep their names', async () => {
  const was = process.env.CONTEXT;
  try {
    for (const [context, env, want] of [['production', SEARCHAPI, 'site'], ['deploy-preview', SERP, 'deploy-preview--site'], ['deploy-preview', SEARCHAPI, 'deploy-preview--searchapi--site']]) {
      process.env.CONTEXT = context;
      assert.equal((await online(env, () => ({ body: {} }), async () => storeName('site'))).got, want);
    }
  } finally { if (was == null) delete process.env.CONTEXT; else process.env.CONTEXT = was; }
});

const night = { kind: 'midweek', nights: 1, checkIn: '2027-01-26', checkOut: '2027-01-27' };
const target = { hotel: 'The Marlow Hotel', city: 'Portland', state: 'ME' };
const facts = { name: 'The Marlow Hotel', property_token: 'ChcIT1', address: '31 Halfmoon Row, Portland, ME 04101', phone: '(207) 555-0142', link: 'https://themarlow.example/', description: 'A small hotel.',
  gps_coordinates: { latitude: 43.65, longitude: -70.25 }, check_in_time: '3:00 PM', check_out_time: '11:00 AM', extracted_hotel_class: 4, reviews: 812, location_rating: 4.6, amenities: ['Wi-Fi'] };
const serpHotel = { ...facts, overall_rating: 4.7,
  images: [{ thumbnail: 'https://img.example/t', original_image: 'https://img.example/o' }], ratings: [{ stars: 5, count: 700 }, { stars: 4, count: 112 }],
  reviews_breakdown: [{ name: 'Service', total_mentioned: 40, positive: 38, negative: 1 }],
  other_reviews: [{ source: 'Tripadvisor', reviews: 300, source_rating: { score: 4.5, max_score: 5 } }, { source: 'Priceline', reviews: 90, source_rating: { score: 8.7, max_score: 10 } }],
  typical_price_range: { extracted_lowest: 210, extracted_highest: 1250 },
  featured_prices: [{ source: 'The Marlow Hotel', official: true, rate_per_night: { extracted_lowest: 260, extracted_before_taxes_fees: 230 }, total_rate: { extracted_lowest: 260, extracted_before_taxes_fees: 230 }, free_cancellation: true, free_cancellation_until_date: 'Jan 24', free_cancellation_until_time: '4:00 PM',
    rooms: [{ name: 'King', rate_per_night: { extracted_lowest: 260 }, total_rate: { extracted_lowest: 260 }, rates: [{ free_cancellation: true }] }] }],
  prices: [{ source: 'Booking.com', rate_per_night: { extracted_lowest: 251, extracted_before_taxes_fees: 222 }, total_rate: { extracted_lowest: 251, extracted_before_taxes_fees: 222 } }] };
const offer = (n, before) => ({ price: `$${n}`, extracted_price: n, ...(before ? { price_before_taxes: `$${before}`, extracted_price_before_taxes: before } : {}) });
const saHotel = { ...facts, type: 'hotel', rating: 4.7,
  images: [{ thumbnail: 'https://img.example/t', original: 'https://img.example/o' }], reviews_histogram: { 4: 112, 5: 700 },
  reviews_breakdown: [{ name: 'Service', total_mentions: 40, positive: 38, neutral: 1, negative: 1 }],
  review_results: { on_other_sites: [{ source: 'Tripadvisor', reviews: 300, rating: 4.5 }, { source: 'Priceline', reviews: 90, rating: 8.7 }] },
  price_insights: { lowest_price: '$251', typical_price_range: { low_price: '$210', high_price: '$1,250' } },
  featured_offers: [{ source: 'The Marlow Hotel', is_official: true, price_per_night: offer(260, 230), total_price: offer(260, 230), has_free_cancellation: true, free_cancellation_until: { date: 'Jan 24', time: '4:00 PM' },
    rooms: [{ name: 'King', price_per_night: offer(260), total_price: offer(260), has_free_cancellation: true }] }],
  all_offers: [{ source: 'Booking.com', price_per_night: offer(251, 222), total_price: offer(251, 222) }] };

test('a hotel’s rates by booking site read the same from both', async () => {
  const [a, b, { asked }] = await both(() => serpHotel, () => ({ property: saHotel }), () => nightQuote({ ...target, token: 'ChcIT1' }, night));
  assert.deepEqual(b, a);
  assert.deepEqual(b.rates.map((r) => [r.source, r.rate, r.beforeTax, r.official, r.freeCancelBy, r.sellerCancel]), [['Booking.com', 251, 222, false, '', null], ['The Marlow Hotel', 260, 230, true, 'Jan 24, 4:00 PM', true]]);
  assert.deepEqual([asked[0].engine, asked[0].property_token, asked[0].check_in_date, asked[0].currency, asked[0].hl], ['google_hotels_property', 'ChcIT1', '2027-01-26', 'USD', undefined]);
});

test('a hotel without a listing id is found in the list, then read, and both searches are counted', async () => {
  const other = { ...facts, name: 'The Marlow Hotel & Suites Airport', property_token: 'T2' };
  const { got, asked, spent } = await online(SEARCHAPI, (q) => ({ body: q.engine === 'google_hotels_property' ? { property: saHotel } : { properties: [other, saHotel, { ...facts, name: 'A flat', type: 'vacation_rental' }] } }), () => scanPrices(target, { today: new Date('2027-01-02T00:00:00Z') }));
  assert.equal(got.ok, true);
  assert.equal(got.hotel.token, 'ChcIT1');
  assert.deepEqual(asked.slice(0, 2).map((q) => [q.engine, q.property_token]), [['google_hotels', undefined], ['google_hotels_property', 'ChcIT1']]);
  assert.equal(got.searches, asked.length);
  assert.equal(spent, asked.length);
  assert.ok(!got.area.hotels.some((h) => h.name === 'A flat'));
});

test('a listing SearchApi can’t open is not found, never a hotel with no rates', async () => {
  const { got } = await online(SEARCHAPI, () => ({ body: { search_metadata: {} } }), () => nightQuote({ ...target, token: 'gone' }, night));
  assert.equal(got.ok, false);
  assert.match(got.error, /returned any results/);
});

test('the UK is searched as gb, in pounds', async () => {
  for (const c of Object.values(COUNTRIES)) assert.equal(translate({ engine: 'google', q: 'x', gl: c.gl, hl: 'en' }).ask.gl, c.code.toLowerCase());
  const { asked } = await online(SEARCHAPI, () => ({ body: { property: saHotel } }), () => nightQuote({ hotel: 'The Savoy', city: 'London', state: 'UK', token: 't' }, night));
  assert.deepEqual([asked[0].gl, asked[0].currency], ['GB', 'GBP']);
});

test('reviews, the newest first, with the hotel’s replies', async () => {
  const [a, b, { asked }] = await both(
    () => ({ reviews: [{ source: 'Google', rating: 4, best_rating: 5, date: '2 weeks ago', snippet: 'Good stay', response: { date: 'a week ago', snippet: 'Thanks' }, subratings: { rooms: 4 } }, { source: 'Google', rating: 2, best_rating: 5, date: 'a month ago', snippet: 'Clean Noisy' }], serpapi_pagination: { next_page_token: 'n' } }),
    () => ({ reviews: [{ source: 'Google', rating: 4, max_rating: 5, date: '2 weeks ago', text: 'Good stay', response: { date: 'a week ago', text: 'Thanks' }, rating_details: { rooms: 4 } }, { source: 'Google', rating: 2, max_rating: 5, date: 'a month ago', liked: 'Clean', disliked: 'Noisy' }], pagination: { next_page_token: 'n' } }),
    () => recentReviews({ token: 'ChcIT1', pages: 2 }));
  assert.deepEqual(b, a);
  assert.deepEqual([b.total, b.replied, b.more], [4, 2, true]);
  assert.deepEqual([asked[0].sort_by, asked[0].source_id, asked[0].source_number, asked[1].next_page_token], ['most_recent', '-1', undefined, 'n']);
});

test('the Google profile, picked or searched for, and whether anyone has claimed it', async () => {
  const base = { title: 'The Marlow Hotel', place_id: 'ChIJ1', address: facts.address, phone: facts.phone, website: facts.link, gps_coordinates: facts.gps_coordinates, rating: 4.7, reviews: 812, type: 'Hotel', images: [{ title: 'All', thumbnail: 't' }] };
  for (const pid of ['ChIJ1', '']) for (const unclaimed of [true, false]) {
    const serp = { ...base, ...(unclaimed ? { unclaimed_listing: true } : {}) }, sa = { ...base, ...(unclaimed ? { is_unclaimed_listing: true } : {}) };
    const [a, b, { asked }] = await both(() => (pid ? { place_results: serp } : { local_results: [serp] }), () => (pid ? { place_result: sa } : { local_results: [sa] }), () => googleProfile({ ...target, pid }));
    assert.deepEqual(b, a);
    assert.equal(b.unclaimed, unclaimed);
    assert.equal(asked[0].engine, pid ? 'google_maps_place' : 'google_maps');
    assert.equal(asked[0].type, undefined);
  }
});

test('the brand search, its ads, panel and map results', async () => {
  const page = { organic_results: [{ position: 1, title: 'The Marlow', link: 'https://themarlow.example/', snippet: 's' }, { position: 2, title: 'Booking', link: 'https://www.booking.com/x', snippet: 's' }],
    ads: [{ position: 1, block_position: 'top', title: 'Expedia', link: 'https://www.expedia.com/x', snippet: 's' }], related_questions: [{ question: 'Is it nice?' }], knowledge_graph: { title: 'The Marlow Hotel', type: 'Hotel', rating: 4.7, reviews: 812, phone: '1', address: 'a', website: 'w' } };
  const map = [{ title: 'The Marlow Hotel', rating: 4.7, reviews: 812 }];
  const [a, b, { asked }] = await both(() => ({ ...page, local_results: { places: map } }), () => ({ ...page, local_results: map }), () => brandSearch({ ...target, site: facts.link }));
  assert.deepEqual(b, a);
  assert.deepEqual([b.brandRank, b.adsByOthers, b.localPack.length], [1, 1, 1]);
  assert.deepEqual([asked[0].num, asked[0].google_domain], [undefined, undefined]);
  assert.match(asked[0].location, /Portland/);
});

test('plain Google searches stay with SerpApi, and SearchApi steps in when it can’t answer', async () => {
  const pageOf = (first) => ({ organic_results: [first, 'booking.com', 'expedia.com', 'yelp.com', 'facebook.com', 'youtube.com'].filter(Boolean).map((d, i) => ({ position: i + 1, title: d, link: `https://${d}/x` })) });
  const run = () => brandSearch({ ...target, site: facts.link });
  const a = await online(SEARCHAPI, () => ({ body: pageOf('themarlow.example') }), run);
  assert.deepEqual([a.asked.map((q) => q.host), a.got.brandRank, a.spent], [['serpapi.com'], 1, 1]);
  // SerpApi's word that the site is missing counts.
  assert.equal((await online(SEARCHAPI, () => ({ body: pageOf() }), run)).got.found, false);
  const dry = (first) => (q) => (q.host === 'serpapi.com' ? { status: 429, body: { error: 'Your account has run out of searches.' } } : { body: pageOf(first) });
  const b = await online(SEARCHAPI, dry(), run);
  assert.deepEqual([b.asked.map((q) => q.host), b.got.ok, b.got.found, b.got.brandRank, b.spent], [['serpapi.com', 'www.searchapi.io'], true, null, null, 1]);
  assert.deepEqual([(await online(SEARCHAPI, dry('themarlow.example'), run)).got.found], [true]);
  // Everything else goes to SearchApi alone.
  assert.deepEqual((await online(SEARCHAPI, () => ({ body: { markdown: 'x' } }), () => aiAnswer({ ...target, hotelClass: 4 }))).asked.map((q) => q.host), ['www.searchapi.io']);
});

test('an AI answer keeps its hotel names and sources', async () => {
  const run = () => aiAnswer({ ...target, hotelClass: 4 });
  const [a, b] = await both(() => ({ reconstructed_markdown: '## Best\n- [The Marlow](https://x.example)', references: [{ link: 'https://www.booking.com/a', source: 'Booking' }] }), () => ({ markdown: '## Best\n- [The Marlow](https://x.example)', reference_links: [{ link: 'https://www.booking.com/a', source: 'Booking' }] }), run);
  assert.deepEqual(b, a);
  const { got } = await online(SEARCHAPI, () => ({ body: { text_blocks: [{ type: 'paragraph', answer: 'Try these.' }, { type: 'unordered_list', items: [{ type: 'paragraph', answer: 'The Marlow Hotel' }] }] } }), run);
  assert.equal(got.records[0].response_text, 'Try these.\nThe Marlow Hotel');
});

test('ads in both libraries', async () => {
  const now = Math.floor(Date.now() / 1000) - 86400, at = new Date(now * 1000).toISOString();
  const [a, b, { asked }] = await both(() => ({ search_information: { total_results: 9 }, ad_creatives: [{ advertiser: 'Marlow LLC', format: 'text', last_shown: now }] }), () => ({ search_information: { total_results: 9 }, ad_creatives: [{ advertiser: { id: 'AR1', name: 'Marlow LLC' }, format: 'text', last_shown_datetime: at }] }), () => googleAds({ site: facts.link }));
  assert.deepEqual(b, a);
  assert.deepEqual([b.total, b.recent, asked[0].domain, asked[0].text], [9, 1, 'themarlow.example', undefined]);
  const [c, d] = await both(() => ({ ads: [{ page_name: 'The Marlow Hotel', page_id: '7', start_date: '2026-12-15', publisher_platforms: ['facebook'] }] }), () => ({ ads: [{ page_name: 'The Marlow Hotel', page_id: '7', start_date: '2026-12-15T08:00:00Z', publisher_platform: ['FACEBOOK'] }] }), () => metaAds(target));
  assert.deepEqual(d, c);
});

test('no ads is an answer from both', async () => {
  const { got, spent } = await online(SEARCHAPI, () => ({ body: { error: 'Google didn\'t return any results.' } }), () => googleAds({ site: facts.link }));
  assert.deepEqual([got.ok, got.total, spent], [true, 0, 1]);
});

test('the Tripadvisor page, with its address in one line', async () => {
  const [a, b, { asked }] = await both(
    (q) => (q.engine === 'tripadvisor' ? { places: [{ place_id: 5, title: 'The Marlow Hotel', location: 'Portland, Maine', place_type: 'ACCOMMODATION', link: 'l' }] } : { place_result: { name: 'The Marlow Hotel', address: '31 Halfmoon Row, Portland, ME 04101', phone: '1', link: 'l' } }),
    (q) => (q.engine === 'tripadvisor' ? { place_results: [{ place_id: 5, title: 'The Marlow Hotel', location: 'Portland, Maine', type: 'hotel', link: 'l' }] } : { place: { title: 'The Marlow Hotel', address: { street: '31 Halfmoon Row', locality: 'Portland', region: 'ME', postal_code: '04101', country_code: 'US' }, phone: '1', link: 'l' } }),
    () => tripadvisorPage({ ...target, address: facts.address }));
  assert.deepEqual(b, a);
  assert.equal(b.found, true);
  assert.deepEqual([asked[0].category, asked[0].ssrc], ['hotels', undefined]);
});

test('social profiles, and posts without dates stay undated', async () => {
  const at = Math.floor(Date.parse('2026-12-20T12:00:00Z') / 1000);
  const [a, b, { asked }] = await both(
    () => ({ profile_results: { username: 'marlow', full_name: 'Marlow', followers: 1200, is_verified: false, is_private: false, external_url: 'https://themarlow.example', bio_links: [{ url: 'https://a.example' }], posts: [{ taken_at: at, is_video: true }] } }),
    () => ({ profile: { username: 'marlow', name: 'Marlow', followers: 1200, is_verified: false, is_private: false, external_link: 'https://themarlow.example', bio_links: [{ title: 'a', url: 'https://a.example' }] }, posts: [{ type: 'reel', iso_date: '2026-12-20T12:00:00Z' }] }), () => instagramProfile('marlow'));
  assert.deepEqual(b, a);
  assert.equal(b.lastPost, '2026-12-20');
  assert.deepEqual([asked[0].username, asked[0].profile_id], ['marlow', undefined]);
  const undated = await online(SEARCHAPI, () => ({ body: { profile: { username: 'marlow' }, posts: [{ type: 'image' }] } }), () => instagramProfile('marlow'));
  assert.deepEqual([undated.got.postsSeen, undated.got.postsRead, undated.got.lastPost], [1, 0, null]);
  // The code in a post's address holds the time it was made. This pair is from SearchApi's own documentation.
  const coded = await online(SEARCHAPI, () => ({ body: { profile: { username: 'marlow' }, posts: [{ type: 'reel', id: 'DgnVN8gvDk7' }, { type: 'image', id: 'not a code' }] } }), () => instagramProfile('marlow'));
  assert.deepEqual([coded.got.postsSeen, coded.got.postsRead, coded.got.lastPost, coded.got.videos], [2, 1, '2026-12-06', 1]);
  const fb = await online(SEARCHAPI, () => ({ body: { page: { name: 'Marlow', link: 'https://facebook.com/marlow', is_verified: true, followers: { text: '3.4K followers', count: 3412 } }, about: { category: 'Hotel', website: 'themarlow.example' } } }), () => facebookProfile('marlow'));
  assert.deepEqual([fb.got.followers, fb.got.links, fb.got.verified, fb.asked[0].engine], [3412, ['https://themarlow.example'], true, 'facebook_business_page']);
});

test('failures aren’t counted, and read as they do from SerpApi', async () => {
  const fail = (status, error, params = { engine: 'google', q: 'x' }) => online(SEARCHAPI, () => ({ status, body: { error } }), () => search(params));
  const cases = [[503, 'No results were retrieved within 90 seconds.', 'timeout'], [401, 'Invalid API key.', 'Invalid API key.']];
  for (const [status, message, want] of cases) { const { got, spent } = await fail(status, message); assert.deepEqual([got.ok, got.error, spent], [false, want, 0]); }
  assert.match((await fail(400, 'Location not found: Nowhere')).got.error, /unsupported.*location/i);
  assert.match((await online(SEARCHAPI, () => ({ body: {} }), () => search({ engine: 'constructor' }))).got.error, /^no-engine/);
});

test('a refusal for asking too fast isn’t the plan running out', async () => {
  for (const [remaining, want] of [[0, /run out of searches/], [900, /^rate-limited$/]]) {
    const { got, spent } = await online(SEARCHAPI, (q) => (q.path.endsWith('/me') ? { body: { account: { remaining_searches: remaining } } } : { status: 429, body: { error: 'Rate Limit Exceeded.' } }), () => search({ engine: 'google', q: 'x' }));
    assert.match(got.error, want);
    assert.equal(spent, 0);
  }
});

test('hotels from outside the area asked for are never its neighbours', async () => {
  const far = () => ({ body: { search_information: { is_location_fallback: true }, properties: [saHotel] } });
  assert.equal((await online(SEARCHAPI, far, () => townRanking(target, night))).got.ok, false);
  assert.equal((await online(SEARCHAPI, far, () => search({ engine: 'google_hotels', q: 'The Marlow Hotel, Portland, ME' }))).got.data.properties.length, 1);
});

test('a hotel listed under a slightly different name is still found', async () => {
  const { got } = await online(SEARCHAPI, (q) => ({ body: q.property_token ? { property: saHotel } : { properties: [{ ...saHotel, name: 'Marlow Hotel and Suites' }] } }), () => nightQuote({ ...target, hotel: 'Marlow Hotel & Suites' }, night));
  assert.equal(got.ok, true);
});

test('searches left and town names come from the provider in use', async () => {
  const left = await online(SEARCHAPI, () => ({ body: { account: { remaining_searches: 5200 } } }), searchesLeft);
  assert.deepEqual([left.got, left.asked[0].path], [5200, '/api/v1/me']);
  const town = await online(SEARCHAPI, () => ({ body: [{ name: 'Wells', country_code: 'GB', target_type: 'City', canonical_name: 'Wells,England,United Kingdom' }] }), () => placeNamed('Wells', COUNTRIES.GB));
  assert.deepEqual([town.got, town.asked[0].path], ['Wells,England,United Kingdom', '/api/v1/locations']);
});

test('SerpApi beside SearchApi has its own balance, price and alerts', async () => {
  const balance = (n) => (q) => ({ body: q.host === 'serpapi.com' ? { total_searches_left: n } : { account: { remaining_searches: 9000 } } });
  const read = await online(SEARCHAPI, balance(212), async () => [await searchesLeft(), await plainLeft()]);
  assert.deepEqual(read.got, [9000, { name: 'SerpAPI', low: 60, does: 'the plain Google searches', perScan: 4, kept: 0, left: 212 }]);
  assert.deepEqual((await online(SERP, balance(212), async () => [await searchesLeft(), await plainLeft(), plainCost()])).got, [212, null, null]);
  assert.equal((await online(ALONE, balance(212), plainLeft)).got, null);

  // 29 searches, 4 of them SerpApi's: 25 at $0.004 and 4 at $0.015.
  const usd = (env) => online(env, () => ({ body: {} }), async () => [searchesUsd(29, 4), worstSearchesUsd(29)].map((x) => Math.round(x * 1000) / 1000));
  assert.deepEqual((await usd(SEARCHAPI)).got, [0.16, 0.16]);
  assert.deepEqual((await usd({ ...SEARCHAPI, COST_PER_PLAIN_SEARCH: '0' })).got, [0.1, 0.116]);
  assert.deepEqual((await usd(SERP)).got, [0.435, 0.435]);

  // What a scan and the meter count as SerpApi's.
  takePlain();
  const since = new Date(Date.now() - 1000).toISOString();
  const one = await online(SEARCHAPI, () => ({ body: { organic_results: [] } }), async () => [await brandSearch({ ...target, site: facts.link }), takePlain()]);
  assert.deepEqual([one.got[0].by, plainIn({ live: { search: one.got[0] } }, since), one.got[1]], ['serpapi', 1, 1]);
  const alone = await online(SERP, () => ({ body: { organic_results: [] } }), async () => [await brandSearch({ ...target, site: facts.link }), takePlain()]);
  assert.deepEqual([Object.hasOwn(alone.got[0], 'by'), alone.got[1]], [false, 0]);

  // Running low is mailed by the daily check, and running out is seen the moment it happens.
  const mail = { LEADS_TO: 'team@site.example', RESEND_API_KEY: 'made-up' };
  const sent = async (n) => (await online({ ...SEARCHAPI, ...mail }, balance(n), checkBudget)).asked.filter((q) => q.host === 'api.resend.com').length;
  assert.deepEqual([await sent(212), await sent(59), await sent(2)], [0, 1, 1]);
  takeDry();
  const out = await online(SEARCHAPI, (q) => (q.host === 'serpapi.com' ? { status: 429, body: { error: 'Your account has run out of searches.' } } : { body: { organic_results: [] } }), async () => { await brandSearch({ ...target, site: facts.link }); return [takeDry(), takeDry(), takePlain()]; });
  assert.deepEqual(out.got, [true, false, 0]);
});
