# Notices

How a notice from the queue reaches Håkan's Slack: its level, the spool, the drain and the dial that filters it.

## Levels

Every notice leaves through `notify.sh`, with one of three levels:

| Level    | Means                  | Examples                                                                                                                                                                                                                                                                                           |
| -------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `urgent` | Håkan must attend      | a run or implementing session that failed or hit its cap, no Linear tools, a failed backup or platform step, a tenant going down or a new production Sentry issue (source `platform`, from `cdwr agent platform-record`), a self-deploy rollback or stuck, a credential readable where claude runs |
| `action` | something waits on him | gates, gaps, ideas, devlog drafts, "no session running", a held merge, the daily own-actions notice                                                                                                                                                                                                |
| `info`   | progress               |                                                                                                                                                                                                                                                                                                    |

A call without `--level` is `action`. `run.sh` calls it as `notice <level> <source> <message>`, `implement.sh` as `notify <level> <message>`, and neither falls back to `~/.claude/hooks/notify-slack.sh` any more.

## Spool and drain

- **Spool.** `notify.sh` writes `{text, level, source, ticket, at}` as `<epoch>-<pid>.json` into the spool when `AGENT_QUEUE_NOTIFY_SPOOL` names one (the container's sessions, which hold no webhook), or into the queue home's `notify-spool` when `notices-drained-at` says a drain reached Supabase under 30 minutes ago. It never holds the key, so that stamp is how it learns a drain is alive.
- **Drain.** `notices_drain` in `telemetry.sh` upserts each spool file into the `notices` table (id `<host>:<file name>`, so a resend is ignored) and removes it. `run.sh` drains on every tick, a paused or platform one too; the container's sampler drains as well. A pass with no failed insert stamps `notices-drained-at`.

## Deploy notices

The `github-webhook` function is a third writer, host `github` and source `github-webhook`. A completed `fly-deployment.yml` run becomes one row, id `github:fly-deployment:<run id>:<run_attempt>`, written with `ignore-duplicates` so a redelivery never resets a forwarded row. It replaces the workflow's own Slack job.

| Run                             | Level    |
| ------------------------------- | -------- |
| a failed production deploy      | `urgent` |
| any other failure               | `action` |
| a success whose `build` job ran | `info`   |
| cancelled                       | none     |

## Forwarder and dial

- **Forwarder.** The container's relay forwards every host's rows (a Mac backs up its own urgent rows, see [Fallbacks](#fallbacks)). `relay_notices` in `apps/agent-host/entrypoint.sh` reads up to 50 `pending` rows, oldest first, every host's, posts those the dial lets through and marks them `forwarded`, and marks the rest `held`, so turning the dial up later replays nothing. A failed post stays `pending`. An urgent post starts with `:rotating_light:`.
- **Dial.** `notify-level` in the forwarding host's queue home is `urgent`, `action` or `all`; missing or unknown reads as `urgent`. Until the ISO time in `notify-mute-until` only urgent passes. `notify.sh --passes <level>` is the one copy of the rule, and `notify.sh --dial` prints it as `{level, muteUntil}`, which `queue_state.notify` carries. `cdwr agent notify [urgent|action|all] [--mute-until <time|off>]` sets both.

## Fallbacks

- A host without the key posts straight to Slack, filtered by its own dial: `notify.sh` when no drain stamped, and the drain for anything already spooled.
- An urgent notice still in a spool 10 minutes after its `at`, its insert failing, is posted straight to Slack by the host that holds it.
- The Mac's scheduler run also posts its own `urgent` rows still `pending` 10 minutes after they reached the table. It claims each row first (state `forwarded`), which keeps a later relay pass off it; a relay pass that read the row just before can still post it once more. It sets the row back to `pending` when the post fails.
