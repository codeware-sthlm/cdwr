# Telemetry

What the queue records in its Supabase project, and how Linear and GitHub events reach it.

The queue writes telemetry to its own Supabase project, `agent-queue`, and the [CDWR Desk](DESK.md) reads it. The queue writes no Linear document. How the scheduler wakes on these rows (`cdwr agent listen` on Supabase Realtime) is on [The tick](TICK.md#waking-on-events).

## Sending rows

The scripts and `cdwr agent usage-record` send rows with the service key, from `AGENT_SUPABASE_URL` and `AGENT_SUPABASE_SERVICE_KEY`, read from the environment or the checkout's `tools/cdwr/.env`. Both are optional: without them nothing is sent. A failed call is a warn line, never a failed run.

The schema is in `agent-queue/supabase/migrations`, applied by hand.

## Tables

| Table                | Written by                                                                    | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runs`               | each run                                                                      | The run and its outcome.                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `usage`              | `cdwr agent usage-record`                                                     | Spend by day, as `cdwr agent usage` reads it.                                                                                                                                                                                                                                                                                                                                                                                            |
| `usage_hours`        | every run                                                                     | The same spend per whole UTC hour over every Claude project on the host, kept 14 days.                                                                                                                                                                                                                                                                                                                                                   |
| `plan_usage`         | the Mac's status line (`cdwr agent statusline install`)                       | The plan's 5-hour and weekly usage; the desk's Plan usage tile, with `usage_hours` as its hourly breakdown.                                                                                                                                                                                                                                                                                                                              |
| `activity`           | `cdwr agent activity`, and the desk's commands                                | Rows from Linear's issue history, and one per applied or refused desk command.                                                                                                                                                                                                                                                                                                                                                           |
| `sessions`           | the session hooks                                                             | Each session's heartbeat with its state and detail; an `ended` one leaves the desk at once.                                                                                                                                                                                                                                                                                                                                              |
| `queue_state`        | every run                                                                     | The queue view, with `watch` and `renovate` ([below](#queue_state)).                                                                                                                                                                                                                                                                                                                                                                     |
| `host_metrics`       | the container                                                                 | Its load, memory and disk, kept 7 days; the desk's NUC tile.                                                                                                                                                                                                                                                                                                                                                                             |
| `issue_events`       | the `linear-webhook` function                                                 | One row per issue ([Linear webhook](#linear-webhook)).                                                                                                                                                                                                                                                                                                                                                                                   |
| `github_events`      | the `github-webhook` function                                                 | One row per pull request or branch ([GitHub webhook](#github-webhook)).                                                                                                                                                                                                                                                                                                                                                                  |
| `builds`             | the `github-webhook` function                                                 | The newest deploy, image and desk build on main ([Builds](#builds)).                                                                                                                                                                                                                                                                                                                                                                     |
| `deploy_runs`        | the `github-webhook` function                                                 | Each `fly-deployment.yml` run with its status, conclusion, commit, branch and event ([Deploy runs](#deploy-runs)).                                                                                                                                                                                                                                                                                                                       |
| `tenant_state`       | [the platform step](TICK.md#the-platform-step) (`cdwr agent platform-record`) | One row per tenant plus `_shared`; the desk's Platform view. `changed_at` says when the row's status last changed and when each open problem was first seen, carried over from the row as the database holds it, so a row whose source failed keeps its times.                                                                                                                                                                           |
| `reviews`            | the daily review run                                                          | The backlog review.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `own_actions`        | every tick                                                                    | [What the queue did on its own](TICK.md#what-the-queue-did-on-its-own).                                                                                                                                                                                                                                                                                                                                                                  |
| `desk_commands`      | the `desk-command` function                                                   | Each desk action ([Desk commands](DESK.md#desk-commands)). A `refine-accept` carries `{finding, ticket, action, target, summary, evidence}`, the `evidence` an array, all looked up in the refinement run by the RPC, never taken from the desk.                                                                                                                                                                                         |
| `snoozes`            | the desk's `snooze` and `wake`                                                | A snoozed Waiting on you row.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `review_dismissals`  | the desk's `dismiss`                                                          | Dismissed review findings.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `gap_dismissals`     | the desk's `gap-dismiss` and `gap-restore`                                    | Dismissed audit gaps.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `desk_marks`         | the desk's `seen`                                                             | The newest agent row the Activity page has shown, so its unseen badge follows Håkan across devices. It moves only forward and logs no activity row.                                                                                                                                                                                                                                                                                      |
| `refinement_accepts` | the desk's Accept on a refinement proposal                                    | One row per accepted finding: `finding_id`, `at`, `actor`, `action`, `target`, `state` (`pending`, `applied` or `refused`, null for a rewrite or split) and `note` (why `refused`). `refine_pass` writes `state` and `note` after it applies a cancel, merge or re-parent, and the card shows them. Anon may read it.                                                                                                                    |
| `chat_threads`       | the `desk-chat` function, through `chat_post`                                 | One row per desk chat thread: `id`, `title`, `status` (`open` or `closed`), `created_at` and `updated_at`. Anon may read it, and Realtime on it wakes the desk ([Desk chat](#desk-chat)).                                                                                                                                                                                                                                                |
| `chat_events`        | the `desk-chat` function, and the host's chat session                         | One row per message, tool call or draft in a thread. Service role only, and not in Realtime ([Desk chat](#desk-chat)).                                                                                                                                                                                                                                                                                                                   |
| `notices`            | the notice spool, and the `github-webhook` function                           | Notices (see [Notices](NOTICES.md)).                                                                                                                                                                                                                                                                                                                                                                                                     |
| `suggestion_cards`   | `cdwr agent shots`                                                            | One row per suggested ticket: `ticket` (primary key, `COD-n`), `reel_on` date, `kind` (`ui` or `code`), `area` (`desk`, `cms`, `headless` or `shared`), `wild`, `title`, `why` (two lines at most), `before_path` and `after_path` (bucket paths, null on a code card or a side whose render failed), `diff` (code cards) and `created_at`. Written with the service key, read by anon. Migration `20261219210000_suggestion_cards.sql`. |

### suggestion-shots

The storage bucket `suggestion-shots` holds the before and after images of the `suggestion_cards` rows, at `<reel_on>/<ticket>-before.png` and `<reel_on>/<ticket>-after.png`. It is public read, since the images come from fixture data only, takes PNG only, at most 5 MB, and is written by the service role.

### queue_state

The `queue_state` row carries an `Attended:` line saying whether an attended `/work-queue` has something to do, and `cdwr agent status` shows it too.

Its `Job:` line ends with the day's implement spend (`· effort $12.34 of $40`), the month's desk chat spend against its cap (`· chat $4.50 of $30`, read from `chat-spend.jsonl` and `chat-cap` in the queue home) and a last `· paused` while the queue is paused. The desk reads the chat cap from it.

It also carries `watch`, the host's `watch.json`: the PRs of agent-labelled tickets with their state, checks, Copilot review and the unresolved review threads a person or Copilot spoke last in, Copilot's share as `copilotThreads`. A review ticket with only Copilot threads open reads `review feedback (Copilot review)`. It is written in its own patch after the row, and needs the migration `20261105120000_queue_state_watch.sql`.

It carries `renovate`, the host's `renovate.json`, the same way, after `20261105210000_queue_state_renovate.sql`. Until that is applied only its patch fails, and a Mac reads the row without it.

A Mac without the scheduler reads both for its attended rows and its wait.

## Linear webhook

Linear changes reach the desk through the same project. A Linear webhook (team Codeware, Issue and Comment events) calls the Edge Function `linear-webhook` (`agent-queue/supabase/functions`).

1. The function checks the `Linear-Signature` HMAC against `LINEAR_WEBHOOK_SECRET`, and refuses a `webhookTimestamp` more than 60 s off.
2. It upserts one row per issue into `issue_events`: the issue's UUID, its identifier when the event carries it, and the action. Never the payload, since anon can read the table.
3. The desk hears the row through Realtime and refetches that one issue from Linear.

Without the webhook, the desk reloads every 5 minutes, on focus and on Refresh.

Deploy the function after a change to it, with JWT verification off, since Linear sends no Supabase JWT:

```sh
supabase functions deploy linear-webhook --use-api --no-verify-jwt --project-ref xwmrptothspulojaxrvf --workdir tools/cdwr/agent-queue
```

## GitHub webhook

GitHub changes on `codeware-sthlm/cdwr` land beside them, in `github_events`, for the NUC's scheduler to wake on. A repo webhook (JSON) sends `pull_request`, `pull_request_review`, `pull_request_review_comment`, `check_suite` and `workflow_run` events to the Edge Function `github-webhook`, which checks `X-Hub-Signature-256` against `GITHUB_WEBHOOK_SECRET`. GitHub sends no timestamp, so a replayed delivery is accepted; it can only cause an extra wake, which re-reads Linear and GitHub anyway.

The function keeps one row per subject: `pr/<n>` when the event names a pull request, else `ref/<branch>`. The row holds the action and never the payload: `pull_request:merged`, `check_suite:success` or another conclusion, `merge_queue_suite:<conclusion>` for a merge queue's suite, `pull_request_review:copilot` for Copilot's review, and so on. The desk reads the action as the PR's state. A `ping` is answered without a row, and every other event or action with `Ignored`.

Commit statuses aren't subscribed: the required checks and Chromatic run as Actions jobs, which `check_suite` covers.

Both webhooks share `functions/_shared/hmac.ts` with `desk-command` and `desk-chat`, so a change to it means deploying all four:

```sh
supabase functions deploy github-webhook --use-api --no-verify-jwt --project-ref xwmrptothspulojaxrvf --workdir tools/cdwr/agent-queue
supabase secrets set GITHUB_WEBHOOK_SECRET=… --project-ref xwmrptothspulojaxrvf
```

The device-token check, `functions/_shared/device.ts`, is shared by `desk-command` and `desk-chat` only, so a change to it means deploying those two ([Tokens](DESK.md#tokens) has both commands).

### Deploy notices

A completed `fly-deployment.yml` run also becomes a row in `notices` (host `github`, id `github:fly-deployment:<run id>:<attempt>`):

| Run                                                       | Notice                              |
| --------------------------------------------------------- | ----------------------------------- |
| a failed production deploy                                | `urgent`                            |
| any other failure                                         | `action`                            |
| a success whose `build` job ran                           | `info`, read from GitHub's jobs API |
| cancelled, skipped, neutral, `action_required` or `stale` | none                                |

A dispatch on `main` counts as production, and a failed jobs read drops only the `info` row.

### Deploy runs

`github-webhook` also records each `fly-deployment.yml` run as one `deploy_runs` row with its status, conclusion, commit, branch and event. It is a table of its own so the scheduler does not wake on it. The desk's In motion reads a run of main's push that is requested or in progress, updated in the last 2 hours. A webhook finding the table missing skips the row, and the desk then guesses from the merged PR.

### Builds

A completed `workflow_run` of `fly-deployment.yml`, `agent-host-image.yml` or `desk.yml` goes to `builds` when it is a successful `push` or `workflow_dispatch` run on `main`: one row per workflow with the commit and the time the run was created. Those workflows' path filters already say what touched the image or the desk, so a row there is a new version of it.

Runs can finish out of order or be re-run, so a trigger keeps the row of the run created last, which a re-run of an old run never is. The image workflow also queues its runs, so the `main` tag lands in the same order. `builds` is its own table because the NUC wakes on `github_events`, and a desk build should not wake it.

The desk compares it with the commit the NUC's image reports (`· image sha-…` on the Job line) and with its own (`VITE_DESK_SHA`, set by `desk.yml`), and says which is behind main. Until the first run lands the table is empty and the desk says nothing; a `workflow_dispatch` of each workflow on main fills it.

## Desk chat

The desk's chat with the agent lives in two tables, from migration `20261221200000_chat.sql`.

- `chat_threads` holds only a thread's id, title, status and times, so anon may read it and the desk lists threads from it directly. It is in the Realtime publication: every new `chat_events` row, the agent's too, moves the thread's `updated_at` through a trigger, which wakes the desk and the host. The host can't hear `chat_events` with the anon key, so it wakes on this row and reads the new messages with the service key.
- `chat_events` holds whatever the agent read (Sentry data, tickets, logs), so it has no anon policy or grant and is not in Realtime. Its kinds are `user-text`, `agent-text`, `tool-use`, `tool-result`, `ticket-draft`, `command-proposal`, `label-suggestion` and `turn-end`, which ends a turn with its cost or error. A row's `body` is at most 256 KiB; `actor` is the device for a user row and null for the agent's.

A thread closes after 7 days without a message and stays readable. `chat_post`, the only way a user message is posted, checks it: a post to a thread whose newest message is older closes the thread and is refused. A thread nobody posts to again stays `open` until the tick's `chat_pass` closes it ([The tick](TICK.md)), which does so for every open thread idle for 7 days.

Migration `20261222170000_chat_labels.sql` adds the desk's own close and reopen, labels and message search, through the apply list's `supabase-migration` item after `20261222090000_refinement_accepts.sql`:

- `chat_threads.labels` is a sorted list of at most 8 labels, each 1 to 24 characters of `a-z`, `0-9` and `-`. `chat_set_labels(thread, labels)` sets the whole list, trimmed, lowercased and deduped, so two devices end with the last write.
- `chat_threads.reopened_at` is the last reopen. `chat_set_status(thread, status, at)` closes or reopens a thread; a reopen stamps it, and `chat_post` and `chat_pass` count the 7 days from the newest message or the reopen, whichever is later. `updated_at` stays the newest message's time, so the list's order doesn't move.
- `chat_search(query, limit)` returns the threads whose `user-text` or `agent-text` holds the query, matched literally and case-insensitive: at most 50, newest match first, with the matching text cut to 120 characters. There's no index; the table is small and the read is on demand.
- `chat_events` takes the kind `label-suggestion`.

All three functions are service role only; the desk calls them through `desk-chat`.

### What the host writes

The listener starts `chat.sh` for a thread when its row moves, and `chat.sh` answers the newest `user-text` rows that no `turn-end` covers yet ([the desk chat](README.md#the-desk-chat)). It writes the turn into `chat_events` as the stream arrives, through `chat.jq`, with no actor. The bodies:

| Kind               | Body                                             | Notes                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent-text`       | `{text}`                                         | A fenced block that is no valid card stays text, with `note` saying so.                                                                                                                   |
| `tool-use`         | `{id, name, input}`, or `{id, name, input_text}` | `input_text` is the input as JSON text, cut at 16 KiB.                                                                                                                                    |
| `tool-result`      | `{id, text, error}`                              | `id` is the tool use's; `text` is cut at 16 KiB.                                                                                                                                          |
| `ticket-draft`     | `{title, description, ready}`                    | From a fenced block tagged `cdwr-ticket-draft`; a title of 1 to 200 characters, a description of at most 20000.                                                                           |
| `command-proposal` | `{kind, args, why}`                              | From a block tagged `cdwr-command-proposal`; `why` is a line or null.                                                                                                                     |
| `label-suggestion` | `{labels}`                                       | From a block tagged `cdwr-label-suggestion`; 1 to 3 labels, trimmed, lowercased and deduped, each as `chat_threads.labels` takes. `chat.sh` asks for one only in a thread's first answer. |
| `turn-end`         | `{upto, cost, turns, session, error?}`           | `upto` is the newest `user-text` id the turn answered. A turn that never started has only `upto` and `error`.                                                                             |

`chat.jq` takes only the args `desk-command` takes, so the desk never shows a card the function would refuse. The rules are one file, `supabase/functions/_shared/command-args.ts`, which the function and the desk (`apps/desk/src/desk/command-args.ts`, checked before a card can be pressed) import; `chat.jq` repeats them in jq, and `chat-jq.spec.ts` checks it against `parseCommand`. A `command-proposal` is one of these kinds and args, and the function checks them again when it is pressed:

| Kind               | Args                                                                                                |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| `merge`, `copilot` | `{ticket, pr}`, a ticket of up to 9 digits and a PR of 1 to 999999                                  |
| `restart`          | `{tenant, app, sha}`, `app` the tenant's `cdwr-cms-<slug>`, `sha` or `null`                         |
| `rollback`         | `{tenant, app, sha}`, `app` `cdwr-cms-<tenant>` or `cdwr-headless-<tenant>`, `sha` or `null`        |
| `gate`             | `{tenant, action}`, `open` or `close`                                                               |
| `drop`             | `{ticket, item, note}`, an item of 1 to 500 characters on one line, a note of at most 200 or `null` |
| `triage`           | `{shortId}`                                                                                         |

The claude session id is the thread id. The first turn starts it with `--session-id` and a later turn resumes it with `--resume`, once a `turn-end` has `session: true`. A turn ends with `error` when the container stops it, when it reaches its budget, when claude fails, when the month's cap is reached (`cap`) or when the host has no GitHub identity or Linear tools. The thread then waits for the next message, and a closed thread gets no turn.

Each turn is a row in `runs` with `job.kind` `chat`, and a line in the host's `runs.jsonl`: the outcome `answered`, `failed`, or `cap` for a turn the monthly cap stopped before it started. The turns' cost is in `usage` under the role `chat`: `chat.sh` leaves an empty file named after the thread in `chat/sessions/` in the queue home before each turn, and `cdwr agent usage-record` reads a transcript of that session as `chat`, whatever its checkout. Migration `20261222000000_chat_cap.sql` widens the role check on `usage` to allow it, and adds the `chat-cap` kind to `desk_commands` ([Desk commands](DESK.md#desk-commands)). It goes through the apply list's `supabase-migration` item, after `20261221200000_chat.sql`.

The desk reaches `chat_events` only through the Edge Function `desk-chat`, with the same per-device bearer token as `desk-command` (`DESK_CONTROL_TOKENS`, a project secret both read). It takes POST only:

| Body                                              | Answer                                                                                                                                 |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `{action: "post", thread: <id> or null, text}`    | `201 {thread, event}`; a null thread starts one titled with the text's first line. `409` for a closed thread, `404` for a missing one. |
| `{action: "read", thread: <id>, after?: <event>}` | `200 {thread, events, more}`: at most 500 events after `after`, oldest first; `more` says there are newer ones.                        |
| `{action: "close" or "reopen", thread: <id>}`     | `200 {thread}`, the updated row, through `chat_set_status`. `404` for a missing thread.                                                |
| `{action: "label", thread: <id>, labels}`         | `200 {thread}`, the updated row, through `chat_set_labels`: the whole list, at most 8 labels after it is normalized. `404` as above.   |
| `{action: "search", query}`                       | `200 {hits}`: `[{thread, event, at, title, snippet}]` from `chat_search`, at most 50. The query is trimmed, 2 to 100 characters.       |

The text is trimmed and at most 8000 characters. The function writes no activity row, since a chat would flood Activity, and logs the device, the action and the ids, never the text (nor a search's query, only its length).

Filing a thread's ticket draft is a desk command, `chat-file` ([Desk commands](DESK.md#desk-commands)). Deploy the function after a change to it, with JWT verification off:

```sh
supabase functions deploy desk-chat --use-api --no-verify-jwt --project-ref xwmrptothspulojaxrvf --workdir tools/cdwr/agent-queue
```
