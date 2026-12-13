// Property identity regression tests: the listing and the Maps place must be one hotel before a grade.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchIdentity, stripPlace, metres, domainOf } from '../scanner/identity.mjs';

const emmaListing = { name: 'Hotel Emma', lat: 29.4429, lng: -98.4795, link: 'https://www.thehotelemma.com/', phone: '(210) 448-8300' };
const emmaPlace = { name: 'Hotel Emma', lat: 29.4431, lng: -98.4793, website: 'https://thehotelemma.com/', phone: '+1 210-448-8300' };

test('the same hotel on the listing and the Maps place is confirmed', () => {
  assert.equal(matchIdentity(emmaListing, emmaPlace).status, 'confirmed');
});

test('a hotel with the same name in another town is a conflict', () => {
  const elsewhere = { ...emmaListing, lat: 40.7128, lng: -74.006 };
  const r = matchIdentity(elsewhere, emmaPlace);
  assert.equal(r.status, 'conflict');
  assert.equal(r.reason, 'too-far');
});

test('a sister property ("X by Brand") at a different address is a conflict', () => {
  const listing = { name: 'Halepuna Waikiki by Halekulani', lat: 21.2794, lng: -157.8318, link: 'https://www.halepuna.com/' };
  const place = { name: 'Halekulani', lat: 21.2777, lng: -157.8335, website: 'https://www.halekulani.com/' };
  assert.equal(matchIdentity(listing, place).status, 'conflict');
});

test('a renamed hotel at the same spot is confirmed only with the same website or phone', () => {
  const listing = { name: 'The Admiral Inn', lat: 43.2393, lng: -70.5935, link: 'https://www.admiralsinn.com/', phone: '207-646-7093' };
  const place = { name: 'Ogunquit Harbor Lodge', lat: 43.2394, lng: -70.5936, website: 'https://admiralsinn.com', phone: '' };
  assert.equal(matchIdentity(listing, place).status, 'confirmed');
  assert.equal(matchIdentity(listing, { ...place, website: 'https://other.com' }).status, 'conflict');
});

test('two different hotels in one building are not merged on distance alone', () => {
  const listing = { name: 'Courtyard Downtown', lat: 30.2672, lng: -97.7431, link: 'https://marriott.com/a', phone: '512-111-1111' };
  const place = { name: 'Residence Inn Downtown', lat: 30.2672, lng: -97.7431, website: 'https://hilton.com/b', phone: '512-222-2222' };
  assert.equal(matchIdentity(listing, place).status, 'conflict');
});

test('a missing Maps place leaves the hotel unverified, not confirmed', () => {
  assert.equal(matchIdentity(emmaListing, null).status, 'unverified');
});

test('a town typed into the hotel name is removed', () => {
  assert.equal(stripPlace('Hotel Emma San Antonio', 'San Antonio', 'TX'), 'Hotel Emma');
  assert.equal(stripPlace('Hotel Emma, San Antonio, TX', 'San Antonio', 'TX'), 'Hotel Emma');
  assert.equal(stripPlace('Hotel Emma', 'San Antonio', 'TX'), 'Hotel Emma');
  assert.equal(stripPlace('Honolulu', 'Honolulu', 'HI'), 'Honolulu');
  assert.equal(stripPlace('The Admiral’s Inn', 'Ogunquit', 'ME'), 'The Admiral’s Inn');
});

test('helpers', () => {
  assert.equal(domainOf('https://www.TheHotelEmma.com/rooms'), 'thehotelemma.com');
  assert.ok(metres(emmaListing, emmaPlace) < 50);
});
