// Comp set: exclusions, the relaxation ladder, ranking, confidence and why-picked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pickSet, signals, density, whyPicked } from '../shared/compset.mjs';
import { compSet } from '../shared/assess.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/halekulani-2026-12.json', import.meta.url), 'utf8'));

// A 4-star downtown hotel at a fixed point; 0.009° of latitude is about 1 km.
const own = { name: 'Hotel Example', lat: 30, lng: -97, hotelClass: 4, amenities: ['Pool', 'Bar', 'Fitness center'] };
let n = 0;
const h = (o = {}) => ({ name: `Hotel ${++n}`, token: `t${n}`, rating: 4.4, reviews: 900, hotelClass: 4, rate: 300, lat: 30 + (o.kmAway ?? 1) * 0.009, lng: -97, amenities: ['Pool', 'Bar'], ...o });
// Ten filler hotels within 3 km make the area read as a city.
const city = (extra = []) => [...Array.from({ length: 10 }, (_, i) => h({ hotelClass: 2, rate: 90, kmAway: 0.5 + i * 0.2 })), ...extra];

test('a dense city area with enough same-class hotels stops at the first rung: High confidence', () => {
  const peers = Array.from({ length: 6 }, (_, i) => h({ kmAway: 0.3 + i * 0.3, rate: 280 + i * 10 }));
  const set = pickSet(own, 300, city(peers));
  assert.equal(set.density, 'city');
  assert.equal(set.rung, 1);
  assert.equal(set.confidence, 'High');
  assert.equal(set.radiusKm, 3);
  assert.ok(set.ranked.every((x) => x.hotelClass === 4));
  assert.ok(set.ranked.length >= 5 && set.ranked.length <= 8);
});

test('condos, apartments and vacation rentals never enter a hotel’s set', () => {
  const peers = Array.from({ length: 5 }, () => h());
  const bad = [h({ name: 'Ocean Tower Condos' }), h({ name: 'Downtown Apartments' }), h({ name: 'Cozy Loft', type: 'vacation rental' })];
  const set = pickSet(own, 300, city([...peers, ...bad]));
  assert.ok(!set.ranked.some((x) => /condo|apartment|loft/i.test(x.name)));
});

test('hotels outside the city radius are left out while the set can be filled inside it', () => {
  const near = Array.from({ length: 5 }, (_, i) => h({ kmAway: 0.5 + i * 0.4 }));
  const far = h({ name: 'Far Away Hotel', kmAway: 8 });
  const set = pickSet(own, 300, city([...near, far]));
  assert.ok(!set.ranked.some((x) => x.name === 'Far Away Hotel'));
});

test('too few in class: the ladder widens to one star and the label drops', () => {
  const peers = [h({ hotelClass: 4 }), h({ hotelClass: 4.5 }), h({ hotelClass: 3 }), h({ hotelClass: 5 }), h({ hotelClass: 3.5 })];
  const set = pickSet(own, 300, city(peers));
  assert.ok(set.rung >= 3);
  assert.notEqual(set.confidence, 'High');
  assert.ok(set.ranked.some((x) => x.hotelClass === 3 || x.hotelClass === 5));
});

test('fewer than three comparable hotels is no comp set at all', () => {
  const lone = [h({ hotelClass: 4 }), h({ hotelClass: 4 })];
  assert.equal(pickSet({ ...own, lat: 10, lng: 10 }, 300, lone.map((x) => ({ ...x, lat: 10.01, lng: 10 }))), null);
});

test('a rural hotel looks up to 40 km out', () => {
  const r = { ...own, lat: 40, lng: -105 };
  const peers = Array.from({ length: 5 }, (_, i) => ({ ...h(), lat: 40 + (10 + i * 5) * 0.009, lng: -105 }));
  const set = pickSet(r, 300, peers);
  assert.equal(set.density, 'rural');
  assert.equal(set.radiusKm, 40);
  assert.equal(set.ranked.length, 5);
});

test('type match counts: a matching beachfront resort ranks first, and beats a non-resort at the same distance', () => {
  const resort = { ...own, name: 'Sea Breeze Beach Resort', amenities: ['Beach access', 'Pool'] };
  const peers = [
    h({ name: 'Downtown Business Hotel', kmAway: 0.4 }),
    h({ name: 'Grand Ocean Resort', amenities: ['Beach access', 'Pool'], kmAway: 1.5 }),
    h({ name: 'City Center Inn', kmAway: 0.5 }),
    h({ name: 'Harbor Hotel', kmAway: 1.8, amenities: ['Beach access'] }),
    h({ name: 'Palm Beachfront Resort', amenities: ['Beach access'], kmAway: 1.8 }),
  ];
  const set = pickSet(resort, 300, city(peers));
  const at = (name) => set.ranked.findIndex((x) => x.name === name);
  assert.equal(set.ranked[0].name, 'Grand Ocean Resort');
  assert.ok(at('Palm Beachfront Resort') < at('Harbor Hotel'));
  assert.match(set.ranked[0].why, /also resort, beachfront/);
});

test('Halekulani reads as beachfront from Google’s "Beach front" amenity and its description', () => {
  assert.equal(signals(fixture.live.prices.hotel).beachfront, true);
});

test('signals: "& Suites" isn’t all-suite; brands and extended stay are read from the name', () => {
  assert.equal(signals({ name: 'Hampton Inn & Suites Austin Downtown' }).suites, false);
  assert.equal(signals({ name: 'Hampton Inn & Suites Austin Downtown' }).branded, true);
  assert.equal(signals({ name: 'Embassy Suites by Hilton' }).suites, true);
  assert.equal(signals({ name: 'Residence Inn Austin' }).extended, true);
  assert.equal(signals({ name: 'Hotel Emma' }).branded, false);
});

test('why-picked reads like a GM would say it', () => {
  // The rate gap isn't here: the report works it out from the two rates it prints, so the words can't disagree with them.
  assert.equal(whyPicked(own, { hotelClass: 4, km: 0.42, rate: 310 }), '4-star, 0.4 km');
  assert.equal(whyPicked(own, { hotelClass: 4.5, km: 2.3, rate: 390 }), '4.5-star, 2 km');
});

test('density: eight or more listed hotels within 5 km is a city', () => {
  assert.equal(density(own, city()), 'city');
  assert.equal(density(own, []), 'rural');
  assert.equal(density({ ...own, name: 'Kona Beach Resort' }, []), 'resort');
});

test('the Halekulani fixture yields a labelled set with three ranks and a reason per hotel', () => {
  const c = compSet(fixture.base, fixture.live);
  assert.ok(c, 'set built');
  assert.ok(['High', 'Medium', 'Low'].includes(c.confidence));
  assert.ok(c.total_in_set >= 4);
  assert.ok(c.top_competitors.every((x) => typeof x.why === 'string' && x.why.length));
  assert.ok(c.rating_rank >= 1 && c.rating_rank <= c.total_in_set);
});

test('a luxury outlier with no peer at its rate still gets a set, labelled Low', () => {
  const c = compSet(fixture.base, fixture.live);
  assert.equal(c.confidence, 'Low');
  assert.equal(c.rung, 5);
  assert.ok(c.top_competitors.every((x) => x.hotel_class >= 4));
});

test('the last rung never reaches below a third of the hotel’s rate: no set beats a wrong one', () => {
  // A $960 hotel with two true peers and a field of budget hotels close by.
  const lux = { ...own, hotelClass: 5 };
  const peers = [h({ hotelClass: 5, rate: 380 }), h({ hotelClass: 5, rate: 430 })];
  const budget = Array.from({ length: 6 }, () => h({ hotelClass: 4, rate: 120 }));
  assert.equal(pickSet(lux, 960, city([...peers, ...budget])), null);
});

test('rental agencies and timeshare clubs are left out', () => {
  assert.equal(signals({ name: 'Real Select Vacations at the Ritz-Carlton Waikiki' }).lodging, true);
  assert.equal(signals({ name: 'Hilton Vacation Club The Modern Honolulu' }).lodging, true);
  assert.equal(signals({ name: 'The Ritz-Carlton Residences, Waikiki Beach' }).lodging, false);
});

import { townOf } from '../scanner/prices.mjs';
test('the town for the class search comes from what was typed, or the hotel’s address', () => {
  assert.equal(townOf({ city: 'San Antonio', state: 'TX' }), 'San Antonio, TX');
  assert.equal(townOf({}, '136 E Grayson St, San Antonio, TX 78215'), 'San Antonio, TX');
  assert.equal(townOf({}, '1 Lake Ave, Colorado Springs, CO 80906, United States'), 'Colorado Springs, CO');
  assert.equal(townOf({}, 'Somewhere'), '');
});

test('hotels of the same class from across town complete a set the neighbourhood couldn’t', () => {
  const lux = { ...own, hotelClass: 5 };
  const near = [h({ hotelClass: 5, rate: 380 }), h({ hotelClass: 5, rate: 430 }), ...Array.from({ length: 6 }, () => h({ hotelClass: 3, rate: 120 }))];
  assert.equal(pickSet(lux, 960, city(near)), null);
  const town = [h({ hotelClass: 5, rate: 700, kmAway: 12 }), h({ hotelClass: 5, rate: 820, kmAway: 18 })];
  const set = pickSet(lux, 960, city([...near, ...town]));
  assert.ok(set && set.ranked.length >= 3);
  assert.equal(set.confidence, 'Low');
});
