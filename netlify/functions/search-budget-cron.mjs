// Scheduled: daily at 16:00 UTC (6am Honolulu, 8am Pacific). Emails LEADS_TO when SerpAPI searches run low, then
// deletes what is past its limit in the assessment history, the feedback and the usage meter (netlify/lib/retention.mjs).

import { checkBudget } from '../lib/budget.mjs';
import { flush } from '../lib/meter.mjs';
import { pruneAll } from '../lib/retention.mjs';

export default async () => {
  await checkBudget().catch(() => null);
  await flush(); // count the email, if there was one
  console.log(`past their limit and deleted: ${JSON.stringify(await pruneAll())}`);
};

export const config = { schedule: '0 16 * * *' };
