# cms

The Codeware platform itself: a multi-tenant Payload CMS on Next.js that serves each tenant's site
and its admin from one app.

You need Node 22, pnpm, Docker, and an Infisical login for the dev secrets. The app was generated
by the [nx-payload plugin](../../packages/nx-payload/README.md).

## Start the cms

1. Install the dependencies:

   ```sh
   pnpm install
   ```

2. Start Postgres in Docker:

   ```sh
   pnpm nx dx:postgres cms
   ```

3. Start the cms. It seeds the database on start:

   ```sh
   pnpm nx dev cms
   ```

4. Sign in on `http://localhost:3000/admin` with a seeded user, such as `system@local.dev` with
   the password `dev`.

Dev email, secrets, host and tenant mode, the other seeded users and the database commands are in
[DEVELOPMENT.md](DEVELOPMENT.md).

## Test and lint

```sh
pnpm nx test cms
pnpm nx lint cms
```
