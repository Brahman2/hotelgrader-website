// Thin client for the search-data provider. The key stays on the server.
// Every call costs one search from the monthly plan unless the provider served it
// from its own cache, so callers cache results and check the budget.
//
// SerpApi answers unless SEARCH_PROVIDER is "searchapi" and SEARCHAPI_KEY is set. SearchApi.io's answers are put
// into SerpApi's form by scanner/searchapi.mjs, so every collector reads one form. To go back, unset SEARCH_PROVIDER.

import * as searchapi from './searchapi.mjs';

const BASE = 'https://serpapi.com';

const onSearchApi = () => String(process.env.SEARCH_PROVIDER ?? '').trim().toLowerCase() === 'searchapi' && !!process.env.SEARCHAPI_KEY;
const serpapi = () => ({ id: 'serpapi', name: 'SerpAPI', dashboard: 'https://serpapi.com/dashboard', key: process.env.SERPAPI_KEY, usdPerSearch: 0.015, extraSearches: 0 });
/** The most plain Google searches in one grade: one for the hotel's name, three for its town. */
export const PLAIN_PER_SCAN = 4;
/** SerpApi, when it answers the plain Google searches beside SearchApi (see search()). Null when one provider does everything. */
export const beside = () => (onSearchApi() && process.env.SERPAPI_KEY ? serpapi() : null);

/** Who answers. Without a SearchApi key it stays SerpApi, so a half-done switch can't stop the scans. */
export function provider() {
  return onSearchApi()
    ? { id: 'searchapi', name: 'SearchApi', dashboard: 'https://www.searchapi.io', key: process.env.SEARCHAPI_KEY, usdPerSearch: 0.004,
      // SearchApi lists hotels by name but doesn't open the one that matches, so finding a new hotel can take one more search.
      extraSearches: 1 }
    : serpapi();
}

export const hasKey = () => !!provider().key;

// Searches spent since the usage meter last asked (netlify/lib/meter.mjs). Every search goes through search(),
// so this is the one place to count them. SerpApi bills a search that worked, even when Google had nothing to
// show, and not one that failed. A search we stopped waiting for is counted too, because SerpApi may still
// finish it. An answer from SerpApi's own cache is free but looks the same, so the count can read a little high.
let spent = 0, plain = 0, dry = false;
/** How many searches were spent since this was last called. Starts again from zero. */
export function takeSearches() { const n = spent; spent = 0; return n; }
/** How many of them SerpApi answered beside SearchApi, which has its own price. Starts again from zero. */
export function takePlain() { const n = plain; plain = 0; return n; }
/** Whether SerpApi, beside SearchApi, has said its plan is used up since this was last called. */
export function takeDry() { const was = dry; dry = false; return was; }

/**
 * One search. Returns { ok, data, error, ms, by }. Never throws. `by` is who answered.
 *
 * Plain Google searches stay with SerpApi even when SearchApi does the rest: on real hotels, SearchApi's results left
 * out the hotel's own site, which SerpApi shows first. That's up to 4 of a grade's searches. When SerpApi can't
 * answer (no key, plan used up), SearchApi does, and `by` lets the collector see that a missing site proves nothing.
 */
export async function search(params, { timeout = 8500 } = {}) {
  const { id, key } = provider();
  if (params.engine === 'google' && beside()) {
    const r = await askOne('serpapi', process.env.SERPAPI_KEY, params, timeout);
    if (billed(r)) plain += 1;
    if (/run out of searches/i.test(r.error)) dry = true;
    // A town Google doesn't list, or no results, is SerpApi's answer. Anything else is SerpApi not answering.
    if (r.ok || /unsupported.*location|returned any results/i.test(r.error)) return r;
  }
  return key ? askOne(id, key, params, timeout) : { ok: false, error: 'no-key', data: null, ms: 0, by: id };
}

/** SerpApi bills an answer, an answer with nothing in it, and perhaps one we stopped waiting for. */
const billed = (r) => r.ok || r.error === 'timeout' || /returned any results/i.test(r.error);

async function askOne(id, key, params, timeout) {
  return { ...(await send(id, key, params, timeout)), by: id };
}

async function send(id, key, params, timeout) {
  const started = Date.now();
  try {
    if (id === 'searchapi') {
      const { billed, ...got } = await searchapi.ask(params, { key, timeout });
      if (billed) spent += 1;
      return { ...got, ms: Date.now() - started };
    }
    const q = new URLSearchParams({ ...params, api_key: key, output: 'json' });
    const res = await fetch(`${BASE}/search?${q}`, { signal: AbortSignal.timeout(timeout) });
    const data = await res.json().catch(() => null);
    const ms = Date.now() - started;
    if (res.ok && data && (!data.error || /returned any results/i.test(String(data.error)))) spent += 1;
    if (!res.ok || !data || data.error) return { ok: false, error: String(data?.error || `http-${res.status}`).slice(0, 200), data: null, ms };
    return { ok: true, data, error: '', ms };
  } catch (e) {
    if (e?.name === 'TimeoutError') spent += 1;
    return { ok: false, error: e?.name === 'TimeoutError' ? 'timeout' : 'network', data: null, ms: Date.now() - started };
  }
}

/** Searches left on a provider's plan this month, or null if it couldn't be read. Free to call. */
export async function searchesLeft({ id, key } = provider()) {
  if (!key) return null;
  try {
    if (id === 'searchapi') return await searchapi.left(key);
    const res = await fetch(`${BASE}/account.json?api_key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const a = await res.json();
    const left = a.total_searches_left ?? a.plan_searches_left;
    return typeof left === 'number' ? left : null;
  } catch { return null; }
}

const places = new Map();
/** Google's full name for a town, as the `location` of a search: "Bath,England,United Kingdom". '' when it isn't found. Free. */
export function placeNamed(town, country, region = '') {
  const city = String(town ?? '').trim();
  if (!city) return Promise.resolve('');
  const key = [city, region, country.code].join('|').toLowerCase();
  if (!places.has(key)) {
    if (places.size > 500) places.clear();
    places.set(key, (async () => {
      try {
        const { id, key: secret } = provider();
        const q = `${city} ${country.name}`;
        const res = id === 'searchapi' ? null : await fetch(`${BASE}/locations.json?${new URLSearchParams({ q, limit: '10' })}`, { signal: AbortSignal.timeout(2500) });
        const list = id === 'searchapi' ? await searchapi.locations(q, { key: secret, timeout: 2500 }) : res.ok ? await res.json() : null;
        if (!Array.isArray(list)) { places.delete(key); return ''; }
        const same = list.filter((p) => p.country_code === country.code && String(p.name ?? '').toLowerCase() === city.toLowerCase()
          && (!region || String(p.canonical_name).split(',').includes(region)));
        return String((same.find((p) => p.target_type === 'City') ?? same[0])?.canonical_name ?? '');
      } catch { places.delete(key); return ''; }
    })());
  }
  return places.get(key);
}
