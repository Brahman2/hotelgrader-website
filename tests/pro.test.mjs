// HotelGrader Pro: what is worth an alert, who gets one, and what Stripe is asked. The stores are in memory (or a
// local Blobs server for the endpoints), the hotel is made up, and nothing here searches, sends mail or calls Stripe.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BlobsServer } from '@netlify/blobs/server';
import { alertsIn, checkOf, confirmed, fixList, passesBetween, undercutsIn } from '../netlify/lib/pro-alerts.mjs';
import { billingOf, eventFrom, formOf, keyMode } from '../netlify/lib/stripe.mjs';
import { NOTICES, noticeEmail, PRO_TEMPLATE_VERSION } from '../netlify/lib/pro-email.mjs';
import { proAdmin, samples } from '../netlify/lib/pro-admin.mjs';
import {
  cancelBilling, cardsFor, DEFAULTS, dueNotices, erasePro, frame, getBilling, getSettings, getSub, openStore, readiness, runPro, saveSettings,
  endTrial, markFix, marksOf, readCheckout, resumeBilling, spentIn, standing, startTrial, stopAlerts, subId, syncBilling, watchedHotels,
} from '../netlify/lib/pro.mjs';
import { creditsKeptFor, CREDIT_FLOOR, CREDITS_PER_CHECK, keptFor, saveWatched } from '../netlify/lib/pro-room.mjs';
import { nightQuote } from '../scanner/prices.mjs';
import pro from '../netlify/functions/pro.mjs';
import webhook from '../netlify/functions/stripe-webhook.mjs';
import unsubscribe from '../netlify/functions/unsubscribe.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/halekulani-2026-12.json', import.meta.url), 'utf8').replace(/halekulani\.com/gi, 'example-house.example').replace(/halek[uū]lani/gi, 'Example House'));
const copy = (x) => JSON.parse(JSON.stringify(x));
const DAY = 864e5;
const NOW = new Date('2026-12-28T14:00:00Z');
const plus = (days, from = NOW) => new Date(from.getTime() + days * DAY);
const HOTEL = { hotel: 'Example House', city: 'Honolulu', state: 'HI' };

function memory() {
  const map = new Map();
  return {
    keys: (p = '') => [...map.keys()].filter((k) => k.startsWith(p)).sort(),
    get: async (key) => (map.has(key) ? JSON.parse(map.get(key)) : null),
    setJSON: async (key, v) => { map.set(key, JSON.stringify(v)); },
    delete: async (key) => { map.delete(key); },
    list: async ({ prefix = '' } = {}) => ({ blobs: [...map.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
  };
}

/** A scan where Booking.com sells the first stay at `booking` before taxes (the hotel's own site asks $885). */
function scanOf({ booking = null, own = {}, rivals = {} } = {}) {
  const f = copy(fixture);
  if (booking) for (const r of f.live.prices.nights[0].rates) if (r.source === 'Booking.com') { r.beforeTax = booking; r.rooms = []; }
  Object.assign(f.live.prices.hotel, own);
  for (const h of [...f.live.prices.area.hotels, ...(f.live.rivals?.hotels ?? [])]) if (rivals[h.token]) Object.assign(h, rivals[h.token]);
  return f;
}
const quoteOf = (scan) => async (_who, stay) => ({ ...scan.live.prices.nights.find((n) => n.checkIn === stay.checkIn), searches: 1 });

// ---------- the outside world ----------

let mail = [];
let mailUp = true;
let stripeCalls = [];
let stripeAnswers = {};
const realFetch = globalThis.fetch;
const ENV = {
  VERIFY_SECRET: 'test-secret', RESEND_API_KEY: 'none', MONTHLY_TEST_TO: 'tester@example.com', ADMIN_EMAILS: 'boss@example.com', LEADS_TO: 'team@example.com',
  MAIL_POSTAL_ADDRESS: '1 Example St, Exampletown', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', CONTEXT: 'production', URL: 'https://site.example', COST_PER_SEARCH: '0.015',
};
let server;
let dir;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'pro-'));
  server = new BlobsServer({ directory: dir, token: 't' });
  const { port } = await server.start();
  const at = `http://localhost:${port}`;
  globalThis.netlifyBlobsContext = Buffer.from(JSON.stringify({ edgeURL: at, uncachedEdgeURL: at, token: 't', siteID: 's' })).toString('base64');
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith(at)) return realFetch(url, init);
    if (u.startsWith('https://api.resend.com/')) { if (mailUp) mail.push({ ...JSON.parse(init.body), once: init.headers['Idempotency-Key'] }); return new Response('{}', { status: mailUp ? 200 : 500 }); }
    if (u.startsWith('https://api.stripe.com/v1/')) {
      const [path] = u.slice(26).split('?');
      stripeCalls.push({ call: `${init.method} ${path}`, form: Object.fromEntries(new URLSearchParams(init.body ?? '')) });
      const got = stripeAnswers[`${init.method} ${path}`];
      return new Response(JSON.stringify(got ?? { error: { message: 'no such thing' } }), { status: got ? 200 : 404 });
    }
    if (u.includes('/.netlify/functions/')) { mail.push({ triggered: u }); return new Response('', { status: 202 }); }
    throw new Error(`unexpected call to ${u}`);
  };
});
after(async () => { globalThis.fetch = realFetch; delete globalThis.netlifyBlobsContext; await server.stop(); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => { Object.assign(process.env, ENV); mail = []; mailUp = true; stripeCalls = []; stripeAnswers = {}; });
const sentTo = (to) => mail.filter((m) => m.to?.[0] === to);

const stripeSub = (id, over = {}) => ({ id: 'sub_1', customer: 'cus_1', status: 'trialing', livemode: false, cancel_at_period_end: false, cancel_at: null, metadata: { pro: id }, items: { data: [{ current_period_end: plus(90).getTime() / 1000 }] }, ...over });

// ---------- what is worth an alert ----------

test('an undercut is what the report calls one, and nothing else', () => {
  assert.deepEqual(checkOf(scanOf(), NOW).undercuts, []);
  const [u] = undercutsIn([checkOf(scanOf({ booking: 760 }), NOW)]);
  assert.equal(u.channel, 'Booking.com');
  assert.deepEqual([u.worst.rate, u.worst.direct, u.weeks], [760, 885, 1]);
  assert.equal(checkOf(null), null);
  assert.equal(checkOf({ ...scanOf(), live: { prices: { ok: false } } }), null);
});

test('checks in a row are counted, and only while they are in a row', () => {
  const low = checkOf(scanOf({ booking: 760 }), NOW);
  const fine = checkOf(scanOf(), NOW);
  assert.equal(undercutsIn([low, low, low, fine, low])[0].weeks, 3);
  assert.deepEqual(undercutsIn([fine, low]), []);
});

test('only a stay both readings agree on is kept, at the newer price', () => {
  const a = { channel: 'Expedia', night: '2027-01-05', rate: 90 };
  assert.deepEqual(confirmed([a, { ...a, night: '2027-01-23' }], [{ ...a, rate: 92 }]), [{ ...a, rate: 92 }]);
});

test('a pass needs an earlier reading that was level or behind', () => {
  const own = (rating, reviews) => ({ token: 'me', name: 'Me', rating, reviews });
  const at = (o, r, area = []) => ({ at: NOW.toISOString(), own: o, rivals: r, area });
  const r = (token, rating, reviews) => ({ token, name: token, rating, reviews });
  assert.deepEqual(passesBetween(at(own(4.4, 100), [r('a', 4.4, 50)]), at(own(4.4, 100), [r('a', 4.5, 50)])).map((p) => [p.name, p.on]), [['a', 'rating']]);
  assert.deepEqual(passesBetween(at(own(4.4, 100), [r('a', 4.0, 99)]), at(own(4.4, 101), [r('a', 4.0, 120)])).map((p) => p.on), ['reviews']);
  assert.deepEqual(passesBetween(at(own(4.4, 100), [r('a', 4.6, 50)]), at(own(4.4, 100), [r('a', 4.7, 50)])), []); // was ahead already
  assert.deepEqual(passesBetween(at(own(4.4, 100), []), at(own(4.4, 100), [r('new', 4.7, 500)])), []); // never read before
  assert.equal(passesBetween(at(own(4.4, 100), [], [r('b', 4.2, 9)]), at(own(4.4, 100), [r('b', 4.5, 9)])).length, 1); // was in the area list
  assert.deepEqual(passesBetween(at(own(4.4, 100), [r('a', 4.4, 50)]), at({ ...own(4.4, 100), token: 'other' }, [r('a', 4.5, 50)])), []); // another listing
  assert.deepEqual(passesBetween(at(own(null, null), [r('a', 4.4, 50)]), at(own(4.4, 100), [r('a', 4.5, 500)])), []);
  assert.deepEqual(passesBetween({ ...at(own(4.4, 100), [r('a', 4.4, 50)]), at: plus(-60).toISOString() }, at(own(4.4, 100), [r('a', 4.5, 50)])), []); // months ago
  assert.deepEqual(passesBetween(undefined, at(own(4.4, 1), [])), []);
});

test('the fix list holds what they say against what the checks see', () => {
  const f = (id, check = `c.${id}`) => ({ id, title: id, check });
  const check = (at, fixes, checks = {}) => ({ at, fixes, checks });
  const seen = (checks, marks) => Object.fromEntries(fixList(checks, marks).map((x) => [x.id, x.seen]));
  const old = check('2026-12-20', [f('a'), f('b'), f('c'), f('d')]);
  const now = check('2026-12-27', [f('a')], { 'c.b': 'pass', 'c.c': 'unknown', 'c.d': 'warn' });
  const done = (at) => ({ a: { state: 'done', at, title: 'a', check: 'c.a' } });
  assert.deepEqual(seen([now, old], {}), { a: 'open', b: 'confirmed', c: 'unread', d: 'dropped' });
  assert.equal(seen([now, old], done('2026-12-21')).a, 'still');
  assert.equal(seen([now, old], done('2026-12-28')).a, 'waiting');
  assert.deepEqual(fixList([], {}), []);
});

// ---------- where a subscription stands ----------

test('access follows the trial, then Stripe', () => {
  const sub = { trialEndsAt: plus(10).toISOString(), cancelledAt: null };
  const b = (status, over = {}) => ({ status, ending: false, periodStart: NOW.toISOString(), periodEnd: plus(30).toISOString(), endsAt: plus(30).toISOString(), ...over });
  const at = (s, billing, now = NOW) => { const x = standing(s, billing, now); return [x.access, x.card, x.state]; };
  assert.deepEqual(at(sub, null), [true, false, 'trial']);
  assert.deepEqual(at(sub, null, plus(10)), [false, false, 'over']);
  assert.deepEqual(at({ ...sub, cancelledAt: 'x' }, null), [false, false, 'cancelled']);
  assert.ok(standing({ ...sub, cancelledAt: 'x' }, null, NOW).resumable);
  assert.deepEqual(at(sub, b('trialing')), [true, true, 'trial']);
  assert.deepEqual(at(sub, b('active'), plus(20)), [true, true, 'paid']);
  assert.deepEqual(at(sub, b('past_due'), plus(20)), [true, true, 'past-due']);
  assert.deepEqual(at(sub, b('past_due'), plus(22)), [false, true, 'past-due']); // three weeks unpaid: no checks, but still theirs to cancel
  assert.deepEqual(at(sub, b('unpaid'), plus(20)), [false, true, 'past-due']);
  assert.deepEqual(at(sub, b('active'), plus(38)), [false, false, 'cancelled']); // a week past its end and Stripe never said it renewed
  for (const s of ['canceled', 'incomplete', 'incomplete_expired', 'paused']) assert.equal(at(sub, b(s), plus(20))[0], false, s);
  assert.deepEqual(at(sub, b('canceled')), [false, false, 'cancelled']); // cancelled with free days left: it stays cancelled
  assert.deepEqual(at(sub, b('incomplete')), [true, false, 'trial']); // a first payment that failed doesn't end the free trial
});

test('a trial is given once for an address and a hotel', async () => {
  const s = memory();
  const one = await startTrial(s, { email: 'gm@example.com', name: 'Gem', ...HOTEL }, NOW);
  assert.equal(one.sub.trialEndsAt, plus(90).toISOString());
  await endTrial(s, one.sub.id, true);
  const two = await startTrial(s, { email: 'gm@example.com', name: 'Gem', hotel: 'example house', city: 'Honolulu', state: 'HI' }, plus(80));
  assert.equal(two.fresh, false);
  assert.equal(two.sub.trialEndsAt, one.sub.trialEndsAt);
  assert.ok(two.sub.cancelledAt);
});

test('test cards are never open to the public on the live site, and live ones need the switch', () => {
  const on = { ...DEFAULTS, live: true, billingLive: true };
  assert.equal(cardsFor('gm@example.com', on), '');
  assert.equal(cardsFor('Boss@example.com', DEFAULTS), 'test');
  process.env.CONTEXT = 'deploy-preview';
  assert.equal(cardsFor('gm@example.com', DEFAULTS), 'test');
  process.env.STRIPE_SECRET_KEY = 'sk_live_x';
  assert.equal(cardsFor('gm@example.com', on), '');
  process.env.CONTEXT = 'production';
  assert.equal(cardsFor('gm@example.com', on), 'live');
  assert.equal(cardsFor('gm@example.com', DEFAULTS), '');
  process.env.STRIPE_SECRET_KEY = '';
  assert.equal(cardsFor('boss@example.com', on), '');
});

test('it can’t open without a postal address, a test address and approved emails', () => {
  assert.ok(readiness({ ...DEFAULTS, approvedVersion: PRO_TEMPLATE_VERSION }).ready);
  assert.ok(!readiness(DEFAULTS).ready);
  delete process.env.MAIL_POSTAL_ADDRESS;
  assert.ok(!readiness({ ...DEFAULTS, approvedVersion: PRO_TEMPLATE_VERSION }).ready);
});

// ---------- the weekly run ----------

/** Moves a trial's end, the way time would. */
const setEnd = async (s, id, days) => s.setJSON(`sub/${id}`, { ...(await s.get(`sub/${id}`, { type: 'json' })), trialEndsAt: new Date(Date.now() + days * DAY).toISOString() });

async function withSub(settings = { live: true, open: true }) {
  const s = memory();
  await saveSettings(s, settings);
  const { sub } = await startTrial(s, { email: 'gm@example.com', name: 'Gem', ...HOTEL }, NOW);
  return { s, sub };
}
const low = scanOf({ booking: 760 });
const run = (s, scan, now = NOW, more = {}) => runPro({ store: s, now, scan: async () => copy(scan), quote: quoteOf(more.second ?? scan), ...more });

test('an undercut that holds on a second reading is emailed once', async () => {
  const { s, sub } = await withSub();
  const out = await run(s, low);
  assert.deepEqual([out.checked, out.alerts], [1, 1]);
  const [m] = sentTo('gm@example.com');
  assert.match(m.subject, /^Booking\.com below your rate at Example House$/);
  assert.match(m.text, /\$760 on Booking\.com, \$885 on your site/);
  assert.match(m.text, /1 Example St/);
  assert.match(m.headers['List-Unsubscribe'], /l=pro/);
  assert.equal(m.once, `pro-alert-${sub.id}-2026-12-28`);
  assert.deepEqual([(await run(s, low)).checked, (await run(s, low, plus(1))).alerts], [0, 0]);
  assert.equal(sentTo('gm@example.com').length, 1);
  assert.equal((await run(s, low, plus(7))).alerts, 1);
  assert.match(sentTo('gm@example.com')[1].text, /2 checks in a row/);
});

test('an undercut gone on the second reading isn’t sent, and a failed second reading doesn’t hide one', async () => {
  const a = await withSub();
  assert.equal((await run(a.s, low, NOW, { second: scanOf() })).alerts, 0);
  assert.equal(mail.length, 0);
  const b = await withSub();
  assert.equal((await run(b.s, low, NOW, { quote: async () => { throw new Error('down'); } })).alerts, 1);
});

test('a hotel outside the US is read and written to in its own country and currency', async () => {
  const s = memory();
  await saveSettings(s, { live: true, open: true });
  const { sub } = await startTrial(s, { email: 'gm@example.com', name: 'Sam Reed', hotel: 'Example House', city: 'London', state: 'UK' }, NOW);
  const uk = scanOf();
  Object.assign(uk.base, { city: 'London', state: 'UK' });
  uk.live.prices.currency = 'GBP';
  // Agoda counts there and Priceline doesn't.
  for (const r of uk.live.prices.nights[0].rates) if (r.source === 'Booking.com') Object.assign(r, { source: 'Agoda', beforeTax: 760, rooms: [] });
  const asked = [];
  await run(s, uk, NOW, { quote: async (who, stay) => { asked.push(who); return quoteOf(uk)(who, stay); } });
  assert.ok(asked.length);
  for (const who of asked) assert.deepEqual([who.city, who.state, who.noCache], ['London', 'UK', true]);
  const [m] = sentTo('gm@example.com');
  assert.match(m.subject, /^Agoda below your rate/);
  assert.match(m.text, /£760 on Agoda, £885 on your site/);
  assert.doesNotMatch(m.text + m.html, /\$\d/);
  assert.equal((await s.get(s.keys('check/')[0])).currency, 'GBP');
  const welcome = noticeEmail('welcome', { sub, date: sub.trialEndsAt, ...frame(sub, { live: true }) });
  assert.match(welcome.text, /Booking\.com, Expedia or Agoda sells below/);
  assert.match(welcome.text, /\$199 a month in US dollars/);
});

test('a second reading asks Google in the hotel’s own country and skips the saved copy', async () => {
  const mocked = globalThis.fetch;
  const urls = [];
  process.env.SERPAPI_KEY = 'x';
  globalThis.fetch = async (u) => { urls.push(new URL(String(u))); return new Response(JSON.stringify({ property_token: 't', name: 'Example House' })); };
  try {
    await nightQuote({ token: 't', hotel: 'Example House', city: 'Toronto', state: 'ON, Canada', noCache: true }, { checkIn: '2027-01-19', checkOut: '2027-01-20' });
  } finally { globalThis.fetch = mocked; process.env.SERPAPI_KEY = ''; }
  assert.deepEqual(['gl', 'currency', 'no_cache'].map((k) => urls[0].searchParams.get(k)), ['ca', 'CAD', 'true']);
});

test('Pro leaves the free report cards their searches', async () => {
  const a = await withSub();
  const out = await run(a.s, low, NOW, { searches: async () => 334 });
  assert.deepEqual([out.checked, out.low], [0, true]);
  assert.match(sentTo('team@example.com')[0].text, /300 searches kept for free report cards/);
  // The email goes once a week, however long the plan stays low.
  for (const [days, want] of [[1, 1], [6, 1], [7, 2]]) { await run(a.s, low, new Date(NOW.getTime() + days * 864e5), { searches: async () => 334 }); assert.equal(sentTo('team@example.com').length, want, `${days} days`); }
  assert.deepEqual([(await run(a.s, low, NOW, { searches: async () => 335 })).checked, sentTo('team@example.com').length], [1, 2]);
});

test('on a preview, emails link to the preview', () => {
  process.env.CONTEXT = 'deploy-preview';
  globalThis.Netlify = { context: { url: new URL('https://preview.example/api/pro') } };
  try { assert.equal(frame({ id: 'a/b', email: 'x@example.com' }, { live: false }).account, 'https://preview.example/pro/account/'); }
  finally { process.env.CONTEXT = 'production'; globalThis.Netlify = undefined; }
  assert.equal(frame({ id: 'a/b', email: 'x@example.com' }, { live: false }).account, 'https://site.example/pro/account/');
});

test('until it’s live, every email goes to the test address', async () => {
  const { s } = await withSub({ live: false });
  await run(s, low);
  assert.equal(sentTo('gm@example.com').length, 0);
  assert.match(sentTo('tester@example.com')[0].subject, /^\[TEST\]/);
  assert.ok(!sentTo('tester@example.com')[0].text.includes('gm%40example.com'), 'the stop link in a test is the tester’s own');
});

test('mail that fails is tried again, and stopped alerts aren’t sent', async () => {
  const { s } = await withSub();
  mailUp = false;
  assert.equal((await run(s, low)).alerts, 0);
  mailUp = true;
  assert.equal((await run(s, low, plus(1))).alerts, 1);
  const off = await withSub();
  await stopAlerts(off.s, off.sub.id, true);
  mail = [];
  assert.deepEqual([(await run(off.s, low)).checked, mail.length], [1, 0]);
});

test('a finished or cancelled trial isn’t checked, and a scan that fails is tried again the next day', async () => {
  const { s, sub } = await withSub();
  assert.equal((await run(s, low, plus(91))).checked, 0);
  await endTrial(s, sub.id, true);
  assert.equal((await run(s, low)).checked, 0);
  const b = await withSub();
  assert.equal((await run(b.s, { base: null, limited: 'day' })).failed, 1);
  assert.equal((await run(b.s, low, new Date(NOW.getTime() + 36e5))).checked, 0);
  assert.equal((await run(b.s, low, plus(1))).checked, 1);
});

test('two people watching one hotel share a check, and each gets their own email', async () => {
  const { s } = await withSub();
  await startTrial(s, { email: 'owner@example.com', name: 'O', ...HOTEL }, NOW);
  assert.deepEqual([(await run(s, low)).checked, sentTo('gm@example.com').length, sentTo('owner@example.com').length], [1, 1, 1]);
});

test('someone who joins later isn’t sent an older check', async () => {
  const { s } = await withSub();
  await run(s, low);
  await startTrial(s, { email: 'late@example.com', name: 'L', ...HOTEL }, plus(1));
  await run(s, low, plus(1.01));
  assert.equal(sentTo('late@example.com').length, 0);
});

test('at the spend cap the paying hotel goes first, and the team hears about the rest', async () => {
  const s = memory();
  // Room for one more check: the worst case is 35 searches and two model reads.
  await saveSettings(s, { live: true, capUsd: 0.65 });
  await startTrial(s, { email: 'trial@example.com', name: 'T', hotel: 'A Trial Inn', city: 'Honolulu', state: 'HI' }, NOW);
  const { sub } = await startTrial(s, { email: 'pays@example.com', name: 'P', hotel: 'Z Paid Inn', city: 'Honolulu', state: 'HI' }, NOW);
  await s.setJSON(`billing/${sub.id}`, { ...billingOf(stripeSub(sub.id, { status: 'active' }), NOW), live: true });
  const asked = [];
  const out = await runPro({ store: s, now: NOW, scan: async (t) => { asked.push(t.hotel); return copy(low); }, quote: async () => ({ ok: false, searches: 9 }) });
  assert.deepEqual(asked, ['Z Paid Inn']);
  assert.ok(out.capped);
  assert.ok((await spentIn(s, '2026-12')).usd > 0);
  assert.equal(sentTo('team@example.com').length, 1);
});

test('a carded trial and an uncarded one each get one notice, 14 days ahead', async () => {
  const { s, sub } = await withSub();
  process.env.STRIPE_SECRET_KEY = 'sk_live_x';
  const settings = { ...DEFAULTS, live: true, billingLive: true };
  await dueNotices(s, settings, { sub, billing: null }, plus(75));
  assert.equal(mail.length, 0);
  await dueNotices(s, settings, { sub, billing: null }, plus(76));
  await dueNotices(s, settings, { sub, billing: null }, plus(77));
  assert.equal(mail.length, 1);
  assert.match(mail[0].text, /We have no card for you, so nothing will be charged/);
  const billing = billingOf(stripeSub(sub.id, { livemode: true }), NOW);
  await dueNotices(s, settings, { sub, billing }, plus(78));
  assert.match(mail[1].text, /\$199 a month in US dollars from March 28, 2027.*cancel online/is);
  await dueNotices(s, settings, { sub, billing: { ...billing, ending: true } }, plus(79));
  await dueNotices(s, settings, { sub, billing: null }, plus(91));
  await dueNotices(s, settings, { sub, billing: null }, plus(92));
  assert.equal(mail.length, 3);
  assert.match(mail[2].subject, /^Pro has stopped/);
});

test('deleting a person takes everything of theirs, and never while a card is on it', async () => {
  const { s, sub } = await withSub();
  await run(s, low);
  await startTrial(s, { email: 'owner@example.com', name: 'O', ...HOTEL }, NOW);
  await s.setJSON(`billing/${sub.id}`, billingOf(stripeSub(sub.id), NOW));
  assert.deepEqual(await erasePro(s, 'gm@example.com', NOW), { blocked: true, subs: 0 });
  await s.setJSON(`billing/${sub.id}`, billingOf(stripeSub(sub.id, { status: 'canceled' }), NOW));
  assert.deepEqual(await erasePro(s, 'gm@example.com', NOW), { blocked: false, subs: 1 });
  assert.deepEqual(s.keys().filter((k) => k.includes(sub.id)), []);
  assert.equal(s.keys('sub/').length, 1);
  assert.equal(s.keys('check/').length, 1);
});

// ---------- Stripe ----------

test('a webhook counts only when Stripe signed it in the last five minutes', () => {
  const raw = '{"id":"evt"}';
  const t = Math.floor(NOW.getTime() / 1000);
  const sig = (secret, at = t) => `t=${at},v1=${createHmac('sha256', secret).update(`${at}.${raw}`).digest('hex')}`;
  assert.deepEqual(eventFrom(raw, sig('whsec_x'), 'whsec_x', NOW.getTime()), { id: 'evt' });
  assert.deepEqual(eventFrom(raw, `v1=00,${sig('whsec_x')}`, 'whsec_x', NOW.getTime()), { id: 'evt' });
  assert.equal(eventFrom(raw, sig('other'), 'whsec_x', NOW.getTime()), null);
  assert.equal(eventFrom(`${raw} `, sig('whsec_x'), 'whsec_x', NOW.getTime()), null);
  assert.equal(eventFrom(raw, sig('whsec_x', t - 301), 'whsec_x', NOW.getTime()), null);
  assert.equal(eventFrom(raw, sig(''), '', NOW.getTime()), null);
  assert.equal(eventFrom(raw, null, 'whsec_x'), null);
});

test('a form is written the way Stripe reads it', () => {
  assert.deepEqual(formOf({ a: { b: [{ c: 1 }], d: true }, e: null, f: 'x' }), [['a[b][0][c]', '1'], ['a[d]', 'true'], ['f', 'x']]);
  assert.deepEqual(['sk_live_1', 'rk_test_1', 'pk_live_1', '', undefined].map((k) => keyMode(k ?? '')), ['live', 'test', '', '', '']);
});

test('a card saved while nobody was listening is found by the daily run', async () => {
  const { s, sub } = await withSub();
  await s.setJSON(`checkout/${sub.id}`, { id: 'cs_9' });
  stripeAnswers = { 'GET checkout/sessions/cs_9': { id: 'cs_9', status: 'complete', subscription: 'sub_1' }, 'GET subscriptions/sub_1': stripeSub(sub.id, { status: 'active', items: { data: [{ current_period_start: plus(91).getTime() / 1000, current_period_end: plus(121).getTime() / 1000 }] } }) };
  assert.equal((await run(s, scanOf(), plus(92))).checked, 1);
  assert.equal((await getBilling(s, sub.id)).status, 'active');
  const got = sentTo('gm@example.com');
  assert.deepEqual(got.map((m) => m.subject), ['Pro is on for Example House']);
  assert.match(got[0].text, /charged \$199 today.*next charge is on April 28, 2027/is);
  // An expired page is forgotten, so it isn't asked about every day.
  await s.setJSON(`checkout/${sub.id}`, { id: 'cs_8' });
  stripeAnswers = { 'GET checkout/sessions/cs_8': { id: 'cs_8', status: 'expired' } };
  await readCheckout(s, sub.id, null, NOW);
  assert.equal(s.keys('checkout/').length, 0);
});

test('a test card stops counting once the key is live, and a real one can take its place', async () => {
  const { s, sub } = await withSub();
  await s.setJSON(`billing/${sub.id}`, billingOf(stripeSub(sub.id, { id: 'sub_t' }), NOW));
  const at = async () => { const x = standing(sub, await getBilling(s, sub.id), plus(5)); return [x.access, x.card]; };
  assert.deepEqual(await at(), [true, true]);
  process.env.STRIPE_SECRET_KEY = 'sk_live_x';
  assert.deepEqual(await at(), [true, false]);
  stripeAnswers = { 'GET subscriptions/sub_1': stripeSub(sub.id, { livemode: true }) };
  await syncBilling(s, 'sub_1', NOW);
  assert.equal((await getBilling(s, sub.id)).subscription, 'sub_1');
});

test('closing sign-ups after opening leaves the people on it alone', async () => {
  const { s } = await withSub({ live: true, open: false });
  assert.equal((await run(s, low)).alerts, 1);
  assert.equal(sentTo('gm@example.com').length, 1);
});

test('a hotel that can’t be read is retried twice, then weekly, and they’re told', async () => {
  const { s } = await withSub();
  let scans = 0;
  for (let d = 0; d < 21; d += 1) await runPro({ store: s, now: plus(d), scan: async () => { scans += 1; return { base: null, identity: { status: 'conflict' } }; }, quote: async () => ({ ok: false }) });
  assert.equal(scans, 5); // days 0, 1, 2, 9 and 16
  assert.deepEqual(sentTo('gm@example.com').map((m) => m.subject), ['We can’t read Example House']);
  assert.equal(sentTo('team@example.com').length, 1);
});

test('a scan that never comes back doesn’t hold up the next run', async () => {
  const { s, sub } = await withSub();
  void runPro({ store: s, now: NOW, scan: () => new Promise(() => {}), quote: async () => ({}) });
  await new Promise((r) => { setTimeout(r, 20); });
  assert.equal((await s.get(`attempt/${sub.key}`)).why, 'running');
  assert.equal((await run(s, low)).checked, 0);
});

test('while cards are off nobody is told to add one', async () => {
  const { s, sub } = await withSub();
  process.env.STRIPE_SECRET_KEY = '';
  await dueNotices(s, { ...DEFAULTS, live: true }, { sub, billing: null }, plus(77));
  await dueNotices(s, { ...DEFAULTS, live: true }, { sub, billing: null }, plus(91));
  const got = sentTo('gm@example.com');
  assert.equal(got.length, 2);
  for (const m of got) assert.ok(!/add a card/i.test(m.text) && /taking cards/.test(m.text), m.text);
});

test('cancelling ends every subscription for that hotel, and resuming undoes it the way Stripe holds it', async () => {
  const { s, sub } = await withSub();
  await s.setJSON(`billing/${sub.id}`, billingOf(stripeSub(sub.id), NOW));
  const at = stripeSub(sub.id, { cancel_at: plus(90).getTime() / 1000 });
  stripeAnswers = { 'GET subscriptions/sub_1': at, 'POST subscriptions/sub_1': {}, 'POST subscriptions/sub_2': {}, 'GET subscriptions/search': { data: [at, stripeSub(sub.id, { id: 'sub_2', status: 'active' })] } };
  await cancelBilling(s, sub.id, await getBilling(s, sub.id), NOW);
  assert.deepEqual(stripeCalls.filter((c) => c.call.startsWith('POST')).map((c) => [c.call, c.form.cancel_at_period_end]), [['POST subscriptions/sub_1', 'true'], ['POST subscriptions/sub_2', 'true']]);
  assert.equal((await getBilling(s, sub.id)).ending, true);
  await resumeBilling(s, await getBilling(s, sub.id), NOW);
  assert.deepEqual(stripeCalls.filter((c) => c.call.startsWith('POST')).at(-1).form, { cancel_at: '' });
});

test('two fixes ticked at once are both kept', async () => {
  const s = memory();
  await Promise.all(['a', 'Booking.com/x'].map((id) => markFix(s, 'p/h', { id, title: id, check: 'c' }, 'done')));
  assert.deepEqual(Object.keys(await marksOf(s, 'p/h')).sort(), ['Booking.com/x', 'a']);
});

// ---------- the emails ----------

test('every email keeps to the rules for our copy, and says how to cancel where money is named', () => {
  const all = samples(NOW);
  assert.equal(all.length, 1 + Object.keys(NOTICES).length);
  for (const { kind, mail: m } of all) {
    assert.ok(!/[—!]|--/.test(m.text), `${kind}: ${m.text.match(/.{0,20}([—!]|--).{0,20}/)?.[0]}`);
    assert.ok(!/undefined|null|NaN|Invalid/.test(m.text + m.subject), kind);
    assert.match(m.text, /1 Example St/);
  }
  for (const k of ['card-saved', 'trial-card']) assert.match(all.find((x) => x.kind === k).mail.text, /\$199 a month.*cancel online at any time/is);
});

test('a hotel’s name can’t put markup in an email', () => {
  const sub = { id: 'a/b', email: 'gm@example.com', name: '<b>Gem', hotel: '<img src=x>' };
  const m = noticeEmail('welcome', { sub, date: NOW.toISOString(), ...frame(sub, { live: true }) });
  assert.ok(!m.html.includes('<img src=x>') && !m.html.includes('<b>Gem'));
});

// ---------- the endpoints ----------

const post = async (body, session = '', ip = '203.0.113.5') => {
  const res = await pro(new Request('https://site.example/api/pro', { method: 'POST', headers: { 'x-pro-session': session, 'x-nf-client-connection-ip': ip }, body: JSON.stringify(body) }), {});
  return { status: res.status, ...(await res.json()) };
};
async function signIn(email) {
  const { token } = await post({ action: 'send-code', email }, '', `198.51.100.${Math.floor(Math.random() * 250)}`);
  const code = sentTo(email).at(-1).text.match(/\b\d{6}\b/)[0];
  return { token, code, ...(await post({ action: 'verify', email, token, code })) };
}

test('while it’s closed only an admin can start, and nobody learns who is one', async () => {
  const gm = await signIn('gm1@example.com');
  assert.equal((await post({ action: 'start', name: 'Gem', ...HOTEL }, gm.session)).status, 403);
  const boss = await signIn('boss@example.com');
  assert.deepEqual(Object.keys(gm), Object.keys(boss));
  const got = await post({ action: 'start', name: 'Boss', ...HOTEL }, boss.session);
  assert.equal(got.hotels.length, 1);
  assert.equal(got.hotels[0].cards, 'test');
  assert.equal((await post({ action: 'start', name: 'Boss', ...HOTEL }, boss.session)).hotels.length, 1);
  assert.equal(mail.filter((m) => m.triggered).length, 1);
});

test('a code is judged a few times only, and a session can’t be made up or moved to another address', async () => {
  const { token } = await post({ action: 'send-code', email: 'gm2@example.com' });
  const code = sentTo('gm2@example.com')[0].text.match(/\b\d{6}\b/)[0];
  const wrong = String((Number(code) + 1) % 1e6).padStart(6, '0');
  for (let i = 0; i < 5; i += 1) assert.equal((await post({ action: 'verify', email: 'gm2@example.com', token, code: wrong })).status, 401);
  assert.equal((await post({ action: 'verify', email: 'gm2@example.com', token, code })).status, 401);
  const { session } = await signIn('gm3@example.com');
  assert.equal((await post({ action: 'me' }, session)).email, 'gm3@example.com');
  const [exp, , sig] = session.split('.');
  assert.equal((await post({ action: 'me' }, `${exp}.${Buffer.from('boss@example.com').toString('base64url')}.${sig}`)).status, 401);
  for (const bad of ['', 'x', '..', `${exp}..${sig}`]) assert.equal((await post({ action: 'me' }, bad)).status, 401);
});

test('one subscriber can’t reach another’s hotel', async () => {
  const s = await openStore();
  await saveSettings(s, { live: true, open: true });
  const a = await signIn('a@example.com');
  const b = await signIn('b@example.com');
  const { hotels: [h] } = await post({ action: 'start', name: 'A', ...HOTEL }, a.session);
  for (const action of ['cancel', 'checkout', 'portal', 'fix', 'alerts', 'resume']) assert.equal((await post({ action, key: h.key }, b.session)).status, 404, action);
  for (const key of ['../x', '', `x/../../${h.key}`]) assert.equal((await post({ action: 'cancel', key }, a.session)).status, 404);
  assert.equal(sentTo('a@example.com').length, 2); // the code and the welcome
});

test('a first check that was held back says so, and only while there is access', async () => {
  const { session } = await signIn('queue@example.com');
  const { hotels: [h] } = await post({ action: 'start', name: 'Q', ...HOTEL, hotel: 'Queue Inn' }, session);
  assert.equal(h.problem, '');
  const s = await openStore();
  const sub = await getSub(s, subId('queue@example.com', h.key));
  await s.setJSON(`sub/${sub.id}`, { ...sub, createdAt: new Date(Date.now() - 36e5).toISOString() });
  assert.equal((await post({ action: 'me' }, session)).hotels[0].problem, 'queued');
  await post({ action: 'cancel', key: h.key }, session);
  assert.equal((await post({ action: 'me' }, session)).hotels[0].problem, '');
});

test('a check put off for lack of searches says so at once, until one runs', async () => {
  const { session } = await signIn('held@example.com');
  const { hotels: [h] } = await post({ action: 'start', name: 'H', ...HOTEL, hotel: 'Held Inn' }, session);
  const s = await openStore();
  const only = subId('held@example.com', h.key);
  const problem = async () => (await post({ action: 'me' }, session)).hotels[0].problem;
  const now = new Date();
  assert.ok((await runPro({ store: s, only, now, scan: async () => copy(low), searches: async () => 0 })).low);
  assert.equal(await problem(), 'queued');
  assert.equal((await runPro({ store: s, only, now, scan: async () => copy(low), quote: async () => ({ ok: false, searches: 0 }), searches: async () => 9999 })).checked, 1);
  assert.equal(await problem(), '');
});

test('cancelling and carrying on, without a card', async () => {
  const { session } = await signIn('c@example.com');
  const { hotels: [h] } = await post({ action: 'start', name: 'C', ...HOTEL }, session);
  let got = await post({ action: 'cancel', key: h.key }, session);
  assert.deepEqual([got.hotels[0].standing.state, got.hotels[0].standing.resumable], ['cancelled', true]);
  got = await post({ action: 'resume', key: h.key }, session);
  assert.equal(got.hotels[0].standing.state, 'trial');
  assert.equal(stripeCalls.length, 0);
});

test('a card page keeps the rest of the trial free, and an older one is closed first', async () => {
  process.env.ADMIN_EMAILS = 'boss@example.com,d@example.com';
  const { session } = await signIn('d@example.com');
  const { hotels: [h] } = await post({ action: 'start', name: 'D', ...HOTEL }, session);
  const price = { id: 'price_1', unit_amount: 19900, currency: 'usd', recurring: { interval: 'month', interval_count: 1 } };
  stripeAnswers = { 'GET prices': { data: [price] }, 'POST checkout/sessions': { id: 'cs_1', url: 'https://checkout.stripe.com/1' } };
  assert.equal((await post({ action: 'checkout', key: h.key }, session)).url, 'https://checkout.stripe.com/1');
  const { form } = stripeCalls.find((c) => c.call === 'POST checkout/sessions');
  const id = subId('d@example.com', h.key);
  const sub = await getSub(await openStore(), id);
  assert.equal(form['subscription_data[metadata][pro]'], id);
  assert.equal(Number(form['subscription_data[trial_end]']), Math.floor(Date.parse(sub.trialEndsAt) / 1000));
  stripeAnswers['GET checkout/sessions/cs_1'] = { id: 'cs_1', status: 'open' };
  stripeAnswers['POST checkout/sessions/cs_1/expire'] = { id: 'cs_1' };
  await post({ action: 'checkout', key: h.key }, session);
  assert.ok(stripeCalls.some((c) => c.call === 'POST checkout/sessions/cs_1/expire'));
  // The trial's last day: Stripe wants 48 hours at least.
  await setEnd(await openStore(), id, 1);
  await post({ action: 'checkout', key: h.key }, session);
  assert.ok(Number(stripeCalls.filter((c) => c.call === 'POST checkout/sessions').at(-1).form['subscription_data[trial_end]']) * 1000 > Date.now() + 2 * DAY);
  // After it: no free days left.
  await setEnd(await openStore(), id, -1);
  await post({ action: 'checkout', key: h.key }, session);
  assert.equal(stripeCalls.filter((c) => c.call === 'POST checkout/sessions').at(-1).form['subscription_data[trial_end]'], undefined);
  // A price that isn't the one on the page is refused.
  price.unit_amount = 12900;
  assert.equal((await post({ action: 'checkout', key: h.key }, session)).status, 502);
});

test('the webhook keeps what Stripe says now, not what the event said, and cancelling goes through Stripe', async () => {
  process.env.ADMIN_EMAILS = 'boss@example.com,e@example.com';
  const { session } = await signIn('e@example.com');
  const { hotels: [h] } = await post({ action: 'start', name: 'E', ...HOTEL }, session);
  const id = subId('e@example.com', h.key);
  const s = await openStore();
  const hook = async (event, secret = 'whsec_x') => {
    const raw = JSON.stringify({ livemode: false, ...event });
    const t = Math.floor(Date.now() / 1000);
    return (await webhook(new Request('https://site.example/api/stripe-webhook', { method: 'POST', body: raw, headers: { 'stripe-signature': `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}` } }))).status;
  };
  const done = { type: 'checkout.session.completed', data: { object: { subscription: 'sub_1' } } };
  assert.equal(await hook(done, 'wrong'), 400);
  assert.equal(await hook(done), 500); // Stripe can't be read: it sends the event again
  assert.equal(await getBilling(s, id), null);
  const periodEnd = Math.floor(Date.now() / 1000) + 90 * 86400;
  const live = (over = {}) => stripeSub(id, { items: { data: [{ current_period_end: periodEnd }] }, ...over });
  stripeAnswers = { 'GET subscriptions/sub_1': live() };
  mail = [];
  assert.equal(await hook(done), 200);
  assert.equal(await hook(done), 200);
  assert.equal((await getBilling(s, id)).status, 'trialing');
  assert.equal(sentTo('e@example.com').filter((m) => /^Card saved/.test(m.subject)).length, 1);
  assert.equal((await post({ action: 'checkout', key: h.key }, session)).status, 409);
  // A late event about the start, after the cancellation: still cancelled.
  stripeAnswers = { 'POST subscriptions/sub_1': {}, 'GET subscriptions/sub_1': live({ cancel_at_period_end: true }) };
  const got = await post({ action: 'cancel', key: h.key }, session);
  assert.deepEqual([got.hotels[0].standing.ending, got.hotels[0].standing.access], [true, true]);
  assert.equal(stripeCalls.find((c) => c.call === 'POST subscriptions/sub_1').form.cancel_at_period_end, 'true');
  assert.equal(await hook({ type: 'customer.subscription.created', data: { object: live() } }), 200);
  assert.equal((await getBilling(s, id)).ending, true);
  // A second subscription while the first runs doesn't replace it, and the team hears.
  stripeAnswers['GET subscriptions/sub_2'] = live({ id: 'sub_2' });
  stripeAnswers['DELETE subscriptions/sub_2'] = {};
  await hook({ type: 'customer.subscription.created', data: { object: { id: 'sub_2' } } });
  assert.equal((await getBilling(s, id)).subscription, 'sub_1');
  assert.ok(stripeCalls.some((c) => c.call === 'DELETE subscriptions/sub_2'));
  assert.match(sentTo('team@example.com').at(-1).subject, /^Second Pro subscription ended/);
  // A live event against a test key is ignored.
  assert.equal(await hook({ ...done, livemode: true }), 200);
});

test('a card saved for someone else’s hotel isn’t taken as mine', async () => {
  const { session } = await signIn('f@example.com');
  stripeAnswers = { 'GET checkout/sessions/cs_x': { status: 'complete', client_reference_id: 'someone/else', subscription: 'sub_1' } };
  assert.equal((await post({ action: 'card-saved', session: 'cs_x' }, session)).status, 200);
  assert.ok(!stripeCalls.some((c) => c.call.startsWith('GET subscriptions')));
});

test('the stop link stops the alerts, needs its own token, and leaves the plan alone', async () => {
  const { session } = await signIn('g@example.com');
  await post({ action: 'start', name: 'G', ...HOTEL }, session);
  const s = await openStore();
  const sub = await getSub(s, subId('g@example.com', (await post({ action: 'me' }, session)).hotels[0].key));
  const link = new URL(frame(sub, { live: true, alert: true }).foot.stop);
  await unsubscribe(new Request(link));
  assert.equal((await getSub(s, sub.id)).alertsOff, false); // opening it in a scanner changes nothing
  const stolen = new URL(link); stolen.searchParams.set('e', 'c@example.com');
  assert.match(await (await unsubscribe(new Request(stolen, { method: 'POST' }))).text(), /isn’t valid/);
  assert.match(await (await unsubscribe(new Request(link, { method: 'POST' }))).text(), /doesn’t cancel your plan/);
  const after = await getSub(s, sub.id);
  assert.deepEqual([after.alertsOff, after.cancelledAt], [true, null]);
  link.searchParams.delete('l'); // the same token isn't good for the monthly list
  assert.match(await (await unsubscribe(new Request(link, { method: 'POST' }))).text(), /isn’t valid/);
});

test('settings that can’t be read are the safe ones', async () => {
  assert.deepEqual(await getSettings({ get: async () => { throw new Error('down'); } }), DEFAULTS);
  assert.ok(!alertsIn([]).any);
});

// ---------- room for a hotel ----------

test('Pro takes only as many hotels as the search plan can hold', async () => {
  const s = await openStore();
  const before = (await watchedHotels(s)).size;
  await saveSettings(s, { live: true, open: true, maxHotels: before + 1 });
  const offer = async () => (await pro(new Request('https://site.example/api/pro'), {})).json();
  try {
    assert.deepEqual([(await offer()).open, (await offer()).full], [true, false]);
    const a = await signIn('room-a@example.com');
    const { hotels: [h] } = await post({ action: 'start', name: 'A', ...HOTEL, hotel: 'Last Room Inn' }, a.session);
    assert.ok(h.standing.access);
    assert.deepEqual([(await offer()).open, (await offer()).full], [false, true]);
    const b = await signIn('room-b@example.com');
    const no = await post({ action: 'start', name: 'B', ...HOTEL, hotel: 'One Too Many' }, b.session);
    assert.equal(no.status, 409);
    assert.match(no.error, /all the hotels it can take/);
    // A second person on a hotel that's already watched costs no more searches.
    assert.equal((await post({ action: 'start', name: 'B', ...HOTEL, hotel: 'Last Room Inn' }, b.session)).status, 200);
    // The team can go over it.
    const boss = await signIn('boss@example.com');
    assert.equal((await post({ action: 'start', name: 'Boss', ...HOTEL, hotel: 'Team Inn' }, boss.session)).status, 200);
    // Someone who left can't come back, or pay, while it's full.
    await saveSettings(s, { maxHotels: 0 });
    await post({ action: 'cancel', key: h.key }, a.session);
    await post({ action: 'cancel', key: h.key }, b.session);
    const calls = stripeCalls.length;
    for (const action of ['resume', 'checkout']) assert.equal((await post({ action, key: h.key }, a.session)).status, 409, action);
    assert.equal(stripeCalls.length, calls);
  } finally { await saveSettings(s, { maxHotels: 1000 }); }
});

test('free grades leave Pro the searches for the weeks that are left', async () => {
  const s = memory();
  const day = (n) => new Date(NOW.getTime() + n * DAY);
  const kept = async (now) => keptFor(await s.get('watched', { type: 'json' }), now);
  await saveWatched(s, 3, { left: 20, now: NOW });
  assert.equal(await kept(NOW), 3 * 5 * 7 + 5); // not seen to renew yet: a whole month
  await saveWatched(s, 3, { left: 250, now: day(1) });
  assert.equal(await kept(day(1)), 3 * 5 * 7 + 5);
  await saveWatched(s, 3, { left: 200, now: day(2) });
  assert.equal(await kept(day(12)), 3 * 3 * 7 + 5);
  assert.equal(await kept(day(30)), 3 * 1 * 7 + 5);
  await saveWatched(s, 2); // a sign-up, with no balance read
  assert.equal(await kept(day(30)), 2 * 1 * 7 + 5);
  assert.equal(await kept(day(40)), 2 * 5 * 7 + 5);
  assert.equal(keptFor({}), 0);
  // All of the month's checks in Bright Data's credits, whatever the date.
  assert.equal(creditsKeptFor({ hotels: 2 }), 2 * 5 * 60 + 60);
  // A check that starts at the floor and uses all it's allowed isn't stopped part-way: scanFor asks for 10 + 50 before each call.
  assert.ok(CREDIT_FLOOR - CREDITS_PER_CHECK >= 10 + 50);
  assert.equal(creditsKeptFor({}), 0);
});

test('the most hotels on Pro has to be a whole number', async () => {
  const s = await openStore();
  for (const maxHotels of [null, '', '3', 1.5, -1, 1001, undefined]) assert.equal((await proAdmin('pro-max', { maxHotels }, 'boss@example.com', 'https://site.example')).status, 400, String(maxHotels));
});
