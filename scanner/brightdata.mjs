// Bright Data, the free pairing with SerpApi (scanner/serpapi.mjs picks which one answers what).
//
// Its free plan is 5,000 credits a month: one a Google page, one a profile or review. Like scanner/searchapi.mjs, this
// turns a question asked in SerpApi's words into Bright Data's, and the answer back. It can't list the hotels in an
// area, and its hotel page has rates but no star class, amenities or photos, so SerpApi keeps those.
//
// The Google pages were checked against real answers in December 2026, next to SerpApi's for the same hotel.
// docs/search-provider.md says what was found, and what still follows only the documentation.

import { createHash } from 'node:crypto';

const API = 'https://api.brightdata.com';
const NO_RESULTS = 'Google hasn\'t returned any results for this query.';
/**
 * In milliseconds: how long a Google page gets (a hotel's takes 4 to 12 seconds, a search 2 to 6, Maps about 20), how long
 * starting a scraper gets, how long one call waits for it, and how often it looks. The page waits 45 seconds for a call.
 */
const PAGE_MS = 20000, SEARCH_MS = 12000, MAPS_MS = 24000, START_MS = 10000, SCRAPE_MS = Number(process.env.BRIGHTDATA_WAIT_MS || 8000), POLL_MS = Math.min(1500, SCRAPE_MS);
// A search Google blocks isn't charged, and can't be sent again for 15 seconds.
const AGAIN_MS = Number(process.env.BRIGHTDATA_AGAIN_MS || 16000), SOON_MS = 5000;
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

// Booking sites whose name could be part of a hotel's: "Super.com" isn't Super 8.
const RESELLERS = /^(www\.)?(super|trip|rooms?|hotels?|booking|expedia|agoda|priceline|kayak|trivago|orbitz|travelocity|hotwire|getaroom|vio|zenhotels|reservations|guestreservations|bluepillow|stayforlong|prestigia|algotels|traveluro)(\.com|\.net|\.org)?$/i;
const PLAIN_WORDS = new Set(['the', 'hotel', 'hotels', 'resort', 'resorts', 'inn', 'suites', 'spa', 'and', 'by', 'at', 'of', 'com', 'www', 'official', 'site', 'website', 'direct']);
/**
 * Whether a seller is the hotel itself. Bright Data doesn't say, so it's read from the names: every telling word of the
 * seller's is in the hotel's. The town isn't a telling word, or "Savannah Hotels" would be any hotel in Savannah.
 */
export function sellsItself(seller, { title, address }) {
  if (words(seller).join(' ') === words(title).join(' ')) return true;
  if (RESELLERS.test(String(seller).trim())) return false;
  const town = new Set(words(String(address ?? '').split(',').slice(1).join(' ')));
  const own = words(seller).filter((w) => !PLAIN_WORDS.has(w) && !town.has(w));
  const name = new Set(words(title));
  return own.length > 0 && own.every((w) => name.has(w));
}

/** An amount: a number, or { value, currency }. */
const amount = (x) => num(x?.value ?? x);
const priced = (all, before) => (all > 0 ? put({ extracted_lowest: all, extracted_before_taxes_fees: before < all ? before : undefined }) : undefined);
/** `price` is a night's, `cost` the stay's. Sponsored rows give a `cost` that already has the tax in it, and no `cost_with_tax`. */
const rates = (p) => put({
  rate_per_night: priced(amount(p.price_with_tax) ?? amount(p.price), amount(p.price)),
  total_rate: priced(amount(p.cost_with_tax), amount(p.cost)),
});
/** Free cancellation, said in words or as `free_cancellation: 1`. A 0 is read as "not stated", as SerpApi leaves it. */
const cancel = (x) => {
  const said = [x?.extensions ?? ''].flat().map(String).join(' ').match(/free cancellation(?: until ([A-Z][a-z]{2} \d{1,2}))?/i) ?? (x?.free_cancellation ? [] : null);
  return said ? put({ free_cancellation: true, free_cancellation_until_date: said[1] }) : {};
};

function hotelPage(d, q) {
  const o = d.overview;
  if (!o?.title) return null;
  const sellers = list(d.prices).filter((p) => p?.title);
  // The rate shown is its cheapest room's, so that room's terms are the rate's. The rooms can be on the seller's other row.
  const terms = (p) => [p, ...sellers.filter((s) => s.title === p.title).flatMap((s) => list(s.rooms)).filter((r) => amount(r?.price) === amount(p.price))]
    .map(cancel).sort((a, b) => !!b.free_cancellation_until_date - !!a.free_cancellation_until_date).find((c) => c.free_cancellation) ?? {};
  const prices = sellers.map((p) => {
    const rooms = list(p.rooms).filter((r) => r?.title);
    return put({
      source: p.title, link: realLink(p.link), official: sellsItself(p.title, o), ...rates(p), ...terms(p),
      rooms: rooms.map((r) => put({ name: r.title, ...rates(r), rates: [cancel(r)] })),
    });
  });
  // A seller can be listed twice, sponsored and not. The row that has the stay's total goes first, and is the one kept.
  prices.sort((a, b) => !!b.total_rate - !!a.total_rate);
  // Sellers with no price we can read: the page has changed. That isn't a hotel with no rates.
  if (sellers.length && !prices.some((p) => p.rate_per_night)) return undefined;
  // The hotel's website isn't on the page, only its booking links, which often lead to a booking engine's address.
  return put({
    name: o.title, property_token: q.property_token, address: o.address, phone: o.phone,
    gps_coordinates: o.coordinates, overall_rating: num(d.reviews?.rating), reviews: num(d.reviews?.reviews_cnt), prices,
  });
}

/** Google's own redirect hides whose Instagram it is. The result's source says: "Instagram · thehotel". */
const profileLink = (x) => { const who = String(x.source ?? '').match(/^Instagram · ([\w.]+)$/)?.[1]; return who && !/instagram\.com/.test(x.link ?? '') ? `https://www.instagram.com/${who}/` : undefined; };
const webRow = (x, i) => put({ position: x.rank ?? i + 1, title: x.title, link: profileLink(x) ?? x.link, displayed_link: x.display_link, snippet: x.description });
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

const place = (p) => put({
  title: p.title, place_id: p.map_id_encoded, address: p.address, phone: p.phone, website: p.link, type: [p.category].flat().map((c) => c?.title ?? c)[0],
  gps_coordinates: p.latitude != null ? { latitude: p.latitude, longitude: p.longitude } : undefined, rating: num(p.rating), reviews: num(p.reviews_cnt),
});

/**
 * How far back to look for a hotel's 20 newest reviews: a week or two for a busy hotel, half a year for a quiet one. Each
 * costs a credit, so no more than 20 are asked for. On real hotels a plain average over the years came up short, hence the
 * wide margin.
 */
/** A hotel with fewer reviews than this won't have five new ones in two months, so SerpApi's ten are read instead. */
const QUIET = 250;
export const reviewDays = (total) => Math.min(180, Math.max(7, Math.round((60 * 2500) / Math.max(1, total || 1500))));
const reviewRow = (r) => {
  const days = Math.max(0, Math.round((Date.now() - Date.parse(r.review_date)) / DAY));
  return put({ source: 'Google', rating: num(r.review_rating), best_rating: 5, date: Number.isNaN(days) ? undefined : days < 1 ? 'today' : `${days} days ago`, days, snippet: String(r.review ?? '').replace(/<[^>]{1,40}>/g, ' '), response: r.response_of_owner ? { snippet: r.response_of_owner, date: r.response_date } : undefined });
};

/**
 * Each engine Bright Data can answer: what to open and how to read it. Null when it can't answer this one, and SerpApi does.
 * `hints` is what the collector knows that SerpApi doesn't need: { ratesOnly, name, place, total }.
 */
const ENGINES = {
  google_hotels: (q, { ratesOnly }) => (ratesOnly && q.property_token && !q.no_cache ? {
    page: googlePage(`/travel/hotels/entity/${encodeURIComponent(q.property_token)}/prices`, q, { brd_dates: `${q.check_in_date},${q.check_out_date}`, brd_currency: q.currency }),
    read: (d) => hotelPage(d, q),
  } : null),
  google: (q) => ({ page: googlePage('/search', q, { q: q.q, uule: q.location ? uule(q.location) : undefined }), ms: SEARCH_MS, again: true, read: webPage }),
  google_maps: (q, { name, isIt }) => {
    const asked = q.q ?? name;
    if (!asked) return null;
    const at = q.ll ? `/${q.ll}` : '';
    return { page: googlePage(`/maps/search/${encodeURIComponent(asked)}${at}`, q), ms: MAPS_MS, read: (d) => {
      const found = list(d.organic).map((p) => ({ ...place(p), claimed: p.claimed === true }));
      if (!q.place_id && !isIt) return found.length ? { local_results: found } : undefined;
      const hit = found.find((p) => (q.place_id ? p.place_id === q.place_id : isIt(p.title)));
      // SerpApi is asked when none of them is the hotel, and when its profile isn't marked as claimed: that's a fault in
      // the report, and we haven't yet seen how Bright Data marks one that nobody claimed.
      return !hit?.claimed ? undefined : q.place_id ? { place_results: hit } : { local_results: found };
    } };
  },
  google_ai_mode: (q) => ({
    scrape: 'gd_mcswdt6z2elth3zqr2', input: { url: 'https://google.com/aimode', prompt: q.q, country: q.gl === 'uk' ? 'GB' : q.gl?.toUpperCase() },
    read: ([d]) => (d.answer_text_markdown || d.answer_text ? { reconstructed_markdown: d.answer_text_markdown ?? d.answer_text, references: list(d.citations).map((c) => put({ link: c.url, source: c.title ?? c.domain })) } : null),
  }),
  google_hotels_reviews: (q, { place: id, total }) => (id && !q.next_page_token && !(total < QUIET) ? {
    scrape: 'gd_luzfs1dn2oa0teb81', input: { url: `https://www.google.com/maps/place/?q=place_id:${id}`, days_limit: reviewDays(total) }, most: 20,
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

const auth = (key) => ({ Authorization: `Bearer ${key}` });
const post = (path, key, body, ms) => fetch(`${API}${path}`, { method: 'POST', headers: { ...auth(key), 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
const pull = (path, key) => fetch(`${API}${path}`, { headers: auth(key), signal: AbortSignal.timeout(6000) });
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

const fail = (error, { billed = 0, unsure = true, fatal = false } = {}) => ({ ok: false, error: String(error).slice(0, 200), data: null, billed, unsure, fatal });
/** A refusal. `fatal` ones (the key, the zone, the credits) won't pass by asking again, or by asking something else. */
const refusal = (status, text) => {
  if (status === 402 || /(out of|insufficient|no|not enough) (credit|balance|fund)|suspend|add funds/i.test(text)) return fail('Bright Data has run out of credits.', { fatal: true });
  return fail(`http-${status}`, { fatal: status === 401 || status === 403 || (status < 500 && status !== 429 && /\bzone\b/i.test(text)) });
};

// A scraper can take a minute, longer than one of our calls. So a job is started once and written down, and the page's
// next call reads it instead of paying for another. One that failed isn't started again for as long.
const JOB_LASTS = 6 * 3600e3;
const memory = new Map();
let jobs = { get: async (k) => memory.get(k) ?? null, setJSON: async (k, v) => { memory.set(k, v); } };
/** Where jobs are written down: a Netlify Blobs store. Without one, this instance's memory. */
export function keepJobsIn(store) { if (store) jobs = store; }

async function scrape(what, key) {
  const name = `${what.scrape}/${createHash('sha256').update(JSON.stringify(what.input)).digest('hex').slice(0, 32)}`;
  const had = await jobs.get(name, { type: 'json' }).catch(() => null);
  let job = had && Date.now() - Date.parse(had.at) < JOB_LASTS ? had : null;
  const write = async (change) => { job = { ...job, ...change }; await jobs.setJSON(name, job).catch(() => null); };
  if (job?.failed) return fail(job.failed);
  if (!job) {
    const cap = what.most ? `&limit_per_input=${what.most}&limit_multiple_results=${what.most}` : '';
    const res = await post(`/datasets/v3/trigger?dataset_id=${what.scrape}&format=json&include_errors=true${cap}`, key, { input: [what.input], ...(what.most ? { limit_per_input: what.most } : {}) }, START_MS);
    const text = await res.text();
    if (!res.ok) return refusal(res.status, text);
    let id;
    try { id = JSON.parse(text).snapshot_id; } catch { /* no id */ }
    if (!id) return fail('unreadable');
    await write({ id, at: new Date().toISOString() });
  }
  for (const until = Date.now() + SCRAPE_MS; ;) {
    const res = await pull(`/datasets/v3/progress/${job.id}`, key);
    const { status } = res.ok ? await res.json().catch(() => ({})) : {};
    if (status === 'ready') break;
    if (status === 'failed' || status === 'canceled') { await write({ failed: `scrape-${status}` }); return fail(job.failed); }
    if (Date.now() + POLL_MS > until) return { ...fail('working', { unsure: false }), working: true };
    await pause(POLL_MS);
  }
  const res = await pull(`/datasets/v3/snapshot/${job.id}?format=json`, key);
  const got = res.ok ? await res.json().catch(() => null) : null;
  if (!got) return { ...fail('working', { unsure: false }), working: true };
  const all = [got].flat(), rows = all.filter((x) => x && !x.error && !x.error_code);
  // Charged by the row, once, however often it's read.
  const billed = job.read ? 0 : Math.max(1, rows.length);
  const data = rows.length ? what.read(rows) : null;
  await write({ read: true, ...(data ? {} : { failed: String(all[0]?.error ?? NO_RESULTS).slice(0, 200) }) });
  return data ? { ok: true, error: '', data, billed, unsure: false } : fail(job.failed, { billed });
}

/**
 * One question. Returns { ok, data, error, billed, unsure, fatal, working }: `billed` is the credits it took, `unsure`
 * means the answer wasn't good enough to stand, so SerpApi may be asked, and `working` that it isn't in yet. Throws only
 * what fetch throws.
 */
export async function ask(what, { key, zone }) {
  if (what.scrape) return scrape(what, key);
  // A page it couldn't open still answers 200. The real status is in a header, and the reason in another.
  const open = async () => {
    const res = await post('/request', key, { zone, url: what.page, format: 'raw' }, what.ms ?? PAGE_MS);
    const inner = Number(res.headers.get('x-brd-status-code')) || 0;
    const status = res.ok && inner >= 400 ? inner : res.status;
    return { status, ok: res.ok && status < 400, text: `${status < 400 ? '' : `${res.headers.get('x-brd-error') ?? ''} `}${await res.text()}` };
  };
  const started = Date.now();
  let res = await open();
  // Blocked quickly, there's time for one more try, which saves one of SerpApi's searches.
  if (what.again && (res.status === 502 || res.status === 429) && Date.now() - started < SOON_MS) {
    await pause(AGAIN_MS);
    res = await open();
  }
  if (!res.ok) return refusal(res.status, res.text);
  let d;
  try { d = JSON.parse(res.text); } catch { return fail('unreadable'); }
  const data = what.read(d);
  return data ? { ok: true, error: '', data, billed: 1, unsure: false } : fail(NO_RESULTS, { billed: 1 });
}

/** Whether the account won't tell us its credits: a key that's wrong, expired or without billing access. */
export async function shut(key) {
  return fetch(`${API}/trials/free_tier`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(4000) }).then((r) => !r.ok, () => true);
}

/** Free credits left this month, or null when that can't be read or there is paid balance to go on with. The key needs billing access. */
export async function left(key) {
  const get = async (path) => { const r = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(4000) }); return r.ok ? r.json() : null; };
  const free = await get('/trials/free_tier');
  if (!free?.is_enabled || typeof free.left_credits !== 'number') return null;
  return free.left_credits <= 0 && (await get('/customer/balance').catch(() => null))?.balance > 0 ? null : free.left_credits;
}
