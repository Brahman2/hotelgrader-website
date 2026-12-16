// The two-night weekend stay: dates, Google's stay totals, and parity judged on the whole stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleNights, rateRows } from '../scanner/prices.mjs';
import { parityRow } from '../shared/assess.mjs';

const dow = (s) => new Date(`${s}T00:00:00Z`).getUTCDay();
const gap = (a, b) => (new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000;

test('samples a Tuesday night and a Friday-to-Sunday weekend', () => {
  const [mid, wk] = sampleNights(new Date('2027-01-02T15:00:00Z'));
  assert.equal(mid.nights, 1);
  assert.equal(dow(mid.checkIn), 2);
  assert.equal(gap(mid.checkIn, mid.checkOut), 1);
  assert.equal(wk.kind, 'weekend');
  assert.equal(wk.nights, 2);
  assert.equal(dow(wk.checkIn), 5);
  assert.equal(dow(wk.checkOut), 0);
  assert.equal(gap(wk.checkIn, wk.checkOut), 2);
  assert.ok(gap('2027-01-02', wk.checkIn) >= 35);
});

test('a weekend whose Saturday falls in the holidays moves a week, even if Friday is clear', () => {
  // From 12 Nov 2027 the first Friday 35 days out is 17 Dec: clear itself, but Saturday the 18th is Christmas period.
  const [, wk] = sampleNights(new Date('2027-11-12T12:00:00Z'));
  assert.notEqual(wk.checkIn, '2027-12-17');
  assert.equal(dow(wk.checkIn), 5);
});

test('reads Google’s stay total beside the nightly rate, for the site and its rooms', () => {
  const rows = rateRows({
    featured_prices: [{
      source: 'Hotel Example', official: true,
      rate_per_night: { extracted_lowest: 310, extracted_before_taxes_fees: 270 },
      total_rate: { extracted_lowest: 620, extracted_before_taxes_fees: 540 },
      rooms: [{ name: 'King Room', rate_per_night: { extracted_lowest: 310 }, total_rate: { extracted_lowest: 620, extracted_before_taxes_fees: 540 } }],
    }],
    prices: [{ source: 'Booking.com', rate_per_night: { extracted_lowest: 300 } }],
  });
  const own = rows.find((r) => r.official);
  assert.equal(own.rate, 310);
  assert.equal(own.total, 620);
  assert.equal(own.totalBeforeTax, 540);
  assert.equal(own.rooms[0].total, 620);
  assert.equal(rows.find((r) => r.source === 'Booking.com').total, null);
});

const stay = (direct, others) => {
  const d = { source: 'Official site', official: true, ...direct };
  return { night: '2027-02-05', kind: 'weekend', nights: 2, direct: d, rates: [d, ...others] };
};

test('two-night stay: parity is judged on the whole stay when both sides give a total', () => {
  // The same nightly average shows, but the OTA's stay total is $40 lower: a parity loss.
  const row = parityRow('Booking.com', stay({ rate: 300, total: 600 }, [{ source: 'Booking.com', rate: 300, total: 560 }]));
  assert.equal(row.per, 'stay');
  assert.equal(row.direct, 600);
  assert.equal(row.rate, 560);
  assert.equal(row.status, 'ota-cheaper');
});

test('two-night stay: before-tax totals on both sides are compared before tax', () => {
  const row = parityRow('Expedia', stay({ rate: 340, total: 680, totalBeforeTax: 600 }, [{ source: 'Expedia', rate: 330, total: 660, totalBeforeTax: 600 }]));
  assert.equal(row.per, 'stay');
  assert.equal(row.taxBasis, 'before-tax');
  assert.equal(row.status, 'in');
});

test('two-night stay: a site with no total falls back to the nightly rate on both sides', () => {
  const row = parityRow('Priceline', stay({ rate: 300, total: 600 }, [{ source: 'Priceline', rate: 299 }]));
  assert.equal(row.per, 'night');
  assert.equal(row.direct, 300);
  assert.equal(row.status, 'in');
});

test('two-night stay: matched rooms use the rooms’ totals', () => {
  const row = parityRow('Booking.com', stay(
    { rate: 300, total: 600, rooms: [{ name: 'Two Queen Beds', rate: 320, total: 640 }] },
    [{ source: 'Booking.com', rate: 310, total: 620, rooms: [{ name: '2 Queen Beds', rate: 320, total: 700 }] }],
  ));
  assert.equal(row.basis, 'room');
  assert.equal(row.per, 'stay');
  assert.equal(row.direct, 640);
  assert.equal(row.status, 'direct-cheaper');
});

test('one-night stays are unchanged: totals are ignored', () => {
  const d = { source: 'Official site', official: true, rate: 300, total: 300 };
  const row = parityRow('Expedia', { night: '2027-01-19', kind: 'midweek', nights: 1, direct: d, rates: [d, { source: 'Expedia', rate: 270, total: 250 }] });
  assert.equal(row.per, 'night');
  assert.equal(row.rate, 270);
});
