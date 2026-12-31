# Merging and the guard

When the watch merges an agent PR itself, what holds it back, the production steps the queue applies after it, and the requests it leaves for Håkan.

What Håkan adds to the guard from the desk is in [Guard config](README.md#guard-config). Dropping an open hand-off or Apply list item is on [Drop an item](DROP.md).

## Merging on its own

The watch also merges an agent PR itself (COD-853), with the same enqueue as the desk's Merge button. It does so only when `merge_verdict` in `guard.jq` agrees, on its own reads:

- The PR passes `desk_verdict`.
- The ticket is `agent:review`.
- Its newest `**Agent: PR ready**` comment has a `Code review:` line and says `Merge: merging on its own`.
- No human comment is newer than that comment, and the report has no `**Ask me before merging**` line.
- The comment's Apply list has no `secret-*` item that isn't struck through, so a secret write always waits for Håkan's merge.
- Its `Before the merge, Håkan:` block has no open item. A step due before the merge (an upload a deploy reads, a migration test) holds the merge with `N hand-off(s) before the merge`. A tick in Linear, or Done on the desk ([Tick an item done](DROP.md#tick-an-item-done)), clears a step, and the last one releases the hold: the Merge line's `Merge: held: N hand-off(s) before the merge`, exactly, then counts as the session's consent to merge on its own. Every other check still applies, and any other `Merge: held: …` line stays held. Those items ride on the PR's row of the queue view (`before`), so the `Attended:` line reads `COD-123 PR (2 before merge)` and the desk lists them above Merge.
- The PR's complete file list matches no glob in `hold-paths.txt`. The watch reads the installed copy, beside `guard.jq`, so a PR can't change the list for itself, and the list holds itself.
- The ticket is not parked on a wait, since a session is then mid-round on it.
- Håkan's approval is not missing: main's ruleset requires his review for some paths (see the next section), and the desk's Waiting on you row says so.

The session writes that Merge line from the second line `review-diff.sh` prints, judged by the `hold-paths.txt` on `origin/main`, never the branch's own copy. The watch reads a ticket's newest 50 comments, so the check for a newer human comment holds on a long ticket too. A `hold-paths.txt` line in another form than `<glob>  # <reason>` is an error that holds every merge, never a hold dropped unseen.

### Håkan's approval on GitHub

GitHub's review decision reads null for the kind of rule main's ruleset uses, so the watch does not use it. It holds the merge while the PR changes a matching file and the newest review by a person (never the app) is not an approval of the head commit.

That ruleset (the `pull_request` rule's `required_reviewers`) is the second layer, enforced by GitHub outside the queue's code, which a self-merged PR could loosen; `codeware-agent` is no bypass actor on main. Its few broad file patterns cover the lines of `hold-paths.txt` marked `kernel, ruleset:` (see [The guard](#the-guard)).

The watch reads main's branch rules once a run (`rules/branches/main`, `ruleset_gate` in `guard.jq`), whatever a PR's review decision says. It stores the PR's files those patterns match as `reviewPaths`, and whether the approval is still missing as `reviewNeeded`. The desk's row, keyed on `reviewNeeded` so it shows while checks still run, names the paths and links to the PR's Files tab, or says they could not be read.

- The merge refuses with `needs Håkan's approval on GitHub (<first path>, +N more)`.
- With the rules unread, or a PR with more changed files than one page, it refuses rather than pass unchecked (`main's branch rules were not read`, `too many changed files to check for Håkan's review`).
- When GitHub refuses the enqueue, the desk shows GitHub's own message.
- The approval releases only the ruleset, never the hold list: an approved PR on a held path still waits, and its row reads _Approved on GitHub, press Merge_.
- GitHub dismisses the approval on a new push.

### When the merge queue drops a PR

The watch enqueues at most twice per PR and never twice on one head.

- When the merge queue drops a PR it enqueued once for a cause a session can fix, it sends an `info` notice and retries once on a new head: a conflict goes through the conflict pick, failing checks through the `merge queue failed` pick.
- Any other reason (the queue cleared, a ruleset, a rollback) and a second drop send an `action` notice and hand the merge to Håkan.
- A PR-ready comment that says it merges on its own, but is refused for a lasting reason, sends one `action` notice per head (`held: <why>`).

### The deploy after the merge

After the merge, the watch reads the newest `fly-deployment.yml` push run for the merge commit (GitHub reports a run's newest attempt) and stores `deploy` on the entry:

| `deploy`     | Means                                                |
| ------------ | ---------------------------------------------------- |
| `success`    | the run deployed                                     |
| `failure`    | the run, or an image workflow, failed                |
| `skipped`    | the deploy guard's `is older than` warning           |
| `superseded` | cancelled for a newer merge's run                    |
| `unknown`    | nothing settled within 3 hours                       |
| `pending`    | an image workflow on the merge commit is not settled |

The image workflows (`*-image.yml`) on the merge commit count too, read from the same list of push runs. A failed one makes the deploy `failure` with the run named, with its url, in `deploy.failed`, and one still running holds the deploy `pending` (`unknown` after 3 hours, named in `deploy.pending`). CI, E2E and Chromatic on main do not count. A failed or skipped deploy is never masked by a running image build. The ticket keeps `agent:review` and the audit names the run.

The ticket keeps `agent:review` while the deploy is pending, and after `failure`, `skipped` or `unknown` (`queue_view.deployHold`), each of which is a `self-merge-deploy` gap in the audit.

The hold clears itself once a re-run goes green:

- For 7 days after the merge, the watch reads a `failure` or `unknown` deploy again at most every 10 minutes (`deploy_recheck` in `watch.jq`, `deploy.checkedAt`).
- A re-read that reads `success` writes one more `deploy` event, `deploy:<ticket>:<pr>:recovered`, and clean-up then clears `agent:review`. One that settles otherwise replaces the stored deploy without an event.
- A `skipped` deploy is not read again, since a re-run is skipped too.

A recheck that doesn't read `success` also lists the successful `fly-deployment.yml` push runs on main since the merge (`later_deploy` in `deploy-watch.sh`). When the earliest run whose commit contains the merge commit reads `success`, the hold ends too, with `deploy.via` naming that commit and run, and the `:recovered` event says it was a later deploy.

- Pre-deploy picks its apps from the last successful run on main (`nx-set-shas`), so the first successful run containing the merge deploys every app changed since before it. Only that run counts: when it was skipped, a newer green run built from its base may leave this merge's apps out.
- The later run is judged by its Fly Deployment alone, not its own image builds.
- When the merge commit's own deploy run succeeded and only an image build failed, no later deploy clears the hold, since none redeploys its apps.

- A recovered deploy gets no health or Sentry follow-up: the later commit's own merge has that.
- A manual `workflow_dispatch` never counts, since the runs list doesn't say whether it deployed production or every app, so after a redeploy Håkan still clears the label.

A failed image build is superseded instead once a later push run of the same workflow on main, on a commit that contains the merge commit, finished green (`later_builds` in `deploy-watch.sh`, `builds_state` in `watch.jq`): that image holds this code too, and re-running the failed run would only rebuild the old commit.

- It is looked up on every read of a deploy whose image build failed and whose own Fly Deployment run finished, first read and recheck alike.
- The run moves to `deploy.superseded` with `by` naming the later commit. With the merge commit's own deploy green the deploy reads `success`, so the hold clears as above, and the deploy keeps its health and Sentry follow-up: its own deploy is the one that ran.
- A later run still going turns the failure `pending` (`unknown` after 3 hours) with `by` set. A recheck keeps the stored state and takes that pending list, and the audit gap says to wait for the run.
- A list that can't be read or more than 100 runs since the merge leave the failure standing. A run on a commit it can't tell about is passed over.
- A failed Fly Deployment is never superseded this way: a production deploy failure holds until a person looks.

The deploy job stops after 30 minutes (`timeout-minutes`), so a hung flyctl reads as `failure` instead of running into GitHub's 6-hour limit, and the built images stay 7 days, so a failed-only re-run in that week still finds them.

### The health check and the revert

Once a self-merged deploy settles on `success` or `failure` (a failed deploy can leave a half-swapped app), the watch probes the apps it reached, once (`health_due` in `watch.jq`, `deploy_followup` in `deploy-watch.sh`).

`cdwr agent deploy-health <sha> --check health` lists the production `cdwr-*` apps with a machine whose `GIT_SHA` is the merge commit, and GETs each one's health path from its `fly.toml` (default `/api/health`, 10 s). An app that fails is probed again 60 s later, and only an app that fails both counts, as the `down` rule does. `run.sh` names `FLY_API_TOKEN` on the command's own command line, as for the platform step, under a 3-minute deadline (`AGENT_QUEUE_HEALTH_DEADLINE`).

The result is stored as `deploy.health`:

| `deploy.health` | Means                                                       |
| --------------- | ----------------------------------------------------------- |
| `ok`            | every app passed                                            |
| `failed`        | with the apps that failed both probes                       |
| `superseded`    | no app runs the commit any more, a newer deploy replaced it |
| `unread`        | no token, a Fly read failed, a timeout                      |

Only `failed` acts; `unread` is one warn. A recheck that recovers keeps the health it had.

A failed health check opens one revert PR per merge commit (`open_revert`, recorded as `revert` on the entry):

1. The merge queue rebases, so the PR's commits sit on main as a straight run ending at the merge commit. The revert checks that the run is the PR's commit count long, has no merge commit and touches exactly the PR's files, then reverts it as one `revert(repo):` commit.
2. It works in a scratch worktree from `origin/main` under `revert/<sha7>` in the queue home, never the checkout's own tree, removed afterwards.
3. It pushes `revert-<ticket>-<sha7>` and opens the PR as the app, with the ticket's url in the body and no `Closes`. Linear attaches it to the ticket, and the watch keeps watching the ticket's own PR.
4. It sends an `action` notice either way: with the revert PR, or with why none was opened (a revert that doesn't apply cleanly, commits on main that aren't the PR's, no GitHub app).

Each run reads the revert PR until it is enqueued, merged or closed, and enqueues it once when `revert_verdict` in `guard.jq` says ok:

- `desk_verdict` passes (open, mergeable, CI green, no unresolved thread, Håkan's approval where the ruleset wants it).
- The head is the branch and the commit the watch pushed, and it is one commit.
- No person requested changes.
- Its files are among the reverted merge's, and none matches a hold glob of the file or the desk.

It skips the ticket's checks (the PR-ready comment, **Ask me before merging**, Håkan's comments): the PR only undoes a merge the watch made. A refused enqueue is not retried (`revert.autoMerge.ok`), and the PR waits for Håkan. The ticket keeps `agent:review` until he clears it.

### New Sentry issues

For the hour after the health read, each run also reads the Sentry issues first seen in the merge commit's release (`--check sentry`, `sentry_due`): the releases whose version ends in `+<sha7>`, then their unresolved `error` and `fatal` issues with that `firstRelease`.

Each new issue sends one `action` notice with its short id, the ticket, the PR and its url, never its title, and never reverts; the keys told are kept in `deploy.sentry.seen`. Without `PLATFORM_SENTRY_AUTH_TOKEN` and `PLATFORM_SENTRY_ORG` it stores `deploy.sentry: "not configured"` and stops asking.

### Where the merge is live

After any merge, the watch also reads where the merge commit is live (`cdwr agent deployed`, `live_read` in `deploy-watch.sh`, `live_due` in `watch.jq`) at most every 10 minutes for 7 days, until every target reads `live` or `not affected`. It stores it as `live` (`at`, `done`, `targets`) on the entry in `queue_state.watch`, which the desk's ticket pane shows.

`run.sh` names `AGENT_SUPABASE_URL` and `AGENT_SUPABASE_ANON_KEY` on the command's own command line, under a 2-minute deadline (`AGENT_QUEUE_LIVE_DEADLINE`). A failed read is one note and an hourly warn row, and keeps the last `live`.

## The guard

The kernel. `hold-paths.txt` holds the product-security paths and, marked `kernel` in the reason, the guard itself:

| Path                                                | What it is                                                                                                                                     |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `guard.jq`                                          | the merge rule and the helpers it reads; `watch.jq` includes it, so a caller includes both, guard last, because jq does not re-export includes |
| `hold-paths.txt`                                    | the hold list                                                                                                                                  |
| `capabilities.sh`, `capabilities.jq`                | the capability diff                                                                                                                            |
| `guard-config.sh`                                   | the desk's holds                                                                                                                               |
| `implement.sh`                                      | what an implement run may do                                                                                                                   |
| `chat.sh`, `chat.jq`                                | what a desk chat turn may do, and which cards it may put on the desk                                                                           |
| `github-app.sh`                                     | the app token                                                                                                                                  |
| `lib.sh`                                            | the claude launch and the credentials                                                                                                          |
| `linear-tools.txt`                                  | the Linear tools a session may call                                                                                                            |
| `session-start.sh`, `session-hook.sh`               | they run as every session's hook                                                                                                               |
| `session-github.sh`                                 | an attended session's app token                                                                                                                |
| `telemetry.sh`                                      | sourced by `implement.sh` and the session hook                                                                                                 |
| `force-push.sh`, `gh-review.sh`, `linear-upload.sh` | the only force push, GraphQL and upload an implement run may make                                                                              |
| `gh-get.sh`                                         | the only GitHub REST read with a query string a session may make                                                                               |
| `supabase/migrations/**`                            | one-way on the queue's database                                                                                                                |
| `supabase/functions/**`                             | the desk's command token and webhook checks                                                                                                    |
| `apps/agent-host/**`                                | the image, its secrets and the NUC's installer and units                                                                                       |
| `.github/workflows/**`, `packages/*-action/**`      | CI and the production deploy, with their secrets                                                                                               |
| `.claude/settings*.json`, `.claude/hooks/**`        | the sessions' permissions and hooks                                                                                                            |
| `.mcp.json`                                         | the MCP servers every session runs                                                                                                             |

An implement run may edit `.claude/skills/**` and `.claude/agents/**` in a ticket worktree and never `.claude/settings*.json` or `.claude/hooks/**`: those are in its DENY list, which wins over any allow.

### What the ruleset covers

The rest of the queue directory, `run.sh` (which enqueues the merge) and `watch.jq` included, and `.claude/skills/**` and `.claude/agents/**` are on no hold line. The watch merges them on its own once green and once Håkan approves on GitHub, since the ruleset's `tools/cdwr/agent-queue/**` and `.claude/**` cover them. `review-diff.sh` says so on the Merge line (`Merge: merging on its own once Håkan approves on GitHub: <path>`).

Main's ruleset covers the lines whose reason starts with `kernel, ruleset:`, the files that decide what the agent may do, with six broad patterns rather than the globs themselves: `tools/cdwr/agent-queue/**`, `apps/agent-host/**`, `.claude/**`, `packages/fly-deployment-action/**` and two workflow files. GitHub requires Håkan's review under those patterns and nowhere else, so his own PRs on any other held path go through the merge queue as usual, and the other globs hold agent PRs through the queue alone (COD-936, COD-942). A reason that starts with `kernel` or `ruleset` in any other spelling fails the whole list, so a misspelt mark can't drop a glob from the ruleset unseen.

What rests on the queue's code alone:

- A self-merged change to `run.sh` or `watch.jq` could skip `merge_verdict`.
- GitHub still asks Håkan's review for a PR that changes a file under a ruleset glob, but not for a rename out of one or a deletion, which `merge_verdict` alone refuses.
- `apply.sh` (sourced by `run.sh`) applies the Apply list with the queue's credentials, and imports cdwr's docs into production ([The docs import](TICK.md#the-docs-import)).

So the soft rules (a newer comment by Håkan, **Ask me before merging**, a secret Apply item), renames and deletions rest on the queue's code alone, a gap Håkan accepted (COD-922). So does every hold glob no ruleset pattern covers: the other workflows and actions, `.mcp.json` and the product-security paths (COD-936).

### The capability diff

A change can widen what the agent may do outside any held path (a skill's or agent's tool list, `run.sh`'s and `triage.sh`'s allow lists and budgets), so the merge also reads the capability diff.

`capabilities.sh` (kernel, with its rules in `capabilities.jq`) reads, at two refs and with nothing checked out, the sources that grant a capability:

- `.claude/settings*.json` and `.mcp.json`
- skill and agent tool lists
- the claude invocations, `DENY` and budget defaults in `implement.sh`, `chat.sh`, `run.sh` and the files it sources (`triage.sh`, `apply.sh`, `daily.sh`, `desk.sh` and `platform.sh`)
- the tool definitions in `lib.sh`, and `linear-tools.txt`
- workflow `permissions:` and `pull_request_target`
- `apps/agent-host/**` (sudoers and the Dockerfile `USER` typed, any other change there counted)

It prints `{widened, narrowed, unchanged}`, and fails closed: a source it can't read is `widened: unreadable <path>`, a change it doesn't type is widened, and a script error prints nothing. Infisical identity scopes live outside git, so no PR changes them.

For an open `agent:review` PR, `watch_prs` fetches the head into the scheduler's checkout, checks it is the oid GitHub reported, and runs the installed `capabilities.sh` against the merge base, caching the result per head in `caps/` in the queue home (`pr_capabilities`). `merge_verdict` holds a widening PR (`widens the agent's capabilities: <first>, +N more`), and an unread diff (`the capability diff was not read`, retried next run), after the hold-path check.

`review-diff.sh` prints the same verdict as its third line, `Capabilities: …`, writes the full diff to `capabilities.json` beside the review diff, and makes the Merge line held when the diff widens or was not read. CI's `capabilities` job shows the diff in the job summary from main's copy of the script, information only.

### Ruleset drift

Each tick checks that the ruleset's patterns cover every ruleset line (`ruleset_drift` in `guard.jq`, `ruleset_drift_note` in `run.sh`). A pattern covers a glob when it matches every path the glob can (`ruleset_covers`, tried on the glob with its wildcards filled shortest and longest), so `.claude/**` covers `.claude/settings*.json` and a broad pattern is no drift.

- It writes `ruleset-drift.json` in the queue home.
- It sends one `action` notice per distinct gap (`main's ruleset does not cover these ruleset lines of the hold list: …`).
- `cdwr agent status` shows a `ruleset` row, `covers the ruleset lines of the hold list` or the globs it lacks.
- A tick that can't read the rules or the hold list writes it as unread, so the row warns instead of showing an older result.

Nothing is pasted into the ruleset after a hold-list change: a new `kernel, ruleset:` line under the six patterns is covered already, and one outside them shows as a gap. `guard.jq.spec.ts` pins the six patterns ("the live ruleset").

## Apply list

A PR that needs production steps after it merges lists them in its `**Agent: PR ready**` comment, under the hand-off checklist, as an `Apply list:` block. The scheduler applies them after the merge, so Håkan doesn't. The block is checkbox lines:

```
Apply list:
- [ ] restart cdwr-cms
- [ ] scale cdwr-cms 2 after-deploy
- [ ] supabase-migration tools/cdwr/agent-queue/supabase/migrations/20261120120000_x.sql
- [ ] deploy-workflow cms production
- [ ] agent-deploy
```

The header is `Apply list:`, bold or plain. Blank lines are skipped and any other line ends the block.

The scheduler edits the comment in place and writes the outcome after `·`:

- A ticked box is `applied <time>` or a note such as `already 2`.
- An unticked item with `refused: <why>` was not applied.
- `~~item~~` is dropped (see [Drop an item](DROP.md)).
- An item with no outcome is pending.

An item that is neither ticked nor dropped is open, and counts as waiting on the desk: a merged ticket stays there until its list is applied, refused items too.

A refused item stops the list: the items after it wait until a Retry apply on the desk or a drop. A retry resets the refused item to pending and runs the list from it again through the same path, so the item gets its own dry run and guard verdict. A list is retried at most 3 times; a second refusal stops it again.

### Kinds

Each line is a kind and its arguments. The patterns are closed, and they are the security boundary. Any other kind, a wrong argument count or an argument that fails its pattern makes the whole list invalid, and nothing from it is applied.

| Kind                 | Arguments                                   | Rule and credential                                                                                                                                                                                                                                                                   |
| -------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `restart`            | `<app>`                                     | `cdwr-cms` or `cdwr-(cms\|headless)-<slug>`. `DESK_FLY_TOKEN`.                                                                                                                                                                                                                        |
| `scale`              | `<app> <count>`                             | App as above, count 1 to 4. `DESK_FLY_TOKEN`.                                                                                                                                                                                                                                         |
| `deploy-workflow`    | `<project> production`                      | A project in `release.groups.apps.projects` of `nx.json`, environment literally `production`. The GitHub App token, which needs Actions write.                                                                                                                                        |
| `supabase-migration` | `<file>`                                    | `tools/cdwr/agent-queue/supabase/migrations/<14 digits>_<name>.sql`, and the PR must add it. `DESK_SUPABASE_DB_URL`: a role that may run DDL in `public` only. The `public.applied_migrations` ledger records what ran.                                                               |
| `supabase-function`  | `<name>`                                    | A real folder (not a symlink) under `tools/cdwr/agent-queue/supabase/functions/`, never `_shared`. Deployed from the merge commit by `cdwr agent supabase-function`. `DESK_SUPABASE_ACCESS_TOKEN`: a scoped Supabase token for edge functions only.                                   |
| `agent-deploy`       | none                                        | No credential. Waits for the self-deploy's `deploy.json` to reach phase `ok` on the merge sha or newer. Refused as `no self-deploy on this host` when there is no `deploy.json`.                                                                                                      |
| `secret-copy`        | `<env> <folder> <from> <to>`                | Copies one Infisical secret to a new key in the same folder, never over an existing value (the same value ticks as `already copied`). `cdwr infisical copy-secret`. `DESK_INFISICAL_*`.                                                                                               |
| `secret-rewrite`     | `<env> <folder> <key> host=… port=… user=…` | Changes only the host, port or user of a url secret; the password and the rest stay byte for byte, and a rewrite that would change the password is refused. `cdwr infisical rewrite-url`. `DESK_INFISICAL_*`.                                                                         |
| `secret-set`         | `<env> <folder> <key> <value>`              | Sets a non-secret config value the PR states: a whole number, `true`/`false`, or an `https://` url without credentials. A key ending in `_SECRET`, `_PASSWORD`, `_TOKEN` or `_KEY` is refused. `cdwr infisical set-config`. `DESK_INFISICAL_*`.                                       |
| `nuc-install`        | none                                        | No credential. Waits for the host's `nuc-apply.json` to read phase `ok` with a `main` that contains the merge sha. Refused as `nuc-apply of <sha>: failed`, or as `no nuc-apply on this host` when there is no `nuc-apply.json`. See [Host installer](SELF-DEPLOY.md#host-installer). |

Every file under `supabase/functions/**` is a kernel hold, so a function change reaches main only through Håkan's review, and deploying the merge commit's code is no wider than the merge. Two checks keep it that way. A function is refused `the function changed after the merge` when its folder or `_shared` at HEAD differ from the merge commit, so the deployed code is the merged code. A list is invalid (`<spec>: PR <n> did not touch it`) when the merged PR changed nothing under `functions/<name>/` or `functions/_shared/`, so a list can only deploy a function its PR changed. Kernel functions (`desk-command`, `github-webhook`, `linear-webhook` and the like) may therefore be deployed this way.

A trailing `after-deploy` makes an item wait for the `fly-deployment.yml` run on the merge commit. A failed run refuses it as `production deploy failed`; 3 hours without a run refuses it too.

### How the scheduler applies it

The list is a snapshot taken when the merge is first seen: the watch stores it as `apply` in `watch.json`, with the merge commit. Only the agent's own PR-ready comment counts, and later edits to it add nothing.

1. The scheduler applies the items in order. Each one goes through `desk_cdwr` as a dry run first, then the real call, as the desk's commands do.
2. Each outcome is saved to `watch.json` before the next item runs, and nothing more runs when that save fails.
3. It stops at the first failure and sends one `action` notice.

- An item whose credential is missing is refused as `no <VAR> on <host>`, and a migration whose file on main no longer reads as it was merged is refused too.
- A tick Linear did not take is tried again on the next run, never the item.
- A refused item stops the list until a Retry apply on the desk (at most 3 times): the list is read once, at the merge, so a later edit of the comment (a deleted outcome, an item struck through) changes nothing the scheduler does, and what is left is Håkan's. Fix the cause, then Retry apply on the desk, or do it by hand and drop the item on the ticket's PR-ready comment.
- While a list is open, the merge notice names it in place of the plain hand-off notice.

Before posting the comment, the session runs `cdwr agent apply-list check --body <file>`, which validates the block by the same rules and says which line is wrong.

### Secret items

The three `secret-*` kinds (COD-852) write to Infisical with the NUC's desk identity, which has production write. Whether it may also read and write `preview` is part of the hand-off check of its role. Until that is confirmed a `preview` item fails at the dry run and stops the list, so a session posts `preview` items only once this page says the role covers it. `preview` stays in the vocabulary because the Done-when replay runs it as Håkan.

The vocabulary is the narrowing:

- `<env>` is `production` or `preview` (never `development`).
- `<folder>` is `/apps/<app>` or `/tenants/<slug>/apps/<app>` (never `/agent-queue`, where the desk's own credentials live).
- Keys match `[A-Z][A-Z0-9_]*`, and `DEPLOY_ENABLED` and `SITE_GATE_PASSWORD` belong to other commands.

`apply.sh` (sourced by `run.sh`) re-checks every pattern before the call, whatever the session checked. No value ever leaves the command:

- The dry-run json carries the environment, folder, key and the state (`absent`, `same`, `different`) with a url's host and port.
- The outcome names keys, folders and shape (`host a → b, port 5432 → 6543`).
- Errors are scrubbed of every value the command read or wrote.

If Infisical's plan offers path conditions on a role, Håkan narrows the identity to `/apps/**` and `/tenants/**` in production and preview; until then the vocabulary is the only narrowing. A new credential (a password nobody holds yet) is never derived: creating it stays Håkan's.

## Requests

When the agent needs Håkan to do something that is not a question, a hand-off or a gate (label a ticket, start an attended session, a manual step), it posts a `**Agent: request**` comment in a fixed form, so the desk lists it under Waiting on you:

```md
**Agent: request** <why, one line>

Requests:

- [ ] label COD-918 agent:ready · edits .claude/, an implement-only run can't
- [ ] attend COD-918 · the same reason
- [ ] do <a manual step> · <reason>
```

The kinds are closed: `label COD-n agent:<x>`, `attend COD-n` and `do <text>`. `requests` in `watch.jq` reads them on every run from the agent tickets and the wider tree read (25 comments a ticket), and keeps no state of its own.

### When an item clears

An item clears from what Linear shows:

| Item     | Clears when                                                                                                                                                                                                                                                                                        |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`  | the target carries the label, or `agent:working` or `agent:review`, or is closed                                                                                                                                                                                                                   |
| `attend` | the target is `agent:working` with a claim, `agent:review`, or closed                                                                                                                                                                                                                              |
| `do`     | a later comment by a person whose first line is `done` (every earlier `do` item) or `done: <number or text>` (that item of the newest request before it; an all-digit argument is the item number only). Such a single-line reply on a ticket with an earlier request is no merged-ticket comment. |
| any item | it is ticked `- [x]`, or the ticket is closed                                                                                                                                                                                                                                                      |

### In the view

The open items go to the view as `requests`, one entry a ticket: `ticket`, `title`, `at` and `why` of its newest request comment with open items, and `items` from all its request comments in comment order. Each item is `{ n, kind, target, label, action, reason, at }`: `label` the parsed `agent:x` or null, `n` the item's number in its comment, `at` that comment's time.

A failing `requests` step keeps the fresh audit and tree and carries only the previous view's requests. They are shown by `cdwr agent status` and as a `request` row on the desk, with a Label button for a `label … agent:ready` item. They never count toward the PR limit.

### Audit gaps

The audit adds two gaps:

- `request-unread`: the newest request has no item in the form above.
- `request-in-prose`: the agent's newest comment on an open ticket, when that is a plain `**Agent:**` reply or an `**Agent: note**`, may ask in prose. Every typed kind, future ones too, is never read.

How `request-in-prose` reads a comment:

- Fenced code, blockquotes and double-quoted text are ignored before matching, and code spans too for the phrases (a command counts inside a code span).
- It is read only from fixed markers: the phrases `please label|set|run|start|approve` and `start|open|need(s)|require(s)|use an attended session`, not after `n't` or `not` (a bare mention of attended sessions is no ask), and the commands `cdwr agent attend` and `label COD-n agent:`.
- A later reply by a person clears it.
- It is a candidate gap, so it sends no notice, is not in the `Gaps (n)` count and is judged by the daily review.
