// Tripadvisor collector: the name, address and phone on the hotel's Tripadvisor page, to compare with Google's and
// the hotel's own site. Two searches through SerpApi: one to find the page, one to read it.
//
// Tripadvisor gives no coordinates, and two hotels in two Portlands can share a name. So the page only counts as this
// hotel's when its street address or its phone number is the one Google has. Otherwise the answer is "not found", and
// the report says nothing about it. A page where both are wrong is missed, which beats blaming a hotel for a namesake's.

import { search } from './serpapi.mjs';
import { sameHotel } from './prices.mjs';
import { sameAddress } from '../shared/listing.mjs';
import { digits, sameNumber } from '../shared/match.mjs';

const flat = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export async function tripadvisorPage({ hotel, city = '', state = '', address = '', phone = '' }) {
  const stamp = () => new Date().toISOString();
  const missing = (searches) => ({ ok: true, found: false, checkedAt: stamp(), searches });
  const inTown = (text) => !!flat(city) && ` ${flat(text)} `.includes(` ${flat(city)} `);
  if (!address && !phone) return missing(0); // nothing to know the right page by
  const list = await search({ engine: 'tripadvisor', q: [hotel, city, state].filter(Boolean).join(' '), ssrc: 'h' }, { timeout: 6000 });
  // "No results" is an answer, and a paid one.
  if (!list.ok) return /returned any results/i.test(list.error) ? missing(1) : { ok: false, error: list.error, searches: 0 };
  // In this town first, and under exactly this name first: "Marlow Hotel & Suites Airport" can rank above "The Marlow Hotel".
  const rank = (p) => (inTown(p.location) ? 0 : 2) + (flat(p.title).replace(/^the /, '') === flat(hotel).replace(/^the /, '') ? 0 : 1);
  const hit = [].concat(list.data.places ?? []).filter((p) => p?.place_id && (!p.place_type || /accommodation|hotel/i.test(p.place_type)) && sameHotel(p.title ?? '', hotel) && (!p.location || !city || inTown(p.location)))
    .sort((a, b) => rank(a) - rank(b))[0];
  if (!hit) return missing(1);
  const page = await search({ engine: 'tripadvisor_place', place_id: String(hit.place_id) }, { timeout: 6000 });
  if (!page.ok) return { ok: false, error: page.error, searches: 1 };
  const p = page.data.place_result ?? {};
  const known = sameAddress(p.address, address) === true || (digits(p.phone).length > 7 && digits(phone).length > 7 && sameNumber(p.phone, phone));
  if (!p.name || !known || !sameHotel(p.name, hotel)) return missing(2);
  return {
    ok: true, found: true, checkedAt: stamp(), searches: 2,
    name: String(p.name).slice(0, 120), address: String(p.address ?? '').slice(0, 200), phone: String(p.phone ?? '').slice(0, 40),
    link: String(p.link ?? hit.link ?? '').slice(0, 300),
  };
}
