<p align="center">
  <br />
  <img width="200" src="../../assets/cdwr-cloud.png" alt="codeware sthlm logo">
  <br />
  <br />
</p>

<h1 align='center'>Nx Migrate</h1>

<p align='center'>
  GitHub action that brings automatic <a href='https://nx.dev'>Nx</a> migrations to your workspace.
  <br />
  <br />
  &nbsp;
  <a href='../../LICENSING.md'><img src='https://img.shields.io/badge/License-FSL--1.1--MIT-green.svg' alt='FSL-1.1-MIT'></a>
  <br />
  <br />
</p>

Keep your Nx workspace up to date, with a pull request for each new Nx version.

The action checks your local Nx version for a newer one. If there is one, it runs the migration and tests the changes with your test setup. It then creates a pull request, which can auto-merge when all tests pass, as long as the repository allows auto-merge.

An open pull request for an Nx version is pending. It blocks a new pull request for the same version, which gives you time to fix breaking changes, or to review when auto-merge is off.

When a new Nx version is released, the action closes any pending pull requests and creates a new one. It deletes the pending branches.

## Usage

The package isn't deployed, so you can use the action only in this repository.

```yaml
- uses: actions/checkout@v4

# Install dependencies and tools...
# Build 'nx-migrate-action' package...

- name: Run Nx migrate
  uses: ./packages/nx-migrate-action
  with:
    token: ${{ secrets.BOT_TOKEN || secrets.GITHUB_TOKEN }}
```

## Permissions

The action needs two things: permission to create pull requests, and a token it can use.

### Pull requests

Allow GitHub Actions to create pull requests. Enable it for the repository in **Settings** -> **General** -> **Workflow permissions**.

### Token

The required `token` input needs to read and write to the repository, and manage pull requests. You have two options.

#### Use the default token

Use the default `GITHUB_TOKEN` and raise its permissions in the workflow:

```yml
permissions:
  contents: write
  pull-requests: write
```

> [!IMPORTANT]
> You can't use the default `GITHUB_TOKEN` if status checks on the created pull requests run on `push` or `pull_request` events. This is by design, to prevent recursive workflow runs.

There are two workarounds:

- Create a [Personal Access Token](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) (PAT), as in [Use a personal access token](#use-a-personal-access-token).
- Register a [GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) to authenticate, which is also more secure than a PAT. See [GitHub App settings](#github-app-settings).

#### Use a personal access token

Generate a [Personal Access Token](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) (PAT):

- A classic PAT needs the `repo` and `workflow` scopes.
- A fine-grained PAT needs `Contents`, `Pull requests` and `Workflows` set to `Read and write`.

Add the token to the repository secrets in **Settings** -> **Secrets and variables** -> **Actions**.

## Inputs

| Input                    | Required | Default                                 | What it does                                                                                                                                        |
| ------------------------ | -------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `token`                  | yes      | -                                       | A token that can handle pull requests and push to the main branch.                                                                                  |
| `main-branch`            | no       | The repository default branch           | The name of the main branch to merge into.                                                                                                          |
| `frequency`              | no       | `patch`                                 | Whether to check for `major`, `minor` or `patch` updates. An update lower than this value is skipped, so `patch` migrates all updates.              |
| `auto-merge`             | no       | `false`                                 | Enables auto-merge for non-major updates. See [`auto-merge`](#auto-merge).                                                                          |
| `committer`              | no       | The GitHub Actions bot user             | The committer as `Name <user@domain.io>`. See [`committer`](#committer).                                                                            |
| `author`                 | no       | The user who triggered the workflow run | The commit author as `Name <user@domain.io>`.                                                                                                       |
| `package-patterns`       | no       | `packages/**/package.json`              | Glob patterns for the `package.json` files that may contain Nx packages to update.                                                                  |
| `pull-request-assignees` | no       | Empty list                              | A comma separated list of assignees for the created pull request.                                                                                   |
| `skip-tests`             | no       | `false`                                 | Skips the base tests: build, lint and test. See [`skip-tests` and `skip-e2e`](#skip-tests-and-skip-e2e).                                            |
| `skip-e2e`               | no       | `false`                                 | Skips the e2e tests.                                                                                                                                |
| `check-token`            | no       | `false`                                 | Checks that the token is valid and has the required permissions, before the migration starts, for an early exit. See [`check-token`](#check-token). |
| `dry-run`                | no       | `false`                                 | Runs the action without making any changes.                                                                                                         |

### `auto-merge`

It is always `false` when auto-merge isn't enabled in the repository settings.

For major version updates the option is ignored. When it is `true`, the action adds a comment to the pull request that explains why auto-merge is off.

Auto-merge is also off when tests or e2e are enabled and fail. A comment in the pull request says so.

### `check-token`

Don't use this in production, since it might block the workflow from running.

### `committer`

Commits are signed automatically when `token` is generated from your own GitHub App. You then also need to give the same GitHub App details as the committer:

```yml
your-app[bot] <{APP_ID}+your-bot[bot]@users.noreply.github.com>
```

Read more about [GitHub commit signature verification](https://docs.github.com/en/authentication/managing-commit-signature-verification/about-commit-signature-verification).

### `skip-tests` and `skip-e2e`

> [!TIP]
> When status checks already cover the created pull request, you don't need to run tests in the action. Set `skip-tests` and `skip-e2e` to `true`, depending on what the checks cover.

When base tests aren't skipped, the action runs:

```sh
nx run-many -t lint,test,build -c ci
```

When e2e isn't skipped and the previous tests didn't fail, the action runs:

```sh
nx run-many -t e2e -c ci
```

> [!NOTE]
> If a command fails, auto-merge is disabled, even when `auto-merge` is `true`.

## Outputs

| Output            | What it does                                                           |
| ----------------- | ---------------------------------------------------------------------- |
| `current-version` | The current version of `@nx/workspace`.                                |
| `latest-version`  | The latest version of `@nx/workspace`.                                 |
| `update-type`     | The kind of update: `major`, `minor`, `patch` or `none` for no update. |
| `is-migrated`     | Whether a migration was performed.                                     |
| `pull-request`    | The pull request number, when there is one.                            |

## Prompt migrations

Nx 23 introduced prompt migrations, which an AI agent applies instead of a generator. The agentic flow is interactive-only, so it never runs in CI.

The action detects these migrations and lists them in the pull request body. It keeps auto-merge disabled until you have applied them manually.

The prompt files are written to `tools/ai-migrations/` and committed to the pull request branch. To apply them, check out the branch and run the prompts in the listed order.

The action doesn't pass `--agentic` in any form, so `nx.json` is the single owner of the agentic choice:

```jsonc
{
  "migrate": {
    "agentic": true // or an agent id: "claude-code", "codex", "opencode"
  }
}
```

> [!NOTE]
> When the agentic flow runs, `migrate.agentic` also enables per-migration commits by default.

## GitHub App settings

1. Register a GitHub App as described in [Register a GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app), with these settings:
   - Webhook is not needed, so uncheck `Active` under `Webhook`.
   - Under `Repository permissions`, select:
     - `Contents` with `Write & Read` access
     - `Pull requests` with `Write & Read` access
     - `Workflows` with `Write & Read` access
   - Under `Organization permissions`, select `Members` with `Read` access. This is optional, and lets you use teams in inputs.

2. When the app is created, generate a private key and store it securely together with the generated PEM file.

3. Install the app to the repositories you want to run the action in.

4. Create secrets and select which repositories to expose them to. The names can be anything you like.
   - `APP_ID`: the GitHub App ID
   - `APP_PRIVATE_KEY`: the private key

5. Add a step to your workflow that generates a token at run time:

   ```yml
   - uses: actions/create-github-app-token@v1
     id: generate-token
     with:
       app-id: ${{ secrets.APP_ID }}
       private-key: ${{ secrets.APP_PRIVATE_KEY }}

   - uses: actions/checkout@v4

   # Install dependencies and tools...
   # Build 'nx-migrate-action' package...

   - name: Run Nx migrate
     uses: ./packages/nx-migrate-action
     with:
       token: ${{ steps.generate-token.outputs.token }}
   ```

## Run locally

To run the action on your machine with [act](https://github.com/nektos/act), see [ACT.md](../../.github/workflows/ACT.md).
