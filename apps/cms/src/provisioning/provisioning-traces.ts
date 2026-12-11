import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { createClient, isNotFound } from '@codeware/shared/feature/infisical';
import type { Tenant } from '@codeware/shared/util/payload-types';

import { isProvisioningEnvironment } from './read-infisical-status';

type TraceFields = Pick<
  Tenant,
  'deployment' | 'statsShareId' | 'statsTeamId' | 'statsWebsiteId'
>;

/** Umami ids, written by provision once it reaches its stats step */
export const hasStatsIds = (tenant: TraceFields) =>
  Boolean(tenant.statsTeamId || tenant.statsWebsiteId || tenant.statsShareId);

/**
 * Whether provision has touched the workspace, so its deployment is more than
 * a name reserved by signup.
 *
 * Provision creates the `/tenants/<deployment>` folder before anything else,
 * and may skip the stats step (always in preview), so the folder is what
 * decides. Only this app's own environment is read; outside production and
 * preview there is nothing to provision. Throws when Infisical can't be read:
 * a guess either way could delete a deployed workspace or keep a dead one.
 *
 * The folder is looked up by name in the `/tenants` listing, as
 * `inspectInfisicalFolder` does: listing a path that doesn't exist answers
 * with an empty list rather than a 404, so a list call that succeeds says
 * nothing about whether the folder is there. A 404, should `/tenants` itself
 * be missing, still reads as no folder.
 */
export async function hasProvisioningTraces(
  tenant: TraceFields
): Promise<boolean> {
  if (hasStatsIds(tenant)) {
    return true;
  }

  const { DEPLOY_ENV } = getEnv();

  if (!tenant.deployment || !isProvisioningEnvironment(DEPLOY_ENV)) {
    return false;
  }

  const { client, projectId } = await createClient({});

  try {
    const folders = await client.folders().listFolders({
      environment: DEPLOY_ENV,
      projectId,
      path: '/tenants'
    });
    return folders.some((folder) => folder.name === tenant.deployment);
  } catch (error) {
    if (isNotFound(error)) {
      return false;
    }
    throw error;
  }
}
