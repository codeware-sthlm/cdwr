# Troubleshooting @cdwr/nx-payload

Fix the problems you are most likely to meet when you generate and run a Payload application with `@cdwr/nx-payload`.

## Payload does not start with Postgres in production mode

Using Postgres in development mode enables automatic database synchronization with the Payload collections. Production mode turns it off, and the database is expected to have been set up with the collections. When Postgres starts without such a database, Payload fails with errors.

The solution is to have a migration ready for Payload to load during startup. A Postgres app from the generator ships its initial migration in `src/migrations`, matching the generated collections, so it starts in Docker as generated. Once you change the collections, create a new migration.

> [!IMPORTANT]
> The property `db.prodMigrations` in `payload.config.ts` must be set for Payload to run the migrations.

### Create a migration

After changing the collections, create a migration. Payload compares them with the previous migration's snapshot, so no database is needed.

```sh
nx payload [app-name] migrate:create
```

Payload now runs migrations automatically when it starts in production mode.

> [!WARNING]
> `nx dev` pushes the schema to its database without migrations. Don't start a production build on a database that `nx dev` has set up: the migrations would create the same tables again.

## pnpm stops with `ERR_PNPM_IGNORED_BUILDS`

pnpm 10 and later only run the build scripts of dependencies you have approved, and fail the install otherwise. Payload and Next.js depend on packages that have them, such as `esbuild` and `sharp`.

When it happens while creating a workspace with the preset, the workspace is created but the preset never runs, so there is no application. Approve the builds in the new workspace and generate the application yourself:

1. Approve the builds:

   ```sh
   pnpm approve-builds
   ```

2. Install the dependencies:

   ```sh
   pnpm install
   ```

3. Generate the application:

   ```sh
   nx g @cdwr/nx-payload:app [app-name]
   ```

When it happens while adding the plugin, approve the builds and run `nx add @cdwr/nx-payload` again.

## pnpm installs an older version than the latest release

pnpm 11 does not install a version published less than a day ago (`minimumReleaseAge`) and quietly picks the newest one old enough. A new release of the plugin is therefore available a day after it is published.

To take it sooner, add it to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`.
