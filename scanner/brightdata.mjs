// Bright Data, the free pairing with SerpApi (scanner/serpapi.mjs picks which one answers what).
//
// Its free plan is 5,000 credits a month: one a Google page, one a profile or review. Like scanner/searchapi.mjs, this
// turns a question asked in SerpApi's words into Bright Data's, and the answer back. It can't list the hotels in an
// area, and its hotel page has rates but no star class, amenities or photos, so SerpApi keeps those.
//
// Written from Bright Data's documentation (December 2026), not from recorded answers. docs/search-provider.md lists
// what to check on real hotels.

const API = 'https://api.brightdata.com';
const NO_RESULTS = 'Google hasn\'t returned any results for this query.';
/** How long each kind of question gets, in milliseconds: a Google page, and a scraper, which opens the page itself. */
const PAGE_MS = 15000, SCRAPE_MS = 22000;
const DAY = 864e5;

const list = (x) => (Array.isArray(x) ? x : []);
const put = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));
const num = (x) => { const n = typeof x === 'number' ? x : parseFloat(String(x ?? '').replace(/[^\d.]/g, '')); return Number.isFinite(n) ? n : undefined; };
const words = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const seconds = (iso) => { const t = Date.parse(iso ?? ''); return Number.isNaN(t) ? undefined : Math.floor(t / 1000); };

/** Google's own code for searching from a place, given its full name: "Portland,Maine,United States". */
export function uule(name) {
  const place = String(name).replace(/\s*,\s*/g, ',');
  const bytes = Buffer.from(place, 'utf8');
  return `w+CAIQICI${'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[bytes.length % 64]}${bytes.toString('base64')}`;
}

const googlePage = (path, { gl, hl }, more = {}) => `https://www.google.com${path}?${new URLSearchParams(put({ gl, hl, ...more, brd_json: '1' }))}`;

/** Google sends a booking link through its own address. The seller's is inside it. */
function realLink(link) {
  try {
    const u = new URL(link);
    if (!/(^|\.)google\.[a-z.]+$/.test(u.hostname)) return u.href;
    const inner = u.searchParams.get('pcurl') ?? u.searchParams.get('adurl');
    return inner ? new URL(inner).href : undefined;
  } catch { return undefined; }
}

const PLAIN_WORDS = new Set(['the', 'hotel', 'hotels', 'resort', 'resorts', 'inn', 'suites', 'spa', 'and', 'by', 'at', 'of', 'com', 'www', 'official', 'site', 'website', 'direct']);
/**
 * Whether a seller is the hotel itself. Bright Data doesn't say, so it's read from the names: every telling word of the
 * seller's is in the hotel's. The town isn't a telling word, or "Savannah Hotels" would be any hotel in Savannah.
 */
export function sellsItself(seller, { title, address }) {
  if (words(seller).join(' ') === words(title).join(' ')) return true;
  const town = new Set(words(String(address ?? '').split(',').slice(1).join(' ')));
  const own = words(seller).filter((w) => !PLAIN_WORDS.has(w) && !town.has(w));
  const name = new Set(words(title));
  return own.length > 0 && own.every((w) => name.has(w));
}

// Read as the price of a night, as Google shows it. The stay's total isn't given, so it's left out.
const nightly = (p) => {
  const all = num(p.price_with_tax) ?? num(p.price), before = num(p.price);
  return all > 0 ? put({ extracted_lowest: all, extracted_before_taxes_fees: before < all ? before : undefined }) : undefined;
};
const cancel = (list_) => {
  const said = [list_].flat().map(String).join(' ').match(/free cancellation(?: until ([A-Z][a-z]{2} \d{1,2}))?/i);
  return said ? put({ free_cancellation: true, free_cancellation_until_date: said[1] }) : {};
};

function hotelPage(d, q) {
  const o = d.overview;
  if (!o?.title) return null;
  const prices = list(d.prices).filter((p) => p?.title).map((p) => {
    const rooms = list(p.rooms).filter((r) => r?.title);
    // The rate shown is its cheapest room's, so that room's terms are the rate's.
    const shown = rooms.find((r) => num(r.price) === num(p.price));
    return put({
      source: p.title, link: realLink(p.link), official: sellsItself(p.title, o), rate_per_night: nightly(p), ...cancel(shown?.extensions ?? p.extensions ?? ''),
      rooms: rooms.map((r) => put({ name: r.title, rate_per_night: nightly(r), rates: [cancel(r.extensions ?? '')] })),
    });
  });
  return put({
    name: o.title, property_token: q.property_token, address: o.address, phone: o.phone, link: prices.find((p) => p.official)?.link,
    gps_coordinates: o.coordinates, overall_rating: num(d.reviews?.rating), reviews: num(d.reviews?.reviews_cnt), prices,
  });
}

const webRow = (x, i) => put({ position: x.rank ?? i + 1, title: x.title, link: x.link, displayed_link: x.display_link, snippet: x.description });
function webPage(d) {
  if (!Array.isArray(d.organic)) return null;
  const k = d.knowledge;
  return put({
    organic_results: d.organic.map(webRow),
    ads: [...list(d.top_ads), ...list(d.bottom_ads)].map(webRow),
    knowledge_graph: k?.name || k?.title ? put({ title: k.name ?? k.title, type: k.type ?? k.subtitle, rating: num(k.rating), reviews: num(k.reviews_cnt), phone: k.phone, address: k.address, website: k.site ?? k.website }) : undefined,
    related_questions: list(d.people_also_ask).map((x) => ({ question: x.question ?? x.title })),
    local_results: { places: list(d.snack_pack).map((p) => put({ title: p.name ?? p.title, rating: num(p.rating), reviews: num(p.reviews_cnt) })) },
  });
}

/** Bright Data doesn't say whether a profile is claimed, so `unclaimed_listing` is null: not known. */
const place = (p) => ({ ...put({
  title: p.title, place_id: p.map_id_encoded, address: p.address, phone: p.phone, website: p.link, type: [p.category].flat().map((c) => c?.title ?? c)[0],
  gps_coordinates: p.latitude != null ? { latitude: p.latitude, longitude: p.longitude } : undefined, rating: num(p.rating), reviews: num(p.reviews_cnt),
}), unclaimed_listing: null });

/**
 * How far back to read a hotel's reviews for about 20 of them. Each costs a credit and there's no other limit, so a busy
 * hotel gets days and a quiet one two months. A listing's reviews span about seven years.
 */
export const reviewDays = (total) => Math.min(60, Math.max(3, Math.round((20 * 2500) / Math.max(1, total || 1500))));
const reviewRow = (r) => {
  const days = Math.max(0, Math.round((Date.now() - Date.parse(r.review_date)) / DAY));
  return put({ source: 'Google', rating: num(r.review_rating), best_rating: 5, date: Number.isNaN(days) ? undefined : days < 1 ? 'today' : `${days} days ago`, days, snippet: r.review, response: r.response_of_owner ? { snippet: r.response_of_owner, date: r.response_date } : undefined });
};

/**
 * Each engine Bright Data can answer: what to open and how to read it. Null when it can't answer this one, and SerpApi does.
 * `hints` is what the collector knows that SerpApi doesn't need: { ratesOnly, name, place, total }.
 */
const ENGINES = {
  google_hotels: (q, { ratesOnly }) => (ratesOnly && q.property_token && !q.no_cache ? {
    page: googlePage(`/travel/hotels/entity/${encodeURIComponent(q.property_token)}/prices`, q, { brd_dates: `${q.check_in_date},${q.check_out_date}`, brd_occupancy: q.adults, brd_currency: q.currency }),
    read: (d) => hotelPage(d, q),
  } : null),
  google: (q) => ({ page: googlePage('/search', q, { q: q.q, uule: q.location ? uule(q.location) : undefined }), read: webPage }),
  google_maps: (q, { name }) => {
    const asked = q.q ?? name;
    if (!asked) return null;
    const at = q.ll ? `/${q.ll}` : '';
    return { page: googlePage(`/maps/search/${encodeURIComponent(asked)}${at}`, q), read: (d) => {
      const found = list(d.organic).map(place);
      if (!q.place_id) return found.length ? { local_results: found } : null;
      const hit = found.find((p) => p.place_id === q.place_id);
      return hit ? { place_results: hit } : undefined;
    } };
  },
  google_ai_mode: (q) => ({
    scrape: 'gd_mcswdt6z2elth3zqr2', input: { url: 'https://google.com/aimode', prompt: q.q, country: q.gl === 'uk' ? 'GB' : q.gl?.toUpperCase() },
    read: ([d]) => (d.answer_text_markdown || d.answer_text ? { reconstructed_markdown: d.answer_text_markdown ?? d.answer_text, references: list(d.citations).map((c) => put({ link: c.url, source: c.title ?? c.domain })) } : null),
  }),
  google_hotels_reviews: (q, { place: id, total }) => (id && !q.next_page_token ? {
    scrape: 'gd_luzfs1dn2oa0teb81', input: { url: `https://www.google.com/maps/place/?q=place_id:${id}`, days_limit: reviewDays(total) },
    // Fewer than five says little, so SerpApi is asked for its ten.
    read: (all) => { const r = all.map(reviewRow).filter((x) => x.rating != null).sort((a, b) => a.days - b.days).slice(0, 20); return r.length >= 5 ? { reviews: r } : undefined; },
  } : null),
  instagram_profile: (q) => ({
    scrape: 'gd_l1vikfch901nx3by4', input: { url: `https://www.instagram.com/${encodeURIComponent(q.profile_id)}/` },
    read: ([p]) => (p.account || p.followers != null ? { profile_results: put({
      username: p.account ?? q.profile_id, full_name: p.full_name ?? p.profile_name, followers: p.followers, is_verified: p.is_verified, is_private: p.is_private,
      external_url: [p.external_url].flat()[0], bio_links: list(p.external_urls).map((u) => ({ url: u?.url ?? u })),
      posts: Array.isArray(p.posts) ? p.posts.map((x) => put({ taken_at: seconds(x.datetime), is_video: /video|reel/i.test(x.content_type ?? '') })) : undefined,
    }) } : null),
  }),
  facebook_profile: (q) => ({
    scrape: 'gd_mf124a0511bauquyow', input: { url: `https://www.facebook.com/${encodeURIComponent(q.profile_id)}` },
    read: ([p]) => (p.page_name ? { profile_results: put({
      name: p.page_name, url: p.page_url ?? p.url, followers: p.followers, verified: p.is_verified, category: p.primary_category,
      links: [p.websites, p.contact_and_basic_info?.contact_info?.websites].flat().filter((x) => typeof x === 'string').map((link) => ({ link })),
    }) } : null),
  }),
};

/** What to ask Bright Data, or null when SerpApi should answer. */
export const plan = (params, hints = {}) => (Object.hasOwn(ENGINES, params.engine) ? ENGINES[params.engine](params, hints) : null);

const post = (path, key, body, ms) => fetch(`${API}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });

/**
 * One question. Returns { ok, data, error, billed, unsure }: `billed` is the credits it took, and `unsure` means the
 * answer wasn't good enough to stand, so SerpApi may be asked. Throws only what fetch throws.
 */
export async function ask(what, { key, zone }) {
  const fail = (error, billed = 0, unsure = true) => ({ ok: false, error: String(error).slice(0, 200), data: null, billed, unsure });
  const res = what.page
    ? await post('/request', key, { zone, url: what.page, format: 'raw' }, PAGE_MS)
    : await post(`/datasets/v3/scrape?dataset_id=${what.scrape}&format=json`, key, { input: [what.input] }, SCRAPE_MS);
  const text = await res.text();
  // 202: the scraper is still at it. Its answer comes too late for this grade, and is still charged.
  if (res.status === 202) return fail('timeout', 1);
  if (!res.ok) return fail(/credit|balance|suspend|funds/i.test(text) ? 'Bright Data has run out of credits.' : `http-${res.status}`);
  let d;
  try { d = JSON.parse(text); } catch { return fail('unreadable'); }
  if (what.scrape) {
    const all = [d].flat(), rows = all.filter((x) => x && !x.error && !x.error_code);
    if (!rows.length) return fail(all[0]?.error ?? NO_RESULTS, 1);
    const data = what.read(rows);
    return data ? { ok: true, error: '', data, billed: rows.length, unsure: false } : fail(NO_RESULTS, rows.length);
  }
  const data = what.read(d);
  return data ? { ok: true, error: '', data, billed: 1, unsure: false } : fail(NO_RESULTS, 1);
}

/** Free credits left this month, or null when that can't be read or there is paid balance to go on with. The key needs billing access. */
export async function left(key) {
  const get = async (path) => { const r = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(4000) }); return r.ok ? r.json() : null; };
  const free = await get('/trials/free_tier');
  if (!free?.is_enabled || typeof free.left_credits !== 'number') return null;
  return free.left_credits <= 0 && (await get('/customer/balance').catch(() => null))?.balance > 0 ? null : free.left_credits;
}
