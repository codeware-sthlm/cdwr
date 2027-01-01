import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { adoptableDomains } from '@codeware/shared/util/payload-utils';
import type { Payload } from 'payload';

import { resolveScopedTenant } from '../security/resolve-scoped-tenant';

import { recordAdoptedDomains } from './adopted-domains';
import { dropStaleClientConfigs } from './client-config-cache';
import { DONE, type Outcome, adoptWithRetry } from './retry-adoption';
import { isSchemaNotReady } from './schema-not-ready';

const adoptOnce = async (payload: Payload): Promise<Outcome> => {
  const { config } = payload;

  try {
    const env = getEnv();
    const tenant = await resolveScopedTenant(payload);

    if (!tenant) {
      return DONE;
    }

    const { primary, origins } = adoptableDomains(tenant.domains, env.APP_NAME);

    // Said out loud rather than returned quietly. The app still works on its
    // Fly url in this state, so nothing looks wrong until someone reaches it
    // on the domain they expected to have been adopted
    if (!origins.length) {
      payload.logger.warn(
        `[domains] No adoptable domain for ${env.APP_NAME}, serving as ${config.serverURL} — the workspace needs a hostname on this app with a configured certificate`
      );
      return DONE;
    }

    if (!primary) {
      payload.logger.warn(
        `[domains] No domain marked primary, serving as ${config.serverURL}`
      );
    }

    // The break-glass DISABLE_DOMAIN_ADOPTION flag is the escape hatch: set
    // it and the app comes back on its known-good Fly url, and the row can
    // be fixed from there
    const adoptedServerURL =
      primary && !env.DISABLE_DOMAIN_ADOPTION ? primary : undefined;

    if (adoptedServerURL) {
      dropStaleClientConfigs(adoptedServerURL);
      payload.logger.info(`[domains] Serving as ${adoptedServerURL}`);
    }

    // A wildcard already allows these, and narrowing it here would quietly
    // tighten a deployment that chose to be open
    const adoptedCors = Array.isArray(config.cors) ? origins : [];

    // The Fly url stays on the list beside the adopted domain — it is how
    // support reaches an app whose custom domain is what went wrong
    const adoptedCsrf = [env.FLY_URL, ...origins].filter(Boolean);

    recordAdoptedDomains({
      serverURL: adoptedServerURL,
      cors: adoptedCors,
      csrf: adoptedCsrf
    });

    payload.logger.info(`[domains] Accepting ${origins.join(', ')}`);
    return DONE;
  } catch (error) {
    if (isSchemaNotReady(error)) {
      payload.logger.warn(
        '[domains] Skipped, the database schema is not ready'
      );
      return { retry: 'schema-not-ready', error };
    }

    // A workspace lookup failing must not stop the app from booting — without
    // this it still serves on its Fly url, which is how support reaches it
    payload.logger.error(
      `[domains] Could not apply custom domains: ${String(error)}`
    );
    return { retry: 'lookup-failed', error };
  }
};

/**
 * Serve this deployment's workspace on its own custom domain.
 *
 * The domain lives in the workspace document rather than in a deployment
 * secret, which means it is not known when the config is built — the database
 * is what the config is being built to reach. So it is applied here instead,
 * from `onInit`, which runs after the connection is up and before the app takes
 * a request.
 *
 * Three settings have to move together, and missing any one leaves a domain
 * that half works:
 *
 * - `serverURL` — every absolute link the platform generates, including the
 *   password reset that gets a locked-out editor back in
 * - `cors` — whether the api answers a browser on that origin at all
 * - `csrf` — whether the admin accepts its own cookie from that origin
 *
 * Payload reads all three from the live config per request rather than
 * capturing them at build time, which is what makes this work; the sibling
 * spec pins that assumption to the installed version. It does not exercise
 * this function's own branching — importing it here means importing
 * `@codeware/app-cms/feature/domains`'s barrel, which re-exports
 * `guardDomainConflicts`, which imports `payload` as a value, and the specs can't
 * parse Payload's ESM build.
 *
 * Nothing here is destructive. Existing origins are kept, `DISABLE_DOMAIN_ADOPTION`
 * still wins if set, and a workspace with no validated domain leaves the
 * deployment exactly as it was.
 *
 * Adopt once and await it, so `onInit` holds the boot for the first attempt
 * only. A skipped attempt is retried in the background, so the process stops
 * serving its Fly url once the database answers.
 */
export const adoptTenantDomains = (payload: Payload): Promise<void> =>
  adoptWithRetry('tenant', () => adoptOnce(payload));
