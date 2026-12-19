import path from 'path';
import { fileURLToPath } from 'url';

import {
  getPlatformSender,
  getShowcaseMailSink
} from '@codeware/app-cms/data-access';
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { applyPlatformFaq, seed } from '@codeware/app-cms/feature/seed';
import {
  aboutBlock,
  alertBlock,
  blockGalleryBlock,
  calloutBlock,
  cardBlock,
  codeBlock,
  comingSoonBlock,
  contentBlock,
  customComponentBlock,
  featureCardsBlock,
  featureSectionBlock,
  fileAreaBlock,
  formBlock,
  galleryBlock,
  heroBlock,
  imageBlock,
  mermaidBlock,
  pillListBlock,
  postsBlock,
  reusableContentBlock,
  showcaseBlock,
  socialMediaBlock,
  spacingBlock,
  testimonialBlock,
  themeStudioBlock,
  toursBlock
} from '@codeware/app-cms/ui/blocks';
import { defaultLexical } from '@codeware/app-cms/ui/fields';
import { isSecondFactorPending } from '@codeware/app-cms/util/access';
import {
  formatPlatformSender,
  getEmailAdapter,
  recordMailSend,
  recordMailState,
  withTextPart
} from '@codeware/app-cms/util/email';
import { customTranslations } from '@codeware/app-cms/util/i18n';
import { hasRole, isTenant, isUser } from '@codeware/app-cms/util/misc';
import {
  getPlugins,
  withSubmissionDeliveryTracking
} from '@codeware/app-cms/util/plugins';
import { docsUrl } from '@codeware/shared/util/docs/navigation';
import type { Tenant } from '@codeware/shared/util/payload-types';
import { postgresAdapter } from '@payloadcms/db-postgres';
import { getTenantFromCookie } from '@payloadcms/plugin-multi-tenant/utilities';
import { en } from '@payloadcms/translations/languages/en';
import { sv } from '@payloadcms/translations/languages/sv';
import * as Sentry from '@sentry/nextjs';
import { buildConfig } from 'payload';
import sharp from 'sharp';

import { getAppInfo } from './app-info';
import { collections, users } from './collections';
import { docsSearchSchema } from './collections/docs/docs-search-schema';
import { createLegalPageEndpoint } from './endpoints/create-legal-page';
import { domainDnsComparisonEndpoint } from './endpoints/domain-dns-comparison';
import { firstSiteEndpoint } from './endpoints/first-site';
import { formSubmissionsExportEndpoint } from './endpoints/form-submissions-export';
import { formSubmissionsReadEndpoint } from './endpoints/form-submissions-read';
import { paletteSearchEndpoint } from './endpoints/palette-search';
import { perfStatsEndpoint } from './endpoints/perf-stats';
import { platformDomainCertificateEndpoint } from './endpoints/platform-domain-certificate';
import { platformMachineRestartEndpoint } from './endpoints/platform-machine-restart';
import { previewDocEndpoint } from './endpoints/preview-doc';
import { siteStatsEndpoint } from './endpoints/site-stats';
import { siteStatsAccountEndpoint } from './endpoints/site-stats-account';
import { tenantConfigEndpoint } from './endpoints/tenant-config';
import { tenantDomainCertificateEndpoint } from './endpoints/tenant-domain-certificate';
import { tenantInfisicalStatusEndpoint } from './endpoints/tenant-infisical-status';
import { tenantMachineRestartEndpoint } from './endpoints/tenant-machine-restart';
import { tourImportEndpoint } from './endpoints/tour-import';
import { tourSignupsAnonymizeEndpoint } from './endpoints/tour-signups-anonymize';
import { tourSignupsExportEndpoint } from './endpoints/tour-signups-export';
import { tourSignupsReorderEndpoint } from './endpoints/tour-signups-reorder';
import { anonymizeTourSignupsTask } from './jobs/anonymize-tour-signups.task';
import { buildCustomComponentTask } from './jobs/build-custom-component.task';
import { cleanUpIdleWorkspacesTask } from './jobs/clean-up-idle-workspaces.task';
import { deleteExpiredFormSubmissionsTask } from './jobs/delete-expired-form-submissions.task';
import {
  REQUEUE_INTERVAL_MS,
  recoverComponentBuilds
} from './jobs/recover-component-builds';
import { resetShowcasesTask } from './jobs/reset-showcases.task';
import {
  SHOWCASE_RESET_RUN_CRON,
  SHOWCASE_RESET_SCHEDULE_CRON,
  runsShowcaseReset
} from './jobs/showcase-reset-slot';
import { inDetachedScope, withJobScope } from './jobs/with-job-scope';
import { queryStatsLogger } from './perf/query-stats';
import { findTenantByApiKey } from './security/find-tenant-by-api-key';
import { getTotpPlugins } from './security/totp/get-totp-plugins';
import { userOnlyAccess } from './security/user-only-access';
import { userOrApiKeyAccess } from './security/user-or-api-key-access';
import { adoptPlatformDomains } from './utils/adopt-platform-domains';
import { adoptTenantDomains } from './utils/adopt-tenant-domains';
import { followAdoptedDomains } from './utils/adopted-domains';
import { bootSeed } from './utils/boot-seed';
import { collectHeadlessPreviewOrigins } from './utils/headless-preview-origins';
import {
  HEADLESS_LIVE_PREVIEW,
  headlessPreviewUrl
} from './utils/headless-preview-url';
import { isRefusedByCsrf } from './utils/is-refused-by-csrf';
import { keepRefusalMessage } from './utils/keep-refusal-message';
import { installPoolErrorGuard } from './utils/pool-errors';
import { installPoolHolders } from './utils/pool-holders';
import { installStaleClientGuard } from './utils/stale-clients';

const filename = fileURLToPath(import.meta.url);
const dirname = path.dirname(filename);

const env = getEnv();

// A showcase tenant app mails only the sink. The host is never a showcase, and
// the tenant lookup and the sink are cached briefly, so a flag set or a sink
// changed after boot is still seen
const tenantApiKey = env.APP_MODE.type === 'tenant' ? env.APP_MODE.apiKey : '';
const emailAdapter = getEmailAdapter(env, {
  ...(tenantApiKey && {
    isShowcase: async (payload) =>
      Boolean((await findTenantByApiKey(payload, tenantApiKey))?.showcase),
    showcaseSink: getShowcaseMailSink
  }),
  platformSender: getPlatformSender,
  // Each send is counted on the app's mail-status row, which the desk reads
  onResult: recordMailSend
});

// Only a process that stays up to serve runs the deployment's jobs: a script
// against its database, or a one-off target, must not claim them
const serves =
  !env.PAYLOAD_SCRIPT &&
  (env.NX_RUN_TARGET === '' ||
    env.NX_RUN_TARGET === 'dev' ||
    env.NX_RUN_TARGET === 'serve');

// Every copy of this config follows what domain adoption recorded
export default buildConfig({
  serverURL: env.APP_MODE.serverURL,
  admin: {
    user: users.slug,
    dateFormat: 'yyyy-MM-dd HH:mm:ss',
    components: {
      actions: [
        '@codeware/apps/cms/components/admin/LanguageSwitch.client',
        '@codeware/apps/cms/components/admin/ColorSchemeSwitch.client',
        '@codeware/apps/cms/components/admin/HelpDrawer.client',
        '@codeware/apps/cms/components/admin/LocaleSwitch.client',
        '@codeware/apps/cms/components/admin/palette/PaletteTrigger.client',
        {
          // Registered unconditionally to keep the import map stable; the
          // profiler only exists in development, so gate on the rendered side.
          path: '@codeware/apps/cms/components/admin/PerfStatsLink.client',
          clientProps: { enabled: env.DEPLOY_ENV === 'development' }
        },
        {
          // Client dialog host mounted (invisibly) in the actions row; opened
          // from the command palette via `OPEN_ABOUT_EVENT`. Build metadata is
          // resolved server-side at config load and passed as client props.
          path: '@codeware/apps/cms/components/admin/AboutDialogHost.client',
          clientProps: { appInfo: getAppInfo(env) }
        },
        // Onboarding tour, mounted (invisibly) like the About dialog; opened
        // on `OPEN_TOUR_EVENT` by the dashboard, the palette and the help drawer
        '@codeware/apps/cms/components/admin/onboarding/OnboardingTourHost.client'
      ],
      // The login screen is where a refused session lands, so it is the one
      // place the warning has to reach even when nothing else renders
      afterLogin: ['@codeware/apps/cms/components/admin/AfterLogin'],
      // A showcase's demo login goes beside it, and renders nothing elsewhere
      beforeLogin: [
        '@codeware/apps/cms/components/admin/DomainMismatchNotice',
        '@codeware/apps/cms/components/admin/DemoLoginBanner'
      ],
      graphics: {
        Icon: '@codeware/apps/cms/components/Icon.client',
        Logo: '@codeware/apps/cms/components/Logo.client'
      },
      Nav: '@codeware/apps/cms/components/admin/AdminNavWrapper',
      providers: [
        '@codeware/apps/cms/components/admin/palette/PaletteProvider.client'
      ],
      views: {
        dashboard: {
          Component:
            '@codeware/apps/cms/components/admin/dashboard/AdminDashboardView'
        },
        // The guide that applies a starter site to an empty workspace
        firstSite: {
          Component:
            '@codeware/apps/cms/components/admin/first-site/FirstSiteView',
          path: '/first-site'
        },
        // Its own route rather than a field: a platform theme has no row to
        // hang one off, and what the view offers is a fork, not an edit
        themeLibrary: {
          Component:
            '@codeware/apps/cms/components/admin/theme-library/ThemeLibraryView',
          path: '/theme-library'
        }
      }
    },
    livePreview: {
      breakpoints: [
        { label: 'Mobile', name: 'mobile', width: 375, height: 667 },
        { label: 'Tablet', name: 'tablet', width: 768, height: 1024 },
        { label: 'Desktop', name: 'desktop', width: 1440, height: 900 }
      ],
      collections: ['docs', 'pages', 'posts', 'tours'],
      url: ({ data, collectionConfig, locale, req }) => {
        // Docs live at their path and are cms only, so the host has no
        // headless address for them
        if (collectionConfig?.slug === 'docs') {
          return env.APP_MODE.type === 'host' || !data.path
            ? null
            : `/api/preview?redirect=${encodeURIComponent(docsUrl(data.path))}`;
        }
        // The host previews only a tenant served by headless, on its origin
        if (env.APP_MODE.type === 'host') {
          return HEADLESS_LIVE_PREVIEW
            ? headlessPreviewUrl({
                collection: collectionConfig?.slug,
                data,
                locale: locale.code,
                req
              })
            : null;
        }
        // Pages live at the root, other collections below their own slug
        const prefix =
          collectionConfig?.slug === 'pages'
            ? ''
            : `/${collectionConfig?.slug}`;
        const sitePath = `${prefix}/${data.slug}?locale=${locale.code}`;
        return `/api/preview?redirect=${encodeURIComponent(sitePath)}`;
      }
    }
  },
  // Declare blocks globally and reference then by slug elsewhere
  // https://payloadcms.com/docs/fields/blocks#block-references
  blocks: [
    aboutBlock,
    alertBlock,
    blockGalleryBlock,
    calloutBlock,
    cardBlock,
    codeBlock,
    comingSoonBlock,
    contentBlock,
    customComponentBlock,
    featureCardsBlock,
    featureSectionBlock,
    fileAreaBlock,
    formBlock,
    galleryBlock,
    heroBlock,
    imageBlock,
    mermaidBlock,
    pillListBlock,
    postsBlock,
    reusableContentBlock,
    showcaseBlock,
    socialMediaBlock,
    spacingBlock,
    testimonialBlock,
    themeStudioBlock,
    toursBlock
  ],
  collections,
  cors:
    env.CORS_URLS === '*'
      ? '*'
      : [
          env.FLY_URL ?? '', // Always allow the app's own Fly URL
          ...env.CORS_URLS.split(',')
        ].filter(Boolean),
  csrf: env.CSRF_URLS ? env.CSRF_URLS.split(',').filter(Boolean) : undefined,
  db: postgresAdapter({
    pool: {
      connectionString: env.DATABASE_URL,
      max: env.DATABASE_POOL_MAX,
      // A small pool can starve: a write holds a client for its transaction
      // while a hook's query waits for another. Waiting ends in an error,
      // which rolls the write back, instead of a process that hangs for good
      connectionTimeoutMillis: 10_000,
      // Lets the OS notice a peer that died without closing an idle socket:
      // the client errors and the pool drops it. A socket with a query in
      // flight is left to TCP's retries, which take minutes. A client that
      // errors while checked out is reported by the pool error guard in
      // `onInit`, its query fails and the pool drops the client on release. No query
      // timeout: a timed-out client inside a Drizzle transaction goes back
      // to the pool still stuck
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000
    },
    schemaName: env.DATABASE_SCHEMA,
    migrationDir: path.resolve(dirname, 'migrations'),
    // The docs search's trigram fallback; also created by its migration
    extensions: ['pg_trgm'],
    afterSchemaInit: [docsSearchSchema],
    // Ensure db push is disabled during build-time
    push: env.DISABLE_DB_PUSH === false && env.NX_RUN_TARGET !== 'build',
    // Installed on dev boots only; records nothing until started from
    // /api/perf-stats, so it costs a no-op call per query until then
    ...(env.DEPLOY_ENV === 'development' ? { logger: queryStatsLogger } : {})
  }),
  editor: defaultLexical,
  // Outermost, so the text part is on the message every wrapper below sees
  email:
    emailAdapter && withTextPart(withSubmissionDeliveryTracking(emailAdapter)),
  endpoints: [
    createLegalPageEndpoint,
    firstSiteEndpoint,
    domainDnsComparisonEndpoint,
    formSubmissionsExportEndpoint,
    formSubmissionsReadEndpoint,
    paletteSearchEndpoint,
    perfStatsEndpoint,
    platformDomainCertificateEndpoint,
    platformMachineRestartEndpoint,
    previewDocEndpoint,
    siteStatsEndpoint,
    siteStatsAccountEndpoint,
    tenantConfigEndpoint,
    tenantDomainCertificateEndpoint,
    tenantInfisicalStatusEndpoint,
    tenantMachineRestartEndpoint,
    tourImportEndpoint,
    tourSignupsAnonymizeEndpoint,
    tourSignupsExportEndpoint,
    tourSignupsReorderEndpoint
  ],
  jobs: {
    // `/api/payload-jobs/run` and `handle-schedules` run every queue with
    // access overridden, and Payload adds them after every plugin, so neither
    // TOTP wrapper sees them. The deployment runs its own queues; a person
    // running them is a system user who has completed the second factor
    access: {
      run: ({ req: { user } }) =>
        hasRole(user, 'system-user') && !isSecondFactorPending(user)
    },
    tasks: [
      withJobScope(anonymizeTourSignupsTask),
      withJobScope(buildCustomComponentTask),
      // Only the host schedules it, on a queue only the host runs
      withJobScope(
        env.APP_MODE.type === 'host'
          ? {
              ...cleanUpIdleWorkspacesTask,
              schedule: [{ cron: '0 3 * * *', queue: 'host-nightly' }]
            }
          : cleanUpIdleWorkspacesTask
      ),
      withJobScope(deleteExpiredFormSubmissionsTask),
      // The host in production and preview; the task checks again, and runs
      // once a night between 03:00 and 06:00 in Stockholm
      withJobScope(
        runsShowcaseReset(env)
          ? {
              ...resetShowcasesTask,
              schedule: [
                { cron: SHOWCASE_RESET_SCHEDULE_CRON, queue: 'host-nightly' }
              ]
            }
          : resetShowcasesTask
      )
    ],
    // Scheduling only queues the job; something has to run the queue. The
    // component queue has one consumer, the recovery pass in `onInit`, which
    // runs builds one at a time in the build turn: a cron here would run a
    // second build beside it, and each holds a few hundred MB
    // `host-nightly` holds jobs only the host may run, so a tenant app on the
    // shared `nightly` queue can never claim them
    autoRun: serves
      ? [
          { cron: '5 3 * * *', queue: 'nightly', limit: 10 },
          ...(env.APP_MODE.type === 'host'
            ? // Also the showcase reset's catch-up when its own tick is
              // missed, so keep it inside 03:00–06:00 in Stockholm
              [{ cron: '10 3 * * *', queue: 'host-nightly', limit: 10 }]
            : []),
          ...(runsShowcaseReset(env)
            ? [
                {
                  cron: SHOWCASE_RESET_RUN_CRON,
                  queue: 'host-nightly',
                  limit: 10
                }
              ]
            : [])
        ]
      : [],
    deleteJobOnComplete: true
  },
  plugins: [
    ...getPlugins(env, {
      access: {
        read: userOrApiKeyAccess(),
        readEditorsOnly: userOrApiKeyAccess({ editorsOnly: true }),
        write: userOnlyAccess()
      }
    }),
    // Last: both wrap the access of every collection before them
    ...getTotpPlugins()
  ],
  // A refused signup is an answer, not a fault: log the message and skip the
  // stack. The key is `SignupRefusedError`'s own name, so every other
  // `APIError` still logs in full.
  loggingLevels: { SignupRefused: 'info' } as Parameters<
    typeof buildConfig
  >[0]['loggingLevels'],
  secret: env.PAYLOAD_SECRET_KEY,
  // 25 MB covers an image, a document and a short audio file, and stops an
  // upload large enough to exhaust a 1 GB machine from being attempted at all.
  // Aborted rather than cut off: without it a larger file is stored truncated
  // and the upload still reports success
  upload: {
    abortOnLimit: true,
    safeFileNames: true,
    limits: { fileSize: 25 * 1024 * 1024 }
  },
  // i18n support
  i18n: {
    fallbackLanguage: 'en',
    supportedLanguages: { en, sv },
    translations: customTranslations
  },
  localization: {
    locales: [
      {
        label: {
          en: 'English',
          sv: 'Engelska'
        },
        code: 'en'
      },
      {
        label: {
          en: 'Swedish',
          sv: 'Svenska'
        },
        code: 'sv'
      }
    ],
    defaultLocale: 'en',
    fallback: true,
    // Filter available locales based on current tenant.
    // Payload calls this several times per render, so the lookup is cached on
    // the request context to keep it to a single query.
    filterAvailableLocales: async ({ req, locales }) => {
      const tenantId = getTenantFromCookie(req.headers, 'text');
      if (tenantId) {
        const key = `availableLocalesTenant:${tenantId}`;
        // `context` is typed as required but treated as optional elsewhere,
        // and skipping the cache is harmless — only fall back to it
        const context = req.context as Record<string, unknown> | undefined;
        let lookup = context?.[key] as Promise<Tenant | null> | undefined;

        if (!lookup) {
          lookup = req.payload
            .findByID({ id: tenantId, collection: 'tenants', req })
            .catch((error) => {
              // Never leave a rejected promise cached for the rest of the request
              if (context) {
                delete context[key];
              }
              throw error;
            });
          if (context) {
            context[key] = lookup;
          }
        }

        const tenant = await lookup;
        if (tenant && tenant.supportedLocales.length) {
          return locales.filter((locale) => {
            return tenant.supportedLocales.map(String).includes(locale.code);
          });
        }
      }
      return locales;
    }
  },
  // Act when Payload is initialized (after db connection, migrations, etc. are done)
  onInit: async (payload) => {
    if (env.NX_RUN_TARGET === 'build') {
      payload.logger.info(
        'Payload onInit skipped during build to prevent side effects'
      );
      return;
    }

    payload.logger.info(`Using ${payload.db.name} database adapter`);

    // Before anything checks a client out, so the health check can name
    // every holder of a full pool, and no checkout gets a client that slept
    // through a machine suspend, and a client's socket error is reported
    // instead of thrown uncaught
    installPoolErrorGuard(payload.db.pool, (poolError) => {
      const { error, state, code, host, port, holder } = poolError;
      const socket = host ? `${host}:${port ?? '?'}` : 'an unknown socket';
      payload.logger.warn(
        `Pool client socket error (${state}) on ${socket}: ${code ? `${code} ` : ''}${error.message}`
      );
      Sentry.captureException(error, {
        level: 'warning',
        tags: { 'pool.error': state },
        extra: { code, host, port, holder }
      });
    });
    installPoolHolders(payload.db.pool);
    installStaleClientGuard(payload.db.pool);

    if (env.APP_MODE.type === 'host') {
      payload.logger.info('Running in host mode');
    } else {
      payload.logger.info(`Running as ${env.APP_MODE.tenantId} in tenant mode`);
    }

    // Before anything generates a link or answers an origin: a custom domain
    // lives in the database, so it cannot be known when the config above is
    // built. Platform first — it is the host app's own identity, ahead of
    // any tenant-scoped domain
    await adoptPlatformDomains(payload);
    await adoptTenantDomains(payload);
    await collectHeadlessPreviewOrigins(payload);

    if (env.EMAIL?.smtp) {
      const { host, pass, user } = env.EMAIL.smtp;

      // A half-configured pair connects unauthenticated and every send is
      // then rejected by the relay — true but baffling from the error alone,
      // so say which half is missing while the cause is still obvious
      if (Boolean(user) !== Boolean(pass)) {
        payload.logger.warn(
          `[email] Only SMTP_${user ? 'USERNAME' : 'PASSWORD'} is set — both are needed to authenticate, so mail to ${host} is being sent unauthenticated and will likely be rejected`
        );
      }

      payload.logger.info(
        `Using SMTP email adapter (${host}${user && pass ? ', authenticated' : ''})`
      );
    }
    if (!env.EMAIL) {
      // Nothing configured does not mean nothing sends: in development
      // `getEmailAdapter` still hands back an on-demand Ethereal inbox, so
      // ask the resolved adapter what it is rather than re-deriving that rule
      // here, where the two would drift apart
      payload.logger.info(
        payload.email?.name === 'ethereal-fallback'
          ? 'No email configured — using an on-demand Ethereal inbox, a preview link is logged per message'
          : 'Email is disabled'
      );
    }

    // What the app runs for mail, for the desk: Infisical shows only what was
    // intended. A serving process only, so a script leaves the row alone
    if (serves) {
      const smtp = env.EMAIL?.smtp;
      // The desk shows the sender read at boot
      const sender = emailAdapter
        ? formatPlatformSender(await getPlatformSender(payload), env.APP_NAME)
        : null;
      await recordMailState(payload, {
        enabled: Boolean(emailAdapter),
        relayHost: smtp?.host ?? null,
        relayPort: smtp?.port ?? null,
        sender
      });
    }

    // What guards the public submit endpoints, said out loud at boot: the
    // difference between three gates and two is invisible from the page
    if (env.HUMAN_CHECK) {
      payload.logger.info(
        'Form submissions are checked by Turnstile, a hidden field and the clock'
      );
    } else {
      payload.logger.info(
        'Form submissions are checked by a hidden field and the clock — no Turnstile key is configured'
      );
    }
    if (env.HUMAN_CHECK_MISSING) {
      payload.logger.warn(
        `[human-check] Only one Turnstile key is set${env.HUMAN_CHECK_SOURCE ? ` in ${env.HUMAN_CHECK_SOURCE}` : ''} — ${env.HUMAN_CHECK_MISSING} is missing, so the pair is ignored and no widget is drawn`
      );
    }

    payload.logger.info('Payload is ready');

    // Platform content, not seed data: every environment, production too, and
    // `SEED_SOURCE=off` doesn't stop it. Logs and never throws
    if (env.APP_MODE.type === 'host') {
      await applyPlatformFaq(payload);
    }

    // Run seeding for app cms host, on demand via cli or for tenants in development
    const seeds =
      env.APP_MODE.type === 'host' ||
      env.NX_RUN_TARGET === 'seed' ||
      (env.APP_MODE.type === 'tenant' && env.DEPLOY_ENV === 'development');
    if (!seeds && env.APP_MODE.type === 'tenant') {
      payload.logger.info(
        'Skipping seeding for tenant mode in non-development environment'
      );
    }

    await bootSeed({
      // A serving preview answers its health checks while it seeds
      background: serves && env.DEPLOY_ENV === 'preview',
      logger: payload.logger,
      seed: seeds
        ? () =>
            seed({
              environment: env.DEPLOY_ENV,
              password: env.SEED_PASSWORD,
              payload,
              remoteDataUrl: env.SEED_DATA_URL,
              source: env.SEED_SOURCE,
              strategy: env.SEED_STRATEGY
            })
        : undefined,
      // After the seed, also one in the background, so nothing is queued
      // while it runs
      afterSeed: () => {
        if (!serves) {
          return;
        }
        const recover = (boot: boolean) =>
          inDetachedScope({ job: 'recover-component-builds' }, () =>
            recoverComponentBuilds(payload, { boot })
          );
        // Not awaited: builds may take a while and the server should come up
        void recover(true);
        setInterval(() => void recover(false), REQUEUE_INTERVAL_MS).unref();
      }
    });
  },
  // Generate types and schemas
  typescript: {
    outputFile: path.resolve(
      dirname,
      '../../..',
      'libs/shared/util/payload-types/src/lib/payload-types.ts'
    )
  },
  graphQL: {
    disable: true,
    schemaOutputFile: path.resolve(dirname, 'generated', 'schema.graphql')
  },
  // Misc
  debug: env.LOG_LEVEL === 'debug',
  telemetry: false,
  sharp,
  // Capture Payload errors in Sentry (same as payload sentry plugin brings)
  hooks: {
    afterError: [
      async ({
        collection,
        error,
        req: { headers, payload, user },
        result
      }) => {
        const status =
          'status' in error && typeof error.status === 'number'
            ? error.status
            : 500;

        const refusedByCsrf = isRefusedByCsrf({
          status,
          headers,
          csrf: payload.config.csrf,
          cookiePrefix: payload.config.cookiePrefix
        });

        // Capture server errors (500+) and session cookies refused by the CSRF check
        if (status >= 500 || refusedByCsrf) {
          const email = isUser(user) ? user.email : 'n/a';
          const tenant_slug = isTenant(user) ? user.slug : '';
          const context: Sentry.ExclusiveEventHintOrCaptureContext = {
            ...(refusedByCsrf && { tags: { refusal: 'csrf-origin' } }),
            extra: {
              errorCollectionSlug: collection?.slug,
              ...(refusedByCsrf && {
                refusedOrigin: headers?.get('Origin') ?? '(none)',
                secFetchSite: headers?.get('Sec-Fetch-Site') ?? '(none)'
              })
            },
            ...(user && {
              user: {
                id: user.id,
                collection: user.collection,
                name: user.name,
                email,
                tenant_slug
              }
            })
          };

          const eventId = Sentry.captureException(error, context);

          if (env.LOG_LEVEL === 'debug') {
            payload.logger.info(
              `Captured Payload exception ${eventId} to Sentry: ${error.message}`
            );
          }
        }

        // Production minifies class names, so Payload drops a refusal's message
        const response = keepRefusalMessage({
          error,
          result,
          debug: payload.config.debug
        });
        if (response) {
          return { response };
        }
      }
    ]
  }
}).then(followAdoptedDomains);
