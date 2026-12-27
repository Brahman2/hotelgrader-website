// Collector: guest trust and site safety, from outside.
//
// Reads what any browser or mail server reads: the certificate a site presents when a connection opens, and two public
// DNS records (SPF and DMARC). It sends no data over those connections, tries no ports but 443, no logins and no
// known weaknesses. This is not a security audit. Needs no API key.
//
// A check that failed for its own reasons (timed out, turned away) is 'unknown'. Only a clear answer is a fault.

import { lookup as dnsLookup } from 'node:dns';
import { Resolver } from 'node:dns/promises';
import { BlockList, isIPv6 } from 'node:net';
import { connect } from 'node:tls';
import { publicUrl } from './net.mjs';
import { siteOf } from '../shared/match.mjs';

const PRIVATE = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]]) PRIVATE.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10]]) PRIVATE.addSubnet(net, bits, 'ipv6');

/** A name lookup that refuses names pointing inside a private network. */
function publicLookup(host, options, done) {
  dnsLookup(host, options, (err, address, family) => {
    if (err) return done(err);
    const all = Array.isArray(address) ? address.map((a) => a.address) : [address];
    if (all.some((a) => PRIVATE.check(a, isIPv6(a) ? 'ipv6' : 'ipv4'))) return done(new Error('not a public address'));
    return done(null, address, family);
  });
}

// What a browser stops a guest for. A missing intermediate certificate isn't here: Node refuses it and most browsers
// repair it, so it proves nothing about what a guest sees.
const WARNS = { CERT_HAS_EXPIRED: 'expired', ERR_TLS_CERT_ALTNAME_INVALID: 'wrong-name', DEPTH_ZERO_SELF_SIGNED_CERT: 'self-signed' };
// The server answered, and not with a secure connection.
const NOT_TLS = /^ERR_SSL_(WRONG_VERSION_NUMBER|PACKET_LENGTH_TOO_LONG|HTTP_REQUEST)$/;

/**
 * Opens a secure connection, reads the certificate, and hangs up.
 * result: 'valid' | 'bad' (with why) | 'none' (nothing secure answers there) | 'unsure'
 */
export function probeTls(host, { port = 443, timeout = 3500, lookup = publicLookup } = {}) {
  return new Promise((resolve) => {
    let socket;
    const end = (r) => { clearTimeout(timer); socket?.destroy(); resolve(r); };
    const timer = setTimeout(() => end({ result: 'unsure' }), timeout);
    try {
      // The certificate is judged below, so a bad one has to be let through this far. Nothing is sent to it.
      socket = connect({ host, port, servername: host, rejectUnauthorized: false, lookup }, () => {
        const cert = socket.getPeerCertificate();
        const day = (s) => { const t = Date.parse(s); return Number.isNaN(t) ? '' : new Date(t).toISOString(); };
        const dates = { from: day(cert?.valid_from), expires: day(cert?.valid_to) };
        if (socket.authorized) return end({ result: 'valid', ...dates });
        const why = WARNS[socket.authorizationError?.code ?? socket.authorizationError];
        // "Expired" can be about a certificate further up the chain, which browsers often work around.
        const sure = why && (why !== 'expired' || Date.parse(dates.expires) < Date.now());
        return end(sure ? { result: 'bad', why, ...dates } : { result: 'unsure' });
      });
      socket.on('error', (e) => {
        const codes = [e.code, ...(e.errors ?? []).map((x) => x.code)];
        end({ result: codes.some((c) => c === 'ECONNREFUSED' || NOT_TLS.test(c)) && !codes.includes('ETIMEDOUT') ? 'none' : 'unsure' });
      });
    } catch { end({ result: 'unsure' }); }
  });
}

/**
 * Whether a guest gets a secure page. `res` is our visit to `url` (see get() in site.mjs).
 * state: ok | optional (secure works, but guests land on the insecure page) | none | bad | unknown
 */
export async function secureState(res, url, probe = probeTls) {
  const answered = res.status > 0 && !!res.url;
  const at = publicUrl(answered ? res.url : res.failedAt || url);
  if (!at) return { state: 'unknown', host: '' };
  const host = at.hostname;
  const secure = at.protocol === 'https:';
  const t = await probe(host).catch(() => ({ result: 'unsure' }));
  const dates = t.expires ? { from: t.from, expires: t.expires } : {};
  // fetch() has already refused every bad certificate on the way to an https page.
  if (answered && secure) return { state: 'ok', host, ...(t.result === 'valid' ? dates : {}) };
  // On an insecure address that didn't answer us, a bad certificate says nothing about what a guest gets.
  if (t.result === 'bad' && (answered || secure)) return { state: 'bad', why: t.why, host, ...(secure ? {} : { landsInsecure: true }), ...dates };
  // "None" needs the insecure page to have answered. Otherwise the whole site may just be down.
  if (answered) return { state: { valid: 'optional', none: 'none' }[t.result] ?? 'unknown', host };
  return t.result === 'valid' && secure ? { state: 'ok', host, ...dates } : { state: 'unknown', host };
}

/** Things a secure page still asks for over an insecure connection. `form` is true when a form sends what guests type that way. */
export function insecureParts(root) {
  const plain = (el, name) => /^\s*http:\/\//i.test(el.getAttribute(name) ?? '');
  const seen = new Set();
  for (const el of root.querySelectorAll('script[src], iframe[src], img[src], video[src], audio[src], source[src]')) if (plain(el, 'src')) seen.add(el.getAttribute('src').trim());
  for (const el of root.querySelectorAll('link[href]')) if (/stylesheet/i.test(el.getAttribute('rel') ?? '') && plain(el, 'href')) seen.add(el.getAttribute('href').trim());
  return { count: seen.size, form: root.querySelectorAll('form[action]').some((f) => plain(f, 'action')) };
}

// Site builders' own addresses. Their mail records belong to the builder, not the hotel.
const SHARED = new Set(['wixsite.com', 'squarespace.com', 'wordpress.com', 'weebly.com', 'webflow.io', 'godaddysites.com', 'business.site', 'google.com', 'framer.website', 'framer.app', 'netlify.app', 'vercel.app', 'blogspot.com', 'myshopify.com', 'jimdosite.com', 'site123.me', 'strikingly.com', 'carrd.co', 'pages.dev', 'github.io', 'herokuapp.com', 'cloudfront.net']);
/** "or.jp" is a whole country's shelf of names, not one hotel's. Short names we can't tell apart from one are skipped. */
const maybeShelf = (domain, host) => host !== domain && /^[a-z]{2,3}\.[a-z]{2}$/.test(domain);

const resolver = () => { const r = new Resolver({ timeout: 2500, tries: 1 }); return (name) => r.resolveTxt(name); };

/** The first record at any of `names` that matches: its text, '' when there is surely none, null when we couldn't tell. */
async function record(names, is, resolveTxt) {
  let unsure = false;
  for (const name of names) {
    try {
      const hit = (await resolveTxt(name)).map((parts) => parts.join('').trim()).find((t) => is.test(t));
      if (hit) return hit;
    } catch (e) { if (!['ENODATA', 'ENOTFOUND'].includes(e?.code)) unsure = true; }
  }
  return unsure ? null : '';
}

/**
 * Whether strangers can pass off email as the hotel's, by the two records mail systems look up.
 * spf: strict | open (lets anyone send) | none | unknown.  dmarc: enforced | watching (p=none) | none | unknown
 */
export async function emailSafety(host, resolveTxt = resolver()) {
  const at = String(host ?? '').toLowerCase().replace(/^www\./, '');
  const domain = siteOf(at);
  if (!domain.includes('.') || SHARED.has(domain) || maybeShelf(domain, at)) return null;
  const names = [...new Set([at, domain])];
  const [spf, dmarc] = await Promise.all([
    record(names, /^v=spf1(\s|$)/i, resolveTxt),
    record(names.map((n) => `_dmarc.${n}`), /^v=DMARC1\s*(;|$)/i, resolveTxt),
  ]);
  const policy = dmarc?.match(/;\s*p\s*=\s*(\w+)/i)?.[1].toLowerCase();
  return {
    domain,
    // "+all" and a bare "all" let any server send. "?all" takes no side, which stops nobody either.
    spf: spf == null ? 'unknown' : !spf ? 'none' : /(^|\s)[+?]?all(\s|$)/i.test(spf) ? 'open' : 'strict',
    dmarc: dmarc == null ? 'unknown' : !dmarc ? 'none' : /^(quarantine|reject)$/.test(policy ?? '') ? 'enforced' : 'watching',
  };
}
