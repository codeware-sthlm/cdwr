# Run the cms locally

Run the cms on your machine, with the seeded content and logins.

You need Node 22, pnpm, Docker and an Infisical login for the dev secrets.

## Start the cms

1. Start the Postgres container when needed:

   ```sh
   pnpm nx dx:postgres cms
   ```

2. Start the cms. It seeds the database on start:

   ```sh
   pnpm nx dev cms
   ```

3. Sign in on `localhost:3000/admin` with a seeded user. The users are in [Host mode](#host-mode).

## Dev email

Mail sent in development goes to a local catcher: no account, nothing to expire.

1. Start Mailpit. The inbox is on `http://localhost:8025` and SMTP on 1025:

   ```sh
   pnpm nx dx:mail cms
   ```

2. Point `apps/cms/.env.local` at it. This file holds your personal overrides; `.env` holds the shared defaults:

   ```sh
   SMTP_HOST=localhost
   SMTP_PORT=1025
   ```

| Variable                         | What it does                                                                                                                                       |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SMTP_HOST`, `SMTP_PORT`         | Take any relay, not just a credential-less local catcher                                                                                           |
| `SMTP_USERNAME`, `SMTP_PASSWORD` | Set these too for an authenticated relay such as Mailtrap                                                                                          |
| none of the above                | Development falls back to a disposable Ethereal inbox created on the first send, and logs a per-message preview link. Nothing is dropped silently. |

### Mail sender

The app's default sender is Platform Settings' Email address and Email name. The seed sets the name `Codeware CMS` but no address, so development falls back to `no-reply@localhost`, and to `APP_NAME` for an empty name. Mailpit accepts any sender: set Email address in Platform Settings in the admin to send from something else.

A workspace set to its own domain (the Email tab on Workspaces, or `pnpm cdwr tenant mail --env development`) sends its form and tour signup mail from that sender instead. Mailpit accepts any sender, so it shows up there as it would in production.

## Dev secrets

The `dev`, `seed`, `reset-db` and `verify` targets run through the `dev-plugin:infisical-run` executor, which reads the app's Infisical folder with your CLI session.

The precedence is: committed `.env` < vault < anything set on purpose (target env, `.env.local`, the shell).

| Setting                       | What it does                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------- |
| `OFFLINE=1`                   | Uses `apps/<app>/.env.offline` instead of the vault. Refresh it with `pnpm nx dx:secrets <app>` |
| `CI`                          | Skips the vault                                                                                 |
| `pnpm cdwr infisical resolve` | Shows where each key comes from                                                                 |
| `pnpm cdwr infisical session` | Shows whether you are logged in                                                                 |

The headless `dev` target reads tenant moon's `/tenants/moon/apps/headless`, imports included, as a deploy does (see [Headless config](CONFIG.md#headless-config)). Its offline copy is `apps/headless/.env.offline`.

## Host mode

Host mode serves the Payload admin UI for the whole platform.

1. Make sure `TENANT_ID` has no value in `apps/cms/.env.local`.
2. Serve the Payload admin UI. It seeds on start:

   ```sh
   pnpm nx dev cms
   ```

3. Optional, in a second terminal, serve the headless client as tenant moon:

   ```sh
   pnpm nx dev headless
   ```

| View            | URL                     | Credentials                  |
| --------------- | ----------------------- | ---------------------------- |
| Tenant admin UI | `localhost:3000/admin`  | `titan@local.dev` / `dev`    |
| CMS admin UI    | `localhost:3000/admin`  | `system@local.dev` / `dev`   |
| Signup          | `localhost:3000/signup` | invite `SEED-MANY-0000-0001` |
| Headless client | `localhost:4300`        |                              |

The seed opens signup and creates that code (and a single-use `SEED-ONCE-0000-0001`), on a fresh database only. A preview is ready to take a signup as soon as it boots. The verification and notice mails go wherever the environment's SMTP points.

### Two-factor sign-in

System users and workspace admins must set up a time-based one-time password (TOTP) authenticator at their first sign-in. `pnpm nx dev cms` (and so `cms-e2e`) sets `TOTP_EXEMPT_SEEDED_USERS=true`, which lets the seeded `@local.dev` users skip it.

A preview takes the same flag from Infisical together with `SEED_PASSWORD`, the seeded users' password there, since a preview url is public. The env schema refuses the flag in preview without it or with the seed off or `once` (the seed writes that password over an older database's), and always in production.

## Tenant mode

Tenant mode serves one tenant's site and its admin.

1. Set `TENANT_ID` to `'moon'` in `apps/cms/.env.local`.
2. Serve the Payload tenant client and admin UI. It seeds on start:

   ```sh
   pnpm nx dev cms
   ```

| View            | URL                    | Credentials                |
| --------------- | ---------------------- | -------------------------- |
| Tenant client   | `localhost:3000`       |                            |
| Tenant admin UI | `localhost:3000/admin` | `titan@local.dev` / `dev`  |
| CMS admin UI    | `localhost:3000/admin` | `system@local.dev` / `dev` |

## Reset and seed the database

```sh
# Reset database for a fresh start
pnpm nx reset-db cms

# Seed database
pnpm nx seed cms
```

## Admin components and the import map

Payload resolves custom admin components (`admin.components.*` in `payload.config.ts`) through the committed import map at `apps/cms/src/app/(payload)/admin/importMap.js`. Payload only regenerates it in `dev`. The committed map is what the production build and runtime use.

Whenever you add, remove, or re-path an admin component, regenerate the map and commit it:

```sh
pnpm nx payload cms generate:importmap
```

> [!WARNING]
> Without the regenerated map, the component silently fails to load.

## Migrations

The release command migrates before any machine is replaced. The old release keeps serving on the new schema meanwhile, and for good if the deploy fails.

Expand first: add columns and tables, and make new code read both shapes. Contract in a later release, once no running release reads what you drop.

A migration whose `up()` drops, renames or sets NOT NULL needs a `// contract: <why the release before no longer reads it>` line. `migrations-contract.spec.ts` enforces it.

### Deploying a contract migration

All cms apps share one database, so the first app's release migrates for every app. Put every cms app on that database in maintenance first, not only the apps the deploy touches, so no old release reads what the migration drops. Production apps: `cdwr-cms`, `cdwr-cms-cdwr-io`, `cdwr-cms-ks-vininfo`.

Maintenance only rewrites HTTP routes in `proxy.ts`. Payload's scheduled jobs (`jobs.autoRun`, e.g. the nightly queue around 03:05) and init work still run on the old machines. Deploy away from the nightly run, and not while a job could read what the migration drops.

1. Make sure a release that keeps a Fly-set `MAINTENANCE_MODE` is running on every app. On an older release step 2 has no effect.
2. For every cms app, set maintenance mode. The machines restart and serve `/maintenance` on every route except `/api/health`:

   ```sh
   fly secrets set MAINTENANCE_MODE=true -a <app>
   ```

3. Merge the PR. The deploy migrates and starts the new release, still in maintenance.
4. Check the new release against the migrated schema on the PR's preview app, whose database the preview deploy migrated: open a few real pages and the admin there. `/api/health` only proves the process and `SELECT 1`.
5. For every cms app, unset maintenance mode. The machines restart out of maintenance:

   ```sh
   fly secrets unset MAINTENANCE_MODE -a <app>
   ```

## Related pages

| Page                            | What it covers                                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| [cms configuration](CONFIG.md)  | Where config lives, shared secrets, database connections, headless and tenant config, Content Security Policy |
| [Builder](../builder/README.md) | The component builder service, custom component builds and the studio types                                   |
| [Umami](../umami/README.md)     | Site statistics: the Umami app, its first deploy and its database connections                                 |
