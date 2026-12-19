# Builder

The service that builds a custom component for the cms in production, and how to run it locally, find its logs and rotate its token.

You need Node 22, pnpm and Docker (only for the image). To run the cms against the service, see [Run the cms locally](../cms/DEVELOPMENT.md).

## How the cms builds a component

Saving a custom component builds it.

- In development the cms builds in-process from the workspace on disk.
- Production has no toolchain in the cms image and calls the builder service (`apps/builder`) instead.
- A cms without `BUILDER_URL` and without a toolchain marks every build as failed.

## Run the builder locally

Run the service and make the cms use it, the way production does.

1. Start the service on `http://localhost:3002`, with the token `dev-token`:

   ```sh
   pnpm nx serve builder
   ```

   Or run the image production runs, built from the repo root:

   ```sh
   docker build -f apps/builder/Dockerfile -t builder .
   docker run --rm -p 3002:3002 -e BUILDER_TOKEN=dev-token builder
   ```

2. Point the cms at it in `apps/cms/.env.local`:

   ```sh
   BUILDER_URL=http://localhost:3002
   BUILDER_TOKEN=dev-token
   ```

Unset both variables to build in-process again.

## Deployed values

| Variable                 | Where it lives                               | Value                                                                                                              |
| ------------------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `BUILDER_URL`            | Infisical `/apps/cms/`, for the cms apps     | On Fly, the service's public address `https://cdwr-builder.fly.dev`                                                |
| `BUILDER_URL` in preview | Infisical `/apps/cms/`, for the cms apps     | `https://cdwr-builder-pr-${PR_NUMBER}.fly.dev`, the placeholder every app url carries, expanded by the cms at boot |
| `BUILDER_TOKEN`          | Infisical `/apps/cms/`, and `/apps/builder/` | The secret that keeps the public service closed: the cms sends it, the service checks it                           |

Preview apps are named after their pull request. The preview url resolves only when that PR deployed the builder, which happens when the builder changed. Otherwise `cdwr fly deploy` sends it there.

> [!NOTE]
> Deployed without a token the service stays up and refuses every build, so a missing secret shows in the admin rather than as a failed deploy.

## Logs

The service logs one JSON line per outcome (`listening`, `build received`, `build finished`,
`build refused`), tagged with a request id. It never logs the token or the source.

The cms sends the id as `x-request-id` and names it in the error `The build service did not answer (request <id>)`. Filter the service's logs on that id to find the matching line:

```sh
fly logs -a cdwr-builder | rg '<request id>'
```

## Studio types

The studio's editor type-checks against the same declarations the build uses.

- `pnpm nx studio-types cms` collects them into `apps/cms/public/studio-types.json`. The file is gitignored and cached on the lockfile and the kit.
- `build` depends on it and `dev` runs it first, inline.
- The admin loads it from `/studio-types.json`.
- Without the file the editor is syntax-only and the build still decides.

## Rotate the token

Run:

```sh
pnpm cdwr builder rotate-token
```

The service accepts the previous token (`BUILDER_TOKEN_PREVIOUS`) while the cms switches over, so nothing is refused on the way.
