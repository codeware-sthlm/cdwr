<p align="center">
  <br />
  <img width="200" src="../../assets/cdwr-cloud.png" alt="codeware sthlm logo">
  <br />
  <br />
</p>

<h1 align='center'>PR Comment Action</h1>

<p align='center'>
  GitHub action that posts a deployment status comment to a pull request.
  <br />
  <br />
  &nbsp;
  <a href='../../LICENSING.md'><img src='https://img.shields.io/badge/License-FSL--1.1--MIT-green.svg' alt='FSL-1.1-MIT'></a>
  <br />
  <br />
</p>

Post the deployment status of a pull request as a comment on it.

The action updates the comment on each run, so the PR always shows the latest state. The comment lists the deployed URLs and any failures.

## Usage

Run this action last, after the [fly-deployment-action](https://github.com/codeware-sthlm/cdwr/tree/main/packages/fly-deployment-action#readme). This example uses its `deployed` and `failed` outputs.

```yaml
pr-comment:
  needs: [pre-deploy, deploy]
  if: always() && github.event_name == 'pull_request' && github.event.action != 'closed'
  runs-on: ubuntu-latest

  steps:
    - uses: actions/checkout@v4

    # Install dependencies, build the action...

    - name: Post PR comment
      uses: ./packages/pr-comment-action
      with:
        pull-request: ${{ github.event.number }}
        environment: ${{ needs.deploy.outputs.environment }}
        deployed: ${{ needs.deploy.outputs.deployed }}
        failed: ${{ needs.deploy.outputs.failed }}
        token: ${{ secrets.GITHUB_TOKEN }}
```

## Inputs

| Input             | Required | Default      | What it does                                                                                                                                                                                                |
| ----------------- | -------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pull-request`    | yes      | -            | The pull request number to comment on.                                                                                                                                                                      |
| `environment`     | yes      | -            | The deployment environment (`preview` or `production`).                                                                                                                                                     |
| `token`           | yes      | -            | The token for repository authentication, such as `GITHUB_TOKEN`.                                                                                                                                            |
| `deployed`        | no       | Empty object | JSON object that maps project names to deployed URLs, such as `{"web":"https://my-app-pr-42.fly.dev"}`.                                                                                                     |
| `failed`          | no       | Empty array  | JSON array of project names that failed to deploy, such as `["web", "cms"]`.                                                                                                                                |
| `projects`        | no       | -            | JSON array of all deployment results from fly-deployment-action. Each item has an `action` field (`deploy`, `destroy` or `failed`). Renders a unified status table, preferred over `deployed` and `failed`. |
| `projects-path`   | no       | -            | Path to a JSON file with the projects array, from the `projects-path` output of fly-deployment-action. Preferred over `projects`, since it avoids secret scanning suppressing job outputs.                  |
| `changelogs-path` | no       | -            | Path to a JSON file that maps project names to rendered markdown changelogs, from the `changelogs-path` output of nx-changelog-action. Each app renders as a collapsed section below the status table.      |
