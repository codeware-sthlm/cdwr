<p align="center">
  <br />
  <img width="200" src="../../assets/cdwr-cloud.png" alt="codeware sthlm logo">
  <br />
  <br />
</p>

<h1 align='center'>Fly Destroy Action</h1>

<p align='center'>
  GitHub action that destroys Fly.io preview applications when a pull request is closed.
  <br />
  <br />
  &nbsp;
  <a href='../../LICENSING.md'><img src='https://img.shields.io/badge/License-FSL--1.1--MIT-green.svg' alt='FSL-1.1-MIT'></a>
  <br />
  <br />
</p>

Destroy the Fly.io preview apps of a pull request when it closes.

Run it on the PR `closed` event. It cleans up every preview app of that PR, including multi-tenant deployments.

## Usage

```yaml
destroy:
  if: github.event_name == 'pull_request' && github.event.action == 'closed'
  runs-on: ubuntu-latest

  steps:
    - uses: actions/checkout@v4

    # Install dependencies, build the action...

    - name: Install Fly CLI
      uses: superfly/flyctl-actions/setup-flyctl@master

    - name: Destroy preview apps
      uses: ./packages/fly-destroy-action
      with:
        fly-api-token: ${{ secrets.FLY_API_TOKEN }}
        token: ${{ secrets.GITHUB_TOKEN }}
        # Optional: also drop the PR's database
        postgres-cluster: ${{ vars.FLY_POSTGRES_PREVIEW }}
        database-name: cdwr_cms_${PR_NUMBER}
```

## Inputs

| Input              | Required | Default | What it does                                                                                                                                    |
| ------------------ | -------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `token`            | yes      | -       | The token for repository authentication, such as `GITHUB_TOKEN`.                                                                                |
| `fly-api-token`    | no       | -       | A Fly API access token. Alternatively, set the `FLY_API_TOKEN` environment variable.                                                            |
| `fly-trace-cli`    | no       | `false` | Traces the Fly CLI commands. Secrets are redacted in the logs.                                                                                  |
| `fly-console-logs` | no       | `false` | Shows console logs for Fly CLI commands.                                                                                                        |
| `postgres-cluster` | no       | -       | The preview Postgres cluster app whose databases and roles are dropped for closed pull requests. Set together with `database-name`.             |
| `database-name`    | no       | -       | The database name template. It must contain `${PR_NUMBER}` exactly once, such as `cdwr_cms_${PR_NUMBER}`. Set together with `postgres-cluster`. |
| `dry-run`          | no       | `false` | Lists what would be destroyed or dropped, without doing it.                                                                                     |

## Outputs

| Output              | What it does                                                                |
| ------------------- | --------------------------------------------------------------------------- |
| `destroyed`         | A list of app names that were destroyed.                                    |
| `skipped`           | A list of app names that were skipped, such as when destroying them failed. |
| `dropped-databases` | A list of database names that were dropped.                                 |
| `skipped-databases` | A list of database names that could not be dropped.                         |

## Databases

Set `postgres-cluster` and `database-name` together to also drop preview databases. Leave both empty to skip databases. Setting only one fails the action.

- `database-name` is a template and must contain `${PR_NUMBER}` exactly once, for example `cdwr_cms_${PR_NUMBER}`. Every database on the cluster that matches it and whose pull request is closed is dropped. So are the roles Fly created for closed PRs' apps, such as `cdwr_cms_pr_575_moon`.
- The password is the cluster's own `OPERATOR_PASSWORD`, read inside the machine over `fly ssh`. You pass no database credentials to the action.
- The cluster's volume usage is reported first, with a warning at 80% or more.
- A failed drop is a warning, never a failed job.
- `dry-run: true` lists what would be destroyed or dropped, without doing it.
