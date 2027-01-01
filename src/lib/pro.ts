// Browser side of HotelGrader Pro (docs/pro.md). The session comes from a code emailed to the subscriber and lasts
// 30 days in this browser. It's kept apart from the report card's sign-in, because this one reaches billing.

export type Target = { hotel: string; city: string; state: string; pid?: string };
export type FixState = 'todo' | 'doing' | 'done' | 'skipped';
export type Fix = {
  id: string; title: string; check: string; state: FixState; at: string | null;
  seen: 'open' | 'waiting' | 'still' | 'confirmed' | 'unread' | 'dropped'; evidence?: string; next?: string; owner?: string;
};
export type Undercut = { channel: string; weeks: number; rows: { night: string; nights: number; per: string; rate: number; direct: number; diff: number; room: string; beforeTax: boolean }[] };
export type Pass = { name: string; on: 'rating' | 'reviews'; was: number; now: number; ownWas: number; ownNow: number };
export type Hotel = {
  key: string; hotel: string; city: string; state: string; alerts: boolean; cards: '' | 'test' | 'live'; hasBilling: boolean; problem: '' | 'conflict' | 'limited' | 'not-found' | 'queued';
  standing: { access: boolean; card: boolean; state: 'trial' | 'paid' | 'past-due' | 'cancelled' | 'over'; until: string | null; ending: boolean; resumable?: boolean };
  latest: { at: string; currency: string; letter: string; score: number | null; rank: { place: number; total: number } | null; compared: number; undercuts: Undercut[]; passes: Pass[] } | null;
  history: { at: string; version: string; letter: string; score: number | null; undercuts: string[] }[];
  fixes: Fix[];
};
export type Account = { email: string; price: number; open: boolean; hotels: Hotel[] };

const KEY = 'hg-pro';
export const session = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
export function keepSession(s: string) {
  try { if (s) localStorage.setItem(KEY, s); else localStorage.removeItem(KEY); } catch { /* storage blocked: signed in for this page only */ }
}

/** Thrown when the session has run out, so the page can ask for a new code. */
export class SignedOut extends Error {}

export async function call<T = Account>(action: string, body: Record<string, unknown> = {}, as = session()): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api/pro', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-pro-session': as }, body: JSON.stringify({ action, ...body }) });
  } catch { throw new Error('Couldn’t reach the server. Check your connection and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !['verify', 'send-code'].includes(action)) { keepSession(''); throw new SignedOut(data.error || 'Sign in again.'); }
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
  return data as T;
}

/** What Pro costs while sign-ups are open. Null when they're closed, or the answer can't be read. */
export async function openOffer(): Promise<{ price: number; trialDays: number } | null> {
  try { const o = await (await fetch('/api/pro')).json(); return o.open === true ? o : null; } catch { return null; }
}

/** Whether Pro is open but has all the hotels it can take. */
export async function proFull(): Promise<boolean> {
  try { return (await (await fetch('/api/pro')).json()).full === true; } catch { return false; }
}

/** The page that starts Pro for a hotel, with the hotel already picked. */
export const proUrl = ({ hotel, city, state, pid = '' }: Target) => `/pro/?${new URLSearchParams({ hotel, city, state, ...(pid ? { pid } : {}) })}#start`;
export const longDay = (d: string) => new Date(d).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const shortDay = (d: string) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
