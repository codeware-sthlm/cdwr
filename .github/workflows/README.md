# CI workflows

The GitHub Actions workflows that check, deploy and publish this repo, and what starts each one.

Every workflow can also be started by hand from the Actions tab (`workflow_dispatch`). To run one on
your machine, see [Run workflows locally with act](ACT.md).

## Checks

| Workflow                       | Starts on                                                                                               | What it does                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| [CI](ci.yml)                   | pull request, merge queue, push to `main` or a `renovate/**` branch                                     | Format check, then lint, typecheck, test and build of the affected projects. Reads the capability diff on PRs.                     |
| [CI Extended](ci-extended.yml) | pull request, merge queue, push to `main`                                                               | E2E and integration tests of the affected projects, and the quick `nx-payload` e2e.                                                |
| [E2E Matrix](e2e-matrix.yml)   | weekdays at 05:00 UTC, push to `main`, pull request                                                     | The affected e2e tests on Linux, macOS and Windows with npm, pnpm and yarn. A pull request runs it only with the `full-e2e` label. |
| [Chromatic](chromatic.yml)     | pull request, push to `main`                                                                            | Publishes the Storybook of the affected projects to Chromatic.                                                                     |
| [CDWR Desk](desk.yml)          | pull request or push to `main` that touches `apps/desk`, `desk.yml`, `package.json` or `pnpm-lock.yaml` | Builds the desk app.                                                                                                               |

## Deploys and images

| Workflow                                 | Starts on                                                                    | What it does                                                                                                                                                                                                  |
| ---------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Fly Deployment](fly-deployment.yml)     | push to `main`, pull request opened, reopened, pushed to, labelled or closed | Deploys the apps with a version bump and a deployment switched on in Infisical: to production from `main`, and to a preview from a PR with the `preview-deploy` label. Closing the PR tears the preview down. |
| [Desk image](desk-image.yml)             | push to `main` that touches the desk or the libs it reaches                  | Builds the desk as a static site image, served by the NUC.                                                                                                                                                    |
| [Agent host image](agent-host-image.yml) | push to `main` that touches `apps/agent-host` or `tools/cdwr/agent-queue`    | Builds the agent host image.                                                                                                                                                                                  |

> [!NOTE]
> Fly Deployment starts without waiting for CI, and skips Renovate and Nx migration branches.

## Releases and upkeep

| Workflow                                       | Starts on                                               | What it does                                                                                                                   |
| ---------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| [Publish package](publish-package.yml)         | a package tag such as `core-2.0.0`, a published release | Stages the tagged package on npm, where it waits for approval. Started by hand without a tag, it stages every pending package. |
| [Nx migrate](nx-migrate.yml)                   | every day at 06:00 UTC                                  | Runs the [Nx Migrate action](../../packages/nx-migrate-action/README.md) to update Nx.                                         |
| [Preview database sweep](preview-db-sweep.yml) | Mondays at 04:00 UTC                                    | Drops preview databases that a failed or cancelled teardown left behind.                                                       |
| [Preview tag sweep](preview-tag-sweep.yml)     | Mondays at 05:00 UTC                                    | Removes preview release tags that a failed or cancelled teardown left behind.                                                  |
