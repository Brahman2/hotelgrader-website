// Whether a hotel's basic details agree wherever a guest finds it: name, street address, phone, and check-in and
// check-out times, on Google's hotel listing, Google Maps, the hotel's own site and Tripadvisor.
//
// Shown, never graded. Two sources that disagree prove one is wrong, or that one is a call-tracking line or an old
// suite number, and from outside we can't say which. So the report prints both and lets the hotel judge.
// It only says "differs" when both sides gave a value and the two can't be the same thing written two ways.

import { digits, namedIn, sameNumber } from './match.mjs';

/** Minutes after midnight for "3:00 PM", "3 PM", "15:00", "T15:00:00-10:00". Null for anything else. */
export function clock(t) {
  const s = String(t ?? '').trim();
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?$/i);
  if (m) return Number(m[1]) >= 1 && Number(m[1]) <= 12 ? ((Number(m[1]) % 12) + (/p/i.test(m[3]) ? 12 : 0)) * 60 + Number(m[2] ?? 0) : null;
  if (/^noon$/i.test(s)) return 720;
  const h = s.match(/^(?:\d{4}-\d{2}-\d{2})?T?(\d{1,2}):(\d{2})(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/i);
  return h && Number(h[1]) < 24 && Number(h[2]) < 60 ? Number(h[1]) * 60 + Number(h[2]) : null;
}
const clockText = (n) => `${Math.floor(n / 60) % 12 || 12}:${String(n % 60).padStart(2, '0')} ${n >= 720 ? 'PM' : 'AM'}`;

/** The numbers that place an address: its US ZIP, and the house numbers before it. Streets that are numbers ("5th Ave") are left out. */
function addressParts(address) {
  const s = String(address ?? '');
  const zip = [...s.matchAll(/\b(\d{5})(?:-\d{4})?\b/g)].at(-1);
  // A five-digit house number opens the address. A ZIP never does.
  const at = zip && zip.index > 0 ? zip.index : s.length;
  return { zip: at < s.length ? zip[1] : '', house: (s.slice(0, at).match(/\b\d+(?![\d]*(?:st|nd|rd|th)\b)\b/gi) ?? []).map((n) => n.replace(/^0+/, '')).filter(Boolean) };
}

/** Whether two addresses are one place: true, false, or null when there isn't enough in both to say. */
export function sameAddress(a, b) {
  const x = addressParts(a), y = addressParts(b);
  if (x.zip && y.zip && x.zip !== y.zip) return false;
  if (x.house.length && y.house.length) return x.house.some((n) => y.house.includes(n));
  return null;
}

/** Whether two names are one hotel's. False only when neither names the other. */
function sameHotelName(a, b, place) {
  const there = namedIn(a, b, place), back = namedIn(b, a, place);
  if (there === true || back === true) return true;
  return there === false && back === false ? false : null;
}

/** A US number as people write it: "(207) 555-0142". Any other stays as it came. */
const phoneText = (p) => String(p).trim().replace(/^\+?1?[\s.-]*\(?(\d{3})\)?[\s.-]*(\d{3})[\s.-]*(\d{4})$/, '($1) $2-$3');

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
    const verdicts = [];
    for (let i = 0; i < values.length; i++) for (let j = i + 1; j < values.length; j++) {
      const each = values[i].all.flatMap((a) => values[j].all.map((b) => f.same(a, b, place)));
      verdicts.push(each.includes(true) ? true : each.includes(null) ? null : false);
    }
    rows.push({ key: f.key, label: f.label, state: verdicts.includes(false) ? 'differs' : verdicts.includes(true) ? 'same' : 'unsure', values: values.map(({ source, value }) => ({ source, value: f.key === 'phone' ? phoneText(value) : value })) });
  }
  return rows;
}
