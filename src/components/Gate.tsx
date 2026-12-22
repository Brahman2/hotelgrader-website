import { useEffect, useRef, useState, type FormEvent } from 'react';
import { UNCONFIGURED, checkCode, sendCode, type User } from '../lib/verify';
import { track } from '../lib/track';

// The gate in front of the grade: name and email, then a 6-digit code
// we email to that address. It sits beside the live scan, so the visitor can
// verify while the scan runs.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Gate({ target, ready, graded = true, onUnlock, title, blurb, action, wantsMonthly = false }: {
  target: { hotel: string; city: string; state: string };
  ready: boolean;
  /** False when the scan is in but saw too little for a letter: the gate then promises the report, not a grade. */
  graded?: boolean;
  /** `monthly`: whether they left the monthly box ticked. */
  onUnlock: (user: User, monthly: boolean) => void;
  /** Heading and line under it, in place of the gate's own (the outreach "get this every month" box). */
  title?: string;
  blurb?: string;
  /** What the last button does, when that isn't showing the grade. */
  action?: string;
  /** The visitor already asked for the monthly email (a button they pressed), so the box starts ticked as their own choice. */
  wantsMonthly?: boolean;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resent, setResent] = useState(false);
  // The monthly report card box. It starts empty for everyone, everywhere: only the visitor's own tick signs
  // them up. The one exception is someone who just pressed "get this every month", which is that same choice.
  // `touched` records that the choice was theirs.
  const [monthly, setMonthly] = useState(wantsMonthly);
  const [touched, setTouched] = useState(wantsMonthly);
  const codeRef = useRef<HTMLInputElement>(null);
  const prize = graded ? 'grade' : 'report';

  // Put the cursor in the code box as soon as it appears.
  useEffect(() => { if (token) codeRef.current?.focus(); }, [token]);

  /** Ask for a code. True once one is on its way. */
  const request = async (): Promise<boolean> => {
    const n = name.trim();
    const e = email.trim().toLowerCase();
    if (!n) { setError('Enter your name.'); return false; }
    if (!EMAIL_RE.test(e)) { setError('That doesn’t look like an email address.'); return false; }
    setBusy(true); setError('');
    try {
      const t = await sendCode({ name: n, email: e, hotel: target.hotel });
      // Until the email keys are set in Netlify, don't strand the visitor:
      // take the name and email as given and show the grade.
      if (t === UNCONFIGURED) { onUnlock({ name: n, email: e, proof: 'unverified' }, monthly); return true; }
      setToken(t);
      setCode('');
      track('code_requested', { hotel: target.hotel });
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally { setBusy(false); }
  };

  const submitDetails = (ev: FormEvent) => { ev.preventDefault(); void request(); };

  const submitCode = async (ev: FormEvent) => {
    ev.preventDefault();
    if (code.length !== 6) return setError('Enter the 6-digit code from the email.');
    const n = name.trim();
    const e = email.trim().toLowerCase();
    setBusy(true); setError('');
    try {
      const proof = await checkCode({ name: n, email: e, code, token, monthly, monthlyTouched: touched, ...target });
      onUnlock({ name: n, email: e, proof }, monthly);
    } catch (err) {
      setError((err as Error).message);
      codeRef.current?.select(); // so retyping replaces the wrong code
    } finally { setBusy(false); }
  };

  return (
    <div className="mt-7 pt-6 border-t border-edge">
      {!token ? (
        <form onSubmit={submitDetails} noValidate>
          <h2 className="headline text-[18px]">{title ?? (ready ? `Your ${prize} is ready.` : 'Where should we send your code?')}</h2>
          <p className="text-ink-60 text-[13px] mt-1">{blurb ?? `We’ll email a 6-digit code to confirm it’s you, then show the ${prize} and send you a copy.`}</p>
          <div className="flex flex-col gap-2 mt-4">
            <label htmlFor="gate-name" className="text-[13px] font-medium">Name</label>
            <input id="gate-name" name="name" type="text" autoComplete="name" autoFocus
              value={name} onChange={(e) => { setName(e.target.value); setError(''); }} className="input w-full" />
            <label htmlFor="gate-email" className="text-[13px] font-medium mt-2">Email</label>
            <input id="gate-email" name="email" type="email" inputMode="email" autoComplete="email"
              value={email} onChange={(e) => { setEmail(e.target.value); setError(''); }} className="input w-full" />
            <label className="flex items-start gap-2 mt-2 text-[13px] text-ink-60 cursor-pointer">
              <input type="checkbox" checked={monthly} onChange={(e) => { setMonthly(e.target.checked); setTouched(true); }} className="mt-[3px]" />
              <span>Email me an updated report card each month. Unsubscribe anytime.</span>
            </label>
            {error && <p className="text-attention text-[13px]" role="alert">{error}</p>}
            <button type="submit" disabled={busy} className="btn btn--primary justify-center mt-2">
              {busy ? 'sending' : 'email me a code'}
            </button>
          </div>
          <p className="meta mt-3">We may follow up about your grade. We never sell your details. <a href="/privacy">privacy</a>{!title && <> · <a href="/sample" target="_blank" rel="noopener">see a sample report</a></>}</p>
        </form>
      ) : (
        <form onSubmit={submitCode} noValidate>
          <h2 className="headline text-[18px]">Check your email.</h2>
          <p className="text-ink-60 text-[13px] mt-1">We sent a 6-digit code to <span className="text-ink">{email.trim().toLowerCase()}</span>. It works for 10 minutes.</p>
          <div className="flex flex-col gap-2 mt-4">
            <label htmlFor="gate-code" className="text-[13px] font-medium">Code</label>
            <input ref={codeRef} id="gate-code" name="one-time-code" type="text" inputMode="numeric" autoComplete="one-time-code"
              maxLength={6} value={code}
              onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }}
              className="input w-full num text-[20px] tracking-[0.3em]" />
            {error && <p className="text-attention text-[13px]" role="alert">{error}</p>}
            <button type="submit" disabled={busy} className="btn btn--primary justify-center mt-2">
              {busy ? 'checking' : action ?? (ready ? `show my ${prize}` : 'confirm')}
            </button>
          </div>
          <p className="meta mt-3">
            <button type="button" className="link" disabled={busy}
              onClick={async () => { setResent(false); setResent(await request()); }}>
              {resent ? 'Sent again' : 'Send a new code'}
            </button>
            {' or '}
            <button type="button" className="link" onClick={() => { setToken(''); setError(''); setResent(false); }}>
              use a different email
            </button>
          </p>
        </form>
      )}
    </div>
  );
}
