# Run workflows locally with act

Run the [CI workflows](README.md) on your machine with [`act`](https://github.com/nektos/act), to test a change before you push it.

You need Docker running. The repo's `.actrc` runs `ubuntu-latest` jobs in the `catthehacker/ubuntu:act-latest` image.

## Install act

- macOS:

  ```sh
  brew install act
  ```

- Linux:

  ```sh
  curl https://raw.githubusercontent.com/nektos/act/master/install.sh | sudo bash
  ```

- Windows, with Chocolatey:

  ```powershell
  choco install act-cli
  ```

  Then remove or change `--container-architecture` in `.actrc`.

## Set up secrets and variables

1. Copy `.secrets.example` to `.secrets`.
2. Create a personal access token, [classic](https://github.com/settings/tokens) or [fine-grained](https://github.com/settings/tokens?type=beta), and set it as `GITHUB_TOKEN` in `.secrets`.
3. Check the variables the workflows read in `.vars` and the env in `.env.act`, and add or change values in these files when a workflow needs them.

## Run an action's workflow

The projects `nx-migrate-action`, `nx-pre-deploy-action` and `fly-deployment-action` each have an `act` target that runs their job with `.env.act`:

```sh
pnpm nx act nx-migrate-action
```

To validate `nx-migrate.yml` without running it:

```sh
act schedule -n -j nx-migrate
```

## Run other workflows

| Command                                   | What it does                                  |
| ----------------------------------------- | --------------------------------------------- |
| `act`                                     | Runs the workflows for a `push` event.        |
| `act push`                                | Runs the workflows for an event, here `push`. |
| `act -W .github/workflows/<workflow>.yml` | Runs one workflow.                            |
| `act -l`                                  | Lists the workflows and their jobs.           |

## Options

| Option                   | What it does                                              |
| ------------------------ | --------------------------------------------------------- |
| `-n`                     | Dry run: validates the workflow without running its jobs. |
| `-v`                     | Verbose logging.                                          |
| `-j <job>`               | Runs one job.                                             |
| `--env-file <file>`      | Reads env from the file instead of the default `.env`.    |
| `--input <name>=<value>` | Gives a `workflow_dispatch` input. Repeat it for more.    |

## Debug a run

1. Run with `-v` for verbose output.
2. Read the container logs:

   ```sh
   docker logs $(docker ps -q --filter ancestor=catthehacker/ubuntu:act-latest)
   ```
