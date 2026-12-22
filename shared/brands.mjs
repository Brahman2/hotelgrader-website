// Flagged hotels. A hotel under a brand (a Hampton Inn, a Courtyard) has its page on the brand's own website,
// which the property can't change: the booking engine, page speed, markup and email signup all belong to the
// brand. We find the flag from the website on the hotel's Google listing, so those parts can be left out of
// the grade and the report can speak to what the property does control.
//
// A soft-brand hotel with its own website (many Autograph, Curio and Tribute hotels) isn't matched here on
// purpose: it runs that site, so it is graded like an independent.

/** Brand websites, by the company that runs them. */
const SITES = {
  'hilton.com': 'Hilton',
  'marriott.com': 'Marriott',
  'ritzcarlton.com': 'Marriott',
  'ihg.com': 'IHG',
  'hyatt.com': 'Hyatt',
  'wyndhamhotels.com': 'Wyndham',
  'choicehotels.com': 'Choice Hotels',
  'bestwestern.com': 'Best Western',
  'accor.com': 'Accor',
  'radissonhotels.com': 'Radisson',
  'sonesta.com': 'Sonesta',
  'omnihotels.com': 'Omni',
  'loewshotels.com': 'Loews',
  'fourseasons.com': 'Four Seasons',
  'druryhotels.com': 'Drury',
  'extendedstayamerica.com': 'Extended Stay America',
  'redroof.com': 'Red Roof',
  'motel6.com': 'Motel 6',
};

const rootOf = (u) => {
  let h = '';
  try { h = new URL(/^https?:/i.test(u) ? u : `https://${u}`).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
  const p = h.split('.');
  return p.length <= 2 ? h : p.slice(-2).join('.');
};

/** The flag a hotel flies, from the website on its listing: { parent, site } or null for an independent. */
export function brandOf(site) {
  const root = rootOf(String(site ?? ''));
  const parent = SITES[root];
  return parent ? { parent, site: root } : null;
}

/** Parts of the assessment a brand runs for its hotels, so a flagged property isn't graded on them. */
export const BRAND_RUN_PARTS = ['booking', 'speed', 'contact'];
/** Single checks inside the other parts that read the brand's website. */
export const BRAND_RUN_CHECKS = [
  'discovery.schema-hotel', 'discovery.schema-faq', 'discovery.h1', 'discovery.meta-desc', 'discovery.og', 'discovery.crawlable',
  'media.site-images', 'media.site-count', 'media.file-age',
  'brand.positioning', 'brand.name-in-title',
];

/** Collections a hotel joins while keeping its own name, and the company behind each. */
const SOFT = [
  ['Autograph Collection', 'Marriott'], ['Tribute Portfolio', 'Marriott'], ['Luxury Collection', 'Marriott'], ['Design Hotels', 'Marriott'],
  ['Curio Collection', 'Hilton'], ['Tapestry Collection', 'Hilton'], ['LXR Hotels', 'Hilton'],
  ['Unbound Collection', 'Hyatt'], ['Destination by Hyatt', 'Hyatt'], ['JdV by Hyatt', 'Hyatt'],
  ['Vignette Collection', 'IHG'], ['Trademark Collection', 'Wyndham'], ['Registry Collection', 'Wyndham'],
  ['Ascend', 'Choice Hotels'], ['BW Premier Collection', 'Best Western'], ['BW Signature Collection', 'Best Western'],
  ['MGallery', 'Accor'], ['Handwritten Collection', 'Accor'],
];
/**
 * The collection in a hotel's name ("Hotel Chicago Downtown, Autograph Collection"), or null. Shown to the
 * reader only: whether the hotel is graded on its website still depends on whose website it is (brandOf).
 */
export function softBrandOf(name) {
  const n = String(name ?? '').toLowerCase();
  const hit = SOFT.find(([c]) => (c === 'Ascend' ? /\bascend (hotel )?collection\b/.test(n) : n.includes(c.toLowerCase())));
  return hit ? { name: hit[0] === 'Ascend' ? 'Ascend Hotel Collection' : hit[0], parent: hit[1] } : null;
}
