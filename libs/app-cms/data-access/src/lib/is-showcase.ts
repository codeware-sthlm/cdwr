import type { TenantRuntimeConfig } from '@codeware/shared/util/payload-types';

/**
 * Whether the served tenant is a showcase: a demo site that resets every night
 * and keeps out of search results. The one place that decides.
 */
export const isShowcase = (tenantConfig: TenantRuntimeConfig | null): boolean =>
  tenantConfig?.tenant.showcase === true;
