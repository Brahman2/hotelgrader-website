import test from 'node:test';
import assert from 'node:assert/strict';
import { allow, networkOf, takeSlot } from '../netlify/lib/limits.mjs';
import { prune, RULES } from '../netlify/lib/retention.mjs';

// A Blobs store in memory. `slow` lets other calls in between every step, as many visitors at once would.
const memory = ({ slow = false, down = false } = {}) => {
  const map = new Map();
  const step = async () => { if (down) throw new Error('down'); if (slow) await new Promise((r) => setTimeout(r, 1)); };
  return {
    map,
    async set(k, v) { await step(); map.set(k, v); },
    async delete(k) { await step(); map.delete(k); },
    async list({ prefix = '', directories = false } = {}) {
      await step();
      const keys = [...map.keys()].filter((k) => k.startsWith(prefix)).sort();
      const inner = (k) => k.slice(prefix.length).includes('/');
      return { blobs: keys.map((key) => ({ key })), directories: directories ? [...new Set(keys.filter(inner).map((k) => prefix + k.slice(prefix.length).split('/')[0]))] : [] };
    },
  };
};
const at = (s) => new Date(`2026-12-22T${s}Z`);

test('a limit holds for the window, then opens again', async () => {
  const store = memory();
  const rules = [{ max: 2, minutes: 10 }, { max: 3 }];
  const ask = (t) => allow('code', 'ann@example.com', rules, { store, now: at(t) });
  assert.equal(await ask('10:00:00'), true);
  assert.equal(await ask('10:01:00'), true);
  assert.equal(await ask('10:02:00'), false, 'a third inside ten minutes');
  assert.equal(await ask('10:11:30'), true, 'the first two are out of the window');
  assert.equal(await ask('12:00:00'), false, 'the day’s three are used up');
  assert.equal(await allow('code', 'bob@example.com', rules, { store, now: at('12:00:00') }), true, 'someone else is counted apart');
  assert.equal(await allow('other', 'ann@example.com', rules, { store, now: at('12:00:00') }), true, 'and so is something else');
});

test('a window of minutes reaches back over midnight, and a day’s count starts again', async () => {
  const store = memory();
  const ask = (when, rules) => allow('code', 'ann@example.com', rules, { store, now: new Date(when) });
  const short = [{ max: 2, minutes: 10 }];
  assert.equal(await ask('2026-12-21T23:58:00Z', short), true);
  assert.equal(await ask('2026-12-21T23:59:00Z', short), true);
  assert.equal(await ask('2026-12-22T00:01:00Z', short), false, 'three minutes later is still the same ten minutes');
  assert.equal(await ask('2026-12-22T00:01:00Z', [{ max: 2, minutes: 10 }, { max: 2 }]), false);
  assert.equal(await ask('2026-12-22T00:01:00Z', [{ max: 2 }]), true, 'yesterday’s uses don’t count toward today');
  assert.equal(await ask('2026-12-22T00:09:30Z', short), true, 'the first two are out of the window');
});

test('many at once get no more than the limit, and the first ones through keep their places', async () => {
  const store = memory({ slow: true });
  const got = await Promise.all(Array.from({ length: 40 }, () => allow('code', 'x', [{ max: 5 }], { store, now: at('10:00:00') })));
  assert.equal(got.filter(Boolean).length, 5);
  assert.equal(await allow('code', 'x', [{ max: 5 }], { store, now: at('10:00:05') }), false);
});

test('a refused use stores nothing, and no address or email is kept', async () => {
  const store = memory();
  for (let i = 0; i < 6; i++) await allow('code', 'ann@example.com', [{ max: 2 }], { store, now: at('10:00:00') });
  assert.equal(store.map.size, 2);
  assert.ok([...store.map.keys()].every((k) => !k.includes('ann') && !k.includes('example.com')));
});

test('when the store can’t be read, a visitor gets their code and nothing is spent', async () => {
  const store = memory({ down: true });
  assert.equal(await allow('code', 'x', [{ max: 1 }], { store }), true);
  assert.equal(await allow('look', 'x', [{ max: 1 }], { store, ifDown: false }), false);
  assert.equal(await takeSlot('a_b_c', 20, { store }), false);
});

test('a new hotel takes one of the day’s places and keeps it', async () => {
  const store = memory();
  const slot = (id, t = '09:00:00') => takeSlot(id, 2, { store, now: at(t) });
  assert.equal(await slot('one_town_tx'), true);
  assert.equal(await slot('one_town_tx', '09:05:00'), true, 'asking again is free');
  assert.equal(await slot('two_town_tx', '09:06:00'), true);
  assert.equal(await slot('three_town_tx', '09:07:00'), false);
  assert.equal(await slot('one_town_tx', '09:08:00'), true, 'a hotel with a place isn’t shut out once they’re gone');
  assert.equal(await takeSlot('three_town_tx', 2, { store, now: new Date('2026-12-23T00:01:00Z') }), true, 'a new day');
});

test('twenty places go to twenty hotels when a hundred arrive at once', async () => {
  const store = memory({ slow: true });
  const got = await Promise.all(Array.from({ length: 100 }, (_, i) => takeSlot(`hotel-${i}_town_tx`, 20, { store, now: at('10:00:00') })));
  assert.equal(got.filter(Boolean).length, 20);
});

test('one connection is one network', () => {
  assert.equal(networkOf('203.0.113.9'), '203.0.113.9');
  assert.equal(networkOf('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(networkOf('2001:db8:1:2:aaaa::1'), networkOf('2001:0db8:0001:0002:bbbb:cccc:dddd:eeee'));
  assert.notEqual(networkOf('2001:db8:1:2::1'), networkOf('2001:db8:1:3::1'));
  assert.equal(networkOf(undefined), '');
});

test('the uses are deleted after a day or two', async () => {
  const store = memory();
  for (const day of ['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22']) store.map.set(`${day}/code/abc/1-x`, '1');
  const rule = RULES.find((r) => r.store === 'limits-v1');
  assert.equal(await prune(rule, { store, now: at('16:00:00') }), 2);
  assert.deepEqual([...store.map.keys()].map((k) => k.slice(0, 10)), ['2026-12-21', '2026-12-22']);
});
