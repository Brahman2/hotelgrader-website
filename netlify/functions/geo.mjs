// GET /api/geo
// Whether this visitor's country needs an explicit opt-in for the monthly report card (EU/EEA, UK,
// Switzerland, Canada, or unknown). The gate uses it to decide whether the box starts ticked.

import { json } from '../lib/verify.mjs';
import { needsOptIn } from '../lib/contacts.mjs';
import { deployContext } from '../lib/blobs.mjs';

export default async (_req, context) => {
  const country = context?.geo?.country?.code ?? '';
  // `env` says which deploy answered (production, deploy-preview…): lets the team confirm test runs are kept apart.
  return json(200, { optInRequired: needsOptIn(country), env: deployContext() || 'unknown' });
};

export const config = { path: '/api/geo' };
