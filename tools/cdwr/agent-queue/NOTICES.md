# Notices

How a notice from the queue reaches Håkan's Slack: its level, the spool, the drain and the dial that filters it. A few kinds also reach his phone as a push, see [Push](#push).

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

A failed production deploy row also carries `push: 'deploy'`; no other row this function writes does.

## Forwarder and dial

- **Forwarder.** The container's relay forwards every host's rows (a Mac backs up its own urgent rows, see [Fallbacks](#fallbacks)). `relay_notices` in `apps/agent-host/entrypoint.sh` reads up to 50 `pending` rows, oldest first, every host's, posts those the dial lets through and marks them `forwarded`, and marks the rest `held`, so turning the dial up later replays nothing. A failed post stays `pending`. An urgent post starts with `:rotating_light:`.
- **Dial.** `notify-level` in the forwarding host's queue home is `urgent`, `action` or `all`; missing or unknown reads as `urgent`. Until the ISO time in `notify-mute-until` only urgent passes. `notify.sh --passes <level>` is the one copy of the rule, and `notify.sh --dial` prints it as `{level, muteUntil}`, which `queue_state.notify` carries. `cdwr agent notify [urgent|action|all] [--mute-until <time|off>]` sets both.

## Push

Only what needs Håkan now reaches the phone desk as a Web Push. A row pushes when its `push` column is set, so nothing else ever pushes, and each kind has one writer:

| `push`     | Writer                                                                                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deploy`   | the `github-webhook` function, for a failed production `fly-deployment.yml` run                                                                                       |
| `sentry`   | the platform alert's new production Sentry issue (`cdwr agent platform-record`); deploy-watch's Sentry notice stays Slack only                                        |
| `approval` | the PR watch in `watch.jq`, once per head, when only a review holds an agent:review PR: the phone's Approve now                                                       |
| `parked`   | `run.sh`, once per unanswered `**Agent needs input**` or `**Agent: plan ready**` comment on an agent:needs-input ticket, the sent comment ids in `pushed-parked.json` |

`notify.sh --push <kind>` writes the kind into the spool file and `notices_drain` carries it into the row. A push notice always spools, into the queue home's `notify-spool` when no drain is known alive, so the scheduler's next drain still makes its row (or posts it to Slack when there is no key). A `parked` comment id is kept in `pushed-parked.json` only once its notice spooled, so a failed write is retried on the next run. The dial doesn't apply: a row held from Slack still pushes. `notify-mute-until` holds `approval` and `parked`; `deploy` and `sentry` always push.

- **Sender.** `push_notices` in `apps/agent-host/entrypoint.sh` calls the `desk-push` function's `/send` after each relay pass, with the host's own secret key (`AGENT_SUPABASE_SERVICE_KEY`) and the mute. `/send` accepts the `default` secret key, a host key as `cdwr agent rotate supabase` names it (`agent_host_20261121_2240`), or the legacy `SUPABASE_SERVICE_ROLE_KEY` (`hostKeys` in `_shared/keys.ts`); a key made for any other integration, or anything else, is a 401. Every accepted key is compared, with no early exit. It pushes rows whose `pushed_at` is empty and whose `at` is under an hour old, so an outage replays nothing, to every row of `push_subscriptions`, sets `pushed_at`, and deletes a subscription its push service answers 404 or 410.
- **Subscriptions.** The desk's settings toggle "Push to this phone" registers `sw.js` and subscribes through `/subscribe` with its device token. `push_subscriptions` is service role only: an endpoint is a capability url, and `notices` is anon-readable. On iOS the desk has to be added to the Home Screen (16.4+).
- **Payload.** `{title, body, url, tag}`: the title names the kind, the body is the notice text without its `*project* \`branch\`:`prefix, the url opens`#/home?item=COD-n` for approval and parked (`#/home` for the rest), and the tag is per item, so a second push replaces the first.
- **Keys.** The function reads `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:`) from its secrets and answers 503 without them. The encryption (`_shared/webpush.ts`) is RFC 8291 on Web Crypto, checked against the RFC's worked example.
- **Deploy.** `supabase functions deploy desk-push --use-api --no-verify-jwt --project-ref xwmrptothspulojaxrvf --workdir tools/cdwr/agent-queue`, the same flags as the other desk functions.

## Fallbacks

- A host without the key posts straight to Slack, filtered by its own dial: `notify.sh` when no drain stamped, and the drain for anything already spooled.
- An urgent notice still in a spool 10 minutes after its `at`, its insert failing, is posted straight to Slack by the host that holds it.
- The Mac's scheduler run also posts its own `urgent` rows still `pending` 10 minutes after they reached the table. It claims each row first (state `forwarded`), which keeps a later relay pass off it; a relay pass that read the row just before can still post it once more. It sets the row back to `pending` when the post fails.
