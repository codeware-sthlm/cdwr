# cdwr

The Codeware developer CLI: deployments, databases, tenants, secrets, media and releases.

```sh
cdwr                      # the app
cdwr db backup --env production
cdwr fly info --json
cdwr tenant gate close --env preview --tenant demo --generate
cdwr tenant snapshot --definition <path> --json
cdwr <command> --help
```

## Install

```sh
pnpm cdwr setup           # links `cdwr` into ~/.local/bin and installs completion
pnpm cdwr doctor          # what is missing: binaries, credentials, PATH
```

Credentials live in `tools/cdwr/.env` (copy `.env.example`). `pnpm cdwr` works without the setup. Set up once per machine: the linked `cdwr` runs the code of the checkout you are standing in, and falls back to the one it was linked from.

Completion follows the checkout it was linked from, not the one you stand in. After every run the shim compares that checkout's `tools/cdwr/src` tree (`git rev-parse HEAD:tools/cdwr/src`) with the one recorded in `~/.cdwr/completion.json`, and rewrites the script in the background when it moved, so a new command or flag completes in the next new shell. A checkout behind it never writes it. `cdwr doctor` says which checkout it follows; run `cdwr setup` there, never elsewhere, since setup moves the link to wherever it runs.

## The app

A bare `cdwr` on a terminal opens a full-screen app: commands on the left, the selected command's
card on the right, and the run itself in the same pane: prompts, plan, log, result. Keys: `↑↓` move,
`⏎` run, `d` dry run, `/` filter, `?` keys, `esc` back, `q` quit. A long run scrolls: `↑↓` a row,
`u`/`d` a page, `g` top, `G` follows the end again. Only a bare `cdwr` opens it.
A command path alone, such as `cdwr db backup`, prompts in the terminal for what it needs, and so
does one with only global flags (`-d`, `-y`, `-v`); once an input is given it never prompts unless
`-i` is given. Without a terminal, or with `--json`, nothing is
drawn and nothing is asked.

## Every command

| Flag                  | Effect                                                  |
| --------------------- | ------------------------------------------------------- |
| `-d`, `--dry-run`     | Print the plan and stop. Safe on any command.           |
| `-y`, `--yes`         | Skip confirmations.                                     |
| `-j`, `--json`        | One JSON document on stdout, no prompts, no spinners.   |
| `-i`, `--interactive` | Ask for what is missing, even with inputs given.        |
| `-v`, `--verbose`     | Show more, such as the full error behind a failure.     |
| `-h`, `--help`        | Flags, what the command needs, and how dangerous it is. |

Every flag has a short alias, shown in `--help` next to the long form.

Flags come first; anything missing is asked for. An input is required unless it is optional or
declares a default, and an empty answer to a required prompt is refused rather than passed along. Without a terminal (CI, an agent) nothing is
asked, and a missing input is a usage error naming the flag. Exit codes: 0 ok, 1 failed, 2 usage, 130 cancelled.

Confirmation follows the command's danger level: read-only commands never ask, everything else
asks wherever it runs, and destructive ones also make you type the target's name on production.
A command prints its plan before asking, so the question is about what you have just read.
A run that is bound to ask but can't (inputs given without `-i`, or no terminal) and has neither
`--yes` nor `--dry-run` stops before it resolves its inputs or plans, with a usage error. That
includes a run that would have found nothing to do, so a script passes `--yes`. A run whose plan
raises the danger is still stopped only after the plan.
Commands that change something append to `~/.cdwr/history.jsonl`; `cdwr history` shows it. A command a script runs on a schedule sets `history: false` in its definition and stays out of it.
Remembered inputs (environment, app) live in `~/.cdwr/prefs.json`.

## Resetting a showcase

`cdwr tenant reset-showcase --env <environment> --tenant <showcase>` puts a showcase tenant back to
its definition in the registry, the same reset the cms runs each night at 03:30 Stockholm time:
everything a visitor left goes, whoever made it, and the definition's own documents are recreated.
The plan runs the reset and rolls it back, so it shows what the write would do, by collection;
`--dry-run` stops there. Otherwise it confirms as destructive, and on production you type the
tenant's name. Only the showcases in the registry are offered.

## Generating images

`cdwr media generate-images` is the only command that spends money: Replicate bills it per image.
It draws the shots of one set (`--set`, `cdwr-io` by default) into the gitignored
`.showcase-images/` and never uploads them, so you pick the keepers. cdwr-io's gallery examples
end up in Chromatic snapshots, and the other sets ship as bundled seed media.

## Docs sync

`cdwr docs sync --env <environment> --tenant <slug>` imports the repo's markdown docs into a
tenant's workspace, for its members to read under `/docs` once the docs pages ship (part 3 of the
docs work). The manifest, `docs.manifest.json` at
the repo root (`--manifest` names another, relative to the root), lists which markdown files go
where; the doc's path, title and order come from it and the files' front matter. How to write a
page and the manifest's fields: [Writing docs](../../libs/shared/util/docs/WRITING.md).

The plan is the real import, rolled back, so Payload has validated every doc before anything is
written. `--dry-run` stops there and prints what an apply would do: the docs to create, update (with
what changes) and delete, how many are left as they are, the images to upload, and a line per
warning. A hand-written doc at an imported path is a conflict: the run stops with nothing written,
and you move or delete that doc in the admin. A doc is deleted only when an earlier import wrote it
and the manifest no longer names it; any delete confirms as destructive. The import is idempotent:
running it again on the same commit changes nothing. Every imported doc is members-only.

```sh
pnpm cdwr docs sync --env production --tenant cdwr-io --dry-run
```

## A workspace's mail sender

`cdwr tenant mail --env <environment> --tenant <slug> --sender own --address <address> --name <name>`
sets the sender a workspace's own mail goes out from: its form mail and its tour signup mail,
whether its site is a cms tenant app or headless (headless forms post to the host cms). The
sender lives on the workspace in Payload, so the next mail uses it without a redeploy.
`--domain` defaults to the address's domain, and the address must be on it exactly: Brevo
authenticates each domain on its own, so a subdomain is refused. `--sender default` goes back to
the app's own sender (Platform Settings' email address and name) and keeps the stored values. The plan reads the current
sender and, for an own one, what Brevo needs first: authenticate the domain, add its DNS records
(the Brevo code, DKIM on `brevo._domainkey`, DMARC) and add the sender. The write applies to the
next mail and the relay refuses an unauthenticated domain, so run `--dry-run`, do the Brevo steps,
then apply; the apply prints them again. Platform mail (signup, verify, password reset, idle
workspaces, statistics accounts) always keeps the app's sender.

We host no mailboxes, but we run the customer's DNS. `--mailbox google|microsoft|zoho|fastmail|improvmx|none`
names where the domain's mailboxes are, and the plan prints the domain's whole mail record set
instead of Brevo's DNS lines: the provider's MX and fixed DKIM or autodiscover records, one SPF
record holding the provider's include and `include:spf.brevo.com` for an own sender, and one
DMARC record at `p=none`. A value that differs per customer (a verification code, a DKIM key,
Microsoft's MX host) is never printed as a record; a note says where in the provider's admin it
is. Zoho is its EU data centre. `none` with an own sender prints Brevo's SPF and DMARC alone. With
`--sender default` the mailbox needs `--domain`. The records are a printout only: nothing writes
DNS, and a sender that is already the one wanted still prints them and skips the write.
`--dry-run --json` holds them under `records`.

```sh
pnpm cdwr tenant mail --env production --tenant moon --sender own --address info@moon.se --name Moon --mailbox google --dry-run
```

## Retiring a workspace

The admin refuses to delete a deployed workspace, and its deployment name can't be changed once
set. `cdwr tenant retire --env <environment> --tenant <slug>` takes the deployment down, in order:
its `/tenants/<deployment>` folder in that environment's Infisical, so no deploy brings the apps
back, the workspace's Fly apps (none in development; on a preview only that pull request's), its Umami website and own team on
production, and last its deployment name and statistics ids, written with `overrideAccess` so the
field stays locked for everyone else. Each step is skipped when nothing is left of it, so a
half-retired workspace is finished by the same command and a second run has nothing to do. A failed
step stops the run and leaves the name set; run it again. On a preview the folder is shared by every
pull request, so it stays while another pull request still runs the deployment. The workspace
itself stays: delete it in the admin afterwards, and remove each domain's DNS record at the
registrar. Destructive, so it confirms; on production you type the workspace's slug.

## Statistics teams

`cdwr tenant stats-teams` moves every workspace that has a statistics website into its own Umami
team: it creates the team, stores its id as `statsTeamId`, adds the cms read key as a view-only
member and moves the website into the team. It needs an admin user's key as `PROVISION_API_KEY` in
`/integrations/umami` and checks that before anything else, also under `--dry-run`. Run
`--dry-run` first: it prints one line per workspace (`acme  create team · move website · add reader`
or `acme  ok`). Applying continues past a failing workspace, ends with a done / ok / failed
summary and exits non-zero if any failed. It is idempotent, so a rerun only does what is missing.

## Secrets sync

`cdwr tenant secrets-sync --env <env> (--tenant a,b | --all) [--app cms|headless] [--pull-request n] [--prune]`
pushes what the deploy would set from `/tenants/<tenant>/apps/<app>` as Fly secrets on the running
app, so a changed value needs one restart on the same image instead of a deploy. It prints names
only, never values. The digest `fly secrets list` prints is keyed by Fly and can't be compared with a
value, so the command can't tell which values differ: it pushes every secret in the folder, `added`
when the name is new on the app and `set` when it is already there, and each app it writes restarts
once (`<app>: push and restart once: …` in the plan). Fly makes a release and restarts each app it
writes, even when every staged value equals the live one; an app with nothing to write is left alone. A key stored with `env=true` is a Fly
env var, so it is
listed as `needs a deploy` and left alone. `--prune` removes names the folder no longer holds
(otherwise `prune-skipped`), but never `DEPLOY_OWNED_SECRETS` such as `DATABASE_URL`. Preview needs
`--pull-request`. Run `--dry-run` first; on production you type the tenant list.

## Statistics accounts

`cdwr tenant stats-accounts` compares each statistics team's members with the admins of its workspace.
Read-only by default: it prints one line per workspace (`acme  2 ok · stale bob@x.se · missing eve@x.se`),
where a member is `ok` when an admin of that workspace with a stored Umami account stands behind it,
`stale` when none does, and an admin with an account who is not in the team is `missing` (the next
action in the stats sheet adds them). It also reports orphan teams (named `cdwr-…`, recorded by no
workspace) and Umami users named like a workspace admin that the cms has no id for (`unlinked`);
those are never changed. The read key's user and the provisioning user are not counted as members.
`--prune` removes the stale members (`DELETE /api/teams/{team}/users/{user}`), and on production asks
for the name to be typed. It needs the admin `PROVISION_API_KEY`, like `stats-teams`. The `unlinked` check
reads Umami's user list, which refuses API keys, so it signs in with `UMAMI_ADMIN_USERNAME` and
`UMAMI_ADMIN_PASSWORD` (a user without 2FA) from `/integrations/umami`; without them it prints a note and skips that check.

## Infisical

`cdwr infisical tenants|data|analysis` read what Infisical holds for tenants and apps, with values
masked unless `--reveal` is given. A deployment ships when its folder holds `DEPLOY_ENABLED=true`
(`/apps/<app>` for a host, `/tenants/<t>/apps/<app>` for a tenant); `tenants` and `analysis` show
each folder as on, off or no flag, and `tenant provision` writes the flag for a new tenant. For the cms it also makes `/tenants/<deployment>/apps/cms` import `/tenants/<deployment>` and `/apps/cms` and adds the `CORS_URLS` (the tenant's `cors`-tagged secrets) and `UMAMI_API_KEY` references when absent, never overwriting one. In production it also gives the tenant its own Umami team (`cdwr-<deployment>`, id stored as `statsTeamId`, the read key added as a view-only member), then creates (or adopts, by domain, within that team) the tenant's Umami website in it (named after the cms's primary domain, else its Fly hostname; headless's when only headless is provisioned) and stores its id as `statsWebsiteId`, and gives it a share link stored as `statsShareId`, which the admin's statistics sheet links to; moving a legacy website out of another team needs an admin `PROVISION_API_KEY`, otherwise that part is a warning; without `PROVISION_API_KEY`, `API_KEY` and `UMAMI_URL` the step is skipped. A workspace from self-serve signup (status `pending`, listed first in the choice) is activated once its cms deployment has succeeded and `/api/health` answers; a failure or timeout leaves it pending and a second run finishes the job. `--no-wait` (or `-S`) skips the wait and the activation. Three more work on your own CLI session (`infisical login`, no
token involved) and the same core as the `dev-plugin:infisical-run` executor:

```sh
cdwr infisical session                     # is the CLI installed and logged in
cdwr infisical resolve --path=/apps/cms    # per key: inherited, vault, or vault over committed; values masked
cdwr infisical deploy-config -t moon -a cms # what the deploy pushes to a tenant app, key by key with its source; values masked
cdwr infisical cache --path=/apps/cms      # refresh apps/cms/.env.offline for OFFLINE=1; counts only, never values
```

Three commands let the agent host write derived or non-secret values at an app folder (production or
preview only, `/apps/<app>` or `/tenants/<slug>/apps/<app>`, never `DEPLOY_ENABLED` or
`SITE_GATE_PASSWORD`). None prints a value; they back the `secret-*` apply-list kinds:

```sh
cdwr infisical copy-secret -e production -f /apps/cms --from KEY_A --to KEY_B     # copy, never overwrite
cdwr infisical rewrite-url -e production -f /apps/cms --key KEY_A --host h --port 6543 --user u   # keeps the password
cdwr infisical set-config  -e production -f /apps/cms --key KEY_A --value 4        # number, true/false or https url
```

`--path` defaults to `/apps/cms`. `--app` names the app that runs when it reads another app's folder
(`--path=/apps/cms --app=headless` uses `apps/headless/.env.offline` and `.env`); it defaults to the path's app. `resolve` follows `OFFLINE` and `CI` as `nx dev` does. `cache`
writes a local file (mode 600, gitignored) so it asks first; `--dry-run` lists the folders it
would read and fetches no value. `nx dx:secrets <app>` runs it.

## Secrets

`cdwr secrets list` lists every key in both Infisical projects (codeware: production and preview;
agent-host: production only), folder by folder, through your own `infisical login`. A value is never
shown, only `set · <n> chars` or `empty`. Each row says what the key is for, when it expires and how
to rotate it. Expiry comes from the Fly token of that name (revoked tokens are ignored); a key the
catalog does not know reads `not in the catalog`, and the catalog is
`tools/cdwr/src/commands/secrets/catalog.ts`. One table per folder; a rotation by hand reads `by hand`
until `-v` or `--json` shows its steps.

```sh
cdwr secrets list                           # everything
cdwr secrets list --project agent-host      # one project (--project codeware|agent-host)
cdwr secrets list --env preview --json      # one environment (--env production|preview)
cdwr secrets list -v                        # adds the purpose and the full manual rotation steps
```

## Seeing a site

`cdwr tenant snapshot` screenshots a running site: every page of a site definition (or `--routes`),
in each theme, colour scheme and screen size, into a gitignored `.site-snapshots/`. It changes
nothing on the site and needs no credentials, only the site answering at `--url` (the dev server by
default).

It asks the way a visitor does: the theme through the theme cookie, the scheme through the system
preference. A theme the site does not offer, or a scheme it locks, is reported as skipped rather
than saved under a name that claims otherwise. With `--json`, each shot carries its path, the page's
HTTP status and any console errors, which is what an agent reads first after changing something.

A gated site shows every visitor its gate page. `--gate-password` (the site's `SITE_GATE_PASSWORD`)
sends the cookie an invited visitor would have, minted with the same signing the site checks and
valid for an hour, so the password itself is never sent.

`cdwr tenant audit` looks at the same pages before a site opens. Per page: the HTTP status, console
errors, every request the page made that answered 400 or worse (method, URL and status, since
Chrome's `Failed to load resource` text names no URL), axe violations with the selectors of up to 5
failing elements each, and every same-site link that
answers 400 or worse. Once per site: the home
page's `og:title`, `og:description` and `og:image` (and that the image answers), and a path no site
has answering 404 in each of `--locales` (`sv,en` by default). It takes `--gate-password` too, and
writes `audit.json` and `audit.md` (a table to paste into a ticket) into a new folder under
`.site-snapshots/<host>/`.

```sh
cdwr tenant audit --url https://cdwr.io --definition cdwr-io --gate-password …
```

Lighthouse is not part of it. Run it by hand on a gated site with the cookie as a header, or after
opening with PageSpeed Insights.

## Seeing a story

`cdwr storybook snapshot --story <id,…>` renders Storybook stories to PNG, so UI can be reviewed
(by an agent, which reads the images) without opening Storybook. Each story is drawn on its own page
in every combination of `--themes` (the toolbar's, default `payload-admin`), `--schemes` (`light`,
`dark`) and `--viewports` (`phone`, `desktop`), at twice the pixel density, into the gitignored
`.showcase-images/storybook/` (`--out` to change), named `<story-id>--<theme>-<scheme>-<viewport>.png`.

It serves the static build in `dist/storybook`, building it first when it is missing or with
`--build`. `--url http://localhost:6006` shoots a running Storybook instead, with no build and no
server. A story that draws nothing within 15 seconds is reported and the rest carry on; the command
then exits 1. Story ids are the ones in the story's URL (`?id=…`), or `dist/storybook/index.json`.

```sh
cdwr storybook snapshot --story app-cms-dashboard-sitestatssheetbody--with-data,app-cms-dashboard-sitestatssheetbody--empty
```

## Deploying

`cdwr fly deploy <app> --env preview --pr 566` dispatches the Fly Deployment workflow, so a pull
request can get an app it did not change. The apps offered are the `apps` release group in
`nx.json`. Preview runs from the pull request's branch (`--pr` defaults to the current branch's);
production runs from `main` and asks for confirmation. `--tenant` limits it to one tenant. The run's
URL is reported, and is in the `--json` result.

`cdwr fly rollback <app>` redeploys the app's previous release image, the newest earlier complete
release with another image, using the config Fly holds for the app rather than the repo's. It takes
1–3 minutes instead of a revert PR's 20–40, but main still holds the change, so the next deploy of
the project brings it back, and a cms rolled back past a database migration runs old code on the
newer schema. `GIT_SHA` is set empty, since a Fly release doesn't record its commit, so the app
shows no commit until its next deploy. The dry run names both images; on production you type the
app's name.

## Releasing packages

`cdwr release` bumps versions, writes changelogs and tags. It runs only on `main`, level with
`origin/main` and with no uncommitted edits to a `package.json` or changelog: a tag made anywhere else stays out of main's history, and the next release cannot
see it. The publish itself is left to CI by
default: the workflow stages each package on npm (`pnpm stage publish`) instead of publishing it,
and the release waits there until you approve it with 2FA:

```sh
pnpm stage list                           # what is waiting
pnpm stage approve <stage-id> --otp 123456
```

The stage ids are in the workflow's run summary. Approving is also a button on npmjs.com.

## Rotating the builder token

`cdwr builder rotate-token --env production` rolls over the token the cms sends to the builder
service. The builder first accepts the old and the new token (`BUILDER_TOKEN_PREVIOUS`), then the
cms gets the new one and every cms app restarts, then the old token is retired and the builder
restarts, so nothing is refused on the way. Progress lives in the three Infisical secrets, so an
interrupted run resumes where it stopped. Preview shares one Infisical environment, so a preview
rollover covers every pull request's apps. The token is never printed.

## The devlog

`cdwr devlog draft --file post.md --covers 412,415` posts a markdown file to the cms as a draft post,
signed in as the agent user. The first `# ` line is the title and the rest the body; a code fence is
refused, since a post takes code as a cms block that markdown can't produce. It never publishes: a
person reviews the draft in the admin. Each draft is recorded with the pull requests it covers in
`devlog-covered.jsonl` in the agent queue home, and `cdwr devlog covered` reads every post back and
writes its outcome there (draft, published or deleted; `--no-check` lists without asking the cms).
It first checks that the key may create posts, and a read the cms refuses leaves the file
untouched, so a wrong key never marks posts deleted.

It needs `CMS_URL` and `CMS_AGENT_API_KEY` in `tools/cdwr/.env`, and `CMS_SIGNATURE_SECRET` when the
cms runs in host mode. `cdwr doctor` doesn't check them.

The `/devlog-draft` skill (`.claude/skills/devlog-draft`) is what writes the drafts: it reads the
covered file and the pull requests merged since the newest covered one, keeps what a visitor or
tenant would notice, writes at most two drafts under `devlog-drafts/` in the queue home and posts
each with `cdwr devlog draft`. It ends with `DRAFTED <post id> <title>` per draft or
`nothing this week`. Run it by hand as `/devlog-draft home=<queue home>`; the scheduler's weekly
slot is a later step.

## The agent queue

The scheduler runs in the NUC's agent container, every 10 minutes, `/work-queue` plan-only against a
separate worktree. A Mac is attended-only: `cdwr agent install` sets up its attended side, the
script copies in `~/.cdwr/agent-queue/`, the Linear app's Keychain items and the `agent_linear` MCP
server, and nothing more. It can still run the same loop as a launchd job (`se.codeware.agent-queue`,
worktree `codeware-agent` beside this checkout): `install --scheduler` adds that job, a plain
`install` keeps one already there current, and `cdwr agent uninstall` removes it. Without it, `status` shows the attended rows and names the host, and `pause`, `resume`
and `run` refuse and name their `--host` line. With `--host <name>`, `status`, `notify`, `pause`,
`resume` and `run` act on the queue in the agent container over ssh: the plan is the container's own
`--dry-run`, and applying runs it there; `--json` passes the container's result through.

```sh
cdwr agent install        # the attended side: scripts, Keychain items, agent_linear; keeps an existing job current
cdwr agent install --scheduler   # plus the launchd job: worktree, env files, deps, plist, load
cdwr agent uninstall      # unload and remove the launchd job; --worktree-remove takes the planner checkout
cdwr agent status         # loaded, paused, key, scripts current, watched PRs, next run
cdwr agent run            # start a planning run now; in the container, wake its loop
cdwr agent pause|resume   # hold or release the schedule
cdwr agent status|notify|pause|resume|run --host <name>   # the same, in the agent container over ssh
cdwr agent logs [--run]   # the scheduler log, or the latest run
cdwr agent logs --host <name> [--run]   # the same, from the agent container over ssh
cdwr agent exec --host <name> -- <cdwr args>   # any cdwr command in the agent container, with its vault secrets
cdwr agent usage [--days 30]   # API-equivalent spend by day, role, model and ticket, from local transcripts
cdwr agent usage-record [--days 3] [--kind both] [--hours 6]   # upsert that spend into the telemetry database: day rows (this repo) and hour rows (every Claude project); --dry-run prints the rows
cdwr agent platform-record [--dry-run]   # upsert tenant and platform state (db, Fly, health, Infisical flags, Sentry, Umami, deploy state) into tenant_state, then sends an urgent notice for each new `down` or new production Sentry issue (state in platform-alerts.json), and lists the lasting production issues for the triage gate in sentry-lasting.json; the scheduler runs it each tick
cdwr agent platform-machines [--app <a,b>] [--dry-run]   # refresh only the Fly machine states in the stored tenant_state apps (all stored apps without --app), stamped machinesAt; the scheduler runs it every 30 s while a site is in motion
cdwr agent deployed [-t COD-n | --sha <sha> [--merged-at <iso>]]   # read-only: where a merged ticket's merge commit is live, one row per deploy target (each production Fly app, and the agent and desk image of each host) as live, deploying, failed, not affected or unknown; needs AGENT_SUPABASE_URL and AGENT_SUPABASE_ANON_KEY, reads GitHub through gh; the desk macOS build records its commit nowhere central and is not a target
cdwr agent backup   # pg_dump the cms payload schema into the queue home's backups/, keep 7; the scheduler runs it nightly with PLATFORM_BACKUP_DATABASE_URL
cdwr agent sweep   # check the platform for silent drift (orphan preview apps, apps pending two sweeps, the spend ledger) and write sweep.json in the queue home; the scheduler runs it daily from 03:00 with FLY_API_TOKEN
… | cdwr agent activity [--runs <file>]   # activity rows and a table from a Linear history response on stdin
cdwr agent notify [all|action]   # which notices are sent; no argument shows the level
cdwr agent attend [COD-n] [--path <dir>] [--no-start]   # refresh codeware-queue to origin/main, then start /work-queue there
cdwr agent worktree add COD-529 --branch <name>   # codeware-cod-529 beside this checkout
cdwr agent worktree prune          # remove ticket worktrees whose PR is merged or closed
cdwr agent desk install [--pr <n>] # install the CDWR Desk from the newest CI build of main, or of a PR (the phone gets it from the NUC, see The desk on the phone)
```

`worktree add` gives each ticket its own checkout, so starting the next never disturbs an earlier
branch: the pushed branch when origin has it, else the local one, else a new one from `origin/main`.
It copies the env files and installs dependencies, and does only what differs. `worktree prune`
removes the `codeware-cod-<n>` checkouts whose pull request is merged or closed, deleting the
branch too when merged. One with no pull request, an open one or uncommitted changes is kept, as
are the agent worktree and the one you run it from. It stops a worktree's Nx daemon before
removing it, and afterwards stops any Nx daemon or plugin worker still running for a
`codeware-cod-<n>` worktree that is gone. Shell completion stops at `worktree`.

`desk install` downloads the `cdwr-desk-macos-arm64` artifact of the newest successful `desk.yml`
run (a push to main, or with `--pr` that PR's branch) and replaces `/Applications/CDWR Desk.app`,
quitting a running copy first and clearing the quarantine flag the unsigned build needs. It then
quits and removes the old `/Applications/Agent Desk.app` if it is there. It does not
open the app; the settings live outside it and survive. An expired or missing artifact fails in the
plan with the fix: `gh workflow run desk.yml` (`--ref <branch>` for a PR) or `nx tauri-build desk`.
macOS arm64 only.

`usage` and `usage-record` read role and ticket from each transcript. A session that ran
`session.sh register` orchestrates, wherever it runs; its subagents implement, and so does every
subagent outside the planner checkout. The rest of `<base>-agent` (plan-only runs,
`/suggest-improvement`) plans. A reply's ticket is the one its session last named with `session.sh
ticket` (a subagent takes its parent's at its first reply), else its git branch. A planning
session can't name one, so it and its subagents take the first `COD-n` it writes to in Linear
(`save_issue` by `id`, `save_comment` by `issueId`); a run that writes none keeps the git branch
rule, which in the planner checkout leaves it unattributed. `usage-record`
replaces this host's day rows from the window's first day, so `--days 30 --kind day` re-sends a
month under the current reading.

The script's source is `agent-queue/run.sh`. Launchd runs the copy `install` puts in
`~/.cdwr/agent-queue/`, beside its pause flag and logs, so a merged change does nothing
unattended until the next `install`; `status` and `doctor` say when that copy is out of date.
Each run also writes its own verdict to `job.json` there (`differs` names the scripts that differ
from `origin/main`), which a session reads to tell a denial that a deploy fixes. The
script holds the guardrails (read-only tools, Linear the only writable server, no API key), so
review a change to it as one. The queue signs its Linear calls as its own Linear app, the app user
`Codeware Agent`, so what it writes is not Håkan's. The launchd job reads the app's client id and
secret from the Keychain items `linear-agent-queue-client-id` and `linear-agent-queue-client-secret`
(a shell-exported `AGENT_QUEUE_LINEAR_CLIENT_ID` or `_SECRET` never reaches the job; the container
gets those variables from Infisical and files them at start). With them `lib.sh` buys a 30-day
token, cached with mode 600 in `~/.cdwr/agent-queue/linear.token` (the container's
`/run/agent/linear.token`) and bought again a day before it expires or when Linear refuses it. The
personal key, the Keychain's `linear-agent-queue` or `AGENT_QUEUE_LINEAR_KEY`, stays as the fallback
until it is revoked. cdwr checks that the credentials are there and never reads them. `install`
asks for the client id and secret when they are missing, and only does what differs, so run it
again after the script changes.

The queue tells the agent's Linear comments from Håkan's by their author: a comment is the agent's
when the queue's app user wrote it, matched by its id (`agent_user_id` and `is_agent` in `guard.jq`,
which the attended query and the scheduler's watch feed with each comment's `user { id app }`);
another Linear app is not the agent. The `**Agent` prefix is the comment's kind (`**Agent: PR
ready**`), and a kind counts only on the agent's own comment, so pasting the marker fakes no gate.
Only Håkan makes a ticket ready: when the newest history entry adding `agent:ready` has an app user
(the queue's or any other) as its actor, the queue doesn't start the ticket and lists it under `refused`, which `status` shows.

The claude runs reach Linear through one of two MCP servers, picked by `AGENT_QUEUE_LINEAR_MCP`
(`lib.sh`). `key`, the default on both hosts, is Linear's own server at `https://mcp.linear.app/mcp`,
signed with the app's token: the runs load it with `--strict-mcp-config --mcp-config ~/.cdwr/agent-queue/linear-mcp.json`,
whose `headersHelper` runs `zsh ~/.cdwr/agent-queue/lib.sh header`. That returns the cached token,
buys one from the credentials in `AGENT_QUEUE_LINEAR_APP_FILE` (the container's `/run/agent/linear-app.env`,
tmpfs, mode 600) or the Keychain, or falls back to the key in `AGENT_QUEUE_LINEAR_KEY_FILE` or the
Keychain, so no credential is ever in the config or on a command line. Claude itself runs without
them in its environment, and implement-only runs deny reading `/run/agent` and the token cache. In the
container `linear-mcp.json` has no `headersHelper`: its url is a local proxy, `apps/agent-host/linear-mcp-proxy.mjs`
on `127.0.0.1:8790` (`AGENT_QUEUE_LINEAR_PROXY_PORT`, set in the Dockerfile), which the entrypoint
starts and restarts. The proxy signs each request with what `lib.sh header` prints, buys a new token
with `lib.sh header force` on a 401 and retries once, so claude never runs the helper and the session
never gets the token through it. It answers a `tools/call` for any tool not in
`agent-queue/linear-tools.txt` with a JSON-RPC error, so Linear never sees it (`tools/list` is not
filtered), and refuses batches, bodies that are not JSON or over 1 MB, a foreign `Host` header and
other paths. `linear-tools.txt` is the one tool list: `implement.sh` allows exactly it, and the other
runs in `run.sh` a subset of it (a spec checks). Its
tools are `mcp__agent_linear__*`; the allowlists take the prefix from the same place. `install` adds
the same server as `agent_linear` to the Mac's user Claude config, so an attended session can use
the app too. `connector`, an explicit opt-out, is the claude.ai connector of the interactive login,
which writes as its owner. Before each claude run the scripts check that the server answers (an MCP
`initialize` for `key`, sent unsigned to the proxy in the container, where a miss reads `the Linear proxy on 127.0.0.1:8790 answered nothing` or `answered <code>`, and `status` shows `linear: ok (key via proxy)`; `claude mcp list` for the connector); without it nothing starts, the run is recorded as `no Linear tools`, one notice
goes out, and `status` shows a `linear tools` warning. Notices go
through `agent-queue/notify.sh [--level urgent|action|info] [--source <name>] "<message>"`, which
spools them for the `notices` table or posts to the webhook in `SLACK_WEBHOOK_URL` (or
`CLAUDE_SLACK_WEBHOOK`, or `~/.claude/slack-webhook`), as `agent-queue/README.md` (**Notices**)
describes. It also reads `{message, cwd}` JSON on stdin, as a hook; a session under `dontAsk` passes
the message as an argument, since any `$` in a command gets it denied. `--worktree` picks another
checkout and is remembered. `cdwr agent notify` sets the dial in `~/.cdwr/agent-queue/notify-level`:
`urgent` (missing means that), `action` or `all`, and `--mute-until <time|off>` lets only urgent
notices through until then.

The queue also writes telemetry to its own Supabase project, `agent-queue` (tables `runs`, `usage`,
`usage_hours`, `plan_usage`, `activity`, `sessions`, `queue_state`, `host_metrics`, `issue_events`, `github_events`, `builds`, `tenant_state` (one row per tenant plus `_shared`, from `cdwr agent platform-record`), `desk_commands`, `snoozes` and `notices`, schema in `agent-queue/supabase/migrations`, applied by hand). The scripts and
`cdwr agent usage-record` send rows with the service key from `AGENT_SUPABASE_URL` and
`AGENT_SUPABASE_SERVICE_KEY`, read from the environment or the checkout's `tools/cdwr/.env`; both are
optional, and without them nothing is sent. A failed call is a warn line, never a failed run. The
queue writes no Linear document; the CDWR Desk reads these tables. The `queue_state` row also
carries `watch`, the host's `watch.json` (the PRs of agent-labelled tickets with their state and
the unresolved review threads a person or Copilot spoke last in, Copilot's share as
`copilotThreads`; a review ticket with only Copilot threads open reads `review feedback (Copilot
review)`), written in its own patch after the row; it needs the migration
`20261105120000_queue_state_watch.sql`. It carries `renovate`, the host's `renovate.json`, the same
way, after `20261105210000_queue_state_renovate.sql`; until that is applied only its patch fails, and
a Mac reads the row without it.

Linear changes reach the desk through the same project. A Linear webhook (team Codeware, Issue and
Comment events) calls the Edge Function `linear-webhook` (`agent-queue/supabase/functions`). The function
checks the `Linear-Signature` HMAC against `LINEAR_WEBHOOK_SECRET` and refuses a `webhookTimestamp` more
than 60 s off. It then upserts one row per issue into `issue_events`: the issue's UUID, its identifier
when the event carries it, and the action, never the payload, since anon can read the table. The desk
hears the row through Realtime and refetches that one issue from Linear. Without the webhook, the desk
reloads every 5 minutes, on focus and on Refresh. Deploy the function after a change to it, with JWT
verification off, since Linear sends no Supabase JWT:

```sh
supabase functions deploy linear-webhook --use-api --no-verify-jwt --project-ref xwmrptothspulojaxrvf --workdir tools/cdwr/agent-queue
```

GitHub changes on `codeware-sthlm/cdwr` land beside them, in `github_events`, for the NUC's scheduler to
wake on. A repo webhook (JSON) sends `pull_request`, `pull_request_review`, `pull_request_review_comment`,
`check_suite` and `workflow_run` events to the Edge Function `github-webhook`, which checks `X-Hub-Signature-256`
against `GITHUB_WEBHOOK_SECRET`. GitHub sends no timestamp, so a replayed delivery is accepted; it can
only cause an extra wake, which re-reads Linear and GitHub anyway. The function keeps one row per subject:
`pr/<n>` when the event names a pull request, else `ref/<branch>`, with the action (`pull_request:merged`,
`check_suite:success` or another conclusion, `merge_queue_suite:<conclusion>` for a merge queue's suite, `pull_request_review:copilot` for Copilot's review, …) and never
the payload; the desk reads the action as the PR's state. A `ping` is answered without a row, and every other
event or action with `Ignored`. A completed `fly-deployment.yml` run also becomes a row in `notices` (host `github`, id `github:fly-deployment:<run id>:<attempt>`): `urgent` for a failed production deploy, `action` for any other failure, `info` for a success whose `build` job ran, read from GitHub's jobs API; a cancelled, skipped, neutral, `action_required` or `stale` run gives none, a dispatch on `main` counts as production, and a failed jobs read drops only the `info` row. Commit statuses aren't subscribed: the required checks and Chromatic run
as Actions jobs, which `check_suite` covers. Both webhooks share `functions/_shared/hmac.ts` with `desk-command` (below), so a
change to it means deploying all three:

```sh
supabase functions deploy github-webhook --use-api --no-verify-jwt --project-ref xwmrptothspulojaxrvf --workdir tools/cdwr/agent-queue
supabase secrets set GITHUB_WEBHOOK_SECRET=… --project-ref xwmrptothspulojaxrvf
```

A completed `workflow_run` of `fly-deployment.yml`, `agent-host-image.yml` or `desk.yml` goes to `builds`
when it is a successful `push` or `workflow_dispatch` run on `main`, and a `fly-deployment.yml` run can also
write a `notices` row (above): one `builds` row per workflow with
the commit and the time the run was created. Those workflows' path filters already say what touched the image
or the desk, so a row there is a new version of it. Runs can finish out of order or be re-run, so a
trigger keeps the row of the run created last, which a re-run of an old run never is; the image
workflow also queues its runs, so the `main` tag lands in the same order. `builds` is its own table because the NUC wakes on `github_events`,
and a desk build should not wake it. The desk compares it with the commit the NUC's image reports
(`· image sha-…` on the Job line) and with its own (`VITE_DESK_SHA`, set by `desk.yml`) and says
which is behind main. Until the first run lands the table is empty and the desk says nothing; a
`workflow_dispatch` of each workflow on main fills it.

The desk steers the queue through a third Edge Function, `desk-command`. Anon may only read, so the
desk posts `{host, kind, args}` with a per-device bearer token, and the function checks the token's
SHA-256 against `DESK_CONTROL_TOKENS`, a JSON object of `{device: hex sha256}`; the device name is
the actor, so one device is revoked on its own. Kinds are `pause`, `resume`, `run`, `limit`
(`{value}` 1–20), `cap` (`{value}` 0–500 dollars), `copilot` and `merge` (`{ticket, pr}`), `restart` (`{tenant, app, sha}`) `gate` (`{tenant, action}`) and `notify` (`{level, muteUntil}`: `urgent`, `action` or `all`, and a future UTC time or null), which it stores `pending` in `desk_commands`
for the scheduler on that host to apply, and `abandon`, which it applies itself through `desk_abandon`, a database function that ends the
session row the host's last snapshot calls alive or waiting; that is the desk's record only, since the
host reads its own session files. The function stores the command in the same transaction. A host whose `queue_state` row is missing or more than 2 hours old,
or an `abandon` with no open session, is stored `refused` with the reason. `snooze`
(`{ticket, kind, eventAt}`: the Waiting on you row's kind and newest gate event, as the desk saw them)
and `wake` (`{ticket}`) belong to a ticket, not a host, so no `queue_state` check refuses them. The
function applies them itself through `desk_snooze` and `desk_wake`, which set or remove the ticket's
row in `snoozes` and store the command `applied` in the same transaction; a `wake` with no snooze is
`refused` (`not snoozed`). The desk keeps a row snoozed only while its kind and gate event still match,
so a stale `snoozes` row is ignored and needs no cleanup. An applied or refused command also
writes an `activity` row (`desk:<id>`, actor `human`). A new device gets its own token:

```sh
openssl rand -hex 32                     # the token, entered in the desk's settings
printf %s '<token>' | shasum -a 256      # its hash, for the secret
supabase secrets set DESK_CONTROL_TOKENS='{"mac-studio":"<hash>"}' --project-ref xwmrptothspulojaxrvf
supabase functions deploy desk-command --use-api --no-verify-jwt --project-ref xwmrptothspulojaxrvf --workdir tools/cdwr/agent-queue
```

`run.sh` applies a host's pending commands at the start of every tick, before it reads `paused`, so
a `resume` lifts the pause in the same tick. In the container the listener wakes on each new row
(an update is the scheduler's own ack, so it doesn't wake); the Mac picks them up on its next tick.
They are applied in `id` order, so the last one wins. A command older than 2 hours is refused `expired`
and never replayed. `pause` and `resume` set or remove `paused`, `run` is this tick (refused while
paused or while another run holds the lock), `notify` writes the dial's `notify-level` and `notify-mute-until` (removed for a null mute) as `cdwr agent notify` does, and `limit` and `cap` write the files `limit` and `implement-cap` in the queue home. Those
override the PR limit of 5 (`run.sh`, and `wait.sh` from its own machine's file) and
`AGENT_QUEUE_IMPLEMENT_CAP_USD` (a cap of 0 launches nothing); `cdwr agent status` shows both and
where they came from. Each command is acked `applied` or `refused` with a note, on
`status=eq.pending`, before anything changes, so of two overlapping ticks only one applies it and
writes its `activity` row. A list that can't be read applies nothing that tick, and an ack that
fails changes nothing and leaves the row for the next. A `resume` sent while `cdwr agent deploy` holds the container paused applies too; at worst it
delays the deploy by one run.

`copilot` and `merge` (`{ticket, pr}`) are the buttons on a review row in **Waiting on you**, and
the scheduler's only GitHub writes. It acts only on a PR that its `watch.json` already holds for
that ticket, reads the PR again as the `codeware-agent` app (never your login), and checks it with
`desk_verdict` in `guard.jq` before the ack: a merge needs green checks, no conflict, every review
thread resolved, no merge-queue entry, and your approval on GitHub when the PR changes a file
main's `required_reviewers` rule covers (it reads main's branch rules too, and refuses when it can't), and a Copilot request needs no Copilot review asked or
done. The desk greys the buttons out by the same rules, read from `queue_state.watch`. A `merge`
adds the PR to main's merge queue (`enqueuePullRequest` with the head it checked), so it ends like a
merge on GitHub: the watch sees it merged and the hand-offs stay. A `copilot` asks for
`copilot-pull-request-reviewer[bot]` and reads the PR back. When the app is refused, or GitHub
takes the request without adding Copilot (the app has no Copilot seat), it tries again with
`AGENT_COPILOT_TOKEN`, a fine-grained token of yours on `cdwr` with pull requests read and write,
from the environment or `tools/cdwr/.env`. A GitHub call that fails after the ack turns the row
`refused` with GitHub's reason.

`restart` and `rollback` (`{tenant, app, sha}`) and `gate` (`{tenant, action}`, `open` or `close`)
are a tenant's buttons, and they change production. `restart` runs `cdwr fly restart <app>`;
`rollback`, the desk's Revert on the tenant's cms or headless app, runs `cdwr fly rollback <app>`;
`gate` runs `cdwr tenant gate open|close --env production --tenant <tenant>`. The scheduler runs the
same command first with `--dry-run --json` and checks the live state it prints with
`platform_verdict` in `watch.jq`, before the ack: a restart needs the app to have machines and still
run the commit the desk showed (`sha`, when the desk showed one). A rollback needs the same, but a
machine with no commit refuses a `sha` (a rollback empties `GIT_SHA`), and it also needs an earlier
release with another image that no machine runs yet. An app that already runs a rollback is refused,
since a second would redeploy the image it rolled back from: undo one by re-running the project's
newest production deploy. A gate needs a deployed app that is not already closed or open. A gate with no deployed app names the side that failed: Infisical listing no app
for the tenant, or Fly refusing to read the app, with Fly's error. A command whose dry run fails, or whose answer doesn't match, is refused with that
reason and never runs for real. Then the row is acked, then the real command runs, so a command
that fails after the ack turns the row `refused` with the command's own message. A gate goes ahead
when one of the tenant's apps is live, and an app Fly could not read is then left as it was: the
command ends `partial`, and the row is `refused` with its `reason`, which names that app and Fly's
error (`cdwr-cms-cdwr-io not read on Fly: Error: …`). The readable apps were opened or closed. Only the app name
and tenant slug that pass a strict pattern reach the command line, and only production.

A `close` always generates a new password. It is stored by the command in Infisical
(`/tenants/<tenant>/apps/<app>`, `SITE_GATE_PASSWORD`) and goes no further: `run.sh` reads only the
command's `ok` and error message (or a partial gate's `reason`), replaces the password wherever the
result carries it, cuts a gate's message at the key, and replaces anything shaped like a generated
password in an error message, so it reaches no row, log or notice. Read it in Infisical when you need it. A rollback
runs within the scheduler's tick and may take up to 15 minutes. The
write credentials are `DESK_FLY_TOKEN` (an org deploy token, with an expiry) and
`DESK_INFISICAL_CLIENT_ID`, `_CLIENT_SECRET` and `_PROJECT_ID` (an identity with write on production
secrets of the project), in the same places as the platform step's read-only ones, which they are kept
apart from. `run.sh` unexports them too and names them only on the command line of the `cdwr` call
that applies a command, the Fly token as both `FLY_API_TOKEN` and `FLY_ACCESS_TOKEN` (flyctl reads
the second first and takes an empty one as set) and the identity as `INFISICAL_*`, with
`INFISICAL_SERVICE_TOKEN` emptied so `tools/cdwr/.env` fills in no other credential. Without all four
the command is refused (`no write credentials on <host>`).

The daily suggest session is set by `AGENT_QUEUE_SUGGEST_BUDGET_USD` (5), `AGENT_QUEUE_SUGGEST_HOUR` (6) and `AGENT_QUEUE_SUGGEST_DAYS` (1; 0 switches it off), read by `cdwr agent install --scheduler` into the job: `AGENT_QUEUE_SUGGEST_DAYS=7 cdwr agent install --scheduler` makes it weekly, `0` turns it off; review whether it earns its keep on 2026-11-16.

The weekly devlog session is set by `AGENT_QUEUE_DEVLOG_BUDGET_USD` (5) and `AGENT_QUEUE_DEVLOG_DAYS` (7; 0 switches it off), read the same way; it starts after `AGENT_QUEUE_SUGGEST_HOUR` on an idle run where the suggestion does not run. `cdwr devlog` needs `CMS_URL` and `CMS_AGENT_API_KEY` in `tools/cdwr/.env`; in the container they come from the agent-host vault through `secrets.sh`, and without them the run ends `failed:` and sends a notice.

A launched implementing session acts on GitHub as the `codeware-agent` GitHub App, never as you:
you sit in the `release` team that bypasses main's rulesets, and an app in no bypass list gets
the branch rules from GitHub itself. `implement.sh` sources `agent-queue/github-app.sh`, which
signs a JWT with `openssl`, exchanges it for an installation token that reaches only `cdwr`, and
hands the session `GH_TOKEN`, an env-only git credential helper (GitHub over SSH is rewritten to
HTTPS, so your key is never offered) and the bot's commit identity. It reads three variables
from `tools/cdwr/.env`, the copy `install` keeps in the agent worktree: `AGENT_GITHUB_APP_ID`,
`AGENT_GITHUB_APP_INSTALLATION_ID` and `AGENT_GITHUB_APP_KEY_PATH`, a `.pem` outside every
checkout with mode 600. One of them missing or wrong, or a refused exchange, means no session
and a notice saying why; it never falls back to your `gh` login. `doctor` runs the same exchange
and shows what the token reaches. The app's permissions: Contents, Pull requests and Workflows
read and write, Metadata, Checks and Actions read; installed on `cdwr` only, in no ruleset bypass
list, so a workflow change still reaches main only through a reviewed PR.

The agent container (`apps/agent-host`) reads its secrets from Infisical at start: `secrets.sh`, its
entrypoint, logs in with a machine identity, exports production `/agent-queue` and then execs the run
loop, so the loop is still the process `docker compose stop` signals. For Linear the folder holds
`AGENT_QUEUE_LINEAR_CLIENT_ID` and `AGENT_QUEUE_LINEAR_CLIENT_SECRET`, the queue's Linear app, and
until it is revoked the fallback `AGENT_QUEUE_LINEAR_KEY`; the entrypoint files them on `/run/agent`
and unsets them before the loop starts. The folder lives in its own
Infisical project, `agent-host`, which holds nothing else, and the identity is a Viewer there and a
member of no other project: the free plan cannot limit an identity to a folder, so the project is
the limit. The NUC holds only the identity (`INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET`,
`INFISICAL_PROJECT_ID` of that project, `INFISICAL_SITE`) in a `.env` only the deploy user can read; a key set there
wins over the vault, and the log names which keys came from where, never their values. The identity
is unset before the loop starts, but PID 1 keeps it in its environment, readable by the agent's own
sessions; that is why it must stay a Viewer of that one project. Without the identity the container
uses its environment as given. Secrets are read once per start, so a rotated one takes a
`docker compose restart`. Claude runs on `CLAUDE_CODE_OAUTH_TOKEN`, a long-lived token from
`claude setup-token` on the Mac, which keeps billing on the subscription.

`cdwr agent rotate fly --host agent-host` rotates the two Fly tokens in that folder, `FLY_API_TOKEN` (read-only org) and
`DESK_FLY_TOKEN` (org deploy); `--key` takes one of them. It runs on the Mac with your own Fly and Infisical logins, never
on the NUC. Before any token exists it probes a write to the folder. Each new token is named after its use and key, `agent-host platform read (FLY_API_TOKEN)`
and `agent-host desk deploy (DESK_FLY_TOKEN)`, valid one
year, and proven on a Fly read before it is written (through a file, never argv). The whole run holds the host deploy lock, so two runs cannot interleave and the self-deploy cannot swap the container mid-rotation. The container restarts with the queue idle, and only the old tokens the plan listed are revoked, and only once the container's `/run/agent/vault.env` holds
the new value, compared by sha256. A key set in the NUC's `.env` wins over the vault; the check then fails and the old
token stays. `--dry-run` lists every token it would revoke, by id, name and expiry. A live token the plan did not show is left alone and fails the run, so a rerun's plan lists it. A run that stops part way leaves a
working token in the vault; run it again to finish, and it revokes the strays.

`cdwr agent rotate infisical <platform|desk> --host agent-host` rotates the client secret of the
platform or desk identity, `PLATFORM_INFISICAL_CLIENT_SECRET` or `DESK_INFISICAL_CLIENT_SECRET` in the
same folder; the client id stays. The plan logs in with the current secret, which names the identity
and the secret's own id (`--identity-id` when that secret no longer logs in), and lists the
identity's secrets through the API with your own `infisical login`. The new secret is created there
(described `cdwr: <KEY>`, with no expiry, as the current ones), or, with `--paste` or when the API refuses, pasted into a
hidden prompt from the Infisical UI. It is proven with a login before it is written, and the run
holds the host deploy lock and checks the container's value by sha256, as `rotate fly` does. Only
then the old secret and any earlier run's `cdwr: <KEY>` leftover are revoked; other secrets on the
identity are listed and left alone. Universal auth keeps several secrets live at once, so a run that
stops part way leaves a working secret in the vault.

`cdwr agent rotate infisical deploy` rotates the read-everything identity the deploy workflow logs in with. Its secret
lives only as the repo Actions secret `INFISICAL_READ_CLIENT_SECRET` of `codeware-sthlm/cdwr`, and reaches host apps as
the Fly secret `INFISICAL_CLIENT_SECRET`. `--host` and `--wait` apply only to platform and desk. The identity id comes
from `--identity-id`, or with `-i` from a prompt that starts on the remembered one: giving `deploy` counts as one of
the command's own inputs, so it doesn't prompt otherwise. Find the id in Infisical → Organization → Access Control →
Identities → the read identity. It is the identity's id, not its client ID (`INFISICAL_READ_CLIENT_ID`). In order: the new secret is made (API or `--paste`)
and proven by a login; the repo secrets are set with `gh secret set`, the value on stdin: `INFISICAL_READ_CLIENT_ID`,
then `INFISICAL_PROJECT_ID` (the `codeware` project's id) when the repo lacks it, then `INFISICAL_READ_CLIENT_SECRET`; each host app that gets shared secrets is redeployed through Fly Deployment, one at a time,
production from main and each open preview from its PR branch; every app is probed (a failed probe is retried once
after a minute) and its `INFISICAL_CLIENT_SECRET` digest checked to have changed; then the old secrets are revoked.
Nothing is revoked while the agent host's platform identity can't be checked (a platform secret that logs in as this
identity is kept), while a preview can't be redeployed (its pull request is closed, or comes from a fork) until it is
torn down, or while a live secret is not known to be old (more than one beside the new, or one beside an earlier run's);
the run names what to delete by hand. An `apps/*/github.json` or `fly.toml` that can't be read stops the run. Setting
the repo secrets needs admin access to the repo and the `repo` scope of your `gh` login, never `admin:org`. A run that stops after the repo secret is set leaves
both secrets working; run it again, it makes another and revokes this one.

`cdwr agent rotate db-role <platform|backup|desk> --host agent-host` sets a new password on the role behind
`PLATFORM_DATABASE_URL`, `PLATFORM_BACKUP_DATABASE_URL` or `DESK_SUPABASE_DB_URL`. The role is read from the url's user
(a Supabase pooler's `.<project ref>` suffix stripped). It runs on the Mac with your own Infisical login and `psql`, every
url passed through libpq's environment, never argv. The admin connection is a hidden input: for `platform` and `backup`
it defaults to the cms's `DATABASE_URL`, its IPv4 pooler. `desk` defaults to `api`: the rights read and the alter go
through the Supabase Management API (`POST /v1/projects/<ref>/database/query`, as `postgres`) with your own
`supabase login`, on the project read from `DESK_SUPABASE_DB_URL`, so no owner url is needed. `--admin-url` with a url
overrides either default and runs through `psql`. Give a pooler url there, since Supabase's direct host is IPv6 only. Every
target has a default, so `-i` never asks for it: pass it as `--admin-url "$(pbpaste)"`, so shell history keeps the
substitution and not the url. The plan refuses an admin url for another server (compared
by Supabase project ref, else by host and port), an admin that may not alter the role, and a role another agent-host url
logs in as too. Postgres keeps one password per role, so the old url stops working at the alter: the run holds the host
deploy lock and keeps the queue paused and idle from before the alter until the new url logs in. The password reaches
the server only as a SCRAM-SHA-256 verifier, on psql's stdin or in the API's request body; the verifier allows no login,
and the 64-hex-character password makes an offline guess useless, so it may sit in a log. The login check with the new
url always runs on `psql`. Then it rewrites only the password in the vault's url, reads it back, restarts the
container, logs in with the new url and checks its `/run/agent/vault.env` by sha256. A run that stops after the alter
leaves the container on a dead url; run it again, it sets a fresh password.

`cdwr agent rotate supabase --host agent-host` gives the agent host its own secret key in the agent-queue Supabase
project and rotates `AGENT_SUPABASE_SERVICE_KEY`. Each consumer holds its own key: the NUC a key named for the host
and the minute (`agent_host_20261121_2240`) and described `cdwr: AGENT_SUPABASE_SERVICE_KEY <host>`, the Mac's `tools/cdwr/.env` the `default`
secret key, and the edge functions the key the platform injects. Run it on the Mac: the key and its leftovers are
created and deleted through the Management API with your own `supabase login` (`SUPABASE_ACCESS_TOKEN`, else the
Keychain item `Supabase CLI` under the profile's account, else `~/.supabase/access-token`). The vault must already hold
the key the container runs on. Keys are matched by the hash the API lists, base64url sha256, never revealed; only the
create returns a value. The new key is proven with a read, written to the vault and read back by hash, and the container
restarts with the queue idle under the host deploy lock. The plan first checks the container reads the key from the
vault, so a key pinned in the NUC's `.env` stops the run before anything changes. After the restart it checks the
container's value by sha256 and waits for a `host_metrics` row under the container's hostname, newer on the server's
clock than its newest once the restart is done. Only then the old key and any earlier run's
leftover are deleted. A key named `default`, the one this checkout's `.env` holds, and the legacy JWT keys are never
deleted, so the first run deletes nothing. Secret keys coexist, so a run that stops part way leaves a working key in the
vault. The legacy JWT keys stay enabled: the edge functions still fall back to `SUPABASE_SERVICE_ROLE_KEY` when the
platform injects no `SUPABASE_SECRET_KEYS`. A `sb_` key goes out in the `apikey` header alone; only a legacy `eyJ…` key is
also sent as `Authorization: Bearer`.

The entrypoint also supervises the Linear proxy (`supervise_proxy`, restarted like the listener), so
the claude runs reach Linear without holding the token. On a Mac nothing changes: the
`headersHelper` stays.

In the container the loop wakes on events rather than on the clock. `cdwr agent listen`, started and
restarted by the entrypoint (back-off from 5 s to 5 min), subscribes to `issue_events` and
`github_events` over Supabase Realtime with the publishable key `AGENT_SUPABASE_ANON_KEY` (with
`AGENT_SUPABASE_URL`, both in `/agent-queue`) and sends the loop `SIGUSR1`: 15 s after the first
event, at most once a minute, and once on every (re)subscribe. It only wakes the loop; `run.sh`
still decides, so pause, the lock, the live-session check and the spend caps apply as before. A
wake during a run starts the next run right after it, never beside it. `cdwr agent run` in the
container (`--host` from the Mac) sends the same wake, to the pid the entrypoint keeps in `loop.pid`
in the queue home. The loop sleeps in steps of
`RUN_INTERVAL_SECONDS` (600): while `listener.json` in the queue home says live with a beat under 2
minutes it keeps sleeping, up to `RUN_FALLBACK_SECONDS` (3600), and checks in with the Sentry monitor
at each step so its 10-minute schedule holds; a step that finds the listener down runs at once, so
without it, or without the two env vars, it polls every 10 minutes as before. A woken run reads
Linear's history for the activity rows at most every 10 minutes; a read it skips is owed, and the
next step runs for it. The agent's own Linear writes wake the loop too, and so does every check or
status change on a PR (`github_events` is upserted per PR): during a CI run that is a run a minute,
cheap since it starts no session, and it ends idle when nothing changed. The listener runs from the checkout, not the image, so a merged
change to it takes effect when it restarts (a `cdwr agent deploy`), not at the next run. `status` and
the desk show `live (events), fallback every 60 min` or that it is polling, and why.

An attended session's `wait.sh` (the watcher the work-queue skill starts between tickets) wakes
the same way: it starts `cdwr agent listen --notify-pid <its pid> --state-file <temp file>` from its
own checkout, so the Mac's `tools/cdwr/.env` needs the same two variables, and re-picks on
`SIGUSR1`. While that listener is live it re-picks every 10 minutes (`--fallback`) as well; without
it, or once it exited, every minute (`--interval`) as before. The state file is a temp file of the
wait's own, never the queue home's `listener.json`, which is the scheduler's. The listener is not
restarted mid-wait; each `wait.sh` starts a fresh one and kills it on exit.

Before it plans, the scheduler watches the PRs of every ticket an agent label still claims
(`agent:working`, `agent:needs-input`, `agent:review`; open, or done within 14 days) without
starting Claude. It sends one notice per change: a PR that left the merge queue, has failing
checks or conflicts with main (`action`, `agent:review` only, since a working ticket has a session on it), a merge with
hand-offs still unticked (`action`), and a plain merge or a close (`info`, which follows the
level). The hand-offs come from the agent's `**Agent: PR ready**` comment, or from the Status
table's `Hand-off` rows when none was posted. A hand-off you won't do is dropped, not ticked:
use Drop on the open item on the desk, or reply to the PR-ready comment with `drop: <number or text>`
on the first line and the reason after it (the scheduler strikes it through, `- [ ] ~~item~~ dropped:
<reason>`; see "Dropping an item" in `tools/cdwr/agent-queue/README.md`), or set its Status row to
`Dropped`. A dropped item no longer waits, in the merge notice, on the Desk or in
"Queue waiting on you". Outside review only the PR attached in Linear
counts. A ticket whose PR merged outside review, as when you merge from a gate, gets the watch's
one Linear write: `agent:review` replaces its agent label and its **Next:** line says when it
merged and what is handed off. `~/.cdwr/agent-queue/watch.json` remembers what was last sent and
whether the relabel went through, so a failed write is tried again on the next run.

On a Mac without the scheduler nothing refreshes the local `watch.json`, so `run.sh --check` (and so
`status`) and the attended session's `wait.sh` read the freshest other host's `watch` from
`queue_state` instead: one GET per check or pick, with the service key from `tools/cdwr/.env`, found as
the status line finds it (`AGENT_QUEUE_ENV_FILE`, the checkout's, else the main checkout's). `status`
shows a `watch` row with the host and the age of that row, and a warn when it is older than 2 h or when
the remote row is unreadable and the local file is used instead.

After the watch, the scheduler closes a parent whose agent split finished, its other Linear write,
so no session has to come by for it. A parent closes when it is open in this team and repo, carries
no agent label of its own (a split clears it), and its sub-issues (read from those closed in the
last 14 days) are all Done, Canceled or Duplicate, at least one Done and at least one carrying an agent label.
It is set to the team's Done state and gets an `**Agent: closed**` comment naming the sub-issues,
with an `info` notice. A split whose sub-issues were all canceled or duplicates stays for you. A failed close is a
warn and is tried again on the next run; the comment follows only a close Linear took.
`~/.cdwr/agent-queue/closed-parents` lists every parent closed this way, so one you reopen stays
open. Linear's own
parent auto-close stays off, since it would also close epics no agent split started.

Right after, the scheduler clears the agent labels a closed ticket keeps for no reason, the audit's
`label-on-closed` gap: `agent:ready`, `agent:planned`, `agent:working` or `agent:needs-input` on a
closed ticket, and `agent:review` on a Done one whose PR-ready comment has no hand-offs left and
whose deploy doesn't hold. Each clear gets an `**Agent: label cleared**` comment and no notice;
that comment keeps a cleared blocker agent work for the split part it blocks. `agent:review` stays on
a Canceled or Duplicate ticket, or on a ticket merged within 7 days that this host's watch doesn't
hold: those stay on the desk's Cleanup row for you.

The Renovate watch comes next, and writes nothing to Linear. It reads Renovate's open PRs
(`gh pr list --author app/renovate`) and the `renovate`-labelled tickets with their attachments, and
`watch.jq` `renovate_step` gives each PR a state: `tended` when a ticket carries the PR as an
attachment (it is never offered again), `failing` when a check failed, `conflicting` when it
conflicts with main and carries a commit not by Renovate (Renovate rebases its own unmodified
branches), `fine` otherwise. `~/.cdwr/agent-queue/renovate.json` keeps one entry per open PR, and a
PR that turns failing or conflicting sends one `info` notice. An untended broken PR is queue work,
`PR 754` in the queue view after merged comments and before ready tickets, held by the limit like a
new ticket. A failing one launches an implementing session, which diagnoses it and files a
`renovate` ticket; a conflict waits for an attended one. `status` shows a `renovate` row and the desk
a "Renovate PRs" group. A mechanical fix goes on a `cod-<n>-…` branch cut from Renovate's, with its
own PR, never on Renovate's branch: Renovate automerges an edited non-major PR once it is green.

`gh` runs as you here, so the script only lists and queries; a spec fails on anything else, and on
a Linear mutation beyond its three named ones (`RELABEL`, `CLOSE_PARENT`, `CLOSE_COMMENT`), each
used in one function. The watch's decisions live in `agent-queue/watch.jq`, installed beside `run.sh`, rather
than in a `*.logic.ts`: what runs unattended stays behind `install`, and jq is already a
dependency of the script. Its spec runs it through `jq`.

The review's daily notice of what the queue did on its own ends with the desk's address when
`AGENT_DESK_URL` is set, the desk's `https://cdwr-nuc.<tailnet>.ts.net` url (the agent container
reads it from `/agent-queue` in Infisical, a Mac from the environment or `tools/cdwr/.env`; unset,
the notice says `See the desk.`).

A run reports to a Sentry cron monitor, `agent-queue`, when `SENTRY_DSN` is set (the agent
container reads it from `/agent-queue` in Infisical; unset, as on the Mac, nothing is sent).
`agent-queue/checkin.sh`, sourced by `run.sh`, posts to Sentry's HTTP check-in endpoint with curl:
`in_progress` once the run holds its lock, `ok` or `error` by exit status when it ends. Every
check-in carries the monitor's config, so whichever reaches Sentry first creates the monitor and
the rest keep it in step (upsert): every 10 minutes, a
15-minute margin, which makes a missed check-in alert after 25 minutes, and a 60-minute max
runtime. A paused queue still sends an `ok` on each tick, since a pause is deliberate; a tick that
finds a run in progress, a `--check`, and a run that skips for a missing Linear key or no network
send nothing, so a key that stays missing alerts as missed check-ins. A failed check-in is logged once to
`scheduler.log` and never fails the run.

`cdwr agent logs --host <name>` reads the log of the agent container instead of a local file: it
runs `ssh <name> docker exec cdwr-agent` to list `/home/agent/.cdwr/agent-queue/logs`, picks the
scheduler log or, with `--run`, the latest run, and tails it. It needs no local launchd job.

## The NUC

The agent container runs on a NUC. Everything below is done once; after that the self-deploy timer
updates it, and `cdwr agent deploy` does it by hand. The machine is named after its hardware (`cdwr-nuc`); everything the queue reaches it by
is named after its role, `agent-host`, so moving to another box changes only the machine.

1. Install Ubuntu Server 24.04 LTS.
2. Install Docker Engine from Docker's apt repository, following
   [the official guide](https://docs.docker.com/engine/install/ubuntu/#install-using-the-repository).
3. Keep the host patched: `apt install unattended-upgrades`, then in
   `/etc/apt/apt.conf.d/50unattended-upgrades`:

   ```txt
   Unattended-Upgrade::Automatic-Reboot "true";
   Unattended-Upgrade::Automatic-Reboot-Time "04:00";
   ```

4. In the BIOS, set power on after AC loss.
5. Join the tailnet with Tailscale SSH and the role's tag, and forward no router ports:

   ```sh
   sudo tailscale up --ssh --advertise-tags=tag:agent-host
   ```

   The tailnet policy needs `"tagOwners": {"tag:agent-host": ["autogroup:admin"]}` first. A tagged
   device has key expiry off.

6. Create the deploy user `cdwr`, in the `docker` group, and its directory:

   ```sh
   sudo adduser --disabled-password cdwr
   sudo usermod -aG docker cdwr
   sudo install -d -o cdwr -g cdwr /opt/cdwr-agent
   ```

   Tailscale SSH needs a rule letting you in as `cdwr`, aimed at the tag rather than the machine:

   ```json
   { "action": "accept", "src": ["autogroup:admin"], "dst": ["tag:agent-host"], "users": ["cdwr"] }
   ```

   On the Mac, an ssh alias names the role, so `--host agent-host` outlives the hardware:

   ```txt
   Host agent-host
     HostName cdwr-nuc
     User cdwr
   ```

7. Write `/opt/cdwr-agent/.env` from `apps/agent-host/.env.example`, with the Infisical identity
   (`INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET`, `INFISICAL_PROJECT_ID`, `INFISICAL_SITE=eu`).
   It is owned by `cdwr`, not root, with mode 600, since `docker compose` reads `env_file` as
   the user who runs it:

   ```sh
   sudo install -m 600 -o cdwr -g cdwr /dev/null /opt/cdwr-agent/.env
   ```

8. Install the root installer and its sudoers line, once, as in `apps/agent-host/README.md`,
   "Installing it once". Read its warning first: it waits until the host's GitHub reads no longer
   share the anonymous rate limit. The host needs `curl`, `jq` and `flock` (util-linux), and
   `cdwr agent deploy` needs `flock` there too. Its first run installs and enables everything in
   `apps/agent-host/nuc`, and every later merge that changes that folder reaches the host on its own:
   - the nightly backup of the `agent-home` volume (`cdwr-agent-backup.timer`, 03:30, the newest
     14 tarballs kept in `/var/backups/cdwr-agent`)
   - the self-deploy (`cdwr-agent-deploy.timer`, every 5 minutes; the newest green image build on
     main is deployed once the queue is quiet, and rolled back if its first run is not healthy).
     How it decides and rolls back is in `tools/cdwr/agent-queue/README.md`, "Self-deploy"
   - the installer's own trigger (`cdwr-agent-nuc.timer`, every 5 minutes)
   - the host settings (`cdwr-nuc-config.timer`, a minute after boot, then hourly): the hardware
     watchdog, the journal synced every 30 s, `/var/lib/cdwr-nuc`
   - the network check (`cdwr-nuc-netcheck.timer`, every minute from 3 minutes after boot)
   - the boot report (`cdwr-nuc-boot-report.timer`, 2 minutes after boot, then every 5 until the
     container has it)

9. Check the timers: `systemctl list-timers 'cdwr-*'`. The logs are
   `journalctl -u cdwr-agent-deploy`, `journalctl -u cdwr-agent-nuc`, `journalctl -u cdwr-nuc-config`,
   `journalctl -u cdwr-nuc-netcheck` and `journalctl -u cdwr-nuc-boot-report`.

10. From the Mac, the first deploy. The image is public, so the NUC pulls without a login. The
    timer does nothing until this has run once:

    ```sh
    cdwr agent deploy --host agent-host
    ```

11. Check it. `cdwr agent logs --host agent-host` lands with COD-592; until then, on the NUC:

    ```sh
    docker logs cdwr-agent
    cd /opt/cdwr-agent && docker compose --env-file image.env run --rm agent claude -p 'say ok'
    ```

    The second answers without a login prompt.

`cdwr agent deploy` ships `apps/agent-host/compose.yaml`, pauses the queue, waits up to `--wait`
minutes (default 30) for the running job to finish, writes the tag to `image.env`, pulls,
restarts and resumes. Without `--tag` it takes the latest image built on main; `--dry-run` prints
the plan with the resolved tag. When the queue stays busy it resumes and changes nothing.

An implementing session that only waits in `wait.sh` does not hold a deploy up: while it waits,
`wait.sh` writes its pid to `implement.lock/waiting`, and the deploy reads the session as idle when
that pid is alive and is a `wait.sh`. It restarts at once and names the ticket it interrupted, from
`implement.lock/key`. It checks once more right before the restart, since the pull can take
minutes: a session that went back to work is waited for with what is left of `--wait`, and if that
runs out the image is pulled but the container is not restarted, so the same deploy finishes the
job. `implement.sh` records a session cut by a deploy or a container stop as `interrupted`, sends no
failure notice and gives the launch back once per key. `--force` skips both checks and cuts a
working session too; it is prompted as destructive. Both queue locks hold their owner's pid, so a
lock whose run was killed is cleared by the next run (`warn: cleared lock; its run <pid> is gone`)
instead of blocking every run and deploy until the container restarts.

### When the NUC hangs or loses its network

Two layers bring it back without a hand on the plug:

- **A hung host.** systemd feeds the board's watchdog every 2 minutes (`RuntimeWatchdogSec=2min`); a
  hung kernel or systemd stops feeding it and the board resets the NUC. `nuc-host-config.sh` loads
  `iTCO_wdt` and writes the setting only while `/dev/watchdog0` exists, and puts it back hourly.
- **A running host that lost its network.** `nuc-netcheck.sh` probes DNS (`resolvectl query
--cache=no github.com`) and HTTPS to `https://1.1.1.1` each minute. When both have failed for 10
  minutes it writes a snapshot, then restarts the network through networkd (`networkctl down`, `up`,
  `reconfigure enp88s0`, then `systemd-resolved`). Still down 5 minutes later, it reboots, at most
  once an hour; an ISP or router outage writes one snapshot per outage and does not loop.

After the next boot, `nuc-boot-report.sh` names why the boot before ended (`network`, `watchdog`,
`unclean` for a hang or power cut with no watchdog to catch it, `clean`, or `unknown`) and hands it
to the container. Anything but `clean` and `unknown` sends one urgent notice, and for a day the
desk's NUC tile says so.

**Is the watchdog on?** On the NUC (`ssh cdwr@agent-host`):

```sh
systemctl show -p RuntimeWatchdogUSec
cat /sys/class/watchdog/watchdog0/identity
journalctl -u cdwr-nuc-config -n 20 --no-pager
```

`RuntimeWatchdogUSec=2min` and a driver name (`iTCO_wdt`) mean it is on. `RuntimeWatchdogUSec=0` with
`no hardware watchdog` in the log means the driver did not bind: in the BIOS (F2 at boot), turn on
the watchdog timer or TCO setting under Power or Advanced, then reboot. The config timer loads the
driver and writes the setting within the hour, or at once with `sudo systemctl start
cdwr-nuc-config.service` (sudo through `ssh -t hakans@cdwr-nuc`).

**Reading a snapshot.** Snapshots are in `/var/lib/cdwr-nuc/snapshots`, named by UTC time, the
newest 20 kept. The newest, from the Mac:

```sh
ssh cdwr@agent-host 'cat "$(ls -t /var/lib/cdwr-nuc/snapshots/*.txt | head -1)"'
```

Read it top down:

- `## ip addr`: `enp88s0` should be `state UP` with an `inet` address. `NO-CARRIER` or `state DOWN`
  is the link itself; no `inet` line is DHCP.
- `## ip route`: a `default via` line, else nothing leaves the LAN.
- `## resolvectl status`: a `Current DNS Server` on `enp88s0`.
- `## kernel, last 50 lines`: `igc` lines such as `Tx Unit Hang`, `PCIe link lost` or `Reset adapter`
  point at the card or its driver.
- `## ethtool enp88s0`: `Link detected: no` is the cable, switch port or card.
- `## ethtool -S enp88s0`: growing `tx_timeout`, `rx_crc_errors` or `tx_hang` counters.

The section that touches the card comes last, so a snapshot that ends early means `ethtool`
itself hung: the card was wedged. The state is in `/var/lib/cdwr-nuc/netcheck.json`, the last reboot
the check made in `/var/lib/cdwr-nuc/last-reboot.json`, and the history in
`journalctl -u cdwr-nuc-netcheck --since today --no-pager`.

**Why the last boot ended:**

```sh
ssh cdwr@agent-host 'docker exec cdwr-agent cat /home/agent/.cdwr/agent-queue/nuc-boot.json'
```

**Testing the network check.** This cuts the NUC's outbound DNS and HTTPS for 13 minutes, so Tailscale
SSH may drop with it: run it at the NUC's own keyboard, logged in as `hakans`. The rules undo
themselves after 13 minutes: after the restart at about 10–12 minutes, before the reboot at 15.

```sh
sudo systemd-run --on-active=13min --unit=cdwr-netcheck-test-undo nft delete table inet cdwr_netcheck_test
sudo nft add table inet cdwr_netcheck_test
sudo nft add chain inet cdwr_netcheck_test out '{ type filter hook output priority 0; }'
sudo nft add rule inet cdwr_netcheck_test out udp dport 53 drop
sudo nft add rule inet cdwr_netcheck_test out tcp dport '{ 53, 443 }' drop
```

The rules live in their own nftables table, so the network restart does not lift them. After 15
minutes, check:

```sh
journalctl -u cdwr-nuc-netcheck --since '20 min ago' --no-pager
ls -l /var/lib/cdwr-nuc/snapshots
cat /var/lib/cdwr-nuc/netcheck.json
uptime
```

The log shows the outage, the snapshot and the restart, then `the network is back`; a new snapshot
is listed; `netcheck.json` holds no `downSince`; and `uptime` has not reset. If the undo did not run,
`sudo nft delete table inet cdwr_netcheck_test` lifts the block by hand.

**Pausing it while troubleshooting.** `sudo systemctl stop cdwr-nuc-netcheck.timer` stops the
network check and `sudo systemctl stop cdwr-nuc-config.timer` stops the hourly re-apply, until the
next boot or the next install that changes them. `sudo systemctl start` the same timers resumes them.

### The desk on the phone

The same CDWR Desk, with both views (Agent and Platform), runs as a web app, served by the NUC to the tailnet only. `.github/workflows/desk-image.yml`
builds `ghcr.io/codeware-sthlm/cdwr-desk` on main whenever `apps/desk` changes (`apps/desk/Dockerfile`:
the Vite build behind nginx, with the Tauri window's CSP plus Linear's API as a header), and the
`desk` service in `apps/agent-host/compose.yaml` runs it on the host's loopback, `127.0.0.1:8787`,
never on a routable address. The NUC's self-deploy (`apps/agent-host/nuc/self-deploy.sh`) moves it
within 5 minutes of a green build: it pins `DESK_IMAGE_TAG=sha-<7>` in `image.env`, restarts only
`desk`, and rolls back to the previous desk tag when the desk doesn't answer on `127.0.0.1:8787`
within a minute; Agent health shows a desk that rolled back or is stuck. It doesn't wait for a quiet
queue. `cdwr agent deploy` keeps the pinned desk tag and never moves the desk itself. The keys are
entered on the phone and stay there (`localStorage`), as they stay on the Mac; nothing in the image
holds one. The page is live in the foreground only, as the Mac app is; Slack carries the notices.

Once, in the tailnet's admin console, enable MagicDNS and HTTPS certificates (DNS → HTTPS
Certificates → Enable); that gives the machine its `cdwr-nuc.<tailnet>.ts.net` name and lets
Tailscale issue the certificate. Then, on the NUC, publish the port to the tailnet over HTTPS on
that name:

```sh
sudo tailscale serve --bg 8787
tailscale serve status     # https://cdwr-nuc.<tailnet>.ts.net/ -> http://127.0.0.1:8787
```

Then on the iPhone:

1. Install Tailscale from the App Store and sign in to the tailnet (the device needs no tag).
2. Open `https://cdwr-nuc.<tailnet>.ts.net/` in Safari, with Tailscale connected.
3. Share → Add to Home Screen. It opens standalone, full height, with the desk's icon.
4. In its Settings sheet, enter the Supabase url and publishable key and the Linear key, as on the Mac.
5. For the controls, make the phone a token of its own the way the Mac got one (the recipe
   under the agent queue's desk-command section): the secret `DESK_CONTROL_TOKENS` takes the
   token's SHA-256 under a new device name, and the Settings sheet on the phone takes the token
   itself.

Nothing is cached offline: without Tailscale connected the page does not load, and a reload needs it.

`cdwr agent status --host agent-host` reads the queue's status from the Mac: it runs `agent status`
in the container over ssh, through `/opt/agent-host/secrets.sh` so the report sees the vault's
secrets, and renders the answer as a local run would.

Any other `cdwr` command in the container goes through `cdwr agent exec`. The container's keys are
not in its environment: the entrypoint's `secrets.sh` reads them from Infisical `/agent-queue` and
hands them only to the process it starts, so a plain `ssh agent-host docker exec cdwr-agent node
tools/cdwr/bin/cdwr.mjs …` sees none of them (`AGENT_SUPABASE_URL and AGENT_SUPABASE_SERVICE_KEY
are not both set`). `exec` runs the command in the planner checkout through `secrets.sh`, streams
its output and exits with its exit code. It runs `cdwr` only, never another binary. The remote has
no terminal, so pass every input as a flag, `--yes` included. Global flags before `--` are `exec`'s
own (`-d` prints the ssh line and stops); after it they go to the remote command. Write a hand-off
that runs a `cdwr` command on the NUC this way, never as a raw `docker exec`:

```sh
cdwr agent exec --host agent-host -- agent usage-record --days 30 --kind day --dry-run
```

A command that declares `needs: gh` (`agent worktree prune`, `agent deploy`, `agent install`,
`agent desk-install`, `fly deploy`, `tenant provision`) also gets `GH_TOKEN`. The `gh` in the
container has no login, so `exec` runs it through `/opt/agent-host/with-gh-token.sh`, which mints the
GitHub app's installation token (on cdwr only) and hands it to that one process. A failed mint is the
error: `exec` exits 75 with `github app: no token for …`, and the command never starts.

An attended `/work-queue` on the Mac stays visible to the NUC through its session file, which the
Mac's session hook copies into the container at every change and at least once a minute. That way
the NUC launches no implementing session while one is alive on the Mac. The hook runs from the
checkout the session was started in (`$CLAUDE_PROJECT_DIR`), so that checkout must be on a main
that includes the mirror support; `cdwr agent attend` moves it there. Set the target once on the
Mac:

```sh
cdwr agent mirror set --host agent-host   # checks over ssh that the container's sessions directory is writable
cdwr agent mirror clear                   # stop mirroring
```

The NUC treats a file from another host as alive for three hours while it waits at a prompt or
polls, and otherwise while its heartbeat is under 15 minutes old. It deletes the file after a day.

The plan's own usage reaches the desk only from an interactive session: Claude Code hands its status
line the 5-hour and weekly `rate_limits`, and nothing else exposes them. `agent-queue/statusline.sh`
prints a one-line status, keeps the newest figures in `~/.cdwr/agent-queue/rate-limits.json` and
sends a `plan_usage` row when a value changes (at most once a minute) and every 10 minutes while it
holds, detached. Set it once on the Mac; it refuses to replace a status line that isn't its own:

```sh
cdwr agent statusline install   # points ~/.claude/settings.json at the main checkout's statusline.sh
```

The figures age while only the NUC runs, and the desk shows how old they are.

## Writing a command

One file under `src/commands/<group>/`, one entry in `src/commands/index.ts`:

```ts
export default defineCommand({
  summary: 'Back up the CMS database with pg_dump',
  danger: 'read',                     // read | mutate | destructive | spends-money
  needs: ['pg_dump', 'infisical'],    // checked before anything runs
  inputs: { environment: environmentInput() },
  async plan(ctx, { environment }) {  // reads only; what --dry-run shows
    return { steps: ['Dump schema', 'Dump data'], target: { environment }, data: {...} };
  },
  async apply(ctx, data) {            // writes; report through ctx.ui
    return { summary: 'Backup written', next: [], json: data };
  }
});
```

The runtime parses flags and runs with what it was given; a command path alone (or with only global
flags) prompts for the rest, as does `-i`. It then prints the plan, confirms, runs `apply`, prints
the outro, writes `--json` and records history. Commands never call `process.exit`, `console`,
`dotenv` or clack directly. `src/commands/db/backup.ts` and `src/commands/fly/restart.ts` are the
templates; `src/services/` holds the shared I/O (Fly, Infisical, database tunnels, backups, shell,
GitHub). Pure logic goes in a sibling `<command>.logic.ts` with a spec.

```sh
pnpm nx test cdwr
pnpm nx lint cdwr
pnpm nx typecheck cdwr
```

## Layout

```
bin/cdwr.mjs      the shim `cdwr setup` links onto PATH; runs the current checkout's src/main.ts through tsx
src/main.ts       argv → registry → runtime, inside the app on a terminal
src/cli/          runtime: command contract, inputs, args, resolve, run, help, completion, prefs, history, preflight
src/ui/           theme, banner, the Ink app (`app/`), plain and silent UIs
src/ui/app/       the app runs each command in a worker thread (`worker.ts`, `bridge.ts`) so the screen never freezes
src/services/     shared I/O
src/commands/     one file per command, grouped
```
