# Agent queue map

Every machine, service and file that takes part in working a Linear ticket without a person at the keyboard, in one drawing and four views.

![The human side on the left, the NUC on the right, and Linear, Supabase and GitHub between them; tickets, events and code each move along their own row](map.svg)

The drawing shows two shores and the cloud between them. Green arrows are work moving: tickets, answers, code. Grey arrows are signals: events, notices and reads. Claude runs every session, on both shores.

The views below hold the detail behind each box. How the queue decides, labels and merges is in the [agent queue overview](README.md), and what the scheduler does on each run is on [The tick](TICK.md). The NUC's container is in the [agent host README](../../../apps/agent-host/README.md), and the skill that works a ticket is the [work-queue skill](../../../.claude/skills/work-queue/SKILL.md).

## Who does what

The NUC is the scheduler host. Its container plans, launches implementing sessions, watches the pull requests (PRs) and merges the ones the guard allows. It updates itself from main.

The Mac is attended-only. It runs `cdwr agent attend` sessions, the CDWR Desk app and the `cdwr` command line. The same desk also runs as a web app on the phone, served by the NUC to the tailnet.

Linear is the only source of truth for what a ticket waits on. Everything else is a cache, a log or a key.

## Landscape

Who talks to whom. Solid arrows are calls the queue makes. Dashed arrows are events pushed to it. Both the attended session and the container act on GitHub as the `codeware-agent` app.

```mermaid
flowchart LR
  subgraph mac["Håkan's Mac"]
    attend["Attended session<br>/work-queue"]
    desk["CDWR Desk app"]
    cli["cdwr CLI"]
  end

  subgraph nuc["NUC · agent-host"]
    container["Container cdwr-agent<br>run loop + listener"]
    deskweb["Container cdwr-desk<br>the Desk as a web app"]
  end

  phone["Phone<br>over the tailnet"]

  subgraph linear["Linear"]
    tickets["Tickets with agent:* labels"]
  end

  subgraph github["GitHub"]
    repo["Repo cdwr<br>branches, PRs, merge queue"]
    app["App codeware-agent"]
    actions["Actions<br>CI, image builds, deploys"]
    copilot["Copilot review"]
  end

  subgraph supabase["Supabase · agent-queue"]
    tables["Tables<br>runs, usage, activity, sessions, queue_state,<br>issue_events, github_events, tenant_state,<br>desk_commands, notices"]
    fns["Edge Functions<br>linear-webhook, github-webhook,<br>desk-command, desk-chat, desk-push"]
    realtime["Realtime"]
  end

  anthropic["Anthropic<br>Claude subscription"]
  infisical["Infisical<br>project agent-host"]
  sentry["Sentry<br>cron monitor, issues"]
  slack["Slack<br>notices"]
  fly["Fly.io<br>the sites"]

  attend --> tickets
  attend -->|as the app| app
  attend --> anthropic
  container --> tickets
  container -->|as the app| app
  app --> repo
  container --> anthropic
  container --> tables
  container -->|check-ins, issue reads| sentry
  container --> slack
  container -->|secrets at start| infisical
  desk --> tickets
  desk --> tables
  desk -->|commands| fns
  deskweb -.-> phone
  phone --> tables
  phone -->|commands| fns
  cli -->|ssh over Tailscale| container
  attend -.->|session file| container
  tickets -.->|webhook| fns
  repo -.->|webhook| fns
  fns --> tables
  tables -.-> realtime
  realtime -.->|wake| container
  realtime -.->|refresh| desk
  copilot --> repo
  actions --> repo
  actions -->|merged main| fly
```

## What runs where

### The Mac

The attended session, the Desk and the CLI. By default no scheduler runs on the Mac.

```mermaid
flowchart TB
  subgraph mac["Håkan's Mac"]
    direction TB
    subgraph attended["Attended session · cdwr agent attend"]
      cc["Claude Code · /work-queue<br>Opus or Fable orchestrates"]
      impl["implementer subagents<br>Sonnet, one step each"]
      hook["session hooks<br>heartbeat file, app token for git and gh"]
      cc --> impl
      cc -.-> hook
    end
    deskapp["CDWR Desk<br>Tauri app, installed from CI"]
    cliapp["cdwr agent<br>attend · status · logs · deploy · mirror · notify · exec · desk install"]
  end

  subgraph trees["Worktrees beside codeware-dev"]
    tq["codeware-queue<br>the attended session"]
    tn["codeware-cod-n<br>one per ticket"]
  end

  subgraph files["~/.cdwr/agent-queue"]
    f2["sessions/*.json · mirror · notify-level · github/ · logs/"]
    f3["the installed queue scripts"]
  end

  keychain["Keychain<br>the Linear app's items"]
  env["tools/cdwr/.env<br>GitHub App key, Supabase keys"]
  ssh["ssh agent-host<br>over Tailscale"]

  cc --- tq
  impl --- tn
  hook --- f2
  hook --- ssh
  cliapp --- ssh
  cliapp --- keychain
  cliapp --- env
```

| Part                 | What it does                                                                                                                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Attended session     | `cdwr agent attend [COD-n]` moves `codeware-queue` to `origin/main` and starts `/work-queue` there. Linear goes through the Linear app, and GitHub through the `codeware-agent` app, minted by a session hook.                                         |
| Session heartbeat    | A session file that says a session is alive and which ticket it holds. It is mirrored to the NUC, which then launches nothing for that session's ticket and plans other ready tickets beside it. Only a session with the app's identity registers one. |
| CDWR Desk            | Reads the Supabase tables and Linear, refetches when Realtime says a row changed, and sends commands through the `desk-command` function.                                                                                                              |
| Scheduler on the Mac | None by default. `cdwr agent install --scheduler` can add a launchd job, but the NUC is the scheduler host.                                                                                                                                            |

### The NUC

One Ubuntu box, reached only over the tailnet. Two containers run on it, and systemd timers do the upkeep around them.

```mermaid
flowchart TB
  subgraph nuc["NUC · cdwr-nuc, role agent-host"]
    direction TB
    ts["Tailscale SSH<br>tag:agent-host, user cdwr"]
    docker["Docker Engine"]
    upgrades["unattended-upgrades<br>reboot 04:00"]
    subgraph timers["systemd timers"]
      t1["self-deploy · every 5 min<br>newest green image on main"]
      t2["host installer · every 5 min<br>apps/agent-host/nuc at main"]
      t3["backup 03:30<br>agent-home tarball"]
      t4["network check · config · boot report"]
    end
    subgraph opt["/opt/cdwr-agent"]
      compose["compose.yaml"]
      dotenv[".env · Infisical machine identity"]
      imageenv["image.env · AGENT_IMAGE_TAG"]
    end
    subgraph c["Container cdwr-agent · ghcr.io/codeware-sthlm/cdwr-agent"]
      direction TB
      secrets["secrets.sh<br>Infisical login, exports /agent-queue"]
      entry["entrypoint.sh<br>keys to tmpfs, clone, install, to main"]
      loop["run loop<br>run.sh in steps of 10 min,<br>a run every hour as the fallback"]
      listen["cdwr agent listen<br>Realtime → SIGUSR1"]
      proxy["Linear MCP proxy<br>only the tools in linear-tools.txt"]
      sampler["sampler<br>host metrics, sessions, notices"]
      session["session-launch.sh → implement.sh → claude -p<br>as the user session, GitHub as the App"]
      chat["chat.sh → claude -p, read-only<br>one desk chat turn at a time per thread"]
      secrets --> entry --> loop
      entry --> listen
      entry --> proxy
      entry --> sampler
      listen -->|SIGUSR1| loop
      listen -->|a chat thread moves| chat
      loop -->|work waits, no live session| session
    end
    deskc["Container cdwr-desk<br>the Desk as a static site, on loopback<br>tailscale serve publishes it"]
    subgraph vols["Volumes"]
      v1["agent-home · ~/.cdwr/agent-queue"]
      v2["worktrees · /work"]
      v3["pnpm-store, session-pnpm-store"]
      v4["claude-home, session-claude-home"]
    end
    tmp["tmpfs /run/agent<br>app.pem · linear.key · app.env"]
  end

  docker --> c
  docker --> deskc
  compose --- c
  c --- vols
  entry --- tmp
  t3 --- v1
  t1 --> imageenv
```

| Part       | What it does                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Secrets    | The NUC holds only the Infisical identity. The container reads `/agent-queue` at start: the GitHub App, the Linear key, the Claude OAuth token, the Supabase keys, the Sentry DSN, the Slack webhook, and the production tokens the desk and the platform step write and read with (Fly, Infisical, the Supabase and platform databases, the Sentry API). A rotation takes a `docker compose restart`. |
| Two users  | The queue's own work runs as `agent` and holds the key secrets. Every claude run starts as `session` through `session-launch.sh`, which cannot read them.                                                                                                                                                                                                                                              |
| Waking     | The listener subscribes to `issue_events`, `github_events` and new desk commands. It signals the loop 15 seconds after the first event, at most once a minute. Without a live listener the loop runs every 10 minutes. It also starts `chat.sh` for a desk chat thread whose row moves, outside the loop.                                                                                              |
| Updating   | The self-deploy timer pulls the newest green image on main, pauses the queue until it is quiet, restarts the container and rolls back when the first run is unhealthy. `cdwr agent deploy --host agent-host` is the manual route.                                                                                                                                                                      |
| Host files | The installer timer applies the scripts and units in `apps/agent-host/nuc` from main, through one root-owned script. A change to what it installs always waits for Håkan's merge.                                                                                                                                                                                                                      |

## Flows

### A ticket, from label to merge

```mermaid
sequenceDiagram
  autonumber
  actor H as Håkan
  participant L as Linear
  participant S as Supabase
  participant N as NUC run loop
  participant C as Claude session
  participant G as GitHub

  H->>L: set agent:ready
  L-->>S: webhook → issue_events
  S-->>N: Realtime wakes the loop
  N->>C: plan-only run
  C->>L: plan in the description, "Agent: plan approved", agent:planned
  S-->>N: wake
  N->>C: implement-only loop (lock free, not usage-held)
  C->>L: agent:working, claim, Status table
  C->>G: commits and PR as codeware-agent
  C->>L: Next: Waiting: copilot
  N->>G: requests the Copilot review
  G-->>S: webhook → github_events
  C->>C: wait.sh --loop takes the resolved park
  C->>G: fix or dismiss each thread, push
  G-->>S: check_suite completed
  C->>C: wait.sh --loop takes it again after CI
  C->>L: agent:review, "Agent: PR ready" with the hand-off checklist
  alt the guard allows it
    N->>G: enqueue in the merge queue
  else main's ruleset asks for Håkan's review
    H->>G: approve
    N->>G: enqueue in the merge queue
  else a held path or a widened capability
    N-->>H: Slack notice (action)
    H->>G: review, approve, merge
  end
  G-->>S: pull_request merged
  S-->>N: wake
  G->>L: Closes COD-n → Done
  G->>G: Actions deploy the affected apps
  N->>G: reads the deploy
  opt the watch merged it
    N->>N: probes the apps' health, reads new Sentry issues, reverts on a failed probe
  end
  N-->>H: notice with the unticked hand-offs
```

A ticket whose report says **Ask me before implementing** stops after planning at an `Agent: plan ready` gate with `agent:needs-input` until Håkan answers in Linear. A question only Håkan can answer is a gate too.

In an attended session on the Mac the same steps run in one go, with the gates answered in Linear while the session moves on to the next ticket. The NUC sees that session through its mirrored heartbeat file: it launches nothing for the ticket that session holds, and while the session is busy, nothing but an answer on a merged ticket. While the session waits, the NUC may work other tickets, and the claim line decides who has one.

### What one run decides

```mermaid
flowchart TD
  tick["Tick: SIGUSR1 from the listener,<br>or the hourly fallback<br>(every 10 min without the listener)"] --> cmds["Apply pending desk commands"]
  cmds --> paused{"paused?"}
  paused -->|yes| ok["platform step, backup, sweep,<br>check in ok, stop"]
  paused -->|no| lock{"lock held by a live run?"}
  lock -->|yes| skip["stop"]
  lock -->|no| watch["Watch the PRs of agent-labelled tickets<br>Copilot request, guard merge,<br>deploy read, notices"]
  watch --> housekeeping["Close finished split parents,<br>label ready split parts,<br>promote approved plans,<br>read Renovate PRs"]
  housekeeping --> linearok{"Linear tools answer?"}
  linearok -->|no| nolinear["record no Linear tools,<br>one notice"]
  linearok -->|yes| pick["Compute the pick (watch.jq):<br>parked wait resolved · working · answered ·<br>review feedback · new agent:ready"]
  pick --> plan{"a new agent:ready ticket?"}
  plan -->|"yes, and no /work-queue session alive"| planrun["plan-only claude run<br>writes the plan, asks in Linear"]
  plan -->|no| launch
  planrun --> launch{"approved or answered work no live session holds,<br>lock free, not usage-held?"}
  launch -->|yes| implement["implement.sh<br>implement-only loop, as the GitHub App"]
  launch -->|no| idle["idle"]
  implement --> rec
  idle --> daily{"a daily or weekly job due?"}
  daily -->|yes| jobs["Sentry triage · /suggest-improvement<br>after 06:00 · /review-backlog · weekly /devlog-draft · weekly /refine-backlog"]
  daily -->|no| rec
  jobs --> rec
  rec["runs.jsonl · telemetry rows · queue_state<br>Sentry check-in"]
```

The platform step starts detached on every tick, a paused one included, and on every 10-minute step between runs. The nightly backup and the daily sweep start at the first tick after 02:00 and 03:00, once a day.

### How the NUC keeps out of your session's way

```mermaid
sequenceDiagram
  actor H as Håkan
  participant M as Mac session
  participant K as Session hook
  participant N as NUC run loop

  H->>M: cdwr agent attend
  M->>K: session start hooks
  K->>K: ~/.cdwr/agent-queue/sessions/id.json
  loop every state change, at least once a minute
    K->>N: ssh the file into the container
  end
  N->>N: a file from another host is alive while its heartbeat is fresh
  Note over N: launches nothing for your ticket,<br>and only merged-ticket answers while you work
  H->>M: quits
  K->>N: file says ended
  Note over N: launches again when work waits
```

## What only a person does

| Action                                     | Where                                                        | Effect                                                                                             |
| ------------------------------------------ | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Set `agent:ready` on a ticket              | Linear                                                       | The ticket enters the queue. A split's next part is labelled by the scheduler once it is unblocked |
| Answer a gate or a question                | Linear comment                                               | The ticket resumes at the next run or session                                                      |
| Approve and merge a held PR                | GitHub                                                       | Linear closes the ticket, and the merge notice lists the hand-offs                                 |
| Drop a hand-off item                       | Drop on the desk, or a `drop:` reply to the PR-ready comment | The scheduler strikes it through; the desk and the merge notice stop counting it                   |
| Accept or discard a daily suggestion       | Linear: `agent:ready`, or cancel with one word               | Queued, or recorded as taste for later runs                                                        |
| Start attended work                        | `cdwr agent attend [COD-n]`                                  | `codeware-queue` to main, `/work-queue` in the terminal                                            |
| Hold or release the schedule               | `cdwr agent pause` and `resume`, or the desk                 | Per host: the loop still ticks and checks in, starts nothing                                       |
| Set the PR limit, the plan hold or a guard | The desk                                                     | Written through the `desk-command` function                                                        |
| Update the NUC                             | Nothing: the self-deploy timer. By hand, `cdwr agent deploy` | A new image tag, a restart, and a rollback when the first run is unhealthy                         |
| Mirror the Mac's sessions                  | `cdwr agent mirror set --host agent-host`, once              | The NUC sees attended sessions                                                                     |
| See the state                              | `cdwr agent status [--host agent-host]`, the desk            | Queue view, attended line, suggestions, listener, watched PRs                                      |
| Read a log                                 | `cdwr agent logs [--run] [--host …]`                         | Scheduler log or the latest run, local or over ssh                                                 |
| Set what reaches Mac, phone and Slack      | The desk: Settings › Notifications                           | A switch per notice kind and channel, and the Slack mute                                           |
| Rotate a secret                            | Infisical `/agent-queue`, then `docker compose restart`      | The container re-reads at start                                                                    |
| Deploy a webhook function                  | `supabase functions deploy …`                                | Linear or GitHub events reach the tables again                                                     |
| Install the desk app                       | `cdwr agent desk install`                                    | Newest CI build into `/Applications`                                                               |

## Where state lives

| State                               | Lives in                                                           | Read by                                                  |
| ----------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------- |
| What a ticket waits on, plan, claim | The Linear ticket: labels, description, comments                   | Every session and run                                    |
| Whether a session is alive          | `~/.cdwr/agent-queue/sessions/*.json`, mirrored                    | The NUC's run loop, an attended session's `wait.sh`      |
| What the PR watch last sent         | `watch.json` in the queue home                                     | `run.sh`, `cdwr agent status`                            |
| Plan usage windows                  | `plan-windows.json` in the queue home, written each tick           | `plan_hold` in `watch.jq`, `usage_hold` in `lib.sh`      |
| Plan hold thresholds                | `plan-hold.json` in the queue home                                 | `plan_hold`, set by the desk's `plan-hold`               |
| Run history, queue view, attended   | Supabase `runs`, `queue_state`; `runs.jsonl` locally               | The desk, `status`, the suggestion run                   |
| Tenant and site state               | Supabase `tenant_state`                                            | The desk's platform pages                                |
| Desk commands                       | Supabase `desk_commands`, through the `desk-command` function      | The scheduler, at the start of each tick                 |
| Notices                             | The notify spool, then Supabase `notices`                          | The container's forwarder, which posts to Slack          |
| Listener health                     | `listener.json` in the queue home                                  | The loop's sleep, `status`                               |
| Linear key                          | The Linear app's Keychain items on the Mac, tmpfs `/run/agent`     | The `lib.sh` header helper, the Linear proxy             |
| GitHub App key                      | A `.pem` outside every checkout, tmpfs in the container            | `github-app.sh`                                          |
| Container secrets                   | Infisical project `agent-host`, folder `/agent-queue`              | `secrets.sh` at start                                    |
| The scripts that run unattended     | `/opt/agent-queue` in the image, copied to the queue home at start | Replaced by a deploy; `install` does the same on the Mac |
