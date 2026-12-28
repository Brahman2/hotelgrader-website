// Whether a hotel's basic details agree wherever a guest finds it: name, street address, phone, and check-in and
// check-out times, on Google's hotel listing, Google Maps, the hotel's own site and Tripadvisor.
//
// Shown, never graded. Two sources that disagree prove one is wrong, or that one is a call-tracking line or an old
// suite number, and from outside we can't say which. So the report prints both and lets the hotel judge.
// It only says "differs" when both sides gave a value and the two can't be the same thing written two ways.

import { digits, namedIn, sameNumber } from './match.mjs';

/**
 * Minutes after midnight for "3:00 PM", "3 PM", "15:00", "T15:00:00-10:00". Null for anything else: "07:00-11:00" is a
 * window and not a time, and a time given in UTC isn't the one on the hotel's clock.
 */
export function clock(t) {
  const s = String(t ?? '').trim();
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?$/i);
  if (m) return Number(m[1]) >= 1 && Number(m[1]) <= 12 ? ((Number(m[1]) % 12) + (/p/i.test(m[3]) ? 12 : 0)) * 60 + Number(m[2] ?? 0) : null;
  if (/^noon$/i.test(s)) return 720;
  const h = s.match(/^(?:\d{4}-\d{2}-\d{2})?T?(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?(?:[+-]\d{2}:?\d{2})?)?$/i);
  return h && Number(h[1]) < 24 && Number(h[2]) < 60 ? Number(h[1]) * 60 + Number(h[2]) : null;
}
const clockText = (n) => `${Math.floor(n / 60) % 12 || 12}:${String(n % 60).padStart(2, '0')} ${n >= 720 ? 'PM' : 'AM'}`;

// Numbers that aren't a house number: a road's, a kilometre or mile marker, a PO box, a suite.
const NOT_HOUSE = /\b(?:highway|hwy|route|rte|road no|us|sr|cr|km|mile(?:\s*marker)?|mm|p\.?\s?o\.?\s*box|box|suite|ste|unit|apt|level|floor|building|bldg)\b\.?[\s#-]*\d+(?:[.,]\d+)?|#\s*\d+/gi;

// Postcodes outside the US. The British, Irish and Canadian ones cover a building or a few doors, so they place a hotel on
// their own. An Australian or New Zealand one is four digits for a whole district, and must not pass for a house number.
const DOOR_CODE = /\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}|[A-Z]\d[A-Z]\s*\d[A-Z]\d|(?:D6W|[AC-FHKNPRTV-Y]\d\d)\s*[AC-FHKNPRTV-Y0-9]{4})\b(?=\s*(?:,[^\d]*)?$)/i;
const DISTRICT = /\b(?:NSW|VIC|QLD|TAS|ACT|SA|WA|NT)\.?,?\s+(\d{4})\b|\b(\d{4})(?=\s*,?\s*(?:New Zealand|NZ|Australia|AU)\s*$)|(?<=\d.*[A-Za-z]\s*)\b(\d{4})\s*$/;

/** The numbers that place an address: its postcode, and its house numbers. Streets that are numbers ("5th Ave") are left out. */
function addressParts(address) {
  const s = String(address ?? '').trim();
  // A house number can have five digits too, so a ZIP is one that follows a state, or ends an address that has a house number.
  const zip = s.match(/\b[A-Z]{2}\.?,?\s+(\d{5})(?:-\d{4})?\b/) ?? s.match(/(?<=\d.*\D)\b(\d{5})(?:-\d{4})?$/);
  const door = zip ? null : s.match(DOOR_CODE), district = zip || door ? null : s.match(DISTRICT);
  const code = zip ?? door ?? district;
  // "Dublin 2" is a district, not a door.
  const rest = (code ? s.replace(code[0], ' ') : s).replace(/\bDublin \d+W?\b/gi, ' ').replace(NOT_HOUSE, ' ');
  const house = [];
  for (const m of rest.matchAll(/\b(\d+)(?:\s?[-–]\s?(\d+))?\b/g)) {
    const [from, to] = [Number(m[1]), Number(m[2] ?? NaN)];
    // "98-102 Main St" takes in number 100. "75-5852 Alii Dr" is one Hawaiian address.
    if (to > from && to - from <= 50) for (let n = from; n <= to; n++) house.push(n);
    else house.push(from, ...(to >= 0 ? [to] : []));
  }
  // A bare four digits at the end can be a district or something else, so it's dropped and never compared.
  return { zip: (zip?.[1] ?? door?.[1] ?? district?.[1] ?? district?.[2] ?? '').replace(/\s+/g, '').toUpperCase(), door: !!door, house };
}

/** Whether two addresses are one place: true, false, or null when there isn't enough in both to say. */
export function sameAddress(a, b) {
  const x = addressParts(a), y = addressParts(b);
  if (x.zip && y.zip && x.zip !== y.zip) return false;
  if (x.house.length && y.house.length) return x.house.some((n) => y.house.includes(n));
  // Many British and Irish hotels have no street number: "The Savoy, Strand, London WC2R 0EZ".
  return x.door && y.door ? true : null;
}

/** Whether two names are one hotel's. False only when neither names the other. */
function sameHotelName(a, b, place) {
  const there = namedIn(a, b, place), back = namedIn(b, a, place);
  if (there === true || back === true) return true;
  return there === false && back === false ? false : null;
}

/** A US or Canadian number as people there write it: "(207) 555-0142". Any other stays as it came. */
const phoneText = (p) => String(p).trim().replace(/^(?:\+?1[\s.-]*)?\(?([2-9]\d{2})\)?[\s.-]*([2-9]\d{2})[\s.-]*(\d{4})$/, '($1) $2-$3');

const FIELDS = [
  { key: 'name', label: 'Name', same: sameHotelName },
  { key: 'address', label: 'Address', same: sameAddress },
  { key: 'phone', label: 'Phone', same: (a, b) => (digits(a).length > 7 && digits(b).length > 7 ? sameNumber(a, b) : null) },
  { key: 'checkIn', label: 'Check-in time', same: (a, b) => a === b },
  { key: 'checkOut', label: 'Check-out time', same: (a, b) => a === b },
];

/**
 * sources: [{ source, name, address, phone, phones, checkIn, checkOut }], the most trusted first. `phones` is for a
 * page that shows several numbers: any one of them matching is a match.
 * Returns the fields at least two sources gave, each with its values and a state:
 *   same      every pair we could judge agrees
 *   differs   two of them can't both be right
 *   unsure    there wasn't enough in them to say
 */
export function compareListings(sources, place = '') {
  const rows = [];
  for (const f of FIELDS) {
    const values = [];
    for (const s of sources ?? []) {
      if (!s) continue;
      if (f.key === 'phone' && s.phones?.length) { values.push({ source: s.source, value: s.phones[0], all: s.phones }); continue; }
      let value = String(s[f.key] ?? '').replace(/\s+/g, ' ').trim();
      if (f.key.startsWith('check')) { const t = clock(value); value = t == null ? '' : clockText(t); }
      if (value) values.push({ source: s.source, value: value.slice(0, 160), all: [value] });
    }
    if (values.length < 2) continue;
    const pair = (x, y) => { const each = x.all.flatMap((a) => y.all.map((b) => f.same(a, b, place))); return each.includes(true) ? true : each.includes(null) ? null : false; };
    const verdicts = [];
    for (let i = 0; i < values.length; i++) for (let j = i + 1; j < values.length; j++) verdicts.push(pair(values[i], values[j]));
    // A page with several numbers shows the one another source has, when there is one.
    for (const v of values) if (v.all.length > 1) v.value = v.all.find((a) => values.some((o) => o !== v && o.all.some((b) => f.same(a, b, place) === true))) ?? v.value;
    const text = (v) => (f.key === 'phone' ? phoneText(v.value) : v.value);
    rows.push({
      key: f.key, label: f.label, state: verdicts.includes(false) ? 'differs' : verdicts.includes(true) ? 'same' : 'unsure',
      // `as` is how the first source to give this same detail wrote it, so one number in two formats is told once.
      values: values.map((v, i) => ({ source: v.source, value: text(v), as: text(values.slice(0, i).find((o) => pair(o, v) === true) ?? v) })),
    });
  }
  return rows;
}
