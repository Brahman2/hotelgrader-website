// Scheduled: daily at 16:00 UTC (6am Honolulu, 8am Pacific). Emails LEADS_TO when SerpAPI searches run low.

import { checkBudget } from '../lib/budget.mjs';

export default async () => { await checkBudget(); };

export const config = { schedule: '0 16 * * *' };
