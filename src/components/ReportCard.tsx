import { useEffect, useMemo, useRef, useState } from 'react';
import { HG_API, fetchLook, fetchScan, fetchSpeed, findHotels, fetchThemes, gradeUrl, parsePlace, runAudit, stopAfter, type Audit, type HotelSuggestion, type OwnScan } from '../lib/hg';
import { assess, compSet, ownRate, siteCount, type OwnerKey } from '../../shared/assess.mjs';
import { OWNERS } from '../../shared/checks.mjs';
import { checkLink, leaveEmail, loadUser, saveUser, sendReport, shareLink, type User } from '../lib/verify';
import { hotelParams, track } from '../lib/track';
import { openOffer, proUrl } from '../lib/pro';
import Gate from './Gate';
import Report, { shareText } from './Report';
import { geocode, geocodeCity, offset, type LatLon } from '../lib/geo';
import HeroForm from './HeroForm';
import Scanner, { type Blip } from './Scanner';

// The free report card. Reads ?hotel=&city=&state= from the URL, runs a live
// scan against the hotelgrader API, and renders the report (Report.tsx): the
// grade and what it rests on, what to do first, and the evidence.
//
// The card is gated: the scan starts right away, but the grade only shows once
// the visitor gives a name and email and confirms a code we send there.
// One verified email unlocks every card in that browser, including the full
// report. Sharing on LinkedIn is optional, one button, and never states the grade.
//
// Our own scan carries the report whenever it found the hotel's Google listing, with
// a letter or without one. The older grading API is asked only when it found none.

const MAILED_KEY = 'hg-mailed';
const LEADS_KEY = 'hg-leads';

type Target = { hotel: string; city: string; state: string; pid?: string };
type Rival = { n: number; name: string; rating?: number; reviews?: number; lat?: number | null; lng?: number | null };

function readStore(key: string): string {
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}
function writeStore(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* storage blocked; the gate just asks again next time */ }
}

/**
 * Record who graded which hotel in Netlify Forms (form "report-card", declared
 * as static HTML in grade.astro). Sent once per hotel per browser. A failed
 * send never blocks the visitor.
 */
const leadId = (t: Target) => [t.hotel, t.city, t.state].join('|').toLowerCase();
const leadsSent = () => readStore(LEADS_KEY).split('\n').filter(Boolean);
/** The server records the hotel itself when it confirms a code, so the page doesn't send it a second time. */
function leadRecorded(t: Target) {
  if (!leadsSent().includes(leadId(t))) writeStore(LEADS_KEY, [...leadsSent(), leadId(t)].slice(-50).join('\n'));
}
function recordLead(user: User, t: Target) {
  if (leadsSent().includes(leadId(t))) return;
  const body = new URLSearchParams({ 'form-name': 'report-card', name: user.name, email: user.email, hotel: t.hotel, city: t.city, state: t.state });
  fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() })
    .then((r) => { if (r.ok) leadRecorded(t); })
    .catch(() => { /* offline or not on Netlify */ });
  // Adds this hotel to the visitor's contact record for the monthly report card (verified visitors only).
  if (user.proof && !['tester', 'unverified', 'dev'].includes(user.proof)) {
    fetch('/api/contact-hotel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: user.name, email: user.email, proof: user.proof, ...t }) })
      .catch(() => { /* best effort */ });
  }
}

/**
 * Locates the hotel as soon as the page opens, then each named competitor once
 * the scan returns them. Blips appear one by one as they are found.
 */
function useMarket(target: Target | null | undefined, audit: Audit | null, live: unknown | null = null) {
  const [center, setCenter] = useState<LatLon | null>(null);
  const [located, setLocated] = useState(false);
  const [approximate, setApproximate] = useState(false);
  const [blips, setBlips] = useState<Blip[]>([]);

  useEffect(() => {
    if (!target) return;
    const ctrl = new AbortController();
    setCenter(null);
    setLocated(false);
    setApproximate(false);
    geocode(target.hotel, target.city, target.state, ctrl.signal)
      .then((c) => c ?? geocodeCity(target.city, target.state, ctrl.signal).then((city) => { if (city) setApproximate(true); return city; }))
      .then((c) => {
        if (ctrl.signal.aborted) return;
        setCenter(c);
        setLocated(true);
      });
    return () => ctrl.abort();
  }, [target]);

  // Google's own listing says where the hotel is. That beats a street-map search on its name, which can miss it or find another.
  const at = (live as { prices?: { hotel?: { lat?: number; lng?: number } } } | null)?.prices?.hotel;
  const atLat = typeof at?.lat === 'number' ? at.lat : null;
  const atLng = typeof at?.lng === 'number' ? at.lng : null;
  useEffect(() => {
    if (!located || atLat == null || atLng == null) return;
    const listed = { lat: atLat, lon: atLng };
    const near = center && !approximate ? offset(center, listed) : null;
    if (near && Math.hypot(near.x, near.y) < 150) return;
    setCenter(listed);
    setApproximate(false);
  }, [located, atLat, atLng, center, approximate]);

  // Our own comparison set when we have one (it carries coordinates); otherwise the grading API's.
  const ours = audit ? compSet(audit, live) : null;
  const rivals: Rival[] = (ours?.top_competitors ?? audit?._meta?.competitors?.top_competitors ?? []).map((c, i) => ({ ...c, n: i + 1 }));
  const rivalKey = rivals.map((r) => r.name).join('|');

  useEffect(() => {
    setBlips([]);
    if (!target || !center || approximate || !rivalKey) return;
    const ctrl = new AbortController();
    rivals.forEach((r) => {
      const known = r.lat != null && r.lng != null ? Promise.resolve({ lat: r.lat, lon: r.lng }) : null;
      (known ?? geocode(r.name, target.city, target.state, ctrl.signal)).then((p) => {
        if (!p || ctrl.signal.aborted) return;
        const { x, y } = offset(center, p);
        if (Math.hypot(x, y) > 80000) return; // a wrong match in another city
        setBlips((prev) => [...prev.filter((b) => b.n !== r.n), { n: r.n, name: r.name, lat: p.lat, lon: p.lon }].sort((a, b) => a.n - b.n));
      });
    });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, center, approximate, rivalKey]);

  return { center, located, approximate, blips, rivals };
}

type Market = ReturnType<typeof useMarket>;

// What the scan is doing, by seconds elapsed. Our own readings land in the
// first fifteen seconds; the slower review, ad and speed checks follow.
const STAGES: [number, string][] = [
  [0, 'Finding your hotel on Google'],
  [4, 'Checking rates'],
  [8, 'Reading your website and booking engine'],
  [11, 'Searching Google for your hotel name'],
  [14, 'Reading your newest Google reviews'],
  [18, 'Testing your site speed on a phone'],
  [26, 'Grouping what guests keep saying'],
  [38, 'Working out your grade'],
];
// With no listing to read, the older grading API is asked, for a minute at most.
const FALLBACK_MS = 60000;
const SLOW_STAGES: [number, string][] = STAGES.map(([t, text], i) => [i < 4 ? t : Math.round(t * 1.6), text]);

/** The link this page was opened with, without its campaign tags or ?for=, so it's fit to pass on. */
function openedLink(): string {
  const q = new URLSearchParams(window.location.search);
  const keep = new URLSearchParams(['hotel', 'city', 'state', 'k'].map((n) => [n, q.get(n) || '']));
  return `${window.location.origin}/grade/?${keep}`;
}

/** "today at 2:14 PM", or "Dec 20 at 2:14 PM". */
function clock(at: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? `today at ${time}` : `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} at ${time}`;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** What our own scan has found so far, shown as it lands so the wait isn't a blank screen. */
/** The Google Places listing for a hotel: a fallback for the first panel when our own price search can't find it. */
function usePlacesListing(target: Target) {
  const [listing, setListing] = useState<any>(undefined);
  useEffect(() => {
    let off = false;
    const q = new URLSearchParams({ hotel_name: target.hotel, city: target.city, state: target.state, max_photos: '6' });
    fetch(`${HG_API}/api/hotel-photos?${q}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!off) setListing(d?.success && d.hotel ? { ...d.hotel, images: (d.photos ?? []).map((p: any) => p.url).filter(Boolean) } : null); })
      .catch(() => { if (!off) setListing(null); });
    return () => { off = true; };
  }, [target.hotel, target.city, target.state]);
  return listing; // undefined while loading, null when not found
}

function Findings({ peek, market, target, ready, shot }: { peek: OwnScan | null; market: Market; target: Target; ready: boolean; shot?: string }) {
  const live = (peek?.live ?? {}) as any;
  const places = usePlacesListing(target);
  const own = live.prices?.ok ? live.prices.hotel : null;
  // Our own reading wins; the Places listing fills the panel when the price search can't find the hotel.
  const h = own ?? (places ? { name: places.name, address: places.address, rating: places.rating, reviews: places.reviews_count, images: places.images, link: places.website } : null);
  const lost = !h && places === null && !!peek && !peek.pending;
  const night = live.prices?.ok ? (live.prices.nights ?? []).find((n: any) => n.ok && n.rates?.length) : null;
  // Counted the way the report counts them, so the two never disagree.
  const mine = night ? ownRate<any>(night.rates, [h?.name, target.hotel]) : null;
  const sellers = night ? siteCount(night.rates.filter((r: any) => r !== mine)) : 0;
  const site = (peek?.crawl as any)?.ok ? (peek!.crawl as any) : null;
  const topics: any[] = (own?.topics ?? []).filter((t: any) => t.mentions >= 10);
  const share = (t: any) => t.positive / Math.max(1, t.positive + t.negative);
  const praised = [...topics].sort((x, y) => share(y) - share(x)).slice(0, 3);
  const griped = [...topics].filter((t) => share(t) < 0.6).sort((x, y) => share(x) - share(y)).slice(0, 3);
  const stars: any[] = own?.stars ?? [];
  const starTotal = stars.reduce((t, r) => t + r.count, 0);
  const newest: any[] = (live.reviews?.reviews ?? []).filter((x: any) => x.text && x.rating != null);
  const card = 'panel p-5 reveal';
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 items-start">
      {/* The listing: photos, address, rating */}
      <div className={`${card} sm:col-span-2`}>
        <div className="meta mb-3">{h ? 'found on Google' : lost ? 'not found on Google' : 'finding the hotel on Google'}</div>
        {h ? (
          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-5 items-center">
            {h.images?.length > 0 && (
              <div className="grid grid-cols-3 gap-1.5">
                {h.images.slice(0, 6).map((src: string) => (
                  <img key={src} src={src} alt="" referrerPolicy="no-referrer" className="w-full aspect-square object-cover rounded-sm bg-edge" />
                ))}
              </div>
            )}
            <div className="min-w-0">
              <div className="font-semibold text-[17px]">{h.name}</div>
              {h.address && <div className="text-ink-60 text-[13.5px] mt-0.5">{h.address}</div>}
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mt-3">
                {h.rating != null && <span className="num text-[26px] leading-none">{Number(h.rating).toFixed(1)}<span className="text-accent text-[18px]"> ★</span></span>}
                {h.reviews != null && <span className="text-ink-60 text-[13.5px]">{Number(h.reviews).toLocaleString('en-US')} Google reviews</span>}
              </div>
              {h.hotelClass != null && <div className="meta mt-2">Google lists it as a {h.hotelClass}-star hotel</div>}
            </div>
          </div>
        ) : lost
          ? <p className="text-ink-60 text-[13.5px] m-0">We couldn’t find {target.hotel} on Google. Check the spelling, or pick the hotel from the list as you type.</p>
          : <div className="skeleton h-[92px]" />}
      </div>

      {/* What guests say */}
      {h && (starTotal >= 20 || topics.length >= 3) && (
        <div className={card}>
          <div className="meta mb-3">{starTotal ? starTotal.toLocaleString('en-US') : 'your'} Google reviews by star rating</div>
          {starTotal >= 20 && (
            <ul className="list-none m-0 p-0 space-y-1 mb-4">
              {[5, 4, 3, 2, 1].map((n) => {
                const c = stars.find((r) => r.stars === n)?.count ?? 0;
                return (
                  <li key={n} className="grid grid-cols-[14px_1fr] items-center gap-2 text-[12px]">
                    <span className="num text-ink-60">{n}</span>
                    <span className="h-[7px] bg-edge"><span className="block h-full" style={{ width: `${(c / starTotal) * 100}%`, background: n >= 4 ? 'var(--grade-a)' : n === 3 ? 'var(--ink-40)' : 'var(--grade-f)' }} /></span>
                  </li>
                );
              })}
            </ul>
          )}
          {praised.length > 0 && <p className="text-[13.5px]"><span className="text-ink-60">Guests praise </span>{praised.map((t) => t.name.toLowerCase()).join(', ')}.</p>}
          {griped.length > 0 && <p className="text-[13.5px] mt-1"><span className="text-ink-60">Complaints gather around </span>{griped.map((t) => t.name.toLowerCase()).join(', ')}.</p>}
        </div>
      )}

      {/* The hotel's own site, as a phone sees it */}
      {(site || h?.link) && (
        <div className={card}>
          <div className="meta mb-3">{site ? 'your website' : 'opening your website'}</div>
          <div className="flex gap-4 items-start">
            <div className="phone" aria-hidden="true">
              {/* The page speed test's own picture of the page when we have it: it always renders, a framed site sometimes doesn't. */}
              {(shot || live.speed?.screenshot)
                ? <img src={shot || live.speed.screenshot} alt="" className="block w-full h-full object-cover object-top" />
                : site?.frameable
                ? <iframe src={site.finalUrl} title="" tabIndex={-1} loading="lazy" referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin" />
                : site
                  ? <div className="phone-card">{site.og?.image && <img src={site.og.image} alt="" referrerPolicy="no-referrer" />}<strong>{site.title}</strong><span>{site.description}</span></div>
                  : <div className="skeleton h-full" />}
            </div>
            {site && (
              <ul className="list-none m-0 p-0 text-[13px] space-y-2 min-w-0">
                <li className="truncate font-medium">{site.host}</li>
                <li className="text-ink-60">server answered in {(site.ms / 1000).toFixed(1)}s</li>
                {site.booking?.engine && <li className="text-ink-60">booking engine: {site.booking.engine}</li>}
                {site.booking?.buttons > 0 && <li className="text-ink-60">{site.booking.buttons} booking {site.booking.buttons === 1 ? 'link' : 'links'} found</li>}
                {site.schema?.lodging && <li className="text-ink-60">hotel data for search engines found</li>}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* The newest reviews themselves */}
      {newest.length >= 2 && (
        <div className={`${card} sm:col-span-2`}>
          <div className="meta mb-3">your newest Google reviews, and whether you replied</div>
          <ul className="list-none m-0 p-0 grid grid-cols-1 sm:grid-cols-3 gap-3">
            {newest.slice(0, 3).map((x: any, i: number) => (
              <li key={i} className="border border-edge p-3 text-[12.5px] leading-snug min-w-0">
                <div className="flex justify-between gap-2 mb-1.5">
                  <span className={`num ${x.rating >= 4 ? 'grade--a' : x.rating > 3 ? 'grade--c' : 'grade--f'}`}>{x.rating}/5</span>
                  <span className="text-ink-40">{x.reply ? 'replied' : 'no reply'}</span>
                </div>
                <p className="text-ink-60 m-0">“{x.text.length > 120 ? `${x.text.slice(0, 120).replace(/\s+\S*$/, '')}…` : x.text}”</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Prices, as a count only: the detail is in the report */}
      {night && (
        <div className={card}>
          <div className="meta mb-2">rates shown on Google</div>
          <div className="num text-[30px] leading-none">{sellers}</div>
          <p className="text-ink-60 text-[13.5px] mt-1.5">booking {sellers === 1 ? 'site shows' : 'sites show'} a rate for {new Date(`${night.checkIn}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })} on Google. Your own website {mine ? 'shows one too' : 'doesn’t'}.</p>
        </div>
      )}

      {/* The hotels around it */}
      <div className={`${card} ${night && !(site || h?.link) ? '' : ''}`}>
        <div className="meta mb-3">{market.rivals.length > 0 ? `${market.rivals.length} hotels to compare you with` : 'mapping the hotels around you'}</div>
        <Scanner center={market.center} blips={market.blips} scanning={!ready || !market.located} hotel={target.hotel} approximate={market.approximate} />
      </div>
    </div>
  );
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Shown while the scan runs, and after it if the email isn't verified yet. */
function ScanScreen({ target, elapsed, ready, gradeReady, graded, settled, slow, locked, market, peek, shot, onUnlock }: {
  shot?: string;
  /** True once the report would open: the gate says the grade is ready only then. */
  gradeReady: boolean;
  /** False once the reading is in and there's no letter to show. */
  graded: boolean;
  /** True when the older, slower grading API is carrying this scan. */
  slow?: boolean;
  target: Target; elapsed: number; ready: boolean; settled: boolean; locked: boolean; market: Market; peek: OwnScan | null; onUnlock: (user: User) => void;
}) {
  // The steps keep moving until the whole scan has settled, even once the first reading can be shown.
  const stages = slow ? SLOW_STAGES : STAGES;
  const current = settled ? stages.length : stages.filter(([t]) => elapsed >= t).length - 1;
  return (
    <div className="max-w-[1120px] mx-auto grid grid-cols-1 md:grid-cols-[minmax(0,340px)_1fr] gap-6 md:gap-8 items-start">
      <div className="panel p-6 sm:p-7 md:sticky md:top-20">
        <p className="label label--accent" role="status" aria-live="polite">
          <span className="dark-only">$ </span>{settled ? 'scan complete' : ready ? `almost done, still scanning (${elapsed}s)` : `scanning (${elapsed}s)`}
        </p>
        <h1 className="headline text-[22px] sm:text-[26px] mt-2">{target.hotel}</h1>
        <a className="link text-[13px]" href={`/grade?choose=${encodeURIComponent(target.hotel)}`}>not this hotel?</a>
        <ol className="steps list-none m-0 p-0 mt-6">
          {stages.map(([t, text], i) => (
            <li key={t} className={i < current ? 'is-done' : i === current ? 'is-now' : ''}>
              <span className="steps-dot" aria-hidden="true" />
              {text}
            </li>
          ))}
        </ol>
        {locked
          ? <Gate target={target} ready={gradeReady} graded={graded} onUnlock={onUnlock} />
          : <p className="meta mt-6">{slow ? 'This one is taking longer than usual. We stop after a minute. Keep this tab open.' : 'The first reading takes about fifteen seconds. Keep this tab open.'}</p>}
      </div>
      <Findings peek={peek} market={market} target={target} ready={ready} shot={shot} />
    </div>
  );
}

/**
 * Which hotel? Shown when a name could be several hotels (no town given), when the visitor asks to change
 * the hotel, or when the hotel listing and the place picked turned out to be different properties.
 * Nothing is scanned until one is picked, so no report mixes two hotels.
 */
function Chooser({ name, reason, detail }: { name: string; reason: 'need-location' | 'change' | 'conflict'; detail?: string }) {
  const [items, setItems] = useState<HotelSuggestion[] | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    findHotels(name, ctrl.signal).then((x) => setItems(x)).catch(() => setItems([]));
    track('identity_choice_shown', { hotel: name, reason });
    return () => ctrl.abort();
  }, [name, reason]);
  const bare = name.replace(/^the\s+/i, ''); // "Which Marlow Hotel?", not "Which The Marlow Hotel?"
  const pick = (s: HotelSuggestion) => {
    const { city, state } = parsePlace(s);
    track('identity_choice_made', { hotel: s.name, reason });
    window.location.href = gradeUrl(s.name, city, state, s.place_id);
  };
  return (
    <div className="max-w-[640px] mx-auto py-14">
      <h1 className="headline text-[26px] sm:text-[30px]">
        {reason === 'conflict' ? <>We couldn’t confirm which {bare} this is.</> : reason === 'change' ? <>Pick the right hotel.</> : <>Which {bare}?</>}
      </h1>
      <p className="text-ink-60 mt-3 text-[15px]">
        {reason === 'conflict'
          ? (detail || 'Google’s hotel listing and the place you picked point to different properties. We don’t grade until we’re sure every reading is about one hotel.')
          : 'Several hotels can share a name. Pick the one you mean, so every reading in the report is about that property.'}
      </p>
      {items === null ? <p className="meta mt-6">Looking up hotels named {name}…</p> : items.length > 0 ? (
        <ul className="list-none m-0 p-0 mt-6 border-t border-edge">
          {items.slice(0, 8).map((s) => (
            <li key={s.place_id} className="border-b border-edge">
              <button type="button" className="w-full text-left py-3.5 px-1 hover:bg-[var(--surface-2,transparent)]" onClick={() => pick(s)}>
                <span className="font-semibold block">{s.name}</span>
                <span className="text-ink-60 text-[14px]">{s.secondary_text}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="text-ink-60 mt-6">No hotel by that name came up. Try searching again.</p>}
      <div className="mt-8">
        <p className="meta mb-2">Or search for another hotel</p>
        <HeroForm />
      </div>
    </div>
  );
}

/**
 * The day's (or month's) scans are used up. Say so at once, and let the visitor leave an email for a person
 * to answer.
 */
function AtLimit({ target, monthly, user, onRetry }: { target: Target; monthly: boolean; user: User | null; onRetry: () => void }) {
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'error'>('idle');
  const [hint, setHint] = useState('');
  const period = monthly ? 'this month’s' : 'today’s';
  return (
    <div className="max-w-[600px] mx-auto py-14">
      <h1 className="headline text-[26px] sm:text-[32px]">We’re at {period} scan limit.</h1>
      <p className="text-ink-60 mt-3 text-[15px]">
        Every report is a fresh, live reading, and we only run so many. We’ve used {period}, so we can’t grade {target.hotel} right now.{!monthly && ' New scans open again tomorrow.'}
      </p>
      {state === 'sent' ? (
        <div className="panel p-5 sm:p-6 mt-7" role="status">
          <p className="font-semibold">Thanks. We’ve got it.</p>
          <p className="text-ink-60 text-[14px] mt-1">A person will follow up about {target.hotel}. Nothing is sent automatically.</p>
        </div>
      ) : (
        <form className="panel p-5 sm:p-6 mt-7" noValidate onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return setHint('Enter your name.');
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setHint('That doesn’t look like an email address.');
          setHint('');
          setState('busy');
          const ok = await leaveEmail(target, name.trim(), email.trim().toLowerCase());
          if (ok) track('generate_lead', { ...hotelParams(target), method: 'scan_limit' });
          setState(ok ? 'sent' : 'error');
        }}>
          <h2 className="headline text-[18px]">Want us to run it for you?</h2>
          <p className="text-ink-60 text-[14px] mt-1">Leave your email. A person will follow up when we can scan your hotel. Nothing is sent automatically.</p>
          <div className="flex flex-col gap-2 mt-4">
            <label htmlFor="limit-name" className="text-[13px] font-medium">Name</label>
            <input id="limit-name" name="name" type="text" autoComplete="name" value={name} onChange={(e) => { setName(e.target.value); setHint(''); }} className="input w-full" />
            <label htmlFor="limit-email" className="text-[13px] font-medium mt-2">Email</label>
            <input id="limit-email" name="email" type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => { setEmail(e.target.value); setHint(''); }} className="input w-full" />
            {hint && <p className="text-attention text-[13px]" role="alert">{hint}</p>}
            {state === 'error' && <p className="text-attention text-[13px]" role="alert">That didn’t send. Try again, or email hello@hotelgrader.com.</p>}
            <button type="submit" disabled={state === 'busy'} className="btn btn--primary justify-center mt-2">{state === 'busy' ? 'sending' : 'leave my email'}</button>
          </div>
          <p className="meta mt-3">We never sell your details. <a href="/privacy">privacy</a></p>
        </form>
      )}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 mt-6">
        <a href="/sample" className="btn">see a sample report</a>
        <button type="button" className="quiet-link" onClick={onRetry}>Try again</button>
      </div>
    </div>
  );
}

export default function ReportCard() {
  const [target, setTarget] = useState<Target | null | undefined>(undefined);
  const [user, setUser] = useState<User | null>(null);
  const [viaLink, setViaLink] = useState(false); // opened from an emailed report link
  const [checking, setChecking] = useState(false); // while that link's key is being checked: no gate yet
  const unlocked = useRef(false); // the gate was just passed, so the report opens at its top
  const [joined, setJoined] = useState(false); // signed up for the monthly report card on this page
  // A report link opens someone's finished report. This visitor is reading it, not grading the hotel, so they aren't
  // logged as a lead, emailed a copy, or given this hotel in their monthly list. Asking for it on this page changes that.
  const [reading, setReading] = useState(false);
  const [audit, setAudit] = useState<Audit | null>(null);
  // Our own crawl of the hotel's website. undefined = still reading, null = couldn't read.
  const [crawl, setCrawl] = useState<unknown | null | undefined>(undefined);
  // Results of our other collectors (prices, brand search). Null until read.
  const [live, setLive] = useState<unknown | null>(null);
  // True while the report on screen rests on our own scan and the grading API is still working.
  const [prelim, setPrelim] = useState(false);
  // True when our own scan couldn't carry the grade and the older grading API is doing it.
  const [fallback, setFallback] = useState(false);
  // Whether the page speed run and the review themes have answered (or had nothing to read).
  const [speedDone, setSpeedDone] = useState(false);
  const [themesDone, setThemesDone] = useState(false);
  const [lookDone, setLookDone] = useState(false);
  // The latest stage of our own scan, for the scan screen.
  const [peek, setPeek] = useState<OwnScan | null>(null);
  // Our page speed run, which arrives on its own after the scan has found the website.
  const [speed, setSpeed] = useState<unknown | null>(null);
  const [themes, setThemes] = useState<unknown | null>(null);
  const [look, setLook] = useState<unknown | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState(false);
  const [share, setShare] = useState(''); // link that opens this report without the gate
  // Opened from a grade-first outreach email (utm_source=outreach on a signed link).
  const [fromOutreach, setFromOutreach] = useState(false);
  // ?choose=<name>: the visitor asked to change the hotel. identityIssue: the scan couldn't confirm one property.
  const [choose, setChoose] = useState('');
  const [identityIssue, setIdentityIssue] = useState<{ status: string; detail?: string } | null>(null);
  const [monthlyOpen, setMonthlyOpen] = useState(false);
  const [pro, setPro] = useState<{ price: number; trialDays: number } | null>(null); // only while Pro's sign-ups are open
  useEffect(() => { void openOffer().then(setPro); }, []);
  // ?for=<owner>: the page a note opens on, with one person's items and no grade.
  const [forOwner, setForOwner] = useState<OwnerKey | undefined>(undefined);
  // 'daily' or 'monthly' when the scan limit was reached and there is no reading of this hotel.
  const [limited, setLimited] = useState('');
  // Set when someone checks again while the reading is still today's: when it was taken.
  const [lastRead, setLastRead] = useState(0);
  // Before the report exists, the scan screen maps the comparison set from the scan's first stage.
  const market = useMarket(target, audit ?? peek?.base ?? null, live ?? peek?.live ?? null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const hotel = (q.get('hotel') || '').trim();
    setUser(loadUser());
    const k = q.get('k');
    if (hotel && k) {
      const outreach = q.get('utm_source') === 'outreach';
      setReading(true);
      setChecking(true);
      checkLink({ hotel, city: q.get('city') || '', state: q.get('state') || '' }, k).then((ok) => {
        setChecking(false);
        // A key that no longer works shows the gate. Whoever opened it still isn't grading this hotel until they ask to.
        if (!ok) return;
        setViaLink(true);
        setFromOutreach(outreach);
        track(outreach ? 'outreach_report_view' : 'shared_report_view', { hotel, touch: q.get('utm_content') || '' });
      });
    }
    setChoose((q.get('choose') || '').trim());
    setForOwner((Object.keys(OWNERS) as OwnerKey[]).find((o) => o === q.get('for')));
    setTarget(hotel ? { hotel, city: q.get('city') || '', state: q.get('state') || '', pid: q.get('pid') || '' } : null);
  }, []);

  // Ask for the page speed run once the scan knows the website, unless the scan already carried one.
  const siteKnown = !!((peek?.crawl as any)?.ok || (peek?.live as any)?.prices?.hotel?.link);
  const speedCached = (peek?.live as any)?.speed ?? null;
  // The scan has returned its last stage. If it never found a website or reviews, there is nothing to wait for on the side.
  const scanDone = !!peek && !peek.pending;
  useEffect(() => {
    if (!target) return;
    if (!siteKnown) { if (scanDone) setSpeedDone(true); return; }
    if (speedCached?.mobile && speedCached?.desktop) { setSpeed(speedCached); setSpeedDone(true); return; }
    if (speedCached) setSpeed(speedCached);
    const ctrl = new AbortController();
    // The test runs in the background on the server; this keeps asking until it is in or has clearly failed.
    fetchSpeed(target.hotel, target.city, target.state, ctrl.signal).then((sp) => {
      if (ctrl.signal.aborted) return;
      if (sp) setSpeed(sp);
      // An empty answer before the scan is in only means we asked too early. This asks again once it is.
      if (sp || scanDone) setSpeedDone(true);
    });
    return () => ctrl.abort();
  }, [target, siteKnown, speedCached, scanDone]);
  // The same for review themes: asked for once the scan has read the reviews.
  const reviewsRead = !!(peek?.live as any)?.reviews?.ok;
  const themesCached = (peek?.live as any)?.themes ?? null;
  useEffect(() => {
    if (!target) return;
    if (!reviewsRead) { if (scanDone) setThemesDone(true); return; }
    if (themesCached) { setThemes(themesCached); setThemesDone(true); return; }
    const ctrl = new AbortController();
    fetchThemes(target.hotel, target.city, target.state, ctrl.signal).then((t) => { if (ctrl.signal.aborted) return; if (t) setThemes(t); if (t || scanDone) setThemesDone(true); });
    return () => ctrl.abort();
  }, [target, reviewsRead, themesCached, scanDone]);
  // The photo and positioning read: asked for once the scan has the hotel's photos or its website.
  const lookable = !!((peek?.live as any)?.prices?.ok || (peek?.crawl as any)?.ok);
  const lookCached = (peek?.live as any)?.look ?? null;
  useEffect(() => {
    if (!target) return;
    if (!lookable || !scanDone) { if (scanDone) setLookDone(true); return; }
    if (lookCached) { setLook(lookCached); setLookDone(true); return; }
    const ctrl = new AbortController();
    fetchLook(target.hotel, target.city, target.state, ctrl.signal).then((l) => { if (ctrl.signal.aborted) return; if (l) setLook(l); setLookDone(true); });
    return () => ctrl.abort();
  }, [target, lookable, lookCached, scanDone]);
  const liveAll = useMemo(() => (live && (speed || themes || look) ? { ...(live as object), ...(speed ? { speed } : {}), ...(themes ? { themes } : {}), ...(look ? { look } : {}) } : live), [live, speed, themes, look]);

  useEffect(() => {
    if (!target) return;
    // No town and no picked place: the chooser asks which hotel first, and nothing is scanned.
    if (!target.city && !target.pid) return;
    const ctrl = new AbortController();
    setError('');
    setLimited('');
    setLastRead(0);
    setSpeed(null);
    setThemes(null);
    setLook(null);
    setAudit(null);
    setCrawl(undefined);
    setLive(null);
    setPrelim(false);
    setFallback(false);
    setSpeedDone(false);
    setThemesDone(false);
    setLookDone(false);
    setPeek(null);
    setElapsed(0);
    const started = Date.now();
    // The clock runs while readings are still arriving, and stops itself after five minutes.
    const tick = window.setInterval(() => { setElapsed(Math.round((Date.now() - started) / 1000)); if (Date.now() - started > 300000) window.clearInterval(tick); }, 1000);
    document.title = `${target.hotel} · report card · hotelgrader`;
    // Opening the list a note links to isn't grading a hotel. Those are counted by for_view.
    const count: typeof track = (...e) => { if (!forOwner) track(...e); };
    count('grade_start', hotelParams(target));
    const where = [target.hotel, target.city, target.state] as const;
    // Our scan carries the report once it has found the hotel's listing on Google.
    const found = (s: OwnScan | null) => !!s?.base && !!(s.live as any)?.prices?.ok;
    let shown = false;
    const finish = (a: Audit, s: OwnScan | null, source: 'own' | 'fallback') => {
      setCrawl(s?.crawl ?? null);
      setLive(s?.live ?? null);
      setAudit(a);
      setPrelim(false);
      const done = assess(a, s?.crawl ?? null, s?.live ?? null);
      count('grade_complete', { ...hotelParams(target), score: done.rawScore ?? undefined, coverage: Math.round(done.coverage * 100), site_read: done.siteRead, own_only: source === 'own', seconds: Math.round((Date.now() - started) / 1000) });
    };

    // The grade comes from our own scan, which returns in stages over about fifteen seconds. Take the first
    // stage that can carry a grade as the preview, and settle when the last stage lands.
    // Different properties behind one name: stop, and let the visitor pick. Never grade a mix.
    let told = false;
    const unsure = (s: OwnScan | null) => {
      const st = (s as any)?.identity?.status;
      if (st !== 'conflict' && st !== 'need-location') return false;
      const id = (s as any).identity;
      setIdentityIssue({ status: st, detail: st === 'conflict' && id.name ? `Google’s hotel listing for this search is “${id.name}”${id.address ? ` at ${id.address}` : ''}, which doesn’t match the place you picked. Pick the hotel to grade.` : undefined });
      // Asked at every stage of the scan, counted once.
      if (!told) track('identity_unconfirmed', { ...hotelParams(target), status: st, reason: id.reason ?? '' });
      told = true;
      window.clearInterval(tick);
      return true;
    };
    fetchScan(...where, ctrl.signal, (s) => {
      if (ctrl.signal.aborted || unsure(s)) return;
      setPeek(s);
      if (s.pending && !shown && found(s) && assess(s.base, s.crawl, s.live).graded) {
        shown = true;
        setCrawl(s.crawl);
        setLive(s.live);
        setAudit(s.base);
        setPrelim(true);
        count('grade_preview', { ...hotelParams(target), seconds: Math.round((Date.now() - started) / 1000) });
      }
    }, target.pid || '').then(async (s) => {
      if (ctrl.signal.aborted || unsure(s)) return;
      // The listing was found, so the report is ours, with a letter or without one ("No grade yet").
      if (found(s)) {
        // However the scan ended, nothing more is coming, so what waits for its last stage can go ahead.
        setPeek((p) => (p?.pending ? { ...p, pending: false } : p));
        finish(s!.base!, s, 'own');
        return;
      }
      // The scan limit was reached before this hotel was read: say so now.
      if (s?.limited) {
        window.clearInterval(tick);
        setLimited(s.limited);
        track('scan_limit', { ...hotelParams(target), period: s.limited });
        return;
      }
      // No listing. Ask the older grading API, for a minute at most.
      setFallback(true);
      const until = Date.now() + FALLBACK_MS;
      try {
        const a = await runAudit(...where, ctrl.signal, FALLBACK_MS);
        // That scan knows the hotel's website, so ours can now read it. Ask once more, in what's left of the minute.
        const left = stopAfter(Math.max(8000, until - Date.now()), ctrl.signal);
        const again = (await fetchScan(...where, left, (x) => { if (!ctrl.signal.aborted) setPeek(x); }, target.pid || '')) ?? s;
        if (!ctrl.signal.aborted) finish(a, again, 'fallback');
      } catch (e: any) {
        if (e?.name === 'AbortError' || ctrl.signal.aborted) return;
        window.clearInterval(tick);
        setError(s ? 'no-listing' : 'no-answer');
        track('grade_error', { ...hotelParams(target), reason: s ? 'no-listing' : 'no-answer' });
      }
    });
    return () => { ctrl.abort(); window.clearInterval(tick); };
  }, [target, attempt]);

  // The grade is settled once the scan's last stage is in and the slower readings have answered.
  const settling = !!audit && (prelim || !speedDone || !themesDone || !lookDone);
  // No grade is shown until it is settled, so it never jumps (a first stage once showed 100 A+ before
  // settling at 87). The slower readings (page speed, review themes, the photo read) run as background
  // jobs that can stall, so once the scan itself is in they get 75 seconds, then the report opens and
  // says what is still being read.
  const [waitOver, setWaitOver] = useState(false);
  useEffect(() => {
    setWaitOver(false);
    if (!audit || prelim) return;
    const t = window.setTimeout(() => setWaitOver(true), 75000);
    return () => window.clearTimeout(t);
  }, [audit, prelim]);
  const holding = !!audit && (prelim || (settling && !waitOver));

  // The report is on screen: counted once for each reading.
  const revealed = !!audit && !holding && (!!user || viaLink);
  useEffect(() => {
    if (revealed && target && !forOwner) track('grade_reveal', { ...hotelParams(target), from: viaLink ? 'link' : 'gate' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealed]);

  // Straight from the gate, start at the top of the report, and tell a screen reader it's there.
  useEffect(() => {
    if (!revealed || !unlocked.current) return;
    unlocked.current = false;
    window.scrollTo(0, 0);
    document.querySelector<HTMLElement>('.report h1')?.focus({ preventScroll: true });
  }, [revealed]);

  // Log the lead for every hotel an unlocked visitor grades, once there is a reading of it.
  const known = !!audit;
  useEffect(() => {
    // Testers (see the ?test=on switch in BaseLayout) don't count as leads, and neither does someone who
    // opened the list a note links to: they aren't grading this hotel.
    if (known && target && user && !forOwner && !reading && user.proof !== 'tester') recordLead(user, target);
  }, [known, target, user, forOwner, reading]);

  // Email the report card once per hotel to visitors who verified their address.
  useEffect(() => {
    // Wait for the settled report, so the emailed grade matches the page. Never to someone who only opened
    // a report link or the list a note links to: they didn't ask for one.
    if (!target || !audit || settling || !user || forOwner || reading || ['tester', 'unverified'].includes(user.proof)) return;
    const id = [target.hotel, target.city, target.state].join('|').toLowerCase();
    const mailed = readStore(MAILED_KEY).split('\n').filter(Boolean);
    if (mailed.includes(id)) return;
    writeStore(MAILED_KEY, [...mailed, id].slice(-50).join('\n'));
    void sendReport(user, target);
  }, [target, audit, settling, user, forOwner, reading]);

  // Fetched ahead of the click, so copying stays a single tap.
  useEffect(() => {
    if (!target || !audit || settling || !user || viaLink || ['tester', 'unverified'].includes(user.proof)) return;
    void shareLink(user, target).then(setShare);
  }, [target, audit, settling, user, viaLink]);

  if (target === undefined) return <div className="min-h-[420px]" />;
  if (choose) return <Chooser name={choose} reason="change" />;
  if (target && !target.city && !target.pid) return <Chooser name={target.hotel} reason="need-location" />;
  if (target && identityIssue) return <Chooser name={target.hotel} reason={identityIssue.status === 'conflict' ? 'conflict' : 'need-location'} detail={identityIssue.detail} />;

  if (target === null) {
    return (
      <div className="max-w-[600px] mx-auto py-16">
        <h1 className="headline text-[26px] sm:text-[32px] mb-6">Which hotel should we grade?</h1>
        <HeroForm autoFocus />
      </div>
    );
  }

  const again = () => setAttempt((n) => n + 1);

  if (limited) return <AtLimit target={target} monthly={limited === 'monthly'} user={user} onRetry={again} />;

  if (error) {
    const lost = error === 'no-listing';
    return (
      <div className="max-w-[600px] mx-auto py-16" role="alert">
        <h1 className="headline text-[24px] sm:text-[30px]">{lost ? <>We couldn’t read a Google hotel listing for {target.hotel}.</> : <>We couldn’t finish the scan of {target.hotel}.</>}</h1>
        <p className="text-ink-60 mt-3 text-[15px]">
          {lost
            ? 'Most of the report starts from that listing, so there’s nothing to grade yet. The hotel may go by another name on Google, or the listing didn’t load this time.'
            : 'Our scanner didn’t answer. That usually clears up within a few minutes.'}
        </p>
        <div className="flex flex-wrap gap-3 mt-7">
          {lost && <a href={`/grade?choose=${encodeURIComponent(target.hotel)}`} className="btn btn--primary">pick the right hotel</a>}
          <button type="button" className={`btn ${lost ? '' : 'btn--primary'}`} onClick={again}>try again</button>
          <a href="/" className="btn">search another hotel</a>
        </div>
      </div>
    );
  }

  if (!audit || holding || (!user && !viaLink)) {
    return (
      <ScanScreen
        shot={(speed as any)?.screenshot || ''}
        target={target}
        elapsed={elapsed}
        ready={!!audit}
        gradeReady={!!audit && !holding}
        graded={!audit || assess(audit, crawl ?? null, live).graded}
        settled={!!audit && !settling}
        slow={fallback}
        locked={!user && !viaLink && !checking}
        market={market}
        peek={peek}
        onUnlock={(u) => {
          saveUser(u);
          if (u.proof !== 'unverified') leadRecorded(target);
          unlocked.current = true;
          setUser(u);
          setForOwner(undefined); // a note's link that no longer opens by itself: the gate offered the whole report
          setReading(false);
          // The conversion: a visitor gave a name and email to see the grade.
          track('generate_lead', { ...hotelParams(target), method: u.proof === 'unverified' ? 'unverified' : 'email_code' });
        }}
      />
    );
  }

  // A link opened from a share already carries its key; otherwise use the one fetched above.
  const link = viaLink ? openedLink() : share;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link || window.location.href);
      setCopied(true);
      track('share', { method: 'copy_link', content_type: 'report', item_id: target.hotel });
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard blocked; the URL bar still works */ }
  };

  // Readings are kept for a day, so inside that day a new scan would only show the same thing, unless some of
  // it couldn't be read: those parts are tried again.
  const recheck = () => {
    track('recheck', hotelParams(target));
    const at = Date.parse((live as any)?.prices?.fetchedAt ?? '');
    if (Date.now() - at < 86400000 && assess(audit, crawl ?? null, liveAll).gradeState === 'full') setLastRead(at); else again();
  };

  if (forOwner) return <Report audit={audit} crawl={crawl ?? null} live={liveAll} market={market} reportUrl={link} forOwner={forOwner} />;

  return (
    <div>
      {viaLink && !user && fromOutreach && (
        <div className="panel px-5 sm:px-8 py-5 mb-6 no-print">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <p className="flex-1 min-w-[240px]">
              <span className="font-semibold">Your online presence report for {target.hotel}.</span>{' '}
              <span className="text-ink-60">Graded {new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric' })} from public data only. <a className="link" href="/methodology/">How we grade</a>. Something wrong? Tell us at the bottom of the report and we’ll fix the record.</span>
            </p>
            {!monthlyOpen && <button type="button" className="btn btn--primary" onClick={() => { setMonthlyOpen(true); track('outreach_monthly_click', { hotel: target.hotel }); }}>get this every month</button>}
          </div>
          {monthlyOpen && (
            <div className="mt-4 max-w-[520px]">
              <Gate target={target} ready wantsMonthly
                title="Get this report every month"
                blurb={`Free. On the 1st we re-grade ${target.hotel} and send what changed, where you moved against the hotels around you, and one fix. We’ll email a 6-digit code to confirm it’s you.`}
                action="sign me up"
                onUnlock={(u, monthly) => {
                saveUser(u);
                if (u.proof !== 'unverified') leadRecorded(target);
                setJoined(monthly);
                setUser(u);
                setReading(false);
                track('generate_lead', { ...hotelParams(target), method: u.proof === 'unverified' ? 'unverified' : 'email_code', source: 'outreach' });
              }} />
            </div>
          )}
        </div>
      )}
      {joined && (
        <div className="panel px-5 sm:px-8 py-5 mb-6 no-print" role="status">
          <p><span className="font-semibold">You’re signed up for the monthly report card on {target.hotel}.</span>{' '}<span className="text-ink-60">Every one has an unsubscribe link.</span></p>
        </div>
      )}
      {viaLink && !user && !fromOutreach && (
        <div className="panel px-5 sm:px-8 py-5 mb-6 flex flex-wrap items-center gap-x-6 gap-y-3 no-print">
          <p className="flex-1 min-w-[240px]">
            <span className="font-semibold">This report was shared with you.</span>{' '}
            <span className="text-ink-60">See how your own hotel scores. It’s free and takes two minutes.</span>
          </p>
          <a href="/" className="btn btn--primary" onClick={() => track('grade_another', { from: 'shared' })}>grade your hotel</a>
        </div>
      )}
      {settling && (
        <div className="panel px-5 sm:px-8 py-4 mb-6 no-print" role="status">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="scan-dot" aria-hidden="true" />
            <p className="flex-1 min-w-[240px] text-[14px]">
              <span className="font-semibold">Still reading {[!speedDone && 'page speed', !themesDone && 'review themes', !lookDone && 'your photos'].filter(Boolean).join(', ') || 'the last checks'}.</span>{' '}
              <span className="text-ink-60">Those checks aren’t in the grade yet. It will update when they land.</span>
            </p>
            <span className="meta tabular">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</span>
          </div>
        </div>
      )}
      <Report audit={audit} crawl={crawl ?? null} live={liveAll} market={market} changeHref={`/grade?choose=${encodeURIComponent(target.hotel)}`} reportUrl={link} onRecheck={recheck} />
      {pro && !!target.city && (
        <div className="panel px-5 sm:px-8 py-5 mt-6 flex flex-wrap items-center gap-x-6 gap-y-3 no-print">
          <p className="flex-1 min-w-[240px]">
            <span className="font-semibold">Is this your hotel?</span>{' '}
            <span className="text-ink-60">Pro checks it every week and emails you when a booking site undercuts your rate or a hotel nearby passes you. Free for {pro.trialDays} days, no card. Then ${pro.price} a month.</span>
          </p>
          <a href={proUrl(target)} className="btn" onClick={() => track('pro_click', hotelParams(target))}>watch this hotel</a>
        </div>
      )}
      <div className="flex flex-wrap gap-3 mt-5 no-print">
        <button type="button" className="btn" onClick={() => {
          track('share', { method: 'linkedin', content_type: 'report', item_id: target.hotel });
          window.open(`https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(shareText(audit, assess(audit, crawl ?? null, live)))}`, '_blank', 'noopener');
        }}>share on LinkedIn</button>
        <button type="button" className="btn" onClick={copy}>{copied ? 'link copied' : 'copy share link'}</button>
        <button type="button" className="btn" onClick={() => { track('print_report', { hotel: target.hotel }); window.print(); }}>print or save as PDF</button>
        <button type="button" className="btn" onClick={recheck}>check again</button>
        <a href="/" className="btn btn--primary" onClick={() => track('grade_another', { from: 'report' })}>grade another hotel</a>
        {user?.proof === 'tester' && (
          <span className="meta self-center">
            Tester mode: gates bypassed.{' '}
            <button type="button" className="link" onClick={() => {
              const u = new URL(window.location.href);
              u.searchParams.set('test', 'off');
              window.location.href = u.toString();
            }}>Turn off</button>
          </span>
        )}
      </div>
      {lastRead > 0 && <p className="text-[14px] text-ink-60 mt-3 no-print" role="status">Readings refresh once a day. Last read {clock(lastRead)}.</p>}
    </div>
  );
}
