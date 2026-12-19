# Upgrading @cdwr/nx-payload to 5.0

Upgrade a workspace to `@cdwr/nx-payload` 5 without losing the Docker targets it used to infer.

Version 5 no longer infers the `dx:mongodb`, `dx:postgres`, `dx:start` and `dx:stop` targets. Docker is yours to run, with the generated `docker-compose.yml` (see [Local development](../README.md#local-development)).

## Upgrade with nx migrate

Upgrade with `nx migrate`, and nothing stops working:

1. Update the plugin and write the migrations:

   ```sh
   nx migrate @cdwr/nx-payload@5
   ```

2. Run the migrations:

   ```sh
   nx migrate --run-migrations
   ```

The migration:

- writes the four `dx:` targets into each Payload application's `project.json`, with the same commands as before. They are now yours to change, or delete when you don't use them
- moves a generated `docker-compose.yml` to `postgres:18`, whose data mount is `/var/lib/postgresql`. A file you have changed is left alone
- removes the `dx*TargetName` options from the plugin in `nx.json`

> [!IMPORTANT]
> Upgrading without `nx migrate` drops the `dx:` targets. Postgres 18 refuses the old `/var/lib/postgresql/data` mount, so an existing `pgdata` volume from an older Postgres needs a dump and restore, or a pinned older image in `docker-compose.yml`.
