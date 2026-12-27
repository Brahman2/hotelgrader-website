// The countries the grader reads, and everything that differs between them: Google's country code and domain,
// the currency rates are asked for in, how an address ends, and which weeks aren't typical.
//
// A hotel's country travels in its `state`, so links, cache keys and emails need no field of their own:
//   US         "TX"
//   elsewhere  "ON, Canada", "NSW, Australia", "UK", "New Zealand", "Ireland"
// A state that names no country we know is read as the US, as it was before other countries were added.
//
// Pure functions. Runs in the browser, on the server and in the tests.

const US_STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };
const PROVINCES = { AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick', NL: 'Newfoundland and Labrador', NS: 'Nova Scotia', NT: 'Northwest Territories', NU: 'Nunavut', ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Quebec', SK: 'Saskatchewan', YT: 'Yukon' };
const AU_STATES = { NSW: 'New South Wales', VIC: 'Victoria', QLD: 'Queensland', TAS: 'Tasmania', ACT: 'Australian Capital Territory', SA: 'South Australia', WA: 'Western Australia', NT: 'Northern Territory' };

/**
 * `label` ends the state; `gl` and `domain` are Google's; `currency` is what guests there are quoted in; `ll` is a map
 * view of the whole country, and `box` its corners (south, west, north, east), for a search with no town in it.
 */
export const COUNTRIES = {
  US: { code: 'US', label: 'USA', name: 'United States', gl: 'us', domain: 'google.com', currency: 'USD', ll: '@39.5,-98.35,4z', regions: US_STATES, names: /^(usa?|united states( of america)?)$/i },
  GB: { code: 'GB', label: 'UK', name: 'United Kingdom', gl: 'uk', domain: 'google.co.uk', currency: 'GBP', ll: '@54.5,-3.4,6z', box: [49.8, -8.7, 60.9, 1.8], regions: {}, names: /^(uk|gb|u\.k\.|united kingdom|great britain|england|scotland|wales|northern ireland)$/i, postcode: /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i },
  CA: { code: 'CA', label: 'Canada', name: 'Canada', gl: 'ca', domain: 'google.ca', currency: 'CAD', ll: '@56,-96,4z', box: [41.6, -141.1, 70, -52.6], regions: PROVINCES, names: /^canada$/i, postcode: /\b[A-Z]\d[A-Z]\s*\d[A-Z]\d\b/i },
  AU: { code: 'AU', label: 'Australia', name: 'Australia', gl: 'au', domain: 'google.com.au', currency: 'AUD', ll: '@-26,134,4z', box: [-43.7, 113, -10.6, 153.7], regions: AU_STATES, names: /^(australia|aus?)$/i, postcode: /\b\d{4}$/ },
  NZ: { code: 'NZ', label: 'New Zealand', name: 'New Zealand', gl: 'nz', domain: 'google.co.nz', currency: 'NZD', ll: '@-41,173,5z', box: [-47.4, 166.3, -34.3, 178.7], regions: {}, names: /^(new zealand|nz|aotearoa)$/i, postcode: /\b\d{4}$/ },
  IE: { code: 'IE', label: 'Ireland', name: 'Ireland', gl: 'ie', domain: 'google.ie', currency: 'EUR', ll: '@53.4,-8,7z', box: [51.4, -10.6, 55.4, -6], regions: {}, names: /^(ireland|ie|republic of ireland|éire|eire)$/i, postcode: /\b(?:D6W|[AC-FHKNPRTV-Y]\d\d)\s*[AC-FHKNPRTV-Y0-9]{4}\b/i },
};
const ABROAD = Object.values(COUNTRIES).filter((c) => c.code !== 'US');

const split = (s) => String(s ?? '').split(',').map((p) => p.trim()).filter(Boolean);
/** "ON" or "ontario" → "ON" in that country, or ''. */
const regionIn = (c, s) => {
  const t = String(s ?? '').trim().replace(/\./g, '');
  if (c.regions[t.toUpperCase()]) return t.toUpperCase();
  return Object.keys(c.regions).find((k) => c.regions[k].toLowerCase() === t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()) ?? '';
};

/** The country a name or code stands for ("England", "GB", "Canada"), or null when it isn't one we read. */
export function countryOf(name) {
  const t = String(name ?? '').trim();
  return COUNTRIES[t.toUpperCase()] ?? Object.values(COUNTRIES).find((c) => c.names.test(t)) ?? null;
}

/** The country a typed name ends with ("The Savoy, UK", "Hotel Emma, TX"), or null. A region two countries share goes to the visitor's own. */
export function saidIn(text, home = COUNTRIES.US) {
  const tail = String(text ?? '').includes(',') ? split(text).pop() : '';
  return Object.values(COUNTRIES).find((c) => c.names.test(tail))
    ?? [home, COUNTRIES.US, ...ABROAD].find((c) => tail && regionIn(c, tail)) ?? null;
}

/** The country a hotel is in, from its state. "CA" is California and "WA" is Washington unless a country follows. */
export function localeOf(state) {
  const parts = split(state);
  const last = parts[parts.length - 1] ?? '';
  // "CA" on its own is a US state here, so country codes don't count, only names people write.
  const named = Object.values(COUNTRIES).find((c) => c.names.test(last));
  if (named) return named;
  if (regionIn(COUNTRIES.US, last)) return COUNTRIES.US;
  return ABROAD.find((c) => regionIn(c, last)) ?? COUNTRIES.US;
}

/** The part of a state that isn't the country: "ON" of "ON, Canada", '' of "UK". "Texas" is "TX". */
export function regionOf(state) {
  const c = localeOf(state);
  if (c.code === 'US') return regionIn(c, state) || String(state ?? '').trim();
  const rest = split(state).filter((p, i, all) => !(i === all.length - 1 && c.names.test(p))).join(', ');
  return regionIn(c, rest) || rest;
}

/** A region and a country as one state: ("Ontario", "Canada") → "ON, Canada". Null when we don't read that country. */
export function stateFor(region, country) {
  const c = String(country ?? '').trim() ? countryOf(country) : localeOf(region);
  if (!c) return null;
  const r = String(region ?? '').trim();
  if (c.code === 'US') return r;
  // A nation or a county is left out, as it is from the addresses we read, so one hotel has one state.
  const own = split(r).filter((p) => !c.names.test(p)).join(', ');
  return [regionIn(c, own), c.label].filter(Boolean).join(', ');
}

/** The town and state at the end of an address, in any form Google or OpenStreetMap writes: "Strand, London WC2R 0EZ, UK" → London, UK. */
export function placeOf(address) {
  const parts = split(address);
  const last = parts[parts.length - 1] ?? '';
  const c = Object.values(COUNTRIES).find((x) => x.names.test(last));
  if (c?.code === 'US' && parts.length >= 3) return { city: parts[parts.length - 3], state: parts[parts.length - 2].replace(/\s+\d{5}(-\d{4})?$/, '') };
  if (c && c.code !== 'US' && parts.length >= 2) {
    const rest = parts.slice(0, -1).map((p) => p.replace(c.postcode, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (rest.length > 1 && c.names.test(rest[rest.length - 1])) rest.pop(); // "Edinburgh, Scotland, UK"
    let city = rest.pop() ?? '', region = '';
    if (regionIn(c, city) && rest.length) { region = regionIn(c, city); city = rest.pop(); } // "Toronto, ON"
    else {
      // "Sydney NSW", "Toronto ON"
      const m = city.match(/^(.+?)\s+([A-Za-z]{2,3})$/);
      if (m && c.regions[m[2]]) { city = m[1]; region = m[2]; }
    }
    // An Irish county is not the town: "Killarney, Co. Kerry".
    if (c.code === 'IE' && /^(co\.?|county)\s/i.test(city) && rest.length) city = rest.pop();
    if (c.code === 'IE') city = city.replace(/^Dublin \d+W?$/i, 'Dublin');
    return { city, state: [region, c.label].filter(Boolean).join(', ') };
  }
  if (parts.length >= 2) return { city: parts[parts.length - 2], state: last };
  return { city: String(address ?? '').trim(), state: '' };
}

let nations;
/** Whether a name is any country's, ours or not. */
function isNation(name) {
  if (!nations) {
    const en = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' }), AZ = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    nations = new Set(AZ.flatMap((a) => AZ.map((b) => { try { return en.of(a + b); } catch { return ''; } })).filter(Boolean).map((n) => n.toLowerCase()));
  }
  return nations.has(String(name).toLowerCase()) || Object.values(COUNTRIES).some((c) => c.names.test(name));
}

/** An address Google wrote for a reader in `c`, with the country put back on when it left it off. */
export function withCountry(address, c) {
  const parts = split(address);
  const last = parts[parts.length - 1] ?? '';
  if (/^[A-Z]{2}\s+\d{5}/.test(last)) return [...parts.slice(0, -1), last.slice(0, 2), 'USA'].join(', ');
  return [...parts, ...(c.code === 'US' || !last || isNation(last) ? [] : [c.label])].join(', ');
}

/** Google's country settings for a search about a hotel in this state. */
export const googleFor = (state) => ({ gl: localeOf(state).gl, hl: 'en' });

/** Where to run a web search from: the town when we can name it the way Google does, and the country to fall back on. */
export function searchPlaces({ city, state }) {
  const c = localeOf(state);
  const region = regionOf(state), full = c.regions[regionIn(c, region)] ?? '';
  const town = String(city ?? '').trim();
  // A US town needs its state: there are 30-odd Springfields. A county or a nation isn't part of Google's name for a place.
  const at = !town || (c.code === 'US' && !full) ? '' : [town, full, c.name].filter(Boolean).join(', ');
  return [at, c.name].filter(Boolean);
}

/** The major booking sites a hotel's own rate is checked against. Priceline sells to North America; elsewhere Agoda, from the same group, takes its place. */
export const parityChannels = (country = 'US') => ['Booking.com', 'Expedia', ['US', 'CA'].includes(country) ? 'Priceline' : 'Agoda'];

const SIGN = { USD: '$', GBP: '£', EUR: '€', CAD: 'CA$', AUD: 'A$', NZD: 'NZ$' };
/** A function that writes whole amounts in this currency: "£1,204". Rates saved before other currencies were read are in dollars. */
export const moneyIn = (currency) => (n) => `${SIGN[currency ?? 'USD'] ?? `${currency} `}${Math.round(n).toLocaleString('en-US')}`;

// ---------- weeks that aren't typical ----------

const DAY = 86400000;
/** Easter Sunday, by the usual reckoning, as a UTC time. */
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1);
}
/** The nth Monday of a month (1 is the first, -1 the last), as a UTC time. */
function monday(y, month, nth) {
  if (nth < 0) { const end = new Date(Date.UTC(y, month, 0)); return end.getTime() - ((end.getUTCDay() + 6) % 7) * DAY; }
  const first = new Date(Date.UTC(y, month - 1, 1));
  return first.getTime() + (((8 - first.getUTCDay()) % 7) + (nth - 1) * 7) * DAY;
}
// Long weekends off a Monday, as [month, which Monday], and fixed days, as [month, day]. National ones only.
const HOLIDAYS = {
  GB: { mondays: [[5, 1], [5, -1], [8, -1]], days: [] },
  CA: { mondays: [[8, 1], [9, 1], [10, 2]], days: [[7, 1]] },
  AU: { mondays: [[6, 2]], days: [[1, 26], [4, 25]] },
  NZ: { mondays: [[6, 1], [10, 4]], days: [[2, 6], [4, 25]] },
  IE: { mondays: [[2, 1], [5, 1], [6, 1], [8, 1], [10, -1]], days: [[3, 17]] },
};

/** Rough holiday periods in a country, by UTC day, when rates aren't typical. */
export function isHoliday(d, code = 'US') {
  const y = d.getUTCFullYear(), md = (d.getUTCMonth() + 1) * 100 + d.getUTCDate(), wd = d.getUTCDay();
  if (md >= 1218 || md <= 104) return true; // Christmas and New Year
  const h = HOLIDAYS[code];
  if (!h) {
    return (md >= 1121 && md <= 1130) // Thanksgiving week
      || (md >= 701 && md <= 706) // Independence Day
      || (md >= 522 && md <= 531 && [5, 6, 0, 1].includes(wd)) // Memorial Day weekend
      || (md >= 830 && md <= 907 && [5, 6, 0, 1].includes(wd)) // Labor Day weekend
      || (md >= 212 && md <= 217 && [5, 6, 0, 1].includes(wd)); // Presidents' Day weekend
  }
  const t = Date.UTC(y, d.getUTCMonth(), d.getUTCDate());
  const from = (start, before, after) => t >= start - before * DAY && t <= start + after * DAY;
  if (from(easter(y), 3, 1)) return true; // Thursday night to Easter Monday
  // Victoria Day: the Monday before 25 May.
  if (code === 'CA' && from(monday(y, 5, 1) + (Math.floor((24 - new Date(monday(y, 5, 1)).getUTCDate()) / 7)) * 7 * DAY, 3, 0)) return true;
  return h.mondays.some(([m, n]) => from(monday(y, m, n), 3, 0)) || h.days.some(([m, n]) => { const at = Date.UTC(y, m - 1, n), w = new Date(at).getUTCDay(); return from(at, w === 1 ? 3 : 1, w === 5 ? 2 : 1); }); // a Monday or Friday makes a long weekend
}
