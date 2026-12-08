import { PASSWORD_MIN_LENGTH } from '@codeware/app-cms/util/definitions';
import { coerceBoolean, withEnvVars } from '@codeware/shared/util/zod';
import { z } from 'zod';

import { S3StorageSchema } from './s3-storage.schema';
import { SeedSourceSchema } from './seed-source.schema';
import { SeedStrategySchema } from './seed-strategy.schema';
import { SendGridSchema } from './sendgrid.schema';
import { SentrySchema } from './sentry.schema';
import { SiteGateSchema } from './site-gate.schema';
import { SmtpSchema } from './smtp.schema';
import { TurnstileSchema } from './turnstile.schema';

type AppModeCommon = {
  /** Fully qualified URL to the cms app */
  serverURL: string;
};
type AppModeHost = AppModeCommon & {
  type: 'host';
  /** Accepted request signature secrets, active secret first */
  signatureSecrets: Array<string>;
};
type AppModeTenant = AppModeCommon & {
  type: 'tenant';
  apiKey: string;
  tenantId: string;
};

/**
 * Environment base schema with environment variable lookup.
 */
export const EnvSchema = withEnvVars(
  z
    .object({
      // Environment (injected by deployment action)
      APP_NAME: z.string().describe('Name of the application'),
      DEPLOY_ENV: z.enum(['development', 'preview', 'production']),
      FLY_URL: z.string().describe('Auto-generated Fly.io app URL'),
      PR_NUMBER: z.string().describe('Number of the pull request'),

      // Licensed typefaces. Both absent is the safe state: no base means no
      // face is written, and no allowlist means no site is entitled to one.
      FONT_ASSETS_BASE_URL: z
        .string()
        .optional()
        .describe('Where the platform serves its own font files from'),
      RESTRICTED_FONTS: z
        .string()
        .optional()
        .describe(
          'Comma-separated ids of the licensed typefaces this deployment may embed'
        ),

      // Build metadata (injected as Docker build args on deploy; absent in dev)
      APP_SHA: z.string().optional().describe('Commit sha of the build'),
      APP_BUILD_TIME: z
        .string()
        .optional()
        .describe('ISO timestamp when the image was built'),

      // Tenant deployment (optional - only present when deployed for a specific tenant)
      TENANT_ID: z
        .string()
        .optional()
        .describe('Tenant identifier for site deployments'),
      PAYLOAD_API_KEY: z
        .string()
        .optional()
        .describe('Tenant API key for site deployments'),

      // Applied by Next.js
      NODE_ENV: z
        .enum(['development', 'production', 'test'])
        .default('development'),

      // How many submissions one address may send to a public endpoint in ten
      // minutes. Generous on purpose — a mobile carrier can put a whole city
      // behind a few addresses, and a tour going on sale is a rush of honest
      // signups. Raised further for e2e, where every request shares one address
      HUMAN_CHECK_RATE_LIMIT: z.coerce
        .number()
        .int()
        .positive()
        .default(60)
        .describe('Submissions allowed per address, per endpoint'),
      // Set by the env loader alone, never as a secret: the folder the
      // Turnstile pair came from, for the half-pair warning at boot
      HUMAN_CHECK_SOURCE: z
        .string()
        .optional()
        .describe('Where the loader took the Turnstile pair from'),

      // Payload configuration
      CORS_URLS: z
        .string()
        .or(z.literal('*'))
        .default('*')
        .describe('List of allowed URLs for CORS'),
      CSRF_URLS: z
        .string()
        .default('')
        .describe(
          'List of allowed URLs to accept cookie-based authentication from'
        ),
      DATABASE_URL: z
        .string()
        .min(1, { message: 'DATABASE_URL is required' })
        .describe('Database connection string including database name'),
      DATABASE_SCHEMA: z
        .string()
        .min(1)
        .describe('Database schema name for Payload tables'),
      // Small on purpose: every machine has its own pool against one
      // database, and a burst wakes every machine. The adapter keeps one
      // client for its reconnect listener, so the rest serve queries and a
      // pool of 1 would serve none. Blank means not set
      DATABASE_POOL_MAX: z.preprocess(
        (value) => (value === '' ? undefined : value),
        z.coerce
          .number()
          .int()
          .min(2)
          .default(4)
          .describe('Postgres connections per process')
      ),
      // Migrations need a session, so they take this when the runtime
      // connects through a transaction pooler. Blank or unset, they use
      // DATABASE_URL
      DIRECT_DATABASE_URL: z.preprocess(
        (value) => (value === '' ? undefined : value),
        z
          .string()
          .min(1)
          .optional()
          .describe('Direct database connection string, for migrations')
      ),
      LOG_LEVEL: z
        .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
        .default('info'),
      PAYLOAD_SECRET_KEY: z
        .string()
        .min(1, { message: 'PAYLOAD_SECRET_KEY is required' })
        .describe('Payload secret key'),
      PAYLOAD_URL: z
        .string()
        .optional()
        .default('http://localhost:3000')
        .describe('Fallback URL to the Payload CMS instance'),

      // Local media storage, unused when S3 is configured. Relative to
      // apps/cms; e2e sets its own so its uploads never meet development's
      MEDIA_DIR: z
        .string()
        .min(1)
        .optional()
        .default('public')
        .describe('Directory media and stock media are written to'),

      // Api key request verification
      SIGNATURE_SECRET: z
        .string()
        .optional()
        .describe('Secret key for API request signatures'),
      SIGNATURE_SECRET_PREVIOUS: z
        .string()
        .optional()
        .describe(
          'Previous signature secret, kept valid while clients roll over to a new one'
        ),

      // Seed configuration
      SEED_DATA_URL: z
        .string()
        .optional()
        .describe('URL to public seed data files'),
      SEED_SOURCE: SeedSourceSchema.default('local'),
      SEED_STRATEGY: SeedStrategySchema.default('delta'),
      // The seeded users' password in preview, a secret since preview urls
      // are public; development always seeds `dev`. Blank means not set
      SEED_PASSWORD: z.preprocess(
        (value) => (value === '' ? undefined : value),
        z
          .string()
          .min(PASSWORD_MIN_LENGTH)
          .optional()
          .describe('Password the seeded users get in preview')
      ),

      // Where the component build toolchain lives; found by walking up from
      // the working directory when absent
      COMPONENT_TOOLCHAIN_ROOT: z
        .string()
        .min(1)
        .optional()
        .describe(
          'Workspace root holding node_modules, tsconfig.base.json and the component kit'
        ),

      // On a showcase tenant app every email goes here instead of to its real
      // recipients, so nothing a visitor types reaches a person
      SHOWCASE_MAIL_SINK: z
        .string()
        .email()
        .optional()
        .default('showcase@cdwr.io')
        .describe('Mailbox every email of a showcase tenant app is sent to'),

      // Site statistics are collected only when set
      UMAMI_URL: z
        .string()
        .url()
        .optional()
        .describe('Base URL of the Umami instance site statistics go to'),

      // A separate build service takes over component builds when set; the
      // local toolchain is used when absent
      BUILDER_URL: z
        .string()
        .url()
        .optional()
        .describe('Base URL of the component build service'),
      BUILDER_TOKEN: z
        .string()
        .min(1)
        .optional()
        .describe('Bearer token the component build service expects'),

      // Content Security Policy. Off sends the full policy report-only, with
      // only framing, plugins, base uri and form targets enforced
      CSP_ENFORCE: coerceBoolean(false).describe(
        'Enforce the full Content Security Policy instead of reporting it'
      ),

      // Lets the seeded `@local.dev` users skip TOTP enrolment, so `nx dev cms`,
      // the e2e suite and a preview start signed in. Never production
      TOTP_EXEMPT_SEEDED_USERS: coerceBoolean(false).describe(
        'Exempt the seeded @local.dev users from TOTP enrolment (development, or preview with SEED_PASSWORD)'
      ),

      // Internal
      DISABLE_DB_PUSH: coerceBoolean(false).describe(
        'Disable database schema push in development'
      ),
      DISABLE_DOMAIN_ADOPTION: coerceBoolean(false).describe(
        "Skip taking a database-stored domain as the app's own url at boot — cors/csrf still accept it as an origin — the break-glass escape hatch when a stored domain stops working"
      ),
      PAYLOAD_SCRIPT: coerceBoolean(false).describe(
        'Set by a script that boots Payload against a database, so the config leaves what only a serving process should do: running and recovering queued jobs'
      ),
      NX_TASK_TARGET_TARGET: z
        .enum([
          'build',
          'dev',
          'gen',
          'lint',
          'payload',
          'reset-db',
          'seed',
          'serve',
          'test',
          'verify'
        ])
        .or(z.literal(''))
        .default('')
        .describe('NX environment variable set to the project target that run')
    })
    // S3 storage is optional
    .merge(S3StorageSchema.partial())
    // SendGrid is optional
    .merge(SendGridSchema.partial())
    // Sentry is optional
    .merge(SentrySchema.partial())
    // The site gate is optional — without a password the site is public
    .merge(SiteGateSchema.partial())
    .merge(SmtpSchema.partial())
    // Turnstile is optional — a site without it still has the honeypot
    .merge(TurnstileSchema.partial())
    // SIGNATURE_SECRET is required for non-tenant deployments (CMS host)
    .refine(
      (data) => {
        if (!data.TENANT_ID && !data.SIGNATURE_SECRET) {
          return false;
        }
        return true;
      },
      {
        message:
          'SIGNATURE_SECRET is required for CMS host (TENANT_ID is not specified)',
        path: ['SIGNATURE_SECRET']
      }
    )
    // The development password is public, so the exemption reaches preview
    // only where the seeded password is a secret, and never production. The
    // seed must run on every boot there too, since it is what writes that
    // secret over an older database's public password
    .refine(
      (data) =>
        !data.TOTP_EXEMPT_SEEDED_USERS ||
        data.DEPLOY_ENV === 'development' ||
        (data.DEPLOY_ENV === 'preview' &&
          Boolean(data.SEED_PASSWORD) &&
          data.SEED_SOURCE !== 'off' &&
          data.SEED_STRATEGY === 'delta'),
      {
        message:
          'TOTP_EXEMPT_SEEDED_USERS is only allowed in development, or in preview with SEED_PASSWORD set and the seed running (SEED_SOURCE not off, SEED_STRATEGY delta)',
        path: ['TOTP_EXEMPT_SEEDED_USERS']
      }
    )
    // The build service refuses every request without its token
    .refine((data) => !data.BUILDER_URL || Boolean(data.BUILDER_TOKEN), {
      message: 'BUILDER_TOKEN is required when BUILDER_URL is set',
      path: ['BUILDER_TOKEN']
    })
    // PAYLOAD_API_KEY is required for tenant deployments
    .refine(
      (data) => {
        if (data.DEPLOY_ENV === 'development') {
          // In development, PAYLOAD_API_KEY is optional since it can be resolved from seed data
          return true;
        }
        if (data.TENANT_ID && !data.PAYLOAD_API_KEY) {
          return false;
        }
        return true;
      },
      {
        message:
          'PAYLOAD_API_KEY is required for tenant mode (TENANT_ID is specified)',
        path: ['PAYLOAD_API_KEY']
      }
    )
).transform(
  // Transform environment variables to internal and structured format
  ({
    APP_NAME,
    SMTP_FROM_ADDRESS,
    SMTP_FROM_NAME,
    SMTP_HOST,
    SMTP_PORT,
    SMTP_USERNAME,
    SMTP_PASSWORD,
    FLY_URL,
    FONT_ASSETS_BASE_URL,
    NX_TASK_TARGET_TARGET,
    PAYLOAD_API_KEY,
    PAYLOAD_URL,
    RESTRICTED_FONTS,
    S3_ACCESS_KEY_ID,
    S3_BUCKET,
    S3_ENDPOINT,
    S3_FORCE_PATH_STYLE,
    S3_REGION,
    S3_SECRET_ACCESS_KEY,
    SENDGRID_API_KEY,
    SENDGRID_FROM_ADDRESS,
    SENDGRID_FROM_NAME,
    SENTRY_DSN,
    SENTRY_ORG,
    SENTRY_RELEASE,
    SIGNATURE_SECRET,
    SIGNATURE_SECRET_PREVIOUS,
    SITE_GATE_PASSWORD,
    TENANT_ID,
    TURNSTILE_SECRET_KEY,
    TURNSTILE_SITE_KEY,
    ...env
  }) => ({
    ...env,
    // Pulled out above for the SMTP sender name; the schema still exposes it
    APP_NAME,
    /**
     * How the cms app is configured and running.
     * Either as cms host (`host`) or tenant-scoped client (`tenant`).
     */
    APP_MODE: TENANT_ID
      ? ({
          type: 'tenant',
          serverURL: FLY_URL || PAYLOAD_URL,
          apiKey: PAYLOAD_API_KEY ?? '', // guarded by related refine above
          tenantId: TENANT_ID
        } satisfies AppModeTenant)
      : ({
          type: 'host',
          serverURL: FLY_URL || PAYLOAD_URL,
          signatureSecrets: [
            SIGNATURE_SECRET ?? '', // guarded by related refine above
            ...(SIGNATURE_SECRET_PREVIOUS ? [SIGNATURE_SECRET_PREVIOUS] : [])
          ]
        } satisfies AppModeHost),
    // Expose Fly url for e.g. dynamic cors configuration
    FLY_URL,
    FONT_ASSETS_BASE_URL,
    /**
     * The licensed typefaces this deployment's site may embed.
     *
     * The font licence permits embedding only on sites the licensee owns or
     * controls, so the entitlement belongs to the *site being served* rather
     * than to whoever authored the theme — an admin gate cannot express that.
     *
     * Which site is settled by where the secret lives: set it under
     * `/tenants/<tenant>/apps/cms/` and it reaches that deployment and no
     * other. Named per font because each licence covers one typeface on its
     * own terms. Passed through raw — `entitledFonts` reads it.
     */
    RESTRICTED_FONTS,
    // Rename to declarative variable for easier use in codebase
    NX_RUN_TARGET: NX_TASK_TARGET_TARGET ?? '',
    // Transform to storage object if S3 access key id is provided
    S3_STORAGE: S3_ACCESS_KEY_ID
      ? {
          bucket: String(S3_BUCKET),
          endpoint: String(S3_ENDPOINT),
          forcePathStyle: S3_FORCE_PATH_STYLE ?? false,
          region: String(S3_REGION),
          credentials: {
            accessKeyId: S3_ACCESS_KEY_ID,
            secretAccessKey: String(S3_SECRET_ACCESS_KEY)
          }
        }
      : undefined,
    EMAIL:
      // Transform to sendgrid object if sendgrid api key is provided
      SENDGRID_API_KEY
        ? {
            sendgrid: {
              apiKey: SENDGRID_API_KEY,
              // Falling back rather than stringifying: the address is optional
              // in the schema, and `String(undefined)` would put the literal
              // 'undefined' in the From header instead of leaving it empty for
              // the sender fallback to notice
              defaultFromAddress: SENDGRID_FROM_ADDRESS || '',
              defaultFromName: SENDGRID_FROM_NAME || APP_NAME
            }
          }
        : // A local mail catcher takes precedence over nothing being
          // configured at all. Both host and a usable port are required — a
          // half-configured catcher would fail on every send instead of
          // falling through to the development-only on-demand fallback below.
          SMTP_HOST && Number.isFinite(Number(SMTP_PORT))
          ? {
              smtp: {
                // Falling back rather than stringifying: `String(undefined)`
                // would put the literal 'undefined' in the From header
                defaultFromAddress: SMTP_FROM_ADDRESS || 'no-reply@localhost',
                defaultFromName: SMTP_FROM_NAME || APP_NAME,
                host: SMTP_HOST,
                port: Number(SMTP_PORT),
                // Authenticating still needs both — the adapter checks that —
                // but a lone one is passed through rather than dropped, so the
                // boot log can name the half-configured pair. Dropping it here
                // would leave a typo looking exactly like a catcher, and the
                // relay would then reject every send for no visible reason.
                user: SMTP_USERNAME,
                pass: SMTP_PASSWORD
              }
            }
          : undefined,
    SENTRY:
      SENTRY_DSN && SENTRY_ORG
        ? {
            dsn: SENTRY_DSN,
            org: SENTRY_ORG,
            release: SENTRY_RELEASE
          }
        : undefined,
    /**
     * Turnstile, when both halves of the pair are configured.
     *
     * Both or neither: a site key with no secret renders a widget nothing
     * checks, and a secret with no site key rejects every submission because
     * no token was ever collected.
     */
    HUMAN_CHECK:
      TURNSTILE_SITE_KEY && TURNSTILE_SECRET_KEY
        ? {
            siteKey: TURNSTILE_SITE_KEY,
            secretKey: TURNSTILE_SECRET_KEY
          }
        : undefined,
    /**
     * The half that is missing, when only one was configured.
     *
     * A lone key is ignored rather than half-used, and the boot log says so —
     * a typo in a secret name would otherwise leave a widget on the page that
     * nothing verifies, which is worse than no widget at all. Refusing to
     * start was the other option, and it turns a typo into an outage.
     */
    HUMAN_CHECK_MISSING: TURNSTILE_SITE_KEY
      ? TURNSTILE_SECRET_KEY
        ? undefined
        : 'TURNSTILE_SECRET_KEY'
      : TURNSTILE_SECRET_KEY
        ? 'TURNSTILE_SITE_KEY'
        : undefined,
    /**
     * The whole-site gate, when this tenant and environment has a password.
     *
     * Undefined means the site is public. The proxy reads `process.env`
     * directly rather than this, since it runs before the loader's shape
     * exists — this is what the gate page and its route handler read.
     */
    SITE_GATE: SITE_GATE_PASSWORD ? { password: SITE_GATE_PASSWORD } : undefined
  })
);

export type Env = z.infer<typeof EnvSchema>;
