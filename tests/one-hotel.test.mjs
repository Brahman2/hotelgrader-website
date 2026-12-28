import test from 'node:test';
import assert from 'node:assert/strict';
import { listingKey } from '../netlify/lib/one-hotel.mjs';

// One hotel typed several ways shares one scan, and only when it's plainly the same hotel (netlify/lib/one-hotel.mjs).

const LISTING = { token: 'ChEXAMPLE', name: 'Hotel Marlow', address: '12 Grayson St, San Antonio, TX 78215' };
const typed = (hotel, city = 'San Antonio', state = 'TX') => ({ hotel, city, state });

test('every plain way of writing the hotel’s name shares one key', () => {
  for (const name of ['Hotel Marlow', 'The Hotel Marlow', 'Marlow Hotel', 'hotel  marlow']) assert.equal(listingKey(typed(name), LISTING), 'listing_ChEXAMPLE', name);
  assert.equal(listingKey(typed('Hotel Marlow'), { ...LISTING, name: 'Hotel Marlow San Antonio' }), 'listing_ChEXAMPLE', 'Google adds the town to some names');
});

test('part of a name, a longer name or another town keeps a scan of its own', () => {
  assert.equal(listingKey(typed('Marlow Riverwalk'), LISTING), '');
  assert.equal(listingKey(typed('Hampton Inn'), { ...LISTING, name: 'Hampton Inn Savannah Historic District' }), '');
  assert.equal(listingKey(typed('Hotel Marlow', 'Austin'), LISTING), '', 'the wrong town');
  assert.equal(listingKey(typed('Hotel Marlow', 'San Antonio', 'FL'), LISTING), '', 'the wrong state');
  assert.equal(listingKey(typed('Hotel Marlow', ''), LISTING), '', 'no town');
});

test('a listing with no id or no address is never shared', () => {
  assert.equal(listingKey(typed('Hotel Marlow'), { ...LISTING, token: '' }), '');
  assert.equal(listingKey(typed('Hotel Marlow'), { ...LISTING, address: '' }), '');
  assert.equal(listingKey(typed('Hotel Marlow'), null), '');
});

test('a hotel outside the US is matched on its own kind of address', () => {
  const uk = { token: 'ChUK', name: 'The Marlow Hotel', address: '32 Kings Rd, Brighton BN1 1NR, UK' };
  assert.equal(listingKey(typed('Marlow Hotel', 'Brighton', 'UK'), uk), 'listing_ChUK');
  assert.equal(listingKey(typed('Marlow Hotel', 'Hove', 'UK'), uk), '');
});

/** The scan itself, with Netlify's store and SerpApi faked. Counts the searches it pays for. */
async function fakeSite(run) {
  const had = { fetch: globalThis.fetch, env: { ...process.env } };
  const blobs = new Map();
  let searches = [];
  Object.assign(process.env, { SERPAPI_KEY: 'test', CONTEXT: 'production', NETLIFY_BLOBS_CONTEXT: Buffer.from(JSON.stringify({ edgeURL: 'https://blobs.test', uncachedEdgeURL: 'https://blobs.test', siteID: 'site', token: 't' })).toString('base64') });
  const reply = (body, status = 200) => new Response(status === 404 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input);
    if (url.hostname === 'blobs.test') {
      const key = decodeURIComponent(url.pathname), method = (init.method ?? 'GET').toUpperCase();
      if (method === 'PUT') { blobs.set(key, String(init.body)); return new Response(null, { status: 200 }); }
      if (method === 'DELETE') { blobs.delete(key); return new Response(null, { status: 204 }); }
      if (blobs.has(key)) return new Response(blobs.get(key), { status: 200 });
      const under = [...blobs.keys()].filter((k) => k.startsWith(`${key}/`));
      return url.searchParams.has('prefix') || url.searchParams.has('directories') || key.split('/').length <= 3
        ? reply({ blobs: under.map((k) => ({ key: k.slice(key.length + 1), etag: '1' })).filter((b) => b.key.startsWith(url.searchParams.get('prefix') ?? '')) }) : reply(null, 404);
    }
    if (url.pathname === '/account.json') return reply({ total_searches_left: 900 });
    if (url.pathname === '/search') {
      const q = url.searchParams;
      searches.push(q.get('engine') + ' ' + (q.get('q') ?? q.get('property_token') ?? ''));
      if (q.get('engine') === 'google_hotels' && !String(q.get('q')).startsWith('hotels ')) {
        return reply({
          type: 'hotel', name: LISTING.name, property_token: LISTING.token, address: LISTING.address, overall_rating: 4.6, reviews: 900, gps_coordinates: { latitude: 29.44, longitude: -98.48 },
          prices: ['Booking.com', 'Expedia.com', 'Hotel Marlow'].map((source, i) => ({ source, official: i === 2, rate_per_night: { extracted_lowest: 300 + i, extracted_before_taxes_fees: 260 + i } })),
        });
      }
      return reply({
        // Enough hotels for the town's own list to count as read.
        properties: String(q.get('q')).startsWith('hotels in') ? [1, 2, 3, 4, 5].map((n) => ({ type: 'hotel', name: `Town Hotel ${n}`, property_token: `T${n}` })) : [],
        local_results: [], reviews: [{ rating: 5, date: '2 days ago', snippet: 'Quiet rooms.' }],
        organic_results: [{ position: 1, title: LISTING.name, link: 'https://marlow.example/' }], text_blocks: [{ snippet: 'Hotel Marlow is one.' }],
      });
    }
    throw new TypeError('offline');
  };
  try {
    await run({ blobs, spent: () => { const s = searches; searches = []; return s; } });
  } finally {
    globalThis.fetch = had.fetch;
    for (const k of Object.keys(process.env)) if (!(k in had.env)) delete process.env[k];
    Object.assign(process.env, had.env);
  }
}

test('a second way of typing the hotel pays for finding it once, then for nothing', async () => {
  await fakeSite(async ({ spent }) => {
    const { scanFor } = await import('../netlify/lib/scan.mjs');
    const first = await scanFor(typed('Hotel Marlow'));
    assert.equal(first.live.prices?.ok, true);
    assert.equal(first.key, 'listing_ChEXAMPLE');
    await scanFor(typed('Hotel Marlow')); // the page's second call picks up what's left
    spent();
    const again = await scanFor(typed('Marlow Hotel'));
    const kinds = spent();
    assert.equal(again.key, first.key);
    assert.equal(again.live.prices.fetchedAt, first.live.prices.fetchedAt, 'the same reading, so the same grade');
    // It has to find the listing and its prices before it can know. Everything after that is already read.
    assert.deepEqual([...new Set(kinds.map((k) => k.split(' ')[0]))], ['google_hotels']);
    await scanFor(typed('Marlow Hotel'));
    assert.deepEqual(spent(), [], 'known by both names now');
    const email = await scanFor(typed('Marlow Hotel'), { fresh: false });
    assert.equal(email.key, first.key, 'the email reads what the page read');
    assert.deepEqual(spent(), []);
  });
});

test('half a name gets its own scan, and leaves nothing behind for the hotel', async () => {
  await fakeSite(async ({ blobs }) => {
    const { scanFor } = await import('../netlify/lib/scan.mjs');
    const s = await scanFor(typed('Marlow Riverwalk'));
    assert.equal(s.key, 'marlow-riverwalk_san-antonio_tx');
    assert.ok(![...blobs.keys()].some((k) => k.includes('listing_')));
  });
});
