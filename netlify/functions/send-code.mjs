// POST /api/send-code  { name, email, hotel, theme }
// Emails a 6-digit code and returns a signed token for /api/verify-code.
//
// Needs three site environment variables in Netlify:
//   RESEND_API_KEY  the Resend key that sends the email
//   VERIFY_SECRET   any long random string; signs the codes
//   MAIL_FROM       optional sender, e.g. "hotelgrader <verify@hotelgrader.com>"

import { randomInt } from 'node:crypto';
import { CODE_TTL_MS, EMAIL_RE, clean, json, sendMail, sign, unlinked } from '../lib/verify.mjs';
import { codeEmail } from '../lib/email.mjs';
import { allow, callerOf } from '../lib/limits.mjs';
import { flush, later } from '../lib/meter.mjs';

const LINK = /https?:|www\.|\/\//i;

export default async (req, context) => {
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  let body;
  try { body = await req.json(); } catch { return json(400, { error: 'Bad request.' }); }

  const name = clean(body.name).slice(0, 60);
  const email = clean(body.email).toLowerCase().slice(0, 200);
  // Both go into the email, so neither may carry a web address to someone else's inbox.
  const hotel = LINK.test(clean(body.hotel)) ? '' : unlinked(clean(body.hotel)).slice(0, 120);
  if (!name || LINK.test(name)) return json(400, { error: 'Enter your name.' });
  if (!EMAIL_RE.test(email)) return json(400, { error: 'That doesn’t look like an email address.' });

  if (!process.env.RESEND_API_KEY || !process.env.VERIFY_SECRET) {
    return json(503, { error: 'Email verification isn’t set up yet.' });
  }

  // One inbox can only be sent so many codes, and one network can only ask for so many.
  const within = (await allow('send-code-from', callerOf(req, context), [{ max: 5, minutes: 1 }, { max: 60 }]))
    && (await allow('send-code-to', email, [{ max: 4, minutes: 10 }, { max: 12 }]));
  if (!within) return json(429, { error: 'That’s a lot of codes in a short time. Wait ten minutes, then try again.' });

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const exp = Date.now() + CODE_TTL_MS;
  // The email is styled to match the theme the visitor is looking at.
  const mail = codeEmail({ theme: clean(body.theme), name: unlinked(name), code, hotel });
  const sent = await sendMail({ to: email, ...mail }).catch(() => false);
  later(context, flush); // count the email

  if (!sent) return json(502, { error: 'We couldn’t send the code. Try again in a minute.' });
  return json(200, { token: `${exp}.${sign(process.env.VERIFY_SECRET, 'code', email, code, exp)}` });
};

export const config = {
  path: '/api/send-code',
  // At most 5 code emails a minute from one address.
  rateLimit: { windowLimit: 5, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
