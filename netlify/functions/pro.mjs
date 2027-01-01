// /api/pro: sign-up and the subscriber's own page for HotelGrader Pro (see docs/pro.md).
//
// GET says whether sign-ups are open. POST { action, ... } does the rest. Sign-in is a 6-digit code emailed to the
// subscriber, signed apart from the report card's codes and the admin's. Every action after it needs the session that
// sign-in returns, and works on that person's own hotels only: the hotel's key comes from the page, the person never does.

import { randomInt } from 'node:crypto';
import { CODE_TTL_MS, EMAIL_RE, clean, json, matches, sendMail, sign, unlinked } from '../lib/verify.mjs';
import { codeEmail } from '../lib/email.mjs';
import { allow, callerOf } from '../lib/limits.mjs';
import { flush, later } from '../lib/meter.mjs';
import { isProduction } from '../lib/blobs.mjs';
import { trigger } from '../lib/monthly.mjs';
import { alertsIn, FIX_STATES, fixList } from '../lib/pro-alerts.mjs';
import {
  attemptFor, cancelBilling, cardSaved, cardsFor, checksFor, endTrial, getBilling, getSettings, getSub, heldFor, isAdmin, listSubs, markFix, marksOf, roomFor,
  MAX_HOTELS, notify, openStore, readCheckout, resumeBilling, standing, startTrial, stopAlerts, subId, syncBilling, TRIAL_DAYS, watchedHotels,
} from '../lib/pro.mjs';
import { saveWatched } from '../lib/pro-room.mjs';
import { scanKey } from '../lib/keys.mjs';
import { portalConfig, PRICE_USD, priceId, stripe } from '../lib/stripe.mjs';

const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const LINK = /https?:|www\.|\/\//i;
const FULL = 'Pro has all the hotels it can take right now. Leave your email at hotelgrader.com/pro and we’ll write when there’s room.';
const sessionFor = (secret, email, exp) => `${exp}.${Buffer.from(email).toString('base64url')}.${sign(secret, 'pro-session', email, exp)}`;
function readSession(secret, s) {
  const [exp, who, sig] = String(s || '').split('.');
  const email = who ? Buffer.from(who, 'base64url').toString() : '';
  if (!email || !(Date.now() < Number(exp))) return '';
  return matches(sig ?? '', sign(secret, 'pro-session', email, Number(exp))) ? email : '';
}

/** One hotel as the page shows it. Nothing of Stripe's ids goes out. */
async function view(s, settings, { sub, billing }) {
  const [checks, marks, tried, held] = await Promise.all([checksFor(s, sub.key), marksOf(s, sub.id), attemptFor(s, sub.key), heldFor(s, sub.key)]);
  const [cur] = checks;
  const at = standing(sub, billing);
  const found = cur ? alertsIn(checks) : { undercuts: [], passes: [] };
  const problem = tried && !tried.ok && tried.why !== 'running' && !(cur && cur.at > tried.at) ? tried.why : '';
  // Held back rather than failed: the month's money or searches ran short, so nothing was tried.
  const waiting = !!held && !(cur && cur.at >= held.at) && !(tried && tried.at >= held.at);
  const late = waiting || Date.now() - Date.parse(cur?.at ?? sub.createdAt) > (cur ? 8 * 864e5 : 30 * 6e4);
  return {
    key: sub.key, hotel: sub.hotel, city: sub.city, state: sub.state, alerts: !sub.alertsOff, standing: at,
    cards: cardsFor(sub.email, settings), hasBilling: !!billing,
    latest: cur ? { at: cur.at, currency: cur.currency, letter: cur.letter, score: cur.graded ? cur.score : null, rank: cur.rank, compared: cur.compared, ...found } : null,
    history: checks.map((c) => ({ at: c.at, version: c.version, letter: c.letter, score: c.graded ? c.score : null, undercuts: [...new Set(c.undercuts.map((u) => u.channel))] })),
    fixes: fixList(checks, marks),
    problem: problem || (late && at.access ? 'queued' : ''),
  };
}

const handle = async (req, context) => {
  const secret = process.env.VERIFY_SECRET;
  const s = secret ? await openStore() : null;
  if (!s) return json(503, { error: 'Pro isn’t set up yet.' });
  const settings = await getSettings(s);
  if (req.method === 'GET') {
    const full = settings.open && !(await roomFor(s, settings));
    return json(200, { open: settings.open && !full, full, price: PRICE_USD, trialDays: TRIAL_DAYS });
  }
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  let body;
  try { body = await req.json(); } catch { return json(400, { error: 'Bad request.' }); }
  const action = clean(body.action);

  // ----- sign-in -----
  if (action === 'send-code') {
    const email = clean(body.email).toLowerCase().slice(0, 200);
    const name = clean(body.name).slice(0, 60);
    if (!EMAIL_RE.test(email)) return json(400, { error: 'That doesn’t look like an email address.' });
    if (LINK.test(name)) return json(400, { error: 'Enter your name.' });
    // The same allowance as the report card's codes: one inbox, one allowance.
    const within = (await allow('send-code-from', callerOf(req, context), [{ max: 5, minutes: 1 }, { max: 60 }]))
      && (await allow('send-code-to', email, [{ max: 4, minutes: 10 }, { max: 12 }]));
    if (!within) return json(429, { error: 'That’s a lot of codes in a short time. Wait ten minutes, then try again.' });
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const exp = Date.now() + CODE_TTL_MS;
    const mail = codeEmail({ theme: clean(body.theme), name: unlinked(name), code, opens: 'your HotelGrader Pro page' });
    if (!(await sendMail({ to: email, ...mail }).catch(() => false))) return json(502, { error: 'We couldn’t send the code. Try again in a minute.' });
    return json(200, { token: `${exp}.${sign(secret, 'pro-code', email, code, exp)}` });
  }
  if (action === 'verify') {
    const email = clean(body.email).toLowerCase().slice(0, 200);
    const code = clean(body.code).replace(/\D/g, '');
    const [exp, sig] = clean(body.token).split('.');
    if (!EMAIL_RE.test(email) || code.length !== 6 || !sig) return json(400, { error: 'Enter the 6-digit code from the email.' });
    if (!(Date.now() < Number(exp))) return json(410, { error: 'That code has expired. Send a new one.' });
    // Counted before it's judged, and refused when it can't be counted: this code opens billing.
    if (!(await allow('pro-code-tries', sig, [{ max: 5, minutes: 60 }], { ifDown: false }))) return json(401, { error: 'That code can’t be used any more. Send a new one.' });
    if (!matches(sig, sign(secret, 'pro-code', email, code, Number(exp)))) return json(401, { error: 'That code isn’t right. Check the email and try again.' });
    return json(200, { session: sessionFor(secret, email, Date.now() + SESSION_MS) });
  }

  const email = readSession(secret, req.headers.get('x-pro-session'));
  if (!email) return json(401, { error: 'Sign in again.' });
  const origin = isProduction() ? (process.env.URL || 'https://hotelgrader.com').replace(/\/$/, '') : new URL(req.url).origin;
  const all = async () => json(200, { email, price: PRICE_USD, open: isAdmin(email) || (settings.open && await roomFor(s, settings)), hotels: await Promise.all((await listSubs(s, email)).map((x) => view(s, settings, x))) });

  if (action === 'me') return all();
  if (action === 'start') {
    if (!settings.open && !isAdmin(email)) return json(403, { error: 'Pro isn’t open for sign-ups yet.' });
    const target = { hotel: clean(body.hotel).slice(0, 120), city: clean(body.city).slice(0, 80), state: clean(body.state).slice(0, 80) };
    // The Google place they picked, so the checks read that exact hotel.
    const pid = /^[A-Za-z0-9_-]{10,300}$/.test(String(body.pid ?? '')) ? String(body.pid) : '';
    const name = clean(body.name).slice(0, 60);
    if (!target.hotel || !target.city) return json(400, { error: 'Pick your hotel from the list first.' });
    if (!name || [name, ...Object.values(target)].some((x) => LINK.test(x))) return json(400, { error: 'Enter your name.' });
    if ((await listSubs(s, email)).length >= MAX_HOTELS) return json(409, { error: `That’s ${MAX_HOTELS} hotels, the most one account can hold. Write to hello@hotelgrader.com for more.` });
    // The search plan only holds so many hotels. The team can go over it.
    const key = scanKey(target);
    if (!isAdmin(email) && !(await getSub(s, subId(email, key))) && !(await roomFor(s, settings, key))) return json(409, { error: FULL });
    // Every trial costs searches, so a day only has room for so many.
    if (!(await allow('pro-start', email, [{ max: 5 }], { ifDown: false })) || !(await allow('pro-start-all', 'site', [{ max: 40 }], { ifDown: false }))) return json(429, { error: 'We can’t start another trial today. Try again tomorrow.' });
    const { sub, fresh } = await startTrial(s, { email, name, ...target, pid });
    if (fresh) {
      await saveWatched(s, (await watchedHotels(s)).size);
      await trigger('pro-run-background', { only: sub.id }, new URL(req.url).origin);
      later(context, async () => {
        await notify(s, settings, sub, 'welcome', { date: sub.trialEndsAt });
        if (process.env.LEADS_TO) await sendMail({ to: process.env.LEADS_TO, subject: `New Pro trial: ${unlinked(sub.hotel)}`, text: `${name} (${email}) started a Pro trial for ${target.hotel}, ${target.city}. It ends ${sub.trialEndsAt.slice(0, 10)}.`, html: '' });
        await flush();
      });
    }
    return all();
  }

  // ----- one hotel -----
  if (action === 'card-saved') {
    // Back from Stripe's page. The webhook says the same thing, but may be a moment behind.
    const got = await stripe('GET', `checkout/sessions/${encodeURIComponent(clean(body.session).slice(0, 200))}`).catch(() => null);
    const mine = got?.client_reference_id && (await listSubs(s, email)).some((x) => x.sub.id === got.client_reference_id);
    if (mine && got.status === 'complete' && got.subscription) {
      const now = await syncBilling(s, got.subscription);
      if (now) await cardSaved(s, settings, now, new URL(req.url).origin);
    }
    return all();
  }
  const key = clean(body.key);
  const id = subId(email, key);
  const sub = /^[a-z0-9_-]+$/.test(key) ? await getSub(s, id) : null;
  if (!sub) return json(404, { error: 'We couldn’t find that hotel on your account.' });
  const billing = await getBilling(s, id);
  const at = standing(sub, billing);

  if (action === 'fix') {
    const known = fixList(await checksFor(s, key), await marksOf(s, id)).find((f) => f.id === body.fix);
    if (!known || !FIX_STATES.includes(body.state)) return json(400, { error: 'That fix isn’t on your list any more.' });
    await markFix(s, id, known, body.state);
    return all();
  }
  if (action === 'alerts') { await stopAlerts(s, id, body.on !== true); return all(); }

  if (action === 'cancel') {
    if (!at.access && !at.card) return json(409, { error: 'There’s nothing to cancel: Pro has already stopped for this hotel.' });
    await (at.card ? cancelBilling(s, id, billing) : endTrial(s, id, true));
    return all();
  }
  // Someone coming back needs room too. Checked before a card is asked for, so nobody pays for checks we can't run.
  if (['resume', 'checkout'].includes(action) && !at.access && !at.card && !isAdmin(email) && !(await roomFor(s, settings, key))) return json(409, { error: FULL });
  if (action === 'resume') {
    if (at.card && at.ending) await resumeBilling(s, billing);
    else if (at.resumable) await endTrial(s, id, false);
    return all();
  }

  if (action === 'checkout' || action === 'portal') {
    const mode = cardsFor(email, settings);
    if (!mode) return json(409, { error: at.access ? 'We aren’t taking cards yet. Your trial carries on, and we’ll email you before it ends.' : 'We aren’t taking cards yet. Write to hello@hotelgrader.com and we’ll tell you when we are.' });
    const usable = billing && billing.live === (mode === 'live');
    if (action === 'portal') {
      if (!usable) return json(409, { error: 'There’s no card on file yet.' });
      const saved = `portal/${mode}`;
      const config = (await s.get(saved, { type: 'json' }))?.id ?? (await portalConfig()).id;
      await s.setJSON(saved, { id: config });
      const page = await stripe('POST', 'billing_portal/sessions', { customer: billing.customer, configuration: config, return_url: `${origin}/pro/account/` });
      return json(200, { url: page.url });
    }
    if (at.card) return json(409, { error: 'This hotel already has a card on file.' });
    // An older card page left open in another tab is closed first, so it can't buy a second subscription.
    const old = await readCheckout(s, id, billing);
    if (old?.got && standing(old.got.sub, old.got.billing).card) return all();
    if (old?.page.status === 'open') await stripe('POST', `checkout/sessions/${old.page.id}/expire`);
    // The rest of the free trial stays free. Stripe wants at least 48 hours, so the last two days round up.
    const left = Date.parse(sub.trialEndsAt) - Date.now();
    const trialEnd = left > 0 ? Math.floor(Math.max(Date.parse(sub.trialEndsAt), Date.now() + 49 * 36e5) / 1000) : null;
    const until = trialEnd ? new Date(trialEnd * 1000).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '';
    const page = await stripe('POST', 'checkout/sessions', {
      mode: 'subscription', client_reference_id: id,
      line_items: [{ price: await priceId(), quantity: 1 }],
      ...(usable ? { customer: billing.customer } : { customer_email: email }),
      subscription_data: { metadata: { pro: id }, description: `HotelGrader Pro for ${sub.hotel}`.slice(0, 500), ...(trialEnd ? { trial_end: trialEnd } : {}) },
      custom_text: { submit: { message: `${until ? `Free until ${until}, then ` : ''}$${PRICE_USD} a month in US dollars until you cancel. Cancel online at any time from your Pro page.` } },
      success_url: `${origin}/pro/account/?card={CHECKOUT_SESSION_ID}`, cancel_url: `${origin}/pro/account/`,
    });
    await s.setJSON(`checkout/${id}`, { id: page.id });
    return json(200, { url: page.url });
  }
  return json(400, { error: 'Unknown action.' });
};

export default async (req, context) => {
  try {
    const res = await handle(req, context);
    later(context, flush);
    return res;
  } catch (err) {
    console.error(`pro: ${String(err?.message ?? err).slice(0, 300)}`);
    return json(502, { error: 'Something went wrong on our side. Nothing was changed that you can’t see here. Try again.' });
  }
};

export const config = { path: '/api/pro' };
