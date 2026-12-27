// Questions the report asks before it says something about a hotel: "is this the same phone number?", "does this text
// name the hotel?" and "does this link lead to its site?" Each has a careful answer and a wrong one, so the rules live
// here once, for the report and the notes alike. Runs in the browser, on the server and in the tests.

import { brandOf } from './brands.mjs';

/** A phone number's digits, without leading zeros. */
export const digits = (p) => String(p ?? '').replace(/\D/g, '').replace(/^0+/, '');

/**
 * Whether two phone numbers could be one number written two ways. A country code, a leading zero and an extension come
 * and go between Google and a tap-to-call link, so eight digits in a row in common are enough.
 */
export const sameNumber = (p, q) => { const [a, b] = [digits(p), digits(q)]; return a.includes(b.slice(-8)) || b.includes(a.slice(-8)); };

/** The site a web address belongs to, without its subdomain: "book.marlow.co.uk" and "marlow.co.uk" are one site. */
export function siteOf(u) {
  const host = String(u ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^[^/@]*@/, '').split(/[/?#:]/)[0].replace(/^www\./, '');
  const p = host.split('.');
  return p.length <= 2 ? host : p.slice(/^(co|com|org|net|gov|ac)$/.test(p[p.length - 2]) ? -3 : -2).join('.');
}

const pathOf = (u) => { try { return new URL(/^https?:/i.test(u) ? u : `https://${u}`).pathname.toLowerCase().replace(/\.s?html?$/, '').split('/').filter(Boolean); } catch { return []; } };
// Parts of a brand's address shaped like a hotel's code that aren't one.
const NOT_CODE = new Set(['hotel', 'hotels', 'resort', 'resorts', 'rooms', 'suites', 'photos', 'gallery', 'dining', 'offers', 'deals', 'events', 'index', 'about', 'travel', 'reviews', 'default']);
/** The code a brand gives one hotel, from its page's address: "abcdehx" in "/hotels/abcdehx-harbor-inn/", "abcde" in "/exampleton/abcde/hoteldetail". The last one counts, because a town can look like a code. */
const codeIn = (path, name) => path.map((s) => s.split('-')[0]).filter((t) => (/^[a-z]{5}([a-z]{2})?$/.test(t) || /^[a-z]{2}\d{3}$/.test(t)) && !NOT_CODE.has(t) && !name.includes(t)).pop() ?? '';
/**
 * On a brand's website, whether a link is this hotel's own page or another hotel's: true, false, or null when the
 * addresses don't say. `page` is the address on the hotel's Google listing. The words in an address change when a hotel
 * is renamed or a brand rebuilds its site, so only a code or a number that differs makes it another hotel.
 */
export function samePage(link, page, hotel = '') {
  const a = pathOf(page), b = pathOf(link), name = words(hotel);
  const numbers = (p) => p.join('/').match(/\d{4,}/g) ?? [];
  const na = numbers(a), nb = numbers(b);
  if (na.length && nb.length) return na.some((n) => nb.includes(n));
  const ca = codeIn(a, name), cb = codeIn(b, name);
  if (ca && b.some((s) => s.split('-')[0] === ca)) return true;
  if (ca && cb && ca.length === cb.length) return false;
  return a.length > 0 && a.join('/') === b.join('/') ? true : null;
}

/**
 * A brand search as the report reads it. On a brand's website every sister hotel has a page too, so a result there that
 * is another hotel's is "sister", not "you". When only sister pages came up we can't say the hotel is absent: `found` is
 * null and nothing is scored. Applied when a report is drawn, so saved readings get it as well.
 */
export function ownResults(s, site, hotel) {
  if (!s?.ok || !brandOf(site)) return s;
  let moved = false;
  const results = s.results.map((r) => {
    if (r.owner !== 'you' || !brandOf(r.link) || samePage(r.link, site, hotel) !== false) return r;
    moved = true;
    return { ...r, owner: 'sister' };
  });
  if (!moved) return s;
  const mine = results.find((r) => r.owner === 'you');
  return { ...s, results, found: mine ? true : null, brandRank: mine?.position ?? null };
}

// Services that turn a profile's one link into a page of links. The hotel's own site may be on it, but we don't open it.
const LINK_PAGES = new Set(['linktr.ee', 'linkin.bio', 'lnk.bio', 'beacons.ai', 'beacons.page', 'campsite.bio', 'campsite.to', 'bio.site', 'bio.link', 'later.com', 'flow.page', 'taplink.cc', 'msha.ke', 'milkshake.app', 'hoo.be', 'solo.to', 'tap.bio', 'allmylinks.com', 'linkpop.com', 'instabio.cc', 'koji.to', 'sprout.link', 'shor.by', 'direct.me', 'snipfeed.co', 'stan.store', 'carrd.co', 'bit.ly', 'fb.me', 'instagram.com', 'facebook.com']);

// Addresses some hotels give Google in place of a website: a social page, or their page on a booking or review site.
const ELSEWHERE = new Set(['facebook.com', 'fb.com', 'fb.me', 'instagram.com', 'twitter.com', 'x.com', 'tiktok.com', 'youtube.com', 'linkedin.com', 'wa.me', 'whatsapp.com', 'booking.com', 'expedia.com', 'hotels.com', 'agoda.com', 'priceline.com', 'trip.com', 'airbnb.com', 'vrbo.com', 'hostelworld.com', 'tripadvisor.com', 'yelp.com', 'google.com', 'goo.gl']);
// The same sites under a country's own ending: expedia.co.uk, tripadvisor.com.au.
const ELSEWHERE_ABROAD = /^(expedia|agoda|airbnb|tripadvisor|yelp|google|wotif|laterooms|lastminute)\.(ca|ie|co\.uk|com\.au|co\.nz)$/;
/** A web address, if it can be the hotel's own site. '' for a page on someone else's: a social network, a booking site, a page of links. */
export function ownSite(url) {
  const at = siteOf(url);
  if (/^(https?:\/\/)?sites\.google\.com\//i.test(String(url ?? '').trim())) return String(url).trim();
  return !at.includes('.') || ELSEWHERE.has(at) || ELSEWHERE_ABROAD.test(at) || LINK_PAGES.has(at) ? '' : String(url).trim();
}

/**
 * Whether a profile's links lead to the hotel's own site: true, false, or null when they go to a page we didn't open.
 * `sites` is its address, or several when one forwards to another.
 */
export function leadsHome(links, sites) {
  const mine = [].concat(sites ?? []).map(siteOf).filter((x) => x.includes('.'));
  const to = (links ?? []).map(siteOf).filter((x) => x.includes('.'));
  if (!mine.length) return null;
  if (to.some((x) => mine.includes(x))) return true;
  return to.some((x) => LINK_PAGES.has(x)) ? null : false;
}

/** What a page's own structured data calls it, for printing: "Organization and WebSite". Local business first, two at most. */
export const markupTypes = (web) => [...new Set((web?.schema?.types ?? []).filter((t) => /^[A-Z][A-Za-z]{2,29}$/.test(t)))].sort((p, q) => (q === 'LocalBusiness') - (p === 'LocalBusiness')).slice(0, 2);

const plain = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const words = (s) => plain(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
const inARow = (all, some) => some.length > 0 && ` ${all.join(' ')} `.includes(` ${some.join(' ')} `);

// Words any hotel's name can have, so they never tell one hotel from another.
const FILLER = new Set(['the', 'a', 'an', 'and', 'by', 'at', 'of', 'hotel', 'hotels', 'resort', 'resorts']);
const LODGING = new Set(['inn', 'lodge', 'motel', 'suites', 'spa', 'hostel', 'club', 'house']);

/**
 * Whether a text names a hotel: true, false, or null when we can't tell. `place` is its town and state.
 *
 * People and assistants shorten a name: "The Marlow" for "The Marlow Hotel, a Group Resort". And a name's one word of its
 * own can be an ordinary word ("plaza"). So the short forms count as the name, and "no" needs more than a missing name:
 * if the hotel's own words are all in the text but not as its name, the answer is null.
 */
export function namedIn(text, name, place = '') {
  const town = new Set(words(place));
  const bare = (ws) => ws.filter((w) => !FILLER.has(w) && !town.has(w));
  const own = (ws) => bare(ws).filter((w) => !LODGING.has(w));
  const raw = plain(text), said = words(text);
  // The whole name, then the part before a comma, a bracket, a dash or "by", then the part before "at".
  const forms = [...new Set([/$^/, /[,(|]|\s[-–—]\s|\sby\s/i, /[,(|]|\s[-–—]\s|\s(?:by|at)\s/i].map((cut) => plain(name).split(cut)[0].trim()))].filter(Boolean);
  if (!words(name).length || !said.length) return null; // a name in another script, or nothing to read

  /** Every time the word stands in the text with a capital letter, as a name would: the words either side of it. */
  const capitals = (w) => [...raw.matchAll(new RegExp(`(\\bthe\\s+)?\\b(${w})\\b(\\s+(?:hotel|inn|resort|lodge|motel|suites)\\b)?`, 'gi'))].filter((m) => /^[A-Z0-9]/.test(m[2]));

  for (const [i, form] of forms.entries()) {
    const the = /^the\s/i.test(form);
    const ws = words(form).slice(the ? 1 : 0);
    const tells = own(ws).length > 0;
    if (ws.length > 1 && (i === 0 || tells || ws.some((w) => town.has(w))) && inARow(said, ws)) return true;
    if (tells && bare(ws).length > 1 && inARow(bare(said), bare(ws))) return true;
    if (tells && bare(ws).length === 1 && capitals(bare(ws)[0]).some((m) => /^\s+[A-Z]/.test(m[3] ?? '') || (the && /^T/.test(m[1] ?? '')) || (ws.length === 1 && !the))) return true;
  }
  const short = words([...forms].reverse().find((f) => own(words(f)).length) ?? name).filter((w, i) => i || w !== 'the');
  const mine = own(short);
  // "Hotel Quill" for Marlow's Quill Hotel: part of its own name, said as a name. Hotels shorten and change theirs, so likely, not surely.
  if (mine.length > 1 && mine.some((w) => new RegExp(`\\b(hotel|inn|motel|lodge|resort)\\s+${w}\\b|\\b${w}\\s+(hotel|inn|motel|lodge|resort)\\b`, 'i').test(raw))) return null;
  if (mine.length === 1 ? capitals(mine[0]).length > 0 : mine.length > 1 && mine.every((w) => said.includes(w))) return null;
  // A hotel named for its town, under another word for hotel: "The Quillhaven Hotel" for the Quillhaven Motel. Likely, not surely.
  const plainName = short.filter((w) => !FILLER.has(w) && !LODGING.has(w)).join('\\s+');
  if (!mine.length && plainName && new RegExp(`\\bthe\\s+${plainName}\\b|\\b${plainName}\\s+(hotel|inn|motel|lodge|resort|suites|house)\\b`, 'i').test(raw)) return null;
  // "Crane Hotel" for the Crane Hotel Golf Resort: likely this one, but not surely.
  const pair = short.slice(0, 2);
  if (own(pair).length === 1 && pair.some((w) => /^(hotel|resort)s?$/.test(w) || LODGING.has(w)) && inARow(said, pair)) return null;
  return false;
}

/**
 * Whether the page a web address opened is about this hotel at all: false when not one word of the hotel's own name is on
 * it or in its address, null when we can't say. An old address can open the front page of a whole group, and what that
 * page lacks says nothing about the hotel. `crawl.said` is every word on the page.
 */
export function aboutHotel(crawl, name, place = '') {
  if (!crawl?.ok || !crawl.said || crawl.rendered === 'script') return null;
  const town = new Set(words(place));
  const all = words(name).filter((w) => !FILLER.has(w));
  const own = all.filter((w) => !LODGING.has(w) && !town.has(w));
  // Run together, so a name the site writes in two words or one still matches.
  const page = words(`${crawl.said} ${crawl.title} ${crawl.finalUrl}`).join('');
  const look = own.length ? own : all;
  return look.length ? look.some((w) => page.includes(w)) : null;
}

/**
 * What a hotel's scan may use of a crawl. An old address can forward to the front page of a whole group. When not one
 * word of the hotel's name is on the page it opened, nothing there is this hotel's: not its faults, not its Instagram.
 */
export function forHotel(crawl, about) {
  if (!crawl?.ok) return crawl;
  if (about && aboutHotel(crawl, about.hotel, `${about.city ?? ''} ${about.state ?? ''}`) === false) {
    return { ok: false, elsewhere: crawl.host, error: `the page it opened, on ${crawl.host}, never names your hotel`, url: crawl.url, fetchedAt: crawl.fetchedAt };
  }
  const { said, ...rest } = crawl; // only needed for the question above, and long
  return rest;
}

/**
 * Whether a page's or profile's title is this very hotel's: the name it opens with, not one it mentions further on.
 * A brand's own page carries the name of every hotel under it, so for a flagged hotel the town has to be there too.
 */
export function namesHotel(title, { hotel, city = '', state = '', flagged = false }) {
  const whole = String(title ?? '');
  const who = whole.split(/\s*\(@|\s+on Instagram\b|\s+[•·|–—-]\s+|:\s/)[0];
  if (namedIn(who, hotel, `${city ?? ''} ${state ?? ''}`) !== true) return false;
  return !flagged || (words(city).length > 0 && inARow(words(whole), words(city)));
}

const NOT_A_PROFILE = /^(p|reel|reels|explore|stories|tv|about|accounts|pages|people|groups|events|watch|login|share|sharer|sharer\.php|photo|photo\.php|photos|story\.php|permalink\.php|profile\.php|hashtag|help|policies|privacy|public|marketplace|gaming|media|directory)$/i;
/**
 * The hotel's profile on a social network, from a search for the hotel's name: { handle, title, link }, or null.
 * A neighbour or the brand can rank for the same search, so the title has to name this hotel.
 */
export function profileIn(results, network, about) {
  for (const r of results ?? []) {
    if (siteOf(r.domain) !== network || !namesHotel(r.title, about)) continue;
    // TikTok writes every handle with an @. Only a profile's own address counts: anyone can post a video about the hotel.
    const path = network === 'tiktok.com' ? String(r.link ?? '').match(/tiktok\.com\/@([A-Za-z0-9._]+)\/?(?:[?#]|$)/i)?.[1] ?? ''
      : String(r.link ?? '').match(/^https?:\/\/[^/]+\/(?:p\/(?=[^/]*[a-z][^/]*-\d{6,}))?([A-Za-z0-9._-]+)\/?(?:[?#]|$)/)?.[1] ?? '';
    const handle = (network === 'instagram.com' ? String(r.title ?? '').match(/\(@([A-Za-z0-9._]+)\)/)?.[1] : '') || (NOT_A_PROFILE.test(path) ? '' : path);
    if (handle) return { handle, title: String(r.title ?? ''), link: String(r.link ?? '') };
  }
  return null;
}
