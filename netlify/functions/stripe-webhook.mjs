// POST /api/stripe-webhook. Stripe tells us here when a subscription starts, changes, ends or fails to charge.
// The event is only a nudge: what we keep is read back from Stripe (syncBilling in netlify/lib/pro.mjs).
// Anything but a 200 makes Stripe send the event again later, so a failed read is never lost.

import { getSettings, notify, openStore, standing, syncBilling } from '../lib/pro.mjs';
import { eventFrom, keyMode } from '../lib/stripe.mjs';
import { flush } from '../lib/meter.mjs';

const EVENTS = new Set(['checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted', 'invoice.payment_failed']);

const idIn = (x) => (typeof x === 'string' ? x : x?.id ?? '');
/** The subscription an event is about. An invoice keeps it under its parent. */
const subscriptionIn = ({ type, data: { object: o } }) => (type.startsWith('customer.subscription.') ? o.id : idIn(o.parent?.subscription_details?.subscription ?? o.subscription));

export default async (req) => {
  if (req.method !== 'POST') return new Response('Use POST.', { status: 405 });
  const event = eventFrom(await req.text(), req.headers.get('stripe-signature'), process.env.STRIPE_WEBHOOK_SECRET);
  if (!event) return new Response('Bad signature.', { status: 400 });
  if (!EVENTS.has(event.type) || event.livemode !== (keyMode() === 'live')) return new Response('Ignored.');
  const subscription = subscriptionIn(event);
  if (!subscription) return new Response('Ignored.');
  try {
    const s = await openStore();
    const got = await syncBilling(s, subscription);
    if (got) {
      const settings = await getSettings(s);
      const at = standing(got.sub, got.billing);
      if (event.type === 'checkout.session.completed' && at.card) await notify(s, settings, got.sub, 'card-saved', { date: at.until, about: got.billing.subscription });
      if (event.type === 'invoice.payment_failed' && at.state === 'past-due') await notify(s, settings, got.sub, 'payment-failed', { about: event.data.object.id });
    }
    await flush();
    return new Response('OK');
  } catch (err) {
    console.error(`stripe webhook: ${String(err?.message ?? err).slice(0, 300)}`);
    return new Response('Try again.', { status: 500 });
  }
};

export const config = { path: '/api/stripe-webhook' };
