// Collector: the hotel's own website.
//
// Reads what any visitor's browser is sent: the home page, robots.txt, the
// sitemap, the first page of the booking engine, and what security.mjs reads. It never submits a form,
// never enters guest details and never makes a booking. Needs no API key.
//
// Limit worth knowing: this reads the HTML the server sends. A site that
// builds its page in the browser with JavaScript shows up as nearly empty, and
// the result says so (`rendered: 'script'`) instead of reporting things as missing.

import { parse } from 'node-html-parser';
import { readMedia, isJunkImage } from './media.mjs';
import { siteOf } from '../shared/match.mjs';
import { publicUrl, openPublic } from './net.mjs';
import { emailSafety, insecureParts, probeTls, secureState } from './security.mjs';
export { publicUrl };

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 hotelgrader/2.0 (+https://hotelgrader.com/methodology)';
const MAX_BYTES = 6_000_000; // site builders such as Framer send pages of 2 MB and more

/** Booking engines we can name from a link's host. */
const ENGINES = [
  [/synxis\.com|sabre/i, 'Sabre SynXis'], [/cloudbeds\.com/i, 'Cloudbeds'], [/travelclick\.com|ihotelier/i, 'Amadeus iHotelier'],
  [/webrezpro\.com|webrez\.com/i, 'WebRezPro'], [/thinkreservations\.com/i, 'ThinkReservations'], [/guestcentric/i, 'GuestCentric'],
  [/siteminder\.com|thebookingbutton|direct-book\.com/i, 'SiteMinder'], [/mews\.com|mews\.li/i, 'Mews'], [/littlehotelier\.com/i, 'Little Hotelier'],
  [/profitroom/i, 'Profitroom'], [/d-edge\.com|securehotelbooking|availpro/i, 'D-EDGE'], [/avvio\.com/i, 'Avvio'], [/roomraccoon/i, 'RoomRaccoon'],
  [/reservations\.verticalbooking|verticalbooking/i, 'Vertical Booking'], [/bookingsuite|booking\.com\/hotel/i, 'Booking.com'], [/reseze\.net|rezstream/i, 'RezStream'],
  [/stayntouch|rover\.stayntouch/i, 'Stayntouch'], [/hotelrunner/i, 'HotelRunner'], [/guesty/i, 'Guesty'], [/lodgify/i, 'Lodgify'], [/innroad/i, 'innRoad'],
  [/reservhotel/i, 'ReservHotel'], [/windsurfercrs|sht\.io|shrgroup/i, 'SHR Windsurfer'], [/pegs\.com|pegasus/i, 'Pegasus'], [/hotelkeyapp|hotelkey/i, 'HotelKey'],
  [/resnexus\.com/i, 'ResNexus'], [/roomkeypms/i, 'RoomKeyPMS'], [/rmscloud\.com/i, 'RMS Cloud'], [/newbook\.cloud/i, 'Newbook'], [/ipms247\.com|ezeereservation/i, 'eZee'],
  [/staah\.(com|net)/i, 'STAAH'], [/eviivo\.com/i, 'eviivo'], [/freetobook\.com/i, 'freetobook'], [/hotelogix\./i, 'Hotelogix'], [/beds24\.com/i, 'Beds24'], [/simplebooking\./i, 'Simple Booking'],
  [/bookassist\./i, 'Bookassist'], [/netaffinity\./i, 'Net Affinity'], [/roiback\.com/i, 'Roiback'], [/omnibees\.com/i, 'Omnibees'], [/skipperhospitality\.com/i, 'Skipper'], [/iqwebbook\.com/i, 'IQware'],
  [/bookdirect|book-direct|bookings?\.|reservations?\.|reserve\.|secure\.|^(book|res|be)\./i, ''],
];
/** Engines that run on the hotel's own address, such as reservations.hotel.com. The rest of the link gives them away. */
const ENGINE_MARKS = [
  [(u) => /^\d+$/.test(param(u, 'chain')) && /^\d+$/.test(param(u, 'hotel')), 'Sabre SynXis'],
  [(u) => /\/ibe\/\w+\.aspx/i.test(u.pathname), 'SHR Windsurfer'],
];
const param = (u, name) => { for (const [k, v] of u.searchParams.entries()) if (k.toLowerCase() === name) return v; return ''; };
/** A brand's own booking pages. A hotel in a soft brand often has its own website and sells rooms there. */
const BRAND_BOOKING = [[/(^|\.)marriott\.com$/i, 'Marriott'], [/(^|\.)hilton\.com$/i, 'Hilton'], [/(^|\.)hyatt\.com$/i, 'Hyatt'], [/(^|\.)ihg\.com$/i, 'IHG'], [/(^|\.)choicehotels\.com$/i, 'Choice Hotels'],
  [/(^|\.)wyndhamhotels\.com$/i, 'Wyndham'], [/(^|\.)bestwestern\.com$/i, 'Best Western'], [/(^|\.)(accor|ennismore)\.com$/i, 'Accor'], [/(^|\.)radissonhotels\.com$/i, 'Radisson']];
const BOOK_WORDS = /\b(book( now| direct| a room| online| your stay)?|reserve( now)?|reservations?|check (availability|rates)|availability|rooms? & rates)\b/i;
const DATE_KEYS = ['arrive', 'arrival', 'checkin', 'check_in', 'check-in', 'datein', 'startdate', 'start_date', 'from', 'ci', 'arrivaldate', 'checkindate'];
const SOCIAL = [['facebook', /(?:\/\/|\.)facebook\.com\/(?!sharer|share|tr\b|plugins|dialog|(?:about|privacy|policies|policy|legal|help|business|settings|ads|login|hashtag|events|groups|watch|people|profile\.php)\b)(?:pages?\/|p\/)?([^/?#]+)/i], ['instagram', /(?:\/\/|\.)instagram\.com\/(?!p\/|reels?\/|explore|stories|tv\/)([A-Za-z0-9._]{2,})/i], ['tiktok', /tiktok\.com\/(@[^/?#]+)/i],
  ['youtube', /youtube\.com\/((?:@|channel\/|c\/|user\/)[^/?#]+)/i], ['x', /(?:\/\/|\.)(?:twitter|x)\.com\/(?!intent|share|hashtag)([^/?#]+)/i], ['linkedin', /linkedin\.com\/(company\/[^/?#]+)/i], ['tripadvisor', /tripadvisor\.[a-z.]+\/(Hotel_Review[^?#]+)/i]];
const SIGNUP_PROVIDERS = [[/list-manage\.com|mailchimp/i, 'Mailchimp'], [/klaviyo/i, 'Klaviyo'], [/constantcontact|ctctcdn|ctct-inline-form/i, 'Constant Contact'], [/revinate/i, 'Revinate'], [/cendyn/i, 'Cendyn'],
  [/hsforms|hubspot/i, 'HubSpot'], [/navis/i, 'Navis'], [/campaignmonitor|createsend/i, 'Campaign Monitor'], [/flodesk/i, 'Flodesk'], [/sendinblue|brevo/i, 'Brevo'], [/e2ma\.net|myemma/i, 'Emma'], [/ascent360/i, 'Ascent360']];
// Words that say a frame, or the page behind a link, is an email signup.
const SIGNUP_WORDS = 'news-?letter|\\be-?news\\b|subscrib|mailing[\\s_-]?list|e-?mail[\\s_-]?(sign|list|club|offers)|sign[\\s_-]?up[\\s_-]?form';
const SIGNUP_NAME = new RegExp(SIGNUP_WORDS, 'i');
// Tools that open a signup over the page. We see the tool, not what it shows.
const POPUP_TOOL = /chimpstatic\.com|omappapi\.com|optinmonster|\bprivy\.com|sumo\.com|justuno|wisepops|poptin|mailerlite|activecampaign|convertkit|omnisend|getdrip|hellobar|sleeknote|attn\.tv/i;
// Joining a rewards club takes an email address, so a manager may well count it as a signup.
const REWARDS = /\b(join|enroll?|sign[\s-]?up|register)\b[^.!?]{0,40}\b(rewards?|loyalty|perks|members?(hip)?|club)\b/i;
// The same words standing on their own. Site builders carry settings such as "stockMailingListEnabled" on every page.
const SIGNUP_HINT = new RegExp(`(?<![a-z])(${SIGNUP_WORDS})`, 'i');

/** The page's text in the character set it says it uses: the header's, else the page's own, else UTF-8. */
function decode(buf, type) {
  const head = new TextDecoder('latin1').decode(buf.slice(0, 2048));
  const named = type.match(/charset=["']?([\w-]+)/i)?.[1] || head.match(/<meta[^>]{0,200}charset=["']?([\w-]+)/i)?.[1] || 'utf-8';
  try { return new TextDecoder(named).decode(buf); } catch { return new TextDecoder().decode(buf); }
}

async function get(url, { timeout = 7000, text = true } = {}) {
  const started = Date.now();
  try {
    const res = await openPublic(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9' },
      signal: AbortSignal.timeout(timeout),
    });
    if (!publicUrl(res.url)) return { ok: false, status: 0, error: 'redirected somewhere private', ms: Date.now() - started };
    let body = '';
    if (text) {
      const buf = await res.arrayBuffer();
      body = decode(buf.byteLength > MAX_BYTES ? buf.slice(0, MAX_BYTES) : buf, res.headers.get('content-type') || '');
    }
    // Whether the site lets another page show it in a frame (used for the phone preview on the scan screen).
    const frameable = !res.headers.get('x-frame-options') && !/frame-ancestors/i.test(res.headers.get('content-security-policy') || '');
    return { ok: res.ok, status: res.status, url: res.url, body, type: res.headers.get('content-type') || '', frameable, ms: Date.now() - started };
  } catch (e) {
    return { ok: false, status: 0, error: e?.name === 'TimeoutError' ? 'timed out' : 'could not connect', failedAt: e?.failedAt ?? '', ms: Date.now() - started };
  }
}

// Icon fonts put private characters in the text; they mean nothing outside the page.
const tidy = (s) => String(s ?? '').replace(/[\uE000-\uF8FF]/g, '').replace(/\s+/g, ' ').trim();
/**
 * Booking engine makers' own websites. Hotels link to them in a footer credit ("Website by ..."), and that isn't a way
 * to book: guests book on a separate address. Only a page under one hotel's name or number there counts.
 */
const VENDORS = new Set(['siteminder', 'cloudbeds', 'mews', 'littlehotelier', 'guesty', 'lodgify', 'innroad', 'roomraccoon', 'hotelrunner', 'profitroom', 'eviivo', 'freetobook', 'avvio', 'guestcentric', 'netaffinity', 'stayntouch', 'thinkreservations', 'webrezpro', 'staah', 'rmscloud', 'd-edge', 'bookassist', 'resnexus', 'synxis']);
const HOTEL_PAGE = /\/(reservations?|properties|property|book|bookings?|hotels?|ibe|affiliates|distributor)\/[^/]+/i;
/** Whether a link to a booking engine goes to its maker's own pages rather than to one hotel's. `u` is a parsed address. */
function makersPage(u) {
  const host = u.hostname.replace(/^www\./, '');
  if (siteOf(host) !== host) return false;
  if (VENDORS.has(host.split('.')[0])) return !HOTEL_PAGE.test(u.pathname);
  // Any other engine's bare front page says nothing about this hotel either.
  return u.pathname === '/' && ![...u.searchParams.keys()].some((k) => !/^utm_/i.test(k));
}
const abs = (href, base) => { try { return new URL(href, base).toString(); } catch { return ''; } };
const plain = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const engineOf = (href) => {
  let u;
  try { u = new URL(href); } catch { return ''; }
  const host = hostOf(href);
  if (/(^|\.)(cloudinary|linkedin|gravatar|libroreserve)\.com$/i.test(host)) return '';
  for (const [is, name] of ENGINE_MARKS) if (is(u)) return name;
  // On a brand's site only the booking pages count: a link to the brand's home page isn't a way to book this hotel.
  const brand = BRAND_BOOKING.find(([re]) => re.test(host));
  if (brand) return /^book\.|\bres(erv|\.)|\/book|availab/i.test(host + u.pathname) ? brand[1] : '';
  for (const [re, name] of ENGINES) if (re.test(host)) return name && makersPage(u) ? '' : name || host;
  return '';
};
/**
 * An address exactly as the page wrote it. The parser's own decoding turns "&currency=USD" into "¤cy=USD", because
 * "&curren" is an old HTML entity, and the link we then quote or open isn't the hotel's.
 */
const attrUrl = (el, name) => {
  const v = el.rawAttributes?.[name];
  if (v == null) return el.getAttribute(name) ?? '';
  return v.replace(/&(amp|#0*38|#x0*26);/gi, '&').replace(/&(apos|#0*39|#x0*27);/gi, "'").replace(/&(quot|#0*34|#x0*22);/gi, '"').trim();
};
/** What an element says to a guest: its words, or the text a picture or label stands in for. */
const saysText = (el) => tidy(el.text) || tidy(el.getAttribute('aria-label')) || tidy(el.getAttribute('title')) || tidy(el.querySelectorAll('img[alt], [aria-label]').map((i) => i.getAttribute('alt') || i.getAttribute('aria-label')).join(' ')) || tidy(el.getAttribute('value'));
/** The first outside booking engine named in a page's frames, forms, links or code. */
function engineIn(html, base, siteHost) {
  const root = parse(html, { comment: false });
  const spots = [
    ...root.querySelectorAll('iframe[src], iframe[data-src]').map((e) => attrUrl(e, e.getAttribute('src') ? 'src' : 'data-src')),
    ...root.querySelectorAll('form[action]').map((e) => attrUrl(e, 'action')),
    ...root.querySelectorAll('a[href]').map((e) => attrUrl(e, 'href')),
  ].map((u) => abs(u, base));
  for (const url of spots) { const engine = hostOf(url) !== siteHost ? engineOf(url) : ''; if (engine) return { engine, url }; }
  // Named in a script, there is an engine but no address a guest would land on. Only names we know count here.
  for (const m of html.replace(/\\\//g, '/').matchAll(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,}[^\s"'<>\\)]*/gi)) {
    const host = hostOf(m[0]);
    if (host === siteHost) continue;
    const engine = engineOf(m[0]);
    if (engine && (engine !== host || /^(book|booking|bookings|reservations?|res|reserve)\./i.test(host))) return { engine, url: '' };
  }
  return null;
}

function pastDate(url, today) {
  // A date only a few days gone usually means the page was cached with "today" filled in, which the booking engine corrects.
  // Count a link as out of date when it is more than a week behind.
  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) - 7 * 86400000).toISOString().slice(0, 10);
  try {
    const q = new URL(url).searchParams;
    for (const [k, v] of q) {
      if (!DATE_KEYS.includes(k.toLowerCase())) continue;
      const iso = v.match(/\d{4}-\d{2}-\d{2}/)?.[0];
      // 03/09/2026 is March 9 in the US and 3 September elsewhere: out of date only when it is both ways.
      const [, a, b, y] = v.match(/^(\d{2})\/(\d{2})\/(\d{4})$/) ?? [];
      const reads = iso ? [iso] : y ? [[a, b], [b, a]].filter(([mm]) => mm <= '12').map(([mm, dd]) => `${y}-${mm}-${dd}`) : [];
      if (reads.length && reads.every((d) => d < cutoff)) return reads[0];
    }
  } catch { /* not a URL */ }
  return '';
}

/** Every JSON-LD object on the page, flattened through @graph, and the types named in blocks whose code doesn't parse. */
function jsonLd(root) {
  const items = [];
  const broken = [];
  for (const s of root.querySelectorAll('script[type*="ld+json" i]')) {
    // The text as written: a browser doesn't decode "&quot;" inside a script, and decoding it here would break good code.
    const code = s.rawText.replace(/^\s*(\/\/\s*)?<!\[CDATA\[|(\/\/\s*)?\]\]>\s*$/g, '').trim();
    try {
      const walk = (o) => { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === 'object') { items.push(o); if (o['@graph']) walk(o['@graph']); } };
      walk(JSON.parse(code));
    } catch { broken.push(...[...code.matchAll(/"@type"\s*:\s*\[?\s*"(\w+)"/g)].map((m) => m[1])); }
  }
  return { items, broken };
}
/**
 * What a page keeps inside its own scripts. One hotel site builder draws its whole footer that way, so the phone
 * number, contact link and signup every visitor sees aren't in the HTML. We can't see what a script ends up
 * showing, so this only ever turns "not found" into "couldn't tell". It never earns credit.
 */
function inScripts(root) {
  const code = root.querySelectorAll('script').filter((s) => !s.getAttribute('src') && !/json/i.test(s.getAttribute('type') || '')).map((s) => s.rawText).join('\n')
    .replace(/\\u003c/gi, '<').replace(/\\u003e/gi, '>').replace(/\\(["'`/])/g, '$1');
  return {
    phone: /["'(]tel:|\(?\b\d{3}\)?[ .-]{1,2}\d{3}[ .-]\d{4}\b|["'>]\+\d[\d\s().-]{7,18}\d/.test(code),
    reach: /mailto:|["']\/[\w-]*contact[\w-]*\/?["']/i.test(code),
    signup: /newsletter[^]{0,400}?placeholder["'`\s:=]{1,6}[^"'`]{0,20}e-?mail/i.test(code),
    h1: /<h1[\s>]/i.test(code),
    // Structured data that a script adds once the page is open.
    schema: /application\/ld\+json/i.test(code),
  };
}
/** Whether robots.txt keeps Google out of the whole site: its own group if there is one, else the group for everyone, disallows / and allows nothing back. */
export function shutsOut(txt) {
  let agents = [], naming = false, own = false;
  const star = [], google = [];
  for (const line of txt.split(/\r\n?|\n/)) {
    const [k, ...v] = line.split('#')[0].split(':');
    const key = k.trim().toLowerCase(), value = v.join(':').trim();
    if (key === 'user-agent') { if (!naming) agents = []; naming = true; agents.push(value.toLowerCase()); own ||= agents.includes('googlebot'); }
    else if (key === 'allow' || key === 'disallow') {
      naming = false;
      if (value && agents.includes('*')) star.push(key + ' ' + value);
      if (value && agents.includes('googlebot')) google.push(key + ' ' + value);
    }
  }
  const rules = own ? google : star;
  return rules.some((r) => /^disallow \/\*?$/.test(r)) && !rules.some((r) => r.startsWith('allow'));
}
/** The address, phone and times in a hotel's structured data, as text. '' for what it leaves out. */
function lodgingFacts(o) {
  const text = (v) => (typeof v === 'string' || typeof v === 'number' ? tidy(v) : '');
  const first = (v) => (Array.isArray(v) ? v[0] : v);
  const a = first(o.address);
  const country = first(a?.addressCountry);
  const address = a && typeof a === 'object' ? [a.streetAddress, a.addressLocality, [text(a.addressRegion), text(a.postalCode)].filter(Boolean).join(' '), country?.name ?? country].map((x) => text(first(x))).filter(Boolean).join(', ') : text(a);
  // 'set' stands for a tag that is there with nothing readable in it.
  const said = (v) => (v === 'set' ? '' : v);
  return { address: said(address).slice(0, 200), telephone: said(text(first(o.telephone))).slice(0, 40), checkIn: said(text(first(o.checkinTime))).slice(0, 30), checkOut: said(text(first(o.checkoutTime))).slice(0, 30) };
}
// "Hotel", "schema:Hotel" and "https://schema.org/Hotel" are one type.
const typesOf = (o) => [].concat(o['@type'] ?? []).map((t) => String(t).trim().replace(/^(https?:\/\/(www\.)?schema\.org\/|schema:)/i, ''));

const GAP = '[\\s.\\-\\u2010-\\u2015/]';
// 505-555-0142, (505)555-0142, 505.555.0142
const US_NUMBER = new RegExp(`(?:^|[^\\d])\\(?\\d{3}\\)?${GAP}{0,3}\\d{3}${GAP}{1,3}\\d{4}(?!\\d)`);
// Australian business numbers, by the word that calls for one: "Call 1300 555 123", "Phone: 13 12 34"
const AU_NUMBER = /\b(?:call|phone|ph|tel|telephone|reservations|bookings?|freecall)\b[\s:.]{1,3}(?:us on |on )?1(?:[38]00[ -]?\d{3}[ -]?\d{3}|3[ -]?\d{2}[ -]?\d{2})(?!\d)/i;
// 800-GO-HOTEL, (888) 555-STAY
const WORD_NUMBER = new RegExp(`\\b8(?:00|33|44|55|66|77|88)\\)?${GAP}{1,3}(?=[\\dA-Z-]*[A-Z]{3})[\\dA-Z][\\dA-Z-]{5,9}\\b`);

const BLOCK_TAG = /<(?=\/?(?:address|article|aside|blockquote|br|button|dd|div|dl|dt|figcaption|footer|form|h[1-6]|header|hr|label|li|main|nav|ol|option|p|section|summary|table|td|th|tr|ul)\b)/gi;

/** Whether the page's words include a phone number: US and Canadian forms, or one that starts with + or 0, as most of the world writes them. */
export function showsPhone(text) {
  if (US_NUMBER.test(text) || WORD_NUMBER.test(text) || AU_NUMBER.test(text)) return true;
  return [...text.matchAll(/(?:^|[^\d.,])((?:\+|\(?0)[\d\s().\-\u2010-\u2015/]{7,20}\d)(?!\d)/g)].some(([, m]) => {
    const digits = m.replace(/\D/g, '').length;
    return m[0] === '+' ? digits >= 8 && digits <= 15 : digits >= 9 && digits <= 12;
  });
}

/**
 * Whether the page reads as English. The booking, contact and signup checks look for English words, so on any other
 * page a miss proves nothing. The words decide, because templates often leave the wrong `lang` behind: on the 92 hotel
 * home pages we checked, English ones ran from 4.7% common words up and the rest stayed under 0.7%.
 */
export function readsEnglish(text, lang = '') {
  const words = text.match(/\p{L}+/gu) ?? [];
  if (words.length < 40) return !lang || /^en/i.test(lang);
  return words.filter((w) => /^(the|and|of|with|your|our|for)$/i.test(w)).length / words.length >= 0.02;
}
/** The hotel's profile on each network, from the links on its page and the addresses its structured data names as its own. */
function profilesIn(anchors, ld) {
  const social = {};
  // Profiles named in the page's structured data (sameAs) count as the hotel's own, too.
  const sameAs = ld.flatMap((o) => [].concat(o.sameAs ?? [])).filter((u) => typeof u === 'string').map((href) => ({ href }));
  for (const a of [...anchors, ...sameAs]) for (const [name, re] of SOCIAL) { const m = a.href.match(re); if (m && !social[name]) social[name] = { url: a.href.split('?')[0], handle: plain(m[1]).replace(/\/$/, '') }; }
  return social;
}

/** Only the social profiles a hotel's home page links to: one quick read, for the hotels in a comp set. Free. */
export async function socialLinks(rawUrl) {
  const start = publicUrl(rawUrl);
  if (!start) return { ok: false, social: {} };
  const home = await get(start.toString(), { timeout: 4000 });
  if (!home.ok || !/html/i.test(home.type)) return { ok: false, social: {} };
  const root = parse(home.body, { comment: false });
  const anchors = root.querySelectorAll('a[href]').map((a) => ({ href: abs(attrUrl(a, 'href'), home.url) })).filter((a) => /^https?:/i.test(a.href));
  return { ok: true, social: profilesIn(anchors, jsonLd(root).items) };
}

/**
 * What the first page of a booking engine shows a guest, as far as the page we were sent goes. Many engines draw their
 * calendar and rooms by script, and those pages say almost nothing, so only what is there counts: a miss proves nothing.
 */
export function engineShows(page, text) {
  const fields = page.querySelectorAll('input, select, button').map((f) => ['type', 'name', 'id', 'placeholder', 'aria-label'].map((k) => f.getAttribute(k) ?? '').join(' ')).join(' | ');
  return {
    dates: /\bcheck[\s_-]?in|\barriv(al|e)|\bstart[\s_-]?date|\btype=date\b|(^|\| )date\b/i.test(fields) || /\b(check[\s-]?in|arrival) date\b|\bselect (your )?dates\b/i.test(text),
    rooms: /\b(king|queen|double|twin|single|deluxe|standard|superior|junior|one[- ]bedroom|studio)\b[^.!?]{0,30}\b(room|suite|bed|studio)s?\b/i.test(text),
    // An amount said to be for a night, a room or a stay. "Save $50 on spa" isn't a price for a room.
    prices: /\b(from|avg|average|total|rates?|nightly)\b[^.!?\d$€£]{0,20}([$€£]|\b(?:USD|GBP|EUR|CAD|AUD|NZD))\s?\d{2,}|(?:[$€£]|\b(?:USD|GBP|EUR|CAD|AUD|NZD))\s?\d[\d,.]*\s?(USD|EUR|GBP|CAD|AUD|NZD)?\s?(\/|per|a|avg\.?|average)?\s?(night|nightly|total|plus tax|\+ tax|excl|incl)/i.test(text),
    fees: /\btax(es)?\s*(and|&|\+)\s*fees?\b|\b(incl(uding|udes?|\.)?|excl(uding|udes?|\.)?|inc\.?|plus|before)\s+(tax(es)?|VAT|GST|HST)\b|\b(resort|amenity|destination|facility)\s+(fee|charge)\b[^.!?]{0,20}[$€£]\s?\d/i.test(text),
    cancel: /\b(cancellation (policy|polic|terms|deadline)|free cancellation|cancel (by|before|up to|free|for free)|(non[- ]?refundable|refundable) (rate|room|booking|reservation))/i.test(text),
  };
}
const LODGING = /^(Hotel|LodgingBusiness|Resort|Motel|Hostel|BedAndBreakfast|VacationRental|Campground)$/;

export async function scanSite(rawUrl, { now = new Date(), probe = probeTls, email = emailSafety } = {}) {
  const start = publicUrl(rawUrl);
  const fetchedAt = now.toISOString();
  if (!start) return { ok: false, error: 'not a public web address', fetchedAt };
  const today = fetchedAt.slice(0, 10);
  // Tracking parameters from a Google profile link aren't part of the page.
  for (const k of [...start.searchParams.keys()]) if (/^(utm_|nck$|gclid$|fbclid$|y_source$)/i.test(k)) start.searchParams.delete(k);

  const origin = start.origin;
  // Each host's certificate is read once, however many checks ask.
  const probes = new Map();
  const ask = (host) => { if (!probes.has(host)) probes.set(host, Promise.resolve(probe(host)).catch(() => ({ result: 'unsure' }))); return probes.get(host); };
  const mailOf = (host) => email(host).catch(() => null);
  // Started now, so they add no time to the page's own answer.
  ask(start.hostname);
  const startMail = mailOf(start.hostname);
  const [visit, robotsRes, sitemapRes, llmsRes] = await Promise.all([
    get(start.toString(), { timeout: 6000 }),
    get(`${origin}/robots.txt`, { timeout: 3500 }),
    get(`${origin}/sitemap.xml`, { timeout: 3500 }),
    get(`${origin}/llms.txt`, { timeout: 3500 }),
  ]);
  let home = visit;
  let broken = null;
  if (home.error && start.protocol === 'https:') {
    // A browser stops a guest at a broken certificate. The insecure address may still open, and then the rest of the
    // site can be read and graded.
    const failed = publicUrl(home.failedAt || start.toString());
    const t = failed ? await ask(failed.hostname) : null;
    if (t?.result === 'bad' || t?.result === 'none') {
      if (t.result === 'bad') broken = await secureState(home, start.toString(), ask);
      const again = await get(start.toString().replace(/^https:/, 'http:'), { timeout: 3000 });
      if (again.ok) home = again;
      // An address listed without "https://" opens the insecure way first. If that leads to a secure page, guests never meet the fault.
      if (again.ok && again.url.startsWith('https:') && !/^\s*https:/i.test(rawUrl)) broken = null;
    }
  }
  const landed = new URL(home.url || start.toString()).hostname;
  const safetyRun = Promise.all([broken ?? secureState(home, start.toString(), ask), siteOf(landed) === siteOf(start.hostname) ? startMail : mailOf(landed)])
    .then(([site, mail]) => ({ site, engine: null, insecure: null, email: mail })).catch(() => null);
  // A page we couldn't read may only be a doorway that forwards by script to a secure one. Insecure there proves nothing.
  const unread = async () => {
    const s = await safetyRun;
    return s && !broken && home.url?.startsWith('http:') ? { ...s, site: { state: 'unknown', host: s.site.host } } : s;
  };
  if (!home.ok || !/html/i.test(home.type)) {
    return { ok: false, security: await unread(), url: start.toString(), status: home.status, error: home.error || (home.status ? `the site answered ${home.status}` : 'no HTML came back'), fetchedAt };
  }

  const root = parse(home.body, { comment: false });
  const base = abs(root.querySelector('base[href]')?.getAttribute('href') ?? '', home.url) || home.url;
  const siteHost = hostOf(home.url);
  // Google often lists an old address that forwards to the current site. Everything on the old one, robots.txt
  // included, then forwards to the home page, so read those files again from where the site really is.
  const finalOrigin = new URL(home.url).origin;
  const isRobots = (r) => r.ok && /user-agent/i.test(r.body) && !/<html/i.test(r.body);
  const isSitemap = (r) => r.ok && /<(urlset|sitemapindex)/i.test(r.body);
  let [robotsFile, sitemapFile, llmsFile, filesAt] = [robotsRes, sitemapRes, llmsRes, origin];
  if (finalOrigin !== origin && (hostOf(finalOrigin) !== hostOf(origin) || !isRobots(robotsRes) || !isSitemap(sitemapRes))) {
    [robotsFile, sitemapFile, llmsFile] = await Promise.all(['robots.txt', 'sitemap.xml', 'llms.txt'].map((f) => get(`${finalOrigin}/${f}`, { timeout: 3000 })));
    filesAt = finalOrigin;
  }
  // Names are matched in any case, and either attribute will do: sites write name="Description" and name="og:title" too.
  const metas = root.querySelectorAll('meta').map((m) => ({ names: [m.getAttribute('name'), m.getAttribute('property')].map((x) => String(x ?? '').trim().toLowerCase()), content: tidy(m.getAttribute('content')) }));
  const meta = (name) => metas.find((m) => m.content && m.names.includes(name))?.content ?? '';
  const blank = (name) => !meta(name) && metas.some((m) => m.names.includes(name)); // the tag is there, with nothing in it
  const { items: ld, broken: ldBroken } = jsonLd(root);
  const ldBlocks = root.querySelectorAll('script[type*="ld+json" i]').length;
  const scripts = root.querySelectorAll('script').length;
  // Read the visible words only: scripts, styles and what a browser with scripts never shows aren't content. This uses
  // its own copy of the page so links inside <template> or <noscript> stay available below. A block starts a new
  // word: without the space, a menu item runs into the next one.
  const textRoot = parse(home.body.replace(BLOCK_TAG, ' <'), { comment: false });
  for (const n of textRoot.querySelectorAll('script, style, svg, noscript, template')) n.remove();
  const bodyText = tidy((textRoot.querySelector('body') ?? textRoot).text ?? '');
  const rendered = bodyText.length < 400 && scripts > 3 ? 'script' : 'html';
  if (home.status === 202 || (bodyText.length < 150 && scripts <= 3)) return { ok: false, security: await unread(), url: start.toString(), status: home.status, error: 'the page we were sent was nearly empty', fetchedAt };

  // ---- links ----
  const anchors = root.querySelectorAll('a[href]').map((a) => ({ href: abs(attrUrl(a, 'href'), base), text: saysText(a), title: tidy(a.getAttribute('title') || a.getAttribute('aria-label')) }))
    .filter((a) => /^https?:/i.test(a.href));
  const tel = [...new Set(root.querySelectorAll('a[href]').map((a) => (a.getAttribute('href') ?? '').trim()).filter((h) => /^tel:/i.test(h)).map((h) => h.replace(/^tel:/i, '').replace(/[^\d+]/g, '')).filter((t) => t.length >= 7))];
  const mail = [...new Set(root.querySelectorAll('a[href]').map((a) => (a.getAttribute('href') ?? '').trim()).filter((h) => /^mailto:/i.test(h)).map((h) => h.replace(/^mailto:/i, '').split('?')[0].trim().toLowerCase()).filter((m) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m)))];

  for (const m of bodyText.match(/(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []) if (!mail.includes(m.toLowerCase())) mail.push(m.toLowerCase());

  // ---- booking path ----
  const bookLinks = [];
  const seen = new Set();
  for (const a of anchors) {
    const engine = engineOf(a.href);
    const offsite = hostOf(a.href) !== siteHost;
    const isBook = (offsite && engine) || (BOOK_WORDS.test(a.text) && a.text.length <= 40);
    // Account pages on a booking host aren't a way to book.
    // Table and spa bookings aren't room bookings.
    if (/designmynight|opentable|resy\.com|sevenrooms|exploretock|tock\.com|mindbody|booker\.com|eventbrite/i.test(a.href)) continue;
    if (!isBook || /\/(account|login|sign-?in|manage|cancel|my-?(booking|reservation)s?)\b/i.test(a.href)) continue;
    const key = a.href.split('#')[0];
    const stale = pastDate(a.href, today);
    bookLinks.push({ url: a.href, text: a.text.slice(0, 40), engine: offsite ? engine : '', offsite, pastDate: stale });
    seen.add(key);
  }
  // Forms that post to a booking engine count as a booking path too.
  for (const f of root.querySelectorAll('form[action]')) {
    const action = abs(attrUrl(f, 'action'), base);
    const engine = engineOf(action);
    if (engine && hostOf(action) !== siteHost) bookLinks.push({ url: action, text: 'booking form', engine, offsite: true, pastDate: '', form: true });
  }
  // A booking button run by script has no address to read. It is still a way to book, so never report it as missing.
  const pressed = root.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"], a').filter((b) => { const h = attrUrl(b, 'href'); return !h || /^javascript:/i.test(h); });
  const scripted = pressed.map(saysText).filter((t) => BOOK_WORDS.test(t) && t.length <= 40 && !/table|spa\b|dining|restaurant|tee time/i.test(t));
  // No link to an outside engine: look on the hotel's own booking page, then in the home page's code.
  let ownPage = null;
  if (!bookLinks.some((l) => l.engine)) {
    const own = bookLinks.find((l) => !l.offsite && l.url.split('#')[0] !== home.url.split('#')[0]);
    if (own) {
      const p = await get(own.url, { timeout: 3500 });
      const hit = p.ok && /html/i.test(p.type) ? engineIn(p.body, p.url, siteHost) : null;
      ownPage = { url: own.url, ok: p.ok, status: p.status, ms: p.ms, error: p.error || '', finalHost: p.url ? hostOf(p.url) : '', engine: hit?.engine ?? '' };
      if (hit?.url) bookLinks.push({ url: hit.url, text: 'on your booking page', engine: hit.engine, offsite: true, pastDate: pastDate(hit.url, today), form: true, inside: true });
    }
  }
  const coded = bookLinks.some((l) => l.engine) || ownPage?.engine ? null : engineIn(home.body, base, siteHost);
  const engineLinks = bookLinks.filter((l) => l.engine);
  // A form posting to the same address as a link we can name is the same engine, though its own address doesn't say so.
  const unnamed = (l) => l.engine === hostOf(l.url);
  const nameAt = new Map(engineLinks.filter((l) => !unnamed(l)).map((l) => [hostOf(l.url), l.engine]));
  for (const l of engineLinks) l.engine = nameAt.get(hostOf(l.url)) ?? l.engine;
  // Two engines on one page: a sister hotel's, or one left over from an earlier provider. The report names both.
  const engines = [...new Set(engineLinks.filter((l) => !unnamed(l)).map((l) => l.engine))];
  const engine = engineLinks.map((l) => l.engine).sort((a, b) => engineLinks.filter((l) => l.engine === b).length - engineLinks.filter((l) => l.engine === a).length)[0] || ownPage?.engine || coded?.engine || '';
  const worded = (l) => BOOK_WORDS.test(l.text);
  const main = (engineLinks.find((l) => !l.pastDate && !l.form && worded(l)) || engineLinks.find((l) => !l.pastDate && !l.form) || engineLinks[0]
    || bookLinks.find((l) => !l.pastDate && l.offsite) || bookLinks.find((l) => !l.pastDate) || bookLinks[0])?.url || '';
  const stale = bookLinks.filter((l) => l.pastDate);

  // First page of the booking engine: does it answer?
  let firstStep = null;
  let engineRun = null;
  if (main && hostOf(main) !== siteHost) {
    const r = await get(main, { timeout: 4500 });
    // Any outside link with booking words can end up here, a restaurant's too. Only one we know as a booking engine is judged.
    engineRun = bookLinks.some((l) => l.url === main && l.engine) ? secureState(r, main, ask).catch(() => null) : { state: 'unnamed', host: hostOf(main) };
    const page = r.ok ? parse(r.body, { comment: false }) : null;
    const pageTitle = page ? tidy(page.querySelector('title')?.text) : '';
    if (page) for (const n of page.querySelectorAll('script, style, svg, noscript, template')) n.remove();
    const txt = page ? tidy((page.querySelector('body') ?? page).text ?? '') : '';
    firstStep = {
      url: main, status: r.status, ok: r.ok, ms: r.ms,
      // A 401/403/429 means the engine turned away an automated visit, not that it is broken.
      blocked: [401, 403, 405, 406, 429, 503].includes(r.status) || !!r.error, finalHost: r.url ? hostOf(r.url) : '', error: r.error || '',
      title: pageTitle,
      // Many engines draw their calendar with JavaScript, so an empty page here isn't a fault.
      readable: txt.length >= 200,
      mentionsRooms: /\b(room|suite|rate|night|check.?in|arrival|guests?)\b/i.test(txt),
      https: String(r.url ?? '').startsWith('https:'),
      // Its title and headings, to check that it opened on this hotel.
      heads: page ? tidy([pageTitle, ...page.querySelectorAll('h1, h2').slice(0, 6).map((h) => h.text)].join(' | ')).slice(0, 400) : '',
      shows: page && txt.length >= 200 ? engineShows(page, txt) : null,
    };
  }

  // The booking page is on the hotel's own site: whether that page answers is the first step.
  if (!firstStep && ownPage && main === ownPage.url) {
    firstStep = { url: main, status: ownPage.status, ok: ownPage.ok, ms: ownPage.ms, blocked: [401, 403, 405, 406, 429, 503].includes(ownPage.status) || !!ownPage.error, finalHost: ownPage.finalHost, error: ownPage.error, title: '', readable: false, mentionsRooms: false, own: true };
  }

  // ---- structured data ----
  // Written into the page's own tags instead of a block of code (microdata, RDFa), it says the same thing.
  const isLodging = (o) => typesOf(o).some((t) => LODGING.test(t));
  const inTags = root.querySelectorAll('[itemtype], [typeof]').slice(0, 300).map((el) => ({ el, '@type': String(el.getAttribute('itemtype') || el.getAttribute('typeof')).trim().split(/\s+/) }));
  const hotelTag = inTags.find(isLodging);
  const lodging = ld.find(isLodging) ?? (hotelTag ? {
    ...Object.fromEntries(hotelTag.el.querySelectorAll('[itemprop], [property]').map((p) => [String(p.getAttribute('itemprop') || p.getAttribute('property')).replace(/^schema:/, ''), tidy(p.getAttribute('content') || p.text) || 'set'])),
    '@type': hotelTag['@type'],
  } : undefined);
  const has = (o, k) => o && o[k] != null && o[k] !== '';
  const schema = {
    blocks: ldBlocks,
    types: [...new Set([...ld, ...inTags].flatMap(typesOf))].slice(0, 20),
    lodging: lodging ? {
      type: typesOf(lodging).find((t) => LODGING.test(t)),
      name: tidy(lodging.name),
      // What it tells Google about the hotel, to compare with what the listings say.
      ...lodgingFacts(lodging),
      has: { address: has(lodging, 'address'), telephone: has(lodging, 'telephone'), geo: has(lodging, 'geo'), image: has(lodging, 'image'), priceRange: has(lodging, 'priceRange'),
        amenities: has(lodging, 'amenityFeature'), checkin: has(lodging, 'checkinTime'), rating: has(lodging, 'aggregateRating') || has(lodging, 'starRating') },
    } : null,
    faq: ld.some((o) => typesOf(o).includes('FAQPage')),
    // Hotel markup is on the page, but its code has a mistake in it and doesn't parse.
    broken: !lodging && ldBroken.some((t) => LODGING.test(t)),
  };

  // ---- contact and email signup ----
  const htmlLower = home.body.toLowerCase();
  const emailForms = root.querySelectorAll('form').filter((f) => f.querySelector('input[type="email"], input[name*="email" i], input[placeholder*="email" i]'));
  const sources = [...root.querySelectorAll('script[src], iframe[src], form[action]').map((e) => e.getAttribute('src') || e.getAttribute('action')), ...emailForms.map((f) => f.outerHTML)].join('\n');
  const provider = SIGNUP_PROVIDERS.find(([re]) => re.test(sources))?.[1] || '';
  const signupForm = emailForms.find((f) => /newsletter|subscribe|sign.?up|offers|updates|mailing|stay in touch|exclusive/i.test(f.outerHTML));
  // A signup in a frame of its own: the frame's title, class or address says so.
  const signupFrame = root.querySelectorAll('iframe').some((f) => SIGNUP_NAME.test(Object.values(f.attributes).join(' ')));
  const SIGNUP = /newsletter|\be-?news\b|subscribe|sign[\s-]?up (here )?for|email (offers|sign|club|list)|mailing list|stay in the (know|loop)/i;
  // A bare "Sign up" could be for anything, so it counts only when the page says what it is for.
  const asksForEmail = /\b(sign[\s-]?up|join|register)\b[^.!?]{0,60}\b(offers?|updates?|specials?|news|deals|emails?|promotions?)\b|\bstay in touch\b/i.test(bodyText);
  const signupLink = anchors.find((a) => SIGNUP.test(`${a.text} ${a.title}`)) ?? anchors.find((a) => /^https?:/i.test(a.href) && SIGNUP_NAME.test(new URL(a.href).pathname)) ?? (asksForEmail ? anchors.find((a) => /^(sign[\s-]?up( now| here| today)?|join( now| us| the list)?)$/i.test(a.text)) : null);
  const pick = (re) => anchors.find((a) => hostOf(a.href) === siteHost && (re.test(a.text) || re.test(new URL(a.href).pathname)))?.href || '';
  const pages = {
    rooms: pick(/\b(rooms?|suites?|accommodations?|stay)\b/i),
    offers: pick(/\b(offers?|specials?|packages?|deals?|promotions?)\b/i),
    gallery: pick(/\b(gallery|photos?)\b/i),
    faq: pick(/\b(faqs?|frequently asked)\b/i),
    contact: pick(/\bcontact\b/i),
    location: pick(/\b(location|directions|getting here|map|neighborhood|area)\b/i),
    dining: pick(/\b(dining|restaurants?|eat|bar)\b/i),
    amenities: pick(/\b(amenities|facilities|services|pool|spa|wellness)\b/i),
  };

  // ---- photo count, file dates and video: started now, so the gallery read and image probes overlap the accessibility read below ----
  const galleryUrl = pages.gallery && publicUrl(pages.gallery) && pages.gallery.split('#')[0] !== home.url.split('#')[0] ? pages.gallery : '';
  const mediaRun = (async () => {
    let gallery = null;
    let galleryHtml = '';
    if (galleryUrl) {
      const g = await get(galleryUrl, { timeout: 3000 });
      if (g.ok && /html/i.test(g.type)) { galleryHtml = g.body; gallery = parse(g.body, { comment: false }); }
    }
    return readMedia({ home: root, homeHtml: home.body, base, gallery, galleryUrl, galleryHtml, ua: UA, now });
  })().catch(() => null);

  const hidden = inScripts(root);
  hidden.reach ||= /data-cfemail|email-protection|data-mailbox/i.test(home.body);
  // Any mention in the page's code is enough to stop us saying there is none. A script's own .subscribe() is not a mention.
  hidden.signup ||= /sign[\s-]?up (to|for)/i.test(bodyText) || SIGNUP_HINT.test(home.body.replace(/[.\w]*subscribe\w*\s*\(/gi, '')) || /<input[^>]{0,400}type=["']?email/i.test(home.body)
    || POPUP_TOOL.test(home.body) || anchors.some((a) => REWARDS.test(a.text)) || root.querySelectorAll('button').some((b) => REWARDS.test(saysText(b)));
  hidden.reach ||= ld.some((o) => o.email) || anchors.some((a) => /^(connect|connect with us|get in touch|reach us|find us|email us|visit us|(need )?help\??|help (cent(er|re)|desk)|support|(customer|guest) (care|services?|support|relations))$/i.test(a.text));
  hidden.phone ||= ld.some((o) => o.telephone) || /["']telephone["']\s*:\s*["'][^"']{6}/i.test(home.body);

  // ---- social profiles the hotel itself links to ----
  const social = profilesIn(anchors, ld);

  // ---- robots, sitemap, llms.txt ----
  const robotsOk = isRobots(robotsFile);
  const robots = {
    found: robotsOk,
    blocksAll: robotsOk && shutsOut(robotsFile.body),
    sitemaps: robotsOk ? [...robotsFile.body.matchAll(/^sitemap:\s*(\S+)/gim)].map((m) => m[1]).slice(0, 5) : [],
  };
  // Turned away, timed out or failing: that says nothing about whether the file is there.
  const noAnswer = (r) => !r.ok && (!r.status || [401, 403, 405, 406, 429].includes(r.status) || r.status >= 500);
  let unsure = noAnswer(sitemapFile);
  let sitemap = { found: isSitemap(sitemapFile), urls: 0, url: `${filesAt}/sitemap.xml` };
  if (!sitemap.found && robots.sitemaps[0] && publicUrl(robots.sitemaps[0])) {
    const alt = await get(robots.sitemaps[0], { timeout: 3000 });
    unsure ||= noAnswer(alt);
    sitemap = { found: isSitemap(alt), urls: 0, url: robots.sitemaps[0], body: alt.body };
  } else sitemap.body = sitemapFile.body;
  if (!sitemap.found) {
    // The other two names common site builders use.
    const names = ['sitemap_index.xml', 'wp-sitemap.xml'];
    const tries = await Promise.all(names.map((f) => get(`${filesAt}/${f}`, { timeout: 2500 })));
    unsure ||= tries.some(noAnswer);
    const i = tries.findIndex(isSitemap);
    if (i >= 0) sitemap = { found: true, urls: 0, url: `${filesAt}/${names[i]}`, body: tries[i].body };
  }
  if (sitemap.found) sitemap.urls = (sitemap.body.match(/<loc>/gi) || []).length;
  delete sitemap.body;
  if (!sitemap.found && unsure) sitemap.unsure = true;

  // ---- accessibility: the page a guest with a disability would look for, and what it says about rooms ----
  // The link is usually in the footer: "Accessibility", "Accessibility statement", "ADA".
  const accessLink = anchors.find((a) => /accessib|\bada\b|\baccess (statement|guide)\b|\bdisabled access\b/i.test(a.text) && hostOf(a.href) === siteHost)
    ?? anchors.find((a) => /\/(accessib|ada)[a-z-]*\/?($|[?#])/i.test(a.href) && hostOf(a.href) === siteHost) ?? null;
  let accessText = '';
  if (accessLink && publicUrl(accessLink.href) && accessLink.href.split('#')[0] !== home.url.split('#')[0]) {
    const page = await get(accessLink.href, { timeout: 3500 });
    if (page.ok && /html/i.test(page.type)) {
      const doc = parse(page.body, { comment: false });
      for (const n of doc.querySelectorAll('script, style, svg, nav, header, footer')) n.remove();
      accessText = tidy((doc.querySelector('main') ?? doc.querySelector('body') ?? doc).text ?? '');
    }
  }
  // Features a guest needs named before booking. Each is a plain phrase we can look for.
  const ACCESS_TERMS = [
    ['accessible rooms', /\b(accessible|ada)\s+(guest\s*|bed)?(room|suite|king|queen|double)s?\b|\bmobility[- ]accessible\b/i],
    ['roll-in shower', /\b(roll|wheel)[- ]in shower|\bwet ?room|\blevel[- ]access shower/i],
    ['grab bars', /\bgrab (bar|rail)s?\b/i],
    ['accessible tub or shower seat', /\b(accessible|transfer) (tub|bath)|\bshower (seat|bench|chair)/i],
    ['hearing or visual alarms', /\b(hearing[- ](accessible|impaired)|visual (alarm|alert|notification)|strobe|tty\b|tdd\b|closed caption|(hearing|induction) loop|vibrating (pillow|alarm))/i],
    ['door or bed measurements', /\b(\d{2})\s?(["”]|in\b|inch(es)?)\s*(wide|clear|doorway|door)|\bdoor(way)?s? widths?|\b\d{2,3}\s?cm\s*(wide|clear|door)|\bbed height/i],
    ['wheelchair access', /\bwheelchair/i],
    ['accessible parking', /\b(accessible|van[- ]accessible|handicap(ped)?|disabled) (parking|car park)|\bblue badge/i],
    ['elevator', /\b(elevator|lift) /i],
    ['service animals', /\bservice (animal|dog)s?\b|\b(assistance|guide) dogs?\b/i],
  ];
  const accessSource = accessText || bodyText;
  const WIDGETS = [['accessiBe', /acsbapp|accessibe/i], ['UserWay', /userway/i], ['AudioEye', /audioeye/i], ['EqualWeb', /equalweb/i], ['Level Access', /levelaccess|essentialaccessibility/i]];
  const access = {
    link: accessLink?.href ?? '', linkText: accessLink?.text.slice(0, 50) ?? '',
    pageRead: accessText.length > 200, words: accessText ? accessText.split(' ').filter(Boolean).length : 0,
    // What the accessibility page says (or the home page, when there's no such page).
    terms: ACCESS_TERMS.filter(([, re]) => re.test(accessSource)).map(([name]) => name),
    readFrom: accessText ? 'accessibility page' : 'home page',
    // A third-party accessibility widget on the page. Named, never judged.
    widget: WIDGETS.find(([, re]) => re.test(htmlLower))?.[0] ?? '',
  };

  const security = await safetyRun;
  if (security) {
    // A booking page on the hotel's own address is as secure as the site: one fault, counted once.
    security.engine = engineRun ? await engineRun : main ? { state: 'same', host: siteHost } : null;
    if (home.url.startsWith('https:')) security.insecure = insecureParts(root);
  }

  const images = root.querySelectorAll('img');
  const media = await mediaRun;
  // The site's main photos, for the photo read: the sharing image first, then large content images.
  // Logos, icons, sprites and tracking pixels are skipped; the largest candidate in a srcset is taken.
  const bigSrc = (i) => {
    const set = String(i.getAttribute('srcset') || i.getAttribute('data-srcset') || '').split(',').map((x) => x.trim().split(/\s+/)).filter((x) => x[0]);
    const best = set.sort((a, b) => (parseInt(b[1]) || 0) - (parseInt(a[1]) || 0))[0]?.[0];
    return abs(best || i.getAttribute('data-src') || i.getAttribute('data-lazy-src') || i.getAttribute('src') || '', base);
  };
  const skipImg = (u, i) => !/^https:/.test(u) || /\.(svg|gif)(\?|$)/i.test(u) || isJunkImage(u, i?.getAttribute('alt') ?? '')
    || (Number(i?.getAttribute('width')) > 0 && Number(i.getAttribute('width')) < 300)
    // CMS thumbnails such as photo-270x180.jpg: shown small, so not fair to judge as photos
    || (() => { const m = u.match(/-(\d{2,4})x(\d{2,4})(?:-c-[a-z0-9]+)?\.(?:jpe?g|png|webp)(\?|$)/i); return !!m && Number(m[1]) < 500; })();
  const photos = [];
  const ogImg = abs(meta('og:image'), base);
  if (ogImg && !skipImg(ogImg)) photos.push(ogImg);
  for (const i of images) { const u = bigSrc(i); if (u && !skipImg(u, i) && !photos.includes(u)) photos.push(u); if (photos.length >= 8) break; }
  return {
    ok: true,
    url: start.toString(), finalUrl: home.url, host: siteHost, status: home.status, ms: home.ms, bytes: home.body.length, https: home.url.startsWith('https:'), frameable: !!home.frameable,
    rendered, words: bodyText.split(' ').filter(Boolean).length,
    title: tidy(root.querySelector('title')?.text), description: meta('description'),
    h1: root.querySelectorAll('h1').map(saysText).filter(Boolean).slice(0, 5),
    lang: root.querySelector('html')?.getAttribute('lang') || '',
    english: readsEnglish(bodyText, root.querySelector('html')?.getAttribute('lang') || ''),
    viewport: !!meta('viewport'),
    canonical: root.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
    noindex: /noindex/i.test(meta('robots')),
    og: { title: meta('og:title'), image: meta('og:image'), description: meta('og:description') },
    blankTags: ['description', 'og:title', 'og:image'].filter(blank),
    images: { count: images.length, withAlt: images.filter((i) => tidy(i.getAttribute('alt')).length > 2).length },
    photos,
    // The opening words of the home page, for the read of who the hotel is for.
    excerpt: bodyText.slice(0, 2500),
    // Every word on the page once, to check that it is about this hotel at all.
    said: [...new Set(`${bodyText} ${images.map((i) => i.getAttribute('alt') ?? '').join(' ')}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]{2,}/g) ?? [])].slice(0, 4000).join(' '),
    schema,
    booking: { links: bookLinks.slice(0, 25), buttons: bookLinks.filter((l) => !l.inside).length, scripted: scripted.length, scriptedText: scripted[0] ?? '', ownPage, engine, engines, main, stale: stale.slice(0, 10), staleCount: stale.length, firstStep },
    contact: { phones: tel.slice(0, 4), emails: mail.slice(0, 4), page: pages.contact, phoneInText: showsPhone(bodyText) },
    signup: { found: !!(signupForm || signupFrame || signupLink || provider), form: !!signupForm, link: signupLink?.href || '', provider },
    chat: /\/\/[\w.-]*\b(?:intercom(?:cdn)?|driftt?|tawk|livechat(?:inc)?|zendesk|zdassets|usemessages|asksuite|quicktext|whistle|myma)\b/i.test(root.toString()),
    pages, social, robots, sitemap, access, media, security, inScripts: hidden,
    llms: { found: llmsFile.ok && !/<html/i.test(llmsFile.body) && llmsFile.body.trim().length > 20 },
    fetchedAt,
  };
}
