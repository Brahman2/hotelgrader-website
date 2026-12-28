// Search budget alerts. Every scan spends searches, and when the plan runs low the site
// quietly stops reading prices, search and reviews for new hotels. This emails the team before
// that happens (the daily check) and the moment it does (a scan hitting the limit), at most once
// a day per level.

import { provider, searchesLeft } from '../../scanner/serpapi.mjs';
import { sendMail } from './verify.mjs';
import { blobStore } from './blobs.mjs';

/** Below this many searches left, the daily check emails a warning. */
export const LOW_SEARCHES = Number(process.env.SERPAPI_ALERT_AT || 500);

async function alerts() {
  try { return blobStore({ name: 'alerts', consistency: 'strong' }); } catch { return null; }
}

/** Email the team about the search budget, once a day per level ('low' or 'out'). Returns true if sent. */
export async function budgetAlert(level, left) {
  const to = process.env.LEADS_TO;
  if (!to || !process.env.RESEND_API_KEY) return false;
  const s = await alerts();
  const { id, name, dashboard, extraSearches } = provider();
  const most = 32 + extraSearches;
  const key = `${id}-${level}-${new Date().toISOString().slice(0, 10)}`;
  try { if (s && (await s.get(key))) return false; } catch { /* send anyway */ }
  const n = left == null ? 'an unknown number of' : left.toLocaleString('en-US');
  const out = level === 'out';
  const subject = out ? `hotelgrader: scans are blocked, ${name} is out of searches` : `hotelgrader: ${n} ${name} searches left`;
  const text = [
    out
      ? `A scan just hit the search limit. ${n} searches are left on the ${name} plan, which is below the reserve, so new hotel scans come back without prices, search results or reviews until the plan is upgraded or resets.`
      : `${n} searches are left on the ${name} plan this month. A new hotel uses up to ${most}, so that's about ${left == null ? '?' : Math.floor(left / most)} more scans.`,
    '',
    `Upgrade or check the reset date: ${dashboard}`,
  ].join('\n');
  try {
    await sendMail({ to, subject, text, html: `<p>${text.replace(/\n\n/g, '</p><p>').replace(/(https:\/\/\S+)/, '<a href="$1">$1</a>')}</p>` });
    if (s) await s.set(key, '1');
    return true;
  } catch { return false; }
}

/** The daily check: warn when the plan is running low. */
export async function checkBudget() {
  const left = await searchesLeft();
  if (left != null && left < LOW_SEARCHES) await budgetAlert(left < 30 ? 'out' : 'low', left);
  return left;
}
