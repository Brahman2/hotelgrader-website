// GET or POST /api/unsubscribe?e=<email>&t=<signed token>[&l=pro]
// One-click unsubscribe from the monthly report card.
//  - Mail apps that show their own unsubscribe button send a POST with "List-Unsubscribe=One-Click" (RFC 8058).
//  - The link in the email opens a page that unsubscribes as soon as it loads in a browser (one click for a
//    person). A bare GET changes nothing, so mail security scanners that fetch every link can't unsubscribe
//    anyone; without JavaScript the page shows a single button.
// Undoing it only lifts the unsubscribe; it never grants consent the person didn't give.
// With l=pro it's the HotelGrader Pro alerts instead (docs/pro.md): its own list, and its own token.

import { clean, escapeHtml as e, matches } from '../lib/verify.mjs';
import { setUnsubscribed, validUnsubscribe } from '../lib/contacts.mjs';
import { openStore, setAlerts, stopToken } from '../lib/pro.mjs';

const page = (title, body) => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${e(title)}: hotelgrader</title>
<style>body{margin:0;background:#F5F5F7;color:#14151A;font:16px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}main{max-width:460px;margin:12vh auto;padding:28px;background:#fff;border:1px solid #E2E2E8;border-radius:12px}h1{font-size:22px;margin:0 0 10px}p{color:#5E5F66;margin:0 0 14px}button{font:inherit;padding:10px 16px;border-radius:10px;border:1px solid #5B5BD6;background:#5B5BD6;color:#fff;cursor:pointer}button.quiet{background:#fff;color:#5B5BD6}a{color:#5B5BD6}</style></head>
<body><main>${body}</main></body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

const MONTHLY = { what: 'the monthly report card', valid: validUnsubscribe, set: setUnsubscribed, after: '' };
const PRO = {
  what: 'HotelGrader Pro alerts', valid: (secret, email, token) => !!email && !!token && matches(token, stopToken(secret, email)),
  set: async (email, stop) => { const s = await openStore(); return s ? setAlerts(s, email, !stop) : false; },
  after: '<p>This doesn’t cancel your plan or your trial. You can do that on <a href="/pro/account/">your Pro page</a>.</p>',
};

export default async (req) => {
  const url = new URL(req.url);
  const email = clean(url.searchParams.get('e') ?? '').toLowerCase();
  const token = clean(url.searchParams.get('t') ?? '');
  const secret = process.env.VERIFY_SECRET;
  const list = url.searchParams.get('l') === 'pro' ? PRO : MONTHLY;
  if (!secret || !list.valid(secret, email, token)) {
    return page('Link not valid', '<h1>That link isn’t valid</h1><p>It may have been cut off. Reply to any of our emails with “unsubscribe” and we’ll take you off the list.</p>');
  }
  const self = `/api/unsubscribe?${new URLSearchParams({ ...(list === PRO ? { l: 'pro' } : {}), e: email, t: token })}`;

  if (req.method !== 'POST') {
    // Unsubscribes on load in a browser; a scanner that only fetches the page changes nothing.
    return page('Unsubscribe', `<h1>Unsubscribing…</h1><p>Taking ${e(email)} off ${list.what}.</p>
<form id="u" method="post" action="${e(self)}"><input type="hidden" name="action" value="unsubscribe"><noscript><button type="submit">Unsubscribe</button></noscript></form>
<script>document.getElementById('u').submit();</script>`);
  }

  const form = new URLSearchParams(await req.text().catch(() => ''));
  const resubscribe = form.get('action') === 'resubscribe';
  const ok = await list.set(email, !resubscribe);
  if (!ok) return page('Not found', `<h1>We couldn’t find that address</h1><p>${e(email)} isn’t on the list for ${list.what}, so there’s nothing to change.</p>`);
  return resubscribe
    ? page('Subscribed', `<h1>Unsubscribe undone</h1><p>${e(email)} is no longer unsubscribed from ${list.what}.</p><p><a href="https://hotelgrader.com">hotelgrader.com</a></p>`)
    : page('Unsubscribed', `<h1>You’re unsubscribed</h1><p>${e(email)} won’t get ${list.what} any more.</p>${list.after}
<form method="post" action="${e(self)}"><input type="hidden" name="action" value="resubscribe"><button class="quiet" type="submit">That was a mistake, undo it</button></form>`);
};

export const config = { path: '/api/unsubscribe' };
