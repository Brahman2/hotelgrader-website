// What a weekly Pro check keeps, and what it's worth emailing about (see docs/pro.md).
//
// Pure: no storage, no searches, no email. Two alerts exist, and they are the two we promise:
//   an undercut  a booking site sells the same stay below the hotel's own site. The report's own parity rules decide.
//   a pass       a hotel in the comp set was level with or behind this one last time, and is ahead now.

import { assess, compSet } from '../../shared/assess.mjs';
import { unquoted } from './assessments.mjs';

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const rowOf = ({ channel, night, nights, per, rate, direct, diff, room, taxBasis }) => ({ channel, night, nights: nights ?? 1, per, rate, direct, diff, room: room || '', beforeTax: taxBasis === 'before-tax' });

/** One scan in the shape the alerts and the account page compare. Null when Google gave no prices to read. */
export function checkOf(scan, now = new Date()) {
  if (!scan?.base || !scan.live?.prices?.ok) return null;
  const a = assess(scan.base, scan.crawl ?? null, { ...scan.live, themes: unquoted(scan.live.themes) });
  const c = compSet(scan.base, scan.live);
  const own = scan.live.prices.hotel ?? {};
  const rows = (a.prices?.parity?.nights ?? []).flatMap((n) => n.channels);
  const near = (h) => ({ token: h.token || '', name: h.name, rating: h.rating ?? null, reviews: h.reviews ?? null });
  return {
    // Every rate in this check is in this currency.
    at: now.toISOString(), version: a.version, currency: a.currency,
    graded: a.graded, score: a.score, letter: a.graded ? a.letter : '', coverage: Math.round(a.coverage * 100),
    own: { token: own.token || '', name: own.name || scan.base.hotelName, rating: own.rating ?? null, reviews: own.reviews ?? null },
    rank: c?.rating_rank != null ? { place: c.rating_rank, total: c.total_in_set } : null,
    // The hotels it's compared with, and everything Google listed around it: next week's rival may only be in the second.
    rivals: (c?.top_competitors ?? []).map(near),
    area: (scan.live.prices.area?.hotels ?? []).filter((h) => h.name).map(near),
    compared: rows.filter((r) => ['in', 'ota-cheaper', 'direct-cheaper'].includes(r.status)).length,
    undercuts: rows.filter((r) => r.status === 'ota-cheaper').map(rowOf),
    fixes: a.priorities.map((p) => ({ id: p.id, fn: p.fn, check: p.check, title: p.title, evidence: p.evidence, next: p.next, outcome: p.outcome, owner: p.owner })),
    checks: Object.fromEntries(a.functions.flatMap((f) => f.checks.map((x) => [`${f.key}.${x.id}`, x.status]))),
  };
}

// ---------- undercuts ----------

const stay = (r) => `${r.channel}|${r.night}`;

/** Only the undercuts a second reading of the same stay shows too. `again` is that reading's undercuts. */
export const confirmed = (first, again) => first.flatMap((r) => again.filter((x) => stay(x) === stay(r)));

/**
 * The booking sites below the hotel's own rate in the newest check, the biggest gap first:
 * { channel, rows, worst, weeks }. `weeks` counts the checks in a row that found that site below.
 */
export function undercutsIn(checks) {
  const [cur, ...older] = checks;
  // The channels come from the check: which sites count depends on the hotel's country.
  return [...new Set((cur?.undercuts ?? []).map((r) => r.channel))].map((channel) => {
    const rows = cur.undercuts.filter((r) => r.channel === channel).sort((a, b) => a.diff - b.diff);
    let weeks = 1;
    for (const c of older) { if (!c.undercuts.some((r) => r.channel === channel)) break; weeks += 1; }
    return { channel, rows, worst: rows[0], weeks };
  }).sort((a, b) => a.worst.diff - b.worst.diff);
}

// ---------- passes ----------

const same = (a, b) => (a.token && b.token ? a.token === b.token : norm(a.name) === norm(b.name));

/**
 * The comp-set hotels that got ahead of this one between two checks, on Google rating or on review count.
 * A hotel we had no earlier reading of never counts: it may have been ahead all along.
 */
export function passesBetween(prev, cur) {
  // Two different Google listings behind one name: their numbers don't compare.
  if (!prev || !cur || !same(prev.own, cur.own)) return [];
  // After a long gap, "last time" is old news.
  if (Date.parse(cur.at) - Date.parse(prev.at) > 21 * 864e5) return [];
  const ahead = (r, p, k) => [r[k], p[k], cur.own[k], prev.own[k]].every((v) => v != null) && p[k] <= prev.own[k] && r[k] > cur.own[k];
  return cur.rivals.flatMap((r) => {
    const p = [...prev.rivals, ...prev.area].find((x) => same(x, r));
    const on = p && ['rating', 'reviews'].find((k) => ahead(r, p, k));
    return on ? [{ name: r.name, on, was: p[on], now: r[on], ownWas: prev.own[on], ownNow: cur.own[on] }] : [];
  }).sort((a, b) => Number(b.on === 'rating') - Number(a.on === 'rating'));
}

/** Everything the newest check is worth an email for. `checks` is newest first. */
export function alertsIn(checks) {
  const undercuts = undercutsIn(checks);
  const passes = passesBetween(checks[1], checks[0]);
  return { undercuts, passes, any: undercuts.length > 0 || passes.length > 0 };
}

/** What to do about a pass on rating: the reputation fix from the same check, or the one that always applies. */
export function passFix(check, pass) {
  if (pass.on === 'reviews') return { title: 'Ask every guest for a review', next: 'Send the link to your Google review form in the checkout message, and have the front desk mention it. Ask everyone, not only the guests you think were happy: Google doesn’t allow picking.', owner: 'GM or front office' };
  const f = check.fixes.find((x) => x.fn === 'reputation');
  return f ? { title: f.title, next: f.next, owner: f.owner } : { title: 'Answer your newest low reviews first', next: 'Reply to every Google review of three stars or below from the last 90 days, then fix the complaint that comes up most.', owner: 'GM' };
}

// ---------- fix tracking ----------

export const FIX_STATES = ['todo', 'doing', 'done', 'skipped'];

/**
 * The fix list with what the hotel says about each one, held against what the checks see.
 * `checks` is newest first; `marks` is { [fix id]: { state, at, title, check } }. Each row's `seen` is one of:
 *   open      still on the list
 *   waiting   marked done, and no check has run since
 *   still     marked done, and a later check still sees it
 *   confirmed off the list, and the check it came from passes
 *   unread    off the list, but the check couldn't be read this time
 *   dropped   off the list, though its check doesn't fully pass: other fixes matter more now
 */
export function fixList(checks, marks = {}) {
  const [cur, ...older] = checks;
  if (!cur) return [];
  const open = cur.fixes.map((f) => {
    const m = marks[f.id];
    const state = m?.state ?? 'todo';
    return { ...f, state, at: m?.at ?? null, seen: state !== 'done' ? 'open' : m.at > cur.at ? 'waiting' : 'still' };
  });
  const gone = new Map();
  for (const f of [...older.flatMap((c) => c.fixes), ...Object.entries(marks).map(([id, m]) => ({ id, title: m.title, check: m.check }))]) {
    if (!cur.fixes.some((x) => x.id === f.id) && !gone.has(f.id)) gone.set(f.id, f);
  }
  const off = [...gone.values()].map((f) => {
    const status = cur.checks[f.check];
    return { id: f.id, title: f.title, check: f.check, state: marks[f.id]?.state ?? 'todo', at: marks[f.id]?.at ?? null, seen: status === 'pass' ? 'confirmed' : status === 'unknown' || status === 'na' ? 'unread' : 'dropped' };
  });
  return [...open, ...off];
}
