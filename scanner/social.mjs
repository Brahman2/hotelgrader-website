// Social profile collector. Reads the hotel's Instagram and Facebook profiles through SerpAPI:
// followers, the newest posts and their dates, and where each profile links. One search
// per profile. It also reads the Instagram following of one hotel in the comp set. Only for profiles we're sure are the hotel's (linked from its own site, or found in a
// search for its name).

import { search } from './serpapi.mjs';
import { socialLinks } from './site.mjs';
import { brandOf } from '../shared/brands.mjs';
import { ownSite } from '../shared/match.mjs';

const count = (v) => {
  if (typeof v === 'number') return v;
  const m = String(v ?? '').replace(/,/g, '').match(/^([\d.]+)\s*([KMB])?/i);
  if (!m) return null;
  return Math.round(parseFloat(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[String(m[2] ?? '').toUpperCase()] ?? 1));
};
// Instagram puts the date in each post's caption for screen readers: "Photo by X on September 05, 2026."
const postDate = (p) => {
  const m = String(p?.accessibility_caption ?? '').match(/\bon ([A-Z][a-z]+ \d{1,2}, \d{4})/);
  const t = m ? Date.parse(`${m[1]} 12:00 UTC`) : NaN;
  return Number.isNaN(t) ? (typeof p?.taken_at === 'number' ? new Date(p.taken_at * 1000).toISOString().slice(0, 10) : null) : new Date(t).toISOString().slice(0, 10);
};

export async function instagramProfile(handle) {
  const id = String(handle ?? '').replace(/^@/, '').trim();
  if (!/^[A-Za-z0-9._]{1,30}$/.test(id) || /^(p|reel|reels|explore|stories|about|accounts|tv)$/i.test(id)) return { ok: false, error: 'bad-handle', searches: 0 };
  const r = await search({ engine: 'instagram_profile', profile_id: id });
  if (!r.ok) return { ok: false, error: r.error, searches: 0 };
  const p = r.data.profile_results ?? {};
  const posts = (p.posts ?? []).map((x) => ({ date: postDate(x), video: !!x.is_video })).filter((x) => x.date);
  const dates = posts.map((x) => x.date).sort().reverse();
  return {
    ok: !!p.username, searches: 1, checkedAt: new Date().toISOString(),
    username: p.username ?? id, name: String(p.full_name ?? '').slice(0, 80), followers: count(p.followers), verified: !!p.is_verified, private: !!p.is_private,
    link: p.external_url ?? (p.bio_links ?? [])[0]?.url ?? '',
    // A bio can carry several links, and any one of them may be the hotel's site.
    links: [...new Set([p.external_url, ...(p.bio_links ?? []).map((b) => b?.url)].filter(Boolean))].slice(0, 8),
    // Posts that came back, and the ones among them whose date we could read.
    lastPost: dates[0] ?? null, postsSeen: Array.isArray(p.posts) ? p.posts.length : null, postsRead: posts.length,
    posts90: dates.filter((d) => Date.now() - Date.parse(d) < 90 * 864e5).length,
    videos: posts.filter((x) => x.video).length,
  };
}

export async function facebookProfile(handle) {
  const id = String(handle ?? '').trim();
  if (!id || /^(profile\.php|pages|groups|events|people|about|p|login|share|sharer|watch|hashtag|photo|photos|help|policies|privacy)$/i.test(id)) return { ok: false, error: 'bad-handle', searches: 0 };
  const r = await search({ engine: 'facebook_profile', profile_id: id });
  if (!r.ok) return { ok: false, error: r.error, searches: 0 };
  const p = r.data.profile_results ?? {};
  return {
    ok: !!p.name, searches: 1, checkedAt: new Date().toISOString(),
    name: String(p.name ?? '').slice(0, 80), url: p.url ?? '', followers: count(p.followers), likes: count(p.likes), verified: !!p.verified,
    category: String(p.category ?? '').slice(0, 60), links: (p.links ?? []).map((l) => l.link).filter(Boolean).slice(0, 6),
  };
}

/**
 * How many people follow one hotel of the comp set on Instagram. Its account is the one its own website links to, so
 * there's no guessing by name: one free read of its home page, then one search. A hotel whose page is on its brand's
 * website is left out, because that page links to the brand's account.
 * `why` says what stopped us: 'brand-site', 'no-link', 'no-count'. Those are answers, and hold for the week. A website
 * that didn't answer isn't one, so it's asked again next time, which costs nothing.
 */
export async function peerFollowing({ name, token, link }) {
  const base = { name, token, checkedAt: new Date().toISOString() };
  const none = (why, searches = 0) => ({ ...base, ok: true, username: '', profileName: '', followers: null, why, searches });
  const site = ownSite(link);
  const later = (error) => ({ ...base, ok: false, error, searches: 0 });
  if (!site) return later('no-site');
  if (brandOf(site)) return none('brand-site');
  const found = await socialLinks(site);
  if (!found.ok) return later('no-answer');
  if (!found.social.instagram?.handle) return none('no-link');
  const ig = await instagramProfile(found.social.instagram.handle);
  if (!ig.ok) return ig.searches || ig.error === 'bad-handle' ? none('no-count', ig.searches) : later(ig.error);
  return ig.followers == null ? none('no-count', 1) : { ...base, ok: true, username: ig.username, profileName: ig.name, followers: ig.followers, why: '', searches: 1 };
}

/** Each profile whose handle is known. */
export async function socialProfiles({ instagram = '', facebook = '' }) {
  const [ig, fb] = await Promise.all([
    instagram ? instagramProfile(instagram).catch(() => null) : null,
    facebook ? facebookProfile(facebook).catch(() => null) : null,
  ]);
  return {
    ok: !!(ig?.ok || fb?.ok), checkedAt: new Date().toISOString(),
    // One of the two is still being read (Bright Data): keep what's here, and ask again.
    ...([ig, fb].some((x) => x?.error === 'working') ? { done: false } : {}),
    instagram: ig?.ok ? ig : null, facebook: fb?.ok ? fb : null,
    searches: (ig?.searches ?? 0) + (fb?.searches ?? 0),
  };
}
