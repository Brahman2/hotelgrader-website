# Grade-first outreach: batch scan

Plan: the "Grade-first hotel outreach plan" doc. This file covers the code.

## Hard rule

Nothing here sends email. A batch scans hotels and writes a CSV. Patrick reviews every row, then the CSV goes into the sending tool by hand.

Batches run on the live site only. On a deploy preview the admin refuses them.

## How it works

1. **Upload** (`/admin`, "Outreach batches"): a prospect CSV, a batch name and a dollar cap. Grok's sheet exported as CSV works as is. Columns are matched by header (`netlify/lib/outreach.mjs`, `COLUMNS`): hotel name and city are required. State, country, contact, title, email, email status and the trigger fact are used when present. A cell with several guessed emails gives the first one only.
2. **Scan** (`outreach-batch-background`): each row gets the page's own scan (`scanFor`, `monthly: true` so the daily new-hotel cap doesn't apply), then page speed, review themes and the photo read, so the grade matches the report the GM opens. Hotels in the US, UK, Canada, Australia, New Zealand and Ireland are read, each on its own country's Google and in its own currency (`shared/locale.mjs`). Give the country in the `Country` column; with none, it's worked out from the state or province, else taken as the US. Any other country is marked `skipped-country`. The batch stops at its dollar cap (worst case 32 searches a hotel) and marks the rest `skipped-cap`. It saves after every hotel and restarts itself before the 15-minute background limit.
3. **Output** ("download CSV"): one row per hotel with grade, score, coverage, Google rating rank in the comp set, one strength, the fix for email 1, the fix for email 2, the trigger fact, and three signed report links (gate-free) tagged `utm_source=outreach&utm_campaign=<batch>&utm_content=t1|t2|t3`.

## Which fix goes in which email

- **Email 1:** Confirmed or Likely only, never "Needs checking". Low effort first, and among those the ones a GM can check in a minute (`QUICK`: stale booking links, name in the title, own rate on Google, photo gaps, Google profile basics…). Never rate parity.
- **Email 2:** rate parity when the grader is sure of it, else the next safe fix.
- A row with no safe fix is `no-safe-fix`: don't email it.
- A row whose grade is partial (a big part of the hotel went unread) is `partial-grade`: don't email it. Scan it again another day.

The rank is the hotel's Google rating rank in its comp set (`rating_rank` of `total_in_set`), not a grade rank, since the other hotels in the set aren't graded. Copy should say "your Google rating ranks 3rd of 6", not "you came in 3rd".

## Before sending

Readings cache for a day. Press "re-scan all before sending" the day before a send, so the email's numbers match what the GM sees.

## On the report page

A signed link with `utm_source=outreach` shows a banner: graded date, public data only, how we grade, the correction box, and "get this every month", which opens the email-code gate with the monthly box already ticked (they asked for it). Events: `outreach_report_view` (with `touch`), `outreach_monthly_click`, `generate_lead` with `source: outreach`.
