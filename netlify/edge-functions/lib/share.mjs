// What a shared report link says before anyone opens it. Used by grade-preview.mjs (the page's tags) and
// og-report.mjs (the picture).
//
// The hotel, city and state come from a web address anyone can type, so they are treated as hostile: clean()
// drops control and direction characters and caps the length, and every value is HTML-escaped on its way into
// the page. Plain functions with no imports, tested in tests/share.test.mjs.

const CAPS = { hotel: 120, city: 80, state: 80 };

/** One line of plain text, at most `max` characters. Counts whole characters, so an emoji is never cut in half. */
export function clean(value, max) {
  const text = String(value ?? '')
    .replace(/[\p{Cc}\s]+/gu, ' ') // control characters, tabs and line breaks
    .replace(/\p{C}+/gu, '') // direction marks, zero-width characters, broken halves of emoji
    .replace(/ {2,}/g, ' ');
  return [...text.trim()].slice(0, max).join('').trim();
}

/** The hotel a link names, or null when it names none. */
export function hotelIn(params) {
  const read = (key) => clean(params.get(key), CAPS[key]);
  const hotel = read('hotel');
  return hotel ? { hotel, city: read('city'), state: read('state') } : null;
}

export const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * What the tags should say for one hotel. `origin` is the site the request came to, so a deploy preview shows
 * its own picture. The grade is never here: it stays on the report.
 */
export function previewOf({ hotel, city, state }, origin, key = '') {
  const query = Object.entries({ hotel, city, state }).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const title = `Report card for ${[hotel, city].filter(Boolean).join(', ')}`;
  // Some networks send people to og:url, not to the link that was shared. Keep the link's own key so they still
  // land on the report. Anyone reading this tag already has it.
  const pass = /^[a-f0-9]{16,128}$/i.test(key ?? '') ? `&k=${key}` : '';
  return {
    title,
    description: 'A free report card on this hotel’s online presence: its website and booking, rates on the booking sites, reviews, photos and search. Open it for the grade and what to fix first.',
    url: `${origin}/grade/?${query}${pass}`,
    image: `${origin}/og/report?${query}`,
    alt: `${title}, from hotelgrader. The grade is on the report.`,
  };
}

/** The page with its title and sharing tags rewritten. Comes back unchanged when it has no <head> to work on. */
export function rewriteHead(html, preview) {
  const end = html.search(/<\/head\s*>/i);
  if (end < 0) return html;
  const tags = {
    description: preview.description,
    'og:title': preview.title,
    'og:description': preview.description,
    'og:url': preview.url,
    'og:image': preview.image,
    'og:image:alt': preview.alt,
    'twitter:card': 'summary_large_image',
    'twitter:title': preview.title,
    'twitter:description': preview.description,
    'twitter:image': preview.image,
  };
  const write = (name) => `<meta ${name.startsWith('og:') ? 'property' : 'name'}="${name}" content="${escapeHtml(tags[name])}">`;
  const missing = new Set(Object.keys(tags));
  // Replacements are functions, not strings: a "$&" in a hotel's name would otherwise pull page text in.
  let titled = false;
  const title = () => { titled = true; return `<title>${escapeHtml(preview.title)} · hotelgrader</title>`; };
  const head = html.slice(0, end)
    .replace(/<title\b[^>]*>[^]*?<\/title\s*>/i, title)
    .replace(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) => {
      const name = tag.match(/\s(?:name|property)\s*=\s*["']?([^"'\s>]+)/i)?.[1].toLowerCase();
      if (!Object.hasOwn(tags, name ?? '')) return tag;
      missing.delete(name);
      return write(name);
    });
  return `${head}${titled ? '' : title()}${[...missing].map(write).join('')}${html.slice(end)}`;
}
