// Browser side of the email check. The code is emailed and checked by the two
// Netlify functions in netlify/functions. Once verified, the visitor is
// remembered in this browser and isn't asked again.

export interface User { name: string; email: string; proof: string }

const KEY = 'hg-user';
/** send-code answers 503 when the site has no email keys yet. */
export const UNCONFIGURED = 'unconfigured';

const WRONG = 'That code isn’t right. Check the email and try again.';

export function loadUser(): User | null {
  try {
    const u = JSON.parse(localStorage.getItem(KEY) || 'null');
    return u && u.email && u.proof ? (u as User) : null;
  } catch { return null; }
}

export function saveUser(u: User) {
  try { localStorage.setItem(KEY, JSON.stringify(u)); } catch { /* storage blocked; they'll be asked again next visit */ }
}

async function post(path: string, body: unknown): Promise<Record<string, string>> {
  let res: Response;
  try {
    res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('Couldn’t reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 503) return { token: UNCONFIGURED };
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
  return data;
}

/** Which theme the visitor is in, so emails can match it. */
const theme = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

/** Emails a 6-digit code. Returns the token to pass back with the code. */
export async function sendCode(input: { name: string; email: string; hotel: string }): Promise<string> {
  if (import.meta.env.DEV) {
    // `astro dev` has no functions and sends no email. The code is always 123456.
    console.info('[dev] no email sent. The verification code is 123456.');
    return 'dev';
  }
  return (await post('/api/send-code', { ...input, theme: theme() })).token;
}

/** Checks the code. Returns the proof to store with the user. */
export async function checkCode(input: {
  name: string; email: string; code: string; token: string; hotel: string; city: string; state: string; monthly?: boolean; monthlyTouched?: boolean;
}): Promise<string> {
  if (import.meta.env.DEV) {
    if (input.code !== '123456') throw new Error(WRONG);
    return 'dev';
  }
  return (await post('/api/verify-code', input)).proof;
}

/** Emails the finished report card to a verified visitor. Never throws. */
export async function sendReport(user: User, t: { hotel: string; city: string; state: string }): Promise<boolean> {
  if (import.meta.env.DEV) {
    console.info('[dev] no report email sent.');
    return false;
  }
  try {
    const res = await fetch('/api/send-report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...user, ...t, theme: theme() }),
    });
    return res.ok;
  } catch { return false; }
}

/** True when the page was opened from a genuine emailed report link. */
export async function checkLink(t: { hotel: string; city: string; state: string }, k: string): Promise<boolean> {
  if (import.meta.env.DEV) return false;
  // The page holds the gate back while this runs, so it can't be left waiting.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 8000);
  try {
    const res = await fetch('/api/check-link', {
      signal: stop.signal,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...t, k }),
    });
    return res.ok && (await res.json()).ok === true;
  } catch { return false; } finally { clearTimeout(timer); }
}

/** The signed link that opens this hotel's report for anyone, or '' if it can't be made. */
export async function shareLink(user: User, t: { hotel: string; city: string; state: string }): Promise<string> {
  if (import.meta.env.DEV) return '';
  try {
    const res = await fetch('/api/share-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: user.email, proof: user.proof, ...t }),
    });
    return res.ok ? ((await res.json()).link as string) || '' : '';
  } catch { return ''; }
}

type Hotel = { hotel: string; city: string; state: string; /** The scoring method the reader was looking at. */ version?: string };

/** Posts to /api/correction with the visitor's name and email when we have them. False when it couldn't be sent. */
async function correct(t: Hotel, body: Record<string, string>): Promise<boolean> {
  if (import.meta.env.DEV) return true;
  try {
    const user = loadUser();
    const res = await fetch('/api/correction', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...t, name: user?.name ?? '', email: user?.email ?? '', ...body }),
    });
    return res.ok;
  } catch { return false; }
}

/** Send a factual correction about a report to the team. False when it couldn't be sent. */
export const sendCorrection = (t: Hotel, message: string): Promise<boolean> => correct(t, { message });

/** What a reader can say about one finding: we got it wrong, they mean it to be that way, or it's done. */
export type Verdict = 'wrong' | 'intentional' | 'fixed';

/** Feedback on one finding: a check ("rates.parity") or a recommendation ("stale-buttons"). The note is optional. */
export const sendFeedback = (t: Hotel, finding: string, verdict: Verdict, message = ''): Promise<boolean> => correct(t, { finding, verdict, message });

/** Ask about an in-depth security audit. The address is the one on that form, so it's kept with the request. */
export async function askForAudit(t: Hotel, email: string): Promise<boolean> {
  if (import.meta.env.DEV) return true;
  try {
    const res = await fetch('/api/correction', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...t, name: loadUser()?.name ?? '', email, emailTyped: true, finding: 'security-audit', message: 'Asked about a full security audit.' }),
    });
    return res.ok;
  } catch { return false; }
}

/**
 * Leave an email for a person to follow up: we can't scan the hotel right now, or Pro isn't open yet. It goes to the same Netlify form as every other lead
 * ("report-card", declared in grade.astro), marked with the reason. Nothing is sent to the visitor by this.
 */
export async function leaveEmail(t: Hotel, name: string, email: string, reason = 'Scan limit reached. We said a person would follow up.'): Promise<boolean> {
  if (import.meta.env.DEV) return true;
  try {
    const body = new URLSearchParams({ 'form-name': 'report-card', name, email, hotel: t.hotel, city: t.city, state: t.state, reason });
    const res = await fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    return res.ok;
  } catch { return false; }
}
