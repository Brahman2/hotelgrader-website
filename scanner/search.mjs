// Brand search collector. One Google search for the hotel's name and town:
// where the hotel's own site ranks, who else ranks for the name, whether a
// knowledge panel shows, and who is advertising on the name.

import { beside, placeNamed, search } from './serpapi.mjs';
import { googleFor, localeOf, regionOf, searchPlaces } from '../shared/locale.mjs';

const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
/** Registrable-ish domain: the last two labels, or three for co.uk-style endings. */
const root = (h) => { const p = h.split('.'); return p.length <= 2 ? h : (/^(co|com|org|net|gov|ac)$/.test(p[p.length - 2]) ? p.slice(-3) : p.slice(-2)).join('.'); };

const OTA = ['booking.com', 'expedia.com', 'hotels.com', 'agoda.com', 'priceline.com', 'kayak.com', 'trivago.com', 'orbitz.com', 'travelocity.com', 'hotwire.com', 'trip.com', 'guestreservations.com', 'reservations.com', 'hoteltonight.com', 'vrbo.com', 'airbnb.com', 'hotelscombined.com', 'momondo.com', 'skyscanner.com', 'snaptravel.com', 'super.com', 'getaroom.com', 'costcotravel.com', 'cheaptickets.com', 'ebookers.com', 'wotif.com', 'webjet.com.au', 'luxuryescapes.com', 'lastminute.com', 'hostelworld.com', 'bluepillow.com', 'hotelplanner.com', 'laterooms.com', 'vio.com', 'hrs.com', 'ihg.com', 'marriott.com', 'hilton.com', 'hyatt.com'];
const REVIEW = ['tripadvisor.com', 'yelp.com', 'google.com', 'oyster.com', 'usnews.com', 'fodors.com', 'frommers.com', 'lonelyplanet.com', 'cntraveler.com', 'travelandleisure.com'];
const SOCIAL = ['facebook.com', 'instagram.com', 'tiktok.com', 'youtube.com', 'x.com', 'twitter.com', 'linkedin.com', 'pinterest.com'];
const REFERENCE = ['wikipedia.org', 'wikitravel.org', 'mapquest.com', 'yellowpages.com', 'yellowpages.ca', 'yellowpages.com.au', 'yell.com', 'goldenpages.ie', 'visitbritain.com', 'visitscotland.com', 'visitwales.com', 'australia.com', 'newzealand.com', 'ireland.com'];
// The same companies in other countries: expedia.co.uk, tripadvisor.ca. Only names no hotel would have.
const ABROAD = /^(expedia|wotif|laterooms|agoda|trivago|kayak|momondo|skyscanner|hotelscombined|lastminute|airbnb|tripadvisor|yelp|google|pinterest)\.[a-z.]{2,6}$/;
const home = (d) => (ABROAD.test(d) ? `${d.split('.')[0]}.com` : d);

/** A Google search as someone in the hotel's own town would run it. Google's list of places lacks some small towns: those are searched from the country. */
export async function placedSearch(q, { city, state }, hints) {
  const c = localeOf(state);
  // Abroad, Google's name for a town has a part an address leaves out ("Bath, England, United Kingdom"), so it's looked up.
  const named = c.code === 'US' ? '' : await placeNamed(city, c, c.regions[regionOf(state)]);
  const places = [named, ...searchPlaces({ city, state })].filter((x, i, all) => x && all.indexOf(x) === i);
  let r, location;
  for (location of places) {
    r = await search({ engine: 'google', q, ...googleFor(state), google_domain: c.domain, location, num: '10' }, { hints });
    if (r.ok || !/unsupported.*location/i.test(r.error)) break;
    // Bright Data couldn't open it, and SerpApi doesn't know the place: only SerpApi is asked about the next one.
    if (r.instead) hints = { ...hints, sure: true };
  }
  return { ...r, location };
}

/** Google wraps some result links in its own redirect. The address it displays under the title is the real site. */
function realHost(x) {
  const h = host(x.link ?? '');
  if (h && !/(^|\.)google\.[a-z.]+$/.test(h)) return h;
  const shown = String(x.displayed_link ?? '').split(/[\s›>]/)[0];
  const d = host(/^https?:/.test(shown) ? shown : `https://${shown}`);
  // Social results show a follower count where the address would be ("228.3K+ followers").
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(d) ? d : '';
}

/** With two providers at work, which one a reading came from: they have their own prices. */
export const answeredBy = (r) => (beside() ? { by: r.by, ...(r.instead ? { instead: r.instead } : {}) } : {});

/** Who a result belongs to, from the hotel's point of view. */
export function ownerOf(link, siteHost) {
  const d = root(/^https?:/.test(link) ? host(link) : String(link || '').toLowerCase());
  if (!d) return 'other';
  const mine = root(String(siteHost || '').replace(/^www\./, '').toLowerCase());
  if (mine && d === mine) return 'you';
  if (OTA.includes(home(d))) return 'ota';
  if (REVIEW.includes(home(d))) return 'review';
  if (SOCIAL.includes(home(d))) return 'social';
  if (REFERENCE.includes(d)) return 'reference';
  return 'other';
}

/** The hotel's address may redirect to another domain: results and ads there are its own too. */
export function alsoMine(s, url) {
  const h = host(url);
  if (!s?.ok || !h || (s.siteHost && root(h) === root(s.siteHost))) return s;
  const mark = (x) => (ownerOf(x.domain, h) === 'you' ? { ...x, owner: 'you' } : x);
  const results = s.results.map(mark), ads = (s.ads ?? []).map(mark), mine = results.find((x) => x.owner === 'you');
  return { ...s, siteHost: s.siteHost || h, results, ads, found: mine ? true : s.found, brandRank: mine?.position ?? null, ownAd: ads.some((x) => x.owner === 'you') };
}

/** One search. `site` is the hotel's own website (host or URL), used to recognise its results. */
export async function brandSearch({ hotel, city, state, site }) {
  const siteHost = host(/^https?:/.test(site || '') ? site : `https://${site || ''}`);
  const query = [hotel, city].filter(Boolean).join(' ');
  let r = await placedSearch(query, { city, state }, { later: true });
  // Bright Data is sometimes served a poorer page, without the hotel's own site. So it's asked once more, and then SerpApi
  // settles whether it's really missing.
  const poor = () => r.ok && r.by === 'brightdata' && siteHost && !(r.data.organic_results ?? []).some((x) => ownerOf(realHost(x), siteHost) === 'you');
  if (poor()) { const again = await placedSearch(query, { city, state }); if (again.ok) r = again; }
  if (poor()) {
    const sure = await placedSearch(query, { city, state }, { sure: true });
    if (sure.ok) r = sure;
  }
  if (!r.ok) return { ok: false, error: r.error, query, searches: 0 };
  const d = r.data;
  const row = (x, i) => ({
    position: x.position ?? i + 1,
    title: String(x.title ?? '').slice(0, 160),
    link: x.link ?? '',
    domain: realHost(x),
    owner: ownerOf(realHost(x), siteHost),
    snippet: String(x.snippet ?? x.description ?? '').slice(0, 240),
  });
  const results = (d.organic_results ?? []).slice(0, 10).map(row);
  const mine = results.find((x) => x.owner === 'you');
  // Fewer than five results we could attribute to a site means the page was mostly modules; don't call the hotel absent on that.
  // Nor on another provider's page than SerpApi's: SearchApi's and Bright Data's can lack a hotel's own site that Google does show.
  const readable = r.by === 'serpapi' && results.filter((x) => x.domain).length >= 5;
  const kg = d.knowledge_graph ?? null;
  const ads = (d.ads ?? []).map(row);
  return {
    ok: true, error: '', searches: 1,
    query, ...answeredBy(r), checkedAt: new Date().toISOString(), siteHost,
    results,
    found: mine ? true : readable ? false : null,
    location: r.location,
    brandRank: mine ? mine.position : null,
    // Only SerpApi's page is known to show a panel whenever there is one.
    hasKnowledgePanel: kg?.title ? true : r.by === 'serpapi' ? false : null,
    panel: kg ? {
      title: kg.title ?? '', type: kg.type ?? '', rating: kg.rating ?? null, reviews: kg.review_count ?? kg.reviews ?? null,
      phone: kg.phone ?? '', address: kg.address ?? '', website: kg.website ?? '',
    } : null,
    ads,
    adsByOthers: ads.filter((a) => a.owner !== 'you').length,
    ownAd: ads.some((a) => a.owner === 'you'),
    questions: (d.related_questions ?? []).map((q) => String(q.question ?? '')).filter(Boolean).slice(0, 6),
    localPack: (d.local_results?.places ?? []).map((p) => ({ title: p.title ?? '', rating: p.rating ?? null, reviews: p.reviews ?? null })).slice(0, 5),
  };
}
