// The notes behind "hand it to the right person". A general manager rarely fixes a website or a rate
// themselves: they forward the problem to someone who can. fixKit() sorts a report's findings by the person who
// can act on each, and writes that person one short note in the GM's own voice. Nothing here sends anything:
// the reader copies a note, or opens it in their own mail app.
//
// What every note keeps to:
//   - Only what the scan saw, with the date, rate, link or file. Never the hotel's grade or score, and never a
//     guessed cause or cost.
//   - At most four numbered items, under "Confirmed" or "Please check", each with a "Done when". Smaller things
//     for the same person go in one closing line.
//   - Anything software judged (photos, wording, what guests say) says so, and sits under "Please check".
//   - A brand is asked, not told, and only about what the brand runs.
//   - Text from the scan is untrusted: cleaned, capped and quoted in a note, escaped in code.
//
// Runs in the browser and in the tests. Types are in fixkit.d.mts.
import { FIXES, OWNERS } from './checks.mjs';
import { digits, leadsHome, markupTypes, sameNumber } from './match.mjs';
import { readPhotos, siteImages } from './photos.mjs';
import { localeOf, moneyIn, regionOf } from './locale.mjs';

const MAX_ITEMS = 4;
const MAX_BODY = 1600; // characters
const MAX_ENCODED = 5000; // subject and body together, once encoded for a mailto: link

// ---------- words ----------

/** Text from the scan, made safe to print: one line, nothing invisible, no em dashes, no broken characters, capped. */
function clean(s, max = 120) {
  const t = String(s ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g, '')
    .replace(/[\ud800-\udfff]/gu, '') // half a character left over from an earlier cut: encodeURIComponent throws on it
    .replace(/\s*[\u2014\u2015]\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = [...t];
  return chars.length <= max ? t : `${chars.slice(0, max - 1).join('').replace(/\s+\S*$/, '')}…`;
}
/** Web and email addresses taken out, so nobody else's link goes out under the GM's name. */
const noLinks = (s) => clean(s, 400).replace(/\S+@\S+|\b(?:https?:\/\/|www\.)\S*|\b[\w-]+(?:\.[\w-]+)+\/\S*/gi, ' ');
/** A title, label or search as it was seen. */
const quote = (s, max = 70) => `“${clean(noLinks(s).replace(/[“”"]/g, '\''), max)}”`;

const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const num = (n) => NUMBERS[n] ?? Number(n).toLocaleString('en-US');
const plural = (n, one, many = `${one}s`) => (n === 1 ? one : many);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (xs, last = 'and') => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${last} ${xs[xs.length - 1]}`);
const uniq = (xs) => [...new Set(xs)];
/** Letters and digits only, without accents, for comparing names. */
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** "Jan 5, 2027", or '' when it isn't a date. A timestamp shows as the reader's own day, as it does on the report. */
function day(d, how = { month: 'short', day: 'numeric', year: 'numeric' }) {
  const s = String(d ?? '');
  const bare = /^\d{4}-\d\d-\d\d$/.test(s);
  const t = new Date(bare ? `${s}T12:00:00Z` : /(?:Z|[+-]\d\d:?\d\d)$/i.test(s) ? s : `${s}Z`);
  return !s || Number.isNaN(t.getTime()) ? '' : t.toLocaleDateString('en-US', { ...how, ...(bare ? { timeZone: 'UTC' } : {}) });
}
const on = (d) => (day(d) ? ` on ${day(d)}` : '');
const dated = (d) => (day(d) ? ` (${day(d)})` : '');
/** The stay a rate was for: "the night of Jan 5, 2027" or "two nights from Jan 23, 2027". */
const stay = (n) => (!day(n?.night) ? 'the night we checked' : n.nights > 1 ? `${num(n.nights)} nights from ${day(n.night)}` : `the night of ${day(n.night)}`);

const hostOf = (u) => String(u ?? '').trim().match(/^(?:https?:\/\/)?(?:[^/@?#\s]*@)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::\d+)?(?:[/?#]|$)/i)?.[1].toLowerCase().replace(/^www\./, '').slice(0, 80) ?? '';
/** An address short enough to read: no scheme, no query. */
const address = (u) => (hostOf(u) ? hostOf(u) + clean(String(u).trim().replace(/^https?:\/\//i, '').replace(/^[^/?#]*/, '').replace(/[?#].*$/, ''), 40).replace(/\/$/, '') : '');
/** The last part of a file's address, as its owner would know it. '' for a picture written into the page itself. */
function fileName(u) {
  const last = /^data:/i.test(String(u)) ? '' : String(u ?? '').replace(/[?#].*$/, '').split('/').pop();
  let name = last;
  try { name = decodeURIComponent(last); } catch { /* not encoded the way we expect: shown as it is */ }
  return clean(noLinks(name), 40);
}
const webUrl = (u) => (/^https?:\/\/[^\s<>"]+$/i.test(String(u ?? '')) ? String(u) : '');

/** The report link with for=<id>, so the reader lands on their own items. '' when there is no link we can use. */
function linkFor(url, id) {
  const u = webUrl(String(url ?? '').trim());
  if (!u || u.length > 600) return '';
  const [, page, query = '', hash = ''] = u.match(/^([^?#]*)(?:\?([^#]*))?(#.*)?$/);
  return `${page}?${[...query.split('&').filter((x) => x && !/^for(=|$)/i.test(x)), `for=${id}`].join('&')}${hash}`;
}

// ---------- findings ----------
// Each finding is written once and used at three lengths: a numbered item, a few words in the closing line, or
// just counted. They are listed in the order they matter; the report's own recommendations go ahead of the rest.
//   fix, check  the recommendation it belongs to, if any, and the check it comes from
//   to          who can act on it; the report's own ownerKey wins
//   saw, done   what was observed, and how anyone can tell it is fixed
//   more, less  detail for when there is room, and what to say instead when there isn't
//   small       the same thing in a few words: { add } a thing, { act } an instruction or { ask } a question
//   sure        false puts it under Please check; a recommendation's own confidence wins
//   first       goes ahead of everything
//   minor       belongs in the closing line, unless there is nothing bigger
//   aside       worth a line in a note that is going out anyway, not a note of its own

function websiteFindings({ audit, web, live, flag, failed, has, hotel, checks }) {
  const out = [];
  const bk = web?.booking ?? null;
  const old = audit?._meta?.booking_links ?? null;
  // On a page built by script, a tag can be added after the page loads, where a scan doesn't see it.
  const solid = web?.rendered !== 'script';

  if (failed('discovery.crawlable', 0.01)) {
    const tag = web?.noindex;
    out.push({
      check: 'discovery.crawlable', first: true, sure: true,
      saw: tag ? 'The home page carries a noindex tag, which tells search engines to leave it out.' : `${web?.host ? `${web.host}/robots.txt` : 'Our robots.txt'} tells Google to stay out of the whole site.`,
      done: tag ? 'the tag is gone and URL Inspection in Google Search Console says the page can be indexed.' : 'robots.txt lets search engines in again.',
      small: { act: tag ? 'take the noindex tag off the home page' : 'let search engines back in through robots.txt' },
    });
  }
  const fs = bk?.firstStep;
  if (has('engine-down') || failed('booking.first-step')) {
    const what = fs?.status >= 400 ? `returned a ${Number(fs.status)} error` : 'didn’t load';
    out.push({
      fix: 'engine-down', sure: false,
      saw: `${fs?.own ? 'Our own booking page' : 'The main booking link'}${address(fs?.url) ? ` (${address(fs.url)})` : ''} ${what} when it was opened${on(web?.fetchedAt)}. It may have been a passing fault, so please try it first.`,
      more: 'If the fault is with the booking engine, tell me and I’ll raise it with them.',
      done: 'it opens a date picker on a phone, every time.',
      small: { act: `check the main booking link, which ${what}` },
    });
  }
  for (const [id, key, mine] of [['site-secure', 'booking.site-secure', true], ['engine-secure', 'booking.engine-secure', false]]) {
    if (!has(id) && !failed(key, 0.01)) continue;
    const warned = /certificate/.test(checks.get(key).observed);
    const what = mine ? 'website' : 'booking engine';
    out.push({
      ...(mine ? { fix: 'site-secure' } : { fix: 'engine-secure' }), sure: true, to: mine ? 'web' : 'engine',
      saw: clean(checks.get(key).observed, 300).replace(/^Your/, 'Our'),
      done: `our ${what} opens with https in the address and no browser warning.`,
      small: { act: warned ? `fix the security certificate on our ${what}` : `turn on https for our ${what}` },
    });
  }
  // We can read the date in a link, not what the booking engine does with it. So: say it is there, and ask them to look.
  const staleN = bk ? bk.staleCount : old?.stale_buttons ?? 0;
  if (staleN > 0 && (has('stale-buttons') || failed('booking.buttons', 0.85))) {
    const all = Math.max(bk ? bk.buttons : old?.buttons ?? 0, staleN);
    const links = (bk ? bk.stale ?? [] : (old?.stale ?? []).map((l) => l && { text: l.text, pastDate: l.checkin })).filter(Boolean);
    const seen = uniq(links.map((l) => {
      const label = l.inside ? 'the one on our booking page' : clean(l.text) ? quote(l.text, 40) : '';
      return label ? `${label}${dated(l.pastDate)}` : day(l.pastDate);
    }).filter(Boolean)).slice(0, 2);
    const one = staleN === 1;
    out.push({
      fix: 'stale-buttons', sure: true, minor: staleN / all < 0.25,
      saw: `On our ${links.some((l) => l.inside) ? 'site' : 'home page'}, ${all === 1 ? 'the booking link' : staleN < all ? `${num(staleN)} of the ${num(all)} booking links` : `${all === 2 ? 'both' : `all ${num(all)}`} booking links`} ${one ? 'carries' : 'carry'} a check-in date that has already passed${seen.length ? `${seen.length < staleN ? ', such as' : ':'} ${list(seen)}` : ''}. Please tap ${one ? 'it' : 'one'} first and see what comes up.`,
      done: 'no booking link has a fixed date in it.',
      small: { act: `take the old ${plural(staleN, 'date')} out of ${one ? 'a booking link' : `${num(staleN)} booking links`}` },
    });
  }
  if (has('no-engine') || failed('booking.engine')) {
    out.push({
      fix: 'no-engine', sure: false,
      saw: 'The check found no booking link on our home page. It may load in a way a scan can’t see, so please look first.',
      done: 'a “Book” button on the home page opens a date picker in one tap on a phone.',
      small: { act: 'check that the home page has a working “Book” button' },
    });
  }
  if (failed('booking.mobile-ready')) {
    out.push({
      check: 'booking.mobile-ready', sure: solid,
      saw: 'The home page has no viewport tag, so phones may show the desktop page shrunk down.',
      done: 'the page fits a phone screen without zooming.',
      small: { add: 'a viewport tag so the page fits a phone' },
    });
  }
  const s = live?.search?.ok ? live.search : null;
  if (s && (has('brand-rank') || failed('discovery.brand-rank'))) {
    const above = uniq((s.results ?? []).filter((r) => r.owner !== 'you' && (s.brandRank ? r.position < s.brandRank : true)).map((r) => hostOf(r.domain)).filter(Boolean)).slice(0, s.brandRank ? 2 : 1);
    const page = flag ? `our page on ${flag.site}` : 'our site';
    out.push({
      fix: 'brand-rank', sure: false, to: flag ? 'brand' : 'web',
      saw: `A Google search for ${quote(s.query)} ${s.brandRank ? `put ${page} at number ${Number(s.brandRank)}${above.length ? `, below ${list(above)}` : ''}` : `didn’t show ${page} among the first results${above.length ? `; ${above[0]} came first` : ''}`}.${flag ? ' Is there anything on that page the brand can change to help?' : ''}`,
      done: `${flag ? 'our page' : 'our own site'} comes first for our name, ads aside.`,
      small: flag ? { ask: `can the brand help ${page} come first for our own name on Google?` } : { act: `find out why our site ${s.brandRank ? `is number ${Number(s.brandRank)}` : 'doesn’t show'} on Google for our own name` },
    });
  }
  // When Chrome's record of real visitors says the page is fast for them, a slow lab test isn't a job.
  const field = live?.speed?.ok ? live.speed.field : null;
  if ((has('mobile-speed') || failed('speed.mobile', 0.7)) && !(field?.overall === 'FAST' && !field.origin)) {
    const sp = live?.speed?.ok ? live.speed : null;
    const secs = sp?.mobile?.lcp > 2500 ? (sp.mobile.lcp / 1000).toFixed(1) : '';
    out.push({
      fix: 'mobile-speed', sure: false,
      saw: `${secs ? `Our home page took ${secs} seconds to show its main content in a phone test on PageSpeed Insights` : `${sp ? 'PageSpeed Insights' : 'A Lighthouse test'} rated our home page ${Math.round((checks.get('speed.mobile')?.earned ?? 0) * 100)} on a phone`}${on(sp?.fetchedAt)}.${field?.overall === 'FAST' ? ' Chrome rates real visits to the site as a whole as fast, so please check whether guests notice.' : ''}`,
      more: sp?.mobile?.bytes > 3e6 ? `The page weighs ${(sp.mobile.bytes / 1048576).toFixed(1)} MB.` : '',
      done: secs ? 'the same test shows it in under 2.5 seconds.' : 'the same test rates it 80 or more.',
      small: { act: `speed up the home page on phones${secs ? ` (${secs} seconds to show its main content)` : ''}` },
    });
  }
  if (has('schema') || failed('discovery.schema-hotel')) {
    const broken = !!web?.schema?.broken; // the block is there, so this is a repair
    const types = markupTypes(web);
    out.push({
      fix: 'schema', sure: broken || solid,
      saw: broken ? 'The home page has a block of hotel structured data, but its code has a mistake in it and doesn’t parse.'
        : types.length ? `The home page has ${list(types)} structured data but no Hotel block.` : 'The home page has no Hotel structured data.',
      done: `${broken ? 'the' : 'a Hotel'} block shows with no errors at validator.schema.org.`,
      small: broken ? { act: 'fix the hotel structured data, which doesn’t parse' } : { add: 'Hotel structured data' },
    });
  }
  const title = web?.title || (s?.results ?? []).find((r) => r.owner === 'you')?.title || '';
  if (title && (has('title') || failed('brand.name-in-title'))) {
    out.push({
      fix: 'title', sure: solid,
      saw: `Our page title reads ${quote(title)}, without our name in it.`,
      done: `it starts with ${quote(hotel)}.`,
      small: { act: `put our name in the page title (it reads ${quote(title, 40)})` },
    });
  }
  const pics = siteImages(live?.look, web?.media);
  if (failed('media.site-images', 0.85) && pics.heavy.length) {
    const weigh = (p) => `${fileName(p.url) || 'one with no file name'}${p.bytes ? ` (${(p.bytes / 1048576).toFixed(1)} MB)` : ''}`;
    const n = pics.heavy.length;
    out.push({
      check: 'media.site-images', sure: true,
      saw: `On our site, ${num(n)} ${plural(n, 'photo is', 'photos are')} over 4.5 MB: ${list(pics.heavy.slice(0, 3).map(weigh))}${n > 3 ? `, plus ${num(n - 3)} more` : ''}.`,
      done: `${n === 1 ? 'it is' : 'each one is'} under 4.5 MB.`,
      small: { act: `shrink ${num(n)} ${plural(n, 'photo')} over 4.5 MB` },
    });
  }
  // The scan passes a number written as plain text. For the website provider it is still a job.
  const phone = clean(live?.prices?.ok ? live.prices.hotel?.phone : '', 24);
  if (failed('contact.phone')) {
    out.push({
      check: 'contact.phone', sure: solid,
      saw: 'The check found no phone number on our home page.',
      done: `our number${phone ? `, ${phone},` : ''} is there and starts a call when tapped.`,
      small: { act: 'put our phone number on the home page as a tap-to-call link' },
    });
  } else if (checks.get('contact.phone')?.earned === 1 && web?.contact?.phoneInText && !(web.contact.phones ?? []).length && !web.inScripts?.phone) {
    out.push({
      check: 'contact.phone', sure: solid, minor: true,
      saw: 'The phone number on our home page is plain text.',
      done: 'tapping it on a phone starts a call.',
      small: { act: 'make the phone number tap-to-call' },
    });
  }
  const blank = (tag) => (web?.blankTags ?? []).includes(tag); // the tag is there, with nothing in it
  const minor = (check, saw, done, add) => { if (failed(check)) out.push({ check, sure: solid, minor: true, saw, done, small: { add } }); };
  minor('discovery.meta-desc', blank('description') ? 'The home page’s meta description is empty.' : 'The home page has no meta description.', 'it has one that names us, up to 155 characters long.', 'a meta description');
  minor('discovery.h1', 'The home page has no H1 heading.', 'it has one that names us.', 'one H1 heading');
  minor('discovery.og', blank('og:title') || blank('og:image') ? 'The home page’s Open Graph tags are empty.' : 'The home page has no Open Graph tags.', 'our link shows a photo and a title when it is pasted into a message.', 'Open Graph tags');
  if (checks.get('discovery.crawlable')?.earned === 0.5) out.push({ check: 'discovery.crawlable', sure: true, minor: true, saw: 'The check found no sitemap on our site.', done: 'one loads, and robots.txt points to it.', small: { add: 'a sitemap' } });
  minor('contact.reach', 'The check found no contact link, email address or chat on our home page.', 'a guest can write to us from it.', 'a way to write to us');
  return out.map((f) => ({ to: 'web', ...f }));
}

function rateFindings({ a, flag, has, checks }) {
  const out = [];
  const money = moneyIn(a.currency);
  const own = flag ? flag.site : 'our own site';
  const lost = (a.prices?.parity?.nights ?? []).flatMap((n) => n.channels ?? []).filter((r) => r.status === 'ota-cheaper').sort((p, q) => p.diff - q.diff);
  if (lost.length) {
    const sites = uniq(lost.map((r) => clean(r.channel, 30)));
    const cheaper = `${list(sites)} ${plural(sites.length, 'was', 'were')} cheaper than ${own}`;
    const rows = lost.map((r) => `- ${clean(r.channel, 30)}, ${stay(r)}: ${money(r.rate)}${r.per !== 'stay' && r.nights > 1 ? ' a night' : ''} there and ${money(r.direct)} with us${r.per === 'stay' ? ' for the stay' : ''} (${r.room ? `${quote(r.room, 60)} on both` : 'lowest rate on each site'}, ${r.taxBasis === 'before-tax' ? 'before tax' : 'as shown on Google'}).`);
    out.push({
      fix: 'parity', to: 'revenue', sure: false,
      saw: [`${cheaper}:`, ...rows.slice(0, 4)].join('\n'),
      more: rows.slice(4).join('\n'),
      less: rows.length > 4 ? `- ${cap(num(rows.length - 4))} more ${plural(rows.length - 4, 'is', 'are')} in our report.` : '',
      done: 'the same room, dates and terms cost the same there as with us, within 1%.',
      small: { act: `find out why ${cheaper}` },
    });
  }
  // A lower price on a small site isn't proof of anything, so this only asks where it comes from.
  const leaks = a.prices?.leakage ?? [];
  if (leaks.length) {
    const top = leaks[0];
    const trip = (a.prices.nights ?? []).find((n) => n.night === top.night) ?? { night: top.night, nights: 1 };
    const named = leaks.filter((l) => l.night === top.night).slice(0, 3);
    const alone = leaks.length === 1;
    out.push({
      fix: 'leakage', check: 'leakage', to: 'revenue', sure: false, // never scored, so it has no check of its own
      saw: `Outside the major OTAs, ${num(leaks.length)} ${plural(leaks.length, 'site')} showed a lower rate than ${own}. For ${stay(trip)}: ${list(named.map((l) => `${clean(l.source, 30)} ${money(l.rate)}`))}, against our ${money(top.direct)}${trip.nights > 1 ? ' a night' : ''} (lowest rate on each site, as shown on Google). Which contract feeds ${alone ? 'it' : 'these'}?`,
      more: 'It may be a wholesale, package or member rate we agreed to.',
      done: `we know who supplies ${alone ? 'it' : 'each one'}, and whether that price was meant to be public.`,
      small: { act: `find out which contract feeds ${clean(top.source, 30)}${alone ? '' : ` and ${num(leaks.length - 1)} other ${plural(leaks.length - 1, 'site')}`}` },
    });
  }
  const missing = (a.prices?.nights ?? []).filter((n) => !n.direct);
  const stays = list(missing.map((n) => `${stay(n)} (${n.others} ${plural(n.others, 'site')})`));
  if (missing.length && (has('no-direct') || (checks.get('rates.direct-listed')?.earned ?? 1) < 0.5)) {
    out.push({
      fix: 'no-direct', to: flag ? 'brand' : 'engine', sure: false,
      saw: `Google’s hotel search showed rates for us from other booking sites, but not from ${own}, for ${stays}. ${flag
        ? `Were we open for sale on ${own} then? If so, who looks after the rates the brand sends to Google?`
        : 'We may have had no rooms to sell then, so please start there. If we did:\na) Is our Google Hotels connection (free booking links) live?\nb) When did it last send Google our rates for those dates?\nc) Did it log any errors for them?'}`,
      done: `${flag ? own : 'our official site'} shows a price on our Google listing on dates we have rooms.`,
      small: flag ? { ask: `why was ${own} missing from our prices on Google?` } : { act: 'find out why our own rate is missing on Google' },
    });
  } else if (missing.length) {
    out.push({
      check: 'rates.direct-listed', to: 'revenue', sure: false, aside: true,
      saw: `Google’s hotel search showed rates for us from other booking sites, but not from ${own}, for ${stays}.`,
      done: 'we know whether we were sold out, had a minimum stay, or have a gap to fix.',
      small: { ask: `Google showed other sites selling us for ${list(missing.map(stay))}, but not ${own}. Were we sold out?` },
    });
  }
  if (checks.get('rates.free-cancel')?.earned === 0.4) {
    out.push({
      check: 'rates.free-cancel', to: 'revenue', sure: false, aside: true,
      saw: 'None of the rates Google listed for us was marked free cancellation.',
      done: 'a flexible rate shows on Google, or we’ve chosen not to have one.',
      small: { ask: 'none of our rates on Google was marked free cancellation. Is that on purpose?' },
    });
  }
  return out;
}

const SHOWS = { 'guest room': 'a guest room', bathroom: 'a bathroom', 'outside of the hotel': 'the outside of the hotel', 'shared spaces': 'the shared spaces' };
const SHOTS = {
  'guest room': 'a guest room in daylight with the bed made', bathroom: 'a bathroom from the doorway with the lights on',
  'outside of the hotel': 'the front of the hotel by day', 'shared spaces': 'a space guests share, such as the lobby',
};

function marketingFindings({ a, web, live, flag, failed, has, host, checks }) {
  const out = [];
  const prof = live?.gbp?.ok ? live.gbp : null;
  const listing = live?.prices?.ok ? live.prices.hotel ?? null : null;
  const status = failed('profiles.gbp-live') && clean(checks.get('profiles.gbp-live').observed, 60).match(/^Listed as (.+?)\.?$/)?.[1];
  if (status) {
    out.push({
      check: 'profiles.gbp-live', first: true, sure: true,
      saw: `Google lists us as ${status}.`,
      done: 'our Google profile says we’re open.',
      small: { act: `correct our status on Google, which says ${status}` },
    });
  }
  if (failed('profiles.gbp-exists')) {
    out.push({
      check: 'profiles.gbp-exists', sure: false,
      saw: `A search on Google Maps${prof?.query ? ` for ${quote(prof.query)}` : ''} found no profile for us.`,
      done: 'we show up on Google Maps with our phone, website and photos.',
      small: { act: 'set up our Google Business Profile' },
    });
  }
  if (failed('profiles.gbp-claimed')) {
    out.push({
      check: 'profiles.gbp-claimed', sure: true,
      saw: 'Google shows “Own this business?” on our profile, so nobody has claimed it.',
      done: 'we manage the profile and that link is gone.',
      small: { act: 'claim our Google profile' },
    });
  }
  const noPhone = failed('profiles.gbp-phone');
  const noSite = failed('booking.site-linked');
  if (noPhone || noSite) {
    const elsewhere = noSite && !noPhone ? clean(a.identity?.elsewhere, 60) : '';
    const lacks = [noPhone && 'phone number', noSite && 'website link'].filter(Boolean);
    out.push({
      fix: 'gbp-basics', check: noPhone ? 'profiles.gbp-phone' : 'booking.site-linked', sure: true,
      saw: elsewhere ? `Our Google profile links to ${elsewhere}, not to a website of our own.` : `Our Google profile shows no ${list(lacks, 'or')}.`,
      done: elsewhere ? 'the website button on our Google profile opens our own site.' : `${lacks.length > 1 ? 'both show' : 'it shows'} when you search for us on Google.`,
      small: elsewhere ? { act: 'point our Google profile at our own website' } : { add: `our ${list(lacks)} to our Google profile` },
    });
  }
  // The number on Google against the tap-to-call ones on the hotel's own home page. A toll-free or tracking line is a
  // fair reason to differ, so this never makes a note by itself. The crawl keeps four numbers: with four, one may be
  // missing. It drops letters, so a number spelled as a word comes out too short to compare.
  const phones = flag || web?.inScripts?.phone ? [] : web?.contact?.phones ?? [];
  if (!noPhone && digits(listing?.phone).length > 6 && phones.length && phones.length < 4 && phones.every((p) => digits(p).length > 7 && !sameNumber(p, listing.phone))) {
    out.push({
      check: 'profiles.gbp-phone', sure: false, aside: true,
      saw: `Google shows our phone number as ${clean(listing.phone, 24)}. The home page’s tap-to-call ${plural(phones.length, 'number is', 'numbers are')} different.`,
      done: 'you’ve called the number on Google and it reaches us.',
      small: { act: `call ${clean(listing.phone, 24)}, the number Google shows for us, to check it reaches us` },
    });
  }
  const r = a.recent;
  if (r?.lowUnanswered > 0) {
    const none = r.lowUnanswered === r.low;
    out.push({
      check: 'reputation.responses', sure: true,
      saw: `Our ${r.total} newest Google reviews include ${num(r.low)} with three stars or fewer, and ${none ? (r.low === 1 ? 'it has no reply' : 'none of them has a reply') : `${num(r.lowUnanswered)} of them ${plural(r.lowUnanswered, 'has', 'have')} no reply`}. A reply that works: thank them, name the one thing they raised, say what we’ve changed or will look into, and give a direct contact. Only say what’s true.`,
      done: `${r.lowUnanswered === 1 ? 'it has a reply' : 'each one has a reply'}.`,
      small: { act: `reply to ${num(r.lowUnanswered)} ${plural(r.lowUnanswered, 'review')} with three stars or fewer` },
    });
  }
  // The photo read is software's opinion. It is named as that, and each photo is listed so a person can overrule it.
  const m = a.media;
  const photos = m?.photos ?? [];
  const from = (src) => photos.some((p) => p.src === src);
  const where = from('site') && from('listing') ? 'our Google listing and website' : from('site') ? 'our website' : 'our Google listing';
  if (m?.read >= 5 && m.missing?.length) {
    out.push({
      fix: 'photo-gaps', sure: false,
      saw: `Software that looked at ${m.read} photos on ${where} found none showing ${list(m.missing.map((x) => SHOWS[x] ?? clean(x, 30)), 'or')}. ${plural(m.missing.length, 'Shot', 'Shots')} to get: ${m.missing.map((x) => SHOTS[x] ?? clean(x, 30)).join('; ')}.`,
      done: `the first ten photos on Google include ${m.missing.length === 1 ? 'it' : 'each of them'}.`,
      small: { add: `${m.missing.length === 1 ? 'a photo' : 'photos'} of ${list(m.missing.map((x) => SHOWS[x] ?? clean(x, 30)))} to our Google listing` },
    });
  }
  const weak = photos.filter((p) => p.issues?.length);
  if (m?.judged >= 5 && weak.length) {
    out.push({
      fix: 'photo-quality', sure: false, minor: weak.length < 2,
      saw: `Photos that look weak to software, numbered as in the report: ${list(weak.slice(0, 4).map((p) => `${p.src === 'site' ? [`website photo ${p.n}`, fileName(p.url)].filter(Boolean).join(', ') : `listing photo ${p.n}`} (${p.issues.map((i) => clean(i, 24)).join(', ')})`))}${weak.length > 4 ? `, plus ${num(weak.length - 4)} more` : ''}.`,
      done: 'each one is reshot or swapped, or you’ve looked and think it’s fine.',
      small: { act: `look again at ${num(weak.length)} ${plural(weak.length, 'photo')} software marked as weak` },
    });
  }
  const shape = m?.positioning?.clarity;
  if (!flag && shape && shape !== 'clear' && (has('positioning') || failed('brand.positioning'))) {
    out.push({
      fix: 'positioning', sure: false,
      saw: `Software that read our home page ${shape === 'missing' ? 'couldn’t tell who we suit or why to pick us' : 'found mostly general claims, and few concrete reasons to pick us'}. Try it on someone who doesn’t know us.`,
      done: 'after ten seconds on the page, they can say who we’re for and one reason to stay.',
      small: { act: 'say near the top of the home page who we suit and why' },
    });
  }
  if (!flag && (has('video') || failed('media.video', 0.61))) {
    out.push({
      fix: 'video', sure: false,
      saw: `The check found no video on our home page${web?.media?.galleryRead ? ' or gallery' : ''}.`,
      done: 'a short walk-through of a room, the outside and the shared spaces is on the home page.',
      small: { act: 'film a one-minute walk-through for the home page' },
    });
  }
  if (failed('brand.listing-desc', 0.01)) out.push({ check: 'brand.listing-desc', sure: true, minor: true, saw: 'Our Google hotel listing shows no description.', done: 'a short one is on our Google profile.', small: { add: 'a description to our Google profile' } });
  const count = listing?.photos;
  if (failed('media.gbp-photos', 0.85) && count != null) out.push({ check: 'media.gbp-photos', sure: false, minor: true, saw: `The check saw only ${num(count)} ${plural(count, 'photo')} on our Google listing.`, done: 'it shows at least ten good ones.', small: { add: `more photos to our Google listing (the check saw ${num(count)})` } });
  if (failed('media.site-count') && web?.media) out.push({ check: 'media.site-count', sure: false, minor: true, saw: `The check found only ${num(web.media.count)} ${plural(web.media.count, 'photo')} on our own site.`, done: 'every room type and shared space has photos there.', small: { add: `more photos to our own site (the check found ${num(web.media.count)})` } });
  const ig = live?.social?.ok ? live.social.instagram : null;
  const user = ig ? clean(ig.username, 40).replace(/[^\w.]/g, '') : '';
  if (ig && failed('social.current')) {
    out.push({
      check: 'social.current', sure: true, minor: true,
      saw: `@${user} on Instagram ${day(ig.lastPost) ? `last posted on ${day(ig.lastPost)}` : 'shows no posts'}.`,
      done: 'there is a new post on it.',
      small: { act: `post on Instagram again (${day(ig.lastPost) ? `the last one was ${day(ig.lastPost)}` : `@${user} shows no posts`})` },
    });
  }
  if (host && live?.social?.ok && failed('social.links-home', 0.85)) {
    const fb = live.social.facebook;
    // Only a profile that surely doesn't: one that leads to a page of links isn't on the list.
    const off = [ig && leadsHome(ig.links?.length ? ig.links : [ig.link].filter(Boolean), host) === false && 'Instagram', fb && leadsHome(fb.links, host) === false && 'Facebook'].filter(Boolean);
    const home = flag ? `our page on ${flag.site}` : host;
    if (off.length) {
      out.push({
        check: 'social.links-home', sure: true, minor: true,
        saw: `Our ${list(off)} ${plural(off.length, 'profile doesn’t', 'profiles don’t')} link to ${home}.`,
        done: `${off.length > 1 ? 'both do' : 'it does'}.`,
        small: { act: `link to ${home} from our ${list(off)} ${plural(off.length, 'profile')}` },
      });
    }
  }
  if (failed('media.file-age') && day(web?.media?.medianDate)) {
    const month = day(web.media.medianDate, { month: 'long', year: 'numeric' });
    out.push({
      check: 'media.file-age', sure: false, aside: true,
      saw: `Half of the dated photo files on our site are from ${month} or earlier.`,
      done: 'you’ve checked that the photos still show the hotel as it is.',
      small: { act: `check that our website photos still show the hotel as it is (half of the dated files are from ${month} or earlier)` },
    });
  }
  return out.map((f) => ({ to: 'marketing', ...f }));
}

function managerFindings({ a, live, prio }) {
  const out = [];
  const [, done, all] = String(prio('responses')?.evidence ?? '').match(/^(\d+) of the (\d+)/) ?? [];
  if (all) {
    const n = Number(done);
    out.push({
      fix: 'responses', sure: true,
      saw: `Of our ${all} newest reviews, ${n ? num(n) : 'none'} ${n < 2 ? 'has' : 'have'} a reply.`,
      more: a.recent?.lowUnanswered > 0 ? 'The unanswered ones with three stars or fewer are in the note to marketing.' : '',
      done: 'one named person answers new reviews within a few days, complaints first.',
      small: { act: 'decide who answers guest reviews' },
    });
  }
  // What guests say reaches us through software, so a theme can't carry an address into the note.
  const theme = prio('theme') && [...(a.themes?.negative ?? [])].sort((x, y) => y.mentions - x.mentions)[0];
  const words = clean(String(theme?.theme ?? '').replace(/\S*[a-z0-9-]\.[a-z]{2,}\S*/gi, ' '), 50);
  if (words && a.themes.reviews) {
    out.push({
      fix: 'theme', sure: false,
      saw: `Software that read ${a.themes.reviews} recent reviews counted ${quote(words, 50)} ${num(theme.mentions)} ${plural(theme.mentions, 'time')}.`,
      done: 'it’s fixed, or our room descriptions say it plainly before a guest books.',
      small: { act: `decide what to do about ${quote(words, 50)}` },
    });
  }
  const page = hostOf(String(prio('brand-squatter')?.title ?? '').match(/^Check the (\S+) page/)?.[1]);
  const hit = page && (live?.search?.results ?? []).find((r) => hostOf(r.domain) === page);
  if (hit) {
    out.push({
      fix: 'brand-squatter', sure: false,
      saw: `Result ${Number(hit.position)} on Google for ${quote(live.search.query)} is ${page}, which isn’t our site or a booking site.`,
      done: 'we know who runs it, and its rates and details are right or the page is gone.',
      small: { act: `check ${page}, which ranks for our name` },
    });
  }
  return out.map((f) => ({ to: 'gm', ...f }));
}

// ---------- the note ----------

/** The booking engine by name. When all we have is a web address, or the page links to two engines, just what it is. */
function engineProvider({ a: { identity }, web }) {
  const name = clean(identity?.bookingEngine, 40);
  if (!name || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name) || web?.booking?.engines?.length > 1) return 'Your booking-engine provider';
  return identity.softBrand?.parent === name ? `Your ${name} contact` : `${name}, your booking-engine provider`;
}

/** Each note's frame for n numbered items: who it is for, what it is about, its first sentence and its one ask. */
function frame(id, n, x) {
  const { hotel, host, flag, seen } = x;
  const some = (one, many = `${one}s`) => `${num(n)} ${plural(n, one, many)}`;
  switch (id) {
    case 'web': return {
      to: OWNERS.web, about: some('website fix', 'website fixes'),
      open: `I’m writing from ${hotel} about our website${host ? `, ${host}` : ''}: a check${on(seen.site)} turned up ${n === 1 ? 'something' : 'some things'} I’d like your help with.`,
      ask: 'When can this be done? Please reply with a date.',
    };
    case 'engine': return {
      to: engineProvider(x), about: 'our own rate is missing on Google',
      open: `I’m writing from ${hotel}: when I checked our prices on Google${on(seen.rates)}, our own rate wasn’t among them.`,
      ask: 'When can you look into this? Please reply with a date.',
    };
    case 'revenue': return {
      to: OWNERS.revenue, about: n === 1 ? 'a rate question' : some('rate question'),
      open: `I ran a check on how ${hotel} is priced on Google${dated(seen.rates)}, and I’d like your eye on ${plural(n, 'this', 'these')}.`,
      ask: 'When can you get to this? Please reply with a date.',
    };
    case 'marketing': return {
      to: OWNERS.marketing, about: some('marketing fix', 'marketing fixes'),
      open: `I ran a check on how ${hotel} looks online${dated(seen.site)}, and ${plural(n, 'this one is', 'these are')} for you.`,
      ask: 'When can this be done? Please reply with a date.',
    };
    case 'brand': return {
      to: `Your ${flag.parent} contact`, about: `${n === 1 ? 'a question' : some('question')} about our page on ${flag.site}`,
      open: `I’m writing from ${hotel} with ${n === 1 ? 'a question' : some('question')} about how we show up on Google and ${flag.site}, after a check${on(seen.rates)}.`,
      ask: `Is this something ${flag.parent} can change, and by when?`,
    };
    default: return {
      to: OWNERS.gm, about: `${some('thing')} to decide`,
      open: `A check on how ${hotel} looks online${dated(seen.site)} left ${plural(n, 'this', 'these')} for the general manager to decide.`,
      ask: 'When can this be settled?',
    };
  }
}

/** A finding with its extra detail, or with what stands in for it. A line of a list keeps its own line. */
function full(f, detail = true) {
  const extra = detail ? f.more : f.less;
  return extra ? `${f.saw}${extra.startsWith('- ') ? '\n' : ' '}${extra}` : f.saw;
}

/** The closing line: the smaller things, as many as `shown`, and how many more there are. */
function closing(also, shown, link) {
  const xs = also.slice(0, shown).map((f) => f.small);
  const adds = xs.filter((s) => s.add).map((s) => s.add);
  const jobs = [adds.length ? `add ${list(adds)}` : '', ...xs.map((s) => s.act)].filter(Boolean).join('; ');
  const said = [jobs && `${jobs}.`, ...xs.map((s) => s.ask)].filter(Boolean).map((s, i) => (i ? cap(s) : s)).join(' ');
  const left = also.length - shown;
  const more = left > 0 ? `${cap(num(left))} ${said ? 'more' : `smaller ${plural(left, 'thing')}`} ${plural(left, 'is', 'are')} ${link ? 'on the page below' : 'in our report'}.` : '';
  return [said && `While you’re in there: ${said}`, more].filter(Boolean).join(' ');
}

function draft({ head, items, also, shown, detail, extra, link, code }) {
  const lines = ['Hi,', '', head.open, ''];
  let n = 0;
  for (const [heading, sure] of [['Confirmed', true], ['Please check', false]]) {
    const here = items.filter((f) => f.sure === sure);
    if (!here.length) continue;
    lines.push(heading);
    for (const f of here) lines.push(`${(n += 1)}. ${full(f, detail)}`, `Done when: ${f.done}`);
    lines.push('');
  }
  if (also.length) lines.push(closing(also, shown, link), '');
  if (extra) lines.push(extra, '');
  lines.push(link ? `Your list, with the evidence${code ? ' and starting code' : ''}, from a hotelgrader scan:\n${link}` : `This comes from a hotelgrader scan of public pages.${code ? ' I have starting code for you and can send it.' : ''}`, '', head.ask);
  return lines.join('\n');
}

/** Short enough to read, and to fit a mailto: link once encoded (a line break in one takes two characters). */
const fits = (subject, body) => body.length < MAX_BODY && encodeURIComponent(subject + body.replace(/\n/g, '\r\n')).length < MAX_ENCODED;

/**
 * The fullest version of a note that fits. Details go first, then the smaller things, then the least important
 * numbered items, which the closing line picks up. The link goes last: the note still stands without it.
 */
function write(id, items, rest, x, { extra, link, code }) {
  let note;
  for (const url of uniq([link, ''])) {
    for (let k = items.length; k > 0; k -= 1) {
      const head = frame(id, k, x);
      const subject = `${x.hotel}: ${head.about}`;
      const also = [...items.slice(k), ...rest];
      for (const [shown, detail] of [[also.length, true], ...also.map((_, i) => [also.length - i, false]), [0, false]]) {
        const body = draft({ head, items: items.slice(0, k), also, shown, detail, extra, link: url, code });
        note = { to: head.to, title: `${cap(head.about)}${also.length ? ` and ${num(also.length)} smaller ${plural(also.length, 'thing')}` : ''}`, subject, body };
        if (fits(subject, body)) return note;
      }
    }
  }
  return note;
}

/** Said once at the end of a note about rates, so nobody chases it: whose prices these are, and Expedia's member price. */
function rateNotes(a, id) {
  const money = moneyIn(a.currency);
  const other = (a.identity?.flags ?? []).map((f) => String(f).match(/^Prices were read from a Google listing named “(.+?)”/)?.[1]).find(Boolean);
  const [r] = (a.prices?.parity?.nights ?? []).flatMap((n) => n.channels ?? []).filter((x) => x.status === 'not-comparable' && x.why === 'member');
  return [
    other && `The prices came from a Google listing named ${quote(other, 60)}. If that isn’t us, ignore them.`,
    id === 'revenue' && r && `${clean(r.channel, 30)} showed ${money(r.rate)} against our ${money(r.direct)} for ${stay(r)}. At 10% lower, that is most likely its One Key member price, so I haven’t counted it.`,
  ].filter(Boolean).join(' ');
}

/**
 * One note per person who has something to do, most pressing first, the GM's own list last. Empty when nothing
 * needs doing.
 */
export function fixKit(a, ctx) {
  const { audit = null, crawl = null, live = null, reportUrl = '' } = ctx ?? {};
  if (!a) return [];
  const web = crawl?.ok ? crawl : null;
  const flag = a.identity?.flag ?? null;
  const checks = new Map((a.functions ?? []).flatMap((f) => (f.checks ?? []).map((c) => [`${f.key}.${c.id}`, c])));
  const top = a.priorities ?? [];
  const prio = (id) => top.find((p) => p.id === id) ?? null;
  const x = {
    a, audit, web, live, flag, checks, prio,
    has: (id) => !!prio(id),
    /** Read, and below `under`. A check that couldn't be read, or that the brand runs, is never a fault. */
    failed: (key, under = 0.5) => { const c = checks.get(key); return c?.earned != null && c.earned < under; },
    hotel: clean(noLinks(a.identity?.name || audit?.hotelName), 60) || 'our hotel',
    host: hostOf(a.identity?.website) || hostOf(web?.host),
    seen: { site: web?.fetchedAt ?? a.scannedAt, rates: live?.prices?.fetchedAt ?? a.scannedAt },
  };
  const owner = (key) => (key === 'brand' && !flag ? 'gm' : key);

  const found = [...websiteFindings(x), ...rateFindings(x), ...marketingFindings(x), ...managerFindings(x)].map((f, i) => {
    const p = f.fix ? prio(f.fix) : null;
    return {
      ...f,
      check: f.check ?? FIXES[f.fix].check,
      // The recommendation's own id when the report shows it as one, so the page can match them; the check otherwise.
      id: p ? p.id : f.check ?? FIXES[f.fix].check,
      to: owner(p?.ownerKey ?? f.to),
      sure: p ? p.confidence === 'Confirmed' : f.sure,
      at: f.first ? -1 : p ? top.indexOf(p) : 100 + i,
    };
  });
  // Every recommendation reaches somebody. One this file has no words for yet is quoted from the report.
  for (const p of top) {
    if (found.some((f) => f.id === p.id)) continue;
    found.push({
      id: p.id, check: p.check ?? '', to: owner(p.ownerKey ?? 'gm'), at: top.indexOf(p), sure: p.confidence === 'Confirmed',
      saw: `The report says: ${quote(p.evidence || p.title, 240)}`, done: 'a new scan no longer lists it.', small: { act: `see ${quote(p.title, 80)} in the report` },
    });
  }

  const kits = [];
  for (const id of ['web', 'engine', 'revenue', 'marketing', 'brand', 'gm']) {
    const mine = found.filter((f) => f.to === id).sort((p, q) => p.at - q.at);
    const own = mine.filter((f) => !f.aside);
    if (!own.length) continue;
    const big = own.filter((f) => !f.minor);
    const items = (big.length ? big : own).slice(0, MAX_ITEMS);
    const all = [...items, ...mine.filter((f) => !items.includes(f))];
    const code = id === 'web' ? starterCode(x, new Set(mine.map((f) => f.check))) : [];
    const extra = mine.some((f) => /^(rates\.|leakage$)/.test(f.check)) ? rateNotes(a, id) : '';
    const { to, title, subject, body } = write(id, items, all.slice(items.length), x, { extra, link: linkFor(reportUrl, id), code: code.length > 0 });
    kits.push({
      id, to, title, subject, body,
      covers: all.map(({ small }) => cap(small.add ? `add ${small.add}` : small.act ?? small.ask)),
      items: all.map((f) => ({ id: f.id, sure: f.sure, saw: full(f), done: cap(f.done) })),
      ...(code.length ? { code } : {}),
      at: id === 'gm' ? Infinity : mine[0].at,
    });
  }
  return kits.sort((p, q) => p.at - q.at).map(({ at: _, ...kit }) => kit);
}

// ---------- starting code for the website provider ----------

const FILL = 'FILL IN';
/** JSON that can't close the script tag it sits in, whatever text the scan put in it. */
const jsonLd = (block) => `<script type="application/ld+json">\n${JSON.stringify(block, null, 2).replace(/</g, '\\u003c')}\n</script>`;
const html = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function starterCode(x, checks) {
  const out = [];
  if (checks.has('discovery.schema-hotel')) {
    // Said in the code as well, because the code is what gets copied: two hotel blocks on one page would be a new fault.
    const swap = x.web?.schema?.broken ? 'This replaces the hotel block already on the page. Take that one out.' : '';
    out.push({
      title: 'Hotel structured data',
      note: `${swap || 'For the <head> of the home page.'} Filled in from the hotel’s Google listing and website. Check every line, and replace each FILL IN or delete it.`,
      text: `${swap ? `<!-- ${swap} -->\n` : ''}${jsonLd(hotelBlock(x))}`,
    });
  }
  // These suggestions are in English, so a page in another language gets the finding without them.
  const english = x.web?.english !== false;
  const wantsTitle = english && checks.has('brand.name-in-title');
  const wantsText = english && checks.has('discovery.meta-desc');
  if (wantsTitle || wantsText) {
    const t = headText(x);
    out.push({
      title: wantsTitle && wantsText ? 'Page title and meta description' : wantsTitle ? 'Page title' : 'Meta description',
      note: 'A suggestion, built from the hotel’s Google listing. Change the wording freely.',
      text: [wantsTitle && `<title>${html(t.title)}</title>`, wantsText && `<meta name="description" content="${html(t.description)}">`].filter(Boolean).join('\n'),
    });
  }
  return out;
}

const listingOf = (live) => (live?.prices?.ok ? live.prices.hotel ?? null : null);
/** The name on the Google listing when it carries the hotel's own name in full, which is usually the longer one. */
function fullName({ live, hotel }) {
  const name = clean(listingOf(live)?.name, 80);
  return name && norm(name).includes(norm(hotel).replace(/^the /, '')) ? name : hotel;
}
/** "3:00 PM" as "15:00", or '' when it isn't a time. */
function time24(s) {
  const m = clean(s, 20).match(/^(\d{1,2})(?::(\d\d))?\s*([AP])\.?M\.?$/i);
  return !m || m[1] < 1 || m[1] > 12 ? '' : `${String((m[1] % 12) + (/p/i.test(m[3]) ? 12 : 0)).padStart(2, '0')}:${m[2] ?? '00'}`;
}
/** A US address in its parts. Any other shape is kept whole rather than guessed at. */
function postal(raw) {
  const s = clean(raw, 200);
  const m = s.match(/^(.+), ([^,]+), ([A-Z]{2}) (\d{5}(?:-\d{4})?)(?:, (?:USA?|United States))?$/);
  return m ? { '@type': 'PostalAddress', streetAddress: m[1], addressLocality: m[2], addressRegion: m[3], postalCode: m[4], addressCountry: 'US' } : s;
}

// Ways to pay, languages spoken and furniture: true, but not what a guest filters by.
const NOT_AMENITY = /^(credit|debit)\b.*cards?$|^cash$|^checks?$|nfc|contactless|^(english|spanish|french|german|italian|japanese|korean|chinese|mandarin|cantonese|portuguese|russian|arabic|hindi|dutch|tagalog|filipino|vietnamese|thai|hawaiian)$|^(table service|front desk|wake.?up calls|housekeeping|baggage storage|private bathroom|shower|bathtub|toiletries|elevator)$/i;
/** What the listing says the hotel offers: { name, paid }. Google marks an extra charge with "($)". */
const amenities = (live) => uniq((listingOf(live)?.amenities ?? []).map((s) => clean(s, 60)).filter(Boolean)).map((s) => ({ name: s.replace(/\s*\(\$+\)$/, ''), paid: /\(\$+\)$/.test(s) }));

/**
 * A schema.org Hotel block with every fact the scan read and FILL IN for the rest. No ratings: a review score isn't the
 * hotel's to claim, and Google's star class isn't the official rating that starRating is for.
 */
function hotelBlock(x) {
  const { a, audit, web, live } = x;
  const h = listingOf(live);
  const where = postal(h?.address);
  const inUs = typeof where === 'object';
  const country = localeOf(audit?.state), abroad = country.code !== 'US';
  // The block goes on the hotel's own site, so the site's number wins when Google shows a different one.
  const phones = web?.contact?.phones ?? [];
  const phone = clean(h?.phone && (!phones.length || phones.some((p) => sameNumber(p, h.phone))) ? h.phone : phones[0] ?? '', 24);
  const us = phone.replace(/\D/g, '').match(/^1?([2-9]\d\d)([2-9]\d\d)(\d{4})$/);
  const offers = amenities(live).filter((m) => !NOT_AMENITY.test(m.name)).slice(0, 20);
  const social = uniq(Object.values(web?.social ?? {}).map((s) => webUrl(s?.url)).filter(Boolean)).slice(0, 6);
  const maps = webUrl(a.identity?.mapsUrl);
  return {
    '@context': 'https://schema.org',
    '@type': 'Hotel',
    name: fullName(x),
    url: webUrl(web?.finalUrl || h?.link).replace(/[?#].*$/, '') || (x.host ? `https://${x.host}/` : FILL),
    description: clean(web?.description, 300) || `${FILL}: one or two sentences about the hotel`,
    image: webUrl(web?.og?.image) || `${FILL}: the address of a photo on the site`,
    telephone: inUs ? (us ? `+1-${us[1]}-${us[2]}-${us[3]}` : FILL) : phone || FILL,
    address: where || { '@type': 'PostalAddress', streetAddress: FILL, addressLocality: clean(audit?.city, 60) || FILL, addressRegion: clean(abroad ? regionOf(audit.state) : audit?.state, 40) || FILL, postalCode: FILL, addressCountry: abroad ? country.code : FILL },
    ...(Number.isFinite(h?.lat) && Number.isFinite(h?.lng) ? { geo: { '@type': 'GeoCoordinates', latitude: h.lat, longitude: h.lng } } : {}),
    ...(maps ? { hasMap: maps } : {}),
    checkinTime: time24(h?.checkIn) || `${FILL}, e.g. 15:00`,
    checkoutTime: time24(h?.checkOut) || `${FILL}, e.g. 11:00`,
    priceRange: `${FILL}, e.g. $$$`,
    amenityFeature: offers.length ? offers.map((m) => ({ '@type': 'LocationFeatureSpecification', name: m.paid ? `${m.name} (extra charge)` : m.name, value: true })) : [{ '@type': 'LocationFeatureSpecification', name: `${FILL}, one per amenity`, value: true }],
    ...(social.length ? { sameAs: social } : {}),
  };
}

// Listing amenities worth a place in a search description, best first, each in fixed words.
const PITCH = [
  [/^beach ?front|^beach access/i, 'beach access'], [/^outdoor pool$/i, 'an outdoor pool'], [/^indoor pool$/i, 'an indoor pool'], [/^pools?$/i, 'a pool'],
  [/^spa$/i, 'a spa'], [/^free breakfast/i, 'free breakfast'], [/^free parking/i, 'free parking'], [/^restaurants?$/i, 'a restaurant'], [/^bar$/i, 'a bar'],
  [/^pet.?friendly|^pets allowed/i, 'pet-friendly rooms'], [/^airport shuttle/i, 'an airport shuttle'], [/^(fitness|gym)/i, 'a fitness center'], [/^free wi-?fi/i, 'free Wi-Fi'],
];

/** A page title of up to 60 characters and a description of up to 155, from the listing's facts and the hotel's own name. */
function headText(x) {
  const names = uniq([fullName(x), x.hotel]);
  const city = clean(x.audit?.city, 40);
  const place = [city, clean(x.audit?.state, 24)].filter(Boolean).join(', ');
  const saysHotel = (n) => /\b(hotel|inn|resort|lodge|motel|suites?|hostel|guest ?house|villas?|b&b)\b/i.test(n);
  const titles = names.flatMap((n) => [
    ...(city && !norm(n).includes(norm(city)) ? [saysHotel(n) ? `${n} | ${place}` : `${n} | Hotel in ${place}`, `${n} | ${city}`] : []),
    `${n} | Official site`, n,
  ]);
  const stated = amenities(x.live);
  const offers = PITCH.filter(([re]) => stated.some((m) => !m.paid && re.test(m.name))).map(([, words]) => words)
    .filter((w, _, all) => !(w === 'a pool' && all.some((o) => / (outdoor|indoor) pool$/.test(o)))).slice(0, 3);
  const bk = x.web?.booking;
  const end = bk?.main || bk?.scripted ? ' See rooms and rates, and book direct.' : ' See rooms, photos and how to reach us.';
  const lines = names.flatMap((n) => [end, ''].flatMap((tail) => [3, 2, 1, 0].map((k) => {
    const some = list(offers.slice(0, k));
    const at = place ? ` in ${place}` : '';
    return saysHotel(n) ? `${n}${at}${some ? `${at ? ',' : ''} with ${some}` : ''}.${tail}` : `${n} is a hotel${at}${some ? ` with ${some}` : ''}.${tail}`;
  })));
  return { title: titles.find((t) => t.length <= 60) ?? clean(x.hotel, 60), description: lines.find((t) => t.length <= 155) ?? clean(lines[lines.length - 1], 155) };
}
