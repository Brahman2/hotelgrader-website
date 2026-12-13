# Pre-launch sprint: review of the audit and the plan

Source: the external audit Patrick shared on 12 Dec 2026 (12 priorities, 9 deliverables).
Branch: `launch-readiness`, cut from main at `5e7bf8c`. Recovery tag: `pre-launch-sprint` (pushed).
Nothing reaches production without Patrick's "merge". Each phase is its own PR with a deploy preview.

## 1. What the audit got right, checked against the code

| Audit finding | Confirmed? | Root cause in the code |
|---|---|---|
| Hotel Emma with and without a city gives different comp sets and grades | Yes | `scanner/prices.mjs` `areaQuotes` searches `hotels near <typed name, city, state>`. With no city, Google anchors "Hotel Emma" anywhere, so the nearby list is wrong. The cache key `scanKey` is the typed text, so the two inputs are two separate hotels to us. The autocomplete returns a Google `place_id`, and `HeroForm` throws it away. |
| Emma $645 direct vs $721 Booking/Priceline shown as "in parity" | Yes | `parityRow` labels it `over`, and only `under` counts as broken. So a 12% gap in the hotel's favour reads as parity. `status: null` (no direct rate) is dropped, not shown as "can't compare". |
| Provisional 100 A+ during the scan | Yes | The grade renders from the first partial assessment (`prelim`), before most evidence is in. |
| Tester bypass | Yes, and it's public | `?test=on` unlocks the gate for anyone, with no secret. |
| Trundle "get listed on Google Hotels" | Likely | The "official link" check reads only the two priced nights. Missing on both is treated as "no official link at all". |
| Reports too long, no 30-second summary | Partly | Priorities exist at the top, but there's no responsibility, confidence or how-to-verify per recommendation. |

What already exists, so it's extended rather than rebuilt: copy link and signed shared link, print, LinkedIn share, monthly re-scan with consent by region and a test-mode safety gate, flagged-hotel handling for brand-run sites (`shared/brands.mjs`), check statuses pass/partial/fail/unknown/na, GA4 events (start, complete, preview, error, lead, share, print), and the admin.

## 2. Plan, in order

The order runs by risk: wrong-hotel and wrong-pricing errors are the ones that would cost credibility with a GM.

### Phase A: Property identity (P1). Largest and first.
- Carry the autocomplete's `place_id` in the report URL (`/grade?pid=…&hotel=…&city=…&state=…`).
- New `scanner/identity.mjs`: resolve to a canonical record `{ token (Google Hotels property_token), placeId, name, address, city, state, country, lat, lng, website, aliases[] }`.
  - With a place_id: read the place (address, coordinates, website), then the Google Hotels listing. Accept a listing only if it is within 300 m and the name matches, or within 75 m when the name differs (a rename or rebrand, recorded as an alias).
  - Without a place_id (typed URL, no city): run autocomplete server-side. One candidate, or one clearly dominant: resolve. Several in different places: show a "Which Hotel Emma?" chooser and **do not scan**.
  - Uncertain (no listing within range, or conflicting website or coordinates): no grade. Show "We couldn't confirm this hotel" and offer the chooser.
- Cache every reading by `token`, not by the typed text. A small alias store maps the typed key to the token, so every way of writing the same hotel shares one scan and one grade.
- The nearby search is anchored on the resolved **address**, not the typed name.
- The brand-search check strips the city from the name before judging "ranks for its own name".
- A "Not this hotel? Change" link under the hotel name reopens the search, prefilled.
- Tests: fixtures for Emma with and without a city, a sister-property pair (Halekulani vs Halepuna), and a renamed hotel.

### Phase B: Rate parity and pricing (P3). Confirmed error, fixed early.
- Seven states per channel and night: `direct-cheaper`, `ota-cheaper`, `in-parity` (±1% or ±$2), `not-comparable` (room or terms differ), `direct-unavailable`, `ota-unavailable`, `insufficient`.
- Only `ota-cheaper` breaks parity in the score. `direct-cheaper` is reported as favourable, never as "in parity". Unavailable never counts as equal or as passing.
- Compare on the same basis. Use after-tax totals when both sides give one, otherwise before-tax on both, otherwise `not-comparable`. Flag member, mobile, package and breakfast rates from the rate and room names, and don't call them breaks.
- Same room only. If rooms can't be matched, show the gap and withhold the verdict.
- Dates: three stays instead of two, each read from Google Hotels: about 3 weeks out on a Tuesday (1 night), about 5 weeks out Friday to Sunday (2 nights), about 10 weeks out on a Wednesday (1 night). That's +1 search per hotel.
- Leakage wording: "sold below your public rate by X; this may be an opaque, package or wholesale rate and isn't necessarily unauthorized."
- Regression tests: `node --test` runs in the Netlify build, so a failing pricing test fails the deploy. The Emma, Halekulani and unavailable cases are fixtures.

### Phase C: Comp set (P2)
- Hard exclusions before ranking:
  - star class more than 1 away
  - lowest rate outside 0.5× to 2× of this hotel's
  - a different property type (vacation rental, condo or apartment vs hotel)
  - farther than a radius set by density: 3 km in a city, 15 km in a resort area, 40 km rural
- Signals read from name, amenities and type: resort, beachfront or oceanfront, all-suite or kitchen, extended stay, branded vs independent.
- Ranking: price 35%, distance 25%, type and positioning match 25%, amenities 15%.
- Target 5 to 8 competitors, accept 3. Fewer than 3 means "no reliable comparison" and no rank is shown.
- Each competitor shows why it was picked ("5-star, 0.4 km, similar rate, also beachfront"). The set gets a High, Medium or Low confidence label.
- The same set feeds every section. Three separate labelled ranks: guest reviews, price position, overall digital score (once peers are scanned).
- Corrections: a verified user can remove a competitor or suggest one. Saved per property and applied on the next scan.

### Phase D: Scoring integrity and grade reveal (P5)
- No grade until the assessment settles. Keep the live scan screen, photos, map and the discoveries as they arrive.
- Check statuses: pass, partial, fail, na, `unverified` (we couldn't read it), `insufficient`. The last two never earn or lose points.
- Coverage floor: if any of the four highest-weight parts is under 50% observed, or total coverage is under 60%, show the grade as "Incomplete assessment" with what's missing.
- A check registry (`shared/checks.mjs`): for each check, what it measures, why it matters, who controls it (property, management company, brand, vendor), source, reliability, and whether it's scored. The methodology page and the report both read from it, so they can't disagree.
- Weights review against commercial impact, with a short rationale in methodology.

### Phase E: Availability and Google Hotels (P4)
Separate states:
- no official link on any priced date
- missing on some dates only
- sold out
- minimum stay
- engine couldn't be checked
- insufficient evidence

"Get listed on Google Hotels" only when the official link is missing on all three dates and the hotel's own engine shows availability, or can't be checked. Even then the advice is "investigate connectivity with your booking engine vendor", never "you are losing revenue". The report shows the dates and the evidence.

Booking engine date checks: read the engine's public availability where the engine exposes it without guest data. That covers SynXis, Cloudbeds, Mews and WebRezPro deep links, first page only. Other engines are marked "couldn't check".

### Phase F: Hotel types and responsibility (P6)
- Detect the operating structure: independent, branded or franchised, soft brand or collection, resort, condotel, extended stay. Sources are `brands.mjs`, the name, the domain and amenities. It's kept separate from hotel characteristics.
- Each check carries an owner from the registry. Brand-controlled checks on branded hotels stay visible but are not scored against the property, and the advice is "raise with your brand rep".
- Two headline numbers: **Guest-facing digital performance** (what a guest experiences) and **Property execution** (what this property controls). The letter grade is the second one.

### Phase G: Report top and recommendation cards (P7)
- The top, readable in 30 seconds:
  - hotel identity and photo, with a change link
  - grade and coverage
  - comp-set position
  - three most important findings, each with its next action
- Each recommendation card:
  - what we found and the evidence
  - why it matters
  - action
  - owner
  - effort (S/M/L)
  - commercial importance
  - confidence
  - how to verify the fix
- Long explanations go behind disclosure. Remove nested scroll areas. Responsive tables become stacked rows on mobile.
- Keep the brand, type and colours. No redesign.

### Phase H: Sharing, gate, email (P8, P9)
- Add:
  - share one finding (anchor link)
  - "draft email to …", which opens the user's own mail client with the text filled in and never sends
  - request a recheck
  - grade another hotel
  - invite a colleague (mailto)
- Downloadable report: a print stylesheet that gives a clean "Save as PDF" ownership summary. No server PDF.
- Gate test: show the grade and one priority finding before the email. Run it as a 50/50 split by visitor and measure unlocks.
- Monthly email opt-in becomes an explicit unticked choice everywhere.
- Email tests go to the test inbox only (`MONTHLY_TEST_TO`). Covered: Gmail web and app, Outlook web, resend, wrong code, expired code, unsubscribe.

### Phase I: Data foundation (P10)
- Append-only `assessments` store: one record per completed scan, keyed `token/timestamp`. It holds identity, method version, every check with source and confidence, pricing observations, the comp set and recommendations.
- `feedback` store, one record per finding: accurate, incorrect, intentional, brand-controlled, investigating, resolved. It feeds the recheck.
- Deletion: an admin action that deletes a contact and their feedback. Retention: assessments 24 months.
- Payment never touches scoring. There is no code path from contacts to `assess`.

### Phase J: Analytics (P11)
- Add events:
  - search start
  - identity resolved or ambiguous
  - grade reveal
  - evidence open
  - recommendation interaction
  - correction
  - finding share
  - recheck
  - invite
  - another hotel
- Return visits and source come from GA4 defaults, with UTM.
- Server-side counts in Blobs (scans started, completed, failed, searches spent) give cost per completed grade in the admin.
- Tester bypass: `?test=on` keeps working on deploy previews and branch deploys only. On production it needs a signed tester link from the admin (HMAC with `VERIFY_SECRET`, 30 days). Tester sessions are still excluded from GA.

### Phase K: QA (P12) and deliverables
- 30+ hotels, including the 4 named plus Hilton, Marriott, Hampton, HIE, boutique, luxury, budget, seasonal, condo, soft brand, similar names and thin data. Two or three input variants for each.
- For each hotel, check the top 3 findings against Google Hotels, the hotel's site and the OTA pages in the browser.
- Desktop and mobile.
- Deliverables, in `docs/launch/`:
  - QA register (CSV + md)
  - before/after examples
  - remaining issues by severity
  - revised methodology
  - analytics verification
  - cost per assessment
  - GO/NO-GO

## 3. Cost and limits to know up front
- **Searches per new hotel:** about 24 now, about 25 after Phase B, about 26 with identity checks. At SerpAPI's ~$0.015 a search that's about $0.38. The photo read with Sonnet is about $0.08 and review themes with Haiku about $0.01. **About $0.50 per completed assessment.**
- **QA:** 30 hotels × ~2.5 variants. Shared caches mean the variants mostly cost nothing once identity is canonical. Budget about 1,000 searches.
- **What I can't fully do:**
  - Outlook desktop rendering (Outlook web only).
  - Booking engines that need a session or a captcha.
  - Hotel-confidential inputs (contracted OTA terms), so pricing stays "observed public prices", never "contract breach".

## 4. Not doing (scope guard)
No paid dashboard, no portfolio product, no server PDF service, no outreach, and no change to the homepage design or brand.

## 5. Revisions after Fable's review (adopted)

Each claim below was checked against the code before it was adopted.

1. **Coverage floor.**
   - Checks never built go to `max: 0` ("not assessed yet") before any floor applies: `booking.journey`, `profiles.accuracy` and `rates.terms` are always null today.
   - The floor is then tuned on QA data, starting from today's `MIN_COVERAGE = 0.35`.
2. **Identity.**
   - No Google Places key here. Resolve through the `google_maps` read we already pay for (`scanner/profile.mjs`), called with the place_id, at zero extra searches.
   - The **place_id is the primary key** and the hotel token is an attribute. The token is re-checked by name on every read.
   - A different name at the same spot needs a **website-domain or phone match**, never distance alone. `sameHotel()` stays as a veto.
   - With no place_id and no city, show the chooser. Never guess from the server's location.
   - Legacy `hotel/city/state` links and share links keep working through dual-read. They never land on the chooser.
3. **Parity basis.**
   - Compare `before_taxes_fees` on both sides when both are present.
   - If one side has no tax breakdown and the gap is 8–20% (the size of a tax gap), mark it `not-comparable`.
   - A gap over 25% with no room match: `not-comparable`.
   - Member, package and mobile states are dropped. Google doesn't expose rate plans, so one "terms unknown" caveat covers them.
   - Use `total_rate` for the 2-night stay.
4. **Comp set.**
   - A relaxation ladder (class ±0.5 then ±1, price band then unknown-passes, nearest-N), not hard cut-offs. Confidence comes from the rung reached.
   - Corrections are collected through the existing `correction.mjs` and reviewed by hand in beta. They are not auto-applied.
   - Overall-digital rank of peers is cut, because it costs a scan per peer.
5. **One grade**, plus "N checks are run by your brand and not graded". No second headline number.
6. **Tester bypass:** a build-time secret value for `?test=` on production, kept open on previews. No admin HMAC flow.
7. **Grade reveal:** reveal when `pending` is false. Speed, themes and the photo read get a 75-second cap, then show as "still reading".
8. **Order:**
   - First, a small PR with the three confirmed embarrassments: the provisional grade, the parity label and the Trundle wording.
   - Then identity → parity → comp ladder → check registry → availability states. A 10-hotel QA runs after identity and parity.
   - Server-side cost counters move forward.
9. **Deferred past beta:**
   - booking-engine date scraping
   - a second headline score
   - the comp corrections UI and peer digital rank
   - the 50/50 gate test (too little traffic to read)
   - share-a-finding and invite
   - feedback states beyond a "this is wrong" button
10. **Guards:**
    - Deploy previews get their own Blobs namespace (store names prefixed by `CONTEXT`), their own daily cap, and no outbound email except to `MONTHLY_TEST_TO`. Outreach functions are blocked off production.
    - `METHOD_VERSION` is bumped, and monthly deltas are suppressed across versions (already in place).
    - Tests are pure fixtures, committed with the build change.
