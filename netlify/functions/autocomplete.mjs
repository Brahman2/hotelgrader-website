// GET /api/autocomplete?q=Hotel+Em
// Hotel suggestions for the search box. Replaces the Railway lookup, whose Google Cloud project was shut down.
//   GOOGLE_PLACES_KEY set: Google Places Autocomplete (New), lodging only, with a Google place ID per hotel.
//   No key, or Google fails: Photon, a free OpenStreetMap search (photon.komoot.io), hotels and similar only.
// Same answer shape the search box already reads: { success, suggestions: [{ name, place_id, description, secondary_text }] }.

import { json } from '../lib/verify.mjs';
import { allow, callerOf } from '../lib/limits.mjs';
import { COUNTRIES, regionOf, stateFor } from '../../shared/locale.mjs';

/** Google leans toward wherever our server is, which is the US. A visitor from another country we read is leant toward theirs. */
async function google(q, key, c) {
  const [south, west, north, east] = c.box ?? [];
  const lean = c.box ? { locationBias: { rectangle: { low: { latitude: south, longitude: west }, high: { latitude: north, longitude: east } } } } : {};
  const ask = (extra) => fetch('https://places.googleapis.com/v1/places:autocomplete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key },
    body: JSON.stringify({ input: q, includedPrimaryTypes: ['lodging'], languageCode: 'en', ...extra }),
    signal: AbortSignal.timeout(4000),
  });
  let res = await ask(lean);
  if (res.status === 400 && c.box) res = await ask({}); // it wouldn't take the area: ask without it
  if (!res.ok) return null;
  const data = await res.json();
  return (data.suggestions ?? []).map((s) => s.placePrediction).filter(Boolean).slice(0, 6).map((p) => ({
    name: p.structuredFormat?.mainText?.text ?? p.text?.text ?? '',
    place_id: p.placeId ?? '',
    description: p.text?.text ?? '',
    secondary_text: p.structuredFormat?.secondaryText?.text ?? '',
  })).filter((s) => s.name);
}

async function photon(q, c) {
  const tags = ['tourism:hotel', 'tourism:motel', 'tourism:guest_house', 'tourism:hostel', 'tourism:apartment', 'tourism:chalet'];
  const u = new URL('https://photon.komoot.io/api/');
  u.searchParams.set('q', q);
  u.searchParams.set('limit', '15');
  // Lean toward the middle of the visitor's country, then list its hotels first.
  const [lat, lon] = c.ll.slice(1).split(',');
  u.searchParams.set('lat', lat);
  u.searchParams.set('lon', lon);
  u.searchParams.set('location_bias_scale', '0.5');
  u.searchParams.set('lang', 'en');
  tags.forEach((t) => u.searchParams.append('osm_tag', t));
  const res = await fetch(u, { headers: { 'User-Agent': 'hotelgrader.com search' }, signal: AbortSignal.timeout(4000) });
  if (!res.ok) return null;
  const data = await res.json();
  const seen = new Set();
  return (data.features ?? []).map((f) => f.properties ?? {}).filter((p) => p.name)
    .sort((a, b) => (b.countrycode === c.code) - (a.countrycode === c.code)).map((p) => {
    const street = [p.housenumber, p.street].filter(Boolean).join(' ');
    const city = p.city || p.town || p.village || p.county || '';
    const at = COUNTRIES[p.countrycode];
    // Only where people write it: "Austin, TX", "Toronto, ON", and not "London, England".
    const region = at && Object.keys(at.regions).length ? regionOf(stateFor(p.state, at.code)) : '';
    const secondary = [street, city, region, at?.label ?? p.country].filter(Boolean).join(', ');
    return { name: p.name, place_id: `osm-${p.osm_type ?? ''}${p.osm_id ?? ''}`, description: `${p.name}, ${secondary}`, secondary_text: secondary };
  }).filter((s) => !seen.has(s.description) && seen.add(s.description)).slice(0, 6);
}

export default async (req, context) => {
  const q = String(new URL(req.url).searchParams.get('query') ?? new URL(req.url).searchParams.get('q') ?? '').trim().slice(0, 100);
  if (q.length < 2) return json(200, { success: true, suggestions: [] });
  const key = process.env.GOOGLE_PLACES_KEY;
  const c = COUNTRIES[context?.geo?.country?.code] ?? COUNTRIES.US;
  let list = null;
  // Each Google lookup is paid for. Past the limit, the free search answers instead.
  if (key && (await allow('autocomplete-from', callerOf(req, context), [{ max: 60, minutes: 1 }, { max: 600 }], { ifDown: false }))) list = await google(q, key, c).catch(() => null);
  if (!list?.length) list = await photon(q, c).catch(() => null);
  return json(200, { success: true, suggestions: list ?? [], source: key && list ? 'google-or-osm' : 'osm' });
};

export const config = {
  path: '/api/autocomplete',
};
