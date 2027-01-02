// HotelGrader Pro: subscribers, the weekly check and the emails that follow (see docs/pro.md).
//
// Safety: until the program first opens in /admin, only admins can start a trial and every email goes to
// MONTHLY_TEST_TO. Closing sign-ups later stops new trials only: people already on it still get their alerts and
// the notices before a charge.
// A trial needs no card, and nobody without one saved on Stripe's page can be charged.
//
// One store, `pro-v1`. Each record has one writer, so a card being saved and a fix being ticked can't undo each other:
//   sub/<person>/<hotel>            who, which hotel, and when the trial ends
//   billing/<person>/<hotel>        what Stripe last said about the subscription
//   stop/<person>/<hotel>           there while they've stopped the alerts
//   ended/<person>/<hotel>          there while they've ended a trial that has no card
//   fixes/<person>/<hotel>/<fix>    what they said about one fix
//   sent/<person>/<hotel>/<day>     the check of that day has been judged for them, and what was sent
//   note/<person>/<hotel>/<kind>    a notice went out (test runs keep their own `test-sent` and `test-note`)
//   checkout/<person>/<hotel>       the card page last opened, so an older one can be closed
//   check/<hotel>/<day>             one weekly check, shared by everyone watching that hotel
//   attempt/<hotel>                 the last try, why it failed, and how many have failed in a row
//   held/<hotel>                    when a due check was last put off because the money or the searches ran short
//   run                             when the last daily run finished, and what it did
//   spend/<month>/<...>             one key for each check's cost
//   watched                         how many hotels are on Pro, for the free site (see pro-room.mjs)
//   settings                        the program's switches

import { nightQuote } from '../../scanner/prices.mjs';
import { beside, hasKey, provider, searchesLeft } from '../../scanner/serpapi.mjs';
import { finishScan } from './assessments.mjs';
import { blobStore, isProduction } from './blobs.mjs';
import { idOf } from './contacts.mjs';
import { BATCH_MS, fullScan, readsUsd } from './full-scan.mjs';
import { dayOf, randomId, scanKey } from './keys.mjs';
import { flush, plainIn, searchesUsd, unitCosts, worstSearchesUsd } from './meter.mjs';
import { mailbox, MAX_SEARCHES_PER_HOTEL, spentSince, trigger } from './monthly.mjs';
import { alertsIn, checkOf, confirmed, passFix } from './pro-alerts.mjs';
import { alertEmail, noticeEmail, PRO_TEMPLATE_VERSION } from './pro-email.mjs';
import { CREDIT_FLOOR, PRO_FLOOR, saveWatched } from './pro-room.mjs';
import { billingOf, keyMode, stripe } from './stripe.mjs';
import { sendMail, sign } from './verify.mjs';

export const STORE = 'pro-v1';
export const TRIAL_DAYS = 90;
export const MAX_HOTELS = 10;
const DAY = 864e5;
// A weekly check is due a little early, so the daily run lands on the same weekday each time.
const EVERY = 6.5 * DAY;
// A failed check is tried again the next day. From the third failure in a row it waits its week.
const RETRY = 20 * 60 * 60 * 1000;
const MAX_QUICK = 2;
// How long after the period's end we still trust a subscription Stripe hasn't confirmed, and how long an unpaid one keeps its checks.
const STALE_DAYS = 7;
const UNPAID_DAYS = 21;
const NOTICE_DAYS = 14;
const HISTORY = 14;
// Searches a month's plan keeps back from Pro, so its checks never use up the ones free report cards need.
export const searchReserve = () => { const v = process.env.PRO_SEARCH_RESERVE, n = Number(v); return v && n >= 0 ? n : beside()?.essential ? CREDIT_FLOOR - MAX_SEARCHES_PER_CHECK : 300; };
// The most searches one check can use: a full scan, and a second reading of each of the three stays.
export const MAX_SEARCHES_PER_CHECK = MAX_SEARCHES_PER_HOTEL + 3;

export const openStore = () => blobStore({ name: STORE, consistency: 'strong' });
const get = async (s, key) => (await s.get(key, { type: 'json' })) ?? null;
const keysIn = async (s, prefix) => (await s.list({ prefix })).blobs.map((b) => b.key);
const readAll = async (s, prefix) => (await Promise.all((await keysIn(s, prefix)).map((k) => get(s, k)))).filter(Boolean);

// ---------- settings ----------

export const DEFAULTS = { live: false, open: false, billingLive: false, capUsd: 60, maxHotels: 3, sampleSentVersion: null, approvedVersion: null, approvedAt: null, approvedBy: null };

/** The switches. When they can't be read, the safe ones apply: closed, no live cards. */
export async function getSettings(s) {
  try { return { ...DEFAULTS, ...((await get(s, 'settings')) ?? {}) }; } catch { return { ...DEFAULTS }; }
}
export async function saveSettings(s, patch) {
  const next = { ...DEFAULTS, ...((await get(s, 'settings')) ?? {}), ...patch }; // throws rather than save over unread settings
  await s.setJSON('settings', next);
  return next;
}

/** What must be true before Pro opens. A later template change shows as a warning: paying hotels keep their alerts. */
export function readiness(settings) {
  const missing = [];
  const warnings = [];
  if (!process.env.MAIL_POSTAL_ADDRESS) missing.push('MAIL_POSTAL_ADDRESS not set (required once email is about something paid)');
  if (!process.env.MONTHLY_TEST_TO) missing.push('MONTHLY_TEST_TO not set');
  if (!process.env.LEADS_TO) missing.push('LEADS_TO not set, and the warnings about double charges and failed checks go there');
  if (settings.approvedVersion !== PRO_TEMPLATE_VERSION) (settings.live ? warnings : missing).push(settings.approvedVersion ? 'the emails changed since they were approved' : 'emails not approved');
  if (keyMode() !== 'live' || !settings.billingLive) warnings.push('Live cards are off, so trials can start but nobody can pay.');
  if (!process.env.STRIPE_WEBHOOK_SECRET) warnings.push('STRIPE_WEBHOOK_SECRET not set, so Stripe can’t tell us about a card or a failed payment.');
  return { ready: !missing.length, missing, warnings };
}

export const isAdmin = (email) => String(process.env.ADMIN_EMAILS || '').split(',').some((x) => x.trim().toLowerCase() === String(email).toLowerCase() && x.trim());

/**
 * Which kind of card this person can use now: 'live', 'test' or ''. Test cards are for admins and previews only,
 * because Stripe's public test card would otherwise buy a subscription on the live site.
 */
export function cardsFor(email, settings) {
  const mode = keyMode();
  if (mode === 'live') return isProduction() && settings.live && settings.billingLive ? 'live' : '';
  return mode === 'test' && (!isProduction() || isAdmin(email)) ? 'test' : '';
}

// ---------- subscribers ----------

export const subId = (email, hotelKey) => `${idOf(email)}/${hotelKey}`;
/** One subscription. Stopping the alerts and ending the trial are keys of their own, so neither can undo the other. */
export async function getSub(s, id) {
  const [sub, stop, ended] = await Promise.all([get(s, `sub/${id}`), get(s, `stop/${id}`), get(s, `ended/${id}`)]);
  return sub && { ...sub, alertsOff: !!stop, cancelledAt: ended?.at ?? null };
}
const flag = (s, kind, id, on) => (on ? s.setJSON(`${kind}/${id}`, { at: new Date().toISOString() }) : s.delete(`${kind}/${id}`));
export const stopAlerts = (s, id, on) => flag(s, 'stop', id, on);
export const endTrial = (s, id, on) => flag(s, 'ended', id, on);
export const getBilling = (s, id) => get(s, `billing/${id}`);
/** Every subscription, or one person's, each with its billing. */
export async function listSubs(s, email = '') {
  const ids = (await keysIn(s, email ? `sub/${idOf(email)}/` : 'sub/')).map((k) => k.slice(4));
  const all = await Promise.all(ids.map(async (id) => ({ sub: await getSub(s, id), billing: await getBilling(s, id) })));
  return all.filter((x) => x.sub);
}

const RUNNING = ['active', 'trialing', 'past_due', 'unpaid'];
/** A test card's record, once the key is live. It says nothing about the real thing. */
const onlyTest = (b) => b.live === false && isProduction() && keyMode() === 'live';
/** False for a record that no longer says anything: a test card's, or a period long over that Stripe never renewed for us. */
const current = (b, now) => !!b && RUNNING.includes(b.status) && !onlyTest(b)
  && !(b.periodEnd && now.getTime() - Date.parse(b.periodEnd) > STALE_DAYS * DAY);

/**
 * Where a subscription stands. `access` decides everything: whether we check the hotel and send alerts. `until` is the
 * day it's paid or free to, and `ending` is true when it stops then instead of renewing. `card` can be true without
 * access: the payment has been failing for weeks, and Stripe may still try it.
 */
export function standing(sub, billing, now = new Date()) {
  if (current(billing, now)) {
    const failing = ['past_due', 'unpaid'].includes(billing.status);
    const access = !failing || (billing.status === 'past_due' && !(now.getTime() - Date.parse(billing.periodStart) > UNPAID_DAYS * DAY));
    return { access, card: true, state: failing ? 'past-due' : billing.status === 'active' ? 'paid' : 'trial', until: billing.ending ? billing.endsAt : billing.periodEnd, ending: billing.ending };
  }
  const inTrial = now.toISOString() < sub.trialEndsAt;
  // A subscription that was cancelled takes the rest of the free trial with it: they asked to stop.
  const ended = sub.cancelledAt || (billing?.status === 'canceled' && !onlyTest(billing));
  if (inTrial && !ended) return { access: true, card: false, state: 'trial', until: sub.trialEndsAt, ending: true };
  return { access: false, card: false, state: sub.cancelledAt || billing ? 'cancelled' : 'over', until: null, ending: true, resumable: inTrial && !billing };
}

/** Starts a trial, or returns the one that hotel already has: a trial is never given twice. */
export async function startTrial(s, { email, name, hotel, city, state, pid = '' }, now = new Date()) {
  const key = scanKey({ hotel, city, state });
  const id = subId(email, key);
  const had = await getSub(s, id);
  if (had) return { sub: had, fresh: false };
  const sub = { id, email, name, hotel, city, state, pid, key, createdAt: now.toISOString(), trialEndsAt: new Date(now.getTime() + TRIAL_DAYS * DAY).toISOString() };
  await s.setJSON(`sub/${id}`, sub);
  return { sub: await getSub(s, id), fresh: true };
}

/** The hotels on Pro now, however many people watch each one. */
export async function watchedHotels(s, now = new Date()) {
  return new Set((await listSubs(s)).filter((x) => standing(x.sub, x.billing, now).access).map((x) => x.sub.key));
}
/** Whether Pro can take this hotel. One that's already watched costs no more searches, so it always can. */
export async function roomFor(s, settings, key = '', now = new Date()) {
  const on = await watchedHotels(s, now);
  return on.has(key) || on.size < settings.maxHotels;
}

/** What they said about each fix: { [fix id]: { state, at, title, check } }. */
export const marksOf = async (s, id) => Object.fromEntries((await readAll(s, `fixes/${id}/`)).map((m) => [m.id, m]));
export const markFix = (s, id, fix, state) => s.setJSON(`fixes/${id}/${encodeURIComponent(fix.id)}`, { id: fix.id, state, at: new Date().toISOString(), title: fix.title, check: fix.check });

/** Turns the alerts off or on for every hotel this person watches. False when they watch none. */
export async function setAlerts(s, email, on) {
  const subs = await listSubs(s, email);
  await Promise.all(subs.map(({ sub }) => stopAlerts(s, sub.id, !on)));
  return subs.length > 0;
}

/** Deletes what we hold about one person's subscriptions. Refuses while a card is still being charged. */
export async function erasePro(s, email, now = new Date()) {
  const subs = await listSubs(s, email);
  if (subs.some((x) => standing(x.sub, x.billing, now).card)) return { blocked: true, subs: 0 };
  // A card page still open in a tab could sell a subscription nobody here would know about.
  for (const { sub } of subs) {
    const opened = await get(s, `checkout/${sub.id}`);
    if (!opened) continue;
    const page = await stripe('GET', `checkout/sessions/${opened.id}`).catch((err) => { if (err.status === 404) return null; throw err; });
    if (page?.status === 'complete' && page.subscription && !subs.some((x) => x.billing?.subscription === page.subscription)) return { blocked: true, subs: 0 };
    if (page?.status === 'open') await stripe('POST', `checkout/sessions/${opened.id}/expire`);
  }
  for (const kind of ['stop', 'ended', 'fixes', 'sent', 'test-sent', 'note', 'test-note', 'checkout', 'billing', 'sub']) {
    for (const key of await keysIn(s, `${kind}/${idOf(email)}/`)) await s.delete(key);
  }
  return { blocked: false, subs: subs.length };
}

// ---------- Stripe's word ----------

const team = (subject, text) => (process.env.LEADS_TO ? sendMail({ to: process.env.LEADS_TO, subject, text, html: `<p>${text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])}</p>` }).catch(() => false) : false);

/**
 * Reads a subscription from Stripe and keeps what it says. It asks Stripe each time instead of trusting an event's own
 * copy, so events that arrive late or out of order can't bring back an old state.
 */
export async function syncBilling(s, subscriptionId, now = new Date()) {
  const got = await stripe('GET', `subscriptions/${encodeURIComponent(subscriptionId)}`);
  const id = got.metadata?.pro ?? '';
  const sub = id ? await getSub(s, id) : null;
  if (!sub) return null; // another product on the same Stripe account, or someone we deleted
  const next = billingOf(got, now);
  const had = await getBilling(s, id);
  const on = (b) => RUNNING.includes(b?.status);
  if (had && had.subscription !== next.subscription && had.live === next.live && on(had)) {
    // Ask about the one we hold before believing it: it may have ended without us hearing.
    const first = await stripe('GET', `subscriptions/${had.subscription}`).then((x) => billingOf(x, now), (err) => { if (err.status === 404) return null; throw err; });
    if (on(first)) {
      if (on(next)) {
        await stripe('DELETE', `subscriptions/${next.subscription}`);
        await team(`Second Pro subscription ended for ${sub.hotel}`, `${sub.email} bought Pro twice for ${sub.hotel}. We ended ${next.subscription} and kept ${had.subscription}. If the second one was charged, refund it in Stripe.`);
      }
      await s.setJSON(`billing/${id}`, first);
      return { sub, billing: first };
    }
  }
  await s.setJSON(`billing/${id}`, next);
  return { sub, billing: next };
}

/**
 * Reads the card page last opened for a hotel, and takes in the subscription if it was bought. Stripe's webhook and
 * the way back from the page both do this too; this is for when neither reached us, so nobody is charged unseen.
 */
export async function readCheckout(s, id, billing, now = new Date()) {
  const opened = await get(s, `checkout/${id}`);
  if (!opened) return null;
  const page = await stripe('GET', `checkout/sessions/${opened.id}`).catch((err) => { if (err.status === 404) return { status: 'expired' }; throw err; });
  if (page.status === 'expired') await s.delete(`checkout/${id}`);
  const got = page.status === 'complete' && page.subscription && page.subscription !== billing?.subscription ? await syncBilling(s, page.subscription, now) : null;
  return { page, got };
}

/** Ends a subscription, and any other Stripe has for the same person and hotel, when what's paid for runs out. A failed payment has nothing left to run out, so that ends now. */
export async function cancelBilling(s, id, billing, now = new Date()) {
  const end = (x) => (['past_due', 'unpaid'].includes(x.status) ? stripe('DELETE', `subscriptions/${x.id}`) : stripe('POST', `subscriptions/${x.id}`, { cancel_at_period_end: true }));
  await end({ id: billing.subscription, status: billing.status });
  const others = await stripe('GET', 'subscriptions/search', { query: `metadata['pro']:'${id}'` }).catch(() => ({ data: [] }));
  for (const x of others.data) if (x.id !== billing.subscription && RUNNING.includes(x.status)) await end(x);
  return syncBilling(s, billing.subscription, now);
}

/** Undoes a planned cancellation, whichever way Stripe holds it: it takes only one of the two at a time. */
export async function resumeBilling(s, billing, now = new Date()) {
  const path = `subscriptions/${billing.subscription}`;
  const got = await stripe('GET', path);
  await stripe('POST', path, got.cancel_at_period_end ? { cancel_at_period_end: false } : { cancel_at: '' });
  return syncBilling(s, billing.subscription, now);
}

// ---------- mail ----------

/** Where links in emails go: the live site, or on a preview the preview itself, which is the only place its data is. */
function site() {
  if (!isProduction()) try { return new URL(globalThis.Netlify.context.url).origin; } catch { /* no request to read it from */ }
  return (process.env.URL || 'https://hotelgrader.com').replace(/\/$/, '');
}
export const stopToken = (secret, email) => sign(secret, 'unsubscribe-pro', String(email).trim().toLowerCase()).slice(0, 32);
export const stopLink = (secret, email) => `${site()}/api/unsubscribe?${new URLSearchParams({ l: 'pro', e: String(email).trim().toLowerCase(), t: stopToken(secret, email) })}`;

/** The parts every Pro email shares. In a test, the stop link is the test address's own. */
export function frame(sub, { live, alert = false }) {
  const stop = alert ? stopLink(process.env.VERIFY_SECRET, live ? sub.email : process.env.MONTHLY_TEST_TO || '') : '';
  return {
    account: `${site()}/pro/account/`, test: !live, wouldGoTo: sub.email,
    foot: { why: `You’re getting this because you started HotelGrader Pro for ${sub.hotel}. Read from public data only.`, stop, postal: process.env.MAIL_POSTAL_ADDRESS || '' },
  };
}

/** Sends one Pro email: to the subscriber when live, otherwise to the test address. True when it was accepted. */
export async function deliver(settings, sub, mail, { stop = '', once = '' } = {}) {
  const to = settings.live ? sub.email : process.env.MONTHLY_TEST_TO;
  if (!to) return false;
  return sendMail({
    to, ...mail, once: settings.live ? once : '',
    ...(stop ? { headers: { 'List-Unsubscribe': `<${stop}>, <mailto:${mailbox(process.env.REPLY_TO)}?subject=stop%20alerts>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } : {}),
  }).catch(() => false);
}

/** Sends a notice once. `about` tells two of the same kind apart (the date a trial ends, the invoice that failed). */
export async function notify(s, settings, sub, kind, { date = null, about = '', now = new Date(), ...more } = {}) {
  const key = `${settings.live ? 'note' : 'test-note'}/${sub.id}/${kind}${about ? `-${about}` : ''}`;
  if (await get(s, key)) return false;
  const ok = await deliver(settings, sub, noticeEmail(kind, { sub, date, ...more, ...frame(sub, { live: settings.live }) }), { once: `pro-${key}` });
  if (ok) await s.setJSON(key, { at: now.toISOString(), live: settings.live });
  return ok;
}

/** Tells them a card was saved, or that it was charged. With `origin`, also starts a check, for someone back after a gap. */
export async function cardSaved(s, settings, { sub, billing }, origin = '') {
  const at = standing(sub, billing);
  if (!at.card || !at.access) return;
  const told = await notify(s, settings, sub, 'card-saved', { date: at.until, about: billing.subscription, charged: at.state === 'paid' });
  if (told && origin) await trigger('pro-run-background', { only: sub.id }, origin);
}

/** The notices one subscription is due today: the trial's end two weeks ahead, and the day after it ended. */
export async function dueNotices(s, settings, { sub, billing }, now = new Date()) {
  const st = standing(sub, billing, now);
  const left = st.until ? Date.parse(st.until) - now.getTime() : null;
  const cards = !!cardsFor(sub.email, settings);
  if (st.state === 'trial' && !(st.card && st.ending) && left <= NOTICE_DAYS * DAY) {
    if (!st.card && !cards) {
      const key = `note/${sub.id}/no-cards`;
      if (!(await get(s, key)) && await team(`Pro trial ending with no way to pay: ${sub.hotel}`, `The trial for ${sub.hotel} (${sub.email}) ends on ${dayOf(new Date(st.until))}, and live cards are off. Turn them on in /admin.`)) await s.setJSON(key, { at: now.toISOString() });
    }
    await notify(s, settings, sub, st.card ? 'trial-card' : 'trial-no-card', { date: st.until, about: dayOf(new Date(st.until)), cards, now });
  }
  if (st.state === 'over' && now.getTime() - Date.parse(sub.trialEndsAt) < 7 * DAY) await notify(s, settings, sub, 'over', { cards, now });
}

// ---------- the weekly check ----------

/** A hotel's checks, newest first. */
export async function checksFor(s, hotelKey, limit = HISTORY) {
  const keys = (await keysIn(s, `check/${hotelKey}/`)).sort().reverse().slice(0, limit);
  return (await Promise.all(keys.map((k) => get(s, k)))).filter(Boolean);
}
export const attemptFor = (s, hotelKey) => get(s, `attempt/${hotelKey}`);
export const heldFor = (s, hotelKey) => get(s, `held/${hotelKey}`);

/** This month's spend, from its keys: spend/2027-01/05-k3j9x2ab_22_420 is 22 searches and 42 cents. */
export async function spentIn(s, month) {
  return (await keysIn(s, `spend/${month}/`)).reduce((n, k) => {
    const [, searches, mills] = k.split('_').map(Number);
    return { checks: n.checks + 1, searches: n.searches + searches, usd: Math.round((n.usd + mills / 1000) * 1000) / 1000 };
  }, { checks: 0, searches: 0, usd: 0 });
}

/**
 * Reads the stays with an undercut once more, past the search provider's own copy, and keeps the ones that hold.
 * A rate can move between two readings, and a wrong alert costs more than a late one. When the second reading fails,
 * the first stands. Returns { check, searches }.
 */
async function recheck(target, scan, check, quote, now) {
  const nights = [...new Set(check.undercuts.map((r) => r.night))];
  if (!nights.length) return { check, searches: 0, plain: 0 };
  const { prices } = scan.live;
  const again = await Promise.all(prices.nights.map((n) => (nights.includes(n.checkIn)
    ? quote({ token: prices.hotel.token, hotel: prices.hotel.name, city: target.city, state: target.state, noCache: true }, { kind: n.kind, nights: n.nights, checkIn: n.checkIn, checkOut: n.checkOut }).catch(() => ({ ok: false }))
    : null)));
  const read = again.map((q) => !!(q?.ok && q.rates.length));
  const second = checkOf({ ...scan, live: { ...scan.live, prices: { ...prices, nights: prices.nights.map((n, i) => (read[i] ? again[i] : n)) } } }, now);
  return { check: { ...check, undercuts: second ? confirmed(check.undercuts, second.undercuts) : check.undercuts }, searches: again.reduce((n, q) => n + (q?.searches ?? 0), 0), plain: again.reduce((n, q) => n + (q?.by === 'serpapi' ? q.searches ?? 0 : 0), 0) };
}

/** Reads one hotel and keeps the check. Returns the check, or null when there was nothing to read. */
export async function checkHotel(s, target, { scan: scanWith = fullScan, quote = nightQuote, now = new Date() } = {}) {
  const since = new Date().toISOString();
  // Written down first: a scan that never comes back must not hold up every hotel after it, run after run.
  const had = await attemptFor(s, target.key);
  const failed = { at: now.toISOString(), ok: false, fails: (had?.fails ?? 0) + 1, since: had?.fails ? had.since : now.toISOString() };
  await s.setJSON(`attempt/${target.key}`, { ...failed, why: 'running' });
  const scan = await scanWith({ hotel: target.hotel, city: target.city, state: target.state, pid: target.pid ?? '' }, { pro: true }).catch(() => null);
  await finishScan(target, scan);
  const first = checkOf(scan, now);
  const { check, searches: more, plain = 0 } = first ? await recheck(target, scan, first, quote, now) : { check: null, searches: 0 };
  const searches = spentSince(scan, since) + more;
  const usd = searchesUsd(searches, plainIn(scan, since) + plain) + readsUsd(scan, since);
  await s.setJSON(`spend/${dayOf(now).slice(0, 7)}/${dayOf(now).slice(8)}-${randomId()}_${searches}_${Math.round(usd * 1000)}`, { hotel: target.key });
  if (check) await s.setJSON(`check/${target.key}/${dayOf(now)}`, check);
  const why = check ? '' : scan?.identity?.status === 'conflict' ? 'conflict' : scan?.refused || scan?.limited ? 'limited' : 'not-found';
  await s.setJSON(`attempt/${target.key}`, check ? { at: now.toISOString(), ok: true, why: '' } : { ...failed, why });
  return check;
}

/** Sends one subscriber what the newest check found, once. Returns true when an email went out. */
export async function alertFor(s, settings, { sub, billing }, checks, now = new Date()) {
  const [cur] = checks;
  // Only a check made since they joined, and only while it's news.
  if (!cur || cur.at < sub.createdAt || now.getTime() - Date.parse(cur.at) > 3 * DAY || !standing(sub, billing, now).access) return false;
  const day = cur.at.slice(0, 10);
  const key = `${settings.live ? 'sent' : 'test-sent'}/${sub.id}/${day}`;
  if (await get(s, key)) return false;
  const found = alertsIn(checks);
  let sent = false;
  if (found.any && !sub.alertsOff) {
    const parts = frame(sub, { live: settings.live, alert: true });
    sent = await deliver(settings, sub, alertEmail({ sub, check: cur, ...found, fixFor: (p) => passFix(cur, p), ...parts }), { stop: parts.foot.stop, once: `pro-alert-${sub.id}-${day}` });
    if (!sent) return false; // not marked, so the next run tries again
  }
  await s.setJSON(key, { at: now.toISOString(), sent, undercuts: found.undercuts.map((u) => u.channel), passes: found.passes.map((p) => p.name) });
  return sent;
}

/** After a second failed check in a row, says so to the subscriber and the team. Once for each run of failures. */
async function failing(s, settings, sub, tried, now) {
  if (!tried || tried.ok || tried.fails < 2) return;
  if (await notify(s, settings, sub, 'unread', { date: tried.since, about: tried.since.slice(0, 10), conflict: tried.why === 'conflict', now })) {
    await team(`Pro can’t read ${sub.hotel}`, `${tried.fails} checks in a row have failed for ${sub.hotel}, ${sub.city} (${sub.email}): ${tried.why}. If they pay, fix it or refund them.`);
  }
}

/**
 * The daily run: payment news Stripe couldn't deliver, the notices, the hotels due a check, then the alerts. Everything
 * it does is marked as it goes, so a run cut short carries on where it stopped. `only` is one subscription's id: the
 * first check, right after sign-up.
 */
export async function runPro({ store, only = '', deadlineMs = BATCH_MS, now = new Date(), scan, quote, searches = searchesLeft } = {}) {
  const started = Date.now();
  const s = store ?? (await openStore());
  if (!s) return { error: 'no store' };
  const settings = await getSettings(s);
  const out = { checked: 0, failed: 0, alerts: 0, capped: false, low: false, paused: false };
  let subs = (await listSubs(s)).filter((x) => !only || x.sub.id === only);

  if (!only) {
    subs = await Promise.all(subs.map(async (x) => {
      const same = x.billing && x.billing.live === (keyMode() === 'live');
      if (!keyMode()) return x;
      const over = !same || ['canceled', 'incomplete_expired'].includes(x.billing.status);
      const got = over ? null : await syncBilling(s, x.billing.subscription, now).catch(() => null);
      const next = got ? { ...x, billing: got.billing } : x;
      if (standing(next.sub, next.billing, now).card) return next;
      // No card that we know of: was one saved on a page whose news never reached us?
      const late = (await readCheckout(s, x.sub.id, next.billing, now).catch(() => null))?.got;
      if (!late) return next;
      await cardSaved(s, settings, late);
      return { ...x, billing: late.billing };
    }));
    for (const x of subs) await dueNotices(s, settings, x, now).catch((err) => console.error(`pro notice: ${String(err?.message ?? err).slice(0, 200)}`));
  }

  // One check a hotel, however many people watch it. The ones who pay come first, in case the month's money runs short.
  const watching = subs.map((x) => ({ ...x, at: standing(x.sub, x.billing, now) })).filter((x) => x.at.access).sort((a, b) => Number(b.at.state !== 'trial') - Number(a.at.state !== 'trial'));
  const hotels = new Map(watching.map((x) => [x.sub.key, x.sub]).reverse());
  const order = [...new Set(watching.map((x) => x.sub.key))];
  if (!only) await saveWatched(s, order.length, { left: beside()?.essential ? await searches(beside()) : null, now });
  const month = dayOf(now).slice(0, 7);
  const worst = worstSearchesUsd(MAX_SEARCHES_PER_CHECK) + unitCosts().photoReads + unitCosts().themeReads;
  for (const key of order) {
    const [checks, tried] = await Promise.all([checksFor(s, key), attemptFor(s, key)]);
    const due = !checks[0] || now.getTime() - Date.parse(checks[0].at) >= EVERY;
    const resting = tried && !tried.ok && now.getTime() - Date.parse(tried.at) < (tried.fails > MAX_QUICK ? EVERY : RETRY);
    if (due && !resting && (scan || hasKey())) {
      let held = true;
      if (Date.now() - started > deadlineMs) { out.paused = true; break; }
      if ((await spentIn(s, month)).usd + worst > settings.capUsd) out.capped = true;
      // When the plan can't be read, go ahead: the scan checks its own, smaller reserve before each search.
      // Beside Bright Data, SerpApi's small plan runs out first: a check's share of it, and three second looks.
      else if (((await searches()) ?? Infinity) < searchReserve() + MAX_SEARCHES_PER_CHECK
        || (beside()?.essential && ((await searches(beside())) ?? Infinity) < PRO_FLOOR)) out.low = true;
      else {
        held = false;
        const got = await checkHotel(s, hotels.get(key), { scan, quote, now });
        await flush();
        if (got) { out.checked += 1; checks.unshift(got); } else out.failed += 1;
      }
      if (held) await s.setJSON(`held/${key}`, { at: now.toISOString() });
    }
    const last = await attemptFor(s, key);
    for (const x of watching.filter((w) => w.sub.key === key)) {
      await failing(s, settings, x.sub, last, now).catch((err) => console.error(`pro notice: ${String(err?.message ?? err).slice(0, 200)}`));
      if (await alertFor(s, settings, x, checks, now).catch((err) => { console.error(`pro alert: ${String(err?.message ?? err).slice(0, 200)}`); return false; })) {
        out.alerts += 1;
        await new Promise((r) => { setTimeout(r, scan ? 0 : 600); }); // Resend allows about two sends a second
      }
    }
  }
  if (out.capped) {
    const key = `note/cap/${dayOf(now)}`;
    if (!(await get(s, key)) && await team('Pro checks stopped at the spend cap', `This month’s Pro checks reached the $${settings.capUsd} cap, so some hotels weren’t checked. Raise it in /admin.`)) await s.setJSON(key, { at: now.toISOString() });
  }
  if (out.low) {
    // Once a week: a plan can stay low until it resets.
    const key = 'note/low';
    const told = (await get(s, key))?.at;
    if (!(told && now.getTime() - Date.parse(told) < 7 * DAY) && await team('Pro checks stopped: searches are running low', `The search plan is down to the ${searchReserve()} searches kept for free report cards, so some Pro hotels weren’t checked. Upgrade the plan at ${provider().dashboard}, or wait for it to reset.`)) await s.setJSON(key, { at: now.toISOString() });
  }
  if (!only && !out.paused) await s.setJSON('run', { at: new Date().toISOString(), ...out });
  return out;
}
