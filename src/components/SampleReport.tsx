import { useEffect, useMemo, useState, type SyntheticEvent } from 'react';
import { compSet } from '../../shared/assess.mjs';
import data from '../data/sample-hotel.json';
import { freshSample } from '../data/sample.mjs';
import { track } from '../lib/track';
import Report, { type MarketView } from './Report';

// The report a visitor would get, for a hotel that doesn't exist: the real Report with made-up data. It runs
// no scan. The report's forms and mail links show, and stop here, so nothing on this page reaches us or
// anyone else. A header in netlify.toml backs that up: this page can only connect to Google Analytics.

const UNSENT = 'This is a sample, so nothing was sent.';
const NOWHERE = 'The Marlow is made up, so that page doesn’t exist.';

export default function SampleReport() {
  const { audit, crawl, live } = useMemo(() => freshSample(data), []);
  // The hotels compared, in the order the report lists them. The sample carries its own map positions.
  const market = useMemo<MarketView>(() => {
    const { lat, lng } = live.prices.hotel;
    const rivals = (compSet(audit, live)?.top_competitors ?? []).map((c, i) => ({ n: i + 1, name: c.name, lat: c.lat ?? lat, lon: c.lng ?? lng }));
    return { center: { lat, lon: lng }, located: true, approximate: false, blips: rivals, rivals };
  }, [audit, live]);

  const [note, setNote] = useState<{ text: string } | null>(null);
  useEffect(() => { track('sample_view'); }, []);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 6000);
    return () => clearTimeout(t);
  }, [note]);

  const stop = (e: SyntheticEvent, text: string) => {
    e.preventDefault();
    e.stopPropagation();
    setNote({ text });
  };
  const stopLink = (e: SyntheticEvent) => {
    const a = (e.target as Element).closest('a');
    if (a && /^(mailto|tel|sms):$/.test(a.protocol)) stop(e, UNSENT);
    else if (a?.hostname.endsWith('.example')) stop(e, NOWHERE);
  };

  return (
    <div onSubmitCapture={(e) => stop(e, UNSENT)} onClickCapture={stopLink} onAuxClickCapture={stopLink}>
      <Report audit={audit} crawl={crawl} live={live} market={market} />
      <div role="status" className="fixed bottom-5 inset-x-5 z-50 flex justify-center pointer-events-none no-print">
        {note && <p className="px-4 py-3 rounded text-[14px] bg-ink text-paper">{note.text}</p>}
      </div>
    </div>
  );
}
