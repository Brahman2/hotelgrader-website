// What the emails say about a grade, and who may get the monthly one. They have to match the page: a partial grade
// is never sent as a plain letter, and a hotel we couldn't grade never gets one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reportEmail, monthlyEmail } from '../netlify/lib/email.mjs';
import { summarize } from '../netlify/lib/report.mjs';
import { snapshotOf } from '../netlify/lib/monthly.mjs';
import { outreachRow } from '../netlify/lib/outreach.mjs';
import { consentFrom, eligible, eligibilityReason } from '../netlify/lib/contacts.mjs';
import { unlinked } from '../netlify/lib/verify.mjs';

const real = JSON.parse(readFileSync(new URL('./fixtures/halekulani-2026-12.json', import.meta.url)));
const copy = (x) => JSON.parse(JSON.stringify(x));
/** The saved reading with the photo read and page speed filled in, so nothing big is missing. */
const full = () => {
  const r = copy(real);
  r.live.speed = { ok: true, fetchedAt: '2026-12-16T00:00:00Z', mobile: { score: 82 }, desktop: { score: 95 }, field: null };
  const subjects = ['guest room', 'bathroom', 'view', 'exterior', 'pool'];
  r.live.look = { ok: true, fetchedAt: '2026-12-16T00:00:00Z', photos: Array.from({ length: 10 }, (_, i) => ({ n: i + 1, src: 'listing', subject: subjects[i % 5], issues: [], note: '' })), positioning: null };
  return r;
};
/** The same hotel with its website turning us away. */
const turnedAway = () => { const r = full(); r.crawl = { ok: false, error: 'http-403' }; return r; };
/** Only the listing was read. */
const thin = () => { const r = copy(real); r.crawl = null; r.live = { prices: r.live.prices }; return r; };

const report = (r) => reportEmail({ theme: 'light', name: 'Sam Lee', summary: summarize(r.base, r.crawl, r.live), link: 'https://hotelgrader.com/grade/?k=x' });
const monthly = (r) => {
  const snap = snapshotOf({ hotel: 'Test Hotel', city: 'Austin', state: 'TX' }, r);
  return snap && monthlyEmail({ name: 'Sam Lee', snap, prev: null, changes: { first: true, items: [], since: '' }, tip: null, link: 'https://hotelgrader.com/grade/', unsubscribe: 'https://hotelgrader.com/api/unsubscribe', postal: '', month: new Date('2026-12-01T12:00:00Z') });
};

test('a full grade goes out as a plain letter', () => {
  const m = report(full());
  for (const s of [m.subject, m.html, m.text]) assert.doesNotMatch(s, /partial/i);
  assert.match(m.subject, /\(\d+\/100\) on hotelgrader$/);
  assert.match(m.html, /Confidence: High\. Based on \d+% of the assessment/);
});

test('a partial grade says so in the subject, the preview line, the email and the plain text', () => {
  const m = report(turnedAway());
  assert.match(m.subject, /\(\d+\/100, partial\) on hotelgrader$/);
  assert.match(m.html, /\(partial grade\)/);
  assert.match(m.html, />partial grade<\/span>/);
  assert.match(m.text, /Partial grade: [A-F][+-]?, \d+ out of 100/);
  for (const s of [m.html, m.text]) {
    assert.match(s, /Partial grade\./);
    assert.match(s, /your website didn(’|&rsquo;|&#8217;|&#39;|')t answer our scanner, or turned it away/);
    assert.match(s, /% of the grade, so the letter rests on the rest and could move either way/);
  }
});

test('a part that went mostly unread shows no score', () => {
  const r = turnedAway();
  const s = summarize(r.base, r.crawl, r.live);
  const unread = s.sections.filter((x) => x.seen < 50);
  assert.ok(unread.length > 0);
  for (const x of unread) assert.equal(x.score, null, x.name);
  for (const x of s.sections.filter((y) => y.seen >= 50)) assert.ok(x.score >= 0, x.name);
  const m = report(r);
  assert.match(m.html, /mostly unread/);
  assert.match(m.text, /pts\): mostly unread/);
  assert.doesNotMatch(m.html, /null|undefined|NaN/);
});

test('a hotel we couldn’t grade gets no letter', () => {
  const s = summarize(thin().base, null, thin().live);
  assert.equal(s.graded, false);
  const m = report(thin());
  assert.doesNotMatch(m.subject, /\/100/);
  assert.match(m.html, /Not enough evidence for a grade yet/);
  assert.doesNotMatch(m.html, /Partial grade|Confidence:/);
});

test('the monthly email marks a partial grade too, and is not sent without a grade', () => {
  assert.doesNotMatch(monthly(full()).html, /partial/i);
  const m = monthly(turnedAway());
  assert.match(m.subject, /\(partial grade\)$/);
  for (const s of [m.html, m.text]) assert.match(s, /Partial grade: we couldn(’|&#39;|')t read .+ this month/);
  assert.equal(monthly(thin()), null);
});

test('a partial grade never goes on the outreach list', () => {
  const row = (r) => outreachRow({ hotel: 'Test Hotel', city: 'Austin', state: 'TX' }, r, { secret: 'test', campaign: 'c' });
  assert.equal(row(turnedAway()).status, 'partial-grade');
  assert.equal(row(turnedAway()).fix1, undefined);
  assert.equal(row(thin()).status, 'not-graded');
  assert.ok(['ready', 'no-safe-fix'].includes(row(full()).status));
});

test('the monthly email goes only to people who ticked the box themselves', () => {
  const person = (country, box) => ({ country, hotels: [{ key: 'h' }], unsubscribed: false, consent: box && consentFrom({ ...box, at: '2027-01-02T00:00:00Z', source: 'gate', country }) });
  for (const country of ['US', 'GB', 'CA', '']) {
    assert.equal(eligible(person(country, { optIn: true, explicit: true })), true, country);
    assert.equal(eligible(person(country, { optIn: true, explicit: false })), false, `${country}: ticked, but not by them`);
    assert.equal(eligible(person(country, { optIn: false, explicit: true })), false, `${country}: left empty`);
    assert.equal(eligible(person(country, null)), false, `${country}: never saw the box`);
  }
  assert.equal(eligible({ ...person('US', { optIn: true, explicit: true }), unsubscribed: true }), false);
  // A US contact from when the box started ticked there still counts, and is listed apart.
  const earlier = { ...person('US', null), consent: { monthly: true, explicit: false, country: 'US' } };
  assert.equal(eligible(earlier), true);
  assert.equal(eligibilityReason(earlier), 'opted in by default (US)');
  assert.equal(eligible({ ...earlier, country: 'GB' }), false);
});

test('the email’s rate chart always shows the hotel’s own rate, even when it is the dearest', () => {
  const r = full();
  const night = r.live.prices.nights[0];
  const others = ['Booking.com', 'Expedia.com', 'Priceline', 'Vio.com', 'Super.com', 'Agoda', 'Wego.com', 'Trip.com'].map((source, i) => ({ source, rate: 700 + i }));
  night.rates = [{ source: r.base.hotelName, rate: 900, official: true }, ...others];
  const s = summarize(r.base, r.crawl, r.live);
  assert.equal(s.prices.rows.length, 6);
  assert.equal(s.prices.rows.filter((x) => x.mine).length, 1);
  assert.equal(s.prices.max, 900);
  assert.match(report(r).html, /8 of 8 sites showed a lower rate than your own/);
  night.rates[0].rate = 650;
  assert.match(report(r).html, /No other site showed a lower rate than your own/);
});

test('a name in an email is never a link, and never turned away', () => {
  assert.equal(unlinked('Mary St.John'), 'Mary St. John');
  assert.equal(unlinked('J.R. Quill'), 'J. R. Quill');
  assert.equal(unlinked('The St. Quillhaven Inn'), 'The St. Quillhaven Inn');
  assert.equal(unlinked('win.example.com'), 'win. example. com');
});
