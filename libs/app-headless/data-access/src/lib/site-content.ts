import type { Env } from '@codeware/app-headless/util/env-schema';
import {
  type NavigationItem,
  type RequestBaseOptions,
  findLandingDoc,
  getNavigationTree,
  getSiteSettings
} from '@codeware/shared/util/payload-api';

import { memoiseAsync } from './memoise-async';
import { payloadRequestOptions } from './payload-request';
import type { TenantConfig } from './tenant-config';

/** The cms reads every page renders around itself */
export type SiteContent = {
  landingDoc: Awaited<ReturnType<typeof findLandingDoc>>;
  navigationTree: Array<NavigationItem>;
  siteSettings: Awaited<ReturnType<typeof getSiteSettings>>;
};

/** Keys kept at most; past it the cache starts over */
const MAX_KEYS = 8;

/**
 * A loader for the landing doc, the navigation tree and the site settings,
 * shared by every request for a short while, like the tenant config. The root
 * route reads them on every request, a not-found page included, so without
 * this a burst of requests is three times as many cms queries.
 *
 * Kept per locale and landing page, the inputs that change what the cms
 * answers. An editor's change shows up to 30 seconds later. Create one per
 * process.
 *
 * The loader throws when the cms cannot be reached, and a failure is not kept.
 *
 * @param getEnv - Read on every load
 */
export function createSiteContentLoader(getEnv: () => Env) {
  const loaders = new Map<string, () => Promise<SiteContent>>();

  return (
    landingPage: TenantConfig['landingPage'],
    locale: RequestBaseOptions['locale']
  ): Promise<SiteContent> => {
    const key = JSON.stringify([locale, landingPage]);
    let load = loaders.get(key);

    if (!load) {
      if (loaders.size >= MAX_KEYS) {
        loaders.clear();
      }

      load = memoiseAsync(async () => {
        const options = { ...payloadRequestOptions(getEnv()), locale };
        const [landingDoc, navigationTree, siteSettings] = await Promise.all([
          findLandingDoc(landingPage, options),
          getNavigationTree(options),
          getSiteSettings(options)
        ]);
        return { landingDoc, navigationTree, siteSettings };
      }, 30_000);
      loaders.set(key, load);
    }

    return load();
  };
}
