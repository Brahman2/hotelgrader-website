# Testing: what is run, and how to run it again

This page says what was tested for method 2.8 and how. It keeps totals only: no hotel is named here.

## On every build

`npm run build` runs `node --test tests/` first, so a failing test stops the deploy.

- **Scoring and wording** (`claims`, `scoring`, `parity`, `compset`, `stay`): what each check may say, when a letter may be shown, and how rates are compared.
- **Which hotel** (`identity`, `match`): names, places, and a website that turns out to be about something else.
- **The website reader** (`site`): pages built by script, broken markup, other languages, booking buttons and photo galleries.
- **Data and email** (`data`, `limits`, `email`, `share`): what is stored, what is never stored, limits on codes and forms, and what a shared link may open.
- **Notes and sample** (`fixkit`, `sample`): the notes to hand over, and the made-up hotel on `/sample`.

## Before method 2.8

| What | How much |
|---|---|
| Tests for scoring, wording, data and email | 234 |
| Tests for the website reader, in a browser | 41 |
| End-to-end runs with every outside service faked | 33 |
| Hotel websites read for the website checks | 197 of the 231 tried |
| Page layouts checked at phone and desktop widths | 42 light, 18 dark |
| Analytics events seen firing | 27 of 28 (see [analytics.md](analytics.md)) |

## Is what we say about a website true?

The reader was tuned on one set of hotels. Then it read hotels it had never seen, and every fault it reported was checked against the saved page by AI reviewers. They were given the page and the claim, and not the code.

1. **First unseen set:** 80% of the claims that could be judged held up. The misreadings were fixed.
2. **Second unseen set:** 97% held up (74 of 76). Six more couldn't be judged from the saved page. The two wrong ones have since been fixed.

Only a set that hasn't been used for fixing gives an honest number, so the next round needs new hotels.

When a page gives any sign that something is there but we can't see it, the report says we couldn't tell, and doesn't score it.

## Adding a hotel that was read wrongly

Write the smallest made-up page that shows the problem, put it in `tests/site.test.mjs` under a made-up name, and fix the reader until it passes. Don't copy the hotel's own page, or name it.
