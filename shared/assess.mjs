// hotelgrader assessment, methodology v2.
//
// Turns one scan from the grading API into the report's three judgments:
//   1. an execution grade, weighted by commercial importance,
//   2. a guest-choice comparison against the hotels in the comp set,
//   3. a short list of improvement priorities.
//
// Rules this file holds itself to:
//   - Importance is given to eleven commercial functions first (WEIGHTS, 100
//     points). Checks inside a function split that function's points, so adding
//     small checks never makes a function count for more.
//   - Every check is scored from a fact the scan observed. A check with no
//     evidence is "unknown": it earns nothing and costs nothing, and it lowers
//     the function's coverage instead of its score.
//   - A basic nearly every hotel passes earns half its points when passed and costs all of them when failed
//     (countsFor in checks.mjs). Coverage still counts its full points.
//   - A check we have never built carries no points. It is listed as not assessed yet, so a full read of a
//     hotel reads as full, and a low coverage always means we failed to see something this time.
//   - A few checks are shown and never graded ("shownOnly"): what can be read from outside is partial, or a hotel
//     can have a fair reason for it. They carry no points either.
//   - What each check is called, what it is worth and who can fix it live in checks.mjs.
//   - Each underlying issue has one owner. A missing page title counts under
//     brand, not again under search.
//   - Two basics sit outside the 100 points: a website or booking engine with no working secure connection takes
//     points off the total (safety.mjs). Everything else about site safety is shown and never scored.
//   - Nothing here reads the API's own scores or its generated advice.
//
// Plain JavaScript so the page (Vite) and the email function (Netlify) run the
// same code. Types are in assess.d.mts.

import { pickSet, MIN_SET } from './compset.mjs';
import { brandOf, softBrandOf, BRAND_RUN_PARTS, BRAND_RUN_CHECKS } from './brands.mjs';
import { CHECKS, FIXES, countsFor } from './checks.mjs';
import { digits, leadsHome, markupTypes, namedIn, namesHotel, ownResults, ownSite, profileIn, sameNumber, siteOf } from './match.mjs';
import { basics, safetyRows } from './safety.mjs';
import { compareListings } from './listing.mjs';
import { readPhotos, siteImages } from './photos.mjs';
import { localeOf, moneyIn, parityChannels, regionOf } from './locale.mjs';

export const METHOD_VERSION = '2.13';

/** Importance of each function, in points out of 100. Heaviest first: the report and the methodology page list them in this order. */
export const FUNCTIONS = [
  { key: 'rates', name: 'Rates and offer', short: 'Rates', weight: 20,
    covers: 'Whether your direct rate shows where guests compare prices, and whether Booking.com, Expedia and Priceline (Agoda outside North America) sell the same room at the same rate on three sampled stays: a midweek night, a two-night weekend, and a midweek night about ten weeks out. Cancellation terms and taxes and fees are compared where Google gives them, and shown without a grade.',
    notYet: 'Fees a site adds only at checkout.' },
  { key: 'booking', name: 'Website and booking path', short: 'Booking', weight: 19,
    covers: 'Whether a guest can get from your listing to your site to a booking engine that answers, on a usable date, on a phone. What the engine’s first page tells a guest is shown without a grade.',
    notYet: 'Choosing a room, guest details and checkout inside the booking engine.' },
  { key: 'reputation', name: 'Reputation', short: 'Reputation', weight: 14,
    covers: 'Ratings, review volume against your comp set, what guests keep saying, and whether management replies.',
    notYet: 'Booking.com and Expedia review scores.' },
  { key: 'discovery', name: 'Search and local discovery', short: 'Search', weight: 12,
    covers: 'Whether your own site wins a search for your name, where Google’s hotel list for your town places you, and whether the page is built so search engines can read it.',
    notYet: 'Searches for a kind of stay, such as “boutique hotel near the beach”.' },
  { key: 'profiles', name: 'Profiles and listings', short: 'Profiles', weight: 10,
    covers: 'Your Google profile, your presence in Google’s hotel prices, and the main review and booking sites. Whether your name, address, phone and check-in times agree across Google, Tripadvisor and your own site is shown without a grade.',
    notYet: 'Whether room and amenity details are right on each listing. Apple Maps, Bing and ChatGPT business profiles.' },
  { key: 'media', name: 'Photos and media', short: 'Photos', weight: 10,
    covers: 'What the first photos on your Google listing and your website show, whether any look blurry, dark or cluttered, whether your site’s photos load at a sensible size, how many there are and how old the files are, and whether there is video.',
    notYet: 'Whether every room type has its own photos.' },
  { key: 'social', name: 'Social presence', short: 'Social', weight: 5,
    covers: 'Whether the hotel has Facebook and Instagram profiles, whether Instagram is posted to regularly, how its following compares with your comp set’s, and whether the profiles send guests to your own site.',
    notYet: 'Replies to comments and messages.' },
  { key: 'speed', name: 'Page speed', short: 'Speed', weight: 4,
    covers: 'A lab test of your home page on a phone and on a desktop, and what Chrome measured for real visitors when there are enough of them.',
    notYet: 'Pages other than the home page.' },
  { key: 'brand', name: 'Brand clarity', short: 'Brand', weight: 3,
    covers: 'Whether your name is used the same way on your site and your listing, and whether your home page tells a guest who the hotel suits and why to pick it.',
    notYet: 'Pages beyond the home page.' },
  { key: 'contact', name: 'Guest communication', short: 'Email', weight: 2,
    covers: 'Whether your home page gives guests a phone number, a way to write, and a way to join your email list.',
    notYet: 'Your email programme itself: pre-arrival, post-stay, win-back and results. It’s private and can’t be scored from outside.' },
  { key: 'ai', name: 'AI visibility (sampled)', short: 'AI', weight: 1,
    covers: 'Whether AI assistants named the hotel for the questions we asked.',
    notYet: 'A wider set of guest questions and assistants.' },
];

export const CUTOFFS = [[95, 'A+'], [90, 'A'], [85, 'B+'], [80, 'B'], [75, 'C+'], [70, 'C'], [65, 'D+'], [60, 'D']];

export function letterFor(score) {
  if (score == null) return '-';
  for (const [min, l] of CUTOFFS) if (score >= min) return l;
  return 'F';
}

/** Below this share of the assessment (by importance) we don't print a letter. */
export const MIN_COVERAGE = 0.6;
/** A part worth this many points or more that went mostly unread makes the grade a partial one. */
export const BIG_PART = 10;

/** The fewest hotels in the comp set whose Instagram following has to be known before we compare one with it. */
const MIN_FOLLOWED = 3;

/** For a check that looks for English words, on a page written in another language. */
const OTHER_LANGUAGE = 'Your home page isn’t in English, and this check looks for English words, so we couldn’t tell. Not scored.';

// ---------- helpers ----------

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const sameName = (a, b) => !!a && !!b && norm(a) === norm(b);
/** Looser match for hotel names from two sources: ignores "hotel", "the", "resort" and trademark marks. */
const core = (s) => norm(s).replace(/\b(the|hotel|hotels|resort|resorts|by|and|a|an)\b/g, ' ').replace(/\s+/g, ' ').trim();
const likeName = (a, b) => {
  const x = core(a).split(' ').filter(Boolean), y = core(b).split(' ').filter(Boolean);
  if (!x.length || !y.length) return false;
  if (x.join(' ') === y.join(' ')) return true;
  // One name wholly inside the other, and at least two distinguishing words long ("waikiki" alone matches half the island).
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 2 && short.every((w) => long.includes(w));
};
const n0 = (n) => Number(n).toLocaleString('en-US');
/** "1 review", "1,204 reviews". */
const nOf = (n, one) => `${n0(n)} ${one}${Number(n) === 1 ? '' : 's'}`;
/** The first sentence or two of a finding, for the summary at the top of the report. */
const gist = (text, room = 170) => {
  const parts = String(text ?? '').match(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]*(?:\s+|$)/g) ?? [];
  let out = '';
  for (const p of parts) { if (out && (out + p).trim().length > room) break; out += p; }
  return out.trim();
};
const niceDay = (d) => { const t = new Date(`${d}T12:00:00Z`); return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); };

const monthYear = (d) => { const t = new Date(`${d}T12:00:00Z`); return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }); };

/** Piecewise-linear scale. points = [[x, y], ...] with x ascending; y is 0..1. */
function scale(v, points) {
  if (v <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1], [x1, y1] = points[i];
    if (v <= x1) return y0 + ((v - x0) / (x1 - x0)) * (y1 - y0);
  }
  return points[points.length - 1][1];
}

const RATING_SCALE = [[3.0, 0], [3.5, 0.3], [3.8, 0.5], [4.0, 0.65], [4.3, 0.85], [4.5, 1]];

function evidence(audit, pattern) {
  for (const c of Object.values(audit.categories ?? {})) {
    for (const m of c.metrics ?? []) if (pattern.test(m.name) && m.verified_data) return m.verified_data;
  }
  return null;
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/** The words that identify this hotel, minus generic ones, for matching profiles. */
function nameTokens(name) {
  const stop = new Set(['hotel', 'hotels', 'resort', 'resorts', 'the', 'and', 'inn', 'suites', 'by', 'at', 'of', 'spa', 'a']);
  return norm(name).split(' ').filter((w) => w && !stop.has(w));
}
function looksLikeHotel(candidate, hotelName) {
  const want = nameTokens(hotelName);
  if (!want.length || !candidate) return null;
  const have = norm(candidate).replace(/ /g, '');
  const hit = want.filter((w) => have.includes(w)).length;
  return hit / want.length >= 0.6;
}

// ---------- the assessment ----------


/**
 * Our own comparison set, built from Google's hotel listings around the hotel. The selection rules live in
 * compset.mjs (exclusions, a relaxation ladder from same class and rate outward, and the ranking); this
 * finds the hotel's own rate, removes the hotel itself from the list, and adds the ranks the report shows.
 * Fewer than three comparable hotels means no comp set, so no comp-set rank is shown.
 */
const ADR_BAND = 0.35;

export function compSet(audit, live = null) {
  const px = live?.prices?.ok ? live.prices : null;
  const own = px?.hotel;
  if (!own || own.rating == null) return null;
  const listed = (px?.area?.hotels ?? []).filter((h) => h.name && h.rating != null && h.reviews > 0
    && !sameName(h.name, own?.name) && !sameName(h.name, audit.hotelName) && !likeName(h.name, audit.hotelName));
  const cls = own.hotelClass ?? null;

  // This hotel's lowest rate on the night the area was priced.
  const areaNight = (px.nights ?? []).find((n) => n.checkIn === px.area?.checkIn) ?? (px.nights ?? [])[0];
  const ownRates = (areaNight?.rates ?? []).map((r) => r.rate).filter((r) => r > 0);
  const ownRate = ownRates.length ? Math.min(...ownRates) : null;

  const set = pickSet(own, ownRate, listed);
  if (!set) return null;
  const ranked = set.ranked;
  const priced = ranked.filter((h) => h.rate > 0);

  const avg = (xs) => xs.reduce((t, x) => t + x, 0) / xs.length;
  return {
    basis: cls == null ? 'nearby' : set.classTolerance <= 0.5 ? 'same-class' : 'near-class', ours: true, hotel_class: cls,
    tier_label: cls != null ? `${cls}-star` : '',
    own_rating: own.rating, own_reviews: own.reviews ?? null, own_rate: ownRate,
    adr_band: ownRate ? ADR_BAND : null,
    /** High, Medium or Low: how far the ladder had to relax, and whether the set reached five. */
    confidence: set.confidence, rung: set.rung, density: set.density, radius_km: set.radiusKm,
    compset_avg_rating: Math.round(avg(ranked.map((h) => h.rating)) * 10) / 10,
    compset_avg_reviews: Math.round(avg(ranked.map((h) => h.reviews))),
    // Three separate ranks, 1 = best: guest rating, review count, and price position (1 = lowest rate).
    rating_rank: 1 + ranked.filter((h) => h.rating > own.rating).length,
    review_rank: own.reviews != null ? 1 + ranked.filter((h) => h.reviews > own.reviews).length : null,
    price_rank: ownRate && priced.length >= MIN_SET ? 1 + priced.filter((h) => h.rate < ownRate).length : null,
    priced_in_set: priced.length,
    total_in_set: ranked.length + 1,
    total_nearby: listed.length,
    top_competitors: ranked.slice(0, 5).map((h) => ({ name: h.name, token: h.token || '', rating: h.rating, reviews: h.reviews, rate: h.rate ?? null, lat: h.lat, lng: h.lng, km: h.km, hotel_class: h.hotelClass, why: h.why })),
  };
}

// ---------- rate parity ----------

/** The channels parity is judged against: the major OTAs. Everything else that undercuts is rate leakage. */
export const PARITY_CHANNELS = parityChannels('US');
export const PARITY_TOL = 0.01;
// Losses up to this size are common across the industry (promotions, packages, OTA discounts). They still
// cost points, at half weight; a loss beyond it counts in full.
export const PARITY_COMMON = 0.18;
// Expedia's member prices (One Key) sit 10% below its public rate. A gap of almost exactly 10% on Expedia
// is far more likely that member price than a public rate below yours, so it's shown and not scored.
const MEMBER_GAP = [0.095, 0.105];
const MEMBER_CHANNELS = ['Expedia', 'Hotels.com'];
/** How much one parity loss counts against the score: half up to 18% below, in full beyond. */
export const parityPenalty = (c) => (c.status !== 'ota-cheaper' ? 0 : -c.diff <= PARITY_COMMON ? 0.5 : 1);
// Metasearch sites show other sellers' prices; they don't sell rooms, so they're never counted as leakage.
const METASEARCH = ['KAYAK', 'momondo', 'trivago', 'Tripadvisor', 'Wego', 'goseek', 'Hotelscombined', 'Skyscanner'];
// "Expedia.com" and "Expedia" are the same channel; "Hotels.com" stays Hotels.com.
// "Expedia.mx" on a hotel anywhere is still Expedia. Only for sellers known to run a site per country: "Hotels.nl" isn't Hotels.com.
const BY_COUNTRY = /^(expedia|booking|ebookers|lastminute|trivago|kayak|agoda|trip|tripadvisor|skyscanner|wego|momondo|bluepillow|travelmyth|edreams|opodo|hotelscombined)\.[a-z]{2,3}(\.[a-z]{2})?(?= |$)/i;
const chanKey = (x) => norm(String(x ?? '').trim().replace(BY_COUNTRY, '$1')).replace(/\b(com|net|ca|co|uk|au|nz|ie|deals)\b/g, '').replace(/ /g, '');
// Expedia Group's other sites sell from the same contract. At Expedia's own rate or above it they aren't a second leak.
const EXPEDIA_GROUP = ['Hotels.com', 'Orbitz', 'Travelocity', 'CheapTickets', 'Hotwire', 'ebookers', 'Wotif', 'Hoteles.com', 'Hoteis.com'].map(chanKey);
/** The hotel's own rate among one night's: the one Google marks official, or one sold under the hotel's own name. */
export const ownRate = (rates, names = []) => rates.find((r) => r.official) ?? rates.find((r) => names.some((n) => sameName(r.source, n))) ?? null;
const NO_SITE = 'We couldn’t read your website this scan.';

/** How many of the low reviews went unanswered, in words: "All 3", "2 of the 3". */
export const ofLow = ({ low, lowUnanswered: n }) => (n < low ? `${n} of the ${low}` : low === 1 ? 'The one' : low === 2 ? 'Both' : `All ${low}`);

/** How many booking sites a list of rates comes from. "trivago" and "trivago DEALS" are one. Leave the hotel's own rate out of the list. */
export const siteCount = (rates) => new Set(rates.map((r) => chanKey(r.source))).size;
const BEDS = ['king', 'queen', 'double', 'twin', 'single', 'suite', 'studio'];
// "2 Queen Beds" and "Two Queen Beds" are the same; "1 King Bed" is just "King".
const NUMS = { 2: 'two', 3: 'three', 4: 'four' };
// Hotels' own systems shorten room names ("2QN MOBILITY ACCESS"); booking sites spell them out.
const SHORT = { qn: 'queen', qns: 'queen', queens: 'queen', kg: 'king', kng: 'king', kings: 'king', dbl: 'double', dbls: 'double', doubles: 'double', twn: 'twin', twins: 'twin', sgl: 'single', ste: 'suite', bdrm: 'bedroom', bedrooms: 'bedroom', br: 'bedroom', std: 'standard', dlx: 'deluxe', ada: 'accessible' };
// "Mobility access" is an accessible room; "lounge access" isn't.
const ASSIST = /\b(mobility|hearing|disabled|disability|wheelchair|roll in)\b/;
const roomWords = (x) => (ASSIST.test(norm(x)) ? norm(x).replace(/\baccess\b/g, 'accessible') : norm(x)).replace(/\b(\d)(?=[a-z])/g, '$1 ').replace(/\b(room|rooms|guest|guestroom|the|with|and|a|an|or|bed|beds|nonsmoking|non|smoking|1|one)\b/g, ' ').split(' ').filter(Boolean).map((w) => NUMS[w] ?? SHORT[w] ?? w);
// A word that sets one room apart from another: when only one of the two names has it, they aren't the same room.
const APART = ['suite', 'studio', 'bedroom', 'two', 'three', 'four', 'partial', 'ocean', 'city', 'garden', 'pool', 'mountain', 'courtyard', 'corner', 'accessible', 'hearing', 'mobility', 'balcony', 'club', 'junior', 'executive', 'deluxe', 'superior', 'standard', 'premium', 'premier'];
/** Two room names describe the same room: most words shared, and no clash on bed type. */
function sameRoom(a, b) {
  const x = new Set(roomWords(a)); const y = new Set(roomWords(b));
  if (!x.size || !y.size) return false;
  const bx = BEDS.filter((w) => x.has(w)); const by = BEDS.filter((w) => y.has(w));
  if (bx.length && by.length && !bx.some((w) => by.includes(w))) return false;
  if (APART.some((w) => x.has(w) !== y.has(w))) return false;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / new Set([...x, ...y]).size >= 0.6;
}
/**
 * One channel on one night against your own site. status is one of:
 *   in              within 1% (or two dollars, pounds or euros) of your rate: in parity
 *   ota-cheaper     the OTA sells below your own site: the only state that breaks parity
 *   direct-cheaper  your own site is cheaper: favourable to you, and still not "in parity"
 *   not-comparable  a gap we can't trust: taxes counted on one side only, a gap too wide to be the same room,
 *                   or Expedia almost exactly 10% below (its member price)
 *   ota-unavailable the OTA showed no rate that night
 *   direct-unavailable your own site showed no rate, so nothing to compare
 * Unavailable never counts as equal, and only compared rows are scored.
 */
export function parityRow(channel, n) {
  const r = n.rates.find((x) => x !== n.direct && chanKey(x.source) === chanKey(channel)) ?? null;
  if (!r) return { channel, listed: false, status: 'ota-unavailable', night: n.night };
  if (!n.direct) return { channel, listed: true, rate: r.rate, per: 'night', status: 'direct-unavailable', night: n.night };
  // On a stay of two nights or more, compare what the guest pays for the whole stay (Google's total),
  // when both sides give one. The nightly figure on a multi-night stay is an average and can hide a
  // night-by-night difference. Missing totals fall back to the nightly rate on both sides.
  const nights = n.nights ?? 1;
  const whole = (x) => (nights > 1 && x?.total > 0 ? { rate: x.total, beforeTax: x.totalBeforeTax ?? null } : null);
  const pick = (d, o) => { const wd = whole(d), wo = whole(o); return wd && wo ? [wd, wo, 'stay'] : [{ rate: d.rate, beforeTax: d.beforeTax ?? null }, { rate: o.rate, beforeTax: o.beforeTax ?? null }, 'night']; };
  // Same room where both sites list rooms: the cheapest room your site sells that the OTA also sells.
  let [a, b, per] = pick(n.direct, r);
  let room = '', basis = 'lowest';
  const pairs = (n.direct.rooms ?? []).flatMap((d) => (r.rooms ?? []).filter((o) => sameRoom(d.name, o.name)).map((o) => ({ d, o })));
  if (pairs.length) {
    const best = pairs.sort((p, q) => p.d.rate - q.d.rate || p.o.rate - q.o.rate)[0];
    [a, b, per] = pick(best.d, best.o);
    room = best.d.name; basis = 'room';
  }
  // Compare like with like: before taxes and fees on both sides when both give it, otherwise the shown price.
  const pre = a.beforeTax > 0 && b.beforeTax > 0;
  const mine = pre ? a.beforeTax : a.rate;
  const theirs = pre ? b.beforeTax : b.rate;
  const diff = (theirs - mine) / mine;
  const taxBasis = pre ? 'before-tax' : 'shown';
  const row = { channel, listed: true, rate: theirs, direct: mine, diff, room, basis, taxBasis, per, nights, night: n.night };
  if (Math.abs(theirs - mine) < 2 || Math.abs(diff) <= PARITY_TOL) return { ...row, status: 'in' };
  // One side may show taxes and the other not: a gap of 8 to 20% is about the size of hotel taxes and VAT.
  const oneSidedTax = !pre && (a.beforeTax > 0) !== (b.beforeTax > 0);
  if (oneSidedTax && Math.abs(diff) >= 0.08 && Math.abs(diff) <= 0.2) return { ...row, status: 'not-comparable', why: 'tax' };
  // Without a room match, a gap over 25% is more likely a different room or package than a different price.
  if (basis === 'lowest' && Math.abs(diff) > 0.25) return { ...row, status: 'not-comparable', why: 'room' };
  if (diff < 0 && -diff >= MEMBER_GAP[0] && -diff <= MEMBER_GAP[1] && MEMBER_CHANNELS.some((c) => chanKey(c) === chanKey(channel))) return { ...row, status: 'not-comparable', why: 'member' };
  return { ...row, status: diff < 0 ? 'ota-cheaper' : 'direct-cheaper' };
}
const joinNames = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
/** Rates before taxes and fees aren't the ones Google shows first, so the sentence says so: once when every row is on that basis. */
const parityLines = (rows, money) => {
  const pre = (c) => c.taxBasis === 'before-tax';
  const all = rows.every(pre);
  return rows.map((c, i) => `${pre(c) && (!all || i === 0) ? 'Before taxes and fees, ' : ''}${parityLine(c, money)}`).join(' ');
};
const parityLine = (c, money) => `${c.channel} was ${Math.round(-c.diff * 100)}% below your site${c.night ? ` ${c.per === 'stay' ? `for ${c.nights} nights from` : 'on'} ${niceDay(c.night)}` : ''}: ${money(c.rate)} against your ${money(c.direct)}${c.room ? ` for the ${c.room}` : ''}.`;

/**
 * @param audit  One scan from the grading API.
 * @param crawl  Optional result of our own website collector (scanner/site.mjs). When present it
 *               replaces the API's reading of the hotel's site and fills checks the API never made.
 * @param live   Optional results of our other collectors: { prices } from scanner/prices.mjs.
 *               When present they replace the API's reading of the same thing.
 */
export function assess(audit, crawl = null, live = null) {
  const px = live?.prices?.ok && (live.prices.nights ?? []).some((n) => n.ok && n.rates?.length >= 1) ? live.prices : null;
  // What the rates are in: our own reading says; the grading API reads dollars.
  const currency = px?.currency ?? 'USD', money = moneyIn(currency);
  const locale = localeOf(audit.state), channels = parityChannels(locale.code);
  const web = crawl && crawl.ok ? crawl : null;
  // A page built in the browser by script reads as nearly empty, so "not found" there means "couldn't read".
  const webSolid = !!web && web.rendered !== 'script';
  // The same for a page in another language: the booking, contact and signup checks look for English words.
  const webWords = webSolid && web.english !== false;
  // The address Google lists opened a page about something else.
  const noSite = crawl?.elsewhere ? `The website Google lists for you opened a page on ${crawl.elsewhere} that never names your hotel, so this isn’t scored.` : NO_SITE;
  const meta = audit._meta ?? {};
  const when = meta.generatedAt ?? null;
  // The Google profile as the grading API read it, or the basics from our own listing read when it didn't.
  // Kept even when no rates came back: a hotel sold out on both sampled dates still has a listing.
  const lh = live?.prices?.ok ? live.prices.hotel ?? null : null;
  const mp = live?.gbp?.ok && live.gbp.found ? live.gbp : null;
  // A listing can point at a Facebook page or a booking site instead of a website. That isn't the hotel's own site.
  const myLink = ownSite(lh?.link) || ownSite(mp?.website);
  const gbp = evidence(audit, /^google business profile/i)
    ?? (lh ? { ours: true, has_phone: !!(lh.phone || mp?.phone), has_website: !!myLink, elsewhere: myLink ? '' : siteOf(lh.link || mp?.website), website_url: myLink, rating: lh.rating, review_count: lh.reviews, business_status: null, photo_count: lh.photos ?? null, photosFromListing: true, google_maps_url: '' } : null);
  const bp = meta.booking_pricing ?? evidence(audit, /rate parity/i);
  const links = meta.booking_links ?? null;
  const comp = compSet(audit, live) ?? meta.competitors ?? null;
  const platforms = evidence(audit, /directory listings|review volume|platform distribution/i);
  const sent = evidence(audit, /^(sentiment score|response rate)/i);
  // Our own brand search when we have it, in the shape the checks below already read.
  const bs = live?.search?.ok ? ownResults(live.search, ownSite(gbp?.website_url) || ownSite(links?.website_url), audit.hotelName) : null;
  const serp = bs ? {
    query: bs.query, checked_at: bs.checkedAt, found: bs.found, brand_rank: bs.brandRank, has_knowledge_panel: bs.hasKnowledgePanel,
    top_results: bs.results.map((r) => ({ domain: r.domain, owner: r.owner, position: r.position, title: r.title })),
  } : evidence(audit, /^(search visibility|brand protection|local seo)/i);
  const serpSrc = bs ? 'Google search, read by our scanner' : 'Google search';
  const geo = evidence(audit, /geo optimization/i);
  // Our own page speed run when we have it, in the shape the checks below already read.
  const sp = live?.speed?.ok ? live.speed : null;
  const speed = sp ? { mobile_score: sp.mobile?.score ?? null, desktop_score: sp.desktop?.score ?? null } : evidence(audit, /^(website performance|mobile speed)/i);
  const aiData = evidence(audit, /^(ai mention rate|recommendation position)/i);
  const socialData = evidence(audit, /^(facebook presence|instagram presence|social media score)/i);
  const offer = evidence(audit, /amenity comparison|cancellation policy|description quality/i);

  const flags = []; // identity and data doubts shown to the reader, never scored
  const out = {};
  const add = (fn, check) => { (out[fn] ??= []).push(check); };
  /** status: pass | partial | fail | unknown | na.  earned: 0..1, or null when unknown / na. */
  // A flagged hotel's website belongs to its brand. Checks that read it are shown as the brand's, with no
  // points attached, so they neither help the grade nor count as something we failed to see.
  let flag = null;
  const brandRun = (fn, id) => !!flag && (BRAND_RUN_PARTS.includes(fn) || BRAND_RUN_CHECKS.includes(`${fn}.${id}`));
  const check = (fn, id, earned, observed, source, extra = {}) => {
    const def = CHECKS[`${fn}.${id}`] ?? { label: id, points: 0, owner: 'gm', reliability: 'direct', why: '' };
    const about = { owner: def.owner, why: def.why, reliability: def.reliability };
    // Never built: listed so nobody thinks we looked, with no points and no part in coverage.
    if (def.notBuilt) {
      add(fn, { id, label: def.label, max: 0, earned: null, status: 'na', observed, source: '', when: null, notBuilt: true, ...about });
      return;
    }
    if (brandRun(fn, id)) {
      add(fn, { id, label: def.label, max: 0, earned: null, status: 'na', observed: `Run by ${flag.parent} on ${flag.site}, which the hotel doesn’t control. Not graded.`, source: '', when: extra.when ?? when, brandRun: true, ...about, owner: 'brand' });
      return;
    }
    // Shown, never graded: what we saw, with no points and no part in coverage. `extra.seen` is false when we saw nothing.
    if (def.shownOnly) {
      add(fn, { id, label: def.label, max: 0, earned: null, status: 'na', observed, source, when: extra.when ?? when, shownOnly: true, seen: extra.seen !== false, differs: !!extra.differs, ...about });
      return;
    }
    const status = extra.status ?? (earned == null ? 'unknown' : earned >= 0.85 ? 'pass' : earned >= 0.5 ? 'partial' : 'fail');
    // Doesn't apply to this hotel: no points, so it can't lower coverage either.
    add(fn, { id, label: def.label, max: status === 'na' ? 0 : def.points, earned: earned == null ? null : Math.max(0, Math.min(1, earned)), status, observed, source, when: extra.when ?? when, note: extra.note, ...(def.deducts ? { deducts: def.deducts } : {}), ...(def.basic ? { basic: true } : {}), ...about });
  };

  // --- Website and booking path (19) ---
  const site = ownSite(gbp?.website_url) || ownSite(links?.website_url);
  flag = brandOf(site);
  /** Which hotel a page or a profile has to name before we call it this hotel's. */
  const about = { hotel: audit.hotelName, city: audit.city ?? '', state: audit.state ?? '', flagged: !!flag };
  const staleDate = (links?.stale ?? []).map((x) => x.checkin).filter(Boolean)[0] ?? '';
  check('booking', 'site-linked',
    gbp ? (gbp.has_website ? 1 : 0) : null,
    gbp ? (gbp.has_website ? `Links to ${hostOf(site) || 'your site'}.` : gbp.elsewhere ? `Your profile links to ${gbp.elsewhere}, not to a website of your own.` : 'No website link on the profile.') : 'Profile not read this scan.',
    'Google Business Profile');
  // Read even when the page itself wasn't: a site that turns our visit away still shows its certificate.
  const safety = flag ? null : crawl?.security ?? null;
  const base = basics(safety, crawl?.fetchedAt ?? when);
  check('booking', 'site-secure', base.site.earned, base.site.observed, 'The connection to your website', { when: crawl?.fetchedAt, status: base.site.status });
  check('booking', 'engine-secure', base.engine.earned, base.engine.observed, 'The connection to your booking engine', { when: crawl?.fetchedAt, status: base.engine.status });
  // An old date on a few offer links is a smaller fault than one on every booking button.
  const staleScore = (stale, all) => (stale > 0 ? Math.min(0.8, 1 - 0.8 * Math.min(1, stale / all)) : 1);
  if (web) {
    const bk = web.booking;
    const twoEngines = bk.engines?.length > 1;
    check('booking', 'engine',
      bk.main || bk.scripted || bk.engine ? 1 : webWords ? 0 : null,
      twoEngines ? `Booking links lead to ${bk.engines.length === 2 ? 'two' : bk.engines.length} booking engines: ${joinNames(bk.engines)}. That’s fine for a sister hotel. If one is left over from an earlier provider, take its links down.`
        : bk.main && !bk.engine && /#[^/!]/.test(bk.main) && bk.main.split('#')[0] === (web.finalUrl ?? '').split('#')[0] ? 'Booking links point to a spot on your own page. We couldn’t read which booking engine takes over from there.'
        : bk.main ? `Booking links lead to ${bk.engine || hostOf(bk.main)}.`
        : bk.scripted ? `There is a “${bk.scriptedText || 'Book'}” button on your home page. A script runs it, so we couldn’t read where it leads.`
        : bk.engine ? `Your home page loads ${bk.engine}. A script does it, so we couldn’t read the link itself.` : webWords ? 'No booking link was found in the home page.' : webSolid ? OTHER_LANGUAGE : 'Your home page is built by script, so we couldn’t read its links.',
      'Our crawl of your home page', { when: web.fetchedAt });
    check('booking', 'buttons',
      bk.buttons > 0 ? staleScore(bk.staleCount, bk.buttons) : null,
      bk.buttons > 0
        ? (bk.staleCount > 0 ? `${bk.staleCount} of ${bk.buttons} booking links ${bk.staleCount === 1 ? 'carries' : 'carry'} a check-in date that has already passed${bk.stale[0]?.pastDate ? ` (${niceDay(bk.stale[0].pastDate)})` : ''}.` : `${bk.buttons} booking ${bk.buttons === 1 ? 'link' : 'links'} found${bk.buttons === 1 ? ', and it isn’t' : ', none'} set to a past date.`)
        : 'No booking links to check.',
      'Our crawl of your home page', { when: web.fetchedAt });
    const fs = bk.firstStep;
    // A link to the engine's bare address, with no hotel in it, is finished by script when a guest picks dates.
    // An error from that address says nothing about whether guests can book.
    const fsBare = !!fs && !fs.ok && (() => { try { const u = new URL(fs.url); return u.pathname.length <= 1 && !u.search; } catch { return false; } })();
    check('booking', 'first-step',
      !fs || fs.blocked || fsBare ? null : fs.ok ? 1 : 0,
      !fs ? 'Not checked: no link to an outside booking engine was found.'
        : fsBare ? `Your booking link points at ${hostOf(fs.url)} with no hotel or dates in it, so the page adds those when a guest searches. We can’t follow that step, so this isn’t scored.`
        : fs.blocked ? `${fs.finalHost || hostOf(fs.url)} didn’t open for our automated visit, which is normal for some engines. Not scored.`
          : fs.ok ? `${fs.own ? `Your own booking page${bk.engine ? `, which runs ${bk.engine},` : ''}` : fs.finalHost} loaded in ${(fs.ms / 1000).toFixed(1)} seconds.`
            : `The booking link answered with an error${fs.status ? ` (${fs.status})` : ''}.`,
      'Our visit to the first page of your booking engine', { when: web.fetchedAt });
    check('booking', 'mobile-ready',
      web.viewport ? 1 : webSolid ? 0 : null,
      web.viewport ? 'The page declares a mobile layout.' : !webSolid ? 'Your home page is built by script, so we couldn’t tell whether it declares a mobile layout. Not scored.' : 'The page doesn’t declare a mobile layout, so phones may show the desktop page shrunk down.',
      'Our crawl of your home page', { when: web.fetchedAt });
    // What that first page tells a guest. Many engines draw it by script, and then we see next to nothing, so this says
    // what is there and never what is missing.
    const shows = fs?.ok && !fsBare ? fs.shows ?? null : null;
    const told = shows ? [shows.dates && 'dates to pick', shows.rooms && 'room types', shows.prices && 'prices', shows.fees && 'taxes or fees', shows.cancel && 'cancellation terms'].filter(Boolean) : [];
    const opensOnHotel = shows ? namedIn(fs.heads, audit.hotelName, `${audit.city ?? ''} ${audit.state ?? ''}`) === true : false;
    const handOff = fs?.ok && !fsBare && !fs.own && fs.finalHost ? ` The guest leaves ${hostOf(web.finalUrl)} for ${fs.finalHost} to get there${fs.https === false ? ', on a page without a secure connection' : ''}.` : '';
    check('booking', 'journey', null,
      (told.length ? `The first page of your booking engine shows ${joinNames(told)}${opensOnHotel ? ', under your hotel’s name' : ''}.${handOff}`
        : fs?.ok && !fsBare ? `The first page of your booking engine opened, but ${fs.readable ? 'we couldn’t tell from it what a guest sees' : 'most of it is drawn by script, so we couldn’t read what it shows'}.${handOff}`
          : fs?.blocked ? 'The booking engine turned our automated visit away, so we couldn’t read its first page.'
            : 'We had no booking page to read.')
      + (told.length ? ' We stop there: we never enter guest details or start a booking.' : ''),
      'Our visit to the first page of your booking engine', { when: web.fetchedAt, seen: told.length > 0 });
  } else {
    check('booking', 'engine',
      links ? (links.main ? 1 : 0) : null,
      links ? (links.main ? `Booking links lead to ${links.engine || hostOf(links.main)}.` : 'No booking link was found on the home page.') : noSite,
      'Crawl of your home page', { when: links?.checked_at });
    check('booking', 'buttons',
      links && links.buttons != null ? (links.buttons > 0 ? staleScore(links.stale_buttons ?? 0, links.buttons) : 0) : null,
      links && links.buttons != null
        ? (links.buttons > 0
          ? (links.stale_buttons > 0 ? `${links.stale_buttons} of ${links.buttons} booking buttons ${links.stale_buttons === 1 ? 'carries' : 'carry'} a check-in date that has already passed${staleDate ? ` (${niceDay(staleDate)})` : ''}.` : `${links.buttons} booking ${links.buttons === 1 ? 'button found, and it isn’t' : 'buttons found, none'} out of date.`)
          : 'No booking buttons found on the home page.')
        : noSite,
      'Crawl of your home page', { when: links?.checked_at });
    check('booking', 'first-step', null, 'We couldn’t read your website this scan, so we had no booking link to open.', '');
    check('booking', 'mobile-ready', null, noSite, '');
    check('booking', 'journey', null, 'We couldn’t read your website this scan, so we had no booking page to open.', '', { seen: false });
  }
  check('booking', 'checkout', null, 'We stop at the first page of the booking engine. We never enter guest details or start a booking.', '');

  // --- Rates and offer (20) ---
  // One night's rates, read the same way whichever collector supplied them.
  const nightView = (list, checkIn, kind = '', stay = 1) => {
    const rs = list.filter((r) => r && r.rate > 0 && r.source).sort((a, b) => a.rate - b.rate);
    const mine = ownRate(rs, [lh?.name, bp?.matched_name, audit.hotelName]);
    const rest = rs.filter((r) => r !== mine);
    const low = rest[0] ?? null;
    return { night: checkIn, kind, nights: stay, rates: rs, direct: mine, others: rest, lowest: low, gap: mine && low ? (mine.rate - low.rate) / mine.rate : null, cheaper: mine ? rest.filter((r) => r.rate < mine.rate).length : 0 };
  };
  const nights = px
    ? px.nights.filter((n) => n.ok && n.rates?.length).map((n) => nightView(n.rates, n.checkIn, n.kind, n.nights ?? 1))
    : [nightView(bp?.ota_rates ?? [], bp?.identity?.check_in ?? null)];
  const { rates, direct, others, lowest, gap, night } = nights[0];
  const sold = (list) => { const n = siteCount(list); return `${n} booking ${n === 1 ? 'site' : 'sites'}`; };
  const allSellers = nights.flatMap((n) => n.others);
  const priceSrc = px ? 'Google hotel search, read by our scanner' : 'Google hotel search';
  const priceWhen = px ? { when: px.fetchedAt } : {};
  const ratesRan = !!px || (!!bp && (rates.length > 0 || bp.no_bookable_rates != null || bp.ota_count != null));
  check('rates', 'bookable',
    ratesRan ? (rates.length > 0 ? 1 : null) : null,
    rates.length > 0 ? `${others.length ? sold(others) : 'Your own site'} showed a rate on Google’s hotel search${night ? ` for a ${nights[0].nights > 1 ? `${nights[0].nights}-night` : 'one-night'} stay checking in ${niceDay(night)}` : ''}${others.length ? (direct ? ', and so did your own site' : ', but your own site didn’t') : ', and no booking site did'}.`
      : 'No rates came back. That can mean sold out, or that the price check failed, so it isn’t scored.',
    priceSrc, priceWhen);
  // Every priced night counts, not just the first. Missing on one date is usually availability (sold out on
  // your own engine, a minimum stay, a closed rate), not a missing connection.
  const dNights = nights.filter((n) => n.direct || n.rates.length >= 3);
  const dOn = dNights.filter((n) => n.direct);
  const dOff = dNights.filter((n) => !n.direct);
  const dDays = (list) => joinNames(list.map((n) => (n.night ? niceDay(n.night) : 'the sampled night')));
  check('rates', 'direct-listed',
    // Missing on every date we tried still isn't proof of a fault: three dates are a small sample, and the hotel may
    // have been closed or restricted on all of them. Missing on most of them is a stronger sign than missing on one.
    dNights.length ? (dOff.length === 0 ? 1 : !dOn.length ? 0.4 : dOff.length > dOn.length ? 0.6 : 0.75) : null,
    !dNights.length ? 'Too few rates to tell.'
      : dOff.length === 0 ? `Your official site is listed ${joinNames(dOn.map((n) => `at ${money(n.direct.rate)}${n.nights > 1 ? ` a night for ${n.nights} nights from` : ' on'} ${dDays([n])}`))}${dOn.every((n) => n.direct.beforeTax > 0 && n.direct.beforeTax < n.direct.rate) ? ', with taxes and fees' : ''}.`
        : dOn.length ? `Your official site was listed on ${dDays(dOn)} but not on ${dDays(dOff)}. ${dOff.length > 1 ? 'It can still be availability' : 'On a single date that is usually availability'}: sold out on your own engine, a minimum stay, or a rate closed for ${dOff.length > 1 ? 'those dates' : 'that date'}.`
          : `Other sites showed rates on ${dDays(dOff)}, and your official site wasn’t among them. Your own booking engine may be closed or restricted for ${dOff.length === 1 ? 'that date' : 'those dates'}, or your rates may not be reaching Google. We can’t tell which from outside.`,
    priceSrc, priceWhen);
  const cancelKnown = px ? rates.some((r) => r.freeCancel != null) : offer && offer.has_free_cancellation != null;
  const cancelFree = px ? nights.some((n) => n.rates.some((r) => r.freeCancel === true)) : !!offer?.has_free_cancellation;
  check('rates', 'free-cancel',
    cancelKnown ? (cancelFree ? 1 : 0.4) : null,
    cancelKnown
      ? (cancelFree ? 'At least one listed rate offers free cancellation.' : 'No listed rate showed free cancellation.')
      : 'Not read this scan.',
    priceSrc, priceWhen);
  // Rate parity: the same room on the same night, your own site against the three major OTAs.
  // A channel within 1% (and two units of the currency, for rounding) of your rate is in parity. Rooms are matched by name
  // when Google lists them for both sites; otherwise each site's lowest rate is compared and says so.
  // A multi-night stay is shown as the whole stay when Google gave the total, so the table reads like the bill.
  const parityNights = nights.map((n) => {
    const stay = n.nights > 1 && n.direct?.total > 0;
    return { night: n.night, kind: n.kind, nights: n.nights, per: stay ? 'stay' : 'night', direct: stay ? n.direct.total : n.direct?.rate ?? null, beforeTax: (stay ? n.direct.totalBeforeTax : n.direct?.beforeTax) ?? null, channels: channels.map((c) => parityRow(c, n)) };
  });
  // Scored: rows where both sides were priced and the gap can be trusted. Everything else is shown, not scored.
  const pRows = parityNights.flatMap((n) => n.channels.filter((c) => ['in', 'ota-cheaper', 'direct-cheaper'].includes(c.status)));
  const pBroken = pRows.filter((c) => c.status === 'ota-cheaper');
  const pCheaper = pRows.filter((c) => c.status === 'direct-cheaper');
  const pUnsure = parityNights.flatMap((n) => n.channels.filter((c) => c.status === 'not-comparable'));
  const pRoomBasis = pRows.some((c) => c.basis === 'room');
  const pNames = (list) => joinNames([...new Set(list.map((c) => c.channel))]);
  const UNSURE = { tax: 'one site showed taxes and the other didn’t', room: 'the gap was too wide to be the same room', member: 'Expedia was almost exactly 10% below, which is its member price' };
  const pUnsureLine = pUnsure.length ? ` ${pUnsure.length} more ${pUnsure.length === 1 ? 'comparison wasn’t' : 'comparisons weren’t'} scored: ${joinNames([...new Set(pUnsure.map((c) => UNSURE[c.why]).filter(Boolean))])}.` : '';
  check('rates', 'parity',
    // Each loss counts by size: half up to 18% below your rate, which is common; in full beyond that.
    pRows.length ? 1 - pRows.reduce((t, c) => t + parityPenalty(c), 0) / pRows.length : null,
    !pRows.length
      ? (!nights.some((n) => n.rates.length) ? 'No rates came back this scan, so there was nothing to compare.'
        : !nights.some((n) => n.direct) ? 'Your own site didn’t show a rate, so there was nothing to check the OTAs against.'
        : pUnsure.length ? `Rates were found but couldn’t be compared fairly, so parity isn’t scored.${pUnsureLine}`
          : 'No stay showed both your own rate and one from ' + joinNames(channels).replace(' and ', ' or ') + ', so parity couldn’t be checked.')
      : pBroken.length
        ? `Parity losses on ${pBroken.length} of ${pRows.length} channel checks: an OTA sold below your own site. ${parityLines(pBroken.slice(0, 3), money)}${pUnsureLine}`
        : pCheaper.length
          ? `No parity losses. Parity wins on ${pCheaper.length} of ${pRows.length} channel checks: your own site was lower than ${pNames(pCheaper)}, which favours direct booking${pCheaper.length < pRows.length ? '; the rest met your rate within 1%' : ''}.${pRoomBasis ? '' : ' Lowest rate on each site; Google didn’t list rooms on both sides to match.'}${pUnsureLine}`
          : `${pNames(pRows)} met your own rate within 1% on every night we checked: in parity${pRoomBasis ? '' : ' (lowest rate on each site; Google didn’t list rooms on both sides to match)'}.${pUnsureLine}`,
    `${priceSrc}, ${pRoomBasis ? 'same room where listed' : 'lowest rate per site'}`, priceWhen);
  // Cancellation terms, and how much of each price is taxes and fees: your site against the same three OTAs. Google
  // gives these for some sellers and not others, and leaving one out says nothing about it, so a difference is only
  // called when both sides gave a figure. Shown, never graded.
  const termsOf = (r) => ({
    free: r.sellerCancel ?? null, by: r.sellerCancel === true ? r.freeCancelBy ?? '' : '',
    // Taxes and fees as a share of the price before them. Null when only one of the two figures came back.
    fees: r.beforeTax > 0 && r.rate > r.beforeTax ? (r.rate - r.beforeTax) / r.beforeTax : null,
  });
  // The hour differs by site for the same day, and midnight at the start of a day is the end of the one before.
  const dayPart = (by) => { const t = Date.parse(`${by.split(',')[0]} 2028 UTC`); return Number.isNaN(t) ? by : t - (/\b(12:00\s*AM|0?0:00)\b/i.test(by) ? 864e5 : 0); };
  const termNights = px ? nights.filter((n) => n.direct).map((n) => {
    const own = termsOf(n.direct);
    const sellers = channels.map((channel) => {
      const r = n.others.find((x) => chanKey(x.source) === chanKey(channel));
      if (!r) return { channel, listed: false, free: null, by: '', fees: null, differs: [] };
      const t = termsOf(r);
      return { channel, listed: true, ...t, differs: [
        own.free != null && t.free != null && own.free !== t.free ? 'cancel' : own.by && t.by && dayPart(own.by) !== dayPart(t.by) ? 'deadline' : '',
        own.fees != null && t.fees != null && Math.abs(own.fees - t.fees) > 0.03 ? 'fees' : '',
      ].filter(Boolean) };
    });
    return { night: n.night, kind: n.kind, nights: n.nights, own, channels: sellers };
  }) : [];
  const termPairs = termNights.flatMap((n) => n.channels.filter((c) => c.listed && ((n.own.free != null && c.free != null) || (n.own.fees != null && c.fees != null))).map((c) => ({ ...c, own: n.own, night: n.night })));
  const termOff = termPairs.filter((c) => c.differs.length);
  const cancelSaid = (t) => (t.free ? `free cancellation${t.by ? ` until ${t.by}` : ''}` : 'no free cancellation');
  const feeShare = (x) => `${Math.round(x * 100)}%`;
  const termLine = (c) => `${niceDay(c.night)}: ${c.differs.map((d) => (d === 'fees' ? `taxes and fees add ${feeShare(c.own.fees)} on your site and ${feeShare(c.fees)} on ${c.channel}` : `your site shows ${cancelSaid(c.own)}, ${c.channel} ${cancelSaid(c)}`)).join('; ')}.`;
  const bothCancel = termPairs.some((c) => c.own.free != null && c.free != null), bothFees = termPairs.some((c) => c.own.fees != null && c.fees != null);
  check('rates', 'terms', null,
    !px ? 'Not read this scan.' : !termPairs.length ? (termNights.length ? 'Google didn’t give cancellation terms or fees for both your site and an OTA on any stay, so there was nothing to compare.' : 'Your own site showed no rate, so there were no terms of yours to compare.')
      : termOff.length ? `${termOff.slice(0, 2).map(termLine).join(' ')}${termOff.length > 2 ? ` ${nOf(termOff.length - 2, 'more difference')} in the table.` : ''}`
        : `${bothCancel && bothFees ? 'Cancellation terms and taxes and fees' : bothCancel ? 'Cancellation terms' : 'Taxes and fees'} matched ${pNames(termPairs)} wherever Google gave both.${bothFees ? '' : ' It didn’t give fees for both sides.'}${bothCancel ? '' : ' It didn’t give cancellation terms for both sides.'}`,
    priceSrc, { ...priceWhen, seen: termPairs.length > 0, differs: termOff.length > 0 });
  // Rate leakage: other sites (smaller OTAs, wholesalers, resellers) selling below your own rate.
  // A known problem across the industry. Shown and flagged, never scored.
  const leakage = (() => {
    const out = new Map();
    for (const n of nights) {
      if (!n.direct) continue;
      const expedia = n.others.find((r) => chanKey(r.source) === 'expedia');
      for (const r of n.others) {
        if (expedia && EXPEDIA_GROUP.includes(chanKey(r.source)) && r.rate >= expedia.rate - Math.max(2, expedia.rate * PARITY_TOL)) continue;
        if ([...channels, ...METASEARCH].some((c) => chanKey(c) === chanKey(r.source))) continue;
        const diff = (r.rate - n.direct.rate) / n.direct.rate;
        if (diff >= -PARITY_TOL || n.direct.rate - r.rate < 2) continue;
        // Taxes shown on one side only make a site look cheaper than it is. When both give a price before tax, that
        // has to be lower too. When only one does, a gap the size of hotel taxes or VAT proves nothing.
        const theirs = r.beforeTax > 0, ours = n.direct.beforeTax > 0;
        if (theirs && ours ? r.beforeTax >= n.direct.beforeTax * (1 - PARITY_TOL) : theirs !== ours && diff >= -0.2) continue;
        const k = chanKey(r.source);
        const old = out.get(k);
        if (!old || diff < old.diff) out.set(k, { source: r.source, rate: r.rate, direct: n.direct.rate, diff, night: n.night });
      }
    }
    return [...out.values()].sort((a, b) => a.diff - b.diff);
  })();

  // --- Reputation (14) ---
  const gRating = comp?.own_rating ?? gbp?.rating ?? platforms?.per_platform?.google?.rating ?? null;
  const gCount = comp?.own_reviews ?? gbp?.review_count ?? platforms?.per_platform?.google?.review_count ?? null;
  // Tripadvisor as the grading API read it, or as Google shows it on the hotel's own listing when we read that ourselves.
  const taSeen = (lh?.otherSites ?? []).filter((o) => /tripadvisor/i.test(o.source) && o.rating != null).sort((x, y) => (y.reviews ?? 0) - (x.reviews ?? 0))[0] ?? null;
  const ta = platforms?.per_platform?.tripadvisor ?? (taSeen ? { rating: (taSeen.rating / (taSeen.max || 5)) * 5, review_count: taSeen.reviews ?? 0, ours: true } : null);
  // Tripadvisor's rating as Google shows it on the hotel's listing, when the grading API didn't read one.
  const taG = (lh?.otherSites ?? []).find((o) => /tripadvisor/i.test(o.source) && o.rating != null && (o.max ?? 5) === 5);
  check('reputation', 'google-rating',
    gRating != null ? scale(gRating, RATING_SCALE) : null,
    gRating != null ? `${Number(gRating).toFixed(1)} stars${gCount ? ` from ${nOf(gCount, 'review')}` : ''}.` : 'Not read this scan.',
    'Google');
  check('reputation', 'vs-compset',
    gRating != null && comp?.compset_avg_rating != null ? scale(gRating - comp.compset_avg_rating, [[-0.4, 0], [-0.2, 0.25], [0, 0.6], [0.2, 1]]) : null,
    gRating != null && comp?.compset_avg_rating != null
      ? `Yours is ${Number(gRating).toFixed(1)}; the comp set averages ${Number(comp.compset_avg_rating).toFixed(1)}.${comp.rating_rank != null && comp.total_in_set != null ? ` You rank #${comp.rating_rank} of ${comp.total_in_set}.` : ''}`
      : 'No comp set this scan.',
    'Google');
  check('reputation', 'volume',
    gCount != null && comp?.compset_avg_reviews ? scale(gCount / comp.compset_avg_reviews, [[0.2, 0], [0.5, 0.4], [1, 0.9], [1.3, 1]]) : null,
    gCount != null && comp?.compset_avg_reviews
      ? `${nOf(gCount, 'Google review')}; the comp set averages ${n0(comp.compset_avg_reviews)}.${comp.review_rank != null && comp.total_in_set != null ? ` You rank #${comp.review_rank} of ${comp.total_in_set}.` : ''}`
      : 'No comp set this scan.',
    'Google');
  check('reputation', 'tripadvisor',
    ta?.rating != null ? scale(ta.rating, RATING_SCALE) : taG ? scale(taG.rating, RATING_SCALE) : null,
    ta?.rating != null ? `${Number(ta.rating).toFixed(1)}${ta.review_count > 0 ? ` from ${nOf(ta.review_count, 'review')}` : ''}.`
      : taG ? `${taG.rating.toFixed(1)}${taG.reviews ? ` from ${nOf(taG.reviews, 'review')}` : ''}, as shown on your Google hotel listing.` : 'No Tripadvisor rating was read this scan.',
    ta?.rating != null ? 'Tripadvisor' : taG ? 'Google hotel listing' : 'Tripadvisor');
  // Our own read of the newest reviews when we have it. A review from the last week hasn't had a fair chance
  // of a reply, so those are left out of the reply rate when enough older ones remain.
  const rv = live?.reviews?.ok ? live.reviews : null;
  const rvSettled = rv ? rv.reviews.filter((x) => x.days == null || x.days >= 7) : [];
  const rvPool = rvSettled.length >= 10 ? rvSettled : rv?.reviews ?? [];
  const rvReplied = rvPool.filter((x) => x.reply).length;
  const rs = rv && rvPool.length >= 10
    ? { total_reviews: rvPool.length, total_responded: rvReplied, response_rate: (rvReplied / rvPool.length) * 100, ours: true, aged: rvPool === rvSettled && rvSettled.length < rv.reviews.length }
    : sent?.response_stats;
  const rsWhich = rs ? `${rs.total_responded === 0 ? 'None' : rs.total_responded} of the ${rs.total_reviews} newest reviews ${rs.aged ? 'that are at least a week old' : 'we read'}` : '';
  const rsHave = rs?.total_responded === 0 || rs?.total_responded === 1 ? 'has' : 'have';
  const rsShare = rs?.total_responded ? ` (${Math.round(rs.response_rate)}%)` : '';
  check('reputation', 'responses',
    rs && rs.total_reviews >= 10 ? scale(rs.response_rate, [[0, 0], [25, 0.3], [50, 0.6], [80, 1]]) : null,
    rs && rs.total_reviews >= 10 ? `${rsWhich} ${rsHave} a reply${rsShare}.` : 'Too few reviews read to tell.',
    rs?.ours ? 'Your newest Google reviews, read by our scanner' : 'Recent Google and Tripadvisor reviews', rs?.ours ? { when: rv.fetchedAt } : {});
  // Themes grouped from our own review read when we have them, in the shape the grading API used.
  const th = live?.themes?.ok ? live.themes : null;
  const sentT = th ? {
    ours: true, read: th.read,
    positive_themes: th.positive.map((t) => ({ theme: t.theme, mentions: t.mentions, example_phrase: t.quote })),
    negative_themes: th.negative.map((t) => ({ theme: t.theme, mentions: t.mentions, example_phrase: t.quote, severity: t.severity })),
  } : sent;
  const pos = (sentT?.positive_themes ?? []).reduce((n, t) => n + (t.mentions || 0), 0);
  const neg = (sentT?.negative_themes ?? []).reduce((n, t) => n + (t.mentions || 0), 0);
  check('reputation', 'themes',
    pos + neg >= 10 ? scale(pos / (pos + neg), [[0.5, 0], [0.6, 0.25], [0.7, 0.5], [0.8, 0.75], [0.9, 1]]) : null,
    pos + neg >= 10 ? `In ${th ? th.read : rs?.total_reviews ?? 'the'} recent reviews, positive themes came up ${nOf(pos, 'time')} and complaints ${neg ? nOf(neg, 'time') : 'not once'}.` : 'Too few reviews read to summarise.',
    th ? 'Your newest Google reviews, themes grouped by AI' : 'Recent reviews, themes grouped by AI', th ? { when: th.fetchedAt } : {});

  // --- Search and local discovery (12) ---
  const rank = serp?.found === false ? 0 : serp?.brand_rank ?? null;
  // A results page we couldn't attribute to sites says nothing about where the hotel ranks.
  const rankKnown = !!serp && bs?.siteHost !== '' && (serp.found != null || serp.brand_rank != null);
  check('discovery', 'brand-rank',
    rankKnown ? (rank === 1 ? 1 : rank >= 2 && rank <= 3 ? 0.6 : rank > 3 ? 0.2 : 0) : null,
    rankKnown ? (rank ? `${flag ? `Your page on ${flag.site}` : 'Your site'} is result #${rank} for “${serp.query}”.` : `${flag ? `Your page on ${flag.site}` : 'Your site'} wasn’t in the top results for “${serp.query}”.`) : bs?.siteHost === '' ? 'We had no website to look for in the results, so this isn’t scored.' : flag && serp?.top_results?.some((r) => r.owner === 'sister') ? `The search brought up other pages on ${flag.site}, and we couldn’t find yours among them, so this isn’t scored.` : serp ? 'The results page couldn’t be read clearly this scan, so this isn’t scored.' : 'Not searched this scan.',
    serpSrc, { when: serp?.checked_at });
  // When a sister hotel nearby answers to the same search, Google can hold the panel back. That isn't a fault in the listing.
  const twin = serp?.has_knowledge_panel === false && (serp.top_results ?? []).some((r) => r.owner === 'sister' && looksLikeHotel(r.title, audit.hotelName));
  check('discovery', 'panel',
    twin ? null : serp && serp.has_knowledge_panel != null ? (serp.has_knowledge_panel ? 1 : 0) : null,
    twin ? 'No knowledge panel appeared, but the same search also brought up another hotel of your brand, so Google may not have known which one was meant. Not scored.' : serp && serp.has_knowledge_panel != null ? (serp.has_knowledge_panel ? 'A knowledge panel appears on a search for your name.' : 'No knowledge panel appeared.') : 'Not searched this scan.',
    serpSrc, { when: serp?.checked_at, ...(twin ? { status: 'na' } : {}) });
  // Our own crawl is the better reading of the page when we have one.
  const DRAWN = 'Your home page, or part of it, is drawn by script, so we couldn’t tell. Not scored.';
  const gc = web ? {
    schema_lodging: web.schema.lodging ? true : webSolid && !web.inScripts?.schema ? false : null,
    h1_present: web.h1.length > 0 ? true : webSolid && !web.inScripts?.h1 ? false : null,
    meta_description: web.description ? true : webSolid ? false : null,
    og_tags: web.og.title || web.og.image ? true : webSolid ? false : null,
  } : geo?.result?.checks ?? null;
  const geoWhen = web ? web.fetchedAt : geo?.fetched_at;
  const geoCheck = (id, key, yes, no) => check('discovery', id,
    gc && gc[key] != null ? (gc[key] ? 1 : 0) : null,
    gc && gc[key] != null ? (gc[key] ? yes : no) : web ? DRAWN : noSite,
    'Your home page', { when: geoWhen });
  // A page that calls itself a local business tells search engines something, but not that it is a hotel.
  const markup = !web || web.schema.lodging ? '' : web.schema.broken ? 'broken' : web.schema.types.includes('LocalBusiness') ? 'local' : '';
  if (markup === 'broken') {
    check('discovery', 'schema-hotel', 0.4, 'Hotel structured data is on your home page, but its code has a mistake in it and doesn’t parse, so search engines may not be able to read it.', 'Your home page', { when: geoWhen });
  } else if (markup === 'local') {
    check('discovery', 'schema-hotel', 0.4, 'Your home page describes itself to search engines as a local business, not as a hotel.', 'Your home page', { when: geoWhen });
  } else geoCheck('schema-hotel', 'schema_lodging', 'Hotel structured data is present.', 'No Hotel or LodgingBusiness structured data on the home page.');
  geoCheck('h1', 'h1_present', 'The home page has a main heading.', 'The home page has no main (H1) heading.');
  const blank = (name) => (web?.blankTags ?? []).includes(name);
  geoCheck('meta-desc', 'meta_description', 'A meta description is set.', blank('description') ? 'The meta description on the home page is empty.' : 'No meta description on the home page.');
  geoCheck('og', 'og_tags', 'Sharing tags are set.', blank('og:title') || blank('og:image') ? 'The sharing (Open Graph) tags on the home page are empty.' : 'No sharing (Open Graph) tags on the home page.');
  if (web) {
    const blocked = web.noindex || web.robots.blocksAll;
    check('discovery', 'crawlable',
      blocked ? 0 : web.sitemap.found ? 1 : web.sitemap.unsure ? null : 0.5,
      blocked ? (web.noindex ? 'The home page tells search engines not to index it.' : 'robots.txt tells Google to stay out of the whole site.')
        : web.sitemap.found ? `Nothing blocks Google, and a sitemap lists ${web.sitemap.urls} ${web.sitemap.urls === 1 ? 'entry' : 'entries'}.` : web.sitemap.unsure ? 'Nothing blocks Google. Your site didn’t answer when we asked for its sitemap, so this isn’t scored.' : 'Nothing blocks Google, but no sitemap was found.',
      'robots.txt and sitemap on your site', { when: web.fetchedAt });
  } else {
    check('discovery', 'crawlable', null, noSite, '');
  }
  // Searches without the hotel's name ("hotels in Honolulu"): where Google's own hotel list places you, in the
  // whole list and among hotels of your star class. Open web results go to OTAs and guides for nearly every
  // hotel, so they're shown in the report, not scored.
  const town = (live?.market?.readings ?? []).find((m) => m?.ok && m.kind === 'hotels') ?? null;
  const townAll = town?.list ?? [];
  // Its own listing first, then its exact name, so a similar name higher up the list isn't taken for it.
  const myNames = [audit.hotelName, lh?.name].filter(Boolean);
  const myPlace = (list) => [(h) => !!lh?.token && h.token === lh.token, (h) => myNames.some((n) => sameName(h.name, n)), (h) => !(lh?.token && h.token) && myNames.some((n) => likeName(h.name, n))]
    .map((is) => list.findIndex(is)).find((i) => i >= 0) ?? -1;
  const townClass = lh?.hotelClass != null ? townAll.filter((h) => h.hotelClass === lh.hotelClass) : [];
  const placeScore = (i) => (i < 0 ? 0 : i < 3 ? 1 : i < 6 ? 0.75 : i < 10 ? 0.5 : 0.25);
  const places = [
    townAll.length >= 5 ? { all: true, i: myPlace(townAll), n: townAll.length } : null,
    townClass.length >= 3 ? { all: false, i: myPlace(townClass), n: townClass.length } : null,
  ].filter(Boolean);
  const placeText = (p) => (p.all
    ? (p.i >= 0 ? `In Google’s hotel list for “${town.query}” you’re #${p.i + 1} of ${p.n}.` : `You’re not among the ${p.n} hotels Google lists first for “${town.query}”.`)
    : (p.i >= 0 ? ` Among the ${lh.hotelClass}-star hotels there, you’re #${p.i + 1} of ${p.n}.` : ` None of the ${p.n} ${lh.hotelClass}-star hotels there is you.`));
  // A hotel's own site in the regular results is rare, since OTAs and guides hold most of them. So it is credited when
  // it's there and never missed when it isn't. A hotel on its group's site shares that domain with sister hotels, so the
  // result has to name this one too.
  const myRoot = siteOf(site);
  const onGroupSite = (() => { try { return new URL(site).pathname.replace(/\/$/, '').length > 1; } catch { return false; } })();
  const namesMe = (title) => { const w = core(audit.hotelName).split(' ').filter(Boolean); const t = ` ${norm(title)} `; return w.length > 0 && w.every((x) => t.includes(` ${x} `)); };
  const myResult = (m) => (myRoot ? m.results.find((r) => r.domain && siteOf(r.domain) === myRoot && (!onGroupSite || namesMe(r.title))) ?? null : null);
  const inResults = (live?.market?.readings ?? []).filter((m) => m?.ok && m.kind !== 'hotels').map((m) => ({ query: m.query, at: myResult(m)?.position ?? null })).filter((x) => x.at != null && x.at <= 10).sort((a, b) => a.at - b.at)[0] ?? null;
  const listed = places.length ? places.reduce((t, p) => t + placeScore(p.i), 0) / places.length : null;
  // Missing from that list isn't always a low rank. A hotel no site had a rate for may have been sold out or closed for
  // the season, and one Google files under vacation rentals isn't in its list of hotels at all.
  const missing = places.length > 0 && places.every((p) => p.i < 0) && !inResults;
  const pricedNights = (live?.prices?.ok ? live.prices.nights ?? [] : []).filter((n) => n.ok);
  // The list is kept for a week, so its night may not be one priced here. Then every stay has to be empty, two at least.
  const townNight = pricedNights.find((n) => n.checkIn === town?.night);
  const noRoom = missing && (townNight ? !townNight.rates?.length : pricedNights.length >= 2 && pricedNights.every((n) => !n.rates?.length));
  const asRental = missing && !!lh?.token && (town?.rentals ?? []).includes(lh.token);
  check('discovery', 'non-brand',
    listed == null || noRoom || asRental ? null : inResults ? Math.max(listed, inResults.at <= 3 ? 0.9 : 0.6) : listed,
    asRental ? 'Google lists you with vacation rentals in your town, not with hotels, so you aren’t in its hotel list. Not scored.'
      : noRoom ? `You weren’t in Google’s hotel list for your town, but no site showed a rate for you on ${townNight ? 'the same night' : 'the nights we checked'} either. You may have been sold out or closed, so this isn’t scored.`
      : places.length
      ? `${(places[0].all && places[0].i < 0 ? places.slice(0, 1) : places).map(placeText).join('')}${inResults ? ` Your own site is #${inResults.at} in the regular results for “${inResults.query}”, where few hotels’ sites appear.` : ''}`
      : 'Not observed. Google’s hotel list for your town wasn’t read this scan.',
    'Google searches for a hotel in your town, read by our scanner', { when: town?.checkedAt });


  // --- Profiles and listings (10) ---
  // Whether Google has a profile for the hotel at all, and whether the hotel has claimed it.
  const prof = live?.gbp?.ok ? live.gbp : null;
  const profileFound = prof?.found || !!lh || !!(gbp && !gbp.ours) ? true : prof ? false : null;
  check('profiles', 'gbp-exists',
    profileFound == null ? null : profileFound ? 1 : 0,
    profileFound == null ? 'Not read this scan.'
      : profileFound ? `Google has a profile for ${prof?.name || lh?.name || audit.hotelName}.`
        : `We searched Google Maps for “${prof.query}” and found no profile for this hotel. Guests searching on Google or Maps won’t see you.`,
    prof ? 'Google Maps, read by our scanner' : 'Google Business Profile', { when: prof?.checkedAt ?? when });
  check('profiles', 'gbp-claimed',
    prof?.found && prof.unclaimed != null ? (prof.unclaimed ? 0 : 1) : null,
    !prof || (prof.found && prof.unclaimed == null) ? 'Not read this scan.'
      : !prof.found ? (profileFound ? 'Google lists this hotel, but we couldn’t match its Maps profile, so we can’t tell whether it’s claimed.' : 'No profile found, so there is nothing to claim yet.')
        : prof.unclaimed ? 'Google shows “Own this business?” on your profile, so no one has claimed it. Until you do, anyone can suggest edits to your hours, phone and website, and you can’t reply to reviews as the owner.'
          : 'Claimed. Google doesn’t show “Own this business?” on your profile.',
    'Google Maps, read by our scanner', { when: prof?.checkedAt ?? when });
  // Our own read has no open/closed flag. A listing Google shows rates on for coming dates is live and open.
  const status = gbp?.business_status ?? null;
  const selling = !!px && nights.some((n) => n.rates.length > 0);
  check('profiles', 'gbp-live',
    status != null ? (status === 'OPERATIONAL' ? 1 : 0) : selling ? 1 : null,
    status != null ? (status === 'OPERATIONAL' ? 'Listed as open.' : `Listed as ${String(status || 'unknown').toLowerCase().replace(/_/g, ' ')}.`)
      : selling ? 'Google shows rates on your listing for upcoming dates, so it is live and open to guests.' : 'Profile status not read this scan.',
    status != null ? 'Google Business Profile' : selling ? priceSrc : '', status == null && selling ? priceWhen : {});
  // The phone number Google shows against the home page's tap-to-call links. Flagged, never scored: a tracking line is a
  // fair reason to differ. The crawl keeps four numbers, so with four one may be missing, and a number that a script
  // writes into the page isn't seen at all.
  const tapToCall = web?.inScripts?.phone ? [] : web?.contact?.phones ?? [];
  if (digits(lh?.phone).length > 7 && tapToCall.length > 0 && tapToCall.length < 4 && tapToCall.every((p) => digits(p).length > 7 && !sameNumber(p, lh.phone))) {
    flags.push(`Your Google listing shows the phone number ${lh.phone}. The tap-to-call ${tapToCall.length === 1 ? 'number on your home page is' : 'numbers on your home page are'} different. If Google’s is a call-tracking line, that is fine. If it is out of date, guests are calling the wrong number.`);
  }
  check('profiles', 'gbp-phone',
    gbp ? (gbp.has_phone ? 1 : 0) : null,
    gbp ? (gbp.has_phone ? 'A phone number is listed.' : 'No phone number on the profile.') : 'Profile not read this scan.',
    'Google Business Profile');
  check('profiles', 'gbp-hours', null,
    'Not applicable. Google doesn’t let hotels edit opening hours, so we don’t check them.', 'Google Business Profile', { status: 'na' });
  const sources = [...new Set(allSellers.length ? allSellers.map((r) => r.source) : bp?.ota_sources ?? [])];
  // Exact names only: "Hotelscombined" isn't Hotels.com.
  const soldOn = new Set(sources.map(chanKey));
  const majors = ['Booking.com', 'Expedia', 'Hotels.com', 'Agoda', 'Priceline'].filter((b) => soldOn.has(chanKey(b)));
  const smaller = siteCount(sources.map((source) => ({ source }))) - majors.length;
  const overStays = nights.length > 1 ? ` across the ${nights.length} stays we sampled` : '';
  check('profiles', 'otas',
    ratesRan && sources.length > 0 ? scale(majors.length, [[0, 0], [1, 0.6], [2, 1]]) : null,
    ratesRan && sources.length > 0
      ? (majors.length
        ? `${joinNames(majors)} showed a rate for you${smaller > 0 ? `, and so did ${smaller} other ${smaller === 1 ? 'site' : 'sites'}` : ''}${overStays}.${smaller >= 15 ? ' Most of the others are small resellers. That many often means wholesale rates are being resold, so ask your wholesale partners where your rates go.' : ''}`
        : `${sold(sources.map((source) => ({ source })))} showed a rate${overStays}, none of them a major OTA in the names we could read.`)
      : 'Not read this scan.',
    'Google hotel search');
  const taFound = !!ta && (ta.rating != null || ta.review_count > 0);
  check('profiles', 'tripadvisor-listed',
    platforms || lh ? (taFound ? 1 : platforms ? 0 : null) : null,
    taFound ? `Found${ta.review_count > 0 ? `, with ${nOf(ta.review_count, 'review')}` : ''}${ta.ours ? ', as shown on your Google hotel listing' : ''}.`
      : platforms ? 'No Tripadvisor listing was matched to this hotel.'
        : lh ? 'Your Google hotel listing shows no Tripadvisor rating. That isn’t proof there is no listing, so this isn’t scored.' : 'Not read this scan.',
    ta?.ours ? 'Google hotel listing' : 'Tripadvisor');
  // The basics, side by side. A site's markup can describe a sister hotel, so it only counts when its name isn't another's.
  const inMarkup = web?.schema?.lodging ?? null;
  const townState = `${audit.city ?? ''} ${audit.state ?? ''}`;
  const siteFacts = inMarkup && !(inMarkup.name && namedIn(inMarkup.name, audit.hotelName, townState) === false) ? inMarkup : null;
  const taPage = live?.tripadvisor?.ok && live.tripadvisor.found ? live.tripadvisor : null;
  // A number guests can see on the site counts before one only search engines read, which a site builder may have left as a sample.
  const elsewhere = [lh?.phone, mp?.phone, taPage?.phone].filter((p) => digits(p).length > 7);
  const shownPhones = (web?.contact?.phones ?? []).filter((p) => digits(p).length > 7);
  const seenIn = (list, p) => list.some((q) => sameNumber(p, q));
  // Four or more with none of them known elsewhere is a group's page, and could be any hotel's.
  const useShown = shownPhones.length > 0 && (shownPhones.length < 4 || shownPhones.some((p) => seenIn(elsewhere, p)));
  const inCode = digits(siteFacts?.telephone).length > 7 ? siteFacts.telephone : '';
  const sitePhones = useShown ? shownPhones : inCode ? [inCode] : [];
  const codePhone = useShown && inCode && !seenIn([...elsewhere, ...shownPhones], inCode) ? inCode : '';
  const facts = compareListings([
    lh && { source: 'Google hotel listing', name: lh.name, address: lh.address, phone: lh.phone, checkIn: lh.checkIn, checkOut: lh.checkOut },
    mp && { source: 'Google Maps', name: mp.name, address: mp.address, phone: mp.phone },
    web && { source: 'Your website', name: siteFacts?.name, address: siteFacts?.address, phones: sitePhones, checkIn: siteFacts?.checkIn, checkOut: siteFacts?.checkOut },
    taPage && { source: 'Tripadvisor', name: taPage.name, address: taPage.address, phone: taPage.phone },
  ], townState);
  const factsOff = facts.filter((r) => r.state === 'differs');
  const factsSame = facts.filter((r) => r.state === 'same');
  const factSources = [...new Set(facts.flatMap((r) => r.values.map((v) => v.source)))];
  const placeWord = (x) => ({ 'Your website': 'your website', 'Google hotel listing': 'your Google hotel listing' }[x] ?? x);
  const factWord = { name: 'name', address: 'address', phone: 'phone number', checkIn: 'check-in time', checkOut: 'check-out time' };
  check('profiles', 'accuracy', null,
    (factsOff.length ? `${factsOff.map((r) => `Your ${factWord[r.key]} isn’t the same everywhere: ${joinNames([...new Set(r.values.map((v) => v.as))].map((value) => `${value} on ${joinNames(r.values.filter((v) => v.as === value).map((v) => placeWord(v.source)))}`))}.`).join(' ')}${factsOff.some((r) => r.key === 'phone') ? ' A call-tracking line is a fair reason for a phone number to differ.' : ''}`
      : factsSame.length ? `Your ${joinNames(factsSame.map((r) => factWord[r.key]))} ${factsSame.length === 1 ? 'agrees' : 'agree'} wherever we saw ${factsSame.length === 1 ? 'it' : 'them'}: ${joinNames(factSources.map(placeWord))}.`
        : 'We didn’t get the same detail from two places this scan, so there was nothing to compare.')
      + (codePhone ? ` The details your website’s code gives search engines list ${codePhone}, which we didn’t see anywhere else. If that isn’t your number, ask whoever runs your site to correct it.` : ''),
    'Google, your website and Tripadvisor', { when: lh ? px?.fetchedAt ?? live?.prices?.fetchedAt : live?.gbp?.checkedAt, seen: factsOff.length + factsSame.length > 0, differs: factsOff.length > 0 || !!codePhone });
  check('profiles', 'details', null,
    'We don’t compare room, amenity or policy details between listings yet. Apple Maps, Bing and ChatGPT business profiles aren’t read yet.', '');

  // --- Photos and media (10) ---
  // Google listing (15), the photo read (coverage 30, quality 25, site images 10), and our crawl of the site (count 5, file age 5, video 10).
  const photos = gbp?.photo_count ?? null;
  check('media', 'gbp-photos',
    // Our own read of the listing returns only its first few photos, so six or more is as far as it can tell.
    photos != null ? (gbp.photosFromListing ? (photos >= 6 ? 1 : scale(photos, [[0, 0], [5, 0.8]])) : scale(photos, [[0, 0], [5, 0.5], [10, 1]])) : null,
    photos != null
      ? (gbp.photosFromListing
        ? (photos >= 6 ? `Your Google hotel listing carries photos. We read the first ${photos}, so the real number is likely far higher.` : `${photos} ${photos === 1 ? 'photo' : 'photos'} found on your Google hotel listing.`)
        : photos >= 10 ? 'Ten or more photos. Our source stops counting at ten, so the real number may be far higher.' : `${nOf(photos, 'photo')} found.`)
      : 'Profile not read this scan.',
    gbp?.photosFromListing ? 'Google hotel listing' : 'Google Business Profile');
  // What the photos show and how good they are, from our photo read (an AI vision read of the first
  // photos on the Google listing and the website's main images). Each finding names the photos behind it.
  const look = live?.look?.ok ? live.look : null;
  // Only photos that show the hotel's spaces are judged for quality: portraits, history and food aren't.
  const shown = readPhotos(look);
  const lp = shown.photos;
  const judged = shown.spaces;
  const flawed = shown.flawed;
  // We look at a handful of photos. When the website has a photo file named for a shot, the hotel has that shot.
  const SHOT_FILES = { 'guest room': ['rooms'], bathroom: ['bathroom'], 'outside of the hotel': ['setting'], 'shared spaces': ['common', 'pool', 'dining', 'wellness', 'events'] };
  const named = (shot) => (SHOT_FILES[shot] ?? []).some((k) => web?.media?.kinds?.[k] > 0);
  const shotsMiss = shown.missing.filter((s) => !named(s));
  const shotsNamed = shown.missing.filter(named);
  const alsoNamed = (list) => (list.length ? ` Your site has photo files named for ${shotNames(list)}, so we don’t count ${list.length === 1 ? 'that' : 'those'} as missing.` : '');
  const SHOT = { 'guest room': 'a guest room', bathroom: 'a bathroom', 'outside of the hotel': 'the outside of the hotel', 'shared spaces': 'the shared spaces' };
  const shotNames = (list, or = false) => { const xs = list.map((x) => SHOT[x] ?? x); return or && xs.length > 1 ? `${xs.slice(0, -1).join(', ')} or ${xs.at(-1)}` : joinNames(xs); };
  const lookWhen = look ? { when: look.fetchedAt } : {};
  check('media', 'coverage',
    lp.length >= 5 ? 1 - shotsMiss.length / shown.shots : null,
    lp.length >= 5
      ? (shotsMiss.length ? `None of the ${lp.length} photos we read shows ${shotNames(shotsMiss, true)}.`
        : `The ${lp.length} photos we read show ${shotNames(Object.keys(SHOT).filter((s) => !shown.missing.includes(s)))}.`) + alsoNamed(shotsNamed)
      : 'Not observed. Too few photos could be read this scan.',
    'Photo read of your Google listing and website', lookWhen);
  check('media', 'quality',
    judged.length >= 5 ? scale(1 - flawed.length / judged.length, [[0.4, 0], [0.6, 0.35], [0.8, 0.75], [0.95, 1]]) : null,
    judged.length >= 5
      ? (flawed.length ? `An AI read marked ${flawed.length} of the ${judged.length} photos that show the hotel’s spaces${flawed.length > 3 ? ', including' : ':'} ${flawed.slice(0, 3).map((p) => `${p.src === 'site' ? 'website' : 'listing'} photo ${p.n} (${p.faults.join(', ')})`).join('; ')}. It can be wrong, so look before you replace one.` : `An AI read of the ${judged.length} photos that show the hotel’s spaces found no obvious fault.`)
      : 'Not observed. Too few photos could be read this scan.',
    'Photo read of your Google listing and website', lookWhen);
  // From our crawl of the site: how many photos it has, how old the files are, and whether there is video.
  const md = web?.media ?? null;
  const pics = siteImages(look, md);
  const heavyShare = pics.heavy.length / Math.max(1, pics.measured, pics.heavy.length);
  check('media', 'site-images',
    pics.heavy.length ? Math.max(0, 1 - heavyShare) : pics.wide && pics.measured >= 2 ? 1 : null,
    pics.heavy.length ? `${pics.heavy.length} ${pics.heavy.length === 1 ? 'photo' : 'photos'} on your site ${pics.heavy.length === 1 ? 'is' : 'are'} over 4.5 MB, which slows the page on a phone.`
      : pics.measured < 2 ? 'Not observed. Too few of your website’s photos could be measured.'
        : pics.wide ? `The widest photo we measured on your site is ${n0(pics.widest)} pixels across, enough to fill a large screen, and none we measured is over 4.5 MB.`
          : `The ${pics.measured} photos we measured are up to ${n0(pics.widest)} pixels across. That’s plenty for a photo shown small, and we can’t tell from a sample whether any of yours fill the screen, so it isn’t scored.`,
    'Your website’s images, measured by our scanner', look ? lookWhen : { when: web?.fetchedAt });
  const mediaSrc = md?.galleryRead ? 'Our crawl of your home page and photo gallery' : 'Our crawl of your home page';
  const mediaWhen = { when: web?.fetchedAt };
  const tabVideo = (prof?.photoTabs ?? []).some((t) => /video/i.test(t));
  // Past 30 we print "30 or more": page code can name one photo in ways we can't match up, so a large count runs high.
  check('media', 'site-count',
    // Without a gallery page we have only counted the home page, which says little about the rest of the site.
    !md ? null : md.count >= 30 ? 1 : md.galleryRead && !md.galleryThin && webSolid ? scale(md.count, [[0, 0], [5, 0.3], [15, 0.7], [30, 1]]) : null,
    !md ? (web ? 'This reading of your site predates our photo count.' : noSite)
      : md.galleryThin && md.count < 30 ? 'Your gallery page adds its photos after it loads, so we couldn’t count them. Not scored.'
      : webSolid || md.count >= 30
        ? `${md.count >= 30 ? '30 or more' : md.count} different ${md.count === 1 ? 'photo' : 'photos'} found on your home page${md.galleryRead ? ' and gallery page' : ''}.${md.galleryRead || md.count >= 30 ? '' : ' We saw no gallery page linked from it, so we can’t count the rest of your site. Not scored.'}`
        : 'Your site draws its photos with script, so we couldn’t count them.',
    mediaSrc, mediaWhen);
  // File age: the server’s date for each photo file, or a date in its address. A floor, since a site move resets it.
  // At least half the photos have to carry a date, or a few old ones would speak for all of them.
  const agePool = md ? md.placed ?? md.count : 0;
  const datedWell = !!md && md.dated >= 5 && md.dated >= agePool / 2 && !!md.medianDate && md.medianMonths != null;
  check('media', 'file-age',
    datedWell ? scale(md.medianMonths, [[18, 1], [36, 0.5], [60, 0]]) : null,
    datedWell
      ? `Of the ${md.dated} photo files on your site that carry a date, half are from ${monthYear(md.medianDate)} or earlier${md.medianMonths > 0 ? `, ${nOf(md.medianMonths, 'month')} ago` : ''}. A site move can reset file dates, so the photos may be older than this.`
      : !md ? (web ? 'Not read this scan.' : noSite) : md.dated ? `Only ${md.dated} of the ${agePool} photo files we looked at ${md.dated === 1 ? 'carries' : 'carry'} a date, too few to say how old your photos are. Not scored.` : 'None of the photo files we looked at carries a date, so we can’t say how old they are. Not scored.',
    'The photo files on your site', mediaWhen);
  const siteVideo = !!md && (md.video.tags + md.video.embeds + md.video.files > 0 || md.video.og);
  check('media', 'video',
    siteVideo ? 1 : tabVideo ? 0.6 : md && webSolid && !md.video.hint ? 0 : null,
    siteVideo ? `Video found on your site${md.video.hosts.length ? `, hosted on ${md.video.hosts.join(' and ')}` : ''}.${md.tour ? ' There is a virtual tour too.' : ''}`
      : tabVideo ? 'Your Google listing has video, but your own site has none on the pages we read.'
        : md && webSolid && md.video.hint ? 'Your page’s code mentions a video, but we couldn’t see one, so this isn’t scored.'
        : md && webSolid ? `No video on the pages we read.${md.tour ? ' There is a virtual tour.' : ''}`
          : md ? 'Your site is built by script, so we couldn’t look for video.' : web ? 'Not read this scan.' : noSite,
    tabVideo && !siteVideo ? 'Google Maps' : mediaSrc, mediaWhen);

  // --- Page speed (4) ---
  check('speed', 'mobile',
    speed?.mobile_score != null ? speed.mobile_score / 100 : null,
    speed?.mobile_score != null ? `Lab score ${speed.mobile_score} out of 100.` : 'Not tested this scan.',
    sp ? 'Google PageSpeed lab test, run by our scanner' : 'Lighthouse lab test', { ...(sp ? { when: sp.fetchedAt } : {}), status: speed?.mobile_score != null ? (speed.mobile_score >= 90 ? 'pass' : speed.mobile_score >= 50 ? 'partial' : 'fail') : 'unknown' });
  check('speed', 'desktop',
    speed?.desktop_score != null ? speed.desktop_score / 100 : null,
    speed?.desktop_score != null ? `Lab score ${speed.desktop_score} out of 100.` : 'Not tested this scan.',
    sp ? 'Google PageSpeed lab test, run by our scanner' : 'Lighthouse lab test', { ...(sp ? { when: sp.fetchedAt } : {}), status: speed?.desktop_score != null ? (speed.desktop_score >= 90 ? 'pass' : speed.desktop_score >= 50 ? 'partial' : 'fail') : 'unknown' });
  // What Chrome measured for real visitors over the last 28 days, when the site has enough of them.
  const fld = sp?.field ?? null;
  const fldWord = { FAST: 'fast', AVERAGE: 'middling', SLOW: 'slow' }[fld?.overall] ?? '';
  check('speed', 'field',
    fld && fldWord ? (fld.overall === 'FAST' ? 1 : fld.overall === 'AVERAGE' ? 0.5 : 0) : null,
    fld && fldWord
      ? `Chrome rates real visits to ${fld.origin ? 'your site as a whole' : 'this page'} as ${fldWord} over the last 28 days${fld.lcp ? `: the main content appears in ${(fld.lcp.value / 1000).toFixed(1)} seconds for three visitors in four` : ''}.`
      : sp ? 'Google has too few real visits on record for this site to report. The lab test above is one simulated visit.'
        : 'Not observed. A lab test is one simulated visit; it isn’t proof that guests have a slow experience.',
    fld && fldWord ? 'Chrome user experience data, via PageSpeed Insights' : '', { when: sp?.fetchedAt, ...(sp && !(fld && fldWord) ? { status: 'na' } : {}) });

  // --- Brand clarity (3) ---
  // The API's own title check is accent-sensitive ("Waikīkī" ≠ "Waikiki"), so we redo it from the search result.
  const ownResult = (serp?.top_results ?? []).find((r) => r.owner === 'you');
  const pageTitle = web?.title || ownResult?.title || '';
  const nameIn = (t) => norm(t).includes(norm(audit.hotelName).replace(/^the /, '')) || namedIn(t, audit.hotelName, `${audit.city ?? ''} ${audit.state ?? ''}`);
  // On a page drawn by script the title we were sent may be a placeholder, so there only a match counts.
  const titleHasName = web?.title ? nameIn(web.title) || (webSolid ? nameIn(web.title) : null) : pageTitle ? nameIn(pageTitle) || null : (gc?.name_in_title === true ? true : null);
  check('brand', 'name-in-title',
    titleHasName == null ? null : titleHasName ? 1 : 0,
    titleHasName == null ? (pageTitle ? `Your title reads “${pageTitle}”. We couldn’t tell whether that names the hotel, so it isn’t scored.` : 'Your page title wasn’t read this scan.')
      : pageTitle ? `Your title reads “${pageTitle}”.` : 'The hotel’s name is in the page title.',
    web ? 'Our crawl of your home page' : 'Google search result for your site', { when: web ? web.fetchedAt : serp?.checked_at });
  check('brand', 'listing-desc', null,
    'Not applicable. Google writes the description on a hotel’s listing, and hotels can’t edit it, so we don’t check it.', 'Google hotel search', { status: 'na' });
  const posn = look?.positioning ?? null;
  check('brand', 'positioning',
    posn ? (posn.clarity === 'clear' ? 1 : posn.clarity === 'vague' ? 0.4 : 0) : null,
    !posn ? 'Not observed. Your home page text wasn’t read this scan.'
      : posn.clarity === 'clear' ? `Your home page says who it’s for (${posn.suits.replace(/\.$/, '')}) and why to pick it: ${posn.reasons.join('; ')}.`
        : posn.clarity === 'vague' ? `Your home page ${posn.suits ? `hints at who it’s for (${posn.suits.replace(/\.$/, '')})` : 'doesn’t say who it’s for'}, but the reasons to choose it are generic${posn.reasons.length ? ` beyond: ${posn.reasons.join('; ')}` : ''}.`
          : 'Your home page says almost nothing about the hotel itself: who it suits, or why to pick it over the hotels nearby.',
    'AI read of your home page text', lookWhen);


  // --- Social presence (5) ---
  // Profiles the hotel links to from its own site are certain to be the hotel's. Prefer them.
  const linked = { ...(web?.social ?? {}) };
  // A profile that shows in a search for the hotel's name and carries its name is the next best evidence.
  const igHit = !linked.instagram ? profileIn(bs?.results, 'instagram.com', about) : null;
  const fbHit = !linked.facebook ? profileIn(bs?.results, 'facebook.com', about) : null;
  // Not finding one is not proof there is none: Google may simply not have shown it.
  const looked = [webSolid && 'linked from your site', bs && 'in a search for your name'].filter(Boolean).join(' or ');
  const unseen = (what) => (looked ? `We saw no ${what} ${looked}. You may still have one, so this isn’t scored.` : 'Not searched this scan.');
  const searched = {
    facebook: fbHit ? { success: true, page_name: fbHit.title.split(/\s[|•·-]\s/)[0].trim(), page_url: 'facebook.com', followers: null, fromSearch: true } : null,
    instagram: igHit ? { success: true, username: igHit.handle, full_name: audit.hotelName, followers: null, fromSearch: true } : null,
  };
  const fb = linked.facebook ? { success: true, page_name: linked.facebook.handle, page_url: linked.facebook.url, followers: null, fromSite: true } : searched.facebook ?? socialData?.facebook;
  const ig = linked.instagram ? { success: true, username: linked.instagram.handle, full_name: '', followers: null, fromSite: true } : searched.instagram ?? socialData?.instagram;
  const fbOk = fb?.success && (fb.page_url || fb.followers != null);
  const fbMatch = fb?.fromSite || fb?.fromSearch ? true : fbOk ? looksLikeHotel(`${fb.page_name ?? ''} ${fb.page_url ?? ''}`, audit.hotelName) : null;
  check('social', 'facebook',
    socialData || fbOk ? (fbOk ? (fbMatch === false ? null : 1) : 0) : null,
    socialData || fbOk
      ? (fbOk ? (fbMatch === false ? `We matched “${fb.page_name}”, which may be a different business, so this isn’t scored.` : fb.fromSite ? `Your site links to facebook.com/${fb.page_name}.` : fb.fromSearch ? `“${fb.page_name}” shows in a search for your name.${webSolid ? ' Your website doesn’t link to it.' : ''}` : `Found: ${fb.page_name || fb.page_url}${fb.followers != null ? `, ${nOf(fb.followers, 'follower')}` : ''}.`) : 'No Facebook page was found.')
      : unseen('Facebook page'),
    'Facebook', { when: fb?.fetched_at });
  const igOk = ig?.success && ig.username;
  const igMatch = ig?.fromSite || ig?.fromSearch ? true : igOk ? looksLikeHotel(`${ig.full_name ?? ''} ${ig.username ?? ''}`, audit.hotelName) : null;
  if (igOk && igMatch === false) flags.push(`The Instagram account our search matched is @${ig.username} (“${ig.full_name}”), which looks like a different property. We left Instagram out of the grade.`);
  if (fbOk && fbMatch === false) flags.push(`The Facebook page our search matched is “${fb.page_name}”, which may not be this hotel. We left it out of the grade.`);
  check('social', 'instagram',
    socialData || igOk ? (igOk ? (igMatch === false ? null : 1) : 0) : null,
    socialData || igOk
      ? (igOk ? (igMatch === false ? `We matched @${ig.username} (“${ig.full_name}”), which looks like a different property, so this isn’t scored.` : ig.fromSite ? `Your site links to @${ig.username}.` : ig.fromSearch ? `@${ig.username} shows in a search for your name.${webSolid ? ' Your website doesn’t link to it.' : ''}` : `Found: @${ig.username}${ig.followers != null ? `, ${nOf(ig.followers, 'follower')}` : ''}.`) : 'No Instagram account was found.')
      : unseen('Instagram account'),
    'Instagram', { when: ig?.fetched_at });
  // The profiles themselves, read by our scanner: when Instagram last posted, how often, and where each profile sends guests.
  const soc = live?.social?.ok ? live.social : null;
  const igp = soc?.instagram ?? null;
  const fbp = soc?.facebook ?? null;
  // Counted from the day it was read, so a saved reading scores the same later.
  const igRead = igp?.checkedAt ?? soc?.checkedAt ?? null;
  const dayStart = (d) => Date.parse(String(d).slice(0, 10));
  const igDays = igp?.lastPost ? Math.round(((dayStart(igRead) || Date.now()) - dayStart(igp.lastPost)) / 864e5) : null;
  check('social', 'current',
    igp && !igp.private && igDays != null ? (scale(igDays, [[7, 1], [30, 0.75], [90, 0.35], [180, 0]]) * (igp.posts90 >= 6 ? 1 : igp.posts90 >= 3 ? 0.85 : 0.7)) : null,
    !igp ? 'Not observed. We couldn’t read your Instagram account this scan.'
      : igp.private ? `@${igp.username} is private, so guests can’t see it.`
        : igDays == null ? `@${igp.username}: ${igp.postsSeen > 0 ? 'its posts came back without dates we could read' : 'no posts came back this scan'}, so we can’t say when it last posted. Not scored.`
          : `@${igp.username} last posted on ${niceDay(String(igp.lastPost).slice(0, 10))}, ${!igRead ? `${nOf(igDays, 'day')} ago` : igDays <= 0 ? 'the day we looked' : igDays === 1 ? 'the day before we looked' : igDays >= 730 ? `${Math.floor(igDays / 365.25) >= 2 ? `more than ${Math.floor(igDays / 365.25)}` : 'about 2'} years before we looked` : `${n0(igDays)} days before we looked`}, with ${igp.posts90} ${igp.posts90 === 1 ? 'post' : 'posts'} in the last 90 days${igp.followers != null ? ` and ${nOf(igp.followers, 'follower')}` : ''}.`,
    'Instagram, read by our scanner', { when: igp?.checkedAt });
  const myHost = hostOf(site);
  const igLinks = igp ? (igp.links?.length ? igp.links : [igp.link].filter(Boolean)) : [];
  // Either address counts when the one on Google forwards to another.
  const homes = [myHost, web ? hostOf(web.finalUrl) : ''];
  const igHome = igp ? leadsHome(igLinks, homes) : null;
  const fbHome = fbp ? leadsHome(fbp.links, homes) : null;
  const linkSeen = [igHome, fbHome].filter((x) => x != null);
  check('social', 'links-home',
    linkSeen.length && myHost ? linkSeen.filter(Boolean).length / linkSeen.length : null,
    !(igp || fbp) || !myHost ? 'Not observed.'
      : [igp ? (igHome ? `Instagram’s bio links to ${myHost}.` : igHome == null ? `Instagram’s bio links to a page of links (${hostOf(igLinks[0])}), which we didn’t open, so it isn’t scored.` : `Instagram’s bio ${igLinks.length ? `links to ${hostOf(igLinks[0]) || 'another site'}, not your site` : 'has no link'}.`) : '',
        fbp ? (fbHome ? `Facebook links to ${myHost}.` : fbHome == null ? 'Facebook links to a page of links, which we didn’t open.' : 'Facebook doesn’t link to your site.') : '',
        fbp?.followers != null ? `Facebook has ${nOf(fbp.followers, 'follower')}.` : ''].filter(Boolean).join(' '),
    'Instagram and Facebook, read by our scanner', { when: soc?.checkedAt });

  // Followers against the comp set. A big number on its own says little: a 40-room inn isn't a 900-room resort. So the
  // yardstick is the middle of the hotels guests compare it with, and only accounts that carry the hotel's own name count,
  // because a chain's account has followers from everywhere.
  const itsOwn = (name, username, hotel) => looksLikeHotel(`${name} ${username}`, hotel) === true || namedIn(name, hotel, `${audit.city ?? ''} ${audit.state ?? ''}`) === true;
  const ownIg = igp && igp.followers != null && itsOwn(igp.name, igp.username, audit.hotelName) ? igp : null;
  const setOf = compSet(audit, live)?.top_competitors ?? [];
  const peers = (live?.peers?.ok ? live.peers.hotels ?? [] : [])
    .filter((h) => h.followers != null && setOf.some((r) => (r.token && r.token === h.token) || sameName(r.name, h.name)))
    .filter((h) => itsOwn(h.profileName, h.username, h.name) && lower(h.username) !== lower(igp?.username ?? ''))
    .filter((h, i, all) => all.findIndex((x) => x.username === h.username) === i)
    .sort((x, y) => y.followers - x.followers);
  const midFollowers = peers.length ? (peers.length % 2 ? peers[(peers.length - 1) / 2].followers : (peers[peers.length / 2 - 1].followers + peers[peers.length / 2].followers) / 2) : null;
  const canRank = !!ownIg && peers.length >= MIN_FOLLOWED && midFollowers > 0;
  const followRank = canRank ? 1 + peers.filter((h) => h.followers > ownIg.followers).length : null;
  check('social', 'followers',
    canRank ? scale(ownIg.followers / midFollowers, [[0.1, 0], [0.5, 0.6], [1, 1]]) : null,
    canRank ? `@${ownIg.username} has ${nOf(ownIg.followers, 'follower')}, ${ordinal(followRank)} of the ${peers.length + 1} accounts we could compare. The middle of the other ${peers.length} is ${n0(Math.round(midFollowers))}.`
      : igp && igp.followers != null && !ownIg ? `We couldn’t confirm that @${igp.username} is this hotel’s own account and not a group’s, so its followers aren’t compared.`
        : !ownIg ? 'We couldn’t read your Instagram followers this scan.'
          : !setOf.length ? 'There’s no comp set to compare your following with.'
          : !live?.peers?.ok ? 'The hotels in your comp set weren’t read this scan.'
            : peers.length >= MIN_FOLLOWED ? 'The accounts we could read in your comp set have no followers, so there’s nothing to compare with.'
            : `We could read an Instagram following for ${peers.length ? `only ${peers.length}` : 'none'} of the hotels in your comp set, too few to compare. Not scored.`,
    'Instagram, read by our scanner', { when: live?.peers?.checkedAt ?? igp?.checkedAt, ...(!canRank && ((ownIg && (live?.peers?.ok || !setOf.length)) || (igp && !ownIg)) ? { status: 'na' } : {}) });

  // --- Guest communication (2) ---
  if (web) {
    const c = web.contact;
    const phone = c.phones.length > 0 || c.phoneInText;
    // Missing from the page's HTML, but its scripts hold one: the script probably shows it, so it isn't a fault.
    const hid = web.inScripts ?? {};
    check('contact', 'phone',
      phone ? 1 : webSolid && !hid.phone ? 0 : null,
      phone ? (c.phones.length ? 'A phone number is shown and can be tapped to call.' : 'A phone number is shown, but it isn’t a tap-to-call link.') : webSolid && !hid.phone ? 'No phone number was found on the home page.' : hid.phone ? 'Your home page’s code holds a phone number, but we couldn’t see whether guests are shown it, so this isn’t scored.' : DRAWN,
      'Our crawl of your home page', { when: web.fetchedAt });
    const reach = c.emails.length > 0 || !!c.page || web.chat;
    check('contact', 'reach',
      reach ? 1 : webWords && !hid.reach ? 0 : null,
      reach ? [c.page && 'A contact page is linked', c.emails.length && 'an email address is shown', web.chat && 'a chat tool is installed'].filter(Boolean).join(', ').replace(/^an /, 'An ').replace(/^a chat/, 'A chat') + '.' : webWords && !hid.reach ? 'No contact page, email address or chat was found on the home page.' : webWords ? 'We saw signs of a way to get in touch, but couldn’t confirm it from the page, so this isn’t scored.' : webSolid ? OTHER_LANGUAGE : DRAWN,
      'Our crawl of your home page', { when: web.fetchedAt });
    check('contact', 'signup',
      web.signup.found ? 1 : webWords && !hid.signup ? 0 : null,
      web.signup.found ? `An email signup is on the home page${web.signup.provider ? `, run through ${web.signup.provider}` : ''}.` : webWords && !hid.signup ? 'No email signup was found on the home page. That’s a choice, not a fault, if you don’t send email.' : webWords ? 'Your home page’s code mentions email or a newsletter, but we couldn’t see a signup, so this isn’t scored.' : webSolid ? OTHER_LANGUAGE : DRAWN,
      'Our crawl of your home page', { when: web.fetchedAt });
    check('contact', 'programme', null,
      'Private. It can’t be seen from outside, so it isn’t scored.', '');
  } else {
    for (const id of ['phone', 'reach', 'signup']) check('contact', id, null, noSite, '');
    check('contact', 'programme', null, 'Private. It can’t be seen from outside, so it isn’t scored.', '');
  }

  // --- AI visibility, sampled (1) ---
  // The grading API's samples plus our own (a narrower question, asked of Google's AI Mode).
  const records = [...(aiData?.records ?? []), ...(live?.ai?.records ?? [])];
  const says = (text, name) => namedIn(text, name, `${audit.city ?? ''} ${audit.state ?? ''}`);
  const samples = records.map((r) => {
    const ours = r.model === 'google-ai-mode';
    const surface = ours ? 'Google AI Mode' : /gpt|chatgpt/i.test(`${r.surface} ${r.model}`) ? 'ChatGPT' : /gemini/i.test(`${r.surface} ${r.model}`) ? 'Gemini' : /claude/i.test(`${r.surface} ${r.model}`) ? 'Claude' : (r.surface || r.model || 'assistant');
    const text = String(r.response_text ?? '');
    const whole = !!r.ok && text.length >= 150;
    // For our own sample we read the answer ourselves: was this hotel named, and which of its comparison set were.
    const mentioned = !whole ? null : ours ? says(text, audit.hotelName) : !!r.mentioned;
    const valid = mentioned != null;
    const named = ours && whole ? (comp?.top_competitors ?? []).map((c) => c.name).filter((n) => says(text, n)) : [];
    const why = valid ? '' : whole ? 'it uses words from your name, and we couldn’t tell if it means you' : r.ok ? 'the answer came back cut short' : 'the request failed';
    return { surface, query: r.query, mentioned, valid, when: r.fetched_at, why, named, sources: ours ? (r.sources ?? []).slice(0, 6) : [] };
  });
  const validSamples = samples.filter((s) => s.valid);
  const queries = [...new Set(samples.map((s) => s.query).filter(Boolean))];
  const mentions = validSamples.filter((s) => s.mentioned).length;
  // The same question can name different hotels an hour later. One answer that names the hotel shows an assistant knows
  // it, so it counts. One that leaves the hotel out shows next to nothing, so it is shown and not held against anyone.
  const oneAnswer = validSamples.length === 1;
  check('ai', 'sample',
    validSamples.length > 1 || mentions ? mentions / validSamples.length : null,
    oneAnswer ? `${mentions ? 'Named' : 'Not named'} in the one answer we could read${validSamples[0].query ? `, to “${validSamples[0].query.replace(/ Name specific hotels\.$/, '')}”` : ''}. ${mentions ? 'Another answer might not name you.' : 'Another answer might name you, so this isn’t held against you.'}`
      : validSamples.length
        ? `Named in ${mentions} of ${validSamples.length} usable answers to ${queries.length} question${queries.length === 1 ? '' : 's'}.`
        : 'No usable answers came back this scan.',
    [...new Set(validSamples.map((s) => s.surface))].join(' and ') || 'AI assistants', { when: validSamples[0]?.when });
  if (queries.length < 4) {
    check('ai', 'breadth', null,
      `Only ${queries.length || 'no'} question${queries.length === 1 ? ' was' : 's were'} asked. A broad “best hotels in the city” question favours the biggest names, so one answer can’t show that a hotel is invisible to AI.`, '');
  }

  // ---------- roll up ----------
  const functions = FUNCTIONS.map((f) => {
    const checks = out[f.key] ?? [];
    const scoredChecks = checks.filter((c) => c.earned != null && c.max > 0);
    const total = checks.reduce((n, c) => n + c.max, 0) || 1;
    const seen = scoredChecks.reduce((n, c) => n + c.max, 0);
    // What the seen checks count for: a passed basic counts by half, everything else in full.
    const counted = scoredChecks.reduce((n, c) => n + countsFor(c), 0);
    const got = scoredChecks.reduce((n, c) => n + countsFor(c) * c.earned, 0);
    // A part with no points left in it is run by the hotel's brand: it sits out of the grade and out of coverage.
    const sitsOut = checks.length > 0 && checks.every((c) => c.max === 0) && checks.some((c) => c.brandRun);
    // One answer from one assistant is reported in words. "Strong" or "Mostly unread" would say too much or too little.
    const word = f.key === 'ai' && oneAnswer ? (mentions ? 'Named in one answer' : 'Not named in one answer') : '';
    return { ...f, checks, coverage: seen / total, counted: counted / total, score: counted > 0 ? Math.round((got / counted) * 100) : null, brandRun: sitsOut, word };
  });
  const seenWeight = functions.reduce((n, f) => n + f.weight * f.coverage, 0);
  // Coverage is measured against the parts that apply to this hotel: all of them for an independent.
  const applicable = functions.reduce((n, f) => n + (f.brandRun ? 0 : f.weight), 0) || 100;
  const coverage = seenWeight / applicable;
  const countedWeight = functions.reduce((n, f) => n + f.weight * f.counted, 0);
  const earned = countedWeight > 0 ? Math.round(functions.reduce((n, f) => n + f.weight * f.counted * (f.score ?? 0), 0) / countedWeight) : null;
  // The missing basics come off the total, each by the same amount.
  const deductions = functions.flatMap((f) => f.checks.filter((c) => c.deducts && c.earned === 0).map((c) => ({ id: `${f.key}.${c.id}`, points: c.deducts, why: c.observed })));
  const score = earned == null ? null : Math.max(0, earned - deductions.reduce((n, d) => n + d.points, 0));
  const graded = score != null && coverage >= MIN_COVERAGE;

  // How much to trust the letter. A big part that went mostly unread makes it partial, whatever the total says.
  const gapWhy = {
    booking: crawl?.elsewhere ? `the website Google lists for you opened a page on ${crawl.elsewhere} that never names your hotel.` : !site && !web ? 'we found no website on the hotel’s Google listing.' : crawl && !crawl.ok ? 'your website didn’t answer our scanner, or turned it away.' : web && !webSolid ? 'your home page is built by script, so its links didn’t show to our scanner.' : web && !webWords ? 'your home page isn’t in English, and this part looks for English words.' : web ? 'we read your home page, but found no booking link we could follow.' : 'your website wasn’t read this time.',
    rates: nights.some((n) => n.rates.length) ? 'rates came back, but too few to judge your own.' : 'no hotel rates came back for the dates we sampled, which can simply mean sold out.',
    reputation: rv ? 'there were too few reviews to judge.' : 'Google’s reviews of the hotel didn’t load this time.',
    discovery: web ? 'the searches for your name and your town didn’t load this time.' : 'your website or the search for your town wasn’t read this time.',
    profiles: prof ? 'your profile loaded, but no booking site showed a rate to check.' : 'your Google profile didn’t load this time.',
    media: look ? 'too few photos could be read to judge.' : 'the photo read didn’t come back.',
  };
  const gaps = functions.filter((f) => f.weight >= BIG_PART && !f.brandRun && f.coverage < 0.5)
    .sort((a, b) => b.weight - a.weight).map((f) => ({ key: f.key, name: f.name, weight: f.weight, why: gapWhy[f.key] ?? 'it wasn’t read this time.' }));
  const gradeState = !graded ? 'incomplete' : gaps.length ? 'partial' : 'full';

  // ---------- hotel identity ----------
  let doubt = false; // the readings may not all be about this hotel
  if (bp?.matched_name && !looksLikeHotel(bp.matched_name, audit.hotelName)) {
    flags.push(`Prices were read from a Google listing named “${bp.matched_name}”. If that isn’t this hotel, the rates section is wrong.`);
    doubt = true;
  }
  const stays = nights.filter((n) => n.rates.length >= 3).length;
  const noParity = nights.some((n) => n.rates.length) && !pRows.length && !gaps.some((g) => g.key === 'rates')
    ? ` Rate parity is the exception: ${nights.some((n) => n.direct) ? 'no rate could be compared fairly with yours' : 'your own price didn’t show'}, so we couldn’t check it.` : '';
  const confidence = {
    level: !graded || doubt ? 'Low' : coverage >= 0.85 && !gaps.length ? 'High' : coverage >= 0.7 ? 'Medium' : 'Low',
    why: doubt ? 'The rates may belong to a different hotel’s listing.'
      : `We read ${Math.round(coverage * 100)}% of the assessment${gaps.length ? `, but not ${joinNames(gaps.map((g) => lower(FUNCTIONS.find((f) => f.key === g.key).short)))}` : ''}.${stays ? ` Rates come from ${stays === 1 ? 'one sampled stay' : stays <= 4 ? `${NUMS[stays]} sampled stays` : `${stays} sampled stays`}.` : ''}${noParity}`,
  };
  const identity = {
    name: audit.hotelName,
    /** Where the Google listing sends guests when it isn't a website of the hotel's own: "facebook.com", or ''. */
    elsewhere: gbp?.elsewhere ?? '',
    /** The brand whose website carries this hotel, or null for an independent. */
    flag: flag ? { parent: flag.parent, site: flag.site } : null,
    /** A collection the hotel belongs to while running under its own name (Autograph, Curio...), or null. */
    softBrand: softBrandOf(lh?.name) ?? softBrandOf(audit.hotelName),
    place: [audit.city, audit.state].filter(Boolean).join(', '),
    website: hostOf(site),
    mapsUrl: gbp?.google_maps_url ?? '',
    bookingEngine: (web?.booking.engines?.length > 1 ? joinNames(web.booking.engines) : web?.booking.engine) || links?.engine || '',
    /** Our comp-set model's guess at the hotel's class. Not an official star rating. */
    hotelClass: comp?.tier_label ?? '',
    /** 'google' when the class is Google's star class for the listing, 'model' when it is the grading API's guess. */
    classSource: comp?.ours ? 'google' : 'model',
    flags,
  };

  // ---------- guest choice ----------
  const rivals = (comp?.top_competitors ?? []).filter((r) => r?.name);
  // Like for like. Best: each hotel's own rate for the first sampled night (its own site, or a major OTA
  // when its site isn't listed), read by our scan for the closest competitors. Otherwise the lowest
  // rate Google shows for each hotel, which is often a reseller's, for every hotel alike.
  const area = px?.area?.checkIn === night ? (px.area.hotels ?? []).filter((h) => h.rate > 0) : [];
  const rivalQuotes = live?.rivals?.ok && live.rivals.checkIn === night ? live.rivals.hotels.filter((h) => h.rate != null) : [];
  const ownBest = direct ?? nights[0]?.rates.find((r) => channels.some((c) => chanKey(c) === chanKey(r.source))) ?? null;
  const ownRates = rivalQuotes.length >= 2 && ownBest != null;
  const rivalOwn = (name) => rivalQuotes.find((h) => h.name === name) ?? rivalQuotes.find((h) => sameName(h.name, name)) ?? null;
  const areaRate = (name) => (live?.prices?.area?.checkIn ?? night) !== night ? null : rivals.find((r) => r.name === name)?.rate ?? area.find((h) => sameName(h.name, name))?.rate ?? area.find((h) => likeName(h.name, name))?.rate ?? null;
  const ownLow = ownRates ? ownBest.rate : rates[0]?.rate ?? null;
  const ownNote = ownRates ? (ownBest === direct ? 'your site' : `on ${ownBest.source}`) : 'lowest shown';
  // The gap is worked out from the two rates in the table, so the words and the figures always agree.
  const whyWith = (why, rate) => {
    // Your rate on a booking site against another hotel's own rate isn't like for like, so no percentage then.
    const r = rate > 0 && mine.rate > 0 && !(ownRates && ownBest !== direct) ? rate / mine.rate : null;
    return [why, r == null ? '' : Math.abs(r - 1) <= 0.05 ? 'about your rate' : `${Math.round(Math.abs(r - 1) * 100)}% ${r > 1 ? 'above' : 'below'} your rate`].filter(Boolean).join(', ');
  };
  const mine = area.length || ownRates
    ? { rate: ownLow, rateNote: ownNote }
    : { rate: direct?.rate ?? lowest?.rate ?? null, rateNote: direct ? 'your site' : lowest ? `lowest found, on ${lowest.source}` : '' };
  const table = [
    { name: audit.hotelName, you: true, rating: gRating, reviews: gCount, ...mine },
    ...rivals.map((r) => {
      if (ownRates) { const h = rivalOwn(r.name); return { name: r.name, you: false, rating: r.rating ?? null, reviews: r.reviews ?? null, rate: h?.rate ?? null, rateNote: h ? (h.basis === 'direct' ? 'their site' : `on ${h.source}`) : '', why: whyWith(r.why, h?.rate) }; }
      const rate = areaRate(r.name); return { name: r.name, you: false, rating: r.rating ?? null, reviews: r.reviews ?? null, rate, rateNote: rate != null ? 'lowest shown' : '', why: whyWith(r.why, rate) };
    }),
  ];
  const priced = table.filter((r) => !r.you && r.rate != null);
  const pricedLower = ownLow != null ? priced.filter((r) => r.rate < ownLow).length : 0;
  const allDirect = ownBest === direct && priced.every((r) => r.rateNote === 'their site');
  const pricedAt = priced.map((r) => r.rate).sort((p, q) => p - q);
  const areaRates = area.map((h) => h.rate).sort((a, b) => a - b);
  const areaMedian = areaRates.length >= 5 ? areaRates[Math.floor(areaRates.length / 2)] : null;
  const areaLow = rates[0]?.rate ?? null;
  const areaLower = areaLow != null ? areaRates.filter((r) => r < areaLow).length : 0;
  const priceLine = ownLow == null ? ''
    : priced.length >= 2 && ownRates && ownBest !== direct
      ? ` Your own site’s rate didn’t show for that night, so there is no like-for-like price comparison. ${ownBest.source} showed you at ${money(ownLow)}; the ${priced.length} hotels we could price showed ${pricedAt[0] === pricedAt.at(-1) ? money(pricedAt[0]) : `${money(pricedAt[0])} to ${money(pricedAt.at(-1))}`}.`
    : priced.length >= 2
      ? ` On price for that night, ${pricedLower === 0 ? `none of the ${priced.length} we could price ${ownRates ? 'was below' : 'showed a lower rate than'} your ${money(ownLow)}` : `${pricedLower === priced.length ? `all ${priced.length}` : `${pricedLower} of the ${priced.length}`} we could price ${ownRates ? 'sold for less than' : 'showed a lower rate than'} your ${money(ownLow)}`}${ownRates ? (allDirect ? ', comparing each hotel’s own rate' : '. That compares the rate on each hotel’s own site, or on a major OTA where its site isn’t listed') : ''}.`
      : areaMedian != null && areaLow != null
        ? ` On price, the lowest rate shown for you on ${niceDay(night)} was ${money(areaLow)}; ${areaLower} of ${areaRates.length} hotels Google lists near you showed less. Those aren’t matched for class or room, so read it as context.`
        : '';
  const ranked = comp?.ours && comp.rating_rank && comp.total_in_set;
  const better = ranked ? comp.rating_rank - 1 : rivals.filter((r) => r.rating != null && gRating != null && r.rating > gRating).length;
  const tied = rivals.filter((r) => r.rating != null && gRating != null && r.rating === gRating).length;
  const choice = rivals.length >= 2 ? {
    scenario: night ? `${nights[0].nights > 1 ? `${nights[0].nights} nights` : 'One night'}, checking in ${niceDay(night)}, ${ownRates ? 'each hotel’s own rate (its own site, or a major OTA where its site isn’t listed)' : 'lowest rate shown on Google’s hotel search'}.` : 'No trip was priced this scan.',
    rows: table,
    peers: rivals.length,
    setSize: comp?.total_in_set ?? null,
    /** High, Medium or Low for our own set; null for the grading API's. */
    confidence: comp?.ours ? comp.confidence ?? null : null,
    radiusKm: comp?.ours ? comp.radius_km ?? null : null,
    ranks: comp?.ours ? { rating: comp.rating_rank ?? null, reviews: comp.review_rank ?? null, price: priceLine ? null : comp.price_rank ?? null, of: comp.total_in_set ?? null } : null,
    /** How the set was chosen: 'same-class' | 'near-class' | 'nearby' from our own listings, or 'model' from the grading API. */
    basis: comp?.ours ? comp.basis : 'model',
    compared: priced.length >= 2 ? ['Google rating', 'Google review count', ownRates ? 'A rate for the same night at each hotel' : 'Lowest rate shown on Google for the same night'] : areaMedian != null ? ['Google rating', 'Google review count', 'Lowest rate shown that night across nearby hotels'] : ['Google rating', 'Google review count'],
    notCompared: [...(priced.length >= 2 ? ['Whether those rates are for a similar room'] : ['Price for the same night at each competitor']), 'Room fit for the party', 'Location for the trip', 'Cancellation and payment terms'],
    area: areaMedian != null ? { median: areaMedian, count: areaRates.length, low: areaRates[0], high: areaRates[areaRates.length - 1], own: areaLow } : null,
    verdict: gRating == null ? 'We couldn’t read your rating, so there is nothing to compare yet.'
      : better === 0
        ? `On guest rating, you lead this set${tied ? ` (level with ${tied})` : ''}.${priceLine ? '' : ' That is the only thing compared so far, so it isn’t a verdict on who wins the booking.'}${priceLine}`
        : `${better} of ${ranked ? comp.total_in_set - 1 : rivals.length} hotels in this set ${better === 1 ? 'carries' : 'carry'} a higher Google rating than yours.${priceLine ? '' : ' That is the only thing compared so far, so it isn’t a verdict on who wins the booking.'}${priceLine}`,
  } : null;

  // ---------- priorities ----------
  const byId = Object.fromEntries(functions.flatMap((f) => f.checks.map((c) => [`${f.key}.${c.id}`, { c, f }])));
  const partPoints = (f) => f.checks.reduce((n, c) => n + c.max, 0) || 100;
  const stake = (key) => { const x = byId[key]; return x && x.c.earned != null ? x.f.weight * (x.c.max / partPoints(x.f)) * (1 - x.c.earned) : 0; };
  const cands = [];
  const push = (p) => {
    if (p.points <= 0.15) return;
    const fix = FIXES[p.id] ?? { check: '', owner: 'gm', size: 'M' };
    // Under a flag, the listing on Google and the ranking of the hotel's page are the brand's to change.
    const viaBrand = !!flag && ['no-direct', 'brand-rank'].includes(p.id);
    cands.push({
      ...p, check: fix.check, ownerKey: viaBrand ? 'brand' : fix.owner, effortSize: fix.size,
      ...(viaBrand ? { owner: `${flag.parent}, through your brand contact` } : {}),
      impact: p.points >= 2.5 ? 'High' : p.points >= 1 ? 'Medium' : 'Low',
      reliability: CHECKS[fix.check]?.reliability ?? 'direct',
    });
  };

  if (pBroken.length) {
    const chans = [...new Set(pBroken.map((c) => c.channel))];
    const worst = [...pBroken].sort((a, b) => a.diff - b.diff)[0];
    const sure = pBroken.some((c) => c.basis === 'room') || pBroken.length >= 2;
    push({
      id: 'parity', type: sure ? 'fix' : 'investigate', fn: 'rates', points: stake('rates.parity') * (sure ? 1 : 0.7),
      title: `Bring ${joinNames(chans)} back into rate parity`,
      next: `Compare the same room on ${worst.channel} and your site for ${worst.night ? niceDay(worst.night) : 'the sampled night'}, then check the rate rules in your channel manager.`,
      evidence: `${parityLines(pBroken.slice(0, 3), money)}${pBroken.some((c) => c.basis !== 'room') ? ' Where Google didn’t list rooms, we compared the lowest rate on each site.' : ''}`,
      why: `A guest comparing prices on Google sees ${worst.channel} below your own site for the same night.`,
      outcome: `${joinNames(chans)} ${chans.length > 1 ? 'show' : 'shows'} the same rate as your own site for the same room and dates, within 1%.`,
      owner: 'Revenue manager, with your channel manager', effort: 'Low to check', confidence: sure ? 'Likely' : 'Needs checking',
      proof: `Search the same night on Google, open your site and ${worst.channel}, and compare the same room, rate plan, fees and cancellation terms side by side. If they differ, check the rate rules in your channel manager, then call your ${worst.channel} market manager.`,
    });
  }
  if (leakage.length && direct) {
    const top = leakage[0];
    push({
      id: 'leakage', graded: false, type: 'investigate', fn: 'rates', points: 0.2 + 0.3 * Math.min(1, -top.diff / 0.25),
      title: `Find out how ${top.source} sells your rooms below your own rate`,
      next: `Ask your wholesale partners which of them supplies ${top.source}.`,
      evidence: `${leakage.length === 1 ? 'One site' : `${leakage.length} sites`} other than ${joinNames(channels)} showed a rate below your own site. ${top.night ? `For ${niceDay(top.night)}: ` : ''}${leakage.filter((l) => l.night === top.night).slice(0, 4).map((l) => `${l.source} ${money(l.rate)}`).join(', ')}, against your ${money(top.direct)}. This is rate leakage. It isn’t part of your grade.`,
      why: 'A lower price on a third-party site isn’t necessarily unauthorized. It can be an opaque, package, member or wholesale rate you agreed to. If it isn’t, it undercuts your own site where guests can see it.',
      outcome: 'You know which contract or package feeds those sites, and whether that price is meant to be public.',
      owner: 'Revenue manager', effort: 'Medium', confidence: 'Needs checking',
      proof: `Make a test booking enquiry on ${top.source} and read the supplier and terms. Then ask your wholesale partners which of them distributes to it.`,
    });
  }
  const lpFrom = [lp.some((p) => p.src !== 'site') && 'the first on your Google listing', lp.some((p) => p.src === 'site') && 'the main ones on your website'].filter(Boolean).join(' and ');
  if (lp.length >= 5 && shotsMiss.length) {
    push({
      id: 'photo-gaps', type: 'fix', fn: 'media', points: stake('media.coverage'),
      title: shotsMiss.length > 2 ? 'Add the photos guests look for first' : `Show ${shotNames(shotsMiss)} in your first photos`,
      next: 'Add them to your Google listing and your home page. If they don’t exist yet, book a morning with a photographer.',
      evidence: `We read ${lp.length} photos: ${lpFrom}. None shows ${shotNames(shotsMiss, true)}.`,
      why: 'Guests decide from the first few photos. A room or bathroom they can’t see is a question they take to another hotel, or to the reviews.',
      outcome: `Your Google listing’s first photos and your home page show ${shotNames(shotsMiss)}.`,
      owner: 'Marketing, with your photographer', effort: 'Low if the photos exist', confidence: 'Likely',
      proof: 'Open your hotel on Google Maps and scroll the first ten photos: each of those shots should be there.',
    });
  }
  if (judged.length >= 5 && flawed.length >= 2) {
    const tally = [...flawed.flatMap((p) => p.faults).reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map())].sort((x, y) => y[1] - x[1]).map(([x, n]) => `${n} ${x === 'watermark or text' ? 'with a watermark or text' : x}`);
    push({
      id: 'photo-quality', type: 'fix', fn: 'media', points: stake('media.quality'),
      title: `Look again at ${flawed.length} photos`,
      next: 'Open each one at full size. Where you agree, swap it for a sharper or brighter one.',
      evidence: `An AI read marked ${flawed.length} of the ${judged.length} photos of the hotel’s spaces: ${joinNames(tally)}. It can be wrong. ${flawed.slice(0, 4).map((p) => `${p.src === 'site' ? 'Website' : 'Listing'} photo ${p.n}: ${p.faults.join(', ')}${p.note ? ` (${p.note})` : ''}`).join('. ')}.${flawed.length > 4 ? ` The photos section below shows ${flawed.length === 5 ? 'the other one' : `the other ${flawed.length - 4}`}.` : ''}`,
      why: flawed.every((p) => p.src !== 'site') ? 'These are among the first photos on your Google listing. A dark or blurry one undersells a good room.' : 'A dark or blurry photo undersells a good room.',
      outcome: 'You’ve looked at each one, and replaced any you wouldn’t choose today.',
      owner: 'Marketing', effort: 'Medium', confidence: 'Needs checking',
      proof: 'Open each one on a laptop beside a competitor’s photo of the same kind of space, and keep the better idea.',
    });
  }
  const vid = byId['media.video']?.c;
  if (vid && vid.earned != null && vid.earned < 0.6) {
    push({
      id: 'video', type: 'fix', fn: 'media', points: stake('media.video'),
      title: 'Add a short video of the hotel to your site',
      next: 'Film one minute on a phone: a room, the outside, the shared spaces.',
      evidence: vid.observed,
      why: 'Optional. A 30-second walk-through helps a guest who can’t picture the rooms, and it can run on your Google profile and social channels too.',
      outcome: `A video on your ${md?.galleryRead ? 'home page or gallery' : 'home page'} that loads when it’s tapped, so it doesn’t slow the page.`,
      owner: 'Marketing', effort: 'Medium', confidence: 'Likely',
      proof: `Run the scan again: the video check reads your home page${md?.galleryRead ? ' and gallery' : ''}.`,
    });
  }
  if (posn && posn.clarity !== 'clear') {
    push({
      id: 'positioning', type: 'fix', fn: 'brand', points: stake('brand.positioning'),
      title: 'Say on your home page who the hotel is for and why to pick it',
      next: 'Rewrite the first screen: who it suits, and two concrete reasons to stay.',
      evidence: posn.clarity === 'missing' ? 'Your home page says almost nothing about the hotel itself.' : `Your home page uses general claims${posn.reasons.length ? `; the only specific reasons it gives are: ${posn.reasons.join('; ')}` : ''}.`,
      why: 'A guest comparing hotels looks for the one that suits their trip. General claims such as “luxury” could belong to any of them.',
      outcome: 'The first screen of your home page names who the hotel suits and two or three concrete reasons to stay.',
      owner: 'Marketing', effort: 'Low', confidence: 'Needs checking',
      proof: 'Show your home page to someone who doesn’t know the hotel for ten seconds, then ask who it’s for.',
    });
  }
  if (dNights.length && !dOn.length) {
    push({
      id: 'no-direct', type: 'investigate', fn: 'rates', points: stake('rates.direct-listed') * 0.8,
      title: 'Find out why your own rate is missing from Google’s hotel prices',
      next: `Open your own booking engine for ${dDays(dOff)}. If rooms are open there, ask ${flag ? 'your brand contact' : 'your booking-engine provider'} why Google isn’t showing the rate.`,
      evidence: `${dOff[0].night ? `On ${niceDay(dOff[0].night)}` : 'On the sampled night'}, ${sold(dOff[0].others)} showed a rate for you on Google’s hotel search and your own site didn’t.${dOff.slice(1).map((n) => ` The same on ${niceDay(n.night)}, with ${sold(n.others)}.`).join('')} ${dOff.length === 1 ? 'One date is' : `${dOff.length === 2 ? 'Two' : dOff.length} dates are`} a small sample.`,
      why: 'Guests comparing prices on your Google listing see only booking sites, so one who searched for you by name may book at commission. It may be availability on those dates rather than a missing connection, so check before changing anything.',
      outcome: 'Your official site appears in the price list on your Google hotel listing for open dates.',
      owner: 'Revenue manager, with your booking-engine provider', effort: 'Low to check', confidence: 'Needs checking',
      proof: `Open your own booking engine for ${dDays(dOff)}. If rooms are available there, search the same dates on Google and look for “Official site” among the prices. If it’s missing while rooms are open, ask your booking-engine provider whether its Google Hotels connection is live and sending those rates.`,
    });
  }
  const staleN = web ? web.booking.staleCount : (links?.stale_buttons ?? 0);
  const buttonsN = web ? web.booking.buttons : (links?.buttons ?? 0);
  const staleEx = web ? web.booking.stale[0] : links?.stale?.[0];
  const staleDay = staleEx?.pastDate || staleEx?.checkin || '';
  const staleSaid = [staleEx?.text ? `“${staleEx.text}”` : '', staleDay ? (staleEx?.text ? `(${niceDay(staleDay)})` : niceDay(staleDay)) : ''].filter(Boolean).join(' ');
  if (staleN > 0) {
    push({
      id: 'stale-buttons', type: 'fix', fn: 'booking', points: stake('booking.buttons'),
      title: staleN === 1 ? 'Take the old date out of a booking link' : `Take the old dates out of ${staleN} booking links`,
      next: staleN === 1 ? 'Ask your website provider to take the fixed date out of that link.' : 'Ask your website provider to take the fixed dates out of those links.',
      evidence: `${buttonsN === 1 ? 'The booking link' : `${staleN} of ${buttonsN} booking links`} on your home page ${staleN === 1 ? 'carries' : 'carry'} a check-in date that has already passed${staleSaid ? `${staleN === 1 ? ':' : ', such as'} ${staleSaid}` : ''}.`,
      why: 'Some booking engines correct an old date. Others open on an error or an empty calendar. Tap one to see what a guest gets on yours.',
      outcome: 'Every booking button opens the booking engine on today’s date or with no date set.',
      owner: 'Website provider', effort: 'Low', confidence: 'Confirmed',
      proof: 'Tap each booking button on a phone and reach a date picker every time.',
    });
  }
  for (const [id, x] of [['site-secure', safety?.site], ['engine-secure', safety?.engine]]) {
    const c = byId[`booking.${id}`]?.c;
    if (!c?.deducts || c.earned !== 0) continue;
    const mine = id === 'site-secure';
    const what = mine ? 'website' : 'booking engine';
    push({
      id, type: 'fix', fn: 'booking', points: c.deducts,
      title: x.state === 'bad' && !x.landsInsecure ? `Fix the security warning on your ${what}` : `Give your ${what} a secure connection`,
      next: `Ask your ${mine ? 'website' : 'booking-engine'} provider to ${x.state === 'bad' ? 'renew or replace the certificate' : 'turn on https'}. Many include it at no charge.`,
      evidence: `${c.observed} It takes ${c.deducts} points off your grade.`,
      why: mine ? 'A guest who sees a warning on your site can book the same room on an OTA instead.' : 'Guests type their name and card number here. A warning at that step can end the booking.',
      outcome: `Your ${what} opens with https in the address and no browser warning.`,
      owner: mine ? 'Website provider' : 'Booking-engine provider', effort: 'Low', confidence: 'Confirmed',
      proof: `Open your ${mine ? 'home page' : 'booking page'} in a private window. The address should start with https, with no warning beside it.`,
    });
  }
  const fsBroken = (out.booking ?? []).some((c) => c.id === 'first-step' && c.earned === 0);
  if (fsBroken) {
    push({
      id: 'engine-down', type: 'fix', fn: 'booking', points: stake('booking.first-step'),
      title: 'Fix the booking link that returns an error',
      next: 'Tap your main “book” button on a phone. If it fails for you too, call your website provider today.',
      evidence: `Your main booking link answered with an error${web.booking.firstStep.status ? ` (${web.booking.firstStep.status})` : ''} when we opened it.`,
      why: 'If the booking engine doesn’t load, nobody can book direct.',
      outcome: 'The booking link opens a date picker.',
      owner: 'Website provider, with your booking-engine provider', effort: 'Low', confidence: 'Likely',
      proof: 'Tap the main “book” button on a phone and reach a date picker.',
    });
  }
  if (web ? (webWords && !web.booking.main && !web.booking.scripted && !web.booking.engine) : (links && !links.main)) {
    push({
      id: 'no-engine', type: 'investigate', fn: 'booking', points: stake('booking.engine') * 0.7,
      title: 'Check that your home page links to your booking engine',
      next: 'Open your home page on a phone and look for a “book” button.',
      evidence: 'Our crawl of your home page found no link to a booking engine.',
      why: 'If guests can’t start a booking from the home page, the site can’t sell rooms. The link may also load in a way our crawl can’t see.',
      outcome: 'A visible “book” button on the home page that opens the booking engine.',
      owner: 'Website provider', effort: 'Low to check', confidence: 'Needs checking',
      proof: 'Open the home page on a phone and reach a date picker in one tap.',
    });
  }
  if (rs && rs.total_reviews >= 10 && rs.response_rate < 60) {
    push({
      id: 'responses', type: 'fix', fn: 'reputation', points: stake('reputation.responses'),
      title: 'Reply to more guest reviews',
      next: 'Answer the newest complaint first, then work back.',
      evidence: `${rsWhich} ${rsHave} a management reply${rsShare}.`,
      why: 'Future guests read the replies too. An unanswered complaint stands as the last word.',
      outcome: 'Every new review answered within a few days, complaints first.',
      owner: 'General manager or front office manager', effort: 'Low, ongoing', confidence: 'Confirmed',
      proof: 'The ten most recent Google and Tripadvisor reviews each carry a reply.',
    });
  }
  const majorThemes = (sentT?.negative_themes ?? []).filter((t) => t.mentions >= 3).sort((a, b) => b.mentions - a.mentions);
  const themesFrom = th ? th.read : rs?.total_reviews ?? null;
  if (majorThemes.length && themesFrom) {
    const t = majorThemes[0];
    push({
      id: 'theme', type: 'operations', fn: 'reputation', points: stake('reputation.themes'),
      title: `Decide what to do about “${t.theme}”`,
      next: 'Give it one owner, and decide: fix it, or say it plainly before guests book.',
      evidence: `It came up ${t.mentions} times in ${themesFrom} recent reviews.${t.example_phrase ? ` One guest: “${String(t.example_phrase).slice(0, 180)}${String(t.example_phrase).length > 180 ? '…' : ''}”` : ''}`,
      why: 'This is about the stay itself, so a better listing won’t fix it. What your listings and photos can do is set the expectation honestly before the guest books.',
      outcome: 'Either the underlying issue is addressed, or your room descriptions and photos say plainly what guests will find.',
      owner: 'General manager and owner', effort: 'Varies', confidence: 'Likely',
      proof: 'The theme appears less often in the next three months of reviews.',
    });
  }
  // The lab test is one simulated visit on a slow phone. When Chrome's record of real visitors says they are served
  // well, there is nothing here to fix.
  const fieldFine = fld?.overall === 'FAST' && !fld.origin;
  if (speed?.mobile_score != null && speed.mobile_score < 70 && !fieldFine) {
    push({
      id: 'mobile-speed', type: 'fix', fn: 'speed', points: stake('speed.mobile'),
      title: 'Speed up your home page on phones',
      next: 'Send your website provider the PageSpeed Insights result for your home page and ask what loads first.',
      evidence: `A lab test scored the home page ${speed.mobile_score} out of 100 on a phone${speed.desktop_score != null ? ` and ${speed.desktop_score} on a desktop` : ''}.`,
      why: speed.desktop_score != null && speed.desktop_score > speed.mobile_score ? `The phone score is ${speed.desktop_score - speed.mobile_score} points below desktop. Guests on a phone wait longer for the first screen.` : 'Guests on a phone wait longer for the first screen.',
      outcome: 'A phone lab score of 80 or more, and a first screen that appears in under about 2.5 seconds.',
      owner: 'Website provider', effort: 'Medium', confidence: 'Likely',
      proof: 'Run the page through Google’s PageSpeed Insights and check the mobile score and the real-visitor data, if shown.',
    });
  }
  if (gc && gc.schema_lodging === false) {
    push({
      id: 'schema', type: 'fix', fn: 'discovery', points: stake('discovery.schema-hotel'),
      title: markup === 'broken' ? 'Fix the mistake in your hotel structured data' : 'Add hotel structured data to your home page',
      next: markup === 'broken' ? 'Ask your website provider to correct the block that is already there, or to use the starting code in the online report.' : 'Send your website provider the starting code from the online report.',
      evidence: markup === 'broken' ? 'Your home page has a Hotel block, but its code has a mistake in it and doesn’t parse.'
        : markup === 'local' ? 'Your home page describes itself to search engines as a local business, not as a hotel.'
          : markupTypes(web).length ? `Your home page has ${joinNames(markupTypes(web))} structured data but no Hotel block.` : 'Your home page has no Hotel structured data.',
      why: 'This is the block of code that tells Google and AI assistants, without guessing, your name, address, rating and amenities.',
      outcome: 'A Hotel block on the home page that shows no errors at validator.schema.org.',
      owner: 'Website provider', effort: 'Low', confidence: 'Confirmed',
      proof: 'Paste your home page address into validator.schema.org and look for a Hotel item with no errors.',
    });
  }
  if (rankKnown && rank !== 1) {
    push({
      id: 'brand-rank', type: 'investigate', fn: 'discovery', points: stake('discovery.brand-rank'),
      title: 'Find out why your site isn’t the first result for your own name',
      next: 'Search your hotel’s name and city in a private window and note who ranks first.',
      evidence: rank ? `${flag ? `Your page on ${flag.site}` : 'Your site'} was result #${rank} for “${serp.query}”.` : `${flag ? `Your page on ${flag.site}` : 'Your site'} wasn’t in the top results for “${serp.query}”.`,
      why: 'Someone searching your name already wants your hotel. Whoever ranks above you gets that click first.',
      outcome: 'Your own site is the first organic result for your name and city.',
      owner: 'Website or SEO provider', effort: 'Medium', confidence: 'Likely',
      proof: 'Search your hotel’s name and city in a private window and find your site first.',
    });
  }
  // Tourism-board and destination sites list every hotel in town; they aren't someone passing as this one.
  const tourism = (d) => /^(www\.)?(visit|discover|explore)[a-z-]+\.|tourism|gohawaii\.com|cvb\./i.test(String(d ?? ''));
  const squatter = (serp?.top_results ?? []).find((r) => r.owner === 'other' && !tourism(r.domain) && r.position <= 3 && looksLikeHotel(r.title, audit.hotelName));
  if (squatter && rank === 1) {
    push({
      id: 'brand-squatter', graded: false, type: 'investigate', fn: 'discovery', points: 0.9,
      title: `Check the ${squatter.domain} page that ranks for your name`,
      next: 'Open the page and check whether its rates and details are yours.',
      evidence: `Result #${squatter.position} for “${serp.query}” is “${squatter.title}” on ${squatter.domain}, which isn’t your site or a booking site.`,
      why: 'If it is an old management company or reseller page, it may show out-of-date rates or details under your name.',
      outcome: 'The page is current and approved by you, or it is taken down or redirected to your site.',
      owner: 'General manager', effort: 'Low to check', confidence: 'Needs checking',
      proof: 'Open the page and confirm the details, rates and booking link are yours.',
    });
  }
  if (gbp && gbp.elsewhere && gbp.has_phone) {
    push({
      id: 'gbp-basics', type: 'fix', fn: 'profiles', points: stake('booking.site-linked'),
      title: 'Point your Google profile at your own website',
      next: 'If you have a website, put its address in your Google Business Profile.',
      evidence: `Your Google profile links to ${gbp.elsewhere}, not to a website of your own.`,
      why: 'A guest who finds you on Google lands on a page you don’t control, where booking direct is harder.',
      outcome: 'Your Google profile opens your own site.',
      owner: 'Whoever manages your Google Business Profile', effort: 'Low if you have a website', confidence: 'Confirmed',
      proof: 'Search your hotel on Google and tap the website button.',
    });
  } else if (gbp && (!gbp.has_phone || !gbp.has_website)) {
    push({
      id: 'gbp-basics', type: 'fix', fn: 'profiles', points: stake('profiles.gbp-phone') + stake('booking.site-linked'),
      title: `Add the missing ${!gbp.has_phone && !gbp.has_website ? 'phone number and website' : !gbp.has_phone ? 'phone number' : 'website link'} to your Google profile`,
      next: 'Add it in your Google Business Profile. It takes a few minutes.',
      evidence: `Your Google Business Profile shows ${gbp.has_phone ? 'a phone number' : 'no phone number'} and ${gbp.has_website ? 'a website link' : gbp.elsewhere ? `a link to ${gbp.elsewhere} instead of a website` : 'no website link'}.`,
      why: 'The profile is the first thing most guests see when they search for you.',
      outcome: 'Phone and website both show on the profile.',
      owner: 'Whoever manages your Google Business Profile', effort: 'Low', confidence: 'Confirmed',
      proof: 'Search your hotel on Google and see both on the profile.',
    });
  }
  if (titleHasName === false) {
    push({
      id: 'title', type: 'fix', fn: 'brand', points: stake('brand.name-in-title'),
      title: 'Put the hotel’s name in your home page title',
      next: 'Ask your website provider to start the page title with the hotel’s name.',
      evidence: pageTitle ? `Your title reads “${pageTitle}”.` : 'The hotel’s name isn’t in the page title.',
      why: 'The title is the blue link guests see in search results.',
      outcome: `A title that begins with “${audit.hotelName}”.`,
      owner: 'Website provider', effort: 'Low', confidence: 'Confirmed',
      proof: 'Search your hotel and read the blue link.',
    });
  }
  // A flagged hotel gets no fixes for things its brand runs.
  const priorities = cands.filter((p) => !(flag && BRAND_RUN_PARTS.includes(p.fn))).sort((a, b) => b.points - a.points).slice(0, 5);

  // ---------- strengths ----------
  const strengths = functions.flatMap((f) => f.checks.filter((c) => c.earned != null && c.earned >= 0.85 && c.max > 0)
    .map((c) => ({ label: c.label, observed: c.observed, fn: f.name, value: f.weight * (countsFor(c) / 100) })))
    .sort((a, b) => b.value - a.value).slice(0, 4);

  // ---------- one improvement example ----------
  let example = null;
  if (gc && gc.schema_lodging === false && site) { // `site` here is the hotel's web address
    const url = (() => { try { const u = new URL(site); return `${u.origin}/`; } catch { return ''; } })();
    const block = {
      '@context': 'https://schema.org',
      '@type': 'Hotel',
      name: audit.hotelName,
      url,
      address: { '@type': 'PostalAddress', streetAddress: 'FILL IN', addressLocality: audit.city || 'FILL IN', addressRegion: regionOf(audit.state) || 'FILL IN', postalCode: 'FILL IN', addressCountry: locale.code === 'US' ? 'FILL IN' : locale.code },
      telephone: 'FILL IN',
      ...(gbp?.google_maps_url ? { hasMap: gbp.google_maps_url } : {}),
      checkinTime: 'FILL IN, e.g. 15:00',
      checkoutTime: 'FILL IN, e.g. 11:00',
      amenityFeature: [{ '@type': 'LocationFeatureSpecification', name: 'FILL IN one per amenity', value: true }],
    };
    example = {
      finding: markup === 'broken' ? 'The Hotel structured data on the home page doesn’t parse.' : markup === 'local' ? 'The home page is marked up as a local business, not as a hotel.' : 'The home page carries no Hotel structured data.',
      title: 'A starting block of hotel structured data',
      intro: 'This is a proposal, built only from facts the scan confirmed: your name, website, city and Google Maps listing. Everything marked FILL IN is yours to supply. We didn’t guess at amenities, times or your address.',
      code: `<script type="application/ld+json">\n${JSON.stringify(block, null, 2)}\n</script>`,
      handoff: 'Hand this to whoever maintains your website. It goes in the home page’s <head>.',
    };
  }

  // ---------- observations that aren't scored ----------
  const gAds = evidence(audit, /^google ads presence/i);
  const mAds = evidence(audit, /^meta ads presence/i);
  // Our own read of the two ad libraries, when we have it.
  const la = live?.ads?.ok ? live.ads : null;
  const myMeta = la?.meta ? la.meta.ads.filter((x) => namesHotel(x.page, about) || (!!lh?.name && namesHotel(x.page, { ...about, hotel: lh.name }))) : [];
  const ads = (gAds || mAds || la || bs) ? {
    you: {
      name: audit.hotelName,
      google: la?.google ? la.google.recent > 0 : gAds?.registry?.checked ? !!(gAds.runs_ads_registry ?? gAds.registry.runs_ads_registry) : null,
      googleBy: la?.google ? la.google.advertisers : (gAds?.registry?.advertisers ?? []).filter(Boolean),
      meta: la?.meta ? myMeta.length > 0 : mAds?.status === 'ok' ? !!mAds.running_ads : null,
      /** Detail from our own read: how many Google ads ran, when one last showed, and how many Meta ads are live. */
      detail: la ? {
        googleRecent: la.google?.recent ?? null, googleTotal: la.google?.total ?? null, googleLast: la.google?.lastShown ?? '', googleFormats: la.google?.formats ?? [],
        metaLive: la.meta ? myMeta.length : null, metaPage: myMeta[0]?.page ?? '', metaSince: myMeta.map((x) => x.started).filter(Boolean).sort()[0] ?? '',
        metaOthers: la.meta ? [...new Set(la.meta.ads.filter((x) => !myMeta.includes(x)).map((x) => x.page))].slice(0, 4) : [],
      } : null,
    },
    // Ads are reported for the hotel itself only. Competitors' ads aren't read or shown.
    rivals: [],
    /** Who was advertising on a search for the hotel's own name, from our brand search. Null when not read. */
    brand: bs ? { query: bs.query, own: bs.ownAd, others: [...new Set(bs.ads.filter((x) => x.owner !== 'you').map((x) => x.domain))].slice(0, 6) } : null,
  } : null;

  const themes = sentT ? {
    reviews: th ? th.read : rs?.total_reviews ?? null,
    ours: !!th,
    positive: (sentT.positive_themes ?? []).slice(0, 5).map((t) => ({ theme: t.theme, mentions: t.mentions, quote: t.example_phrase })),
    negative: (sentT.negative_themes ?? []).slice(0, 5).map((t) => ({ theme: t.theme, mentions: t.mentions, quote: t.example_phrase, severity: t.severity })),
  } : null;

  // Google's own review topics and star spread for the listing. Shown, not scored: the themes check already covers what guests say.
  const gTopics = (lh?.topics ?? []).filter((t) => t.mentions >= 10);
  const gStars = lh?.stars ?? [];
  const starTotal = gStars.reduce((t, r) => t + r.count, 0);
  const voice = gTopics.length >= 3 || starTotal >= 20 ? {
    topics: gTopics.map((t) => ({ ...t, negShare: t.negative / Math.max(1, t.positive + t.negative) })).sort((a, b) => b.negShare - a.negShare).slice(0, 10),
    stars: starTotal >= 20 ? [5, 4, 3, 2, 1].map((n) => { const c = gStars.find((r) => r.stars === n)?.count ?? 0; return { stars: n, count: c, share: c / starTotal }; }) : [],
    total: starTotal,
    // Added up from the rounded bars beside it, so the sentence and the bars always agree.
    low: starTotal >= 20 ? [1, 2].reduce((t, n) => t + Math.round(((gStars.find((r) => r.stars === n)?.count ?? 0) / starTotal) * 100), 0) / 100 : null,
  } : null;

  // Where the hotel shows for the searches travellers type. Shown, not scored: the brand-name checks above carry the points.
  const mk = (live?.market?.readings ?? []).filter((m) => m?.ok);
  const label = { you: 'your site', ota: 'booking sites', review: 'review sites', social: 'social', reference: 'reference', other: 'others' };
  // Google's own hotel search for the town: the list behind the hotel box on a results page.
  const townList = mk.find((m) => m.kind === 'hotels')?.list ?? [];
  const myClass = lh?.hotelClass ?? null;
  const placeIn = (list) => { const i = myPlace(list); return { box: i >= 0 ? i + 1 : null, boxSize: list.length, boxShown: list.length >= 3, boxTop: list.slice(0, 3).map((h) => h.name) }; };
  const none = { box: null, boxSize: 0, boxShown: false, boxTop: [] };
  const visRows = [
    ...(bs ? [{
      query: bs.query, kind: 'brand', when: bs.checkedAt,
      organic: bs.brandRank ?? null, organicKnown: bs.found != null,
      ...none, boxNote: '',
      panel: !!bs.hasKnowledgePanel,
      holders: [], otas: bs.results.filter((r) => r.owner === 'ota').length, results: bs.results.length,
    }] : []),
    ...mk.filter((m) => m.kind !== 'hotels').map((m, i) => {
      const mine = myResult(m);
      const tally = {};
      for (const r of m.results) if (r.domain) { const k = mine && r === mine ? 'you' : r.owner; tally[k] = (tally[k] ?? 0) + 1; }
      // The open search uses the whole list. The star-class search uses the hotels of this hotel's class in it.
      const byClass = /\b(star|luxury|cheap) hotels in\b/.test(m.query) && myClass != null;
      const list = /^hotels in\b/.test(m.query) ? townList : byClass ? townList.filter((h) => h.hotelClass === myClass) : [];
      return {
        query: m.query, kind: 'market', when: m.checkedAt,
        organic: mine?.position ?? null, organicKnown: !!m.readable && !!myRoot,
        ...(list.length ? placeIn(list) : none),
        boxNote: byClass && list.length ? `${myClass}-star hotels on the first page` : '',
        panel: null,
        holders: Object.entries(tally).sort((x, y) => y[1] - x[1]).map(([k, n]) => ({ who: label[k] ?? k, count: n })),
        otas: tally.ota ?? 0, results: m.results.filter((r) => r.domain).length,
      };
    }),
  ];
  const mkRows = visRows.filter((r) => r.kind === 'market');
  const visibility = mkRows.length ? {
    rows: visRows,
    town: audit.city ?? '',
    boxSearches: mkRows.filter((r) => r.boxShown).length,
    // Missing from the town's list for a reason that isn't a low rank: shown, and not marked as a failing.
    boxUnscored: noRoom ? 'no site had a rate for you, so you may have been sold out or closed' : asRental ? 'Google lists you with vacation rentals' : '',
    boxHits: mkRows.filter((r) => r.box != null).length,
    organicHits: mkRows.filter((r) => r.organic != null).length,
    searches: mkRows.length,
  } : null;

  // The newest reviews themselves, for the report.
  const recent = rv && rv.reviews.length >= 3 ? {
    when: rv.fetchedAt, total: rv.reviews.length,
    replied: rv.reviews.filter((x) => x.reply).length,
    /** Reviews of three stars or fewer with no reply: the ones a future guest reads most closely. */
    lowUnanswered: rv.reviews.filter((x) => x.rating != null && x.rating <= 3 && !x.reply).length,
    low: rv.reviews.filter((x) => x.rating != null && x.rating <= 3).length,
    average: (() => { const r = rv.reviews.filter((x) => x.rating != null); return r.length ? r.reduce((n, x) => n + x.rating, 0) / r.length : null; })(),
    rows: rv.reviews.filter((x) => x.text).slice(0, 6).map((x) => ({ source: x.source, rating: x.rating, when: x.when, text: x.text.length > 240 ? `${x.text.slice(0, 240).replace(/\s+\S*$/, '')}…` : x.text, replied: !!x.reply })),
  } : null;

  // Where the hotel is listed, from what we already read: the sites showing a rate on Google's hotel search
  // (both sampled nights), the review sites Google gathers on the listing, and who ranks for the hotel's name.
  const listings = px ? (() => {
    // "KAYAK.com" and "Expedia.ca" are KAYAK and Expedia; "trivago DEALS" is trivago.
    const key = chanKey;
    const nightsRead = px.nights.filter((n) => n.ok && n.rates?.length);
    const mineOwn = new Set(nights.map((n) => n.direct).filter(Boolean));
    const seen = new Map();
    for (const n of nightsRead) for (const r of n.rates) { if (r.official || mineOwn.has(r)) continue; const k = key(r.source); const e = seen.get(k) ?? { name: r.source, nights: 0, low: null }; e.nights += 1; e.low = e.low == null ? r.rate : Math.min(e.low, r.rate); seen.set(k, e); }
    // Exact names only: "Hotels.com" must not match "Hotels In America".
    const has = (name) => seen.get(key(name)) ?? null;
    const MAJOR = ['Booking.com', 'Expedia', 'Hotels.com', 'Agoda', 'Priceline', 'Trip.com'];
    const META = ['Tripadvisor', 'KAYAK', 'trivago', 'momondo', 'Hotelscombined', 'Skyscanner'];
    const row = (name) => { const e = has(name); return { name, listed: !!e, nights: e?.nights ?? 0, low: e?.low ?? null }; };
    // Priceline barely sells outside North America, so its absence there is no finding.
    const majors = MAJOR.filter((n) => n !== 'Priceline' || channels.includes(n) || has(n)).map(row);
    const metas = META.map(row);
    const named = new Set([...MAJOR, ...META].map((n) => has(n)).filter(Boolean));
    const others = [...seen.values()].filter((e) => !named.has(e)).map((e) => e.name);
    const reviewSites = [];
    for (const o of px.hotel?.otherSites ?? []) {
      if (o.rating == null || reviewSites.some((r) => norm(r.source) === norm(o.source))) continue;
      reviewSites.push({ source: o.source, rating: o.rating, max: o.max ?? 5, reviews: o.reviews ?? null });
    }
    const ranking = bs ? bs.results.filter((r) => r.owner === 'ota' || r.owner === 'review').map((r) => ({ domain: r.domain, position: r.position })) : [];
    return {
      nights: nightsRead.length, own: mineOwn.size > 0,
      majors, metas, others, total: seen.size,
      google: lh?.rating != null ? { rating: lh.rating, reviews: lh.reviews ?? null } : null,
      reviewSites, ranking,
    };
  })() : null;

  // Accessibility, as far as a scan can see it. Shown, not scored, and never a statement about legal compliance:
  // automated checks catch only part of what a person using a screen reader or keyboard would hit.
  const PLAIN = {
    'color-contrast': 'Text that is hard to read against its background',
    'image-alt': 'Images with no description for screen readers',
    'input-image-alt': 'Image buttons with no description',
    'link-name': 'Links with no readable name',
    'button-name': 'Buttons with no readable name',
    'label': 'Form fields with no label',
    'select-name': 'Drop-down menus with no label',
    'html-has-lang': 'The page does not declare its language',
    'html-lang-valid': 'The page declares a language that is not valid',
    'document-title': 'The page has no title',
    'heading-order': 'Headings that skip levels',
    'meta-viewport': 'Zooming is blocked or limited',
    'frame-title': 'Embedded frames with no title',
    'target-size': 'Tap targets that are too small or too close together',
    'landmark-one-main': 'The page does not mark its main content',
    'list': 'Lists that are not marked up as lists',
    'listitem': 'List items outside a list',
    'tabindex': 'Keyboard order that has been overridden',
    'bypass': 'No way to skip past the menu with a keyboard',
    'link-in-text-block': 'Links told apart from text by colour alone',
    'video-caption': 'Video with no captions',
    'duplicate-id-aria': 'Screen-reader labels that point at duplicate elements',
    'aria-hidden-focus': 'Hidden elements that can still take keyboard focus',
    'aria-allowed-attr': 'Screen-reader attributes used where they are not allowed',
    'aria-required-attr': 'Screen-reader roles missing a required attribute',
    'aria-valid-attr-value': 'Screen-reader attributes with invalid values',
    'aria-command-name': 'Controls with no readable name',
    'aria-input-field-name': 'Input fields with no readable name',
    'aria-toggle-field-name': 'Toggles with no readable name',
    'aria-dialog-name': 'Pop-ups with no readable name',
    'label-content-name-mismatch': 'Controls whose visible text differs from their readable name',
  };
  const labA = sp?.access ?? null;
  const pageA = web?.access ?? null;
  // What a guest needs named before booking an accessible room.
  const NEEDED = ['accessible rooms', 'roll-in shower', 'grab bars', 'hearing or visual alarms', 'door or bed measurements'];
  const access = labA || pageA ? {
    lab: labA ? {
      score: labA.score, ran: labA.ran, failedCount: labA.failedCount, when: sp.fetchedAt,
      failed: labA.failed.map((f) => ({ id: f.id, what: PLAIN[f.id] ?? f.title.replace(/\.$/, ''), elements: f.elements })),
    } : null,
    page: pageA && webSolid ? {
      /** Part of the page is drawn by script, so a missing link may just not have shown to us. */
      unsure: !pageA.link && Object.values(web.inScripts ?? {}).some(Boolean),
      link: pageA.link, linkText: pageA.linkText, pageRead: pageA.pageRead, readFrom: pageA.readFrom,
      named: pageA.terms, missing: NEEDED.filter((n) => !pageA.terms.includes(n)), widget: pageA.widget, when: web.fetchedAt,
    } : null,
  } : null;

  // Guest trust and site safety. The two basics are checks above; the rest is shown and never scored.
  const security = safety ? {
    when: crawl.fetchedAt,
    rows: [
      ...['site-secure', 'engine-secure'].map((id) => byId[`booking.${id}`].c).filter((c) => c.status !== 'na').map((c) => ({ id: c.id, status: c.status, title: c.label, text: c.observed, fix: '', deducts: c.deducts })),
      ...safetyRows(safety),
    ],
  } : null;

  // The photo read in detail, for the report: each photo with what it shows and any problem.
  const mediaView = look && look.photos?.length ? {
    when: look.fetchedAt,
    // Listing photos are fetched at a set width, so only the website's own files have a size worth showing.
    photos: lp.map((p) => ({ n: p.n, src: p.src, url: p.url, w: p.src === 'site' ? p.w : null, subject: p.subject, issues: p.faults, note: p.note })),
    missing: shotsMiss, missingText: shotNames(shotsMiss, true), shows: shotNames(Object.keys(SHOT).filter((s) => !shown.missing.includes(s))), flawed: flawed.length, read: lp.length, judged: judged.length,
    positioning: posn,
  } : null;

  // The page speed run in detail, for the report. Null when the old lab scores are all we have.
  const speedView = sp ? { when: sp.fetchedAt, mobile: sp.mobile ?? null, desktop: sp.desktop ?? null, field: sp.field ?? null, screenshot: sp.screenshot || '' } : null;

  const prices = rates.length >= 3 ? {
    night, direct, lowest, gap,
    cheaper: direct ? siteCount(others.filter((r) => r.rate < direct.rate)) : 0,
    others: siteCount(others),
    ours: !!px,
    nights: dNights.map((n) => ({ night: n.night, kind: n.kind, nights: n.nights, direct: n.direct, lowest: n.lowest, gap: n.gap, cheaper: n.cheaper, others: siteCount(n.others) })),
    rooms: px ? (px.nights.find((n) => n.ok)?.rooms ?? []) : [],
    parity: { channels, tolerance: PARITY_TOL, nights: parityNights, compared: pRows.length, broken: pBroken.length, directCheaper: pCheaper.length, notComparable: pUnsure.length, roomMatched: pRoomBasis },
    leakage,
    terms: termPairs.length ? { nights: termNights, differs: termOff.length } : null,
    // Your site, the three parity channels, then the cheapest of the rest, up to ten rows.
    rows: (() => {
      const majors = others.filter((r) => channels.some((c) => chanKey(c) === chanKey(r.source)));
      const rest = others.filter((r) => !majors.includes(r));
      const keep = [...(direct ? [{ ...direct, mine: true }] : []), ...majors];
      return [...keep, ...rest.slice(0, Math.max(0, 10 - keep.length))].sort((a, b) => a.rate - b.rate);
    })(),
  } : null;

  const headline = (() => {
    const scoredFns = functions.filter((f) => f.score != null && f.coverage >= 0.2);
    const flagged = new Set(priorities.map((p) => p.fn));
    const best = [...scoredFns].filter((f) => f.coverage >= 0.5 && !flagged.has(f.key)).sort((a, b) => b.score - a.score || b.weight - a.weight)[0];
    const top = priorities[0];
    const parts = [];
    if (best && best.score >= 75) parts.push(`${audit.hotelName} is strongest on ${best.name.toLowerCase()} (${best.score} out of 100 on what we could see).`);
    if (top) parts.push(`First: ${lower(top.title)}.`);
    else parts.push('Nothing we could observe needs urgent attention.');
    return parts.join(' ');
  })();

  // The 30-second version: three things to do, and where the hotel stands. Rank is on guest rating only, and says so.
  const setWord = comp?.basis === 'same-class' && comp.hotel_class ? `${comp.hotel_class}-star hotels` : comp?.basis === 'near-class' ? 'hotels of a similar class' : 'hotels';
  const summary = {
    findings: priorities.slice(0, 3).map((p) => ({ id: p.id, title: p.title, next: p.next, saw: gist(p.evidence), ownerKey: p.ownerKey })),
    position: comp?.ours && comp.rating_rank && comp.total_in_set ? `${ordinal(comp.rating_rank)} of ${comp.total_in_set} on Google guest rating, among ${setWord} near you.` : '',
  };
  // Each stay we priced: whether the hotel's own rate showed, and how many other sites were selling it.
  const availability = (live?.prices?.ok ? live.prices.nights ?? [] : []).filter((n) => n.ok).map((n) => {
    const v = nights.find((x) => x.night === n.checkIn) ?? null;
    const sellers = v ? siteCount(v.others) : 0;
    return { night: n.checkIn ?? null, nights: n.nights ?? 1, kind: n.kind ?? '', own: !!v?.direct, sellers, state: v?.direct ? 'listed' : sellers ? 'own-missing' : 'no-rates' };
  });
  const count = (test) => functions.reduce((n, f) => n + f.checks.filter(test).length, 0);

  return {
    version: METHOD_VERSION,
    /** What the rates in this report are in, and the hotel's country (two letters). */
    currency, country: locale.code,
    scannedAt: when,
    /** True when our own website collector's reading was used. */
    siteRead: !!web,
    siteNote: flag ? '' : crawl?.elsewhere ? `The website Google lists for you opened a page on ${crawl.elsewhere} that never names your hotel, so the website checks were left out. If guests land there too, update the link on your Google Business Profile.` : crawl && !crawl.ok ? `We couldn’t read your website ourselves this time (${crawl.error || 'no answer'}), so the website checks ${links ? 'use the older reading' : 'were left out'}.` : web && !webSolid ? 'Your home page is built in the browser by script, so some website checks couldn’t be read and were left out.' : web && !webWords ? 'Your home page isn’t in English. Checks that look for English words were left out where they found nothing.' : '',
    score: graded ? score : null,
    rawScore: score,
    letter: graded ? letterFor(score) : '-',
    deductions,
    graded,
    /** full, partial (a big part went mostly unread) or incomplete (not enough for a letter). */
    gradeState, gaps, confidence, summary, availability,
    coverage,
    functions, priorities, strengths, identity, choice, example, ads, themes, voice, recent, visibility, listings, access, security, speed: speedView, prices, headline, media: mediaView, facts,
    followers: canRank ? { own: { username: ownIg.username, followers: ownIg.followers }, hotels: peers.map((h) => ({ name: h.name, username: h.username, followers: h.followers })), median: Math.round(midFollowers), rank: followRank } : null,
    ai: { samples, queries },
    counts: {
      checks: count((c) => c.status !== 'na'),
      observed: count((c) => c.earned != null),
      needWork: count((c) => (c.max > 0 || c.deducts) && c.earned != null && c.earned < 0.85),
      brandRun: count((c) => c.brandRun),
      shownOnly: count((c) => c.shownOnly),
      notBuilt: count((c) => c.notBuilt),
    },
  };
}

/** The hotel's website address as the scan found it, or ''. */
export function websiteOf(audit) {
  const gbp = evidence(audit, /^google business profile/i);
  return gbp?.website_url || audit?._meta?.booking_links?.website_url || '';
}

function lower(s) { return s ? s.charAt(0).toLowerCase() + s.slice(1) : s; }
function ordinal(n) { return `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`; }
