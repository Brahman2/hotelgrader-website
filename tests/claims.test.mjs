// What the report may say about photos, bio links, speed and competitors' rates. Every hotel here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assess, compSet, ofLow, ownRate, siteCount } from '../shared/assess.mjs';
import { fixKit } from '../shared/fixkit.mjs';
import { leadsHome, siteOf } from '../shared/match.mjs';
import { photosFrom, readPhotos, siteImages, sizedPhoto, facePhoto } from '../shared/photos.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/halekulani-2026-12.json', import.meta.url), 'utf8'));
const copy = () => structuredClone(fixture);
const photo = (n, subject, issues = [], src = 'site', w = 1600) => ({ n, src, subject, issues, w, h: 900, url: `https://marlow.example/${n}.jpg`, note: '' });
const good = [photo(1, 'guest room'), photo(2, 'bathroom'), photo(3, 'exterior'), photo(4, 'lobby'), photo(5, 'dining')];
const withLook = (photos, skipped = []) => { const r = copy(); r.live.look = { ok: true, fetchedAt: '2026-12-20T10:00:00Z', photos, skipped, positioning: null }; return r; };
const run = (r) => assess(r.base, r.crawl, r.live);
const check = (a, fn, id) => a.functions.find((f) => f.key === fn).checks.find((c) => c.id === id);
const items = (r) => fixKit(run(r), { crawl: r.crawl, live: r.live, audit: r.base }).flatMap((k) => k.items);

test('portraits, old photos and food are never called weak', () => {
  const look = withLook([...good, photo(6, 'people', ['people block the view', 'too dark']), photo(7, 'history', ['blurry', 'dated decor', 'not this hotel']), photo(8, 'food or drink', ['tilted']), photo(9, 'neighborhood', ['washed out'])]);
  const a = run(look);
  assert.equal(check(a, 'media', 'quality').earned, 1);
  assert.ok(!a.priorities.some((p) => p.id === 'photo-quality'));
  assert.ok(!items(look).some((i) => i.id === 'photo-quality'));
  assert.equal(a.media.photos.find((p) => p.n === 7).issues.length, 0);
});

test('matters of taste, and moody lighting on the website, are not faults', () => {
  const { flawed } = readPhotos({ ok: true, photos: [photo(1, 'guest room', ['dated decor', 'awkward crop', 'heavy filter']), photo(2, 'lobby', ['too dark', 'watermark or text']), photo(3, 'lobby', ['too dark'], 'listing')] });
  assert.deepEqual(flawed.map((p) => [p.n, p.faults]), [[3, ['too dark']]]);
});

test('real faults are named with their photo, and a person is asked to look first', () => {
  const r = withLook([...good, photo(6, 'pool', ['blurry'], 'listing'), photo(7, 'guest room', ['cluttered'])]);
  const a = run(r);
  const c = check(a, 'media', 'quality');
  assert.match(c.observed, /An AI read marked 2 of the 7 photos .*listing photo 6 \(blurry\); website photo 7 \(cluttered\)\. It can be wrong/);
  const p = [...a.priorities].find((x) => x.id === 'photo-quality');
  if (p) { assert.equal(p.title, 'Look again at 2 photos'); assert.equal(p.confidence, 'Needs checking'); }
});

test('a hotel without a view isn’t told to photograph one', () => {
  const a = run(withLook(good));
  assert.deepEqual(a.media.missing, []);
  assert.equal(check(a, 'media', 'coverage').earned, 1);
  const noBath = withLook(good.map((p) => (p.subject === 'bathroom' ? photo(2, 'lobby') : p)));
  noBath.crawl.media = { ...noBath.crawl.media, kinds: {} };
  assert.match(check(run(noBath), 'media', 'coverage').observed, /^None of the 5 photos we read shows a bathroom\.$/);
  // The website has a photo file named for a bathroom: we didn't look at it, and the hotel plainly has one.
  noBath.crawl.media.kinds = { bathroom: 2 };
  const named = run(noBath);
  assert.deepEqual(named.media.missing, []);
  assert.equal(check(named, 'media', 'coverage').earned, 1);
  assert.match(check(named, 'media', 'coverage').observed, /show a guest room, the outside of the hotel and the shared spaces\. Your site has photo files named for a bathroom, so we don’t count that as missing\.$/);
  assert.equal(named.media.shows, 'a guest room, the outside of the hotel and the shared spaces');
});

test('a photo the read skipped is never taken as showing nothing', () => {
  const sent = Array.from({ length: 8 }, (_, i) => ({ src: 'listing', url: `https://marlow.example/${i}.jpg`, w: 1200, h: 800, bytes: 9 }));
  const all = (n) => Object.fromEntries(sent.slice(0, n).map((_, i) => [`photo_${i + 1}`, { subject: 'pool', issues: [], note: 'A pool.' }]));
  assert.equal(photosFrom(all(1), sent), null);
  assert.equal(photosFrom(undefined, sent), null);
  assert.deepEqual(photosFrom(all(6), sent).map((p) => p.n), [1, 2, 3, 4, 5, 6]);
  // An older reading, where the skipped ones were filled in as "other" with no note.
  const old = { ok: true, photos: [photo(1, 'lobby'), ...[2, 3, 4, 5, 6, 7].map((n) => ({ ...photo(n, 'other'), note: '' }))] };
  assert.equal(readPhotos(old).photos.length, 1);
  assert.equal(check(run(withLook(old.photos)), 'media', 'coverage').earned, null);
});

test('the reply rate says which reviews it counted', () => {
  const review = (days, reply = null) => ({ source: 'Google', rating: 5, when: '', days, text: 'Lovely.', reply });
  const r = withLook(good);
  const say = (reviews) => { r.live.reviews = { ok: true, reviews, fetchedAt: '2026-12-20T00:00:00Z' }; return check(run(r), 'reputation', 'responses').observed; };
  assert.equal(say([...[1, 2, 3].map((d) => review(d)), ...Array.from({ length: 12 }, () => review(14))]), 'None of the 12 newest reviews that are at least a week old has a reply.');
  assert.equal(say(Array.from({ length: 10 }, (_, i) => review(20, i < 1 ? 'Thank you.' : null))), '1 of the 10 newest reviews we read has a reply (10%).');
});

test('a narrow photo file is never a fault, and a wide one earns the check', () => {
  const small = [524, 531, 600, 581].map((w, i) => photo(i + 1, 'guest room', [], 'site', w));
  const look = { ok: true, photos: small, skipped: [] };
  assert.equal(siteImages(look, { sized: [] }).wide, false);
  assert.equal(siteImages(look, { sized: [{ url: 'https://marlow.example/hero.jpg', w: 1920, h: 1080 }] }).wide, true);
  const r = withLook(good.map((p) => ({ ...p, w: 640 })));
  r.crawl.media = { ...r.crawl.media, sized: [] };
  const c = check(run(r), 'media', 'site-images');
  assert.equal(c.earned, null);
  assert.match(c.observed, /The 5 photos we measured are up to 640 pixels across.*isn’t scored/);
  assert.ok(!items(r).some((i) => i.id === 'media.site-images'));
});

test('a photo too heavy for a phone is a fault in the report and a job in the note', () => {
  const r = withLook(good, [{ n: 9, src: 'site', reason: 'too-heavy', bytes: 6.2 * 1048576, w: 5200, url: 'https://marlow.example/lobby%20wide.jpg' }]);
  r.crawl.media = { ...r.crawl.media, sized: [] };
  const c = check(run(r), 'media', 'site-images');
  assert.ok(c.earned > 0 && c.earned < 1);
  assert.equal(c.observed, '1 photo on your site is over 4.5 MB, which slows the page on a phone.');
  const i = items(r).find((x) => x.id === 'media.site-images');
  if (i) assert.match(i.saw, /^On our site, one photo is over 4\.5 MB: lobby wide\.jpg \(6\.2 MB\)\.$/);
});

test('Google’s photos are fetched at a size that can always be read', () => {
  assert.equal(sizedPhoto('https://lh3.googleusercontent.com/p/AF1Qip=s10000', 1200), 'https://lh3.googleusercontent.com/p/AF1Qip=w1200');
  assert.equal(sizedPhoto('https://lh5.googleusercontent.com/p/AF1Qip=w287-h192-n-k-no', 1200), 'https://lh5.googleusercontent.com/p/AF1Qip=w1200');
  assert.equal(sizedPhoto('https://lh3.googleusercontent.com/gps-cs-s/AB12', 1200), 'https://lh3.googleusercontent.com/gps-cs-s/AB12=w1200');
  assert.equal(sizedPhoto('https://marlow.example/a.jpg?w=300', 1200), 'https://marlow.example/a.jpg?w=300');
});

test('a slow lab test is not a job when real visitors get the page fast', () => {
  const r = copy();
  r.live.speed = { ok: true, fetchedAt: '2026-12-20T10:00:00Z', mobile: { score: 41, lcp: 11800 }, desktop: { score: 80 }, field: { overall: 'FAST', origin: false, lcp: { value: 2000 } } };
  assert.ok(!run(r).priorities.some((p) => p.id === 'mobile-speed'));
  assert.ok(!items(r).some((i) => i.id === 'mobile-speed'));
  r.live.speed.field.origin = true; // the whole site's record says little about this page
  assert.ok(items(r).some((i) => i.id === 'mobile-speed'));
});

test('a bio link to a page of links is not held against the hotel', () => {
  assert.equal(siteOf('https://book.marlow.co.uk/x?y=1'), 'marlow.co.uk');
  assert.equal(leadsHome(['https://www.marlow.example/stay'], 'marlow.example'), true);
  assert.equal(leadsHome(['https://linktr.ee/themarlow'], 'marlow.example'), null);
  assert.equal(leadsHome(['https://linktr.ee/themarlow', 'https://book.marlow.example'], 'marlow.example'), true);
  assert.equal(leadsHome(['https://www.booking.com/hotel/x'], 'marlow.example'), false);
  assert.equal(leadsHome([], 'marlow.example'), false);
  assert.equal(leadsHome(['https://hotel.co.uk'], 'marlow.co.uk'), false);
});

test('a competitor’s rate gap is worked out from the two rates in the table', () => {
  const a = run(copy());
  const you = a.choice.rows.find((r) => r.you);
  for (const r of a.choice.rows.filter((x) => !x.you && x.rate != null && you.rate != null)) {
    const gap = Math.round(Math.abs(r.rate / you.rate - 1) * 100);
    if (gap > 5) assert.match(r.why, new RegExp(`${gap}% ${r.rate > you.rate ? 'above' : 'below'} your rate$`), r.name);
    else assert.match(r.why, /about your rate$/, r.name);
  }
});

test('the summary quotes what we saw, in a sentence or two', () => {
  for (const f of run(copy()).summary.findings) {
    assert.ok(f.saw.length > 10 && /[.!?”)]$/.test(f.saw), f.saw);
    assert.ok(f.saw.split(/(?<=[.!?])\s/).length === 1 || f.saw.length <= 172, f.saw);
  }
});

test('booking sites are counted one way, on the scan screen and in the report', () => {
  const rates = [
    { source: 'Booking.com', rate: 193 }, { source: 'trivago DEALS', rate: 180 }, { source: 'trivago.com', rate: 181 },
    { source: 'Expedia.com', rate: 208 }, { source: 'Hotelscombined.com', rate: 190 }, { source: 'The Marlow Hotel', rate: 210 },
  ];
  const mine = ownRate(rates, ['The Marlow Hotel']);
  assert.equal(mine.rate, 210);
  assert.equal(siteCount(rates.filter((r) => r !== mine)), 4, 'trivago once, and the hotel’s own site not at all');
  assert.equal(ownRate(rates.slice(0, 5), ['The Marlow Hotel']), null);
  const r = copy();
  for (const n of r.live.prices.nights) n.rates = rates.filter((x) => x !== mine).map((x) => ({ ...x }));
  const a = run(r);
  assert.match(check(a, 'rates', 'bookable').observed, /^4 booking sites showed a rate .+, but your own site didn’t\.$/);
  assert.match(check(a, 'profiles', 'otas').observed, /^Booking\.com and Expedia showed a rate for you, and so did 2 other sites .+ sampled\.$/, 'Hotelscombined isn’t Hotels.com');
  assert.equal(a.prices.others, 4);
});

test('a town search credits a hotel found in the regular results, and never says “not found” twice', () => {
  const list = ['Aspen House', 'Birch Hotel', 'Cedar Inn', 'Dove Hotel', 'Elm Lodge', 'Fern Hotel'].map((name, i) => ({ position: i + 1, name, hotelClass: 5, rating: 4.4 }));
  const web = (position) => ({ ok: true, kind: 'web', query: 'best hotels in Honolulu', readable: true, results: [{ position, title: 'Halekulani Hotel Honolulu', link: 'https://www.halekulani.com/', domain: 'halekulani.com', owner: 'you' }] });
  const with_ = (...readings) => { const r = copy(); r.live.market = { asked: [], readings: [{ ok: true, kind: 'hotels', query: 'hotels in Honolulu, HI', list }, ...readings] }; return check(run(r), 'discovery', 'non-brand'); };
  assert.equal(with_().earned, 0);
  assert.equal(with_().observed.match(/not among|None of/g).length, 1);
  assert.equal(with_(web(6)).earned, 0.6);
  assert.equal(with_(web(2)).earned, 0.9);
  assert.match(with_(web(6)).observed, /Your own site is #6 in the regular results for “best hotels in Honolulu”/);
});

test('a hotel that was closed, sold out or filed under rentals isn’t marked down for missing the town’s hotel list', () => {
  const list = ['Aspen House', 'Birch Hotel', 'Cedar Inn', 'Dove Hotel', 'Elm Lodge', 'Fern Hotel'].map((name, i) => ({ position: i + 1, name, token: `t${i}`, hotelClass: 3, rating: 4.4 }));
  const at = (change, extra = {}) => { const r = copy(); r.live.market = { asked: [], readings: [{ ok: true, kind: 'hotels', query: 'hotels in Anytown', list, ...extra }] }; change(r.live.prices); return check(run(r), 'discovery', 'non-brand'); };
  const empty = (n) => { n.rates = []; n.rooms = []; };
  const [first, second] = fixture.live.prices.nights.map((n) => n.checkIn);
  assert.equal(at(() => {}, { night: first }).earned, 0, 'on sale and not listed still counts');
  assert.equal(at((p) => empty(p.nights[0]), { night: first }).earned, null);
  assert.match(at((p) => empty(p.nights[0]), { night: first }).observed, /sold out or closed, so this isn’t scored/);
  assert.equal(at((p) => empty(p.nights[0]), { night: second }).earned, 0, 'only the night of the list matters');
  assert.equal(at((p) => empty(p.nights[0])).earned, 0, 'with no matching night, every stay has to be empty');
  const all = at((p) => p.nights.forEach(empty), { night: '2020-01-01' });
  assert.equal(all.earned, null);
  assert.match(all.observed, /on the nights we checked either/);
  assert.equal(at((p) => { p.nights = p.nights.slice(0, 1); p.nights.forEach(empty); }, { night: '2020-01-01' }).earned, 0, 'one empty night that isn’t the list’s says too little');
  const rental = at((p) => { p.hotel.token = 'condo'; }, { night: first, rentals: ['condo'] });
  assert.equal(rental.earned, null);
  assert.match(rental.observed, /vacation rentals/);
  assert.equal(at((p) => { p.hotel.token = 'condo'; }, { night: first, rentals: ['other'] }).earned, 0);
});

test('one old booking link reads as one', () => {
  const r = copy();
  r.crawl.booking = { ...r.crawl.booking, buttons: 3, staleCount: 1, stale: [{ url: 'https://x.example/', text: 'Winter offer', pastDate: '2025-01-04' }] };
  assert.match(run(r).priorities.find((p) => p.id === 'stale-buttons').evidence, /^1 of 3 booking links on your home page carries a check-in date that has already passed: “Winter offer” \(Jan 4, 2025\)\.$/);
  r.crawl.booking.buttons = 1;
  assert.match(run(r).priorities.find((p) => p.id === 'stale-buttons').evidence, /^The booking link on your home page carries/);
  Object.assign(r.crawl.booking, { buttons: 3, staleCount: 2 });
  assert.match(run(r).priorities.find((p) => p.id === 'stale-buttons').evidence, /^2 of 3 .+ passed, such as “Winter offer” \(Jan 4, 2025\)\.$/);
});

test('the photo beside the name is the hotel’s front when the listing has one', () => {
  const live = { prices: { ok: true, hotel: { images: ['https://lh3.googleusercontent.com/first=s287-w287-h192-n-k-no-v1'] } } };
  assert.equal(facePhoto(live), 'https://lh3.googleusercontent.com/first=w480');
  const front = { n: 3, src: 'listing', subject: 'exterior', url: 'https://lh3.googleusercontent.com/front=w1200', issues: [] };
  assert.equal(facePhoto({ ...live, look: { ok: true, photos: [front] } }), 'https://lh3.googleusercontent.com/front=w480');
  assert.equal(facePhoto({ ...live, look: { ok: true, photos: [{ ...front, issues: ['blurry'] }] } }), 'https://lh3.googleusercontent.com/first=w480');
  assert.equal(facePhoto({ ...live, look: { ok: true, photos: [{ ...front, src: 'site' }] } }), 'https://lh3.googleusercontent.com/first=w480', 'a website photo may be of anything');
  for (const none of [null, {}, { prices: { ok: false } }, { prices: { ok: true, hotel: { images: ['javascript:alert(1)'] } } }]) assert.equal(facePhoto(none), '');
});

// ---------- what we couldn't see is never held against a hotel ----------

const id = (a, x) => a.priorities.find((p) => p.id === x);
const noOwnRate = () => {
  const r = copy();
  for (const n of r.live.prices.nights) n.rates = n.rates.filter((x) => !x.official && !/halekulani/i.test(x.source));
  // Each neighbour's own rate for the same night.
  r.live.rivals = { ok: true, checkIn: r.live.prices.nights[0].checkIn, hotels: compSet(r.base, r.live).top_competitors.map((h, i) => ({ name: h.name, rate: 400 + i * 10, source: h.name, own: true })) };
  return r;
};

test('without the hotel’s own rate, prices are listed and not compared, and the confidence line says so', () => {
  const a = run(noOwnRate());
  assert.equal(check(a, 'rates', 'parity').earned, null);
  assert.match(a.confidence.why, /Rate parity is the exception: your own price didn’t show, so we couldn’t check it\.$/);
  for (const r of a.choice.rows.filter((x) => !x.you)) assert.doesNotMatch(r.why ?? '', /your rate/);
  assert.match(a.choice.verdict, /Your own site’s rate didn’t show for that night, so there is no like-for-like price comparison\. .+ showed you at \$[\d,]+; the \d hotels we could price showed \$[\d,]+ to \$[\d,]+\./);
  assert.doesNotMatch(run(copy()).confidence.why, /Rate parity is the exception/);
});

test('a listing that links to a social page is told apart from one with no link', () => {
  const r = copy();
  r.live.prices.hotel.link = 'https://www.facebook.com/themarlow';
  delete r.live.gbp.website;
  r.crawl = null;
  const a = run(r);
  assert.equal(check(a, 'booking', 'site-linked').earned, 0);
  assert.equal(check(a, 'booking', 'site-linked').observed, 'Your profile links to facebook.com, not to a website of your own.');
  assert.equal(a.identity.elsewhere, 'facebook.com');
  assert.equal(id(a, 'gbp-basics').title, 'Point your Google profile at your own website');
  const note = fixKit(a, { crawl: null, live: r.live, audit: r.base }).flatMap((k) => k.items).find((i) => i.id === 'gbp-basics');
  assert.equal(note.saw, 'Our Google profile links to facebook.com, not to a website of our own.');
  assert.doesNotMatch(JSON.stringify(a), /Links to facebook\.com/);
});

test('on a page built by script, a missing tag proves nothing', () => {
  const r = copy();
  Object.assign(r.crawl, { rendered: 'script', description: '', viewport: false, og: { title: '', image: '', description: '' }, title: 'Loading' });
  const a = run(r);
  for (const [f, c] of [['booking', 'mobile-ready'], ['discovery', 'meta-desc'], ['discovery', 'og'], ['brand', 'name-in-title']]) assert.equal(check(a, f, c).earned, null, `${f}.${c}`);
  // On an ordinary page the same gaps are real.
  const plain = copy();
  Object.assign(plain.crawl, { description: '', viewport: false, og: { title: '', image: '', description: '' }, title: 'Rooms by the sea' });
  const b = run(plain);
  for (const [f, c] of [['booking', 'mobile-ready'], ['discovery', 'meta-desc'], ['discovery', 'og'], ['brand', 'name-in-title']]) assert.equal(check(b, f, c).earned, 0, `${f}.${c}`);
});

test('a sitemap that didn’t answer isn’t scored', () => {
  const r = copy();
  r.crawl.sitemap = { found: false, urls: 0, url: 'https://marlow.example/sitemap.xml', unsure: true };
  assert.equal(check(run(r), 'discovery', 'crawlable').earned, null);
  r.crawl.sitemap.unsure = false;
  assert.equal(check(run(r), 'discovery', 'crawlable').earned, 0.5);
});

test('an Instagram account whose posts came back undated, or not at all, isn’t called quiet', () => {
  const at = '2026-12-20T10:00:00Z';
  const social = (over) => ({ ok: true, checkedAt: at, instagram: { ok: true, checkedAt: at, username: 'themarlow', url: '', followers: 1, private: false, links: [], posts90: 0, lastPost: null, postsRead: 0, ...over }, facebook: null });
  for (const [seen, say] of [[8, /came back without dates we could read/], [0, /no posts came back this scan/]]) {
    const r = copy();
    r.live.social = social({ postsSeen: seen });
    const c = check(run(r), 'social', 'current');
    assert.equal(c.earned, null);
    assert.match(c.observed, say);
  }
  const r = copy();
  r.live.social = social({ postsSeen: 12, postsRead: 12, posts90: 1, lastPost: '2026-12-19T10:00:00Z' });
  assert.match(check(run(r), 'social', 'current').observed, /last posted .+ with 1 post in the last 90 days and 1 follower\.$/);
});

test('an accessibility link we may have missed is not called missing', () => {
  const r = copy();
  r.crawl.access = { ...r.crawl.access, link: '', linkText: '', pageRead: false, terms: [] };
  assert.equal(run(r).access.page.unsure, false);
  r.crawl.inScripts = { access: true };
  assert.equal(run(r).access.page.unsure, true);
});

test('a hotel’s place in a list is its own, not that of a similar name above it', () => {
  const names = ['Birch Hotel & Suites Anytown', 'Aspen House', 'Cedar Inn', 'Birch Hotel', 'Dove Hotel', 'Elm Lodge'];
  const list = names.map((name, i) => ({ position: i + 1, name, hotelClass: 3, rating: 4.2, reviews: 100 }));
  const r = copy();
  r.base.hotelName = 'Birch Hotel';
  r.live.prices.hotel.name = 'Birch Hotel';
  r.live.market = { asked: [], readings: [{ ok: true, kind: 'hotels', query: 'hotels in Anytown', list }] };
  assert.match(check(run(r), 'discovery', 'non-brand').observed, /#4|4th|4 of/);
});

test('one of something reads as one', () => {
  const r = copy();
  Object.assign(r.live.prices.hotel, { reviews: 1, rating: 5 });
  const a = run(r);
  assert.match(check(a, 'reputation', 'google-rating').observed, /^5\.0 stars from 1 review\.$/);
  assert.doesNotMatch(JSON.stringify(a.functions), /\b1 (reviews|followers|times|months|sites|photos)\b/);
});

test('a tag that is there but empty is called empty, not missing', () => {
  const r = copy();
  Object.assign(r.crawl, { description: '', og: { title: '', image: '', description: '' }, blankTags: ['description', 'og:title'] });
  const a = run(r);
  assert.equal(check(a, 'discovery', 'meta-desc').observed, 'The meta description on the home page is empty.');
  assert.equal(check(a, 'discovery', 'og').observed, 'The sharing (Open Graph) tags on the home page are empty.');
  const notes = JSON.stringify(fixKit(a, { crawl: r.crawl, live: r.live, audit: r.base }));
  assert.match(notes, /The home page’s meta description is empty\./);
  assert.doesNotMatch(notes, /has no meta description|has no Open Graph/);
});

test('low reviews without a reply are counted in words that fit', () => {
  assert.deepEqual([[3, 3], [2, 2], [1, 1], [3, 1]].map(([low, lowUnanswered]) => ofLow({ low, lowUnanswered })), ['All 3', 'Both', 'The one', '1 of the 3']);
});

test('a few dated files don’t speak for all of a site’s photos', () => {
  const aged = (over) => { const r = copy(); Object.assign(r.crawl.media, { medianDate: '2022-10-15', medianMonths: 50, ...over }); return check(run(r), 'media', 'file-age'); };
  assert.equal(aged({ placed: 40, dated: 12 }).earned, null);
  assert.match(aged({ placed: 40, dated: 12 }).observed, /^Only 12 of the 40 photo files we looked at carry a date/);
  assert.match(aged({ placed: 40, dated: 0, medianDate: '', medianMonths: null }).observed, /^None of the photo files/);
  assert.match(aged({ placed: 40, dated: 30 }).observed, /^Of the 30 photo files on your site that carry a date, half are from October 2022 or earlier, 50 months ago\./);
  assert.ok(aged({ placed: 40, dated: 30 }).earned < 0.5);
});

test('a finding outside the grade is never given a value in it', () => {
  const p = run(copy()).priorities.find((x) => x.id === 'leakage');
  assert.ok(p, 'the fixture has rate leakage');
  assert.equal(p.graded, false);
  assert.match(p.evidence, /It isn’t part of your grade\.$/);
  assert.ok(run(copy()).priorities.filter((x) => x.id !== 'leakage').every((x) => x.graded === undefined));
});

test('when the listed website opens a page about something else, nothing on it is held against the hotel', () => {
  const r = copy();
  r.crawl = { ok: false, elsewhere: 'group.example', error: 'the page it opened, on group.example, never names your hotel', url: 'https://old.example/', fetchedAt: '2026-12-22T00:00:00Z' };
  const a = run(r);
  const web = a.functions.flatMap((f) => f.checks).filter((c) => /group\.example/.test(c.observed));
  assert.ok(web.length >= 6, 'the website checks say why they were left out');
  assert.ok(web.every((c) => c.earned == null));
  assert.match(a.siteNote, /opened a page on group\.example that never names your hotel/);
  assert.notEqual(a.gradeState, 'full');
  assert.ok(!a.priorities.some((p) => ['schema', 'title', 'booking-links', 'signup', 'video'].includes(p.id)), a.priorities.map((p) => p.id).join(' '));
});
