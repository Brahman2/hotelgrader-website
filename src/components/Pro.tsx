import { useEffect, useState, type FormEvent } from 'react';
import HeroForm from './HeroForm';
import ProSignIn from './ProSignIn';
import { call, keepSession, openOffer, proFull, session, SignedOut, type Account, type Target } from '../lib/pro';
import { leaveEmail, loadUser } from '../lib/verify';
import { hotelParams, track } from '../lib/track';

// The sign-up box on /pro: pick a hotel, agree to the terms, confirm an email address. No card.

function Closed({ target, full }: { target: Target | null; full: boolean }) {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setState('error');
    setState('busy');
    const ok = await leaveEmail(target ?? { hotel: '', city: '', state: '' }, '', email.trim(), full ? 'Asked to hear when Pro has room.' : 'Asked to hear when Pro opens.');
    setState(ok ? 'done' : 'error');
  };
  if (state === 'done') return <p role="status">Thanks. We’ll email you once, when {full ? 'there’s room' : 'sign-ups open'}.</p>;
  return (
    <form onSubmit={send} noValidate>
      <h2 className="headline text-[20px]">{full ? 'Pro is full right now.' : 'Sign-ups aren’t open yet.'}</h2>
      <p className="text-ink-60 text-[14px] mt-1">{full ? 'We take a few hotels at a time. Leave your email and we’ll write once, when there’s room.' : 'Leave your email and we’ll write once, when they are.'}</p>
      <label htmlFor="pro-wait" className="sr-only">Email</label>
      <div className="flex flex-col sm:flex-row gap-2.5 mt-4">
        <input id="pro-wait" type="email" autoComplete="email" placeholder="Your email" className="input flex-1" value={email} onChange={(e) => setEmail(e.target.value)} />
        <button type="submit" className="btn btn--primary justify-center" disabled={state === 'busy'}>{state === 'busy' ? 'sending' : 'tell me'}</button>
      </div>
      {state === 'error' && <p className="text-attention text-[13px] mt-2" role="alert">That didn’t send. Check the address, or write to hello@hotelgrader.com.</p>}
    </form>
  );
}

export default function Pro({ price, trialDays }: { price: number; trialDays: number }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const [full, setFull] = useState(false);
  const [me, setMe] = useState<Account | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [name, setName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get('hotel') && q.get('city')) setTarget({ hotel: q.get('hotel')!, city: q.get('city')!, state: q.get('state') || '', pid: q.get('pid') || '' });
    setName(loadUser()?.name ?? '');
    void (async () => {
      // Someone signed in may be let in early (the team, before launch), so ask with their session too.
      const mine = session() ? await call('me').catch(() => null) : null;
      setMe(mine);
      const can = !!mine?.open || !!(await openOffer());
      if (!can) setFull(await proFull());
      setOpen(can);
    })();
  }, []);

  const start = async (s: string, who: string) => {
    if (!target) return;
    await call('start', { ...target, name: who }, s);
    track('pro_trial_start', hotelParams(target));
    window.location.href = '/pro/account/';
  };
  const startSignedIn = async () => {
    if (!agreed) return setMsg('Tick the box to agree to the terms first.');
    if (!name.trim()) return setMsg('Enter your name.');
    setBusy(true); setMsg('');
    try { await start(session(), name.trim()); } catch (err) {
      if (err instanceof SignedOut) setMe(null);
      setMsg((err as Error).message);
    } finally { setBusy(false); }
  };

  if (open === null) return <p className="text-ink-60 text-[14px]">One moment.</p>;
  if (!open) return <><Closed target={target} full={full} /><p className="meta mt-4">Already on Pro? <a href="/pro/account/">Sign in</a>.</p></>;
  if (!target) return (
    <>
      <h2 className="headline text-[20px] mb-4">Which hotel should we watch?</h2>
      <HeroForm inputId="pro-hotel" action="choose" onPick={setTarget} />
      <p className="meta mt-4">Already on Pro? <a href="/pro/account/">Sign in</a>.</p>
    </>
  );
  const terms = (
    <label className="flex items-start gap-2 mt-2 text-[13px] text-ink-60 cursor-pointer">
      <input type="checkbox" checked={agreed} onChange={(e) => { setAgreed(e.target.checked); setMsg(''); }} className="mt-[3px]" />
      <span>I agree to the <a href="/terms/" target="_blank" rel="noopener">terms</a>, and to alert emails about this hotel. I can stop either at any time.</span>
    </label>
  );
  return (
    <>
      <h2 className="headline text-[20px]">Start your free {trialDays} days</h2>
      <p className="text-[14px] mt-1 mb-4"><span className="font-semibold">{target.hotel}</span>{target.city && <span className="text-ink-60">, {[target.city, target.state].filter(Boolean).join(', ')}</span>} <button type="button" className="link text-[13px]" onClick={() => setTarget(null)}>change</button></p>
      {me ? (
        <div className="flex flex-col gap-2">
          <p className="text-[14px] text-ink-60">Signed in as {me.email}. <button type="button" className="link" onClick={() => { keepSession(''); setMe(null); }}>Not you?</button></p>
          <label htmlFor="pro-me" className="text-[13px] font-medium">Name</label>
          <input id="pro-me" className="input w-full" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          {terms}
          {msg && <p className="text-attention text-[13px]" role="alert">{msg}</p>}
          <button type="button" className="btn btn--primary justify-center mt-2" disabled={busy} onClick={startSignedIn}>{busy ? 'one moment' : 'start free'}</button>
        </div>
      ) : (
        <ProSignIn askName name={name} action="start free" blocked={agreed ? '' : 'Tick the box to agree to the terms first.'} onIn={start}>{terms}</ProSignIn>
      )}
      <p className="meta mt-3">No card needed. After {trialDays} days it stops unless you add one: ${price} a month for each hotel, in US dollars, until you cancel.</p>
    </>
  );
}
