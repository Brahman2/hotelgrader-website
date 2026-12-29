// Google Business Profile collector. One Google Maps search for the hotel's name and town:
// whether Google has a profile for this hotel at all, and whether anyone has claimed it.
// Google Maps marks a listing nobody has claimed ("Own this business?"); SerpAPI returns
// that as unclaimed_listing: true on the place.

import { search } from './serpapi.mjs';
import { answeredBy } from './search.mjs';
import { sameHotel } from './prices.mjs';
import { googleFor } from '../shared/locale.mjs';

export async function googleProfile({ hotel, city, state, pid = '' }) {
  const q = [hotel, city, state].filter(Boolean).join(', ');
  // With the place the visitor picked from the search box, read that exact place: no guessing by name.
  const r = await search(pid ? { engine: 'google_maps', place_id: pid, ...googleFor(state) } : { engine: 'google_maps', type: 'search', q, ...googleFor(state) }, { hints: { name: q, isIt: (title) => sameHotel(title ?? '', hotel) } });
  if (!r.ok) {
    // "No results" is an answer, and one we paid for. It isn't proof there is no profile, so nothing is scored from it.
    const settled = /returned any results/i.test(r.error);
    return { ok: false, error: r.error, errors: [r.error], done: settled, checkedAt: new Date().toISOString(), searches: settled ? 1 : 0 };
  }
  const d = r.data;
  // One clear match comes back as the place itself; otherwise as a list to pick from.
  const candidates = [d.place_results, ...(Array.isArray(d.local_results) ? d.local_results : [])].filter(Boolean);
  const p = (pid ? d.place_results : null) ?? candidates.find((x) => sameHotel(x.title ?? '', hotel)) ?? null;
  return {
    ok: true,
    searches: 1, ...answeredBy(r),
    checkedAt: new Date().toISOString(),
    query: q,
    found: !!p,
    name: p?.title ?? '',
    // Null when the provider can't tell (Bright Data).
    unclaimed: p && p.unclaimed_listing !== null ? p.unclaimed_listing === true : null,
    placeId: p?.place_id ?? (pid || null),
    byPlaceId: !!pid,
    // Where the place is and how to reach it: what the hotel listing is checked against (scanner/identity.mjs).
    address: String(p?.address ?? '').slice(0, 200),
    lat: p?.gps_coordinates?.latitude ?? null,
    lng: p?.gps_coordinates?.longitude ?? null,
    website: String(p?.website ?? '').slice(0, 300),
    phone: String(p?.phone ?? '').slice(0, 40),
    type: p?.type ?? '',
    rating: p?.rating ?? null,
    reviews: p?.reviews ?? null,
    // The photo tabs on the listing ("Rooms", "Pool", "Videos"...), when Google returns the place itself.
    // Assumption: SerpAPI's place_results.images carries one entry per tab, titled. A listing picked
    // from a list of results has no tabs, so this is empty then, and nothing is scored from it.
    photoTabs: Array.isArray(p?.images) ? [...new Set(p.images.map((i) => String(i?.title ?? '').trim()).filter(Boolean))].slice(0, 20) : [],
  };
}
