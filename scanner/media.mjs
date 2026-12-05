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
const JUNK = /(logo|icon|sprite|favicon|badge|award|tripadvisor|trustyou|pixel|spacer|blank|placeholder|loader|spinner|arrow|flag|avatar|emoji|map-?pin|marker|payment|visa|mastercard|amex|qr-?code|captcha|1x1|transparent)/i;
const VIDEO_HOST = /youtube\.com\/(embed|watch)|youtu\.be\/|player\.vimeo\.com|vimeo\.com\/\d|wistia\.(com|net)|fast\.wistia|vidyard\.com|brightcove|jwplayer|cloudinary\.com\/[^"']+\/video\//i;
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

/** One key per photo, so the same picture in three sizes counts once. */
const photoKey = (u) => { try { const x = new URL(u); return (x.hostname + x.pathname).toLowerCase().replace(/-\d{2,4}x\d{2,4}(?=\.\w+$)/, '').replace(/@\dx(?=\.\w+$)/, '').replace(/\.(jpe?g|png|webp|avif)$/, ''); } catch { return u; } };
const fileWords = (u) => { try { return decodeURIComponent(new URL(u).pathname.split('/').pop() ?? '').replace(/\.[a-z0-9]+$/i, '').replace(/[-_.+]+/g, ' '); } catch { return ''; } };
const formatOf = (u) => (u.match(/\.(jpe?g|png|webp|avif|gif|svg)(?=$|[?#])/i)?.[1] ?? (u.match(/[?&](fm|format|f)=(webp|avif|jpe?g|png)/i)?.[2] ?? '')).toLowerCase().replace('jpeg', 'jpg');
/** A date in a photo's path, as WordPress and most CMSs file uploads: /2019/05/. */
const pathDate = (u) => { const m = u.match(/\/(20[0-3]\d)[/-](0[1-9]|1[0-2])\//); return m ? `${m[1]}-${m[2]}-15` : ''; };

/** Every content photo on one parsed page. */
export function photosOn(root, base) {
  const out = [];
  const push = (url, { w = 0, h = 0, alt = '', srcset = false, hero = false } = {}) => {
    if (!/^https?:/i.test(url) || /^data:/i.test(url)) return;
    const fmt = formatOf(url);
    if (fmt === 'svg' || fmt === 'gif') return;
    if (JUNK.test(url) || JUNK.test(alt)) return;
    if ((w && w < 150) || (h && h < 100)) return; // icons and thumbnails of other things
    out.push({ url, key: photoKey(url), w, alt: tidy(alt).slice(0, 120), words: `${alt} ${fileWords(url)}`, format: fmt, srcset, hero });
  };
  const imgs = root.querySelectorAll('img');
  imgs.forEach((img, i) => {
    const set = img.getAttribute('srcset') || img.getAttribute('data-srcset') || (img.parentNode?.rawTagName?.toLowerCase() === 'picture' ? img.parentNode.querySelector('source[srcset]')?.getAttribute('srcset') : '') || '';
    const big = widest(set, base);
    const src = img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('data-original') || img.getAttribute('src') || '';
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
    const res = await fetch(url, { headers: { 'User-Agent': ua, Range: `bytes=0-${BYTES - 1}`, Accept: 'image/avif,image/webp,image/*,*/*;q=0.8' }, signal: AbortSignal.timeout(timeout), redirect: 'follow' });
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

  // How old the photos are, by the server's date or a date in the path.
  const dates = [
    ...probed.map((p) => p.modified).filter(Boolean),
    ...all.filter((p) => !toProbe.some((t) => t.key === p.key)).map((p) => pathDate(p.url)).filter(Boolean),
  ].sort();
  const months = (d) => Math.max(0, Math.round((now - Date.parse(`${d}T00:00:00Z`)) / (30.4 * 86400000)));
  const medianDate = dates.length ? dates[Math.floor(dates.length / 2)] : '';

  // Video and virtual tours anywhere on the pages we read.
  const html = `${homeHtml}\n${galleryHtml}`;
  const frames = [home, gallery].filter(Boolean).flatMap((r) => r.querySelectorAll('iframe[src], iframe[data-src]').map((f) => f.getAttribute('src') || f.getAttribute('data-src') || ''));
  const videoTags = [home, gallery].filter(Boolean).reduce((n, r) => n + r.querySelectorAll('video').length, 0);
  const embeds = frames.filter((u) => VIDEO_HOST.test(u));
  const mp4 = (html.match(/https?:[^"'\s)]+\.(mp4|webm|m3u8)\b/gi) ?? []).length;
  const ogVideo = /<meta[^>]+property=["']og:video/i.test(html);

  // A photo's format: what the server actually sent when we read it, else its address.
  const sentType = new Map(sized.map((p) => [p.url, p.type]));
  const fmt = (p) => sentType.get(p.url) || p.format;
  const formats = Object.fromEntries(['jpg', 'png', 'webp', 'avif'].map((f) => [f, all.filter((p) => fmt(p) === f).length]).filter(([, n]) => n > 0));
  return {
    count: all.length,
    onHome: homeUnique.length,
    onGallery: onGallery.length,
    galleryRead: !!gallery,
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
    video: { tags: videoTags, embeds: embeds.length, files: mp4, og: ogVideo, hosts: [...new Set(embeds.map((u) => { try { return new URL(abs(u, base)).hostname.replace(/^www\.|^player\.|^fast\./, ''); } catch { return ''; } }).filter(Boolean))] },
    tour: TOUR.test(html) || frames.some((u) => TOUR.test(u)),
  };
}

