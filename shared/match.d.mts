/** A phone number's digits, without leading zeros. */
export function digits(p: unknown): string;
/** Whether two phone numbers could be one number written two ways. */
export function sameNumber(p: unknown, q: unknown): boolean;
/** Whether a text names a hotel: true, false, or null when we can't tell. `place` is its town and state. */
export function namedIn(text: string, name: string, place?: string): boolean | null;
