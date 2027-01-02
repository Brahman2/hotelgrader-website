// Types for assess.mjs.

export const METHOD_VERSION: string;
export const MIN_COVERAGE: number;
export const BIG_PART: number;
export const CUTOFFS: [number, string][];
export function letterFor(score: number | null | undefined): string;

export interface FunctionDef {
  key: string;
  name: string;
  short: string;
  /** Points out of 100. */
  weight: number;
  covers: string;
  notYet: string;
}
export const FUNCTIONS: FunctionDef[];

export type CheckStatus = 'pass' | 'partial' | 'fail' | 'unknown' | 'na';

/** Who can change something. Names are in OWNERS (checks.mjs). */
export type OwnerKey = 'gm' | 'revenue' | 'marketing' | 'web' | 'engine' | 'brand';
/** direct: read straight from the source. sampled: true for the dates or questions tried. ai: an AI read, which can be wrong. */
export type Reliability = 'direct' | 'sampled' | 'ai';

export interface Check {
  id: string;
  label: string;
  /** Share of the function, out of 100. */
  max: number;
  /** 0..1, or null when nothing was observed. */
  earned: number | null;
  status: CheckStatus;
  observed: string;
  source: string;
  when: string | null;
  note?: string;
  /** True when the check reads the brand's website for a flagged hotel: shown, with no points. */
  brandRun?: boolean;
  /** Points this takes off the whole grade when it fails outright. It has no share of its part. */
  deducts?: number;
  /** True for a basic nearly every hotel passes: passing earns half its points, failing costs all of them. */
  basic?: boolean;
  /** True for a check we have never built: listed as not assessed yet, with no points. */
  notBuilt?: boolean;
  /** True for a check that is shown and never graded, with no points. */
  shownOnly?: boolean;
  /** With shownOnly: false when there was nothing to see this time. */
  seen?: boolean;
  /** With shownOnly: true when two sources disagree, so it's worth a look. */
  differs?: boolean;
  owner?: OwnerKey;
  /** Why a hotel should care, in one sentence. */
  why?: string;
  reliability?: Reliability;
}

export interface FunctionResult extends FunctionDef {
  checks: Check[];
  /** Share of this function's points that had evidence, 0..1. */
  coverage: number;
  /** Share of this function's points that count toward the grade, 0..1. Lower than coverage when basics passed. */
  counted: number;
  score: number | null;
  /** True when the whole part is run by the hotel's brand and sits out of the grade. */
  brandRun?: boolean;
  /** What to call a part that has no score but isn't blank, such as "Not named in one answer". */
  word?: string;
}

export interface Priority {
  id: string;
  type: 'fix' | 'investigate' | 'operations';
  fn: string;
  points: number;
  /** False when nothing in the grade depends on it; `points` then only sets its place in the list. */
  graded?: false;
  title: string;
  evidence: string;
  why: string;
  outcome: string;
  owner: string;
  effort: string;
  confidence: 'Confirmed' | 'Likely' | 'Needs checking';
  proof: string;
  /** One line: what to do next. */
  next: string;
  /** The check it comes from, as part.id. */
  check: string;
  ownerKey: OwnerKey;
  /** S an hour or two, M a few days or a supplier, L a project. */
  effortSize: 'S' | 'M' | 'L';
  /** How much of the grade it moves. */
  impact: 'High' | 'Medium' | 'Low';
  reliability: Reliability;
}

export interface Rate { rate: number; source: string; mine?: boolean; official?: boolean; freeCancel?: boolean | null; rooms?: { name: string; rate: number }[] }
/** One OTA on one night against your own site. status: in parity, under (the OTA is cheaper), over, or null when not compared. */
export interface ParityRow { channel: string; listed: boolean; status: 'in' | 'ota-cheaper' | 'direct-cheaper' | 'not-comparable' | 'ota-unavailable' | 'direct-unavailable'; why?: 'tax' | 'room' | 'member'; taxBasis?: 'before-tax' | 'shown'; rate?: number; direct?: number; diff?: number; room?: string; basis?: 'room' | 'lowest'; per?: 'night' | 'stay'; nights?: number; night?: string | null }
export interface ParityView { channels: string[]; tolerance: number; compared: number; broken: number; directCheaper?: number; notComparable?: number; roomMatched: boolean; nights: { night: string | null; kind: string; nights?: number; per?: 'night' | 'stay'; direct: number | null; beforeTax?: number | null; channels: ParityRow[] }[] }
/** What one seller says about a rate: free cancellation (null when Google doesn't say), its deadline, and taxes and fees as a share of the price before them. */
export interface Terms { free: boolean | null; by: string; fees: number | null }
export interface TermsView { differs: number; nights: { night: string | null; kind: string; nights?: number; own: Terms; channels: (Terms & { channel: string; listed: boolean; differs: ('cancel' | 'deadline' | 'fees')[] })[] }[] }
export interface Leak { source: string; rate: number; direct: number; diff: number; night: string | null }
export interface NightPrices { night: string | null; kind: string; nights?: number; direct: Rate | null; lowest: Rate | null; gap: number | null; cheaper: number; others: number }

export interface LabRun { score: number; fcp: number | null; lcp: number | null; tbt: number | null; cls: number | null; si: number | null; bytes: number | null }
export interface FieldMetric { value: number; rating: string }

export interface ListedSite { name: string; listed: boolean; nights: number; low: number | null }

export interface Assessment {
  /** What the rates in this report are in, and the hotel's country (two letters). */
  currency: string;
  country: string;
  version: string;
  scannedAt: string | null;
  siteRead: boolean;
  siteNote: string;
  /** null when too little was observed to grade. */
  score: number | null;
  rawScore: number | null;
  letter: string;
  /** Missing basics, already taken off the score. Empty for nearly every hotel. */
  deductions: { id: string; points: number; why: string }[];
  graded: boolean;
  /** Share of the whole assessment that had evidence, weighted by importance, 0..1. */
  coverage: number;
  /** partial: a letter is shown, but a big part went mostly unread. incomplete: no letter, and score is null. */
  gradeState: 'full' | 'partial' | 'incomplete';
  /** The big parts that went mostly unread, and why. */
  gaps: { key: string; name: string; weight: number; why: string }[];
  confidence: { level: 'High' | 'Medium' | 'Low'; why: string };
  /** The 30-second version: up to three things to do, and one line on where the hotel stands ('' if there is no comp set). */
  summary: { findings: { id: string; title: string; next: string; saw: string; ownerKey: OwnerKey }[]; position: string };
  /** Each stay we priced: whether the hotel's own rate showed, and how many other sites were selling it. */
  availability: { night: string | null; nights: number; kind: string; own: boolean; sellers: number; state: 'listed' | 'own-missing' | 'no-rates' }[];
  functions: FunctionResult[];
  priorities: Priority[];
  strengths: { label: string; observed: string; fn: string; value: number }[];
  identity: { name: string; flag: { parent: string; site: string } | null; softBrand: { name: string; parent: string } | null; place: string; website: string; mapsUrl: string; bookingEngine: string; hotelClass: string; classSource: 'google' | 'model'; flags: string[]; elsewhere: string };
  choice: {
    scenario: string;
    rows: { name: string; you: boolean; rating: number | null; reviews: number | null; rate: number | null; rateNote: string; why?: string }[];
    peers: number;
    setSize: number | null;
    confidence: 'High' | 'Medium' | 'Low' | null;
    radiusKm: number | null;
    ranks: { rating: number | null; reviews: number | null; price: number | null; of: number | null } | null;
    basis: 'same-class' | 'near-class' | 'nearby' | 'model';
    compared: string[];
    notCompared: string[];
    verdict: string;
    /** Lowest rates shown for hotels around this one on the same night. */
    area: { median: number; count: number; low: number; high: number; own: number | null } | null;
  } | null;
  example: { finding: string; title: string; intro: string; code: string; handoff: string } | null;
  ads: {
    you: { name: string; google: boolean | null; googleBy: string[]; meta: boolean | null; detail?: { googleRecent: number | null; googleTotal: number | null; googleLast: string; googleFormats: string[]; metaLive: number | null; metaPage: string; metaSince: string; metaOthers: string[] } | null };
    rivals: { name: string; google: boolean | null; meta: boolean | null }[];
    brand: { query: string; own: boolean; others: string[] } | null;
  } | null;
  themes: {
    reviews: number | null;
    /** True when the themes come from our own read of the newest Google reviews. */
    ours?: boolean;
    positive: { theme: string; mentions: number; quote?: string }[];
    negative: { theme: string; mentions: number; quote?: string; severity?: string }[];
  } | null;
  /** Google's own review topics and star spread for the listing. Shown, not scored. */
  voice: {
    topics: { name: string; mentions: number; positive: number; negative: number; negShare: number }[];
    stars: { stars: number; count: number; share: number }[];
    total: number;
    low: number | null;
  } | null;
  /** Where the hotel shows for the searches travellers type. Shown, not scored. */
  visibility: {
    rows: {
      query: string; kind: 'brand' | 'market'; when: string;
      /** Place in the regular results, or null when not in the first ten. */
      organic: number | null; organicKnown: boolean;
      /** Place on Google's own hotel search for the town, or null. */
      box: number | null; boxSize: number; boxShown: boolean; boxTop: string[]; boxNote: string;
      /** Brand search only: whether Google showed the hotel's own panel. */
      panel: boolean | null;
      holders: { who: string; count: number }[]; otas: number; results: number;
    }[];
    town: string; boxSearches: number; boxHits: number; boxUnscored: string; organicHits: number; searches: number;
  } | null;
  /** The newest reviews on the hotel's Google hotel listing, read by our scanner. */
  recent: {
    when: string; total: number; replied: number; low: number; lowUnanswered: number; average: number | null;
    rows: { source: string; rating: number | null; when: string; text: string; replied: boolean }[];
  } | null;
  /** Where the hotel is listed: booking sites showing a rate, review sites with a rating, and who ranks for its name. */
  listings: {
    nights: number; own: boolean; total: number;
    majors: ListedSite[]; metas: ListedSite[]; others: string[];
    google: { rating: number; reviews: number | null } | null;
    reviewSites: { source: string; rating: number; max: number; reviews: number | null }[];
    ranking: { domain: string; position: number }[];
  } | null;
  /** Accessibility issues a scan can detect, and what the site says about accessible rooms. Shown, not scored. Not a legal review. */
  access: {
    lab: { score: number; ran: number; failedCount: number; when: string; failed: { id: string; what: string; elements: number | null }[] } | null;
    page: { unsure: boolean; link: string; linkText: string; pageRead: boolean; readFrom: string; named: string[]; missing: string[]; widget: string; when: string } | null;
  } | null;
  /** Guest trust and site safety, from outside. Only a row with `deducts` that fails touches the grade. Not a security audit. */
  security: { when: string; rows: { id: string; status: CheckStatus; title: string; text: string; fix: string; deducts?: number }[] } | null;
  /** Our own page speed run. Timings are milliseconds. Null when it hasn't run. */
  speed: {
    when: string;
    mobile: LabRun | null; desktop: LabRun | null;
    field: { overall: string; origin: boolean; lcp: FieldMetric | null; inp: FieldMetric | null; cls: FieldMetric | null } | null;
    /** The page as the test phone drew it, as a data address, or ''. */
    screenshot: string;
  } | null;
  /** The photo read: what each photo shows and any problem. Null until the read is in. */
  media: { when: string; photos: { n: number; src: 'listing' | 'site'; url: string; w: number | null; subject: string; issues: string[]; note: string }[]; missing: string[]; missingText: string; shows: string; flawed: number; read: number; judged: number; positioning: { suits: string; reasons: string[]; clarity: 'clear' | 'vague' | 'missing' } | null } | null;
  prices: { night: string | null; direct: Rate | null; lowest: Rate | null; gap: number | null; cheaper: number; others: number; rows: Rate[]; ours: boolean; nights: NightPrices[]; rooms: { name: string; rate: number }[]; parity: ParityView; leakage: Leak[]; terms: TermsView | null } | null;
  /** The hotel's basic details side by side, from every place that gave them. Shown, not scored. */
  facts: { key: string; label: string; state: 'same' | 'differs' | 'unsure'; values: { source: string; value: string; /** How the first source to give this same detail wrote it. */ as: string }[] }[];
  /** Instagram followers against the comp set, most followed first. Null when fewer than three could be compared. */
  followers: { own: { username: string; followers: number }; hotels: { name: string; username: string; followers: number }[]; median: number; rank: number } | null;
  headline: string;
  ai: { samples: { surface: string; query: string; mentioned: boolean | null; valid: boolean; when?: string; why: string; named: string[]; sources: string[] }[]; queries: string[] };
  counts: { checks: number; observed: number; needWork: number; brandRun: number; shownOnly: number; notBuilt: number };
}

export function assess(audit: unknown, crawl?: unknown, live?: unknown): Assessment;
/** The hotel's own rate among one night's: the one Google marks official, or one sold under the hotel's own name. */
export function ownRate<R extends { source: string; official?: boolean }>(rates: R[], names?: (string | null | undefined)[]): R | null;
/** How many booking sites a list of rates comes from. Leave the hotel's own rate out of the list. */
export function siteCount(rates: { source: string }[]): number;
/** How many of the low reviews went unanswered, in words: "All 3", "2 of the 3". */
export function ofLow(r: { low: number; lowUnanswered: number }): string;
export function websiteOf(audit: unknown): string;
export interface CompSet {
  basis: string; ours: true; tier_label: string; rating_rank: number; review_rank: number | null; price_rank: number | null; total_in_set: number;
  confidence: 'High' | 'Medium' | 'Low'; rung: number; density: 'city' | 'resort' | 'rural'; radius_km: number | null;
  top_competitors: { name: string; rating: number; reviews: number; rate: number | null; lat: number | null; lng: number | null; why?: string }[];
}
/** Our own comparison set, or null when the grading API's set is still in use. */
export function compSet(audit: unknown, live?: unknown): CompSet | null;
