# The desk

What the CDWR Desk shows, and how its buttons steer the queue and production.

The desk reads the queue's [telemetry](TELEMETRY.md) and writes only through the `desk-command` Edge Function. Its write credentials are on [Credentials](CREDENTIALS.md).

## Pages

The CDWR Desk (dark only) is a sidebar of pages:

| Page       | Tabs                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| Overview   |                                                                                                                          |
| Needs you  |                                                                                                                          |
| Queue      | On the table, Open PRs, Hand-offs, All open, Tree                                                                        |
| Cinema     | the suggestion reel, `#/cinema` (see [Cinema](#cinema))                                                                  |
| Refinement | the weekly sweep's ranked index and its proposals, `#/refinement`, with Accept (`refine-accept`) and Dismiss (`dismiss`) |
| Sites      | Sites, Problems, Drift, Deploys, Previews                                                                                |
| Agent      | Session, Runs, Scheduler, Timers, Plan usage, Effort, Shipped, Hosts                                                     |
| Database   |                                                                                                                          |
| Sentry     |                                                                                                                          |
| Guard      | the guard page, `#guard` (see [Guard config](README.md#guard-config))                                                    |
| Activity   | Activity, Notices                                                                                                        |

On the table lists what is going on now in three groups: the running sessions, then what waits on them or on Håkan (parked on CI or Copilot, or in review), then the pick-up order, each with what it waits on, such as "after the session on agent-host (COD-996) ends". Open PRs lists the agent's open PRs against the limit.

A page shows its tabs over one table. A row opens its detail in a pane beside the table, or in its place on a narrow screen, and Escape closes it. A ticket's pane holds where it stands, its plan, the agent's latest comment, the review's findings with Dismiss, its hand-offs and Apply list with Drop, gaps, candidates and spend.

The Cinema page draws a reel instead of a table ([Cinema](#cinema)).

The URL hash names what is open, `#/<page>/<tab>/<id>` (`#/queue/prs/COD-12`, `#/agent/hosts/agent-host`). A hash from the old sheets (`#limit`, `#before`, `#ticket/COD-12`) opens the page that took its place (`OLD_SHEET_IDS` in `apps/desk/src/desk/state.ts`). The settings form still opens in a sheet. Only the Sites page is remembered per device.

The same desk runs on the phone as a web app the NUC serves to the tailnet (`apps/desk/Dockerfile`, the `desk` service in `apps/agent-host/compose.yaml`, `tailscale serve`). The runbook is [The desk on the phone](../../../apps/agent-host/PHONE.md).

### Cinema

The Cinema page is the reel of daily suggestions. It has its own sidebar row after Queue, with a grey count of the ideas still to decide. Ideas are not in Needs you. It shows one card per `agent-idea` ticket, with the `suggestion_cards` row `cdwr agent shots` wrote for it ([Telemetry](TELEMETRY.md)). A ui card shows its before and after images from the `suggestion-shots` bucket, and a code card shows its diff. An idea still to decide without a row shows as a text card. The ticket says where a card stands: to decide, yes with the agent state it reached, or no with its discard word.

From 1280 px wide, today's cards are a filmstrip above the stage. The Overview button opens the Screenings panel to the right of the stage: every card by day, with an All, Open, Yes and No filter. While the panel is shut, the filmstrip has an Earlier screenings menu instead. The panel is open by default, and the desk remembers its state per device. From 1280 px wide, the card on the stage has a group of No, "No, because" and the four discard words, then Comment and "Yes, build it". A discard word says No in one click. Below 1280 px, the page shows one card a screen, with pips, a Before/After toggle and two big buttons, and a swipe right is Yes and left is No. The keys are ← No, → Yes, space to turn before and after, and j and k to move. A click or tap on a ui card's shot opens it full screen at its natural size, with a Before/After toggle; Escape closes it, and while it is open the keys and swipes do nothing to the reel, and space turns the side. The hash names the card on the stage, `#/cinema/COD-12`. The old `#/queue/ideas` hashes redirect there. With the desk's controls on, Yes sends `idea-accept` and No with a word sends `idea-decline` ([Desk commands](#desk-commands)); the buttons show sending, pending and applied, and a refusal's note beside them. Comment, a No with no word, and every button without the controls open the ticket in Linear instead, where Håkan labels it `agent:ready` or cancels it with the word in a comment.

The cards have no Realtime: they are read again on each refresh of the desk.

## Desk commands

The desk steers the queue through the `desk-command` Edge Function. Anon may only read, so the desk posts `{host, kind, args}` with a per-device bearer token. The function stores each action in `desk_commands`.

| Kind                         | Args                                  | Applied by                                  | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------- | ------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pause`                      |                                       | the scheduler                               | Sets `paused` in the queue home.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `resume`                     |                                       | the scheduler                               | Removes `paused`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `run`                        |                                       | the scheduler                               | Is this tick; refused while paused or while another run holds the lock.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `review`                     |                                       | the scheduler                               | Writes `review-requested`, so the next idle run is a backlog review; refused for an hour after a review ([The tick](TICK.md)).                                                                                                                                                                                                                                                                                                                                                     |
| `limit`                      | `{value}`, 1–20                       | the scheduler                               | Writes `limit` in the queue home, which overrides the PR limit of 5.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `cap`                        | `{value}`, 0–500 dollars              | the scheduler                               | Writes `implement-cap`, which overrides `AGENT_QUEUE_IMPLEMENT_CAP_USD`; a cap of 0 launches none.                                                                                                                                                                                                                                                                                                                                                                                 |
| `chat-cap`                   | `{value}`, 0–500 dollars              | the scheduler                               | Writes `chat-cap`, the desk chat's monthly cap in dollars; the default is 30 and a cap of 0 stops every turn. The desk sets it with the Monthly chat cap stepper beside the effort cap on the Agent page (Scheduler tab) and the Guard page; the host publishes the cap and the month's chat spend on the `queue_state` job line (`· chat $4.50 of $30`), which the desk shows and waits for, falling back to the last cap it applied, else the default, for a host that does not. |
| `notify`                     | `{level, muteUntil}`                  | the scheduler                               | Sets the notify dial (below).                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `copilot`                    | `{ticket, pr}`                        | the scheduler                               | Asks for a Copilot review ([Copilot and Merge](#copilot-and-merge)).                                                                                                                                                                                                                                                                                                                                                                                                               |
| `merge`                      | `{ticket, pr}`                        | the scheduler                               | Adds the PR to main's merge queue ([Copilot and Merge](#copilot-and-merge)).                                                                                                                                                                                                                                                                                                                                                                                                       |
| `restart`                    | `{tenant, app, sha}`                  | the scheduler                               | Runs `cdwr fly restart <app>` ([Production commands](#production-commands)).                                                                                                                                                                                                                                                                                                                                                                                                       |
| `rollback`                   | `{tenant, app, sha}`                  | the scheduler                               | Runs `cdwr fly rollback <app>` ([Production commands](#production-commands)).                                                                                                                                                                                                                                                                                                                                                                                                      |
| `gate`                       | `{tenant, action}`, `open` or `close` | the scheduler                               | Runs `cdwr tenant gate open\|close` ([Production commands](#production-commands)).                                                                                                                                                                                                                                                                                                                                                                                                 |
| `triage`                     | `{shortId}`                           | the scheduler, after `triage_request_check` | Asks for a triage of a Sentry problem with no open `sentry` ticket ([The tick](TICK.md)).                                                                                                                                                                                                                                                                                                                                                                                          |
| `drop`                       | an open hand-off or Apply list item   | the scheduler, in `drop_pass`               | Drops the item (see [Drop an item](DROP.md)).                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `idea-accept`                | `{ticket}`                            | the scheduler, in `idea_pass`               | Yes on a suggestion card: posts `**Agent: accepted on the desk**` and adds `agent:ready`, which counts as Håkan's label.                                                                                                                                                                                                                                                                                                                                                           |
| `idea-decline`               | `{ticket, word}`                      | the scheduler, in `idea_pass`               | No on a suggestion card: posts `**Agent: declined on the desk** <word>` and cancels the ticket; the word is the discard reason.                                                                                                                                                                                                                                                                                                                                                    |
| `chat-file`                  | `{thread, event}`                     | the scheduler, in `chat_pass`               | Files a chat thread's ticket draft ([Chat](#chat)).                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `guard`                      |                                       | the function, through `desk_guard`          | Writes the guard config (see [Guard config](README.md#guard-config)).                                                                                                                                                                                                                                                                                                                                                                                                              |
| `guard-decline`              | `{id}`                                | the function, through `desk_guard_decline`  | Declines a guard suggestion; needs no token (see [Guard config](README.md#guard-config)).                                                                                                                                                                                                                                                                                                                                                                                          |
| `abandon`                    |                                       | the function, through `desk_abandon`        | Ends a session row on the desk ([Ticket and session commands](#ticket-and-session-commands)).                                                                                                                                                                                                                                                                                                                                                                                      |
| `snooze`                     | `{ticket, kind, eventAt}`             | the function, through `desk_snooze`         | Snoozes a Waiting on you row ([Ticket and session commands](#ticket-and-session-commands)).                                                                                                                                                                                                                                                                                                                                                                                        |
| `wake`                       | `{ticket}`                            | the function, through `desk_wake`           | Ends a snooze ([Ticket and session commands](#ticket-and-session-commands)).                                                                                                                                                                                                                                                                                                                                                                                                       |
| `dismiss`                    |                                       | the function                                | Writes `review_dismissals` (a review finding's Dismiss).                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `gap-dismiss`, `gap-restore` |                                       | the function                                | Write `gap_dismissals`.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `seen`                       |                                       | the function                                | Writes `desk_marks` (see [Telemetry](TELEMETRY.md#tables)).                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `refine-accept`              | `{finding}`, a refinement proposal id | the function, through `desk_refine_accept`  | Writes `refinement_accepts` (Accept on the Refinement page); a proposal's Dismiss is a `dismiss`.                                                                                                                                                                                                                                                                                                                                                                                  |

### Chat

The desk's chat with the agent reads and posts through its own Edge Function, `desk-chat`, with the same device token; the tables and the function are on [Desk chat](TELEMETRY.md#desk-chat). Filing a thread's ticket draft is the command `chat-file`. Its args only point at the draft, a `ticket-draft` event in `chat_events`, since anon reads `desk_commands` and a draft may quote Sentry data or logs. The function refuses a `chat-file` whose event is no ticket draft in that thread, or whose draft a pending or applied `chat-file` already names. Whether the ticket gets `agent:ready` is part of the draft.

`chat_pass` in `run.sh` applies it in the tick, after the watch, where Linear is reachable. It reads the draft with the service key and checks it, then acks the command before it creates anything, so a second tick never files twice. It then creates the ticket in team COD as the app, with a closing line `_Filed from the desk chat._`, and posts a comment: `**Agent: filed ready from the desk chat**` when the draft says ready, else `**Agent: filed from the desk chat**`. `watch.jq` (`accepted_on_desk`) counts only the ready one as Håkan's approval for the `agent:ready` label that follows it, and only on a ticket the queue created, with the comment posted within 10 minutes of its creation. The pass adds the label only when the draft says ready; a ticket filed without it is left for him to label. The thread gets an `agent-text` row, `Filed as COD-n.`, with `, ready for the agent` when it was labelled.

A draft that is missing, malformed or older than the commands' expiry is refused with a note, and so is a create Linear did not take, which may be pressed again. A comment or label Linear did not take leaves the command applied, with the ticket named in its note and in the thread's row, and nothing is retried. A read of the draft or of Linear that failed leaves the command pending for the next tick.

### Tokens

The function checks the token's SHA-256 against `DESK_CONTROL_TOKENS`, a JSON object of `{device: hex sha256}`. The device name is the actor, so one device is revoked on its own. To give a new device its own token:

1. Make the token, and enter it in the desk's settings:

   ```sh
   openssl rand -hex 32
   ```

2. Hash it, for the secret:

   ```sh
   printf %s '<token>' | shasum -a 256
   ```

3. Set the secret and deploy the functions that read it:

   ```sh
   supabase secrets set DESK_CONTROL_TOKENS='{"mac-studio":"<hash>"}' --project-ref xwmrptothspulojaxrvf
   supabase functions deploy desk-command --use-api --no-verify-jwt --project-ref xwmrptothspulojaxrvf --workdir tools/cdwr/agent-queue
   supabase functions deploy desk-chat --use-api --no-verify-jwt --project-ref xwmrptothspulojaxrvf --workdir tools/cdwr/agent-queue
   ```

### Host commands

The function stores a host's command `pending` in `desk_commands` for the scheduler on that host to apply. A command for a host whose `queue_state` row is missing or more than 2 hours old, `abandon` included, is stored `refused` with the reason.

`run.sh` applies a host's pending commands at the start of every tick, before it reads `paused`, so a `resume` lifts the pause in the same tick. The exceptions are `drop`, `idea-accept`, `idea-decline` and `chat-file`, which `apply_commands` leaves pending: `drop_pass`, `idea_pass` and `chat_pass` apply them after the watch, where Linear is reachable. `idea_pass` decides only an open `agent-idea` ticket with no agent label, so a second press is refused. The word of `idea-decline` is one of not worth it, wrong direction, later and already decided. In the container the listener wakes on each new row (an update is the scheduler's own ack, so it doesn't wake); the Mac picks them up on its next tick.

- Commands are applied in `id` order, so the last one wins.
- A command older than 2 hours is refused `expired` and never replayed.
- Each command is acked `applied` or `refused` with a note, on `status=eq.pending`, before anything changes. So of two overlapping ticks only one applies it and writes its `activity` row.
- A list that can't be read applies nothing that tick, and an ack that fails changes nothing and leaves the row for the next.
- A `resume` sent while `cdwr agent deploy` holds the container paused applies too; at worst it delays the deploy by one run.

`notify` (`{level, muteUntil}`: `urgent`, `action` or `all`, and a future UTC time or null) writes `notify-level` and `notify-mute-until` in the queue home, the files `cdwr agent notify` writes. The mute file is removed for a null `muteUntil`. `limit` and `cap` override the PR limit of 5 (`run.sh`, and `wait.sh` from its own machine's file) and `AGENT_QUEUE_IMPLEMENT_CAP_USD`. `cdwr agent status` shows both and where they came from.

An applied or refused command also writes an `activity` row (`desk:<id>`, actor `human`).

### Ticket and session commands

`abandon` is applied by the function itself, through `desk_abandon`, a database function that ends the session row the host's last snapshot calls alive or waiting. That is the desk's record only, since the host reads its own session files. The function stores the command in the same transaction. An `abandon` with no open session is stored `refused`.

`snooze` (`{ticket, kind, eventAt}`: the Waiting on you row's kind and newest gate event, as the desk saw them) and `wake` (`{ticket}`) belong to a ticket, not a host, so no `queue_state` check refuses them. The function applies them itself through `desk_snooze` and `desk_wake`, which set or remove the ticket's row in `snoozes` and store the command `applied` in the same transaction. A `wake` with no snooze is `refused` (`not snoozed`). The desk keeps a row snoozed only while its kind and gate event still match, so a stale `snoozes` row is ignored and needs no cleanup.

### Copilot and Merge

`copilot` and `merge` (`{ticket, pr}`) are the **Copilot review** and **Merge** buttons on a review row in **Waiting on you**. They are the scheduler's only GitHub writes besides its own Copilot request ([Copilot requests](TICK.md#copilot-requests)).

The scheduler acts only on a PR that its `watch.json` already holds for that ticket. It reads the PR again as the `codeware-agent` app (never Håkan's login), and checks it with `desk_verdict` in `guard.jq` before the ack:

- A merge needs green checks, no conflict, every review thread resolved, no merge-queue entry, and Håkan's approval on GitHub when the PR changes a file main's `required_reviewers` rule covers. It reads main's branch rules too, and refuses when it can't.
- A Copilot request needs no Copilot review asked or done.

The desk greys the buttons out by the same rules, read from `queue_state.watch`.

A `merge` adds the PR to main's merge queue (`enqueuePullRequest` with the head it checked), so it ends like a merge on GitHub: the watch sees it merged and the hand-offs stay.

A `copilot` asks for `copilot-pull-request-reviewer[bot]` and reads the PR back. When the app is refused, or GitHub takes the request without adding Copilot (the app has no Copilot seat), it tries again with `AGENT_COPILOT_TOKEN`, a fine-grained token of Håkan's on `cdwr` with pull requests read and write, from the environment or `tools/cdwr/.env`.

A GitHub call that fails after the ack turns the row `refused` with GitHub's reason.

### Production commands

`restart`, `rollback` and `gate` are a tenant's buttons, and they change production:

| Kind       | Args                                  | Command                                                                          |
| ---------- | ------------------------------------- | -------------------------------------------------------------------------------- |
| `restart`  | `{tenant, app, sha}`                  | `cdwr fly restart <app>`                                                         |
| `rollback` | `{tenant, app, sha}`                  | `cdwr fly rollback <app>`, the desk's Revert on the tenant's cms or headless app |
| `gate`     | `{tenant, action}`, `open` or `close` | `cdwr tenant gate open\|close --env production --tenant <tenant>`                |

The scheduler runs the same command first with `--dry-run --json` and checks the live state it prints with `platform_verdict` in `watch.jq`, before the ack:

- A restart needs the app to have machines and still run the commit the desk showed (`sha`, when the desk showed one).
- A rollback needs the same, but a machine with no commit refuses a `sha` (a rollback empties `GIT_SHA`). It also needs an earlier release with another image that no machine runs yet. An app that already runs a rollback is refused, since a second would redeploy the image it rolled back from: undo one by re-running the project's newest production deploy.
- A gate needs a deployed app that is not already closed or open. A gate with no deployed app names the side that failed: Infisical listing no app for the tenant, or Fly refusing to read the app, with Fly's error.

A command whose dry run fails, or whose answer doesn't match, is refused with that reason and never runs for real. Then the row is acked, then the real command runs, so a command that fails after the ack turns the row `refused` with the command's own message.

A gate goes ahead when one of the tenant's apps is live, and an app Fly could not read is then left as it was. The command ends `partial`, and the row is `refused` with its `reason`, which names that app and Fly's error (`cdwr-cms-cdwr-io not read on Fly: Error: …`). The readable apps were opened or closed.

Only the app name and tenant slug that pass a strict pattern reach the command line, and only production. A rollback runs within the scheduler's tick and may take up to 15 minutes. The write credentials the commands run with are on [Credentials](CREDENTIALS.md#desk-write-credentials).

### The site password

A `close` always generates a new password. It is stored by the command in Infisical (`/tenants/<tenant>/apps/<app>`, `SITE_GATE_PASSWORD`) and goes no further. `run.sh` reads only the command's `ok` and error message (or a partial gate's `reason`), replaces the password wherever the result carries it, cuts a gate's message at the key, and replaces anything shaped like a generated password in an error message. So it reaches no row, log or notice. Read it in Infisical when you need it.
