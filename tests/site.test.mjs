// The website crawl, against small pages that copy markup found on real hotel sites (December 2026).
// Each test is a fault a report would have stated about a hotel that didn't have it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readsEnglish, scanSite, showsPhone } from '../scanner/site.mjs';
import { isJunkImage, realImage } from '../scanner/media.mjs';

const NOW = new Date('2026-12-22T06:00:00Z');
const words = '<p>' + 'A small hotel by the river with twelve rooms and a garden. '.repeat(12) + '</p>';
const html = (body, head = '') => `<!doctype html><html lang="en"><head><title>Hotel Test</title>${head}</head><body>${body}${words}</body></html>`;

/** Run the crawl with the web replaced by `pages`: address → { body, type, status, url }. */
async function crawl(pages, start = 'https://hotel.test.com/') {
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => {
    const p = pages[String(u)];
    if (!p) return { ok: false, status: 404, url: String(u), headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
    const page = typeof p === 'string' ? { body: p } : p;
    const status = page.status ?? 200;
    return {
      ok: status < 300, status, url: page.url ?? String(u),
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? page.type ?? 'text/html' : null) },
      arrayBuffer: async () => new TextEncoder().encode(page.body ?? '').buffer,
    };
  };
  try { return await scanSite(start, { now: NOW }); } finally { globalThis.fetch = real; }
}

test('a booking button run by script is not reported as missing', async () => {
  const r = await crawl({ 'https://hotel.test.com/': html('<button type="button"><span>Book</span></button><a href="mailto:reservations@test.com">reservations@test.com</a>') });
  assert.equal(r.booking.buttons, 0);
  assert.equal(r.booking.scripted, 1);
  assert.equal(r.booking.scriptedText, 'Book');
});

test('a link keeps "&currency=" as the page wrote it', async () => {
  const r = await crawl({ 'https://hotel.test.com/': html('<a href="https://booking.test.com/?chain=11111&hotel=2222&currency=USD&amp;level=hotel">Book now</a>') });
  assert.equal(r.booking.main, 'https://booking.test.com/?chain=11111&hotel=2222&currency=USD&level=hotel');
});

test('an engine on the hotel’s own address is named by its link', async () => {
  const syn = await crawl({ 'https://hotel.test.com/': html('<a href="https://reservations.test.com/?chain=33333&hotel=4444">Reserve</a>') });
  assert.equal(syn.booking.engine, 'Sabre SynXis');
  const shr = await crawl({ 'https://hotel.test.com/': html('<a href="https://res.test.com/ibe/index.aspx?propertyID=55555">Check availability</a>') });
  assert.equal(shr.booking.engine, 'SHR Windsurfer');
});

test('links to two booking engines name both, and a form at an address we can name isn’t a third', async () => {
  const two = await crawl({ 'https://hotel.test.com/': html('<a href="https://be.synxis.com/?Hotel=11111&Chain=22222">Book now</a><a href="https://app.mews.com/distributor/abc">Book now</a>') });
  assert.deepEqual([...two.booking.engines].sort(), ['Mews', 'Sabre SynXis']);
  const one = await crawl({ 'https://hotel.test.com/': html('<a href="https://reservations.test.com/?chain=33333&hotel=4444">Reserve</a><form action="https://reservations.test.com/"><input name="arrive"></form>') });
  assert.deepEqual(one.booking.engines, ['Sabre SynXis']);
  assert.equal(one.booking.engine, 'Sabre SynXis');
});

test('a soft-brand hotel books on the brand’s site, but a link to the brand’s home page isn’t a booking link', async () => {
  const r = await crawl({ 'https://hotel.test.com/': html('<a href="https://www.marriott.com/reservation/availability.mi?propertyCode=ABCDE">Reserve today</a><a href="https://www.marriott.com/">Autograph Collection</a>') });
  assert.equal(r.booking.engine, 'Marriott');
  assert.equal(r.booking.buttons, 1);
});

test('an engine inside the hotel’s own booking page is found, and that page is the first step', async () => {
  const r = await crawl({
    'https://hotel.test.com/': html('<a href="/book/">Book now</a>'),
    'https://hotel.test.com/book/': html('<script src="https://hotels.cloudbeds.com/widget/load/abc"></script>'),
  });
  assert.equal(r.booking.engine, 'Cloudbeds');
  assert.equal(r.booking.firstStep.ok, true);
  assert.equal(r.booking.firstStep.own, true);
});

test('a booking page that answers with an error is caught', async () => {
  const r = await crawl({ 'https://hotel.test.com/': html('<a href="/book/">Book now</a>') });
  assert.equal(r.booking.firstStep.ok, false);
  assert.equal(r.booking.firstStep.status, 404);
  assert.equal(r.booking.firstStep.blocked, false);
});

test('robots.txt and the sitemap are read from where the site really is', async () => {
  const home = html('<a href="/contact">Contact</a>');
  const forwarded = { body: home, url: 'https://newname.com/' };
  const r = await crawl({
    'https://hotel.test.com/': forwarded, 'https://hotel.test.com/robots.txt': forwarded, 'https://hotel.test.com/sitemap.xml': forwarded,
    'https://newname.com/robots.txt': { body: 'User-agent: *\nDisallow: /admin', type: 'text/plain' },
    'https://newname.com/sitemap.xml': { body: '<?xml version="1.0"?><urlset><url><loc>https://newname.com/</loc></url></urlset>', type: 'text/xml' },
  });
  assert.equal(r.robots.found, true);
  assert.equal(r.sitemap.found, true);
  assert.equal(r.sitemap.urls, 1);
});

test('a heading that is a picture still counts by its alt text', async () => {
  const r = await crawl({ 'https://hotel.test.com/': html('<h1><a href="/"><img src="/logo.png" alt="Hotel Test"></a></h1>') });
  assert.deepEqual(r.h1, ['Hotel Test']);
  const none = await crawl({ 'https://hotel.test.com/': html('<h1></h1>') });
  assert.deepEqual(none.h1, []);
});

test('an email signup behind a plain "Sign up" counts only when the page says what it is for', async () => {
  const yes = await crawl({ 'https://hotel.test.com/': html('<h2>Sign up for special offers</h2><a href="/signup">Sign Up</a>') });
  assert.equal(yes.signup.found, true);
  const no = await crawl({ 'https://hotel.test.com/': html('<a href="/account">Sign Up</a>') });
  assert.equal(no.signup.found, false);
});

test('photos are not hidden by the town or the image service in their address', () => {
  for (const u of [
    'https://flagstaff.hotel.com/wp-content/uploads/2021/08/flagstaff-Lobby-1440x809.jpg',
    'https://sp-ao.shortpixel.ai/client/to_webp,q_glossy,ret_img,w_1440/https://www.hotel.com/wp-content/uploads/2025/01/lake.jpg',
    'https://hotel.com/img/iconic-rooftop.jpg', 'https://hotel.com/img/broken-arrowhead-suite.jpg',
  ]) assert.equal(isJunkImage(u), false, u);
  for (const u of ['https://hotel.com/img/Hotel_Logo-White.png', 'https://hotel.com/icons/wifi.png', 'https://hotel.com/img/Court_Logo-01-min%20(1).png', 'https://www.tripadvisor.com/img/cdsi/award.png']) assert.equal(isJunkImage(u), true, u);
  // An award in the caption is about the room. An award in the file name is a badge.
  assert.equal(isJunkImage('https://hotel.com/img/spa-pool.jpg', 'Our award-winning pool'), false);
});

test('photos behind an image service are counted one by one, and each once', async () => {
  assert.equal(realImage('https://hotel.test.com/_next/image?url=%2Fuploads%2F2022%2F08%2Fsuite.jpg&w=3840&q=75'), 'https://hotel.test.com/uploads/2022/08/suite.jpg');
  const next = (n, w) => `<img src="/_next/image?url=%2Fuploads%2Fguest-room-${n}.jpg&w=${w}&q=75" width="1200" height="800">`;
  const r = await crawl({ 'https://hotel.test.com/': html([1, 2, 3, 4].map((n) => next(n, 1200) + next(n, 640)).join('')) });
  assert.equal(r.media.count, 4);
});

test('a gallery drawn by script is counted from the page’s code', async () => {
  const r = await crawl({ 'https://hotel.test.com/': html(`<script>window.gallery = ${JSON.stringify(Array.from({ length: 6 }, (_, i) => `https://cdn.test.com/photos/courtyard-${i}.jpg`)).replace(/\//g, '\\/')}</script>`) });
  assert.equal(r.media.count, 6);
});

test('a video given by a relative address is seen', async () => {
  const r = await crawl({ 'https://hotel.test.com/': html('<div data-video="/media/tour.mp4"></div>') });
  assert.equal(r.media.video.files, 1);
});

test('hotel markup with a mistake in its code is told apart from no markup', async () => {
  const block = (code) => html('', `<script type="application/ld+json">${code}</script>`);
  const good = await crawl({ 'https://hotel.test.com/': block('{"@type":"Hotel","name":"Hotel Test","description":"Rooms with a &quot;view&quot;"}') });
  assert.equal(good.schema.lodging.name, 'Hotel Test');
  assert.equal(good.schema.broken, false);
  const missingComma = await crawl({ 'https://hotel.test.com/': block('{"@type":"Hotel","name":"Hotel Test"\n"url":"https://hotel.test.com/"}') });
  assert.equal(missingComma.schema.lodging, null);
  assert.equal(missingComma.schema.broken, true);
  const none = await crawl({ 'https://hotel.test.com/': html('') });
  assert.equal(none.schema.broken, false);
});

test('a footer drawn by script is noticed, and an ordinary page’s settings are not mistaken for one', async () => {
  const drawn = await crawl({ 'https://hotel.test.com/': html('<script>window.footer = { news: { title: `Stay Connected` } }; window.footerNewsLetter = { title: `Join`, placeholder: `Email Address` }; window.info = "<a href=\\"tel:954-555-0100\\">call<\\/a> <a href=\\"mailto:info@test.com\\">write<\\/a><h1 style=\\"color:#fff\\">Hotel Test<\\/h1>";</script>') });
  assert.deepEqual(drawn.inScripts, { phone: true, reach: true, signup: true, h1: true });
  assert.equal(drawn.contact.phones.length, 0);
  const plain = await crawl({ 'https://hotel.test.com/': html('<script>var settings = {"showUntilSignup":true,"restockNotificationsMailingListSignUpEnabled":false,"id":"8064612345"};</script>') });
  assert.deepEqual(plain.inScripts, { phone: false, reach: false, signup: false, h1: false });
});

test('a video a script writes into the page is seen', async () => {
  const r = await crawl({ 'https://hotel.test.com/': html('<script>var banner = { video: `<iframe width="560" height="315" src="https://www.youtube-nocookie.com/embed/EPf0EqmW9u4?autoplay=1"></iframe>` };</script><link rel="manifest" href="/site.webmanifest">') });
  assert.equal(r.media.video.embeds, 1);
  assert.equal(r.media.video.files, 0);
});

test('phone numbers are recognised however they are written', () => {
  for (const t of ['Call 505-555-0142', 'Call (505)555-0142', 'Call (505) 555-0142.', '505.555.0142', '505–555–0142', '+1 505 555 0142', '1-800-GO-HOTEL', '(888) 555-STAY', 'London +44 (0)20 7946 0000', '020 7946 0000', 'Tél. 01 99 00 12 34', '+33 1 99 00 12 34', '03-5550-1234', '+61 2 5550 1234']) assert.equal(showsPhone(t), true, t);
  for (const t of ['Open 12/21/2026 to 01/02/2027', '01/02/2026', 'From $1,200.00 for 2 nights', '1240 rooms, 12 floors, 2026', 'Order 0012', '30327 Example Road', '800-COUNT sheets']) assert.equal(showsPhone(t), false, t);
});

test('on a page in another language, a missing English word proves nothing', async () => {
  const es = '<p>' + 'Un hotel pequeño junto al río con doce habitaciones y un jardín. '.repeat(12) + '</p>';
  const page = (lang) => `<!doctype html><html lang="${lang}"><head><title>Hotel Prueba</title></head><body><a href="#contact">Contacto</a>${es}</body></html>`;
  assert.equal((await crawl({ 'https://hotel.test.com/': page('es') })).english, false);
  // The words decide, not a tag the template left behind.
  assert.equal((await crawl({ 'https://hotel.test.com/': page('en') })).english, false);
  assert.equal((await crawl({ 'https://hotel.test.com/': html('') })).english, true);
  assert.equal(readsEnglish('Welcome', 'en-GB'), true);
  assert.equal(readsEnglish('Welcome', ''), true);
  assert.equal(readsEnglish('Bienvenido', 'es'), false);
});

test('the page’s words are the ones a visitor sees, one block apart from the next', async () => {
  const r = await crawl({ 'https://hotel.test.com/': html('<noscript><img src="https://px.test.com/a.gif?id=1"> <p>Turn on scripts</p></noscript><template><p>Hidden</p></template><ul><li>Rooms</li><li>Offers</li></ul><p>Call<br>505-555-0142</p>') });
  assert.ok(r.excerpt.startsWith('Rooms Offers Call 505-555-0142 A small hotel'), r.excerpt.slice(0, 80));
  assert.equal(r.contact.phoneInText, true);
});
