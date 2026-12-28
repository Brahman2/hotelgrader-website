// SearchApi.io, the other search-data provider (scanner/serpapi.mjs picks which one answers).
//
// The collectors ask in SerpApi's words and read SerpApi's answers. This file turns each question into SearchApi's
// and its answer back, so no collector knows who answered. Written from SearchApi's documentation and OpenAPI files
// (December 2026). A field they don't document is left out here, and the collector then reads it as not seen.

const BASE = 'https://www.searchapi.io/api/v1';
const NO_RESULTS = 'Google hasn\'t returned any results for this query.';

const list = (x) => (Array.isArray(x) ? x : []);
const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
/** Without the keys that have no value, so a missing field stays missing. */
const put = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));
/** "$1,250" → 1250. */
const amount = (s) => { const n = parseFloat(String(s ?? '').replace(/[^\d.]/g, '')); return n > 0 ? n : undefined; };
const seconds = (iso) => { const t = Date.parse(iso ?? ''); return Number.isNaN(t) ? undefined : Math.floor(t / 1000); };
/**
 * When an Instagram post was made. SearchApi gives no date, but the code in a post's address is Instagram's own id in
 * base 64, and the top bits of that id are the milliseconds since Instagram's epoch (24 August 2011).
 */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const postedAt = (code) => {
  if (!/^[\w-]{9,12}$/.test(code ?? '')) return undefined;
  const id = [...code].reduce((n, c) => n * 64n + BigInt(ALPHABET.indexOf(c)), 0n);
  const t = Number((id >> 23n) + 1314220021721n);
  return t <= Date.now() + 864e5 ? Math.floor(t / 1000) : undefined;
};
const count = (x) => (x && typeof x === 'object' ? x.count ?? x.text : x);

// ---------- hotels ----------

const price = (p) => (p ? put({ lowest: p.price, extracted_lowest: p.extracted_price, extracted_before_taxes_fees: p.extracted_price_before_taxes }) : undefined);
const prices = (x) => ({ rate_per_night: price(x.price_per_night), total_rate: price(x.total_price) });
const cancel = (x) => ({ free_cancellation: x.has_free_cancellation, free_cancellation_until_date: x.free_cancellation_until?.date, free_cancellation_until_time: x.free_cancellation_until?.time });

const offer = (o) => put({
  source: o.source, link: o.link ?? o.tracking_link, official: o.is_official === true, ...prices(o), ...cancel(o),
  // SearchApi gives a room its own terms, where SerpApi only gives them to the rates inside it.
  rooms: Array.isArray(o.rooms) ? o.rooms.map((r) => put({ name: r.name, ...prices(r), rates: [...(typeof r.has_free_cancellation === 'boolean' ? [r] : []), ...list(r.rates)].map((x) => put(cancel(x))) })) : undefined,
});

/** The top of the scale another site rates on. SearchApi leaves it out. Tripadvisor's is 5; a score above 5 is out of 10; otherwise it isn't known. */
const outOf = (o) => (/tripadvisor/i.test(o.source ?? '') ? 5 : o.rating > 5 ? 10 : undefined);

/** One hotel, from a list or on its own. */
const property = (p) => put({
  type: p.type === 'vacation_rental' ? 'vacation rental' : p.type,
  name: p.name, property_token: p.property_token, link: p.link, address: p.address, phone: p.phone, description: p.description,
  gps_coordinates: p.gps_coordinates, check_in_time: p.check_in_time, check_out_time: p.check_out_time, ...prices(p),
  hotel_class: p.hotel_class, extracted_hotel_class: p.extracted_hotel_class,
  overall_rating: p.rating, reviews: p.reviews, location_rating: p.location_rating, eco_certified: p.eco_certified, amenities: p.amenities,
  images: Array.isArray(p.images) ? p.images.map((i) => put({ thumbnail: i?.thumbnail, original_image: i?.original })) : undefined,
  ratings: p.reviews_histogram ? Object.entries(p.reviews_histogram).map(([stars, n]) => ({ stars: Number(stars), count: n })).sort((a, b) => b.stars - a.stars) : undefined,
  reviews_breakdown: Array.isArray(p.reviews_breakdown) ? p.reviews_breakdown.map((t) => ({ ...t, total_mentioned: t.total_mentions })) : undefined,
  other_reviews: Array.isArray(p.review_results?.on_other_sites) ? p.review_results.on_other_sites.map((o) => put({ source: o.source, reviews: o.reviews, source_rating: put({ score: o.rating, max_score: outOf(o) }) })) : undefined,
  typical_price_range: p.price_insights?.typical_price_range ? put({ extracted_lowest: amount(p.price_insights.typical_price_range.low_price), extracted_highest: amount(p.price_insights.typical_price_range.high_price) }) : undefined,
  featured_prices: Array.isArray(p.featured_offers) ? p.featured_offers.map(offer) : undefined,
  prices: Array.isArray(p.all_offers) ? p.all_offers.map(offer) : undefined,
});

// ---------- the other engines ----------

const review = (r) => put({
  source: r.source, rating: r.rating, best_rating: r.max_rating, date: r.date,
  snippet: r.translated_text ?? r.text ?? ([r.liked, r.disliked].filter(Boolean).join(' ') || undefined),
  response: r.response ? { date: r.response.date, snippet: r.response.text } : undefined,
  subratings: r.rating_details,
});
const place = (p) => ({ ...p, unclaimed_listing: p.is_unclaimed_listing });
const block = (b) => ({ ...b, snippet: b?.snippet ?? b?.answer, ...(Array.isArray(b?.items) ? { items: b.items.map(block) } : {}) });
/** Tripadvisor's address in parts, as the one line the collectors compare. */
const oneLine = (a) => (typeof a === 'string' ? a : [a?.street, a?.locality, [a?.region, a?.postal_code].filter(Boolean).join(' ')].filter(Boolean).join(', '));

/** Each engine we use: the question in SearchApi's words, and its answer in SerpApi's. `null` as an answer means nothing was found. */
const ENGINES = {
  google_hotels: (q) => (q.property_token
    ? { ask: { ...q, engine: 'google_hotels_property' }, read: (d) => (d.property?.name ? property(d.property) : null) }
    // With nothing in the area asked for, the list holds hotels from the wider country. For a hotel's neighbours or a
    // town's hotels that is no answer; for one hotel's name it still is, since the name gets checked.
    : { ask: q, read: (d) => (d.search_information?.is_location_fallback === true && /^hotels (in|near) /i.test(q.q ?? '') ? null : { properties: list(d.properties).map(property) }) }),
  google_hotels_reviews: ({ sort_by, source_number, ...q }) => ({
    ask: { ...q, sort_by: { 1: 'most_helpful', 2: 'most_recent', 3: 'highest_rating', 4: 'lowest_rating' }[sort_by], source_id: source_number },
    read: (d) => ({ reviews: list(d.reviews).map(review), serpapi_pagination: { next_page_token: d.pagination?.next_page_token } }),
  }),
  google_maps: ({ type: _t, ...q }) => (q.place_id
    ? { ask: { ...q, engine: 'google_maps_place' }, read: (d) => (d.place_result ? { place_results: place(d.place_result) } : null) }
    : { ask: q, read: (d) => ({ local_results: list(d.local_results).map(place) }) }),
  // Google's domain and page size are fixed by SearchApi now: ten results, from the country in `gl`.
  google: ({ google_domain: _d, num: _n, ...q }) => ({
    ask: q,
    read: (d) => ({ ...d, local_results: Array.isArray(d.local_results) ? { places: d.local_results } : d.local_results }),
  }),
  // Positions only, with no panel or ads. Used for a second look when a hotel's own site is missing from the first.
  google_rank_tracking: ({ google_domain: _d, ...q }) => ({ ask: q, read: (d) => ({ organic_results: list(d.organic_results) }) }),
  google_ai_mode: (q) => ({
    ask: q,
    read: (d) => put({ reconstructed_markdown: d.markdown, text_blocks: list(d.text_blocks).map(block), references: list(d.reference_links) }),
  }),
  google_ads_transparency_center: ({ text, ...q }) => ({
    ask: { ...q, domain: text },
    read: (d) => ({ search_information: d.search_information, ad_creatives: list(d.ad_creatives).map((a) => put({ advertiser: a.advertiser?.name, format: a.format, first_shown: seconds(a.first_shown_datetime), last_shown: seconds(a.last_shown_datetime) })) }),
  }),
  meta_ad_library: (q) => ({
    ask: q,
    read: (d) => ({ ads: list(d.ads).map((a) => put({ page_name: a.page_name ?? a.snapshot?.page_name, page_id: a.page_id ?? a.snapshot?.page_id, start_date: a.start_date ? String(a.start_date).slice(0, 10) : undefined, publisher_platforms: list(a.publisher_platform).map((p) => String(p).toLowerCase()) })) }),
  }),
  tripadvisor: ({ ssrc, ...q }) => ({
    ask: { ...q, category: ssrc === 'h' ? 'hotels' : undefined },
    read: (d) => ({ places: list(d.place_results).map((p) => put({ place_id: p.place_id, title: p.title, link: p.link, location: p.location, place_type: p.type })) }),
  }),
  tripadvisor_place: (q) => ({
    ask: q,
    read: (d) => (d.place ? { place_result: put({ name: d.place.title, link: d.place.link, phone: d.place.phone, address: oneLine(d.place.address) }) } : null),
  }),
  instagram_profile: ({ profile_id, ...q }) => ({
    ask: { ...q, username: profile_id },
    read: (d) => {
      const p = obj(d.profile);
      return p.username ? { profile_results: put({
        username: p.username, full_name: p.name, followers: p.followers, is_verified: p.is_verified, is_private: p.is_private, external_url: p.external_link, bio_links: p.bio_links,
        posts: Array.isArray(d.posts) ? d.posts.map((x) => put({ taken_at: seconds(x.iso_date) ?? postedAt(x.id), is_video: x.type === 'video' || x.type === 'reel' })) : undefined,
      }) } : null;
    },
  }),
  facebook_profile: ({ profile_id, ...q }) => ({
    ask: { ...q, engine: 'facebook_business_page', [/^\d+$/.test(profile_id) ? 'page_id' : 'username']: profile_id },
    read: (d) => (d.page?.name ? { profile_results: put({
      name: d.page.name, url: d.page.link, followers: count(d.page.followers), verified: d.page.is_verified, category: d.about?.category,
      links: d.about?.website ? [{ link: /^https?:/i.test(d.about.website) ? d.about.website : `https://${d.about.website}` }] : [],
    }) } : null),
  }),
};

/** The question in SearchApi's words, and how to read its answer. Null for an engine we don't know. */
export function translate(params) {
  const { hl, gl, ...rest } = params;
  const e = Object.hasOwn(ENGINES, rest.engine) ? ENGINES[rest.engine](rest) : null;
  if (!e) return null;
  // English is the default everywhere, and engines spell it differently ("en", "en-US"), so it isn't sent.
  // The UK is "gb" in every list; only some accept "uk" as well. The hotel engines list their countries in capitals.
  const country = gl === 'uk' ? 'gb' : gl;
  const ask = put({ ...e.ask, hl: hl === 'en' ? undefined : hl, gl: /^google_hotels/.test(e.ask.engine) ? country?.toUpperCase() : country });
  return { ask, read: e.read };
}

/** SearchApi's errors in the words the collectors look for. */
function errorOf(status, message) {
  const m = String(message ?? '');
  // SearchApi gave up after 90 seconds. Asking again later can work, as with a timeout of our own.
  if (status === 503) return 'timeout';
  if (status === 400 && /location/i.test(m)) return `Unsupported location: ${m}`.slice(0, 200);
  if ((status === 200 || status === 404) && /(n.t|not|no) (return(ed)?|found?|have)? ?(any )?(results|ads)/i.test(m)) return NO_RESULTS;
  return (m || `http-${status}`).slice(0, 200);
}

/** Engines that take longer here than at SerpApi, and how long each gets, in milliseconds. */
const PATIENCE = { google_ai_mode: 20000, tripadvisor: 12000, tripadvisor_place: 12000 };

const auth = (key) => ({ Authorization: `Bearer ${key}` });

/** One search. Returns { ok, data, error, billed }. Throws only what fetch throws. */
export async function ask(params, { key, timeout }) {
  const t = translate(params);
  if (!t) return { ok: false, error: `no-engine-${params.engine}`.slice(0, 80), data: null, billed: false };
  const res = await fetch(`${BASE}/search?${new URLSearchParams(t.ask)}`, { headers: auth(key), signal: AbortSignal.timeout(Math.max(timeout, PATIENCE[params.engine] ?? 0)) });
  const d = await res.json().catch(() => null);
  // 429 is either the hour's limit, which passes, or the month's, which doesn't. The account says which, for free.
  if (res.status === 429) {
    const out = (await left(key).catch(() => null)) === 0;
    return { ok: false, error: out ? 'Your account has run out of searches.' : 'rate-limited', data: null, billed: false };
  }
  if (!res.ok || !d) return { ok: false, error: errorOf(res.status, d?.error), data: null, billed: false };
  // An answer with nothing in it is still an answer, and counts against the plan.
  if (d.error) { const error = errorOf(200, d.error); return { ok: false, error, data: null, billed: error === NO_RESULTS }; }
  const data = t.read(d);
  return data ? { ok: true, error: '', data, billed: true } : { ok: false, error: NO_RESULTS, data: null, billed: true };
}

/** Searches left this month, or null. Free. */
export async function left(key) {
  const res = await fetch(`${BASE}/me`, { headers: auth(key), signal: AbortSignal.timeout(4000) });
  const n = res.ok ? (await res.json())?.account?.remaining_searches : null;
  return typeof n === 'number' ? n : null;
}

/** Google's places matching a name, in the same form as SerpApi's list. Free, but needs the key. */
export async function locations(q, { key, timeout }) {
  const res = await fetch(`${BASE}/locations?${new URLSearchParams({ q, limit: '10' })}`, { headers: auth(key), signal: AbortSignal.timeout(timeout) });
  return res.ok ? res.json() : null;
}
