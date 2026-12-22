# The tick

What the scheduler does on each run, a tick, in the order it does it, and what each step reads and writes.

The scheduler is `tools/cdwr/agent-queue/run.sh`. How a ticket moves through the labels is in the [agent queue overview](README.md).

## Where it runs

The scheduler runs in the NUC's agent container, plan-only every 10 minutes; `cdwr agent status --host <host>` says what it would take next. The Mac is attended-only: `cdwr agent install` there sets up the attended side (the script copies, the Linear app's Keychain items, `agent_linear`), `--scheduler` adds a launchd job (a plain `install` keeps an existing one current), and `cdwr agent uninstall` removes it (`--worktree-remove` takes the planner checkout too) and keeps the session side.

Without the job, bare `status` shows the attended rows and `pause`, `resume` and `run` name the host that has the scheduler; `status`, `notify`, `pause`, `resume` and `run` take `--host <host>` to act on the container's queue over ssh (`run` there wakes its loop). Any other `cdwr` command in the container, such as a hand-off, is `cdwr agent exec --host <host> -- <args>` (a hand-off for the NUC is written as the one line `pnpm cdwr agent exec --host agent-host -- <command> --yes`, never a shell inside the container; a command that runs `gh` gets the app's token), which runs it through `secrets.sh` with the vault's keys; a plain `docker exec` has none.

Launchd runs an installed copy of `tools/cdwr/agent-queue/run.sh` (and its `watch.jq`, `guard.jq`, `waits.sh`, `deploy-watch.sh`, `triage.sh`, `apply.sh`, `daily.sh`, `platform.sh`, `implement.sh`, `chat.sh`, `chat.jq`, `linear-tools.txt` and `github-app.sh`), so a merged change to its guardrails waits for the next `install`, which `cdwr agent attend` runs when the scripts drift.

### Waking on events

In the NUC's container the loop wakes on Linear and GitHub events and new desk commands (`cdwr agent listen` on Supabase Realtime, publishable key `AGENT_SUPABASE_ANON_KEY`), with a run every hour as the fallback; without the listener it polls every 10 minutes.

In the container the loop wakes on events rather than on the clock. `cdwr agent listen`, started and restarted by the entrypoint (back-off from 5 s to 5 min), subscribes to `issue_events` and `github_events` over Supabase Realtime with the publishable key `AGENT_SUPABASE_ANON_KEY` (with `AGENT_SUPABASE_URL`, both in `/agent-queue`) and sends the loop `SIGUSR1`: 15 s after the first event, at most once a minute, and once on every (re)subscribe. It only wakes the loop; `run.sh` still decides, so pause, the lock, the live-session check and the spend caps apply as before. A wake during a run starts the next run right after it, never beside it. `cdwr agent run` in the container (`--host` from the Mac) sends the same wake, to the pid the entrypoint keeps in `loop.pid` in the queue home.

The loop sleeps in steps of `RUN_INTERVAL_SECONDS` (600): while `listener.json` in the queue home says live with a beat under 2 minutes it keeps sleeping, up to `RUN_FALLBACK_SECONDS` (3600), and checks in with the Sentry monitor at each step so its 10-minute schedule holds; a step that finds the listener down runs at once, so without it, or without the two env vars, it polls every 10 minutes as before. A woken run reads Linear's history for the activity rows at most every 10 minutes; a read it skips is owed, and the next step runs for it.

The agent's own Linear writes wake the loop too, and so does every check or status change on a PR (`github_events` is upserted per PR): during a CI run that is a run a minute, cheap since it starts no session, and it ends idle when nothing changed. The listener runs from the checkout, not the image, so a merged change to it takes effect when it restarts (a `cdwr agent deploy`), not at the next run. `status` and the desk show `live (events), fallback every 60 min` or that it is polling, and why.

### An attended session's wait

An attended session's `wait.sh` starts the same listener from its checkout, with a state file of its own, and re-picks every 10 minutes as its fallback, or every minute without the listener (no `AGENT_SUPABASE_URL` and `AGENT_SUPABASE_ANON_KEY` in `tools/cdwr/.env`).

`wait.sh` (the watcher the work-queue skill starts between tickets) starts `cdwr agent listen --notify-pid <its pid> --state-file <temp file>` from its own checkout, so the Mac's `tools/cdwr/.env` needs the same two variables, and re-picks on `SIGUSR1`. While that listener is live it re-picks every 10 minutes (`--fallback`) as well; without it, or once it exited, every minute (`--interval`) as before. The state file is a temp file of the wait's own, never the queue home's `listener.json`, which is the scheduler's. The listener is not restarted mid-wait; each `wait.sh` starts a fresh one and kills it on exit.

It never wakes its session for a resolved park that another session holds, by a claim under 2 hours old or a claim naming a live session file (`held_elsewhere` in `watch.jq`); `--runnable` still lists such a ticket, so an implement launch can take it over.

## A tick, step by step

| Step | What happens                                                                                                                                                                                                                                 | Function                                                                                  | Paused tick |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------- |
| 1    | Spooled notices go to the `notices` table ([Notices](NOTICES.md)).                                                                                                                                                                           | `notices_drain`                                                                           | yes         |
| 2    | This host's pending desk commands are applied, all but `drop`.                                                                                                                                                                               | `apply_commands`                                                                          | yes         |
| 3    | A deploy, restart or rollback in motion starts the 30-second machine loop ([Sites in motion](#sites-in-motion)).                                                                                                                             | `motion_watch`                                                                            | yes         |
| 4    | A paused tick takes no lock. Otherwise the tick takes the run lock, or ends `busy`, and moves the checkout to main.                                                                                                                          | `take_run_lock`, `to_main platform`                                                       | no          |
| 5    | The platform's state is collected, detached ([The platform step](#the-platform-step)).                                                                                                                                                       | `record_platform`                                                                         | yes         |
| 6    | The nightly backup starts, detached ([Nightly backup](#nightly-backup)).                                                                                                                                                                     | `record_backup`                                                                           | yes         |
| 7    | The daily sweep starts, detached ([Daily sweep](#daily-sweep)).                                                                                                                                                                              | `record_sweep`                                                                            | yes         |
| 8    | A paused tick publishes its queue state, checks in `ok` and ends. Without Linear credentials or a network the tick ends here.                                                                                                                | `linear_auth`, `offline`                                                                  | ends        |
| 9    | The PRs of agent tickets are watched, Copilot is requested, merges are enqueued and read, and drops are applied ([The PR watch](#the-pr-watch)).                                                                                             | `watch_prs`, `drop_pass`                                                                  | no          |
| 10   | The apply lists of merged PRs are applied ([Apply list](GUARD.md#apply-list)).                                                                                                                                                               | `apply_lists`                                                                             | no          |
| 11   | Renovate's open PRs are read ([Renovate PRs](#renovate-prs)).                                                                                                                                                                                | `watch_renovate`                                                                          | no          |
| 12   | Finished parents close, labels on closed tickets clear, split parts are labelled, the desk's Yes and No on ideas applied, the desk chat's drafts filed and approved plans promoted ([Parents, labels and plans](#parents-labels-and-plans)). | `close_parents`, `clear_labels`, `label_parts`, `idea_pass`, `chat_pass`, `promote_plans` | no          |
| 13   | The queue view, the audit and the implement launch decision are computed ([Sessions and launches](#sessions-and-launches), [The audit](#the-audit)).                                                                                         | `attended`                                                                                | no          |
| 14   | With nothing to plan, one idle claude run: a requested review, Sentry triage, the suggestion, the review, the devlog or the refinement sweep ([Idle runs](#idle-runs)).                                                                      | `review_run`, `triage_run`, `suggest_run`, `devlog_run`, `refine_run`                     | no          |
| 15   | Otherwise a plan-only run plans the first ready ticket that no live session names and no claim line holds, after claiming it.                                                                                                                | `plan_pick`, `plan_claim`                                                                 | no          |
| 16   | On exit: usage, activity, area history, own actions, area events, guard proposals, the queue state, the run row and the Sentry check-in.                                                                                                     | `on_exit`                                                                                 | no          |

Between runs, the container's loop calls `run.sh --platform`: steps 1, 3 and 5 only, with no desk commands or pause check. It takes the queue lock only for its move to main, without waiting.

`run.sh --check`, what `cdwr agent status` runs, writes nothing in the queue home: no `scheduler.log` line, no lock (it only reads whether a run holds one), and its scratch files go to a temp dir. So it runs as any user in the queue group, the container's session user included, who can read the queue home but not write it. When it can't write `scheduler.log`, it prints `log: scheduler.log not writable by <user>`. A normal run whose append fails says so once on stderr and goes on (COD-1228).

## The PR watch

Before planning, the same job watches the PRs of `agent:working`, `agent:needs-input` and `agent:review` tickets and sends a notice when a review PR leaves the merge queue, fails or conflicts with main, or any of them merges with hand-offs left. A ticket merged outside review is relabelled `agent:review` with a **Next:** line naming its hand-offs.

Before it plans, the scheduler watches the PRs of every ticket an agent label still claims (`agent:working`, `agent:needs-input`, `agent:review`; open, or done within 14 days) without starting Claude. It sends one notice per change: a PR that left the merge queue, has failing checks or conflicts with main (`action`, `agent:review` only, since a working ticket has a session on it), a merge with hand-offs still unticked (`action`), and a plain merge or a close (`info`, which follows the level).

The hand-offs come from the agent's `**Agent: PR ready**` comment, or from the Status table's `Hand-off` rows when none was posted. A hand-off you won't do is dropped, not ticked: use Drop on the open item on the desk, or reply to the PR-ready comment with `drop: <number or text>` on the first line and the reason after it (the scheduler strikes it through, `- [ ] ~~item~~ dropped: <reason>`; see [Drop an item](DROP.md)), or set its Status row to `Dropped`. A dropped item no longer waits, in the merge notice, on the Desk or in "Queue waiting on you".

Outside review only the PR attached in Linear counts. A ticket whose PR merged outside review, as when you merge from a gate, gets the watch's one Linear write: `agent:review` replaces its agent label and its **Next:** line says when it merged and what is handed off. `~/.cdwr/agent-queue/watch.json` remembers what was last sent and whether the relabel went through, so a failed write is tried again on the next run.

On a Mac without the scheduler nothing refreshes the local `watch.json`, so `run.sh --check` (and so `status`) and the attended session's `wait.sh` read the freshest other host's `watch` from `queue_state` instead: one GET per check or pick, with the service key from `tools/cdwr/.env`, found as the status line finds it (`AGENT_QUEUE_ENV_FILE`, the checkout's, else the main checkout's). `status` shows a `watch` row with the host and the age of that row, and a warn when it is older than 2 h or when the remote row is unreadable and the local file is used instead.

The watch also merges an agent PR itself and follows its deploy: see [Merging on its own](GUARD.md#merging-on-its-own).

### Copilot requests

The scheduler also requests Copilot itself. The ruleset's automatic Copilot review runs only for a PR author with a Copilot seat, so it skips every PR the app opens. When the watch reads a ticket parked on `Waiting: copilot` for an open PR that has no Copilot request or review, it asks once for that PR (`copilot_request` in `run.sh`, the same request as the desk's button, so in practice as `AGENT_COPILOT_TOKEN`) and stores the outcome as `copilotAsked` on the PR's watch entry. The 20-minute Copilot wait then counts from that request.

A failed request is not retried: it sends an `action` notice, and the desk shows the wait in Waiting on you with the Copilot button, as it does for a wait no request reached within 5 minutes (the scheduler down, or the PR not yet attached in Linear).

### What the watch may write

`gh` runs as you here, so the script only lists and queries; a spec fails on anything else, and on a Linear mutation beyond its three named ones (`RELABEL`, `CLOSE_PARENT`, `CLOSE_COMMENT`), each used in one function. The watch's decisions live in `agent-queue/watch.jq`, installed beside `run.sh`, rather than in a `*.logic.ts`: what runs unattended stays behind `install`, and jq is already a dependency of the script. Its spec runs it through `jq`.

## Parents, labels and plans

### Closing a finished parent

After the watch, a parent whose agent split finished (every sub-issue Done, Canceled or Duplicate, at least one Done and one agent work) is set Done with an `**Agent: closed**` comment.

The scheduler closes a parent whose agent split finished, its other Linear write, so no session has to come by for it. A parent closes when it is open in this team and repo, carries no agent label of its own (a split clears it), and its sub-issues (read from those closed in the last 14 days) are all Done, Canceled or Duplicate, at least one Done and at least one carrying an agent label. It is set to the team's Done state and gets an `**Agent: closed**` comment naming the sub-issues, with an `info` notice.

A split whose sub-issues were all canceled or duplicates stays for you. A failed close is a warn and is tried again on the next run; the comment follows only a close Linear took. `~/.cdwr/agent-queue/closed-parents` lists every parent closed this way, so one you reopen stays open. Linear's own parent auto-close stays off, since it would also close epics no agent split started.

### Clearing labels on closed tickets

Right after, the scheduler clears the agent labels a closed ticket keeps for no reason, the audit's `label-on-closed` gap: `agent:ready`, `agent:planned`, `agent:working` or `agent:needs-input` on a closed ticket, and `agent:review` on a Done one whose PR-ready comment has no hand-offs left and whose deploy doesn't hold. Each clear gets an `**Agent: label cleared**` comment and no notice; that comment keeps a cleared blocker agent work for the split part it blocks. `agent:review` stays on a Canceled or Duplicate ticket, or on a ticket merged within 7 days that this host's watch doesn't hold: those stay on the desk's Cleanup row for you.

The `label-on-closed` gap is the one the scheduler fixes itself. Each run, after the parent close and before the audit, `clear_labels` in `run.sh` reads the closed COD tickets updated within 14 days that still carry an agent label (`CLOSED_LABELLED`, up to 4 pages of 50, a warn past that) and removes the labels `labels_to_clear` in `watch.jq` names, as the app, with an `**Agent: label cleared**` comment naming them. Both the gap and the clear read `closed_label`. A cleared blocker still releases the part it blocks: its `**Agent: label cleared**` comment keeps it agent work for `split_ready`, and lets the parent close once every part is closed.

The clear keeps three cases for you, which stay gaps: `agent:review` while a ticket's comment page is cut short, `agent:review` on a Canceled or Duplicate ticket (the watch drops those, so nothing tells whether its PR is open), and `agent:review` on a ticket Done within 7 days that this host's `watch.json` doesn't hold (another host's watch may hold its deploy). When the run's PR watch failed, `watch.json` may be stale, so every `agent:review` stays for that run. A Done ticket with open hand-offs, no PR-ready comment or a deploy hold is no gap, so the clear leaves it too.

Only the agent labels go; every other label stays. A failed unlabel is a warn and the next run tries again; a comment Linear refused waits in `label-cleared-comments` and is posted on the next run. A clear sends no notice, and a run's clears share one `cleared` row in `runs.jsonl`.

### Labelling a split's next part

Right after, a split's next part (`label_parts` in `run.sh`) whose report asks nothing first is labelled `agent:ready`:

- A part with blockers, once they are all Done, Canceled or Duplicate and at least one was ever agent work (`agent_work` in `watch.jq`: an agent label now, a sub-issue of its own, as a split parent has, or a comment starting `**Agent`, as a cleared label leaves), with an `**Agent: labelled ready** every blocker is closed: …` comment.
- The first part, with no blockers, once the parent's plan is approved and the queue itself created the part, with `**Agent: labelled ready** COD-n's split is approved and nothing blocks this part.` and created by the queue within an hour before to a day after that approval (`parent_approved` in `watch.jq`: the agent's newest plan comment on the parent is `plan approved` with no reply by a person after it, or Håkan set `agent:planned` after the newest plan comment; an incomplete page of the parent's comments or history reads as unapproved).

Either way a `labelled` record and an info notice follow. A part that already carries that comment, or is listed in `labelled-parts` in the queue home, is never labelled again, so a part Håkan unlabels stays unlabelled whichever host labelled it. `ready_by_app` lets the queue's own label through only on a sub-issue carrying that comment whose report asks nothing first, with or without blockers.

### Promoting an approved plan

Then `idea_pass` applies the desk's `idea-accept` and `idea-decline` commands ([Desk commands](DESK.md)): a Yes labels the idea `agent:ready` after the queue's `**Agent: accepted on the desk**`, a No cancels it after `**Agent: declined on the desk**` with the word. Then `chat_pass` first closes the desk chat threads idle for 7 days, and applies the desk's `chat-file` commands: it creates the ticket from the chat's draft, posts `**Agent: filed ready from the desk chat**` and adds `agent:ready` after it when the draft says ready, else `**Agent: filed from the desk chat**` with no label ([Chat](DESK.md#chat)). The chat's turns are not part of the tick: `chat.sh` runs them as the listener starts it ([Desk chat](TELEMETRY.md#desk-chat)). Then `promote_plans` swaps Håkan's `agent:ready` on a planned ticket for `agent:planned`, after its approval comment. Those are the job's five Linear writes, besides the apply list's ticks, the three of a drop (a comment edit, a thread answer and a label removal, [Drop an item](DROP.md)) and the three of a chat filing (the ticket, its comment and the label).

## Renovate PRs

Each tick also reads Renovate's open PRs into `renovate.json`: an untended one whose checks fail, or that conflicts with main on a branch carrying a commit not by Renovate, is queue work (`PR 754`, held by the limit), until a `renovate` ticket carries it as an attachment. A session files that ticket; a mechanical fix goes on the agent's own branch, never Renovate's, which automerges an edited non-major PR once green.

The Renovate watch runs right after the apply lists, before the parent close, and writes nothing to Linear. It reads Renovate's open PRs (`gh pr list --author app/renovate`) and the `renovate`-labelled tickets with their attachments, and `watch.jq` `renovate_step` gives each PR a state:

| State         | When                                                                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------------- |
| `tended`      | a ticket carries the PR as an attachment (it is never offered again)                                       |
| `failing`     | a check failed                                                                                             |
| `conflicting` | it conflicts with main and carries a commit not by Renovate (Renovate rebases its own unmodified branches) |
| `fine`        | otherwise                                                                                                  |

`~/.cdwr/agent-queue/renovate.json` keeps one entry per open PR, and a PR that turns failing or conflicting sends one `info` notice. An untended broken PR is queue work, `PR 754` in the queue view after merged comments and before ready tickets, held by the limit like a new ticket. A failing one launches an implementing session, which diagnoses it and files a `renovate` ticket; a conflict waits for an attended one. `status` shows a `renovate` row and the desk a "Renovate PRs" group. A mechanical fix goes on a `cod-<n>-…` branch cut from Renovate's, with its own PR, never on Renovate's branch: Renovate automerges an edited non-major PR once it is green.

## Sessions and launches

### Planning beside a live session

A live attended `/work-queue` session, a mirrored one from the Mac included, holds back only the ticket it names; the scheduler plans the next ready ticket beside it. `plan_pick` in `watch.jq` takes the first ready ticket in queue order that no live non-implement session names and that carries no claim line, however old: the scheduler never writes a second claim beside one, since `claim` reads only the first. When every ready ticket is held, the tick is idle (triage, suggest, review and the rest may run) and notes `plan hold: COD-1 by bc765212, …`; the last `--check` line, which `status` reads, says `idle: nothing to plan, every ready ticket is held (COD-1 by bc765212, …)`. With a ticket to plan it says `would plan COD-n`. A tick whose attended read failed (`unread`) plans nothing and notes why.

Before the launch, `run.sh` claims the ticket through Linear with the line `**Claim:** plan-<host>.<epoch> · plan-only on <host> · <time>` (the middle part in a code span) and reads it back. It launches only when the first claim line is its own and the ticket has no `agent:working`; otherwise it notes `skip: COD-n claimed by <id> before planning`. The run gets `ticket=COD-n claim=<id>`, and its plan replaces the claim line in one `patch`. A session that starts meanwhile passes the ticket over: `queue_view` leaves a ready ticket another holder claimed out of its own pick (`held_elsewhere`). After the run, and on every path that doesn't launch, `run.sh` removes its own claim line if it is still there, with the blank line before it and nothing else; a tick first removes the planning claims a killed run of this host left behind.

The claim write replaces the whole description, as Linear's API has no patch: a session claim that lands in the second between the read and the write is lost. Its `agent:working` stays, so the scheduler backs off, and the session's own read-back leaves too; the ticket is then taken over once its claim line has been missing for 30 minutes.

A run that finds the ticket claimed when it reads it again ends with `not planned: COD-n · <why>`, and one whose ticket a session took while it planned (`agent:working` after the run) is noted `skip: COD-n taken by a session while planning`; neither is `fail: planned nothing`. A session without the `codeware-agent` identity never registers (`session.sh register` refuses it, and the hook registers only on the line it prints when it prints one), so it holds nothing back.

### Sessions in the queue view

The queue view lists every live session as `sessions`, newest first: `[{id, host, kind, ticket, startedAt, lastSeen, state}]`. `session` is unchanged and still feeds the Attended line and the hold-back.

While a live implement session runs, each `next` item carries `waitsFor`: `{kind: "session", host, ticket}` names that session, which runs first, since one implement session runs at a time and the scheduler launches nothing while it holds `implement.lock`; it is `null` for a live session's own ticket. With no implement session running, the field is left out. An attended session never appears there.

`next` also ends with the pick-up order: every `agent:ready` ticket (not set by the app, no Status table) and every `agent:planned` ticket that an open blocker holds, in queue order, each with `waitsFor: {kind: "blocker", tickets}` naming its open blockers (COD-1031). Such an item is listed whatever the limit says and whatever session runs, since it cannot start: the pick, the runnable list and the desk's stuck check skip it, and it never joins `held.tickets`. `blocked` keeps only the answered questions on hold: a plan not yet started whose blockers are open.

A local implement session counts as alive while `implement.lock` is held (`lockHeld`), whatever its pid or heartbeat age, because its recorded pid did not answer the queue user's `ps` (COD-1004). An implement session's file names its ticket from the launch key (`AGENT_QUEUE_SESSION_TICKET`, which sudoers keeps). The `sessions` table gains `ticket` and `started_at` (migration `20261207220000_sessions_ticket.sql`); the hook sends both, so the migration is applied before the scripts that send them are installed.

### A claim whose holder ended

A claim whose holder is known dead holds nothing (`holder_dead`, COD-1053): a session file this host reads says `ended`, and no live file carries the id. `run.sh` writes that `ended` (detail `process gone`) on a local implement file whose run no longer holds `implement.lock`, since a SIGKILL fires no SessionEnd, and never under `--check`; `relay_sessions` then sends it to the desk. An attended session counts only by its own SessionEnd (`/clear`, exit): its recorded pid goes stale on a resume.

Such a ticket reads `take over … (claim holder ended)` at once, a parked one `parked wait resolved` once its wait resolves. When the dead holder ran on the scheduler's own host (`here`), its `launch` takes the item even while a session elsewhere polls, since that session can't see the death, but not while one polls on the same host (`pollingHere`), which sees the file and takes it itself; a holder this host can't see keeps the 2-hour rule.

### A Mac session seen from the NUC

An attended Mac session stays visible to the NUC because its session hook copies each session file into the NUC's container (`cdwr agent mirror set --host agent-host`, once). So the NUC launches nothing a live Mac session holds: while that session is polling, any other ticket may launch there; while it is working, only a comment on a merged ticket does. The claim line decides who has a ticket, and a session that loses the race leaves it alone. The hook runs from the checkout the session started in, which must be on a main that includes the mirror support: `cdwr agent attend` does that.

The attended query reads the merged tickets that no longer carry an agent label (for a later comment) in pages of 100, up to `AGENT_QUEUE_MERGED_PAGES` extra pages (3 by default); a read that still leaves some out notes a warn, and the `runs.jsonl` row names the alias, as `attended: page limit reached (merged)`.

## Implement runs

When that work waits and no session is alive, the job starts one itself: `implement.sh` runs `claude -p "/work-queue implement-only once key=\"<key>\""` detached, with deny-by-default permissions, a per-run budget (`AGENT_QUEUE_IMPLEMENT_BUDGET_USD`, $15) and a daily cap (`AGENT_QUEUE_IMPLEMENT_CAP_USD`, $40) kept in `implement-spend.jsonl`. It resumes approved, answered or reviewed work only (a `plan approved` pick, an answered gate, a review, and `merge checks` below), and never starts a new ticket.

### Linear and GitHub

It reaches Linear on both hosts through Linear's own MCP server, signed with a token of the queue's own Linear app, so its writes are the app user's and not Håkan's (`AGENT_QUEUE_LINEAR_MCP`, the credentials and the token cache are in `tools/cdwr/README.md`); a run without Linear tools doesn't start. In the container the runs reach it through a local proxy (`apps/agent-host/linear-mcp-proxy.mjs`) that signs the requests and answers a call to a tool outside `linear-tools.txt` itself, the one Linear tool list; the session gets no token.

Every claude run, planning, suggestion, review, devlog, refinement and implement, runs as a second user there, `session`, launched through sudo by `claude_launch` in `lib.sh`: it reads the queue's checkout and the queue home and writes only the sessions dir, the notice spool, `devlog-drafts/`, `review-out/` and `refine-out/`, its memory is the session's own, its ticket worktrees hang off a clone of its own (`/work/codeware-session`, `AGENT_QUEUE_WORKTREE_REPO`), and the tmpfs keys, the checkout's `.env` and `/proc` of the queue's processes are out of its reach; the devlog reaches the cms through `devlog.sh`, which crosses back to `agent`; the two users and their sudo crossings are described in `apps/agent-host/README.md`.

The proxy also answers `POST /attended` with the attended query's JSON, run as `agent` through `lib.sh attended`, so a session without Linear credentials can still compute its pick: `wait.sh` falls back to that route when `linear_auth` fails and the proxy port is set, and only the attended query goes that way. In the same spirit a session's notices go into the spool that `AGENT_QUEUE_NOTIFY_SPOOL` names (see [Notices](NOTICES.md)). A queue file, `linear-tools.txt` is installed beside the scripts.

The queue tells its own comments from Håkan's by that author (`is_agent` in `guard.jq`), and never starts a ticket whose `agent:ready` the app added (`refused` in the queue view). On GitHub it acts as the `codeware-agent` app (`github-app.sh`, credentials in `tools/cdwr/.env`), never as Håkan, so main's rulesets apply to it; without the app it does not start.

### The launch key

The session takes the key's work first (`wait.sh --runnable` lists what it may take, for the run itself: its session file names the launch ticket from the start, so it passes no session and the run never hides its own key); when it can't, it ends with `not tried: <key> · <reason>` and the launch is recorded `untried` and given back once per key. The scheduler doesn't launch for a key whose open ticket another session claimed under 2 hours ago, a holder not known dead: the item stays runnable with `heldBy`, and the launch skips with `<key> held by session <id>`.

Before its PR the session runs the code review over a diff file: `review-diff.sh <worktree>` writes the branch against `origin/main` plus the uncommitted changes into the worktree's git dir and prints the path, since the run may neither pipe git into a file nor diff against `origin/main` itself. A session whose review could not run at all ends with `review failed: <key> · <reason>` and opens no PR; the launch is recorded `failed` with that reason, one notice goes out, and the ticket keeps `agent:working` with its **Next:** line naming why, so the desk shows the gap. A session cut short by a deploy or container stop is recorded `interrupted` and not counted either. A session still running after its ticket's PR merged or closed is stopped by the tick (`implement_drift` in `run.sh`, after the PR watch). The tick caches the PR number from the watch in `implement.lock/pr` and reads the PR from GitHub itself each tick. Once its `mergedAt` or `closedAt` is older than `AGENT_QUEUE_DRIFT_GRACE` minutes (15) and came after the session started, the tick writes `implement.lock/stop` with the reason and sends `implement.sh` a TERM. A reopened PR is left alone. GitHub is read only when the watch has no entry for the ticket or says merged or closed, and only a PR on the ticket's own branch (`cod-<n>-`) counts. A closed PR with an open replacement on that prefix is left alone. A stop that has not taken gets TERM again each tick after 5 minutes, and one warn after 15; never KILL. The session ends as on a deploy, the ledger settles, and the run is recorded `stopped` with that reason, counted as ended, with one action notice. A session started for an already merged ticket (merge checks, a comment reply) never matches.

Each runnable item carries its ticket's `updatedAt` as `stamp`, and `launch.json` keeps the stamp of the last launch. Every ending but an interrupt, the session limit or a crash marks that launch `ended` (`implement.sh`), and a key whose ended launch left its ticket unchanged is skipped as `waits for a change to COD-n` until the ticket changes: a comment, a label, an edit. The launch takes the next runnable item meanwhile, and `launch.json` carries the waiting key along under `waits`, so it keeps waiting. The audit's `launch-guard` gap shows it from that first launch. After two launches that change nothing it stops for good and sends the "Start /work-queue" notice instead. `cdwr agent pause` stops launching too.

### Only in the container

Implement sessions start in the container only. Elsewhere (a Mac with the launchd job) `run.sh` turns a launch into a notice with the reason `implement runs only in the container`, so the Mac plans and notifies and never counts a miss; `implement.sh` refuses to start outside the container as a backstop, before its lock, with a `failed` row and no notice.

In the container, `secrets.sh` writes the key secrets (`AGENT_GITHUB_APP_KEY` to `app.pem`, `AGENT_QUEUE_LINEAR_KEY` to `linear.key`, the Linear app's client id and secret to `linear-app.env`) to the `/run/agent` tmpfs, mode 600, and never exports them, so no process's `/proc/<pid>/environ` holds them; in plain `.env` mode Docker still puts them in tini's `/proc/1/environ`. The session's deny rules cover `/run/agent`, `/proc` (Read, which Grep and Glob follow, and any Bash command naming it) and every `tools/cdwr/.env` (it holds the Supabase service key), and an implement session's ticket worktrees get no copy of that file (`envCopiesFor` in `agent.logic.ts`). `CLAUDE_CODE_OAUTH_TOKEN` and `AGENT_SUPABASE_SERVICE_KEY` stay in the loop's environment, and tini's environ keeps the Infisical identity, until the session runs as a uid of its own (COD-653).

In the container, every claude runs as `session`, whose config lives in two places: `/home/session/.claude` on the `session-claude-home` volume, and `/home/session/.claude.json` beside it in the container's own layer, which a redeploy starts empty. So the launcher trusts the checkout at every run (`session-launch.sh`, a jq merge of `projects["$AGENT_QUEUE_REPO"].hasTrustDialogAccepted`), and every run applies the project's `.claude/settings.json`, its `force-push.sh` allow rule included. The suggest, devlog, review and triage runs only read and write their own files, so their `--disallowedTools` deny `Bash(*force-push.sh*)`; a deny wins over the project's allow.

## Merge checks

Checks are never hand-offs. Before the merge, the session runs what it can on the preview and lists it in the PR-ready comment under `Checked on the preview:`. After the merge, checks go under `After the merge, the agent checks:` as `- [ ] <check>` items, apart from the hand-off checklist.

Once the PR merged 15 or more minutes ago and every hand-off is ticked or dropped (a deploy comes first), `watch.jq` (`merge_checks`, `merge_checks_due`) makes a `merge checks` pick. An implement-only run takes it, ticks each passing check, strikes a failing one (`- [ ] ~~check~~ failed: <what>`) and one it cannot make (`- [ ] ~~check~~ could not run: <why>`), and posts `**Agent: checks**` with what it saw. It never ends with a check left open: its `**Agent: checks**` comment ends the pick, so an open check would never be made again. A failure also gets an `**Agent: suggestion**` for a follow-up ticket.

Only a check that needs Håkan's logged-in browser stays a hand-off, and says why. An after-merge check names only what a run of the merge commit can see: never a target that runs only when affected, such as `desk-e2e` on a merge commit that doesn't touch the desk.

For these the session may run `pnpm cdwr agent status` and `logs` (not with `--host`) and fetch `cdwr.io`, `*.cdwr.io`, `codeware.se` and `*.codeware.se` only. `*.fly.dev` is not listed: a wildcard there would let a session send data to any Fly app.

## The session limit

A claude run that ends on the plan's session limit (`You've hit your session limit · resets 7:10am (UTC)`) is recorded `limited`, with the limit text in its detail. It is not a failure. The run writes `limited-until.json` in the queue home, `{"until": <epoch seconds>, "text": "<limit text>", "at": "<ISO>"}`, and while `until` is in the future no claude run starts: planning, implementing, suggest, review and devlog all wait.

The reset is the next occurrence of `resets H[:MM]am|pm (<zone>)` in the text; a text without a parseable reset holds for 60 minutes, and no hold lasts longer than a day. Suggest, review and devlog give their day stamp back when they end limited, so they run again after the reset. A limited implement launch is given back every time, so it never counts toward the two-launch stop above.

The implement launch decision reads `notify` with the reason `session limit, resets 07:10 UTC`, `--check` prints `limit: claude runs held until 07:10 UTC` before its other lines, and `cdwr agent status` shows `held by the session limit until 07:10 UTC` on its implement line while the file is in force. The desk shows it amber, a third state between ok and problem: the Agent health page reads `session limit` and the run row takes the warning style, until a later run goes well.

## Idle runs

A tick with nothing to plan starts at most one claude session: a review the desk requested, then Sentry triage, then the suggestion, the review, the devlog or the refinement sweep.

### The suggestion

Once a day, in the first idle run after 06:00, the job runs `/suggest-improvement`, which tops the undecided ideas up to five with evidence-led improvements, each a `Source: agent-idea` ticket, or records "nothing today"; the `queue_state` row's `Suggested:` line and `cdwr agent status` show it. Accept an idea with `agent:ready`, discard it by cancelling with one word in a comment.

The gate counts the `agent-idea` tickets still open without an `agent:` label. Five or more skip the day (`skipped, <n> ideas open`); fewer start the run (`due (open <n>)`), which is told the count. The run also writes a reel folder in the logs, `<date>_<time>-reel`, with a `reel.json` and the mockup files; in the container it is `reels/<date>_<time>` in the queue home, a setgid queue-group folder the session user can write. The scheduler prebuilds Storybook before the session starts (`nx run storybook:build-storybook`, cached, killed after 15 minutes); a failed build only notes a warning, and story cards then render no before. The session renders the before and after images itself as its last step, with the one Bash rule it gets for that, `cdwr agent shots --reel <folder> --render`, which never reads the Supabase service key. After the session `run.sh` asks Linear which `agent-idea` tickets the app created since the run started, and those are the ideas it records, not what the session says it made (a capped run has no result text). It then runs `cdwr agent shots --reel <folder> --store --tickets <those ids>`, which holds the key but runs no mockup: it uploads only the regular PNG files it finds and stores the cards of those tickets for the desk ([Telemetry](TELEMETRY.md)). It stores only with telemetry on and only when Linear answered; if Linear did not, the `SUGGESTED COD-n <title>` lines in the result are recorded instead and nothing is stored. The ideas stand if the store fails; the run records a warning, except for a reel stored with some images missing, which is only noted. One `action` notice names the count.

The daily suggest session is set by `AGENT_QUEUE_SUGGEST_BUDGET_USD` (10), `AGENT_QUEUE_SUGGEST_HOUR` (6) and `AGENT_QUEUE_SUGGEST_DAYS` (1; 0 switches it off), read by `cdwr agent install --scheduler` into the job: `AGENT_QUEUE_SUGGEST_DAYS=7 cdwr agent install --scheduler` makes it weekly, `0` turns it off.

### The backlog review

Once a day, on an idle run the suggestion leaves (after `AGENT_QUEUE_SUGGEST_HOUR` too), it runs `/review-backlog`.

The run writes the queue view (the tree and the audit candidates) to `review-view.json` and the last 90 days of `review_dismissals` to `review-dismissed.json` in the queue home, each with the ticket, kind, key and fix of the stored finding it names (dismissals hold for 90 days, and the desk reads the same window), and the flow numbers of the last 28 days to `review-flow.json` (`flow_read`, `flow_numbers` in `watch.jq`: stays and hours per phase group, waits per reason, what is open now, from the `flow_segments` and `flow_waits` views; the prompt says `flow=none` when the read failed), and, once a weekly sweep of the last 14 days is stored, the top 50 of its `ticket_index` to `review-index.json` (the prompt says `index=<file>`, or `index=none` with no recent sweep, an empty index or a failed read; `review-check --index` then drops the stale list and the `obsolete` findings and keeps only suggestions from that list), and the session writes its brief, actions and findings to `review-out/review-out.json`, a dir of its own that the container makes writable for the session user; the run reads it only as a plain file, never through a symlink.

It may write only that file and `feedback_review_taste.md` in the memory directory, and it ends with `REVIEWED <n> actions` or `failed: <line>`. Then `cdwr agent review-check` validates the file and prints the row, which goes into the `reviews` table; a file it refuses, or one holding secret-like text (the table is public), stores nothing and records a warn, as does a row that could not be stored (`failed: not stored`). The session's `--disallowedTools` keep it from reading `.env*`, the cdwr files and the Linear credentials. The file's findings carry no id: the check derives each one from its kind, ticket and key, so a dismissal holds across runs.

`review-ran-on` and `review-ran-at` (epoch seconds) stamp the start. The budget is `AGENT_QUEUE_REVIEW_BUDGET_USD` ($5) and `AGENT_QUEUE_REVIEW_DAYS` (1) sets the interval, 0 switching the schedule off. The desk's `review` command writes `review-requested`, which makes the next idle run a review whatever the hour or the interval (also with the interval at 0) and is removed when that run starts, before the suggestion is considered; it is refused for an hour after a review (`a review ran at HH:MM`), at once by the `desk-command` Edge Function from the newest `reviews` row, with the scheduler's own check as a backstop. The desk's `dismiss` command is handled by the `desk_dismiss` rpc into `review_dismissals` and never reaches the scheduler. The `queue_state` row's `review` column holds the last outcome, `--check` prints the gate (`review: due`, `ran today`, `requested`, `not before`, `off`) and the devlog takes an idle run only when the review does not.

### What the queue did on its own

Each review also lists what the queue did on its own since the review before (COD-855), the audit that stands in for Håkan's approval. The scheduler writes one event per thing at the moment it happens, to `own.jsonl` in the queue home:

| Event         | Written when                                                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `merge`       | a PR the watch enqueued, first seen `merged`; `left-queue` with the reason; `held` with the verdict; `refused` when it could not join the queue |
| `deploy`      | the settled production deploy of such a merge                                                                                                   |
| `apply`       | each apply-list item `applied` or `refused`, its spec as the target; an invalid list is one `refused` row                                       |
| `self-deploy` | `deploy.json` settling on `ok`, `rolled-back` or `stuck` for a tag, compared each tick against the `deploy-recorded` stamp                      |

Each event has a deterministic `event_id`. Every tick trims the file to its last 7 days and upserts it into `own_actions` with ignore-duplicates (`own_send`), so a failed send, or the time before the table's migration is applied, loses nothing. The review run then reads the rows received after the newest review that listed them (`received_at`, the database's clock, so a row sent late is listed once) and `review-check --own` puts them in the row's `own` as `{ since, until, items }`. That is code, not the session: the model can leave nothing out. A secret-like title, target or reason is withheld from its item, and a failed read stores `own` null, which never reads as "nothing".

`cdwr agent status` shows the newest review's `own list` row from the `review-own:` line of `--check`: the review's date and how many items it lists since when, `none since`, `not read` for an own of null, `no review stored` before the first review and `telemetry off` without telemetry; `not read` and `not read from telemetry`, a read that failed, are the warnings. The line carries only the list's since and count. The desk shows the list above the brief, marking an item that went wrong or waits on Håkan, or the line `Nothing on its own since <date>.` After the row is stored the run sends one daily notice with the counts, up to five such items and `AGENT_DESK_URL` (`See the desk.` without it), through `notify`, so `notify-level action` never silences it.

The review's daily notice of what the queue did on its own ends with the desk's address when `AGENT_DESK_URL` is set, the desk's `https://cdwr-nuc.<tailnet>.ts.net` url (the agent container reads it from `/agent-queue` in Infisical, a Mac from the environment or `tools/cdwr/.env`; unset, the notice says `See the desk.`).

### The devlog

Once a week, on an idle run the suggestion and the review leave, it runs `/devlog-draft`, which drafts at most two devlog posts in the cms from the pull requests merged since the last one, or records "nothing this week"; each draft sends an `action` notice to publish or delete it in the admin. A draft carries a meta title and a description (the `Meta title:` and `Description:` lines after its title) and the cms's `devlog` category, which `cdwr devlog draft` looks up by slug; without that category the draft fails and nothing is posted.

The `queue_state` row's `devlog` column holds the last outcome, `cdwr agent status` shows the gate (due, done, not before, off), and `devlog_next` holds the same gate each tick as `{state, next, hour, text}`, which the desk shows beside the suggestions. `AGENT_QUEUE_DEVLOG_DAYS=0` turns it off.

The weekly devlog session is set by `AGENT_QUEUE_DEVLOG_BUDGET_USD` (5) and `AGENT_QUEUE_DEVLOG_DAYS` (7; 0 switches it off), read the same way; it starts after `AGENT_QUEUE_SUGGEST_HOUR` on an idle run where the suggestion does not run. `cdwr devlog` needs `CMS_URL` and `CMS_AGENT_API_KEY` in `tools/cdwr/.env`; in the container they come from the agent-host vault through `secrets.sh`, and without them the run ends `failed:` and sends a notice.

### The refinement sweep

Once a week, on an idle run the suggestion, the review and the devlog leave, it runs `/refine-backlog`. The scheduler reads every open COD ticket of this repo, 100 to a page and at most 10 pages (`REFINE_TICKETS`, `refine_tickets` in `watch.jq`: priority, the open tickets it blocks, its project's state, whether it carries an Agent-group label; undecided `agent-idea` tickets left out, and more than 10 pages fails the read) and the stored `ticket_index`, and picks the tickets to read in depth (`refine_pick`: never judged first, then the oldest `refined_at`, 40 of them, then those updated since their last read, up to 50; a ticket the queue works doesn't take one of those last slots, since the queue's own writes bump its update time). A failed read of either, or of the pick, stops the run before claude, takes its stamp back and holds the sweep for 6 hours (`refine-held-until`, shown as `held until HH:MM` in the gate), so a Linear outage isn't retried every tick; the hold ends when a session starts. The session gets `refine-tickets.json`, `refine-pick.json` and the last 90 days of `review_dismissals` (`refine-dismissed.json`: each with the stored refine proposal it names, or bare when that is gone and its kind is a drift kind), judges impact, size and validity per picked ticket and proposes drift fixes, writing to `refine-out/refine-out.json`, read like the review's file only as a plain file. It writes the file after every ten tickets, so a run stopped at its budget still leaves one. It ends `REFINED <n> proposals` or `failed: <line>`.

A run that stopped at its budget (the urgent cap notice still goes) with a file in `refine-out/` goes on as a `REFINED` run and says so. The file is first filtered into `refine-kept.json`: only `read` entries of picked tickets stay, and only proposals on a ticket still in `read` whose `target`, if any, is an open ticket; the note `refine: dropped …` says what went. `cdwr agent refine-check` checks that file against the bulk read and the previous index and computes every score. The run then inserts the `refinements` row, upserts the `ticket_index` rows with that row's id, and deletes the rows of tickets no longer open; an index that fails to store takes its `refinements` row back. A file the check refuses, or the filter can't read, stores nothing, and the desk keeps last week's index. `refine-ran-on` stamps the start; the budget is `AGENT_QUEUE_REFINE_BUDGET_USD` ($5) and `AGENT_QUEUE_REFINE_DAYS` (7; 0 switches it off) sets the interval. It starts after `AGENT_QUEUE_SUGGEST_HOUR`, and `cdwr agent status` shows its gate as `refine:`. The session learns from dismissals in `feedback_refine_taste.md` in `AGENT_QUEUE_MEMORY_DIR`.

## Sentry triage

A new Sentry issue also gets a ticket (COD-919).

### What is due

On an idle run, after a requested review and before the suggestion, `triage_gate` in `triage.sh` reads the `new-issue:<shortId>` keys of `platform-alerts.json` (older per-row keys included) that `sentry-triage.json` in the queue home doesn't name yet, plus what `sentry-triage.json` itself says is owed, with no alert key needed: a `retry`, a legacy `tried` with no `attempts` (an attempt that never reached Sentry), or a `tried` with fewer than 3 `attempts` whose `at` is over an hour old (a crashed run, which counts as that attempt), oldest first.

After those come the lasting issues (COD-1074), oldest `firstSeen` first: `cdwr agent platform-record` writes `sentry-lasting.json` in the queue home, `{ at, issues: { <shortId>: { reason, firstSeen, lastSeen, count } } }`, from three org-wide reads of unresolved production error or fatal issues seen in the last 24 hours: `is:regressed`, `is:escalating`, and `firstSeen:+24h times_seen:>=50` (reason `ongoing`, as CMS-2Y was). It is rewritten only when all three reads succeeded, and the gate ignores it once its `at` is 2 hours old.

A lasting issue is due when `sentry-triage.json` doesn't name it, or names it with a final verdict (`bug`, `transient`, `noise`, `resolved`) whose `at` is over 8 days old for a regressed or escalating issue (Sentry keeps the substatus for 7 days, so one regression comes once), or over 30 days old for an ongoing one (one comment a month on its open ticket). A regressed or escalating issue recorded `resolved` comes back at once when it was seen after that record. A failed read leaves the file as it was and warns. A `gave-up` or an issue still being tried never comes back from it.

### Attempts

When there are some and `triage-ran-at` (epoch seconds) is an hour old or missing, `triage_run` takes at most 5 new ones; the rest wait for the next hour. A retry of any of the three kinds runs alone, the oldest first, so one heavy issue can't burn the attempts of the others. Before anything else it stamps the hour and writes each key to `sentry-triage.json` as `{ at, verdict: "tried", attempts }`, with one more attempt than it had (a legacy `tried` counts as one made, and an issue back after a final verdict starts again at one and keeps that entry as `prev`, which a given-back attempt restores and a `resolved` record takes its ticket from), so a crash never loops on one issue.

### Reading Sentry

The session has no Sentry tool: the claude.ai Sentry connector does not load in the container, which signs in with `CLAUDE_CODE_OAUTH_TOKEN`, and an issue's text could steer a Sentry write to any issue in the org. So `triage_fetch` runs `cdwr agent sentry-issues` first, under `AGENT_QUEUE_TRIAGE_FETCH_DEADLINE` (120 s), with `PLATFORM_SENTRY_AUTH_TOKEN` and `PLATFORM_SENTRY_ORG` named on that command's line only.

It reads each issue (`/shortids/<shortId>/`), its latest event (message, culprit, release, environment, tags, the frames and its extra data (capped: 30 keys or items per level, depth 5, 20 kB)) and the releases dated within a day of its first event, caps their sizes, and writes `triage-in/issues.json` in the queue home in one move, as compact JSON with context lines for in-app frames only (over 200 KB it drops all context lines, then the extra data, then keeps the last 15 frames per exception, and sets `trimmed: true`): `{ fetchedAt, org, issues: { <shortId>: { ok: true, issue, latestEvent, releases } | { ok: false, error } } }`, where an error is only an HTTP status or an unexpected shape.

An issue that could not be read for its own sake (a 404, an unexpected shape) is not given to the session and goes straight to the retry below; with none read, nothing launches. An issue that reads `resolved` or `ignored` in Sentry (an archived one reads `ignored`) is not given to the session either: its key becomes `{ at, verdict: "resolved", status }` in place of the attempt, with no ticket and a note (`triage: <id> skipped, resolved in Sentry`); the run's row names it, and so does the `info` notice when a session ran. When every issue read is resolved, nothing launches, and `triage-ran-at` is removed so the hour goes back, unless an issue of the same run was charged an attempt. A desk triage may ask again for a `resolved` issue, one Håkan reopened in Sentry.

When Sentry could not be read at all (the command failed or timed out, or every issue failed with a 401, 403, 429, 5xx or a network error), no attempt is charged: the attempts go back as on a session limit, the hour stays stamped so it tries again in an hour, one warn row names the reason, and one `action` notice is sent, only when the previous run did not fail the same way (`triage-fetch-failed` in the queue home holds the reason, and a successful read removes it). The folder `triage-in/` simply keeps the run's input apart from the queue home's other files, and is rewritten each run.

### The triage session

The rest launch `/triage-sentry keys=<shortId,…> file=<queue home>/triage-in/issues.json`: the session reads the file and the code on `origin/main`, judges each issue `bug`, `transient` or `noise`, and files a Backlog ticket in Codeware labelled `sentry` with the Sentry URL attached, or comments on an open `sentry` ticket that already carries the short id. When the only tickets with the short id are Done or Canceled, it files a new one related to the newest of them, and says whether the issue regressed or keeps firing (the issue's `substatus` in the file). It never sets an `agent:` label. On a `transient` verdict the ticket asks Håkan to resolve the issue in Sentry; the run never writes to Sentry. It gets Read, Grep and Glob but no Bash, the Linear tools to read, file and comment, and no Sentry tool (`mcp__claude_ai_Sentry` is denied).

It ends with one `TRIAGED <shortId> <bug|transient|noise> COD-n` line per issue, and each line sets the key's `verdict` and `ticket`; a line for a key the run was not given is ignored. Every other issue the run was given (no line, a failed session or the budget cap, or a failed read) becomes `verdict: "retry"` and is due again after the hour; on its third attempt it becomes `gave-up` with a `note` naming the reason, a warn row, and one `action` notice ("Sentry triage gave up on <id> after 3 attempts"), sent only at that change, and the gate no longer lists it. A session limit takes the hour and the attempts of every issue the run was given, those that could not be read included, back; an issue with a verdict keeps it.

One `info` notice names the tickets, and the run is one row in the run history. `--check` prints the gate (`triage: due …`, `none new`, `held, N new, ran M min ago`, or `unavailable` when a state file does not parse, which runs nothing). The budget is `AGENT_QUEUE_TRIAGE_BUDGET_USD` ($2). By hand, `/triage-sentry keys=<shortId,…>` without `file=` still reads Sentry through the connector on the Mac.

### A triage asked from the desk

The desk's Problems tab can ask for a triage of a Sentry problem with no open `sentry` ticket: the `desk-command` kind `triage`, `{shortId}` (migration `20261209180000_desk_commands_triage.sql`). The function stores it pending, and `apply_commands` checks it with `triage_request_check` before the ack: an issue with a verdict is refused as triaged, a `retry` or a `tried` the gate will still run as already queued; one that gave up, a `tried` stuck on its third attempt, or one recorded `resolved` (reopened in Sentry since) may be asked again.

`apply_commands` runs before the run lock, so after the ack it only leaves a file named by the short id in `triage-requests/` in the queue home. Under the lock, right before the gate, `triage_take_requests` checks each again and writes `{ verdict: "retry", attempts: 0, desk: true, at }`, so the issue gets three fresh attempts. The `desk` flag survives the stamp, and keeps a request whose attempt a session limit or an unreadable Sentry gives back from being forgotten. The gate runs retries one at a time, oldest first, within its hourly hold.

## The platform step

Each tick also records the platform's state.

### When it runs

After the desk commands and the queue lock, and in a paused tick too, `record_platform` in `platform.sh` (sourced by `run.sh`) starts `cdwr agent platform-record` detached. In the container a queue run can be an hour apart, so the sleep loop also calls `run.sh --platform` on every 10-minute step between runs: the platform step alone, with no desk commands or pause check. Both run the code on `origin/main`, so a merge reaches the step within one interval.

An unpaused tick fetches and moves the checkout (`to_main platform`) under its own queue lock before it collects. The `--platform` step moves it inside its detached part: it takes the queue lock without waiting, fetches, moves, installs when the lockfile changed, and drops the lock before the command starts (`platform_move`). The move is skipped while a run holds the queue lock or a live `implement.lock` (an implementing session runs in the checkout), and a paused tick doesn't move; the step then collects with the code it has. A dirty worktree or a failed fetch or install is a warn, as in `to_main`; from the detached move it only goes to `scheduler.log`. The `--platform` step is skipped when the last collection started under 5 minutes ago (`platform-ran-at` in the queue home, written by either path), so `tenant_state` is never much more than 15 minutes old.

### The database

The command reads the tenants and database figures from the cms production database through `psql` (read-only SQL). The database figures also record the client connections across the whole server by `application_name`, against `max_connections` minus the reserved slots (57 on Nano), the day's peak (kept in `db-peak.json` in the queue home) and the sessions opened since the last tick (the delta of `pg_stat_database.sessions`, null on the first tick or after a counter reset).

### Fly apps and their health

It also reads the Fly apps `cdwr-*` (machines, certificates and the `GIT_SHA` that `fly-deployment-action` stamps on a deployed app). A preview app (`-pr-<n>`) is stored with the apps marked `preview: <n>`, with its machines only and its state: no health, certificates or release tags, never counted as a production problem and left out of the machine refresh and the deploy check; the desk shows it on the Previews tab. It also reads which Infisical switches are set, as flags only, never values.

An app's health comes from Fly's own checks on its machines, read in the same `fly status`, never from a request to the app, so a tick doesn't wake a suspended app (COD-1069): an app is down when a started machine fails a check (`critical`; Fly's `grace_period` covers a boot), a machine `failed`, or one reads `replacing` on two ticks in a row; an app whose machines are all suspended or stopped is up and `asleep`.

Once a night, on the first tick from 03:40 Stockholm time (after the showcase reset, when the showcases are awake), the step sends one `GET` to every app's health check path from its `fly.toml` (default `/api/health`, 10 s timeout), the proof that a suspended app still boots; an app whose request failed is asked again on every tick until it passes. A failed request makes the app down. The requests and the machines seen replacing are kept in `platform-health.json` in the queue home, written by rename as soon as they are read (not after the upsert, so a database outage doesn't send the round again on every tick; a dry run neither asks nor writes); without `AGENT_QUEUE_HOME` no request goes out. Each app's `health` json holds `ok`, the request's `status` and `ms`, Fly's `reason`, `asleep` and the last request as `probe: { ok, status, ms, at }`. `cdwr agent deploy-health` and `platform-machines` keep their own reads.

### Sentry, visitors and deploys

Three more reads fill the `sentry`, `visitors` and `deploy` columns:

- Sentry error counts per `tenant` tag over 24 h and 7 d, and the open (unresolved) ones of the 24 h as `open24h` in the `sentry` json (events without a tenant tag count on the shared row; a failed read of any of the three blanks the whole column), plus the top unresolved issue and, as `fresh`, the up to 25 unresolved issues of level error or fatal first seen on production in the last 24 hours, newest first seen first (`is:unresolved firstSeen:-24h environment:production level:[error,fatal]`, the row's `tenant:<slug>` or `!has:tenant` on `_shared`, sorted by `new`) of each row with open events (a failed read of one leaves `fresh` null and `new issues: <reason>` in that row's `errors`).
- Umami visitors today and over the last 7 days per tenant's `statsWebsiteId`.
- The newest completed `fly-deployment.yml` run on main with its deploy job (GitHub REST, signed with `PLATFORM_GITHUB_TOKEN`: `record_platform` mints an App installation token limited to actions and metadata read, passed on the command line only, so the step still holds no credential that writes; without the App it reads anonymously).

### Behind main

Each app also gets a `behind` flag by the rule that decides a deploy: an app is behind when some machine's `GIT_SHA` doesn't hold the project's newest `<project>-<x.y.z>` release tag on `origin/main` (previews don't count). A machine on the tagged commit or a newer one is current. The step fetches the tags first (a failed fetch is noted under `behind` in `_shared`'s `errors`, and the local tags are used), and nothing is cached. Each app also carries that `latest` tag, and each machine its `version`, the newest release tag its commit holds (null when it holds none or the commit is not in the local git).

### The rows it writes

It upserts one `tenant_state` row per tenant plus `_shared` (migrations `20261115130000_tenant_state.sql`: anon select, Realtime, and `20261115200000_tenant_state_signals.sql` for the new columns, both applied by hand), and the `showcase` column (migration `20261209000000_tenant_state_showcase.sql`, applied by hand): for each tenant that is a showcase, `{ resetAt, outcome }` of its nightly reset (COD-1024), `{}` on every other row.

It comes from a second read, `platform-showcase.sql` beside `platform.sql`, run through `psql` as its own source, because the role may read `showcase`, `showcase_reset_at` and `showcase_reset_outcome` only once `platform-role.sql` has been rerun with them: until then this read alone fails, the tenants are still read, the upsert leaves the `showcase` column out, so each row keeps what the last good read stored, and `showcase` shows in `_shared`'s `errors`. A `tenant_state` without the column gets rows without it, with a warning, as with `changed_at` (both missing still send the rest).

The `mail` column is read the same way, by `platform-mail.sql`: each cms app writes its mail state at boot (enabled, relay host and port, default sender) and on each send (the last success, the last failure with its code only, the day's counts in UTC) to the hidden `mail-status` collection, one row per Fly app, and the read adds each tenant's sender (`mail_sender_kind`, `mail_sender_address`, `mail_sender_domain`). A tenant's row gets `{ app, sender }`, its own cms app and its sender; `_shared` gets `{ app, day, dayTotal, dayLimit }`, the host cms and the day's sends over every app against Brevo's 300 a day. Until `platform-role.sql` is rerun with those columns, only this read fails and `mail` shows in `_shared`'s `errors`. The desk warns on email disabled, a sender off the tenant's domains, a failure newer than the last success, and the day at 80% of the limit.

### Urgent notices

After the upsert it raises urgent notices for the problems `down` and a new Sentry issue: each alert goes through `<queue home>/notify.sh --level urgent --source platform <text>` with `AGENT_QUEUE_NOTIFY_STRICT=1`, so a notice that did not reach the spool or Slack exits non-zero, (no shell, and an environment of only `PATH`, `HOME` and the `AGENT_QUEUE_*`, Slack webhook variables notify.sh reads, so none of the `FLY_*`, `PLATFORM_*` credentials reach it; the text holds only names, ids, the level and the Sentry URL, never an issue title, since anon reads `notices`). A new issue is sent the first tick it is seen; a `down` app only when it is down on two consecutive ticks, so one failed health check sends nothing. Each alert goes once and again only after the problem cleared.

`platform-alerts.json` in the queue home holds `{ <alert key>: { at: <first raised ISO time>, sent } }`, written after the upsert and after each notice that went out, so a loop that dies keeps the keys already told; a key whose notice exited non-zero stays `sent: false`, so the next tick tries again, and a failed prune of vanished tenants no longer stops the notices (it fails the command after them), and a key whose source failed this tick (a `fly` error on its row for `down`, a Sentry read that failed on any row or tenants not read for a new issue, a missing row when the tenants were not read) is kept, so a failed read doesn't clear it. A new issue is one key `new-issue:<shortId>` across rows, so its one notice names every row that saw it (the shared row as the host apps); older per-row `<row>:new-issue:<shortId>` keys are folded into it on read (sent if any was, the earliest time).

With no file the tick seeds it and sends nothing, so the first tick after a deploy sends no burst for problems already on the desk. `--dry-run` lists the notices as steps and sends and writes nothing; without `AGENT_QUEUE_HOME` there are none. The state file is per host: only the NUC collects, since the `PLATFORM_*` credentials live in its Infisical, and a Mac that collected too would send its own notice for every problem; nothing guards against it.

### Failures and limits

A tenant that has vanished is deleted only after a successful tenant read; a read that failed goes to the row's `errors`. A `platform.lock` directory keeps one run alive (stale after 5 minutes), and `AGENT_QUEUE_PLATFORM_DEADLINE` (240 s) stops a run that hangs. A failed run writes `platform-status`, which the next tick or loop step turns into a warn, at most once an hour (`platform-warned-at`). The step skips silently without `PLATFORM_DATABASE_URL`, `FLY_API_TOKEN` or telemetry.

### Its credentials

The credentials live in the agent-host Infisical `/agent-queue` folder:

- `FLY_API_TOKEN` (a read-only org token).
- `PLATFORM_DATABASE_URL` (a read-only Postgres role, which may read only the columns `platform-role.sql` grants, plus every session in `pg_stat_activity` through `pg_monitor`'s `pg_read_all_stats` (Supabase's `postgres` can grant only the former), which also shows other sessions' query text. `pg_monitor` also brings `pg_read_all_settings` (every server setting) and `pg_stat_scan_tables` (monitoring functions such as `pgstattuple` or `pgrowlocks`, where installed, which read a table under an `ACCESS SHARE` lock); it still reads no row data; run it as the database owner with `-v role=<role>` to check, adding `-v grant=1` to grant; without that membership Postgres nulls the columns of other roles' sessions, the count and the per-app sessions are recorded as unknown, and the shared row's `errors` says so).
- `PLATFORM_INFISICAL_CLIENT_ID`, `_CLIENT_SECRET` and `_PROJECT_ID` (an identity with read on `/apps/*` and `/tenants/*`; the secret rotates with `cdwr agent rotate infisical platform`).
- The optional `PLATFORM_SENTRY_AUTH_TOKEN`, `PLATFORM_SENTRY_ORG`, `PLATFORM_UMAMI_URL` and `PLATFORM_UMAMI_API_KEY`; without one of these the read is skipped and `not configured` shows in the row's `errors`.

`run.sh` unexports them and passes them only on that command's line, so no claude run inherits them. The agent image carries PGDG's `postgresql-client` and a pinned `flyctl` for it. `jq` comes from its release, pinned to 1.7+, because bookworm's 1.6 exits 0 on empty input under `-e`.

## Sites in motion

While a site is in motion, the machines move faster than the 10-minute read (COD-995). Every tick, a paused or busy one too and before the queue lock, and every `--platform` step, `motion_watch` in `platform.sh` (sourced by `run.sh`) asks what is in motion (`motion_now`):

1. a production deploy run open in `deploy_runs` (main, push, requested or in progress, updated in the last 2 hours, the desk's In motion rule),
2. else this host's `restart` and `rollback` desk commands that are pending or were applied under 10 minutes ago,
3. else a `pull_request:merged` row of `github_events` under 5 minutes old, so a deploy not yet requested is caught.

When something is, it starts one detached loop (a `motion.lock` directory, touched twice a pass and taken over after 4 minutes) that runs `cdwr agent platform-machines` every 30 s (`AGENT_QUEUE_MOTION_INTERVAL`): for every stored app while a deploy is open (a run doesn't say which apps it deploys), for the commands' own apps otherwise, and no read while only a merge waits.

The command reads the stored rows' `apps`, runs `fly status` for the chosen apps, replaces each app's `machines` and stamps `machinesAt`, and PATCHes only the `apps` column of the rows it touched, and only while the row's `at` is the one it read, so a `platform-record` write in between wins. A machine keeps its stored `version` while its commit is unchanged; a new commit has none, and its app's `behind` is null, until the next full read. A failed read of what is in motion keeps the loop on what it was reading. Status, `changed_at`, health and certificates stay with `platform-record`. A pass skips its read while `platform.lock` is held, so the two never write a row at once. `run.sh` names `FLY_API_TOKEN` on the command's own line, as `FLY_ACCESS_TOKEN` too, which flyctl reads first.

Once nothing is in motion the loop reads once more and ends. At 30 minutes (`AGENT_QUEUE_MOTION_CEILING`, in seconds) it stops and writes `motion-status`, which the next tick records as a warn, and a deploy or merge doesn't start it again for as long (`motion-ceiling-at`); a restart or rollback still does. The desk's `tenant_state` subscription carries each PATCH to the site pane; no migration was needed, since `machinesAt` lives in the jsonb.

## Platform problems

The desk raises these problems from the rows (the rules live in `libs/shared/util/platform-problems`, which `cdwr agent platform-record` reads too, for its urgent notices above):

| Problem                             | When                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| app down                            | a started machine fails its Fly check, a machine failed, or one is still replacing a tick later; or the nightly request answered anything but 200, or nothing within 10 s; or the app has no machine at all. Fly's reason or the request is the evidence. A suspended or stopped machine is not down, and an app with every machine asleep shows `asleep` on the Sites page                                                                                                                          |
| nightly request stale               | an app whose last nightly request is more than 26 hours old, warn on its row (`probe-stale`). An app never asked yet is not a problem                                                                                                                                                                                                                                                                                                                                                                |
| behind main                         | the `behind` flag, an app whose machines don't all hold the newest release tag                                                                                                                                                                                                                                                                                                                                                                                                                       |
| certificate not ready               | neither Ready nor unknown                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Postgres connections near the limit | 80% or more (46 of 57) of the usable connections, counted across the whole server; the evidence names the top three applications and the day's peak. A row without a limit raises none. Pooler sessions are information only                                                                                                                                                                                                                                                                         |
| error spike                         | 10 or more open (unresolved) errors in 24 h and at least 3x the daily average of the 6 days before; the row shows the total and the open count                                                                                                                                                                                                                                                                                                                                                       |
| new Sentry issue                    | an unresolved issue of level error or fatal first seen on production in the last 24 hours (the `fresh` list of the `sentry` json), one problem per issue, warn on the desk; it leaves the list after a day, so it is raised once, and the notice names its short id, level and the Sentry URL, not the title. The evidence names its short id, level, title and first-seen time, and the sheet links the issue in Sentry                                                                             |
| deploy failed                       | the newest run's deploy job failed; clears when a newer run's deploy doesn't fail                                                                                                                                                                                                                                                                                                                                                                                                                    |
| backup stale                        | the newest database dump is more than 26 hours old, or there is none yet while the backup is set up; a failed last run is its evidence                                                                                                                                                                                                                                                                                                                                                               |
| showcase reset                      | a showcase tenant whose nightly reset (03:30 Stockholm time) recorded `failed: <message>`, or whose last reset is more than 26 hours old; warn on the tenant's own row, with the time as evidence (the reason stays on the tenant and in the cms logs: the column carries only `ok` or `failed`, since anon reads `tenant_state`). A showcase never reset yet is not a problem: its first reset is part of going live (COD-1058, runbook step 7), so a night that never runs after it shows as stale |

## Nightly backup

Each night the tick also backs up the cms database. Right after the platform step, and also while paused, `record_backup` in `run.sh` starts `cdwr agent backup` detached, at the first tick from 02:00 local time on a day `backup-ran-on` doesn't name yet. The date is written when it starts, so a failing night is not retried every tick.

The command dumps the `payload` schema with `pg_dump` (plain `schema.sql` and `data.sql`, as `cdwr db backup` writes them) into `backups/cms-production-<stamp>/` in the queue home (owner-only). The url reaches `pg_dump` through libpq's `PG*` variables, never its arguments. The dump is written to a hidden `.partial` folder and renamed once complete. After a good dump only the newest 7 are kept; a failed one prunes nothing.

Each run writes `backup-status.json` (`at`, `ok`, `name`, `bytes`, `error`, with urls stripped). The platform step reads the folder and that file into the `backup` column of `_shared` (`newest`, `newestAt`, `count`, `bytes`, `lastRun`; migration `20261116120000_tenant_state_backup.sql`, applied by hand), which the desk shows in the shared row's sheet. A `backup.lock` directory keeps one run alive (stale after 20 minutes), `AGENT_QUEUE_BACKUP_DEADLINE` (900 s) stops a hung one, and a failure writes `backup-failed`, which the next tick turns into a warn at most once an hour (`backup-warned-at`).

The step needs only `PLATFORM_BACKUP_DATABASE_URL`, in agent-host Infisical `/agent-queue`: the session-pooler url of a `backup_reader` login role with usage on `payload`, select on its tables and sequences, and default privileges for the tables later migrations add. A dump holds password hashes and tenant api keys, so it is as sensitive as the database. The agent image installs PGDG's `postgresql-client` of a pinned major (`PG_CLIENT_MAJOR`), since `pg_dump` refuses a newer server. The volume's nightly tarball (`apps/agent-host/nuc/backup-agent-home.sh`) leaves `backups/` out. To restore, copy a dump folder into `backups/` of a checkout and run `cdwr db restore` there.

## Daily sweep

Each day the tick also sweeps the platform for silent drift. Right after the backup step, and also while paused, `record_sweep` in `run.sh` starts `cdwr agent sweep` detached, at the first tick from 03:00 local time on a day `sweep-ran-on` doesn't name yet. It needs only `FLY_API_TOKEN`, and does nothing without it.

The rules are an orphan preview app whose PR is closed, an app that was pending in two sweeps in a row, and a spend ledger that can't be read. The pg-preview databases, roles and volume report as unchecked until a follow-up gives the NUC access. Unchecked is never a finding.

Each run writes `sweep.json` in the queue home with `new` and `known` finding keys. The tick sends one `action` notice for the new keys. A key that clears and comes back is new again and notifies again. The platform step reads `sweep.json` into the `drift` column of `_shared` (`at`, `findings` with `key`, `rule`, `subject`, `message` and `fix`, and `unchecked`; migration `20261126120000_tenant_state_drift.sql`, applied by hand), and the desk shows each finding as a `drift` card under Needs you on the Platform view, with its fix. A file that doesn't parse shows under `errors.sweep`, never as no findings. `drift` raises no notice of its own, since the tick already sent the new keys.

A `sweep.lock` directory keeps one run alive (stale after 20 minutes), `AGENT_QUEUE_SWEEP_DEADLINE` (600 s) stops a hung one, and a failure writes `sweep-failed`, which the next tick turns into a warn at most once an hour (`sweep-warned-at`). The PR reads are signed with a read-only app token (`pull_requests: read`), or go anonymous when none can be minted.

## The audit

Every run also audits the tickets (`audit` in `watch.jq`), report-only: it changes nothing in Linear. A gap is a state the queue cannot resolve by itself, and each carries what is wrong and the one fix.

### Gap kinds

The kinds are `held`, `plan-unapproved` (an `agent:ready` ticket with a Status table the queue won't promote: label it `agent:planned` to approve), `review-no-pr`, `merged-not-done`, `closed-pr`, `label-on-closed`, `two-labels`, `needs-input-no-question`, `unlabelled`, `launch-guard` and `untaken`.

Five more are candidates for a later AI review, worded "check" and marked `candidate: true`: they stay in the view's audit and the tree's `gaps`, but send no notice and are not in the `Gaps (n)` count:

| Candidate             | What it flags                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| `done-with-open-rows` | a ticket Done within 14 days whose Status table still has rows other than Done, Dropped or Skipped |
| `parent-status-stale` | a Status row naming a sub-issue says the opposite of its state                                     |
| `untouched`           | open, no agent label, not updated for 10 days, its parent updated since                            |
| `decision-unasked`    | a Status row says decision or Håkan picks, with no `agent:needs-input` and no agent question       |
| `request-in-prose`    | the agent's newest comment may ask in prose, see [Requests](GUARD.md#requests)                     |

The Status column is the one headed State or Status, else the last. A gap's `what` stays short and its `rows` array carries the row texts.

### What it reads and where it shows

They read every open COD ticket plus those Done within 14 days (`TREE_QUERY` in `lib.sh`, read by the run only, `AGENT_QUEUE_TREE_PAGES` pages of 50 at most, 10 (500 tickets) by default, with a warn in `scheduler.log` on a fresh read that leaves tickets out, kept in `tree-nodes.json` for `AGENT_QUEUE_TREE_TTL_MIN` minutes, 15 by default, and reused when a read fails), where the other kinds read the agent tickets.

The audit and a `tree` of every open COD ticket, as roots with their sub-issues, are keys of the queue view, so `queue-view.json`, `queue_state.view`, `cdwr agent status` (a `Gaps (n)` note) and the desk (a Gaps group on the queue sheet, and the Ticket tree page, the Tree page of the Agent view, with each ticket's state, agent label, pick position (`position`: its 1-based place in the order `next` and the held tickets give, null when the queue never picks it; roots and children sort by the lowest position in their subtree, then by `queue_order`), PR, open blockers and gaps, its plan progress, live session, PR checks and age, a Show filter (Open, Gaps, Not queued or Active: the roots with a started ticket, an open ticket's PR, the live session's ticket, or an open ticket the queue picks or waits on anywhere under them) and a Show finished switch, with finished branches that have no gap or blocker folded away at every depth) show them. The desk's header search finds a ticket by id or title among everything the desk has loaded, and opens a Ticket sheet (`#ticket/COD-n`) with all the desk holds for it.

A stale claim, a claim whose holder ended, or an unclaimed working ticket is no gap: the pick already takes it over. What no rule takes is the `untaken` gap: the scheduler's first runnable item, not updated for 15 minutes, that the last launch decision left alone and no live session names, so a deadlock between the scheduler and a session shows on the desk.

### Notices

`audit-seen.json` maps each gap id to `{ first, told }`: a gap that has stood for 15 minutes and was not yet told sends one action notice, `Gap: <what>. <fix>`, so a state that settles by itself stays quiet; more than 3 due in a run send one summary instead; a gap that closes and returns starts over. `--check` sends nothing. The audit output goes through files, never arguments, since it outgrows the argument limit.

### Dismissing a gap

A gap can be dismissed from the desk, with an optional reason. The desk sends `gap-dismiss` (`{gap, note?}`) or `gap-restore` (`{gap}`) to the `desk-command` function, which calls `desk_gap_dismiss` or `desk_gap_restore` and stores the dismissal in the Supabase table `gap_dismissals`. It belongs to the gap, not to a host, so every host sees it. A dismissed gap drops out of `Gaps (n)` (`cdwr agent status` shows `(n dismissed)` under it), the desk's counts and the notices, and shows under a collapsed Dismissed list with Restore.

Each run with a fresh audit reads the table (`gap_dismissed` in `run.sh`), marks the matching audit entries `dismissed: { at, actor, note }`, and deletes the dismissals whose gap is no longer in the audit, so a gap that returns starts over. Only the container deletes, never under `--check` or when the wider ticket read failed or was cut short, and only a dismissal older than an hour: a gap may stand in one host's audit and not another's, sit on a ticket the audit didn't read, or miss one run. A failed read or a carried audit changes and deletes nothing. A restored gap is told like any other once it has stood 15 minutes.

## The Sentry cron monitor

A run reports to a Sentry cron monitor, `agent-queue`, when `SENTRY_DSN` is set (the agent container reads it from `/agent-queue` in Infisical; unset, as on the Mac, nothing is sent). `agent-queue/checkin.sh`, sourced by `run.sh`, posts to Sentry's HTTP check-in endpoint with curl: `in_progress` once the run holds its lock, `ok` or `error` by exit status when it ends.

Every check-in carries the monitor's config, so whichever reaches Sentry first creates the monitor and the rest keep it in step (upsert): every 10 minutes, a 15-minute margin, which makes a missed check-in alert after 25 minutes, and a 60-minute max runtime. A paused queue still sends an `ok` on each tick, since a pause is deliberate; a tick that finds a run in progress, a `--check`, and a run that skips for a missing Linear key or no network send nothing, so a key that stays missing alerts as missed check-ins. A failed check-in is logged once to `scheduler.log` and never fails the run.
