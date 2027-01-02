import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { assess, MIN_COVERAGE, ofLow, type Assessment, type Check, type FunctionResult, type OwnerKey, type ParityRow, type Priority, type Terms } from '../../shared/assess.mjs';
import { OWNERS } from '../../shared/checks.mjs';
import { fixKit, type Kit } from '../../shared/fixkit.mjs';
import { moneyIn, parityChannels } from '../../shared/locale.mjs';
import { facePhoto } from '../../shared/photos.mjs';
import { gradeTone, type Audit } from '../lib/hg';
import { askForAudit, loadUser, sendCorrection, sendFeedback, type Verdict } from '../lib/verify';
import { track } from '../lib/track';
import { MarketScatter, Ring, toneFor, type MarketPoint } from './Charts';
import Scanner, { type Blip } from './Scanner';
import type { LatLon } from '../lib/geo';

// The report, in the order a general manager needs it:
//   1. the 30-second version: which hotel, the grade and how sure we are, where it stands, three things to do,
//   2. every recommendation, with who does it and what done looks like,
//   3. a note ready to send to each of those people,
//   4. every check we ran, part by part, with that part's charts,
//   5. how the grade works, what we couldn't see, and corrections.
// On a wide screen a sidebar keeps the grade and every part's score in view.
// ?for=<owner> shows one person their own items and nothing else (ForView).
// All of it comes from assess() in shared/assess.mjs, which scores only what
// the scan observed.

const SITE = 'https://hotelgrader.com';

export interface MarketView {
  center: LatLon | null;
  located: boolean;
  approximate: boolean;
  blips: Blip[];
  rivals: { n: number; name: string }[];
}

/** The post text for the optional LinkedIn share. It never includes the grade. */
export function shareText(audit: Audit, a: Assessment): string {
  const lead = a.choice?.rows.find((r) => r.you);
  const better = a.choice ? a.choice.rows.filter((r) => !r.you && r.rating != null && lead?.rating != null && r.rating > lead.rating).length : 1;
  return a.choice && better === 0 && lead?.rating != null
    ? `${audit.hotelName} has the top Google rating among the ${a.choice.peers} hotels we were compared with. I just ran our free report card on hotelgrader, which grades a hotel’s online presence. See how your hotel scores: ${SITE}`
    : `I just graded my hotel’s online presence on hotelgrader. It’s free and takes two minutes. What does yours get? ${SITE}`;
}

const pct = (n: number) => `${Math.round(n * 100)}%`;
// The API stamps scans in UTC without a zone marker; add it so the date is right locally.
function day(stamp?: string | null): string {
  if (!stamp) return '';
  const d = new Date(/^\d{4}-\d\d-\d\d$/.test(stamp) ? `${stamp}T12:00:00` : /(?:Z|[+-]\d\d:?\d\d)$/i.test(stamp) ? stamp : `${stamp}Z`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function Grade({ letter, className }: { letter: string; className: string }) {
  return (
    <span className={`grade ${gradeTone(letter)} tabular ${className}`}>
      {letter.charAt(0)}
      <span className="grade-mod">{letter.slice(1)}</span>
    </span>
  );
}

/** `fold`: on a phone the section is one line until it's tapped. The checks above it already say what we found. */
function Section({ id, title, kicker, fold = false, children }: { id?: string; title: string; kicker?: string; fold?: boolean; children: ReactNode }) {
  const [phone] = useState(() => window.matchMedia('(max-width: 639px)').matches);
  const why = kicker && <p className="text-ink-60 text-[13.5px] mt-1 max-w-[72ch]">{kicker}</p>;
  if (fold && phone) {
    return (
      <section id={id} className="px-5 border-t border-edge scroll-mt-20">
        <details>
          <summary className="disclose justify-between w-full py-3.5"><h2 className="label label--ink">{title}</h2></summary>
          <div className="pb-7"><div className="mb-5">{why}</div>{children}</div>
        </details>
      </section>
    );
  }
  return (
    <section id={id} className="px-5 sm:px-8 py-7 border-t border-edge scroll-mt-20">
      <div className="mb-5">
        <h2 className="label label--ink">{title}</h2>
        {why}
      </div>
      {children}
    </section>
  );
}

/** A link to something folded away opens it on the way there. */
function useUnfold() {
  useEffect(() => {
    const show = (hash: string) => {
      const el = hash.length > 1 ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
      if (!el) return;
      const folds: HTMLDetailsElement[] = [];
      const own = el.querySelector<HTMLDetailsElement>(':scope > details');
      if (own && el.tagName === 'SECTION') folds.push(own);
      for (let d = el.closest('details'); d; d = d.parentElement?.closest('details') ?? null) folds.push(d);
      if (!folds.some((d) => !d.open)) return;
      folds.forEach((d) => { d.open = true; });
      el.scrollIntoView();
    };
    const click = (e: MouseEvent) => { const link = (e.target as Element | null)?.closest?.('a[href^="#"]'); if (link) setTimeout(() => show(link.getAttribute('href') ?? '')); };
    show(window.location.hash);
    document.addEventListener('click', click);
    return () => document.removeEventListener('click', click);
  }, []);
}

/** Where the grade's 100 points sit, how much of each was seen, and how it scored. */
function ImportanceBar({ fns }: { fns: FunctionResult[] }) {
  return (
    <div>
      <div className="flex gap-[2px] h-[30px]" role="img"
        aria-label={`The grade by importance: ${fns.map((f) => `${f.name} ${f.weight} points, ${f.score == null ? 'not observed' : `scored ${f.score}, ${pct(f.coverage)} observed`}`).join('; ')}`}>
        {fns.map((f) => (
          <div key={f.key} className="relative hatch min-w-[3px]" style={{ flexGrow: f.weight, flexBasis: 0 }} title={`${f.name}: ${f.weight} points. ${f.score == null ? 'Not observed.' : `${f.score} out of 100 on the ${pct(f.coverage)} we could see.`}`}>
            <div className={`absolute inset-y-0 left-0 ${toneFor(f.score)}`} style={{ width: pct(f.coverage), background: 'currentColor' }} />
          </div>
        ))}
      </div>
      <div className="flex gap-[2px] mt-1.5">
        {fns.map((f) => (
          <div key={f.key} className="meta truncate text-[10.5px] leading-tight" style={{ flexGrow: f.weight, flexBasis: 0, minWidth: 0 }}>
            {f.weight >= 8 ? f.short : ''}
          </div>
        ))}
      </div>
      <p className="meta mt-2.5">
        Each block is one part of the grade, sized by how much it matters. Colour is how it scored. The hatched part is what a public scan couldn’t see, and it neither helps nor hurts the grade.
      </p>
    </div>
  );
}

/** The hotel on screen, for the feedback controls inside the report. */
const Hotel = createContext({ hotel: '', city: '', state: '', version: '' });

const EFFORT: Record<Priority['effortSize'], string> = { S: 'Small', M: 'Medium', L: 'Large' };
const SURE: Record<Priority['confidence'], string> = { Confirmed: 'Confirmed', Likely: 'Likely', 'Needs checking': 'Check first' };
const SEEN: Record<Priority['reliability'], string> = { direct: 'Read directly', sampled: 'Sampled, not every date', ai: 'Estimated by AI' };
/** The owner inside a sentence: "the note for your website provider". */
const TO: Record<OwnerKey, string> = {
  gm: 'the general manager', revenue: 'your revenue manager', marketing: 'marketing',
  web: 'your website provider', engine: 'your booking-engine provider', brand: 'your brand',
};
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five'];
const things = (n: number) => `${WORDS[n] ?? n} ${n === 1 ? 'thing' : 'things'}`;
/** The same test assess() counts with, so a part's number and the total can't disagree. */
const toWork = (c: Check) => (c.max > 0 || !!c.deducts) && c.earned != null && c.earned < 0.85;

/** Copies text and says so for two seconds. Resolves false when the browser won't allow it. */
function useCopy(): [boolean, (text: string) => Promise<boolean>] {
  const [done, setDone] = useState(false);
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); } catch { return false; }
    setDone(true);
    setTimeout(() => setDone(false), 2000);
    return true;
  };
  return [done, copy];
}

const Owner = ({ id }: { id: OwnerKey }) => <span className="tag">{OWNERS[id]}</span>;

/** A label and its text: side by side on a wide screen, stacked on a phone. */
function Fact({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[104px_1fr] gap-x-4">
      <dt className="meta sm:pt-[2px]">{k}</dt>
      <dd className="m-0 text-[14px] min-w-0">{children}</dd>
    </div>
  );
}

const VERDICTS: [Verdict, string][] = [['wrong', 'It’s wrong'], ['intentional', 'It’s intentional'], ['fixed', 'We’ve fixed it']];

/** "This is wrong", on every recommendation and every check. Opens in place and goes to a person. */
function Wrong({ finding }: { finding: string }) {
  const hotel = useContext(Hotel);
  const id = useId();
  const [state, setState] = useState<'closed' | 'open' | 'busy' | 'sent' | 'error'>('closed');
  const [verdict, setVerdict] = useState<Verdict>('wrong');
  const [note, setNote] = useState('');
  // The form goes away with whatever had the keyboard's focus in it, so focus lands on what takes its place.
  const wasOpen = useRef(false);
  const land = (el: HTMLElement | null) => { if (el && wasOpen.current) { wasOpen.current = false; el.focus(); } };
  if (state === 'sent') {
    return (
      <p ref={land} tabIndex={-1} className="basis-full text-[13.5px] text-ink-60 no-print outline-none" role="status">
        {verdict === 'fixed' ? 'Good to hear. Readings refresh once a day, so check again tomorrow to see it clear.' : 'Thanks. A person reads every one of these.'}
      </p>
    );
  }
  if (state === 'closed') return <button ref={land} type="button" className="quiet-link no-print" onClick={() => { wasOpen.current = true; setState('open'); }}>This is wrong</button>;
  return (
    <form className="basis-full max-w-[520px] border border-edge-strong rounded p-4 no-print" onSubmit={async (e) => {
      e.preventDefault();
      setState('busy');
      const ok = await sendFeedback(hotel, finding, verdict, note.trim());
      if (ok) track('feedback_sent', { finding, verdict });
      setState(ok ? 'sent' : 'error');
    }}>
      <fieldset className="border-0 m-0 p-0 min-w-0">
        <legend className="text-[13.5px] font-medium p-0">What should we know?</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-1 mt-1.5">
          {VERDICTS.map(([v, text], i) => (
            <label key={v} className="inline-flex items-center gap-2 py-1 text-[13.5px] cursor-pointer">
              <input type="radio" name={id} checked={verdict === v} autoFocus={i === 0} onChange={() => setVerdict(v)} />{text}
            </label>
          ))}
        </div>
      </fieldset>
      <label htmlFor={`${id}-note`} className="block text-[13.5px] font-medium mt-3 mb-1.5">Anything to add? <span className="text-ink-60 font-normal">(optional)</span></label>
      <textarea id={`${id}-note`} rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className="input w-full !py-2.5 !px-3 text-[14px]" />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-3">
        <button type="submit" className="btn btn--sm" disabled={state === 'busy'}>{state === 'busy' ? 'Sending' : 'Send'}</button>
        <button type="button" className="quiet-link" onClick={() => setState('closed')}>Cancel</button>
        {state === 'error' && <span className="text-attention text-[13px]" role="alert">That didn’t send. Try again in a minute, or email hello@hotelgrader.com.</span>}
      </div>
    </form>
  );
}

/** One recommendation: who does it, what we saw, what done looks like. The reasoning is one tap away. */
function PriorityCard({ p, n, kit }: { p: Priority; n: number; kit?: Kit }) {
  const [copied, copy] = useCopy();
  return (
    <li id={`fix-${p.id}`} className="fix py-6 first:pt-0 grid grid-cols-[24px_1fr] sm:grid-cols-[34px_1fr] gap-x-2 sm:gap-x-3 scroll-mt-20">
      <span className="num text-[18px] sm:text-[22px] leading-none text-ink-40 pt-1">{n}</span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-2">
          <Owner id={p.ownerKey} />
          {p.type === 'operations' && <span className="meta">About the stay itself</span>}
        </div>
        <h3 className="font-semibold text-[17px] leading-snug">{p.title}</h3>
        <dl className="m-0 mt-2.5 space-y-2">
          <Fact k="What we saw">{p.evidence}</Fact>
          <Fact k="Done when">{p.outcome}</Fact>
        </dl>
        <p className="meta mt-3">{p.graded === false ? 'Not part of the grade' : p.points >= 0.95 ? `Worth about ${Math.round(p.points)} ${Math.round(p.points) === 1 ? 'point' : 'points'} of the grade` : 'Worth under a point of the grade'} · Effort: {EFFORT[p.effortSize]} · {SURE[p.confidence]}</p>
        <details className="mt-3" onToggle={(e) => { const d = e.currentTarget; if (d.open && !d.dataset.printing) track('recommendation_open', { id: p.id }); }}>
          <summary className="disclose">Show the evidence</summary>
          <dl className="m-0 mt-2.5 space-y-2 text-ink-60">
            <Fact k="Why it matters">{p.why}</Fact>
            <Fact k="Check it yourself">{p.proof}</Fact>
            <Fact k="How we saw it">{SEEN[p.reliability]}</Fact>
          </dl>
        </details>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 mt-4 no-print">
          {kit && (
            <button type="button" className="btn btn--sm" onClick={async () => {
              track('kit_copy', { id: kit.id });
              if (!(await copy(kit.body))) window.location.hash = `note-${kit.id}`; // the note itself, to copy by hand
            }}>{copied ? 'Copied. Paste it into an email.' : `Copy the note for ${TO[p.ownerKey]}`}</button>
          )}
          <Wrong finding={p.id} />
        </div>
      </div>
    </li>
  );
}

/** Code for the website provider. Folded away in the GM's report, laid open on the provider's own page. */
function Code({ c, open = false, onCopy }: { c: { title: string; note: string; text: string }; open?: boolean; onCopy: () => void }) {
  const [copied, copy] = useCopy();
  // Long lines wrap, so the block never scrolls inside the page.
  const code = <pre className="code mt-3"><code>{c.text}</code></pre>;
  return (
    <div className="mt-5">
      <h3 className="text-[14.5px]">{c.title}</h3>
      {c.note && <p className="text-ink-60 text-[13.5px] mt-1 max-w-[76ch]">{c.note}</p>}
      {open && code}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-3 no-print">
        <button type="button" className="btn btn--sm" onClick={() => { onCopy(); void copy(c.text); }}>{copied ? 'Copied' : 'Copy the code'}</button>
      </div>
      {!open && <details className="mt-2"><summary className="disclose">See the code</summary>{code}</details>}
    </div>
  );
}

/** A note ready to send. The mail link opens the reader's own mail app with the note in it: we never send. */
function Note({ kit }: { kit: Kit }) {
  const [copied, copy] = useCopy();
  const mail = `mailto:?subject=${encodeURIComponent(kit.subject)}&body=${encodeURIComponent(kit.body.replace(/\r?\n/g, '\r\n'))}`;
  return (
    <li id={`note-${kit.id}`} className="py-6 first:pt-0 last:pb-0 scroll-mt-20">
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0 flex-1 basis-[260px]">
          <h3 className="font-semibold text-[16.5px]">{kit.to}</h3>
          <ul className="list-none m-0 p-0 mt-1.5 space-y-1 text-[14px] text-ink-60">
            {kit.covers.map((c, i) => <li key={i} className="grid grid-cols-[14px_1fr]"><span aria-hidden="true">–</span>{c}</li>)}
          </ul>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button type="button" className="btn btn--sm btn--primary" onClick={() => { track('kit_copy', { id: kit.id }); void copy(kit.body); }}>{copied ? 'Copied' : 'Copy the note'}</button>
          <a className="btn btn--sm" href={mail} onClick={() => track('kit_email', { id: kit.id })}>Open in my email</a>
        </div>
      </div>
      <details className="mt-3">
        <summary className="disclose">Read the note</summary>
        <div className="mt-3 border border-edge-strong rounded px-4 py-3.5 text-[13.5px] max-w-[76ch] [overflow-wrap:anywhere]">
          <p className="font-medium pb-2.5 mb-2.5 border-b border-edge">{kit.subject}</p>
          <p className="whitespace-pre-wrap">{kit.body}</p>
        </div>
      </details>
      {(kit.code ?? []).map((c) => <Code key={c.title} c={c} onCopy={() => track('kit_copy', { id: `${kit.id}-code` })} />)}
    </li>
  );
}

function Notes({ kits }: { kits: Kit[] }) {
  if (!kits.length) return null;
  return (
    <article className="panel overflow-hidden no-print">
      <section id="notes" className="px-5 sm:px-8 py-7 scroll-mt-20">
        <h2 className="label label--ink">Hand it to the right person</h2>
        <p className="text-ink-60 text-[13.5px] mt-1 mb-6 max-w-[72ch]">One note for each person, written from what we saw. Copy it, or open it in your own email and send it yourself. Nothing is sent from here.</p>
        <ul className="list-none m-0 p-0 divide-y divide-[var(--edge)]">{kits.map((k) => <Note key={k.id} kit={k} />)}</ul>
      </section>
    </article>
  );
}

const pos = (v: number, r: { low: number; high: number }) => Math.max(0, Math.min(99, ((v - r.low) / Math.max(1, r.high - r.low)) * 100));

function Choice({ a, audit, market }: { a: Assessment; audit: Audit; market: MarketView }) {
  const money = moneyIn(a.currency);
  const c = a.choice;
  // Best guest rating first, this hotel ahead of any it ties with, as its rank counts them. A hotel's place
  // in this list is also its number on the map and in the chart.
  const rows = useMemo(() => [...(c?.rows ?? [])].sort((x, y) => ((y.rating ?? 0) - (x.rating ?? 0)) || (Number(y.you) - Number(x.you)) || ((y.reviews ?? 0) - (x.reviews ?? 0))), [c]);
  const blips = useMemo(() => market.blips.flatMap((b) => { const i = rows.findIndex((r) => !r.you && r.name === b.name); return i < 0 ? [] : [{ ...b, n: i + 1 }]; }), [market.blips, rows]);
  if (!c) return null;
  const plotted = new Set(blips.map((b) => b.n));
  const you = c.rows.find((r) => r.you);
  const points: MarketPoint[] = you?.rating != null && you.reviews
    ? rows.flatMap((r, i) => (r.rating != null && r.reviews != null ? [{ label: r.you ? 'you' : String(i + 1), name: r.name, rating: r.rating, reviews: r.reviews, you: r.you }] : []))
    : [];
  const more = c.ranks?.of ? c.ranks.of - rows.length : 0;
  return (
    <Section fold id="choice" title="How you compare for a guest choosing"
      kicker="A separate question from the grade. A hotel can have a strong online presence and still lose a guest on price, room or location.">
      <p className="headline text-[19px] sm:text-[22px] max-w-[60ch]">{c.verdict}</p>
      {c.ranks?.of ? (
        <p className="meta mt-2">
          In this set of {c.ranks.of}: {[c.ranks.rating != null ? `#${c.ranks.rating} on guest rating` : '', c.ranks.reviews != null ? `#${c.ranks.reviews} on review count` : '', c.ranks.price != null ? `#${c.ranks.price} on price, lowest first` : ''].filter(Boolean).join(' · ')}{c.confidence ? ` · ${c.confidence} confidence` : ''}
        </p>
      ) : null}
      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,300px)_1fr] gap-8 items-start mt-6">
        <Scanner center={market.center} blips={blips} scanning={false} hotel={audit.hotelName} approximate={market.approximate} />
        <div className="min-w-0">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="meta text-left">
                <th className="font-normal py-1.5 w-8"><span className="sr-only">number on the map</span></th>
                <th className="font-normal py-1.5">hotel</th>
                <th className="font-normal py-1.5 text-right">Google rating</th>
                <th className="font-normal py-1.5 text-right hidden sm:table-cell">reviews</th>
                <th className="font-normal py-1.5 text-right">rate</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.name} className={`border-t border-edge align-top ${r.you ? 'bg-[var(--accent-soft)]' : ''}`}>
                  <td className="py-2 pl-1">{r.you ? <span className="scanner-key scanner-key--home" /> : <span className="scanner-key">{i + 1}</span>}</td>
                  <td className={`py-2 pr-2 ${r.you ? 'font-semibold' : ''}`}>{r.name}{!r.you && !plotted.has(i + 1) && market.located && <span className="text-ink-40"> (not on map)</span>}{!r.you && r.why ? <span className="block text-[12px] text-ink-40 font-normal">{r.why}</span> : null}</td>
                  <td className={`py-2 text-right num ${r.you ? 'font-semibold' : ''}`}>{r.rating != null ? r.rating.toFixed(1) : 'n/a'}</td>
                  <td className="py-2 text-right num text-ink-60 hidden sm:table-cell">{r.reviews != null ? r.reviews.toLocaleString('en-US') : 'n/a'}</td>
                  <td className="py-2 pl-2 pr-1 text-right num">
                    {r.rate != null ? money(r.rate) : <span className="text-ink-40">not read</span>}
                    {r.rate != null && r.rateNote && r.rateNote !== 'lowest shown' && <span className="block text-[11.5px] text-ink-40 font-normal">{r.rateNote}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="meta mt-2">
            {more > 0 && `The closest ${rows.length - 1} of the ${c.ranks!.of! - 1} hotels compared. `}Not the hotels you lose bookings to? <a className="link" href="#correct">Tell us</a>.
          </p>
          {c.area && c.area.own != null && (
            <div className="mt-4">
              <div className="meta mb-1.5">Lowest rate shown that night, across {c.area.count} hotels near you</div>
              <div className="relative h-[10px] bg-edge" aria-hidden="true">
                <span className="absolute top-[-3px] h-[16px] w-[2px] bg-ink-40" style={{ left: `${pos(c.area.median, c.area)}%` }} />
                <span className="absolute top-[-4px] h-[18px] w-[4px]" style={{ left: `${pos(c.area.own, c.area)}%`, background: 'var(--accent)' }} />
              </div>
              <div className="flex justify-between text-[12px] text-ink-60 mt-1.5 num">
                <span>{money(c.area.low)}</span>
                <span>you {money(c.area.own)} · middle of the range {money(c.area.median)}</span>
                <span>{money(c.area.high)}</span>
              </div>
            </div>
          )}
          {points.length >= 3 && <div className="mt-5 max-w-[420px]"><MarketScatter points={points} /></div>}
        </div>
      </div>
      <details className="mt-6">
        <summary className="disclose">How these hotels were chosen, and what we compared</summary>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-4 text-[13.5px]">
        <div>
          <div className="meta mb-1.5">The trip</div>
          <p className="text-ink-60">{c.scenario}</p>
        </div>
        <div>
          <div className="meta mb-1.5">Compared</div>
          <p className="text-ink-60">{c.compared.join('. ')}.</p>
          <div className="meta mb-1.5 mt-3">Not compared yet</div>
          <p className="text-ink-60">{c.notCompared.join('. ')}.</p>
        </div>
        <div>
          <div className="meta mb-1.5">Why these hotels</div>
          <p className="text-ink-60">
            {c.basis === 'same-class' ? `Hotels Google lists near you in your star class, give or take half a star${c.radiusKm ? `, within ${c.radiusKm} km` : ''}, priced close to you for the same night. `
              : c.basis === 'near-class' ? `Too few hotels matched your class and rate closely, so these are within one star of your class${c.radiusKm ? `, within ${c.radiusKm} km` : ', nearest first'}. `
                : c.basis === 'nearby' ? `Google doesn’t list a star class for your hotel, so these are the hotels nearest to you on price and distance. `
                  : c.setSize ? `Our model picked these ${c.peers} from ${c.setSize} hotels near you that it placed in a similar class. ` : 'Our model picked these from hotels near you. '}
            {c.confidence ? `Ranked on price, distance, type (resort, beachfront, all-suite, extended stay, branded) and amenities. Confidence in this set: ${c.confidence}. ` : ''}
            Nearby isn’t the same as comparable.
          </p>
        </div>
        </div>
      </details>
    </Section>
  );
}

/** What the kinds of stay are called in a table. */
const KIND: Record<string, string> = { later: 'booked ahead' };

/** One seller's cancellation terms and its taxes and fees, for one stay. */
function TermsCell({ t, differs = [] }: { t: Terms; differs?: string[] }) {
  return (
    <>
      <span className={differs.includes('cancel') || differs.includes('deadline') ? 'grade--c' : t.free == null ? 'text-ink-40' : ''}>{t.free == null ? 'cancellation not stated' : t.free ? `free cancellation${t.by ? ` until ${t.by}` : ''}` : 'no free cancellation'}</span>
      <span className={`block text-[12px] ${differs.includes('fees') ? 'grade--c' : 'text-ink-40'}`}>{t.fees == null ? 'taxes and fees not stated' : `taxes and fees add ${Math.round(t.fees * 100)}%`}</span>
    </>
  );
}

function Prices({ a }: { a: Assessment }) {
  const money = moneyIn(a.currency);
  const p = a.prices;
  if (!p) return null;
  const max = Math.max(...p.rows.map((r) => r.rate));
  const par = p.parity;
  const sites = par?.channels ?? parityChannels(a.country);
  const pn = (par?.nights ?? []).slice(0, 3);
  const stays = pn.length === 2 ? 'two' : 'three';
  const tn = p.terms?.nights ?? [];
  const pct = (d?: number) => `${Math.round(Math.abs(d ?? 0) * 100)}%`;
  const broken = (par?.nights ?? []).flatMap((n) => n.channels.filter((c) => c.status === 'ota-cheaper'));
  const brokenNames = [...new Set(broken.map((c) => c.channel))];
  const cheaper = (par?.nights ?? []).flatMap((n) => n.channels.filter((c) => c.status === 'direct-cheaper'));
  const leaks = p.leakage ?? [];
  const stay = (n: (typeof pn)[number]) => <>{n.night ? day(n.night) : ''}{n.kind ? ` · ${KIND[n.kind] ?? n.kind}` : ''}{n.nights && n.nights > 1 ? <span className="block font-normal text-[12px] text-ink-40">{n.nights} nights{n.per === 'stay' ? ', whole stay' : ', a night'}</span> : null}</>;
  const own = (n: (typeof pn)[number]) => (n.direct == null ? <span className="text-ink-40">not listed</span>
    : <>{money(n.direct)}{n.beforeTax && n.beforeTax < n.direct ? <span className="block text-[12px] text-ink-40">{money(n.beforeTax)} before taxes and fees</span> : null}</>);
  const cell = (c: ParityRow) => {
    if (c.status === 'ota-unavailable') return <span className="text-ink-40">no rate shown</span>;
    if (c.status === 'direct-unavailable') return <span className="text-ink-60 num">{c.rate != null ? money(c.rate) : ''}</span>;
    return (
      <>
        <span className="num text-ink">{money(c.rate!)}</span>{c.nights && c.nights > 1 && c.per === 'night' ? <span className="text-ink-40"> a night</span> : null}{' '}
        {c.status === 'in' ? <span className="grade--a">in parity</span>
          : c.status === 'ota-cheaper' ? <span className="grade--f">parity loss: {pct(c.diff)} below you</span>
            : c.status === 'direct-cheaper' ? <span className="text-ink-60">parity win: you’re {pct(c.diff)} lower</span>
              : <span className="text-ink-40">{c.why === 'tax' ? 'not comparable: taxes shown on one side only' : c.why === 'member' ? 'not scored: likely Expedia’s member price, 10% off' : 'not comparable: likely a different room'}</span>}
        {c.basis === 'room' && c.room ? <span className="block text-[12px] text-ink-40 truncate">{c.room}</span> : null}
        {c.taxBasis === 'before-tax' && c.direct != null ? <span className="block text-[12px] text-ink-40">before taxes and fees, against your {money(c.direct)}</span> : null}
      </>
    );
  };
  const terms = (c: (typeof tn)[number]['channels'][number]) => (c.listed ? <TermsCell t={c} differs={c.differs} /> : <span className="text-ink-40">no rate shown</span>);
  return (
    <Section fold id="rates" title={pn.length >= 2 ? `Rate parity on ${stays} stays` : 'Rate parity'}
      kicker={`Your own site against ${sites.slice(0, -1).join(', ')} and ${sites.slice(-1)[0]} for the same dates, read from Google’s hotel search: ${pn.length > 2 ? 'a midweek night, a Friday-to-Sunday weekend priced as the whole two-night stay, and a midweek night about ten weeks out' : pn.length === 2 ? 'two of the stays we sample, with a weekend priced as the whole two nights' : 'one stay'}. Within 1% is parity; an OTA below your rate is a parity loss (up to 18% below counts at half weight; beyond that in full), your site below theirs a parity win. Where Google lists rooms we compare the same room; otherwise the lowest rate on each site. A missing rate is never counted as a match.`}>
      <div className={`grid grid-cols-1 gap-8 items-start ${pn.length > 2 ? '' : 'md:grid-cols-[minmax(0,6fr)_minmax(0,6fr)]'}`}>
        <div>
          {par && par.compared === 0 && (par.notComparable ?? 0) > 0 ? (
            <p className="headline text-[21px] sm:text-[25px]">Rates showed, but none could be compared fairly with yours, so parity isn’t scored.</p>
          ) : !p.direct && !(par?.nights ?? []).some((n) => n.direct != null) ? (
            <p className="text-ink-60 text-[14px]">{p.others === 1 ? 'One booking site' : `${p.others} booking sites`} showed a rate for that night and your own site wasn’t among them, so there was no rate of yours to check them against.</p>
          ) : !par || par.compared === 0 ? (
            <p className="headline text-[21px] sm:text-[25px]">No stay showed both your own rate and one from {sites.slice(0, -1).join(', ')} or {sites.slice(-1)[0]}, so parity couldn’t be checked.</p>
          ) : broken.length === 0 && cheaper.length ? (
            <>
              <p className="headline text-[21px] sm:text-[25px]">No parity losses. <span className="grade--a">Parity wins</span> on {cheaper.length} of {par.compared} checks: your own site was lower.</p>
              <p className="text-ink-60 text-[14px] mt-3">A win favours direct booking, but it’s still a rate disparity: check it’s intended, and that the OTA rate isn’t a different room, package or tax basis.</p>
            </>
          ) : broken.length === 0 ? (
            <p className="headline text-[21px] sm:text-[25px]">The major OTAs are <span className="grade--a">in parity</span> with your own site, within 1%.</p>
          ) : (
            <>
              <p className="headline text-[21px] sm:text-[25px]">
                {brokenNames.join(' and ')} {brokenNames.length > 1 ? 'were' : 'was'} <span className="grade--f">out of parity</span>, selling below your own site.
              </p>
              <p className="text-ink-60 text-[14px] mt-3">{broken.length} of {par.compared} checks were out of parity. A guest comparing prices on Google sees the cheaper OTA rate next to yours.</p>
            </>
          )}
          {par && par.compared > 0 && (
            <div className="sm:hidden mt-5 space-y-4">
              {pn.map((n) => (
                <div key={n.night ?? n.kind} className="border-t border-edge pt-3">
                  <h4 className="text-[13.5px]">{stay(n)}</h4>
                  <dl className="m-0 mt-1 text-[13px] divide-y divide-[var(--edge)]">
                    <div className="grid grid-cols-[92px_1fr] gap-x-3 py-2"><dt className="font-semibold">Your site</dt><dd className="m-0 num">{own(n)}</dd></div>
                    {par.channels.map((ch, i) => <div key={ch} className="grid grid-cols-[92px_1fr] gap-x-3 py-2"><dt className="text-ink-60">{ch}</dt><dd className="m-0 min-w-0">{cell(n.channels[i])}</dd></div>)}
                  </dl>
                </div>
              ))}
            </div>
          )}
          {par && par.compared > 0 && (
            <table className="hidden sm:table w-full mt-5 text-[13px] border-t border-edge">
              <thead>
                <tr className="text-ink-60 text-left align-top">
                  <th className="font-normal py-1.5">channel</th>
                  {pn.map((n) => <th key={n.night ?? n.kind} className="font-normal py-1.5">{stay(n)}</th>)}
                </tr>
              </thead>
              <tbody>
                <tr className="border-t border-edge">
                  <td className="py-2 font-semibold">Your site</td>
                  {pn.map((n) => <td key={n.night ?? n.kind} className="py-2 num align-top">{own(n)}</td>)}
                </tr>
                {par.channels.map((ch, i) => (
                  <tr key={ch} className="border-t border-edge align-top">
                    <td className="py-2 text-ink-60">{ch}</td>
                    {pn.map((n) => <td key={n.night ?? n.kind} className="py-2">{cell(n.channels[i])}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {par && par.compared > 0 && !par.roomMatched && <p className="meta mt-2">Google didn’t list rooms on both sides, so each site’s lowest rate is compared. The rooms may differ.</p>}
          {leaks.length > 0 && (
            <div className="mt-6 border-t border-edge pt-4">
              <div className="meta mb-2">Rate leakage, not graded</div>
              <p className="text-ink-60 text-[13.5px]">
                {leaks.length === 1 ? 'One site' : `${leaks.length} sites`} other than {par ? `${par.channels.slice(0, -1).join(', ')} and ${par.channels[par.channels.length - 1]}` : 'the major OTAs'} sold below your own rate:{' '}
                {leaks.slice(0, 6).map((l, i) => <span key={l.source}>{i ? ', ' : ''}<span className="text-ink">{l.source}</span> <span className="num">{money(l.rate)}</span> ({pct(l.diff)} less)</span>)}
                {leaks.length > 6 ? `, and ${leaks.length - 6} more` : ''}. Rates like these usually come from wholesale or opaque contracts reaching public sites. It’s a common problem, so it’s shown here and left out of your grade.
              </p>
            </div>
          )}
          {tn.length > 0 && (
            <div className="mt-6 border-t border-edge pt-4">
              <div className="meta mb-2">Cancellation terms and fees, not graded</div>
              {/* One stay under another on a phone, like the parity table above, so nothing scrolls sideways. */}
              <div className="sm:hidden space-y-4">
                {tn.map((n) => (
                  <div key={n.night ?? n.kind} className="border-t border-edge pt-3">
                    <h4 className="text-[13.5px]">{n.night ? day(n.night) : ''}</h4>
                    <dl className="m-0 mt-1 text-[13px] divide-y divide-[var(--edge)]">
                      <div className="grid grid-cols-[92px_1fr] gap-x-3 py-2"><dt className="font-semibold">Your site</dt><dd className="m-0 min-w-0"><TermsCell t={n.own} /></dd></div>
                      {par.channels.map((ch, i) => <div key={ch} className="grid grid-cols-[92px_1fr] gap-x-3 py-2"><dt className="text-ink-60">{ch}</dt><dd className="m-0 min-w-0">{terms(n.channels[i])}</dd></div>)}
                    </dl>
                  </div>
                ))}
              </div>
              <table className="hidden sm:table w-full text-[13px]">
                <thead>
                  <tr className="text-ink-60 text-left align-top"><th className="font-normal py-1.5">channel</th>{tn.map((n) => <th key={n.night ?? n.kind} className="font-normal py-1.5">{n.night ? day(n.night) : ''}</th>)}</tr>
                </thead>
                <tbody>
                  <tr className="border-t border-edge align-top"><td className="py-2 font-semibold">Your site</td>{tn.map((n) => <td key={n.night ?? n.kind} className="py-2 pr-3"><TermsCell t={n.own} /></td>)}</tr>
                  {par.channels.map((ch, i) => (
                    <tr key={ch} className="border-t border-edge align-top">
                      <td className="py-2 text-ink-60">{ch}</td>
                      {tn.map((n) => <td key={n.night ?? n.kind} className="py-2 pr-3">{terms(n.channels[i])}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-ink-60 text-[13.5px] mt-3">As Google shows them for the lowest rate on each site. “Not stated” means Google didn’t say, not that the rate can’t be cancelled. A fee added only at checkout doesn’t show here.</p>
            </div>
          )}
          <p className="meta mt-3">Read {day(a.scannedAt)}. {pn.length >= 2 ? `${pn.length === 2 ? 'Two' : 'Three'} dates are a sample, not a pattern.` : 'One date can’t show a lasting pattern.'}</p>
        </div>
        <div>
          <div className="meta mb-2">The lowest rate on each site{p.night ? `, check-in ${day(p.night)}` : ''}</div>
          <ul className="list-none m-0 p-0 space-y-1.5">
            {p.rows.map((r) => (
              <li key={r.source} className="grid grid-cols-[minmax(0,34%)_1fr_auto] items-center gap-3 text-[13px]">
                <span className={`truncate ${r.mine ? 'font-semibold' : 'text-ink-60'}`}>{r.mine ? 'Your site' : r.source}</span>
                <span className="h-[10px] bg-edge" aria-hidden="true">
                  <span className="block h-full" style={{ width: `${(r.rate / max) * 100}%`, background: r.mine ? 'var(--accent)' : 'var(--ink-40)' }} />
                </span>
                <span className={`num w-[52px] text-right ${r.mine ? 'font-semibold' : ''}`}>{money(r.rate)}</span>
              </li>
            ))}
          </ul>
          {p.others > p.rows.filter((r) => !r.mine).length && <p className="meta mt-3">{p.rows.filter((r) => !r.mine).length} of the {p.others} booking sites: the three we check for parity, then the cheapest.</p>}
        </div>
      </div>
    </Section>
  );
}

function Themes({ a }: { a: Assessment }) {
  const t = a.themes;
  if (!t || (!t.positive.length && !t.negative.length)) return null;
  const max = Math.max(1, ...t.positive.map((x) => x.mentions), ...t.negative.map((x) => x.mentions));
  const col = (title: string, rows: { theme: string; mentions: number; quote?: string }[], color: string) => (
    <div>
      <div className="meta mb-3">{title}</div>
      <ul className="list-none m-0 p-0 space-y-3">
        {rows.map((r) => (
          <li key={r.theme}>
            <div className="flex items-baseline justify-between gap-3 text-[13.5px]"><span>{r.theme}</span><span className="num text-ink-60">{r.mentions}</span></div>
            <div className="h-[6px] bg-edge mt-1"><div className="h-full" style={{ width: `${(r.mentions / max) * 100}%`, background: color }} /></div>
            {r.quote && <p className="text-ink-60 text-[12.5px] mt-1.5 leading-snug">“{r.quote.length > 150 ? `${r.quote.slice(0, 150)}…` : r.quote}”</p>}
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <Section fold id="guests" title="What guests keep saying"
      kicker={`Themes from ${t.reviews ?? 'recent'} ${t.ours ? 'of your newest Google reviews' : 'recent Google and Tripadvisor reviews'}, grouped by AI. The number is how many reviews raised each one.`}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
        {col('They value', t.positive, 'var(--grade-a)')}
        {col('They complain about', t.negative, 'var(--grade-f)')}
      </div>
      <p className="meta mt-5">A complaint about the stay itself is an operating decision. Your listings and photos can only set the expectation honestly.</p>
    </Section>
  );
}

function Voice({ a }: { a: Assessment }) {
  const v = a.voice;
  if (!v) return null;
  const worst = v.topics.filter((t) => t.negShare >= 0.25).slice(0, 2);
  return (
    <Section fold id="topics" title="Where the praise and the complaints land"
      kicker={`Google groups every review it holds for your listing${v.total ? ` (${v.total.toLocaleString('en-US')})` : ''} by topic. Green is praise, red is complaint. Not scored: it shows where to look.`}>
      {worst.length > 0 && (
        <p className="headline text-[19px] sm:text-[22px] max-w-[60ch] mb-6">
          {worst.map((t, i) => (i === 0 ? t.name : t.name.toLowerCase())).join(' and ')} {worst.length === 1 ? 'draws' : 'draw'} the largest share of complaints: <span className="grade--f">{Math.round(worst[0].negShare * 100)}%</span> of the opinions on {worst[0].name.toLowerCase()} are negative.
        </p>
      )}
      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,7fr)_minmax(0,4fr)] gap-10 items-start">
        <ul className="list-none m-0 p-0 space-y-2">
          {v.topics.map((t) => {
            const sum = Math.max(1, t.positive + t.negative);
            return (
              <li key={t.name} className="grid grid-cols-[minmax(0,30%)_1fr_auto] items-center gap-3 text-[13px]">
                <span className="truncate text-ink-60">{t.name}</span>
                <span className="flex h-[10px] bg-edge" aria-hidden="true">
                  <span style={{ width: `${(t.positive / sum) * 100}%`, background: 'var(--grade-a)' }} />
                  <span style={{ width: `${(t.negative / sum) * 100}%`, background: 'var(--grade-f)' }} />
                </span>
                <span className="num w-[112px] text-right text-ink-60 whitespace-nowrap"><span className="text-ink">{Math.round(t.negShare * 100)}%</span> neg · {t.mentions}</span>
              </li>
            );
          })}
        </ul>
        {v.stars.length > 0 && (
          <div>
            <div className="meta mb-2">Star ratings on Google</div>
            <ul className="list-none m-0 p-0 space-y-1.5">
              {v.stars.map((r) => (
                <li key={r.stars} className="grid grid-cols-[18px_1fr_44px] items-center gap-2 text-[13px]">
                  <span className="num text-ink-60">{r.stars}</span>
                  <span className="h-[10px] bg-edge" aria-hidden="true"><span className="block h-full" style={{ width: `${r.share * 100}%`, background: r.stars >= 4 ? 'var(--grade-a)' : r.stars === 3 ? 'var(--ink-40)' : 'var(--grade-f)' }} /></span>
                  <span className="num text-right text-ink-60">{Math.round(r.share * 100)}%</span>
                </li>
              ))}
            </ul>
            {v.low != null && <p className="meta mt-3">{v.low < 0.005 ? 'Under 1%' : `${Math.round(v.low * 100)}%`} of ratings are one or two stars.</p>}
          </div>
        )}
      </div>
    </Section>
  );
}

function Visibility({ a }: { a: Assessment }) {
  const v = a.visibility;
  if (!v) return null;
  const town = v.town || 'your town';
  const open = v.rows.find((r) => r.kind === 'market' && r.boxShown && !r.boxNote);
  const first = open?.box ?? null;
  const firstOf = open?.boxSize ?? 0;
  const Place = ({ n, of }: { n: number; of?: number }) => (
    <span className={`num text-[15px] ${n <= 3 ? 'grade--a' : 'grade--c'}`}>{ordinal(n)}{of ? <span className="text-ink-40 text-[12px]"> of {of}</span> : null}</span>
  );
  const Absent = ({ children }: { children: ReactNode }) => <span className="grade--f text-[13px]">{children}</span>;
  const Unseen = ({ children }: { children: ReactNode }) => <span className="text-ink-40 text-[13px]">{children}</span>;
  type Row = NonNullable<Assessment['visibility']>['rows'][number];
  const hotelCell = (r: Row) => r.kind === 'brand'
    ? (r.panel ? <span className="grade--a text-[13px]">your panel shows</span> : <Absent>no panel shown</Absent>)
    : !r.boxShown ? <Unseen>not read</Unseen>
      : <>{r.box != null ? <Place n={r.box} of={r.boxSize} /> : v.boxUnscored ? <Unseen>not listed, not scored</Unseen> : <Absent>not on first page</Absent>}{r.boxNote && <span className="meta block">{r.boxNote}</span>}</>;
  const webCell = (r: Row) => r.organic != null ? <Place n={r.organic} /> : r.organicKnown ? <Absent>not in top 10</Absent> : <Unseen>couldn’t tell</Unseen>;
  const holdCell = (r: Row) => r.kind === 'brand'
    ? (r.otas > 0 ? `${r.otas} of ${r.results} results are booking sites` : 'no booking sites on the page')
    : <>
        {r.holders.slice(0, 3).map((h) => `${h.count} ${h.count === 1 ? h.who.replace(/s$/, '') : h.who}`).join(' · ') || 'couldn’t read'}
        {r.boxShown && r.boxTop.length > 0 && r.box !== 1 && <span className="block text-ink-40 truncate">listed first: {r.boxTop.filter((_, k) => k < 2).join(', ')}</span>}
      </>;
  return (
    <Section fold id="searches" title="Where you appear when travellers search"
      kicker={`Google searches run from ${town}. The first is your own name. The rest are what someone types before they have picked a hotel. Hotel search is Google’s own list of hotels for the town, the one behind the hotel box on a results page. Your places here feed two checks in the grade, under Search and local discovery.`}>
      <p className="headline text-[19px] sm:text-[22px] max-w-[60ch] mb-6">
        {v.boxSearches > 0
          ? v.boxHits > 0
            ? <>You’re on the first page of Google’s hotel search for {town}{first ? <>, <span className={first <= 5 ? 'grade--a' : 'grade--c'}>{ordinal(first)} of {firstOf}</span></> : null}.</>
            : v.boxUnscored ? <>Google’s hotel search for {town} didn’t list you, but {v.boxUnscored}. This isn’t scored.</>
            : <>Google’s hotel search for {town} lists {firstOf || 'a page of'} hotels first, and <span className="grade--f">you aren’t one of them</span>.</>
          : v.organicHits > 0
            ? <>Your own site reaches the first page for {v.organicHits} of {v.searches} open searches for a hotel in {town}.</>
            : v.rows.every((r) => r.kind === 'brand' || r.organicKnown)
              ? <>Your own site isn’t on the first page for any open search for a hotel in {town}.</>
              : <>We couldn’t tell where your own site ranks when someone searches for a hotel in {town}.</>}
      </p>
      {/* Phones: one card per search. */}
      <ul className="sm:hidden list-none m-0 p-0">
        {v.rows.map((r) => (
          <li key={r.query} className="border-t border-edge py-3">
            <div className="text-ink text-[14px]">{r.query}{r.kind === 'brand' && <span className="meta"> · your name</span>}</div>
            <dl className="grid grid-cols-[112px_1fr] gap-x-3 gap-y-1 mt-2 text-[13px] m-0">
              <dt className="meta">Hotel search</dt><dd className="m-0">{hotelCell(r)}</dd>
              <dt className="meta">Regular results</dt><dd className="m-0">{webCell(r)}</dd>
              <dt className="meta">First page</dt><dd className="m-0 text-ink-60 min-w-0">{holdCell(r)}</dd>
            </dl>
          </li>
        ))}
      </ul>
      <table className="hidden sm:table w-full text-[13.5px] border-collapse">
        <thead>
          <tr className="meta text-left">
            <th className="font-normal pb-2 pr-4">Search</th>
            <th className="font-normal pb-2 pr-4 w-[150px]">Hotel search</th>
            <th className="font-normal pb-2 pr-4 w-[130px]">Regular results</th>
            <th className="font-normal pb-2">Who holds the first page</th>
          </tr>
        </thead>
        <tbody>
          {v.rows.map((r) => (
            <tr key={r.query} className="border-t border-edge align-top">
              <td className="py-3 pr-4">
                <span className="text-ink">{r.query}</span>
                {r.kind === 'brand' && <span className="meta block">your name</span>}
              </td>
              <td className="py-3 pr-4">{hotelCell(r)}</td>
              <td className="py-3 pr-4">{webCell(r)}</td>
              <td className="py-3 text-ink-60 text-[13px]">{holdCell(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="meta mt-5">Open searches are mostly held by booking and review sites, for every hotel. The place a hotel can win is Google’s hotel search, which is built from hotel listings, so the listing’s rating, reviews, photos, rates and details are what you can work on. Its order also shifts with dates and the person searching.</p>
    </Section>
  );
}

function Photos({ a }: { a: Assessment }) {
  const m = a.media;
  if (!m || !m.photos.length) return null;
  return (
    <div className="border-t border-edge px-5 sm:px-8 py-5">
      <div className="meta mb-1">The photos we read: the first on your Google listing, then your website’s main images</div>
      <p className="text-ink-60 text-[13.5px] mb-4 max-w-[72ch]">
        {m.missing.length ? <>None shows <span className="grade--c">{m.missingText}</span>. </> : m.shows ? <>They show {m.shows}. </> : null}
        {m.flawed ? <><span className="grade--c">{m.flawed} of the {m.judged}</span> that show the hotel’s spaces may have a fault, marked below.</> : m.judged > 0 ? <>None of the {m.judged} that show the hotel’s spaces has an obvious fault.</> : null}
      </p>
      <ul className="list-none m-0 p-0 grid grid-cols-2 sm:grid-cols-4 gap-3">
        {m.photos.map((p) => (
          <li key={`${p.src}-${p.n}`} className="text-[12px]">
            <div className="aspect-[4/3] bg-edge overflow-hidden" style={p.issues.length ? { outline: '2px solid var(--attention, #c2410c)' } : undefined}>
              <img src={p.url} alt={`${p.src === 'site' ? 'Website' : 'Listing'} photo ${p.n}: ${p.subject}`} loading="lazy" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
            </div>
            <div className="mt-1 text-ink-60">{p.src === 'site' ? 'Website' : 'Listing'} {p.n} · {p.subject}</div>
            {p.issues.length > 0 && <div className="grade--f">{p.issues.join(', ')}</div>}
          </li>
        ))}
      </ul>
      <p className="meta mt-3">Read by an AI model, which can be wrong. It looks for technical faults in photos of the hotel’s spaces. People, history, food and style aren’t judged.</p>
    </div>
  );
}

function Positioning({ a }: { a: Assessment }) {
  const p = a.media?.positioning;
  if (!p) return null;
  return (
    <div className="border-t border-edge px-5 sm:px-8 py-5 text-[13.5px]">
      <div className="meta mb-2">What your home page tells a guest</div>
      <p><span className="text-ink-60">Who it’s for: </span>{p.suits || <span className="text-ink-40">it doesn’t say</span>}</p>
      <p className="mt-1"><span className="text-ink-60">Reasons to pick it: </span>{p.reasons.length ? p.reasons.join('; ') : <span className="text-ink-40">none beyond general claims</span>}</p>
    </div>
  );
}

function Speed({ a }: { a: Assessment }) {
  const sp = a.speed;
  if (!sp || !(sp.mobile || sp.desktop)) return null;
  const run = sp.mobile ?? sp.desktop!;
  const secs = (ms: number | null) => (ms == null ? '-' : `${(ms / 1000).toFixed(1)}s`);
  // Google's own good / poor lines for each timing.
  const tone = (v: number | null, good: number, poor: number) => (v == null ? 'text-ink-40' : v <= good ? 'grade--a' : v <= poor ? 'grade--c' : 'grade--f');
  const tiles: [string, string, string, string][] = [
    ['First content', secs(run.fcp), tone(run.fcp, 1800, 3000), 'something appears'],
    ['Main content', secs(run.lcp), tone(run.lcp, 2500, 4000), 'the largest image or heading is drawn'],
    ['Blocked time', run.tbt == null ? '-' : `${Math.round(run.tbt)}ms`, tone(run.tbt, 200, 600), 'taps wait on script'],
    ['Layout shift', run.cls == null ? '-' : run.cls.toFixed(2), tone(run.cls, 0.1, 0.25), 'how much the page jumps'],
  ];
  const word: Record<string, [string, string]> = { FAST: ['fast', 'grade--a'], AVERAGE: ['middling', 'grade--c'], SLOW: ['slow', 'grade--f'] };
  const f = sp.field && word[sp.field.overall] ? sp.field : null;
  return (
    <Section fold id="speed" title="How the home page loads on a phone"
      kicker="One lab visit by Google’s PageSpeed test on a mid-range phone with a slowed connection. It’s a fixed test, so it reads slower than most guests’ phones.">
      <div className="flex flex-col sm:flex-row gap-7 items-start">
        {sp.screenshot && <div className="phone"><img src={sp.screenshot} alt="Your home page as the test phone drew it" className="block w-full h-full object-cover object-top" /></div>}
        <div className="min-w-0 flex-1">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-5">
            {tiles.map(([name, value, cls, note]) => (
              <div key={name}>
                <div className="meta">{name}</div>
                <div className={`num text-[26px] leading-tight ${cls}`}>{value}</div>
                <div className="text-ink-40 text-[12px]">{note}</div>
              </div>
            ))}
          </div>
          <p className="text-ink-60 text-[13.5px] mt-5">
            Lab score {sp.mobile ? <><span className="num text-ink">{sp.mobile.score}</span> on a phone</> : null}{sp.mobile && sp.desktop ? ' and ' : null}{sp.desktop ? <><span className="num text-ink">{sp.desktop.score}</span> on a desktop</> : null}, out of 100
            {run.bytes ? <>. The page weighs <span className="num text-ink">{(run.bytes / 1048576).toFixed(1)} MB</span></> : null}.
          </p>
          <p className="text-[13.5px] mt-2">
            {f
              ? <>Real visitors: Chrome rates {f.origin ? 'the site as a whole' : 'this page'} as <span className={word[f.overall][1]}>{word[f.overall][0]}</span> over the last 28 days{f.lcp ? <>, with the main content in <span className="num">{secs(f.lcp.value)}</span> for three visitors in four</> : null}.</>
              : <span className="text-ink-60">Google has too few real visits on record for this site to report how guests experience it.</span>}
          </p>
        </div>
      </div>
    </Section>
  );
}

function Recent({ a }: { a: Assessment }) {
  const r = a.recent;
  if (!r) return null;
  const rate = Math.round((r.replied / r.total) * 100);
  const stars = (n: number | null) => (n == null ? '' : `${Number.isInteger(n) ? n : n.toFixed(1)}/5`);
  return (
    <Section fold id="recent" title="Your newest reviews, and whether you answered"
      kicker={`The ${r.total} most recent Google reviews of your hotel. A reply is written for the next guest reading, as much as for the one who wrote.`}>
      <p className="headline text-[19px] sm:text-[22px] max-w-[60ch] mb-6">
        {r.replied === 0
          ? <><span className="grade--f">None</span> of your {r.total} newest reviews has a reply.</>
          : <><span className={rate >= 80 ? 'grade--a' : rate >= 50 ? 'grade--c' : 'grade--f'}>{r.replied} of {r.total}</span> newest reviews have a reply.</>}
        {r.low > 0 && <> {r.lowUnanswered > 0
          ? <>{ofLow(r)} at three stars or below {r.lowUnanswered === 1 ? 'has' : 'have'} <span className="grade--f">no reply</span>.</>
          : <>Every one at three stars or below was answered.</>}</>}
      </p>
      <ul className="list-none m-0 p-0 grid grid-cols-1 md:grid-cols-2 gap-3">
        {r.rows.map((x, i) => (
          <li key={i} className="border border-edge p-4 flex flex-col gap-2 min-w-0">
            <div className="flex items-baseline justify-between gap-3 text-[12.5px]">
              <span className={`num text-[15px] ${x.rating == null ? 'text-ink-40' : x.rating >= 4 ? 'grade--a' : x.rating > 3 ? 'grade--c' : 'grade--f'}`}>{stars(x.rating)}</span>
              <span className="text-ink-40 truncate">{[x.source, x.when].filter(Boolean).join(' · ')}</span>
            </div>
            <p className="text-ink-60 text-[13.5px] leading-snug m-0">“{x.text}”</p>
            <span className={`meta mt-auto ${x.replied ? 'grade--a' : ''}`}>{x.replied ? 'you replied' : 'no reply'}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Access({ a }: { a: Assessment }) {
  const x = a.access;
  if (!x || (!x.lab && !x.page)) return null;
  const lab = x.lab;
  const page = x.page;
  const scoreTone = (n: number) => (n >= 90 ? 'grade--a' : n >= 70 ? 'grade--c' : 'grade--f');
  return (
    <Section fold id="accessibility" title="Accessibility issues we could detect"
      kicker="What an automated scan can see on your home page. It is not a legal review, and a clean result here does not mean a site is accessible: automated checks catch only part of what a guest using a screen reader or keyboard would run into. Not scored.">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-start">
        <div>
          <div className="meta mb-2">Google’s automated checks on your home page</div>
          {lab ? (
            <>
              <p className="headline text-[19px] sm:text-[22px]">
                {lab.failedCount > 0
                  ? <><span className="grade--f">{lab.failedCount}</span> of {lab.ran} checks failed.</>
                  : <>All {lab.ran} checks that could run <span className="grade--a">passed</span>.</>}
              </p>
              <p className="text-ink-60 text-[13.5px] mt-1">Accessibility score <span className={`num ${scoreTone(lab.score)}`}>{lab.score}</span> out of 100.</p>
              {lab.failed.length > 0 && (
                <ul className="list-none m-0 p-0 mt-4 space-y-2">
                  {lab.failed.slice(0, 8).map((f) => (
                    <li key={f.id} className="flex items-baseline justify-between gap-3 text-[13.5px] border-t border-edge pt-2">
                      <span className="min-w-0"><span className="grade--f" aria-hidden="true">✕ </span>{f.what}</span>
                      {f.elements != null && f.elements > 0 && <span className="num text-ink-60 whitespace-nowrap">{f.elements} {f.elements === 1 ? 'place' : 'places'}</span>}
                    </li>
                  ))}
                </ul>
              )}
              {lab.failedCount > 8 && <p className="meta mt-2">and {lab.failedCount - 8} more.</p>}
            </>
          ) : <p className="text-ink-60 text-[13.5px]">The automated checks haven’t run for this scan yet. They arrive with the page speed test.</p>}
        </div>
        <div>
          <div className="meta mb-2">What your site tells a guest who needs an accessible room</div>
          {page ? (
            <>
              <p className="headline text-[19px] sm:text-[22px]">
                {page.link
                  ? page.pageRead
                    ? page.named.length > 0
                      ? <>Your accessibility page names <span className={page.missing.length <= 1 ? 'grade--a' : 'grade--c'}>{page.named.length}</span> features.</>
                      : <>Your accessibility page names <span className="grade--f">no room features</span> we could find.</>
                    : <>Your home page links to an accessibility page, which we couldn’t read.</>
                  : page.unsure
                    ? <>Part of your home page is drawn by script, so we couldn’t tell whether it links to an accessibility page.</>
                    : <>Your home page <span className="grade--f">doesn’t link</span> to an accessibility page.</>}
              </p>
              {page.link && <p className="text-ink-60 text-[13.5px] mt-1 truncate">Read from <a className="link" href={page.link} target="_blank" rel="noopener noreferrer">{page.link.replace(/^https?:\/\/(www\.)?/, '')}</a></p>}
              {(page.named.length > 0 || (page.link && page.pageRead)) && (
                <ul className="list-none m-0 p-0 mt-4 space-y-2">
                  {page.named.map((n) => <li key={n} className="text-[13.5px] border-t border-edge pt-2"><span className="grade--a" aria-hidden="true">✓ </span>{n}</li>)}
                  {page.link && page.pageRead && page.missing.map((n) => <li key={n} className="text-[13.5px] border-t border-edge pt-2 text-ink-60"><span className="text-ink-40" aria-hidden="true">? </span>{n} <span className="text-ink-40">not mentioned</span></li>)}
                </ul>
              )}
              {!page.link && <p className="text-ink-60 text-[13.5px] mt-3">We looked for a link named “Accessibility”{a.country === 'US' ? ' or “ADA”' : ' or “Access statement”'} on your home page. The details may sit on your room pages or in your booking engine, which this scan doesn’t open.</p>}
              {page.widget && <p className="meta mt-3">An accessibility widget from {page.widget} is installed. A widget doesn’t change what the checks on the left find in the page itself.</p>}
            </>
          ) : <p className="text-ink-60 text-[13.5px]">We couldn’t read your home page well enough to look.</p>}
        </div>
      </div>
      <p className="meta mt-5 max-w-[88ch]">{a.country === 'US' ? 'US rules for hotel reservations ask that accessible rooms be described in enough detail for a guest to judge whether a room meets their needs (28 CFR 36.302(e)).' : 'Guests need enough detail to judge whether an accessible room meets their needs. The rules differ by country.'} We only read the home page and the accessibility page it links to. Ask your web provider for a manual audit against WCAG 2.1 AA, and your counsel about what applies to you.</p>
    </Section>
  );
}

/** Asks us for an in-depth audit. We don't sell one yet, and the form says so. */
function AuditRequest() {
  const hotel = useContext(Hotel);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'error'>('idle');
  return (
    <div className="mt-7 pt-5 border-t border-edge no-print">
      <h3 className="font-semibold text-[16px]">Want the inside checked too?</h3>
      <p className="text-ink-60 text-[13.5px] mt-1 max-w-[72ch]">A full audit would look at what a public scan can’t: staff logins, the guest and office networks, backups, and who has remote access. We’re deciding whether to offer one. Ask, and we’ll write to you if we do.</p>
      {state === 'sent' ? <p className="text-[14px] mt-3" role="status">Thanks. If we offer one, we’ll write to {email.trim()}.</p>
        : !open ? <button type="button" className="btn mt-3" onClick={() => { setOpen(true); setEmail(loadUser()?.email ?? ''); track('audit_open', { hotel: hotel.hotel }); }}>Request a full security audit</button>
        : (
          <form className="mt-3" onSubmit={async (e) => {
            e.preventDefault();
            setState('busy');
            const ok = await askForAudit(hotel, email.trim());
            setState(ok ? 'sent' : 'error');
            if (ok) track('audit_request', { hotel: hotel.hotel });
          }}>
            <label htmlFor="audit-email" className="text-[13px] font-medium block mb-2">Your email</label>
            <div className="flex flex-wrap items-center gap-3">
              <input id="audit-email" type="email" required autoComplete="email" autoFocus value={email} onChange={(e) => { setEmail(e.target.value); if (state === 'error') setState('idle'); }} className="input w-full sm:w-[300px]" />
              <button type="submit" className="btn" disabled={state === 'busy'}>{state === 'busy' ? 'sending' : 'send request'}</button>
            </div>
            {state === 'error' && <p className="text-attention text-[13px] mt-2" role="alert">That didn’t send. Email hello@hotelgrader.com instead.</p>}
          </form>
        )}
    </div>
  );
}

function Safety({ a }: { a: Assessment }) {
  const s = a.security;
  if (!s) return null;
  return (
    <Section fold id="safety" title="Guest trust and site safety"
      kicker="What browsers and mail systems can see from outside. It isn’t a security audit or a PCI review, and a clean result doesn’t mean a hotel is secure. Only a missing secure connection on your website or booking engine lowers the grade. The rest isn’t scored.">
      <ul className="list-none m-0 p-0 divide-y divide-[var(--edge)]">
        {s.rows.map((r) => (
          <li key={r.id} className="py-3 grid grid-cols-[auto_1fr] gap-x-3">
            <Mark m={MARK[r.status]} />
            <div className="min-w-0">
              <p className={`text-[15px] ${r.status === 'unknown' ? 'text-ink-60' : 'font-medium'}`}>{r.title}<span className="sr-only"> ({MARK[r.status].word})</span></p>
              <p className="text-ink-60 text-[13.5px] mt-0.5 max-w-[72ch]">{r.text}{r.fix && <> <span className="text-ink">{r.fix}</span></>}</p>
              {r.deducts && r.status === 'fail' && <p className="grade--f text-[13px] mt-0.5">{r.deducts} points off the grade</p>}
            </div>
          </li>
        ))}
      </ul>
      {day(s.when) && <p className="meta mt-3">Read {day(s.when)}</p>}
      <AuditRequest />
    </Section>
  );
}

type Listed = NonNullable<Assessment['listings']>['majors'][number];

function ListedSite({ m, money }: { m: Listed; money: (n: number) => string }) {
  return (
    <li className="flex items-center justify-between gap-3 border border-edge px-3 py-2 text-[13px]">
      <span className="flex items-center gap-2 min-w-0">
        <span className="inline-block w-2 h-2 rounded-full flex-none" style={{ background: m.listed ? 'var(--grade-a)' : 'var(--grade-f)' }} aria-hidden="true" />
        <span className={`truncate ${m.listed ? '' : 'text-ink-60'}`}>{m.name}</span>
      </span>
      <span className="num text-ink-60 whitespace-nowrap">{m.listed ? (m.low != null ? `from ${money(m.low)}` : 'rate shown') : 'no rate shown'}</span>
    </li>
  );
}

function Listings({ a }: { a: Assessment }) {
  const money = moneyIn(a.currency);
  const l = a.listings;
  if (!l || l.total < 1) return null;
  const missing = l.majors.filter((m) => !m.listed);
  return (
    <Section fold id="listings" title="Where guests can find and book you"
      kicker={`Every site that showed a rate for you on Google’s hotel search across ${l.nights === 1 ? 'the stay' : `the ${l.nights} stays`} we sampled, and the review sites Google gathers on your listing. “From” is the lowest nightly rate ${l.nights === 1 ? 'for that stay' : 'across them'}. A site with no rate shown may list you and be sold out or closed for those dates.`}>
      <p className="headline text-[19px] sm:text-[22px] max-w-[60ch] mb-6">
        <span className="grade--a">{l.total}</span> booking sites showed a rate for you{l.own ? ', alongside your own site.' : <>, and <span className="grade--f">your own site wasn’t among them</span>.</>}
        {missing.length > 0 ? <> No rate showed on <span className="grade--c">{missing.map((m) => m.name).join(', ').replace(/, ([^,]+)$/, ' or $1')}</span>.</> : <> Every major one is there.</>}
      </p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-start">
        <div>
          <div className="meta mb-2">The major booking sites</div>
          <ul className="list-none m-0 p-0 grid grid-cols-1 gap-1.5">{l.majors.map((m) => <ListedSite key={m.name} m={m} money={money} />)}</ul>
        </div>
        <div>
          <div className="meta mb-2">Price-comparison sites</div>
          <ul className="list-none m-0 p-0 grid grid-cols-1 gap-1.5">{l.metas.map((m) => <ListedSite key={m.name} m={m} money={money} />)}</ul>
        </div>
      </div>
      {l.others.length > 0 && (
        <p className="text-[13.5px] text-ink-60 mt-5 max-w-[84ch]">
          <span className="text-ink">{l.others.length} smaller resellers also showed a rate:</span> {l.others.slice(0, 14).join(', ')}{l.others.length > 14 ? `, and ${l.others.length - 14} more` : ''}. Many of them resell rooms bought through a wholesaler, which is one way a rate below your own appears.
        </p>
      )}
      {(l.google || l.reviewSites.length > 0) && (
        <div className="mt-6">
          <div className="meta mb-2">Ratings Google shows on your listing</div>
          <ul className="list-none m-0 p-0 flex flex-wrap gap-2">
            {l.google && <li className="border border-edge px-3 py-2 text-[13px]"><span className="text-ink-60">Google </span><span className="num">{l.google.rating.toFixed(1)}</span><span className="text-ink-40"> / 5{l.google.reviews != null ? ` · ${l.google.reviews.toLocaleString('en-US')}` : ''}</span></li>}
            {l.reviewSites.map((r) => (
              <li key={r.source} className="border border-edge px-3 py-2 text-[13px]"><span className="text-ink-60">{r.source} </span><span className="num">{Number.isInteger(r.rating) ? r.rating : r.rating.toFixed(1)}</span><span className="text-ink-40"> / {r.max}{r.reviews != null ? ` · ${r.reviews.toLocaleString('en-US')}` : ''}</span></li>
            ))}
          </ul>
        </div>
      )}
      {l.ranking.length > 0 && (
        <p className="meta mt-5 max-w-[84ch]">On a search for your name, these sites rank on the first page beside your own: {l.ranking.map((r) => `${r.domain} (${ordinal(r.position)})`).join(', ')}.</p>
      )}
    </Section>
  );
}

/** The hotel's name, address, phone and times, as each place gives them. */
function Facts({ a }: { a: Assessment }) {
  if (!a.facts.length) return null;
  const off = a.facts.filter((f) => f.state === 'differs').length;
  return (
    <Section fold id="facts" title="Your details, side by side"
      kicker="Shown, not graded. Your name, address, phone and check-in times as Google’s hotel listing, Google Maps, your own website and Tripadvisor give them. A detail is left out when only one of them gave it.">
      <p className="headline text-[19px] sm:text-[22px] max-w-[60ch] mb-4">{off ? <><span className="grade--c">{off} of {a.facts.length}</span> {off === 1 ? 'isn’t' : 'aren’t'} the same everywhere.</> : 'Nothing we could compare disagrees.'}</p>
      <dl className="m-0 text-[13.5px] divide-y divide-[var(--edge)]">
        {a.facts.map((f) => (
          <div key={f.key} className="grid grid-cols-1 sm:grid-cols-[150px_1fr] gap-x-4 gap-y-1 py-3">
            <dt className="font-medium">{f.label}{f.state === 'differs' && <span className="block text-[12px] font-normal grade--c">differs</span>}{f.state === 'unsure' && <span className="block text-[12px] font-normal text-ink-40">couldn’t tell</span>}</dt>
            <dd className="m-0"><ul className="list-none m-0 p-0 space-y-1">{f.values.map((v) => <li key={v.source}><span className="break-words">{v.value}</span> <span className="text-ink-40">{v.source}</span></li>)}</ul></dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

/** Instagram followers of the hotel and of the hotels it's compared with. */
function Followers({ a }: { a: Assessment }) {
  const f = a.followers;
  if (!f) return null;
  const rows = [{ name: a.identity.name, ...f.own, mine: true }, ...f.hotels.map((h) => ({ ...h, mine: false }))].sort((x, y) => y.followers - x.followers);
  const max = Math.max(1, ...rows.map((r) => r.followers));
  return (
    <Section fold id="followers" title="Instagram following in your comp set"
      kicker="Followers of the account each hotel’s own website links to. A hotel whose page is on its brand’s website, or that links to a group account, is left out. Follower counts can be bought, so read them as reach, not as quality.">
      <ul className="list-none m-0 p-0 space-y-1.5 max-w-[640px]">
        {rows.map((r) => (
          <li key={r.username} className="grid grid-cols-[minmax(0,40%)_1fr_auto] items-center gap-3 text-[13px]">
            <span className={`truncate ${r.mine ? 'font-semibold' : 'text-ink-60'}`}>{r.name}</span>
            <span className="h-[10px] bg-edge" aria-hidden="true"><span className="block h-full" style={{ width: `${(r.followers / max) * 100}%`, background: r.mine ? 'var(--accent)' : 'var(--ink-40)' }} /></span>
            <span className={`num w-[70px] text-right ${r.mine ? 'font-semibold' : ''}`}>{r.followers.toLocaleString('en-US')}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Ads({ a }: { a: Assessment }) {
  const ads = a.ads;
  if (!ads || (!ads.brand && !ads.you.detail && ads.you.google == null && ads.you.meta == null)) return null;
  const cell = (v: boolean | null) =>
    v == null ? <span className="text-ink-40">couldn’t tell</span>
      : v ? <span className="inline-flex items-center gap-2"><span className="inline-block w-2 h-2 rounded-full" style={{ background: 'var(--accent)' }} />seen</span>
        : <span className="text-ink-40">none found</span>;
  return (
    <Section fold id="ads" title="Advertising we could see"
      kicker="Observed, not graded. Public ad libraries show whether ads exist. They say nothing about budget, targeting or return, and a search that shows no ad doesn’t prove there isn’t one.">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="meta text-left"><th className="font-normal py-1.5">your hotel</th><th className="font-normal py-1.5 w-[28%]">Google ads</th><th className="font-normal py-1.5 w-[28%]">Meta ads</th></tr>
        </thead>
        <tbody>
          {[ads.you, ...ads.rivals].map((r, i) => (
            <tr key={r.name} className="border-t border-edge">
              <td className={`py-2 pr-3 ${i === 0 ? 'font-semibold' : ''}`}>{r.name}</td>
              <td className="py-2">{cell(r.google)}</td>
              <td className="py-2">{cell(r.meta)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {ads.you.detail && (
        <p className="text-[14px] text-ink-60 mt-4 max-w-[70ch]">
          <span className="text-ink">Your own ads:</span>{' '}
          {ads.you.detail.googleRecent == null ? 'Google’s library couldn’t be read. '
            : ads.you.detail.googleRecent > 0 ? <>{ads.you.detail.googleRecent} Google {ads.you.detail.googleRecent === 1 ? 'ad' : 'ads'} for your site ran in the last 45 days{ads.you.detail.googleFormats.length > 0 ? ` (${ads.you.detail.googleFormats.join(', ')})` : ''}. </>
              : ads.you.detail.googleTotal ? <>No Google ad for your site has run in the last 45 days{ads.you.detail.googleLast ? `; the last one showed on ${day(ads.you.detail.googleLast)}` : ''}. </>
                : 'Google’s library lists no ads for your website. '}
          {ads.you.detail.metaLive == null ? 'Meta’s library couldn’t be read.'
            : ads.you.detail.metaLive > 0 ? <>{ads.you.detail.metaLive} Meta {ads.you.detail.metaLive === 1 ? 'ad is' : 'ads are'} live from “{ads.you.detail.metaPage}”{ads.you.detail.metaSince ? `, ${ads.you.detail.metaLive === 1 ? 'running' : 'the oldest running'} since ${day(ads.you.detail.metaSince)}` : ''}.</>
              : <>No live Meta ad comes from a page with your name{ads.you.detail.metaOthers.length > 0 ? `, though live ads from ${ads.you.detail.metaOthers.join(', ')} use your name` : ''}.</>}
        </p>
      )}
      {ads.brand && (
        <p className="text-[14px] text-ink-60 mt-4 max-w-[70ch]">
          <span className="text-ink">On a search for “{ads.brand.query}”:</span>{' '}
          {ads.brand.others.length > 0
            ? <>{ads.brand.others.length} other {ads.brand.others.length === 1 ? 'site was' : 'sites were'} advertising on your name ({ads.brand.others.join(', ')}){ads.brand.own ? ', alongside your own ad.' : ', and you weren’t.'}</>
            : ads.brand.own ? 'yours was the only ad.' : 'nobody was advertising on your name when we looked.'}
          {' '}One search at one moment, so ads can come and go.
        </p>
      )}
      <p className="meta mt-3 max-w-[84ch]">
        Google’s Ads Transparency Center, searched by your website, and Meta’s Ad Library, searched by your hotel’s name. We don’t look up other hotels’ ads.
        {ads.you.googleBy.length > 0 && ` The Google ads for your site run under ${ads.you.googleBy.join(', ')}.`}
        {' '}Ads placed under a management group or agency name can be missed.
      </p>
    </Section>
  );
}

function AiSample({ a }: { a: Assessment }) {
  if (!a.ai.samples.length) return null;
  return (
    <Section fold id="ai" title="AI assistants: what we asked"
      kicker="A sample, not a ranking. It counts for one point of the grade.">
      {a.ai.queries.map((q) => (
        <div key={q} className="mb-4">
          <p className="text-[14px]">“{q}”</p>
          <ul className="list-none m-0 p-0 mt-2 flex flex-wrap gap-2">
            {a.ai.samples.filter((s) => s.query === q).map((s) => (
              <li key={s.surface} className="border border-edge-strong rounded px-3 py-1.5 text-[13px] max-w-[60ch]">
                <span className="font-semibold">{s.surface}</span>{' '}
                {s.valid ? (s.mentioned ? <span className="grade--a">named the hotel</span> : <span className="text-ink-60">didn’t name the hotel</span>)
                  : <span className="text-ink-40">no usable answer ({s.why})</span>}
                {s.named.length > 0 && <span className="block text-ink-60 mt-1">From your comparison set it named {s.named.join(', ')}.</span>}
                {s.sources.length > 0 && <span className="block text-ink-40 mt-1">It drew on {s.sources.join(', ')}.</span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="meta max-w-[80ch]">
        {a.ai.queries.length <= 1 && 'One broad question favours the largest and best-known hotels. It can’t show that a hotel is invisible to AI, and we don’t treat it that way. '}
        Asked {day(a.ai.samples[0]?.when)}. Answers change from one request to the next.
      </p>
    </Section>
  );
}

const MARK: Record<Check['status'], { cls: string; word: string; glyph: 'tick' | 'cross' | 'bang' | 'query' }> = {
  pass: { cls: 'check-mark--pass', word: 'good', glyph: 'tick' },
  partial: { cls: 'check-mark--partial', word: 'could be better', glyph: 'bang' },
  fail: { cls: 'check-mark--fail', word: 'needs work', glyph: 'cross' },
  unknown: { cls: 'check-mark--unknown', word: 'couldn’t see', glyph: 'query' },
  na: { cls: 'check-mark--unknown', word: 'doesn’t apply', glyph: 'query' },
};

/** A check's mark. One that is shown and never graded has its own: a dot, or a bang when two sources disagree. */
const markOf = (c: Check) => (!c.shownOnly || !c.seen ? (c.shownOnly ? MARK.unknown : MARK[c.status]) : c.differs ? { cls: 'check-mark--partial', word: 'worth a look', glyph: 'bang' as const } : { cls: 'check-mark--unknown', word: 'not graded', glyph: 'dot' as const });

function Mark({ m }: { m: ReturnType<typeof markOf> }) {
  return (
    <span className={`check-mark ${m.cls}`} aria-hidden="true">
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {m.glyph === 'tick' && <path d="M2.5 6.4l2.3 2.3 4.7-5.2" />}
        {m.glyph === 'cross' && <path d="M3 3l6 6M9 3l-6 6" />}
        {m.glyph === 'bang' && <path d="M6 2.6v4.2M6 9.3v.1" />}
        {m.glyph === 'dot' && <path d="M6 6v.1" strokeWidth="3" />}
        {m.glyph === 'query' && <path d="M4.2 4.4a1.9 1.9 0 113 1.5c-.7.5-1.2.8-1.2 1.6M6 9.4v.1" />}
      </svg>
    </span>
  );
}

/** One thing we checked: what it is and what we saw. Open it for why it matters, who fixes it and a way to correct us. */
function CheckRow({ c, part }: { c: Check; part: string }) {
  const bad = toWork(c);
  return (
    <li>
      <details onToggle={(e) => { if (e.currentTarget.open) track('evidence_open', { part }); }}>
        <summary className="check-row">
          <Mark m={markOf(c)} />
          <span className="min-w-0">
            <span className="flex flex-wrap items-baseline justify-between gap-x-4">
              <span className={`check-name text-[15px] ${c.earned == null ? 'text-ink-60' : 'font-medium'}`}>{c.label}{!bad && <span className="sr-only"> ({markOf(c).word})</span>}</span>
              {bad && <span className={`text-[12px] ${c.status === 'fail' ? 'grade--f' : 'grade--c'}`}>{MARK[c.status].word}</span>}
            </span>
            <span className={`block text-[13.5px] mt-0.5 ${bad || c.earned == null ? 'text-ink-60' : 'text-ink-40'}`}>{c.observed}</span>
          </span>
        </summary>
        <div className="pl-9 pb-4 text-ink-60">
          <dl className="m-0 space-y-1.5">
            {c.why && <Fact k="Why it matters">{c.why}</Fact>}
            {c.owner && <Fact k={bad ? 'Who fixes it' : 'Who looks after it'}>{OWNERS[c.owner]}</Fact>}
            {c.source && <Fact k="Where we looked">{c.source}{day(c.when) ? `, ${day(c.when)}` : ''}</Fact>}
          </dl>
          <div className="mt-2 flex flex-wrap"><Wrong finding={`${part}.${c.id}`} /></div>
        </div>
      </details>
    </li>
  );
}

/** What each part of the grade is for, in the owner's words. */
const GOAL: Record<string, string> = {
  booking: 'Get guests from your listing to a booking',
  rates: 'Make your own rate the one worth booking',
  reputation: 'Earn the rating that wins the click',
  discovery: 'Be found when guests search for you',
  profiles: 'Keep every listing complete and correct',
  media: 'Show the hotel well',
  speed: 'Load fast on a phone',
  brand: 'Say clearly what kind of hotel you are',
  social: 'Be present where guests look you up',
  contact: 'Make it easy to reach you',
  ai: 'Be named when guests ask AI',
};

const verdict = (score: number | null) => (score == null ? 'Not seen' : score >= 90 ? 'Strong' : score >= 80 ? 'Good' : score >= 70 ? 'Fair' : score >= 60 ? 'Weak' : 'Poor');
/** Under half of a part was read. A score from the little we saw would mislead ("100" from one check in six), so none is shown. */
const unread = (f: FunctionResult) => !f.brandRun && f.score != null && f.coverage < 0.5;
const partScore = (f: FunctionResult) => (unread(f) ? null : f.score);
const partWord = (f: FunctionResult) => (f.brandRun ? 'Run by your brand' : f.word ? f.word : unread(f) ? 'Mostly unread' : verdict(f.score));
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** One part of the grade: its aim, its score, every check, then its charts. */
function Part({ f, n, children }: { f: FunctionResult; n: number; children?: ReactNode }) {
  // Shown and never graded: listed on their own when we saw something, and with the unseen ones when we didn't.
  const told = f.checks.filter((c) => c.shownOnly && c.seen);
  const rows = f.checks.filter((c) => !c.notBuilt && !told.includes(c));
  const later = f.checks.filter((c) => c.notBuilt);
  const work = rows.filter(toWork).length;
  // What needs work is on the page. The rest waits behind one line, unless there is nothing good to report.
  const good = rows.filter((c) => c.status === 'pass').length;
  const rest = good && !f.brandRun ? rows.filter((c) => !toWork(c)) : [];
  const shown = rows.filter((c) => !rest.includes(c));
  const blind = rest.filter((c) => c.status === 'unknown' || c.shownOnly).length;
  return (
    <section id={`fn-${f.key}`} className="scroll-mt-20">
      <div className="flex items-end justify-between gap-4 px-1 mb-3">
        <div className="min-w-0">
          <div className="text-ink-60 text-[14px]">{n}. {f.name} <span className="meta">{f.brandRun ? 'not graded' : `${f.weight} of 100 points`}</span></div>
          <h3 className="headline text-[20px] sm:text-[23px] mt-0.5">{GOAL[f.key] ?? f.name}</h3>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <span className={`text-[13px] ${partScore(f) == null ? 'text-ink-60' : toneFor(f.score)}`}>{work ? `${work} to work on` : partWord(f).toLowerCase()}</span>
          <Ring score={partScore(f)} size={40} label={`${f.name}: ${partScore(f) ?? partWord(f).toLowerCase()}`} />
        </div>
      </div>
      <div className="panel overflow-hidden">
        <div className="px-5 sm:px-8 py-5">
          {f.covers && <p className="text-ink-60 text-[13.5px] mb-2 max-w-[72ch]">{f.covers}</p>}
          {shown.length > 0 && <ul className="list-none m-0 p-0 divide-y divide-[var(--edge)]">{shown.map((c) => <CheckRow key={c.id} c={c} part={f.key} />)}</ul>}
          {rest.length > 0 && (
            <details className={shown.length ? 'border-t border-edge pt-3' : 'pt-1'}>
              <summary className="disclose">See {good} good {good === 1 ? 'check' : 'checks'}{blind > 0 && ` and ${blind} we couldn’t see`}</summary>
              <ul className="list-none m-0 p-0 mt-1 divide-y divide-[var(--edge)]">{rest.map((c) => <CheckRow key={c.id} c={c} part={f.key} />)}</ul>
            </details>
          )}
          {told.length > 0 && (
            <div className="border-t border-edge pt-3">
              <div className="meta">Shown, not graded</div>
              <ul className="list-none m-0 p-0 divide-y divide-[var(--edge)]">{told.map((c) => <CheckRow key={c.id} c={c} part={f.key} />)}</ul>
            </div>
          )}
          {later.length > 0 && (
            <details className="border-t border-edge pt-3">
              <summary className="disclose">Not assessed yet: {later.length} {later.length === 1 ? 'thing' : 'things'}</summary>
              <ul className="list-none m-0 p-0 mt-2 space-y-1.5 text-[13.5px] text-ink-60 max-w-[72ch]">{later.map((c) => <li key={c.id}><span className="text-ink">{c.label}.</span> {c.why}</li>)}</ul>
            </details>
          )}
        </div>
        {children}
      </div>
    </section>
  );
}

/** Every part's score, each a link to its checks: beside the report on a wide screen, above the checks on a phone. */
function PartsNav({ a }: { a: Assessment }) {
  return (
    <nav aria-label="Parts of the grade">
      {a.functions.map((f) => (
        <a key={f.key} href={`#fn-${f.key}`} className="grid grid-cols-[28px_1fr_auto] items-center gap-x-2.5 py-[5px] text-ink hover:no-underline group">
          <Ring score={partScore(f)} size={28} label={`${f.name}: ${partScore(f) ?? partWord(f).toLowerCase()}`} />
          <span className="min-w-0">
            <span className="block text-[13px] leading-tight font-medium group-hover:text-accent">{f.name}</span>
            <span className={`block text-[12px] leading-tight ${partScore(f) == null ? 'text-ink-60' : toneFor(f.score)}`}>{partWord(f)}</span>
          </span>
          {!f.brandRun && <span className="meta tabular">{f.weight} {f.weight === 1 ? 'pt' : 'pts'}</span>}
        </a>
      ))}
    </nav>
  );
}

/** The grade and every part's score, kept beside the report on a wide screen. Phones get the grade in the first panel. */
function Side({ a }: { a: Assessment }) {
  return (
    <aside className="side panel hidden lg:block px-6 py-6">
      {a.graded ? (
        <div className="text-center">
          <div className="relative inline-block align-top" role="img" aria-label={`Grade ${a.letter}, ${a.score} out of 100`}>
            <svg width="140" height="140" viewBox="0 0 44 44" className={toneFor(a.score)} aria-hidden="true">
              <circle cx="22" cy="22" r="19" fill="none" stroke="var(--edge-strong)" strokeWidth="2.6" />
              <circle cx="22" cy="22" r="19" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"
                strokeDasharray={`${((a.score ?? 0) / 100) * 2 * Math.PI * 19} ${2 * Math.PI * 19}`} transform="rotate(-90 22 22)" />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="num text-[42px] leading-none font-semibold">{a.score}</span>
              <span className="meta mt-1">of 100</span>
            </div>
          </div>
          <div className="flex items-baseline gap-2.5 justify-center mt-3">
            <Grade letter={a.letter} className="text-[40px]" />
            <span className="headline text-[21px]">{a.gradeState === 'partial' ? 'partial' : verdict(a.score)}</span>
          </div>
        </div>
      ) : <p className="headline text-[21px]">No grade yet</p>}
      <div className="mt-4">
        <div className="hatch h-[6px] relative"><div className="absolute inset-y-0 left-0 bg-[var(--accent)]" style={{ width: pct(a.coverage) }} /></div>
        <p className="meta mt-1.5">{a.graded ? 'Rests on' : 'We could observe'} <span className="text-ink num">{pct(a.coverage)}</span> of the assessment.{a.coverage < 0.995 && ' The rest couldn’t be seen from outside and isn’t counted.'}</p>
      </div>
      <div className="mt-4 pt-3 border-t border-edge"><PartsNav a={a} /></div>
    </aside>
  );
}

function Example({ a }: { a: Assessment }) {
  const [copied, setCopied] = useState(false);
  const ex = a.example;
  if (!ex) return null;
  return (
    <Section id="example" title="One improvement, drafted for you" kicker={`From this finding: ${ex.finding}`}>
      <h3 className="font-semibold text-[16px]">{ex.title}</h3>
      <p className="text-ink-60 text-[14px] mt-1.5 max-w-[76ch]">{ex.intro}</p>
      <pre className="code mt-4"><code>{ex.code}</code></pre>
      <div className="flex flex-wrap items-center gap-3 mt-3 no-print">
        <button type="button" className="btn" onClick={async () => {
          try { await navigator.clipboard.writeText(ex.code); setCopied(true); setTimeout(() => setCopied(false), 2000); track('copy_example', { hotel: a.identity.name }); } catch { /* clipboard blocked */ }
        }}>{copied ? 'copied' : 'copy the code'}</button>
        <span className="meta">{ex.handoff}</span>
      </div>
    </Section>
  );
}

function Correction({ audit }: { audit: Audit }) {
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'error'>('idle');
  if (state === 'sent') return <p className="text-[14px]" role="status">Thanks. A person reads every correction, and it’s free to send one.</p>;
  return (
    <form className="no-print" onSubmit={async (e) => {
      e.preventDefault();
      if (text.trim().length < 5) return;
      setState('busy');
      const ok = await sendCorrection({ hotel: audit.hotelName, city: audit.city, state: audit.state }, text.trim());
      setState(ok ? 'sent' : 'error');
      if (ok) track('correction_sent', { hotel: audit.hotelName });
    }}>
      <label htmlFor="correction" className="text-[13px] font-medium block mb-2">Something wrong? Tell us what and we’ll fix the record.</label>
      <textarea id="correction" rows={3} value={text} onChange={(e) => { setText(e.target.value); if (state === 'error') setState('idle'); }}
        className="input w-full" placeholder="For example: that Instagram account isn’t ours, or these aren’t our real competitors." />
      <div className="flex flex-wrap items-center gap-3 mt-2.5">
        <button type="submit" className="btn" disabled={state === 'busy' || text.trim().length < 5}>{state === 'busy' ? 'sending' : 'send correction'}</button>
        {state === 'error' && <span className="text-attention text-[13px]" role="alert">That didn’t send. Email hello@hotelgrader.com instead.</span>}
      </div>
    </form>
  );
}

/** The letter, or why there isn't one, and how sure we are. */
function GradeLine({ a, changeHref, onRecheck }: { a: Assessment; changeHref: string; onRecheck?: () => void }) {
  const seen = <p className="meta mt-1.5">{a.counts.observed} of {a.counts.checks} checks observed{day(a.scannedAt) && ` · scanned ${day(a.scannedAt)}`}</p>;
  const again = (text: string) => onRecheck && <button type="button" className="btn btn--sm" onClick={onRecheck}>{text}</button>;
  if (a.gradeState === 'incomplete') {
    const n = a.priorities.length;
    return (
      <div>
        <h2 className="headline text-[22px] sm:text-[25px]">No grade yet</h2>
        <p className="text-[14.5px] mt-2 max-w-[70ch]">
          We could observe {pct(a.coverage)} of the assessment for {a.identity.name}. Below {pct(MIN_COVERAGE)} we don’t give a letter. What we did see is below{n > 0 ? `, and ${n} ${n === 1 ? 'finding is' : 'findings are'} still worth acting on` : ''}.
          {a.gaps.length > 0 && ` Mostly unread: ${a.gaps.map((g) => g.name.toLowerCase()).join(', ')}.`}
        </p>
        {seen}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-3 no-print">{again('Try again')}{changeHref && <a className="text-[14px]" href={changeHref}>Not this hotel?</a>}</div>
      </div>
    );
  }
  return (
    <div>
      <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] items-center gap-x-5 gap-y-2">
        <p className="flex items-baseline gap-2 text-[15px] font-medium">Grade <Grade letter={a.letter} className="text-[46px] sm:text-[38px]" />{a.gradeState === 'partial' && <span className="text-ink-60 font-normal">· partial</span>}<span className="lg:hidden text-ink-60 font-normal ml-1">{a.score} of 100</span></p>
        <div className="min-w-0">
          <p className="text-[14px]"><span className="font-medium">Confidence: {a.confidence.level}.</span> <span className="text-ink-60">{a.confidence.why}</span></p>
          {seen}
        </div>
      </div>
      {a.deductions.length > 0 && (
        <p className="text-[14px] mt-3 max-w-[72ch]"><span className="font-medium">{a.deductions.reduce((n, d) => n + d.points, 0)} points came off this grade.</span> {a.deductions.map((d) => d.why).join(' ')} <a className="no-print" href="#safety">See the safety checks</a></p>
      )}
      {a.gradeState === 'partial' && (
        <div className="mt-4 text-[14px] max-w-[72ch]">
          {a.gaps.length === 1
            ? <p>Partial grade. We couldn’t read <span className="font-medium">{a.gaps[0].name}</span>: {a.gaps[0].why} It carries {a.gaps[0].weight}% of the grade, so the letter rests on the rest and could move either way.</p>
            : <>
                <p>Partial grade. We couldn’t read these parts:</p>
                <ul className="list-none m-0 p-0 my-1.5 space-y-0.5">{a.gaps.map((g) => <li key={g.key}><span className="font-medium">{g.name}</span>: {g.why}</li>)}</ul>
                <p>They carry {a.gaps.reduce((n, g) => n + g.weight, 0)}% of the grade, so the letter rests on the rest and could move either way.</p>
              </>}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-3 no-print">{again('Run it again')}<a href="#correct">Wrong website?</a></div>
        </div>
      )}
    </div>
  );
}

/** The 30-second version: which hotel, the grade, where it stands, and what to do first. */
function Top({ a, audit, photo, changeHref, onRecheck, notes }: { a: Assessment; audit: Audit; photo: string; changeHref: string; onRecheck?: () => void; notes: boolean }) {
  const { flag, softBrand, flags, place, website } = a.identity;
  const { counts, summary } = a;
  const first = summary.findings;
  return (
    <section className="panel px-5 sm:px-8 py-7">
      <p className="print-only meta mb-3">Report card from hotelgrader.com</p>
      <div className="flex items-start justify-between gap-4 sm:gap-8">
        <div className="min-w-0">
          <h1 tabIndex={-1} className="headline text-[27px] sm:text-[34px] !outline-none">{audit.hotelName}</h1>
          <p className="text-ink-60 text-[14px] mt-2">
            {place}{softBrand && <> <span className="tag">{softBrand.name}, {softBrand.parent}</span></>}{website && <> · {website}</>}{changeHref && <span className="no-print"> · <a className="link" href={changeHref}>not this hotel?</a></span>}
          </p>
        </div>
        {photo && <img src={photo} alt={`${audit.hotelName}, from its Google listing`} width={168} height={112} referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.hidden = true; }} className="no-print shrink-0 w-[92px] h-[72px] sm:w-[168px] sm:h-[112px] object-cover rounded-[var(--radius-ctl)] bg-edge" />}
      </div>
      {flags.length > 0 && (
        <div className="mt-4 border border-dashed border-edge-strong rounded px-4 py-3 max-w-[78ch]">
          <p className="text-[13.5px] font-medium">Check this first: we may have matched the wrong record</p>
          <ul className="m-0 mt-1 pl-4 text-[13.5px] text-ink-60 space-y-1">{flags.map((f) => <li key={f}>{f}</li>)}</ul>
          <a href="#correct" className="text-[13.5px] inline-block mt-1.5 no-print">Send a correction</a>
        </div>
      )}
      <div className="mt-5"><GradeLine a={a} changeHref={changeHref} onRecheck={onRecheck} /></div>
      {flag && <p className="text-[14px] mt-3">Graded as a {flag.parent} hotel. {counts.brandRun} checks are run by your brand and not graded.</p>}

      {summary.position && (
        <div className="mt-6 pt-5 border-t border-edge">
          <h2 className="label label--ink">Where you stand</h2>
          <p className="text-[15px] mt-1.5">{summary.position}{a.choice && <> <a className="no-print" href="#choice">{(a.choice.ranks?.of ?? 0) - 1 > a.choice.peers ? `See the ${a.choice.peers} closest hotels` : `See the ${a.choice.peers} hotels compared`}</a></>}</p>
        </div>
      )}

      <div className="mt-6 pt-5 border-t border-edge">
        <h2 className="label label--ink">{first.length ? `${things(first.length)} to do first` : counts.needWork ? 'Nothing big enough to put first' : 'Nothing we could see needs work'}</h2>
        {first.length > 0 && (
          <ol className="list-none m-0 p-0 mt-3 space-y-3.5">
            {first.map((f, i) => (
              <li key={f.id} className="grid grid-cols-[20px_1fr] gap-x-2">
                <span className="num text-ink-40 text-[15px]" aria-hidden="true">{i + 1}</span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><a href={`#fix-${f.id}`} className="text-ink hover:text-accent font-semibold text-[16px] leading-snug">{f.title}</a><Owner id={f.ownerKey} /></div>
                  <p className="text-ink-60 text-[14px] mt-0.5">{f.saw}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
        <div className="flex flex-wrap gap-2.5 mt-6 no-print">
          {notes && <a href="#notes" className="btn btn--primary">Send these to the right people</a>}
          <a href="#checks" className="btn">See every check</a>
        </div>
        <p className="meta mt-4">Online presence only, from a public scan. We could see {counts.observed} of {counts.checks} checks, and {counts.needWork === 0 ? 'none of those needs work' : `${counts.needWork} of those ${counts.needWork === 1 ? 'needs' : 'need'} work`}.</p>
      </div>
    </section>
  );
}

/** Every owner in the third person, for the page a note opens on. */
const THEM: Record<OwnerKey, string> = {
  gm: 'the general manager', revenue: 'the revenue manager', marketing: 'the marketing team',
  web: 'the website provider', engine: 'the booking-engine provider', brand: 'the brand',
};

/** The report speaks to the hotel ("your site"). A note speaks for it ("our site"). */
const ours = (text: string) => text.replace(/\b(y)our(s?)\b/gi, (_, y, s) => `${y === 'Y' ? 'O' : 'o'}ur${s}`);

/**
 * What a note's link opens (?for=web): the note's own list with the evidence behind it, and nothing about the
 * grade. The scan is read again every day, so items drop off once they're fixed.
 */
function ForView({ a, audit, owner, kit }: { a: Assessment; audit: Audit; owner: OwnerKey; kit?: Kit }) {
  useEffect(() => { track('for_view', { id: owner }); }, [owner]);
  const checks = new Map(a.functions.flatMap((f) => f.checks.map((c) => [`${f.key}.${c.id}`, c] as const)));
  // In the note's words. If the notes couldn't be written, in the report's.
  const items = kit?.items
    ? kit.items.map((x, i) => ({ ...x, title: kit.covers[i] }))
    : a.priorities.filter((p) => p.ownerKey === owner).map((p) => ({ id: p.id, title: p.title, sure: p.confidence === 'Confirmed', saw: p.evidence, done: p.outcome }));
  const unread = a.functions.flatMap((f) => f.checks).filter((c) => c.owner === owner && c.status === 'unknown' && !c.notBuilt).length;
  const full = new URL(window.location.href);
  full.searchParams.delete('for');
  full.hash = '';
  return (
    <div className="report max-w-[860px] mx-auto">
      <article className="panel overflow-hidden [&>section:first-child]:border-t-0">
        <section className="px-5 sm:px-8 py-7">
          <h1 className="headline text-[27px] sm:text-[34px]">{audit.hotelName}</h1>
          <p className="text-ink-60 text-[14px] mt-2">{[a.identity.place, a.identity.website].filter(Boolean).join(' · ')}</p>
          <p className="text-[15px] mt-4 max-w-[66ch]">
            {items.length
              ? <>Someone working on this hotel shared this list with you. It’s what a public scan of the hotel’s online presence found for {THEM[owner]}{day(a.scannedAt) && `, read ${day(a.scannedAt)}`}.{kit?.items && ' “We” and “our” below mean the hotel.'}</>
              : unread > 0
                ? <>Nothing on this list right now, but it may not be finished. The last scan{day(a.scannedAt) && `, on ${day(a.scannedAt)},`} couldn’t read {unread === 1 ? 'one' : unread} of the things we check for {THEM[owner]}.</>
                : <>There’s nothing left on this list. The last scan{day(a.scannedAt) && `, on ${day(a.scannedAt)},`} found nothing that needs a note to {THEM[owner]}.</>}
          </p>
        </section>
        {([['Confirmed', true], ['Please check', false]] as const).map(([title, sure]) => {
          const here = items.filter((x) => x.sure === sure);
          return here.length > 0 && (
            <Section key={title} title={title}>
              <ul className="list-none m-0 p-0 divide-y divide-[var(--edge)]">
                {here.map((x) => {
                  const p = a.priorities.find((y) => y.id === x.id);
                  const read = p?.reliability ?? checks.get(x.id)?.reliability;
                  return (
                    <li key={x.id} className="fix py-5 first:pt-0 last:pb-0">
                      <h3 className="font-semibold text-[16.5px] leading-snug">{x.title}</h3>
                      <dl className="m-0 mt-2.5 space-y-2">
                        <Fact k="Evidence"><span className="whitespace-pre-line">{x.saw}</span></Fact>
                        <Fact k="Done when">{x.done}</Fact>
                        {p && <Fact k="Check it yourself">{kit?.items ? ours(p.proof) : p.proof}</Fact>}
                        {read && <Fact k="How it was read">{SEEN[read]}</Fact>}
                      </dl>
                    </li>
                  );
                })}
              </ul>
            </Section>
          );
        })}
        {kit?.code?.length ? <Section title="Ready to paste">{kit.code.map((c) => <Code key={c.title} c={c} open onCopy={() => track('kit_copy', { id: `${owner}-code` })} />)}</Section> : null}
      </article>
      <div className="flex flex-wrap gap-2.5 mt-5 no-print">
        <a href={full.toString()} className="btn btn--primary">See the full report</a>
        <a href="/" className="btn" onClick={() => track('grade_another', { from: 'for_view' })}>Grade another hotel</a>
      </div>
    </div>
  );
}

/** Opens every card's evidence while the page prints, so the PDF carries it, and closes what it opened after. */
function usePrintOpen() {
  useEffect(() => {
    const open = () => document.querySelectorAll<HTMLDetailsElement>('.fix details:not([open])').forEach((d) => { d.dataset.printing = '1'; d.open = true; });
    const close = () => document.querySelectorAll<HTMLDetailsElement>('.fix details[data-printing]').forEach((d) => { d.open = false; delete d.dataset.printing; });
    window.addEventListener('beforeprint', open);
    window.addEventListener('afterprint', close);
    return () => { window.removeEventListener('beforeprint', open); window.removeEventListener('afterprint', close); };
  }, []);
}

export default function Report({ audit, crawl = null, live = null, market, changeHref = '', reportUrl, forOwner, onRecheck }: {
  audit: Audit; crawl?: unknown | null; live?: unknown | null; market: MarketView;
  /** Where "not this hotel?" goes. Without it the link isn't shown. */
  changeHref?: string;
  /** The signed link that opens this report without the gate, for the notes to carry. */
  reportUrl?: string;
  /** Show one person their own items, and nothing else. */
  forOwner?: OwnerKey;
  /** Runs the scan again. Without it the report doesn't offer to. */
  onRecheck?: () => void;
}) {
  const a = useMemo(() => assess(audit, crawl, live), [audit, crawl, live]);
  const kits = useMemo(() => {
    // The notes are an extra: if they can't be written, the report still opens.
    try { return fixKit(a, { audit, crawl, live, ...(reportUrl ? { reportUrl } : {}) }); } catch (e) { console.error(e); return []; }
  }, [a, audit, crawl, live, reportUrl]);
  const hotel = useMemo(() => ({ hotel: audit.hotelName, city: audit.city, state: audit.state, version: a.version }), [audit, a]);
  usePrintOpen();
  useUnfold();

  if (forOwner) return <Hotel.Provider value={hotel}><ForView a={a} audit={audit} owner={forOwner} kit={kits.find((k) => k.id === forOwner)} /></Hotel.Provider>;

  const { counts } = a;
  const { flag, hotelClass, classSource } = a.identity;
  // The checks that carry points and had nothing to go on this time. What we never check has its own line in each part.
  const unseen = a.functions.filter((f) => !f.brandRun).map((f) => ({ ...f, missed: f.checks.filter((c) => c.earned == null && c.max > 0 && !c.notBuilt && !c.brandRun) })).filter((f) => f.missed.length);
  const hidden = counts.checks - counts.observed;
  const coded = kits.some((k) => k.id === 'web' && k.code?.length);
  // The charts that belong with a part sit inside that part.
  const extras: Record<string, ReactNode> = {
    booking: <><Safety a={a} /><Access a={a} /></>,
    rates: <Prices a={a} />,
    reputation: <><Choice a={a} audit={audit} market={market} /><Recent a={a} /><Themes a={a} /><Voice a={a} /></>,
    discovery: <Visibility a={a} />,
    profiles: <><Listings a={a} /><Facts a={a} /></>,
    social: <Followers a={a} />,
    media: <Photos a={a} />,
    speed: <Speed a={a} />,
    brand: <Positioning a={a} />,
    ai: <AiSample a={a} />,
  };

  return (
    <Hotel.Provider value={hotel}>
      <div className="report grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] gap-6 lg:gap-8 items-start">
        <Side a={a} />

        <div className="min-w-0 space-y-6">
          {/* 1. The 30-second version */}
          <Top a={a} audit={audit} photo={facePhoto(live)} changeHref={changeHref} onRecheck={onRecheck} notes={kits.length > 0} />

          {/* 2. Every recommendation */}
          {(a.priorities.length > 0 || a.strengths.length > 0) && (
            <article className="panel overflow-hidden">
              <section id="priorities" className="px-5 sm:px-8 py-7 scroll-mt-20">
                {a.priorities.length > 0 && (
                  <>
                    <h2 className="label label--ink">What to do, and who does it</h2>
                    <p className="text-ink-60 text-[13.5px] mt-1 mb-6">In order of how many points of the grade each one could move.</p>
                    <ol className="list-none m-0 p-0 divide-y divide-[var(--edge)]">
                      {a.priorities.map((p, i) => <PriorityCard key={p.id} p={p} n={i + 1} kit={kits.find((k) => k.id === p.ownerKey)} />)}
                    </ol>
                  </>
                )}
                {a.strengths.length > 0 && (
                  <div className={a.priorities.length ? 'mt-1 pt-6 border-t border-edge' : ''}>
                    <h2 className="label label--ink">Working well</h2>
                    <ul className="list-none m-0 p-0 mt-3 grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2.5">
                      {a.strengths.map((s) => (
                        <li key={s.label} className="text-[13.5px]"><span className="grade--a mr-2" aria-hidden="true">●</span><span className="font-medium">{s.label}.</span> <span className="text-ink-60">{s.observed}</span></li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            </article>
          )}

          {/* 3. A note for each person */}
          <Notes kits={kits} />

          {/* 4. Every check, part by part. On paper, one line for each part. */}
          <div id="checks" className="px-1 pt-6 scroll-mt-14">
            <h2 className="headline text-[26px] sm:text-[32px] leading-tight">{counts.observed} things checked, {counts.needWork} need work</h2>
            <p className="text-ink-60 text-[13.5px] mt-3 max-w-[72ch]">
              The eleven parts are in order of weight in the grade.{hidden > 0 && (hidden === 1 ? ' One more thing couldn’t be seen from outside. It’s marked with a question mark and left out of the grade.' : ` ${hidden} more things couldn’t be seen from outside. They’re marked with a question mark and left out of the grade.`)}
              <span className="no-print"> Open a check for why it matters, who fixes it, or to tell us it’s wrong.</span>
            </p>
            {flag && counts.brandRun > 0 && <p className="text-[13.5px] mt-2">{counts.brandRun} checks are run by {flag.parent} and aren’t graded.</p>}
            <details className="panel px-5 py-3 mt-5 lg:hidden no-print">
              <summary className="disclose justify-between w-full">The eleven parts of the grade</summary>
              <div className="mt-2"><PartsNav a={a} /></div>
            </details>
            <ul className="print-only list-none m-0 p-0 mt-4 text-[13px]">
              {a.functions.map((f) => {
                const n = f.checks.filter(toWork).length;
                return <li key={f.key} className="grid grid-cols-[1fr_auto] gap-x-6 py-1.5 border-t border-edge"><span><span className="font-medium">{f.name}</span> <span className="text-ink-60">{f.weight} of 100 points</span></span><span>{f.brandRun ? 'run by your brand, not graded' : `${partScore(f) == null ? partWord(f).toLowerCase() : `${f.score} out of 100`}${n ? `, ${n} to work on` : ''}`}</span></li>;
              })}
            </ul>
          </div>
          <div className="space-y-10 no-print">
            {a.functions.map((f, i) => <Part key={f.key} f={f} n={i + 1}>{extras[f.key]}</Part>)}
          </div>

          {/* Reported, not graded */}
          {(a.ads || (a.example && !coded)) && (
            <article className="panel overflow-hidden no-print [&>section:first-child]:border-t-0">
              <Ads a={a} />
              {!coded && <Example a={a} />}
            </article>
          )}

          {/* 5. How the grade works, what it leaves out, corrections */}
          <article className="panel overflow-hidden">
            <section id="method" className="px-5 sm:px-8 py-7 scroll-mt-20">
              <h2 className="label label--ink">How this grade works, and what it can’t see</h2>
              <div className="text-[13.5px] text-ink-60 mt-2 space-y-2 max-w-[80ch]">
                <p className="text-ink text-[14.5px]">{a.headline}</p>
                <p>
                  The grade says how strong the hotel’s online presence is: how guests find it, judge it and book it, as far as a public scan can observe. It isn’t a verdict on the hotel, or on which hotel a guest would pick.
                  {hotelClass && (classSource === 'google'
                    ? <> Google lists it as a <span className="text-ink">{hotelClass}</span> hotel, and we used that class to choose comparisons.</>
                    : <> We placed the hotel in the <span className="text-ink">{hotelClass.toLowerCase()}</span> class to choose comparisons. That’s our model’s estimate, not a star rating.</>)}
                </p>
                {flag && (
                  <p>
                    Your page lives on {flag.site}, so your website, booking engine, page speed and email signup are run by {flag.parent}. They’re left out of the grade. What’s graded is what the property controls: your rates against the booking sites and the hotels around you, reviews and replies, your Google listing and photos, how you show up in local search, and social.
                  </p>
                )}
                {a.siteNote && <p>{a.siteNote}</p>}
              </div>
              <div className="mt-6 no-print"><ImportanceBar fns={a.functions} /></div>
              {unseen.length > 0 && (
                <div className="mt-6 no-print">
                  <h3 className="text-[14px]">Left out of the grade instead of being guessed</h3>
                  <ul className="list-none m-0 p-0 mt-2 grid grid-cols-1 md:grid-cols-2 gap-x-8">
                    {unseen.map((f) => (
                      <li key={f.key} className="py-2.5 border-t border-edge text-[13.5px]">
                        <span className="font-medium">{f.name}</span> <span className="num text-ink-40">{pct(1 - f.coverage)} unseen</span>
                        <p className="text-ink-60 mt-0.5">{[...new Set(f.missed.slice(0, 2).map((c) => c.observed))].join(' ')}{f.missed.length > 2 && ` And ${f.missed.length - 2} more, marked with a question mark in that part.`}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-ink-60 text-[13.5px] mt-5 max-w-[80ch]">
                Also outside any public scan: your occupancy, ADR and RevPAR, your direct-booking share, what your ads return, and how your email programme performs. We can’t see them, so they aren’t in the grade.
              </p>
              <div id="correct" className="mt-7 pt-6 border-t border-edge grid grid-cols-1 md:grid-cols-2 gap-8 scroll-mt-20">
                <Correction audit={audit} />
                <div className="text-[13.5px] text-ink-60">
                  <p>
                    Scored with method v{a.version}: {counts.observed} of {counts.checks} checks had evidence this scan. Public data only. No booking was made and no guest details were entered anywhere.
                  </p>
                  <p className="mt-2"><a href="/methodology">How the grade is built</a>, with every weight and rule.</p>
                </div>
              </div>
            </section>
          </article>
        </div>
      </div>
    </Hotel.Provider>
  );
}
