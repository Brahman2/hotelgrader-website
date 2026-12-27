// Tripadvisor collector: the name, address and phone on the hotel's Tripadvisor page, to compare with Google's and
// the hotel's own site. Two searches through SerpApi: one to find the page, one to read it.
//
// The page only counts as this hotel's when its name is the hotel's and it is in the same place: within a kilometre
// when both give coordinates, or in the same town when they don't. Otherwise the answer is "not found", and the report
// says nothing about it.

import { search } from './serpapi.mjs';
import { sameHotel } from './prices.mjs';
import { metres } from './identity.mjs';

const flat = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const spot = (g) => ({ lat: g?.latitude ?? null, lng: g?.longitude ?? null });

export async function tripadvisorPage({ hotel, city = '', state = '', lat = null, lng = null }) {
  const stamp = () => new Date().toISOString();
  const missing = (searches) => ({ ok: true, found: false, checkedAt: stamp(), searches });
  const inTown = (text) => !!flat(city) && ` ${flat(text)} `.includes(` ${flat(city)} `);
  const list = await search({ engine: 'tripadvisor', q: [hotel, city, state].filter(Boolean).join(' '), ssrc: 'h' }, { timeout: 6000 });
  // "No results" is an answer, and a paid one.
  if (!list.ok) return /returned any results/i.test(list.error) ? missing(1) : { ok: false, error: list.error, searches: 0 };
  const hit = (list.data.places ?? []).find((p) => p?.place_id && (!p.place_type || /accommodation|hotel/i.test(p.place_type)) && sameHotel(p.title ?? '', hotel) && (!p.location || inTown(p.location) || lat != null));
  if (!hit) return missing(1);
  const page = await search({ engine: 'tripadvisor_place', place_id: String(hit.place_id) }, { timeout: 6000 });
  if (!page.ok) return { ok: false, error: page.error, searches: 1 };
  const p = page.data.place_result ?? {};
  const away = metres({ lat, lng }, spot(p.gps_coordinates));
  const here = away != null ? away <= 1000 : inTown(`${p.address ?? ''} ${hit.location ?? ''}`);
  if (!p.name || !here || !sameHotel(p.name, hotel)) return missing(2);
  return {
    ok: true, found: true, checkedAt: stamp(), searches: 2,
    name: String(p.name).slice(0, 120), address: String(p.address ?? '').slice(0, 200), phone: String(p.phone ?? '').slice(0, 40),
    link: String(p.link ?? hit.link ?? '').slice(0, 300),
  };
}
