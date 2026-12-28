import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import admin from '../netlify/functions/admin.mjs';
import outreachRun from '../netlify/functions/outreach-batch-background.mjs';
import { internalToken } from '../netlify/lib/monthly.mjs';
import { sign } from '../netlify/lib/verify.mjs';
import { MIN_KEY, testerAccess } from '../src/lib/tester.mjs';

// What a preview may do that the live site may not, and the other way round.

test('the live site has no open tester switch: only the hash of a long enough key', () => {
  const key = 'a-long-tester-key-1';
  assert.deepEqual(testerAccess({ CONTEXT: 'production' }), { open: false, hash: '' });
  assert.deepEqual(testerAccess({ CONTEXT: 'production', TESTER_KEY: key }), { open: false, hash: createHash('sha256').update(key).digest('hex') });
  assert.deepEqual(testerAccess({ CONTEXT: 'production', TESTER_KEY: 'x'.repeat(MIN_KEY - 1) }), { open: false, hash: '' }, 'a short key could be guessed from its hash');
  assert.deepEqual(testerAccess({}), { open: false, hash: '' }, 'a build that doesn’t say where it’s going counts as live');
});

test('previews, branch deploys and local dev keep ?test=on', () => {
  assert.equal(testerAccess({ CONTEXT: 'deploy-preview' }).open, true);
  assert.equal(testerAccess({ CONTEXT: 'branch-deploy' }).open, true);
  assert.equal(testerAccess({}, true).open, true);
});

/** Runs with these variables set and every outside call counted. */
async function on(context, run) {
  const had = { fetch: globalThis.fetch, env: { ...process.env } };
  const calls = [];
  Object.assign(process.env, { CONTEXT: context, VERIFY_SECRET: 's', ADMIN_EMAILS: 'admin@example.com' });
  globalThis.fetch = async (u) => { calls.push(String(u)); throw new TypeError('offline'); };
  try { await run(calls); } finally {
    globalThis.fetch = had.fetch;
    for (const k of Object.keys(process.env)) if (!(k in had.env)) delete process.env[k];
    Object.assign(process.env, had.env);
  }
}
const ask = (body) => {
  const exp = Date.now() + 60000, email = 'admin@example.com';
  return admin(new Request('https://preview.example/api/admin', {
    method: 'POST', body: JSON.stringify(body), headers: { 'x-admin-session': `${exp}.${Buffer.from(email).toString('base64url')}.${sign('s', 'admin-session', email, exp)}` },
  }), {});
};

test('a preview refuses every outreach action, even for a signed-in admin', async () => {
  await on('deploy-preview', async (calls) => {
    for (const action of ['outreach-list', 'outreach-create', 'outreach-status', 'outreach-csv', 'outreach-rescan']) {
      const res = await ask({ action, csv: 'Hotel,City\nExample House,Austin', capUsd: 5 });
      assert.equal(res.status, 403, action);
      assert.match((await res.json()).error, /live site only/);
    }
    assert.deepEqual(calls, []);
  });
});

test('a preview’s background batch stops before it reads or spends anything', async () => {
  await on('deploy-preview', async (calls) => {
    await outreachRun(new Request('https://preview.example/', { method: 'POST', headers: { 'x-hg-internal': internalToken('s') }, body: JSON.stringify({ id: 'b1' }) }));
    assert.deepEqual(calls, []);
  });
});

test('the live site doesn’t refuse them', async () => {
  await on('production', async () => { assert.notEqual((await ask({ action: 'outreach-create', csv: '' }).catch(() => ({ status: 500 }))).status, 403); });
});
