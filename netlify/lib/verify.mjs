// Shared by the two email-verification functions.
//
// No database: send-code signs (email + code + expiry) with VERIFY_SECRET and
// hands the signature back to the browser as a token. verify-code recomputes
// the signature from what the visitor typed. Only someone who read the email
// knows the code, and the token alone doesn't reveal it.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { isProduction } from './blobs.mjs';
import { count } from './meter.mjs';

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const CODE_TTL_MS = 10 * 60 * 1000;

export const clean = (v) => (typeof v === 'string' ? v.trim() : '');
/** "St.John" and "evil.com" look alike. A space after the full stop is right for one, and stops mail apps making the other a link. */
export const unlinked = (s) => s.replace(/\.(?=[^\s.])/g, '. ');

export function sign(secret, ...parts) {
  return createHmac('sha256', secret).update(parts.join('|')).digest('hex');
}

export function matches(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Send one email through Resend. Returns true when Resend accepted it. `replyTo` is who a reply goes to, when that isn't the team. */
export async function sendMail({ to, subject, text, html, headers, once = '', replyTo = '' }) {
  // Off the live site (deploy previews, branch deploys) mail goes only to the team's own addresses,
  // so testing can never email a real hotel or contact.
  if (!isProduction()) {
    const team = [process.env.PREVIEW_MAIL_TO, process.env.MONTHLY_TEST_TO, process.env.ADMIN_EMAILS, process.env.LEADS_TO]
      .join(',').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (!team.includes(String(to).trim().toLowerCase())) { console.log(`mail held off production: ${subject}`); return false; }
  }
  const answerTo = replyTo || process.env.REPLY_TO || process.env.LEADS_TO;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json', ...(once ? { 'Idempotency-Key': once } : {}) },
    body: JSON.stringify({
      from: process.env.MAIL_FROM || 'hotelgrader <verify@hotelgrader.com>',
      to: [to],
      // Replies reach the team instead of bouncing off the send-only subdomain.
      ...(answerTo ? { reply_to: answerTo } : {}),
      subject,
      text,
      html,
      ...(headers ? { headers } : {}),
    }),
  });
  if (res.ok) count('emails');
  return res.ok;
}
