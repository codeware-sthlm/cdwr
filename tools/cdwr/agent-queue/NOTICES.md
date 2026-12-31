# Notices

How a notice from the queue reaches Håkan's Slack, phone and Mac: its level, the spool, the drain and the matrix that filters it. The matrix is set on the desk, in Settings › Notifications.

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

## Deploy and image notices

The `github-webhook` function is a third writer, host `github` and source `github-webhook`. A completed `fly-deployment.yml` run becomes one row, id `github:fly-deployment:<run id>:<run_attempt>`, written with `ignore-duplicates` so a redelivery never resets a forwarded row. It replaces the workflow's own Slack job.

| Run                             | Level    |
| ------------------------------- | -------- |
| a failed production deploy      | `urgent` |
| any other failure               | `action` |
| a success whose `build` job ran | `info`   |
| cancelled                       | none     |

A failed `desk-image.yml` or `agent-host-image.yml` run on `main` (a push or a dispatch) becomes an `urgent` row too, id `github:<workflow>:<run id>:<run_attempt>` with the workflow name without `.yml`, and the text `Desk image build failed: <run url>` or `Agent host image build failed: <run url>`. It has no kind: it is not a production deploy, and the NUC keeps serving the last green image. Successes, runs on other branches and cancelled, skipped, neutral, `action_required` or `stale` runs give none.

A failed production deploy row also carries `push: 'deploy'`; no other row this function writes does, the image build rows included.

## The matrix

A notice that has a kind (its `push` column) is one of six, and the desk's Settings › Notifications holds one switch for each kind and channel:

| Kind         | Row on the desk             | Urgent |
| ------------ | --------------------------- | ------ |
| `deploy`     | Failed production deploy    | yes    |
| `sentry`     | New production Sentry issue | yes    |
| `run_failed` | Failed run or session       | yes    |
| `approval`   | PR needs your approval      | no     |
| `parked`     | Ticket parked on you        | no     |
| `waiting`    | Gap, idea or devlog draft   | no     |

The channels are Mac, Phone and Slack. A switch is stored in `notify_settings` (`event`, `channel`, `device`, `enabled`; Slack has no device), and the desks that have opened Settings are in `notify_devices`. A switch with no row has its default, `NOTIFY_DEFAULTS` in `_shared/notify.ts`. The desk reads and sets it through the `desk-push` function's `/settings` with its device token: any desk may change any column, and a switch is set for every device of its channel. A channel with no device yet answers 409, and the desk disables that column with a hint to open the desk on that device once.

Each kind has one writer, and `notify.sh --push <kind>` writes it into the spool file, from which `notices_drain` carries it into the row:

| `push`       | Writer                                                                                                                                                                |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deploy`     | the `github-webhook` function, for a failed production `fly-deployment.yml` run                                                                                       |
| `sentry`     | the platform alert's new production Sentry issue (`cdwr agent platform-record`); deploy-watch's Sentry notice stays Slack only                                        |
| `run_failed` | `run.sh` and `implement.sh`, for a run or implementing session that failed or hit its cap                                                                             |
| `approval`   | the PR watch in `watch.jq`, once per head, when only a review holds an agent:review PR: the phone's Approve now                                                       |
| `parked`     | `run.sh`, once per unanswered `**Agent needs input**` or `**Agent: plan ready**` comment on an agent:needs-input ticket, the sent comment ids in `pushed-parked.json` |
| `waiting`    | `daily.sh` (a suggestion reel, a devlog draft) and `run.sh` (new gaps)                                                                                                |

## Forwarder, mute and urgent kinds

- **Forwarder.** The container's relay forwards every host's rows (a Mac backs up its own urgent rows, see [Fallbacks](#fallbacks)). `relay_notices` in `apps/agent-host/entrypoint.sh` reads up to 50 `pending` rows, oldest first, every host's, and the Slack column of `notify_settings`. A row goes to Slack when its kind's Slack switch is on; a row that goes is posted and marked `forwarded`, the rest are marked `held`, so turning a switch on later replays nothing. A failed post stays `pending`, and so does every row when the switches can't be read. A row with no kind goes only when its level is `urgent`. An urgent post starts with `:rotating_light:`.
- **Mute.** Until the ISO time in `notify-mute-until` only the urgent kinds (`deploy`, `sentry`, `run_failed`) and a kindless urgent row pass. The desk's Mute Slack switch sends the `notify` command with the host's level and the next 08:00 local as `muteUntil`, and off sends null ([Desk commands](DESK.md#host-commands)). `notify.sh --dial` prints `{level, muteUntil}`, which `queue_state.notify` carries, and `cdwr agent notify [urgent|action|all] [--mute-until <time|off>]` sets both from a shell.
- **Level.** `notify-level` no longer decides what the relay forwards; see [Fallbacks](#fallbacks).

## Push

Only a notice with a kind reaches the phone desk as a Web Push, so nothing else ever pushes, and each kind has one writer ([The matrix](#the-matrix)). The Phone column decides, per device: a subscription pushes a kind only when its own device's switch for it is on. `notify-mute-until` doesn't apply, since the mute is Slack's alone, and neither does the level: a row held from Slack still pushes.

- **Sender.** `push_notices` in `apps/agent-host/entrypoint.sh` calls the `desk-push` function's `/send` after each relay pass, with the host's own secret key (`AGENT_SUPABASE_SERVICE_KEY`) and no body; an older host image that still sends `{mutedUntil}` is read and ignored. `/send` accepts the `default` secret key, a host key as `cdwr agent rotate supabase` names it (`agent_host_20261121_2240`), or the legacy `SUPABASE_SERVICE_ROLE_KEY` (`hostKeys` in `_shared/keys.ts`); a key made for any other integration, or anything else, is a 401. Every accepted key is compared, with no early exit. It pushes rows whose `pushed_at` is empty and whose `at` is under an hour old, so an outage replays nothing, to every row of `push_subscriptions`, sets `pushed_at`, and deletes a subscription its push service answers 404 or 410.
- **Subscriptions.** Turning one of this phone's own switches on in Settings › Notifications, with no subscription yet, registers `sw.js` and subscribes through `/subscribe` with its device token first (the permission asks from that tap); the other desk's column never subscribes. `push_subscriptions` is service role only: an endpoint is a capability url, and `notices` is anon-readable. On iOS the desk has to be added to the Home Screen (16.4+).
- **Payload.** `{title, body, url, tag}`: the title names the kind, the body is the notice text without its `*project* \`branch\`:`prefix, the url opens`#/home?item=COD-n` for approval and parked (`#/home` for the rest; the desk redirects them to the ticket's pane on Tickets and to the Overview), and the tag is per item, so a second push replaces the first.
- **Keys.** The function reads `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:`) from its secrets and answers 503 without them. The encryption (`_shared/webpush.ts`) is RFC 8291 on Web Crypto, checked against the RFC's worked example.
- **Deploy.** `supabase functions deploy desk-push --use-api --no-verify-jwt --project-ref xwmrptothspulojaxrvf --workdir tools/cdwr/agent-queue`, the same flags as the other desk functions.

## Mac

The Tauri desk shows a macOS notification for a notice whose kind is on in the Mac column, titled `CDWR Desk` with the notice's first line as its body. It fires from the desk's live `notices` subscription, so only while the desk runs, and never polls; the phone covers the rest.

- **Seen.** The first `notices` payload after the desk starts only marks what is there, so opening the desk replays nothing. After that a row shows once, the first time its id arrives. A row with no kind never shows on the Mac.
- **Switches.** The desk reads the Mac column through `desk-push`'s `/settings?as=mac` with its device token: when it starts, after a save on the Notifications tab, and when its window gets focus, so a change made from the phone reaches the Mac at its next focus. Every Mac default is off. Without a control token the desk reads no switches and shows nothing.
- **Permission.** Asked once, from the tap that turns a Mac switch on in the Tauri desk, never at launch. Refused, the switch flips back with a hint to allow the desk in System Settings › Notifications, and nothing is saved. Revoked later, the desk skips the notification quietly.
- **Plugin.** `tauri-plugin-notification`, with only the `notification:default` capability, behind `platform.notifier`; a browser or phone desk never loads it.

## Fallbacks

`notify-level` in the queue home (`urgent`, `action` or `all`; missing or unknown reads as `urgent`) is read only where there is no matrix to ask: `notify.sh`'s own direct post, and the Mac's urgent backup.

- A host without the key posts straight to Slack, filtered by its own level and mute: `notify.sh` when no drain stamped, and the drain for anything already spooled. `notify.sh --passes <level>` is the one copy of the rule.
- An urgent notice still in a spool 10 minutes after its `at`, its insert failing, is posted straight to Slack by the host that holds it.
- The Mac's scheduler run also posts its own `urgent` rows still `pending` 10 minutes after they reached the table. It claims each row first (state `forwarded`), which keeps a later relay pass off it; a relay pass that read the row just before can still post it once more. It sets the row back to `pending` when the post fails.
