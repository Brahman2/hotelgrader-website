export interface Country { code: string; label: string; name: string; gl: string; domain: string; currency: string; ll: string }
/** The country a hotel is in, from its state. */
export function localeOf(state: string | null | undefined): Country;
/** The town and state at the end of an address. */
export function placeOf(address: string): { city: string; state: string };
/** A function that writes whole amounts in this currency. */
export function moneyIn(currency?: string | null): (n: number) => string;
/** The major booking sites a hotel's own rate is checked against. */
export function parityChannels(country?: string): string[];
