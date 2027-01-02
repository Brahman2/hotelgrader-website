// The HotelGrader Pro part of /admin (see docs/pro.md). Every action here is behind the admin's session.

import { json } from './verify.mjs';
import { trigger } from './monthly.mjs';
import { alertEmail, noticeEmail, NOTICES, PRO_TEMPLATE_VERSION } from './pro-email.mjs';
import { passFix } from './pro-alerts.mjs';
import { deliver, frame, getSettings, listSubs, MAX_SEARCHES_PER_CHECK, openStore, readiness, saveSettings, searchReserve, spentIn, standing, watchedHotels } from './pro.mjs';
import { CREDITS_PER_CHECK } from './pro-room.mjs';
import { beside, searchesLeft } from '../../scanner/serpapi.mjs';
import { keyMode } from './stripe.mjs';

/** Every Pro email, filled in for a made-up hotel, exactly as the code would send it. */
export function samples(now = new Date()) {
  const day = (n) => new Date(now.getTime() + n * 864e5).toISOString();
  const night = day(20).slice(0, 10);
  const sub = { id: 'sample/sample', email: 'a subscriber', name: 'there', hotel: 'Example Hotel' };
  const row = (channel, rate, diff) => ({ channel, night, nights: 1, per: 'night', rate, direct: 210, diff, room: '', beforeTax: false });
  const undercuts = [{ channel: 'Booking.com', rows: [row('Booking.com', 189, -0.1)], worst: row('Booking.com', 189, -0.1), weeks: 2 }];
  const passes = [
    { name: 'Example Inn', on: 'rating', was: 4.3, now: 4.5, ownWas: 4.4, ownNow: 4.4 },
    { name: 'Example Suites', on: 'reviews', was: 980, now: 1024, ownWas: 1001, ownNow: 1006 },
  ];
  const check = { at: now.toISOString(), fixes: [] };
  const parts = frame(sub, { live: false, alert: true });
  return [
    { kind: 'alert', stop: parts.foot.stop, mail: alertEmail({ sub, check, undercuts, passes, fixFor: (p) => passFix(check, p), ...parts }) },
    ...Object.keys(NOTICES).map((kind) => ({ kind, stop: '', mail: noticeEmail(kind, { sub, date: day(kind === 'welcome' ? 90 : 14), ...frame(sub, { live: false }) }) })),
  ];
}

/** Answers a `pro-` action, or null when it isn't one we know. */
export async function proAdmin(action, body, who, origin) {
  const s = await openStore();
  if (!s) return json(503, { error: 'The Pro store isn’t available.' });
  const settings = await getSettings(s);
  const month = new Date().toISOString().slice(0, 7);

  if (action === 'pro-status') {
    const subs = (await listSubs(s)).map(({ sub, billing }) => ({ sub, at: standing(sub, billing), test: !!billing && !billing.live }));
    const left = await searchesLeft();
    const count = (f) => subs.filter(f).length;
    return json(200, {
      settings, readiness: readiness(settings), templateVersion: PRO_TEMPLATE_VERSION, stripe: keyMode(), webhook: !!process.env.STRIPE_WEBHOOK_SECRET, lastRun: await s.get('run', { type: 'json' }), spend: await spentIn(s, month),
      searches: left == null ? null : { left, reserve: searchReserve(), checks: Math.max(0, Math.floor((left - searchReserve()) / (beside()?.essential ? CREDITS_PER_CHECK : MAX_SEARCHES_PER_CHECK))) },
      watched: (await watchedHotels(s)).size,
      counts: { trial: count((x) => x.at.state === 'trial'), withCard: count((x) => x.at.card && !x.test), paid: count((x) => x.at.state === 'paid' && !x.test), pastDue: count((x) => x.at.state === 'past-due'), stopped: count((x) => !x.at.access) },
      subs: subs.sort((a, b) => (a.sub.createdAt < b.sub.createdAt ? 1 : -1)).slice(0, 100).map(({ sub, at, test }) => ({ id: sub.id, email: sub.email, hotel: sub.hotel, city: sub.city, state: at.state, card: at.card, test, until: at.until })),
    });
  }
  if (action === 'pro-cap') {
    const capUsd = Number(body.capUsd);
    if (!Number.isFinite(capUsd) || capUsd < 0 || capUsd > 5000) return json(400, { error: 'Set a cap between $0 and $5,000.' });
    return json(200, { settings: await saveSettings(s, { capUsd: Math.round(capUsd * 100) / 100 }) });
  }
  if (action === 'pro-max') {
    const { maxHotels } = body;
    if (!Number.isInteger(maxHotels) || maxHotels < 0 || maxHotels > 1000) return json(400, { error: 'Set a whole number of hotels, from 0 to 1,000.' });
    return json(200, { settings: await saveSettings(s, { maxHotels }) });
  }
  if (action === 'pro-preview') return json(200, { emails: samples().map(({ kind, mail }) => ({ kind, subject: mail.subject, html: mail.html })) });
  if (action === 'pro-sample') {
    if (!process.env.MONTHLY_TEST_TO) return json(409, { error: 'Set MONTHLY_TEST_TO in Netlify first.' });
    for (const { mail, stop } of samples()) {
      if (!(await deliver({ ...settings, live: false }, { email: '' }, mail, { stop }))) return json(502, { error: 'Resend didn’t accept every sample. Try again.' });
      await new Promise((r) => { setTimeout(r, 600); });
    }
    await saveSettings(s, { sampleSentVersion: PRO_TEMPLATE_VERSION });
    return json(200, { ok: true });
  }
  if (action === 'pro-approve') {
    if (settings.sampleSentVersion !== PRO_TEMPLATE_VERSION) return json(409, { error: 'Send yourself the current emails first.' });
    return json(200, { settings: await saveSettings(s, { approvedVersion: PRO_TEMPLATE_VERSION, approvedAt: new Date().toISOString(), approvedBy: who }) });
  }
  if (action === 'pro-live') {
    const ready = readiness(settings);
    if (body.on === true && !ready.ready) return json(409, { error: `Not ready: ${ready.missing.join('; ')}.` });
    // Closing stops new trials. `live` stays on, so the people already on Pro keep their alerts and charge notices.
    return json(200, { settings: await saveSettings(s, body.on === true ? { live: true, open: true } : { open: false }) });
  }
  if (action === 'pro-billing') {
    // Without the webhook, a card saved in a tab that was then closed would never reach us.
    if (body.on === true && (keyMode() !== 'live' || !process.env.STRIPE_WEBHOOK_SECRET)) return json(409, { error: 'Set a live STRIPE_SECRET_KEY and its STRIPE_WEBHOOK_SECRET in Netlify first.' });
    if (body.on === true && !settings.live) return json(409, { error: 'Open sign-ups first, so the card emails reach the people paying.' });
    return json(200, { settings: await saveSettings(s, { billingLive: body.on === true }) });
  }
  if (action === 'pro-run') {
    await trigger('pro-run-background', {}, origin);
    return json(202, { ok: true });
  }
  return null;
}
