<p align="center">
  <br />
  <img width="200" src="https://raw.githubusercontent.com/codeware-sthlm/cdwr/main/assets/cdwr-cloud.png" alt="codeware sthlm logo">
  <br />
  <br />
</p>

<h1 align='center'>Fly Node</h1>

<p align='center'>
  The Fly CLI node wrapper for programmatic deployments to <a href='https://fly.io'>Fly.io</a>.
  <br />
  <br />
  <a href='https://www.npmjs.com/package/@cdwr/fly-node'><img src='https://img.shields.io/npm/v/@cdwr/fly-node?label=npm%20version' alt='@cdwr/fly-node npm'></a>
  &nbsp;
  <a href='https://opensource.org/licenses/MIT'><img src='https://img.shields.io/badge/License-MIT-green.svg' alt='MIT'></a>
  <br />
  <br />
</p>

Deploy and manage [Fly.io](https://fly.io) apps from Node with a lightweight, fully typed wrapper around the Fly CLI.

It has only one dependency, [Zod](https://zod.dev/), for validating the responses from the Fly API. It is built with a configuration-first approach: you provide a `fly.toml` file and an API token, and the library handles the boilerplate.

> [!NOTE]
> The library follows the `flyctl` command structure and focuses on blueprint deployments. It is built for the needs at Codeware Sthlm, but aims to work for any Fly.io app.

## Installation

```bash
npm install @cdwr/fly-node
```

### Fly CLI requirements

> [!IMPORTANT]
> This library requires the Fly CLI (`flyctl`) to be installed and accessible in your PATH.

The version used in tests is in [`verified-version.json`](https://github.com/codeware-sthlm/cdwr/blob/main/packages/fly-node/verified-version.json), the same file CI installs from, so the two cannot drift apart.

Install the Fly CLI:

- **macOS**: `brew install flyctl`
- **Linux/WSL**: `curl -L https://fly.io/install.sh | sh`
- **Windows**: `pwsh -Command "iwr https://fly.io/install.ps1 -useb | iex"`
- **Manual installation**: See the [official docs](https://github.com/superfly/flyctl?tab=readme-ov-file#installation)

Verify the installation:

```sh
flyctl version
```

## Usage

The library behaves just like the Fly CLI tool regarding all default values.

For any command you run, your local `flyctl` installation is verified. If it's not present, the command aborts with an exception.

> [!TIP]
> Instead of `flyctl` you can also use `fly` if preferred.

## Authentication

The library supports these authentication methods to Fly.io, in order:

1. authenticate locally via `flyctl auth login`
2. provide a token when creating the Fly instance
3. set the access token environment variable `FLY_ACCESS_TOKEN`
4. set the API token environment variable `FLY_API_TOKEN`

> [!NOTE]
> See [Fly Docs about security tokens](https://fly.io/docs/security/tokens/) for more details.

### Flaky `--access-token` flag

From version **0.3.210** the access token flag has a regression, reported in <https://github.com/superfly/flyctl/issues/4648>.

> [!IMPORTANT]
> To avoid pinning a previous version, this library no longer relies on the `--access-token` flag. When a token is provided to the Fly instance, the library sets `FLY_ACCESS_TOKEN` internally.

This workaround might change depending on how the Fly team responds to the issue. The intention is to handle this internally without affecting the library API.

## Create a Fly instance

Create a `Fly` instance to run commands on.

```ts
import { Fly } from '@cdwr/fly-node';

const fly = new Fly();

// Provide a Fly token
const fly = new Fly({ token: 'my-fly-token' });
```

| Name              | Description                                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `token`           | Fly access token, when none of `FLY_ACCESS_TOKEN` or `FLY_API_TOKEN` is provided.                                               |
| `app` or `config` | Name of the application or the path to the fly configuration file to run all commands on.                                       |
| `org`             | Target organisation for your created apps. Defaults to your personal organisation.                                              |
| `region`          | Target region for your deployed apps. Defaults to auto-detect the fastest location.                                             |
| `logger`          | Custom logger for the library. Defaults to using `console.log()` and `console.error()`. CLI tracing can be enabled when needed. |

## Use the library in a monorepo

When you run `flyctl` in your terminal, it looks for a `fly.toml` file in your current working directory. If there is none, you have to provide the `app` or `config` option for any command to run. This is what you have in a monorepo setup, where the `fly.toml` configuration files are probably in the application folders.

The `Fly` class works the same way at its default configuration. You can also provide the `app` or `config` option when creating the instance, to let the commands know where to run.

To create an instance for `my-app` from its configuration file:

```ts
const fly = new Fly({ config: 'apps/my-app/fly.toml' });
```

Any command run on this instance is executed on `my-app`.

Similarly, when you have an application named `your-app` on Fly.io, create an instance for it by name:

```ts
const fly = new Fly({ app: 'your-app' });
```

Any command run on this instance is executed on `your-app`.

The commands supported by this library that have `app` or `config` options override the instance application when you provide them. This gives you the default `flyctl` CLI behaviour, with more flexibility depending on your repository structure.

## Check that the Fly client is ready

The library verifies that the Fly client is ready for any command you run (see [Installation](#installation)). You can also verify it manually, without running any commands.

### `fly.isReady()`

Checks that the Fly client is ready, and logs a message to the console when it is.

```ts
const isReady = await fly.isReady(); // true or false

// Or use assertion mode
const isReady = await fly.isReady('assert'); // throws error if false
```

| Argument | Description                                   |
| -------- | --------------------------------------------- |
| `assert` | Throws an error instead of returning `false`. |

### `fly.cli.isInstalled()`

Checks if the Fly CLI is installed.

```ts
const isInstalled = await fly.cli.isInstalled(); // true or false
```

### `fly.cli.version()`

Gets the installed Fly CLI version.

```ts
const { version } = await fly.cli.version();
```

## Deploy apps and machines

### `fly.apps.create()`

Creates an application that is not deployed yet. You can add secrets, domains and more, and deploy later when ready.

```ts
await fly.apps.create(); // name: 'some-app-name-123'

// Create application 'foo-app' in the instance organisation
await fly.apps.create({ app: 'foo-app' });

// Create application 'bar-app' in organisation 'baz'
await fly.apps.create({ app: 'bar-app', org: 'baz' });
```

| Option | Description                                                        |
| ------ | ------------------------------------------------------------------ |
| `app`  | Name of the application to create. Defaults to a generated name.   |
| `org`  | Target organisation. Defaults to the organisation of the instance. |

> [!TIP]
> Creating an application is not necessary before deploying, the library does it for you.

### `fly.apps.destroy()`

Destroys the application completely.

```ts
await fly.apps.destroy('foo-app');
```

When the application is attached to one or many Postgres clusters, it is detached from all before it gets destroyed. A failed detach throws and leaves the application in place. Pass `allowDetachFailure` to destroy it anyway. Each failed detach is logged and returned, and a failed destroy still throws.

```ts
const { detachFailures } = await fly.apps.destroy('foo-app', {
  allowDetachFailure: true
});
// [{ cluster: 'pg-cluster', error: '...' }]
```

| Option               | Type    | Default | Description                                                                    |
| -------------------- | ------- | ------- | ------------------------------------------------------------------------------ |
| `allowDetachFailure` | boolean | `false` | Destroys the application even when detaching it from a Postgres cluster fails. |

### `fly.deploy()`

Deploys an application from its configuration.

```ts
// deploy the instance application, when the instance has a config
const response = await fly.deploy();

// deploy 'foo-app'
const response = await fly.deploy({ config: 'apps/foo-app/fly.toml' });

// deploy 'bar-app' configuration as 'preview-bar-app'
const response = await fly.deploy({
  app: 'preview-bar-app',
  config: 'apps/bar-app/fly.toml'
});

// deploy 'bar-app' and attach postgres cluster 'db-app'
const response = await fly.deploy({
  config: 'apps/bar-app/fly.toml',
  postgres: 'db-app'
});

// Opt out of the default depot builder
const response = await fly.deploy({
  app: 'pr-19-foo-app',
  config: 'apps/foo-app/fly.toml',
  optOutDepotBuilder: true
});

// Use remote config for existing apps (useful to prevent overriding ad-hoc configurations)
const response = await fly.deploy({
  app: 'tenant-foo-app',
  config: 'apps/foo-app/fly.toml',
  preferRemoteConfig: true
});
// For existing apps: saves remote config to fly.{appName}.toml and uses it
// For new apps: uses the local config file

// Deploy with existing image (skips build, useful for config-only updates)
const response = await fly.deploy({
  app: 'foo-app',
  config: 'apps/foo-app/fly.toml',
  image: 'registry.fly.io/foo-app:deployment-01234567'
});
// Or use just the tag (will be expanded to full registry path)
const response = await fly.deploy({
  app: 'foo-app',
  config: 'apps/foo-app/fly.toml',
  image: 'deployment-01234567'
});

// With options that could be a pull request preview deployment
const response = await fly.deploy({
  app: 'pr-19-foo-app',
  config: 'apps/foo-app/fly.toml',
  environment: 'preview',
  org: 'baz',
  postgres: 'db-preview',
  region: 'arn',
  buildArgs: {
    NEXT_PUBLIC_DEPLOY_ENV: 'preview'
  },
  env: {
    DEPLOY_ID: 'qwerty'
  },
  secrets: {
    LICENCE_KEY: '1234567890'
  }
});

// {
//   app: 'pr-19-foo-app',
//   hostname: 'pr-19-foo-app.fly.dev',
//   url: 'https://pr-19-foo-app.fly.dev'
// }
```

| Option               | Type                     | Default            | Description                                                                                                                                                                                           |
| -------------------- | ------------------------ | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app`                | string                   | instance or config | Name of the application to deploy. Can differ from the name in `fly.toml`, to deploy a new application from a blueprint.                                                                              |
| `config`             | string                   | instance           | Path to the `fly.toml` file to deploy. Required unless the instance has a `config`; there is no fallback to a `fly.toml` in the working directory.                                                    |
| `env`                | `Record<string, string>` |                    | Runtime environment variables. Spaces are supported in values.                                                                                                                                        |
| `buildArgs`          | `Record<string, string>` |                    | Docker build arguments, available during the build phase, such as `NEXT_PUBLIC_` variables. Use `env` for runtime variables.                                                                          |
| `environment`        | string                   |                    | Target environment, such as `staging` or `preview`. Sets the environment variable `DEPLOY_ENV`.                                                                                                       |
| `org`                | string                   | instance           | Target organisation. Only used when a new application must be created.                                                                                                                                |
| `postgres`           | string                   |                    | Postgres database application to attach to. Connection details are provided via `DATABASE_URL`.                                                                                                       |
| `databaseName`       | string                   |                    | Database name to use when attaching to Postgres. Without it, Fly creates one with a default name. Use it to let multiple apps share the same database.                                                |
| `region`             | string                   | instance           | Target region for the application.                                                                                                                                                                    |
| `secrets`            | `Record<string, string>` |                    | Secrets to set for the application. Spaces are supported in values.                                                                                                                                   |
| `image`              | string                   |                    | Existing Docker image to deploy, as a full reference or just the tag. Skips the build.                                                                                                                |
| `buildOnly`          | boolean                  | `false`            | Builds the image and pushes it to the registry without deploying. The image reference is returned, to pass to a later deploy as `image`.                                                              |
| `optOutDepotBuilder` | boolean                  | `false`            | Opts out of the Depot builder.                                                                                                                                                                        |
| `preferRemoteConfig` | boolean                  | `false`            | For an existing app, saves the remote configuration to `fly.{app-name}.toml` and deploys with it. A missing build section is copied from the local config. For a new app, uses the local config file. |

> [!IMPORTANT]
> There is a small limitation in detecting which configuration to use for deployment. Provide the configuration file, either on the instance or in the command options. Without it, the command throws an error.

Before the deploy itself, an app whose config has an `http_service` or `services` gets the public addresses it lacks (a shared IPv4 and an IPv6, as [`fly.ips.ensure()`](#flyipsensure) does), so it is never left unreachable by a deploy that failed. A build-only deploy skips this.

The deploy, listing addresses and staging secrets are retried when flyctl ends on a transient Fly error: `no capacity available`, a builder `deadline_exceeded` or `timed out connecting to machine`, and `503 Service Unavailable`. Each is tried 3 times in all, 10 and then 30 seconds apart, and every retry is logged with its cause. Creating an app, allocating an address and attaching Postgres are not retried, since a failure there may already have taken effect.

The deploy creates the app only when looking it up ends on Fly's own not-found (`app not found`, `Could not find App` or `404 Not Found`). Any other failed lookup is tried 3 times in all, with the same waits, and then the deploy throws the lookup's error, so an app that exists is never created again.

> [!TIP]
> When the application is attached to a Postgres cluster, Fly provides the secret `DATABASE_URL` to the application. Read more about [attach or detach a Fly app](https://fly.io/docs/postgres/managing/attach-detach/#attach-a-fly-app).

### `fly.status()`

Gets the status of an application, or `null` when it doesn't exist. `fly.statusExtended()` adds the domains and secrets.

```ts
// Get the status of the instance application
const status = await fly.status();

// Get the status of 'foo-app'
const status = await fly.status({ app: 'foo-app' });
const status = await fly.status({ config: 'apps/foo-app/fly.toml' });

// {
//   name: 'foo-app',
//   hostname: 'foo-app.fly.dev',
//   url: 'https://foo-app.fly.dev',
//   organization: {
//     name: 'personal'
//   },
//   status: 'running',
//   ... more
// }

// Get the status of an application that doesn't exist
const status = await fly.status({ app: 'non-existent-app' }); // null

// There is also an extended status command with more details
const status = await fly.statusExtended();

// {
//   ... same as above
//   domains: [
//     { hostname: 'foo.domain.com' }
//   ],
//   secrets: [
//     { name: 'FOO' },
//     { name: 'BAR' }
//   ],
//   ... more
// }
```

| Option   | Description                                                                 |
| -------- | --------------------------------------------------------------------------- |
| `app`    | Name of the application. Defaults to the instance application.              |
| `config` | Path to the fly configuration file. Defaults to the instance configuration. |

### `fly.ips.ensure()`

Gives an application the public addresses it needs to be reachable. It allocates only what is missing, so it is safe to run on every deploy, and returns the addresses the application holds afterwards.

```ts
// Ensure a shared IPv4 and an IPv6 on the instance application
const ips = await fly.ips.ensure();

// Ensure only an IPv6 on 'foo-app'
const ips = await fly.ips.ensure({ app: 'foo-app', sharedV4: false });
```

| Option     | Type    | Default | Description                                                                 |
| ---------- | ------- | ------- | --------------------------------------------------------------------------- |
| `app`      | string  |         | Name of the application. Defaults to the instance application.              |
| `config`   | string  |         | Path to the fly configuration file. Defaults to the instance configuration. |
| `sharedV4` | boolean | `true`  | Allocates a free shared IPv4 when the app has no IPv4.                      |
| `v6`       | boolean | `true`  | Allocates a free dedicated IPv6 when the app has none.                      |

`flyctl` allocates addresses only for an app it creates itself, so an app that arrives another way, such as a registry push, deploys green and answers nothing. A dedicated IPv4 is billed and is not offered here.

### `fly.apps.list()`

Lists all applications.

```ts
// Get all applications
const apps = await fly.apps.list();
```

The command takes no options.

### `fly.machines`

Controls individual machines within your applications: `start`, `stop`, `restart` and `update`.

```ts
// Start a machine
await fly.machines.start('foo-app', 'machine-id-123');

// Stop a machine
await fly.machines.stop('foo-app', 'machine-id-123');

// Restart a machine (stop, wait until stopped, start, wait until started)
await fly.machines.restart('foo-app', 'machine-id-123');

// Update a machine's environment variables; an empty value clears the variable
await fly.machines.update('foo-app', 'machine-id-123', {
  env: { FEATURE_FLAG: 'on', OLD_FLAG: '' }
});
```

| Argument    | Description                                                                     |
| ----------- | ------------------------------------------------------------------------------- |
| `app`       | Name of the application.                                                        |
| `machineId` | ID of the machine to act on.                                                    |
| `options`   | `update` only: the fields to update. `env` is a record; `''` clears a variable. |

`update` creates a new machine version from the updated config and forces a cold start. Unlike `restart`, it does not resume from a suspended memory snapshot.

`restart` handles one machine: it waits until Fly reports it stopped (or suspended) before starting it, then until it is `started`. If the start fails after the stop, the error says the machine was left stopped.

## Configuration and scaling

### `fly.certs.add()`

Adds a custom domain. This creates a certificate for it with automatic renewal.

```ts
// Add a Domain to the instance application
await fly.certs.add('foo.domain.com');

// Add a domain to 'bar-app'
await fly.certs.add('bar.domain.com', { app: 'bar-app' });
await fly.certs.add('baz.domain.com', { config: 'apps/bar-app/fly.toml' });
```

| Argument   | Description                                                                  |
| ---------- | ---------------------------------------------------------------------------- |
| `hostname` | The domain to add.                                                           |
| `app`      | Option: name of the application. Defaults to the instance application.       |
| `config`   | Option: path to the fly configuration file. Defaults to the instance config. |

> [!TIP]
> Read the guide about how to [add a custom domain for your app](https://fly.io/docs/networking/custom-domain/#add-a-custom-domain-for-your-app).

### `fly.certs.remove()`

Removes a custom domain.

```ts
// Remove a domain from the instance application
await fly.certs.remove('foo.domain.com');

// Remove a domain from 'bar-app'
await fly.certs.remove('bar.domain.com', { app: 'bar-app' });
await fly.certs.remove('baz.domain.com', { config: 'apps/bar-app/fly.toml' });
```

It takes the same arguments as `fly.certs.add()`.

### `fly.certs.list()`

Lists the certificates of an application, or of all your applications with `'all'`.

```ts
// List certificates for the instance application
const certs = await fly.certs.list();

// List certificates for 'foo-app'
const certs = await fly.certs.list({ app: 'foo-app' });
const certs = await fly.certs.list({ config: 'apps/foo-app/fly.toml' });

// [
//   {
//     clientStatus: 'Ready',
//     createdAt: '2024-01-01T00:00:00.000Z',
//     hostname: 'foo.domain.com',
//   },
//   ...
// ]

// List certificates for all your applications
const certs = await fly.certs.list('all');

// [
//   {
//     app: 'foo-app',
//     [cert details]
//   },
//   ...
//   {
//     app: 'bar-app',
//     [cert details]
//   },
//   ...
// ]
```

| Argument | Description                                                                         |
| -------- | ----------------------------------------------------------------------------------- |
| `all`    | Lists the certificates of all your applications, each with its `app`.               |
| `app`    | Option: name of the application. Defaults to the instance application.              |
| `config` | Option: path to the fly configuration file. Defaults to the instance configuration. |

### `fly.config.save()`

Saves an application's remote configuration from Fly.io to a local file. This is useful for backing up configurations or using remote configs for existing apps in deployments.

```ts
// Save 'foo-app' remote config to local file
await fly.config.save({
  app: 'foo-app',
  config: 'apps/foo-app/fly.remote.toml'
});
```

| Option   | Required | Description                                                                                                                                             |
| -------- | :------: | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app`    |    ✅    | Name of the application to save the remote configuration for.                                                                                           |
| `config` |    ✅    | Path to save the file to. The format follows the extension: `.json` and `.yaml` or `.yml` request that output from flyctl, anything else saves as TOML. |

### `fly.config.show()`

Shows an application's configuration. It is always fetched from the Fly.io remote configuration, unless you ask for the local file. When a configuration cannot be shown, the command throws an error.

```ts
// Show the instance application configuration
const config = await fly.config.show();

// Show 'foo-app' configuration
const config = await fly.config.show({ app: 'foo-app' });
const config = await fly.config.show({ config: 'apps/foo-app/fly.toml' });

// Show local 'new-app' configuration
const config = await fly.config.show({
  config: 'apps/new-app/fly.toml',
  local: true
});
```

| Option   | Type    | Default | Description                                                                                                                                           |
| -------- | ------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app`    | string  |         | Name of the application to show the remote configuration for.                                                                                         |
| `config` | string  |         | Path to a `fly.toml` file to extract the application name from. The configuration is fetched from the remote.                                         |
| `local`  | boolean | `false` | Only with `config`, not with `app`. Shows the local `fly.toml` file instead of the remote configuration. Use it when the application is not deployed. |

> [!TIP]
> Fetching local configuration is the only option for applications never deployed. It also ensures that the file exists.

### `fly.secrets.set()`

Adds secrets to an application. This triggers a deployment for the machines running the application, unless you stage them.

```ts
// Add secrets to the instance application
await fly.secrets.set({
  LICENCE_KEY: '1234567890',
  SOME_SECRET: 'super-secret'
});

// Add secrets to 'foo-app'
await fly.secrets.set({ FOO: 'bar' }, { app: 'foo-app' });
await fly.secrets.set({ BEE: 'baz' }, { config: 'apps/foo-app/fly.toml' });

// Add secrets to 'foo-app' and skip auto-deploy
await fly.secrets.set({ FOO: 'bar' }, { app: 'foo-app', stage: true });
```

| Option   | Type    | Description                                                                 |
| -------- | ------- | --------------------------------------------------------------------------- |
| `app`    | string  | Name of the application. Defaults to the instance application.              |
| `config` | string  | Path to the fly configuration file. Defaults to the instance configuration. |
| `stage`  | boolean | Only stages the secrets and skips the deployment.                           |

Roll staged secrets out with [`fly.secrets.deploy()`](#flysecretsdeploy).

### `fly.secrets.unset()`

Removes secrets from an application.

```ts
// Remove secret from the instance application
await fly.secrets.unset('FOO');

// Remove secret from 'foo-app'
await fly.secrets.unset('FOO', { app: 'foo-app' });
await fly.secrets.unset('BEE', { config: 'apps/foo-app/fly.toml' });

// Remove secret from 'foo-app' and skip auto-deploy
await fly.secrets.unset('FOO', { app: 'foo-app', stage: true });
```

It takes the same options as `fly.secrets.set()`.

### `fly.secrets.deploy()`

Applies the secrets that were staged with `stage: true`. Staging first and deploying afterwards lets a set of apps take a new value together, instead of each restarting as its own secret is written.

```ts
await fly.secrets.set({ FOO: 'bar' }, { app: 'foo-app', stage: true });

// Roll out the staged secrets
await fly.secrets.deploy('foo-app');
```

| Argument | Description              |
| -------- | ------------------------ |
| `app`    | Name of the application. |

> [!NOTE]
> Fly needs a started machine to update, so an app whose machines are all stopped or suspended has to be started before this does anything.

### `fly.secrets.list()`

Lists the secrets of an application.

```ts
// List secrets for the instance application
const secrets = await fly.secrets.list();

// List secrets for 'foo-app'
const secrets = await fly.secrets.list({ app: 'foo-app' });
const secrets = await fly.secrets.list({ config: 'apps/foo-app/fly.toml' });
```

| Option   | Description                                                                 |
| -------- | --------------------------------------------------------------------------- |
| `app`    | Name of the application. Defaults to the instance application.              |
| `config` | Path to the fly configuration file. Defaults to the instance configuration. |

## Without the CLI: `FlyApi`

`Fly` drives the `flyctl` binary. That is the right tool in CI: it builds and deploys, and a runner has the binary installed. It cannot run inside an application server, because there is no binary in the image, and the interactive paths need a pty.

`FlyApi` talks to Fly over its HTTP APIs instead. No binary, no subprocess, usable from a running app. It is deliberately a small subset rather than a second implementation of the CLI: certificates, because a custom domain has to be requested, checked and shown to a customer while they wait, and machine restarts, because a setting read at boot needs a boot to take effect.

Fly splits the two operations across two APIs and so does `FlyApi`: certificates over GraphQL, machines over the REST Machines API. One token authenticates both.

> [!IMPORTANT]
> `FlyApi` has its own entry point, `@cdwr/fly-node/api`. Import from there rather than the root barrel when the CLI half cannot come along: the root barrel reaches a native pty module, which a slim application image does not have.

### `FlyApi` certificates

Requests, checks, lists and removes certificates.

```ts
import { FlyApi } from '@cdwr/fly-node/api';

const fly = new FlyApi({ token: process.env.FLY_API_TOKEN });

// Request a certificate. Safe to call again — Fly returns the existing one.
const { certificate, check } = await fly.certs.add('my-app', 'tours.example.com');

if (!certificate.isConfigured) {
  // What the customer has to create, and what Fly resolves right now
  console.log(FlyApi.dnsInstructions(certificate));
  console.log(check?.dnsConfigured, check?.cnameRecords);
}

// Re-read issuance state — the call behind a "check" button
await fly.certs.get('my-app', 'tours.example.com');

await fly.certs.list('my-app');
await fly.certs.remove('my-app', 'tours.example.com');
```

| Method                        | What it does                                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| `certs.add(app, hostname)`    | Requests a certificate. Returns the `certificate` and a DNS `check`, `null` when it already existed. |
| `certs.get(app, hostname)`    | Re-reads the issuance state. Returns `null` when the hostname has no certificate.                    |
| `certs.check(app, hostname)`  | Triggers a live DNS check. Returns the check, or `null` when the hostname has no certificate.        |
| `certs.list(app)`             | Lists the certificates of the app.                                                                   |
| `certs.remove(app, hostname)` | Removes the certificate.                                                                             |

Notes worth knowing:

- **Field names are Fly's own** (`isConfigured`, not `configured`), so results can be read against Fly's schema without translating. Where the CLI covers the same ground the shared fields agree.
- **Requesting before DNS exists is normal.** The certificate stays pending until the records resolve; the validation fields are what you show meanwhile.
- **`rateLimitedUntil`** is set when Let's Encrypt has throttled further attempts. It is the one failure correcting DNS will not fix, and retrying makes it worse.
- **`list` does not resolve DNS.** A DNS check comes only from `add` or `check`, because resolving across every certificate on an app would turn one query into a lookup per domain.
- **`add` returns `check: null` when the certificate already exists.** Call `certs.check` to resolve DNS for it.
- **A hostname with no certificate is not an error.** Fly reports it as a `NOT_FOUND` GraphQL error; `certs.get` translates that to `null`. Anything else rejects with a `FlyApiError` carrying the codes Fly sent.

### `FlyApi` machines

Lists and restarts the machines of an app.

```ts
import { FlyApi } from '@cdwr/fly-node/api';

const fly = new FlyApi({ token: process.env.FLY_API_TOKEN });

await fly.machines.list('my-app');

// Restart every machine on the app, one at a time
await fly.machines.restart('my-app');

// Or just one
await fly.machines.restart('my-app', 'e286000a123456');
```

| Method                       | What it does                                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------------------------- |
| `machines.list(app)`         | Lists the machines of the app.                                                                      |
| `machines.restart(app, id?)` | Restarts one machine, or every machine on the app when `id` is left out. Returns the restarted ids. |

Notes worth knowing:

- **Restarts are sequential, not parallel.** A setting that only takes effect at boot should not cost the app its availability to apply: restarting together would drop every machine at once. The trade is that a large app takes longer.
- **A failed restart stops the run.** It does not skip ahead to the next machine: a half-restarted app is running two configurations at once, and silently returning "some of them" invites calling that done.
- **This is the REST Machines API, not GraphQL.** Fly's GraphQL machine mutations are Nomad-era and no longer apply, so this half of `FlyApi` has its own request helper with its own failure shape: a non-2xx status and an `error` field in the body, rather than GraphQL's 200-with-an-`errors`-array.
