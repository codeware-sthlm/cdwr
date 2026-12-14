import { getEnv } from '@codeware/app-cms/feature/env-loader';
import * as Sentry from '@sentry/nextjs';

import { inDetachedScope } from '../jobs/with-job-scope';

export type AdoptionCause = 'schema-not-ready' | 'lookup-failed';

/**
 * Tell Sentry a deployment is still serving on its Fly url instead of its
 * domain. Runs from a retry timer started in `onInit`, so it never throws:
 * the env failing may be the very reason adoption keeps failing
 */
export const reportAdoptionStillFailing = (
  adoption: 'tenant' | 'platform',
  cause: AdoptionCause,
  error: unknown
): void => {
  try {
    let app: string | undefined;
    try {
      app = getEnv().APP_NAME;
    } catch {
      app = undefined;
    }
    // The timer inherits the scope of the request that started it
    inDetachedScope({ job: 'domain-adoption' }, () =>
      Sentry.captureMessage(
        `[domains] Custom domain not adopted (${adoption}, still-failing)`,
        {
          level: 'warning',
          tags: {
            domain_adoption: adoption,
            domain_adoption_reason: 'still-failing',
            domain_adoption_cause: cause
          },
          extra: { app, error: String(error) }
        }
      )
    );
  } catch {
    // Reporting must not stop the boot
  }
};
