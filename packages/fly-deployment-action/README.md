<p align="center">
  <br />
  <img width="200" src="../../assets/cdwr-cloud.png" alt="codeware sthlm logo">
  <br />
  <br />
</p>

<h1 align='center'>Fly Deployment Action</h1>

<p align='center'>
  GitHub action that brings automatic <a href='https://fly.io'>Fly.io</a> deployments to your <a href='https://nx.dev'>Nx</a>  workspace.
  <br />
  <br />
  &nbsp;
  <a href='../../LICENSING.md'><img src='https://img.shields.io/badge/License-FSL--1.1--MIT-green.svg' alt='FSL-1.1-MIT'></a>
  <br />
  <br />
</p>

Deploy the applications of your [Nx](https://nx.dev) workspace to [Fly.io](https://fly.io).

It fits the [Nx Pre-deploy Action](https://github.com/codeware-sthlm/cdwr/tree/main/packages/nx-pre-deploy-action#readme) for multi-tenant setups.

## Required app setup

Each deployable app needs:

1. A `github.json` file in the app root, with the deployment configuration and optional postgres settings.
2. A Fly.io configuration, which is one of:
   - `fly.{environment}.toml`, such as `fly.production.toml` or `fly.preview.toml`
   - `fly.toml` (default)
   - For existing apps, the remote configuration is fetched and used.

Apps without a `github.json` file are skipped during deployment.

### Fly configuration selection

The action picks the configuration in this order:

1. Existing apps: saves and uses the remote configuration from Fly.io.
2. New apps: looks for the environment-specific config, such as `fly.production.toml`.
3. New apps: falls back to `fly.toml`.
4. No config found: skips the deployment.

> [!TIP]
> To disable deployment for an app, remove or rename its Fly configuration file. For manual deployments, rename it to `fly.local.toml`.

## Usage

Run this action after the [fly-build-action](https://github.com/codeware-sthlm/cdwr/tree/main/packages/fly-build-action#readme) and the [nx-pre-deploy-action](https://github.com/codeware-sthlm/cdwr/tree/main/packages/nx-pre-deploy-action#readme). The `apps` and `environment` inputs are typically outputs from `nx-pre-deploy-action`. The `images-path` input is the `images-path` output from `fly-build-action`.

The build job's `images-path` is a file path on its runner. Upload that file as an artifact in the build job, and download it in the deploy job before you pass the path.

```yaml
deploy:
  needs: [pre-deploy, build]
  runs-on: ubuntu-latest

  steps:
    - uses: actions/checkout@v4

    # Install dependencies, build the action...

    - name: Install Fly CLI
      uses: superfly/flyctl-actions/setup-flyctl@master

    - name: Download images artifact
      uses: actions/download-artifact@v4
      with:
        name: fly-built-images-${{ github.run_id }}
        path: ${{ runner.temp }}/fly-images

    - name: Deploy to Fly
      uses: ./packages/fly-deployment-action
      with:
        fly-api-token: ${{ secrets.FLY_API_TOKEN }}
        token: ${{ secrets.GITHUB_TOKEN }}
        apps: ${{ needs.pre-deploy.outputs.apps }}
        environment: ${{ needs.pre-deploy.outputs.environment }}
        app-details: ${{ needs.pre-deploy.outputs.app-tenants }}
        images-path: ${{ runner.temp }}/fly-images/fly-built-images.json
        infisical-client-id: ${{ secrets.INFISICAL_READ_CLIENT_ID }}
        infisical-client-secret: ${{ secrets.INFISICAL_READ_CLIENT_SECRET }}
        infisical-project-id: ${{ secrets.INFISICAL_PROJECT_ID }}
```

## Environment

The GitHub event decides the environment, unless you set the `environment` input:

- Pull requests deploy to `preview`.
- A push to main deploys to `production`.

The deployed apps get these environment variables: `DEPLOY_ENV`, `APP_NAME`, `PR_NUMBER` and `TENANT_ID`.

The environment detection and the affected apps analysis are described in the [Nx Pre-deploy Action](https://github.com/codeware-sthlm/cdwr/tree/main/packages/nx-pre-deploy-action#features).

## Inputs

| Input                     | Required | Default                             | What it does                                                                                                                                                                                                                                                                              |
| ------------------------- | -------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `environment`             | yes      | -                                   | The deployment environment (`preview` or `production`), resolved by the pre-deploy action.                                                                                                                                                                                                |
| `apps`                    | yes      | -                                   | JSON array of `DeployableApp` objects from nx-pre-deploy-action. Each has `name`, `flyConfigFile` and `githubConfig`, and an optional `sentry` object applied as per-app `SENTRY_*` runtime env on top of `env`.                                                                          |
| `token`                   | yes      | -                                   | The token for repository authentication, such as `GITHUB_TOKEN`.                                                                                                                                                                                                                          |
| `fly-api-token`           | no       | -                                   | A Fly API access token. Alternatively, set the `FLY_API_TOKEN` environment variable.                                                                                                                                                                                                      |
| `fly-org`                 | no       | Your personal organisation          | The target organisation for your deployed applications.                                                                                                                                                                                                                                   |
| `fly-region`              | no       | The fastest location, auto-detected | The target region for your deployed applications.                                                                                                                                                                                                                                         |
| `fly-trace-cli`           | no       | `false`                             | Traces the Fly CLI commands. Secrets are redacted in the logs.                                                                                                                                                                                                                            |
| `fly-console-logs`        | no       | `false`                             | Shows console logs for Fly CLI commands, such as Docker build logs.                                                                                                                                                                                                                       |
| `env`                     | no       | Empty string                        | Environment variables for the deployed applications, one `KEY=VALUE` per line.                                                                                                                                                                                                            |
| `secrets`                 | no       | Empty string                        | Secrets for the deployed applications, one `KEY=VALUE` per line.                                                                                                                                                                                                                          |
| `app-details`             | no       | Empty object                        | JSON object that maps apps to their deployments. See [`app-details`](#app-details).                                                                                                                                                                                                       |
| `images-path`             | no       | -                                   | Path to a JSON file that maps app names to pre-built image references. Preferred over `images`, since it avoids secret scanning on job outputs. Typically the `images-path` output of fly-build-action.                                                                                   |
| `images`                  | no       | Empty object                        | JSON object that maps app names to pre-built image references, such as `{"cms":"registry.fly.io/cdwr-cms:deployment-xyz"}`. The deploy skips Docker builds for these. Use `images-path` instead when you consume the build action. Without images, each app builds its own during deploy. |
| `infisical-client-id`     | no       | -                                   | The Infisical client ID for reading tenant secrets. Needed only when a tenant deployment names secrets.                                                                                                                                                                                   |
| `infisical-client-secret` | no       | -                                   | The Infisical client secret for reading tenant secrets. Needed only when a tenant deployment names secrets.                                                                                                                                                                               |
| `infisical-project-id`    | no       | -                                   | The Infisical project ID for reading tenant secrets. Needed only when a tenant deployment names secrets.                                                                                                                                                                                  |
| `infisical-site`          | no       | `eu`                                | The Infisical site to use (`eu` or `us`).                                                                                                                                                                                                                                                 |
| `pr-number`               | no       | From the event payload              | The pull request number the deployment belongs to. Takes precedence over the payload. Required for `preview` when the event carries no pull request.                                                                                                                                      |
| `opt-out-depot-builder`   | no       | `false`                             | Opts out of the default depot builder.                                                                                                                                                                                                                                                    |

### `app-details`

Pass a JSON object that maps app names to their deployment configurations. It supports multi-tenant deployments and multi-deployment scenarios, such as several environments. It is typically the output of the [Nx Pre-deploy Action](https://github.com/codeware-sthlm/cdwr/tree/main/packages/nx-pre-deploy-action#readme).

To set up multi-tenant configuration in Infisical, see the [multi-tenant setup](https://github.com/codeware-sthlm/cdwr/tree/main/packages/nx-pre-deploy-action#multi-tenant-setup).

```json
{
  "web": [
    {
      "tenant": "acme",
      "env": { "PUBLIC_URL": "https://acme.example.com" },
      "secretNames": ["API_KEY"]
    },
    {
      "tenant": "globex",
      "env": { "PUBLIC_URL": "https://globex.example.com" },
      "secretNames": ["API_KEY"]
    }
  ],
  "cms": [{ "tenant": "acme" }]
}
```

How the action treats it:

- Each app deploys once per deployment configuration.
- Apps get unique names: `<base-app-name>-<tenant-id>`, such as `cdwr-web-acme` and `cdwr-web-globex`.
- The `TENANT_ID` environment variable is set for each deployment.
- Global `env` and `secrets` merge with the deployment-specific config. The deployment wins.
- The `tenant` field is optional. You can give `env` and `secretNames` without a tenant for multi-deployment scenarios, such as different configurations for staging and production.
- An app with an empty array, or without `app-details`, deploys once with the global config only.

This example sets `GLOBAL_VAR` and `SHARED_SECRET` for all deployments. A deployment-specific value with the same key takes precedence.

```yaml
- name: Deploy
  uses: ./packages/fly-deployment-action
  with:
    app-details: ${{ needs.pre-deploy.outputs.app-tenants }}
    env: |
      GLOBAL_VAR=shared-value
    secrets: |
      SHARED_SECRET=xyz
```

### Tenant secrets

`app-details` carries secret _names_ only, never values. A job output is printed in the log of every step that takes it.

The action reads the values from Infisical itself and masks them in the log. This needs `infisical-client-id`, `infisical-client-secret` and `infisical-project-id`, and optionally `infisical-site`. It does so only when a tenant deployment names secrets.

- Without credentials, or when Infisical can't be read, only the deployments that name secrets fail. The rest still deploy.
- A name missing in Infisical fails that tenant's deployment, and the error names the secret.
- A secret added since pre-deploy is ignored with a warning.

### Global secrets and env

`secrets` passes secrets to all deployed apps as Fly secrets. They merge with the deployment-specific secrets from `app-details`, and the deployment-specific ones win.

Give the secrets as multiline key/value strings:

```yaml
- uses: ./packages/fly-deployment-action
  with:
    secrets: |
      SECRET_KEY1=secret-value1
      SECRET_KEY2=secret-value2
```

> [!NOTE]
> The `env` input works the same way.

## Outputs

| Output              | What it does                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `environment`       | The environment used for deployment.                                                                                                                                                 |
| `failed`            | A list of project names that failed to deploy.                                                                                                                                       |
| `deployed-projects` | JSON array of the Nx project names that deployed, deduplicated. A multi-tenant app deploys once per tenant but appears once. Use this, not `deployed`, to match a project name.      |
| `deployed`          | JSON object of the deployed project labels and their URLs. Keys are `project (tenant)` for tenant-scoped deployments, so they are display labels, not project names.                 |
| `projects`          | JSON array of all deployment results (deployed, failed, skipped). Each item has an `action` field (`deploy`, `destroy`, `failed` or `skipped`) and the relevant properties.          |
| `projects-path`     | Path to a JSON file with the projects array. Use it instead of `projects` to avoid secret scanning suppressing the output. Upload it as an artifact and pass the downloaded path on. |

A `failed` item has `appOrProject` and `error`, and when known `failureClass` (`transient` when a rerun can get past it, else `needs-fix`), `errorLine` (the error on one line), `app` (the Fly app name), `projectName` (the Nx project, without tenant suffix) and `tenant`.
