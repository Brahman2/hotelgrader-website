// GET /api/suggest?q=Hotel+Emma
// Hotels by name, for the "which hotel?" chooser: one Google Maps search, kept for a week per name.
// Used when the search box's own suggestions (the Railway API) don't answer, so a name typed with no
// town still reaches the right property instead of a guess. Same shape as the search box's suggestions.

import { json } from '../lib/verify.mjs';
import { blobStore } from '../lib/blobs.mjs';
import { allow, callerOf } from '../lib/limits.mjs';
import { flush, later } from '../lib/meter.mjs';
import { COUNTRIES, saidIn, withCountry } from '../../shared/locale.mjs';
import { search, hasKey, searchesLeft } from '../../scanner/serpapi.mjs';

const WEEK = 7 * 24 * 3600 * 1000;
const RESERVE = Number(process.env.SERPAPI_RESERVE || 200);
const slug = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const LODGING = /hotel|inn|resort|motel|lodge|suites|bed|b&b|hostel|guest|villa|cottage|cabin|vacation|apartment|condo|retreat/i;

export default async (req, context) => {
  const q = String(new URL(req.url).searchParams.get('q') ?? '').trim().replace(/\s+/g, ' ').slice(0, 100);
  if (q.length < 3) return json(400, { error: 'Bad request.' });
  // Search the country the name ends with ("The Savoy, UK"), else the one the visitor is in, else the US.
  const home = COUNTRIES[context?.geo?.country?.code] ?? COUNTRIES.US;
  const c = saidIn(q, home) ?? home;
  const s = await blobStore('suggest-v2');
  const key = slug(q) + (c.code === 'US' ? '' : `_${c.gl}`);
  try {
    const hit = s ? await s.get(key, { type: 'json' }) : null;
    if (hit && Date.now() - Date.parse(hit.at) < WEEK) return json(200, { predictions: hit.predictions, cached: true });
  } catch { /* miss */ }
  if (!hasKey()) return json(200, { predictions: [] });
  const left = await searchesLeft();
  if (left != null && left < RESERVE) return json(200, { predictions: [], limited: true });
  // Each new name costs a search: so many a minute from one network, and so many a day for the whole site.
  const within = (await allow('suggest-from', callerOf(req, context), [{ max: 10, minutes: 1 }, { max: 60 }], { ifDown: false }))
    && (await allow('suggest', 'site', [{ max: Number(process.env.SUGGEST_DAILY_CAP || 150) }], { ifDown: false }));
  if (!within) return json(200, { predictions: [], limited: true });
  // A bare name has no town, so the map is set to the whole country for Maps to search in.
  const r = await search({ engine: 'google_maps', type: 'search', q, ll: c.ll, hl: 'en', gl: c.gl });
  later(context, flush); // count the search
  if (!r.ok) return json(200, { predictions: [], error: r.error });
  const list = [r.data.place_results, ...(Array.isArray(r.data.local_results) ? r.data.local_results : [])].filter(Boolean);
  const kind = (p) => [p.type, ...(Array.isArray(p.types) ? p.types : []), p.title].flat().filter(Boolean).join(' ');
  const predictions = list
    .filter((p) => p.place_id && p.title && LODGING.test(kind(p)))
    .slice(0, 8)
    .map((p) => {
      // "136 E Grayson St, San Antonio, TX 78215" -> "San Antonio, TX, USA", the search box's own form.
      const secondary = withCountry(p.address, c);
      return { name: p.title, place_id: p.place_id, description: `${p.title}, ${secondary}`, secondary_text: secondary };
    });
  // An empty answer isn't kept: the next visitor tries again.
  try { if (s && predictions.length) await s.setJSON(key, { at: new Date().toISOString(), predictions }); } catch { /* best effort */ }
  return json(200, { predictions, seen: list.length, kinds: list.slice(0, 3).map(kind) });
};

export const config = {
  path: '/api/suggest',
};
