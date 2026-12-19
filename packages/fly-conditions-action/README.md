<p align="center">
  <br />
  <img width="200" src="../../assets/cdwr-cloud.png" alt="codeware sthlm logo">
  <br />
  <br />
</p>

<h1 align='center'>Fly Conditions Action</h1>

<p align='center'>
  GitHub action that analyzes deployment conditions and decides whether the Fly.io pipeline should run.
  <br />
  <br />
  &nbsp;
  <a href='../../LICENSING.md'><img src='https://img.shields.io/badge/License-FSL--1.1--MIT-green.svg' alt='FSL-1.1-MIT'></a>
  <br />
  <br />
</p>

Decide whether the Fly.io deployment pipeline should run, before any other job starts.

The action outputs `skip: 'true'` when deployment is suppressed, or `skip: 'false'` when the pipeline proceeds.

## Rules

The action applies these rules in order:

1. `workflow_dispatch`: always continue.
2. Blocked branch prefixes (`renovate`, `update-nx-workspace`): skip.
3. Non-`pull_request` events: always continue.
4. PR `closed`: continue, which triggers the cleanup jobs.
5. PR `labeled`: continue only if the PR is open and the label just added is the preview label.
6. All other PR events (`opened`, `reopened`, `synchronize`): continue only if the preview label is present.

> [!NOTE]
> The action never adds the label. It is an opt-in, set by hand or by the agent queue once a PR is ready to test.

## Usage

```yaml
jobs:
  analyze-conditions:
    runs-on: ubuntu-latest
    outputs:
      skip: ${{ steps.conditions.outputs.skip }}

    steps:
      - uses: actions/checkout@v4

      # Install dependencies, build the action...

      - name: Analyze deployment conditions
        id: conditions
        uses: ./packages/fly-conditions-action
        with:
          preview-label: preview-deploy
          token: ${{ secrets.GITHUB_TOKEN }}

  next-job:
    needs: analyze-conditions
    if: needs.analyze-conditions.outputs.skip != 'true'
    ...
```

## Inputs

| Input           | Required | Default | What it does                                                                                                                                  |
| --------------- | -------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `preview-label` | yes      | -       | The GitHub label that gates preview deployments on pull requests. Adding it deploys the PR, and later events deploy only while it is present. |
| `token`         | yes      | -       | The token for repository authentication, such as `GITHUB_TOKEN`.                                                                              |

## Outputs

| Output | What it does                                                                     |
| ------ | -------------------------------------------------------------------------------- |
| `skip` | `'true'` when the pipeline should be skipped, `'false'` when it should continue. |
