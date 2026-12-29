// Search budget alerts. Every scan spends searches, and when the plan runs low the site
// quietly stops reading prices, search and reviews for new hotels. This emails the team before
// that happens (the daily check) and the moment it does (a scan hitting the limit), at most once
// a day per level.

import { beside, provider, searchesLeft } from '../../scanner/serpapi.mjs';
import { sendMail } from './verify.mjs';
import { blobStore } from './blobs.mjs';

/** Below this many searches left, the daily check emails a warning. */
export const LOW_SEARCHES = Number(process.env.SERPAPI_ALERT_AT || 500);
/** The same for SerpApi when it only answers the plain Google searches beside SearchApi: about 15 more grades. */
export const LOW_PLAIN = 60;

async function alerts() {
  try { return blobStore({ name: 'alerts', consistency: 'strong' }); } catch { return null; }
}

/** Email the team about the search budget, once a day per level ('low' or 'out'). Returns true if sent. */
export async function budgetAlert(level, left) {
  const { id, name, dashboard, extraSearches } = provider();
  const most = 32 + extraSearches;
  const n = left == null ? 'an unknown number of' : left.toLocaleString('en-US');
  const out = level === 'out';
  return tell({
    key: `${id}-${level}-${new Date().toISOString().slice(0, 10)}`, dashboard,
    subject: out ? `hotelgrader: scans are blocked, ${name} is out of searches` : `hotelgrader: ${n} ${name} searches left`,
    said: out
      ? `A scan just hit the search limit. ${n} searches are left on the ${name} plan, which is below the reserve, so new hotel scans come back without prices, search results or reviews until the plan is upgraded or resets.`
      : `${n} searches are left on the ${name} plan this month. A new hotel uses up to ${most}, so that's about ${left == null ? '?' : Math.floor(left / most)} more scans.`,
  });
}

/**
 * The same for SerpApi beside SearchApi. Running out doesn't stop a grade, but where the hotel's own site ranks can go
 * unscored, and nobody would notice. Once a month per level, because a free plan can sit at zero for weeks.
 */
export async function plainAlert(level, left) {
  const other = beside();
  if (!other) return false;
  const out = level === 'out';
  return tell({
    key: `${other.id}-beside-${level}-${new Date().toISOString().slice(0, 7)}`, dashboard: other.dashboard,
    subject: out ? `hotelgrader: ${other.name} is out of searches, ${other.essential ? 'scans are blocked' : 'Google rankings may go unscored'}` : `hotelgrader: ${left} ${other.name} searches left`,
    said: out
      ? `${other.name} answers ${other.does}, and its plan is used up. ${other.essential ? 'New hotels can’t be graded until the plan is upgraded or resets.' : `Grades still run on ${provider().name}, but where a hotel's own site ranks on Google may go unscored until the plan is upgraded or resets.`}`
      : `${left} searches are left on the ${other.name} plan this month. It answers ${other.does}, up to ${other.perScan} a grade, so that's about ${Math.floor(left / other.perScan)} more grades. Pro checks use the same plan. After that, ${other.essential ? 'new hotels can’t be graded until it resets' : `grades still run, but where a hotel's own site ranks on Google may go unscored`}.`,
  });
}

/** Bright Data is refusing everything: the key, the zone or the credits. Grades miss most of their readings until it's fixed. */
export const downAlert = (why) => tell({
  key: `${provider().id}-down-${new Date().toISOString().slice(0, 10)}`, dashboard: provider().dashboard,
  subject: `hotelgrader: ${provider().name} is refusing our searches`,
  said: `${provider().name} answered “${why}”. Until that's fixed, grades come back without most of their rates, search results and reviews. Check the key and the zone's name in Netlify, and the credits left. To go back to SerpAPI alone, remove SEARCH_PROVIDER and redeploy.`,
});

/** Sends one alert, unless its key says it went out already. */
async function tell({ key, subject, said, dashboard }) {
  const to = process.env.LEADS_TO;
  if (!to || !process.env.RESEND_API_KEY) return false;
  const s = await alerts();
  try { if (s && (await s.get(key))) return false; } catch { /* send anyway */ }
  const text = [said, '', `Upgrade or check the reset date: ${dashboard}`].join('\n');
  try {
    await sendMail({ to, subject, text, html: `<p>${text.replace(/\n\n/g, '</p><p>').replace(/(https:\/\/\S+)/, '<a href="$1">$1</a>')}</p>` });
    if (s) await s.set(key, '1');
    return true;
  } catch { return false; }
}

/** SerpApi's plan when it works beside SearchApi: { name, low, left }, or null when it doesn't. */
export async function plainLeft() {
  const other = beside();
  return other && { name: other.name, low: LOW_PLAIN, does: other.does, perScan: other.perScan, left: await searchesLeft(other) };
}

/** The daily check: warn when a plan is running low. */
export async function checkBudget() {
  const [left, other] = await Promise.all([searchesLeft(), plainLeft()]);
  if (left != null && left < LOW_SEARCHES) await budgetAlert(left < 30 ? 'out' : 'low', left);
  if (other?.left != null && other.left < LOW_PLAIN) await plainAlert(other.left < other.perScan ? 'out' : 'low', other.left);
  return left;
}
