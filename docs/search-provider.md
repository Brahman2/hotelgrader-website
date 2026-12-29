# Search provider: SerpApi, SearchApi, or Bright Data

Every search goes through `scanner/serpapi.mjs`. SerpApi answers by default. `scanner/searchapi.mjs` puts
SearchApi.io's answers into SerpApi's form, so the collectors and the grading don't change.

| Netlify variable | What it does |
|---|---|
| `SERPAPI_KEY` | SerpApi's key (in use today) |
| `SEARCHAPI_KEY` | SearchApi's key. Does nothing on its own |
| `SEARCH_PROVIDER` | `searchapi` switches over, once `SEARCHAPI_KEY` is set. `brightdata` shares each grade between Bright Data and SerpApi, once both Bright Data variables and `SERPAPI_KEY` are set. Anything else, or unset, is SerpApi |
| `BRIGHTDATA_KEY` | Bright Data's API key. Does nothing on its own. Give it billing access, or the credits left can't be read |
| `BRIGHTDATA_ZONE` | The name of the SERP API zone made in Bright Data |
| `COST_PER_PLAIN_SEARCH` | What a SerpApi search costs in the cost figures when both are in use ($0.015). Set 0 on its free plan |
| `COST_PER_SEARCH` | Overrides the cost used in the usage report ($0.015 for SerpApi, $0.004 for SearchApi) |

Netlify only picks up a changed variable on the next deploy. The build's tests run with the switch and both providers' keys blank, so
they test the same thing whichever provider the site uses.

**Try it without touching the live site:** set `SEARCHAPI_KEY` and `SEARCH_PROVIDER` for the *Deploy previews* context
only, then grade hotels on a preview. Previews on SearchApi keep
their own cache, apart from the live site's and from other previews'.

**Switch the live site:** set both for *Production* and redeploy. **Switch back:** remove `SEARCH_PROVIDER` and redeploy.

## Searches per grade

The same as SerpApi (up to 32), plus one when the hotel has no listing id yet: SearchApi lists the hotels matching a
name but doesn't open the match, so it's opened with a second search.

**Keep `SERPAPI_KEY` set.** The plain Google searches (one for the hotel's name, up to three for its town) still go to
SerpApi, because SearchApi's results left out the hotel's own site on both hotels tried. That's up to 4 searches a
grade, so SerpApi's free plan (250 a month) covers about 60 new grades. When SerpApi can't answer, SearchApi does, and
a missing site is then "not scored" instead of a fault.

SerpApi's balance has its own row in `/admin`, and its own emails to `LEADS_TO`: one below 60 left and one when it runs
out, each once a month. Pro checks draw on the same plan.

## Found on real answers (December 2026)

- AI Mode and Tripadvisor are slower than at SerpApi. They get 20 and 12 seconds instead of 8.5 and 6.
- Instagram posts have no date. It's worked out from the post's code, which holds the time the post was made.
- A hotel's own page can come without its amenities. They're taken from the list the hotel was found in.

## Written from the documentation, to check on real hotels

- `is_unclaimed_listing`: in SearchApi's specification, not in its examples. Check it on a listing known to be unclaimed.
- Google ads for a website address over 30 characters: SearchApi's specification doesn't take one, so they'd go unread. Ads aren't graded.
- How many photos and booking sites come back for a hotel.
- Free cancellation: SearchApi's examples only show it when it's true. A seller without it reads as "not stated".
- The text of SearchApi's errors, which decides whether we stop, retry or read "no results".
- SearchApi allows a fifth of the plan's searches in an hour. If that holds for the 100 free ones, it's 20 an hour,
  less than one full grade.

## Bright Data beside SerpApi: both on their free plans

Bright Data gives 5,000 free credits a month, SerpApi 250 searches. Neither covers 100 grades alone.

| Reading | Who answers | Cost |
|---|---|---|
| The hotel's listing and first stay, hotels nearby, the town's hotel list | SerpApi | about 3 to 4 searches, up to 8 |
| The other two stays, the comp set's own rates | Bright Data | up to 7 credits |
| The hotel's name and its town on Google | Bright Data | up to 4, and one SerpApi search when the hotel's own site isn't shown |
| Google profile, AI answer | Bright Data | 2 |
| Instagram and Facebook, the comp set's Instagram | Bright Data | up to 7 |
| Google reviews | Bright Data | about 20: each review is a credit |
| Ads, the Tripadvisor address check, a second page of reviews | Nobody | 0 |

That's about 40 credits a grade. SerpApi's searches are the limit. With the pages Bright Data couldn't read, the two test
grades took about 5 and 7 of them, so 250 is about 30 to 45 new hotels a month with one hotel on Pro, and 1,000 is over 100.
When it's down to its last 8, no new hotel is started, and `LEADS_TO` gets an email.

When Bright Data can't read a page, SerpApi is asked, so watch SerpApi's balance on the first grades. Not for Instagram,
Facebook or the AI answer. Those and the reviews run as jobs: one call starts a job and waits 8 seconds, and the page's next
call reads it, so it's paid for once. When Bright Data refuses everything (key, zone or credits), SerpApi isn't asked
instead, since its month would be gone in a day, and `LEADS_TO` gets an email.

Hotels with under 250 reviews have them read by SerpApi, one more search. A second look at a rate for Pro is SerpApi's.

Leaving out ads, Tripadvisor and the second page moved no score on 8 saved scans of 6 hotels (3 of them had a Tripadvisor reading).

### Found on real answers (December 2026)

- **Rates match SerpApi's** to the dollar, seller by seller, on all three stays of the hotel compared. `price` is a
  night's and `cost` the stay's. Amounts are `{ value, currency }`, not the plain numbers in the documentation.
- SerpApi's listing id opens the same hotel. The page has the hotel's booking links but not its website, so the website
  comes from SerpApi's listing, and a rival's from the hotel list.
- A hotel page takes 4 to 12 seconds, a search 2 to 6, Maps about 20. They get 20, 20 and 24.
- **Google sometimes serves it a poorer page**, without the hotel's own site: 3 of 7 searches for a hotel's name. Then
  SerpApi is asked, so the brand search can cost one of its searches. The town searches aren't asked again: a hotel's
  site there is credited and never missed.
- A page it couldn't open answers 200 with nothing in it. The real status is in the `x-brd-status-code` header.
- Google blocks some searches. That's free, and the search is sent once more after 16 seconds, then SerpApi is asked.
- Maps says `claimed: true`. A profile without that is checked with SerpApi, since an unclaimed one is a fault.
- Reviews by `place_id:` work, at one credit each, newest first, and the limit of 20 holds. They can take over a minute,
  so the page asks up to 9 times while Bright Data says it's still working. Facebook too.
- Two hotels graded with every reading in: 89 against SerpApi's 92, and 87 against 88. Most of the gap is one
  check: neither hotel's site showed in the town searches this time. For one hotel SerpApi's page that day agreed. For the
  other, Bright Data's page may have been a poorer one.

### Still to see

- How it marks a profile nobody claimed, and how it says the credits are used up.
