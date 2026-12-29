// Reviews collector. The most recent Google reviews on the hotel's listing,
// and whether the hotel replied to each. One search.
//
// Google's listing also gathers reviews from other travel sites, but it only
// carries the hotel's replies for its own, so we read Google's alone: counting
// a Tripadvisor review as unanswered would be a guess.

import { beside, search } from './serpapi.mjs';

/** "2 weeks ago" as a rough number of days, or null. Google gives no exact date. */
export function daysAgo(text) {
  const t = String(text ?? '').toLowerCase();
  const m = t.match(/(\d+|an?)\s+(day|week|month|year)s?\s+ago/);
  if (!m) return /today|hours? ago|minutes? ago|yesterday/.test(t) ? 1 : null;
  const n = /^an?$/.test(m[1]) ? 1 : Number(m[1]);
  return n * { day: 1, week: 7, month: 30, year: 365 }[m[2]];
}

const row = (r) => {
  const best = Number(r.best_rating) || 5;
  const rating = typeof r.rating === 'number' ? r.rating : null;
  // Only that there is a reply, and when. Its words aren't used, and replies often greet guests by name.
  const reply = r.response && (r.response.snippet || r.response.date) ? { when: String(r.response.date ?? '') } : null;
  return {
    source: String(r.source ?? 'Google'),
    // Every site's score on a five-point scale, so they can be read together.
    rating: rating != null ? Math.round((rating / best) * 50) / 10 : null,
    when: String(r.date ?? ''), days: daysAgo(r.date),
    text: String(r.snippet ?? '').replace(/\|{2,}/g, ' ').replace(/^\(Translated by Google\)\s*/i, '').replace(/\(Original\)[\s\S]*$/i, '').replace(/\s+/g, ' ').trim().slice(0, 600),
    reply,
    sub: r.subratings && typeof r.subratings === 'object' ? r.subratings : null,
  };
};

/** The newest reviews for one listing. `token` is the Google hotel listing id from the price reading. Ten reviews per page, one search each. `place` (its Maps id) and `total` (how many reviews it has) let Bright Data read them. */
export async function recentReviews({ token, pages = 1, place = '', total = null }) {
  if (!token) return { ok: false, error: 'no-listing', searches: 0 };
  const params = { engine: 'google_hotels_reviews', property_token: token, sort_by: '2', source_number: '-1', hl: 'en' };
  let reviews = [];
  let searches = 0;
  let next = '';
  let error = '';
  let by;
  for (let p = 0; p < pages; p++) {
    const r = await search(next ? { ...params, next_page_token: next } : params, { hints: { place, total } });
    if (!r.ok) { error = r.error; break; }
    // Bright Data charges by the review.
    searches += Math.max(1, r.billed ?? 1);
    by = r.by;
    reviews = reviews.concat((r.data.reviews ?? []).map(row).filter((x) => x.rating != null || x.text));
    next = r.data.serpapi_pagination?.next_page_token ?? '';
    if (!next) break;
  }
  if (!reviews.length) return { ok: false, error: error || 'none', searches };
  return {
    ok: true, error: '', searches, ...(beside() ? { by } : {}),
    fetchedAt: new Date().toISOString(), source: 'Google reviews, newest first',
    reviews, total: reviews.length, replied: reviews.filter((x) => x.reply).length,
    more: !!next,
  };
}
