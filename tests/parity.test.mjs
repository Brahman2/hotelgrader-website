// Rate parity regression tests. These run in the Netlify build (npm run build runs node --test first),
// so a wrong parity conclusion fails the deploy instead of reaching a hotel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parityRow, parityPenalty, assess } from '../shared/assess.mjs';
import { readFileSync } from 'node:fs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/halekulani-2026-12.json', import.meta.url), 'utf8'));

const night = (direct, others, extra = {}) => {
  const d = direct ? { source: 'Official site', official: true, ...direct } : null;
  const rates = [...(d ? [d] : []), ...others];
  return { night: '2027-01-05', kind: 'midweek', direct: d, rates, ...extra };
};

test('Hotel Emma: direct $645 against Booking.com $721 is never "in parity"', () => {
  const n = night({ rate: 645 }, [{ source: 'Booking.com', rate: 721 }, { source: 'Priceline', rate: 721 }]);
  const row = parityRow('Booking.com', n);
  assert.notEqual(row.status, 'in');
  assert.equal(row.status, 'direct-cheaper');
});

test('Expedia showing no rate is "ota-unavailable", not a match', () => {
  const n = night({ rate: 645 }, [{ source: 'Booking.com', rate: 721 }]);
  assert.equal(parityRow('Expedia', n).status, 'ota-unavailable');
});

test('no rate on the hotel’s own site is "direct-unavailable"', () => {
  const n = night(null, [{ source: 'Booking.com', rate: 721 }]);
  assert.equal(parityRow('Booking.com', n).status, 'direct-unavailable');
});

test('within $2 or 1% is in parity', () => {
  assert.equal(parityRow('Booking.com', night({ rate: 1051 }, [{ source: 'Booking.com', rate: 1050 }])).status, 'in');
  assert.equal(parityRow('Booking.com', night({ rate: 1000 }, [{ source: 'Booking.com', rate: 991 }])).status, 'in');
});

test('an OTA more than 1% below the hotel’s own site is "ota-cheaper"', () => {
  const row = parityRow('Expedia', night({ rate: 1000 }, [{ source: 'Expedia.com', rate: 920 }]));
  assert.equal(row.status, 'ota-cheaper');
  assert.ok(row.diff < 0);
});

test('taxes shown on one side only, with a tax-sized gap, is not comparable', () => {
  const n = night({ rate: 645, beforeTax: null }, [{ source: 'Booking.com', rate: 721, beforeTax: 645 }]);
  const row = parityRow('Booking.com', n);
  assert.equal(row.status, 'not-comparable');
  assert.equal(row.why, 'tax');
});

test('before-tax prices on both sides are compared before tax', () => {
  const n = night({ rate: 760, beforeTax: 645 }, [{ source: 'Booking.com', rate: 721, beforeTax: 645 }]);
  const row = parityRow('Booking.com', n);
  assert.equal(row.taxBasis, 'before-tax');
  assert.equal(row.status, 'in');
});

test('a gap over 25% with no room match is not comparable', () => {
  const row = parityRow('Booking.com', night({ rate: 1000 }, [{ source: 'Booking.com', rate: 650 }]));
  assert.equal(row.status, 'not-comparable');
  assert.equal(row.why, 'room');
});

test('the same room is matched across "2 Queen Beds" and "Two Queen Beds"', () => {
  const n = night(
    { rate: 300, rooms: [{ name: '2 Queen Beds', rate: 320 }, { name: 'King Suite', rate: 500 }] },
    [{ source: 'Booking.com', rate: 280, rooms: [{ name: 'Two Queen Beds Room', rate: 300 }] }],
  );
  const row = parityRow('Booking.com', n);
  assert.equal(row.basis, 'room');
  assert.equal(row.status, 'ota-cheaper');
  assert.equal(row.direct, 320);
});

test('only rows where both sides are priced count toward the parity score', () => {
  const a = assess(fixture.base, fixture.crawl, fixture.live);
  const par = a.prices?.parity;
  assert.ok(par, 'parity view present');
  const all = par.nights.flatMap((n) => n.channels);
  const scored = all.filter((c) => ['in', 'ota-cheaper', 'direct-cheaper'].includes(c.status));
  assert.equal(par.compared, scored.length);
  assert.ok(all.every((c) => c.status), 'every channel-night has a state');
});

// Hotel Trundle: its own rate showed on Google on some dates and not others. Missing on one date is
// availability, not a missing connection, so the report must not tell it to "get listed".
test('own rate missing on one priced night only is partial, with no "get listed" advice', () => {
  const live = structuredClone(fixture.live);
  const nights = live.prices.nights.filter((n) => n.ok && n.rates.length >= 3);
  assert.ok(nights.length >= 2, 'fixture has two priced nights');
  assert.ok(nights.every((n) => n.rates.some((r) => r.official)), 'fixture lists the official site on every night');
  nights[1].rates = nights[1].rates.filter((r) => !r.official);
  const a = assess(fixture.base, fixture.crawl, live);
  const chk = a.functions.find((f) => f.key === 'rates').checks.find((c) => c.id === 'direct-listed');
  assert.equal(chk.earned, 0.75);
  assert.ok(!a.priorities.some((p) => p.id === 'no-direct'));
});

test('own rate missing on every priced night is an investigation, not a verdict', () => {
  const live = structuredClone(fixture.live);
  for (const n of live.prices.nights) n.rates = n.rates.filter((r) => !r.official);
  const a = assess(fixture.base, fixture.crawl, live);
  const p = [...a.priorities, ...(a.morePriorities ?? [])].find((x) => x.id === 'no-direct');
  if (p) {
    assert.equal(p.type, 'investigate');
    assert.doesNotMatch(p.title, /get .*listed/i);
  }
  const chk = a.functions.find((f) => f.key === 'rates').checks.find((c) => c.id === 'direct-listed');
  // Two dates are a small sample and the cause can't be seen from outside, so it costs less than half the check.
  assert.equal(chk.earned, 0.4);
  assert.match(chk.observed, /We can’t tell which from outside/);
});

// Expedia's member price sits 10% below its public rate. Seen at The Jefferson and Hotel ZaZa in the
// December QA: exactly 10% below on Expedia, in parity elsewhere. Not a parity loss we can stand behind.
test('Expedia almost exactly 10% below is its member price: shown, not scored', () => {
  const row = parityRow('Expedia', night({ rate: 980 }, [{ source: 'Expedia.com', rate: 882 }]));
  assert.equal(row.status, 'not-comparable');
  assert.equal(row.why, 'member');
});

test('10% below on Booking.com is still a parity loss; the member rule is Expedia’s only', () => {
  assert.equal(parityRow('Booking.com', night({ rate: 980 }, [{ source: 'Booking.com', rate: 882 }])).status, 'ota-cheaper');
});

test('Expedia 12% below is a parity loss, not a member price', () => {
  assert.equal(parityRow('Expedia', night({ rate: 1000 }, [{ source: 'Expedia', rate: 880 }])).status, 'ota-cheaper');
});

test('a loss up to 18% counts at half weight; beyond 18% in full', () => {
  assert.equal(parityPenalty({ status: 'ota-cheaper', diff: -0.15 }), 0.5);
  assert.equal(parityPenalty({ status: 'ota-cheaper', diff: -0.18 }), 0.5);
  assert.equal(parityPenalty({ status: 'ota-cheaper', diff: -0.22 }), 1);
  assert.equal(parityPenalty({ status: 'in', diff: 0 }), 0);
  assert.equal(parityPenalty({ status: 'direct-cheaper', diff: 0.3 }), 0);
});

test('the parity score uses the weighted losses', () => {
  const live = structuredClone(fixture.live);
  const a0 = assess(fixture.base, fixture.crawl, live);
  const rows = a0.prices.parity.nights.flatMap((n) => n.channels).filter((c) => ['in', 'ota-cheaper', 'direct-cheaper'].includes(c.status));
  const want = 1 - rows.reduce((t, c) => t + parityPenalty(c), 0) / rows.length;
  const chk = a0.functions.find((f) => f.key === 'rates').checks.find((c) => c.id === 'parity');
  assert.ok(Math.abs(chk.earned - Math.max(0, Math.min(1, want))) < 1e-9);
});

const priced = (own, others) => {
  const f = JSON.parse(JSON.stringify(fixture));
  const n = f.live.prices.nights[0];
  const seller = (source, rate, beforeTax, more = {}) => ({ source, rate, beforeTax, total: null, totalBeforeTax: null, official: false, freeCancel: null, featured: false, rooms: [], ...more });
  n.rates = [seller('Official site', own[0], own[1], { official: true }), ...others.map((o) => seller(...o))];
  f.live.prices.nights = [n];
  return assess(f.base, f.crawl, f.live);
};

test('a parity loss says when the rates are before taxes and fees, and your own listed rate says when it includes them', () => {
  const a = priced([230, 200], [['Booking.com', 207, 180], ['Priceline', 212, 184]]);
  const p = a.priorities.find((x) => x.id === 'parity');
  assert.match(p.evidence, /^Before taxes and fees, Booking\.com was 10% below your site .*\$180 against your \$200\. Priceline was 8% below/);
  assert.equal(p.evidence.match(/taxes and fees/g).length, 1);
  const own = a.functions.find((f) => f.key === 'rates').checks.find((c) => c.id === 'direct-listed');
  assert.match(own.observed, /at \$230 on .*, with taxes and fees\.$/);
});

test('with no price before tax, nothing is said about taxes', () => {
  const a = priced([200, null], [['Booking.com', 180, null]]);
  assert.doesNotMatch(JSON.stringify([a.priorities.find((x) => x.id === 'parity').evidence, a.functions.find((f) => f.key === 'rates').checks.find((c) => c.id === 'direct-listed').observed]), /taxes/);
});

test('a small site is only called cheaper when taxes can’t explain the gap', () => {
  const same = (own) => ['Booking.com', 'Priceline'].map((x) => [x, ...own]);
  const leaks = (own, others) => priced(own, [...same(own), ...others]).prices.leakage.map((l) => l.source);
  assert.deepEqual(leaks([230, 200], [['Sample Stays', 200, null]]), [], 'taxes known on one side, and a tax-sized gap');
  assert.deepEqual(leaks([230, 200], [['Sample Stays', 200, 200]]), [], 'the same rate before tax');
  assert.deepEqual(leaks([230, 200], [['Sample Stays', 160, null]]), ['Sample Stays'], 'too wide to be taxes');
  assert.deepEqual(leaks([230, 200], [['Sample Stays', 207, 180]]), ['Sample Stays'], 'lower before tax as well');
  assert.deepEqual(leaks([230, null], [['Sample Stays', 200, null]]), ['Sample Stays'], 'taxes unknown on both sides: the prices as shown');
});

test('a shortened room name is read as the beds it stands for', () => {
  const n = night(
    { rate: 127, rooms: [{ name: '2QN MOBILITY ACCESS WITH TUB', rate: 127 }, { name: '2 QUEENS HEARING ACCESSIBLE', rate: 127 }] },
    [{ source: 'Booking.com', rate: 118, rooms: [{ name: 'King Room with Tub - Mobility Access', rate: 118 }, { name: 'Queen Room with Two Queen Beds - Hearing Accessible', rate: 127 }] }],
  );
  const row = parityRow('Booking.com', n);
  assert.equal(row.basis, 'room');
  assert.equal(row.room, '2 QUEENS HEARING ACCESSIBLE');
  assert.equal(row.status, 'in');
});

test('a hearing-accessible room isn’t matched with a mobility-accessible one', () => {
  const n = night({ rate: 140, rooms: [{ name: '1 KG HEARING ACCESSIBLE', rate: 140 }] }, [{ source: 'Booking.com', rate: 120, rooms: [{ name: 'King Room - Mobility Accessible', rate: 120 }] }]);
  assert.equal(parityRow('Booking.com', n).basis, 'lowest');
});

test('Expedia’s sister sites are leaks only when they undercut Expedia itself', () => {
  const live = structuredClone(fixture.live);
  const n = live.prices.nights.find((x) => x.ok && x.rates.some((r) => r.official));
  const own = n.rates.find((r) => r.official);
  const at = (source, share) => ({ source, official: false, rate: Math.round(own.rate * share), beforeTax: own.beforeTax ? own.beforeTax * share : null });
  n.rates = [own, at('Expedia', 0.93), at('Hotels.com', 0.93), at('Orbitz', 0.8), at('Super.com', 0.85)];
  live.prices.nights = [n];
  const names = assess(fixture.base, fixture.crawl, live).prices.leakage.map((l) => l.source);
  assert.deepEqual(names, ['Orbitz', 'Super.com']);
});

test('“lounge access” and “spa access” aren’t accessible rooms', () => {
  for (const [mine, theirs] of [['King Room with Lounge Access', 'Room, 1 King Bed, Accessible'], ['Accessible King Room', 'King Room with Spa Access'], ['Ski Access King Room', 'King Room - Accessible']]) {
    const n = night({ rate: 260, rooms: [{ name: mine, rate: 260 }] }, [{ source: 'Expedia', rate: 185, rooms: [{ name: theirs, rate: 185 }] }]);
    assert.equal(parityRow('Expedia', n).basis, 'lowest', `${mine} against ${theirs}`);
  }
});

test('outside the US and on a third stay, the same leakage rules hold and name the local booking sites', () => {
  const live = structuredClone(fixture.live);
  const n = (night, sister) => ({ ok: true, checkIn: night, kind: 'midweek', nights: 1, rates: [
    { source: 'Official site', official: true, rate: 200 }, { source: 'Expedia.co.uk', rate: 186 }, { source: 'Hotels.com', rate: sister },
    { source: 'Agoda', rate: 180 }, { source: 'Super.com', rate: 170 },
  ] });
  live.prices.nights = [n('2027-01-19', 186), n('2027-02-05', 186), n('2027-03-09', 150)];
  live.prices.currency = 'GBP';
  const a = assess({ ...fixture.base, city: 'London', state: 'UK' }, fixture.crawl, live);
  assert.deepEqual(a.prices.leakage.map((l) => [l.source, l.night]), [['Hotels.com', '2027-03-09'], ['Super.com', '2027-01-19']]);
  const p = [...a.priorities, ...(a.morePriorities ?? [])].find((x) => x.id === 'leakage');
  if (p) assert.match(p.evidence, /other than Booking\.com, Expedia and Agoda .+£150/);
});

test('a booking site’s country ending doesn’t hide it: "Expedia.mx" and "Booking.co.uk" are Expedia and Booking.com', () => {
  assert.equal(parityRow('Expedia', night({ rate: 1000 }, [{ source: 'Expedia.mx', rate: 900 - 40 }])).status, 'ota-cheaper');
  assert.equal(parityRow('Expedia', night({ rate: 1000 }, [{ source: 'Expedia.co.uk', rate: 1000 }])).listed, true);
  assert.equal(parityRow('Booking.com', night({ rate: 1000 }, [{ source: 'Booking.co.uk', rate: 1000 }])).listed, true);
  assert.equal(parityRow('Hotels.com', night({ rate: 1000 }, [{ source: 'Expedia.mx', rate: 1000 }])).listed, false);
});

test('sellers that only share a word stay apart', () => {
  assert.equal(parityRow('Hotels.com', night({ rate: 1000 }, [{ source: 'Hotels.nl', rate: 900 }])).listed, false);
  assert.equal(parityRow('Hotels.com', night({ rate: 1000 }, [{ source: 'Hotels.com', rate: 1000 }])).listed, true);
});
