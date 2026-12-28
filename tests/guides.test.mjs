// The search guides: every link goes somewhere, search titles fit, and the copy keeps the house rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { FUNCTIONS } from '../shared/assess.mjs';
import { BASIC_CREDIT, CHECKS } from '../shared/checks.mjs';
import { localeOf } from '../shared/locale.mjs';
import { BASIC_DEDUCTION } from '../shared/safety.mjs';
import { GUIDES } from '../src/data/guides.mjs';

const page = (path) => [`${path}.astro`, `${path}/index.astro`].some((f) => existsSync(new URL(`../src/pages/${f}`, import.meta.url)));
const slugs = GUIDES.map((g) => g.slug);

test('each guide has its own address, and none hides another page', () => {
  assert.equal(new Set(slugs).size, slugs.length);
  assert.deepEqual(slugs.filter(page), []);
  const redirects = readFileSync(new URL('../public/_redirects', import.meta.url), 'utf8');
  assert.deepEqual(slugs.filter((s) => redirects.includes(`/${s} `)), []);
});

test('titles, descriptions and headings are unique, and short enough for search results', () => {
  for (const field of ['title', 'description', 'h1', 'nav']) assert.equal(new Set(GUIDES.map((g) => g[field])).size, GUIDES.length, field);
  for (const g of GUIDES) {
    assert.ok(g.title.replace(' | hotelgrader', '').length <= 60, `${g.slug} title`);
    assert.ok(g.description.length >= 110 && g.description.length <= 175, `${g.slug} description is ${g.description.length}`);
  }
});

test('links, parts and examples all exist', () => {
  for (const g of GUIDES) {
    for (const [, path] of JSON.stringify(g).matchAll(/\]\(\/([^)]*?)\/?\)/g)) assert.ok(slugs.includes(path) || page(path), `${g.slug} links to /${path}`);
    assert.ok(g.related.every((s) => slugs.includes(s) && s !== g.slug), g.slug);
    assert.ok(g.parts.every((k) => FUNCTIONS.some((f) => f.key === k)), g.slug);
    assert.ok(g.example.every((k) => CHECKS[k]), g.slug);
  }
});

test('the weights quoted in the text match the scoring', () => {
  const w = Object.fromEntries(FUNCTIONS.map((f) => [f.key, f.weight]));
  const text = JSON.stringify(GUIDES);
  assert.ok(text.includes(`rates and the booking path ${w.rates + w.booking} of its 100 points and social presence ${w.social}.`));
  assert.equal(w.ai, 1, 'the SEO guide says AI carries one point');
});

test('llms.txt quotes the current weights and deduction', () => {
  const text = readFileSync(new URL('../public/llms.txt', import.meta.url), 'utf8');
  const line = text.split('\n').find((l) => l.includes('100 points are split'));
  assert.deepEqual([...line.matchAll(/\((\d+)\)/g)].map((m) => Number(m[1])), FUNCTIONS.map((f) => f.weight));
  assert.ok(text.includes(`takes ${BASIC_DEDUCTION} points off the total, each`));
  assert.equal(BASIC_CREDIT, 0.5, 'llms.txt and the online presence guide say basics earn half');
});

test('the homepage examples are in countries the grader reads', () => {
  const home = readFileSync(new URL('../src/pages/index.astro', import.meta.url), 'utf8');
  const states = [...home.matchAll(/^  \['[^']+', '[^']+', '([^']+)'\],$/gm)].map((m) => m[1]);
  assert.equal(states.length, 10);
  // A state that names no country we read falls back to the US, so a US result has to be a real two-letter state.
  assert.deepEqual(states.filter((s) => localeOf(s).code === 'US' && !/^[A-Z]{2}$/.test(s)), []);
});

test('the copy keeps the house rules', () => {
  const text = JSON.stringify(GUIDES).replace(/"code":".*?<\/script>"/g, '');
  assert.doesNotMatch(text, /[—–!]|--/);
  assert.doesNotMatch(text, /\b(delve|leverag\w*|seamless\w*|robust|unlock\w*|harness\w*|transformative|elevate\w*|utiliz\w*|pivotal)\b/i);
  assert.doesNotMatch(text, /marketing grade/i);
});
