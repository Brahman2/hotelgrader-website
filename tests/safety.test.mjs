// Guest trust and site safety: a missing secure connection costs points, everything else is only shown, and a check
// that couldn't be made is never a fault.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { readFileSync } from 'node:fs';
import { emailSafety, probeTls, secureState } from '../scanner/security.mjs';
import { scanSite } from '../scanner/site.mjs';
import { assess, letterFor } from '../shared/assess.mjs';
import { BASIC_DEDUCTION } from '../shared/safety.mjs';
import { fixKit } from '../shared/fixkit.mjs';
import { forHotel } from '../shared/match.mjs';
import { readFeedback } from '../netlify/lib/feedback.mjs';
import { pickFixes } from '../netlify/lib/outreach.mjs';

const real = JSON.parse(readFileSync(new URL('./fixtures/halekulani-2026-12.json', import.meta.url)));
const OK = { state: 'ok', host: 'hotel.example' };
const report = (security, tweak = {}) => {
  const r = JSON.parse(JSON.stringify(real));
  if (security) r.crawl.security = { site: OK, engine: { ...OK, host: 'book.example' }, insecure: { count: 0, form: false }, email: null, ...security };
  const crawl = { ...r.crawl, ...tweak };
  return { a: assess(r.base, crawl, r.live), r: { ...r, crawl } };
};
const find = (a, id) => a.functions.find((f) => f.key === 'booking').checks.find((c) => c.id === id);
const plain = report(null).a;

test('each missing basic takes the same points off the total, and nothing else moves', () => {
  for (const x of [{ state: 'none' }, { state: 'bad', why: 'expired', expires: '2026-12-01T00:00:00Z' }]) {
    const one = report({ site: { ...x, host: 'hotel.example' } }).a;
    assert.equal(one.rawScore, plain.rawScore - BASIC_DEDUCTION);
    assert.equal(one.coverage, plain.coverage);
    assert.deepEqual(one.functions.map((f) => f.score), plain.functions.map((f) => f.score));
    assert.deepEqual(one.deductions.map((d) => d.id), ['booking.site-secure']);
    if (one.graded) assert.equal(one.letter, letterFor(one.score));
  }
  const both = report({ site: { state: 'none', host: 'hotel.example' }, engine: { state: 'none', host: 'book.example' } });
  assert.equal(both.a.rawScore, plain.rawScore - 2 * BASIC_DEDUCTION);
  assert.deepEqual(both.a.priorities.slice(0, 2).map((p) => p.id).sort(), ['engine-secure', 'site-secure']);
  const kits = fixKit(both.a, { audit: both.r.base, crawl: both.r.crawl, live: both.r.live });
  assert.match(kits.find((k) => k.id === 'web').body, /Our website \(hotel\.example\) has no secure connection/);
  assert.match(kits.find((k) => k.id === 'engine').body, /Our booking engine/);
});

test('everything else is shown and costs nothing', () => {
  const cases = [
    { email: { domain: 'hotel.example', spf: 'none', dmarc: 'none' }, insecure: { count: 4, form: true } },
    { site: { ...OK, state: 'optional' }, engine: { state: 'optional', host: 'book.example' } },
    { site: { ...OK, from: '2026-01-01T00:00:00Z', expires: new Date(Date.parse(real.crawl.fetchedAt) + 3 * 864e5).toISOString() } },
    { site: { state: 'unknown', host: 'hotel.example' }, engine: { state: 'unknown', host: 'book.example' } },
    { engine: { state: 'same', host: 'hotel.example' } },
    { engine: null },
  ];
  for (const c of cases) {
    const { a } = report(c);
    assert.equal(a.rawScore, plain.rawScore, JSON.stringify(c));
    assert.deepEqual(a.deductions, []);
  }
  assert.match(find(report(cases[2]).a, 'site-secure').observed, /runs out on/);
  assert.equal(find(report(cases[3]).a, 'site-secure').status, 'unknown');
  assert.deepEqual(report(cases[0]).a.security.rows.filter((x) => x.status === 'fail').map((x) => x.id), ['page', 'spf', 'dmarc']);
});

test('an old reading and a flagged hotel say nothing about safety', () => {
  assert.equal(plain.security, null);
  assert.equal(find(plain, 'site-secure').status, 'unknown');
  const r = JSON.parse(JSON.stringify(real));
  r.live.prices.hotel.link = 'https://www.marriott.com/hotels/abc';
  const a = assess(r.base, { ok: false, security: { site: { state: 'none', host: 'marriott.com' }, engine: null } }, r.live);
  assert.ok(a.identity.flag);
  assert.deepEqual(a.deductions, []);
  assert.equal(a.security, null);
});

test('no outreach email carries a security warning', () => {
  const { a } = report({ site: { state: 'none', host: 'hotel.example' } });
  const { first, second } = pickFixes(a.priorities);
  assert.ok(![first?.id, second?.id].includes('site-secure'));
});

test('what a visit and a certificate say together', async () => {
  const say = (res, url, result, more = {}) => secureState(res, url, async () => ({ result, ...more })).then((x) => x.state);
  const got = (url, status = 200) => ({ status, url });
  const failed = { status: 0, url: undefined };
  assert.equal(await say(got('https://h.example/'), 'http://h.example/', 'unsure'), 'ok');
  assert.equal(await say(got('https://h.example/', 403), 'https://h.example/', 'unsure'), 'ok');
  assert.equal(await say(got('http://h.example/'), 'http://h.example/', 'none'), 'none');
  assert.equal(await say(got('http://h.example/'), 'http://h.example/', 'bad', { why: 'expired' }), 'bad');
  assert.equal(await say(got('http://h.example/'), 'http://h.example/', 'valid'), 'optional');
  assert.equal(await say(got('http://h.example/'), 'http://h.example/', 'unsure'), 'unknown');
  assert.equal(await say(failed, 'https://h.example/', 'none'), 'unknown', 'the whole site may be down');
  assert.equal(await say(failed, 'https://h.example/', 'unsure'), 'unknown');
  assert.equal(await say(failed, 'https://h.example/', 'bad', { why: 'expired' }), 'bad');
  let asked = '';
  await secureState({ ...failed, failedAt: 'https://www.h.example/' }, 'https://h.example/', async (h) => { asked = h; return { result: 'bad' }; });
  assert.equal(asked, 'www.h.example', 'the address that failed is the one to look at');
});

const page = `<html lang="en"><title>Hotel Test</title><body><script src="http://cdn.example.com/a.js"></script><a href="https://book.test.com/?chain=1&hotel=2">Book now</a><p>${'A small hotel by the river with twelve rooms and a garden. '.repeat(12)}</p></body></html>`;
async function scan(open, probe, { start = 'https://hotel.test.com/', html = () => page, land = (u) => u } = {}) {
  const was = globalThis.fetch;
  globalThis.fetch = async (u) => {
    if (!open(String(u))) throw new Error('bad certificate');
    return { ok: true, status: 200, url: land(String(u)), headers: { get: (k) => (k === 'content-type' ? 'text/html' : null) }, arrayBuffer: async () => new TextEncoder().encode(html(String(u))).buffer };
  };
  try { return await scanSite(start, { probe, email: async () => null }); } finally { globalThis.fetch = was; }
}

test('a site with a broken certificate is still read, and the fault is kept', async () => {
  const bad = async (h) => (h === 'hotel.test.com' ? { result: 'bad', why: 'wrong-name' } : { result: 'valid' });
  const r = await scan((u) => !u.startsWith('https://hotel.test.com'), bad);
  assert.equal(r.ok, true);
  assert.equal(r.security.site.state, 'bad');
  assert.equal(r.security.engine.state, 'ok');
  const none = await scan((u) => !u.startsWith('https://hotel.test.com'), async () => ({ result: 'none' }));
  assert.equal(none.security.site.state, 'none');
});

test('a site that is down keeps its reading and is not called insecure', async () => {
  const r = await scan(() => false, async () => ({ result: 'none' }));
  assert.equal(r.ok, false);
  assert.equal(r.security.site.state, 'unknown');
  assert.equal(forHotel({ ok: true, said: 'another place', title: '', host: 'x.example', finalUrl: 'https://x.example/', security: { site: { state: 'none' } } }, { hotel: 'Marlow' }).security, undefined);
});

test('a healthy site behind an old or bare address is not accused', async () => {
  const bad = async (h) => (h === 'hotel.test.com' ? { result: 'bad', why: 'wrong-name' } : { result: 'valid' });
  const open = (u) => !u.startsWith('https://hotel.test.com');
  const land = (u) => (u === 'http://hotel.test.com/' ? 'https://www.hotel.test.com/' : u);
  assert.equal((await scan(open, bad, { start: 'hotel.test.com', land })).security.site.state, 'ok');
  assert.equal((await scan(open, bad, { land })).security.site.state, 'bad', 'the listing itself says https, so guests meet the warning');
  const doorway = await scan((u) => u.startsWith('http:'), async () => ({ result: 'none' }), { start: 'http://hotel.test.com/', html: () => '<meta http-equiv="refresh" content="0;url=https://www.hotel.test.com/">' });
  assert.equal(doorway.ok, false);
  assert.equal(doorway.security.site.state, 'unknown');
});

test('a restaurant’s reservations page is not judged as the booking engine', async () => {
  const r = await scan(() => true, async () => ({ result: 'none' }), { html: () => page.replace('https://book.test.com/?chain=1&hotel=2', 'http://www.rivercafe.example/') });
  assert.equal(r.security.engine.state, 'unnamed');
  assert.deepEqual(report({ engine: r.security.engine }).a.deductions, []);
});

test('an audit request needs an email to answer', () => {
  const ask = (more) => readFeedback({ hotel: 'Hotel Example', finding: 'security-audit', message: 'Asked about a full security audit.', ...more });
  assert.ok(ask({}).error);
  assert.equal(ask({ email: 'gm@hotel.example', emailTyped: true }).entry.email, 'gm@hotel.example');
});

test('insecure items on a secure page are counted', async () => {
  const r = await scan(() => true, async () => ({ result: 'valid' }));
  assert.deepEqual(r.security.insecure, { count: 1, form: false });
});

test('email records: missing, weak, strong, and no answer', async () => {
  const no = Object.assign(new Error(), { code: 'ENODATA' });
  const dns = (zone) => async (name) => { if (zone[name] instanceof Error) throw zone[name]; if (!zone[name]) throw no; return [zone[name]]; };
  assert.deepEqual(await emailSafety('www.h.co.uk', dns({})), { domain: 'h.co.uk', spf: 'none', dmarc: 'none' });
  assert.deepEqual(await emailSafety('stay.h.com', dns({ 'h.com': ['v=spf1 include:x.com ', '-all'], '_dmarc.h.com': ['v=DMARC1; p=reject'] })), { domain: 'h.com', spf: 'strict', dmarc: 'enforced' });
  assert.deepEqual(await emailSafety('h.com', dns({ 'h.com': ['v=spf1 +all'], '_dmarc.h.com': ['v=DMARC1; p=none; sp=reject'] })), { domain: 'h.com', spf: 'open', dmarc: 'watching' });
  const down = Object.assign(new Error(), { code: 'ETIMEOUT' });
  assert.deepEqual(await emailSafety('h.com', dns({ 'h.com': down, '_dmarc.h.com': down })), { domain: 'h.com', spf: 'unknown', dmarc: 'unknown' });
  assert.equal(await emailSafety('myhotel.wixsite.com', dns({})), null);
  assert.equal(await emailSafety('myhotel.or.jp', dns({})), null);
});

test('the probe: plain http on the secure port, nothing listening, silence, and a private address', async () => {
  const local = (h, o, cb) => (o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4));
  const serve = async (answer) => { const s = net.createServer((c) => { c.on('error', () => {}); answer(c); }); await new Promise((r) => s.listen(0, '127.0.0.1', r)); return s; };
  const http = await serve((c) => c.on('data', () => c.end('HTTP/1.1 400 Bad Request\r\n\r\n')));
  const mute = await serve(() => {});
  try {
    const { port } = http.address();
    assert.equal((await probeTls('h.example', { port, lookup: local })).result, 'none');
    assert.equal((await probeTls('h.example', { port: mute.address().port, lookup: local, timeout: 200 })).result, 'unsure');
    assert.equal((await probeTls('localhost', { port })).result, 'unsure', 'refused before connecting');
  } finally { http.close(); mute.close(); }
  assert.equal((await probeTls('h.example', { port: http.address()?.port ?? 1, lookup: local })).result, 'none');
});

test('a reply to an audit request goes to whoever asked, and to the team when no address was typed', async (t) => {
  const { default: correction } = await import('../netlify/functions/correction.mjs');
  const env = { RESEND_API_KEY: 'x', LEADS_TO: 'team@example.com', REPLY_TO: '', CONTEXT: 'production' };
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  Object.assign(process.env, env);
  const mails = [];
  globalThis.fetch = async (url, init) => { if (String(url).includes('resend')) mails.push(JSON.parse(init.body)); return new Response('{}'); };
  const send = (body) => correction(new Request('https://hotelgrader.com/api/correction', { method: 'POST', body: JSON.stringify({ hotel: 'Hotel Example', message: 'Asked about it.', ...body }) }), {});
  assert.equal((await send({ finding: 'security-audit', email: 'gm@hotel.example', emailTyped: true })).status, 200);
  assert.equal((await send({ email: 'signed-in@hotel.example' })).status, 200);
  assert.deepEqual(mails.map((m) => [m.to, m.reply_to]), [[['team@example.com'], 'gm@hotel.example'], [['team@example.com'], 'team@example.com']]);
});
