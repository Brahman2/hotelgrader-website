// Where this code is running, and a Blobs store that keeps test runs apart from the live site.
//
// Deploy previews and branch deploys share the site's Blobs with production. Without a prefix, a
// preview would write test scans, contacts and budget counts into the live stores, and could spend
// the live site's daily scan allowance. Every store goes through blobStore(), which prefixes its name
// off production.

import { provider } from '../../scanner/serpapi.mjs';

/** 'production', 'deploy-preview', 'branch-deploy', 'dev', or '' when Netlify didn't say. */
export function deployContext() {
  return process.env.CONTEXT || globalThis.Netlify?.context?.deploy?.context || '';
}

/** True on the live site. Unknown counts as live, so a missing variable never loosens a production guard. */
export const isProduction = () => { const c = deployContext(); return !c || c === 'production'; };

/**
 * The store name used in this context: unchanged on production, prefixed elsewhere. Every preview shares one set, so a
 * preview on another search provider keeps its own: reading the first one's saved answers would look like a pass.
 */
export const storeName = (name) => {
  if (isProduction()) return name;
  const { id } = provider();
  return `${deployContext()}--${id === 'serpapi' ? '' : `${id}--`}${name}`;
};

/** getStore with the same arguments, namespaced by context. Null off Netlify (local runs). */
export async function blobStore(arg) {
  try {
    const { getStore } = await import('@netlify/blobs');
    return typeof arg === 'string' ? getStore(storeName(arg)) : getStore({ ...arg, name: storeName(arg.name) });
  } catch { return null; }
}
