// Price collector. Reads what Google's hotel search shows for one hotel on three
// stays (a midweek night, a Friday-to-Sunday weekend and a midweek night further out), and the lowest rate shown for
// the hotels around it on the first night. Read-only: it never opens a booking.
//
// What it can't see: whether two sites are selling the same room, and fees a
// site adds after the first price. The report says so wherever a gap is shown.

import { beside, provider, search } from './serpapi.mjs';
import { pickSet } from '../shared/compset.mjs';
import { googleFor, isHoliday, localeOf, placeOf, withCountry } from '../shared/locale.mjs';

const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Whether Google's listing name and the name the visitor typed are plausibly the same hotel. */
export function sameHotel(found, asked) {
  const words = (s) => norm(s).split(' ').filter((w) => w.length > 1 && !['the', 'hotel', 'hotels', 'resort', 'resorts', 'and', 'by', 'inn', 'suites', 'spa'].includes(w));
  const f = words(found), a = words(asked);
  if (!f.length || !a.length) return norm(found) === norm(asked);
  const shared = a.filter((w) => f.includes(w)).length;
  if (!(shared >= Math.ceil(Math.min(a.length, f.length) / 2) && shared >= 1)) return false;
  // "Halepuna Waikiki by Halekulani" is a different hotel from "Halekulani": in "X by Brand",
  // a match on the brand alone doesn't count. At least one asked word must be in the part before "by".
  const parts = norm(found).split(/\s+by\s+/);
  if (parts.length > 1) {
    const core = words(parts[0]);
    if (core.length && !a.some((w) => core.includes(w))) return false;
  }
  return true;
}

/** The words that tell one hotel's name from another's, without the kind of place, the town or a brand's collection. */
const nameCore = (s, town) => {
  const w = [...new Set(norm(String(s ?? '').replace(/,.*$|\b\w+ collection\b.*$/i, '')).split(' ').filter((x) => x.length > 1 && !['the', 'hotel', 'hotels', 'boutique', 'and', 'spa'].includes(x)))].sort();
  const places = norm(town).split(' ');
  const own = w.filter((x) => !places.includes(x));
  return (own.length ? own : w).join(' ');
};
const metresApart = (a, b) => {
  if ([a.lat, a.lng, b.lat, b.lng].some((x) => x == null)) return Infinity;
  const rad = Math.PI / 180;
  return 6371000 * Math.hypot((b.lat - a.lat) * rad, (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad));
};
/** A listing with no star class, rating, reviews or rates: often a hotel's café or restaurant, listed apart from the hotel. */
const bareListing = (stays) => {
  const read = stays.filter((n) => n?.ok);
  const h = read[0]?.hotel;
  return !!h && h.hotelClass == null && h.rating == null && !h.reviews && read.every((n) => !n.rates.length);
};
/**
 * The hotel's real listing among the hotels nearby, when the one Google matched by name is bare. It has to carry the
 * same name, sit on the same spot and have reviews, so a neighbour or a sister property is never taken for it.
 */
const fullListing = (matched, { hotel, city, state }, nearby) => {
  const town = [city, state].filter(Boolean).join(' ');
  const want = nameCore(hotel, town);
  return nearby.find((h) => want && h.token && h.token !== matched.token && h.reviews > 0 && nameCore(h.name, town) === want && metresApart(h, matched) <= 250) ?? null;
};

/**
 * The three stays we price: one night on the first Tuesday three weeks out; two nights, Friday to Sunday, on the
 * first weekend five weeks out; and one night on the first Wednesday ten weeks out. A real weekend guest books both
 * nights, and some hotels only sell a weekend with a two-night minimum, so a lone Saturday can read as sold out.
 * The last one shows whether prices line up for a guest who books well ahead.
 */
export function sampleNights(today = new Date(), country = 'US') {
  const base = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const next = (from, weekday) => { let d = from; while (d.getUTCDay() !== weekday) d = addDays(d, 1); return d; };
  // Step past holiday periods a week at a time: a holiday rate says little about an ordinary week.
  // Every night of the stay has to be clear, not just the first.
  const clear = (d, nights) => {
    const hit = (x) => Array.from({ length: nights }, (_, i) => addDays(x, i)).some((n) => isHoliday(n, country));
    let x = d; for (let i = 0; i < 6 && hit(x); i++) x = addDays(x, 7); return x;
  };
  const tue = clear(next(addDays(base, 21), 2), 1);
  const fri = clear(next(addDays(base, 35), 5), 2);
  const wed = clear(next(addDays(base, 70), 3), 1);
  return [
    { kind: 'midweek', nights: 1, checkIn: iso(tue), checkOut: iso(addDays(tue, 1)) },
    { kind: 'weekend', nights: 2, checkIn: iso(fri), checkOut: iso(addDays(fri, 2)) },
    { kind: 'later', nights: 1, checkIn: iso(wed), checkOut: iso(addDays(wed, 1)) },
  ];
}

const money = (o) => { const n = o?.extracted_lowest ?? o?.extracted_display_price; return typeof n === 'number' && n > 0 ? n : null; };
const preTax = (o) => { const n = o?.extracted_before_taxes_fees; return typeof n === 'number' && n > 0 ? n : null; };
// The whole stay as Google prices it (total_rate), kept beside the nightly rate. On a two-night stay
// the total is what a guest pays and what parity is judged on; the nightly figure is an average.
const stayTotal = (o) => ({ total: money(o?.total_rate), totalBeforeTax: preTax(o?.total_rate) });

/** Until when a seller's own rate can be cancelled free, as Google words it: "Jan 4, 6:00 PM". '' when it gives no date. */
const cancelBy = (p) => (p.free_cancellation === true && p.free_cancellation_until_date ? [p.free_cancellation_until_date, p.free_cancellation_until_time].map((x) => String(x ?? '').trim().slice(0, 20)).filter(Boolean).join(', ') : '');

export function rateRows(d) {
  const seen = new Map();
  const take = (p, featured) => {
    if (!p?.source) return;
    const rate = money(p.rate_per_night);
    if (rate == null) return;
    const roomCancel = (p.rooms ?? []).some((r) => (r.rates ?? []).some((x) => x.free_cancellation));
    const row = {
      source: String(p.source).slice(0, 80), rate,
      beforeTax: p.rate_per_night?.extracted_before_taxes_fees ?? null,
      ...stayTotal(p),
      official: p.official === true,
      freeCancel: p.free_cancellation === true || roomCancel ? true : p.free_cancellation === false ? false : null,
      // What Google says of the rate shown, and only of that one: a dearer room can have other terms. This is what
      // the report compares between sites. `freeCancel` above asks whether any rate at all can be cancelled.
      sellerCancel: typeof p.free_cancellation === 'boolean' ? p.free_cancellation : null,
      freeCancelBy: cancelBy(p),
      featured,
      // The rooms this site lists, when Google shows them: what lets us compare the same room across sites.
      rooms: (p.rooms ?? []).map((r) => ({ name: String(r.name ?? '').slice(0, 80), rate: money(r.rate_per_night), beforeTax: r.rate_per_night?.extracted_before_taxes_fees ?? null, ...stayTotal(r) })).filter((r) => r.name && r.rate != null).slice(0, 10),
    };
    const k = norm(row.source);
    const old = seen.get(k);
    if (!old) seen.set(k, row);
    else seen.set(k, { ...(row.rate < old.rate ? row : old), rooms: old.rooms.length ? old.rooms : row.rooms, official: old.official || row.official, freeCancel: old.freeCancel || row.freeCancel || (old.freeCancel ?? row.freeCancel) });
  };
  (d.featured_prices ?? []).forEach((p) => take(p, true));
  (d.prices ?? []).forEach((p) => take(p, false));
  return [...seen.values()].sort((a, b) => a.rate - b.rate);
}

function rooms(d) {
  const own = (d.featured_prices ?? []).find((p) => p.official === true);
  return (own?.rooms ?? []).map((r) => ({ name: String(r.name ?? '').slice(0, 80), rate: money(r.rate_per_night) })).filter((r) => r.name && r.rate != null).slice(0, 8);
}

const details = (d) => ({
  name: d.name ?? '', token: d.property_token ?? '', address: d.address ?? '', phone: d.phone ?? '', link: d.link ?? '',
  hotelClass: d.extracted_hotel_class ?? null, rating: d.overall_rating ?? null, reviews: d.reviews ?? null,
  lat: d.gps_coordinates?.latitude ?? null, lng: d.gps_coordinates?.longitude ?? null,
  // The listing itself, from the same response: no extra search.
  description: String(d.description ?? '').slice(0, 600),
  checkIn: d.check_in_time ?? '', checkOut: d.check_out_time ?? '',
  photos: Array.isArray(d.images) ? d.images.length : null,
  // A few of the listing's own photo thumbnails, for the scan screen.
  images: (Array.isArray(d.images) ? d.images : []).map((i) => i?.thumbnail).filter((u) => typeof u === 'string' && u.startsWith('https://')).slice(0, 6),
  // Full-size listing photos, for the photo read.
  originals: (Array.isArray(d.images) ? d.images : []).map((i) => i?.original_image).filter((u) => typeof u === 'string' && u.startsWith('https://')).slice(0, 14),
  amenities: Array.isArray(d.amenities) ? d.amenities.slice(0, 60) : [],
  stars: (Array.isArray(d.ratings) ? d.ratings : []).slice(0, 5).map((r) => ({ stars: r.stars, count: r.count })).filter((r) => r.stars >= 1 && r.count >= 0),
  // Google's own grouping of what reviewers mention, counted across every review it holds.
  topics: (Array.isArray(d.reviews_breakdown) ? d.reviews_breakdown : []).slice(0, 14).map((t) => ({ name: String(t.name ?? '').slice(0, 40), mentions: t.total_mentioned ?? 0, positive: t.positive ?? 0, negative: t.negative ?? 0 })).filter((t) => t.name && t.mentions > 0),
  // Ratings Google shows from other review sites. The sample review text it attaches is not kept.
  otherSites: (Array.isArray(d.other_reviews) ? d.other_reviews : []).slice(0, 6).map((o) => ({ source: String(o.source ?? '').slice(0, 40), rating: o.source_rating?.score != null ? Math.round(o.source_rating.score * 10) / 10 : null, max: o.source_rating?.max_score ?? null, reviews: o.reviews ?? null })).filter((o) => o.source),
  locationRating: d.location_rating ?? null,
  ecoCertified: d.eco_certified ?? null,
  typical: d.typical_price_range ? { low: d.typical_price_range.extracted_lowest ?? null, high: d.typical_price_range.extracted_highest ?? null } : null,
});

const listRow = (p) => ({
  name: p.name ?? '', token: p.property_token ?? '', type: p.type ?? '',
  rate: money(p.rate_per_night), rating: p.overall_rating ?? null, reviews: p.reviews ?? null, link: p.link ?? '',
  hotelClass: p.extracted_hotel_class ?? null,
  lat: p.gps_coordinates?.latitude ?? null, lng: p.gps_coordinates?.longitude ?? null,
  amenities: Array.isArray(p.amenities) ? p.amenities.slice(0, 40) : [],
  // A line of Google's own description, for the comp set's type signals (resort, beachfront, all-suite).
  description: String(p.description ?? '').slice(0, 200),
});

/** Google's hotel search as a guest in the hotel's own country sees it, in that country's money. */
const common = (state) => ({ engine: 'google_hotels', adults: '2', currency: localeOf(state).currency, ...googleFor(state) });

/** Whether the hotel's details are missing because only Bright Data's stays were read. */
const noDetails = (first, ...rest) => !first.ok && rest.some((n) => n.ok && n.by === 'brightdata');
const unread = (first, searches) => ({ ok: false, done: first.error !== 'timeout', fetchedAt: new Date().toISOString(), hotel: null, nights: [], area: null, errors: [first.error], searches });

/** Google says which seller is the hotel itself; Bright Data doesn't. So its stays take that from the first one, when SerpApi read it. */
function sameSellers(first, stay) {
  if (stay?.by !== 'brightdata' || first?.by !== 'serpapi') return stay;
  const own = new Set(first.rates.filter((r) => r.official).map((r) => norm(r.source)));
  // Spelled another way on this one, it's still told from the names.
  return stay.rates.some((r) => own.has(norm(r.source))) ? { ...stay, rates: stay.rates.map((r) => ({ ...r, official: own.has(norm(r.source)) })) } : stay;
}

/** Rates for one hotel on one stay (one night or more; the stay says how many). Pass the property token when known; otherwise it searches by name. `noCache` skips the search provider's own one-hour copy, for a second look at a rate. `ratesOnly` is for a hotel whose details aren't needed: Bright Data can answer that. `later` is for a caller that can come back: a page that isn't in yet fails with 'working', and is there or asked for again next time. */
export async function nightQuote({ token, hotel, city, state, noCache = false }, night, { ratesOnly = false, later = false } = {}) {
  const params = { ...common(state), ...(noCache ? { no_cache: 'true' } : {}), check_in_date: night.checkIn, check_out_date: night.checkOut };
  let r = await search(token ? { ...params, property_token: token } : { ...params, q: [hotel, city, state].filter(Boolean).join(', ') }, { hints: { ratesOnly, later } });
  let searches = r.ok ? 1 : 0, listed = null;
  // A name search can come back as a list. Take the closest name and read its details.
  if (r.ok && !r.data.property_token && Array.isArray(r.data.properties)) {
    const want = norm(hotel);
    const pick = r.data.properties.find((p) => norm(p.name) === want) ?? r.data.properties.find((p) => norm(p.name).includes(want) || want.includes(norm(p.name)))
      // SearchApi always answers a name with a list, so this is where Google's own match would have been taken.
      ?? (provider().id === 'searchapi' ? r.data.properties.find((p) => sameHotel(p.name, hotel)) : undefined);
    if (!pick?.property_token) return { ...night, ok: false, error: 'not-found', rates: [], searches };
    r = await search({ ...params, property_token: pick.property_token });
    searches += r.ok ? 1 : 0;
    listed = pick;
  }
  if (!r.ok) return { ...night, ok: false, error: r.error, rates: [], searches };
  // SearchApi can leave a hotel's amenities off its own page and still give them in the list.
  const d = provider().id === 'searchapi' && !r.data.amenities?.length && listed?.amenities ? { ...r.data, amenities: listed.amenities } : r.data;
  return { ...night, ok: true, error: '', hotel: details(d), rates: rateRows(d), rooms: rooms(d), searches, ...(beside() ? { by: r.by, ...(r.instead ? { instead: r.instead } : {}) } : {}) };
}

/** 1 when SerpApi answered beside another provider: those are counted apart. */
const plainly = (r) => (beside() && r.by === 'serpapi' ? 1 : 0);

/** Lowest rate shown for hotels around this one on one night. One search. `sure` goes straight to SerpApi, when there's no time for a second try; `at` is the hotel, to tell a list of another place. Pass a star class to list only that class. */
export async function areaQuotes({ hotel, city, state, address = '' }, night, hotelClass = null, { sure = false, at = null } = {}) {
  // Anchored on the hotel's street address once we know it. A name alone can land on another town:
  // "hotels near Hotel Emma" without a city once returned a lodge and a budget inn hundreds of miles away.
  const q = `hotels near ${address || [hotel, city, state].filter(Boolean).join(', ')}`;
  const cls = hotelClass != null ? Math.round(hotelClass) : null;
  const r = await search({ ...common(state), check_in_date: night.checkIn, check_out_date: night.checkOut, q, ...(cls >= 2 && cls <= 5 ? { hotel_class: String(cls) } : {}) }, { hints: { list: true, sure, at } });
  if (!r.ok) return { ...night, ok: false, error: r.error, hotels: [], searches: 0, plain: 0 };
  const hotels = (r.data.properties ?? []).map(listRow).filter((h) => h.name && h.type !== 'vacation rental');
  return { ...night, ok: true, error: '', hotels, searches: 1, plain: plainly(r) };
}

/** The town a hotel is in: as typed, or read from its street address ("136 E Grayson St, San Antonio, TX 78215"). */
export function townOf({ city, state }, address = '') {
  if (city) return [city, state].filter(Boolean).join(', ');
  if (state) address = withCountry(address, localeOf(state));
  if (localeOf(placeOf(address).state).code !== 'US') { const p = placeOf(address); return [p.city, p.state].filter(Boolean).join(', '); }
  const parts = String(address).split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 3) return '';
  const st = parts[parts.length - 1].replace(/\s*\d{5}(-\d{4})?$/, '').trim();
  const town = parts[parts.length - 2];
  return /^(usa|united states)$/i.test(st) ? (parts.length >= 4 ? `${parts[parts.length - 3]}, ${town.replace(/\s*\d{5}.*$/, '')}` : '') : `${town}, ${st}`;
}

/**
 * Hotels of this star class and the one below, anywhere in the town. One search. For a hotel whose neighbours
 * aren't its peers. The class below is included because Google rates many true luxury peers a star lower
 * (Hotel Emma is 5-star; Hotel Valencia and Omni La Mansión are 4), and the comp set accepts a star either way.
 */
export async function classInTown(town, night, hotelClass, state = '', { sure = false, at = null } = {}) {
  const cls = Math.round(hotelClass);
  if (!town || !(cls >= 2 && cls <= 5)) return { ok: false, error: 'no-town', hotels: [], searches: 0, plain: 0 };
  const r = await search({ ...common(state), check_in_date: night.checkIn, check_out_date: night.checkOut, q: `hotels in ${town}`, hotel_class: [cls - 1, cls].filter((c) => c >= 2).join(',') }, { hints: { list: true, sure, at } });
  if (!r.ok) return { ok: false, error: r.error, hotels: [], searches: 0, plain: 0 };
  return { ok: true, hotels: (r.data.properties ?? []).map(listRow).filter((h) => h.name && h.type !== 'vacation rental'), searches: 1, plain: plainly(r) };
}

/** Google's own hotel search for a town, in the order it lists them. One search, shared by every hotel in the town. */
export async function townRanking({ city, state }, night, { later = false, at = null } = {}) {
  const query = `hotels in ${[city, state].filter(Boolean).join(', ')}`;
  const r = await search({ ...common(state), check_in_date: night.checkIn, check_out_date: night.checkOut, q: query }, { hints: { list: true, later, at } });
  if (!r.ok) return { ok: false, error: r.error, query, searches: 0 };
  const all = (r.data.properties ?? []).filter((p) => !p.sponsored).map(listRow).filter((h) => h.name);
  // Left out of the ranking, but kept by id: a condo hotel filed here isn't missing from Google.
  const rentals = all.filter((h) => h.type === 'vacation rental' && h.token).map((h) => h.token);
  const list = all.filter((h) => h.type !== 'vacation rental')
    .map((h, i) => ({ position: i + 1, name: h.name, token: h.token || '', rating: h.rating, reviews: h.reviews, hotelClass: h.hotelClass }));
  return { ok: list.length >= 5, error: list.length >= 5 ? '' : 'thin', searches: 1, ...(beside() ? { by: r.by, ...(r.instead ? { instead: r.instead } : {}) } : {}), kind: 'hotels', query, checkedAt: new Date().toISOString(), night: night.checkIn, list, rentals };
}

/**
 * The full price reading for one hotel. Up to six searches when the token is known: three stays, the hotels nearby,
 * and up to two more for hotels of its class. Up to three more when Google's match turns out to be a bare listing.
 * `had` is a reading of today's that lacks a stay: only that stay is asked for then.
 */
export async function scanPrices(target, { today = new Date(), had = null } = {}) {
  const { code, currency } = localeOf(target.state);
  // The page waits 45 seconds for a call. Once this much is gone, the lists that come last are asked of SerpApi, which is quicker.
  const started = Date.now(), hurried = () => ({ sure: Date.now() - started > 20000 });
  const [n1, n2, n3] = sampleNights(today, code);
  // The stays after the first can wait for the scan's next call: their pages are Bright Data's slowest.
  const stay = (token, n, i) => nightQuote({ ...target, token }, n, { ratesOnly: i > 0, later: i > 0 });
  const stays = (token) => Promise.all([n1, n2, n3].map((n, i) => stay(token, n, i)));
  /** The hotels around it, widened to its own class where there are too few. */
  const around = async (first, ownRates) => widen(await areaQuotes({ ...target, address: first?.address ?? '' }, n1, null, { at: first }), first, ownRates);
  const widen = async (area, hotel, ownRates) => {
    // A comp set compares like with like, so it needs hotels in this hotel's star class. The plain
    // "hotels near" search mixes classes; when it returns fewer than four in this class, ask Google
    // for this class only (one more search) and add those hotels to the list.
    const cls = hotel?.hotelClass ?? null;
    if (cls == null || !area.ok) return area;
    const add = (more) => {
      area.searches += more.searches;
      area.plain += more.plain;
      if (!more.ok) return;
      const have = new Set(area.hotels.map((h) => h.name.toLowerCase()));
      area.hotels = [...area.hotels, ...more.hotels.filter((h) => !have.has(h.name.toLowerCase()))];
    };
    const inClass = area.hotels.filter((h) => h.hotelClass != null && Math.abs(h.hotelClass - cls) <= 0.5).length;
    if (inClass < 4) add(await areaQuotes({ ...target, address: hotel.address }, n1, cls, { ...hurried(), at: hotel }));
    // Still no comp set from the neighbourhood (a luxury hotel among budget ones, like Hotel Emma, or a
    // resort on its own, like The Broadmoor): look for its class across the whole town. One more search,
    // spent only then. The comp set's own rules still decide who qualifies.
    const own = ownRates.map((r) => r.rate).filter((r) => r > 0);
    const peers = area.hotels.filter((h) => h.rating != null && h.reviews > 0 && !sameHotel(h.name, hotel.name) && !sameHotel(h.name, target.hotel));
    if (!pickSet(hotel, own.length ? Math.min(...own) : null, peers)) {
      const town = await classInTown(townOf(target, hotel.address), n1, cls, target.state, { ...hurried(), at: hotel });
      add(town);
      if (town.ok) area.townSearch = true;
    }
    return area;
  };
  let a, b, c, area;
  const was = had?.ok && (had.currency ?? 'USD') === currency && had.area && had.hotel?.token && had.nights?.[0]?.ok && [n1, n2, n3].every((n, i) => had.nights[i]?.checkIn === n.checkIn) ? had : null;
  if (was) {
    [a, b, c] = await Promise.all(was.nights.map((n, i) => (n.ok ? { ...n, hotel: was.hotel, searches: 0 } : stay(was.hotel.token, [n1, n2, n3][i], i))));
    area = { ok: true, ...was.area, searches: 0, plain: 0 };
  } else if (target.token) {
    const all = [n1, n2, n3].map((n, i) => stay(target.token, n, i));
    // The lists need only the first stay, so they don't wait for the slower ones.
    const near = all[0].then((x) => (x.ok && sameHotel(x.hotel.name, target.hotel) && !bareListing([x]) ? around(x.hotel, x.rates) : null)).catch(() => null);
    [a, b, c] = await Promise.all(all);
    // Only the first stay's answer carries the hotel's details when Bright Data reads the others. Without it there's nothing to grade.
    if (noDetails(a, b, c)) return unread(a, b.searches + c.searches);
    // A stored listing id can point at the wrong hotel (a sister property, say). If Google's name for it
    // isn't the hotel asked for, drop the id and find the hotel by name instead.
    const got = [a, b, c].find((n) => n.ok)?.hotel?.name;
    if (got && !sameHotel(got, target.hotel)) {
      const retry = await scanPrices({ ...target, token: '' }, { today });
      return { ...retry, searches: retry.searches + a.searches + b.searches + c.searches, ignoredToken: got };
    }
    area = await near;
    if (!area) area = await areaQuotes({ ...target, address: [a, b, c].find((n) => n.ok)?.hotel?.address ?? '' }, n1, null, { at: [a, b, c].find((n) => n.ok)?.hotel });
    else area.widened = true;
  } else {
    // No listing id yet: find the hotel by name first, and spend nothing more unless Google's match is this hotel.
    a = await nightQuote(target, n1);
    if (!a.ok || !a.hotel?.token || !sameHotel(a.hotel.name, target.hotel)) {
      return { ok: false, done: true, fetchedAt: new Date().toISOString(), hotel: null, nights: [], area: null, errors: [a.ok ? 'name-mismatch' : a.error], matched: a.hotel?.name ?? '', searches: a.searches };
    }
    const rest = () => [stay(a.hotel.token, n2, 1), stay(a.hotel.token, n3, 2)];
    if (bareListing([a])) {
      // Look around before spending the other stays on a listing that may not be the hotel's own.
      area = await areaQuotes({ ...target, address: a.hotel.address }, n1, null, { at: a.hotel });
      if (!(area.ok && fullListing(a.hotel, target, area.hotels))) [b, c] = await Promise.all(rest());
    } else {
      [b, c, area] = await Promise.all([...rest(), around(a.hotel, a.rates)]);
      area.widened = true;
    }
  }
  const matched = [a, b, c].find((n) => n?.ok)?.hotel;
  const better = !was && area.ok && bareListing([a, b, c]) ? fullListing(matched, target, area.hotels) : null;
  if (better) {
    const spent = [a, b, c].reduce((n, x) => n + (x?.searches ?? 0), 0);
    [a, b, c] = await stays(better.token);
    a.searches += spent;
    if (noDetails(a, b, c)) return unread(a, a.searches + b.searches + c.searches + area.searches);
  }
  [b, c] = [b, c].map((n) => sameSellers(a, n));
  const first = [a, b, c].find((n) => n.ok);
  if (!was && !area.widened && first) area = await widen(area, first.hotel, a.ok ? a.rates : []);
  // The third stay adds to the sample. If only that one times out, the reading stands without it: reading
  // everything again would cost five searches to win back one. One that's still to come is waited for.
  const timedOut = [a, b, area].some((x) => !x.ok && x.error === 'timeout') || [b, c].some((x) => x.error === 'working');
  const errors = [a, b, c, area].filter((x) => !x.ok).map((x) => x.error);
  return {
    ok: !!first,
    done: !timedOut,
    // As old as its oldest part.
    fetchedAt: was?.fetchedAt ?? new Date().toISOString(),
    source: 'Google hotel search',
    // Every rate in this reading is in this currency.
    currency,
    hotel: first?.hotel ?? null,
    nights: [a, b, c].map(({ hotel: _h, ...n }) => n),
    area: area.ok ? { checkIn: area.checkIn, hotels: area.hotels, townSearch: !!area.townSearch } : null,
    errors,
    searches: (was?.searches ?? 0) + a.searches + b.searches + c.searches + area.searches,
    ...(beside() ? { plainSearches: (was?.plainSearches ?? 0) + [a, b, c].reduce((n, x) => n + (x.by === 'serpapi' ? x.searches : 0), 0) + area.plain } : {}),
  };
}
