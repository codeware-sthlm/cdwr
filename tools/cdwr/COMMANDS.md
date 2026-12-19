# Write a cdwr command

Add a command to the `cdwr` CLI: one file that declares what it needs, plans and applies.

The runtime does the rest: flags, prompts, the plan, confirmation, `--json` output and history. The [command reference](README.md) lists what the commands do.

## Add a command

1. Write the command in `src/commands/<group>/<command>.ts`:

   ```ts
   export default defineCommand({
     summary: 'Back up the CMS database with pg_dump',
     description: 'Dumps the schema and data of an environment into a local directory.',
     danger: 'read',
     needs: ['pg_dump', 'infisical'],
     inputs: { environment: environmentInput() },
     async plan(ctx, { environment }) {
       const dir = `backups/${environment}`;
       return { steps: ['Dump schema', 'Dump data'], target: { environment }, data: { dir } };
     },
     async apply(ctx, data) {
       return { summary: 'Backup written', next: [], json: data };
     }
   });
   ```

2. Add an entry to `ENTRIES` in `src/commands/index.ts`, with the same summary and danger, and a lazy `load`.
3. Put pure logic in a sibling `<command>.logic.ts`, with a spec beside it.
4. Run the checks:

   ```sh
   pnpm nx test cdwr
   pnpm nx lint cdwr
   pnpm nx typecheck cdwr
   ```

`src/commands/db/backup.ts` and `src/commands/fly/restart.ts` are the templates to copy.

## The definition

| Field         | What it does                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------ |
| `summary`     | The one line the menu, help and completion show.                                                 |
| `description` | The longer text `--help` shows.                                                                  |
| `danger`      | `read`, `mutate`, `destructive` or `spends-money`. Decides when the run asks for confirmation.   |
| `confirm`     | Overrides the danger's default: `never`, `production` (asks only on production) or `always`.     |
| `needs`       | Binaries and credentials checked before anything runs.                                           |
| `inputs`      | The flags the command takes. A missing input is prompted for, or is a usage error.               |
| `plan`        | Reads only. Returns the steps, the target and the data `apply` gets. `--dry-run` stops after it. |
| `apply`       | Writes, reports through `ctx.ui`, and returns the summary, the next steps and the JSON result.   |

## What the runtime does

The runtime parses the flags and runs with what it was given. A command path alone, or with only global flags, prompts for the rest, and so does `-i`. It then prints the plan, confirms, runs `apply`, prints the outro, writes `--json` and records history.

A command never calls `process.exit`, `console`, `dotenv` or clack directly. Shared I/O lives in `src/services/`: Fly, Infisical, database tunnels, backups, shell and GitHub.

## Layout

| Path            | What it holds                                                                                               |
| --------------- | ----------------------------------------------------------------------------------------------------------- |
| `bin/cdwr.mjs`  | The shim `cdwr setup` links onto `PATH`. Runs the current checkout's `src/main.ts` through `tsx`.           |
| `src/main.ts`   | Turns argv into a command from the registry and runs it, inside the app on a terminal.                      |
| `src/cli/`      | The runtime: the command contract, inputs, args, resolve, run, help, completion, prefs, history, preflight. |
| `src/ui/`       | The theme, the banner, the Ink app and the plain and silent UIs.                                            |
| `src/ui/app/`   | The app, which runs each command in a worker thread (`worker.ts`, `bridge.ts`) so the screen never freezes. |
| `src/services/` | Shared I/O.                                                                                                 |
| `src/commands/` | One file per command, grouped.                                                                              |
