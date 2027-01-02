# HotelGrader Pro

A check every week, an email when a booking site undercuts the hotel's own rate or a hotel nearby passes it, and a fix list that says what has worked. Free for 90 days, then $199 a month for each hotel. The free report card stays free.

**It's closed until an admin opens it in `/admin`.** Until then only admins can start a trial, and every Pro email goes to `MONTHLY_TEST_TO`. Real cards have a second switch.

## What a subscriber sees

1. `/pro/`: pick the hotel, agree to the terms, confirm an email address with a code. No card.
2. The first check runs at once, then one a week.
3. An email only when a check finds something. A quiet week sends nothing.
4. `/pro/account/`: this week's findings, the fix list, earlier checks, and the plan (add a card, invoices, cancel, stop the emails).

## The two alerts

Both come from `netlify/lib/pro-alerts.mjs`.

- **An undercut.** Booking.com, Expedia or Priceline (Agoda outside the US and Canada) is below the hotel's own rate for the same stay, by the report's own parity rules (`shared/assess.mjs`). Each one is read a second time, past the search provider's cache, before it's sent. If the second read fails, the first stands.
- **A pass.** A hotel in the comp set was level or behind on Google rating or review count at the last check, and is ahead now. A hotel with no earlier reading never counts.

An undercut that stays is sent again each week, with how many checks in a row.

Each check prices three stays, the same three as the report: a midweek night about three weeks out, a weekend about five weeks out, and a midweek night about ten weeks out. Rates are read on the Google of the hotel's own country, in its currency, and alerts are written in it. The Pro price is in US dollars everywhere. An undercut on another date isn't seen, and `/pro/` and the terms say so. More dates mean more searches.

A check that fails is tried again the next day. After two failures in a row the subscriber and the team are emailed, and from the third it waits a week.

## The fix list

Fixes come from the report's priorities. The subscriber marks each one to do, in progress, done or not doing. The next check says whether a done fix holds, still shows, or couldn't be read.

## Trial, card and cancelling

- The trial is a record of ours, 90 days, once for each email address and hotel. Nobody without a card can be charged.
- Adding a card opens Stripe Checkout with the rest of the trial kept free. Stripe wants at least 48 hours of trial, so in the last two days it rounds up to 49 hours.
- 14 days before the trial ends, an email says what happens next. California's renewal law asks for that between 3 and 21 days before a trial longer than 31 days ends. Have a lawyer read the terms page before real cards go on.
- Adding a card in the last two weeks means the confirmation email carries that notice. Closer than 3 days to the end, it comes later than that law asks: raise it with the lawyer.
- Cancelling is online, on the Pro page. A trial without a card ends at once and can be picked up again until its last day. With a card, Pro runs to the end of the period.

## Safety

| Gate | Where | What it does |
|---|---|---|
| Sign-ups | admin | Until they first open, only admins can start, and every Pro email goes to the test address with `[TEST]`. Closing them again stops new trials and nothing else |
| Emails approved | admin | Send every email to the test address, then approve. Opening needs the approval at the current version. A later change shows a warning and doesn't stop the emails, because people are paying for them |
| Team address | `LEADS_TO` | Needed to open. Warnings about double charges, failed checks and the cap go there |
| Postal address | `MAIL_POSTAL_ADDRESS` | Needed to open. Shown in every Pro email |
| Real cards | admin | Needs a live key, the webhook secret and open sign-ups. Only ever on the live site |
| Test cards | automatic | A test key works only for admins on the live site, and for anyone on a preview |
| Spend cap | admin | $60 a month by default. Paying hotels are checked first. The team is emailed when it's reached |
| Most hotels | admin | 3 by default, sized for the free search plans. When it's full, new visitors see the waiting list and nobody can add a card for a hotel that isn't on Pro. Admins can go over it. Raise it when the plan grows |
| Searches kept for Pro | `netlify/lib/pro-room.mjs` | With Bright Data on, free report cards stop while SerpApi still has 7 searches for each weekly check left in its month, for each hotel on Pro, plus 5, and while Bright Data still has 300 credits for each hotel, plus 60. So paying hotels keep their checks. The daily run sees the plan renew when its balance goes up. The team is emailed once a month |
| Search reserve | `PRO_SEARCH_RESERVE` | 300 by default, 85 with Bright Data on, where the row above keeps searches for Pro. Pro shares the search plan with the free report cards, and stops checking when only this many are left. The team is emailed. At up to 35 searches a check, a hotel can use about 150 a month: size the plan before opening |
| No double sends | automatic | Each alert and notice is marked once sent, and Resend gets an idempotency key |
| One subscription | automatic | An older card page is closed before a new one opens. If a second one is still bought, it's ended in Stripe and the team is emailed to refund it |

To stop every check and alert, set the spend cap to $0. To stop charging, cancel or pause the subscriptions in Stripe.

## Turning it on

1. Create the Stripe account. In test mode, copy the secret key to `STRIPE_SECRET_KEY` in Netlify.
2. In Stripe, add a webhook endpoint at `https://hotelgrader.com/api/stripe-webhook` for `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted` and `invoice.payment_failed`. Copy its signing secret to `STRIPE_WEBHOOK_SECRET`.
3. Set `MAIL_POSTAL_ADDRESS`. Redeploy.
4. As an admin, sign in at `/pro/account/` first (a closed `/pro/` shows only the waiting list), then start a trial at `/pro/`, add the card `4242 4242 4242 4242`, open "card and invoices", then cancel. Check the emails.
5. In `/admin`, send the emails to the test address, read them, approve, and open sign-ups.
6. Swap in the live key and a live webhook's secret, redeploy, and press "take real cards".

The price and the customer portal's settings are made the first time they're needed. Turn on "Email customers about failed payments" and set the retry rules in Stripe's billing settings to cancel the subscription after the last retry, within three weeks. Our checks stop at three weeks either way. Decide there whether to collect tax: this code doesn't.

A restricted key works too. It needs write access to Checkout Sessions, Customer portal, Prices, Products and Subscriptions.

## How it runs

- `pro-cron.mjs`: daily at 14:00 UTC, starts `pro-run-background.mjs`.
- `pro-run-background.mjs`: reads each subscription back from Stripe, finds any card saved without the webhook reaching us, sends the notices that are due, checks the hotels a week past their last check, and sends the alerts. Out of time, it starts itself again and skips what's done.
- `/api/pro`: sign-in and everything the pages do. `/api/stripe-webhook`: news from Stripe.
- A check is a full scan, up to 32 searches, and one more for each stay with an undercut. At $0.015 a search that's up to about $0.53 a week, plus the model reads, for a hotel. Two people watching one hotel share it.
- Everything is in the `pro-v1` store. `netlify/lib/pro.mjs` lists the keys.
