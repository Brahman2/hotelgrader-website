/** Refuse anything that isn't a public web address. */
export function publicUrl(raw) {
  let u;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || (u.port && !/^(80|443)$/.test(u.port))) return null;
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (/(^|\.)(localhost|local|internal)$/.test(h) || !h.includes('.')) return null;
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(h) || h.includes(':')) return null; // no raw IPs
  return u;
}
/** fetch(), with every address on the way checked first. */
export async function openPublic(url, options, hops = 5) {
  for (let at = url; publicUrl(at); hops -= 1) {
    let res;
    // Which address on the way failed: the one we asked for may be fine and the one it forwards to not.
    try { res = await fetch(at, { ...options, redirect: 'manual' }); } catch (e) { throw Object.assign(new Error(e?.message ?? 'failed', { cause: e }), { name: e?.name ?? 'Error', failedAt: at }); }
    const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : '';
    if (!next) return res;
    if (!hops) throw new Error('too many redirects');
    at = new URL(next, at).toString();
  }
  throw new Error('not a public address');
}
