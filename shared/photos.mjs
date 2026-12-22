// What the photo read and the website crawl can fairly say about a hotel's photos. The report and the notes
// both ask here, so they can't disagree.

// Subjects that show a space of the hotel. Only these are judged. A portrait of the owners, a wedding, a plate
// of food or a 1920s photo of the building is there for another reason, and calling it a weak photo is wrong.
const SPACES = ['guest room', 'bathroom', 'view', 'exterior', 'pool', 'lobby', 'dining', 'spa or fitness', 'beach or setting', 'event space', 'amenity'];
// Faults two people would agree on. Readings from before December 2026 also carry matters of taste
// ("dated decor", "awkward crop", "people block the view"); those are ignored.
const FAULTS = ['blurry', 'too dark', 'washed out', 'cluttered', 'tilted', 'watermark or text'];
// Website banners are often darkened, or carry text, on purpose.
const FINE_ON_SITE = ['too dark', 'watermark or text'];
// The shots nearly every hotel can show. A view isn't one: a downtown inn may not have one.
const SHOTS = [
  ['guest room', ['guest room']],
  ['bathroom', ['bathroom']],
  ['outside of the hotel', ['exterior']],
  ['shared spaces', ['pool', 'lobby', 'dining', 'spa or fitness', 'amenity', 'event space']],
];

// A photo that fills a laptop screen needs about this many pixels across.
const FULL_WIDTH = 1400;

/** Google serves its photos at any width. Other addresses come back unchanged. */
export const sizedPhoto = (url, width) => (/^https:\/\/lh\d\.(googleusercontent|google)\.com\//.test(String(url)) ? String(url).replace(/(=[swh]\d+[^/]*)?$/, `=w${width}`) : String(url ?? ''));

/** The photo that shows which hotel this is: the outside of it when the photo read found one, else the listing's first. */
export function facePhoto(live) {
  const front = readPhotos(live?.look).photos.find((p) => p.src === 'listing' && p.subject === 'exterior' && !p.faults.length);
  const url = front?.url ?? (live?.prices?.ok ? live.prices.hotel?.images?.[0] : null);
  return /^https:\/\//.test(String(url ?? '')) ? sizedPhoto(url, 480) : '';
}

/** The photo read, sorted into what may be judged and what may not. `faults` are the ones that count. */
export function readPhotos(look) {
  const photos = (look?.ok ? look.photos ?? [] : [])
    .filter((p) => !['graphic'].includes(p.subject))
    .map((p) => ({ ...p, faults: SPACES.includes(p.subject) ? (p.issues ?? []).filter((i) => FAULTS.includes(i) && !(p.src === 'site' && FINE_ON_SITE.includes(i))) : [] }));
  const spaces = photos.filter((p) => SPACES.includes(p.subject));
  return {
    photos, spaces,
    flawed: spaces.filter((p) => p.faults.length),
    missing: SHOTS.filter(([, subjects]) => !photos.some((p) => subjects.includes(p.subject))).map(([name]) => name),
    shots: SHOTS.length,
  };
}

/**
 * The size of the website's photos. We measure a handful of files, and sites show most photos small on purpose, so a
 * narrow file is never a fault. A wide one shows the site has photos that fill a large screen (`wide`). Heavy ones are
 * a fault wherever they sit.
 */
export function siteImages(look, media) {
  const seen = new Map();
  for (const p of look?.ok ? look.photos ?? [] : []) if (p.src === 'site' && p.w) seen.set(p.url, p.w);
  for (const p of media?.sized ?? []) if (p.w) seen.set(p.url, p.w);
  const heavy = (look?.ok ? look.skipped ?? [] : []).filter((p) => p.src === 'site' && p.reason === 'too-heavy');
  for (const p of heavy) if (p.w) seen.set(p.url, p.w);
  const widest = seen.size ? Math.max(...seen.values()) : null;
  return { measured: seen.size, widest, wide: widest != null && widest >= FULL_WIDTH, heavy };
}
