# Architecture

How the workspace is built, deployed and configured: internal libs, tenants and their deploy
switches, CI/CD and releases.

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

The shared secrets and where each kind of config lives are in
[cms configuration](apps/cms/CONFIG.md).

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

### A workspace's mail sender

The platform's own sender, Email address and Email name in Platform Settings, is only the
default. A workspace that sends as its own business has its sender on the workspace in Payload
(`mailSender` on Tenants, admin only), not in an Infisical folder.

Its form and tour signup mail go out from that sender in every cms app, the host included. The
host is what sends a headless site's form mail. `cdwr tenant mail` sets the sender, and a change
needs no redeploy.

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
