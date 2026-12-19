<p align="center">
  <br />
  <img width="200" src="../../assets/cdwr-cloud.png" alt="codeware sthlm logo">
  <br />
  <br />
</p>

<h1 align='center'>Fly Build Action</h1>

<p align='center'>
  GitHub action that builds Docker images for Nx applications and pushes them to the Fly registry.
  <br />
  <br />
  &nbsp;
  <a href='../../LICENSING.md'><img src='https://img.shields.io/badge/License-FSL--1.1--MIT-green.svg' alt='FSL-1.1-MIT'></a>
  <br />
  <br />
</p>

Build Docker images for your Nx applications and push them to the Fly registry, without deploying.

The image references go to the [Fly Deployment Action](https://github.com/codeware-sthlm/cdwr/tree/main/packages/fly-deployment-action#readme), which then skips rebuilding. Splitting build from deploy lets you add steps in between, such as creating a Sentry release or running smoke tests against the built image.

## Required app setup

Each buildable app needs a Dockerfile and one of:

- `fly.{environment}.toml`, such as `fly.production.toml` or `fly.preview.toml`
- `fly.toml` (default)

## Usage

Run this action after the [nx-pre-deploy-action](https://github.com/codeware-sthlm/cdwr/tree/main/packages/nx-pre-deploy-action#readme). The `apps` and `environment` inputs are typically its outputs.

```yaml
build:
  needs: pre-deploy
  runs-on: ubuntu-latest

  outputs:
    images-path: ${{ steps.build.outputs.images-path }}

  steps:
    - uses: actions/checkout@v4

    # Install dependencies, build the action...

    - name: Install Fly CLI
      uses: superfly/flyctl-actions/setup-flyctl@master

    - name: Build Docker images
      id: build
      uses: ./packages/fly-build-action
      with:
        fly-api-token: ${{ secrets.FLY_API_TOKEN }}
        token: ${{ secrets.GITHUB_TOKEN }}
        apps: ${{ needs.pre-deploy.outputs.apps }}
        environment: ${{ needs.pre-deploy.outputs.environment }}
        app-details: ${{ needs.pre-deploy.outputs.app-tenants }}
```

`app-details` carries secret names only, never values.

`images-path` is a file path on the build runner. To use it in a later job, upload the file as an artifact and download it there, then pass the downloaded path to the deployment action's `images-path` input.

## Build arguments

Use `build-args` to pass values that must be embedded in the Docker image at build time, such as `NEXT_PUBLIC_*` variables or source map upload tokens.

> [!IMPORTANT]
> Declare each build arg in your Dockerfile with `ARG`, not `ENV`, so sensitive values don't persist in the final image.

```yaml
- uses: ./packages/fly-build-action
  with:
    build-args: |
      NEXT_PUBLIC_API_URL=https://api.example.com
      SENTRY_AUTH_TOKEN=${{ secrets.SENTRY_AUTH_TOKEN }}
```

## Inputs

| Input                   | Required | Default                        | What it does                                                                                                                                                                                    |
| ----------------------- | -------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps`                  | yes      | -                              | JSON array of `DeployableApp` objects from nx-pre-deploy-action. Each has `name`, `flyConfigFile` and `githubConfig`, and an optional `sentry` object applied as per-app `SENTRY_*` build args. |
| `token`                 | yes      | -                              | The token for repository authentication, such as `GITHUB_TOKEN`.                                                                                                                                |
| `fly-api-token`         | no       | -                              | A Fly API access token. Alternatively, set the `FLY_API_TOKEN` environment variable.                                                                                                            |
| `fly-org`               | no       | Your personal organisation     | The target organisation for your deployed applications.                                                                                                                                         |
| `fly-trace-cli`         | no       | `false`                        | Traces the Fly CLI commands. Secrets are redacted in the logs.                                                                                                                                  |
| `fly-console-logs`      | no       | `false`                        | Shows console logs for Fly CLI commands, such as Docker build logs.                                                                                                                             |
| `main-branch`           | no       | The repository default branch  | The main branch name.                                                                                                                                                                           |
| `environment`           | no       | Detected from the GitHub event | Overrides the deployment environment (`preview` or `production`).                                                                                                                               |
| `build-args`            | no       | Empty string                   | Build arguments for Docker, one `KEY=VALUE` per line. Declare each with `ARG` in your Dockerfile.                                                                                               |
| `app-details`           | no       | Empty object                   | JSON object mapping apps to deployment details, with optional `tenant`, `env` and `secretNames` (names only). Used to find multi-tenant apps, so one image is built per app.                    |
| `opt-out-depot-builder` | no       | `false`                        | Opts out of the default depot builder.                                                                                                                                                          |
| `pr-number`             | no       | From the event payload         | The pull request number the build belongs to. Takes precedence over the payload. Required for `preview` when the event carries no pull request.                                                 |

## Outputs

| Output        | What it does                                                                                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `environment` | The environment used for the build.                                                                                                                                                     |
| `images-path` | Path to a JSON file that maps project names to pushed image references. Pass it to the deployment action's `images-path` input. A file avoids secret scanning suppressing a job output. |
