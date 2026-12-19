<p align="center">
  <br />
  <img width="200" src="../../assets/cdwr-cloud.png" alt="codeware sthlm logo">
  <br />
  <br />
</p>

<h1 align='center'>Nx Pre-deploy Action</h1>

<p align='center'>
  GitHub action that analyzes which applications to deploy, which environment to deploy to, and reads from Infisical where each one is switched on, with per-tenant secrets for multi-tenant deployments.
  <br />
  <br />
  &nbsp;
  <a href='../../LICENSING.md'><img src='https://img.shields.io/badge/License-FSL--1.1--MIT-green.svg' alt='FSL-1.1-MIT'></a>
  <br />
  <br />
</p>

Find out which applications of your Nx workspace to deploy, and to which environment, before you deploy.

The action does three things:

1. Determines the deployment environment from the GitHub event.
2. Analyzes which Nx applications should deploy.
3. Reads from Infisical which deployments are switched on for the environment (host app and tenants), with per-tenant secrets.

Run it before the [Fly Build Action](https://github.com/codeware-sthlm/cdwr/tree/main/packages/fly-build-action#readme) and the [Fly Deployment Action](https://github.com/codeware-sthlm/cdwr/tree/main/packages/fly-deployment-action#readme).

## Usage

```yaml
jobs:
  pre-deploy:
    runs-on: ubuntu-latest

    outputs:
      apps: ${{ steps.pre-deploy.outputs.apps }}
      environment: ${{ steps.pre-deploy.outputs.environment }}

    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          cache: 'pnpm'

      - name: Install dependencies
        run: pnpm install --frozen-lockfile

      - name: Build pre-deploy action
        run: pnpm nx build nx-pre-deploy-action

      - name: Run pre-deploy
        id: pre-deploy
        uses: ./packages/nx-pre-deploy-action
        with:
          infisical-client-id: ${{ secrets.CLIENT_ID }}
          infisical-client-secret: ${{ secrets.CLIENT_SECRET }}
          infisical-project-id: ${{ secrets.PROJECT_ID }}

  fly-deployment:
    if: ${{ needs.pre-deploy.outputs.environment != '' }}
    needs: pre-deploy
    runs-on: ubuntu-latest
    environment: ${{ needs.pre-deploy.outputs.environment }}

    steps:
      # ... deployment steps
```

### Multi-tenant usage

For multi-tenant deployments, pass the `app-tenants` output on as `app-details`.

```yaml
jobs:
  pre-deploy:
    runs-on: ubuntu-latest

    outputs:
      environment: ${{ steps.pre-deploy.outputs.environment }}
      app-tenants: ${{ steps.pre-deploy.outputs.app-tenants }}

    steps:
      # ... install steps

      - name: Run pre-deploy
        id: pre-deploy
        uses: ./packages/nx-pre-deploy-action
        with:
          infisical-client-id: ${{ secrets.CLIENT_ID }}
          infisical-client-secret: ${{ secrets.CLIENT_SECRET }}
          infisical-project-id: ${{ secrets.PROJECT_ID }}

  fly-deployment:
    if: ${{ needs.pre-deploy.outputs.environment != '' }}
    needs: pre-deploy
    runs-on: ubuntu-latest
    environment: ${{ needs.pre-deploy.outputs.environment }}

    steps:
      # app-tenants is compatible with app-details,
      # but with a stricter type
      - name: Deploy
        uses: ./packages/fly-deployment-action
        with:
          apps: ${{ needs.pre-deploy.outputs.apps }}
          app-details: ${{ needs.pre-deploy.outputs.app-tenants }}
          # ... other inputs
```

## Inputs

| Input                     | Required    | Default                        | What it does                                                                                                                                        |
| ------------------------- | ----------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main-branch`             | no          | The repository default branch  | The main branch name.                                                                                                                               |
| `token`                   | no          | `GITHUB_TOKEN`                 | The token for repository authentication.                                                                                                            |
| `infisical-client-id`     | conditional | -                              | The Infisical client ID for deployment discovery. Required when there are apps to deploy.                                                           |
| `infisical-client-secret` | conditional | -                              | The Infisical client secret for deployment discovery. Required when there are apps to deploy.                                                       |
| `infisical-project-id`    | conditional | -                              | The Infisical project ID for deployment discovery. Required when there are apps to deploy.                                                          |
| `infisical-site`          | no          | `eu`                           | The Infisical site to use (`eu` or `us`).                                                                                                           |
| `pr-number`               | no          | - (production)                 | The pull request number, used as the preview release lane (`preview.<pr-number>`) when resolving app versions.                                      |
| `manual-app`              | no          | -                              | Forces a deployment of this app, for manual workflow dispatch. Without it, the affected apps deploy.                                                |
| `manual-tenant`           | no          | All enabled deployments        | Deploys to this tenant ID only, for manual workflow dispatch. It narrows the deployments switched on with `DEPLOY_ENABLED`, it never bypasses them. |
| `manual-environment`      | no          | Detected from the GitHub event | Forces a target environment (`preview` or `production`), for manual workflow dispatch.                                                              |

## Outputs

| Output        | What it does                                                                                                                                                                                                                                                                                                                                                          |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps`        | JSON array of the applications to deploy, limited to apps with a deployment switched on in Infisical. Each entry has `name`, `flyConfigFile`, `githubConfig`, the resolved version and an optional `sentry` object (`project`, `dsn`) from `/apps/<app-name>` in Infisical. The `sentry` object carries no release yet, the caller adds it once the version is known. |
| `environment` | The environment to deploy to: `preview`, `production` or an empty string when the event matches no environment.                                                                                                                                                                                                                                                       |
| `app-tenants` | JSON object that maps each app to its deployments. A host deployment is an empty object `{}` and comes first. A tenant deployment has `tenant` and optional `env` and `secretNames`. Secret names only, never values.                                                                                                                                                 |

This is an example of `app-tenants`, where `api` is host only, `cms` has one tenant without secrets, and `web` has a host plus a tenant with secrets:

```json
{
  "api": [{}],
  "cms": [{ "tenant": "acme" }],
  "web": [
    {},
    {
      "tenant": "acme",
      "env": { "PUBLIC_URL": "..." },
      "secretNames": ["API_KEY"]
    }
  ]
}
```

The action also sets `DEPLOY_ENV` for later steps in the job. It has the same value as the `environment` output.

## Features

### Environment detection

The action determines whether to deploy to `preview` or `production` from the event:

- Pull requests deploy to `preview`.
- A push to the main branch deploys to `production`.
- Anything else gives an empty environment, which means a deployment can't be performed.

The result is in the `environment` output.

### Release analysis

The action uses `nx release` to find the applications with a version bump since their last release tag. It resolves the version each one should be released as. Preview deployments resolve within a per-PR lane (`preview.<pr-number>`).

A `manual-app` override bypasses the bump check and deploys that app at its last released version.

The result is in the `apps` output.

### Deployment discovery

Release analysis decides _when_ an app deploys. Infisical decides _where_. A `DEPLOY_ENABLED` secret in the folder of each deployment switches it on, per environment:

| Deployment                                        | Switch, per environment                 |
| ------------------------------------------------- | --------------------------------------- |
| Host app `X` (`cdwr-X`, no `TENANT_ID`)           | `/apps/X/DEPLOY_ENABLED=true`           |
| Tenant `t` of app `X` (`cdwr-X-t`, `TENANT_ID=t`) | `/tenants/t/apps/X/DEPLOY_ENABLED=true` |

- Only `true` (trimmed, case-insensitive) deploys. Absent or anything else is off, which keeps a new environment safe by default.
- To pause a deployment, edit the flag. The other secrets stay.
- The flag is stripped before secrets reach Fly.
- A host entry carries no folder secrets, because the app reads `/apps/X` at boot. Tenant entries carry the folder's variables and secrets.
- Tenant secrets are classified as **environment variables** (public, visible) or **secrets** (encrypted, hidden) with Infisical secret metadata. Set the `env` key to `true` for public ones.
- An app with no deployment switched on is left out of `apps`, and the reason is logged. A tenant-only app never deploys as a bare host.
- Empty folders without the flag are inert and silent. A folder with secrets but a missing or false flag is logged.
- `manual-tenant` and `manual-app` narrow the result. They never bypass a flag.

Infisical credentials are required whenever there is something to deploy. Without them the action fails.

The result is in the `apps` and `app-tenants` outputs.

## Multi-tenant setup

Set up your tenants in Infisical, then give the action credentials.

1. Store secrets in Infisical with this folder structure:

   ```json
   // host app, read by the app itself at boot
   /apps/<app-name>/<SECRET_NAME>

   // app deployed for a tenant, with app-specific secrets
   /tenants/<tenant-id>/apps/<app-name>/<SECRET_NAME>
   ```

   This example has the applications `api` and `web`, and the tenants `acme` and `globex`. `api` deploys as a host app only. `web` deploys as a host app and for both tenants in production, but only for `acme` in preview.

   ```json
   // production
   /apps/api/DEPLOY_ENABLED = "true"
   /apps/api/PUBLIC_URL = "https://api.example.com"
   /apps/web/DEPLOY_ENABLED = "true"
   /apps/web/PUBLIC_URL = "https://web.example.com"

   /tenants/acme/apps/web/DEPLOY_ENABLED = "true"
   /tenants/acme/apps/web/PUBLIC_URL = "https://acme.example.com"
   /tenants/acme/apps/web/API_KEY = "sk_acme*"
   /tenants/globex/apps/web/DEPLOY_ENABLED = "true"
   /tenants/globex/apps/web/PUBLIC_URL = "https://globex.example.com"
   /tenants/globex/apps/web/API_KEY = "sk_globex*"

   // preview: only the acme tenant of web has the flag, so web never
   // deploys as a bare host app there
   /tenants/acme/apps/web/DEPLOY_ENABLED = "true"
   ```

2. Classify each value as an environment variable or a secret, with Infisical's **secret metadata**:
   - **Environment variable** (public, visible): set the metadata key `env` to `true`.
   - **Secret** (encrypted, hidden): don't set the metadata, or set `env` to something else.

   Everything is a secret unless you mark it as an environment variable.

3. Switch deployments on. Add `DEPLOY_ENABLED = true` to the folder of each deployment, per environment. See [Deployment discovery](#deployment-discovery).

   This way you can have full multi-tenant deployments in production, but only a subset of apps and tenants in preview.

   > [!TIP]
   > To pause a deployment, set the flag to `false` instead of deleting the folder.

4. Add the Infisical client ID, client secret and project ID as GitHub secrets. Use them for the matching action inputs.
