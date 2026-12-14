import * as Sentry from '@sentry/nextjs';
import { getPayload } from 'payload';

import config from '../../../payload.config';
import { seedRunning } from '../../../utils/boot-phase';
import { clockGap, sleptBetween } from '../../../utils/machine-clock';
import { poolHolders } from '../../../utils/pool-holders';
import { pendingCheckouts } from '../../../utils/stale-clients';

/** Under Fly's 5 s check timeout, so the check reads a 503, not a timeout */
export const HEALTH_DEADLINE_MS = 4_000;

type Step = 'init' | 'query';

class DeadlineError extends Error {
  override name = 'DeadlineError';

  constructor() {
    super(`No answer within ${HEALTH_DEADLINE_MS} ms`);
  }
}

const headers = {
  'Content-Type': 'text/plain',
  'Cache-Control': 'no-cache, no-store, must-revalidate'
};

/**
 * A miss before the process has ever answered 200, and within this many
 * seconds of its start, is a boot: Fly's checker reaches a machine while
 * Payload is still starting, so it answers 503 but stays out of Sentry. A
 * failure that lasts past it is reported
 */
export const BOOT_QUIET_S = 120;

/**
 * While the boot seed in `onInit` runs, a miss stays quiet for up to this many
 * seconds: `getPayload` does not resolve until the seed ends, and a preview
 * seed outlasts the window above. A seed that hangs still reports once, past
 * it. Any other boot work keeps the window above
 */
export const BOOT_SEED_QUIET_S = 900;

/** Whether this process has answered 200 once; after that no miss is a boot */
let booted = false;

/**
 * Whether this run of failures is already reported. Fly checks every 20 s, so
 * only the first reported failure of a run goes to Sentry
 */
let failing = false;

/**
 * The clock gap at the previous check. Fly checks every 20 s while the machine
 * is awake, so the growth since then is the suspend this check woke from
 */
let lastGap: number | undefined;

/** Lets a spec start from a healthy process */
export const resetHealthState = () => {
  failing = false;
  booted = false;
  lastGap = undefined;
};

/**
 * Health check endpoint for Fly.io health checks.
 *
 * Verifies both process liveness and database connectivity.
 * Returns 200 OK with "Pong!" when healthy, 503 when the database
 * is unreachable — allowing Fly's rolling deploy to stall on a
 * broken machine rather than routing traffic to it.
 *
 * One deadline covers Payload's start and the query, so a hung pool
 * answers 503 instead of hanging the check. The first failure after a
 * success, once the process is past its boot, goes to Sentry with the step,
 * the pool's counts and who asked:
 * the caller's user agent, whether it came through Fly's proxy, and how
 * long the process had run.
 */
export async function GET(request: Request) {
  // Read first, before any await can let the clocks move apart
  const gap = clockGap();
  const slept = lastGap === undefined ? null : sleptBetween(lastGap, gap);
  lastGap = gap;

  let step: Step = 'init';
  let pool: { totalCount?: number; idleCount?: number; waitingCount?: number } =
    {};
  let timer: ReturnType<typeof setTimeout> | undefined;

  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineError()), HEALTH_DEADLINE_MS);
  });

  const check = async () => {
    const payload = await getPayload({ config });
    pool = payload.db.pool;
    step = 'query';
    // Its own timeout, so a hung query fails and the pool drops its client:
    // otherwise every check past the deadline would hold one more. Safe
    // here, unlike pool-wide, since this query runs in no transaction. pg
    // reads `query_timeout` per query; its types only know it pool-wide, so
    // the config is a variable, which skips the excess property check
    const query = {
      text: 'SELECT 1',
      query_timeout: HEALTH_DEADLINE_MS
    };
    await payload.db.pool.query(query);
  };

  try {
    await Promise.race([check(), deadline]);
    failing = false;
    booted = true;
    return new Response('Pong!', { status: 200, headers });
  } catch (error) {
    const uptime = process.uptime();
    const inSeed = seedRunning();
    const boot =
      !booted &&
      (uptime < BOOT_QUIET_S || (inSeed && uptime < BOOT_SEED_QUIET_S));
    if (!failing && !boot) {
      Sentry.captureException(error, {
        fingerprint: ['cms-health-check-failed'],
        tags: {
          health_step: step,
          health_timeout: error instanceof DeadlineError,
          health_caller:
            request.headers.get('user-agent')?.slice(0, 64) || 'none',
          // Fly's proxy stamps every request it forwards. Without it the call
          // reached the machine directly: Fly's checker, or anything on its
          // private network; the caller tag tells them apart
          health_proxied: request.headers.has('fly-request-id'),
          // Whether the boot seed was still running, so an event says which
          // side of the boot rule it came from
          health_in_seed: inSeed
        },
        extra: {
          poolTotal: pool.totalCount,
          poolIdle: pool.idleCount,
          poolWaiting: pool.waitingCount,
          // What each checked-out client does, longest held first
          poolHolders: poolHolders(),
          // The checkouts still waiting for a slot or a client to open,
          // longest first, each with the stale clients it destroyed: at the
          // deadline, the check's own is the one waiting as long
          poolCheckouts: pendingCheckouts(pool),
          uptimeSeconds: Math.round(uptime),
          // How long the machine slept just before this check, which uptime
          // leaves out: a failure right after a long sleep points at a
          // connection that died meanwhile
          sleptSeconds: slept
        }
      });
      failing = true;
    }
    return new Response('DB unavailable', { status: 503, headers });
  } finally {
    clearTimeout(timer);
  }
}
