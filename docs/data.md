# Data: what is stored, for how long, and how to delete it

The site keeps its data in Netlify Blobs. Every store is opened through `blobStore()` (`netlify/lib/blobs.mjs`), so deploy previews and branch deploys get stores of their own: the same names with the deploy context in front. Days are UTC.

None of this reaches a grade. Scoring reads only what was observed about the hotel, and `tests/data.test.mjs` checks that no import leads from it to contacts, leads or feedback.

## What is stored

| Store | Key | What's in it | Kept for |
|---|---|---|---|
| `assessments-v1` | `<hotel>/<YYYY-MM-DD>_<method version>` | One finished scan: identity, score, letter, coverage, every check, comp set, parity rows, priorities, and the readings behind them | 24 months |
| `feedback-v1` | `<YYYY-MM-DD>/<HHMMSSmmm>-<random>` | One correction, or one request for a security audit: hotel, finding, verdict, note, time, method version. The visitor's email only if they typed it on that form | 24 months |
| `meter-v1` | `<YYYY-MM-DD>/<random>.<counter>-<n>` or `<YYYY-MM-DD>/<hotel>.<step>-1` | Counts of scans, searches, model reads and emails. The counts are in the key. No personal data | 13 months |
| `limits-v1` | `<YYYY-MM-DD>/<limit>/<hash>/<ms>-<random>`, and `<YYYY-MM-DD>/new-hotels/<ms>-<random>_<scan key>` | One key for each use of something we limit: codes and tries, report emails, corrections, hotel lookups, new hotels. Who it was is a keyed hash, never the address or the email | Two to three days |
| `contacts` | A hash of the email address | Name, email, country, up to 5 hotels, consent, unsubscribed | Until deleted |
| `monthly` | `settings`, `rescan-<YYYY-MM>`, `send-<YYYY-MM>` | The monthly program's settings, each re-scan's cost, and who each issue went to | Until deleted |
| `monthly-snapshots` | `<scan key>/<YYYY-MM>` or `<scan key>/unlock-<YYYY-MM-DD>` | A hotel's grade, its fixes and a few figures, for "what's changed" in the monthly email | Until deleted |
| `pro-v1` | `sub/`, `billing/`, `stop/`, `ended/`, `fixes/`, `note/`, `checkout/` then `<person>/<hotel>` | HotelGrader Pro subscribers: name, email, hotel, trial dates, what Stripe says about the subscription, their fix list and the notices sent (see `pro.md`). `<person>` is a hash of the email address | Until deleted |
| `pro-v1` | `check/<scan key>/<YYYY-MM-DD>`, `sent/<person>/<hotel>/<YYYY-MM-DD>` | One weekly check of a hotel, and what it led us to send | 24 months |
| `outreach` | `index`, `batch/<id>` | Uploaded batches and their results (see `outreach.md`) | Until deleted |

`<scan key>` is `<hotel>_<city>_<state>` in lower case with hyphens. `<hotel>` is Google's listing id when the scan found one, so a hotel is one hotel however its name was typed. When it found none, it's the scan key.

The day's and week's readings below are kept under the listing id too, once the scan has matched the typed name and town to a listing (`netlify/lib/one-hotel.mjs`). `hotel-keys-v1` remembers which typed key goes with which listing, so "Hotel Emma" and "The Hotel Emma" share one scan and one grade. A name or town that isn't plainly the listing's keeps readings of its own.

Caches hold the latest reading of each hotel, town or search, and the next reading replaces it. Their names end in a version number that changes when the reader does.

- Used for a day: `price-scans`, `rival-rates`, `brand-searches`, `ai-answers`, `review-reads`, `site-scans`, `speed-scans`.
- Used for a week: `ad-reads`, `gbp-reads`, `market-searches`, `social-reads`, `review-themes`, `site-looks`, `suggest`, `tripadvisor-reads`, `peer-social` (kept by hotel, so hotels in one town share it).

Two small working stores: `alerts` (which budget emails went out) and `admin-attempts` (tries on each sign-in code).

## The assessment history

A finished scan leaves one record per hotel, day and method version (`netlify/lib/assessments.mjs`), unless its readings point to two different hotels. It's written after the visitor has their answer. Page speed, review themes and the photo read arrive later and are added to it. The day is when the prices were read. A second scan the same day replaces the first only if it observed at least as many checks.

It holds nothing about visitors. Guests' own words are left out, because grading doesn't need them and their reviews aren't ours to archive: a review keeps its rating, its age and whether the hotel replied, and a theme keeps its name and count. Monthly snapshots leave them out too. Email addresses on a hotel's site are counted, not kept.

```js
const records = await history(hotelKey(token, { hotel, city, state })); // newest first; latest() gives one
const again = regrade(records[0]); // under the current method, with no new searches
```

## The usage meter

Blobs can't add to a number, so each function call writes one small key with what it spent, and `usage(days)` (`netlify/lib/meter.mjs`) adds up a day's keys. Scans count each hotel once a day. `COST_PER_SEARCH`, `COST_PER_PHOTO_READ` and `COST_PER_THEMES_READ` set the unit costs.

## Who can read it

- The site's own functions, and people with access to the Netlify project.
- `/admin`, signed in with an emailed code: usage, feedback and contact counts.
- No public endpoint returns the history, the feedback, the counts or a contact.

## Retention

A daily cron (`search-budget-cron.mjs`, `netlify/lib/retention.mjs`) deletes what is past the limits above, by the date in the key, oldest first and at most 500 keys a store each run (3,000 for `limits-v1`). Nothing newer is touched, and a key with no readable date is left alone.

## Deleting a person

1. In `/admin`, go to Contacts, then Delete a contact. Type the address twice. It can't be undone.
2. This removes their contact record with its hotels and consent, any feedback that carries the address, their line in the monthly send records, and any ended Pro subscription. It refuses while a Pro subscription has a card on it: cancel that in Stripe first. The admin shows what was deleted.
3. Clear by hand the places the admin then lists: the leads sheet, the `report-card` form in Netlify, the team's inbox, their customer record in Stripe, and any outreach batch uploaded with that address.

Readings about hotels stay. They aren't about the person.

## Deleting a hotel's history

With the Netlify CLI, list the hotel's keys and delete each one:

```
netlify blobs:list assessments-v1 --prefix "<hotel>/"
netlify blobs:delete assessments-v1 "<key>"
```
