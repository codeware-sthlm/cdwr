import { getPayloadRuntime } from '@codeware/app-cms/data-access';
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import type { ServerProps } from 'payload';
import React from 'react';

import { DemoBanner } from '../demo-banner';
import { demoBannerProps } from '../demo-banner-copy';

/**
 * The demo login above a showcase's admin login form, as the site's banner
 * shows it, so a visitor who lands here first can still get in.
 *
 * The tenant is read as the site reads it, as a visitor. The host app and
 * every tenant that is no showcase render nothing, and so does a read that
 * fails: the login form beside it must always render.
 */
const DemoLoginBanner: React.FC<ServerProps> = async ({ payload }) => {
  // The host serves no tenant, so it skips the runtime read altogether
  if (!payload || getEnv().APP_MODE.type === 'host') {
    return null;
  }

  let demo: ReturnType<typeof demoBannerProps> = null;
  try {
    const { tenantConfig } = await getPayloadRuntime(payload.config, {
      asVisitor: true
    });
    demo = demoBannerProps(tenantConfig);
  } catch (error) {
    payload.logger.warn({ err: error }, 'Demo login banner skipped');
  }

  return demo ? <DemoBanner {...demo} place="login" /> : null;
};

export default DemoLoginBanner;
