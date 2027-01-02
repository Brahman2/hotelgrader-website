// The batches' scan must wait for Bright Data's slow readings the way the page does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wholeScan } from '../netlify/lib/full-scan.mjs';

const pause = async () => {};
const reader = (answers) => { let n = 0; const read = async () => { const a = answers[Math.min(n, answers.length - 1)]; n += 1; if (a instanceof Error) throw a; return a; }; return { read, calls: () => n }; };
const busy = { pending: true, working: true }, more = { pending: true }, whole = { pending: false, done: true };

test('calls that only wait for Bright Data don’t use up the asks', async () => {
  const r = reader([more, ...Array(7).fill(busy), more, whole]);
  assert.equal(await wholeScan({}, { read: r.read, pause }), whole);
  assert.equal(r.calls(), 10);
});

test('calls that can cost searches stop at six, and time ends the rest', async () => {
  const r = reader([more]);
  assert.equal(await wholeScan({}, { read: r.read, pause }), more);
  assert.equal(r.calls(), 6);
  const stuck = reader([busy]);
  await wholeScan({}, { read: stuck.read, pause });
  assert.equal(stuck.calls(), 10);
  const slow = reader([busy]);
  assert.equal(await wholeScan({}, { read: slow.read, pause: () => new Promise((ok) => { setTimeout(ok, 15); }), longest: 60 }), busy);
  assert.ok(slow.calls() > 1 && slow.calls() < 7);
});

test('a call that fails keeps the last reading', async () => {
  const r = reader([more, new Error('down')]);
  assert.equal(await wholeScan({}, { read: r.read, pause }), more);
  assert.equal(r.calls(), 6);
});
