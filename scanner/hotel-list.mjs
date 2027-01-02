// Google's list of hotels for a town or around an address, read from its hotel search page.
//
// Bright Data opens the page. Its own reading of it has no star class, amenities or kind of listing, and the page does,
// in the data Google's own script starts from. Nothing documents that data. Each field below was found by comparing 6
// pages with SerpApi's lists of the same places in January 2027: for the 73 hotels in both, star class, description and
// amenities were the same. If Google moves things, readList() gives nothing back, and SerpApi is asked.

import { km } from '../shared/compset.mjs';

const varint = (n) => { const b = []; for (; n > 127; n = Math.floor(n / 128)) b.push((n % 128) | 128); return Buffer.from([...b, n]); };
const num = (field, n) => Buffer.concat([varint(field * 8), varint(n)]);
const part = (field, ...all) => { const b = Buffer.concat(all); return Buffer.concat([varint(field * 8 + 2), varint(b.length), b]); };
const ymd = (d) => String(d ?? '').split('-').map(Number);
const date = (field, d) => part(field, ...ymd(d).map((n, i) => num(i + 1, n)));

/** Google's own code for a search: two adults, these dates, this currency. */
export const searchCode = ({ check_in_date: a, check_out_date: b, currency }) => Buffer.concat([
  num(1, 1),
  part(2, part(1, num(1, 3)), part(1, num(1, 3)), num(2, 0)),
  part(3, part(2, part(2, date(1, a), date(2, b), num(3, nights(a, b))), part(6, num(2, 0)))),
  part(5, part(1, part(7, Buffer.from(currency))), num(5, 8)),
]).toString('base64url');
const nights = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

const classes = (q) => String(q.hotel_class ?? '').split(',').map(Number).filter(Boolean);

/** The page for this search, or '' when it isn't one we read: one night only, since that's what was compared. */
export function listPage(q) {
  if (!q.q || q.property_token || q.no_cache || !q.currency || nights(q.check_in_date, q.check_out_date) !== 1) return '';
  // Said in words, Google keeps to the star class: "4-star hotels near ...".
  const stars = classes(q).map((c) => `${c}-star`).join(' and ');
  return `https://www.google.com/travel/search?${new URLSearchParams({ q: [stars, q.q].filter(Boolean).join(' '), ...(q.gl ? { gl: q.gl } : {}), hl: q.hl ?? 'en', ts: searchCode(q) })}`;
}

// Google's number for each amenity it shows in a list, and the name SerpApi gives it. All of them were seen side by side.
const AMENITIES = {
  1: 'Airport shuttle', 2: 'Air conditioning', 4: 'Bar', 5: 'Beach access', 6: 'Free breakfast', 7: 'Business center', 8: 'Fitness center', 9: 'Golf',
  10: 'Hot tub', 11: 'Kid-friendly', 12: 'Kitchen', 14: 'Kitchen in some rooms', 15: 'Parking', 16: 'Free parking', 17: 'Parking ($)', 18: 'Pet-friendly',
  19: 'Pool', 20: 'Indoor pool', 22: 'Outdoor pool', 23: 'Restaurant', 24: 'Room service', 25: 'Smoke-free property', 26: 'Spa', 27: 'Accessible',
  28: 'Wi-Fi', 29: 'Free Wi-Fi', 30: 'Wi-Fi ($)', 31: 'Full-service laundry', 54: 'Breakfast', 165: 'Breakfast ($)',
};

const price = (s) => { const n = parseFloat(String(s ?? '').replace(/[^\d.]/g, '')); return n > 0 ? n : undefined; };
const text = (x) => (typeof x === 'string' ? x : undefined);

function row(r) {
  // With the taxes in, where Google shows both. That's the one SerpApi gives.
  const [before, all] = (r[6]?.[2]?.[1] ?? []).map(price);
  const [lat, lng] = r[2]?.[0] ?? [];
  const [rating, reviews] = r[7]?.[0] ?? [];
  return {
    type: r[14] === 2 ? 'vacation rental' : 'hotel', name: text(r[1]), property_token: text(r[20]), link: text(r[2]?.[29]?.[2]), description: text(r[11]?.[0]),
    gps_coordinates: typeof lat === 'number' && typeof lng === 'number' ? { latitude: lat, longitude: lng } : undefined,
    extracted_hotel_class: Number.isInteger(r[3]?.[1]) ? r[3][1] : undefined,
    overall_rating: typeof rating === 'number' ? rating : undefined, reviews: Number.isInteger(reviews) ? reviews : undefined,
    amenities: (Array.isArray(r[10]?.[8]) ? r[10][8] : []).filter((a) => a?.[0] === 1).map((a) => AMENITIES[a[1]]).filter(Boolean),
    ...(before || all ? { rate_per_night: { extracted_lowest: all ?? before, ...(all && before < all ? { extracted_before_taxes_fees: before } : {}) } } : {}),
  };
}

/** The first thing in Google's page data that holds a list of hotels. */
function rowsIn(html) {
  for (let i = 0; (i = html.indexOf('AF_initDataCallback({', i)) >= 0; i += 1) {
    const from = html.indexOf('data:', i), to = html.indexOf(', sideChannel:', from);
    if (from < 0 || to < 0) break;
    let d;
    try { d = JSON.parse(html.slice(from + 5, to)); } catch { continue; }
    const blocks = d?.[0]?.[0]?.[0]?.[1];
    const rows = (Array.isArray(blocks) ? blocks : []).map((b) => b?.[1]?.['397419284']?.[0]).filter(Array.isArray);
    if (rows.length) return rows;
  }
  return [];
}

/** Farther from the hotel than this, a list is of somewhere else. */
const FAR_KM = 80;
/** The page's hotels in SerpApi's form: { properties }. Undefined when it isn't the list that was asked for, or can't be trusted. `at` is the hotel it's for, when we know where that is. */
export function readList(html, q, at = null) {
  const rows = rowsIn(html);
  // Each priced row says which dates and currency its price is for.
  const asked = rows.map((r) => r[6]?.[1]).filter((x) => Array.isArray(x?.[4]));
  const same = (x) => x[3] === q.currency && [ymd(q.check_in_date), ymd(q.check_out_date)].every((d, i) => d.join() === [x[4][i]].flat().join());
  if (!asked.length || !asked.every(same)) return undefined;
  const all = rows.map(row), hotels = all.filter((p) => p.type === 'hotel');
  const most = (ok) => hotels.filter(ok).length * 2 >= hotels.length;
  if (!hotels.length || !all.every((p) => p.name && p.property_token) || !most((p) => p.gps_coordinates) || !most((p) => p.overall_rating >= 1 && p.overall_rating <= 5 && p.reviews > 0)
    || !most((p) => p.extracted_hotel_class >= 1 && p.extracted_hotel_class <= 5) || !most((p) => p.amenities.length) || !hotels.some((p) => p.rate_per_night)) return undefined;
  // A place Google doesn't know can be answered with hotels near the reader instead.
  if (at?.lat != null && at.lng != null && !most((p) => p.gps_coordinates && km(at, { lat: p.gps_coordinates.latitude, lng: p.gps_coordinates.longitude }) <= FAR_KM)) return undefined;
  const cls = classes(q);
  const properties = cls.length ? all.filter((p) => cls.includes(p.extracted_hotel_class)) : all;
  return properties.length ? { properties } : undefined;
}
