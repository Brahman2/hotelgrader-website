// The scan runner. Builds a report's evidence from our own collectors, without
// waiting for the grading API: find the hotel on Google's hotel search and read
// its prices, then (once we know its website and star class) crawl the site,
// run the brand search and ask the AI question.
//
// Each reading is cached for a day on its own, so a call that runs out of time
// returns what it has with pending: true, and the next call picks up the rest.
// Searches cost money, so three limits apply: a monthly reserve, a cap on new
// hotels per day, and a name check before anything past the first search.
// When a limit leaves us without a hotel's prices, `limited` says which one.

import { nightQuote, scanPrices, townRanking, sampleNights } from '../../scanner/prices.mjs';
import { alsoMine, brandSearch } from '../../scanner/search.mjs';
import { aiAnswer } from '../../scanner/ai.mjs';
import { marketQueries, marketSearch } from '../../scanner/market.mjs';
import { recentReviews } from '../../scanner/reviews.mjs';
import { scanAds } from '../../scanner/ads.mjs';
import { googleProfile } from '../../scanner/profile.mjs';
import { peerFollowing, socialProfiles } from '../../scanner/social.mjs';
import { tripadvisorPage } from '../../scanner/tripadvisor.mjs';
import { beside, hasKey, provider, searchesLeft, skips, takeDown, takeDry, takeWorking } from '../../scanner/serpapi.mjs';
import { keepJobsIn } from '../../scanner/brightdata.mjs';
import { compSet, websiteOf } from '../../shared/assess.mjs';
import { budgetAlert, downAlert, plainAlert } from './budget.mjs';
import { fetchAudit } from './report.mjs';
import { crawlFor } from './site.mjs';
import { speedFor } from './speed.mjs';
import { themesFor } from './themes.mjs';
import { lookFor } from './look.mjs';

import { brandOf } from '../../shared/brands.mjs';
import { ownSite, profileIn } from '../../shared/match.mjs';
import { matchIdentity, stripPlace } from '../../scanner/identity.mjs';
import { localeOf } from '../../shared/locale.mjs';
import { blobStore, isProduction } from './blobs.mjs';
import { hotelKey, scanKey, slug } from './keys.mjs';
import { takeSlot } from './limits.mjs';
import { countOnce } from './meter.mjs';
import { listingKey } from './one-hotel.mjs';
import { keptForPro } from './pro-room.mjs';

export { scanKey };

const DAY = 24 * 60 * 60 * 1000;
// Searches kept back each month so a busy day can't empty the plan.
const RESERVE = Number(process.env.SERPAPI_RESERVE || 10);
// The most one new hotel can spend: finding it, three stays, the hotels nearby (plus one search for its star class), its Google profile, the brand search, one AI question, the newest reviews,
// and up to four searches for its town (shared by every hotel there, so usually already paid for).
// The ad libraries are read for the hotel itself only, never its competitors: two searches a hotel, cached a week.
// They aren't graded, so SCAN_ADS=off switches them off to save searches.
const ADS_ON = process.env.SCAN_ADS !== 'off';
const adsOn = () => ADS_ON && !skips('ads');
// Plus up to five searches for the competitors' own rates, one per hotel in the comparison (see rivalRates), two for its own Instagram and Facebook,
// five for the comp set's Instagram followings (read once a week for each hotel, whoever's comp set it is in) and two for Tripadvisor.
const PER_SCAN = ADS_ON ? 32 : 30; // +1: the town-wide class search, when the neighbourhood holds no comp set. A bare Google listing can add three more; RESERVE covers those.
const WEEK = 7 * DAY;
const PRICES = 'price-scans-v18';
// New hotels scanned per day before we stop spending and lean on the grading API alone.
// Test deploys keep their own count (see blobs.mjs) and a higher cap, for QA runs.
const dailyCap = () => (isProduction() ? Number(process.env.SCAN_DAILY_CAP || 20) : Number(process.env.SCAN_DAILY_CAP_TEST || 60));

async function store(name) {
  try {
    return blobStore(name);
  } catch { return null; } // not on Netlify (local runs): no cache
}

const stampOf = (x) => x?.fetchedAt ?? x?.checkedAt;
const freshEnough = (x, ttl = DAY) => !!stampOf(x) && Date.now() - Date.parse(stampOf(x)) < ttl;

/**
 * One cached reading. `read` runs only when the cache is stale and spending is allowed; `allowed` is handed the part
 * already read, if any, and so is `read`. `keep` picks out a reading that failed for good, so it isn't paid for again all day.
 * `key` can be a list: a reading kept under any of them will do, and a new one is kept under the first.
 */
async function cached(storeName, key, { fresh, allowed, complete = () => true, keep = () => false, ttl = DAY }, read) {
  const s = await store(storeName);
  const keys = [key].flat();
  const good = (x) => freshEnough(x, ttl) && x.ok;
  let hit = null;
  for (const k of keys) {
    if (good(hit)) break;
    try { const x = s ? await s.get(k, { type: 'json' }) : null; if (x && (!hit || good(x))) hit = x; } catch { /* cache miss */ }
  }
  const usable = good(hit) ? hit : null;
  if (usable && complete(usable)) return usable;
  if (freshEnough(hit, DAY) && keep(hit)) return hit;
  if (!fresh || !(await allowed(usable))) return usable;
  const got = await read(usable);
  try { if (s && (got?.ok || keep(got))) await s.setJSON(keys[0], got); } catch { /* cache write failed: the reading still stands */ }
  return got?.ok ? got : usable ?? got;
}

/** Google showed no such hotel, or a different one. That answer holds for the day; a timeout doesn't. */
const settledMiss = (p) => p?.ok === false && p.done === true && !!p.errors?.length && p.errors.every((e) => /^name-mismatch$|returned any results/i.test(e));

const within = (p, ms) => Promise.race([p.catch(() => null), new Promise((r) => setTimeout(() => r(null), ms))]);

// The booking sites a competitor's rate is read from when its own site isn't listed. Resellers are never
// used: their prices aren't the hotel's rate.
const MAJORS = ['booking com', 'expedia', 'priceline', 'hotels com'];
const nextDay = (d) => new Date(Date.parse(`${d}T12:00:00Z`) + DAY).toISOString().slice(0, 10);

/**
 * The competitors' own rates on the night the area was priced: one search per hotel in the comparison, five at most.
 * Google's list price is the lowest from any seller, resellers included, so comparing list prices
 * compares resellers. This reads each competitor's own site, or a major OTA when its site isn't listed.
 */
export async function rivalRates(prices, target) {
  const set = compSet({ hotelName: target.hotel }, { prices });
  // Every hotel the report compares, so no row is left without its own rate.
  const top = (set?.top_competitors ?? []).filter((h) => h.token).slice(0, 5);
  const checkIn = prices?.area?.checkIn;
  if (!checkIn || !top.length) return { ok: false, error: 'no-set', searches: 0 };
  const night = { kind: 'midweek', checkIn, checkOut: nextDay(checkIn) };
  const got = await Promise.all(top.map((h) => nightQuote({ token: h.token, hotel: h.name, state: target.state }, night, { ratesOnly: true, later: true }).catch(() => ({ ok: false, rates: [], searches: 0 }))));
  // Some of them weren't in yet. Those that were are kept (scanner/brightdata.mjs), so the scan's next call only waits for the rest.
  if (got.some((q) => q.error === 'working')) return { ok: false, done: false, error: 'working', searches: got.reduce((n, q) => n + (q.searches ?? 0), 0) };
  // Bright Data gives a hotel's rates without its website. The list the hotel came from has it.
  const siteOf = new Map((prices.area.hotels ?? []).map((h) => [h.token, h.link]));
  const hotels = top.map((h, i) => {
    const rates = got[i].ok ? got[i].rates : [];
    const own = rates.find((r) => r.official);
    const ota = rates.filter((r) => MAJORS.some((m) => String(r.source).toLowerCase().replace(/[^a-z]+/g, ' ').trim().startsWith(m))).sort((a, b) => a.rate - b.rate)[0];
    const pick = own ?? ota ?? null;
    return { name: h.name, token: h.token, link: got[i].hotel?.link || siteOf.get(h.token) || '', rate: pick?.rate ?? null, basis: own ? 'direct' : ota ? 'ota' : null, source: pick?.source ?? '', ...(got[i].by ? { by: got[i].by } : {}), ...(got[i].instead ? { instead: got[i].instead } : {}) };
  });
  return { ok: hotels.some((h) => h.rate != null), done: true, fetchedAt: new Date().toISOString(), checkIn, currency: localeOf(target.state).currency, hotels, searches: got.reduce((n, q) => n + (q.searches ?? 0), 0) };
}

/** The Instagram following of each hotel in the comparison. Kept by hotel, so two hotels in one town share the reading. */
async function peerReads(rivals, opts) {
  const hotels = (await Promise.all((rivals?.hotels ?? []).filter((h) => h.token).map((h) => cached('peer-social-v1', hotelKey(h.token, {}), opts, () => peerFollowing(h)).catch(() => null)))).filter((h) => h?.ok);
  if (!hotels.length) return null;
  return { ok: true, checkedAt: hotels.map((h) => h.checkedAt).sort().at(-1), hotels };
}

/**
 * Everything our own collectors know about one hotel.
 * Returns { key, identity, base, crawl, live: { prices, rivals, search, ai, market, ... }, pending, limited, refused }.
 * `base` is an empty scan in the grading API's shape, so the assessment can run on our evidence alone.
 * `working` is there when Bright Data is still reading something: asking again then costs nothing.
 * `refused` is why a search was turned down in this call: 'monthly' (the plan is nearly out), 'daily' (today's
 * new-hotel cap) or ''. `limited` is the same reason when it left us without the hotel's prices, the reading that
 * finds the hotel in the first place, so the page can say so.
 */
export async function scanFor({ hotel, city, state, pid = '' }, { fresh = true, monthly = false, pro = false } = {}) {
  const c0 = String(city ?? '').trim(), s0 = String(state ?? '').trim();
  // A town typed into the name ("Hotel Emma San Antonio") is dropped, so name checks judge the hotel's own name.
  const target = { hotel: stripPlace(String(hotel ?? '').trim(), c0, s0), city: c0, state: s0 };
  pid = String(pid ?? '').trim();
  const empty = { base: null, crawl: null, live: { prices: null, search: null, ai: null, market: null, speed: null, reviews: null, themes: null, look: null, social: null, peers: null, tripadvisor: null, ads: null, gbp: null }, pending: false, limited: '', refused: '', identity: null };
  if (!target.hotel) return empty;
  // A name with no town and no picked place could be any of several hotels. Spend nothing: the page asks which.
  if (!target.city && !pid) return { ...empty, identity: { status: 'need-location' } };
  // The hotel as it was typed. Once its listing is known, `key` is that listing, so every way of typing one hotel
  // shares one set of readings (see one-hotel.mjs).
  const typed = scanKey(target);
  let key = typed;
  const started = Date.now();

  // Bright Data's slower readings run on between calls, so what was started is written down for the next one.
  const bright = provider().id === 'brightdata';
  if (bright) keepJobsIn(await store('bright-jobs-v1'));

  // A finished grading-API scan, if one is already cached there. It can hand us the hotel's website and
  // Google listing id, which saves a search. We never wait long for it.
  const old = await within(fetchAudit(target.hotel, target.city, target.state), 3000);
  const token = old?._meta?.booking_pricing?.identity?.hotel_identifier || '';

  // Why a search was turned down, if one was. Once that happens this call spends nothing more.
  let refused = '';
  const refuse = async (why, left) => { refused = why; if (why === 'monthly') await budgetAlert('out', left).catch(() => false); };
  let budget; // read once a call, however many readings ask
  const haveBudget = async () => {
    if (!hasKey()) return false;
    const other = beside();
    budget ??= Promise.all([searchesLeft(), other?.essential ? searchesLeft(other) : null, other?.essential && !pro ? keptForPro() : { searches: 0, credits: 0 }]).then(([left, lists, { searches: kept, credits }]) => {
      if (left != null && left < RESERVE + (provider().perGrade ?? PER_SCAN + provider().extraSearches) + credits) return refuse('monthly', left);
      if (lists != null && lists < other.perScan + kept) { refused = 'monthly'; return plainAlert(lists < other.perScan ? 'out' : 'kept', lists).catch(() => false); }
      return null;
    });
    await budget;
    return !refused;
  };
  // Starting a new hotel also has to fit under today's cap.
  const mayStart = async (partial) => {
    if (!(await haveBudget())) return false;
    // Part of its prices are in already: it was counted when it started.
    if (partial) return true;
    // The monthly re-scan has its own dollar cap (see netlify/lib/monthly.mjs), so the daily new-hotel cap doesn't apply.
    if (!monthly) {
      if (!(await takeSlot(typed, dailyCap()))) { await refuse('daily'); return false; }
    }
    countOnce('started', typed);
    return true;
  };

  // Round one: find the hotel and read its prices.
  const currency = localeOf(target.state).currency;
  const whole = (p) => p.done !== false && (p.currency ?? 'USD') === currency;
  // Prices already read today for this listing, whatever name was typed.
  const shared = async (k) => { const p = await cached(PRICES, k, { fresh: false }).catch(() => null); return p?.ok && whole(p) ? p : null; };
  const names = await store('hotel-keys-v1');
  const listedAs = (await names?.get(typed, { type: 'json' }).catch(() => null))?.key ?? '';
  let prices = listedAs ? await shared(listedAs) : null;
  if (prices) key = listedAs;
  else {
    prices = await cached(PRICES, typed, { fresh, allowed: mayStart, complete: whole, keep: settledMiss }, (had) => scanPrices({ ...target, token }, { had })).catch(() => null);
    const one = prices?.ok ? listingKey(target, prices.hotel) : '';
    if (one) {
      key = one;
      const same = await shared(one);
      if (same) prices = same;
      else if (fresh && whole(prices)) await (await store(PRICES))?.setJSON(one, prices).catch(() => null);
      if (fresh && one !== listedAs) await names?.setJSON(typed, { key: one, at: new Date().toISOString() }).catch(() => null);
    }
  }
  // Readings from before the listing was known are still under the typed name.
  const keys = key === typed ? [typed] : [key, typed];
  // The plan can run dry between checking what's left and asking: SerpApi says so in its answer.
  if (!prices?.ok && (prices?.errors ?? []).some((e) => /run out of searches/i.test(e))) await refuse('monthly', 0);
  const listed = ownSite(websiteOf(old ?? {})) || ownSite(prices?.hotel?.link);

  // Round two needs the website and star class from round one. If round one just spent real time,
  // return now and let the page's next call do it, so no single call runs long.
  let slow = Date.now() - started > 3500;
  let go = fresh && !slow;
  const known = !!prices?.ok;
  // The searches for the hotel's town. Cached by town for a week, so the second hotel in a town costs nothing here.
  const town = [slug(target.city), slug(target.state)].join('_');
  const asks = known && target.city ? marketQueries({ city: target.city, hotelClass: prices.hotel?.hotelClass ?? null }) : [];
  const listing = prices?.hotel?.token || token;
  // Read even when Google's hotel search can't find the hotel: a missing profile is the finding then.
  const profile = hasKey() ? cached('gbp-reads-v2', pid ? keys.map((k) => `${k}_${pid}`) : keys, { fresh: go, allowed: haveBudget, ttl: WEEK, keep: settledMiss }, () => googleProfile({ ...target, pid })).catch(() => null) : null;
  // Some hotels give their website on Maps and not on the hotel listing. Then everything about the site waits for Maps.
  const onMaps = listed ? null : await profile;
  // Maps through Bright Data can take 20 seconds and more. What else would start now waits for the page's next call.
  let held = false;
  if (bright && go && (onMaps?.error === 'working' || (onMaps?.ok && Date.now() - started > 12000))) { slow = held = true; go = false; }
  const site = listed || (onMaps?.ok && onMaps.found ? ownSite(onMaps.website) : '');
  const flagged = !!brandOf(site);
  // Rates in two currencies can't sit in one table. A reading from before a country was read in its own money is dropped.
  const inMoney = (r) => (r?.currency ?? 'USD') === (prices?.currency ?? 'USD');
  const [rivals0, crawl, search0, ai, reviews, ads, gbp, ...market] = await Promise.all([
    known && prices.area ? cached('rival-rates-v4', keys, { fresh: go, allowed: haveBudget, complete: inMoney }, () => rivalRates(prices, target)).catch(() => null) : null,
    // A flagged hotel's page is on its brand's website, which blocks readers like ours and which the hotel doesn't run: skip it.
    site && !flagged ? crawlFor(site, { fresh: go, about: target }).catch(() => null) : null,
    known ? cached('brand-searches-v3', keys, { fresh: go, allowed: haveBudget }, () => brandSearch({ ...target, site })).catch(() => null) : null,
    known ? cached('ai-answers-v3', keys, { fresh: go, allowed: haveBudget }, () => aiAnswer({ ...target, hotelClass: prices.hotel?.hotelClass ?? null })).catch(() => null) : null,
    known && listing ? cached('review-reads-v4', keys, { fresh: go, allowed: haveBudget }, async () => {
      const at = pid || (bright && (await profile)?.placeId) || '';
      if (bright && Date.now() - started > 15000) { held = true; return null; }
      return recentReviews({ token: listing, pages: process.env.ANTHROPIC_API_KEY && !skips('more-reviews') ? 2 : 1, place: at, total: prices.hotel?.reviews });
    }).catch(() => null) : null,
    known && adsOn() ? cached('ad-reads-v2', keys, { fresh: go, allowed: haveBudget, ttl: WEEK }, () => scanAds({ ...target, site: flagged ? '' : site })).catch(() => null) : null,
    profile,
    ...(asks.length ? [cached('market-searches-v2', `${town}_hotel-search`, { fresh: go, allowed: haveBudget, ttl: WEEK, complete: (x) => Array.isArray(x.rentals) }, () => townRanking(target, sampleNights(new Date(), localeOf(target.state).code)[0], { later: true, at: prices?.hotel })).catch(() => null)] : []),
    ...asks.map((query) => cached('market-searches-v2', `${town}_${slug(query)}`, { fresh: go, allowed: haveBudget, ttl: WEEK }, () => marketSearch({ ...target, query })).catch(() => null)),
  ]);
  // SerpApi, beside SearchApi, ran out during these readings. The grade goes on; the team should know.
  if (takeDry()) await plainAlert('out', 0).catch(() => false);
  const down = takeDown();
  if (down) await downAlert(down).catch(() => false);
  // The email, the monthly baseline and the admin ask without the picked place. Leave them the reading the page used,
  // or they'd grade the same hotel on less.
  if (fresh && pid && gbp?.ok) await (await store('gbp-reads-v2'))?.setJSON(key, gbp).catch(() => null);
  const rivals = rivals0 && inMoney(rivals0) ? rivals0 : null;
  const read = market.filter((m) => m?.ok);
  // An address that forwards to another domain: results and ads there are the hotel's own too.
  const search = flagged ? search0 : alsoMine(search0, crawl?.finalUrl ?? '');
  // Instagram and Facebook, once we know the hotel's own handles: linked from its site, or in a search for its name
  // under this hotel's own name.
  const about = { ...target, flagged };
  const handles = {
    instagram: crawl?.social?.instagram?.handle || profileIn(search?.results, 'instagram.com', about)?.handle || '',
    facebook: crawl?.social?.facebook?.handle || profileIn(search?.results, 'facebook.com', about)?.handle || '',
  };
  // The last readings: the comp set's followings and the hotel's Tripadvisor page. When this call has run a while
  // already, they wait for the page's next one.
  const late = Date.now() - started > 6000;
  const last = { fresh: go && !late, allowed: haveBudget, ttl: WEEK };
  // With Bright Data a call may have used up its time by now. Then these wait for the next one.
  const hold = bright && Date.now() - started > 10000;
  const [social, peers, tripadvisor] = await Promise.all([
    handles.instagram || handles.facebook
      ? cached('social-reads-v4', keys, { fresh: go && !hold, allowed: haveBudget, complete: (x) => x.done !== false, ttl: WEEK }, () => socialProfiles(handles)).catch(() => null) : null,
    // Only worth its searches when there is a following of the hotel's own to compare.
    handles.instagram && rivals?.ok ? peerReads(rivals, last) : null,
    known && !skips('tripadvisor') ? cached('tripadvisor-reads-v1', keys, last, () => tripadvisorPage({ ...target, address: prices.hotel?.address || gbp?.address || '', phone: prices.hotel?.phone || gbp?.phone || '' })).catch(() => null) : null,
  ]);
  const waiting = known && hasKey() && ((handles.instagram && rivals?.ok && !peers) || (!tripadvisor && !skips('tripadvisor')));
  const missing = (site && !flagged && !crawl) || (hasKey() && !gbp) || (known && hasKey() && ((prices.area && !rivals) || !search || !ai || (listing && !reviews) || (adsOn() && !ads) || read.length < asks.length + (asks.length ? 1 : 0)));
  // Those last readings are only worth another call when it will be a quick one. A search that failed, or a website
  // that didn't answer, is tried again on every call and would hold them up, and cost, each time.
  const quickNext = !missing && !(crawl && !crawl.ok && !crawl.elsewhere);
  // Asking again can't help once we've stopped spending.
  const working = takeWorking() || held;
  const unfinished = working || (hold && go && !social && !!(handles.instagram || handles.facebook));
  const pending = fresh && !refused && !down && (unfinished || prices?.done === false || (slow && missing) || (go && late && waiting && quickNext));

  // Page speed is read from cache only: the run is too slow for this call (see /api/speed).
  const speed = site && !flagged && !crawl?.elsewhere ? await speedFor(crawl?.finalUrl || site).catch(() => null) : null;

  // Review themes likewise: read from cache here, built on the side by /api/themes.
  const themes = reviews?.ok ? await themesFor(key, reviews.reviews).catch(() => null) : null;
  // The photo and positioning read likewise: cache only here, built on the side by /api/look.
  const look = await lookFor(key, null, target).catch(() => null);

  // Identity: the hotel listing (prices, comp set, reviews) and the Maps place (what the visitor picked)
  // must be one property. On a conflict no grade is made; the page asks the visitor to pick the hotel.
  const lh = prices?.hotel;
  const identity = {
    ...matchIdentity(lh ? { name: lh.name, lat: lh.lat, lng: lh.lng, link: lh.link, phone: lh.phone } : null,
      gbp?.ok && gbp.found ? { name: gbp.name, lat: gbp.lat, lng: gbp.lng, website: gbp.website, phone: gbp.phone } : null),
    name: lh?.name ?? gbp?.name ?? target.hotel, address: lh?.address || gbp?.address || '',
    lat: lh?.lat ?? gbp?.lat ?? null, lng: lh?.lng ?? gbp?.lng ?? null,
    token: lh?.token ?? '', placeId: gbp?.placeId ?? (pid || null), website: site || ownSite(gbp?.website),
    asked: target.hotel,
  };
  const conflict = identity.status === 'conflict';
  const base = !conflict && (prices?.ok || crawl?.ok) ? {
    hotelName: target.hotel, city: target.city, state: target.state, categories: {},
    _meta: { ownScan: true, generatedAt: prices?.fetchedAt ?? crawl?.fetchedAt ?? new Date().toISOString() },
  } : null;
  return { key, identity, base, crawl, live: { prices, rivals: rivals?.ok ? rivals : null, search, ai, market: read.length ? { asked: asks, readings: read } : null, speed, reviews, themes, look, social: social?.ok ? social : null, peers, tripadvisor: tripadvisor?.ok ? tripadvisor : null, ads: ads?.ok ? ads : null, gbp: gbp?.ok ? gbp : null }, pending, ...(working ? { working } : {}), limited: prices?.ok ? '' : refused, refused };
}
