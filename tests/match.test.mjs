// The rules that decide "same phone number?" and "does this text name the hotel?" (shared/match.mjs). No real hotel is meant by any name here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assess } from '../shared/assess.mjs';
import { aboutHotel, forHotel, leadsHome, namedIn, namesHotel, ownResults, ownSite, profileIn, sameNumber, samePage } from '../shared/match.mjs';

const AT = 'Anytown ME';
const says = (text, name, place = AT) => namedIn(text, name, place);

test('a hotel is named by its full name, or by the short form people use', () => {
  for (const [name, text] of [
    ['The Marlow Hotel', 'Good choices are The Marlow Hotel and two others.'],
    ['The Marlow Hotel', 'Good choices are The Marlow and two others.'],
    ['The Marlow Hotel', 'Stay at **the Marlow Hotel** downtown.'],
    ['The Marlow', 'Marlow Inn? No: The Marlow, on the harbor.'],
    ['Halfmoon', 'Halfmoon — 4.6 stars, on the water.'],
    ['Hôtel Bellérive', 'The Hotel Bellerive is the oldest in town.'],
    ['The Juniper, a Paper Collection Hotel', 'The Juniper has the best breakfast.'],
    ['The Juniper Anytown - a PaperTree by Bigbrand Hotel', 'The Juniper is downtown.'],
    ['Kestrel Harborview Anytown Resort by Bigbrand', 'Kestrel Harborview is the largest.'],
    ['Hotel Quince at Pearl Yard', 'Hotel Quince sits in an old mill.'],
    ['Hotel Anytown', 'The grandest is Hotel Anytown, built in 1911.'],
    ['Cordwainer House', 'Cordwainer House is a former shoe factory.'],
    ['Harbor Lantern Inn & Spa', 'Families like the Harbor Lantern.'],
  ]) assert.equal(says(text, name) ?? 'unsure', name === 'Harbor Lantern Inn & Spa' ? 'unsure' : true, `${name} in “${text}”`);
});

test('a hotel that isn’t in the text is not named', () => {
  for (const [name, text] of [
    ['The Marlow Hotel', 'Good choices are Cordwainer House and Hotel Quince.'],
    ['Phoenix Hotel', 'The best hotels are Cordwainer House and Hotel Quince.'],
    ['Hotel Anytown', 'The best hotels in Anytown are Cordwainer House and Hotel Quince.'],
    ['Seaside Beach Bigbrand Resort', 'On Seaside Beach, try Hotel Quince.'],
    ['The Plaza Hotel', 'It has a small plaza with a fountain.'],
  ]) assert.equal(says(text, name), false, `${name} in “${text}”`);
});

test('the same words, not clearly as the hotel’s name: couldn’t tell', () => {
  for (const [name, text] of [
    ['The Plaza Hotel', 'All of these are a short walk from the Plaza.'],
    ['Phoenix Hotel', 'It is a direct flight from Phoenix.'],
    ['Ocean View Inn', 'Ask for a room with an ocean view.'],
    ['Crane Hotel Golf Resort & Spa', 'The Crane Hotel has 36 holes.'],
    ['ホテル', 'The best hotels are Cordwainer House and Hotel Quince.'],
    ['The Anytown Motel', 'Themed rooms in Maine | The Anytown Hotel'],
    ['The Marlow Hotel', ''],
  ]) assert.equal(says(text, name), null, `${name} in “${text}”`);
});

test('one phone number written two ways is one number', () => {
  assert.ok(sameNumber('+1 (505) 555-0142', '505-555-0142'));
  assert.ok(sameNumber('+15055550142,12', '(505) 555-0142'), 'an extension');
  assert.ok(sameNumber('+33 1 99 00 12 34', '01 99 00 12 34'), 'a country code in place of the zero');
  assert.ok(!sameNumber('(505) 555-0142', '(505) 555-0143'));
});

// The saved reading, with its names changed and its answer replaced.
const real = JSON.parse(readFileSync(new URL('./fixtures/halekulani-2026-12.json', import.meta.url)));
const copy = () => JSON.parse(JSON.stringify(real));
const ask = (name, text) => {
  const r = copy();
  r.base.hotelName = name;
  r.live.ai.records[0].response_text = text.padEnd(200, ' Rates change by season.');
  const a = assess(r.base, r.crawl, r.live);
  return { sample: a.ai.samples[0], check: a.functions.find((f) => f.key === 'ai').checks.find((c) => c.id === 'sample') };
};

test('the report says an assistant didn’t name the hotel only when it didn’t', () => {
  const yes = ask('The Marlow Hotel', 'The Marlow is the pick for a quiet stay.');
  assert.equal(yes.sample.mentioned, true);
  assert.equal(yes.check.earned, 1);
  assert.match(yes.check.observed, /^Named in the one answer we could read, to “.+[^.]”\. Another answer might not name you\.$/);
  const no = ask('The Marlow Hotel', 'Cordwainer House is the pick for a quiet stay.');
  assert.equal(no.sample.mentioned, false);
  // Left out of one answer is never held against a hotel: the same question can name it an hour later.
  assert.equal(no.check.earned, null);
  assert.match(no.check.observed, /^Not named in the one answer .+ this isn’t held against you\.$/);
  const unsure = ask('The Plaza Hotel', 'Cordwainer House is two blocks from the Plaza.');
  assert.equal(unsure.sample.valid, false);
  assert.match(unsure.sample.why, /couldn’t tell/);
  assert.equal(unsure.check.earned, null, 'nothing is scored');
});

test('a phone number is called different only when it is', () => {
  const flags = (listing, site, scripts = false) => {
    const r = copy();
    r.live.prices.hotel.phone = listing;
    r.crawl.contact.phones = site;
    r.crawl.inScripts = { ...r.crawl.inScripts, phone: scripts };
    return assess(r.base, r.crawl, r.live).identity.flags.filter((f) => /phone number/.test(f));
  };
  assert.deepEqual(flags('(505) 555-0142', ['+15055550142']), []);
  assert.deepEqual(flags('+33 1 99 00 12 34', ['0199001234']), []);
  assert.deepEqual(flags('(505) 555-0142', ['+150555501427']), [], 'an extension run into the number');
  assert.deepEqual(flags('(505) 555-0142', ['5055550143'], true), [], 'a script writes another number into the page');
  assert.deepEqual(flags('(505) 555-0142', ['5055550143', '5055550144', '5055550145', '5055550146']), [], 'the crawl keeps four, so one may be missing');
  assert.match(flags('(505) 555-0142', ['5055550143'])[0], /The tap-to-call number on your home page is different/);
  assert.match(flags('(505) 555-0142', ['5055550143', '5055550144'])[0], /tap-to-call numbers on your home page are different/);
});

test('a page on someone else’s site is not the hotel’s website', () => {
  for (const url of ['https://www.facebook.com/themarlow', 'http://instagram.com/themarlow', 'https://www.booking.com/hotel/us/marlow.html', 'https://linktr.ee/marlow', 'https://www.tripadvisor.com/Hotel_Review-1', '', null, 'marlow']) assert.equal(ownSite(url), '', String(url));
  for (const url of ['https://www.themarlow.com/', 'http://marlow.co.uk/rooms', 'themarlow.com', 'https://sites.google.com/view/marlow']) assert.equal(ownSite(url), url);
});

test('a profile is the hotel’s when its title opens with the hotel’s name', () => {
  const marlow = { hotel: 'The Marlow Hotel', city: 'Anytown', state: 'ME' };
  for (const t of ['The Marlow Hotel (@themarlow) • Instagram photos and videos', 'The Marlow Hotel | Anytown ME', 'The Marlow Hotel - Home']) assert.equal(namesHotel(t, marlow), true, t);
  for (const t of ['Cordwainer House | near The Marlow Hotel', 'Anytown Weddings: at The Marlow Hotel', 'Marlow Bank', '']) assert.equal(namesHotel(t, marlow), false, t);
  // A brand's page names every hotel it has, so the town has to be there.
  const flagged = { hotel: 'Bigbrand Anytown', city: 'Anytown', state: 'ME', flagged: true };
  assert.equal(namesHotel('Bigbrand Hotels & Resorts', flagged), false);
  assert.equal(namesHotel('Bigbrand Anytown | Anytown ME', flagged), true);
});

test('a search for the hotel gives its own profile, and not a neighbour’s, a post or a listing page', () => {
  const marlow = { hotel: 'The Marlow Hotel', city: 'Anytown', state: 'ME' };
  const r = (domain, title, link) => ({ domain, title, link });
  assert.deepEqual(profileIn([r('instagram.com', 'The Marlow Hotel (@themarlow) • Instagram photos and videos', 'https://www.instagram.com/themarlow/')], 'instagram.com', marlow)?.handle, 'themarlow');
  assert.equal(profileIn([r('facebook.com', 'The Marlow Hotel', 'https://www.facebook.com/marlowanytown/')], 'facebook.com', marlow)?.handle, 'marlowanytown');
  assert.equal(profileIn([r('facebook.com', 'Cordwainer House', 'https://www.facebook.com/cordwainer/'), r('facebook.com', 'The Marlow Hotel', 'https://www.facebook.com/groups/12/')], 'facebook.com', marlow), null);
  assert.equal(profileIn([r('facebook.com', 'The Marlow Hotel', 'https://www.facebook.com/marlowanytown/')], 'instagram.com', marlow), null);
  assert.equal(profileIn(null, 'facebook.com', marlow), null);
});

test('a profile’s link counts when it leads to either address of a site that forwards', () => {
  assert.equal(leadsHome(['https://marlowhotel.com/offers'], ['themarlow.com', 'marlowhotel.com']), true);
  assert.equal(leadsHome(['https://book.themarlow.com'], 'themarlow.com'), true);
  assert.equal(leadsHome(['https://linktr.ee/marlow'], ['themarlow.com', '']), null, 'a page of links we didn’t open');
  assert.equal(leadsHome(['https://www.booking.com/hotel/us/marlow.html'], ['themarlow.com']), false);
  assert.equal(leadsHome(['https://themarlow.com'], []), null, 'no site to compare with');
});

test('part of a hotel’s own name, said as a name, is likely the hotel', () => {
  assert.equal(says('Anytown Hotel Rooms | Hotel Quill', 'Marlow’s Quill Hotel'), null);
  assert.equal(says('The Quill Inn on the river', 'Marlow Quill Inn & Spa'), null);
  assert.equal(says('Quill pens and paper in Anytown', 'Marlow’s Quill Hotel'), false);
  assert.equal(says('A Group of Fine Hotels', 'Marlow’s Quill Hotel'), false);
});

test('a page that never names the hotel is somebody else’s', () => {
  const page = (said, more = {}) => ({ ok: true, rendered: 'html', host: 'group.example', title: 'A Group of Hotels', finalUrl: 'https://group.example/', said, instagram: 'thegroup', ...more });
  const about = (crawl, name = 'The Quill Hotel') => aboutHotel(crawl, name, 'Anytown, ME');
  assert.equal(about(page('a group of hotels in anytown and beyond')), false);
  assert.equal(about(page('welcome to the quill in anytown')), true);
  assert.equal(about(page('rooms by the river', { finalUrl: 'https://quillhotel.example/' })), true);
  // Two words on the page, one in the name.
  assert.equal(about(page('welcome to drift wood'), 'Driftwood Inn'), true);
  // A hotel named only for its town: the town will do.
  assert.equal(about(page('hotels in anytown and beyond'), 'The Anytown Hotel'), true);
  // Nothing to judge by.
  assert.equal(about(page('')), null);
  assert.equal(about(page('loading', { rendered: 'script' })), null);
  assert.equal(about({ ok: false }), null);

  const target = { hotel: 'The Quill Hotel', city: 'Anytown', state: 'ME' };
  const other = forHotel(page('a group of hotels in anytown and beyond'), target);
  assert.equal(other.ok, false);
  assert.equal(other.elsewhere, 'group.example');
  assert.equal(other.instagram, undefined);
  const mine = forHotel(page('welcome to the quill in anytown'), target);
  assert.equal(mine.ok, true);
  assert.equal(mine.said, undefined);
});

const HILTON = 'https://www.hilton.com/en/hotels/abcdehx-harbor-inn-exampleton/?id=1';
const SISTER = 'https://www.hilton.com/en/hotels/abchshx-harbor-inn-suites-exampleton/';

test('on a brand’s website, a link is the hotel’s own page unless its code or number is another’s', () => {
  const same = (a, b, name = 'Harbor Inn Exampleton') => samePage(a, b, name);
  assert.equal(same('https://www.hilton.com/en/hotels/abcdehx-harbor-inn-exampleton/rooms/', HILTON), true);
  assert.equal(same('https://www.hilton.com/en/hotels/abcdehx-old-name/', HILTON), true, 'the code stays when the name changes');
  assert.equal(same(SISTER, HILTON), false);
  const ihg = (code) => `https://www.ihg.com/sample/hotels/us/en/austin/${code}/hoteldetail`;
  assert.equal(same(`${ihg('abcde')}/rooms`, ihg('abcde')), true);
  assert.equal(same(ihg('abcfg'), ihg('abcde')), false, 'the town both share isn’t the code');
  assert.equal(same('https://www.hyatt.com/hyatt-regency/en-US/abcrs-hyatt-regency-exampleton', 'https://www.hyatt.com/en-US/hotel/georgia/hyatt-regency-exampleton/abcrs'), true, 'the old address and the new one');
  const bw = (n) => `https://www.bestwestern.com/en_US/book/hotel-rooms.${n}.html`;
  assert.equal(same('https://www.bestwestern.com/en_US/book/hotels-in-exampleton/harbor-inn/propertyCode.11085.html', bw(11085)), true);
  assert.equal(same(bw(11999), bw(11085)), false);
  assert.equal(same('https://all.accor.com/hotel/1234/index.fr.shtml', 'https://all.accor.com/hotel/1234/index.en.shtml'), true);
  assert.equal(same('https://all.accor.com/hotel/5678/index.en.shtml', 'https://all.accor.com/hotel/1234/index.en.shtml'), false);
  // No code to compare, or a renamed page: can't tell, so it's never called another hotel's.
  assert.equal(same('https://www.wyndhamhotels.com/marlow/exampleton/marlow-inn-by-wyndham/overview', 'https://www.wyndhamhotels.com/marlow/exampleton/marlow-inn/overview', 'Marlow Inn'), null);
  assert.equal(same(SISTER, 'https://www.hilton.com/'), null);
});

test('a sister hotel’s page doesn’t rank for this one, and finding only sisters isn’t a miss', () => {
  const row = (position, owner, link) => ({ position, owner, link, domain: 'hilton.com', title: 'Harbor Inn Exampleton' });
  const s = (...results) => ({ ok: true, found: true, brandRank: 1, results });
  const both = ownResults(s(row(1, 'you', SISTER), row(2, 'you', HILTON)), HILTON, 'Harbor Inn Exampleton');
  assert.deepEqual([both.brandRank, both.found, both.results[0].owner], [2, true, 'sister']);
  const only = ownResults(s(row(1, 'you', SISTER)), HILTON, 'Harbor Inn Exampleton');
  assert.deepEqual([only.brandRank, only.found], [null, null]);
  const own = s(row(1, 'you', SISTER));
  assert.equal(ownResults(own, 'https://harborinn.example/', 'Harbor Inn Exampleton'), own, 'an independent’s results are left alone');
});

test('a brand’s town guide is not another hotel’s page', () => {
  const own = 'https://www.marriott.com/en-us/hotels/abcde-harbor-inn/overview/';
  assert.equal(samePage('https://www.marriott.com/en-us/destinations/texas/austin.mi', own, 'Harbor Inn'), null);
  assert.equal(samePage('https://www.marriott.com/en-us/hotels/fghij-river-inn/overview/', own, 'Harbor Inn'), false);
  assert.equal(samePage('https://www.ihg.com/miami-florida', 'https://www.ihg.com/holidayinn/hotels/us/en/exampleton/abcde/hoteldetail', 'Harbor Inn'), null);
});
