# Packages

The packages built in this repo: three published to npm, and the GitHub Actions that run its own
delivery pipeline.

| Package             | What it does                                                     | Licence |
| ------------------- | ---------------------------------------------------------------- | ------- |
| `@cdwr/nx-payload`  | An Nx plugin that adds Payload apps to any Nx workspace.         | MIT     |
| `create-nx-payload` | Creates a new Nx workspace with a Payload app, using the plugin. | MIT     |
| `@cdwr/fly-node`    | A Node wrapper for the Fly CLI, for deploys from code.           | MIT     |

Their versions and changelogs are made with `cdwr release`, and GitHub Actions publishes each
tagged version.

The other packages are GitHub Actions that this repo's workflows use with
`uses: ./packages/<name>`: they decide what deploys, build the images, deploy to Fly.io, remove
closed previews, write the changelogs, comment on pull requests and keep Nx up to date.

A GitHub Action can't be installed from npm, so these are marked `private` and left out of
`nx release`. They are not on the GitHub Marketplace either.
