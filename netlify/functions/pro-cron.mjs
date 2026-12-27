// Scheduled: daily at 14:00 UTC (4am Honolulu, 6am Pacific, 9am Eastern). Starts the Pro run, which reads the hotels
// that are a week past their last check, so each one keeps its own weekday.

import { trigger } from '../lib/monthly.mjs';

export default () => trigger('pro-run-background');

export const config = { schedule: '0 14 * * *' };
