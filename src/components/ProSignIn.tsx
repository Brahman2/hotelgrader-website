import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { call, keepSession } from '../lib/pro';

// An emailed 6-digit code, for starting Pro and for coming back to it. `children` sits above the button on the
// first step: the terms, when there are any to agree to.

export default function ProSignIn({ askName = false, email: known = '', name: knownName = '', action, blocked = '', onIn, children }: {
  askName?: boolean; email?: string; name?: string;
  /** What the last button does. */
  action: string;
  /** Why the code can't be asked for yet, or ''. */
  blocked?: string;
  onIn: (session: string, name: string) => Promise<void>;
  children?: ReactNode;
}) {
  const [name, setName] = useState(knownName);
  const [email, setEmail] = useState(known);
  const [token, setToken] = useState('');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const passed = useRef(''); // a code works once, so if the step after it fails, trying again must not send it twice
  useEffect(() => { if (token) codeRef.current?.focus(); }, [token]);

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (askName && !name.trim()) return setMsg('Enter your name.');
    if (blocked) return setMsg(blocked);
    setBusy(true); setMsg('');
    try {
      const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
      setToken((await call<{ token: string }>('send-code', { name, email, theme })).token);
      setCode(''); passed.current = '';
    } catch (err) { setMsg((err as Error).message); } finally { setBusy(false); }
  };
  const verify = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg('');
    try {
      if (!passed.current) {
        passed.current = (await call<{ session: string }>('verify', { email, token, code })).session;
        keepSession(passed.current);
      }
      await onIn(passed.current, name.trim());
    } catch (err) { setMsg((err as Error).message); } finally { setBusy(false); }
  };

  return !token ? (
    <form onSubmit={send} className="flex flex-col gap-2" noValidate>
      {askName && <><label htmlFor="pro-name" className="text-[13px] font-medium">Name</label>
        <input id="pro-name" className="input w-full" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></>}
      <label htmlFor="pro-email" className="text-[13px] font-medium mt-1">Email</label>
      <input id="pro-email" type="email" className="input w-full" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      {children}
      {msg && <p className="text-attention text-[13px]" role="alert">{msg}</p>}
      <button type="submit" disabled={busy} className="btn btn--primary justify-center mt-2">{busy ? 'sending' : 'email me a code'}</button>
    </form>
  ) : (
    <form onSubmit={verify} className="flex flex-col gap-2" noValidate>
      <p className="text-ink-60 text-[14px]">We sent a 6-digit code to <span className="text-ink">{email.trim().toLowerCase()}</span>. It works for 10 minutes.</p>
      <label htmlFor="pro-code" className="text-[13px] font-medium mt-1">Code</label>
      <input ref={codeRef} id="pro-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="input w-full num text-[20px] tracking-[0.3em]" value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setMsg(''); }} />
      {msg && <p className="text-attention text-[13px]" role="alert">{msg}</p>}
      <button type="submit" disabled={busy || code.length !== 6} className="btn btn--primary justify-center mt-2">{busy ? 'one moment' : action}</button>
      <p className="meta mt-1"><button type="button" className="link" disabled={busy} onClick={() => send()}>Send a new code</button> or <button type="button" className="link" onClick={() => { setToken(''); setMsg(''); }}>use a different email</button></p>
    </form>
  );
}
