// The comparison set: which nearby hotels a guest would weigh against this one.
//
// Built the way a revenue manager builds one, from Google's hotel listings around the hotel:
//  1. Hard exclusions: vacation rentals, condos, apartments and hostels (unless this hotel is one),
//     and anything beyond a radius set by how dense the area is.
//  2. A relaxation ladder. The strictest rung that yields enough hotels wins: same star class (±½)
//     and a similar rate first, then wider. The rung reached sets the confidence label.
//  3. Ranking inside the rung: price 35%, distance 25%, type and positioning 25%, amenities 15%.
//  4. Five to eight hotels is the target; three is the least we'll call a comparison.
// Each competitor carries a plain reason it was picked.
//
// Pure: no I/O. assess.mjs supplies the hotel, its rate and the listings.

export const TARGET = 5;
export const MIN_SET = 3;
export const SET_MAX = 8;

/** Radius by area density, in km. */
export const RADIUS = { city: 3, resort: 15, rural: 40 };

/**
 * The ladder, strictest first.
 *   cls     star-class tolerance (null: class not checked)
 *   price   'near' within 35% of this hotel's rate, 'mid' within 50%, 'wide' half to double, 'floor' a third to 3×
 *   unknown whether a hotel with no rate or no class may pass
 *   reach   radius multiplier (Infinity: no radius, nearest first)
 */
export const RUNGS = [
  { rung: 1, cls: 0.5, price: 'near', unknown: false, reach: 1, confidence: 'High' },
  { rung: 2, cls: 0.5, price: 'near', unknown: true, reach: 1, confidence: 'High' },
  { rung: 3, cls: 1, price: 'mid', unknown: true, reach: 1, confidence: 'Medium' },
  { rung: 4, cls: 1, price: 'wide', unknown: true, reach: 2, confidence: 'Low' },
  // Last resort: the nearest hotels within a star, from a third of this hotel's rate up. A luxury outlier
  // lands here, and the Low label says the set is the best Google's list allows. Nothing cheaper than that
  // floor: a Comfort Suites is not Hotel Emma's competitor, and no comp set is better than a wrong one.
  { rung: 5, cls: 1, price: 'floor', unknown: true, reach: Infinity, confidence: 'Low' },
];

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export const km = (a, b) => {
  if (a?.lat == null || a?.lng == null || b?.lat == null || b?.lng == null) return null;
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  return Math.hypot(dLat, dLng) * 6371;
};

// Brands a guest would recognise from the name alone. Branded against independent is a positioning signal.
const BRAND_WORDS = /\b(hilton|hampton|doubletree|embassy suites|homewood|home2|canopy|curio|tapestry|conrad|waldorf|marriott|courtyard|residence inn|springhill|fairfield|towneplace|sheraton|westin|w hotel|le meridien|aloft|element|four points|renaissance|autograph collection|ritz carlton|st regis|jw marriott|ac hotel|moxy|tribute portfolio|hyatt|andaz|thompson|holiday inn|crowne plaza|intercontinental|kimpton|staybridge|candlewood|avid|indigo|best western|wyndham|la quinta|days inn|super 8|ramada|microtel|travelodge|baymont|comfort inn|comfort suites|quality inn|sleep inn|cambria|clarion|econo lodge|radisson|sonesta|omni|loews|four seasons|motel 6|red roof|extended stay america|drury|woodspring|graduate|ace hotel|virgin hotels|1 hotel|nobu|margaritaville|outrigger)\b/;
const EXTENDED = /\b(extended stay|residence inn|homewood suites|home2 suites|towneplace|staybridge|candlewood|hyatt house|element|woodspring|homestead|suites by|studio 6)\b/;
// Rental agencies ("Real Select Vacations at ...") and timeshare clubs list on Google beside hotels.
const NOT_A_HOTEL = /\b(condo|condos|condominium|condominiums|apartment|apartments|hostel|campground|rv park|cabins|vacations|vacation club)\b/;

/**
 * What kind of property this is, from its name, amenities and Google's description.
 * Each signal is true, false, or null when there's nothing to read.
 */
export function signals(h) {
  const name = norm(h?.name);
  const amen = (h?.amenities ?? []).map((a) => norm(a));
  const desc = norm(h?.description);
  const text = `${name} ${desc}`;
  const has = (re) => amen.some((a) => re.test(a));
  return {
    resort: /\bresort\b/.test(text) || has(/\bresort\b/),
    // Google writes the amenity "Beach front" or "Beach access"; descriptions say "sits on Waikiki Beach".
    beachfront: /\b(beachfront|oceanfront|beach front|ocean front|on the beach)\b/.test(text) || /\b(sits|set|located|right) on [a-z ]{0,25}\bbeach\b/.test(desc) || has(/\bbeach (access|front)\b|\bbeachfront\b/),
    // "& Suites" in a name (Hampton Inn & Suites) doesn't make an all-suite hotel; the description or the brand does.
    suites: /\b(all suites?|all suite|embassy suites|suite hotel)\b/.test(text),
    extended: EXTENDED.test(name),
    branded: BRAND_WORDS.test(name),
    lodging: NOT_A_HOTEL.test(name) || h?.type === 'vacation rental',
  };
}

const SIGNAL_LABELS = { resort: 'resort', beachfront: 'beachfront', suites: 'all-suite', extended: 'extended stay' };
// Resort, beachfront and extended stay change who the guest is, so they count double.
const TYPE_WEIGHTS = { resort: 2, beachfront: 2, extended: 2, suites: 1, branded: 1 };

/** How alike two properties are in type, 0 to 1. */
export function typeMatch(a, b) {
  const sa = signals(a), sb = signals(b);
  const keys = Object.keys(TYPE_WEIGHTS);
  const total = keys.reduce((t, k) => t + TYPE_WEIGHTS[k], 0);
  return keys.filter((k) => sa[k] === sb[k]).reduce((t, k) => t + TYPE_WEIGHTS[k], 0) / total;
}

/** City, resort area or rural, from how many listed hotels sit within 5 km and what this hotel is. */
export function density(own, listed) {
  // Eight listed hotels within 5 km is an urban area, even where they're spread out (Houston's Museum District).
  const near = listed.filter((h) => { const d = km(own, h); return d != null && d <= 5; }).length;
  if (near >= 8) return 'city';
  const s = signals(own);
  return s.resort || s.beachfront ? 'resort' : 'rural';
}

const ratio = (h, ownRate) => (ownRate > 0 && h.rate > 0 ? h.rate / ownRate : null);
function priceOk(r, band, unknown) {
  if (r == null) return unknown;
  if (band === 'floor') return r >= 1 / 3 && r <= 3;
  if (band === 'near') return Math.abs(r - 1) <= 0.35;
  if (band === 'mid') return Math.abs(r - 1) <= 0.5;
  return r >= 0.5 && r <= 2;
}
function classOk(h, cls, tol, unknown) {
  if (cls == null) return true;
  if (h.hotelClass == null) return unknown && tol >= 1;
  return Math.abs(h.hotelClass - cls) <= tol;
}

const jaccard = (a, b) => {
  const x = new Set((a ?? []).map((s) => String(s).toLowerCase()));
  const y = new Set((b ?? []).map((s) => String(s).toLowerCase()));
  if (!x.size || !y.size) return null;
  let both = 0; y.forEach((s) => { if (x.has(s)) both += 1; });
  return both / (x.size + y.size - both);
};

/** Why this hotel is in the set, in a few words a GM can check. */
export function whyPicked(own, h, ownRate) {
  const parts = [];
  if (h.hotelClass != null) parts.push(`${h.hotelClass}-star`);
  if (h.km != null) parts.push(h.km < 1 ? `${h.km.toFixed(1)} km` : `${Math.round(h.km)} km`);
  const r = ratio(h, ownRate);
  if (r != null) parts.push(Math.abs(r - 1) <= 0.15 ? 'similar rate' : `rate ${Math.round(Math.abs(r - 1) * 100)}% ${r > 1 ? 'higher' : 'lower'}`);
  const so = signals(own), sh = signals(h);
  const also = Object.keys(SIGNAL_LABELS).filter((k) => so[k] && sh[k]).map((k) => SIGNAL_LABELS[k]);
  if (also.length) parts.push(`also ${also.join(', ')}`);
  return parts.join(', ');
}

/**
 * Pick the set.
 * @param own      this hotel's listing: { name, lat, lng, hotelClass, amenities, description, type }
 * @param ownRate  this hotel's lowest rate on the night the area was priced, or null
 * @param listed   nearby listings, this hotel already removed: { name, token, rate, rating, reviews, hotelClass, lat, lng, amenities, type }
 * Returns null when fewer than three hotels qualify on any rung.
 */
export function pickSet(own, ownRate, listed) {
  const cls = own?.hotelClass ?? null;
  const ownLodging = signals(own).lodging;
  const area = density(own, listed);
  const radius = RADIUS[area];
  const pool = listed
    .filter((h) => ownLodging || !signals(h).lodging)
    .map((h, i) => ({ ...h, km: km(own, h), i }));

  const fits = (step) => pool.filter((h) => classOk(h, cls, step.cls, step.unknown)
    && priceOk(ratio(h, ownRate), step.price, step.unknown)
    && (step.reach === Infinity || (h.km != null ? h.km <= radius * step.reach : step.unknown)));

  let chosen = null;
  for (const step of RUNGS) { const got = fits(step); if (got.length >= TARGET) { chosen = { step, got }; break; } }
  if (!chosen) for (const step of RUNGS) { const got = fits(step); if (got.length >= MIN_SET) { chosen = { step, got }; break; } }
  if (!chosen) return null;

  const { step, got } = chosen;
  const reach = step.reach === Infinity ? Math.max(radius, ...got.map((h) => h.km ?? 0)) : radius * step.reach;
  const score = (h) => {
    const r = ratio(h, ownRate);
    const price = r != null ? 1 - Math.min(1, Math.abs(Math.log(r)) / Math.log(2)) : 0.4;
    const near = h.km != null ? Math.max(0, 1 - h.km / reach) : 0.3;
    // Type and positioning: star class as close as possible, and the same kind of property.
    const classFit = cls != null && h.hotelClass != null ? 1 - Math.min(1, Math.abs(h.hotelClass - cls)) : 0.5;
    // Class counts for a third here: the ladder has already held it within a star.
    const type = classFit / 3 + (2 / 3) * typeMatch(own, h);
    const amen = jaccard(own.amenities, h.amenities) ?? 0.4;
    return 0.35 * price + 0.25 * near + 0.25 * type + 0.15 * amen;
  };
  const ranked = got.map((h) => ({ ...h, score: score(h) }))
    .sort((a, b) => b.score - a.score || (a.km ?? 1e9) - (b.km ?? 1e9) || a.i - b.i)
    .slice(0, SET_MAX)
    .map((h) => ({ ...h, why: whyPicked(own, h, ownRate) }));

  // Fewer than five, or no class to check against, is a thinner set than the rung alone says.
  const LEVELS = ['High', 'Medium', 'Low'];
  let level = LEVELS.indexOf(step.confidence);
  if (ranked.length < TARGET) level += 1;
  if (cls == null) level = Math.max(level, 1);
  const confidence = LEVELS[Math.min(2, level)];

  return { ranked, rung: step.rung, confidence, density: area, radiusKm: step.reach === Infinity ? null : radius * step.reach, classTolerance: cls == null ? null : step.cls };
}
