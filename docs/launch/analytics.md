# Analytics: every event, when it fires, and how it was checked

The site uses one Google Analytics 4 property. Events go through `track()` in `src/lib/track.ts`.

## What counts, and what doesn't

- **Only the live site counts.** The tag loads on hotelgrader.com and its subdomains. It doesn't load on a deploy preview, on a local build, on `/admin` or `/pro/account`, or in a tester's browser (`?test=on`).
- **Never sent:** a visitor's name, their email address, or what they typed in the search box.
- **Sent:** the hotel being graded, and what happened.
- **A shared link's key is removed** from the page address and the referrer before Google sees either one.
- **The sample report fires some of the same events as a real one,** such as `evidence_open` and `kit_copy`. Leave out pages under `/sample/` when you count real use.

## From search to report

| Event | When | Details |
|---|---|---|
| `search_start` | First typing in the search box, once a visit | none |
| `identity_choice_shown` | "Which hotel?" is on screen | `hotel`, `reason`: `need-location`, `change` or `conflict` |
| `identity_choice_made` | A hotel is picked there | `hotel`, `reason` |
| `identity_unconfirmed` | The scan couldn't tell which hotel was meant, so it stopped. Once a scan | hotel details, `status`, `reason` |
| `grade_start` | A scan begins | hotel details |
| `grade_preview` | Enough has been read to grade. The letter isn't shown yet | hotel details, `seconds` |
| `grade_complete` | The scan is in | hotel details, `score`, `coverage`, `site_read`, `own_only`, `seconds` |
| `code_requested` | A code has been emailed to the visitor | `hotel` |
| `generate_lead` | A visitor confirms an email address, or leaves one | hotel details, `method`: `email_code`, `unverified` or `scan_limit`; `source: outreach` when it came from an outreach report |
| `grade_reveal` | The report is on screen | hotel details, `from`: `gate` or `link` |
| `scan_limit` | The day's or month's limit was reached | hotel details, `period` |
| `grade_error` | No report could be made | hotel details, `reason`: `no-listing` or `no-answer` |

"Hotel details" means `hotel`, `hotel_city` and `hotel_state`.

## Using the report

| Event | When | Details |
|---|---|---|
| `recommendation_open` | A fix is opened | `id` |
| `evidence_open` | A check is opened to see its evidence | `part` it belongs to |
| `kit_copy` | A note, or the code in it, is copied | `id`, with `-code` on the end for code |
| `kit_email` | A note is opened in the visitor's own mail app | `id` |
| `copy_example` | The example markup is copied. Only offered when the report has markup and no website note to carry it | `hotel` |
| `feedback_sent` | "This is wrong" is sent about a finding | `finding`, `verdict`: `wrong`, `intentional` or `fixed` |
| `correction_sent` | The correction form is sent | `hotel` |
| `audit_open` | "Request a full security audit" is pressed | `hotel` |
| `audit_request` | That form is sent | `hotel` |
| `recheck` | A new reading is asked for | hotel details |
| `print_report` | Print or save as PDF | `hotel` |

## Sharing, and coming back

| Event | When | Details |
|---|---|---|
| `share` | A link is copied, or LinkedIn is opened | `method`, `content_type`, `item_id` |
| `shared_report_view` | A shared link opens | `hotel`, `touch` |
| `outreach_report_view` | An outreach link opens | `hotel`, `touch` |
| `outreach_monthly_click` | "Get this every month" is pressed there | `hotel` |
| `for_view` | A link to one person's list opens | `id` of that person's role |
| `sample_view` | The sample report opens | none |
| `pro_click` | "Watch this hotel" is pressed under a report. Only shown while Pro is open | hotel details |
| `pro_trial_start` | A free trial of Pro starts | hotel details |
| `grade_another` | "Grade another hotel" is pressed | `from`: `report`, `shared` or `for_view` |

## Questions these answer

- **Do people finish?** `search_start` → `grade_start` → `grade_complete` → `generate_lead` → `grade_reveal`.
- **Is the report used?** `recommendation_open`, `kit_copy` and `kit_email`, against `grade_reveal`.
- **Are we wrong?** `feedback_sent` and `correction_sent`, by `finding`.
- **Do we ever grade the wrong hotel?** `identity_unconfirmed`, and `identity_choice_shown` with `reason: change`.
- **Is it quick enough?** `seconds` on `grade_complete`.

`generate_lead` is one of Google's own event names. Mark it and `grade_reveal` as key events in Google Analytics. Nothing in the code can do that.

## How this was checked

On December 21, 2026, each page was walked through on a local copy, with a stand-in for Google's tag that recorded every call.

- **27 of the 28 events were seen,** with the details listed here. None carried a name or an email address.
- **Not seen:** `copy_example`, because no report we had met its condition.
- **Fixed on the way:** `identity_unconfirmed` was counted at every stage of a scan. It's now counted once. Previews and `/admin` used to load the tag, and no longer do.
- **On the preview:** the tag doesn't load, and no request goes to Google.
- **Still to do, on the live site after a release:** open Realtime in Google Analytics, grade one hotel in a browser that isn't a tester's, and watch the events arrive.
