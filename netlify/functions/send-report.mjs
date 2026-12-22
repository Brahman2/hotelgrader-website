// POST /api/send-report  { name, email, proof, hotel, city, state, theme }
// Emails the report card to a visitor who has already verified their address.
// The proof is the value verify-code handed back, so this can only send to an
// address that proved it owns its inbox. The content is read from the grading
// API here, not taken from the browser.

import { EMAIL_RE, clean, json, matches, sendMail, sign } from '../lib/verify.mjs';
import { reportEmail } from '../lib/email.mjs';
import { fetchAudit, reportLink, summarize } from '../lib/report.mjs';
import { logToSheet } from '../lib/sheet.mjs';
import { scanFor } from '../lib/scan.mjs';
import { flush, later } from '../lib/meter.mjs';

export default async (req, context) => {
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  let body;
  try { body = await req.json(); } catch { return json(400, { error: 'Bad request.' }); }

  const secret = process.env.VERIFY_SECRET;
  if (!secret || !process.env.RESEND_API_KEY) return json(503, { error: 'Email isn’t set up yet.' });

  const email = clean(body.email).toLowerCase().slice(0, 200);
  const hotel = clean(body.hotel).slice(0, 120);
  const city = clean(body.city).slice(0, 80);
  const state = clean(body.state).slice(0, 80);
  if (!EMAIL_RE.test(email) || !hotel) return json(400, { error: 'Bad request.' });
  if (!matches(clean(body.proof), sign(secret, 'verified', email))) return json(401, { error: 'Verify your email first.' });

  // Cached readings only: the email never spends a search of its own. It scores the same evidence the page did.
  const scan = await scanFor({ hotel, city, state }, { fresh: false }).catch(() => null);
  // The grade comes from our own scan when it found the hotel's listing and saw enough to grade, as on the page.
  let audit = scan?.base && scan.live?.prices?.ok ? scan.base : null;
  let summary = audit ? summarize(audit, scan.crawl ?? null, scan.live ?? null) : null;
  if (!summary?.graded) {
    // Otherwise the older grading API carried it.
    audit = (await fetchAudit(hotel, city, state).catch(() => null)) ?? audit;
    if (!audit) return json(409, { error: 'That report isn’t ready yet.' });
    summary = summarize(audit, scan?.crawl ?? null, scan?.live ?? null);
  }
  const link = reportLink(secret, hotel, city, state);
  const name = clean(body.name).slice(0, 60);
  const mail = reportEmail({ theme: clean(body.theme), name: name || 'there', summary, link });
  const [sent] = await Promise.all([
    sendMail({ to: email, ...mail }).catch(() => false),
    // Puts the grade on this lead's row in the sheet.
    logToSheet({ event: 'report', name, email, hotel, city, state, grade: summary.letter, score: summary.score, link }),
  ]);
  later(context, flush); // count the email
  return sent ? json(200, { ok: true }) : json(502, { error: 'We couldn’t send the report.' });
};

export const config = {
  path: '/api/send-report',
  rateLimit: { windowLimit: 6, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
