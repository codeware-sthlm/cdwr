# Credentials

Which credentials the agent queue runs on, where each lives, and how to rotate it.

The `cdwr agent rotate` commands run on the Mac, with your own logins. Each one that takes `--host agent-host` holds the host deploy lock for the whole run, so two runs cannot interleave and the self-deploy cannot swap the container mid-rotation.

## Credentials

Unless the table says otherwise, a credential lives in the production `/agent-queue` folder of the Infisical project `agent-host` ([The container's secrets](#the-containers-secrets)).

| Credential                                                                      | What it is                                                                                                     | Rotate                                                                   |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `FLY_API_TOKEN`                                                                 | a read-only org Fly token, for the platform step                                                               | [Rotate the Fly tokens](#rotate-the-fly-tokens)                          |
| `DESK_FLY_TOKEN`                                                                | an org deploy Fly token, with an expiry, for the desk's commands                                               | [Rotate the Fly tokens](#rotate-the-fly-tokens)                          |
| `PLATFORM_INFISICAL_CLIENT_ID`, `_CLIENT_SECRET`, `_PROJECT_ID`                 | the platform step's read-only Infisical identity                                                               | [Rotate an Infisical identity](#rotate-an-infisical-identity)            |
| `DESK_INFISICAL_CLIENT_ID`, `_CLIENT_SECRET`, `_PROJECT_ID`                     | an identity with write on production secrets of the project, for the desk's commands                           | [Rotate an Infisical identity](#rotate-an-infisical-identity)            |
| `INFISICAL_READ_CLIENT_ID`, `INFISICAL_READ_CLIENT_SECRET`                      | the read-everything identity the deploy workflow logs in with; repo Actions secrets                            | [Rotate the deploy identity](#rotate-the-deploy-identity)                |
| `PLATFORM_DATABASE_URL`, `PLATFORM_BACKUP_DATABASE_URL`, `DESK_SUPABASE_DB_URL` | database urls; the desk's one runs the apply list's migrations                                                 | [Rotate a database role](#rotate-a-database-role)                        |
| `DESK_SUPABASE_ACCESS_TOKEN`                                                    | a scoped Supabase access token, for the apply list's function deploys                                          | [Rotate the Supabase access token](#rotate-the-supabase-access-token)    |
| `AGENT_SUPABASE_SERVICE_KEY`                                                    | the NUC's own Supabase secret key for the [telemetry](TELEMETRY.md)                                            | [Rotate the Supabase key](#rotate-the-supabase-key)                      |
| `AGENT_QUEUE_LINEAR_CLIENT_ID`, `_CLIENT_SECRET`                                | the queue's Linear app; on the Mac, Keychain items (`tools/cdwr/README.md`, "The agent queue")                 | in Linear                                                                |
| `AGENT_QUEUE_LINEAR_KEY`                                                        | the personal Linear key, the fallback until it is revoked                                                      | revoke it                                                                |
| `AGENT_GITHUB_APP_ID`, `_INSTALLATION_ID`, `_KEY_PATH`                          | the `codeware-agent` GitHub App, in `tools/cdwr/.env` ([The GitHub App](#the-github-app))                      | in GitHub                                                                |
| `CLAUDE_CODE_OAUTH_TOKEN`                                                       | Claude, a long-lived token from `claude setup-token` on the Mac, which keeps billing on the subscription       | run `claude setup-token` again                                           |
| `DESK_CONTROL_TOKENS`                                                           | the desk's per-device tokens, a secret the `desk-command`, `desk-chat` and `desk-push` functions read          | [Tokens](DESK.md#tokens)                                                 |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`                        | the Web Push key pair and its `mailto:` subject, secrets on the `desk-push` function                           | new keys, then every phone turns push on again ([Push](NOTICES.md#push)) |
| `GUARD_WRITE_TOKEN`                                                             | the guard config's writer, a secret on the `desk-command` function                                             | [Guard config](README.md#guard-config)                                   |
| `AGENT_COPILOT_TOKEN`                                                           | a fine-grained GitHub token for Copilot requests the app can't make, from the environment or `tools/cdwr/.env` | in GitHub ([Copilot and Merge](DESK.md#copilot-and-merge))               |

## Desk write credentials

The desk's `restart`, `rollback` and `gate` commands ([Production commands](DESK.md#production-commands)) use a separate, writing set, in the same places as the platform step's read-only one, which it is kept apart from:

- `DESK_FLY_TOKEN`, an org deploy token, with an expiry.
- `DESK_INFISICAL_CLIENT_ID`, `_CLIENT_SECRET` and `_PROJECT_ID`, an identity with write on production secrets of the project.
- `DESK_SUPABASE_DB_URL`, for the apply list's migrations; a desk command doesn't need it.
- `DESK_SUPABASE_ACCESS_TOKEN`, for the apply list's function deploys; a desk command doesn't need it. Without it an item is refused `no DESK_SUPABASE_ACCESS_TOKEN on <host>`.

`run.sh` unexports them too, and names them only on the command line of the `cdwr` call that applies a command, never on the platform step's. The Fly token goes as both `FLY_API_TOKEN` and `FLY_ACCESS_TOKEN` (flyctl reads the second first and takes an empty one as set), and the identity as `INFISICAL_*`, with `INFISICAL_SERVICE_TOKEN` emptied so `tools/cdwr/.env` fills in no other credential. Without all four of the Fly token and the identity, the command is refused (`no write credentials on <host>`).

## The GitHub App

A launched implementing session acts on GitHub as the `codeware-agent` GitHub App, never as you. You sit in the `release` team that bypasses main's rulesets, and an app in no bypass list gets the branch rules from GitHub itself.

`implement.sh` sources `agent-queue/github-app.sh`, which signs a JWT with `openssl`, exchanges it for an installation token that reaches only `cdwr`, and hands the session `GH_TOKEN`, an env-only git credential helper (GitHub over SSH is rewritten to HTTPS, so your key is never offered) and the bot's commit identity.

It reads three variables from `tools/cdwr/.env`, the copy `install` keeps in the agent worktree:

| Variable                           | What it is                                     |
| ---------------------------------- | ---------------------------------------------- |
| `AGENT_GITHUB_APP_ID`              | the app's id                                   |
| `AGENT_GITHUB_APP_INSTALLATION_ID` | its installation on `cdwr`                     |
| `AGENT_GITHUB_APP_KEY_PATH`        | a `.pem` outside every checkout, with mode 600 |

One of them missing or wrong, or a refused exchange, means no session and a notice saying why; it never falls back to your `gh` login. `doctor` runs the same exchange and shows what the token reaches.

The app's permissions: Contents, Pull requests, Workflows and Actions read and write, Metadata and Checks read. Actions write is for the desk's Rerun ([Rerun](DESK.md#rerun)) and the apply list's `deploy-workflow`. It is installed on `cdwr` only, in no ruleset bypass list, so a workflow change still reaches main only through a reviewed PR.

## The container's secrets

The agent container (`apps/agent-host`) reads its secrets from Infisical at start. `secrets.sh`, its entrypoint, logs in with a machine identity, exports production `/agent-queue` and then execs the run loop, so the loop is still the process `docker compose stop` signals.

- For Linear the folder holds `AGENT_QUEUE_LINEAR_CLIENT_ID` and `AGENT_QUEUE_LINEAR_CLIENT_SECRET`, the queue's Linear app, and until it is revoked the fallback `AGENT_QUEUE_LINEAR_KEY`. The entrypoint files them on `/run/agent` and unsets them before the loop starts.
- The folder lives in its own Infisical project, `agent-host`, which holds nothing else. The identity is a Viewer there and a member of no other project: the free plan cannot limit an identity to a folder, so the project is the limit.
- The NUC holds only the identity (`INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET`, `INFISICAL_PROJECT_ID` of that project, `INFISICAL_SITE`) in a `.env` only the deploy user can read. A key set there wins over the vault, and the log names which keys came from where, never their values.
- The identity is unset before the loop starts, but PID 1 keeps it in its environment, readable by the agent's own sessions. That is why it must stay a Viewer of that one project.
- Without the identity the container uses its environment as given.

Secrets are read once per start, so a rotated one takes a `docker compose restart`.

## Rotate the Fly tokens

`cdwr agent rotate fly --host agent-host` rotates the two Fly tokens in the folder, `FLY_API_TOKEN` (read-only org) and `DESK_FLY_TOKEN` (org deploy); `--key` takes one of them. It runs on the Mac with your own Fly and Infisical logins, never on the NUC. `--dry-run` lists every token it would revoke, by id, name and expiry.

1. Before any token exists, it probes a write to the folder.
2. It makes each new token, named after its use and key (`agent-host platform read (FLY_API_TOKEN)` and `agent-host desk deploy (DESK_FLY_TOKEN)`), valid one year.
3. It proves each on a Fly read, then writes it to the vault, through a file, never argv.
4. The container restarts with the queue idle.
5. Once the container's `/run/agent/vault.env` holds the new value, compared by sha256, it revokes the old tokens the plan listed, and only those.

A key set in the NUC's `.env` wins over the vault; the check then fails and the old token stays. A live token the plan did not show is left alone and fails the run, so a rerun's plan lists it. A run that stops part way leaves a working token in the vault; run it again to finish, and it revokes the strays.

## Rotate an Infisical identity

`cdwr agent rotate infisical <platform|desk> --host agent-host` rotates the client secret of the platform or desk identity, `PLATFORM_INFISICAL_CLIENT_SECRET` or `DESK_INFISICAL_CLIENT_SECRET` in the same folder. The client id stays.

1. The plan logs in with the current secret, which names the identity and the secret's own id (`--identity-id` when that secret no longer logs in), and lists the identity's secrets through the API with your own `infisical login`.
2. The new secret is created there, described `cdwr: <KEY>`, with no expiry, as the current ones. With `--paste`, or when the API refuses, you paste it into a hidden prompt from the Infisical UI.
3. It is proven with a login before it is written.
4. The run checks the container's value by sha256, as `rotate fly` does.
5. Only then the old secret and any earlier run's `cdwr: <KEY>` leftover are revoked. Other secrets on the identity are listed and left alone.

Universal auth keeps several secrets live at once, so a run that stops part way leaves a working secret in the vault.

## Rotate the deploy identity

`cdwr agent rotate infisical deploy` rotates the read-everything identity the deploy workflow logs in with. Its secret lives only as the repo Actions secret `INFISICAL_READ_CLIENT_SECRET` of `codeware-sthlm/cdwr`, and reaches host apps as the Fly secret `INFISICAL_CLIENT_SECRET`. `--host` and `--wait` apply only to platform and desk.

The identity id comes from `--identity-id`, or with `-i` from a prompt that starts on the remembered one: giving `deploy` counts as one of the command's own inputs, so it doesn't prompt otherwise. Find the id in Infisical → Organization → Access Control → Identities → the read identity. It is the identity's id, not its client ID (`INFISICAL_READ_CLIENT_ID`).

Setting the repo secrets needs admin access to the repo and the `repo` scope of your `gh` login, never `admin:org`.

1. The new secret is made (API or `--paste`) and proven by a login.
2. The repo secrets are set with `gh secret set`, the value on stdin: `INFISICAL_READ_CLIENT_ID`, then `INFISICAL_PROJECT_ID` (the `codeware` project's id) when the repo lacks it, then `INFISICAL_READ_CLIENT_SECRET`.
3. Each host app that gets shared secrets is redeployed through Fly Deployment, one at a time: production from main, and each open preview from its PR branch.
4. Every app is probed (a failed probe is retried once after a minute) and its `INFISICAL_CLIENT_SECRET` digest checked to have changed.
5. The old secrets are revoked.

Nothing is revoked while the agent host's platform identity can't be checked (a platform secret that logs in as this identity is kept), while a preview can't be redeployed (its pull request is closed, or comes from a fork) until it is torn down, or while a live secret is not known to be old (more than one beside the new, or one beside an earlier run's). The run names what to delete by hand. An `apps/*/github.json` or `fly.toml` that can't be read stops the run.

A run that stops after the repo secret is set leaves both secrets working; run it again, it makes another and revokes this one.

## Rotate a database role

`cdwr agent rotate db-role <platform|backup|desk> --host agent-host` sets a new password on the role behind `PLATFORM_DATABASE_URL`, `PLATFORM_BACKUP_DATABASE_URL` or `DESK_SUPABASE_DB_URL`. The role is read from the url's user (a Supabase pooler's `.<project ref>` suffix stripped). It runs on the Mac with your own Infisical login and `psql`, every url passed through libpq's environment, never argv.

The admin connection is a hidden input:

| Target               | Default admin connection                                                                                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `platform`, `backup` | the cms's `DATABASE_URL`, its IPv4 pooler                                                                                                                                                                                                        |
| `desk`               | `api`: the rights read and the alter go through the Supabase Management API (`POST /v1/projects/<ref>/database/query`, as `postgres`) with your own `supabase login`, on the project read from `DESK_SUPABASE_DB_URL`, so no owner url is needed |

`--admin-url` with a url overrides either default and runs through `psql`. Give a pooler url there, since Supabase's direct host is IPv6 only. Every target has a default, so `-i` never asks for it: pass it as `--admin-url "$(pbpaste)"`, so shell history keeps the substitution and not the url.

The plan refuses an admin url for another server (compared by Supabase project ref, else by host and port), an admin that may not alter the role, and a role another agent-host url logs in as too.

Postgres keeps one password per role, so the old url stops working at the alter. The run keeps the queue paused and idle from before the alter until the new url logs in.

1. With the queue paused and idle, it sets the password. The password reaches the server only as a SCRAM-SHA-256 verifier, on psql's stdin or in the API's request body. The verifier allows no login, and the 64-hex-character password makes an offline guess useless, so it may sit in a log.
2. It checks the login with the new url, always on `psql`.
3. It rewrites only the password in the vault's url and reads it back.
4. It restarts the container, logs in with the new url and checks its `/run/agent/vault.env` by sha256.

A run that stops after the alter leaves the container on a dead url; run it again, it sets a fresh password.

## Rotate the Supabase access token

`DESK_SUPABASE_ACCESS_TOKEN` is a scoped access token with `edge_functions_write` and `edge_functions_read` (and `projects_read` if the deploy asks for it). It lives in Infisical, project agent-host, environment production, folder `/agent-queue`, beside the other `DESK_*` keys.

1. Create a new scoped token with the same scopes in the Supabase dashboard (Account, Access Tokens).
2. Set it as `DESK_SUPABASE_ACCESS_TOKEN` in Infisical.
3. Revoke the old token in the dashboard.

## Rotate the Supabase key

`cdwr agent rotate supabase --host agent-host` gives the agent host its own secret key in the agent-queue Supabase project and rotates `AGENT_SUPABASE_SERVICE_KEY`. Each consumer holds its own key:

| Consumer                    | Key                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| the NUC                     | a key named for the host and the minute (`agent_host_20261121_2240`), described `cdwr: AGENT_SUPABASE_SERVICE_KEY <host>` |
| the Mac's `tools/cdwr/.env` | the `default` secret key                                                                                                  |
| the edge functions          | the key the platform injects                                                                                              |

Run it on the Mac. The key and its leftovers are created and deleted through the Management API with your own `supabase login` (`SUPABASE_ACCESS_TOKEN`, else the Keychain item `Supabase CLI` under the profile's account, else `~/.supabase/access-token`). The vault must already hold the key the container runs on. Keys are matched by the hash the API lists, base64url sha256, never revealed; only the create returns a value.

1. The plan checks the container reads the key from the vault, so a key pinned in the NUC's `.env` stops the run before anything changes.
2. The new key is proven with a read, written to the vault and read back by hash.
3. The container restarts with the queue idle.
4. It checks the container's value by sha256, and waits for a `host_metrics` row under the container's hostname, newer on the server's clock than its newest once the restart is done.
5. Only then the old key and any earlier run's leftover are deleted.

A key named `default`, the one this checkout's `.env` holds, and the legacy JWT keys are never deleted, so the first run deletes nothing. Secret keys coexist, so a run that stops part way leaves a working key in the vault.

The legacy JWT keys stay enabled: the edge functions still fall back to `SUPABASE_SERVICE_ROLE_KEY` when the platform injects no `SUPABASE_SECRET_KEYS`. A `sb_` key goes out in the `apikey` header alone; only a legacy `eyJ…` key is also sent as `Authorization: Bearer`.
