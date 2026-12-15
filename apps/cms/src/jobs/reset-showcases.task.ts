import { getEnv } from '@codeware/app-cms/feature/env-loader';
import {
  type ShowcaseResetResult,
  describeShowcaseReset,
  resetShowcases,
  showcasesResetSince
} from '@codeware/app-cms/feature/seed';
import type { BasePayload, TaskConfig } from 'payload';

import {
  isInShowcaseResetWindow,
  runsShowcaseReset,
  showcaseNightStart
} from './showcase-reset-slot';

type Output = {
  skipped?: 'not-host' | 'not-the-slot' | 'done-tonight' | 'busy';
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
 * Whether the night's reset already ran well. A check that fails says no, so
 * the reset runs as it did before there was a check
 */
const doneTonight = async (payload: BasePayload, now: Date) => {
  try {
    return await showcasesResetSince(payload, showcaseNightStart(now));
  } catch (error) {
    payload.logger.error(
      `[resetShowcases] Could not tell whether tonight's reset ran, resetting: ${String(error)}`
    );
    return false;
  }
};

/**
 * Put every showcase back to its definition, if now is in the night's reset
 * window and the night's reset has not already run well.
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
  if (!isInShowcaseResetWindow(now)) {
    return { skipped: 'not-the-slot' };
  }
  if (await doneTonight(payload, now)) {
    return { skipped: 'done-tonight' };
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
 * next night tries again. Only in summer, when a failure at 01:31 UTC still
 * has the 02:31 UTC slot ahead, does the same night run it again.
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
