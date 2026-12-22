// Types for fixkit.mjs.
import type { Assessment, OwnerKey } from './assess.mjs';

/** One ready-to-send note for one person. */
export interface Kit {
  /** Who can act on it. The report link inside the note carries it as for=<id>. */
  id: OwnerKey;
  /** The person, as the page names them: "Website provider", "Cloudbeds, your booking-engine provider". */
  to: string;
  /** What the note is about: "Three website fixes and six smaller things". */
  title: string;
  /** Everything the note stands for in a few words each, most important first, the closing line's included. */
  covers: string[];
  /**
   * The same list in full, for the page the note links to: covers[i] is the heading of items[i], and it holds more
   * than the report's top recommendations. `id` is a recommendation's id, or a check's as part.id, and appears once
   * in a note. `saw` can contain line breaks.
   */
  items: { id: string; sure: boolean; saw: string; done: string }[];
  subject: string;
  /** Plain text under 1,600 characters. For a mailto: link, turn each \n into \r\n before encoding. */
  body: string;
  /** Starting code, for the website provider only. */
  code?: { title: string; note: string; text: string }[];
}

/** The same audit, crawl and live readings assess() was given. reportUrl is the full address the reader can open. */
export interface KitContext { audit?: unknown; crawl?: unknown; live?: unknown; reportUrl?: string }

/** One note per person who has something to do. Empty when nothing needs doing. Nothing is sent. */
export function fixKit(a: Assessment, ctx: KitContext): Kit[];
