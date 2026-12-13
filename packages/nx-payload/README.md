<p align="center">
  <br />
  <img src="https://raw.githubusercontent.com/nrwl/nx/master/images/nx-logo.png" height="140" />&nbsp;&nbsp;&nbsp;&nbsp;<img src="https://avatars.githubusercontent.com/u/62968818?s=200&v=4" height="150" />
  <br />
  <br />
</p>

<h1 align='center'>@cdwr/nx-payload</h1>

<p align='center'>
  Adding support for <a href='https://payloadcms.com'>Payload</a> in your <a href='https://nx.dev'>Nx</a> workspace.
  <br />
  <br />
  <a href='https://www.npmjs.com/package/@cdwr/nx-payload'><img src='https://img.shields.io/npm/v/@cdwr/nx-payload?label=npm%20version' alt='@cdwr/nx-payload npm'></a>
  &nbsp;
  <a href='https://opensource.org/licenses/MIT'><img src='https://img.shields.io/badge/License-MIT-green.svg' alt='MIT'></a>
  <br />
  <br />
</p>

## Contents <!-- omit in toc -->

- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Generate a Payload application](#generate-a-payload-application)
- [Inferred targets](#inferred-targets)
- [Next.js Version](#nextjs-version)
- [Changing the database](#changing-the-database)
- [Local development](#local-development)
- [Upgrading to 5.0](#upgrading-to-50)
- [You don't have an Nx workspace?](#you-dont-have-an-nx-workspace)
- [Versions Compatibility](#versions-compatibility)

## Prerequisites

- An Nx workspace, version 22 to 24 (see [Versions Compatibility](#versions-compatibility))
- Node 22 or 24
- Docker, for the generated `docker-compose.yml`

> [!TIP]
> The commands in this readme assume that Nx is installed globally. If you prefer not to, prefix them with your package manager, for example `npx nx [...]`.

## Installation

> [!IMPORTANT]
> This documentation is for a **Payload v3** setup. For Payload v2, use plugin version **1.x**. For Nx 20 and 21, use plugin version **3.x**.

```sh
nx add @cdwr/nx-payload
```

This installs the plugin and registers it in `nx.json`, unless inference is turned off (see [Opt out from automatic inference](#opt-out-from-automatic-inference)). No Nx workspace yet? See [below](#you-dont-have-an-nx-workspace).

## Generate a Payload application

```sh
nx g @cdwr/nx-payload:app [name]
```

The generator is `application`, alias `app`. It creates a Payload application on Next.js, with a Dockerfile and a `docker-compose.yml`. `init` and `preset` also exist, but are internal.

| Option           | Type    | Required | Default   | Description                                                  |
| ---------------- | ------- | :------: | --------- | ------------------------------------------------------------ |
| `name`           | string  |    ✅    |           | The name of the application. Can be given as first argument. |
| `directory`      | string  |    ✅    |           | The path to the new application.                             |
| `database`       | string  |          | `mongodb` | Database adapter to set up: `mongodb` or `postgres`.         |
| `e2eTestRunner`  | string  |          | `none`    | Test runner for e2e tests: `playwright` or `none`.           |
| `linter`         | string  |          | `eslint`  | The tool to use for running lint checks: `eslint` or `none`. |
| `unitTestRunner` | string  |          | `jest`    | Test runner for unit tests: `jest` or `none`.                |
| `tags`           | string  |          |           | Comma separated tags for the project (alias `-t`).           |
| `skipFormat`     | boolean |          | `false`   | Skip formatting the application files.                       |

## Inferred targets

The plugin has no executors. It infers targets for every project that has a `payload.config.ts` and a `project.json`. The default location of the config is `{projectRoot}/src`.

| Target            | What it does                                                                           |
| ----------------- | -------------------------------------------------------------------------------------- |
| `gen`             | Generates TypeScript types and, unless GraphQL is disabled, the GraphQL schema.        |
| `payload`         | Runs a native Payload CLI command, for example `nx payload [app-name] migrate:status`. |
| `payload-graphql` | Runs a native Payload GraphQL CLI command.                                             |

The `dev`, `build` and `start` targets come from `@nx/next`. Docker is run with plain `docker compose` (see [Local development](#local-development)).

Show all targets of an application:

```sh
nx show project [app-name]
```

### Configuration <!-- omit in toc -->

The plugin is registered in `nx.json`. Every option is a target name and can be changed. These are the defaults.

```json
{
  "plugins": [
    {
      "plugin": "@cdwr/nx-payload/plugin",
      "options": {
        "generateTargetName": "gen",
        "payloadTargetName": "payload",
        "payloadGraphqlTargetName": "payload-graphql"
      }
    }
  ]
}
```

#### Opt out from automatic inference <!-- omit in toc -->

To write explicit targets to `project.json` instead, use one of these:

- Set `useInferencePlugins` in `nx.json` to `false`
- Set the environment variable `NX_ADD_PLUGINS` to `false`

## Next.js Version

> [!IMPORTANT]
> This plugin installs **Next.js v16** when generating a new Payload application, unless your workspace already has a Next.js version installed.

**Next.js v16 is not required — Next.js v15 still works.** The plugin installs Payload v3.90, whose `@payloadcms/next` package supports both Next.js v16 (`>=16.3.3`) and the patched Next.js v15 lines (`15.2.9+`, `15.3.9+` or `15.4.11+`; not `15.5`). v16 is simply the new default for fresh installs.

### Can I stay on Next.js v15? <!-- omit in toc -->

Yes. If your workspace already has Next.js v15 installed, the generator **will not upgrade or downgrade** it — it only adds Next.js when none is present. It has to be on a line the installed Payload release supports: `15.2.9+`, `15.3.9+` or `15.4.11+`. Next.js `15.5` is not supported.

### Notes <!-- omit in toc -->

- Payload **v3.90** (installed by this plugin) is required for Next.js v16 support
- Next.js v16 builds with **Turbopack** by default; the generated `next.config.mjs` is compatible with it

> [!TIP]
> See [this Payload PR](https://github.com/payloadcms/payload/pull/14456) related to their work on supporting Next.js v16

## Changing the database

Payload has official support for database adapters [MongoDB](https://www.mongodb.com/), [Postgres](https://www.postgresql.org/about/) and [SQLite](https://www.sqlite.org).

> [!TIP]
>
> [Supabase](https://supabase.com/docs) is set up using the Postgres adapter

Changing the adapter for a generated application must be done manually in `payload.config.ts`.

> [!IMPORTANT]
> We don't want to infer opinionated complexity into the Payload configuration. A new application is just a working template that you will customize and evolve to your needs.

Fortunately, changing the database is straightforward, and only a few parts need to be replaced.

```ts
// MongoDB @ payload.config.ts

import { mongooseAdapter } from '@payloadcms/db-mongodb';

export default buildConfig({
  db: mongooseAdapter({
    url: process.env.DATABASE_URI
  })
});
```

```ts
// Postgres/Supabase @ payload.config.ts

import { postgresAdapter } from '@payloadcms/db-postgres';

export default buildConfig({
  db: postgresAdapter({
    pool: {
      connectionString: process.env.DATABASE_URI
    }
  })
});
```

> [!TIP]
> More information can be found on the official [Payload Database](https://payloadcms.com/docs/database/overview) page.

## Local development

The application comes with a `docker-compose.yml` that runs Payload, MongoDB (`mongo:8`) and Postgres (`postgres:18`). It is your file: change the images, ports and volumes as you like. Run the commands from the workspace root.

### Start Payload and database in Docker <!-- omit in toc -->

This is the quickest way to get Payload up and running in no time.

Using docker compose, MongoDB and Postgres each start in their own container, together with the Payload application. A newly generated application waits only for the database it uses.

```sh
docker compose -f [app-directory]/docker-compose.yml up -d
```

Open your browser and navigate to <http://localhost:3000> to setup your first user.

#### Stop <!-- omit in toc -->

Shutdown database and Payload containers.

```sh
docker compose -f [app-directory]/docker-compose.yml down
```

Database volumes are persistent, hence all data is available on next launch.

### Start a local database instance of choice <!-- omit in toc -->

You can also start the preferred database alone, to be properly initialized before Payload is served.

#### MongoDB <!-- omit in toc -->

```sh
docker compose -f [app-directory]/docker-compose.yml up -d mongodb
```

#### Postgres <!-- omit in toc -->

```sh
docker compose -f [app-directory]/docker-compose.yml up -d postgres
```

#### Supabase <!-- omit in toc -->

Supabase has its own powerful toolset running [local dev with CLI](https://supabase.com/docs/guides/cli)

```sh
npx supabase init
```

```sh
npx supabase start
```

Edit `DATABASE_URI` in `.env.local` when needed.

### Serve Payload application in development mode <!-- omit in toc -->

Payload application is served in watch mode.

> [!NOTE]
> The configured database must have been started, see [local database](#start-a-local-database-instance-of-choice)

```sh
nx dev [app-name]
```

Open your browser and navigate to <http://localhost:3000>.

### Run Payload commands <!-- omit in toc -->

All commands available from Payload can be used for the application via targets `payload` and `payload-graphql`.

```sh
nx payload [app-name] [payload-command]
```

This is specially useful for managing [migrations](https://payloadcms.com/docs/database/migrations#commands), for example to check database migration status.

```sh
nx payload [app-name] migrate:status
```

### Generate TypeScript types and GraphQL schema <!-- omit in toc -->

To provide a better developer experience for client development, the plugin can generate TypeScript types and GraphQL schema files from the Payload configuration.

> [!IMPORTANT]
> GraphQL schema will not be generated if `graphQL.disable` is set to `true` in `payload.config.ts`

```sh
nx gen [app-name]
```

The generated files are written to the `generated` folder.
The types can be distributed to the client developer manually or saved to a shared library in the monorepo.

> [!NOTE]
> The `gen` target is actually an alias for the following commands.
>
> ```sh
> nx payload [app-name] generate:types
> nx payload-graphql [app-name] generate:schema
> ```
>
> The generated app includes a `package.json` with `"type": "module"` to ensure the Payload config loads as ESM when running CLI targets on Node ≥ 20.11. If your workspace root `package.json` already has `"type": "module"`, this file is redundant but harmless.

### Troubleshooting <!-- omit in toc -->

#### I can't get Payload to start properly with Postgres in prod mode <!-- omit in toc -->

Using Postgres in development mode enables automatic database synchronization with the Payload collections. But when starting in production mode it's turned off and the database is expected to have been setup with the collections. So when Postgres is started without a database, Payload will encounter errors.

The solution is to have a migration ready for Payload to load during startup. A Postgres app from the generator ships its initial migration in `src/migrations`, matching the generated collections, so it starts in Docker as generated. Once you change the collections, create a new migration.

##### Create a migration <!-- omit in toc -->

After changing the collections, create a migration. Payload compares them with the previous migration's snapshot, so no database is needed.

```sh
nx payload [app-name] migrate:create
```

Now Payload will run migrations automatically when starting in production mode.

> [!WARNING]
> `nx dev` pushes the schema to its database without migrations. Don't start a production build on a database that `nx dev` has set up: the migrations would create the same tables again.

> [!IMPORTANT]
> The property `db.prodMigrations` in `payload.config.ts` must be set for this to work.

#### pnpm stops with `ERR_PNPM_IGNORED_BUILDS` <!-- omit in toc -->

pnpm 10 and later only run the build scripts of dependencies you have approved, and fail the install otherwise. Payload and Next.js depend on packages that have them, such as `esbuild` and `sharp`.

When it happens while creating a workspace with the preset, the workspace is created but the preset never runs, so there is no application. Approve the builds in the new workspace and generate the application yourself:

```sh
pnpm approve-builds
pnpm install
nx g @cdwr/nx-payload:app [app-name]
```

When it happens while adding the plugin, approve the builds and run `nx add @cdwr/nx-payload` again.

#### pnpm installs an older version than the latest release <!-- omit in toc -->

pnpm 11 does not install a version published less than a day ago (`minimumReleaseAge`) and quietly picks the newest one old enough. A new release of the plugin is therefore available a day after it is published. To take it sooner, add it to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`.

## Upgrading to 5.0

Version 5 no longer infers the `dx:mongodb`, `dx:postgres`, `dx:start` and `dx:stop` targets. Docker is yours to run, with the generated `docker-compose.yml` (see [Local development](#local-development)).

Upgrade with `nx migrate`, and nothing stops working:

```sh
nx migrate @cdwr/nx-payload@5
nx migrate --run-migrations
```

The migration:

- writes the four `dx:` targets into each Payload application's `project.json`, with the same commands as before. They are now yours to change, or delete when you don't use them
- moves a generated `docker-compose.yml` to `postgres:18`, whose data mount is `/var/lib/postgresql`. A file you have changed is left alone
- removes the `dx*TargetName` options from the plugin in `nx.json`

> [!IMPORTANT]
> Upgrading without `nx migrate` drops the `dx:` targets. Postgres 18 refuses the old `/var/lib/postgresql/data` mount, so an existing `pgdata` volume from an older Postgres needs a dump and restore, or a pinned older image in `docker-compose.yml`.

## You don't have an Nx workspace?

Create one with a Payload application in it:

```sh
npx create-nx-payload
```

See [`create-nx-payload`](https://github.com/codeware-sthlm/cdwr/tree/main/packages/create-nx-payload) for more details.

## Versions Compatibility

<!--
Maintainers: one row per plugin major, newest first.
The PR with a `BREAKING CHANGE:` footer, in nx-payload or create-nx-payload (one fixed release group), adds the row for the next major, published major + 1. The release derives the version from the commits after the PR, so no PR sees its own version.
Minor and patch releases add no row. A non-breaking change to a peer range edits the top row in place.
The notes name no plugin version.
readme-compatibility.spec.ts checks the top row against package.json and the notes against src/utils/versions.ts.
-->

The Nx column is the supported range. The plugin is tested on Nx 23 only. Nx 22 and 24 are in range, but not tested.

The plugin installs Payload 3.90.2 and, when the workspace has no Next.js, Next.js `^16.3.6`. The table lists the peer ranges, not every working combination: Next.js 16 needs Payload 3.90 or later, and Next.js 15.5 is not supported. See [Next.js Version](#nextjs-version).

| Plugin    | Nx                                               | Payload          | React     | Next.js            |
| --------- | ------------------------------------------------ | ---------------- | --------- | ------------------ |
| `^5.0.0`  | `^22.0.0 \|\| ^23.0.0 \|\| ^24.0.0`              | `>=3.0.0 <4.0.0` | `^19.0.0` | `>=15.0.0 <17.0.0` |
| `^4.0.0`  | `^22.0.0 \|\| ^23.0.0 \|\| ^24.0.0`              | `>=3.0.0 <4.0.0` | `^19.0.0` | `>=15.0.0 <17.0.0` |
| `^3.0.0`  | `^20.4.2 \|\| ^21.0.0 \|\| ^22.0.0 \|\| ^23.0.0` | `>=3.0.0 <4.0.0` | `^19.0.0` | `>=15.0.0 <17.0.0` |
| `^2.2.1`  | `22.x`                                           | `3.84.1`         | `^19.0.0` | `^15.0.0`          |
| `^2.2.0`  | `22.x`                                           | `~3.42.0`        | `^19.0.0` | `^15.0.0`          |
| `^2.1.0`  | `21.x`                                           | `~3.42.0`        | `^19.0.0` | `^15.0.0`          |
| `^2.0.0`  | `^20.4.2`                                        | `^3.0.0`         | `^19.0.0` | `^15.0.0`          |
| `^1.0.0`  | `20.x`                                           | `^2.30.3`        | `^18.0.0` | -                  |
| `^0.11.0` | `20.x`                                           | `^2.30.3`        | `^18.0.0` | -                  |
| `^0.10.0` | `19.x`                                           | `^2.8.2`         | -         | -                  |
| `^0.9.5`  | `^19.5.7`                                        | `^2.8.2`         | -         | -                  |
| `^0.9.0`  | `^19.0.2`                                        | `^2.8.2`         | -         | -                  |
| `^0.8.0`  | `^18.3.4`                                        | `^2.8.2`         | -         | -                  |
| `^0.7.0`  | `~18.2.2`                                        | `^2.8.2`         | -         | -                  |
| `^0.6.0`  | `~18.1.1`                                        | `^2.8.2`         | -         | -                  |
| `^0.5.0`  | `~18.0.3`                                        | `^2.8.2`         | -         | -                  |
| `^0.1.0`  | `^17.0.0`                                        | `^2.5.0`         | -         | -                  |
