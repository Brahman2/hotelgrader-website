// Stripe, over its REST API: the few calls HotelGrader Pro makes (see docs/pro.md). Card details never touch this site:
// Stripe's own pages take them.
//
// The price is found, or made the first time, by its lookup key, so nothing has to be set up in the Stripe dashboard
// and the amount charged can't drift from the one on the page.

import { createHmac } from 'node:crypto';
import { matches } from './verify.mjs';

export const PRICE_USD = 199;
const API = 'https://api.stripe.com/v1';
const VERSION = '2026-12-16.endive';
const LOOKUP = `hotelgrader_pro_monthly_${PRICE_USD}`;

/** 'live', 'test', or '' when there is no key. */
export function keyMode(key = process.env.STRIPE_SECRET_KEY) {
  if (/^(sk|rk)_live_/.test(key ?? '')) return 'live';
  return /^(sk|rk)_test_/.test(key ?? '') ? 'test' : '';
}

/** { a: { b: [1] } } as a[b][0]=1, the way Stripe reads a form. */
export function formOf(params, prefix = '') {
  return Object.entries(params).flatMap(([k, v]) => {
    const name = prefix ? `${prefix}[${k}]` : k;
    if (v == null) return [];
    return typeof v === 'object' ? formOf(v, name) : [[name, String(v)]];
  });
}

/** One call. Throws with Stripe's own message when it is refused. `once` makes a repeat of the same call harmless. */
export async function stripe(method, path, params = {}, { once = '' } = {}) {
  const form = new URLSearchParams(formOf(params)).toString();
  const get = method === 'GET';
  const res = await fetch(`${API}/${path}${get && form ? `?${form}` : ''}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Stripe-Version': VERSION,
      ...(get ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' }), ...(once ? { 'Idempotency-Key': once } : {}),
    },
    ...(get ? {} : { body: form }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`stripe ${path.split('/')[0]}: ${data.error?.message ?? res.status}`), { status: res.status, code: data.error?.code });
  return data;
}

const rightPrice = (p) => p.unit_amount === PRICE_USD * 100 && p.currency === 'usd' && p.recurring?.interval === 'month' && p.recurring?.interval_count === 1;

/** The id of the monthly price. Refuses a price under our key that isn't the one on the page. */
export async function priceId() {
  const find = async () => (await stripe('GET', 'prices', { lookup_keys: [LOOKUP], active: true })).data[0];
  const made = () => stripe('POST', 'prices', {
    unit_amount: PRICE_USD * 100, currency: 'usd', recurring: { interval: 'month' }, lookup_key: LOOKUP,
    product_data: { name: 'HotelGrader Pro' },
  }, { once: LOOKUP });
  // Two first customers at once: the slower one finds the price the other made.
  const p = (await find()) ?? (await made().catch(async (err) => { const q = await find(); if (q) return q; throw err; }));
  if (!rightPrice(p)) throw new Error(`stripe price ${p.id} is not $${PRICE_USD} a month`);
  return p.id;
}

/** The hosted page's settings: update the card, see invoices, cancel. Made once for each mode; the caller keeps the id. */
export const portalConfig = () => stripe('POST', 'billing_portal/configurations', {
  features: { payment_method_update: { enabled: true }, invoice_history: { enabled: true }, subscription_cancel: { enabled: true, mode: 'at_period_end' } },
});

/** What we keep of a subscription. The period's end sits on its item. */
export function billingOf(sub, now = new Date()) {
  const item = sub.items?.data?.[0];
  const end = item?.current_period_end ?? null;
  const iso = (s) => (s ? new Date(s * 1000).toISOString() : null);
  return {
    subscription: sub.id, customer: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id ?? '', status: sub.status, live: sub.livemode === true,
    // Stripe can hold a planned cancellation either way.
    ending: sub.cancel_at_period_end === true || !!sub.cancel_at, endsAt: iso(sub.cancel_at ?? end), periodStart: iso(item?.current_period_start), periodEnd: iso(end), syncedAt: now.toISOString(),
  };
}

/** The event in a webhook call, or null when it wasn't signed by Stripe in the last five minutes. */
export function eventFrom(raw, header, secret, now = Date.now()) {
  const parts = String(header ?? '').split(',').map((p) => p.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  if (!secret || !t || !(Math.abs(now / 1000 - Number(t)) <= 300)) return null;
  const want = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  if (!parts.some(([k, v]) => k === 'v1' && matches(v ?? '', want))) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
