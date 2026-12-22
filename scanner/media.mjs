// Collector: the hotel's own photos and video, read from its website.
//
// Works on pages the site crawl already fetched (the home page, plus the gallery
// page when the home page links to one). For a handful of the home page's
// largest photos it reads the first bytes of the file to learn the real pixel
// size, and the server's Last-Modified date. It never downloads whole files.
// Needs no API key and spends no searches.
//
// Assumptions worth knowing (each one is said in the report where it matters):
//   - What a photo shows is read from its alt text and file name. Untagged
//     photos can't be placed, so variety is scored only when enough are tagged.
//   - A photo's age comes from the server's Last-Modified date or a date in its
//     path (/2019/05/). A site migration can reset those, so it is a floor.
//   - A site that draws its gallery with script shows fewer photos than it has.

import { openPublic } from './net.mjs';

const BYTES = 65_536; // enough for any image header we read
const PROBES = 6;

/** What a photo shows, from words in its alt text or file name. */
export const KINDS = [
  ['rooms', /\b(rooms?|suites?|bed(room)?s?|king|queen|twin|guest ?rooms?|accommodations?|villas?|studio|loft|cottages?|bungalows?)\b/i],
  ['bathroom', /\b(bath(room)?s?|shower|tub|vanity|ensuite)\b/i],
  ['dining', /\b(dining|restaurant|bar|breakfast|brunch|dinner|food|dish|cocktails?|cafe|coffee|wine)\b/i],
  ['setting', /\b(exterior|facade|building|aerial|drone|views?|ocean|beach|sunset|sunrise|skyline|garden|courtyard|terrace|lanai|balcony|mountains?|lake|neighbou?rhood|downtown)\b/i],
  ['common', /\b(lobby|reception|lounge|entrance|library|rooftop|common|front desk)\b/i],
  ['pool', /\b(pool|swim(ming)?|hot ?tub|jacuzzi|cabanas?|whirlpool)\b/i],
  ['wellness', /\b(spa|massage|fitness|gym|wellness|sauna|yoga|treatment)\b/i],
  ['events', /\b(weddings?|meetings?|events?|ballroom|conference|banquet|boardroom)\b/i],
];
// Pictures that are furniture, not photos: logos, icons, card marks. These are matched as whole words, and only in
// the file's own name, its folder and its alt text. Matched anywhere in the address, "flag" hides every photo of a
// hotel in Flagstaff, and "pixel" hides every photo served by an image service called ShortPixel.
const JUNK_NAME = /\b(logos?|logotype|icons?|ico|sprites?|favicon|badges?|awards?|tripadvisor|trustyou|pixel|spacer|blank|placeholder|loader|loading|spinner|arrows?|chevron|flags?|avatars?|emojis?|map ?pin|markers?|payments?|visa|mastercard|amex|qr ?code|captcha|1x1|transparent)\b/i;
const JUNK_ALT = /\b(logos?|icons?|sprite|badge|arrows?|chevron|avatar|spinner|loader|placeholder|captcha|qr ?code|map ?pin|tripadvisor)\b/i;
const JUNK_DIR = /\/(icons?|logos?|sprites?|badges?|flags?|emojis?)\//i;
const JUNK_HOST = /(^|\.)(tripadvisor\.[a-z.]+|facebook\.com|doubleclick\.net|bbb\.org|google-analytics\.com|googletagmanager\.com)$/i;
const IMAGE_FILE = /\.(jpe?g|png|webp|avif)$/i;
const VIDEO_HOST = /youtube(-nocookie)?\.com\/(embed|watch)|youtu\.be\/|player\.vimeo\.com|stream\.mux\.com|cloudflarestream\.com|vimeo\.com\/\d|wistia\.(com|net)|fast\.wistia|vidyard\.com|brightcove|jwplayer|cloudinary\.com\/[^"']+\/video\//i;
// The same players as addresses with a film behind them, so a page that only warms up a connection doesn't count.
const PLAYS = /youtube(-nocookie)?\.com\/(embed\/|watch\?)|youtu\.be\/[\w-]{6}|player\.vimeo\.com\/(video|progressive)|vimeo\.com\/\d{5}|stream\.mux\.com\/\w|(cloudflarestream|videodelivery)\.(com|net)\/\w{8}|videopolis\.com\/\d|sproutvideo\.com\/embed|mediadelivery\.net\/(embed|play)|jwplatform\.com\/(players|manifests|videos)|dailymotion\.com\/embed|video\.wixstatic\.com\/video/i;
// Players that are set up by a name in the page's own tags.
const PLAYER_TAG = /\bwistia_(async|embed)|\bdata-spotlightr|\bdata-(vimeo|youtube|yt|wistia)(-video)?(-id|-url|-src)?=["']?[\w/:.-]{6}/i;
// Signs of a video we can't follow. Enough to stop us saying there is none.
const VIDEO_HINT = /\b(background|bg|hero|banner|header)[-_ ]?video\b|\bvideo[-_ ]?(bg|background|hero|banner|header|loop)\b|media_?type["']?\s*[:=]\s*["']video/i;
// A script that can write a video into the page, from a list we don't have.
const WRITES_VIDEO = /<video[\s>]|createElement\(["']video/i;
const TOUR = /matterport\.com|my\.matterport|kuula\.co|cupix|360 ?(tour|view)|virtual tour|panoee|eyespy360|tourmkr|3dvista/i;

const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const abs = (href, base) => { try { return new URL(href, base).toString(); } catch { return ''; } };

/** The widest candidate in a srcset, with its width when the srcset gives one. */
function widest(srcset, base) {
  let best = null;
  for (const part of String(srcset ?? '').split(/,\s+(?=\S)/)) {
    const [u, d] = part.trim().split(/\s+/);
    if (!u) continue;
    const w = /^\d+w$/.test(d ?? '') ? parseInt(d, 10) : /^[\d.]+x$/.test(d ?? '') ? Math.round(parseFloat(d) * 1000) : 0;
    if (!best || w > best.w) best = { url: abs(u, base), w };
  }
  return best;
}

/**
 * The photo behind an image service's address. Next.js, ShortPixel, Cloudflare and others put the original's address
 * inside their own, so every photo on the page can share one path and look like a single picture.
 */
export function realImage(u) {
  try {
    const x = new URL(u);
    const inner = x.searchParams.get('url') || x.searchParams.get('src') || x.searchParams.get('image');
    if (inner && (/\/_(next|vercel)\/image/.test(x.pathname) || IMAGE_FILE.test(inner.split(/[?#]/)[0]))) return new URL(inner, x.origin).toString();
    const wrapped = u.match(/^https?:\/\/[^/]+\/.*?(https?:\/{1,2}[^/].*)$/i);
    if (wrapped) return wrapped[1].replace(/^(https?:)\/+/i, '$1//');
    const cf = x.pathname.match(/^\/cdn-cgi\/image\/[^/]+\/(.+)$/);
    if (cf) return new URL(`/${cf[1]}`, x.origin).toString();
  } catch { /* not an address: use it as it is */ }
  return u;
}
// Settings an image server takes. They change the size or format, not which photo it is.
const SIZE_PARAM = /^(w|h|width|height|q|quality|fm|fit|auto|format|f|crop|dpr|v|ver|s|rect|resize|ssl|strip|sharp|scale|mode|anchor|rmode|t|ts|ixlib|ixid)$/i;
/** One key per photo, so the same picture in three sizes counts once. */
const photoKey = (u) => {
  try {
    const x = new URL(realImage(u));
    // An address with no file name, such as /image?id=12, needs its other settings to tell photos apart.
    const rest = IMAGE_FILE.test(x.pathname) ? '' : [...x.searchParams.entries()].filter(([k]) => !SIZE_PARAM.test(k)).map(([k, v]) => `${k}=${v}`).sort().join('&');
    const path = x.pathname.toLowerCase().replace(/(\.(jpe?g|png|webp|avif))+$/, '').replace(/(-scaled|-\d{2,4}x\d{2,4}|@\dx|[-_]\d{3,4}w)+$/, '');
    const name = path.split('/').pop();
    // Image servers put the size in the folder, so the same file turns up at several addresses. A distinctive name is
    // enough to know the photo; "1.jpg" or "hero.jpg" isn't, so those keep their whole address.
    const distinct = name.length >= 9 && !/^(image(-asset)?|photo|picture|img|hero(-image)?|slide(-image)?|slider|banner(-image)?|gallery(-image)?|header(-image)?|background(-image)?|featured-image|main-image|bg|unnamed|untitled(-design)?|fullsizerender|screen-?shot|download|original|default)?[-_ (]{0,2}\d{0,4}\)?$/.test(name);
    return (distinct ? name : `${x.hostname.replace(/^www\./, '')}${path}`) + (rest ? `?${rest}` : '');
  } catch { return u; }
};
const fileWords = (u) => { try { return decodeURIComponent(new URL(realImage(u)).pathname.split('/').pop() ?? '').replace(/\.[a-z0-9]+$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_.+\s]+/g, ' ').trim(); } catch { return ''; } };
/** Logos, icons and other furniture, by the picture's own name, folder or alt text. */
export function isJunkImage(u, alt = '') {
  try {
    const x = new URL(realImage(u));
    return JUNK_HOST.test(x.hostname) || JUNK_DIR.test(x.pathname) || JUNK_NAME.test(fileWords(u)) || JUNK_ALT.test(alt);
  } catch { return true; }
}
/** Every photo address written anywhere in the page's code, including the ones a script puts on the page later. */
function photosNamed(html, base) {
  const keys = new Set();
  const text = String(html ?? '').replace(/data:[^"')\s]+/g, '').replace(/\\u002F/gi, '/').replace(/\\\//g, '/').replace(/&amp;/g, '&');
  for (const m of text.matchAll(/(?:https?:)?\/{1,2}[^\s"'()<>\\,]{3,400}?\.(?:jpe?g|png|webp|avif)(?![a-z0-9])/gi)) {
    const u = abs(m[0], base);
    if (!u || isJunkImage(u)) continue;
    keys.add(photoKey(u));
  }
  // A gallery script may list its files by bare name and add the folder itself.
  for (const m of text.matchAll(/["'`]([\w@%+()\-. ]{1,120}\.(?:jpe?g|png|webp|avif))["'`]/gi)) {
    const u = abs(m[1], base);
    if (u && !isJunkImage(u)) keys.add(photoKey(u));
  }
  return keys;
}
const formatOf = (u) => (realImage(u).match(/\.(jpe?g|png|webp|avif|gif|svg)(?=$|[?#])/i)?.[1] ?? (u.match(/[?&](fm|format|f)=(webp|avif|jpe?g|png)/i)?.[2] ?? '')).toLowerCase().replace('jpeg', 'jpg');
/** A date in a photo's path, as WordPress and most CMSs file uploads: /2019/05/. */
const pathDate = (u) => { const m = realImage(u).match(/\/(20[0-3]\d)[/-](0[1-9]|1[0-2])\//); return m ? `${m[1]}-${m[2]}-15` : ''; };

/** Every content photo on one parsed page. */
export function photosOn(root, base) {
  const out = [];
  const page = base.split('#')[0];
  const push = (url, { w = 0, h = 0, alt = '', srcset = false, hero = false } = {}) => {
    if (!/^https?:/i.test(url) || url.split('#')[0] === page) return; // an empty address resolves to the page itself
    const fmt = formatOf(url);
    if (fmt === 'svg' || fmt === 'gif') return;
    if (isJunkImage(url, alt)) return;
    if ((w && w < 150) || (h && h < 100)) return; // icons and thumbnails of other things
    out.push({ url, key: photoKey(url), w, alt: tidy(alt).slice(0, 120), words: `${alt} ${fileWords(url)}`, format: fmt, srcset, hero });
  };
  const imgs = root.querySelectorAll('img');
  imgs.forEach((img, i) => {
    const source = img.parentNode?.rawTagName?.toLowerCase() === 'picture' ? img.parentNode.querySelector('source[srcset], source[data-srcset]') : null;
    const set = [img.getAttribute('data-srcset'), img.getAttribute('data-lazy-srcset'), img.getAttribute('srcset'), source?.getAttribute('data-srcset'), source?.getAttribute('srcset')].find((s) => s && !/^\s*data:/i.test(s)) ?? '';
    const big = widest(set, base);
    const src = ['data-src', 'data-lazy-src', 'data-lazy', 'data-original', 'data-flickity-lazyload', 'data-splide-lazy', 'src'].map((k) => img.getAttribute(k)).find(Boolean) ?? '';
    const url = big?.url || abs(src, base);
    const w = big?.w || parseInt(img.getAttribute('width') ?? '', 10) || 0;
    const h = parseInt(img.getAttribute('height') ?? '', 10) || 0;
    push(url, { w, h, alt: img.getAttribute('alt') || img.getAttribute('title') || '', srcset: !!set, hero: i < 3 });
  });
  // Full-width banners are often CSS backgrounds.
  for (const el of root.querySelectorAll('[style*="background"], [data-bg], [data-background], [data-background-image]')) {
    const raw = el.getAttribute('data-bg') || el.getAttribute('data-background') || el.getAttribute('data-background-image') || (el.getAttribute('style') ?? '').match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/i)?.[1] || '';
    if (raw) push(abs(raw, base), { alt: el.getAttribute('aria-label') || '', hero: true });
  }
  // The same, set in the page's own style blocks.
  for (const el of root.querySelectorAll('style')) for (const m of (el.text ?? '').matchAll(/url\(\s*['"]?([^'")\s]+\.(?:jpe?g|png|webp|avif)[^'")\s]*)['"]?\s*\)/gi)) push(abs(m[1], base));
  return out;
}

/** Pixel size from the first bytes of a JPEG, PNG, WebP, GIF or AVIF file. */
export function imageSize(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const u16 = (i) => (b[i] << 8) | b[i + 1];
  const u32 = (i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  const le16 = (i) => b[i] | (b[i + 1] << 8);
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { w: u32(16), h: u32(20), type: 'png' };
  if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { w: le16(6), h: le16(8), type: 'gif' };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i++; continue; }
      // Start-of-frame markers carry the size; DHT (c4), JPG (c8) and DAC (cc) don't.
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: u16(i + 7), h: u16(i + 5), type: 'jpg' };
      i += 2 + u16(i + 2);
    }
    return null;
  }
  if (b.length > 30 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') {
    const chunk = String.fromCharCode(...b.slice(12, 16));
    if (chunk === 'VP8X') return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)), type: 'webp' };
    if (chunk === 'VP8 ') return { w: le16(26) & 0x3fff, h: le16(28) & 0x3fff, type: 'webp' };
    if (chunk === 'VP8L') { const x = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24); return { w: (x & 0x3fff) + 1, h: ((x >> 14) & 0x3fff) + 1, type: 'webp' }; }
    return null;
  }
  // AVIF / HEIF: the 'ispe' box holds the size.
  for (let i = 4; i + 16 < b.length && i < 4096; i++) {
    if (b[i] === 0x69 && b[i + 1] === 0x73 && b[i + 2] === 0x70 && b[i + 3] === 0x65) return { w: u32(i + 8), h: u32(i + 12), type: 'avif' };
  }
  return null;
}

/** Read the start of one image: its pixel size and the server's date for it. */
async function probe(url, ua, timeout) {
  try {
    const res = await openPublic(url, { headers: { 'User-Agent': ua, Range: `bytes=0-${BYTES - 1}`, Accept: 'image/avif,image/webp,image/*,*/*;q=0.8' }, signal: AbortSignal.timeout(timeout) });
    if (!res.ok && res.status !== 206) return { url, ok: false, status: res.status };
    // Some servers ignore Range and send the whole file: stop reading once we have enough.
    const reader = res.body?.getReader();
    const parts = [];
    let got = 0;
    while (reader && got < BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); got += value.length;
    }
    try { await reader?.cancel(); } catch { /* already closed */ }
    const buf = new Uint8Array(got);
    let at = 0;
    for (const p of parts) { buf.set(p.subarray(0, Math.min(p.length, got - at)), at); at += p.length; }
    const size = imageSize(buf);
    const lm = res.headers.get('last-modified');
    const total = Number(res.headers.get('content-range')?.split('/')[1] || (res.status === 200 ? res.headers.get('content-length') : 0)) || null;
    return { url, ok: !!size, w: size?.w ?? null, h: size?.h ?? null, type: size?.type ?? '', bytes: total, modified: lm && !Number.isNaN(Date.parse(lm)) ? new Date(lm).toISOString().slice(0, 10) : '' };
  } catch {
    return { url, ok: false };
  }
}

/**
 * Photos and video on the hotel's site.
 * `home` is the parsed home page; `gallery` the parsed gallery page or null.
 */
export async function readMedia({ home, homeHtml, base, gallery = null, galleryUrl = '', galleryHtml = '', ua, timeout = 2500, now = new Date() }) {
  const onHome = photosOn(home, base);
  const onGallery = gallery ? photosOn(gallery, galleryUrl || base) : [];
  const byKey = new Map();
  for (const p of [...onHome, ...onGallery]) if (!byKey.has(p.key)) byKey.set(p.key, p);
  const all = [...byKey.values()];
  // Galleries drawn by script leave few pictures in the page itself, but their addresses are in its code.
  const inHome = new Set([...onHome.map((p) => p.key), ...photosNamed(homeHtml, base)]);
  const inGallery = new Set([...onGallery.map((p) => p.key), ...photosNamed(galleryHtml, galleryUrl || base)]);
  const named = new Set([...inHome, ...inGallery]);

  // The real size of the home page's leading photos: the first few, and the widest by their own markup.
  const homeUnique = [...new Map(onHome.map((p) => [p.key, p])).values()];
  const pick = [...homeUnique.filter((p) => p.hero), ...[...homeUnique].sort((a, b) => b.w - a.w)];
  const toProbe = [...new Map(pick.map((p) => [p.key, p])).values()].slice(0, PROBES);
  const probed = await Promise.all(toProbe.map((p) => probe(p.url, ua, timeout)));
  const sized = probed.filter((p) => p.ok && p.w);
  const longEdge = (p) => Math.max(p.w, p.h);

  // What the photos show.
  const tagged = all.filter((p) => tidy(p.words).length >= 3 && KINDS.some(([, re]) => re.test(p.words)));
  const kinds = Object.fromEntries(KINDS.map(([k, re]) => [k, all.filter((p) => re.test(p.words)).length]).filter(([, n]) => n > 0));

  // How old the photos are, by the server's date or a date in the path. With both, the earlier one: a server gives a
  // file a new date whenever it makes the photo smaller or moves it.
  const sentOn = new Map(toProbe.map((p, i) => [p.key, probed[i].modified]));
  const dates = all.map((p) => [pathDate(p.url), sentOn.get(p.key)].filter(Boolean).sort()[0]).filter(Boolean).sort();
  const months = (d) => Math.max(0, Math.round((now - Date.parse(`${d}T00:00:00Z`)) / (30.4 * 86400000)));
  const medianDate = dates.length ? dates[Math.floor(dates.length / 2)] : '';

  // Video and virtual tours anywhere on the pages we read.
  const html = `${homeHtml}\n${galleryHtml}`;
  const code = [home, gallery].filter(Boolean).flatMap((d) => d.querySelectorAll('script').map((s) => s.rawText)).join('\n');
  // Frames in the page, and frames a script holds and writes in later: some builders keep the main video there.
  const written = [...html.replace(/\\([/"'])/g, '$1').matchAll(/<iframe\b[^>]{0,2000}?\ssrc=["']([^"']+)/gi)].map((m) => m[1]);
  const frames = [...new Set([...[home, gallery].filter(Boolean).flatMap((r) => r.querySelectorAll('iframe[src], iframe[data-src]').map((f) => f.getAttribute('src') || f.getAttribute('data-src') || '')), ...written])];
  const videoTags = [home, gallery].filter(Boolean).reduce((n, r) => n + r.querySelectorAll('video').length, 0);
  // A film the page links to, or a player its own code sets up by id, is a video too.
  const linked = [home, gallery].filter(Boolean).flatMap((r) => r.querySelectorAll('a[href]').map((a) => a.getAttribute('href') || ''));
  const scripted = [...html.matchAll(/\bvideoId["']?\s*[:=]\s*["']([\w-]{6,})/g)].map((m) => `https://www.youtube.com/embed/${m[1]}`);
  const addressed = [...new Set([...html.replace(/\\\//g, '/').matchAll(/(?:https?:)?\/\/[^\s"'<>\\]{8,300}/g)].map((m) => m[0]).filter((u) => PLAYS.test(u)))];
  const embeds = [...new Set([...[...frames, ...linked, ...scripted].filter((u) => VIDEO_HOST.test(u) || PLAYS.test(u)), ...addressed])];
  const players = PLAYER_TAG.test(html) ? 1 : 0;
  const mp4 = new Set(html.replace(/\\\//g, '/').match(/(?<![^"'\s()<>=,])[^"'\s()<>=,]+\.(mp4|webm|m3u8|mov)\b/gi) ?? []).size;
  const ogVideo = /<meta[^>]{1,500}property=["']og:video/i.test(html);

  // A photo's format: what the server actually sent when we read it, else its address.
  const sentType = new Map(sized.map((p) => [p.url, p.type]));
  const fmt = (p) => sentType.get(p.url) || p.format;
  const formats = Object.fromEntries(['jpg', 'png', 'webp', 'avif'].map((f) => [f, all.filter((p) => fmt(p) === f).length]).filter(([, n]) => n > 0));
  return {
    count: named.size,
    placed: all.length,
    onHome: homeUnique.length,
    onGallery: onGallery.length,
    galleryRead: !!gallery,
    // A gallery page with next to nothing of its own loads its photos after the page does, so the count means little.
    galleryThin: !!gallery && [...inGallery].filter((k) => !inHome.has(k)).length < 6,
    galleryUrl: gallery ? galleryUrl : '',
    // Pixel sizes we read from the files themselves.
    sized: sized.map((p) => ({ url: p.url, w: p.w, h: p.h, type: p.type, bytes: p.bytes, modified: p.modified })),
    probed: probed.length,
    largest: sized.length ? Math.max(...sized.map(longEdge)) : null,
    // The lead photo: the largest of the photos at the top of the page (the first few, and CSS banners).
    hero: (() => { const lead = sized.filter((p) => toProbe.find((t) => t.url === p.url)?.hero); return lead.length ? Math.max(...lead.map(longEdge)) : sized[0] ? longEdge(sized[0]) : null; })(),
    sharp: sized.filter((p) => longEdge(p) >= 1200).length,
    // What the photos show.
    tagged: tagged.length,
    kinds,
    // Age.
    dated: dates.length,
    medianDate,
    medianMonths: medianDate ? months(medianDate) : null,
    newest: dates.at(-1) ?? '',
    // Delivery.
    responsive: all.filter((p) => p.srcset).length,
    formats,
    modern: all.filter((p) => fmt(p) === 'webp' || fmt(p) === 'avif').length,
    // Video.
    video: { tags: videoTags, embeds: embeds.length + players, hint: VIDEO_HINT.test(html) || WRITES_VIDEO.test(code), files: mp4, og: ogVideo, hosts: [...new Set(embeds.map((u) => { try { return new URL(abs(u, base)).hostname.replace(/^www\.|^player\.|^fast\./, ''); } catch { return ''; } }).filter(Boolean))] },
    tour: TOUR.test(html) || frames.some((u) => TOUR.test(u)),
  };
}

