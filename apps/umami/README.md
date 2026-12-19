# Umami

How the site statistics app is deployed and kept running on Fly, including its first deploy.

You need the Fly CLI, Docker, and the Supabase database URLs for the `umami` schema.

## How it runs

`apps/umami` wraps the upstream Umami image. To upgrade, bump the pinned tag in its Dockerfile, via a pull request.

| Topic          | Value                                                                                                                                              |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fly app        | `cdwr-umami`                                                                                                                                       |
| Environments   | Production only: only `/apps/umami` in production has `DEPLOY_ENABLED`                                                                             |
| Secrets        | `DATABASE_URL` (Supabase, `?schema=umami`), `DIRECT_DATABASE_URL` and `APP_SECRET`, Fly secrets set by hand, since the image cannot read Infisical |
| Shared secrets | None: `"sharedSecrets": "none"` in its `github.json`                                                                                               |
| API token      | The token the cms uses lives in Infisical `/integrations/umami`                                                                                    |

## Database connections

| Variable              | Value                                                                                              |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`        | Supabase's **transaction** pooler (port 6543), never the session pooler (5432)                     |
| `DIRECT_DATABASE_URL` | The session pooler or the direct connection, since migrations run at every boot and need a session |

> [!WARNING]
> Umami opens a pool of up to 10 connections per machine, and the session pooler's 15 clients run out (`EMAXCONNSESSION`), which takes every statistics read down.

## First deploy

The first deploy needs the app and secrets to exist first, in this order.

1. Create the Fly app:

   ```sh
   fly apps create cdwr-umami
   ```

2. Stage the secrets:

   ```sh
   fly secrets set DATABASE_URL=… DIRECT_DATABASE_URL=… APP_SECRET=… -a cdwr-umami --stage
   ```

3. Change the default password. Umami's migrations create an `admin` / `umami` account, so change that password before the app is ever public. Run the same image locally against the same database:

   ```sh
   docker run --rm -p 3000:3000 -e DATABASE_URL=… -e DIRECT_DATABASE_URL=… -e APP_SECRET=… ghcr.io/umami-software/umami:<tag>
   ```

4. Sign in on `localhost:3000` and change the password there.
5. Set `DEPLOY_ENABLED=true` in production `/apps/umami`.

## Keep it healthy

- Keep the app at one machine. `fly status -a cdwr-umami` should list exactly one.
- A deploy keeps the app's live Fly config, so a change to `apps/umami/fly.toml` reaches the app only through:

  ```sh
  pnpm cdwr fly patch --patch always-on-small --apps cdwr-umami
  ```
