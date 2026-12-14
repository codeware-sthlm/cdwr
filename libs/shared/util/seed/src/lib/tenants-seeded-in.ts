import type {
  PlatformTenantDefinition,
  SiteSeedEnvironment
} from './platform-definition';

/**
 * The tenants whose site the boot seed applies in an environment, in the
 * order the platform states them. The rest are still created, with their
 * users; only their site content is left out.
 *
 * @param tenants - The platform's tenants
 * @param environment - Where the seed runs
 * @returns The tenants whose `seedSiteIn` names the environment
 */
export const tenantsSeededIn = <T extends PlatformTenantDefinition>(
  tenants: ReadonlyArray<T>,
  environment: SiteSeedEnvironment
): Array<T> =>
  tenants.filter(({ seedSiteIn }) => seedSiteIn.includes(environment));
