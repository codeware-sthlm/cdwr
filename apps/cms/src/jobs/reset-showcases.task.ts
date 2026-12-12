import { getEnv } from '@codeware/app-cms/feature/env-loader';
import {
  type ShowcaseResetResult,
  describeShowcaseReset,
  resetShowcases
} from '@codeware/app-cms/feature/seed';
import type { BasePayload, TaskConfig } from 'payload';

import { isShowcaseResetSlot, runsShowcaseReset } from './showcase-reset-slot';

type Output = {
  skipped?: 'not-host' | 'not-the-slot' | 'busy';
  reset?: number;
  failed?: number;
  notProvisioned?: number;
};

/** Failed, or finished without its outcome reaching the tenant */
const isUnsound = (result: ShowcaseResetResult) =>
  result.status === 'failed' ||
  ('recorded' in result && result.recorded === false);

const count = (
  results: ReadonlyArray<ShowcaseResetResult>,
  status: ShowcaseResetResult['status']
) => results.filter((result) => result.status === status).length;

/**
 * Put every showcase back to its definition, if now is the night's slot.
 *
 * A failed or unrecorded showcase is logged as an error. The desk reports a
 * showcase whose reset failed or is more than 26 hours old, so a night that
 * never runs shows there as stale.
 */
export async function runShowcaseReset(
  payload: BasePayload,
  now: Date
): Promise<Output> {
  const env = getEnv();
  if (!runsShowcaseReset(env)) {
    return { skipped: 'not-host' };
  }
  if (!isShowcaseResetSlot(now)) {
    return { skipped: 'not-the-slot' };
  }

  const run = await resetShowcases(payload, {
    mediaBaseUrl: env.SEED_DATA_URL,
    now
  });
  if (run.busy) {
    payload.logger.info(
      '[resetShowcases] Another machine is resetting the showcases, skipped'
    );
    return { skipped: 'busy' };
  }
  const { results } = run;

  for (const result of results) {
    const line = `[resetShowcases] ${describeShowcaseReset(result)}`;
    if (isUnsound(result)) {
      payload.logger.error(line);
    } else {
      payload.logger.info(line);
    }
  }

  return {
    reset: count(results, 'reset'),
    failed: count(results, 'failed'),
    notProvisioned: count(results, 'not-provisioned')
  };
}

/**
 * Nightly reset of the showcase tenants.
 *
 * Scheduled only on the host in production and preview, in
 * `payload.config.ts`, on the `host-nightly` queue a tenant app never runs.
 * A failed showcase is logged and recorded on its tenant, not retried: the
 * next night tries again.
 */
export const resetShowcasesTask: TaskConfig<{
  input: Record<string, never>;
  output: Output;
}> = {
  slug: 'reset-showcases',
  label: 'Reset the showcase sites',
  retries: 0,
  handler: async ({ req }) => ({
    output: await runShowcaseReset(req.payload, new Date())
  })
};
