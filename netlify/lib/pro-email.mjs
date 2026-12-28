// The HotelGrader Pro emails (see docs/pro.md): the alert, and the notices about the trial and the card.
//
// The notices say what will be charged, when, and how to cancel, and the trial notice goes out two weeks ahead.
// California's renewal law asks for that between 3 and 21 days before a trial longer than 31 days ends.

import { createHash } from 'node:crypto';
import { escapeHtml as e } from './verify.mjs';
import { button, firstWord, shell, themeOf } from './email.mjs';
import { PRICE_USD } from './stripe.mjs';
import { localeOf, moneyIn, parityChannels } from '../../shared/locale.mjs';

const t = themeOf('light');
/** "January 6, 2027", or "Jan 6" when short. A plain date and a full time both read as the UTC day. */
export const longDay = (d) => new Date(d).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const shortDay = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const listed = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** One undercut on one stay, in a sentence. `money` writes an amount in the hotel's currency. */
export const undercutLine = (r, money) => `${r.nights > 1 ? `${r.nights} nights from ${shortDay(r.night)}` : shortDay(r.night)}: ${money(r.rate)} on ${r.channel}, ${money(r.direct)} on your site${r.nights > 1 && r.per !== 'stay' ? ', a night' : ''} (${Math.max(1, Math.round(-r.diff * 100))}% lower)${r.room ? `, for the ${r.room}` : ''}${r.beforeTax ? '. Before taxes and fees' : ''}.`;
/** What a pass was on, and by how much. */
export const passLine = (p) => (p.on === 'rating'
  ? `${p.name} is at ${p.now.toFixed(1)} on Google and you’re at ${p.ownNow.toFixed(1)}. Last time it was ${p.was.toFixed(1)} against your ${p.ownWas.toFixed(1)}.`
  : `${p.name} has ${p.now.toLocaleString('en-US')} Google reviews and you have ${p.ownNow.toLocaleString('en-US')}. Last time it was ${p.was.toLocaleString('en-US')} against your ${p.ownWas.toLocaleString('en-US')}.`);

/**
 * One email from its parts. `blocks` is a list of { head, lines, steps } in reading order; `cta` is [label, link].
 * The text version is built from the same parts, so the two can't disagree.
 */
function compose({ subject, title, hotel, name, intro, blocks = [], cta, after = '', foot, test, wouldGoTo }) {
  const head = (x) => `<p style="margin:26px 0 8px;padding-top:20px;border-top:1px solid ${t.edge};font-weight:600;">${e(x)}</p>`;
  const line = (x) => `<p style="margin:0 0 8px;color:${t.muted};">${e(x)}</p>`;
  const steps = (xs) => `<ol style="margin:10px 0 0;padding-left:20px;">${xs.map((x) => `<li style="margin:0 0 6px;">${e(x)}</li>`).join('')}</ol>`;
  const note = test ? `TEST SEND. Only you received this. In live mode it would go to ${wouldGoTo}.` : '';
  const html = shell(t, intro, `${note ? `<p style="margin:0 0 18px;padding:10px 12px;background:#FFF6DB;border:1px solid #F2C14E;border-radius:8px;font-size:13px;color:#5C4500;">${e(note)}</p>` : ''}
<h1 style="margin:0;font-family:${t.font};font-size:22px;line-height:1.25;font-weight:600;color:${t.ink};">${e(title)}</h1>
<p style="margin:2px 0 0;color:${t.muted};">${e(hotel)}</p>
<p style="margin:18px 0 0;">Hi ${e(firstWord(name))}, ${e(intro)}</p>
${blocks.map((b) => head(b.head) + (b.lines ?? []).map(line).join('') + (b.steps?.length ? steps(b.steps) : '')).join('')}
<div style="margin-top:26px;">${button(t, cta[1], cta[0])}</div>
${after ? `<p style="margin:16px 0 0;font-size:13px;color:${t.muted};">${e(after)}</p>` : ''}`,
  `${e(foot.why)}${foot.stop ? `<br><a href="${e(foot.stop)}" style="color:${t.faint};">Stop these alerts in one click</a>. That doesn’t cancel your plan.` : ''}${foot.postal ? `<br>${e(foot.postal)}` : ''}`);
  const text = [
    ...(note ? [note, ''] : []), title, hotel, '', `Hi ${firstWord(name)}, ${intro}`, '',
    ...blocks.flatMap((b) => [b.head, ...(b.lines ?? []), ...(b.steps ?? []).map((x, i) => `${i + 1}. ${x}`), '']),
    `${cta[0]}: ${cta[1]}`, ...(after ? ['', after] : []), '', foot.why,
    ...(foot.stop ? [`Stop these alerts (this doesn’t cancel your plan): ${foot.stop}`] : []), ...(foot.postal ? [foot.postal] : []),
  ].join('\n');
  return { subject: `${test ? '[TEST] ' : ''}${subject}`, html, text };
}

/** The alert: who is below your rate, who passed you, and what to do about each. */
export function alertEmail({ sub, check, undercuts, passes, fixFor, ...rest }) {
  const channels = undercuts.map((u) => u.channel);
  const money = moneyIn(check.currency);
  const blocks = [
    ...undercuts.map((u) => ({
      head: `${u.channel} is below your own rate`,
      lines: [...u.rows.map((r) => undercutLine(r, money)), ...(u.weeks > 1 ? [`That’s ${u.weeks} checks in a row.`] : [])],
      steps: [
        `Open your site and ${u.channel} for ${shortDay(u.worst.night)} and compare the same room, rate plan and cancellation terms.`,
        `If ${u.channel} is still lower, look at its promotions, member and mobile rates in the extranet, then its rate rules in your channel manager.`,
        `If nothing there explains it, send both screenshots to your ${u.channel} market manager and ask which rate is feeding it.`,
      ],
    })),
    ...passes.map((p) => {
      const f = fixFor(p);
      return { head: `${p.name} passed you on ${p.on === 'rating' ? 'Google rating' : 'Google review count'}`, lines: [passLine(p)], steps: [`${f.title.replace(/\.$/, '')}. ${f.next}${f.owner ? ` (${f.owner})` : ''}`] };
    }),
  ];
  const what = [
    ...(channels.length ? [`${listed(channels)} ${channels.length > 1 ? 'are' : 'is'} selling below your own site`] : []),
    ...(passes.length ? [`${listed(passes.map((p) => p.name))} passed you on Google`] : []),
  ];
  return compose({
    ...rest, hotel: sub.hotel, name: sub.name,
    subject: channels.length ? `${listed(channels)} below your rate at ${sub.hotel}` : `${passes[0].name} passed ${sub.hotel} on Google`,
    title: channels.length ? 'A booking site is below your rate' : 'A hotel nearby passed you',
    intro: `in this week’s check, ${what.join(', and ')}.`,
    blocks, cta: ['Open your Pro page', rest.account],
    after: `Read from Google’s hotel search on ${longDay(check.at)}.${channels.length ? ' Rates move through the day, so compare the stay yourself before you call anyone.' : ''}`,
  });
}

const CANCEL = 'You can cancel online at any time from your Pro page, in one step.';
const terms = (date) => `$${PRICE_USD} a month in US dollars from ${longDay(date)}, plus any tax that applies, until you cancel. ${CANCEL}`;

/** The notices. `kind` is one of the keys below; `date` is the day it's about. */
export const NOTICES = {
  welcome: ({ hotel, date, sites }) => ({
    subject: `Pro is watching ${hotel}`, title: 'Your free trial has started',
    intro: `we’re watching ${hotel} from today, and we’ll check it every week. Your Pro page has each check.`,
    blocks: [
      { head: 'What you’ll hear from us', lines: [`An email when ${sites.slice(0, -1).join(', ')} or ${sites[sites.length - 1]} sells below your own site, or a hotel you compete with passes you on Google, with what to do about it. A quiet week means no email.`] },
      { head: 'What it costs', lines: [`Nothing until ${longDay(date)}. We don’t have a card for you, so nothing can be charged. To keep Pro after that, add a card: it’s $${PRICE_USD} a month in US dollars until you cancel.`] },
    ],
  }),
  // `charged` is true when there was no free time left, so the first month was paid today.
  'card-saved': ({ hotel, date, charged }) => ({
    subject: `${charged ? 'Pro is on' : 'Card saved'} for ${hotel}`, title: charged ? 'You’re on Pro' : 'Your card is saved',
    intro: charged ? `your card was charged $${PRICE_USD} today for Pro at ${hotel}.` : `Pro will carry on for ${hotel}.`,
    blocks: [{ head: 'What you agreed to', lines: [charged ? `$${PRICE_USD} a month in US dollars, plus any tax that applies, until you cancel. The next charge is on ${longDay(date)}. ${CANCEL}` : terms(date)] }],
  }),
  'trial-card': ({ hotel, date }) => ({
    subject: `Your free trial ends ${shortDay(date)}`, title: `Your first charge is on ${longDay(date)}`,
    intro: `your free trial of Pro for ${hotel} ends on ${longDay(date)}, and your card will be charged then.`,
    blocks: [{ head: 'What happens next', lines: [terms(date), `Cancel before ${longDay(date)} and you won’t be charged.`] }],
  }),
  // `cards` is false while we aren't taking them, so nobody is told to add one they can't.
  'trial-no-card': ({ hotel, date, cards = true }) => ({
    subject: `Your free trial ends ${shortDay(date)}`, title: `Your free trial ends on ${longDay(date)}`,
    intro: `the weekly checks on ${hotel} stop on ${longDay(date)}${cards ? ' unless you add a card' : ''}.`,
    blocks: [!cards ? { head: 'If you’d like to keep it', lines: ['We aren’t taking cards yet, so nothing will be charged. Reply to this email and we’ll write when we are.'] } : { head: 'Your choice', lines: [`To keep going, add a card: $${PRICE_USD} a month in US dollars from ${longDay(date)} until you cancel.`, 'To stop, do nothing. We have no card for you, so nothing will be charged.'] }],
  }),
  over: ({ hotel, cards = true }) => ({
    subject: `Pro has stopped for ${hotel}`, title: 'Your free trial is over',
    intro: `we’ve stopped the weekly checks on ${hotel}. Nothing was charged.`,
    blocks: [{ head: 'If you want it back', lines: [cards ? `Add a card on your Pro page and the checks start again, at $${PRICE_USD} a month until you cancel. Your free report card stays free.` : 'Reply to this email and we’ll write when we’re taking cards. Your free report card stays free.'] }],
  }),
  unread: ({ hotel, date, conflict }) => ({
    subject: `We can’t read ${hotel}`, title: 'Your weekly check isn’t working',
    intro: `we haven’t been able to check ${hotel} since ${longDay(date)}, so you’d get no alert if something changed.`,
    blocks: [{ head: 'What happens next', lines: [conflict ? 'We found two different hotels under this name. Reply with your hotel’s website and address, and we’ll point the checks at the right one.' : 'We’ll keep trying, and we’ve told our team. Reply to this email if anything about your Google listing has changed.'] }],
  }),
  'payment-failed': ({ hotel }) => ({
    subject: `Payment failed for ${hotel}`, title: 'Your payment didn’t go through',
    intro: `the $${PRICE_USD} for Pro at ${hotel} was declined.`,
    blocks: [{ head: 'What to do', lines: ['Update your card from your Pro page. We’ll keep checking your hotel for up to three weeks while the payment is retried.'] }],
  }),
};
export const noticeEmail = (kind, { sub, date, charged, cards, conflict, ...rest }) => compose({ ...rest, ...NOTICES[kind]({ hotel: sub.hotel, date, charged, cards, conflict, sites: parityChannels(localeOf(sub.state).code) }), hotel: sub.hotel, name: sub.name, cta: ['Open your Pro page', rest.account] });

/** A fingerprint of every template, so the admin can tell when one changed since it was approved. */
export const PRO_TEMPLATE_VERSION = `pro-${createHash('sha256')
  .update([compose, alertEmail, undercutLine, passLine, terms, noticeEmail, moneyIn, shell, button, ...Object.values(NOTICES)].map((f) => f.toString()).join('\n') + PRICE_USD + CANCEL)
  .digest('hex').slice(0, 10)}`;
