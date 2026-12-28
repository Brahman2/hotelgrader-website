import { useCallback, useEffect, useRef, useState } from 'react';
import ProSignIn from './ProSignIn';
import { moneyIn } from '../../shared/locale.mjs';
import { call, keepSession, longDay, session, shortDay, SignedOut, type Account, type Fix, type FixState, type Hotel, type Pass, type Undercut } from '../lib/pro';

// A subscriber's own page: what this week's check found, the fixes they're working through, and their plan.

const STATES: [FixState, string][] = [['todo', 'To do'], ['doing', 'In progress'], ['done', 'Done'], ['skipped', 'Not doing']];
const SEEN: Record<Fix['seen'], string> = {
  open: '', waiting: 'We’ll look again in the next check.', still: 'Marked done, but the latest check still sees it.',
  confirmed: 'The latest check passes.', unread: 'Off the list. The latest check couldn’t read this one.', dropped: 'Off the list: other fixes matter more now.',
};

const UndercutRows = ({ u, money }: { u: Undercut; money: (n: number) => string }) => (
  <div className="py-3 border-b border-edge">
    <p className="font-semibold">{u.channel} is below your own rate{u.weeks > 1 ? `, ${u.weeks} checks in a row` : ''}</p>
    <ul className="text-[14px] text-ink-60 mt-1">
      {u.rows.map((r) => <li key={r.night}>{shortDay(r.night)}{r.nights > 1 ? `, ${r.nights} nights` : ''}: <span className="num">{money(r.rate)}</span> there, <span className="num">{money(r.direct)}</span> on your site{r.nights > 1 && r.per !== 'stay' ? ', a night' : ''}{r.room ? ` (${r.room})` : ''}{r.beforeTax ? ', before taxes and fees' : ''}</li>)}
    </ul>
  </div>
);
const PassRow = ({ p }: { p: Pass }) => (
  <div className="py-3 border-b border-edge">
    <p className="font-semibold">{p.name} passed you on {p.on === 'rating' ? 'Google rating' : 'Google review count'}</p>
    <p className="text-[14px] text-ink-60 mt-1">{p.on === 'rating' ? `${p.now.toFixed(1)} against your ${p.ownNow.toFixed(1)}` : `${p.now.toLocaleString('en-US')} against your ${p.ownNow.toLocaleString('en-US')}`}</p>
  </div>
);

function planLine({ standing: s }: Hotel, price: number): string {
  const day = s.until ? longDay(s.until) : '';
  if (s.state === 'past-due') return 'Your last payment didn’t go through. Update your card and we’ll carry on. We check your hotel for up to three weeks while it’s retried.';
  if (s.state === 'paid') return s.ending ? `Cancelled. Checks and alerts run until ${day}, and you won’t be charged again.` : `$${price} a month. Next charge ${day}.`;
  if (s.state === 'trial' && s.card) return s.ending ? `Cancelled. Your free trial runs until ${day}, and you won’t be charged.` : `Free until ${day}, then $${price} a month until you cancel.`;
  if (s.state === 'trial') return `Free until ${day}. There’s no card on file, so nothing will be charged: checks stop then unless you add one.`;
  return s.state === 'over' ? 'Your free trial is over and the checks have stopped. Nothing was charged.' : 'Cancelled. The checks have stopped.';
}

function HotelPanel({ h, price, act, busy }: { h: Hotel; price: number; act: (action: string, body: Record<string, unknown>) => Promise<void>; busy: boolean }) {
  const [sure, setSure] = useState(false);
  const { standing: s, latest } = h;
  const run = (action: string, body: Record<string, unknown> = {}) => act(action, { key: h.key, ...body });
  const quiet = latest && !latest.undercuts.length && !latest.passes.length;
  const open = h.fixes.filter((f) => ['open', 'waiting', 'still'].includes(f.seen));
  const off = h.fixes.filter((f) => !open.includes(f));
  return (
    <article className="panel p-5 sm:p-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="headline text-[24px]">{h.hotel}</h2>
          <p className="meta mt-1">{[h.city, h.state].filter(Boolean).join(', ')}{latest ? `. Last checked ${longDay(latest.at)}` : ''}</p>
        </div>
        {latest?.letter && <p className="sm:text-right"><span className={`grade text-[40px] grade--${latest.letter[0].toLowerCase()}`}>{latest.letter}</span><span className="meta block mt-1">{latest.score} out of 100{latest.rank ? `, ${latest.rank.place} of ${latest.rank.total} nearby on rating` : ''}</span></p>}
      </header>

      <section className="mt-7">
        <h3 className="label label--ink mb-1">This week</h3>
        {h.problem && <p className="text-[14px] text-attention">{{ conflict: 'We found two different hotels under this name, so we stopped. Write to hello@hotelgrader.com and we’ll sort it out.', limited: 'We couldn’t run the last check. We’ll try again tomorrow.', 'not-found': 'Google’s hotel search didn’t answer for this hotel. We’ll try again tomorrow.', queued: latest ? 'This week’s check is running late. It’s in the queue, and we try every day.' : 'Your first check is waiting in the queue. We try every day, and you don’t need to do anything.' }[h.problem]}</p>}
        {!latest && !h.problem && <p className="text-[14px] text-ink-60">{s.access ? 'The first check is running. It takes a few minutes: refresh this page then.' : 'No check ran.'}</p>}
        {latest?.undercuts.map((u) => <UndercutRows money={moneyIn(latest.currency)} key={u.channel} u={u} />)}
        {latest?.passes.map((p) => <PassRow key={p.name} p={p} />)}
        {quiet && <p className="text-[14px] text-ink-60">{latest.compared ? 'No booking site was below your own rate on the stays we could compare' : 'We couldn’t compare your own rate with a booking site’s this time'}{h.history.length > 1 ? ', and no nearby hotel passed you.' : '. We’ll compare you with nearby hotels from the next check on.'}</p>}
      </section>

      {h.fixes.length > 0 && (
        <section className="mt-7">
          <h3 className="label label--ink mb-1">Fixes</h3>
          {open.map((f) => (
            <div key={f.id} className="py-3 border-b border-edge grid sm:grid-cols-[minmax(0,1fr)_150px] gap-3">
              <details>
                <summary className="cursor-pointer list-none flex justify-between gap-3 font-medium">{f.title}</summary>
                <p className="text-[14px] text-ink-60 mt-2">{f.evidence}</p>
                <p className="text-[14px] mt-2">{f.next}{f.owner && <span className="text-ink-60"> ({f.owner})</span>}</p>
              </details>
              <div>
                <select aria-label={`Where “${f.title}” stands`} className="input w-full !py-2 text-[14px]" value={f.state} disabled={busy} onChange={(e) => run('fix', { fix: f.id, state: e.target.value })}>
                  {STATES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </select>
                {SEEN[f.seen] && <p className={`text-[12px] mt-1 ${f.seen === 'still' ? 'text-attention' : 'text-ink-60'}`}>{SEEN[f.seen]}</p>}
              </div>
            </div>
          ))}
          {off.length > 0 && (
            <details className="mt-3">
              <summary className="disclose">{off.length} off the list</summary>
              <ul className="text-[14px] mt-2 grid gap-2">{off.map((f) => <li key={f.id}>{f.title} <span className="text-ink-60">{SEEN[f.seen]}</span></li>)}</ul>
            </details>
          )}
        </section>
      )}

      {h.history.length > 1 && (
        <details className="mt-7">
          <summary className="disclose">Earlier checks</summary>
          <table className="w-full text-[14px] mt-2">
            <thead><tr className="text-ink-60 text-left"><th className="font-normal py-1">Date</th><th className="font-normal">Grade</th><th className="font-normal">Below your rate</th></tr></thead>
            <tbody>{h.history.map((c) => <tr key={c.at} className="border-t border-edge"><td className="py-1.5">{longDay(c.at)}</td><td>{c.letter ? `${c.letter} (${c.score})` : 'not graded'}</td><td>{c.undercuts.join(', ') || 'none seen'}</td></tr>)}</tbody>
          </table>
        </details>
      )}

      <section className="mt-7 pt-6 border-t border-edge">
        <h3 className="label label--ink mb-1">Plan</h3>
        <p className="text-[14px]">{planLine(h, price)}</p>
        {h.cards === 'test' && <p className="meta mt-1">Test mode: use Stripe’s test cards. No money moves.</p>}
        {!s.card && !h.cards && <p className="meta mt-1">We aren’t taking cards yet. We’ll email you before your trial ends.</p>}
        <div className="flex flex-wrap items-center gap-3 mt-4">
          {!s.card && h.cards && <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => run('checkout')}>{s.state === 'trial' ? 'add a card' : `restart at $${price} a month`}</button>}
          {s.card && h.cards && <button type="button" className={`btn btn--sm ${s.state === 'past-due' ? 'btn--primary' : ''}`} disabled={busy} onClick={() => run('portal')}>card and invoices</button>}
          {(s.resumable || (s.card && s.ending)) && <button type="button" className="btn btn--sm" disabled={busy} onClick={() => run('resume')}>{s.card ? 'keep Pro' : 'carry on with the free trial'}</button>}
          {(s.access || s.card) && !(s.card && s.ending) && !sure && <button type="button" className="btn btn--sm" disabled={busy} onClick={() => setSure(true)}>{s.card ? 'cancel Pro' : 'end the trial'}</button>}
        </div>
        {sure && (
          <div className="mt-4 text-[14px]" role="group" aria-label="Confirm">
            <p>{s.state === 'past-due' ? 'This cancels Pro and stops the checks now.' : s.card ? `Checks and alerts run until ${longDay(s.until!)}, then stop. You won’t be charged again.` : 'This stops the checks and alerts now. You can carry on again until the trial’s last day.'}</p>
            <div className="flex gap-3 mt-3">
              <button type="button" className="btn btn--sm" disabled={busy} onClick={async () => { await run('cancel'); setSure(false); }}>{s.card ? 'yes, cancel' : 'yes, end it'}</button>
              <button type="button" className="btn btn--sm" onClick={() => setSure(false)}>go back</button>
            </div>
          </div>
        )}
        <label className="flex items-center gap-2 mt-5 text-[14px] cursor-pointer"><input type="checkbox" checked={h.alerts} disabled={busy} onChange={(e) => run('alerts', { on: e.target.checked })} />Email me when a check finds something</label>
      </section>
    </article>
  );
}

export default function ProAccount() {
  const [me, setMe] = useState<Account | null>(null);
  const [inside, setInside] = useState(() => !!session());
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const once = useRef(false);

  const act = useCallback(async (action: string, body: Record<string, unknown> = {}, as?: string) => {
    setBusy(true); setMsg('');
    try {
      const got = await call<Account & { url?: string }>(action, body, as);
      if (got.url) { window.location.href = got.url; return; }
      setMe(got); setInside(true);
    } catch (err) {
      if (err instanceof SignedOut) { setMe(null); setInside(false); }
      setMsg((err as Error).message);
    } finally { setBusy(false); }
  }, []);

  const load = useCallback(async (as?: string) => {
    // Back from Stripe's page: read the card in, then take its id out of the address.
    const url = new URL(window.location.href);
    const card = url.searchParams.get('card');
    await act(card ? 'card-saved' : 'me', card ? { session: card } : {}, as);
    if (card) { url.searchParams.delete('card'); window.history.replaceState(null, '', url); }
  }, [act]);
  useEffect(() => { if (inside && !once.current) { once.current = true; void load(); } }, [inside, load]);

  if (!inside) return (
    <div className="panel p-6 max-w-[440px]">
      <h1 className="headline text-[24px] mb-1">Your Pro page</h1>
      <p className="text-ink-60 text-[14px] mb-4">Sign in with the email address you started Pro with.</p>
      <ProSignIn action="sign in" onIn={async (s) => { once.current = true; await load(s); }} />
      {msg && <p className="text-[13px] mt-3" role="status">{msg}</p>}
    </div>
  );
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="headline text-[32px]">Your Pro page</h1>
        {me && <p className="meta">{me.email} · <button type="button" className="link" onClick={() => { keepSession(''); setMe(null); setInside(false); }}>sign out</button></p>}
      </div>
      {msg && <p className="text-attention" role="alert">{msg}</p>}
      {!me && !msg && <p className="text-ink-60">One moment.</p>}
      {me?.hotels.length === 0 && <div className="panel p-6"><p>No hotel on this account yet.</p><a href="/pro/#start" className="btn btn--primary mt-4">start with one</a></div>}
      {me?.hotels.map((h) => <HotelPanel key={h.key} h={h} price={me.price} act={act} busy={busy} />)}
      {!!me?.hotels.length && me.open && <p><a href="/pro/#start">Add another hotel</a></p>}
    </div>
  );
}
