// Grade-first outreach batches (see docs/outreach.md).
//
// An admin uploads a prospect CSV in /admin. A background run scans every hotel (the same scan the page
// runs, so the email matches the report the GM opens), builds the side readings (page speed, review
// themes, photos), and writes one outreach row per hotel: grade, rank, one strength, the fix for the first
// email, the fix for the second, and a signed report link that skips the email gate.
//
// Nothing here sends email. The output is a CSV for the sending tool, and Patrick reviews every row first.

import { assess, compSet } from '../../shared/assess.mjs';
import { scanFor } from './scan.mjs';
import { reportLink } from './report.mjs';
import { lookFor } from './look.mjs';
import { speedFor } from './speed.mjs';
import { themesFor } from './themes.mjs';
import { trigger } from './monthly.mjs';
import { blobStore } from './blobs.mjs';
import { finishScan, unquoted } from './assessments.mjs';
import { flush } from './meter.mjs';

const STORE = 'outreach';
// Worst case for one new hotel (see PER_SCAN in scan.mjs), used against the batch's dollar cap.
export const MAX_SEARCHES_PER_HOTEL = 24;
export const MAX_ROWS = 500;

async function store() {
  return blobStore({ name: STORE, consistency: 'strong' });
}
const getJSON = async (key) => (await (await store()).get(key, { type: 'json' })) ?? null;
const putJSON = async (key, v) => { await (await store()).setJSON(key, v); return true; };

// ---------- CSV ----------

/** RFC 4180 CSV to an array of rows (arrays of strings). Handles quotes, escaped quotes and newlines in cells. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = String(text ?? '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

const csvCell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n');

// Header names we accept for each field, lower-cased. Grok's sheet uses the first spelling of most of these.
const COLUMNS = {
  id: ['id'],
  hotel: ['hotel / group name', 'hotel', 'hotel name', 'name'],
  city: ['city'],
  state: ['state', 'state / province', 'province', 'region code'],
  country: ['country'],
  website: ['website', 'url'],
  first: ['first name', 'first'],
  contact: ['enriched contact name', 'decision-maker name', 'contact name', 'contact'],
  title: ['enriched title', 'decision-maker title', 'title'],
  email: ['email', 'verified email', 'candidate email', 'published business email'],
  emailStatus: ['email status'],
  trigger: ['trigger / personalization fact', 'trigger', 'personalization'],
};

/** Maps a header row to field indexes. Earlier spellings win when a sheet has more than one. */
function indexer(header) {
  const h = header.map((x) => String(x).trim().toLowerCase());
  const ix = {};
  for (const [field, names] of Object.entries(COLUMNS)) {
    for (const n of names) { const i = h.indexOf(n); if (i >= 0) { ix[field] = i; break; } }
  }
  return ix;
}

// A cell holding several guessed addresses ("a@x.com | b@x.com") gives only the first. We send to one address per person.
const firstEmail = (s) => (String(s ?? '').match(/[^\s@,;|]+@[^\s@,;|]+\.[^\s@,;|]+/) ?? [''])[0].toLowerCase();

/** Prospect CSV text to rows the batch can scan. Rows without a hotel name or city are kept and marked skipped. */
export function prospectsFrom(text) {
  const all = parseCsv(text);
  if (all.length < 2) return { error: 'The CSV needs a header row and at least one hotel.' };
  const ix = indexer(all[0]);
  if (ix.hotel == null || ix.city == null) return { error: 'The CSV needs columns for the hotel name and city.' };
  const get = (r, f) => (ix[f] == null ? '' : String(r[ix[f]] ?? '').trim());
  const rows = all.slice(1, MAX_ROWS + 1).map((r, n) => {
    const contact = get(r, 'contact');
    return {
      n: n + 1,
      id: get(r, 'id') || String(n + 1),
      hotel: get(r, 'hotel').slice(0, 120),
      city: get(r, 'city').slice(0, 80),
      state: get(r, 'state').slice(0, 80),
      country: get(r, 'country') || 'United States',
      website: get(r, 'website'),
      first: get(r, 'first') || contact.split(/\s+/)[0] || '',
      contact,
      title: get(r, 'title'),
      email: firstEmail(get(r, 'email')),
      emailStatus: get(r, 'emailStatus'),
      trigger: get(r, 'trigger'),
    };
  });
  return { rows, truncated: all.length - 1 > MAX_ROWS };
}

// ---------- what goes in the email ----------

// Fixes a GM can check in under a minute. Preferred for the first email, in this order.
const QUICK = ['stale-buttons', 'title', 'no-direct', 'photo-gaps', 'gbp-basics', 'engine-down', 'responses', 'schema'];
const SAFE = new Set(['Confirmed', 'Likely']);
const lowEffort = (p) => /^low/i.test(String(p.effort ?? ''));

/**
 * The fix for each email. First email: a fix the grader is sure of (Confirmed or Likely) and that is low effort,
 * preferring ones a GM can check in a minute; never rate parity, which goes in the second email. Second email:
 * rate parity when the grader is sure of it, otherwise the next safe fix.
 */
export function pickFixes(priorities = []) {
  const safe = priorities.filter((p) => SAFE.has(p.confidence));
  const quick = (p) => { const i = QUICK.indexOf(p.id); return i < 0 ? QUICK.length : i; };
  const first = safe.filter((p) => p.id !== 'parity' && p.id !== 'leakage' && lowEffort(p)).sort((a, b) => quick(a) - quick(b) || b.points - a.points)[0]
    ?? safe.filter((p) => p.id !== 'parity' && p.id !== 'leakage').sort((a, b) => b.points - a.points)[0]
    ?? null;
  const parity = safe.find((p) => p.id === 'parity');
  const second = parity ?? safe.filter((p) => p !== first && p.id !== 'leakage').sort((a, b) => b.points - a.points)[0] ?? null;
  return { first, second };
}

const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** UTM tags for one link, so the report page and analytics can tell outreach visits apart. */
export function withUtm(link, { campaign, touch = 't1' }) {
  const u = new URL(link);
  u.searchParams.set('utm_source', 'outreach');
  u.searchParams.set('utm_medium', 'email');
  u.searchParams.set('utm_campaign', campaign);
  u.searchParams.set('utm_content', touch);
  return u.toString();
}

/**
 * One outreach row from a finished scan. `status` is 'ready', or why the row shouldn't be emailed:
 * 'not-found' (no Google hotel listing), 'not-graded' (too little seen to grade), 'partial-grade' (a big part went
 * unread, and a first email shouldn't lead with a letter that could move), 'no-safe-fix' (nothing we're sure of).
 */
export function outreachRow(p, scan, { secret, campaign }) {
  const audit = scan?.base && scan.live?.prices?.ok ? scan.base : null;
  if (!audit) return { status: 'not-found' };
  // Without guests' own words: a row is kept, and its evidence goes into an email to someone who never asked for it.
  const a = assess(audit, scan.crawl ?? null, scan.live ? { ...scan.live, themes: unquoted(scan.live.themes) } : null);
  if (!a.graded) return { status: 'not-graded', score: a.score ?? '', coverage: Math.round((a.coverage ?? 0) * 100) };
  if (a.gradeState === 'partial') return { status: 'partial-grade', grade: a.letter, score: a.score, coverage: Math.round(a.coverage * 100) };
  const c = compSet(audit, scan.live);
  const { first, second } = pickFixes(a.priorities);
  const strength = a.strengths?.[0] ?? null;
  const link = reportLink(secret, p.hotel, p.city, p.state);
  const rank = c?.rating_rank != null && c?.total_in_set ? { place: c.rating_rank, total: c.total_in_set } : null;
  return {
    status: first ? 'ready' : 'no-safe-fix',
    grade: a.letter,
    score: a.score,
    coverage: Math.round(a.coverage * 100),
    rank: rank ? `${ordinal(rank.place)} of ${rank.total}` : '',
    rating: c?.own_rating ?? scan.live?.prices?.hotel?.rating ?? '',
    reviews: c?.own_reviews ?? scan.live?.prices?.hotel?.reviews ?? '',
    strength: strength ? `${strength.label}. ${strength.observed ?? ''}`.trim() : '',
    fix1: first?.title ?? '', fix1Evidence: first?.evidence ?? '', fix1Owner: first?.owner ?? '', fix1Effort: first?.effort ?? '', fix1Confidence: first?.confidence ?? '', fix1Id: first?.id ?? '',
    fix2: second?.title ?? '', fix2Evidence: second?.evidence ?? '', fix2Id: second?.id ?? '',
    link1: withUtm(link, { campaign, touch: 't1' }),
    link2: withUtm(link, { campaign, touch: 't2' }),
    link3: withUtm(link, { campaign, touch: 't3' }),
    method: a.version,
    scannedAt: new Date().toISOString(),
  };
}

export const OUTPUT_COLUMNS = [
  ['id', 'ID'], ['status', 'Status'], ['hotel', 'Hotel'], ['city', 'City'], ['state', 'State'], ['country', 'Country'],
  ['first', 'First name'], ['contact', 'Contact'], ['title', 'Title'], ['email', 'Email'], ['emailStatus', 'Email status'],
  ['grade', 'Grade'], ['score', 'Score'], ['coverage', 'Coverage %'], ['rank', 'Rating rank in comp set'], ['rating', 'Google rating'], ['reviews', 'Google reviews'],
  ['strength', 'Strength'], ['fix1', 'Fix (email 1)'], ['fix1Evidence', 'Fix evidence (email 1)'], ['fix1Owner', 'Fix owner'], ['fix1Effort', 'Fix effort'], ['fix1Confidence', 'Fix confidence'],
  ['fix2', 'Fix (email 2)'], ['fix2Evidence', 'Fix evidence (email 2)'],
  ['trigger', 'Personal hook'], ['link1', 'Report link (email 1)'], ['link2', 'Report link (email 2)'], ['link3', 'Report link (email 3)'],
  ['searches', 'Searches spent'], ['method', 'Method'], ['scannedAt', 'Scanned at'],
];

export function batchCsv(batch) {
  const rows = (batch?.rows ?? []).map((r) => OUTPUT_COLUMNS.map(([k]) => r.out?.[k] ?? r[k] ?? (k === 'status' ? r.status : '')));
  return toCsv([OUTPUT_COLUMNS.map(([, label]) => label), ...rows]);
}

// ---------- batches ----------

const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

export async function listBatches() {
  return (await getJSON('index')) ?? [];
}

export async function getBatch(id) {
  return id ? getJSON(`batch/${id}`) : null;
}

const summaryOf = (b) => {
  const by = {};
  for (const r of b.rows) by[r.status] = (by[r.status] ?? 0) + 1;
  return { id: b.id, name: b.name, campaign: b.campaign, createdAt: b.createdAt, createdBy: b.createdBy, total: b.rows.length, byStatus: by, searches: b.searches, usd: b.usd, capUsd: b.capUsd, finishedAt: b.finishedAt ?? null, paused: !!b.paused, stoppedForCap: !!b.stoppedForCap };
};

async function saveBatch(b) {
  await putJSON(`batch/${b.id}`, b);
  const index = (await listBatches()).filter((x) => x.id !== b.id);
  await putJSON('index', [summaryOf(b), ...index].slice(0, 50));
}

/** Stores a new batch from CSV text. US hotels only until the scanner is localized: others are marked skipped. */
export async function createBatch({ name, csv, capUsd, costPerSearch, who }) {
  const got = prospectsFrom(csv);
  if (got.error) return got;
  const label = slug(name) || 'batch';
  const id = `${new Date().toISOString().slice(0, 10)}-${label}-${Math.random().toString(36).slice(2, 6)}`;
  const us = (c) => /^(us|usa|united states( of america)?)$/i.test(String(c).trim());
  const rows = got.rows.map((r) => ({
    ...r,
    status: !r.hotel || !r.city ? 'skipped-missing' : !us(r.country) ? 'skipped-non-us' : 'queued',
  }));
  const batch = { id, name: name || label, campaign: label, createdAt: new Date().toISOString(), createdBy: who, capUsd, costPerSearch, rows, searches: 0, usd: 0 };
  await saveBatch(batch);
  return { batch: summaryOf(batch), truncated: got.truncated };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function spentSince(scan, sinceIso) {
  if (!scan) return 0;
  const fresh = (x) => !!x && (x.fetchedAt ?? x.checkedAt ?? '') >= sinceIso;
  const live = scan.live ?? {};
  const readings = [live.prices, live.rivals, live.search, live.ai, live.reviews, live.ads, live.gbp, live.social, ...(live.market?.readings ?? [])];
  return readings.filter(fresh).reduce((n, x) => n + (Number(x.searches) || 1), 0);
}

/** The scan plus its side readings (speed, review themes, photos), so the grade matches the page. */
async function fullScan(target) {
  let scan = null;
  for (let i = 0; i < 6; i++) {
    // `monthly: true` lifts the daily new-hotel cap; the batch's own dollar cap applies instead.
    scan = await scanFor(target, { fresh: true, monthly: true }).catch(() => null);
    if (!scan?.pending) break;
    await wait(2500);
  }
  // Nothing found, or we ran out of searches part-way: the row is skipped or scanned again later, so no model reads yet.
  if (!scan?.base || scan.refused) return scan;
  const key = scan.key;
  const site = scan.crawl?.finalUrl || scan.live?.prices?.hotel?.link || '';
  await Promise.all([
    site ? speedFor(site, { fresh: true, background: true }).catch(() => null) : null,
    scan.live?.reviews?.ok ? themesFor(key, scan.live.reviews.reviews, { fresh: true }).catch(() => null) : null,
    lookFor(key, scan, target, { fresh: true }).catch(() => null),
  ]);
  // Read once more from cache so the side readings are in the grade.
  return (await scanFor(target, { fresh: false }).catch(() => null)) ?? scan;
}

/**
 * Scans the batch's queued rows within its dollar cap. Resumable: when the run nears the background
 * function's time limit it saves its place and starts itself again.
 */
export async function runBatch(id, { secret, deadlineMs = 12 * 60 * 1000 } = {}) {
  const started = Date.now();
  const b = await getBatch(id);
  if (!b) return null;
  b.paused = false;
  for (const r of b.rows) {
    if (r.status !== 'queued') continue;
    if (Date.now() - started > deadlineMs) { b.paused = true; break; }
    if (b.usd + MAX_SEARCHES_PER_HOTEL * b.costPerSearch > b.capUsd) { b.stoppedForCap = true; r.status = 'skipped-cap'; continue; }
    const target = { hotel: r.hotel, city: r.city, state: r.state };
    const since = new Date().toISOString();
    const scan = await fullScan(target);
    await finishScan(target, scan); // the assessment history, and how the scan ended
    await flush();
    const searches = spentSince(scan, since);
    const out = outreachRow(r, scan, { secret, campaign: b.campaign });
    r.out = { ...out, searches };
    r.status = scan?.refused === 'monthly' ? 'skipped-budget' : out.status;
    b.searches += searches;
    b.usd = Math.round((b.usd + searches * b.costPerSearch) * 1000) / 1000;
    await saveBatch(b); // progress survives a timeout
  }
  b.finishedAt = b.paused ? null : new Date().toISOString();
  await saveBatch(b);
  if (b.paused) await trigger('outreach-batch-background', { id: b.id });
  return summaryOf(b);
}

/** Puts rows back in the queue (for a re-scan before sending, or after a cap or budget stop). */
export async function requeue(id, statuses = ['skipped-cap', 'skipped-budget']) {
  const b = await getBatch(id);
  if (!b) return null;
  for (const r of b.rows) if (statuses.includes(r.status)) { r.status = 'queued'; delete r.out; }
  b.stoppedForCap = false;
  b.finishedAt = null;
  await saveBatch(b);
  return summaryOf(b);
}

export { summaryOf };
