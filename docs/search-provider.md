# Search provider: SerpApi or SearchApi

Every search goes through `scanner/serpapi.mjs`. SerpApi answers by default. `scanner/searchapi.mjs` puts
SearchApi.io's answers into SerpApi's form, so the collectors and the grading don't change.

| Netlify variable | What it does |
|---|---|
| `SERPAPI_KEY` | SerpApi's key (in use today) |
| `SEARCHAPI_KEY` | SearchApi's key. Does nothing on its own |
| `SEARCH_PROVIDER` | `searchapi` switches over, once `SEARCHAPI_KEY` is set. Anything else, or unset, is SerpApi |
| `COST_PER_PLAIN_SEARCH` | What a SerpApi search costs in the cost figures when both are in use ($0.015). Set 0 on its free plan |
| `COST_PER_SEARCH` | Overrides the cost used in the usage report ($0.015 for SerpApi, $0.004 for SearchApi) |

Netlify only picks up a changed variable on the next deploy. The build's tests run with both SearchApi variables blank, so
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
