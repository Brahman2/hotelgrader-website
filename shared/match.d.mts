/** A phone number's digits, without leading zeros. */
export function digits(p: unknown): string;
/** Whether two phone numbers could be one number written two ways. */
export function sameNumber(p: unknown, q: unknown): boolean;
/** Whether a text names a hotel: true, false, or null when we can't tell. `place` is its town and state. */
export function namedIn(text: string, name: string, place?: string): boolean | null;
/** The site a web address belongs to, without its subdomain. */
export function siteOf(u: unknown): string;
/** Whether a profile's links lead to the hotel's own site: true, false, or null when they go to a page we didn't open. */
export function leadsHome(links: string[] | null | undefined, sites: unknown): boolean | null;
/** A web address, if it can be the hotel's own site. '' for a page on a social network, a booking site or a page of links. */
export function ownSite(url: unknown): string;
/** The hotel a title is checked against. */
export interface About { hotel: string; city?: string; state?: string; flagged?: boolean }
/** Whether a page's or profile's title is this very hotel's. */
export function namesHotel(title: unknown, about: About): boolean;
/** The hotel's profile on a social network, from a search for the hotel's name, or null. */
export function profileIn(results: { domain?: string; title?: string; link?: string }[] | null | undefined, network: string, about: About): { handle: string; title: string; link: string } | null;
/** What a page's own structured data calls it, for printing. Local business first, two at most. */
export function markupTypes(web: unknown): string[];
