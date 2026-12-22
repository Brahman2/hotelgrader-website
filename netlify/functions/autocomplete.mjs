// GET /api/autocomplete?q=Hotel+Em
// Hotel suggestions for the search box. Replaces the Railway lookup, whose Google Cloud project was shut down.
//   GOOGLE_PLACES_KEY set: Google Places Autocomplete (New), lodging only, with a Google place ID per hotel.
//   No key, or Google fails: Photon, a free OpenStreetMap search (photon.komoot.io), hotels and similar only.
// Same answer shape the search box already reads: { success, suggestions: [{ name, place_id, description, secondary_text }] }.

import { json } from '../lib/verify.mjs';
import { allow, callerOf } from '../lib/limits.mjs';

const STATES = { alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE', 'district of columbia': 'DC', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY', 'puerto rico': 'PR' };

async function google(q, key) {
  const res = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key },
    body: JSON.stringify({ input: q, includedPrimaryTypes: ['lodging'], languageCode: 'en' }),
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return (data.suggestions ?? []).map((s) => s.placePrediction).filter(Boolean).slice(0, 6).map((p) => ({
    name: p.structuredFormat?.mainText?.text ?? p.text?.text ?? '',
    place_id: p.placeId ?? '',
    description: p.text?.text ?? '',
    secondary_text: p.structuredFormat?.secondaryText?.text ?? '',
  })).filter((s) => s.name);
}

async function photon(q) {
  const tags = ['tourism:hotel', 'tourism:motel', 'tourism:guest_house', 'tourism:hostel', 'tourism:apartment', 'tourism:chalet'];
  const u = new URL('https://photon.komoot.io/api/');
  u.searchParams.set('q', q);
  u.searchParams.set('limit', '15');
  // Lean toward US hotels (centre of the US), then list US results first.
  u.searchParams.set('lat', '39.5');
  u.searchParams.set('lon', '-98.35');
  u.searchParams.set('location_bias_scale', '0.5');
  u.searchParams.set('lang', 'en');
  tags.forEach((t) => u.searchParams.append('osm_tag', t));
  const res = await fetch(u, { headers: { 'User-Agent': 'hotelgrader.com search' }, signal: AbortSignal.timeout(4000) });
  if (!res.ok) return null;
  const data = await res.json();
  const seen = new Set();
  return (data.features ?? []).map((f) => f.properties ?? {}).filter((p) => p.name)
    .sort((a, b) => (b.countrycode === 'US') - (a.countrycode === 'US')).map((p) => {
    const street = [p.housenumber, p.street].filter(Boolean).join(' ');
    const city = p.city || p.town || p.village || p.county || '';
    const us = p.countrycode === 'US';
    const region = us ? (STATES[String(p.state ?? '').toLowerCase()] ?? p.state ?? '') : '';
    const secondary = [street, city, us ? region : '', us ? 'USA' : p.country].filter(Boolean).join(', ');
    return { name: p.name, place_id: `osm-${p.osm_type ?? ''}${p.osm_id ?? ''}`, description: `${p.name}, ${secondary}`, secondary_text: secondary };
  }).filter((s) => !seen.has(s.description) && seen.add(s.description)).slice(0, 6);
}

export default async (req, context) => {
  const q = String(new URL(req.url).searchParams.get('query') ?? new URL(req.url).searchParams.get('q') ?? '').trim().slice(0, 100);
  if (q.length < 2) return json(200, { success: true, suggestions: [] });
  const key = process.env.GOOGLE_PLACES_KEY;
  let list = null;
  // Each Google lookup is paid for. Past the limit, the free search answers instead.
  if (key && (await allow('autocomplete-from', callerOf(req, context), [{ max: 60, minutes: 1 }, { max: 600 }], { ifDown: false }))) list = await google(q, key).catch(() => null);
  if (!list?.length) list = await photon(q).catch(() => null);
  return json(200, { success: true, suggestions: list ?? [], source: key && list ? 'google-or-osm' : 'osm' });
};

export const config = {
  path: '/api/autocomplete',
};
