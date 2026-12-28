// Property identity. Every reading in a report has to be about one hotel, so before a grade is shown the
// hotel's Google hotel listing (where prices, the comp set and reviews come from) is checked against its
// Google Maps place (the address and website the visitor picked from the search box).
//
// Pure functions: no searches here. scan.mjs supplies the two readings.

import { sameHotel } from './prices.mjs';
import { sameNumber } from '../shared/match.mjs';
import { localeOf, regionOf } from '../shared/locale.mjs';

/** Distance in metres between two points, or null when either is missing. */
export function metres(a, b) {
  if (a?.lat == null || a?.lng == null || b?.lat == null || b?.lng == null) return null;
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

/** "www.thehotelemma.com/rooms" → "thehotelemma.com". Brand sites keep their host, so a franchise page isn't a match by domain alone. */
export function domainOf(url) {
  try { return new URL(/^https?:/.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
}

const digits = (p) => String(p ?? '').replace(/\D/g, '');
/** Google writes a number with its country code on one page and without on another, and outside the US they aren't all ten digits. */
const onePhone = (a, b) => digits(a).length >= 8 && digits(b).length >= 8 && sameNumber(a, b);

// Words that say what kind of place or where, not which hotel. "Courtyard Downtown" and "Residence Inn
// Downtown" share only "downtown", so they must not count as the same name.
const GENERIC = new Set(['the', 'a', 'an', 'and', 'by', 'at', 'of', 'on', 'in', 'hotel', 'hotels', 'inn', 'suites', 'suite', 'resort', 'resorts', 'spa', 'lodge', 'motel',
  'downtown', 'uptown', 'midtown', 'airport', 'center', 'centre', 'city', 'beach', 'beachfront', 'oceanfront', 'north', 'south', 'east', 'west', 'central', 'convention', 'area', 'collection', 'autograph', 'tapestry', 'curio']);
const distinct = (s) => new Set(String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w.length > 1 && !GENERIC.has(w)));
/** The distinctive words of one name are all in the other (or they share most of them). */
function namesAgree(a, b) {
  const x = distinct(a), y = distinct(b);
  if (!x.size || !y.size) return false;
  const both = [...x].filter((w) => y.has(w)).length;
  return both === Math.min(x.size, y.size) || both / (x.size + y.size - both) >= 0.5;
}

/** The same distinctive words in both names, no more and no fewer: "Hotel Emma" and "The Emma Hotel". */
export function sameWords(a, b) {
  const x = distinct(a), y = distinct(b);
  return x.size > 0 && x.size === y.size && [...x].every((w) => y.has(w));
}

/**
 * Drop a town typed into the hotel's name ("Hotel Emma San Antonio" → "Hotel Emma"), so search checks
 * judge the hotel's own name. Only a trailing town or state that matches the one given is removed, and
 * never when it would leave less than one word.
 */
export function stripPlace(hotel, city, state) {
  let name = String(hotel ?? '').trim().replace(/\s+/g, ' ');
  const c = localeOf(state);
  const tails = [city, state, ...(c.code === 'US' ? [] : [regionOf(state), c.regions[regionOf(state)], c.label, c.name]), [city, state].filter(Boolean).join(' '), [city, state].filter(Boolean).join(', ')].filter(Boolean).sort((a, b) => b.length - a.length);
  for (let i = 0; i < 3; i++) {
    const before = name;
    for (const t of tails) {
      const re = new RegExp(`[\\s,–-]+${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      const rest = name.replace(re, '').trim();
      if (re.test(name) && rest.length >= 3 && distinct(rest).size && !/\b(at|of|in|on|de|del)(\s+\S+)?$/i.test(rest)) name = rest;
    }
    if (name === before) break;
  }
  return name;
}

/**
 * Whether the hotel listing and the Maps place are the same property.
 * listing: { name, lat, lng, link, phone }   place: { name, lat, lng, website, phone }
 * Returns { status, distance, reason }:
 *   confirmed   same name nearby (within 300 m), or a different name at the same spot (within 75 m) that
 *               shares the website domain or phone number: a rename or rebrand
 *   conflict    both were read and they don't agree: no grade until the visitor picks the hotel
 *   unverified  one side couldn't be read; the listing's own name check is all we have
 */
export function matchIdentity(listing, place) {
  if (!listing?.name) return { status: 'unverified', distance: null, reason: 'no-listing' };
  if (!place?.name || place.lat == null) return { status: 'unverified', distance: null, reason: 'no-place' };
  const d = metres(listing, place);
  // The listing is what Google's hotel search found; the place is what the visitor picked. sameHotel keeps
  // its "X by Brand" rule as a veto: Halepuna Waikiki by Halekulani is not Halekulani.
  const named = namesAgree(listing.name, place.name) && sameHotel(listing.name, place.name);
  const sameDomain = !!domainOf(listing.link) && domainOf(listing.link) === domainOf(place.website);
  const samePhone = onePhone(listing.phone, place.phone);
  if (d == null) return named ? { status: 'unverified', distance: null, reason: 'no-coordinates' } : { status: 'conflict', distance: null, reason: 'name' };
  if (named && d <= 300) return { status: 'confirmed', distance: d, reason: 'name-and-location' };
  // A different name at the same address is a rename, a rebrand, or a different hotel in the same
  // building. Only the website or phone number tells those apart; distance alone never does.
  if (!named && d <= 75 && (sameDomain || samePhone)) return { status: 'confirmed', distance: d, reason: sameDomain ? 'renamed-same-website' : 'renamed-same-phone' };
  return { status: 'conflict', distance: d, reason: named ? 'too-far' : 'name' };
}

