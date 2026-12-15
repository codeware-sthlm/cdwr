import {
  type ServerContext,
  createSiteContentLoader,
  createTenantConfigLoader
} from '@codeware/app-headless/data-access';
import { previewFrom } from '@codeware/app-headless/util/routing';
import { getGlobalStartContext } from '@tanstack/react-start';
import { getRequestHeader } from '@tanstack/react-start/server';

import pkg from '../../package.json';
import { getEnv } from '../env.server';

/** One cache for the process */
export const loadTenantConfig = createTenantConfigLoader(getEnv);

/** One cache for the process, so a burst of requests is not a burst of cms reads */
const loadSiteContent = createSiteContentLoader(getEnv);

/** What the data-access functions need, read from the running request */
export function serverContext(): ServerContext {
  return {
    env: getEnv(),
    appVersion: pkg.version,
    loadTenantConfig,
    loadSiteContent,
    requestOrigin: {
      host: getRequestHeader('host') ?? null,
      proto: getRequestHeader('x-forwarded-proto') ?? null
    },
    preview: previewFrom(getGlobalStartContext())
  };
}
