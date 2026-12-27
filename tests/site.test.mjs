// The website crawl, against small pages that copy markup found on real hotel sites (December 2026).
// Each test is a fault a report would have stated about a hotel that didn't have it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readsEnglish, scanSite, showsPhone, shutsOut } from '../scanner/site.mjs';
import { isJunkImage, realImage } from '../scanner/media.mjs';

const NOW = new Date('2026-12-22T06:00:00Z');
const words = '<p>' + 'A small hotel by the river with twelve rooms and a garden. '.repeat(12) + '</p>';
const html = (body, head = '') => `<!doctype html><html lang="en"><head><title>Hotel Test</title>${head}</head><body>${body}${words}</body></html>`;

/** Run the crawl with the web replaced by `pages`: address → { body, bytes, type, modified, status, url, to, down }. */
async function crawl(pages, start = 'https://hotel.test.com/', { probe = async () => ({ result: 'unsure' }), email = async () => null } = {}) {
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => {
    const p = pages[String(u)];
    if (!p) return { ok: false, status: 404, url: String(u), headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
    const page = typeof p === 'string' ? { body: p } : p;
    if (page.down) throw new Error('dropped');
    const status = page.status ?? 200;
    return {
      ok: status < 300, status, url: page.url ?? String(u),
      headers: { get: (k) => ({ 'content-type': page.type ?? 'text/html', location: page.to, 'last-modified': page.modified })[k.toLowerCase()] ?? null },
      arrayBuffer: async () => (page.bytes ?? new TextEncoder().encode(page.body ?? '')).buffer,
    };
  };
  try { return await scanSite(start, { now: NOW, probe, email }); } finally { globalThis.fetch = real; }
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
  assert.deepEqual(drawn.inScripts, { phone: true, reach: true, signup: true, h1: true, schema: false });
  assert.equal(drawn.contact.phones.length, 0);
  const plain = await crawl({ 'https://hotel.test.com/': html('<script>var settings = {"showUntilSignup":true,"restockNotificationsMailingListSignUpEnabled":false,"id":"8064612345"};</script>') });
  assert.deepEqual(plain.inScripts, { phone: false, reach: false, signup: false, h1: false, schema: false });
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

const HOME = 'https://hotel.test.com/';

test('a bot check or an empty shell is not graded as the hotel’s site', async () => {
  const wall = await crawl({ [HOME]: { status: 202, body: html('') } });
  assert.equal(wall.ok, false);
  const shell = await crawl({ [HOME]: '<!doctype html><html><head><title>One moment</title></head><body><p>Checking your browser</p></body></html>' });
  assert.equal(shell.ok, false);
  assert.match(shell.error, /nearly empty/);
});

test('a page is read in its own character set, and its links from the address it gives', async () => {
  const text = `<!doctype html><html lang="fr"><head><meta charset="windows-1252"><base href="https://hotel.test.com/fr/"><title>H\xf4tel Test</title></head><body><a href="contact">Contact</a>${words}</body></html>`;
  const bytes = Uint8Array.from([...text].map((c) => c.charCodeAt(0)));
  const r = await crawl({ [HOME]: { bytes } });
  assert.equal(r.title, 'Hôtel Test');
  assert.equal(r.contact.page, 'https://hotel.test.com/fr/contact');
});

test('tags count in any case, and by either attribute', async () => {
  const r = await crawl({ [HOME]: html('<A HREF="Mailto:Stay@test.com">Write to us</A><a href="TEL:+15055550142">Call</a>', '<META NAME="Description" CONTENT="Twelve rooms by the river."><meta name="Viewport" content="width=device-width"><meta name="og:title" content="Hotel Test"><meta name="description" content="">') });
  assert.equal(r.description, 'Twelve rooms by the river.');
  assert.equal(r.viewport, true);
  assert.equal(r.og.title, 'Hotel Test');
  assert.deepEqual(r.contact.emails, ['stay@test.com']);
  assert.deepEqual(r.contact.phones, ['+15055550142']);
});

test('hotel markup counts however the page writes it', async () => {
  const block = (type, attr = 'application/ld+json') => html('', `<script type="${attr}">{"@context":"https://schema.org","@type":"${type}","name":"Hotel Test"}</script>`);
  for (const page of [block('https://schema.org/Hotel'), block('Hotel', 'application/ld+json; charset=utf-8'), block('schema:LodgingBusiness'),
    html('<div itemscope itemtype="https://schema.org/Hotel"><span itemprop="name">Hotel Test</span><span itemprop="telephone">505-555-0142</span></div>')]) {
    const r = await crawl({ [HOME]: page });
    assert.equal(r.schema.lodging?.name, 'Hotel Test');
  }
  const tags = await crawl({ [HOME]: html('<div itemscope itemtype="http://schema.org/Hotel"><span itemprop="telephone">505-555-0142</span></div>') });
  assert.equal(tags.schema.lodging.has.telephone, true);
  assert.equal(tags.schema.lodging.has.address, false);
  assert.equal((await crawl({ [HOME]: html('<div itemscope itemtype="https://schema.org/BreadcrumbList"></div>') })).schema.lodging, null);
});

test('a sitemap we couldn’t open is not called missing', async () => {
  const none = await crawl({ [HOME]: html('') });
  assert.equal(none.sitemap.found, false);
  assert.equal(none.sitemap.unsure, undefined);
  const down = await crawl({ [HOME]: html(''), 'https://hotel.test.com/sitemap.xml': { status: 503 } });
  assert.equal(down.sitemap.unsure, true);
  const other = await crawl({ [HOME]: html(''), 'https://hotel.test.com/sitemap.xml': { status: 403 }, 'https://hotel.test.com/wp-sitemap.xml': { body: '<sitemapindex><sitemap><loc>x</loc></sitemap></sitemapindex>', type: 'text/xml' } });
  assert.equal(other.sitemap.found, true);
  assert.equal(other.sitemap.unsure, undefined);
});

test('robots.txt shuts everyone out only when nothing is allowed back in', () => {
  assert.equal(shutsOut('User-agent: *\nDisallow: /'), true);
  assert.equal(shutsOut('User-agent: BadBot\nDisallow: /\n\nUser-agent: *\nDisallow: /admin'), false);
  assert.equal(shutsOut('User-agent: BadBot\nUser-agent: *\nDisallow: / # all of it'), true);
  assert.equal(shutsOut('User-agent: *\nDisallow: /\nAllow: /rooms'), false);
  // Google follows its own group when there is one.
  assert.equal(shutsOut('User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nDisallow: /admin'), false);
  assert.equal(shutsOut('User-agent: *\nDisallow:\n\nUser-agent: Googlebot\nDisallow: /'), true);
});

test('an address in plain sight is a way to write, and a stray word is not a chat', async () => {
  const r = await crawl({ [HOME]: html('<p>Write to stay@test.com. The snow can drift, and the kettle will whistle.</p>') });
  assert.deepEqual(r.contact.emails, ['stay@test.com']);
  assert.equal(r.chat, false);
  assert.equal(r.signup.provider, '');
  assert.equal((await crawl({ [HOME]: html('<script src="https://js.driftt.com/include/1.js"></script>') })).chat, true);
});

test('a date is past only when it is past however it is read', async () => {
  const at = async (d) => (await crawl({ [HOME]: html(`<a href="https://hotels.cloudbeds.com/reservation/abc?checkin=${d}">Book now</a>`) })).booking.staleCount;
  assert.equal(await at('2026-10-01'), 1);
  assert.equal(await at('03/09/2026'), 1, 'March or September, both gone');
  assert.equal(await at('02/01/2027'), 0);
  assert.equal(await at('12/01/2027'), 0);
});

test('a booking link that dropped the connection is not called broken', async () => {
  const link = 'https://hotels.cloudbeds.com/reservation/abc';
  const page = html(`<a href="${link}">Book now</a>`);
  assert.equal((await crawl({ [HOME]: page, [link]: { down: true } })).booking.firstStep.blocked, true);
  const gone = (await crawl({ [HOME]: page })).booking.firstStep;
  assert.equal(gone.blocked, false);
  assert.equal(gone.status, 404);
});

test('sharing buttons and other companies’ pages are not the hotel’s profiles', async () => {
  const r = await crawl({ [HOME]: html('<a href="https://www.facebook.com/sharer/sharer.php?u=x">Share</a><a href="https://www.facebook.com/privacy/policy">Policy</a><a href="https://www.netflix.com/title/1">Watch</a><a href="https://www.instagram.com/p/abc/">A post</a><a href="https://www.facebook.com/hoteltest">Facebook</a><a href="https://www.instagram.com/hotel.test/">Instagram</a>') });
  assert.equal(r.social.facebook.handle, 'hoteltest');
  assert.equal(r.social.instagram.handle, 'hotel.test');
  assert.equal(r.social.x, undefined);
});

test('an address that forwards somewhere private is refused', async () => {
  for (const to of ['http://127.0.0.1/', 'http://localhost/admin', 'https://intranet.local/', 'https://user:pass@hotel.test.com/']) {
    const r = await crawl({ [HOME]: { status: 302, to } });
    assert.equal(r.ok, false, to);
  }
  const moved = await crawl({ [HOME]: { status: 301, to: 'https://www.test-hotel.com/' }, 'https://www.test-hotel.com/': html('<h1>Hotel Test</h1>') });
  assert.equal(moved.ok, true);
});

test('a film the page links to is a video, and photos that share one file name are counted apart', async () => {
  const r = await crawl({ [HOME]: html(`<a href="https://www.youtube.com/watch?v=EPf0EqmW9u4">Watch our film</a>${[1, 2, 3, 4].map((n) => `<img src="https://images.test.com/content/v1/site/${n}/image-asset.jpeg" width="1200">`).join('')}`) });
  assert.equal(r.media.video.embeds, 1);
  assert.equal(r.media.count, 4);
});

test('an email signup is found however the page brings it in', async () => {
  const at = async (body) => (await crawl({ 'https://hotel.test.com/': html(body) })).signup.found;
  assert.equal(await at('<iframe title="Newsletter Signup Form" data-lazy-src="https://forms.example/new/12"></iframe>'), true);
  assert.equal(await at('<iframe src="https://hotel.test.com/embed/newsletter.html"></iframe>'), true);
  assert.equal(await at('<h4>EMAIL SIGNUP</h4><script src="https://app.e2ma.net/app2/audience/tts_signup/1/2/"></script>'), true);
  assert.equal(await at('<a href="/join-enews">Join E-news</a>'), true);
  assert.equal(await at('<a href="https://pms.example/newsletter/join.aspx?ID=5"><img src="/btn.jpg" alt=""></a>'), true);
});

test('a hint of a signup, a phone number or a way to write stops us saying there is none', async () => {
  const bare = await crawl({ 'https://hotel.test.com/': html('<p>Welcome.</p><script>store.subscribe(() => render());</script>') });
  assert.deepEqual([bare.signup.found, bare.inScripts.signup, bare.inScripts.phone, bare.inScripts.reach], [false, false, false, false]);
  const hint = await crawl({ 'https://hotel.test.com/': html('<div id="mailing-list-popup"></div><a href="/connect">Connect</a><script type="application/ld+json">{"@type":"Hotel","telephone":"406.555.0142","email":"stay@test.com"}</script>') });
  assert.deepEqual([hint.signup.found, hint.inScripts.signup, hint.inScripts.phone, hint.inScripts.reach], [false, true, true, true]);
});

test('a film in the background is a video, whoever plays it', async () => {
  const at = async (body) => (await crawl({ 'https://hotel.test.com/': html(body) })).media.video;
  for (const body of [
    '<div class="video-bg" data-embed=https://player.vimeo.com/video/100200300?dnt=1></div>',
    '<div class="wistia_embed wistia_async_abc123def4 volume=0"></div>',
    '<div id="bg-video" data-spotlightr="MTIzNDU2Nw=="></div>',
    '<script>var hero = { mediaType: "video", video: "<iframe src=\\"https://media.videopolis.com/1.0/api/getById/en/0a1b2c3d.html\\"></iframe>" };</script>',
  ]) assert.ok((await at(body)).embeds > 0, body);
  const warm = await at('<link rel="preconnect" href="https://player.vimeo.com">');
  assert.deepEqual([warm.embeds, warm.hint], [0, false]);
  assert.equal((await at('<div class="hero-video"></div>')).hint, true);
  assert.equal((await at('<script>const slide = (x) => x.film ? "<video controls src=" + x.film + ">" : x.photo;</script>')).hint, true);
});

test('a gallery that fills itself after loading is not counted as a small one', async () => {
  const empty = await crawl({ 'https://hotel.test.com/': html('<img src="/img/river-suite-one.jpg"><a href="/gallery">Gallery</a>'), 'https://hotel.test.com/gallery': html('<div class="gallery-grid"></div>') });
  assert.equal(empty.media.galleryThin, true);
  const files = Array.from({ length: 40 }, (_, i) => `'river-suite-${i + 1}.webp'`).join(', ');
  const listed = await crawl({ 'https://hotel.test.com/': html('<img src="/img/lobby-by-the-river.jpg"><a href="/gallery">Gallery</a>'), 'https://hotel.test.com/gallery': html(`<script>const files = [${files}];</script>`) });
  assert.equal(listed.media.galleryThin, false);
  assert.equal(listed.media.count, 41);
});

test('a photo is as old as the earlier of its two dates', async () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 7, 128, 0, 0, 4, 56, 8, 2, 0, 0, 0]);
  const at = (y, n) => `https://hotel.test.com/uploads/${y}/03/river-suite-${n}.png`;
  const pages = { 'https://hotel.test.com/': html([1, 2, 3, 4, 5, 6].map((n) => `<img src="${at(2021, n)}">`).join('')) };
  for (const n of [1, 2, 3, 4, 5, 6]) pages[at(2021, n)] = { bytes: png, type: 'image/png', modified: 'Tue, 04 Nov 2025 10:00:00 GMT' };
  const r = await crawl(pages);
  assert.equal(r.media.dated, 6);
  assert.equal(r.media.medianDate, '2021-03-15');
});

test('an empty photo address is not a photo', async () => {
  const r = await crawl({ 'https://hotel.test.com/': html('<div data-bg=""></div><div style="background-image: url(#)"></div><img src="/img/lobby-by-the-river.jpg">') });
  assert.equal(r.media.count, 1);
});

test('a rewards club, a tool that opens over the page and a help page each stop us saying there is none', async () => {
  const at = async (body) => (await crawl({ 'https://hotel.test.com/': html(body) })).inScripts;
  for (const body of ['<a href="/join">Sign Up & Unlock Rewards</a>', '<button>Join Quill Rewards</button>', '<script src="https://chimpstatic.com/mcjs-connected/js/users/1/2.js"></script>']) assert.equal((await at(body)).signup, true, body);
  for (const body of ['<a href="/help">Need Help?</a>', '<a href="/support">Support</a>', '<a href="/care">Guest Services</a>']) assert.equal((await at(body)).reach, true, body);
  const plain = await at('<a href="/spa">Join us for dinner</a><a href="/causes">Support local artists</a>');
  assert.deepEqual([plain.signup, plain.reach], [false, false]);
});

test('hotel markup that a script adds later is not called missing', async () => {
  const later = await crawl({ 'https://hotel.test.com/': html('<script>const s = document.createElement("script"); s.type = "application/ld+json"; s.text = window.data; document.head.append(s);</script>') });
  assert.equal(later.schema.lodging, null);
  assert.equal(later.inScripts.schema, true);
});

test('the crawl keeps each word on the page once, plainly spelled', async () => {
  const r = await crawl({ 'https://hotel.test.com/': html('<h1>Hôtel Quillhaven</h1><img src="/a.jpg" alt="The Quillhaven garden">') });
  const said = r.said.split(' ');
  assert.ok(['hotel', 'quillhaven', 'garden', 'river'].every((w) => said.includes(w)));
  assert.equal(new Set(said).size, said.length);
});

test('a credit link to the engine maker’s own website is not the hotel’s booking engine', async () => {
  const credit = '<footer>Website by <a href="https://www.siteminder.com/canvas">Canvas</a> <a href="https://www.cloudbeds.com/booking-engine/">Cloudbeds</a></footer>';
  const r = await crawl({ 'https://hotel.test.com/': html(`<form action="https://direct-book.com/properties/quaysidehoteldirect"><button>Book now</button></form>${credit}`) });
  assert.equal(r.booking.main, 'https://direct-book.com/properties/quaysidehoteldirect');
  assert.equal(r.booking.engine, 'SiteMinder');
  const only = await crawl({ 'https://hotel.test.com/': html(credit) });
  assert.equal(only.booking.engine, '');
  assert.equal(only.booking.main, '');
  const real = await crawl({ 'https://hotel.test.com/': html('<a href="https://hotels.cloudbeds.com/reservation/aB12cD">Book</a>') });
  assert.equal(real.booking.engine, 'Cloudbeds');
  const own = await crawl({ 'https://hotel.test.com/': html('<a href="https://www.siteminder.com/reservations/quayside">Book</a>') });
  assert.equal(own.booking.engine, 'SiteMinder');
});

test('an engine’s bare front page never counts, and a link to one hotel on the maker’s site does', async () => {
  for (const u of ['https://www.d-edge.com/', 'https://www.bookassist.org/?utm_source=hotel', 'https://roomraccoon.co.uk/', 'https://www.simplebooking.it/']) {
    const r = await crawl({ 'https://hotel.test.com/': html(`<footer>Website by <a href="${u}">them</a></footer>`) });
    assert.deepEqual([r.booking.engine, r.booking.main], ['', ''], u);
  }
  for (const [u, name] of [['https://www.freetobook.com/affiliates/reservation.php?w_id=1234', 'freetobook'], ['https://www.simplebooking.it/ibe2/hotel/1234', 'Simple Booking'], ['https://beds24.com/booking2.php?propid=1234', 'Beds24']]) {
    const r = await crawl({ 'https://hotel.test.com/': html(`<a href="${u}">See prices</a>`) });
    assert.equal(r.booking.engine, name, u);
  }
});
