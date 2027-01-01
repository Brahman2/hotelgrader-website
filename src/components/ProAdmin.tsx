import { useEffect, useState } from 'react';
import { call, day, Row, usd } from './admin-kit';

// HotelGrader Pro in /admin (docs/pro.md): the switches, the emails and who is on it.

type Status = {
  settings: { live: boolean; open: boolean; billingLive: boolean; capUsd: number; maxHotels: number; sampleSentVersion: string | null; approvedVersion: string | null };
  searches: { left: number; reserve: number; checks: number } | null;
  readiness: { ready: boolean; missing: string[]; warnings: string[] };
  templateVersion: string; stripe: '' | 'test' | 'live'; webhook: boolean; lastRun: { at: string; checked: number; failed: number; alerts: number } | null; spend: { checks: number; searches: number; usd: number };
  watched: number;
  counts: { trial: number; withCard: number; paid: number; pastDue: number; stopped: number };
  subs: { id: string; email: string; hotel: string; city: string; state: string; card: boolean; test: boolean; until: string | null }[];
};
type Email = { kind: string; subject: string; html: string };

export default function ProAdmin() {
  const [s, setS] = useState<Status | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [cap, setCap] = useState('');
  const [max, setMax] = useState('');
  const [emails, setEmails] = useState<Email[]>([]);

  const load = async () => { const r = await call('pro-status'); setS(r); setCap(String(r.settings.capUsd)); setMax(String(r.settings.maxHotels)); };
  useEffect(() => { load().catch((err) => setMsg((err as Error).message)); }, []);
  const act = async (action: string, body: Record<string, unknown> = {}, done = '') => {
    setBusy(true); setMsg('');
    try {
      const r = await call(action, body);
      if (r.emails) setEmails(r.emails);
      setMsg(done);
      await load();
    } catch (err) { setMsg((err as Error).message); } finally { setBusy(false); }
  };

  return (
    <section className="panel p-5">
      <h2 className="headline text-[17px] mb-2">HotelGrader Pro</h2>
      {msg && <p className="text-[14px] mb-2" role="status">{msg}</p>}
      {s && (
        <>
          <Row label="Sign-ups">{s.settings.open ? 'open' : s.settings.live ? 'closed: no new trials. People already on Pro carry on' : 'closed: admins only, and every Pro email goes to the test address'}</Row>
          <Row label="Cards">{s.settings.live && s.settings.billingLive && s.stripe === 'live' ? 'live' : s.stripe === 'test' ? 'test cards, for admins only' : s.stripe === 'live' ? 'off (a live key is set)' : 'off (no Stripe key)'}</Row>
          <Row label="Stripe webhook">{s.webhook ? 'set' : 'not set'}</Row>
          <Row label="Emails">{s.settings.approvedVersion === s.templateVersion ? 'approved' : s.settings.sampleSentVersion === s.templateVersion ? 'sent to you, not approved' : 'not sent to you yet'}</Row>
          <Row label="Hotels on Pro">{s.watched} of {s.settings.maxHotels}{s.watched >= s.settings.maxHotels ? '. Full: new visitors see the waiting list' : ''}</Row>
          <Row label="On trial">{s.counts.trial}</Row>
          <Row label="With a live card">{s.counts.withCard}</Row>
          <Row label="Paying">{s.counts.paid}{s.counts.pastDue ? `, and ${s.counts.pastDue} with a failed payment` : ''}</Row>
          <Row label="Stopped">{s.counts.stopped}</Row>
          <Row label="Last daily run">{s.lastRun ? `${day(s.lastRun.at)}: ${s.lastRun.checked} checked, ${s.lastRun.failed} failed, ${s.lastRun.alerts} alerts` : 'not yet'}</Row>
          <Row label="Checks this month">{s.spend.checks} run, {s.spend.searches} searches, {usd(s.spend.usd)} of {usd(s.settings.capUsd)}</Row>
          <Row label="Search plan">{s.searches ? `${s.searches.left} searches left this month. ${s.searches.reserve} are kept for free report cards, so there’s room for at least ${s.searches.checks} more checks` : 'couldn’t be read'}</Row>
          {[...s.readiness.missing.map((m) => `Before it can open: ${m}.`), ...s.readiness.warnings].map((m) => <p key={m} className="text-[13px] text-ink-60 mt-2">{m}</p>)}

          <div className="flex flex-wrap gap-2 mt-4">
            <button className="btn" disabled={busy} onClick={() => act('pro-preview')}>preview the emails</button>
            <button className="btn" disabled={busy} onClick={() => act('pro-sample', {}, 'Sent to the test address.')}>send them to the test address</button>
            <button className="btn" disabled={busy} onClick={() => act('pro-approve', {}, 'Emails approved.')}>approve the emails</button>
            <button className="btn" disabled={busy} onClick={() => act('pro-run', {}, 'Run started. Only hotels due a check are read.')}>run now</button>
            {s.settings.open
              ? <button className="btn" disabled={busy} onClick={() => { if (confirm('Close sign-ups? No new trials can start. People already on Pro keep their checks, emails and billing.')) void act('pro-live', { on: false }, 'Closed.'); }}>close sign-ups</button>
              : <button className="btn" disabled={busy} onClick={() => { if (confirm('Open Pro? Anyone can start a trial, and Pro emails go to the people who signed up.')) void act('pro-live', { on: true }, 'Pro is open.'); }}>open sign-ups</button>}
            {s.settings.billingLive
              ? <button className="btn" disabled={busy} onClick={() => act('pro-billing', { on: false }, 'New cards are off. Cards already saved are still charged.')}>stop taking cards</button>
              : <button className="btn" disabled={busy} onClick={() => { if (confirm('Take real cards? From now on a subscriber can be charged $199 a month.')) void act('pro-billing', { on: true }, 'Real cards are on.'); }}>take real cards</button>}
          </div>
          <form className="flex items-end gap-2 mt-4" onSubmit={(e) => { e.preventDefault(); void act('pro-cap', { capUsd: Number(cap) }, 'Saved.'); }}>
            <label className="text-[13px]">Spend cap a month ($)<input className="input w-full mt-1" value={cap} onChange={(e) => setCap(e.target.value)} inputMode="decimal" /></label>
            <button className="btn" type="submit" disabled={busy}>save</button>
          </form>
          <form className="flex items-end gap-2 mt-4" onSubmit={(e) => { e.preventDefault(); void act('pro-max', { maxHotels: max.trim() ? Number(max) : null }, 'Saved.'); }}>
            <label className="text-[13px]">Most hotels on Pro<input className="input w-full mt-1" value={max} onChange={(e) => setMax(e.target.value)} inputMode="numeric" /></label>
            <button className="btn" type="submit" disabled={busy}>save</button>
          </form>

          {s.subs.length > 0 && (
            <div className="overflow-x-auto mt-5">
              <table className="w-full text-[13px]">
                <thead><tr className="text-ink-60 text-left"><th className="font-normal py-1">Hotel</th><th className="font-normal">Who</th><th className="font-normal">Status</th><th className="font-normal">Until</th></tr></thead>
                <tbody>{s.subs.map((x) => <tr key={x.id} className="border-t border-edge"><td className="py-1 pr-3">{x.hotel}, {x.city}</td><td className="pr-3">{x.email}</td><td className="pr-3 whitespace-nowrap">{x.state}{x.card ? `, ${x.test ? 'test ' : ''}card` : ''}</td><td className="whitespace-nowrap">{x.until?.slice(0, 10) ?? '–'}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          {emails.map((m) => (
            <details key={m.kind} className="mt-3">
              <summary className="disclose">{m.kind}: {m.subject}</summary>
              <iframe title={m.kind} srcDoc={m.html} sandbox="" className="w-full mt-2 border border-edge rounded" style={{ height: 700, background: '#F5F5F7' }} />
            </details>
          ))}
        </>
      )}
    </section>
  );
}
