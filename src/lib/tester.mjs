// Who may turn on tester mode with ?test=. It opens the email gate in that browser, records no lead and keeps
// analytics off (see BaseLayout.astro).
//
//   previews and local dev   ?test=on, for anyone
//   the live site            ?test=<TESTER_KEY>, a value set in Netlify. With none set, nobody can turn it on.
//
// The page only carries the key's hash. Read at build time, so a new key needs a new deploy.

import { createHash } from 'node:crypto';

// The hash is public, so a short key could be guessed from it.
export const MIN_KEY = 16;

/** @param {Record<string, string | undefined>} env */
export function testerAccess(env, dev = false) {
  // A build that doesn't say where it's going counts as the live site.
  if (dev || (env.CONTEXT && env.CONTEXT !== 'production')) return { open: true, hash: '' };
  const key = (env.TESTER_KEY ?? '').trim();
  return { open: false, hash: key.length >= MIN_KEY ? createHash('sha256').update(key).digest('hex') : '' };
}
