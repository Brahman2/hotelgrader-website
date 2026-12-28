// Gets the sample report's data ready to show. The Marlow Hotel doesn't exist. Every name, number, review and
// competitor in sample-hotel.json is made up; only the booking and social sites are real companies.

const WEEK = 7 * 864e5;

// Line drawings stand in for photos, so nobody can take one for a real hotel. One path each, on a 120 x 90 sheet.
const DRAWINGS = {
  exterior: 'M14 74h92M32 74V20h56v54M40 28h8v9h-8zM56 28h8v9h-8zM72 28h8v9h-8zM40 43h8v9h-8zM56 43h8v9h-8zM72 43h8v9h-8zM40 59h8v7h-8zM72 59h8v7h-8zM55 74V59h10v15',
  'guest room': 'M14 75h92M30 56V34h52v22M36 56v-8h18v8M58 56v-8h18v8M26 56h60v14H26zM30 70v5M82 70v5M99 75V48M92 48h14l-3-10h-8z',
  lobby: 'M14 75h92M22 75V54h38v21M18 54h46M47 32a6 6 0 1 0-12 0a6 6 0 1 0 12 0M41 28v4h3M80 62V48h18v14M76 72V59h4v7h18v-7h4v13zM79 72v3M99 72v3',
  dining: 'M14 75h92M42 52h36M60 52v23M51 75h18M28 40v35M28 58h12v17M92 40v35M92 58H80v17M60 14v12M51 34a9 8 0 0 1 18 0z',
  view: 'M14 48h92M74 48a12 12 0 0 1 24 0M30 48h26l-4 6H34zM42 44V20l11 24zM20 62q5-4 10 0t10 0t10 0t10 0M52 72q5-4 10 0t10 0t10 0t10 0',
  neighborhood: 'M10 74h100M18 74V40l14-10l14 10v34M46 74V34h26v40M72 74V44h28v30M26 74V58h12v16M52 49h14v9H52zM55 74V65h8v9M78 53h16v8H78zM82 74v-8h8v8',
};

function drawing(subject, dark) {
  const [paper, line] = dark ? ['#3a3b42', '#62636d'] : ['#e4e4e8', '#8a8b93'];
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 90"><path fill="${paper}" d="M0 0h120v90H0z"/><path fill="none" stroke="${line}" stroke-width="1.5" stroke-linejoin="round" d="${DRAWINGS[subject] ?? ''}"/></svg>`)}`;
}

/**
 * The sample as if it had been scanned in the last few days. Every date moves by the same whole number of
 * weeks, so the stays are always ahead and a Tuesday stays a Tuesday.
 */
export function freshSample(sample, now = new Date()) {
  const weeks = Math.floor((now - new Date(sample.audit._meta.generatedAt)) / WEEK);
  const move = (date) => new Date(Date.parse(date) + weeks * WEEK).toISOString().slice(0, 10);
  const fresh = JSON.parse(JSON.stringify(sample).replace(/\b20\d\d-\d\d-\d\d(?!\d)/g, move));
  for (const p of fresh.live.look.photos) p.url = drawing(p.subject, p.issues.includes('too dark'));
  // Google words a cancellation deadline as "Jan 10". The file keeps a full date, so it can move with the rest.
  for (const n of fresh.live.prices.nights) for (const r of n.rates) if (r.freeCancelBy) r.freeCancelBy = new Date(r.freeCancelBy).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return fresh;
}
