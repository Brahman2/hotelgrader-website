// POST /api/correction  { hotel, city, state, message, finding?, verdict?, version?, name?, email?, emailTyped? }
// A visitor says something in a report is wrong, meant, or fixed since. Each one is kept (netlify/lib/feedback.mjs)
// and goes to the team (LEADS_TO). Free to send, no verification needed: a correction is a favour.
//   finding: what it's about, a check id ("rates.parity") or a recommendation id. 'security-audit' is a request for an
//            in-depth audit, sent from the report's safety section: kept the same way, and named as what it is
//   verdict: 'wrong' | 'intentional' | 'fixed'
//   message: can be empty when finding and verdict are given
//   emailTyped: true when the visitor typed the address on this form; only then is it kept with the correction

import { clean, escapeHtml, json, sendMail } from '../lib/verify.mjs';
import { readFeedback, saveFeedback } from '../lib/feedback.mjs';
import { allow, callerOf } from '../lib/limits.mjs';
import { flush, later } from '../lib/meter.mjs';

const SAYS = { wrong: 'This is wrong', intentional: 'This is on purpose', fixed: 'This is fixed now' };

async function tellTeam(f, from) {
  const audit = f.finding === 'security-audit';
  if (!process.env.RESEND_API_KEY || !process.env.LEADS_TO) return false;
  const facts = [
    ['Hotel', [f.hotel, f.city, f.state].filter(Boolean).join(', ')],
    ['About', f.finding],
    ['They say', SAYS[f.verdict]],
    ['From', from || 'not given'],
  ].filter(([, v]) => v);
  return sendMail({
    to: process.env.LEADS_TO,
    replyTo: f.email, // there only when they typed it on this form, to be answered
    subject: `${audit ? 'Security audit request' : 'Report correction'}: ${f.hotel}`,
    text: `${audit ? 'A visitor asked about a full security audit.' : 'A visitor says something about a hotelgrader report.'}\n\n${facts.map(([k, v]) => `${k}: ${v}`).join('\n')}${f.note ? `\n\n${f.note}` : ''}`,
    html: `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.6;color:#14151A">
<p style="margin:0 0 12px;font-weight:600">${audit ? 'Security audit request' : 'Report correction'}</p>
<p style="margin:0;color:#5E5F66">${facts.map(([k, v]) => `${k}: ${escapeHtml(v)}`).join('<br>')}</p>${f.note ? `
<p style="margin:14px 0 0;white-space:pre-wrap">${escapeHtml(f.note)}</p>` : ''}</div>`,
  });
}

export default async (req, context) => {
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  let body;
  try { body = await req.json(); } catch { return json(400, { error: 'Bad request.' }); }
  const { entry, error } = readFeedback(body);
  if (error) return json(400, { error });

  const within = (await allow('correction-from', callerOf(req, context), [{ max: 6, minutes: 5 }, { max: 40 }])) && (await allow('correction', 'site', [{ max: 300 }]));
  if (!within) return json(429, { error: 'That’s a lot at once. Try again in a few minutes.' });

  const from = [clean(body.name).slice(0, 60), clean(body.email).slice(0, 200)].filter(Boolean).join(' / ');
  const [kept, sent] = await Promise.all([
    saveFeedback(entry).catch(() => false),
    tellTeam(entry, from).catch(() => false),
  ]);
  later(context, flush); // count the email
  return kept || sent ? json(200, { ok: true }) : json(502, { error: 'We couldn’t send that.' });
};

export const config = {
  path: '/api/correction',
};
