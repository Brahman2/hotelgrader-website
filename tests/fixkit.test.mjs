// The notes a GM forwards: right person, right facts, short enough to send, and nothing in them we didn't see.
// Every hotel here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assess } from '../shared/assess.mjs';
import { FIXES } from '../shared/checks.mjs';
import { fixKit } from '../shared/fixkit.mjs';
import { freshSample } from '../src/data/sample.mjs';

const LINK = 'https://hotelgrader.com/grade/?hotel=Example%20Harbor%20Hotel&city=Anytown&state=ME&k=0123456789abcdef0123456789abcdef';
const SITE = 'https://www.exampleharbor.example';
const SCAN = '2026-12-12T18:00:00Z';
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();

// ---------- made-up hotels ----------

const rate = (source, price, more = {}) => ({ source, rate: price, beforeTax: price, total: null, totalBeforeTax: null, official: false, freeCancel: true, featured: false, rooms: [], ...more });
const review = (rating, reply = 'Thank you', days = 30) => ({ source: 'Google', rating, when: 'a month ago', days, text: 'A guest wrote this.', reply: reply ? { when: '', text: reply } : null });

/** An independent hotel with nothing to fix. Each test below breaks something on it. */
function wellKept() {
  const night = (kind, checkIn, checkOut, nights) => ({
    kind, checkIn, checkOut, nights, ok: true, error: '', rooms: [], searches: 1,
    rates: [rate('Example Harbor Hotel', 280, { official: true }), rate('Booking.com', 280), rate('Expedia', 280), rate('Priceline', 281), rate('Agoda', 285)],
  });
  const subjects = ['guest room', 'bathroom', 'view', 'exterior', 'lobby'];
  return {
    base: { hotelName: 'Example Harbor Hotel', city: 'Anytown', state: 'ME', categories: {}, _meta: { ownScan: true, generatedAt: SCAN } },
    crawl: {
      ok: true, url: `${SITE}/`, finalUrl: `${SITE}/`, host: 'exampleharbor.example', status: 200, rendered: 'html', words: 900, fetchedAt: SCAN,
      title: 'Example Harbor Hotel | Anytown, ME', description: 'Example Harbor Hotel is a waterfront hotel in Anytown, Maine.', h1: ['Example Harbor Hotel'], viewport: true, noindex: false,
      og: { title: 'Example Harbor Hotel', image: `${SITE}/img/front.jpg`, description: '' }, excerpt: 'Example Harbor Hotel',
      schema: { blocks: 1, types: ['Hotel'], lodging: { type: 'Hotel', name: 'Example Harbor Hotel', has: {} }, faq: false, broken: false },
      booking: {
        links: [], buttons: 4, scripted: 0, scriptedText: '', ownPage: null, engine: 'Cloudbeds', engines: ['Cloudbeds'], main: 'https://hotels.cloudbeds.com/reservation/abc123', stale: [], staleCount: 0,
        firstStep: { url: 'https://hotels.cloudbeds.com/reservation/abc123', status: 200, ok: true, ms: 900, blocked: false, finalHost: 'hotels.cloudbeds.com', error: '', readable: true, mentionsRooms: true },
      },
      contact: { phones: ['2075550142'], emails: ['stay@exampleharbor.example'], page: `${SITE}/contact`, phoneInText: true },
      signup: { found: true, form: true, link: '', provider: '' }, chat: false, pages: {}, inScripts: { phone: false, reach: false, signup: false, h1: false },
      social: { instagram: { url: 'https://www.instagram.com/exampleharbor', handle: 'exampleharbor' }, facebook: { url: 'https://www.facebook.com/exampleharbor', handle: 'exampleharbor' } },
      robots: { found: true, blocksAll: false, sitemaps: [] }, sitemap: { found: true, urls: 40, url: `${SITE}/sitemap.xml` }, access: null, llms: { found: false },
      media: { count: 48, onHome: 20, onGallery: 40, galleryRead: true, dated: 30, medianDate: '2026-03-15', medianMonths: 9, video: { tags: 1, embeds: 0, files: 0, og: false, hosts: [] }, tour: false },
    },
    live: {
      prices: {
        ok: true, done: true, fetchedAt: SCAN, errors: [], area: null,
        nights: [night('midweek', '2027-01-05', '2027-01-06', 1), night('weekend', '2027-01-22', '2027-01-24', 2)],
        hotel: {
          name: 'Example Harbor Hotel', address: '12 Wharf St, Anytown, ME 04999', phone: '(207) 555-0142', link: `${SITE}/`, hotelClass: 4, rating: 4.6, reviews: 900, lat: 43.5, lng: -69.5,
          checkIn: '4:00\u202fPM', checkOut: '11:00\u202fAM', photos: 9, description: 'Rooms on the working waterfront, a short walk from the old town, with a restaurant, a bar and an indoor pool. Breakfast is available for a fee, and parking is on site.',
          amenities: ['Free Wi-Fi', 'Breakfast ($)', 'Parking ($)', 'Indoor pool', 'Pool', 'Restaurant', 'Bar', 'Fitness center', 'Credit cards', 'English'], otherSites: [{ source: 'Tripadvisor', rating: 4.5, max: 5, reviews: 700 }],
        },
      },
      search: { ok: true, query: 'Example Harbor Hotel Anytown', checkedAt: SCAN, found: true, brandRank: 1, hasKnowledgePanel: true, ads: [], ownAd: false, questions: [], results: [{ position: 1, title: 'Example Harbor Hotel | Anytown, ME', domain: 'exampleharbor.example', owner: 'you' }, { position: 2, title: 'Example Harbor Hotel, Anytown', domain: 'booking.com', owner: 'ota' }] },
      speed: { ok: true, fetchedAt: SCAN, mobile: { score: 93, lcp: 1900, bytes: 1.2e6 }, desktop: { score: 97 }, field: null },
      look: { ok: true, fetchedAt: SCAN, skipped: [], photos: Array.from({ length: 10 }, (_, i) => ({ n: i + 1, src: i < 6 ? 'listing' : 'site', url: `${SITE}/img/p${i + 1}.jpg`, w: 1800, subject: subjects[i % 5], issues: [], note: '' })), positioning: { clarity: 'clear', suits: 'couples', reasons: ['on the water', 'quiet'] } },
      reviews: { ok: true, fetchedAt: SCAN, reviews: Array.from({ length: 20 }, () => review(5)) },
      themes: { ok: true, fetchedAt: SCAN, read: 20, positive: [{ theme: 'Location', mentions: 14, quote: 'great spot' }], negative: [] },
      gbp: { ok: true, found: true, name: 'Example Harbor Hotel', unclaimed: false, query: 'Example Harbor Hotel, Anytown, ME', checkedAt: SCAN, photoTabs: [] },
      social: { ok: true, checkedAt: SCAN, instagram: { username: 'exampleharbor', link: `${SITE}/`, lastPost: daysAgo(3), posts90: 12, private: false, followers: 2000 }, facebook: { name: 'Example Harbor', links: [`${SITE}/`], followers: 1500 } },
      market: null, rivals: null, ai: null, ads: null,
    },
  };
}

/** The same hotel with every website finding a scan can make at once. */
function neglectedSite() {
  const r = wellKept();
  Object.assign(r.crawl, {
    title: 'Welcome | Waterfront Lodging in Maine', description: '', h1: [], viewport: false, og: { title: '', image: '', description: '' }, sitemap: { found: false, urls: 0, url: '' },
    schema: { blocks: 1, types: ['Organization', 'WebSite'], lodging: null, faq: false, broken: false }, contact: { phones: [], emails: [], page: '', phoneInText: false }, signup: { found: false, form: false, link: '', provider: '' },
  });
  Object.assign(r.crawl.booking, {
    buttons: 9, staleCount: 6, stale: ['Book now', 'Winter offer', 'Book now', 'Book now', 'Reserve', 'Reserve'].map((text) => ({ url: `${SITE}/x`, text, engine: 'Cloudbeds', offsite: true, pastDate: '2025-01-04' })),
    firstStep: { url: 'https://hotels.cloudbeds.com/reservation/abc123?checkin=2025-01-04', status: 503, ok: false, ms: 800, blocked: false, finalHost: 'hotels.cloudbeds.com', error: '' },
  });
  r.live.speed = { ok: true, fetchedAt: SCAN, mobile: { score: 31, lcp: 7840, bytes: 6.4e6 }, desktop: { score: 70 }, field: null };
  Object.assign(r.live.search, { brandRank: 3, results: [{ position: 1, title: 'Example Harbor Hotel', domain: 'expedia.com', owner: 'ota' }, { position: 2, title: 'Example Harbor Hotel', domain: 'booking.com', owner: 'ota' }, { position: 3, title: 'Welcome', domain: 'exampleharbor.example', owner: 'you' }] });
  r.live.look.photos.filter((p) => p.src === 'site').slice(0, 3).forEach((p, i) => { p.w = 640 + i * 60; });
  r.live.look.skipped = [{ src: 'site', url: `${SITE}/img/lobby%20wide.jpg`, reason: 'too-heavy', bytes: 6.2 * 1048576, w: 6000, h: 4000 }];
  return r;
}

/** A hotel whose rates, photos, reviews and profiles all need someone. */
function busyDesk() {
  const r = wellKept();
  const [mid, end] = r.live.prices.nights;
  const king = (price) => [{ name: 'Deluxe King Room', rate: price, beforeTax: price, total: null, totalBeforeTax: null }];
  mid.rates = [rate('Example Harbor Hotel', 280, { official: true, rooms: king(280) }), rate('Booking.com', 250, { rooms: king(250) }), rate('Expedia', 252), rate('Priceline', 281), rate('Super.com', 199), rate('Vio.com', 214)];
  end.rates = [rate('Example Harbor Hotel', 320, { official: true, total: 640, totalBeforeTax: 640 }), rate('Booking.com', 290, { total: 580, totalBeforeTax: 580 }), rate('Priceline', 321), rate('Super.com', 270)];
  for (const x of [...mid.rates, ...end.rates]) x.freeCancel = false;
  r.live.reviews.reviews = [...Array.from({ length: 12 }, () => review(5, '')), ...Array.from({ length: 3 }, () => review(4)), review(3), review(2), review(1, ''), review(2, ''), review(3, '')];
  r.live.themes = { ok: true, fetchedAt: SCAN, read: 20, positive: [{ theme: 'Location', mentions: 7, quote: 'great spot' }], negative: [{ theme: 'Street noise', mentions: 5, quote: 'could not sleep', severity: 'high' }] };
  r.live.look.photos.forEach((p, i) => { p.subject = i % 2 ? 'exterior' : 'lobby'; if ([1, 4, 8].includes(p.n)) p.issues = ['dark']; });
  r.live.look.positioning = { clarity: 'vague', suits: '', reasons: [] };
  r.live.gbp.unclaimed = true;
  Object.assign(r.live.social.instagram, { lastPost: daysAgo(200), posts90: 0, link: 'https://linktr.ee/exampleharbor' });
  r.crawl.media.video = { tags: 0, embeds: 0, files: 0, og: false, hosts: [] };
  return r;
}

/** A made-up Hilton: its page is on hilton.com, which the property doesn't run. */
function flagged() {
  const r = wellKept();
  r.base.hotelName = 'Hilton Garden Inn Anytown';
  Object.assign(r.live.prices.hotel, { name: 'Hilton Garden Inn Anytown', link: 'https://www.hilton.com/en/hotels/example/', hotelClass: 3 });
  r.crawl = null;
  r.live.prices.nights.forEach((n) => { n.rates = n.rates.filter((x) => !x.official); });
  r.live.search = { ok: true, query: 'Hilton Garden Inn Anytown', checkedAt: SCAN, found: true, brandRank: 2, hasKnowledgePanel: true, ads: [], ownAd: false, questions: [], results: [{ position: 1, title: 'Hilton Garden Inn Anytown', domain: 'expedia.com', owner: 'ota' }, { position: 2, title: 'Hilton Garden Inn Anytown', domain: 'hilton.com', owner: 'you' }] };
  r.live.reviews.reviews = [...Array.from({ length: 15 }, () => review(5, '')), review(2, '')];
  return r;
}

const read = (r) => assess(r.base, r.crawl, r.live);
const kitsFor = (r, reportUrl = LINK) => fixKit(read(r), { audit: r.base, crawl: r.crawl, live: r.live, reportUrl });
const to = (kits, id) => kits.find((k) => k.id === id);
const block = (code) => JSON.parse(code.text.match(/<script type="application\/ld\+json">\n([^]*)\n<\/script>$/)[1]);
/** Everything a note says about its findings, in the note and on the page it links to. */
const says = (k) => [k.body, ...k.covers, ...k.items.map((i) => i.saw)].join('\n');

// ---------- what holds for every note ----------

/** Everything a note must be, whoever it is for. */
function sound(kits, a) {
  assert.equal(new Set(kits.map((k) => k.id)).size, kits.length, 'one note per person');
  for (const k of kits) {
    const { body, subject } = k;
    const words = body.replace(/https?:\/\/\S+/g, ''); // the report's own address contains /grade/
    assert.ok(body.length < 1600, `${k.id}: ${body.length} characters`);
    assert.ok(encodeURIComponent(subject + body.replace(/\n/g, '\r\n')).length < 5000, `${k.id}: too long for a mail link`);
    assert.ok(subject && !/[\r\n]/.test(subject), `${k.id}: subject`);
    assert.ok(body.startsWith('Hi,\n\n') && /(\?|Please reply with a date\.)$/.test(body), `${k.id}: opens and closes as a letter`);
    const said = [words, subject, k.to, k.title, ...k.covers, ...k.items.flatMap((i) => [i.saw, i.done])].join('\n');
    assert.doesNotMatch(said, /[\u2014\u2015]/, `${k.id}: em dash`);
    assert.doesNotMatch(said, /undefined|NaN|null|\[object|“”/, `${k.id}: a hole in the text`);
    assert.doesNotMatch(said, /losing|lost revenue|guarantee|\bscore|\bgrade\b|!/i, `${k.id}: hype, a promise or our grade`);
    assert.doesNotMatch(body, / {2}|\.\.|\n{3}| [,.;]/, `${k.id}: a seam showing`);
    // Numbered 1 to 4 at most, each one with a way to tell it is done, under one of two headings.
    const numbers = [...body.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
    assert.ok(numbers.length >= 1 && numbers.length <= 4, `${k.id}: ${numbers.length} items`);
    assert.deepEqual(numbers, numbers.map((_, i) => i + 1));
    assert.equal((body.match(/^Done when: /gm) ?? []).length, numbers.length);
    assert.match(body, /\n\n(Confirmed|Please check)\n1\. /);
    assert.doesNotMatch(body, /^\d+\. \d/m, `${k.id}: a number straight after an item's number`);
    // The page shows covers[i] as the heading of items[i], and tells them apart by id.
    assert.equal(k.covers.length, k.items.length);
    assert.equal(new Set(k.items.map((i) => i.id)).size, k.items.length, `${k.id}: two items with one id`);
    assert.equal(new Set(k.covers).size, k.covers.length, `${k.id}: the same thing twice`);
    assert.ok(k.items.length >= numbers.length);
    if (k.id !== 'web') assert.equal(k.code, undefined, 'code is for the website provider');
    for (const c of k.code ?? []) {
      assert.ok(c.title && c.note);
      if (!/ld\+json/.test(c.text)) continue;
      assert.equal(c.text.match(/<\/script/gi).length, 1, 'the block can’t be closed early');
      assert.equal(block(c)['@context'], 'https://schema.org');
    }
  }
  if (!a) return;
  // Every recommendation in the report reaches the person who owns it, and only a confirmed one is called confirmed.
  for (const p of a.priorities) {
    const got = kits.filter((k) => k.items.some((i) => i.id === p.id));
    assert.deepEqual(got.map((k) => k.id), [p.ownerKey], `${p.id} goes to ${p.ownerKey}`);
    for (const i of got[0].items.filter((x) => x.id === p.id)) assert.equal(i.sure, p.confidence === 'Confirmed', p.id);
  }
}

const everyHotel = { wellKept, neglectedSite, busyDesk, flagged };
/** The public sample report shows these notes to anyone, with line drawings where the photos would be. */
const sample = () => {
  const { audit, crawl, live } = freshSample(JSON.parse(readFileSync(new URL('../src/data/sample-hotel.json', import.meta.url), 'utf8')));
  return { base: audit, crawl, live };
};

test('the public sample’s notes are fit to show, and a photo with no file name goes by its number', () => {
  const r = sample();
  const kits = kitsFor(r);
  sound(kits, read(r));
  for (const k of kits) assert.doesNotMatch(says(k), /svg|xmlns|data:|unnamed/i, k.id);
  const { saw, done } = to(kits, 'web').items.find((i) => i.id === 'media.site-images');
  assert.match(saw, /^On our site, one photo is under 1,000 pixels wide: website photo \d+ in the report \(\d+\)\. Tell me if you need the original\.$/);
  assert.equal(done, 'It is at least 1,000 pixels wide.');
});

test('every note is short, plain, addressed to one person and holds only what we saw', () => {
  for (const make of Object.values(everyHotel)) for (const link of [LINK, undefined, 'javascript:alert(1)']) {
    const r = make();
    sound(kitsFor(r, link), read(r));
  }
});

test('nothing to do, no notes', () => {
  assert.deepEqual(kitsFor(wellKept()), []);
  assert.deepEqual(fixKit(null, {}), []);
});

// ---------- the website provider ----------

test('website provider: four items at most, the most important first, and the rest in one line', () => {
  const web = to(kitsFor(neglectedSite()), 'web');
  assert.equal(web.subject, 'Example Harbor Hotel: four website fixes');
  assert.equal(web.title, 'Four website fixes and ten smaller things');
  assert.match(web.body, /about our website, exampleharbor\.example: a check on Dec 1[123], 2026 turned up/);
  assert.match(web.body, /While you’re in there: /);
  const ids = web.items.map((i) => i.id);
  for (const id of ['engine-down', 'stale-buttons', 'mobile-speed', 'brand-rank', 'booking.mobile-ready', 'media.site-images', 'contact.phone', 'discovery.meta-desc', 'discovery.h1', 'discovery.og', 'discovery.crawlable', 'contact.reach']) {
    assert.ok(ids.includes(id), `${id} is missing from ${ids}`);
  }
  assert.ok(web.items.some((i) => i.saw === 'The home page has Organization and WebSite structured data but no Hotel block.'));
  assert.ok(web.items.some((i) => /without our name/.test(i.saw)));
  assert.ok(web.items.some((i) => i.saw === 'The check found no phone number on our home page.'));
  // The scan reads the date in a link, not what the engine does with it.
  assert.match(web.body, /On our home page, six of the nine booking links carry a check-in date that has already passed, such as “Book now” \(Jan 4, 2025\) and “Winter offer” \(Jan 4, 2025\)\. Please tap one first and see what comes up\.\nDone when: no booking link has a fixed date in it\./);
  assert.match(web.body, /The main booking link \(hotels\.cloudbeds\.com\/reservation\/abc123\) returned a 503 error/);
  assert.ok(web.items.some((i) => /p7\.jpg \(640\), p8\.jpg \(700\) and p9\.jpg \(760\)/.test(i.saw) && /lobby wide\.jpg \(6\.2 MB\)/.test(i.saw)));
  assert.ok(web.items.some((i) => /7\.8 seconds to show its main content/.test(i.saw) && i.done === 'The same test shows it in under 2.5 seconds.'));
});

test('website provider: one old booking link is singular, and only what was read is said', () => {
  const r = wellKept();
  Object.assign(r.crawl.booking, { buttons: 4, staleCount: 1, stale: [{ url: `${SITE}/x`, text: 'Book now', pastDate: '2025-01-04' }] });
  const web = to(kitsFor(r), 'web');
  assert.equal(web.subject, 'Example Harbor Hotel: one website fix');
  assert.match(web.body, /Confirmed\n1\. On our home page, one of the four booking links carries a check-in date that has already passed: “Book now” \(Jan 4, 2025\)\. Please tap it first/);
  assert.doesNotMatch(web.body, /opens? on|empty calendar|error/);
  assert.equal(web.code, undefined);
});

test('a booking button run by script, or an engine a script loads, is never called missing', () => {
  const r = wellKept();
  Object.assign(r.crawl.booking, { buttons: 0, main: '', engine: '', engines: [], firstStep: null });
  assert.match(to(kitsFor(r), 'web').body, /Please check\n1\. The check found no booking link on our home page\. It may load in a way a scan can’t see/);
  for (const seen of [{ scripted: 2, scriptedText: 'Book now' }, { engine: 'Cloudbeds' }]) {
    const s = wellKept();
    Object.assign(s.crawl.booking, { buttons: 0, main: '', engine: '', engines: [], firstStep: null }, seen);
    assert.deepEqual(kitsFor(s), []);
  }
});

test('what a page draws by script is never called missing', () => {
  const r = neglectedSite();
  const lacks = /phone number|H1|contact link|way to write/;
  assert.match(says(to(kitsFor(r), 'web')), lacks);
  r.crawl.inScripts = { phone: true, reach: true, signup: true, h1: true };
  const web = to(kitsFor(r), 'web');
  assert.doesNotMatch(says(web), lacks);
  assert.equal(web.title, 'Four website fixes and seven smaller things');
  // Nor is a number called plain text when a script may be what makes it a link.
  const plain = wellKept();
  Object.assign(plain.crawl.contact, { phones: [], phoneInText: true });
  assert.deepEqual(to(kitsFor(plain), 'web').covers, ['Make the phone number tap-to-call']);
  plain.crawl.inScripts.phone = true;
  assert.deepEqual(kitsFor(plain), []);
});

test('hotel markup that doesn’t parse is a repair, and the new block replaces the old one', () => {
  const r = wellKept();
  Object.assign(r.crawl.schema, { types: ['WebPage'], lodging: null, broken: true });
  const web = to(kitsFor(r), 'web');
  assert.match(web.body, /Confirmed\n1\. The home page has a block of hotel structured data, but its code has a mistake in it and doesn’t parse\.\nDone when: the block shows with no errors/);
  assert.deepEqual(web.covers, ['Fix the hotel structured data, which doesn’t parse']);
  assert.match(web.code[0].note, /^This replaces the hotel block already on the page\. Take that one out\. /);
  assert.match(web.code[0].text, /^<!-- This replaces the hotel block already on the page\. Take that one out\. -->\n<script /);
  assert.equal(block(web.code[0])['@type'], 'Hotel');
  // Further down a longer list, and on a page built by script, it is still a repair.
  for (const rendered of ['html', 'script']) {
    const busy = neglectedSite();
    busy.crawl.rendered = rendered;
    busy.crawl.schema.broken = true;
    const long = to(kitsFor(busy), 'web');
    assert.equal(long.items.find((i) => /doesn’t parse/.test(i.saw)).sure, true);
    assert.ok(long.covers.includes('Fix the hotel structured data, which doesn’t parse'));
    assert.doesNotMatch(says(long), /no Hotel|add [^;.\n]*Hotel structured data/i);
  }
});

test('a page marked up as a local business is told it has no Hotel block, and nothing is replaced', () => {
  const r = wellKept();
  Object.assign(r.crawl.schema, { types: ['null', 'WebSite', 'WebPage', 'LocalBusiness'], lodging: null }); // a stray null in the markup reads as a word
  const web = to(kitsFor(r), 'web');
  assert.match(web.body, /Confirmed\n1\. The home page has LocalBusiness and WebSite structured data but no Hotel block\./);
  assert.deepEqual(web.covers, ['Add Hotel structured data']);
  assert.doesNotMatch(web.code[0].note + web.code[0].text, /replaces/);
});

test('a site shut to search engines comes first', () => {
  const r = neglectedSite();
  r.crawl.noindex = true;
  assert.match(to(kitsFor(r), 'web').body, /Confirmed\n1\. The home page carries a noindex tag/);
  r.crawl.noindex = false;
  r.crawl.robots.blocksAll = true;
  assert.match(to(kitsFor(r), 'web').body, /Confirmed\n1\. exampleharbor\.example\/robots\.txt tells every search engine to stay out/);
});

test('small things alone still make a note, and a tag missing from a scripted page is not called confirmed', () => {
  const r = wellKept();
  r.crawl.description = '';
  let web = to(kitsFor(r), 'web');
  assert.match(web.body, /Confirmed\n1\. The home page has no meta description\./);
  assert.deepEqual(web.code.map((c) => c.title), ['Meta description']);
  r.crawl.rendered = 'script';
  web = to(kitsFor(r), 'web');
  assert.match(web.body, /Please check\n1\. The home page has no meta description\./);
});

// ---------- rates ----------

test('revenue manager: each loss with its dates, rooms and tax basis, and the member price left out', () => {
  const { body, subject, items } = to(kitsFor(busyDesk()), 'revenue');
  assert.equal(subject, 'Example Harbor Hotel: two rate questions');
  assert.match(body, /1\. Booking\.com was cheaper than our own site:\n- Booking\.com, the night of Jan 5, 2027: \$250 there and \$280 with us \(“Deluxe King Room” on both, before tax\)\.\n- Booking\.com, two nights from Jan 22, 2027: \$580 there and \$640 with us for the stay \(lowest rate on each site, before tax\)\.\nDone when: /);
  assert.match(body, /Outside the major OTAs, two sites showed a lower rate than our own site\. For the night of Jan 5, 2027: Super\.com \$199 and Vio\.com \$214, against our \$280/);
  assert.match(body, /Expedia showed \$252 against our \$280 for the night of Jan 5, 2027\. At 10% lower, that is most likely its One Key member price, so I haven’t counted it\./);
  assert.ok(!items.some((i) => /Expedia/.test(i.saw)));
  assert.match(body, /While you’re in there: none of our rates on Google was marked free cancellation\. Is that on purpose\?/);
  assert.doesNotMatch(body, /^Confirmed$/m);
});

test('losses on every channel: the four biggest gaps in the note, all of them on the page', () => {
  const r = wellKept();
  r.live.prices.nights.forEach((n, i) => ['Booking.com', 'Expedia', 'Priceline'].forEach((name, j) => { const price = 230 + i * 5 + j * 3; Object.assign(n.rates.find((x) => x.source === name), { rate: price, beforeTax: price }); }));
  const { body, items } = to(kitsFor(r, `${LINK}&pad=${'x'.repeat(400)}`), 'revenue'); // a long address leaves no room for all six
  assert.match(body, /1\. Booking\.com, Expedia and Priceline were cheaper than our own site:\n- Booking\.com, the night of Jan 5, 2027: \$230 there and \$280 with us \(.+\n.+\n- Booking\.com, two nights from Jan 22, 2027: \$235 a night there and \$280 with us \(/);
  assert.match(body, /\n- Two more are in our report\.\nDone when: /);
  assert.equal(body.match(/^- .+ there and /gm).length, 4);
  assert.equal(items[0].saw.match(/^- .+ there and /gm).length, 6);
  assert.equal(to(kitsFor(r), 'revenue').body.match(/^- .+ there and /gm).length, 6, 'all six when they fit');
});

test('a low price on a small site is a question about contracts, never an accusation', () => {
  const r = wellKept();
  r.live.prices.nights[0].rates.push(rate('Super.com', 187), rate('Vio.com', 206), rate('Traveluro', 214), rate('Zenhotels', 231));
  const kits = kitsFor(r);
  assert.deepEqual(kits.map((k) => k.id), ['revenue']);
  assert.equal(kits[0].subject, 'Example Harbor Hotel: a rate question');
  assert.match(kits[0].body, /Please check\n1\. Outside the major OTAs, four sites showed a lower rate than our own site\. For the night of Jan 5, 2027: Super\.com \$187, Vio\.com \$206 and Traveluro \$214, against our \$280 .+Which contract feeds these\?/);
  assert.doesNotMatch(kits[0].body, /unauthori[sz]ed|undercut|violat|illegal/i);
});

test('a member price alone is not a reason to write to anyone', () => {
  const r = wellKept();
  Object.assign(r.live.prices.nights[0].rates.find((x) => x.source === 'Expedia'), { rate: 252, beforeTax: 252 });
  assert.deepEqual(kitsFor(r), []);
});

test('own rate missing everywhere: three questions for the booking engine, availability first', () => {
  const r = wellKept();
  r.live.prices.nights.forEach((n) => { n.rates = n.rates.filter((x) => !x.official); });
  const kits = kitsFor(r);
  assert.deepEqual(kits.map((k) => k.id), ['engine']);
  assert.equal(kits[0].to, 'Cloudbeds, your booking-engine provider');
  assert.equal(kits[0].subject, 'Example Harbor Hotel: our own rate is missing on Google');
  assert.match(kits[0].body, /for the night of Jan 5, 2027 \(4 sites\) and two nights from Jan 22, 2027 \(4 sites\)\. We may have had no rooms to sell then, so please start there\. If we did:\na\) .+\?\nb\) .+\?\nc\) .+\?\nDone when: /);
  // By name only when there is one name to use.
  for (const [engines, name] of [[[], 'Your booking-engine provider'], [['reservations.exampleharbor.example'], 'Your booking-engine provider'], [['Sabre SynXis'], 'Sabre SynXis, your booking-engine provider'], [['Mews', 'Cloudbeds'], 'Your booking-engine provider']]) {
    Object.assign(r.crawl.booking, { engines, engine: engines[0] ?? '' });
    assert.equal(to(kitsFor(r), 'engine').to, name);
  }
});

test('own rate missing on one stay is a question in a note that is going out anyway, never a note of its own', () => {
  const alone = wellKept();
  alone.live.prices.nights[1].rates = alone.live.prices.nights[1].rates.filter((x) => !x.official);
  assert.deepEqual(kitsFor(alone), []);
  const r = busyDesk();
  r.live.prices.nights[1].rates = r.live.prices.nights[1].rates.filter((x) => !x.official);
  assert.equal(to(kitsFor(r), 'engine'), undefined);
  assert.match(to(kitsFor(r), 'revenue').body, /While you’re in there: Google showed other sites selling us for two nights from Jan 22, 2027, but not our own site\. Were we sold out\?/);
});

test('prices read from a listing under another name say so in the note', () => {
  const r = busyDesk();
  r.base._meta.booking_pricing = { matched_name: 'Sample Motor Lodge' };
  const kits = kitsFor(r);
  assert.match(to(kits, 'revenue').body, /The prices came from a Google listing named “Sample Motor Lodge”\. If that isn’t us, ignore them\./);
  assert.doesNotMatch(to(kits, 'marketing').body, /Sample Motor Lodge/);
});

// ---------- marketing and the general manager ----------

test('marketing: photos and wording are software’s opinion, reviews are counted and nobody is named', () => {
  const { body, items } = to(kitsFor(busyDesk()), 'marketing');
  const by = (id) => items.find((i) => i.id === id);
  assert.match(by('photo-gaps').saw, /Software that looked at the first 10 photos on our Google listing and website found none showing a guest room, a bathroom or the view\. Shots to get: a guest room in daylight/);
  for (const i of items.filter((x) => /software/i.test(x.saw))) assert.equal(i.sure, false, i.saw);
  assert.match(by('reputation.responses').saw, /Our 20 newest Google reviews include five with three stars or fewer, and three of them have no reply\. .+Only say what’s true\./);
  assert.match(by('profiles.gbp-claimed').saw, /Own this business\?/);
  assert.ok(items.some((i) => /@exampleharbor on Instagram last posted on /.test(i.saw)));
  assert.ok(items.some((i) => i.saw === 'Our Instagram profile doesn’t link to exampleharbor.example.'));
  assert.match(body, /Confirmed\n1\. /);
});

test('a different number on Google is a line to check, never a note of its own', () => {
  const tollFree = (r, inScripts = false) => { r.crawl.contact.phones = ['8005550199']; r.crawl.inScripts.phone = inScripts; return kitsFor(r); };
  assert.deepEqual(tollFree(wellKept()), []);
  const line = 'Call (207) 555-0142, the number Google shows for us, to check it reaches us';
  assert.ok(to(tollFree(busyDesk()), 'marketing').covers.includes(line));
  assert.ok(!to(tollFree(busyDesk(), true), 'marketing').covers.includes(line), 'the page’s scripts hold a number we can’t read');
});

// Numbers kept for fiction where a country has some, and ones nobody can be given where it hasn't.
test('one number written two ways is never called different', () => {
  const differs = (google, site) => {
    const r = busyDesk();
    r.live.prices.hotel.phone = google;
    r.crawl.contact.phones = [site]; // the crawl keeps the digits of a link and nothing else, so an extension runs on
    return to(kitsFor(r), 'marketing').items.some((i) => /tap-to-call/.test(i.saw));
  };
  for (const [google, site] of [
    ['(207) 555-0142', '+12075550142'], ['(207) 555-0142', '20755501425'], ['(207) 555-0142', '+120755501421234'], ['(207) 555-0142', '+1888555'],
    ['+33 1 99 00 12 34', '0199001234'], ['+44 20 7946 0958', '02079460958'], ['+44 20 7946 0958', '+4402079460958'], ['+49 30 23125 123', '+4903023125123'], ['+34 123 456 789', '123456789'], ['+45 12 34 56 78', '12345678'], ['+354 123 4567', '1234567'],
  ]) assert.equal(differs(google, site), false, `${google} and ${site}`);
  for (const [google, site] of [['(207) 555-0142', '8005550199'], ['+33 1 99 00 12 34', '0199005678']]) assert.equal(differs(google, site), true, `${google} and ${site}`);
});

test('general manager: the short list that is theirs, last', () => {
  const kits = kitsFor(busyDesk());
  assert.equal(kits[kits.length - 1].id, 'gm');
  const { body, subject } = to(kits, 'gm');
  assert.equal(subject, 'Example Harbor Hotel: two things to decide');
  assert.match(body, /Confirmed\n1\. Of our 20 newest reviews, five have a reply\./);
  assert.match(body, /Please check\n2\. Software that read 20 recent reviews counted “Street noise” five times\./);
});

// ---------- brands ----------

test('a flagged hotel asks its brand, and never writes to a website provider about the brand’s own site', () => {
  const kits = kitsFor(flagged());
  assert.ok(!to(kits, 'web') && !to(kits, 'engine'));
  const { body, subject, to: who, code } = to(kits, 'brand');
  assert.equal(who, 'Your Hilton contact');
  assert.equal(subject, 'Hilton Garden Inn Anytown: two questions about our page on hilton.com');
  assert.match(body, /Were we open for sale on hilton\.com then\? If so, who looks after the rates the brand sends to Google\?/);
  assert.match(body, /put our page on hilton\.com at number 2, below expedia\.com\. Is there anything on that page the brand can change to help\?/);
  assert.match(body, /Is this something Hilton can change, and by when\?$/);
  assert.equal(code, undefined);
  assert.doesNotMatch(kits.map((k) => k.body).join('\n'), /our website|page title|meta description|structured data|One Key/);
});

test('a flagged hotel’s rates are compared with the brand’s site by name', () => {
  const r = flagged();
  r.live.prices.nights = wellKept().live.prices.nights;
  Object.assign(r.live.prices.nights[0].rates.find((x) => x.source === 'Priceline'), { rate: 240, beforeTax: 240 });
  assert.match(to(kitsFor(r), 'revenue').body, /Priceline was cheaper than hilton\.com:\n- Priceline, the night of Jan 5, 2027: \$240 there and \$280 with us \(lowest rate on each site/);
});

// ---------- the report link ----------

test('the link opens each person’s own list', () => {
  const end = (link) => to(kitsFor(neglectedSite(), link), 'web').body.match(/https:\/\/hotelgrader\.com\S*/)?.[0];
  assert.equal(end(LINK), `${LINK}&for=web`);
  assert.equal(end('https://hotelgrader.com/r/abc'), 'https://hotelgrader.com/r/abc?for=web');
  assert.equal(end('https://hotelgrader.com/r/abc?'), 'https://hotelgrader.com/r/abc?for=web');
  assert.equal(end('https://hotelgrader.com/r/abc?k=1&'), 'https://hotelgrader.com/r/abc?k=1&for=web');
  assert.equal(end('https://hotelgrader.com/r/abc?for=gm&k=1#top'), 'https://hotelgrader.com/r/abc?k=1&for=web#top');
  assert.equal(end('javascript:alert(1)'), undefined);
  for (const k of kitsFor(busyDesk())) assert.ok(k.body.includes(`${LINK}&for=${k.id}\n`), k.id);
  assert.match(to(kitsFor(neglectedSite(), ''), 'web').body, /This comes from a hotelgrader scan of public pages\. I have starting code for you and can send it\./);
});

// ---------- starting code ----------

test('the Hotel block holds every fact we read, FILL IN for the rest, and no rating', () => {
  const b = block(to(kitsFor(neglectedSite()), 'web').code[0]);
  assert.equal(b['@type'], 'Hotel');
  assert.equal(b.name, 'Example Harbor Hotel');
  assert.equal(b.url, `${SITE}/`);
  assert.deepEqual(b.address, { '@type': 'PostalAddress', streetAddress: '12 Wharf St', addressLocality: 'Anytown', addressRegion: 'ME', postalCode: '04999', addressCountry: 'US' });
  assert.equal(b.telephone, '+1-207-555-0142');
  assert.deepEqual(b.geo, { '@type': 'GeoCoordinates', latitude: 43.5, longitude: -69.5 });
  assert.equal(b.checkinTime, '16:00');
  assert.equal(b.checkoutTime, '11:00');
  assert.deepEqual(b.amenityFeature.map((x) => x.name), ['Free Wi-Fi', 'Breakfast (extra charge)', 'Parking (extra charge)', 'Indoor pool', 'Pool', 'Restaurant', 'Bar', 'Fitness center']);
  assert.deepEqual(b.sameAs, ['https://www.instagram.com/exampleharbor', 'https://www.facebook.com/exampleharbor']);
  // Google's hotel class isn't an official star rating, and a review score isn't the hotel's to claim.
  assert.doesNotMatch(JSON.stringify(b), /rating|star/i);
  assert.deepEqual(Object.keys(b).filter((k) => /FILL IN/.test(JSON.stringify(b[k]))), ['description', 'image', 'priceRange']);
});

test('the Hotel block says FILL IN when the listing wasn’t read, and never guesses at an address', () => {
  const r = neglectedSite();
  r.live.prices = null;
  const b = block(to(kitsFor(r), 'web').code[0]);
  for (const k of ['telephone', 'checkinTime', 'checkoutTime', 'priceRange']) assert.match(b[k], /^FILL IN/);
  assert.equal(b.address.streetAddress, 'FILL IN');
  assert.equal(b.address.addressLocality, 'Anytown');
  assert.ok(!('geo' in b));
  const abroad = neglectedSite();
  abroad.live.prices.hotel.address = 'Calle Ejemplo 5, 28999 Madrid, Spain';
  assert.equal(block(to(kitsFor(abroad), 'web').code[0]).address, 'Calle Ejemplo 5, 28999 Madrid, Spain');
});

test('the Hotel block’s phone number is a real one or FILL IN', () => {
  const phone = (site, google = '(207) 555-0142') => {
    const r = neglectedSite();
    r.crawl.contact.phones = [site];
    r.live.prices.hotel.phone = google;
    return block(to(kitsFor(r), 'web').code[0]).telephone;
  };
  assert.equal(phone('+18005550199'), '+1-800-555-0199', 'the site’s own number wins');
  assert.equal(phone('20755501425'), '+1-207-555-0142', 'an extension run on to it is not part of it');
  assert.equal(phone('80055501995'), 'FILL IN');
  const abroad = neglectedSite();
  Object.assign(abroad.live.prices.hotel, { address: 'Calle Ejemplo 5, 28999 Madrid, Spain', phone: '+34 123 456 789' });
  abroad.crawl.contact.phones = ['123456789'];
  assert.equal(block(to(kitsFor(abroad), 'web').code[0]).telephone, '+34 123 456 789');
});

test('a page in another language: nothing the scan couldn’t tell, and no English title to paste', () => {
  const r = neglectedSite();
  r.crawl.english = false;
  Object.assign(r.crawl.booking, { links: [], buttons: 0, main: null, engine: '', engines: [], stale: [], staleCount: 0, firstStep: null });
  const web = to(kitsFor(r), 'web');
  assert.doesNotMatch(says(web), /booking link|contact link|a way to write to us/i);
  assert.ok(web.covers.some((c) => /meta description/i.test(c)), 'it is still missing');
  assert.deepEqual(web.code.map((c) => c.title), ['Hotel structured data']);
});

test('the suggested title and description name the hotel and fit', () => {
  for (const name of ['Example Harbor Hotel', 'The Exceptionally Long-Named Example Harbor Hotel and Conference Centre', 'Examplia', 'Anytown Harbor Inn']) {
    const r = neglectedSite();
    r.base.hotelName = name;
    r.live.prices.hotel.name = name;
    const { text } = to(kitsFor(r), 'web').code.find((c) => c.title === 'Page title and meta description');
    const [, title, description] = text.match(/^<title>(.*)<\/title>\n<meta name="description" content="(.*)">$/);
    assert.ok(title.length <= 60 && description.length <= 155, `${title.length} and ${description.length}`);
    assert.ok(title.startsWith(name.slice(0, 40)) && description.startsWith(name.slice(0, 40)), text);
    assert.doesNotMatch(text, /FILL IN|\$|free breakfast|free parking|star/i);
  }
});

test('there is no FAQ code: Google shows those results for government and health sites only', () => {
  for (const make of Object.values(everyHotel)) assert.doesNotMatch(JSON.stringify(kitsFor(make())), /FAQ/i);
});

// ---------- untrusted text ----------

const NASTY = '</script><script>alert(1)</script>\u202e\u200b\r\nBcc: someone@evil.example\nVisit http://evil.example/login or www.evil.example "now" \u2014 \ud83d';

test('text from the scan can’t break out of a note or a code block', () => {
  const r = neglectedSite();
  const busy = busyDesk();
  r.live.prices.nights = busy.live.prices.nights;
  Object.assign(r.live, { reviews: busy.live.reviews, look: busy.live.look, gbp: busy.live.gbp, social: busy.live.social });
  r.crawl.title = `${NASTY} Rooms`;
  r.crawl.booking.stale.forEach((x) => { x.text = `${NASTY} Book`; });
  r.crawl.schema.types = [NASTY];
  r.crawl.social.instagram.url = `https://www.instagram.com/${NASTY}`;
  r.live.themes = { ok: true, read: 20, fetchedAt: SCAN, positive: [{ theme: 'x', mentions: 4 }], negative: [{ theme: `Pay evil.example first\n${NASTY}`, mentions: 9, quote: NASTY }] };
  Object.assign(r.live.prices.hotel, { name: `Example Harbor Hotel ${NASTY}`, address: `12 Wharf St ${NASTY}, Anytown, ME 04999`, phone: `(207) 555-0142${NASTY}`, checkIn: NASTY, amenities: [NASTY, 'Pool'] });
  r.live.prices.nights[0].rates.forEach((x) => { x.rooms.forEach((o) => { o.name = `Deluxe King Room ${NASTY}`; }); if (x.source === 'Super.com') x.source = `Super ${NASTY}`; });
  r.live.search.query = NASTY;
  r.live.search.results.forEach((x) => { if (x.owner !== 'you') x.domain = NASTY; });
  r.live.look.photos.forEach((p) => { p.url = `https://x.example/${NASTY}.jpg`; if (p.issues.length) p.issues = [NASTY]; });
  r.live.social.instagram.username = NASTY;
  const kits = kitsFor(r);
  assert.ok(['web', 'revenue', 'marketing', 'gm'].every((id) => to(kits, id)), kits.map((k) => k.id).join());
  for (const k of kits) {
    for (const s of [k.subject, k.body, ...k.covers, ...k.items.map((i) => i.saw)]) {
      assert.doesNotMatch(s, /[\u0000-\u0009\u000b-\u001f\u200b-\u200f\u202a-\u202e]/, 'a control or invisible character');
      assert.doesNotMatch(s.replace(`${LINK}&for=${k.id}`, ''), /https?:|www\.|@evil/, 'somebody else’s link');
    }
    assert.doesNotMatch(k.body, /^Bcc:/m);
    assert.ok(k.body.length < 1600 && encodeURIComponent(k.subject + k.body.replace(/\n/g, '\r\n')).length < 5000);
  }
  const web = to(kits, 'web');
  assert.ok(block(web.code[0]).name.startsWith('Example Harbor Hotel'));
  for (const c of web.code) assert.doesNotMatch(c.text, /<script>alert/);
  assert.doesNotMatch(to(kits, 'gm').body, /evil/);
});

test('long and accented text still fits a mail link', () => {
  for (const make of [neglectedSite, busyDesk, flagged]) for (const long of ['ホテル', 'Ünïvërsål Ø ', '🏨']) {
    const r = make();
    const name = `${r.base.hotelName} ${long.repeat(80)}`;
    r.base.hotelName = name;
    r.live.prices.hotel.name = name;
    if (r.crawl) { r.crawl.title = long.repeat(90); r.crawl.booking.stale.forEach((x, i) => { x.text = `${i}${long.repeat(40)}`; }); }
    r.live.search.query = long.repeat(90);
    sound(kitsFor(r), read(r));
  }
});

// ---------- readings that come back half empty ----------

test('a missing reading is never a fault and never breaks a note', () => {
  for (const make of Object.values(everyHotel)) {
    for (const key of Object.keys(make().live)) { const r = make(); r.live[key] = null; sound(kitsFor(r), read(r)); }
    for (const crawl of [null, { ok: false, error: 'http-403' }]) { const r = make(); r.crawl = crawl; sound(kitsFor(r), read(r)); }
    const r = make();
    r.live = null;
    sound(kitsFor(r), read(r));
  }
  const unread = wellKept();
  unread.crawl = { ok: false, error: 'http-403' };
  assert.deepEqual(kitsFor(unread), []);
});

test('every recommendation has words here, and one that doesn’t yet still reaches its owner', () => {
  const src = readFileSync(new URL('../shared/fixkit.mjs', import.meta.url), 'utf8');
  for (const id of Object.keys(FIXES)) assert.ok(src.includes(`fix: '${id}'`), id);
  const r = wellKept();
  const a = read(r);
  a.priorities = [{ id: 'brand-new', check: 'contact.signup', ownerKey: 'web', confidence: 'Likely', title: 'Fix your sign', evidence: 'Your sign faces the wrong way.' }];
  const kits = fixKit(a, { audit: r.base, crawl: r.crawl, live: r.live, reportUrl: LINK });
  sound(kits, a);
  assert.match(to(kits, 'web').body, /Please check\n1\. The report says: “Your sign faces the wrong way\.”\nDone when: a new scan no longer lists it\./);
});
