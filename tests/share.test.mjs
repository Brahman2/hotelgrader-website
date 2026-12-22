// The two edge functions behind a shared report link: the page's tags (grade-preview) and the picture (og-report).
// The hotel, city and state come from the address bar, so most of these feed them something hostile.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clean, escapeHtml, hotelIn, previewOf, rewriteHead } from '../netlify/edge-functions/lib/share.mjs';
import { HEIGHT, WIDTH, card, drawable, fit, wrap } from '../netlify/edge-functions/lib/card.mjs';
import gradePreview, { config as previewConfig } from '../netlify/edge-functions/grade-preview.mjs';
import ogReport, { config as imageConfig } from '../netlify/edge-functions/og-report.mjs';

// Stand-ins for the web's own classes, for machines that run these tests without Node.
globalThis.Headers ??= class {
  constructor(init = {}) { this.map = new Map(); for (const [k, v] of init.map ?? Object.entries(init)) this.set(k, v); }
  get(k) { return this.map.get(k.toLowerCase()) ?? null; }
  set(k, v) { this.map.set(k.toLowerCase(), String(v)); }
  delete(k) { this.map.delete(k.toLowerCase()); }
};
globalThis.Response ??= class {
  constructor(body, { status = 200, headers = {} } = {}) { this.data = body; this.status = status; this.headers = new Headers(headers); }
  clone() { return new Response(this.data, this); }
  async text() { return String(this.data); }
  async arrayBuffer() { return this.data; }
};

const params = (values) => ({ get: (k) => values[k] ?? null });
const link = (values, path = '/grade/') => `https://hotelgrader.com${path}?${Object.entries(values).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
const quietly = async (run) => { const { error } = console; console.error = () => {}; try { return await run(); } finally { console.error = error; } };

/** The head BaseLayout.astro builds for /grade, squeezed onto one line as Astro ships it. */
const PAGE = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><link rel="canonical" href="https://hotelgrader.com/grade/">'
  + '<meta name="robots" content="noindex"><title>Your report card · hotelgrader</title><meta name="description" content="A free report card.">'
  + '<meta property="og:title" content="Your report card"><meta property="og:description" content="A free report card."><meta property="og:type" content="website">'
  + '<meta property="og:url" content="https://hotelgrader.com/grade/"><meta property="og:image" content="https://hotelgrader.com/og.png?v=4">'
  + '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="A sample grade of B+ sits beside the text.">'
  + '<meta property="og:site_name" content="hotelgrader"><meta name="twitter:card" content="summary"><meta name="twitter:title" content="Your report card">'
  + '<meta name="twitter:description" content="A free report card."><meta name="twitter:image" content="https://hotelgrader.com/og.png?v=4"></head>'
  + '<body><svg><title>Logo</title></svg><p>Your report card</p></body></html>';
const REWRITTEN = ['description', 'og:title', 'og:description', 'og:url', 'og:image', 'og:image:alt', 'twitter:card', 'twitter:title', 'twitter:description', 'twitter:image'];
/** A tag's content exactly as written in the page, still escaped. Fails when the tag is there twice. */
const tag = (html, name) => { const all = [...html.matchAll(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`, 'g'))]; assert.equal(all.length, 1, `${name} appears ${all.length} times`); return all[0][1]; };
const pageFor = (values) => rewriteHead(PAGE, previewOf(hotelIn(params(values)), 'https://hotelgrader.com', values.k));

const MARLOW = { hotel: 'The Marlow Hotel', city: 'Portland', state: 'ME' };
const KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const HOSTILE = {
  quotes: 'The "Marlow" & Son\'s',
  script: '"><script>alert(1)</script><meta http-equiv="refresh" content="0;url=https://bad.example">',
  closing: '</title></head><body onload=alert(1)>',
  dollars: '$& $1 $` $\' $$ Hotel',
  emoji: 'Hotel 🏨👩‍🍳 Marlow',
  long: 'Marlow '.repeat(43).slice(0, 300),
};

// ---- what comes in ----

test('clean() keeps one line of visible text', () => {
  assert.equal(clean('  The \t Marlow\r\n Hotel ', 120), 'The Marlow Hotel');
  assert.equal(clean('The\u0000Marlow\u0007 Hotel\u009f', 120), 'The Marlow Hotel');
  // Right-to-left and other direction marks, zero-width spaces and joiners, a byte-order mark.
  assert.equal(clean('\u202eletoH\u202c \u200fThe\u200e \u2067Mar\u200blow\u2069\ufeff', 120), 'letoH The Marlow');
  assert.equal(clean('Marlow \ud83c Hotel', 120), 'Marlow Hotel');
  assert.equal(clean(null, 120), '');
});

test('clean() caps the length without cutting an emoji in half', () => {
  assert.equal([...clean('x'.repeat(300), 120)].length, 120);
  assert.equal(clean('🏨'.repeat(300), 120), '🏨'.repeat(120));
});

test('hotelIn() reads three fields, capped at 120, 80 and 80', () => {
  assert.deepEqual(hotelIn(params({ ...MARLOW, k: KEY, utm_source: 'x' })), MARLOW);
  const long = hotelIn(params({ hotel: 'h'.repeat(300), city: 'c'.repeat(300), state: 's'.repeat(300) }));
  assert.deepEqual([long.hotel.length, long.city.length, long.state.length], [120, 80, 80]);
  assert.deepEqual(hotelIn(params({ hotel: 'The Marlow Hotel' })), { hotel: 'The Marlow Hotel', city: '', state: '' });
});

test('hotelIn() finds no hotel in an empty or invisible name', () => {
  for (const hotel of [undefined, '', '   ', '\u200b\u202e\u200f', '\u0000\n']) assert.equal(hotelIn(params({ hotel, city: 'Portland' })), null);
});

// ---- the tags ----

test('the tags name the hotel and the city', () => {
  const p = previewOf(MARLOW, 'https://hotelgrader.com');
  assert.equal(p.title, 'Report card for The Marlow Hotel, Portland');
  assert.equal(p.url, 'https://hotelgrader.com/grade/?hotel=The%20Marlow%20Hotel&city=Portland&state=ME');
  assert.equal(p.image, 'https://hotelgrader.com/og/report?hotel=The%20Marlow%20Hotel&city=Portland&state=ME');
  const noCity = previewOf({ hotel: 'The Marlow Hotel', city: '', state: '' }, 'https://hotelgrader.com');
  assert.equal(noCity.title, 'Report card for The Marlow Hotel');
  assert.equal(noCity.image, 'https://hotelgrader.com/og/report?hotel=The%20Marlow%20Hotel');
});

test('og:url keeps the link’s own key, only when it looks like one, and the picture never gets it', () => {
  const p = previewOf(MARLOW, 'https://hotelgrader.com', KEY);
  assert.ok(p.url.endsWith(`&k=${KEY}`));
  assert.ok(!p.image.includes(KEY));
  for (const bad of ['"><script>', 'abc', 'x'.repeat(40), `${KEY}&for=web`, null, undefined]) assert.ok(!previewOf(MARLOW, 'https://hotelgrader.com', bad).url.includes('k='), String(bad));
});

test('rewriteHead() changes each sharing tag once and nothing else', () => {
  const html = pageFor(MARLOW);
  assert.match(html, /<title>Report card for The Marlow Hotel, Portland · hotelgrader<\/title>/);
  assert.equal(tag(html, 'og:title'), 'Report card for The Marlow Hotel, Portland');
  assert.equal(tag(html, 'twitter:title'), 'Report card for The Marlow Hotel, Portland');
  assert.equal(tag(html, 'twitter:card'), 'summary_large_image');
  assert.equal(tag(html, 'og:image'), 'https://hotelgrader.com/og/report?hotel=The%20Marlow%20Hotel&amp;city=Portland&amp;state=ME');
  assert.equal(tag(html, 'twitter:image'), tag(html, 'og:image'));
  assert.equal(tag(html, 'og:description'), tag(html, 'description'));
  // The old picture's description mentioned a sample grade.
  assert.ok(!/B\+/.test(html));
  // Still kept out of search, and everything it doesn't own is as it was.
  assert.equal(tag(html, 'robots'), 'noindex');
  for (const kept of ['og:type', 'og:image:width', 'og:image:height', 'og:site_name']) assert.equal(tag(html, kept), tag(PAGE, kept));
  assert.ok(html.includes('<link rel="canonical" href="https://hotelgrader.com/grade/">'));
  assert.equal(html.slice(html.indexOf('</head>')), PAGE.slice(PAGE.indexOf('</head>')));
});

test('a hostile name stays text', () => {
  for (const [kind, hotel] of Object.entries(HOSTILE)) {
    const html = pageFor({ hotel, city: '"><img src=x onerror=alert(1)>', state: '<!--' });
    const elements = (page) => [...page.matchAll(/<\/?[a-z!][^\s>]*/gi)].map((m) => m[0]).join(' ');
    assert.equal(elements(html), elements(PAGE), `${kind} added or removed an element`);
    assert.equal(tag(html, 'og:title'), escapeHtml(`Report card for ${clean(hotel, 120)}, ${clean('"><img src=x onerror=alert(1)>', 80)}`), kind);
  }
});

test('rewriteHead() copes with other markup', () => {
  const preview = previewOf(MARLOW, 'https://hotelgrader.com');
  const other = "<html><head><TITLE lang='en'>Old\n</TITLE><meta content='Old > new' property='og:title'/><META content=\"x\" NAME=description></head><body></body></html>";
  const html = rewriteHead(other, preview);
  assert.ok(!html.includes('Old') && !html.includes('content="x"'));
  for (const name of REWRITTEN) assert.ok(tag(html, name).length > 0, name);
  assert.equal((html.match(/<title>/g) ?? []).length, 1);
  // No head to work on: leave the page alone.
  for (const page of ['', '<p>Hello</p>', '{"json":true}']) assert.equal(rewriteHead(page, preview), page);
});

test('the site’s layout still has every tag this rewrites', () => {
  const layout = readFileSync(new URL('../src/layouts/BaseLayout.astro', import.meta.url), 'utf8');
  for (const name of REWRITTEN) assert.ok(layout.includes(`="${name}"`), `${name} has gone from BaseLayout.astro`);
});

// ---- the page function ----

const page = (body = PAGE, { status = 200, type = 'text/html; charset=UTF-8' } = {}) => new Response(body, { status, headers: { 'content-type': type, etag: '"abc"', 'cache-control': 'public, max-age=0, must-revalidate' } });
const open = (url, next) => gradePreview({ url, method: 'GET' }, { next });

test('a link that names a hotel gets its own tags, and no shared cache may keep them', async () => {
  const one = await open(link({ ...MARLOW, k: KEY }), async () => page());
  const html = await one.text();
  assert.equal(one.status, 200);
  assert.equal(tag(html, 'og:title'), 'Report card for The Marlow Hotel, Portland');
  assert.match(one.headers.get('cache-control'), /private/);
  assert.equal(one.headers.get('netlify-cdn-cache-control'), 'no-store');
  assert.equal(one.headers.get('etag'), null);
  const two = await (await open(link({ hotel: 'Fogline House', city: 'Portland' }), async () => page())).text();
  assert.ok(!two.includes('Marlow'));
});

test('without a hotel the page carries on untouched', async () => {
  let asked = 0;
  for (const url of ['https://hotelgrader.com/grade', link({ hotel: ' ' }), link({ choose: 'The Marlow Hotel' })]) assert.equal(await open(url, async () => { asked++; return page(); }), undefined);
  assert.equal(asked, 0);
});

test('anything that isn’t the page, or goes wrong, comes back untouched', async () => {
  for (const other of [page('Not found', { status: 404 }), page('{}', { type: 'application/json' }), page('Broken', { status: 500 })]) assert.equal(await open(link(MARLOW), async () => other), other);
  await quietly(async () => {
    const broken = page();
    broken.clone = () => { throw new Error('no body'); };
    assert.equal(await open(link(MARLOW), async () => broken), broken);
    assert.equal(await open(link(MARLOW), async () => { throw new Error('no page'); }), undefined);
  });
});

test('both forms of the address are covered, and an error skips the function', () => {
  // Share links are built as /grade/?hotel=…, the search box goes to /grade?hotel=…
  assert.deepEqual(previewConfig.path, ['/grade', '/grade/']);
  assert.equal(previewConfig.onError, 'bypass');
  assert.equal(previewConfig.cache, undefined);
});

// ---- the picture ----

/** The parts of a PNG, and its pixels as palette numbers. Reads only the kind of compression card.mjs writes. */
function read(png) {
  assert.deepEqual([...png.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const parts = {};
  for (let at = 8; at < png.length;) { const n = view.getUint32(at); parts[String.fromCharCode(...png.slice(at + 4, at + 8))] = png.slice(at + 8, at + 8 + n); at += 12 + n; }
  const z = parts.IDAT;
  let at = 16;
  const bit = () => (z[at >> 3] >> (at++ & 7)) & 1;
  const number = (n) => { let v = 0; for (let i = 0; i < n; i++) v |= bit() << i; return v; };
  const code = (n, c = 0) => { for (let i = 0; i < n; i++) c = (c << 1) | bit(); return c; };
  const symbol = () => { let c = code(7); if (c < 24) return 256 + c; c = code(1, c); if (c < 192) return c - 48; if (c < 200) return 280 + c - 192; return 144 + code(1, c) - 400; };
  assert.equal(number(3), 3); // the only block, standard codes
  const rows = new Uint8Array((WIDTH + 1) * HEIGHT);
  let to = 0;
  for (let s = symbol(); s !== 256; s = symbol()) {
    if (s < 256) { rows[to++] = s; continue; }
    const extra = s < 265 || s === 285 ? 0 : (s - 261) >> 2;
    const n = s === 285 ? 258 : s < 265 ? s - 254 : 3 + ((4 + ((s - 261) & 3)) << extra) + number(extra);
    const d = code(5), far = d < 4 ? 0 : (d >> 1) - 1;
    const back = d < 4 ? d + 1 : 1 + ((2 + (d & 1)) << far) + number(far);
    for (let i = 0; i < n; i++, to++) rows[to] = rows[to - back];
  }
  assert.equal(to, rows.length);
  return { parts, at: (x, y) => rows[y * (WIDTH + 1) + 1 + x] };
}
/** How many pixels each of the four pens touched inside a box. */
const inked = (p, x0 = 0, y0 = 0, x1 = WIDTH, y1 = HEIGHT) => { const n = [0, 0, 0, 0]; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const v = p.at(x, y); if (v % 64) n[v >> 6]++; } return n; };

test('the card is a 1200 x 630 PNG in ink, red pen and the brand colour, on paper', () => {
  const png = card(MARLOW);
  const p = read(png);
  const head = new DataView(p.parts.IHDR.buffer, p.parts.IHDR.byteOffset, 13);
  assert.deepEqual([head.getUint32(0), head.getUint32(4), head.getUint8(8), head.getUint8(9)], [1200, 630, 8, 3]);
  assert.equal(p.parts.PLTE.length, 768);
  assert.deepEqual([...p.parts.PLTE.slice(0, 3)], [245, 245, 247]);
  assert.ok(png.length < 100000, `${png.length} bytes`);
  const [ink, soft, red, iris] = inked(p);
  assert.ok(ink > 5000 && soft > 500 && red > 1000 && iris > 500, `${ink} ${soft} ${red} ${iris}`);
});

test('a long name wraps, then shrinks, and never runs off the card', () => {
  assert.deepEqual(fit('The Marlow Hotel', 1032).lines, ['The Marlow Hotel']);
  assert.equal(fit('The Lighthouse Inn at Casco Bay', 1032).lines.length, 2);
  assert.deepEqual(fit('Old Harbor Point Hotel and Conference Center at Casco Bay', 1032).lines, ['Old Harbor Point Hotel and', 'Conference Center at Casco Bay']);
  const names = [HOSTILE.long.slice(0, 120).trim(), 'M'.repeat(120), 'Old Harbor Point Hotel and Conference Center at Casco Bay', `${'W'.repeat(39)} `.repeat(3).trim()];
  for (const name of names) {
    const { size, lines } = fit(name, 1032);
    assert.ok(lines.length <= 3 && size >= 42, `${lines.length} lines at ${size}`);
    assert.ok(lines.every((l) => l.length * size * 0.57 <= 1032), name);
    const p = read(card({ hotel: name, city: 'W'.repeat(80), state: 'Maine' }));
    assert.deepEqual(inked(p, 0, 0, 60, HEIGHT), [0, 0, 0, 0]);
    assert.deepEqual(inked(p, 1140, 0, WIDTH, HEIGHT), [0, 0, 0, 0]);
    assert.deepEqual(inked(p, 0, 600, WIDTH, HEIGHT), [0, 0, 0, 0]);
  }
  // A long word is kept whole when smaller letters would fit it, and broken only when none would.
  assert.ok(fit('Hotel Donaudampfschiffahrtsgesellschaft', 1032).lines.includes('Donaudampfschiffahrtsgesellschaft'));
  assert.ok(fit('M'.repeat(200), 1032).lines[2].endsWith('…'));
  assert.deepEqual(wrap('aa bbbbbbb c', 3), ['aa', 'bbb', 'bbb', 'b c']);
});

test('the card draws names from many places, and steps aside for scripts it can’t', () => {
  assert.equal(drawable('ʻAlohilani Waikīkī'), 'ʻAlohilani Waikīkī');
  assert.equal(drawable('Waiki\u0304ki\u0304'), 'Waikīkī'); // the same letters sent as letter plus mark
  assert.equal(drawable('Hôtel Łódź & “Café”'), 'Hôtel Lódź & “Café”');
  assert.equal(drawable('Hotel 🏨👩‍🍳 Marlow'), 'Hotel Marlow');
  for (const name of ['ホテル', 'فندق', 'Отель', '🏨']) assert.ok(!drawable(name), name);
  assert.equal(card({ hotel: 'ホテル', city: 'Tokyo' }), null);
  assert.equal(card({ hotel: '🏨' }), null);
  // A place it can't draw is left off, not the whole card.
  assert.ok(card({ hotel: 'The Marlow Hotel', city: '東京' }).length > 1000);
});

const draw = (values) => ogReport({ url: link(values, '/og/report'), method: 'GET' });
const bytes = async (res) => new Uint8Array(await res.arrayBuffer());

test('/og/report answers with a picture that caches for a day, one for each hotel', async () => {
  const res = await draw(MARLOW);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=86400');
  assert.equal(res.headers.get('netlify-vary'), 'query=hotel|city|state');
  assert.equal(imageConfig.cache, 'manual');
  for (const hotel of [HOSTILE.quotes, HOSTILE.script, HOSTILE.dollars, HOSTILE.emoji, HOSTILE.long]) assert.equal((await draw({ hotel })).status, 200, hotel);
});

test('the picture never carries a grade, whatever the address says', async () => {
  const plain = await bytes(await draw(MARLOW));
  assert.deepEqual([...await bytes(await draw({ ...MARLOW, grade: 'F', score: '12', letter: 'F', k: KEY }))], [...plain]);
});

test('when there’s nothing to draw, or it fails, the site’s ordinary picture stands in', async () => {
  await quietly(async () => {
    const get = { get() { throw new Error('broken'); } };
    for (const res of [await draw({}), await draw({ city: 'Portland' }), await draw({ hotel: 'ホテル' })]) {
      assert.equal(res.status, 302);
      assert.equal(res.headers.get('location'), 'https://hotelgrader.com/og.png');
      assert.equal(res.headers.get('cache-control'), 'no-store');
    }
    assert.throws(() => hotelIn(get));
  });
  assert.equal(imageConfig.onError, '/og.png');
});
