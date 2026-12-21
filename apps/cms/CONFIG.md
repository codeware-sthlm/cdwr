# cms configuration

Where each kind of cms config lives, and how it reaches the host cms, a tenant cms and a headless app.

You need access to the platform's Infisical project to read the folders named here. How to run the cms with its dev secrets is in [Run the cms locally](DEVELOPMENT.md).

## Where config lives

An env variable reaches a tenant app only on its deploy. A platform-wide change in env would mean touching every tenant's folder and redeploying every app, so config lives by kind:

| Kind                      | Where                                                                              | Examples                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Secret                    | env, from Infisical; Payload never stores it                                       | `DATABASE_URL`, `PAYLOAD_SECRET_KEY`, `SMTP_PASSWORD`, `TURNSTILE_SECRET_KEY`, `SENTRY_DSN` |
| Boot or infrastructure    | env: read before Payload is up, built into its config, or paired with a credential | `TENANT_ID`, `DATABASE_SCHEMA`, `S3_*`, `SMTP_HOST`, `CORS_URLS`, `LOG_LEVEL`, `UMAMI_URL`  |
| Platform-wide, not secret | platform settings (`platform-settings`, one row, admin only)                       | `emailName`, `emailAddress`, `showcaseMailSink`; planned: the human-check rate limit        |
| Per site, not secret      | the workspace (Tenants), admin only unless it is clearly the editor's              | `mailSender`, `restrictedFonts`                                                             |

A workspace's own mail sender, `mailSender`, is described in [Architecture](../../ARCHITECTURE.md#a-workspaces-mail-sender).

### Reading a value from Payload

A value in Payload is read when it is used, so a change applies without a deploy or a restart. Where it is read on every send or request, a short in-process cache sits in front of it.

The read runs outside the request's transaction. A failed read is logged and falls back to a safe default: it never throws on a send or a request.

### Moving a value out of env

1. Add the field, with today's value as its default.
2. Read the field where the variable was read.
3. Drop the variable from the env schema.
4. Carry over by hand any value set in an Infisical tenant folder. A migration only sees the release machine's env, never a tenant folder.
5. Delete the keys left in Infisical. This is a hand-off.

### Values a site renders with

A workspace value that its site renders with needs no read of its own. It comes with the tenant that the site's API key authenticates as: the cms site reads it from its tenant config, and headless from the `tenant-config` response it already loads.

`restrictedFonts` is one: the licensed typefaces a workspace's sites may embed.

- Only a system user may set it.
- Its field-level read rule hides it from editors, who can otherwise read their own workspace.
- Payload's API-key strategy reads the tenant with `overrideAccess`, so the site still gets it.
- No tenant config, or no value, means no licensed typeface.

## Shared secrets

The deploy workflow's shared secrets are the Infisical identity that can read everything: `INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET` and `INFISICAL_PROJECT_ID`.

| Deploy                                                       | Gets the shared secrets                                                                                              |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Host app                                                     | Yes, so it can read its folder at boot                                                                               |
| Host app with `"sharedSecrets": "none"` in its `github.json` | No: it runs third-party code (umami)                                                                                 |
| Tenant app                                                   | No: it is public, and gets `/tenants/<tenant>/apps/<app>` pushed, with that folder's imports and references resolved |

`SENTRY_AUTH_TOKEN` is a build argument only and never reaches a machine.

The identity's secret is kept only as the repo secret `INFISICAL_READ_CLIENT_SECRET` of `codeware-sthlm/cdwr`, which no other repo can see. The client id is `INFISICAL_READ_CLIENT_ID` and the project `INFISICAL_PROJECT_ID`. Host apps get the secret as `INFISICAL_CLIENT_SECRET`. `pnpm cdwr agent rotate infisical deploy` rotates it and redeploys every host app that gets it.

A pushed value changes on the app's next deploy or on `cdwr tenant secrets-sync`, not on a plain restart. After you rotate a value that a tenant app imports, dispatch `Fly Deployment` for that app or run `cdwr tenant secrets-sync`.

## Database connections

Each cms process opens a pool of at most `DATABASE_POOL_MAX` connections (default 4). Keep it small: every machine of every cms app pools against the one Supabase database, and a scanner burst wakes them all at once.

Beside the pool, a process opens one more connection once someone opens a page or post in the admin: the collaboration relay's `LISTEN`, which carries who is on a document between the machines (`src/collab/`).

| Variable              | In production                                                                                                                                                          | When it is not set                                                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`        | Supabase's **transaction** pooler (port 6543), so Postgres sees Supavisor's pool size however many machines wake                                                       | Required: the env check refuses to start the cms                                                                         |
| `DIRECT_DATABASE_URL` | The direct connection, which `migrate.mjs` takes at every release since a migration needs a session, and the collaboration relay, since a `LISTEN` needs a session too | The migrations and the relay use `DATABASE_URL`, which is what preview, e2e and local development do: no pooler in front |

Both URLs live in Infisical under `/apps/cms`.

## Headless config

A headless app never reads Infisical: the deploy pushes `/tenants/<tenant>/apps/headless` to it, with that folder's imports resolved, and the app exits at boot when a required variable is missing.

| Where                                               | What                                                                                   |
| --------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `/tenants/<tenant>/apps/headless`                   | `PAYLOAD_API_KEY`, `DEPLOY_ENABLED`, `SITE_GATE_PASSWORD`                              |
| `/apps/headless`, imported                          | `PAYLOAD_URL`, `UMAMI_URL`, `FONT_ASSETS_BASE_URL`, `CSP_ENFORCE`, metadata `env=true` |
| `/apps/cms/signature`, imported by `/apps/headless` | `SIGNATURE_SECRET`                                                                     |
| the deploy                                          | `TENANT_ID`, `DEPLOY_ENV`, Sentry, `PR_NUMBER`                                         |

The imports are references, so a shared value or the signature changes in one place. A tenant folder imports only `/apps/headless`, which imports `/apps/cms/signature` once per environment; Infisical resolves the chain.

Three commands help with the chain:

- `pnpm cdwr tenant provision` creates the tenant's import.
- `pnpm cdwr infisical analysis` names what a tenant still lacks.
- `pnpm cdwr infisical deploy-config` shows what a tenant app gets at deploy, key by key with its source folder.

Sentry's `SENTRY_PROJECT` and `SENTRY_DSN` also live in `/apps/headless`, where the deploy reads them for every tenant app. Give them metadata `env=true` too, or the import pushes them a second time as Fly secrets.

`PAYLOAD_URL` is the host cms. In preview it is `https://cdwr-cms-pr-{PR_NUMBER}.fly.dev`, with braces and no `$`, since Infisical expands `${…}` itself. A headless preview deploys the cms preview beside it (`previewWith` in `apps/headless/github.json`).

## Tenant cms config

A deployed tenant cms (`cdwr-cms-<tenant>`) holds no Infisical credentials either: the deploy pushes `/tenants/<tenant>/apps/cms` to it, with that folder's imports and references resolved. When the pushed values fail the env schema, the app logs the missing key names at boot and stops.

The host cms keeps reading Infisical itself, for what only it does: the Fly and Umami admin integrations (a tenant app answers 404 on the Fly endpoints), the signature, provisioning and migrations.

| Where                                 | What                                                                               |
| ------------------------------------- | ---------------------------------------------------------------------------------- |
| `/tenants/<tenant>/apps/cms`          | `PAYLOAD_API_KEY`, `DEPLOY_ENABLED`, the tenant's own overrides                    |
| `CORS_URLS`, `UMAMI_API_KEY` in there | references to the tenant's `cors`-tagged secrets and `/integrations/umami`         |
| `/tenants/<tenant>`, imported         | the tenant's shared values, as the host-read loader took them                      |
| `/apps/cms`, imported                 | everything the cms shares; not `/apps/cms/signature`, which only the host verifies |
| the deploy                            | `TENANT_ID`, `DEPLOY_ENV`, Sentry                                                  |

`pnpm cdwr tenant provision` creates the imports and references, and `pnpm cdwr infisical analysis` names what a cms tenant still lacks.

- The folder's own secrets win over its imports, and the first import wins over the next, so provision imports `/tenants/<tenant>` before `/apps/cms`.
- A changed `/apps/cms` value reaches tenant apps on their next deploy, not on a restart.
- Local development in tenant mode is unchanged: `.env.local` keeps its Infisical credentials, so the loader reads the folders as before.

## Content Security Policy

The cms sends a Content Security Policy (CSP), built by `@codeware/shared/util/csp` in `apps/cms/src/proxy.ts`. `apps/headless` builds its own in `@codeware/app-headless/feature/security`, from its global request middleware.

Framing, plugins, `base-uri` and form targets are always enforced. The full policy, a per-request nonce with `'strict-dynamic'` for scripts, goes out as `Content-Security-Policy-Report-Only` until `CSP_ENFORCE=true`.

> [!WARNING]
> A new third-party origin has to be added to the policy, or it breaks the site once enforcement is on.

Violations go to Sentry's security endpoint, derived from `SENTRY_DSN`. In Sentry they are issues of type _CSP_; without a DSN, locally, they appear only in the browser console.
