# Self-deploy

How the NUC deploys the agent image and its own host scripts itself, so a merged change to the queue reaches the container without `cdwr agent deploy` as a hand-off.

The host timer `cdwr-agent-deploy.timer` runs `apps/agent-host/nuc/self-deploy.sh` as `cdwr` every 5 minutes. Its log is `journalctl -u cdwr-agent-deploy`.

## The first deploy

The script does nothing until `image.env` and `compose.yaml` exist, and it needs an image that already has `deploy-gate.sh`.

1. Make sure the host has `curl`, `jq` and `flock`.
2. Install the timer, as in [Set up the NUC](../../../apps/agent-host/NUC.md).
3. Deploy once by hand, from the Mac:

   ```sh
   cdwr agent deploy --host agent-host
   ```

## The deploy gate

The container has no Docker socket. The script reaches in only through `/opt/agent-queue/deploy-gate.sh`, run by `docker exec`, and each subcommand reads or writes files in the queue home:

| Subcommand      | What it does                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------- |
| `state`         | prints `none`, `waiting` or `working`, by the lock rules `cdwr agent deploy` reads over ssh                   |
| `pause`         | touches the paused file and prints `created` or `kept`                                                        |
| `unpause`       | removes the paused file                                                                                       |
| `job`           | prints `job.json`, the last run's report                                                                      |
| `record`        | writes `deploy.json` from the JSON object on stdin, keeping only the known fields                             |
| `nuc-record`    | writes `nuc-apply.json` the same way, for the [host installer](#host-installer)                               |
| `notify <text>` | sends an urgent notice from the source `self-deploy`; the script runs it through `/opt/agent-host/secrets.sh` |

The script writes each step to the container through `record`, which makes `deploy.json`. The scheduler's telemetry carries it as `queue_state.deploy`, and the desk shows it on the Agent health page (the tag, the one before, the phase and any reason).

## The deploy lock

A tick and `cdwr agent deploy` never run side by side. Both take `flock` on `/opt/cdwr-agent/deploy.lock`.

- A tick holds it from start to exit, and skips itself when the lock is taken.
- `cdwr agent deploy` holds it through one open ssh (`flock … cat`) from before the pause to after the record, and waits for it as long as `--wait`.

The kernel drops the lock when its holder exits or the ssh connection drops, so no stale lock is left behind.

## Each tick

Each tick does one of two things. While the last deploy waits for its first run (phase `checking`), it checks that run (see [The health check](#the-health-check)). Otherwise it looks for a newer build and deploys it:

1. It reads the build: the newest green `agent-host-image.yml` run on main, read from GitHub's REST API, signed with the host's read-only token when it is installed (`apps/agent-host/README.md`, "GitHub reads and the read-only token"). The tag is `sha-` and the first 7 characters of that commit. The compose file comes from raw.githubusercontent at the same sha, so the image and its compose file always match.
2. It skips a tag that is already running, one that was rolled back (until main builds a newer one), and one held by `cdwr agent deploy --tag`.
3. It deploys nothing while the queue is paused by hand.
4. It pauses the queue and waits up to 30 minutes for it to be quiet (`none` or `waiting`). If the queue stays busy it resumes and tries again on the next tick. It checks once more after the pull, since the pull takes minutes.
5. It writes `image.env` and `compose.yaml`, keeping the old ones as `image.env.previous` and `compose.yaml.previous`, pulls, runs `up -d agent`, and resumes the queue it paused.

After each tick that is not checking a deploy, `cleanup_images` removes the old `sha-*` tags of `cdwr-agent` and `cdwr-desk`. It keeps the tag in `image.env`, the one in `image.env.previous`, the agent's newest green build not yet deployed (a deploy that backed off after its pull tries again), the desk's previous tag, `main` and any image a container uses. It never passes `-f` to `docker image rm`, so a refusal is a log line. Then `docker image prune -f` removes the dangling images.

## The health check

The health check judges the first run of the new container:

| Outcome    | When                                                                                                                                                                                                                                                                                                           |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ok         | a `job.json` newer than the deploy, from the new image sha, with nothing in `differs`. Also ok when `differs` lists files but main has a newer `agent-host-image.yml` run, whether it is running, failed or green (a green one gets deployed), or when `differs` is null because that run could not read main. |
| wait       | `differs` lists files and the newest run on main is the deployed one. A paused tick compares with the main it fetched last, so a later run may still clear it.                                                                                                                                                 |
| rollback   | the container is not running (after 2 minutes), or there is no healthy run in 20 minutes (a `differs` that stands until then included)                                                                                                                                                                         |
| superseded | `image.env` names another tag, so a deploy by hand took over and there is nothing to check                                                                                                                                                                                                                     |

On a rollback the script puts the `.previous` files back, runs `up -d agent`, remembers the tag as failed and sends an urgent notice (through `secrets.sh`, which holds the Slack webhook). Without `.previous` files it goes `stuck`, which the desk shows as a problem, and sends the same notice.

## State and holds

The state is in `self-deploy.json` in `/opt/cdwr-agent` (`phase`, `tag`, `previous`, `at`, `failed`).

- `cdwr agent deploy --tag` for a tag older than the newest build writes `hold` there, so the timer leaves that tag alone.
- A deploy without `--tag`, or a newer green build on main, clears the hold.

## When the build read fails

- A read of the builds that fails is logged and tried again next tick.
- The hourly limit used up at once, or any other failure after 30 minutes, makes `deploy.json` read `stuck` with the reason (`rate limited until HH:MMZ`, say) and sends one urgent notice. The first good read puts back the record it replaced (`readFailingSince`, `readNoticed` in `self-deploy.json`).
- Meanwhile a deploy being checked is not rolled back at its deadline.
- A token GitHub refuses is told once and not sent again until its file is replaced (`apps/agent-host/README.md`, "GitHub reads and the read-only token").

## Host installer

What runs on the host itself, the scripts and systemd units in `apps/agent-host/nuc`, reaches it the same way, pulled by the host. `cdwr-agent-nuc.timer` runs `nuc-sync.sh` as `cdwr` every 5 minutes. Its log is `journalctl -u cdwr-agent-nuc`.

1. It reads main's head, then the newest commit in that head's history that touches `apps/agent-host/nuc`.
2. When that commit is not the one it last applied or failed, it runs `sudo -n /usr/local/sbin/nuc-apply <sha>`, the only thing `cdwr` may run as root.
3. It writes the outcome (`sha`, `main`, `at`, `phase`, `changed`, `reason`) to `/opt/cdwr-agent/nuc-apply.json` and, through `deploy-gate.sh nuc-record`, to `nuc-apply.json` in the queue home, where the apply kind `nuc-install` reads it. A record the container did not take (a self-deploy may be restarting it) is sent again on later ticks.

A failure sends one urgent notice and is not retried until main changes the folder again, or `/opt/cdwr-agent/nuc-apply.json` is removed. A failed GitHub read, a rate-limited `nuc-apply` (exit 75) included, is no failure: it is tried again next tick, leaves `nuc-apply.json` alone, and sends one notice once it has lasted 30 minutes.

What `nuc-apply` installs, and what it will not do, is in `apps/agent-host/README.md`, "The root installer".
