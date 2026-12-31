# Agent queue

How the agent queue schedules, launches and reports on Linear tickets, and what it writes where.

New to the queue? [How the agent queue works](HOW-IT-WORKS.md) tells it in five steps, and the [technical map](MAP.md) shows every machine and service behind it. What the scheduler does on each run is on [The tick](TICK.md).

A ticket moves through the `agent:*` labels like this:

```mermaid
stateDiagram-v2
    state "agent:ready" as ready
    state "agent:planned" as planned
    state "agent:working" as working
    state "agent:needs-input" as needsInput
    state "agent:review" as review

    [*] --> ready : Håkan labels, or label_parts labels a split part
    ready --> planned : plan approved (plan-only run, or promote_plans)
    ready --> working : claimed by an attended session, which plans it
    ready --> needsInput : plan ready gate, the report asks first
    planned --> working : claimed by an implement run or a session
    planned --> needsInput : a comment stops the plan
    needsInput --> working : Håkan answers
    working --> needsInput : gate
    working --> review : PR ready
    working --> review : merged outside review (mark_merged)
    needsInput --> review : merged outside review (mark_merged)
    review --> review : review feedback addressed, or merged: Next line, Done (mark_merged)
    review --> [*] : merged with a PR-ready comment, hand-offs ticked or dropped, no deploy hold (clear_labels)

    note right of working
        Parked on Copilot or CI, the ticket keeps agent:working.
    end note
    note left of ready
        A Done, Canceled or Duplicate ticket loses any of the other labels too (clear_labels).
    end note
```

## Labels and plans

Tickets carrying a Linear `agent:*` label (Agent group, Codeware team) are worked by the `/work-queue` skill (`.claude/skills/work-queue`). It plans into the ticket, hands planned steps to the `implementer` subagent (`.claude/agents/implementer.md`, Sonnet) in a worktree per ticket, asks in Linear instead of waiting in the terminal, and keeps going until a limit of what waits on Håkan. The skill holds the queue order, the labels and how a gate asks.

When a split's sub-issue has all its blockers Done, Canceled or Duplicate and its report asks nothing first, the scheduler labels it `agent:ready` itself (see [Labelling a split's next part](TICK.md#labelling-a-splits-next-part)). One that asks first is listed as ready to label (`COD-n label`) among what waits on Håkan. Otherwise only he sets `agent:ready`, or he says Yes to a suggestion card on the desk: the scheduler then posts `**Agent: accepted on the desk**` and adds the label right after it, and `watch.jq` (`accepted_on_desk`) counts that label as his ([Desk commands](DESK.md)).

The label carries the plan state: `agent:ready` means plan it, `agent:planned` means implement it, whoever wrote the plan.

Plans approve themselves on every path. A session records its approval under Decisions and posts `**Agent: plan approved**` with the decisions worth checking; reply to stop it. A plan-only run then swaps `agent:ready` for `agent:planned`. Such a ticket is `planned` in `watch.jq` and becomes a `plan approved` pick, held by the limit like a ready ticket, and the scheduler launches an implement-only run for it; a run that finds no plan warns, plans, then implements.

`planned_by_app` takes the queue's own `agent:planned` only with an approval comment posted after the newest `agent:ready`, and Håkan's always; another app's is refused. Håkan's `agent:ready` on a ticket whose plan is not started and whose report asks nothing first approves that plan: the scheduler posts the approval and swaps the label (`promote_plans` in `run.sh`, `ready_by_hakan` in `watch.jq`). Any other ready ticket with a Status table is no pick but a `plan-unapproved` gap.

A ticket whose report (the text before `## Plan`) holds `**Ask me before implementing**`, or a heading or bold line starting "Open question", keeps the old `**Agent: plan ready**` gate. A question only Håkan can answer stays a needs-input gate.

## Attended sessions

To start an attended session, run `cdwr agent attend [COD-n]` from anywhere: it moves `codeware-queue` to `origin/main` (installing when the lockfile changed) and starts `/work-queue` there in the same terminal (`--no-start` prints the line instead). On the Mac it also runs `cdwr agent install --yes` from that checkout when the installed queue scripts differ from main's, before the session starts; if that fails it stops and names the command to run by hand. In the container it leaves the scripts alone. A session started on a detached checkout that is behind main warns at start and names that one command (the SessionStart hook, `tools/cdwr/agent-queue/session-start.sh`).

### Its GitHub identity

An attended session acts on GitHub as the `codeware-agent` app, like an implement run, so its commits and PRs are the bot's and Håkan approves them as a reviewer, with no ruleset bypass.

`cdwr agent attend` starts claude with `AGENT_QUEUE_ATTENDED=1` (its printed start line carries it too), and the second SessionStart hook, `session-github.sh start`, then mints the app token from the checkout's `tools/cdwr/.env` (`github-app.sh`, as `implement.sh` does) and writes the session's env into `CLAUDE_ENV_FILE`, which Claude Code sources before each Bash command: the env-only git credential helper, no SSH, the bot's author and committer, and a `GH_TOKEN` line that runs `session-github.sh token`. That prints the cached token (`github/<session id>.json` in the queue home, mode 600) and mints a new one when under 10 minutes remain, so a long session never runs on an expired token; `SessionEnd` removes the cache. A plain `claude` and a launched session (`AGENT_QUEUE_SESSION_KIND`) are left alone.

When the token can't be minted (no app env, a key that isn't mode 600, a refused exchange, as in the container, where the session user can't read the key) the hook fails closed: it writes the same git env with `GH_TOKEN=no-app-token` and no author, so neither git nor gh falls back to Håkan's login or SSH key, and it says why at start. It writes that closed env first and the bot's lines after it, so a hook killed mid-mint leaves the session closed; it runs on startup, resume and clear, not on compact, which keeps the env.

Before each push or PR the session checks that `GIT_AUTHOR_NAME` ends in `[bot]` and that `gh api installation/repositories` (which answers only an installation token) lists the repo; otherwise it posts a `gate:identity` needs-input gate with the reason and pushes nothing. The guard is the env and the skill, not a permission rule: a command that unsets them reaches Håkan's login again.

## The tick

The scheduler wakes on Linear and GitHub events and new desk commands, with a run every hour as the fallback; without its listener it polls every 10 minutes. Each run, a tick, watches the agent's PRs, closes finished parents, labels the next part of a split, plans a ready ticket or launches an implement run, imports cdwr's docs into production once they changed on main ([The docs import](TICK.md#the-docs-import)), and collects the platform's state, backup and drift. [The tick](TICK.md) lists the steps in order, with what each reads and writes.

## The desk chat

`chat.sh` is a launch path next to `implement.sh`, for the desk's chat with the agent. `cdwr agent listen --chat` starts it with a thread's id when that thread's `chat_threads` row moves, and once for each recent open thread when the listener subscribes. Only the container's entrypoint passes `--chat`, and `chat.sh` refuses to start anywhere else. It runs outside the tick, one turn at a time per thread: a kernel lock on `chat/<thread>.lock` in the queue home turns a second start away, one that goes with the process, a killed container's included, so no stale lock needs taking over. The script writes its pid to `chat/<thread>.pid` beside it for the container's stop, and it loops until the thread's newest message has an answer. The claude session id is the thread's id, so a later turn resumes it.

The session is read-only. Its tools are Read, Grep and Glob over the checkout, the Linear read tools, `pnpm cdwr agent status` and `logs`, and `gh api repos/codeware-sthlm/cdwr/…` reads (`gh-get.sh <path> key=value …` for one with a query string) with an app token that holds read permissions only. It has no Sentry. A ticket draft or a command it proposes is a row the desk shows as a card, and only Håkan's press sends it ([Chat](DESK.md#chat)). `chat.jq` turns the stream into `chat_events` rows and keeps a card that the desk would refuse as plain text ([Desk chat](TELEMETRY.md#desk-chat)).

A chat turn never registers as a work-queue session, so it doesn't hold back an implement launch. The container's stop sends TERM to every live turn, and each ends with an error row. The entrypoint signals only a pid from `chat/*.pid` whose command is a `chat.sh`, and clears the pid files at start. A turn's cost is capped by `AGENT_QUEUE_CHAT_BUDGET_USD` ($3). The monthly chat cap and `chat-spend.jsonl` are retired; a turn is held instead while the plan's usage window is at its threshold ([The usage hold](TICK.md#the-usage-hold)), and `cdwr agent status` shows `usage: <reason>` or `usage: ok`. The kernel holds `chat.sh` and `chat.jq` (`hold-paths.txt`), and `capabilities.sh` reads the claude line of `chat.sh` like those of the other queue scripts ([The guard](GUARD.md#the-guard)).

## The desk and telemetry

The CDWR Desk shows the queue and the platform, and steers both through its buttons: [The desk](DESK.md) lists its pages and the [desk commands](DESK.md#desk-commands). Each run sends its telemetry to the `agent-queue` Supabase project, which the desk reads: [Telemetry](TELEMETRY.md) lists the tables and the Linear and GitHub webhooks that feed them.

## Merging and the guard

The watch merges an agent PR itself when the guard agrees, then follows its deploy and applies its production steps: see [Merging and the guard](GUARD.md), with [Merging on its own](GUARD.md#merging-on-its-own), [The guard](GUARD.md#the-guard), the [Apply list](GUARD.md#apply-list) and [Requests](GUARD.md#requests). An open hand-off or Apply list item that nobody will do is dropped: see [Drop an item](DROP.md). A hand-off can be ticked done from the desk too: see [Tick an item done](DROP.md#tick-an-item-done).

## Desk credentials

The desk's `restart`, `rollback` and `gate` commands use a separate, writing set of credentials: see [Desk write credentials](CREDENTIALS.md#desk-write-credentials). Every credential the queue runs on, and how to rotate it, is on [Credentials](CREDENTIALS.md).

## Guard config

`hold-paths.txt` is the floor (see [The guard](GUARD.md#the-guard)). The guard config is what Håkan adds to it from the desk, and it only ever adds. It can set a hold on a glob, or set an area to `hold`. It can't release a glob of the file: the file is kernel, so releasing one is a PR that waits for his merge.

The config is two tables in the queue's Supabase project: `guard_holds` (a glob and a reason) and `guard_areas` (an area and its level). The kernel defines six areas, in `guard_areas` of `guard.jq`: `skills` (`.claude/skills/**`), `agents` (`.claude/agents/**`), `queue` (the queue directory and `src/commands/agent/**`), `desk` (`apps/desk/**`), `cms` (`apps/cms/**`, `libs/app-cms/**`) and `headless` (`apps/headless/**`, `libs/app-headless/**`). An area's level is `self-merge` (the default, adds nothing) or `hold` (every glob of the area is held). A hold's glob uses the file's syntax, and its reason is 1 to 200 characters. `merge_verdict` names a desk hold as `desk: <reason>`.

Only the `desk_guard` function writes it. It checks `GUARD_WRITE_TOKEN` against the sha-256 stored in `guard_private.writer`, a schema `service_role` can't read, so the agent host's service key can't write the config. The agent never writes it either. The scheduler proposes area levels from the record (Guard record, below), and Håkan applies or declines each one on the desk. The tables are readable with the anon key and are on Realtime.

The config fails closed. When the watch can't read it, or a row is invalid (an unknown area or level, a glob or reason that doesn't read), `merge_verdict` holds every PR that would merge on its own, as transient: no notice, and the next run tries again. A PR held for another reason keeps that reason.

Two scripts read it, both kernel:

- `guard-config.sh` prints `{holds, areas}` from Supabase REST with `AGENT_SUPABASE_URL` and the anon key (else the service key, sent on curl's stdin, never in its arguments). With `--hold-lines` it prints the holds the config adds, one `<glob>  # desk: <reason>` per line, including the globs of held areas. It exits 1 with nothing on stdout when unconfigured, when a read fails or when a row is invalid, and 2 on bad usage.
- `capabilities.sh [-C <dir>] --set <ref>` prints the capability set of one ref, which the guard page shows. It exits 2 on bad usage and prints nothing for an unknown ref.

`review-diff.sh` adds the desk's holds to the Merge line when it can read them. An implement run can't, since it has no Supabase key, so the Merge line it writes covers the file only and the watch decides with the full config.

The desk's guard page, `#guard`, shows the kernel rules (`hold-paths.txt` as installed), the holds and areas with controls to add or remove a hold and set an area's level, the capability set of `origin/main`, the PR limit control and the usage hold (`held: …` from the job line, or ok), and the recent held PRs from `guard-held.json`. It reads the rows live and the rest from the queue view's `guard` field. It writes through the `desk-command` kind `guard`, which calls `desk_guard`; without `GUARD_WRITE_TOKEN` the command is refused with `guard writes are not set up`.

One-time setup: set `GUARD_WRITE_TOKEN` as a secret on the `desk-command` function, then store its hash. The SQL is in the header of `20261202180000_guard_config.sql`:

```sql
insert into guard_private.writer (token_sha256) values (encode(sha256(convert_to('<token>', 'UTF8')), 'hex'))
  on conflict (id) do update set token_sha256 = excluded.token_sha256, at = now();
```

Rotate it the same way.

### Guard record

The scheduler records what happens to the agent's work in each area, in `area_events`: evidence for a level change, never a level itself. A row names the areas a merged PR touched, `other` when none, and holds ids only, since anon can read it. `guard_record` counts the last 30 days per area.

| Kind               | Written when                                                                                                            | From                                            |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `merge`            | the watch first knows a merged agent PR's files; `self` is true when the watch enqueued it and never handed it over     | `watch.jq` `step` (`pr_areas`)                  |
| `copilot`          | the same tick, one per review thread Copilot opened                                                                     | `step` (`copilot_opened`)                       |
| `revert`           | the watch opened its own revert PR                                                                                      | `deploy_followup`                               |
| `health-failed`    | the deploy of the merge commit failed its health check                                                                  | `deploy_followup`                               |
| `sentry`           | a new Sentry issue in that release, one per key                                                                         | `deploy_followup`                               |
| `drop`             | a hand-off was dropped, from the desk or by a `drop:` reply                                                             | `drop_pass`                                     |
| `reopen`, `cancel` | a Done ticket moved back, or a person moved it to Canceled (not Duplicate), on a ticket that once had an `agent:` label | `record_area_history`, `cdwr agent area-events` |

A PR's file list past one page is read again over REST; the merge waits until it is known. `area-tickets.json` keeps each ticket's merged PR and areas for 90 days, so an event long after the merge still has its areas. Events are spooled in `area.jsonl` for 7 days and sent each run, after the own events; the table ignores a resend by `event_id`. The Linear history is read at most once per 10 minutes, for every ticket of the team updated in the last 7 days.

Once a day, `guard_propose` in `run.sh` reads `guard_record`, `guard_areas` and `guard_suggestions` and inserts what `guard_proposals` in `watch.jq` finds, each with its evidence and one `action` notice. An area without a `guard_areas` row is at `self-merge`; `other` has no level and gets none.

- **Loosen** a `hold` area to `self-merge`: at least 5 merged in 30 days, with no revert, failed health check or reopen.
- **Tighten** a `self-merge` area to `hold`: any revert or failed health check in 30 days.
- Nothing while the area has an open suggestion, or within 30 days of a decline of the same area and level.

A suggestion closes when the desk no longer shows it, the area at its level or given one after it: the same pass sets `accepted_at` (`guard_accepted`), the only column of a suggestion the service key may change, so the area and level can be proposed again later. The desk's Decline sends the `desk-command` kind `guard-decline`, `{id}`, which calls `desk_guard_decline`; it needs no token, since a decline only stops a proposal. The scheduler never writes a level: only `desk_guard` does.

## Notices

Every notice leaves through `notify.sh` with a level, and the notification matrix (a switch per notice kind and channel, set on the desk) decides what reaches Slack and the phone: see [Notices](NOTICES.md).

## Self-deploy

The NUC deploys the agent image itself, so a merged change to the queue reaches the container without `cdwr agent deploy` as a hand-off: see [Self-deploy](SELF-DEPLOY.md).

### Host installer

The host pulls its own scripts and systemd units the same way: see [Host installer](SELF-DEPLOY.md#host-installer).
