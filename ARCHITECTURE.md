# Architecture

How the workspace is built, deployed and configured: internal libs, tenants and their deploy
switches, where config lives, CI/CD and releases.

## Internal libs are not buildable

Internal libs have no `build` target. Every consumer bundles a lib's source through its
`@codeware/*` path alias in `tsconfig.base.json`, and nothing reads a lib's `dist`. That is why
`enforceBuildableLibDependency` is off for the whole workspace.

A lib needs its own `package.json` only when it imports a package that can't be bundled: a native
`.node` module, or a package with dynamic requires that can't be resolved. The file is private
(`private: true`, no `publishConfig`), so esbuild leaves that package out of every consumer that
bundles the lib.

Today two libs need one:

| Lib         | Package that can't be bundled             |
| ----------- | ----------------------------------------- |
| `nx-deploy` | `@nx/devkit`, `nx`                        |
| `misc`      | `@homebridge/node-pty-prebuilt-multiarch` |

Their consumers list those packages under `ignoredDependencies` in the `@nx/dependency-checks`
lint rule. That list is still kept by hand.

> [!WARNING]
> Such a `package.json` must contain `"type": "module"`. Without it, Node reads the lib's files
> as CommonJS, since files take the module type of their nearest `package.json`. A `tsx` script
> that imports the lib then fails with `does not provide an export named …`.

### The sync generator writes them

The `dev-plugin:externalize-deps-sync` sync generator writes and checks these files. It is
registered in `nx.json` under `sync.globalGenerators`, and CI runs `nx sync --check`.

It scans each lib's imports against a list of packages that can't be bundled. A lib that imports
one and is reached by a bundling consumer (esbuild, webpack, rollup or a vite build) gets a private `package.json`. The
file declares those packages at the versions the root resolves, with `"type": "module"` and
`"private": true`. A lib that only `tsx` runs, such as `release`, is skipped.

- Run `nx sync` to fix a file that is out of step.
- Add a new package that can't be bundled to the generator's list.

## Tenants

The platform is multi-tenant, and tenants are configured in Infisical. In production the
`nx-pre-deploy-action` and `fly-deployment-action` GitHub Actions read the tenant configs from
Infisical and deploy each one.

On your machine, the Nginx reverse proxy (`nx payload-proxy:up`) can route hostnames to the
apps, to try multi-tenancy locally.

### Deploy switches

An Infisical secret `DEPLOY_ENABLED=true` in an app's own folder switches its deploy on for that
environment. Any other value, or none, is off. Release analysis decides _when_ an app deploys,
and the switches decide _where_.

| Folder                         | Switch on deploys                                          |
| ------------------------------ | ---------------------------------------------------------- |
| `/apps/<app>`                  | host app `cdwr-<app>`                                      |
| `/tenants/<tenant>/apps/<app>` | tenant app `cdwr-<app>-<tenant>` with `TENANT_ID=<tenant>` |

A host app reads `/apps/<app>` itself at boot, so the deploy pushes no folder secrets to it. The
switch never reaches Fly. `cdwr infisical analysis` prints the matrix, and
`cdwr tenant provision` sets a tenant's switches.

### Shared secrets

The deploy workflow's shared secrets are the Infisical identity that can read everything:
`INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET` and `INFISICAL_PROJECT_ID`.

| Deploy                                                       | Gets the shared secrets                                                                                              |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Host app                                                     | Yes, so it can read its folder at boot                                                                               |
| Host app with `"sharedSecrets": "none"` in its `github.json` | No: it runs third-party code (umami)                                                                                 |
| Tenant app                                                   | No: it is public, and gets `/tenants/<tenant>/apps/<app>` pushed, with that folder's imports and references resolved |

`SENTRY_AUTH_TOKEN` is a build argument only and never reaches a machine.

The identity's secret is kept only as the repo secret `INFISICAL_READ_CLIENT_SECRET` of
`codeware-sthlm/cdwr`, which no other repo can see. The client id is `INFISICAL_READ_CLIENT_ID`
and the project `INFISICAL_PROJECT_ID`. Host apps get the secret as `INFISICAL_CLIENT_SECRET`.
`cdwr agent rotate infisical deploy` rotates it and redeploys every host app that gets it.

A pushed value changes on the app's next deploy or on `cdwr tenant secrets-sync`, not on a plain
restart. After you rotate a value that a tenant app imports, dispatch `Fly Deployment` for that
app or run `cdwr tenant secrets-sync`.

### A workspace's mail sender

The platform's own sender, Email address and Email name in Platform Settings, is only the
default. A workspace that sends as its own business has its sender on the workspace in Payload
(`mailSender` on Tenants, admin only), not in an Infisical folder.

Its form and tour signup mail go out from that sender in every cms app, the host included. The
host is what sends a headless site's form mail. `cdwr tenant mail` sets the sender, and a change
needs no redeploy.

## Where config lives

An env variable reaches a tenant app only on its deploy. A platform-wide change in env would mean
touching every tenant's folder and redeploying every app, so config lives by kind:

| Kind                      | Where                                                                              | Examples                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Secret                    | env, from Infisical; Payload never stores it                                       | `DATABASE_URL`, `PAYLOAD_SECRET_KEY`, `SMTP_PASSWORD`, `TURNSTILE_SECRET_KEY`, `SENTRY_DSN` |
| Boot or infrastructure    | env: read before Payload is up, built into its config, or paired with a credential | `TENANT_ID`, `DATABASE_SCHEMA`, `S3_*`, `SMTP_HOST`, `CORS_URLS`, `LOG_LEVEL`, `UMAMI_URL`  |
| Platform-wide, not secret | platform settings (`platform-settings`, one row, admin only)                       | `emailName`, `emailAddress`, `showcaseMailSink`; planned: the human-check rate limit        |
| Per site, not secret      | the workspace (Tenants), admin only unless it is clearly the editor's              | `mailSender`, `restrictedFonts`                                                             |

### Reading a value from Payload

A value in Payload is read when it is used, so a change applies without a deploy or a restart.
Where it is read on every send or request, a short in-process cache sits in front of it.

The read runs outside the request's transaction. A failed read is logged and falls back to a safe
default: it never throws on a send or a request.

### Moving a value out of env

1. Add the field, with today's value as its default.
2. Read the field where the variable was read.
3. Drop the variable from the env schema.
4. Carry over by hand any value set in an Infisical tenant folder. A migration only sees the
   release machine's env, never a tenant folder.
5. Delete the keys left in Infisical. This is a hand-off.

### Values a site renders with

A workspace value that its site renders with needs no read of its own. It comes with the tenant
that the site's API key authenticates as: the cms site reads it from its tenant config, and
headless from the `tenant-config` response it already loads.

`restrictedFonts` is one: the licensed typefaces a workspace's sites may embed. Only a system user
may set it. Its field-level read rule hides it from editors, who can otherwise read their own
workspace. Payload's API-key strategy reads the tenant with `overrideAccess`, so the site still
gets it. No tenant config, or no value, means no licensed typeface.

## CI/CD

GitHub Actions (`.github/workflows/ci.yml`) runs lint, typecheck, test and build on the affected
projects for every pull request, in the merge queue and on pushes to `main`, with Nx Cloud
caching. The workflows are described in
[.github/workflows/README.md](.github/workflows/README.md).

### Which apps deploy

Being affected is not enough to deploy. The deployment workflow ships an app when two things
hold:

1. `nx release` resolves a version bump for it from its conventional commits since its last
   release tag.
2. It has a runtime change in that range: a changed file outside the ignore list that makes it
   affected. The list is `ignoredFiles` in `nx-deploy`: Markdown, `.claude/**`, specs, stories
   and snapshots.

| Environment | Range                                                         |
| ----------- | ------------------------------------------------------------- |
| Preview     | the pull request: `merge-base(origin/main, PR head)..PR head` |
| Production  | from the app's last release tag                               |

So unreleased commits on `main` and pull requests with only docs deploy nothing to a preview.
Every app left out is logged as
`Skip: <app> - bumped by nx release, but no runtime change in <range>`. A manual dispatch that
names an app skips both checks.

### Preview environments

A pull request with the `preview-deploy` label gets a preview environment, with temporary
Postgres databases on a separate preview cluster.

- Nothing adds the label when a pull request opens. The agent queue adds it once a pull request's
  Copilot round is settled.
- Adding the label deploys at once, and every later push deploys again.
- A manual dispatch for a pull request number deploys without the label.
- Closing the pull request removes its preview, label or not.

## Releases

`nx release` versions the workspace in three groups, set in `nx.json` under `release.groups`:

| Group        | Projects                              | Versions                       |
| ------------ | ------------------------------------- | ------------------------------ |
| `nx-plugins` | `nx-payload`, `create-nx-payload`     | fixed: both share one version  |
| `packages`   | `fly-node`                            | independent                    |
| `apps`       | `cms`, `builder`, `umami`, `headless` | independent, and drive deploys |

`cdwr release` (or its alias `nx release-cli`) is an interactive command in `tools/cdwr` that
runs `nx release`. It bumps versions, writes changelogs and tags the release. GitHub Actions then
publishes the tagged packages to npm.
