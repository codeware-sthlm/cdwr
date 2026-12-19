<p align="center">
  <br />
  <img width="200" src="./assets/cdwr-cloud.png" alt="codeware sthlm logo">
  <br />
  <br />
</p>

<h1 align='center'>cdwr</h1>

<p align='center'>
  The Codeware platform monorepo: a multi-tenant cms and the tools that build and ship it.
  <br />
  <br />
  <a href='https://www.npmjs.com/package/@cdwr/nx-payload'><img src='https://img.shields.io/npm/v/@cdwr/nx-payload?label=%40cdwr%2Fnx-payload' alt='@cdwr/nx-payload npm'></a>
  &nbsp;
  <a href='./LICENSING.md'><img src='https://img.shields.io/badge/Platform-FSL--1.1--MIT-green.svg' alt='Platform: FSL-1.1-MIT'></a>
  &nbsp;
  <a href='./LICENSING.md'><img src='https://img.shields.io/badge/npm%20packages-MIT-green.svg' alt='npm packages: MIT'></a>
  <br />
  <br />
</p>

You need Node 22, pnpm, Docker and an Infisical login to work in it.

## The cms

A multi-tenant cms built on [Payload](https://payloadcms.com) v3 and Next.js. One app serves
each tenant's site and its admin. Tenants get custom domains with automatic certificates, content
scoped to their workspace, forms, bookings and a themed admin.

## Packages

Three packages are published to npm. They are developed here, against the platform that uses
them.

| Package                                                   | What it does                                                                 | Get started                   |
| --------------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------- |
| [@cdwr/nx-payload](packages/nx-payload/README.md)         | Adds [Payload](https://payloadcms.com) to an [Nx](https://nx.dev) workspace. | `npx nx add @cdwr/nx-payload` |
| [create-nx-payload](packages/create-nx-payload/README.md) | Creates a new Nx workspace with a Payload app.                               | `npx create-nx-payload`       |
| [@cdwr/fly-node](packages/fly-node/README.md)             | Runs the Fly CLI from Node, for deploys to [Fly.io](https://fly.io).         | `npm i @cdwr/fly-node`        |

The other packages are GitHub Actions for this repo's own pipeline, and are not published.
[Packages](libs/shared/util/docs/sections/packages.md) says what they do.

## Deployment

Apps deploy to [Fly.io](https://fly.io) from GitHub Actions. An app ships when its conventional
commits produce a version bump and its range holds a runtime change, so a docs-only change
deploys nothing ([ARCHITECTURE.md](ARCHITECTURE.md) has the rule). Merging to `main` deploys production, and a pull request with the
`preview-deploy` label gets its own preview environment.

## Tooling

`pnpm cdwr` is the developer CLI for deployments, databases, tenants, secrets and releases. Its
commands are in [tools/cdwr/README.md](tools/cdwr/README.md).

Releases are cut from a developer's machine with `pnpm cdwr release`. GitHub Actions then publishes
the tagged packages to npm.

## Docs

- [Run the cms on your machine](apps/cms/README.md).
- [How the workspace is built, deployed and configured](ARCHITECTURE.md).
