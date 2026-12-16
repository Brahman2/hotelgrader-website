import { useMemo, useState, type ReactNode } from 'react';
import { assess, type Assessment, type Check, type FunctionResult, type ParityRow, type Priority } from '../../shared/assess.mjs';
import { gradeTone, letterFor, type Audit } from '../lib/hg';
import { sendCorrection } from '../lib/verify';
import { track } from '../lib/track';
import { MarketScatter, Ring, toneFor, type MarketPoint } from './Charts';
import Scanner, { type Blip } from './Scanner';
import type { LatLon } from '../lib/geo';

// The report. A sidebar keeps the grade and every part's score in view; the
// main column opens with what needs work and how the hotel ranks, then what to
// do first, then every check we ran, part by part, with that part's charts.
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

const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const pct = (n: number) => `${Math.round(n * 100)}%`;
// The API stamps scans in UTC without a zone marker; add it so the date is right locally.
function day(stamp?: string | null): string {
  if (!stamp) return '';
  const d = new Date(/^\d{4}-\d\d-\d\d$/.test(stamp) ? `${stamp}T12:00:00` : /(?:Z|[+-]\d\d:?\d\d)$/i.test(stamp) ? stamp : `${stamp}Z`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function Grade({ letter, size }: { letter: string; size: number }) {
  return (
    <span className={`grade ${gradeTone(letter)} tabular`} style={{ fontSize: size }}>
      {letter.charAt(0)}
      <span className="grade-mod">{letter.slice(1)}</span>
    </span>
  );
}

function Section({ id, title, kicker, children }: { id?: string; title: string; kicker?: string; children: ReactNode }) {
  return (
    <section id={id} className="px-5 sm:px-8 py-7 border-t border-edge scroll-mt-20">
      <div className="mb-5">
        <h2 className="label label--ink">{title}</h2>
        {kicker && <p className="text-ink-60 text-[13.5px] mt-1 max-w-[72ch]">{kicker}</p>}
      </div>
      {children}
    </section>
  );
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

const TYPE: Record<Priority['type'], { label: string; tone: string }> = {
  fix: { label: 'Fix', tone: 'grade--f' },
  investigate: { label: 'Check first', tone: 'grade--c' },
  operations: { label: 'About the stay itself', tone: 'grade--d' },
};

function PriorityCard({ p, n, fnName }: { p: Priority; n: number; fnName: string }) {
  const row = (k: string, v: string) => (
    <div className="grid grid-cols-[92px_1fr] gap-3 py-1.5 border-t border-edge text-[13.5px]">
      <dt className="meta pt-[2px]">{k}</dt><dd className="m-0 text-ink-60">{v}</dd>
    </div>
  );
  return (
    <li className="py-5 first:pt-0 grid grid-cols-[34px_1fr] gap-x-3">
      <span className="num text-[22px] leading-none text-ink-40 pt-0.5">{n}</span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-1.5">
          <span className={`text-[11px] font-semibold uppercase tracking-[0.1em] ${TYPE[p.type].tone}`}>{TYPE[p.type].label}</span>
          <span className="meta">{fnName}</span>
        </div>
        <h3 className="font-semibold text-[16.5px] leading-snug">{p.title}</h3>
        <p className="text-[14px] mt-2">{p.evidence}</p>
        <p className="meta mt-2">{p.owner} · effort: {p.effort.toLowerCase()} · {p.confidence.toLowerCase()}</p>
        <dl className="m-0 mt-3">
          {row('Why it matters', p.why)}
          {row('Done looks like', p.outcome)}
          {row('How to confirm', p.proof)}
        </dl>
      </div>
    </li>
  );
}

const pos = (v: number, r: { low: number; high: number }) => Math.max(0, Math.min(99, ((v - r.low) / Math.max(1, r.high - r.low)) * 100));

function Choice({ a, audit, market }: { a: Assessment; audit: Audit; market: MarketView }) {
  const c = a.choice;
  if (!c) return null;
  const plotted = new Set(market.blips.map((b) => b.n));
  const rivals = c.rows.filter((r) => !r.you);
  const you = c.rows.find((r) => r.you);
  const points: MarketPoint[] = you?.rating != null && you.reviews
    ? [...rivals.filter((r) => r.rating != null && r.reviews != null).map((r, i) => ({ label: String(i + 1), name: r.name, rating: r.rating!, reviews: r.reviews! })),
      { label: 'you', name: audit.hotelName, rating: you.rating, reviews: you.reviews, you: true }]
    : [];
  return (
    <Section id="choice" title="How you compare for a guest choosing"
      kicker="A separate question from the grade. A hotel can have a strong online presence and still lose a guest on price, room or location.">
      <p className="headline text-[19px] sm:text-[22px] max-w-[60ch]">{c.verdict}</p>
      {c.ranks?.of ? (
        <p className="meta mt-2">
          In this set of {c.ranks.of}: {[c.ranks.rating != null ? `#${c.ranks.rating} on guest rating` : '', c.ranks.reviews != null ? `#${c.ranks.reviews} on review count` : '', c.ranks.price != null ? `#${c.ranks.price} on price, lowest first` : ''].filter(Boolean).join(' · ')}{c.confidence ? ` · ${c.confidence} confidence` : ''}
        </p>
      ) : null}
      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,300px)_1fr] gap-8 items-start mt-6">
        <Scanner center={market.center} blips={market.blips} scanning={false} hotel={audit.hotelName} approximate={market.approximate} />
        <div className="min-w-0">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="meta text-left">
                <th className="font-normal py-1.5 w-8"></th>
                <th className="font-normal py-1.5">your hotel</th>
                <th className="font-normal py-1.5 text-right">rating</th>
                <th className="font-normal py-1.5 text-right hidden sm:table-cell">reviews</th>
                <th className="font-normal py-1.5 text-right">rate</th>
              </tr>
            </thead>
            <tbody>
              {c.rows.map((r, i) => (
                <tr key={r.name} className="border-t border-edge">
                  <td className="py-2">{r.you ? <span className="scanner-key scanner-key--home" /> : <span className="scanner-key">{i}</span>}</td>
                  <td className={`py-2 pr-2 ${r.you ? 'font-semibold' : ''}`}>{r.name}{!r.you && !plotted.has(i) && market.located && <span className="text-ink-40"> (not on map)</span>}{!r.you && r.why ? <span className="block text-[12px] text-ink-40 font-normal">{r.why}</span> : null}</td>
                  <td className={`py-2 text-right num ${r.you ? 'font-semibold' : ''}`}>{r.rating != null ? r.rating.toFixed(1) : 'n/a'}</td>
                  <td className="py-2 text-right num text-ink-60 hidden sm:table-cell">{r.reviews != null ? r.reviews.toLocaleString('en-US') : 'n/a'}</td>
                  <td className="py-2 text-right num">
                    {r.rate != null ? usd(r.rate) : <span className="text-ink-40">not read</span>}
                    {r.rate != null && r.rateNote && r.rateNote !== 'lowest shown' && <span className="block text-[11.5px] text-ink-40 font-normal">{r.rateNote}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {c.area && c.area.own != null && (
            <div className="mt-4">
              <div className="meta mb-1.5">Lowest rate shown that night, across {c.area.count} hotels near you</div>
              <div className="relative h-[10px] bg-edge" aria-hidden="true">
                <span className="absolute top-[-3px] h-[16px] w-[2px] bg-ink-40" style={{ left: `${pos(c.area.median, c.area)}%` }} />
                <span className="absolute top-[-4px] h-[18px] w-[4px]" style={{ left: `${pos(c.area.own, c.area)}%`, background: 'var(--accent)' }} />
              </div>
              <div className="flex justify-between text-[12px] text-ink-60 mt-1.5 num">
                <span>{usd(c.area.low)}</span>
                <span>you {usd(c.area.own)} · middle of the range {usd(c.area.median)}</span>
                <span>{usd(c.area.high)}</span>
              </div>
            </div>
          )}
          {points.length >= 3 && <div className="mt-5 max-w-[420px]"><MarketScatter points={points} /></div>}
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-6 text-[13.5px]">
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
            Nearby isn’t the same as comparable. If these aren’t the hotels you lose bookings to, <a href="#correct">tell us</a>.
          </p>
        </div>
      </div>
    </Section>
  );
}

function Prices({ a }: { a: Assessment }) {
  const p = a.prices;
  if (!p) return null;
  const max = Math.max(...p.rows.map((r) => r.rate));
  const par = p.parity;
  const pn = (par?.nights ?? []).slice(0, 2);
  const pct = (d?: number) => `${Math.round(Math.abs(d ?? 0) * 100)}%`;
  const broken = (par?.nights ?? []).flatMap((n) => n.channels.filter((c) => c.status === 'ota-cheaper'));
  const brokenNames = [...new Set(broken.map((c) => c.channel))];
  const cheaper = (par?.nights ?? []).flatMap((n) => n.channels.filter((c) => c.status === 'direct-cheaper'));
  const leaks = p.leakage ?? [];
  const cell = (c: ParityRow) => {
    if (c.status === 'ota-unavailable') return <span className="text-ink-40">no rate shown</span>;
    if (c.status === 'direct-unavailable') return <span className="text-ink-60 num">{c.rate != null ? usd(c.rate) : ''}</span>;
    return (
      <>
        <span className="num text-ink">{usd(c.rate!)}</span>{c.nights && c.nights > 1 && c.per === 'night' ? <span className="text-ink-40"> a night</span> : null}{' '}
        {c.status === 'in' ? <span className="grade--a">in parity</span>
          : c.status === 'ota-cheaper' ? <span className="grade--f">parity loss: {pct(c.diff)} below you</span>
            : c.status === 'direct-cheaper' ? <span className="text-ink-60">parity win: you’re {pct(c.diff)} lower</span>
              : <span className="text-ink-40">{c.why === 'tax' ? 'not comparable: taxes shown on one side only' : c.why === 'member' ? 'not scored: likely Expedia’s member price, 10% off' : 'not comparable: likely a different room'}</span>}
        {c.basis === 'room' && c.room ? <span className="block text-[12px] text-ink-40 truncate">{c.room}</span> : null}
        {c.taxBasis === 'before-tax' && c.direct != null ? <span className="block text-[12px] text-ink-40">before taxes and fees, against your {usd(c.direct)}</span> : null}
      </>
    );
  };
  return (
    <Section id="rates" title={pn.length >= 2 ? 'Rate parity on two stays' : 'Rate parity'}
      kicker="Your own site against Booking.com, Expedia and Priceline for the same dates, read from Google’s hotel search: a midweek night, and a Friday-to-Sunday weekend priced as the whole two-night stay. Within 1% is parity; an OTA below your rate is a parity loss (up to 18% below counts at half weight; beyond that in full), your site below theirs a parity win. Where Google lists rooms we compare the same room; otherwise the lowest rate on each site. A missing rate is never counted as a match.">
      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,6fr)_minmax(0,6fr)] gap-8 items-start">
        <div>
          {!p.direct ? (
            <p className="text-ink-60 text-[14px]">We found {p.rows.length} rates for the same night and couldn’t tell which one is your own site’s, so parity couldn’t be checked.</p>
          ) : !par || par.compared === 0 ? (
            <p className="headline text-[21px] sm:text-[25px]">None of Booking.com, Expedia or Priceline showed a rate, so parity couldn’t be checked.</p>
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
              <p className="text-ink-60 text-[14px] mt-3">{broken.length} of {par.compared} checks were out of parity. Guests comparing on Google see the cheaper OTA first, and each booking there costs commission.</p>
            </>
          )}
          {par && par.compared > 0 && (
            <table className="w-full mt-5 text-[13px] border-t border-edge">
              <thead>
                <tr className="text-ink-60 text-left">
                  <th className="font-normal py-1.5">channel</th>
                  {pn.map((n) => <th key={n.night ?? n.kind} className="font-normal py-1.5">{n.night ? day(n.night) : ''}{n.kind ? ` · ${n.kind}` : ''}{n.nights && n.nights > 1 ? <span className="block text-[12px] text-ink-40">{n.nights} nights{n.per === 'stay' ? ', whole stay' : ', a night'}</span> : null}</th>)}
                </tr>
              </thead>
              <tbody>
                <tr className="border-t border-edge">
                  <td className="py-2 font-semibold">Your site</td>
                  {pn.map((n) => <td key={n.night ?? n.kind} className="py-2 num">{n.direct != null ? usd(n.direct) : <span className="text-ink-40">not listed</span>}</td>)}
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
                {leaks.length === 1 ? 'One site' : `${leaks.length} sites`} outside the major OTAs sold below your own rate:{' '}
                {leaks.slice(0, 6).map((l, i) => <span key={l.source}>{i ? ', ' : ''}<span className="text-ink">{l.source}</span> <span className="num">{usd(l.rate)}</span> ({pct(l.diff)} less)</span>)}
                {leaks.length > 6 ? `, and ${leaks.length - 6} more` : ''}. Rates like these usually come from wholesale or opaque contracts reaching public sites. It’s a common problem, so it’s shown here and left out of your grade.
              </p>
            </div>
          )}
          <p className="meta mt-3">Read {day(a.scannedAt)}. {pn.length >= 2 ? 'Two dates are a sample, not a pattern.' : 'One date can’t show a lasting pattern.'}</p>
        </div>
        <div>
          <div className="meta mb-2">Every site’s lowest rate{p.night ? `, check-in ${day(p.night)}` : ''}</div>
          <ul className="list-none m-0 p-0 space-y-1.5">
            {p.rows.map((r) => (
              <li key={r.source} className="grid grid-cols-[minmax(0,34%)_1fr_auto] items-center gap-3 text-[13px]">
                <span className={`truncate ${r.mine ? 'font-semibold' : 'text-ink-60'}`}>{r.mine ? 'Your site' : r.source}</span>
                <span className="h-[10px] bg-edge" aria-hidden="true">
                  <span className="block h-full" style={{ width: `${(r.rate / max) * 100}%`, background: r.mine ? 'var(--accent)' : 'var(--ink-40)' }} />
                </span>
                <span className={`num w-[52px] text-right ${r.mine ? 'font-semibold' : ''}`}>{usd(r.rate)}</span>
              </li>
            ))}
          </ul>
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
    <Section id="guests" title="What guests keep saying"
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
    <Section id="topics" title="Where the praise and the complaints land"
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
            {v.low != null && <p className="meta mt-3">{Math.round(v.low * 100)}% of ratings are one or two stars.</p>}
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
      : <>{r.box != null ? <Place n={r.box} of={r.boxSize} /> : <Absent>not on first page</Absent>}{r.boxNote && <span className="meta block">{r.boxNote}</span>}</>;
  const webCell = (r: Row) => r.organic != null ? <Place n={r.organic} /> : r.organicKnown ? <Absent>not in top 10</Absent> : <Unseen>couldn’t tell</Unseen>;
  const holdCell = (r: Row) => r.kind === 'brand'
    ? (r.otas > 0 ? `${r.otas} of ${r.results} results are booking sites` : 'no booking sites on the page')
    : <>
        {r.holders.slice(0, 3).map((h) => `${h.count} ${h.count === 1 ? h.who.replace(/s$/, '') : h.who}`).join(' · ') || 'couldn’t read'}
        {r.boxShown && r.boxTop.length > 0 && r.box !== 1 && <span className="block text-ink-40 truncate">listed first: {r.boxTop.filter((_, k) => k < 2).join(', ')}</span>}
      </>;
  return (
    <Section id="searches" title="Where you appear when travellers search"
      kicker={`Google searches run from ${town}. The first is your own name. The rest are what someone types before they have picked a hotel. Hotel search is Google’s own list of hotels for the town, the one behind the hotel box on a results page. Not scored: it shows who holds the page.`}>
      <p className="headline text-[19px] sm:text-[22px] max-w-[60ch] mb-6">
        {v.boxSearches > 0
          ? v.boxHits > 0
            ? <>You’re on the first page of Google’s hotel search for {town}{first ? <>, <span className={first <= 5 ? 'grade--a' : 'grade--c'}>{ordinal(first)} of {firstOf}</span></> : null}.</>
            : <>Google’s hotel search for {town} lists {firstOf || 'a page of'} hotels first, and <span className="grade--f">you aren’t one of them</span>.</>
          : v.organicHits > 0
            ? <>Your own site reaches the first page for {v.organicHits} of {v.searches} open searches for a hotel in {town}.</>
            : <>Your own site isn’t on the first page for any open search for a hotel in {town}.</>}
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
        {m.missing.length ? <>None shows <span className="grade--c">{m.missing.join(', ')}</span>. </> : <>They cover the room, bathroom, view, outside and shared spaces. </>}
        {m.flawed ? <><span className="grade--c">{m.flawed} of {m.read}</span> have a problem a guest would notice, marked below.</> : <>None has an obvious problem.</>}
      </p>
      <ul className="list-none m-0 p-0 grid grid-cols-2 sm:grid-cols-4 gap-3">
        {m.photos.map((p) => (
          <li key={`${p.src}-${p.n}`} className="text-[12px]">
            <div className="aspect-[4/3] bg-edge overflow-hidden" style={p.issues.length ? { outline: '2px solid var(--attention, #c2410c)' } : undefined}>
              <img src={p.url} alt={`${p.src === 'site' ? 'Website' : 'Listing'} photo ${p.n}: ${p.subject}`} loading="lazy" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
            </div>
            <div className="mt-1 text-ink-60">{p.src === 'site' ? 'Website' : 'Listing'} {p.n} · {p.subject}{p.w ? ` · ${p.w}px` : ''}</div>
            {p.issues.length > 0 && <div className="grade--f">{p.issues.join(', ')}</div>}
          </li>
        ))}
      </ul>
      <p className="meta mt-3">Read by an AI model looking for problems a hotel photographer would fix. Taste isn’t judged.</p>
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
    <Section id="speed" title="How the home page loads on a phone"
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
    <Section id="recent" title="Your newest reviews, and whether you answered"
      kicker={`The ${r.total} most recent Google reviews of your hotel. A reply is written for the next guest reading, as much as for the one who wrote.`}>
      <p className="headline text-[19px] sm:text-[22px] max-w-[60ch] mb-6">
        {r.replied === 0
          ? <><span className="grade--f">None</span> of your {r.total} newest reviews has a reply.</>
          : <><span className={rate >= 80 ? 'grade--a' : rate >= 50 ? 'grade--c' : 'grade--f'}>{r.replied} of {r.total}</span> newest reviews have a reply.</>}
        {r.low > 0 && <> {r.lowUnanswered > 0
          ? <>{r.lowUnanswered} of the {r.low} at three stars or below {r.lowUnanswered === 1 ? 'sits' : 'sit'} <span className="grade--f">unanswered</span>.</>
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
    <Section id="accessibility" title="Accessibility issues we could detect"
      kicker="Hotel websites are a common target of accessibility claims. This is what an automated scan can see on your home page. It is not a legal review, and a clean result here does not mean a site is accessible: automated checks catch only part of what a guest using a screen reader or keyboard would run into. Not scored.">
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
                  : <>Your home page <span className="grade--f">doesn’t link</span> to an accessibility page.</>}
              </p>
              {page.link && <p className="text-ink-60 text-[13.5px] mt-1 truncate">Read from <a className="link" href={page.link} target="_blank" rel="noopener noreferrer">{page.link.replace(/^https?:\/\/(www\.)?/, '')}</a></p>}
              {(page.named.length > 0 || (page.link && page.pageRead)) && (
                <ul className="list-none m-0 p-0 mt-4 space-y-2">
                  {page.named.map((n) => <li key={n} className="text-[13.5px] border-t border-edge pt-2"><span className="grade--a" aria-hidden="true">✓ </span>{n}</li>)}
                  {page.link && page.pageRead && page.missing.map((n) => <li key={n} className="text-[13.5px] border-t border-edge pt-2 text-ink-60"><span className="text-ink-40" aria-hidden="true">? </span>{n} <span className="text-ink-40">not mentioned</span></li>)}
                </ul>
              )}
              {!page.link && <p className="text-ink-60 text-[13.5px] mt-3">We looked for a link named “Accessibility” or “ADA” on your home page. The details may sit on your room pages or in your booking engine, which this scan doesn’t open.</p>}
              {page.widget && <p className="meta mt-3">An accessibility widget from {page.widget} is installed. A widget doesn’t change what the checks on the left find in the page itself.</p>}
            </>
          ) : <p className="text-ink-60 text-[13.5px]">We couldn’t read your home page well enough to look.</p>}
        </div>
      </div>
      <p className="meta mt-5 max-w-[88ch]">US rules for hotel reservations ask that accessible rooms be described in enough detail for a guest to judge whether a room meets their needs (28 CFR 36.302(e)). We only read the home page and the accessibility page it links to. Ask your web provider for a manual audit against WCAG 2.1 AA, and your counsel about what applies to you.</p>
    </Section>
  );
}

type Listed = NonNullable<Assessment['listings']>['majors'][number];

function ListedSite({ m }: { m: Listed }) {
  return (
    <li className="flex items-center justify-between gap-3 border border-edge px-3 py-2 text-[13px]">
      <span className="flex items-center gap-2 min-w-0">
        <span className="inline-block w-2 h-2 rounded-full flex-none" style={{ background: m.listed ? 'var(--grade-a)' : 'var(--grade-f)' }} aria-hidden="true" />
        <span className={`truncate ${m.listed ? '' : 'text-ink-60'}`}>{m.name}</span>
      </span>
      <span className="num text-ink-60 whitespace-nowrap">{m.listed ? (m.low != null ? `from $${Math.round(m.low).toLocaleString('en-US')}` : 'rate shown') : 'no rate shown'}</span>
    </li>
  );
}

function Listings({ a }: { a: Assessment }) {
  const l = a.listings;
  if (!l || l.total < 1) return null;
  const missing = l.majors.filter((m) => !m.listed);
  return (
    <Section id="listings" title="Where guests can find and book you"
      kicker={`Every site that showed a rate for you on Google’s hotel search across ${l.nights === 1 ? 'the night' : `the ${l.nights} nights`} we sampled, and the review sites Google gathers on your listing. A site with no rate shown may list you and be sold out or closed for those dates.`}>
      <p className="headline text-[19px] sm:text-[22px] max-w-[60ch] mb-6">
        <span className="grade--a">{l.total}</span> booking sites showed a rate for you{l.own ? ', alongside your own site.' : <>, and <span className="grade--f">your own site wasn’t among them</span>.</>}
        {missing.length > 0 ? <> No rate showed on <span className="grade--c">{missing.map((m) => m.name).join(', ')}</span>.</> : <> Every major one is there.</>}
      </p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-start">
        <div>
          <div className="meta mb-2">The major booking sites</div>
          <ul className="list-none m-0 p-0 grid grid-cols-1 gap-1.5">{l.majors.map((m) => <ListedSite key={m.name} m={m} />)}</ul>
        </div>
        <div>
          <div className="meta mb-2">Price-comparison sites</div>
          <ul className="list-none m-0 p-0 grid grid-cols-1 gap-1.5">{l.metas.map((m) => <ListedSite key={m.name} m={m} />)}</ul>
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

function Ads({ a }: { a: Assessment }) {
  const ads = a.ads;
  if (!ads || (!ads.brand && !ads.you.detail && ads.you.google == null && ads.you.meta == null)) return null;
  const cell = (v: boolean | null) =>
    v == null ? <span className="text-ink-40">couldn’t tell</span>
      : v ? <span className="inline-flex items-center gap-2"><span className="inline-block w-2 h-2 rounded-full" style={{ background: 'var(--accent)' }} />seen</span>
        : <span className="text-ink-40">none found</span>;
  return (
    <Section id="ads" title="Advertising we could see"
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
            : ads.you.detail.metaLive > 0 ? <>{ads.you.detail.metaLive} Meta {ads.you.detail.metaLive === 1 ? 'ad is' : 'ads are'} live from “{ads.you.detail.metaPage}”{ads.you.detail.metaSince ? `, the oldest running since ${day(ads.you.detail.metaSince)}` : ''}.</>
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
    <Section id="ai" title="AI assistants: what we asked"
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

function Mark({ status }: { status: Check['status'] }) {
  const m = MARK[status];
  return (
    <span className={`check-mark ${m.cls}`} aria-hidden="true">
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {m.glyph === 'tick' && <path d="M2.5 6.4l2.3 2.3 4.7-5.2" />}
        {m.glyph === 'cross' && <path d="M3 3l6 6M9 3l-6 6" />}
        {m.glyph === 'bang' && <path d="M6 2.6v4.2M6 9.3v.1" />}
        {m.glyph === 'query' && <path d="M4.2 4.4a1.9 1.9 0 113 1.5c-.7.5-1.2.8-1.2 1.6M6 9.4v.1" />}
      </svg>
    </span>
  );
}

/** One thing we checked: a tick or a cross, what it is, and what we saw. */
function CheckRow({ c }: { c: Check }) {
  const m = MARK[c.status];
  const quiet = c.status === 'pass' || c.status === 'unknown' || c.status === 'na';
  return (
    <li className="grid grid-cols-[24px_1fr] gap-x-3 py-3">
      <Mark status={c.status} />
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <span className={`text-[15px] ${c.status === 'unknown' || c.status === 'na' ? 'text-ink-60' : 'font-medium'}`}>{c.label}</span>
          {!quiet && <span className={`text-[12px] ${c.status === 'fail' ? 'grade--f' : 'grade--c'}`}>{m.word}</span>}
        </div>
        <p className={`text-[13.5px] mt-0.5 ${quiet ? 'text-ink-40' : 'text-ink-60'}`}>{c.observed}</p>
        {!quiet && c.source && <p className="meta mt-1">{c.source}{day(c.when) ? `, ${day(c.when)}` : ''}</p>}
      </div>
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
  links: 'Be linked from the places that matter',
  social: 'Be present where guests look you up',
  contact: 'Make it easy to reach you',
  ai: 'Be named when guests ask AI',
};

const verdict = (score: number | null) => (score == null ? 'Not seen' : score >= 90 ? 'Strong' : score >= 80 ? 'Good' : score >= 70 ? 'Fair' : score >= 60 ? 'Weak' : 'Poor');
const needsWork = (c: Check) => c.status === 'fail' || c.status === 'partial';
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** One part of the grade: its aim, its score, every check, then its charts. */
function Part({ f, n, children }: { f: FunctionResult; n: number; children?: ReactNode }) {
  const work = f.checks.filter(needsWork).length;
  return (
    <section id={`fn-${f.key}`} className="scroll-mt-24">
      <div className="flex items-end justify-between gap-4 px-1 mb-3">
        <div className="min-w-0">
          <div className="text-ink-40 text-[15px]">{n}. {f.name} <span className="meta ml-1">{f.brandRun ? 'not graded for a flagged hotel' : `${f.weight} of 100 points`}</span></div>
          <h3 className="headline text-[20px] sm:text-[23px] mt-0.5">{GOAL[f.key] ?? f.name}</h3>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <span className={`text-[13px] ${f.brandRun ? 'text-ink-40' : toneFor(f.score)}`}>{f.brandRun ? 'run by your brand' : f.score == null ? 'not seen' : work ? `${work} to work on` : verdict(f.score).toLowerCase()}</span>
          <Ring score={f.score} size={40} label={`${f.name}: ${f.score ?? 'not observed'}`} />
        </div>
      </div>
      <div className="panel overflow-hidden">
        <div className="px-5 sm:px-8 py-5">
          {f.covers && <p className="text-ink-60 text-[13.5px] mb-2 max-w-[72ch]">{f.covers}</p>}
          <ul className="list-none m-0 p-0 divide-y divide-[var(--edge)]">{f.checks.map((c) => <CheckRow key={c.id} c={c} />)}</ul>
        </div>
        {children}
      </div>
    </section>
  );
}

/** The grade and every part's score, kept in view beside the report. */
function Side({ a }: { a: Assessment }) {
  const rows = a.functions.map((f) => (
    <a key={f.key} href={`#fn-${f.key}`} className="grid grid-cols-[30px_1fr_auto] items-center gap-x-3 py-[7px] text-ink hover:no-underline group">
      <Ring score={f.score} size={30} label={`${f.name}: ${f.score ?? 'not observed'}`} />
      <span className="min-w-0">
        <span className="block truncate text-[13.5px] font-medium group-hover:text-accent">{f.name}</span>
        <span className={`block text-[12px] leading-tight ${f.score == null ? 'text-ink-40' : toneFor(f.score)}`}>{f.brandRun ? 'Run by your brand' : verdict(f.score)}</span>
      </span>
      <span className="meta tabular">{f.brandRun ? 'not graded' : `${f.weight} pts`}</span>
    </a>
  ));
  return (
    <aside className="panel px-6 py-7 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto no-print-sticky">
      <div className="flex lg:flex-col items-center gap-5 lg:gap-0 lg:text-center">
        {a.graded ? (
          <div className="relative shrink-0" role="img" aria-label={`Execution grade ${a.letter}, ${a.score} out of 100`}>
            <svg width="168" height="168" viewBox="0 0 44 44" className={`w-[112px] h-[112px] lg:w-[168px] lg:h-[168px] ${toneFor(a.score)}`} aria-hidden="true">
              <circle cx="22" cy="22" r="19" fill="none" stroke="var(--edge-strong)" strokeWidth="2.6" />
              <circle cx="22" cy="22" r="19" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"
                strokeDasharray={`${((a.score ?? 0) / 100) * 2 * Math.PI * 19} ${2 * Math.PI * 19}`} transform="rotate(-90 22 22)" />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="num text-[34px] lg:text-[50px] leading-none font-semibold">{a.score}</span>
              <span className="meta mt-1">of 100</span>
            </div>
          </div>
        ) : (
          <p className="headline text-[20px]">Not enough evidence for a grade yet.</p>
        )}
        <div className="lg:mt-5">
          <div className="meta">execution grade</div>
          {a.graded && (
            <div className="flex items-baseline gap-3 lg:justify-center mt-1">
              <Grade letter={a.letter} size={44} />
              <span className="headline text-[24px]">{verdict(a.score)}</span>
            </div>
          )}
        </div>
      </div>
      <div className="mt-5">
        <div className="hatch h-[6px] relative"><div className="absolute inset-y-0 left-0 bg-[var(--accent)]" style={{ width: pct(a.coverage) }} /></div>
        <p className="meta mt-1.5">Rests on <span className="text-ink num">{pct(a.coverage)}</span> of the assessment. The rest couldn’t be seen from outside and isn’t counted.</p>
      </div>
      <nav className="mt-5 pt-3 border-t border-edge hidden lg:block" aria-label="Parts of the grade">{rows}</nav>
      <details className="mt-4 pt-3 border-t border-edge lg:hidden">
        <summary className="cursor-pointer text-[14px] font-medium py-1 flex justify-between list-none">The eleven parts of the grade</summary>
        <nav className="mt-1" aria-label="Parts of the grade">{rows}</nav>
      </details>
      <a href="#priorities" className="btn btn--primary w-full justify-center mt-5 no-print">what to do first</a>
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
      <pre className="mt-4 p-4 border border-edge-strong rounded overflow-x-auto text-[12px] leading-relaxed num bg-[var(--paper)]"><code>{ex.code}</code></pre>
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
        {state === 'error' && <span className="text-attention text-[13px]" role="alert">That didn’t send. Email contact@hotelgrader.com instead.</span>}
      </div>
    </form>
  );
}

export default function Report({ audit, crawl = null, live = null, market, changeHref = '' }: { audit: Audit; crawl?: unknown | null; live?: unknown | null; market: MarketView; changeHref?: string }) {
  const a = useMemo(() => assess(audit, crawl, live), [audit, crawl, live]);
  const fnName = (key: string) => a.functions.find((f) => f.key === key)?.name ?? '';
  const unseen = a.functions.filter((f) => f.coverage < 1 && f.notYet && !f.brandRun);
  const all = a.functions.flatMap((f) => f.checks);
  const checked = all.filter((c) => c.earned != null).length;
  const work = all.filter(needsWork).length;
  const hidden = all.filter((c) => c.earned == null && c.max > 0).length;
  // The hotels we compared, best guest rating first, with this hotel's place among them.
  const ranked = a.choice ? [...a.choice.rows].filter((r) => r.rating != null).sort((x, y) => (y.rating! - x.rating!) || ((y.reviews ?? 0) - (x.reviews ?? 0))) : [];
  const place = ranked.findIndex((r) => r.you) + 1;
  // The charts that belong with a part sit inside that part.
  const extras: Record<string, ReactNode> = {
    booking: <Access a={a} />,
    rates: <Prices a={a} />,
    reputation: <><Choice a={a} audit={audit} market={market} /><Recent a={a} /><Themes a={a} /><Voice a={a} /></>,
    discovery: <Visibility a={a} />,
    profiles: <Listings a={a} />,
    media: <Photos a={a} />,
    speed: <Speed a={a} />,
    brand: <Positioning a={a} />,
    ai: <AiSample a={a} />,
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] gap-6 lg:gap-8 items-start">
      <Side a={a} />

      <div className="min-w-0 space-y-6">
        {/* 1. What needs work, and where the hotel stands */}
        <div className={`grid grid-cols-1 ${place > 0 ? 'xl:grid-cols-2' : ''} gap-6`}>
          <section className="panel px-6 sm:px-8 py-7">
            <div className="meta flex flex-wrap justify-between gap-2 mb-4">
              <span className="text-accent">report card</span>
              <span>{day(a.scannedAt) && `scanned ${day(a.scannedAt)} · `}method v{a.version}</span>
            </div>
            <p className="headline text-[24px] sm:text-[28px] leading-tight">
              {work > 0 ? <>{work} of the {checked} things we checked need work</> : <>All {checked} things we could check look good</>}
            </p>
            <h1 className="text-[19px] font-semibold mt-5">{audit.hotelName}</h1>
            <p className="text-ink-60 text-[14px]">
              {[a.identity.place, a.identity.website, a.identity.bookingEngine && `books through ${a.identity.bookingEngine}`].filter(Boolean).join(' · ')}
              {changeHref && <> · <a className="link no-print" href={changeHref}>not this hotel?</a></>}
            </p>
            {a.priorities.length > 0 && (
              <ul className="list-none m-0 p-0 mt-5 space-y-2.5">
                {a.priorities.slice(0, 4).map((p) => (
                  <li key={p.id} className="grid grid-cols-[20px_1fr] gap-x-2.5 text-[15px]">
                    <svg width="16" height="16" viewBox="0 0 16 16" className={`mt-[3px] ${p.type === 'fix' ? 'grade--f' : 'grade--c'}`} aria-hidden="true"><path d="M8 1.6l7 12.3H1L8 1.6z" fill="currentColor" /><path d="M8 6.2v3.6M8 11.6v.1" stroke="var(--panel-bg, #111)" strokeWidth="1.5" strokeLinecap="round" /></svg>
                    <a href="#priorities" className="text-ink hover:text-accent">{p.title}</a>
                  </li>
                ))}
              </ul>
            )}
            {a.priorities.length > 4 && <a href="#priorities" className="text-[13.5px] inline-block mt-3">and {a.priorities.length - 4} more</a>}
          </section>

          {place > 0 && (
            <section className="panel px-6 sm:px-8 py-7">
              <div className="meta mb-4">guest rating on Google{a.identity.hotelClass && a.identity.classSource === 'google' ? ` · ${a.identity.hotelClass} hotels near you` : ' · hotels near you'}</div>
              <p className="headline text-[24px] sm:text-[28px] leading-tight">
                You’re ranked {ordinal(place)} of {ranked.length} {place === 1 ? 'among' : 'against'} the hotels around you
              </p>
              <ol className="list-none m-0 p-0 mt-5">
                {ranked.map((r, i) => (
                  <li key={r.name} className={`grid grid-cols-[1fr_auto_auto] items-center gap-x-4 px-3 py-2 rounded ${r.you ? 'bg-[var(--accent-soft)]' : ''}`}>
                    <span className={`min-w-0 truncate text-[15px] ${r.you ? 'font-semibold' : ''}`}>{r.name}</span>
                    <span className="num text-[14px] text-ink-60">{r.rating!.toFixed(1)} ★{r.rate != null && <span className="text-ink-40 hidden sm:inline"> · {usd(r.rate)}</span>}</span>
                    <span className={`num text-[14px] w-[34px] text-right ${r.you ? 'font-semibold' : 'text-ink-60'}`}>{ordinal(i + 1)}</span>
                  </li>
                ))}
              </ol>
              <a href="#choice" className="text-[13.5px] inline-block mt-3">how these hotels were chosen, and their prices</a>
            </section>
          )}
        </div>

        <section className="px-1">
          <p className="text-[16px] max-w-[70ch]">{a.headline}</p>
          <p className="text-ink-60 text-[13.5px] mt-2 max-w-[78ch]">
            The grade says how strong the hotel’s online presence is: how guests find it, judge it and book it, as far as a public scan can observe. It isn’t a verdict on the hotel, or on which hotel a guest would pick.
            {a.identity.hotelClass && (a.identity.classSource === 'google'
              ? <> Google lists it as a <span className="text-ink">{a.identity.hotelClass}</span> hotel, and we used that class to choose comparisons.</>
              : <> We placed the hotel in the <span className="text-ink">{a.identity.hotelClass.toLowerCase()}</span> class to choose comparisons. That’s our model’s estimate, not a star rating.</>)}
          </p>
          {a.siteNote && <p className="meta mt-2 max-w-[78ch]">{a.siteNote}</p>}
          {a.identity.flag && (
            <div className="mt-4 border border-edge-strong rounded px-4 py-3 max-w-[78ch]">
              <div className="meta mb-1 text-accent">Graded as a {a.identity.flag.parent} hotel</div>
              <p className="text-[14px]">
                Your page lives on {a.identity.flag.site}, so your website, booking engine, page speed and email signup are run by {a.identity.flag.parent}. They’re left out of the grade.
                {' '}<span className="text-ink-60">What’s graded is what the property controls: your rates against the booking sites and the hotels around you, reviews and replies, your Google listing and photos, how you show up in local search, and social.</span>
              </p>
            </div>
          )}
          {a.identity.flags.length > 0 && (
            <div className="mt-4 border border-dashed border-edge-strong rounded px-4 py-3 max-w-[78ch]">
              <div className="meta mb-1">Check these: we may have matched the wrong record</div>
              <ul className="m-0 pl-4 text-[13.5px] text-ink-60 space-y-1">{a.identity.flags.map((f) => <li key={f}>{f}</li>)}</ul>
              <a href="#correct" className="text-[13px] inline-block mt-2">send a correction</a>
            </div>
          )}
        </section>

        {/* 2. What to do first */}
        <article className="panel overflow-hidden">
          <section id="priorities" className="px-5 sm:px-8 py-7 scroll-mt-24">
            <div className="mb-5">
              <h2 className="label label--ink">{a.priorities.length ? 'What to do first' : 'Nothing urgent found'}</h2>
              <p className="text-ink-60 text-[13.5px] mt-1 max-w-[72ch]">
                {a.priorities.length
                  ? 'Ordered by how many points of the grade are at stake and how sure we are. An uncertain problem in a part that matters a lot comes before a confirmed small one.'
                  : 'None of the checks we could run turned up a problem worth your time.'}
              </p>
            </div>
            {a.priorities.length > 0 && (
              <ol className="list-none m-0 p-0 divide-y divide-[var(--edge)]">
                {a.priorities.map((p, i) => <PriorityCard key={p.id} p={p} n={i + 1} fnName={fnName(p.fn)} />)}
              </ol>
            )}
            {a.strengths.length > 0 && (
              <div className="mt-6 pt-5 border-t border-edge">
                <div className="meta mb-2.5">Working well, leave it alone</div>
                <ul className="list-none m-0 p-0 grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2.5">
                  {a.strengths.map((s) => (
                    <li key={s.label} className="text-[13.5px]"><span className="grade--a mr-2" aria-hidden="true">●</span><span className="font-medium">{s.label}.</span> <span className="text-ink-60">{s.observed}</span></li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </article>

        {/* 3. Everything we checked, part by part */}
        <div className="px-1 pt-6">
          <h2 className="headline text-[26px] sm:text-[32px] leading-tight">{checked} things checked, {work} need work</h2>
          <p className="headline text-[20px] sm:text-[24px] text-ink-40 leading-tight mt-1">See what we looked for, what we found and what to change</p>
          <p className="text-ink-60 text-[13.5px] mt-3 max-w-[72ch]">
            The eleven parts are in order of how much they matter to bookings.{hidden > 0 && <> A further {hidden} things couldn’t be seen from outside. They’re marked with a question mark and left out of the grade.</>}
          </p>
        </div>
        <div className="space-y-10">
          {a.functions.map((f, i) => <Part key={f.key} f={f} n={i + 1}>{extras[f.key]}</Part>)}
        </div>

        {/* 4. Reported, not graded */}
        {(a.ads || a.example) && (
          <article className="panel overflow-hidden [&>section:first-child]:border-t-0">
            <Ads a={a} />
            <Example a={a} />
          </article>
        )}

        {/* 5. Limits, method, corrections */}
        <article className="panel overflow-hidden [&>section:first-child]:border-t-0">
          <Section id="method" title="What this scan couldn’t see"
            kicker="These parts were left out of the grade instead of being guessed. They’re the reason the grade rests on part of the assessment.">
            <ImportanceBar fns={a.functions} />
            <ul className="list-none m-0 p-0 grid grid-cols-1 md:grid-cols-2 gap-x-8 mt-6">
              {unseen.map((f) => (
                <li key={f.key} className="py-2.5 border-t border-edge text-[13.5px]">
                  <span className="font-medium">{f.name}</span> <span className="num text-ink-40">{pct(1 - f.coverage)} unseen</span>
                  <p className="text-ink-60 mt-0.5">{f.notYet}</p>
                </li>
              ))}
            </ul>
            <p className="text-ink-60 text-[13.5px] mt-5 max-w-[80ch]">
              Also outside any public scan: your occupancy, ADR and RevPAR, your direct-booking share, what your ads return, and how your email programme performs. Those are worth more than several parts of this grade, and they need a look from the inside.
            </p>
            <div id="correct" className="mt-7 pt-6 border-t border-edge grid grid-cols-1 md:grid-cols-2 gap-8 scroll-mt-24">
              <Correction audit={audit} />
              <div className="text-[13.5px] text-ink-60">
                <p>
                  Scored with method v{a.version}: {a.counts.observed} of {a.counts.checks} checks had evidence this scan. Public data only. No booking was made and no guest details were entered anywhere.
                </p>
                <p className="mt-2"><a href="/methodology">How the grade is built</a>, with every weight and rule.</p>
              </div>
            </div>
          </Section>
        </article>
      </div>
    </div>
  );
}
