#!/bin/zsh
# Scheduled plan-only /work-queue run for the cdwr repo.
# Claude may read the repo and write plans and comments to Linear; nothing else.
# --tools removes Write, Edit and Bash outright; dontAsk denies any MCP tool not listed.
# Project MCP servers (linear, sentry via infisical production) never start, and other
# connectors are denied by name, so local allow rules can't widen the run. Add new
# connectors to --disallowedTools when they appear.
#   run.sh          normal run (launchd)
#   run.sh --check  print the decision, start nothing
#   run.sh --platform  the platform step alone, when due (the container loop between runs)
# `cdwr agent install` copies this file out of the repo and sets PATH, AGENT_QUEUE_HOME and
# AGENT_QUEUE_REPO in the launchd job; a merge changes nothing until the next install.
set -euo pipefail

# Max subscription only: never let an API key or a cloud provider take over billing.
unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_USE_BEDROCK CLAUDE_CODE_USE_VERTEX

HOME_DIR="${AGENT_QUEUE_HOME:?set by cdwr agent install}"
REPO="${AGENT_QUEUE_REPO:?set by cdwr agent install}"
# API-equivalent cost cap per run; on Max it guards the usage allowance, nothing is billed.
BUDGET_USD="${AGENT_QUEUE_BUDGET_USD:-5}"
# Budget for the daily suggest session, same reading as above.
SUGGEST_BUDGET_USD="${AGENT_QUEUE_SUGGEST_BUDGET_USD:-10}"
# Local hour after which the suggest session may run.
SUGGEST_HOUR="${AGENT_QUEUE_SUGGEST_HOUR:-6}"
# Days between suggest sessions; 0 switches the feature off.
SUGGEST_DAYS="${AGENT_QUEUE_SUGGEST_DAYS:-1}"
# Budget for the weekly devlog session, same reading as above.
DEVLOG_BUDGET_USD="${AGENT_QUEUE_DEVLOG_BUDGET_USD:-5}"
# Days between devlog sessions; 0 switches the feature off. It starts after SUGGEST_HOUR too.
DEVLOG_DAYS="${AGENT_QUEUE_DEVLOG_DAYS:-7}"
# Budget for the daily review session, same reading as above.
REVIEW_BUDGET_USD="${AGENT_QUEUE_REVIEW_BUDGET_USD:-5}"
# Days between review sessions; 0 switches the schedule off (a desk request still runs one). It
# starts after SUGGEST_HOUR too.
REVIEW_DAYS="${AGENT_QUEUE_REVIEW_DAYS:-1}"
# Budget for the weekly refinement sweep, same reading as above.
REFINE_BUDGET_USD="${AGENT_QUEUE_REFINE_BUDGET_USD:-5}"
# Days between refine sessions; 0 switches the feature off. It starts after SUGGEST_HOUR too.
REFINE_DAYS="${AGENT_QUEUE_REFINE_DAYS:-7}"
# Budget for a refinement draft run (Accept on a rewrite or split), same reading as above.
REFINE_DRAFT_BUDGET_USD="${AGENT_QUEUE_REFINE_DRAFT_BUDGET_USD:-2}"
# Budget for the Sentry triage session, same reading as above. It runs at most once an hour.
TRIAGE_BUDGET_USD="${AGENT_QUEUE_TRIAGE_BUDGET_USD:-2}"
# The dev checkout's Claude memory directory; empty means no memory file is writable.
MEMORY_DIR="${AGENT_QUEUE_MEMORY_DIR:-}"
# In the container every claude run is the session user's (claude_launch in lib.sh), so the memory
# it reads and writes is that user's, whatever the setting says
if [[ "${AGENT_QUEUE_HOST:-}" == container ]]; then
  MEMORY_DIR="${AGENT_QUEUE_SESSION_HOME:-/home/session}/.claude/projects/${AGENT_QUEUE_REPO//\//-}/memory"
fi
OTHER_REPOS='["nx-plugins","enjinex"]'
LOGS="$HOME_DIR/logs"
# Not under --check, which creates nothing in the queue home
[[ "${1:-}" == --check ]] || mkdir -p "$LOGS"

# --check writes nothing, so it logs nothing: it may run as the session user, who can read the queue
# home but not write it. A failed append never ends a run; it says so on stderr, once per shell.
log_warned=false
note() {
  $check && return 0
  { print -r -- "$(date '+%F %T') $*" >> "$LOGS/scheduler.log"; } 2>/dev/null && return 0
  $log_warned || print -r -- "scheduler.log not writable ($(id -un))" >&2
  log_warned=true
  return 0
}
say() { note "$*"; $check && print -r -- "$*"; return 0; }
# notice <urgent|action|info> <source> <message>: notify.sh applies the dial and spools or posts.
# No notify.sh, no-op.
notice() {
  local hook="$HOME_DIR/notify.sh"
  [[ -x "$hook" ]] || return 0
  ( cd "$REPO" 2>/dev/null; "$hook" --level "$1" --source "$2" "$3" ) || true
}
check=false; [[ "${1:-}" == "--check" ]] && check=true
# Scratch files of this run (jq and token stderr): logs/, or under --check a temp dir, removed on exit
SCRATCH="$LOGS"
if $check; then
  SCRATCH="$(mktemp -d)"
  # Until on_exit's trap replaces it, for the exits before that
  trap 'rm -rf "$SCRATCH"' EXIT
  [[ -e "$LOGS/scheduler.log" && ! -w "$LOGS/scheduler.log" ]] &&
    print -r -- "log: scheduler.log not writable by $(id -un)"
fi
# Set by the container loop when the listener woke this run
wake=false; [[ "${1:-}" == "--wake" ]] && wake=true
# Set by the container loop between runs: record_platform and nothing else
platform=false; [[ "${1:-}" == "--platform" ]] && platform=true

# Run history, newest last, kept to its last 20 rows; the suggest run and `cdwr agent activity`
# read it. Idle adds no row.
RUNS="$HOME_DIR/runs.jsonl"
last_outcome=idle
# Why a guard refused the implementing launch this run, for last_run (watch.jq `launch` reason)
launch_note=""
# What telemetry_run sends: the last real outcome apart from its ticket and detail
RUN_STARTED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
run_kind=plan outcome_name=idle outcome_ticket="" outcome_detail=""
attended_work=""
# record <outcome> [ticket] [detail]: a warn is a row, never the run's outcome. A warn also
# goes to the runs table as a row of its own, detached, so the desk shows it.
record() {
  $check && return 0
  [[ "$1" == warn ]] || { last_outcome="$1${2:+ $2}"; outcome_name="$1" outcome_ticket="${2:-}" outcome_detail="${3:-}"; }
  jq -nc --arg w "$(date '+%F %H:%M')" --arg o "$1" --arg t "${2:-}" --arg d "${3:-}" \
    '{when: $w, outcome: $o, ticket: $t, detail: $d}' >> "$RUNS" 2>/dev/null || true
  [[ "$1" == warn ]] && ( telemetry_run "$(date -u +%Y-%m-%dT%H:%M:%SZ)" warn "${2:-}" "${3:-}" "" "$run_kind" "" "" "" ) &!
  return 0
}

# to_main <what> [quiet]: moves the checkout to origin/main and installs when its lockfile is not
# the one node_modules was last installed from, so the next run retries a failed install.
# A failed install is a warn; the run goes on. With quiet (the detached platform move) a warn is
# only noted: a record from there would race the tick's runs.jsonl writes.
to_main() {
  local lock marker="$REPO/node_modules/.cdwr-lockfile"
  git -C "$REPO" switch -q --detach origin/main 2>/dev/null ||
    { note "warn: worktree not clean, $1 against its current state"; [[ -n "${2:-}" ]] || record warn "" "worktree not clean"; return 0; }
  lock="$(git -C "$REPO" hash-object pnpm-lock.yaml 2>/dev/null)" || return 0
  [[ -r "$marker" && "$(<"$marker")" == "$lock" ]] && return 0
  local out="$LOGS/scheduler.log"
  [[ ! -e "$out" || -w "$out" ]] || out=/dev/null
  if pnpm -C "$REPO" install --frozen-lockfile >> "$out" 2>&1; then
    print -r -- "$lock" > "$marker" 2>/dev/null || true
  else
    note "warn: install failed after a lockfile change"; [[ -n "${2:-}" ]] || record warn "" "install failed after a lockfile change"
  fi
  return 0
}

# True while implement.sh holds implement.lock: its pid answers, or it has no pid yet and is under
# a minute old (lost between mkdir and the write otherwise). Its session runs in $REPO outside the
# queue lock, so the checkout must not move under it.
implement_live() {
  local lockdir="$HOME_DIR/implement.lock" owner
  [[ -d "$lockdir" ]] || return 1
  owner="$(cat "$lockdir/pid" 2>/dev/null)"
  if [[ "$owner" == <-> ]]; then
    # ps, not kill -0, as in run_lock_live
    ps -p "$owner" >/dev/null 2>&1
  else
    [[ -z "$(find "$lockdir" -maxdepth 0 -mmin +1 2>/dev/null)" ]]
  fi
}
# True while a run holds the queue lock, by the same rule as implement_live: a kill skips the EXIT
# trap, so a lock whose owner is gone must not block every later run until the container restarts.
run_lock_live() {
  local lockdir="$HOME_DIR/lock" owner
  [[ -d "$lockdir" ]] || return 1
  owner="$(cat "$lockdir/pid" 2>/dev/null)"
  if [[ "$owner" == <-> ]]; then
    # ps, not kill -0: a --check as the session user may see the agent's run but not signal it
    ps -p "$owner" >/dev/null 2>&1
  else
    [[ -z "$(find "$lockdir" -maxdepth 0 -mmin +1 2>/dev/null)" ]]
  fi
}
# take_run_lock <pid>: takes the queue lock for pid, clearing one whose owner is gone first.
# Non-zero when another run still holds it. Two runs may both find the owner gone, so the clearing
# goes under lock.takeover and the owner is checked again there: without it one run could remove
# the lock the other had just taken. A takeover left by a killed run is cleared after a minute.
take_run_lock() {
  local lockdir="$HOME_DIR/lock" takeover="$HOME_DIR/lock.takeover" owner
  if ! mkdir "$lockdir" 2>/dev/null; then
    run_lock_live && return 1
    [[ -n "$(find "$takeover" -maxdepth 0 -mmin +1 2>/dev/null)" ]] && rmdir "$takeover" 2>/dev/null
    mkdir "$takeover" 2>/dev/null || return 1
    if run_lock_live; then rmdir "$takeover" 2>/dev/null; return 1; fi
    owner="$(cat "$lockdir/pid" 2>/dev/null)"
    rm -rf "$lockdir"
    note "warn: cleared lock; its run ${owner:-?} is gone"
    mkdir "$lockdir" 2>/dev/null || { rmdir "$takeover" 2>/dev/null; return 1; }
    print -r -- "$1" > "$lockdir/pid" 2>/dev/null
    rmdir "$takeover" 2>/dev/null
    return 0
  fi
  print -r -- "$1" > "$lockdir/pid" 2>/dev/null
  return 0
}
# drop_run_lock <pid>: removes the queue lock only when pid owns it
drop_run_lock() {
  [[ -r "$HOME_DIR/lock/pid" && "$(cat "$HOME_DIR/lock/pid" 2>/dev/null)" == "$1" ]] || return 0
  rm -rf "$HOME_DIR/lock"
}
# implement_live, or a launch under a minute ago (launch.json is written then): implement.sh starts
# detached and takes implement.lock only after the launching tick may have dropped the queue lock
implement_near() {
  implement_live || [[ -n "$(find "$HOME_DIR/launch.json" -mmin -1 2>/dev/null)" ]]
}
# Stops a live implement session whose ticket's PR merged or closed after the session started and has
# stayed so for AGENT_QUEUE_DRIFT_GRACE minutes (15). The PR number is cached from watch.json in
# implement.lock/pr; GitHub is read only when the watch has no entry or says merged or closed, and it
# decides. Only a PR on the ticket's own branch counts, and a closed one with an open replacement on
# that branch prefix is left alone. A session started for an already ended PR never matches, and
# neither does a pid that is no longer implement.sh.
# implement.sh sees the stop file, records stopped and sends the notice. A stop that has not taken
# gets TERM again after 5 min and one warn after 15; never KILL.
implement_drift() {
  setopt local_options no_err_exit
  local lock="$HOME_DIR/implement.lock" key ticket pr cached out row state end head prefix open wstate now since stopat age grace kind=merged owner reason
  implement_live || return 0
  zmodload -F zsh/stat b:zstat 2>/dev/null || return 0
  owner="$(cat "$lock/pid" 2>/dev/null)"
  [[ "$owner" == <-> ]] || return 0
  # A lock left by a killed run can name a pid since reused by another process
  [[ "$(ps -o command= -p "$owner" 2>/dev/null)" == *implement.sh* ]] || return 0
  now="$(date +%s)"
  if [[ -e "$lock/stop" ]]; then
    stopat="$(zstat +mtime "$lock/stop" 2>/dev/null)"
    [[ "$stopat" == <-> ]] || return 0
    age=$(( now - stopat ))
    (( age >= 300 )) && kill -TERM "$owner" 2>/dev/null
    if (( age >= 900 )) && [[ ! -e "$lock/stop-warned" ]]; then
      : > "$lock/stop-warned" 2>/dev/null || return 0
      ticket="$(cat "$lock/key" 2>/dev/null)"
      ticket="${ticket%% *}"
      note "warn: drift: the stop on $ticket has not taken after 15 min"
      record warn "$ticket" "drift: the stop on $ticket has not taken after 15 min"
    fi
    return 0
  fi
  key="$(cat "$lock/key" 2>/dev/null)"
  ticket="${key%% *}"
  [[ "$ticket" == COD-<-> ]] || return 0
  pr="$(jq -r --arg t "$ticket" '.[$t] | objects | .pr | numbers | tostring' "$HOME_DIR/watch.json" 2>/dev/null)"
  if [[ "$pr" == <-> ]]; then
    cached="$(cat "$lock/pr" 2>/dev/null)"
    [[ "$cached" == "$pr" ]] || print -r -- "$pr" > "$lock/pr" 2>/dev/null
  fi
  pr="$(cat "$lock/pr" 2>/dev/null)"
  [[ "$pr" == <-> ]] || return 0
  wstate="$(jq -r --arg t "$ticket" '.[$t] | objects | .state // "open"' "$HOME_DIR/watch.json" 2>/dev/null)"
  [[ -z "$wstate" || "$wstate" == (merged|closed) ]] || return 0
  prefix="${(L)ticket}-"
  out="$(gh_read gh pr view "$pr" --repo codeware-sthlm/cdwr --json state,mergedAt,closedAt,headRefName 2>/dev/null)" || return 0
  row="$(jq -r '[.state // "-", ((if .state == "MERGED" then .mergedAt elif .state == "CLOSED" then .closedAt else null end)
    // "" | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601? // 0), .headRefName // "-"] | join(" ")' <<<"$out" 2>/dev/null)"
  read -r state end head <<<"$row"
  [[ "$state" == (MERGED|CLOSED) && "$end" == <-> && "$head" == "$prefix"* ]] || return 0
  [[ "$state" == CLOSED ]] && kind=closed
  grace="${AGENT_QUEUE_DRIFT_GRACE:-15}"
  [[ "$grace" == <-> ]] || grace=15
  since="$(zstat +mtime "$lock/pid" 2>/dev/null)"
  [[ "$since" == <-> ]] || return 0
  (( end > since )) || return 0
  (( now - end >= grace * 60 )) || return 0
  if [[ "$state" == CLOSED ]]; then
    open="$(gh_read gh pr list --repo codeware-sthlm/cdwr --state open --json number,headRefName --limit 1000 2>/dev/null)" || return 0
    # A full page may hide the replacement: leave the session alone
    jq -e --arg p "$prefix" 'type == "array" and length < 1000 and all(.[]; .headRefName | startswith($p) | not)' <<<"$open" >/dev/null 2>&1 || return 0
  fi
  reason="PR $pr $kind $(( (now - end) / 60 )) min ago"
  print -r -- "$reason" > "$lock/stop" 2>/dev/null || return 0
  kill -TERM "$owner" 2>/dev/null
  note "drift: stopped the implement session on $ticket: $reason"
  return 0
}

source "${0:A:h}/checkin.sh"
source "${0:A:h}/telemetry.sh"
telemetry_env_search "$REPO"
# Where session-hook.sh finds the key: the path goes to the sessions, never the key
[[ -r "$REPO/tools/cdwr/.env" ]] && export AGENT_QUEUE_ENV_FILE="$REPO/tools/cdwr/.env"
# Every tick drains the notify spool, the platform and paused ones too (they exit below)
$check || notices_drain "$HOME_DIR" || true
# The container's relay forwards everything itself; elsewhere this host backs it up when it is down
if ! $check && [[ "${AGENT_QUEUE_HOST:-}" != container ]]; then notices_fallback "$HOME_DIR" || true; fi

source "${0:A:h}/github-app.sh"

# The platform step's credentials, read like the telemetry key: from the environment or the same
# env files as plain KEY=VALUE text, never sourced; whatever is already set wins. They stay shell
# variables and are never exported (an exported one is unexported here), so no child inherits
# them, claude sessions included: record_platform names them on its own command line. Only the
# database and Fly ones turn the step on; the Infisical, Sentry and Umami ones are optional reads.
# The backup url turns on only the backup step (record_backup).
PLATFORM_VARS=(FLY_API_TOKEN PLATFORM_DATABASE_URL PLATFORM_BACKUP_DATABASE_URL PLATFORM_INFISICAL_CLIENT_ID PLATFORM_INFISICAL_CLIENT_SECRET PLATFORM_INFISICAL_PROJECT_ID PLATFORM_SENTRY_AUTH_TOKEN PLATFORM_SENTRY_ORG PLATFORM_UMAMI_URL PLATFORM_UMAMI_API_KEY)
# The write credentials of the desk's restart, rollback and gate commands, read the same way and kept apart
# from the read-only ones above: only desk_cdwr names them, on the command line of the cdwr call
# that applies a command, so the platform read never holds a credential that writes. The apply
# list's migrations use DESK_SUPABASE_DB_URL, named only by apply_cdwr.
DESK_VARS=(DESK_FLY_TOKEN DESK_INFISICAL_CLIENT_ID DESK_INFISICAL_CLIENT_SECRET DESK_INFISICAL_PROJECT_ID DESK_SUPABASE_DB_URL)
unexported_env() {
  local v file line key value common
  local -a names=("$@")
  for v in $names; do
    [[ -z "${(P)v+x}" ]] || typeset -g +x "$v"
  done
  common="$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" || common=""
  for file in "${AGENT_QUEUE_VAULT_FILE:-}" "${AGENT_QUEUE_ENV_FILE:-}" "$REPO/tools/cdwr/.env" "${common:+${common:h}/tools/cdwr/.env}"; do
    [[ -n "$file" && -r "$file" ]] || continue
    for line in "${(@f)$(<"$file")}"; do
      [[ "$line" == [A-Z_]*=* ]] || continue
      key="${line%%=*}"
      (( ${names[(Ie)$key]} )) || continue
      value="${line#*=}"
      value="${${value#[\"\']}%[\"\']}"
      [[ -n "${(P)key:-}" ]] || { typeset -g "$key=$value"; typeset -g +x "$key"; }
    done
  done
  return 0
}
platform_env() { unexported_env $PLATFORM_VARS; }
platform_env
unexported_env $DESK_VARS
# The desk's address for the review's daily notice; not a secret, read the same way
unexported_env AGENT_DESK_URL
unexported_env AGENT_COPILOT_TOKEN
platform_on() { [[ -n "${PLATFORM_DATABASE_URL:-}" && -n "${FLY_API_TOKEN:-}" ]]; }
desk_platform_on() {
  [[ -n "${DESK_FLY_TOKEN:-}" && -n "${DESK_INFISICAL_CLIENT_ID:-}" && -n "${DESK_INFISICAL_CLIENT_SECRET:-}" && -n "${DESK_INFISICAL_PROJECT_ID:-}" ]]
}

# One PR as the watch and the desk's copilot and merge commands read it
read -r -d '' PR_QUERY <<'GQL' || true
query($n: Int!) {
  repository(owner: "codeware-sthlm", name: "cdwr") {
    pullRequest(number: $n) {
      id
      title
      headRefName
      headRefOid
      state
      isDraft
      mergedAt
      mergeCommit { oid }
      reviewDecision
      files(first: 100) { pageInfo { hasNextPage } nodes { path changeType } }
      mergeable
      mergeStateStatus
      mergeQueueEntry { state }
      commits(last: 1) { totalCount nodes { commit { statusCheckRollup { state } } } }
      reviewThreads(first: 100) {
        pageInfo { hasNextPage }
        nodes {
          id
          isResolved
          opener: comments(first: 1) { nodes { author { login } } }
          comments(last: 1) { nodes { author { __typename login } body } }
        }
      }
      reviewRequests(first: 20) {
        nodes { requestedReviewer { __typename ... on Bot { login } ... on User { login } } }
      }
      reviews(last: 50) { nodes { author { login } } }
      latestReviews(first: 20) { nodes { state commit { oid } author { __typename login } } }
      timelineItems(last: 1, itemTypes: [REMOVED_FROM_MERGE_QUEUE_EVENT]) {
        nodes { ... on RemovedFromMergeQueueEvent { reason createdAt } }
      }
    }
  }
}
GQL
# The desk's merge: the PR joins main's merge queue, only while its head is the one checked
read -r -d '' ENQUEUE <<'GQL' || true
mutation($id: ID!, $oid: GitObjectID) {
  enqueuePullRequest(input: { pullRequestId: $id, expectedHeadOid: $oid }) { mergeQueueEntry { state } }
}
GQL

# jq's stderr goes to a file, since every call that can fail runs in a command substitution; each
# call overwrites it, and a failure still prints it for the calls nobody checks. watch_err prints
# its first line as " (<line>)", cut to 120 characters, or nothing.
# watch.jq sits beside this script: the installed copy under the queue home, or the checkout's
# when an attended-only machine's `status` runs the checkout's run.sh
WATCH_DIR="${0:A:h}"
watch() {
  jq -L "$WATCH_DIR" "$@" 2> "$SCRATCH/watch.$$.err" && return 0
  local st=$?
  cat "$SCRATCH/watch.$$.err" >&2
  return $st
}
watch_err() {
  setopt local_options no_err_exit extended_glob
  local line=""
  [[ -s "$SCRATCH/watch.$$.err" ]] && IFS= read -r line < "$SCRATCH/watch.$$.err"
  line="${${line##[[:space:]]#}%%[[:space:]]#}"
  [[ -n "$line" ]] && print -rn -- " (${line[1,120]})"
  return 0
}

# gh_identity: exports the GitHub App's token for the reads of the calling subshell, so call it
# only inside a command substitution. On failure sets gh_reason and returns 1, leaving the reads
# to the machine's own login.
gh_reason=""
gh_identity() {
  # Its own file: implement.sh writes github-app.err and may run at the same time
  local errf="$SCRATCH/github-app.run.$$.err"
  if { app_env "$REPO/tools/cdwr/.env" && app_token; } 2> "$errf"; then
    rm -f "$errf"; return 0
  fi
  gh_reason="$(tr '\n' ' ' < "$errf" | sed 's/ *$//')"
  rm -f "$errf"
  return 1
}
# Same, with the fallback noted; --check logs nothing
gh_identity_or_note() {
  gh_identity && return 0
  $check || note "warn: GitHub reads as the signed-in user: ${gh_reason:-no reason given}"
  return 0
}

# Håkan's fine-grained token for the Copilot request, used only when the app is refused: read by
# unexported_env like the platform's, from the vault file or tools/cdwr/.env. Empty when there is none.
copilot_token() { print -r -- "${AGENT_COPILOT_TOKEN:-}"; }

# desk_pr_check <copilot|merge> <ticket> <pr>: prints `ok <node id> <head oid>` when the command
# may go ahead, else the reason to refuse it. Only a PR the watch already holds for that ticket is
# touched, so a desk token reaches no other PR, and the PR is read again here, as the app, so a desk
# showing old data can't merge a PR that changed since. A merge reads main's branch rules too, and
# refuses when they can't be read (desk_verdict). Run it in a command substitution.
desk_pr_check() {
  setopt local_options no_err_exit
  local kind=$1 ticket=$2 pr=$3 node rules=null
  [[ "$ticket" == COD-<-> && "$pr" == <-> ]] || { print -r -- "bad ticket or PR"; return 0; }
  jq -e --arg t "$ticket" --argjson pr "$pr" '.[$t].pr == $pr' "$HOME_DIR/watch.json" >/dev/null 2>&1 ||
    { print -r -- "PR $pr is not watched for $ticket"; return 0; }
  gh_identity || { print -r -- "no GitHub app"; return 0; }
  node="$(gh api graphql -f query="$PR_QUERY" -F n="$pr" --jq '.data.repository.pullRequest' 2>/dev/null)"
  [[ -n "$node" && "$node" != null ]] || { print -r -- "could not read PR $pr"; return 0; }
  if [[ "$kind" == merge ]]; then
    # Anything but a JSON array would break --argjson; null refuses the merge
    rules="$(gh api 'repos/codeware-sthlm/cdwr/rules/branches/main?per_page=100' 2>/dev/null)"
    jq -e 'type == "array"' >/dev/null 2>&1 <<<"$rules" || rules=null
  fi
  watch -r --arg kind "$kind" --argjson rules "$rules" 'include "watch"; include "guard"; desk_verdict($kind; $rules)' <<<"$node" ||
    print -r -- "watch.jq failed$(watch_err)"
}

# True when the PR, read again as the app, has Copilot requested or reviewed (pr_state.copilot)
copilot_asked() {
  local s
  s="$(gh api graphql -f query="$PR_QUERY" -F n="$1" --jq '.data.repository.pullRequest' 2>/dev/null |
    watch -r 'include "watch"; include "guard"; pr_state.copilot')"
  [[ "$s" == requested || "$s" == reviewed ]]
}

# copilot_request <pr>: asks Copilot to review the PR, as the app first. It falls back on
# copilot_token when the app is missing or refused, or when GitHub takes the call without adding Copilot (an
# author with no Copilot seat). Shared by the desk's copilot command and the watch's own request.
# Prints the reason and returns 1 on failure. Run it in a command substitution.
copilot_request() {
  setopt local_options no_err_exit
  local pr=$1 out="" token
  local -a request=(gh api -X POST "repos/codeware-sthlm/cdwr/pulls/$pr/requested_reviewers"
    -f 'reviewers[]=copilot-pull-request-reviewer[bot]' --silent)
  # Without the app the token is still tried, and the PR is read again as the token
  if gh_identity; then
    out="$("${request[@]}" 2>&1)" && copilot_asked "$pr" && return 0
  else
    out="no GitHub app"
  fi
  token="$(copilot_token)"
  if [[ -n "$token" ]]; then
    out="$(GH_TOKEN="$token" GITHUB_TOKEN="$token" "${request[@]}" 2>&1)" &&
      GH_TOKEN="$token" GITHUB_TOKEN="$token" copilot_asked "$pr" && return 0
  fi
  [[ -n "$out" ]] || out="GitHub did not add Copilot as a reviewer"
  out=${out%%$'\n'*}
  print -r -- "${out[1,160]:-GitHub refused}"
  return 1
}

# desk_pr_act <copilot|merge> <pr> <node id> <head oid>: the GitHub write, always as the app (the
# Copilot request as copilot_request makes it). Prints the reason and returns 1 on failure. Run it
# in a command substitution.
desk_pr_act() {
  setopt local_options no_err_exit
  local kind=$1 pr=$2 id=$3 oid=$4 out="" msg
  [[ "$kind" == copilot ]] && { copilot_request "$pr"; return; }
  gh_identity || { print -r -- "no GitHub app"; return 1; }
  case "$kind" in
    merge)
      out="$(gh api graphql -f query="$ENQUEUE" -f id="$id" -f oid="$oid" 2>&1)" && return 0 ;;
    *) out="unknown kind" ;;
  esac
  # GitHub's own words when a line of the output is its JSON error body, else the first line
  msg="$(jq -Rrn '[inputs | fromjson? | objects | .errors?[0]?.message? // empty | strings] | first // empty' <<<"$out" 2>/dev/null)"
  [[ -n "$msg" ]] && out=$msg
  out=${out%%$'\n'*}
  print -r -- "${out[1,160]:-GitHub refused}"
  return 1
}

# desk_cdwr <cdwr args>...: one cdwr command from $REPO with --yes --json, the desk's write
# credentials its only ones: naming FLY_ACCESS_TOKEN and INFISICAL_SERVICE_TOKEN keeps dotenv from
# filling another credential in from tools/cdwr/.env. The desk token goes in FLY_ACCESS_TOKEN too:
# flyctl reads it before FLY_API_TOKEN and takes an empty one as set, so it would find no token.
# Prints its stdout; stderr is dropped.
desk_cdwr() {
  ( cd "$REPO" && FLY_API_TOKEN="$DESK_FLY_TOKEN" FLY_ACCESS_TOKEN="$DESK_FLY_TOKEN" \
      INFISICAL_CLIENT_ID="$DESK_INFISICAL_CLIENT_ID" INFISICAL_CLIENT_SECRET="$DESK_INFISICAL_CLIENT_SECRET" \
      INFISICAL_PROJECT_ID="$DESK_INFISICAL_PROJECT_ID" INFISICAL_SERVICE_TOKEN="" \
      node tools/cdwr/bin/cdwr.mjs "$@" --yes --json 2>/dev/null </dev/null )
}

# desk_platform_argv <restart|rollback|gate> <args json>: the cdwr arguments, one per line, production only;
# returns 1 when the args don't hold. desk-command checked them already; this keeps a bad row off a
# command line. A close always generates the password.
desk_platform_argv() {
  setopt local_options no_err_exit extended_glob
  local tenant app action
  tenant="$(jq -r '.tenant // ""' <<<"$2" 2>/dev/null)"
  [[ "$tenant" == [a-z0-9][a-z0-9-]# ]] || return 1
  case "$1" in
    restart)
      app="$(jq -r '.app // ""' <<<"$2" 2>/dev/null)"
      [[ "$app" == cdwr-cms-[a-z0-9][a-z0-9-]# ]] || return 1
      print -rl -- fly restart "$app" ;;
    rollback)
      app="$(jq -r '.app // ""' <<<"$2" 2>/dev/null)"
      [[ "$app" == cdwr-(cms|headless)-"$tenant" ]] || return 1
      print -rl -- fly rollback "$app" ;;
    gate)
      action="$(jq -r '.action // ""' <<<"$2" 2>/dev/null)"
      [[ "$action" == (open|close) ]] || return 1
      print -rl -- tenant gate "$action" --env production --tenant "$tenant" ${${action:#open}:+--generate} ;;
    *) return 1 ;;
  esac
}

# desk_platform_check <restart|rollback|gate> <args json>: `ok` when the command may go ahead, else why not.
# The command's own dry run reads the live state, and platform_verdict compares it with what the
# desk sent. Run it in a command substitution.
desk_platform_check() {
  setopt local_options no_err_exit
  local -a cmd
  local out
  desk_platform_on || { print -r -- "no write credentials on $(telemetry_host)"; return 0; }
  cmd=("${(@f)$(desk_platform_argv "$1" "$2")}")
  [[ -n "${cmd[1]}" ]] || { print -r -- "bad args"; return 0; }
  out="$(desk_cdwr "${cmd[@]}" --dry-run)"
  [[ -n "$out" ]] || { print -r -- "the dry run printed nothing"; return 0; }
  watch -r --arg kind "$1" --argjson args "$2" 'include "watch"; include "guard"; platform_verdict($kind; $args)' <<<"$out" ||
    print -r -- "watch.jq failed$(watch_err)"
}

# desk_platform_act <restart|rollback|gate> <args json>: the write. A close's stdout holds the password, so
# it never reaches a variable: jq in the pipe keeps `.ok` and the reason alone, with the password the
# result carries replaced wherever it appears. The reason is the error message (`E`), or the
# `reason` a partial gate names its unread app with (`R`), which the gate builds from app names and
# Fly's read errors and never from the password. A gate's reason is cut at the gate key, and an error
# message is also stripped of anything shaped like a generated password, since a close that threw
# may name a password its result no longer carries. Prints the reason and returns 1 on failure. Run
# it in a command substitution.
desk_platform_act() {
  setopt local_options no_err_exit extended_glob
  local -a cmd
  local out msg src
  desk_platform_on || { print -r -- "no write credentials on $(telemetry_host)"; return 1; }
  cmd=("${(@f)$(desk_platform_argv "$1" "$2")}")
  [[ -n "${cmd[1]}" ]] || { print -r -- "bad args"; return 1; }
  # Two lines: .ok, then the reason on failure behind its source letter
  out="$(desk_cdwr "${cmd[@]}" | jq -r '
    def redact($p): if $p == "" then . else split($p) | join("…") end;
    ((.result | objects | .password | strings) // "") as $p
    | ((.result | objects | .reason | strings) // null) as $why
    | (.ok | tostring),
      (if .ok == true then ""
       elif .error then "E" + ((.error.message // "") | redact($p))
       elif .ok == false and $why then "R" + ($why | redact($p))
       elif .ok == false then "Eonly partly applied, see cdwr history on the host"
       else "" end)' 2>/dev/null)"
  [[ "${out%%$'\n'*}" == true ]] && return 0
  [[ "$out" == *$'\n'* ]] && msg=${out#*$'\n'}
  out=""
  msg=${msg%%$'\n'*}
  src=${msg[1]}
  msg=${msg[2,-1]}
  if [[ "$1" == gate ]]; then
    msg=${msg%%SITE_GATE_PASSWORD*}
    [[ "$src" == R ]] || msg=${msg//[A-Za-z0-9_-](#c20,)/…}
    msg=${msg%%[[:space:]]#}
  fi
  print -r -- "${msg[1,160]:-cdwr failed}"
  return 1
}

# triage_request_check <shortId>: whether a desk `triage` may queue this Sentry issue as a retry. Prints
# ok, or why not: an issue with a verdict is triaged, a `retry`, or a `tried` the gate will still run, is
# queued already. One that gave up, one resolved in Sentry when it was read (Håkan may have reopened
# it), a `tried` stuck on its last attempt, or one with a final verdict that sentry-lasting.json reads as
# regressed and last seen after that verdict, which is not a re-triage (`back`; same freshness rule as triage_gate), may be asked again.
# Above apply_commands, which runs before the rest of the file is read.
triage_request_check() {
  setopt local_options no_err_exit
  local id="$1" file="$HOME_DIR/sentry-triage.json" lasting="$HOME_DIR/sentry-lasting.json" verdict
  [[ "$id" =~ '^[A-Z][A-Z0-9-]*$' ]] || { print "bad short id"; return 0; }
  [[ -s "$file" ]] || { print ok; return 0; }
  verdict="$(jq -er --arg id "$id" 'if type == "object" then (.[$id] | if type == "object" then
      (.verdict // "" | tostring) as $v | if $v == "tried" and (.attempts // 0) >= 3 then "stuck" else $v end
    else "" end) else error("not an object") end' "$file" 2>/dev/null)" || { print "sentry-triage.json does not parse"; return 0; }
  case "$verdict" in
    ""|gave-up|stuck|resolved) print ok ;;
    retry|tried) print "already queued" ;;
    *)
      # A missing or unparsable lasting file leaves the refusal as it was
      if [[ "$verdict" == (bug|transient|noise) && -s "$lasting" ]] &&
        jq -e --arg id "$id" --slurpfile done "$file" '
          def ago($s): now - $s | strftime("%Y-%m-%dT%H:%M:%SZ")[0:19];
          select((.at | type) == "string" and .at[0:19] >= ago(7200) and (.issues | type) == "object")
          | .issues[$id] | select(type == "object" and .reason == "regressed" and $done[0][$id].back != true
              and (.lastSeen | type) == "string" and .lastSeen[0:19] > (($done[0][$id].at // "")[0:19]))' "$lasting" >/dev/null 2>&1; then
        print ok
      else
        print -r -- "already triaged: ${verdict[1,40]}"
      fi ;;
  esac
}

# triage_request <shortId>: leaves a desk triage for triage_take_requests, as a file named by the short
# id. apply_commands runs before the run lock, so it never writes sentry-triage.json itself.
triage_request() {
  [[ "$1" =~ '^[A-Z][A-Z0-9-]*$' ]] || return 1
  mkdir -p "$HOME_DIR/triage-requests" && : > "$HOME_DIR/triage-requests/$1"
}

# A pending desk command older than this is refused as expired, never replayed: the desk-command
# function's STALE_MS, so a host back from a long silence fires no old run, pause or cap
DESK_STALE_SECS=7200
# This host's pending desk commands (the desk-command function stores them; abandon it applies
# itself), applied in id order before the pause is read, so the last one wins and a resume lifts
# the pause this tick. Each row is acked first, a PATCH on status=eq.pending, and its file changed
# only when that ack landed: of two overlapping ticks only one applies a row and writes its
# activity row, and a row whose ack failed is left as it was for the next tick. A list that can't
# be read applies nothing. --check only counts them.
apply_commands() {
  telemetry_on || return 0
  setopt local_options no_err_exit
  local host rows line id kind actor at ticket pr args value verdict why change effect body acked stamp now target ranat level mute
  host="$(telemetry_host)"
  # A drop waits for drop_pass, an idea decision for idea_pass, a refinement accept for refine_pass
  # and a chat-file for chat_pass, after the watch: Linear is not reachable yet here
  rows="$(supabase_select desk_commands "host=eq.$(jq -nr --arg h "$host" '$h | @uri')&status=eq.pending&kind=not.in.(abandon,drop,idea-accept,idea-decline,refine-accept,chat-file)&order=id.asc&select=id,at,kind,args,actor")"
  if $check; then say "commands: $(jq 'length' <<<"$rows" 2>/dev/null || print 0) pending"; return 0; fi
  now="$(date +%s)"
  # One line per row: id, kind, actor, at in epoch seconds (0 when unreadable, so expired), ticket
  # and pr (`-` when absent: a tab is whitespace to read, so an empty field would shift the rest), the
  # args as compact JSON (never empty), value
  for line in "${(@f)$(jq -r '.[] | [.id, .kind, (.actor // "unknown"),
      (.at | tostring | sub("\\.[0-9]+"; "") | sub("\\+00(:00)?$"; "Z") | fromdateiso8601? // 0),
      (.args.ticket // "-" | tostring), (.args.pr // "-" | tostring), (.args // {} | tojson),
      (.args.value // "" | tostring)] | @tsv' <<<"$rows" 2>/dev/null)}"; do
    [[ -n "$line" ]] || continue
    IFS=$'\t' read -r id kind actor at ticket pr args value <<<"$line"
    [[ "$id" == <-> ]] || continue
    verdict=applied why="" change="" effect="" target=""
    if [[ "$at" != <-> ]] || (( now - at > DESK_STALE_SECS )); then
      verdict=refused why=expired
    else
      case "$kind" in
        pause)
          if [[ -e "$HOME_DIR/paused" ]]; then why="already paused"; else effect=pause; fi
          change="paused from the desk ($actor)" ;;
        resume)
          if [[ -e "$HOME_DIR/paused" ]]; then effect=resume; else why="not paused"; fi
          change="resumed from the desk ($actor)" ;;
        run)
          # In the container the listener woke this run; on the Mac the tick is the run. A run
          # holding the lock would make this one exit busy, so the request is refused, not lost.
          if [[ -e "$HOME_DIR/paused" ]]; then verdict=refused why=paused
          elif run_lock_live; then verdict=refused why="a run is in progress"
          else why="this run" change="run requested from the desk ($actor)"; fi ;;
        review)
          # One review an hour, whatever asked; the request is read by the next idle tick
          ranat="$(cat "$HOME_DIR/review-ran-at" 2>/dev/null)"
          if [[ "$ranat" == <-> ]] && (( now - ranat < 3600 )); then
            zmodload zsh/datetime
            verdict=refused why="a review ran at $(strftime %H:%M "$ranat")"
          elif [[ -e "$HOME_DIR/review-requested" ]]; then why="already requested"
          else effect=review change="review requested from the desk ($actor)"; fi ;;
        limit)
          if [[ "$value" == <-> ]] && (( value >= 1 && value <= 20 )); then
            effect=limit change="PR limit set to $value from the desk ($actor)"
          else verdict=refused why="bad value"; fi ;;
        cap)
          if [[ "$value" == <->(|.<->) ]] && (( value <= 500 )); then
            effect=implement-cap change="implement cap set to \$$value from the desk ($actor)"
          else verdict=refused why="bad value"; fi ;;
        chat-cap)
          if [[ "$value" == <->(|.<->) ]] && (( value <= 500 )); then
            effect=chat-cap change="chat cap set to \$$value from the desk ($actor)"
          else verdict=refused why="bad value"; fi ;;
        notify)
          level="$(jq -r '.level // ""' <<<"$args" 2>/dev/null)"
          mute="$(jq -r '.muteUntil // ""' <<<"$args" 2>/dev/null)"
          if [[ "$level" == (urgent|action|all) ]] &&
            { [[ -z "$mute" ]] || [[ "$mute" =~ '^[0-9]{4}-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9](\.[0-9]+)?Z$' ]]; }; then
            effect=notify change="notify dial set to $level"
            [[ -z "$mute" ]] || change="$change, muted until $mute"
            change="$change from the desk ($actor)"
          else verdict=refused why="bad value"; fi ;;
        copilot|merge)
          # Checked against a fresh read before the ack; the write itself follows it
          why="$(desk_pr_check "$kind" "$ticket" "$pr")"
          if [[ "$why" == ok\ * ]]; then
            target="${why#ok }" why="" effect="$kind"
            if [[ "$kind" == merge ]]; then change="PR $pr added to the merge queue from the desk ($actor)"
            else change="Copilot review requested on PR $pr from the desk ($actor)"; fi
          else verdict=refused; [[ -n "$why" ]] || why="no answer"; fi ;;
        restart|rollback|gate)
          # Checked by the command's own dry run before the ack, as the PR commands are by their read
          why="$(desk_platform_check "$kind" "$args")"
          if [[ "$why" == ok ]]; then
            why="" effect="$kind"
            if [[ "$kind" == restart ]]; then change="restarted $(jq -r '.app' <<<"$args") from the desk ($actor)"
            elif [[ "$kind" == rollback ]]; then change="rolled back $(jq -r '.app' <<<"$args") from the desk ($actor)"
            else change="$(jq -r '"site \(if .action == "open" then "opened" else "closed" end) for \(.tenant)"' <<<"$args") from the desk ($actor)"; fi
          else verdict=refused; [[ -n "$why" ]] || why="no answer"; fi ;;
        triage)
          # Queued as a retry with fresh attempts; triage_gate runs it within its hourly hold
          target="$(jq -r '.shortId // ""' <<<"$args" 2>/dev/null)"
          why="$(triage_request_check "$target")"
          if [[ "$why" == ok ]]; then why="" effect=triage change="triage of $target queued from the desk ($actor)"
          else verdict=refused; fi ;;
        *) verdict=refused why="unknown kind" ;;
      esac
    fi
    [[ "$verdict" == refused ]] && change="$kind refused from the desk ($actor): $why"
    stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    body="$(jq -nc --arg s "$verdict" --arg n "$why" --arg at "$stamp" \
      '{status: $s, applied_at: $at, note: (if $n == "" then null else $n end)}')"
    acked="$(supabase_patch desk_commands "id=eq.$id&status=eq.pending" "$body")"
    if [[ "$(jq 'length' <<<"$acked" 2>/dev/null)" != 1 ]]; then
      note "desk command $id ($kind): not acked here, left to the tick that did or the next one"
      continue
    fi
    case "$effect" in
      pause) : > "$HOME_DIR/paused" ;;
      resume) rm -f "$HOME_DIR/paused" ;;
      review) : > "$HOME_DIR/review-requested" ;;
      limit|implement-cap|chat-cap)
        print -r -- "$value" > "$HOME_DIR/$effect.tmp" && mv "$HOME_DIR/$effect.tmp" "$HOME_DIR/$effect" ;;
      notify)
        print -r -- "$level" > "$HOME_DIR/notify-level.tmp" && mv "$HOME_DIR/notify-level.tmp" "$HOME_DIR/notify-level" &&
          if [[ -n "$mute" ]]; then
            print -r -- "$mute" > "$HOME_DIR/notify-mute-until.tmp" && mv "$HOME_DIR/notify-mute-until.tmp" "$HOME_DIR/notify-mute-until"
          else rm -f "$HOME_DIR/notify-mute-until"; fi ;;
    esac || { note "warn: desk command $id ($kind): acked, but $effect could not be written"; record warn "" "desk command $id: $effect not written"; }
    # A GitHub write that fails after the ack turns the row refused, with GitHub's reason
    if [[ "$effect" == (copilot|merge) ]] && ! why="$(desk_pr_act "$kind" "$pr" ${=target})"; then
      [[ -n "$why" ]] || why="GitHub refused"
      verdict=refused change="$kind refused from the desk ($actor): $why"
      supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg n "$why" '{status: "refused", note: $n}')" >/dev/null
    fi
    # And a triage whose request could not be left
    if [[ "$effect" == triage ]] && ! triage_request "$target"; then
      why="not written" verdict=refused change="$kind refused from the desk ($actor): $why"
      supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg n "$why" '{status: "refused", note: $n}')" >/dev/null
    fi
    # Same for a restart, rollback or gate whose cdwr command fails after the ack
    if [[ "$effect" == (restart|rollback|gate) ]] && ! why="$(desk_platform_act "$kind" "$args")"; then
      [[ -n "$why" ]] || why="cdwr failed"
      verdict=refused change="$kind refused from the desk ($actor): $why"
      supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg n "$why" '{status: "refused", note: $n}')" >/dev/null
    fi
    note "desk command $id ($kind): $verdict${why:+ ($why)}"
    [[ "$ticket" == - ]] && ticket=""
    supabase_upsert activity event_id "$(jq -nc --arg id "desk:$id" --arg at "$stamp" --arg change "$change" --arg host "$host" \
      --arg ticket "$ticket" \
      '{event_id: $id, at: $at, ticket: (if $ticket == "" then null else $ticket end), actor: "human", change: $change, host: $host}')" merge
  done
  return 0
}
$platform || apply_commands

source "${0:A:h}/platform.sh"

# Between runs: no desk commands, no pause, no queue lock
if $platform; then
  platform_due && record_platform move
  motion_watch
  exit 0
fi

# A nightly dump of the cms database into $HOME_DIR/backups, made by `cdwr agent backup`. It runs
# every tick, a paused one too, but starts only once a day: from 02:00 local time, when
# backup-ran-on does not already name today (written at the start, so a failing night is not retried
# every tick; the desk's stale-backup problem covers it). AGENT_QUEUE_BACKUP_HOUR stands in for the
# local hour in tests. Detached with a deadline of its own (AGENT_QUEUE_BACKUP_DEADLINE, in
# seconds, default 15 minutes); a backup.lock directory keeps two runs apart and one older than 20
# minutes is taken over. The detached wrapper writes a failure to backup-failed, and the next tick
# warns about it, at most once an hour. It writes no telemetry, so it needs no Supabase key.
# Without PLATFORM_BACKUP_DATABASE_URL it does nothing.
backup_warn() {
  local stamp="$HOME_DIR/backup-warned-at" last
  note "warn: backup: $1"
  last="$(cat "$stamp" 2>/dev/null)"
  [[ "$last" == <-> ]] || last=0
  (( $(date +%s) - last > 3600 )) || return 0
  date +%s > "$stamp"
  record warn "" "backup: $1"
  notice urgent backup "Backup: $1"
}
record_backup() {
  $check && return 0
  setopt local_options no_err_exit
  [[ -n "${PLATFORM_BACKUP_DATABASE_URL:-}" ]] || return 0
  local lockdir="$HOME_DIR/backup.lock" failed="$HOME_DIR/backup-failed" deadline="${AGENT_QUEUE_BACKUP_DEADLINE:-900}" hour today
  if [[ -r "$failed" ]]; then
    backup_warn "$(cat "$failed")"
    rm -f "$failed"
  fi
  hour="${AGENT_QUEUE_BACKUP_HOUR:-$(date +%H)}"
  [[ "$hour" == <-> ]] || return 0
  (( 10#$hour >= 2 )) || return 0
  today="$(date +%F)"
  [[ "$(cat "$HOME_DIR/backup-ran-on" 2>/dev/null)" == "$today" ]] && return 0
  if [[ -d "$lockdir" && -n "$(find "$lockdir" -maxdepth 0 -mmin +20 2>/dev/null)" ]]; then
    rm -rf "$lockdir" && note "warn: cleared backup.lock; its run is gone"
  fi
  mkdir "$lockdir" 2>/dev/null || return 0
  print -r -- "$today" > "$HOME_DIR/backup-ran-on"
  rm -f "$HOME_DIR/backup-timeout"
  note "backup: started"
  ( cd "$REPO" || { rmdir "$lockdir"; exit 0; }
    PLATFORM_BACKUP_DATABASE_URL="$PLATFORM_BACKUP_DATABASE_URL" AGENT_QUEUE_HOME="$HOME_DIR" \
      node tools/cdwr/bin/cdwr.mjs agent backup --yes --json >/dev/null 2>&1 </dev/null &
    cpid=$!
    ( sleep "$deadline"; : > "$HOME_DIR/backup-timeout"; kill -TERM $cpid 2>/dev/null ) &
    watchdog=$!
    wait $cpid
    rc=$?
    kill $watchdog 2>/dev/null
    if [[ -e "$HOME_DIR/backup-timeout" ]]; then
      rm -f "$HOME_DIR/backup-timeout"
      print -r -- "cdwr agent backup timed out after ${deadline}s" > "$failed"
    elif (( rc != 0 )); then
      print -r -- "cdwr agent backup failed ($rc)" > "$failed"
    fi
    rmdir "$lockdir" 2>/dev/null ) &!
  return 0
}

# A daily check of the platform for silent drift, made by `cdwr agent sweep`, which writes
# sweep.json to $HOME_DIR. Run like record_backup: every tick, a paused one too, but started only
# once a day from 03:00 local time (after the backup), with a sweep-ran-on stamp, a sweep.lock
# directory taken over after 20 minutes, a deadline (AGENT_QUEUE_SWEEP_DEADLINE, default 10
# minutes) and AGENT_QUEUE_SWEEP_HOUR for tests. A failure goes to sweep-failed and is warned about
# at most once an hour. The finding keys the previous sweep.json didn't have (its `new`) go out as
# one action notice. The pull request reads sign with a read-only app token, else go anonymous.
# Without FLY_API_TOKEN it does nothing.
sweep_warn() {
  local stamp="$HOME_DIR/sweep-warned-at" last
  note "warn: sweep: $1"
  last="$(cat "$stamp" 2>/dev/null)"
  [[ "$last" == <-> ]] || last=0
  (( $(date +%s) - last > 3600 )) || return 0
  date +%s > "$stamp"
  record warn "" "sweep: $1"
  notice action sweep "Sweep: $1"
}
record_sweep() {
  $check && return 0
  setopt local_options no_err_exit
  [[ -n "${FLY_API_TOKEN:-}" ]] || return 0
  local lockdir="$HOME_DIR/sweep.lock" failed="$HOME_DIR/sweep-failed" deadline="${AGENT_QUEUE_SWEEP_DEADLINE:-600}" hour today
  if [[ -r "$failed" ]]; then
    sweep_warn "$(cat "$failed")"
    rm -f "$failed"
  fi
  hour="${AGENT_QUEUE_SWEEP_HOUR:-$(date +%H)}"
  [[ "$hour" == <-> ]] || return 0
  (( 10#$hour >= 3 )) || return 0
  today="$(date +%F)"
  [[ "$(cat "$HOME_DIR/sweep-ran-on" 2>/dev/null)" == "$today" ]] && return 0
  if [[ -d "$lockdir" && -n "$(find "$lockdir" -maxdepth 0 -mmin +20 2>/dev/null)" ]]; then
    rm -rf "$lockdir" && note "warn: cleared sweep.lock; its run is gone"
  fi
  mkdir "$lockdir" 2>/dev/null || return 0
  print -r -- "$today" > "$HOME_DIR/sweep-ran-on"
  rm -f "$HOME_DIR/sweep-timeout"
  note "sweep: started"
  ( cd "$REPO" || { rmdir "$lockdir"; exit 0; }
    gh_read="$( { app_env "$REPO/tools/cdwr/.env" && app_token '{"pull_requests":"read","metadata":"read"}' &&
      print -r -- "$GH_TOKEN"; } 2>"$LOGS/github-app.sweep.err" )" || {
      gh_read=""
      note "warn: sweep: the pull request reads go anonymous: $(tr '\n' ' ' < "$LOGS/github-app.sweep.err" | sed 's/ *$//')"
    }
    rm -f "$LOGS/github-app.sweep.err"
    FLY_API_TOKEN="$FLY_API_TOKEN" PLATFORM_GITHUB_TOKEN="$gh_read" AGENT_QUEUE_HOME="$HOME_DIR" \
      node tools/cdwr/bin/cdwr.mjs agent sweep --yes --json >/dev/null 2>&1 </dev/null &
    cpid=$!
    ( sleep "$deadline"; : > "$HOME_DIR/sweep-timeout"; kill -TERM $cpid 2>/dev/null ) &
    watchdog=$!
    wait $cpid
    rc=$?
    kill $watchdog 2>/dev/null
    if [[ -e "$HOME_DIR/sweep-timeout" ]]; then
      rm -f "$HOME_DIR/sweep-timeout"
      print -r -- "cdwr agent sweep timed out after ${deadline}s" > "$failed"
    elif (( rc != 0 )); then
      print -r -- "cdwr agent sweep failed ($rc)" > "$failed"
    else
      added="$(jq -r '.new // [] | if length > 0 then "\(length) new: \(.[:5] | join(", "))\(if length > 5 then ", …" else "" end)" else empty end' \
        "$HOME_DIR/sweep.json" 2>/dev/null)" || added=""
      [[ -z "$added" ]] || notice action sweep "Sweep: $added"
    fi
    rmdir "$lockdir" 2>/dev/null ) &!
  return 0
}

# Before the queue lock, so a busy tick starts it too, right after a restart or rollback it applied
motion_watch

# A pause is deliberate: the tick takes no lock and still checks in ok, so the monitor does not
# alert. It publishes its queue state below, once that can be written.
paused=false
if [[ -e "$HOME_DIR/paused" ]] && ! $check; then paused=true; fi
fetched=false
if ! $paused; then
  # --check only reads the lock: taking it would hold back the scheduler's own run
  if $check; then
    run_lock_live && { say "busy: a run is in progress"; exit 0; }
  else
    if ! take_run_lock $$; then say "busy: a run is in progress"; exit 0; fi
    trap 'drop_run_lock $$' EXIT
  fi
  # Under the lock, so no claude run is mid-flight on the checkout: the collection runs main's code
  if ! $check && platform_on && telemetry_on; then
    if implement_near; then
      note "platform: an implementing session runs, collecting without the move to main"
    elif git -C "$REPO" fetch -q origin 2>/dev/null; then
      fetched=true
      to_main platform
    else
      note "warn: fetch failed"
    fi
  fi
fi
record_platform
record_backup
record_sweep
CHECKIN_ID=""

source "${0:A:h}/lib.sh"
source "${0:A:h}/waits.sh"
source "${0:A:h}/deploy-watch.sh"
source "${0:A:h}/triage.sh"
source "${0:A:h}/apply.sh"
source "${0:A:h}/daily.sh"

# Job state for queue_state and the run row: the interval launchd uses and whether the installed copy
# matches origin/main. Keep INTERVAL_SED in step with the line in agent.logic.ts.
PLIST="$HOME/Library/LaunchAgents/se.codeware.agent-queue.plist"
INTERVAL_SED='s/^export const RUN_INTERVAL_SECONDS = \([0-9][0-9]*\);$/\1/p'
# The container's listener is live: listener.json says so and it beat under 2 min ago
listener_live() {
  local beat
  beat="$(jq -r 'select(.state == "live") | .lastBeat | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601' "$HOME_DIR/listener.json" 2>/dev/null)" || return 1
  [[ "$beat" == <-> ]] && (( $(date +%s) - beat < 120 ))
}
# Prints the line; run in the current shell it also leaves job_kind and job_differs (a JSON array
# of what differs from origin/main, null when that can't be read) for job_state.
job_kind="" job_differs=null
job_line() {
  setopt local_options no_err_exit
  local dir=tools/cdwr/agent-queue secs want theirs f out kind=install
  local -a differs
  job_differs=null
  if [[ "${AGENT_QUEUE_HOST:-}" == container ]]; then
    # The container's copies under $HOME_DIR are the baked ones; a CI build bakes in its commit too
    kind=image
    [[ "${AGENT_IMAGE_SHA:-}" =~ '^[0-9a-f]{7,40}$' ]] && kind="image sha-${AGENT_IMAGE_SHA[1,7]}"
    secs="${RUN_INTERVAL_SECONDS:-}"
  else
    secs="$(plutil -extract StartInterval raw -o - "$PLIST" 2>/dev/null)"
  fi
  job_kind="$kind"
  if [[ $kind == image* && "${RUN_FALLBACK_SECONDS:-}" == <-> ]] && listener_live; then
    out="Job: live · fallback $(( RUN_FALLBACK_SECONDS / 60 )) min"
  elif [[ "$secs" == <-> ]]; then out="Job: every $(( secs / 60 )) min"; else out="Job: interval unknown"; fi
  want="$(git -C "$REPO" show origin/main:tools/cdwr/src/commands/agent/agent.logic.ts 2>/dev/null | sed -n "$INTERVAL_SED")"
  if [[ -z "$want" ]]; then print -r -- "$out · $kind unknown"; return 0; fi
  for f in lib.sh waits.sh deploy-watch.sh triage.sh apply.sh daily.sh platform.sh run.sh watch.jq guard.jq implement.sh chat.sh chat.jq github-app.sh notify.sh checkin.sh telemetry.sh deploy-gate.sh capabilities.sh capabilities.jq guard-config.sh linear-tools.txt hold-paths.txt; do
    theirs="$(git -C "$REPO" show "origin/main:$dir/$f" 2>/dev/null)" ||
      { print -r -- "$out · $kind unknown"; return 0; }
    [[ "$(cat "$HOME_DIR/$f" 2>/dev/null)" == "$theirs" ]] || differs+=("$f")
  done
  [[ "$secs" == "$want" ]] || differs+=(interval)
  job_differs="$(jq -nc '$ARGS.positional' --args "${differs[@]}")"
  if (( ${#differs} )); then print -r -- "$out · $kind out of date (${(j:, :)differs})"
  elif [[ $kind == image* ]]; then print -r -- "$out · $kind"
  else print -r -- "$out · install current"; fi
}

# The job line once per run, kept in $job for queue_state and the run row, and written to job.json,
# where a session reads whether the installed scripts that deny its tools are behind origin/main.
# Written with or without telemetry; --check writes nothing.
job=""
job_state() {
  $check && return 0
  setopt local_options no_err_exit
  local file="$HOME_DIR/job.json"
  # Through a file, not $(…): a subshell would keep job_kind and job_differs to itself
  job_line > "$file.line" 2>/dev/null
  job="$(<"$file.line")"
  rm -f "$file.line"
  jq -n --arg at "$(date -u +%FT%TZ)" --arg host "${AGENT_QUEUE_HOST:-launchd}" --arg kind "$job_kind" \
    --arg sha "${AGENT_IMAGE_SHA:-}" --arg line "$job" --argjson differs "${job_differs:-null}" \
    '{at: $at, host: $host, kind: $kind, imageSha: (if $sha == "" then null else $sha end), line: $line, differs: $differs}' \
    > "$file.tmp" 2>/dev/null && mv "$file.tmp" "$file"
  return 0
}

# Keeps runs.jsonl to its last 20 rows, and this run's Attended line and queue view for a later
# run that has no verdict of its own (record_queue_state falls back on them). Never a stop.
keep_state() {
  $check && return 0
  setopt local_options no_err_exit
  [[ -f "$RUNS" ]] && tail -n 20 "$RUNS" > "$RUNS.tmp" && mv "$RUNS.tmp" "$RUNS"
  [[ -n "$attended_line" ]] && print -r -- "$attended_line" > "$HOME_DIR/attended-line"
  [[ -n "$queue_view" ]] && print -r -- "$queue_view" > "$HOME_DIR/queue-view.json"
  return 0
}

# The day's implement spend from the ledger, 0 without one. A negative day (a correction, or a
# settle that once landed after midnight) counts as 0; an unreadable ledger prints null, which
# launch() refuses with its own reason.
spent_today() {
  setopt local_options no_err_exit
  local spent=0
  # jq prints `0` and still fails on a missing file, so check for it first
  if [[ -f "$HOME_DIR/implement-spend.jsonl" ]]; then
    spent="$(jq -s --arg d "$(date +%F)" '[.[] | select(.day == $d) | .cost] | add // 0' \
      "$HOME_DIR/implement-spend.jsonl" 2>/dev/null)" || spent=""
    if [[ "$spent" == (|-)<->(|.<->) ]]; then
      [[ "$spent" != -* ]] || spent=0
    else
      spent=null
    fi
  fi
  print -r -- "$spent"
}
# The daily implement cap in dollars: the file the desk sets, then the env, then 40; null when the setting is not a number
implement_cap() {
  local cap
  cap="$(tr -d '[:space:]' 2>/dev/null < "$HOME_DIR/implement-cap" || true)"
  [[ "$cap" == <->(|.<->) ]] || cap="${AGENT_QUEUE_IMPLEMENT_CAP_USD:-40}"
  [[ "$cap" == <->(|.<->) ]] || cap=null
  print -r -- "$cap"
}
# The job line as queue_state carries it: the day's spend against the cap, the month's chat spend against its cap, and a pause, after the
# line's own segments. The run row keeps the bare line, whose last segment is its version.
queue_job_line() {
  setopt local_options no_err_exit
  local line="$job" spent cap chat
  [[ -n "$line" ]] || return 0
  spent="$(spent_today)" cap="$(implement_cap)"
  [[ "$spent" != null && "$cap" != null ]] && line+=" · effort \$$(printf '%.2f' "$spent") of \$$cap"
  chat="$(chat_spent 2>/dev/null)" || chat=""
  [[ "$chat" == <->(|.<->) ]] && line+=" · chat \$$(printf '%.2f' "$chat") of \$$(chat_cap)"
  $paused && line+=" · paused"
  print -r -- "$line"
}
# Above the paused block, since record_queue_state reads the devlog gate on a paused tick too
# stamp_age <file>: whole days since the date a stamp file holds; empty when there is no stamp
stamp_age() {
  local ran
  ran="$(cat "$1" 2>/dev/null)"
  [[ "$ran" == <->-<->-<-> ]] || return 0
  print $(( ( $(date +%s) - $(date -j -f %F "$ran" +%s 2>/dev/null || date -d "$ran" +%s 2>/dev/null || echo 0) ) / 86400 ))
}

# This host's queue state as one row: the last run, the Attended and Suggested lines, the job
# line and the queue view. Detached like record_run.
record_queue_state() {
  $check && return 0
  telemetry_on || return 0
  setopt local_options no_err_exit
  local last attended suggested jl view watch renovate devlog review deploy notify devlog_next
  notify="$("$HOME_DIR/notify.sh" --dial 2>/dev/null)"
  last="$(date '+%F %H:%M') · $last_outcome${launch_note:+ · no launch: $launch_note}"
  # attended-published is the cache before attended-line, until a verdict replaces it
  attended="${attended_line:-$(cat "$HOME_DIR/attended-line" 2>/dev/null || cat "$HOME_DIR/attended-published" 2>/dev/null)}"
  suggested="$(cat "$HOME_DIR/suggested-line" 2>/dev/null)"
  jl="$(queue_job_line)"
  view="${queue_view:-$(cat "$HOME_DIR/queue-view.json" 2>/dev/null)}"
  watch="$(cat "$HOME_DIR/watch.json" 2>/dev/null)"
  renovate="$(cat "$HOME_DIR/renovate.json" 2>/dev/null)"
  devlog="$(cat "$HOME_DIR/devlog-line" 2>/dev/null)"
  review="$(cat "$HOME_DIR/review-line" 2>/dev/null)"
  deploy="$(cat "$HOME_DIR/deploy.json" 2>/dev/null)"
  devlog_next="$(devlog_next 2>/dev/null)"
  ( telemetry_queue_state "$last" "$attended" "$suggested" "$jl" "$view" "$watch" "$renovate" "$devlog" "$review" "$deploy" "$notify" "$devlog_next" ) &!
}

# A paused tick publishes the last run's Attended line and queue view with a paused job line, so
# the desk reads a pause rather than a silent scheduler, and checks in ok
if $paused; then
  last_outcome=paused
  job_state
  record_queue_state
  checkin ok
  exit 0
fi

linear_auth || { say "skip: no Linear credentials (AGENT_QUEUE_LINEAR_CLIENT_ID and _SECRET, the Keychain items linear-agent-queue-client-id and -client-secret, or the key AGENT_QUEUE_LINEAR_KEY / Keychain linear-agent-queue)"; exit 0; }
# No network is not a Linear failure: no record, no warn rows, the next run catches up
if offline; then say "skip: offline (Mac asleep?)"; exit 0; fi

# --check starts no claude, so key mode's config goes to the scratch dir
if $check; then linear_mcp "$SCRATCH"; else linear_mcp "$HOME_DIR"; fi
# linear_ok: true when the claude runs would have Linear tools. Without them nothing starts, the
# run is recorded as such, and one notice goes out per spell.
linear_ok() {
  linear_gate "$HOME_DIR" && return 0
  note "fail: no Linear tools ($linear_why)"
  record "no Linear tools" "" "$linear_why"
  $linear_new && notice urgent scheduler "Agent queue: the claude runs have no Linear tools ($linear_why); nothing starts until they do."
  return 1
}

# The same usage as rows in the telemetry database: hour rows (6-hour lookback) every run, day rows
# at most once an hour. Detached, so it can't hold up the run; the command bounds itself with a
# 60 s deadline of its own. Without the env vars it does nothing.
record_usage() {
  $check && return 0
  setopt local_options no_err_exit
  telemetry_on || return 0
  local stamp="$HOME_DIR/usage-recorded-at" last kind=hour
  last="$(cat "$stamp" 2>/dev/null)"
  [[ "$last" == <-> ]] || last=0
  if (( $(date +%s) - last > 3600 )); then
    kind=both
    date +%s > "$stamp"
  fi
  ( cd "$REPO" && AGENT_SUPABASE_SERVICE_KEY="$AGENT_SUPABASE_SERVICE_KEY" node tools/cdwr/bin/cdwr.mjs agent usage-record --kind "$kind" --yes --json >/dev/null 2>&1 </dev/null ||
    { note "warn: usage rows: cdwr agent usage-record failed"
      # The runs table only: keep_state may be trimming runs.jsonl right now
      telemetry_run "$(date -u +%Y-%m-%dT%H:%M:%SZ)" warn "" "usage: cdwr agent usage-record failed" "" "$run_kind" "" "" ""; } ) &!
}

# The activity rows from Linear's issue history and runs.jsonl, made by `cdwr agent activity`.
# The CLI runs from $REPO, which follows origin/main, so it needs that checkout's install.
# Every run reads Linear; rows already sent are ignored by the upsert. Without the env vars it
# does nothing. The read takes every Codeware ticket touched in the last 7 days, not only those with an
# agent: label now, so a final label removal still arrives; the CLI keeps the tickets that ever had one.
read -r -d '' ACTIVITY_QUERY <<'GQL' || true
query($after: String) {
  issues(first: 25, after: $after, filter: {
    team: { key: { eq: "COD" } }
    updatedAt: { gt: "-P7D" }
  }) {
    pageInfo { hasNextPage endCursor }
    nodes {
      identifier
      history(first: 100) {
        nodes {
          id createdAt actor { id name app } botActor { name type }
          fromState { name } toState { name }
          addedLabels { name } removedLabels { name } updatedDescription
        }
      }
      labels { nodes { name } }
      comments(first: 50) { nodes { id createdAt body user { id name app } botActor { name type } } }
    }
  }
}
GQL
# A warn row at most once an hour, so a lasting failure can't push real rows out of runs.jsonl
activity_warn() {
  local stamp="$HOME_DIR/activity-warned-at" last
  note "warn: activity rows: $1"
  last="$(cat "$stamp" 2>/dev/null)"
  [[ "$last" == <-> ]] || last=0
  (( $(date +%s) - last > 3600 )) || return 0
  date +%s > "$stamp"
  record warn "" "activity: $1"
}
# The area read's own warn, with its own hourly stamp
area_warn() {
  local stamp="$HOME_DIR/area-warned-at" last
  note "warn: area history: $1"
  last="$(cat "$stamp" 2>/dev/null)"
  [[ "$last" == <-> ]] || last=0
  (( $(date +%s) - last > 3600 )) || return 0
  date +%s > "$stamp"
  record warn "" "area history: $1"
}
record_activity() {
  $check && return 0
  telemetry_on || return 0
  setopt local_options no_err_exit
  local pages="$HOME_DIR/activity-pages.jsonl" stamp="$HOME_DIR/activity-read-at" owed="$HOME_DIR/activity-owed"
  local resp after=null page out rows_json last
  # A woken run reads Linear's history at most once per 10 min, since events come in bursts. A
  # skipped read is owed: the container loop runs again within 10 min instead of waiting the hour.
  if $wake; then
    last="$(cat "$stamp" 2>/dev/null)"
    [[ "$last" == <-> ]] || last=0
    (( $(date +%s) - last >= 600 )) || { : > "$owed"; return 0; }
  fi
  # Every page, so a ticket past the first can't hide one of the newest events; pages go
  # through a file, since all of them together can outgrow a command line.
  : > "$pages"
  for page in {1..8}; do
    resp="$(linear "$ACTIVITY_QUERY" "$(jq -nc --argjson a "$after" '{after: $a}')")"
    if ! jq -e '.data.issues.nodes' >/dev/null <<<"$resp" 2>/dev/null; then
      activity_warn "Linear error $(jq -c '.errors[0].message' <<<"$resp" 2>/dev/null)"; return 0
    fi
    jq -c '.data.issues.nodes' <<<"$resp" >> "$pages"
    [[ "$(jq -r '.data.issues.pageInfo.hasNextPage' <<<"$resp")" == true ]] || break
    after="$(jq -c '.data.issues.pageInfo.endCursor' <<<"$resp")"
    (( page == 8 )) && note "warn: activity rows: more than 8 pages of tickets, the rest left out"
  done
  resp="$(jq -cs '{data: {issues: {nodes: add}}}' "$pages")"
  out="$(cd "$REPO" && node tools/cdwr/bin/cdwr.mjs agent activity --runs "$RUNS" --json 2>/dev/null <<<"$resp")"
  rows_json="$(jq -ce '.result.rows' <<<"$out" 2>/dev/null)" || { activity_warn "cdwr agent activity failed"; return 0; }
  # Only a read that went through counts; a failed one is tried again by the next run
  date +%s > "$stamp"
  rm -f "$owed"
  [[ "$rows_json" == "[]" ]] && return 0
  # Duplicates are ignored. Never waited for.
  ( supabase_upsert activity event_id "$rows_json" merge ) &!
  return 0
}

# Reopens and cancels for the area record, from the history of every Codeware ticket touched in the
# last 7 days, made by `cdwr agent area-events`. The ticket must have had an agent: label, which the
# CLI checks. Event ids are stable, so a repeated read is ignored by the table.
read -r -d '' AREA_HISTORY_QUERY <<'GQL' || true
query($after: String) {
  issues(first: 25, after: $after, filter: {
    team: { key: { eq: "COD" } }
    updatedAt: { gt: "-P7D" }
  }) {
    pageInfo { hasNextPage endCursor }
    nodes {
      identifier
      history(first: 100) {
        nodes {
          id createdAt actor { id name app } botActor { name type }
          fromState { name type } toState { name type }
          addedLabels { name }
        }
      }
      labels { nodes { name } }
    }
  }
}
GQL
record_area_history() {
  $check && return 0
  telemetry_on || return 0
  setopt local_options no_err_exit
  local pages="$HOME_DIR/area-history-pages.jsonl" stamp="$HOME_DIR/area-history-read-at"
  local resp after=null page out rows_json last row
  # At most one read per 10 min, woken or not
  last="$(cat "$stamp" 2>/dev/null)"
  [[ "$last" == <-> ]] || last=0
  (( $(date +%s) - last >= 600 )) || return 0
  : > "$pages"
  for page in {1..8}; do
    resp="$(linear "$AREA_HISTORY_QUERY" "$(jq -nc --argjson a "$after" '{after: $a}')")"
    if ! jq -e '.data.issues.nodes' >/dev/null <<<"$resp" 2>/dev/null; then
      area_warn "Linear error $(jq -c '.errors[0].message' <<<"$resp" 2>/dev/null)"; return 0
    fi
    jq -c '.data.issues.nodes' <<<"$resp" >> "$pages"
    [[ "$(jq -r '.data.issues.pageInfo.hasNextPage' <<<"$resp")" == true ]] || break
    after="$(jq -c '.data.issues.pageInfo.endCursor' <<<"$resp")"
    (( page == 8 )) && note "warn: area history: more than 8 pages of tickets, the rest left out"
  done
  resp="$(jq -cs '{data: {issues: {nodes: add}}}' "$pages")"
  out="$(cd "$REPO" && node tools/cdwr/bin/cdwr.mjs agent area-events --tickets "$AREA_TICKETS" --json 2>/dev/null <<<"$resp")"
  rows_json="$(jq -ce '.result.rows' <<<"$out" 2>/dev/null)" || { area_warn "cdwr agent area-events failed"; return 0; }
  date +%s > "$stamp"
  jq -c '.[]' <<<"$rows_json" | while IFS= read -r row; do
    area_event "$row"
  done
  return 0
}

# What the queue did on its own (a merge, its deploy, an apply item, a self-deploy), one event per
# line in own.jsonl, kept 7 days and sent to own_actions each tick, so a failed send or a table not
# yet migrated loses nothing. The daily review lists them. Not runs.jsonl: record keeps
# only the run's last outcome, and implement.sh reads that file's 20 rows.
OWN="$HOME_DIR/own.jsonl"
# own_event <event json>: the event with its own deterministic event_id; host and at are filled in
own_event() {
  $check && return 0
  # own_actions is public: a token in a reason (an error GitHub or a command printed) is withheld
  # before it is kept, by the token prefixes and the long run with a digit that review-check.logic.ts
  # knows; a full commit sha is public and stays
  jq -c --arg host "$(telemetry_host)" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '
    def clean: if type == "string"
      then gsub("eyJ[A-Za-z0-9_-]*\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+|\\bsk[-_][A-Za-z0-9_-]{8,}|\\b(gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}|\\bxox[abprs]-[A-Za-z0-9-]{10,}|\\bAKIA[0-9A-Z]{16}\\b|\\b(sbp_|sb_secret_)[A-Za-z0-9_]{20,}|-----BEGIN[^\n]*"; "(withheld)")
        | gsub("(?<r>[A-Za-z0-9+]{40,})"; .r | if test("^[0-9a-f]{40}$") or (test("[0-9]") | not) then . else "(withheld)" end)
      else . end;
    {event_id, at: (.at // $at), host: $host, kind, ticket: (.ticket // null), pr: (.pr // null),
     title: (.title // null | clean), target: (.target // null | clean), result, reason: (.reason // null | clean)}' \
    <<<"$1" >> "$OWN" 2>/dev/null && return 0
  # False, so a caller that stamps what it recorded tries again next tick
  note "warn: own: an event was not kept"
  return 1
}
# The NUC's self-deploy, once deploy.json settles on a tag and phase not yet recorded. deploy-gate.sh
# writes the file from another process, so the comparison runs here, each tick, against the
# deploy-recorded stamp.
own_self_deploy() {
  $check && return 0
  setopt local_options no_err_exit
  local file="$HOME_DIR/deploy.json" stamp="$HOME_DIR/deploy-recorded" ev key
  [[ -r "$file" ]] || return 0
  # The time is part of the id: a second rollback to the same tag is a new event
  ev="$(jq -c 'select((.tag | type) == "string" and (.phase | IN("ok", "rolled-back", "stuck")))
    | {event_id: "self-deploy:\(.tag):\(.phase):\(.at // "")", kind: "self-deploy", target: .tag, result: .phase,
       reason: (.reason // null),
       at: (.at | if type == "string" and test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T") then . else null end)}' "$file" 2>/dev/null)"
  [[ -n "$ev" ]] || return 0
  key="$(jq -r '.event_id' <<<"$ev")"
  [[ "$(cat "$stamp" 2>/dev/null)" == "$key" ]] && return 0
  own_event "$ev" || return 0
  print -r -- "$key" > "$stamp"
}
# own.jsonl trimmed to its last 7 days, one line per event, and those sent; a row already in the
# table is ignored. Detached, never waited for.
own_send() {
  $check && return 0
  setopt local_options no_err_exit
  [[ -s "$OWN" ]] || return 0
  local rows
  # A row the table would refuse is dropped here, since one would fail the whole batch every tick
  rows="$(jq -Rnc --argjson cut "$(( $(date +%s) - 7 * 86400 ))" '[inputs | fromjson? | objects
    | select((.event_id | type) == "string" and (.kind | IN("merge", "deploy", "apply", "self-deploy"))
             and (.result | type) == "string" and .result != "" and (.host | type) == "string")
    | select((.at // "" | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601? // 0) >= $cut)] | unique_by(.event_id)' "$OWN")" ||
    { note "warn: own: own.jsonl not read"; return 0; }
  jq -c '.[]' <<<"$rows" > "$OWN.tmp" && mv "$OWN.tmp" "$OWN"
  telemetry_on || return 0
  [[ "$rows" == "[]" ]] && return 0
  ( supabase_upsert own_actions event_id "$rows" ignore ) &!
  return 0
}

# Where a merged PR's work sat (skills, queue, cms ...), one event per line in area.jsonl, kept 7
# days and sent to area_events each tick, as the own events are. The rows are public: ids and
# numbers only, never a title or free text.
AREA="$HOME_DIR/area.jsonl"
# The ticket -> {pr, areas, at} map, so a drop or a revert long after the merge still has its areas
AREA_TICKETS="$HOME_DIR/area-tickets.json"
# area_event <event json>: the event with host and at filled in when missing; only the table's columns stay
area_event() {
  $check && return 0
  jq -c --arg host "$(telemetry_host)" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '
    {event_id, at: (.at // $at), host: (.host // $host), kind, areas, ticket: (.ticket // null), pr: (.pr // null),
     detail: (.detail // {})}' <<<"$1" >> "$AREA" 2>/dev/null && return 0
  # False, so a caller that stamps what it recorded tries again next tick
  note "warn: area: an event was not kept"
  return 1
}
# area.jsonl trimmed to its last 7 days, one line per event, and those sent; a row already in the
# table is ignored. Detached, never waited for.
area_send() {
  $check && return 0
  setopt local_options no_err_exit
  [[ -s "$AREA" ]] || return 0
  local rows
  # A row the table would refuse is dropped here, since one would fail the whole batch every tick
  rows="$(jq -Rnc --argjson cut "$(( $(date +%s) - 7 * 86400 ))" '
    ["skills", "agents", "queue", "desk", "cms", "headless", "other"] as $names
    | [inputs | fromjson? | objects
    | select((.event_id | type) == "string" and (.host | type) == "string"
             and (.kind | IN("merge", "revert", "health-failed", "sentry", "drop", "copilot", "reopen", "cancel")))
    | select((.areas | type) == "array" and (.areas | length) > 0 and all(.areas[]; . as $a | $names | index($a) != null))
    | select(.kind != "merge" or ((.pr | type) == "number" and .pr == (.pr | floor)))
    | select((.at // "" | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601? // 0) >= $cut)] | unique_by(.event_id)' "$AREA")" ||
    { note "warn: area: area.jsonl not read"; return 0; }
  jq -c '.[]' <<<"$rows" > "$AREA.tmp" && mv "$AREA.tmp" "$AREA"
  telemetry_on || return 0
  [[ "$rows" == "[]" ]] && return 0
  ( supabase_upsert area_events event_id "$rows" ignore ) &!
  return 0
}
# Once a day: close the guard suggestions the desk no longer shows (the area is at the level, or got
# one after), and suggest a level change for each area the 30-day record calls for (watch.jq
# guard_proposals). A lasting read or jq failure retries in about an hour, not every tick; a failed
# insert (a race on the open-suggestion index) waits a day.
guard_propose() {
  $check && return 0
  telemetry_on || return 0
  setopt local_options no_err_exit
  local stamp="$HOME_DIR/guard-proposed-at" last record areas sugs done_rows closed proposals now row id out
  last="$(cat "$stamp" 2>/dev/null)"
  [[ "$last" == <-> ]] || last=0
  now="$(date +%s)"
  (( now - last >= 86400 )) || return 0
  record="$(supabase_select_checked guard_record 'select=*')" &&
    areas="$(supabase_select_checked guard_areas 'select=area,level,at')" &&
    sugs="$(supabase_select_checked guard_suggestions "select=id,at,area,level,declined_at,accepted_at&accepted_at=is.null&or=(declined_at.is.null,declined_at.gte.$(jq -rn --argjson n "$now" '$n - 2592000 | todate'))&order=at.desc")" ||
    { note "warn: guard: a read failed, tried again in an hour"; print -r -- $(( now - 86400 + 3600 )) > "$stamp"; return 0; }
  done_rows="$(watch -c --argjson areas "$areas" --argjson sugs "$sugs" --argjson now "$now" -n \
    'include "watch"; include "guard"; guard_accepted($areas; $sugs; $now)')" ||
    { note "warn: guard: accepted rows not worked out, tried again in an hour"; print -r -- $(( now - 86400 + 3600 )) > "$stamp"; return 0; }
  closed='[]'
  for row in ${(f)"$(jq -c '.[]' <<<"$done_rows")"}; do
    id="$(jq -r '.id' <<<"$row")"
    out="$(supabase_patch guard_suggestions "id=eq.$id&accepted_at=is.null&declined_at=is.null" \
      "$(jq -c '{accepted_at: .at}' <<<"$row")")"
    if [[ "$(jq -r 'if type == "array" then length else 0 end' <<<"$out" 2>/dev/null)" == 1 ]]; then
      closed="$(jq -c --argjson id "$id" '. + [$id]' <<<"$closed")"
    else
      note "warn: guard: suggestion $id not closed"
    fi
  done
  proposals="$(watch -c --argjson record "$record" --argjson areas "$areas" --argjson sugs "$sugs" --argjson closed "$closed" --argjson now "$now" -n \
    'include "watch"; include "guard"; guard_proposals($record; $areas; $sugs; $closed; $now)')" ||
    { note "warn: guard: proposals not worked out, tried again in an hour"; print -r -- $(( now - 86400 + 3600 )) > "$stamp"; return 0; }
  if [[ "$proposals" != "[]" ]]; then
    if supabase_insert_checked guard_suggestions "$proposals"; then
      for row in ${(f)"$(jq -r '.[] | .evidence.text' <<<"$proposals")"}; do
        notice action guard "guard: $row"
        note "guard: $row"
      done
    else
      note "warn: guard: suggestions not saved, tried again tomorrow"
    fi
  fi
  print -r -- "$now" > "$stamp"
  return 0
}
# area_remember <ticket> <pr> <areas json>: the ticket's merged PR and its areas in area-tickets.json,
# entries older than 90 days pruned
area_remember() {
  $check && return 0
  setopt local_options no_err_exit
  local cur='{}'
  [[ -r "$AREA_TICKETS" ]] && cur="$(jq -c 'if type == "object" then . else {} end' "$AREA_TICKETS" 2>/dev/null)"
  [[ -n "$cur" ]] || cur='{}'
  jq -c --arg t "$1" --argjson pr "${2:-null}" --argjson areas "$3" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    --argjson cut "$(( $(date +%s) - 90 * 86400 ))" '
    .[$t] = {pr: $pr, areas: $areas, at: $at}
    | with_entries(select((.value.at // "" | fromdateiso8601? // 0) >= $cut))' <<<"$cur" > "$AREA_TICKETS.tmp" &&
    mv "$AREA_TICKETS.tmp" "$AREA_TICKETS" ||
    note "warn: area: $1 not remembered"
  return 0
}
# area_of <ticket>: the areas of the ticket's merged PR as a JSON array, from the map, else the
# watch entry, else ["other"]
area_of() {
  setopt local_options no_err_exit
  local a="" f
  for f in "$AREA_TICKETS" "$HOME_DIR/watch.json"; do
    [[ -z "$a" && -r "$f" ]] &&
      a="$(jq -c --arg t "$1" '.[$t].areas | select(type == "array" and length > 0)' "$f" 2>/dev/null)"
  done
  [[ -n "$a" ]] || a='["other"]'
  print -r -- "$a"
}
# area_note <entry> <ticket> <kind> <event_id> <detail json>: an event for the entry's PR, with its areas
area_note() {
  setopt local_options no_err_exit
  local entry="$1" id="$2" areas pr
  areas="$(jq -c '.areas // empty' <<<"$entry" 2>/dev/null)"
  [[ -n "$areas" ]] || areas="$(area_of "$id")"
  pr="$(jq -c '.pr // null' <<<"$entry" 2>/dev/null)"
  area_event "$(jq -nc --arg id "$id" --arg kind "$3" --arg eid "$4" --argjson pr "${pr:-null}" --argjson areas "$areas" \
    --argjson detail "$5" '{event_id: $eid, kind: $kind, ticket: $id, pr: $pr, areas: $areas, detail: $detail}')"
}
# area_drop <ticket> <event_id> <detail json>: a drop, with the ticket's merged PR when it is known
area_drop() {
  setopt local_options no_err_exit
  local pr
  pr="$(jq -c --arg t "$1" '.[$t].pr // null' "$AREA_TICKETS" 2>/dev/null)"
  area_event "$(jq -nc --arg id "$1" --arg eid "$2" --argjson pr "${pr:-null}" --argjson areas "$(area_of "$1")" \
    --argjson detail "$3" '{event_id: $eid, kind: "drop", ticket: $id, pr: $pr, areas: $areas, detail: $detail}')"
}

# One row for this run in the telemetry database, detached so it can't slow the exit.
# --check starts nothing and sends nothing.
record_run() {
  $check && return 0
  telemetry_on || return 0
  setopt local_options no_err_exit
  local jl interval="" version="" limit
  jl="$job"
  [[ "$jl" =~ '(every|fallback) ([0-9]+) min' ]] && interval=$(( match[2] * 60 ))
  [[ "$jl" == *' · '* ]] && version="${jl##* · }"
  limit="$(jq -r '.limit.max // empty' <<<"${queue_view:-null}" 2>/dev/null)"
  ( telemetry_run "$RUN_STARTED" "$outcome_name" "$outcome_ticket" "$outcome_detail" "$attended_work" \
      "$run_kind" "$interval" "$limit" "$version" ) &!
}
# Every handled outcome exits 0, so a non-zero exit is a failure nothing recorded.
on_exit() {
  local st=$1
  rm -f "$SCRATCH/gh-read-fallback.$$" "$SCRATCH/watch.$$.err" "$SCRATCH/renovate.$$.err"
  if (( st != 0 )); then
    note "fail: run.sh exited $st"
    record failed "" "run.sh exited $st, see scheduler.log"
  fi
  # Activity first: its warn row belongs in this run's history
  record_usage
  record_activity
  record_area_history
  own_self_deploy
  own_send
  area_send
  guard_propose
  keep_state
  job_state
  record_queue_state
  record_run "$st"
  drop_run_lock $$
  if ! $check; then
    if (( st == 0 )); then checkin ok "$CHECKIN_ID"; else checkin error "$CHECKIN_ID"; fi
  fi
  # Last, so every step above still has it
  $check && rm -rf "$SCRATCH"
  return 0
}
trap 'st=$?; on_exit $st; exit $st' EXIT
# Opened only once on_exit can close it; earlier skips send nothing, so a missing key shows as missed check-ins
$check || CHECKIN_ID="$(checkin in_progress)"

# PR watch: only reads (gh pr list, gh api graphql with a query), as the app or else Håkan.
# The decisions live in watch.jq, installed next to this file. It watches every ticket an agent
# label still claims, since Håkan may merge from a gate; RELABEL is its one Linear write, besides
# the drops after it (drop_pass: the PR-ready comment edit, its thread answer, agent:review out). The
# scheduler's other write is the parent close after it (CLOSE_PARENT, CLOSE_COMMENT). Its only
# GitHub writes are the desk's copilot and merge commands (desk_pr_act), the watch's own Copilot
# request for a ticket parked on Copilot (copilot_request), since the ruleset's automatic review
# skips a PR the app opened, and the watch's own merge enqueue (desk_pr_act merge) for a PR on no
# hold path (hold-paths.txt, guard.jq merge_verdict). All go as the app, the Copilot request then
# as AGENT_COPILOT_TOKEN. After such a merge it reads the production deploy (read_deploy).
# Paged, since done tickets keep agent:review for 14 days and alone fill a page.
read -r -d '' WATCHED <<'GQL' || true
query($after: String) {
  issues(first: 100, after: $after, filter: {
    team: { key: { eq: "COD" } }
    labels: { some: { name: { in: ["agent:working", "agent:needs-input", "agent:review"] } } }
    state: { type: { nin: ["canceled", "duplicate"] } }
    or: [{ completedAt: { null: true } }, { completedAt: { gt: "-P14D" } }]
  }) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      identifier
      description
      state { type }
      labels { nodes { id name } }
      attachments { nodes { url createdAt } }
      comments(last: 50, orderBy: createdAt) { nodes { id body createdAt user { id app } parent { id } } }
    }
  }
}
GQL
# Read once, not on every page of WATCHED
read -r -d '' WATCH_LABELS <<'GQL' || true
query {
  issueLabels(filter: { name: { eq: "agent:review" } }) { nodes { id team { key } } }
}
GQL
# A ticket merged outside review ends as agent:review with a Next line saying so. The labels
# change by id, so labels added since the read stay.
read -r -d '' RELABEL <<'GQL' || true
mutation($id: String!, $add: [String!], $remove: [String!], $d: String) {
  issueUpdate(id: $id, input: { addedLabelIds: $add, removedLabelIds: $remove, description: $d }) { success }
}
GQL
# PR_QUERY, watch, watch_err and gh_identity sit above apply_commands, which uses them too.

# relabel_merged <node> <merged at> <agent:review label id>: the watch's one Linear write, for a
# ticket whose PR merged outside review: agent:review in, its other agent label out, and the Next
# line saying it merged and what is handed off. True only when Linear took it, so a failed write
# is tried again on the next run.
relabel_merged() {
  local node="$1" when="${2:-$(date -u +%FT%TZ)}" review="$3" id vars resp
  id="$(jq -r '.identifier' <<<"$node")"
  [[ -n "$review" ]] || { note "warn: watch: no agent:review label for $id"; record warn "$id" "watch: no agent:review label"; return 1; }
  vars="$(watch -c --arg when "$when" --arg review "$review" '
    include "watch"; include "guard";
    handoffs as $h
    | { id, add: [$review],
        remove: [ .labels.nodes[] | select((.name | startswith("agent:")) and .name != "agent:review") | .id ],
        d: (.description | merged_next($when; $h)) }' <<<"$node")" ||
    { local why="$(watch_err)"; note "warn: watch: watch.jq failed relabelling $id$why"; record warn "$id" "watch: relabel failed$why"; return 1; }
  resp="$(linear "$RELABEL" "$vars")"
  if ! jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$resp"; then
    note "warn: watch: relabel of $id failed ($(jq -c '.errors[0].message // "no answer"' <<<"$resp" 2>/dev/null))"
    record warn "$id" "watch: relabel failed"
    return 1
  fi
  note "watch: $id merged outside review, relabelled agent:review"
}

# The hold list fails every tick while it fails: noted each time, one warn row an hour, as
# activity_warn, so a lasting failure can't push real rows out of runs.jsonl
hold_list_warn() {
  local stamp="$HOME_DIR/hold-paths-warned-at" last
  note "warn: watch: hold-paths.txt not read, no PR merges on its own"
  last="$(cat "$stamp" 2>/dev/null)"
  [[ "$last" == <-> ]] || last=0
  (( $(date +%s) - last > 3600 )) || return 0
  date +%s > "$stamp"
  record warn "" "watch: hold-paths.txt not read"
}
# page_warn <step> <what> [alias]: a Linear read that filled its page leaves the rest unread. Noted each
# time, one warn row an hour per step and alias, as hold_list_warn, so a lasting full page can't push real
# rows out of runs.jsonl; the row names the alias when it isn't `issues`
page_warn() {
  local stamp="$HOME_DIR/page-warned-$1${3:+-$3}" last
  note "warn: $1: $2 filled a page, the rest not read"
  $check && return 0
  last="$(cat "$stamp" 2>/dev/null)"
  [[ "$last" == <-> ]] || last=0
  (( $(date +%s) - last > 3600 )) || return 0
  date +%s > "$stamp"
  record warn "" "$1: page limit reached${3:+ ($3)}"
}
# page_check <step> <what>: page_warn for each connection of the Linear answer on stdin that has a
# next page (watch.jq full_pages); an alias other than `issues` is named after <what>
page_check() {
  setopt local_options no_err_exit
  local key
  for key in ${(f)"$(watch -r 'include "watch"; include "guard"; full_pages[]' 2>/dev/null)"}; do
    if [[ "$key" == issues ]]; then page_warn "$1" "$2"; else page_warn "$1" "$2 ($key)" "$key"; fi
  done
  return 0
}

# read_rules: main's branch rules, printed as a JSON array; returns 1 for anything else, which
# would break --argjson for every PR after it
read_rules() {
  local rules
  rules="$(gh_read gh api 'repos/codeware-sthlm/cdwr/rules/branches/main?per_page=100')" &&
    jq -e 'type == "array"' >/dev/null 2>&1 <<<"$rules" || return 1
  print -r -- "$rules"
}

# capabilities_hash: twelve hex digits over the installed capabilities.sh and capabilities.jq, the
# part of a cache key that follows a rule change; empty when a file is unreadable or no sha256 tool exists
capabilities_hash() {
  setopt local_options no_err_exit
  local hash=""
  if [[ -r "$WATCH_DIR/capabilities.sh" && -r "$WATCH_DIR/capabilities.jq" ]]; then
    hash="$(cat "$WATCH_DIR/capabilities.sh" "$WATCH_DIR/capabilities.jq" 2>/dev/null |
      { shasum -a 256 2>/dev/null || sha256sum 2>/dev/null; } | cut -c1-12)"
    [[ "$hash" =~ '^[0-9a-f]{12}$' ]] || hash=""
  fi
  print -r -- "$hash"
}

# main_capabilities: capabilities.sh --set origin/main as JSON, cached under $HOME_DIR/caps per main
# sha and capabilities_hash; prints nothing and fails when unread
main_capabilities() {
  setopt local_options no_err_exit
  local dir="$HOME_DIR/caps" sha hash out file
  sha="$(git -C "$REPO" rev-parse -q --verify 'origin/main^{commit}' 2>/dev/null)" && [[ "$sha" =~ '^[0-9a-f]{40}$' ]] || return 1
  hash="$(capabilities_hash)"
  file="$dir/set-$sha-$hash.json"
  if [[ -n "$hash" && -r "$file" ]] && out="$(jq -ce 'select(type == "object")' "$file" 2>/dev/null)" && [[ -n "$out" ]]; then
    print -r -- "$out"
    return 0
  fi
  out="$("$WATCH_DIR/capabilities.sh" -C "$REPO" --set origin/main 2>/dev/null)" &&
    out="$(jq -ce 'select(type == "object")' <<<"$out" 2>/dev/null)" && [[ -n "$out" ]] || return 1
  if [[ -n "$hash" ]]; then
    mkdir -p "$dir" 2>/dev/null
    print -r -- "$out" > "$file.tmp" 2>/dev/null && mv "$file.tmp" "$file"
  fi
  print -r -- "$out"
}

# guard_view: the queue view's `guard` field, as one JSON object (GUARD.md, "The guard"): the hold list
# as installed, the areas, what guard_config read this run (GUARD_CONFIG, GUARD_CONFIG_ERROR), main's
# capability set and the last held PRs. Fails, printing nothing, when the hold list or areas can't be built.
guard_view() {
  setopt local_options no_err_exit
  local config="${GUARD_CONFIG:-null}" cerr="${GUARD_CONFIG_ERROR:-the guard config was not read}" caps held
  # watch_prs runs in a command substitution, so its read never reaches here: read the config again
  if [[ -z "${GUARD_CONFIG:-}" ]]; then
    if config="$(guard_config)" && [[ -n "$config" ]]; then cerr=""
    else config=null; cerr="the guard config was not read"; fi
  fi
  caps="$(main_capabilities)" || caps=null
  [[ -n "$caps" ]] || caps=null
  held="$(jq -c 'if type == "array" then .[0:20] else [] end' "$HOME_DIR/guard-held.json" 2>/dev/null)" || held='[]'
  [[ -n "$held" ]] || held='[]'
  watch -Rsc --arg at "$(date -u +%FT%TZ)" --argjson config "$config" --arg cerr "$cerr" --argjson caps "$caps" --argjson held "$held" '
    include "watch"; include "guard";
    { at: $at,
      holds: (hold_globs | map(. + { kernel: (.reason | startswith("kernel:")) })),
      areas: guard_areas,
      config: $config,
      configError: (if $config == null then $cerr else null end),
      capabilities: $caps,
      held: $held }' < "$WATCH_DIR/hold-paths.txt" 2>/dev/null
}

# pr_capabilities <pr> <head oid>: what the PR's head widens in the agent's capabilities, as
# capabilities.sh prints it, cached per head under $HOME_DIR/caps. The installed script reads the
# commits, never the checkout's or the PR's own copy. The cache key holds a hash of the installed
# capabilities.sh and capabilities.jq too, so a new rule re-reads every open PR; with no hash (a file
# unreadable, no sha256 tool) nothing is cached. Anything unread prints nothing and fails, which
# merge_verdict holds on as transient; a failure is not cached, so the next run tries again.
pr_capabilities() {
  setopt local_options no_err_exit
  local pr="$1" oid="$2" dir="$HOME_DIR/caps" ref="refs/cdwr/pr/$1" file got base out hash=""
  # The one shape that counts, for a cached answer and a fresh one alike
  local shape='type == "object" and (.widened | type == "array" and all(type == "string"))
    and (.narrowed | type == "array" and all(type == "string")) and (.unchanged | type == "boolean")'
  hash="$(capabilities_hash)"
  if [[ "$oid" =~ '^[0-9a-f]{40}$' ]]; then
    mkdir -p "$dir" 2>/dev/null
    find "$dir" -name '*.json' -mtime +14 -delete 2>/dev/null
    # The head lands in a ref of its own so the oid GitHub reported can be checked against it. The
    # answer depends on the merge base, so the fetch of main comes before the cache is read.
    if git -C "$REPO" fetch -q origin main "+refs/pull/$pr/head:$ref" 2>/dev/null; then
      got="$(git -C "$REPO" rev-parse -q --verify "$ref^{commit}" 2>/dev/null)"
      git -C "$REPO" update-ref -d "$ref" 2>/dev/null
      if [[ -n "$got" && "$got" == "$oid" ]] &&
        base="$(git -C "$REPO" merge-base origin/main "$oid" 2>/dev/null)" && [[ "$base" =~ '^[0-9a-f]{40}$' ]]; then
        file="$dir/$pr-$oid-$base-$hash.json"
        if [[ -n "$hash" && -r "$file" ]] && jq -e "$shape" "$file" >/dev/null 2>&1; then
          cat "$file"
          return 0
        fi
        if out="$("$WATCH_DIR/capabilities.sh" -C "$REPO" "$base" "$oid" 2>/dev/null)" &&
          out="$(jq -ce "select($shape)" <<<"$out" 2>/dev/null)" && [[ -n "$out" ]]; then
          [[ -n "$hash" ]] && print -r -- "$out" > "$file.tmp" && mv "$file.tmp" "$file"
          print -r -- "$out"
          return 0
        fi
      fi
    fi
  fi
  note "warn: watch: capability diff of PR #$pr not read"
  return 1
}

# ruleset_drift_note <drift json>: <drift> is guard.jq ruleset_drift, the ruleset globs of the hold list
# main's required_reviewers don't cover. Written to ruleset-drift.json for `cdwr agent status`; a drift is
# noticed once, and again if it clears and returns or changes. A check run writes and says nothing.
ruleset_drift_note() {
  setopt local_options no_err_exit
  local drift="$1" file="$HOME_DIR/ruleset-drift.json" stamp="$HOME_DIR/ruleset-drift-notified" compact msg
  $check && return 0
  # null: the rules or the hold list were not read, so the last result can't stand as current
  jq -n --argjson d "$drift" --arg at "$(date -u +%FT%TZ)" \
    'if $d == null then {at: $at, unread: true} else {at: $at, missing: $d.missing} end' > "$file.tmp" 2>/dev/null &&
    mv "$file.tmp" "$file"
  [[ "$drift" == null ]] && return 0
  if jq -e '(.missing | length) == 0' >/dev/null 2>&1 <<<"$drift"; then
    rm -f "$stamp"
    return 0
  fi
  compact="$(jq -c '{missing}' <<<"$drift")"
  # A stamp an older run wrote carries extra too; only missing counts
  [[ "$compact" == "$(jq -c '{missing}' "$stamp" 2>/dev/null)" ]] && return 0
  msg="$(jq -r '"main'"'"'s ruleset does not cover these ruleset lines of the hold list: \(.missing | join(", "))"' <<<"$drift")"
  note "watch: ruleset drift $msg"
  notice action watch "$msg"
  print -r -- "$compact" > "$stamp.tmp" && mv "$stamp.tmp" "$stamp"
}

# guard_config: what the desk's guard tables say, as the installed guard-config.sh prints it: an
# object of holds and areas. The key goes in as command-prefix env, the anon key blanked so the
# service key is read. Anything unread or not an object prints nothing and fails.
guard_config() {
  setopt local_options no_err_exit
  local out
  [[ -x "$WATCH_DIR/guard-config.sh" ]] || return 1
  out="$(AGENT_SUPABASE_URL="${AGENT_SUPABASE_URL:-}" AGENT_SUPABASE_SERVICE_KEY="${AGENT_SUPABASE_SERVICE_KEY:-}" \
    AGENT_SUPABASE_ANON_KEY= "$WATCH_DIR/guard-config.sh" 2>/dev/null)" || return 1
  out="$(jq -ce 'select(type == "object")' <<<"$out" 2>/dev/null)" && [[ -n "$out" ]] || return 1
  print -r -- "$out"
}

# guard_held_note <step out> <ticket> <pr> <title> <caps>: keeps the last 20 held PRs in
# guard-held.json, newest first, for the desk. Only a hold counts: a merge the watch claimed, read in
# full (not transient), that merge_verdict did not call ok. A PR held for the same reason twice in a
# row is noted once. A check run writes nothing.
guard_held_note() {
  setopt local_options no_err_exit
  local out="$1" id="$2" pr="$3" title="$4" caps="$5" file="$HOME_DIR/guard-held.json" prev res
  $check && return 0
  jq -e '.merge.claimed == true and .merge.transient == false and ((.merge.verdict // "") | startswith("ok ") | not)' \
    >/dev/null 2>&1 <<<"$out" || return 0
  prev="$(jq -c 'if type == "array" then . else [] end' "$file" 2>/dev/null)" || prev='[]'
  [[ -n "$prev" ]] || prev='[]'
  res="$(jq -c --arg id "$id" --argjson pr "$pr" --arg title "$title" --arg at "$(date -u +%FT%TZ)" \
    --argjson caps "$caps" --argjson out "$out" '
    ($out.merge.verdict) as $reason
    | if ((map(select(.pr == $pr)) | first | .reason) // null) == $reason then .
      else [{ticket: $id, pr: $pr, title: (if $title == "" then null else $title end), at: $at, reason: $reason,
             widened: (($caps // {}).widened // [])}] + . | .[0:20] end' <<<"$prev" 2>/dev/null)" || return 0
  [[ -n "$res" ]] && print -r -- "$res" > "$file.tmp" && mv "$file.tmp" "$file"
}

watch_prs() {
  # One PR failing to read skips that PR, not the rest.
  setopt local_options no_err_exit
  local file="$HOME_DIR/watch.json" pages="$HOME_DIR/watch-pages.jsonl" after=null page
  local resp nodes state node id label pr now out caps level msg review why asked ok holds nodeid oid deploy ev drift config entry filesRest list kept live
  # Main's branch rules, read once a run on the first PR, whatever its reviewDecision says: GitHub
  # reads null for a required_reviewers rule (ruleset_gate)
  local rules=null rules_read=false
  gh_identity_or_note
  # The hold list sits beside watch.jq. Unread, no PR merges on its own
  holds="$(watch -Rsc 'include "watch"; include "guard"; hold_globs' 2>/dev/null < "$WATCH_DIR/hold-paths.txt")" || holds=null
  # An empty list is a broken install, not a licence: it reads as unread
  [[ -n "$holds" && "$holds" != "[]" ]] || holds=null
  [[ "$holds" == null ]] && hold_list_warn
  # The desk's holds, read once a run. Unread, merge_verdict holds every merge as transient
  if config="$(guard_config)"; then
    GUARD_CONFIG="$config"; GUARD_CONFIG_ERROR=""
  else
    config=null; GUARD_CONFIG=null; GUARD_CONFIG_ERROR="the guard config was not read"
    note "warn: watch: the guard config was not read, no PR merges on its own"
  fi
  # Every page up to 5, through a file as in record_activity; only tickets past the cap go unwatched
  : > "$pages"
  for page in {1..5}; do
    resp="$(linear "$WATCHED" "$(jq -nc --argjson a "$after" '{after: $a}')")" ||
      { print -r -- "Linear did not answer"; return 1; }
    jq -e '.data.issues.nodes' >/dev/null <<<"$resp" 2>/dev/null ||
      { print -r -- "Linear error $(jq -c '.errors[0].message' <<<"$resp" 2>/dev/null)"; return 1; }
    jq -c '.data.issues.nodes' <<<"$resp" >> "$pages"
    [[ "$(jq -r '.data.issues.pageInfo.hasNextPage' <<<"$resp")" == true ]] || break
    after="$(jq -c '.data.issues.pageInfo.endCursor' <<<"$resp")"
    (( page == 5 )) &&
      { note "warn: watch: more than 5 pages of tickets, the rest not watched"; record warn "" "watch: page limit reached"; }
  done
  # Same repo rule as planning: tickets labelled for another repo have no PR here.
  # A ticket on two pages is watched once.
  nodes="$(jq -cs --argjson other "$OTHER_REPOS" '[add[]
    | select((.labels.nodes | map(.name | IN($other[])) | any) | not)] | unique_by(.identifier)' "$pages")"
  rm -f "$pages"
  # A missing or broken state file counts as empty; tickets no longer watched drop out.
  state="$(jq -c 'if type == "object" then . else {} end' "$file" 2>/dev/null || print '{}')"
  state="$(watch -c --argjson ids "$(jq -c 'map(.identifier)' <<<"$nodes")" \
    'include "watch"; include "guard"; prune($ids)' <<<"$state")" || { print -r -- "watch.jq failed$(watch_err)"; return 1; }
  # The team's own agent:review label before a workspace one. Unread, it stays empty and
  # relabel_merged warns for each ticket it would relabel.
  resp="$(linear "$WATCH_LABELS")"
  jq -e '.data.issueLabels.nodes' >/dev/null <<<"$resp" 2>/dev/null ||
    note "warn: watch: the agent:review label was not read ($(jq -c '.errors[0].message // "no answer"' <<<"$resp" 2>/dev/null))"
  review="$(jq -r '[.data.issueLabels.nodes[]? | select(.team == null or .team.key == "COD")]
    | sort_by(.team == null) | first | .id // empty' <<<"$resp" 2>/dev/null)"

  for node in ${(f)"$(jq -c '.[]' <<<"$nodes")"}; do
    id="$(jq -r '.identifier' <<<"$node")"
    label="$(watch -r 'include "watch"; include "guard"; agent_label // empty' <<<"$node")"
    pr="$(watch 'include "watch"; include "guard"; pr_number // empty' <<<"$node")"
    # Outside review only the attached PR counts: a search could find a PR that merely names the
    # ticket, and a merge there would relabel it
    if [[ -z "$pr" && "$label" == agent:review ]]; then
      pr="$(gh_read gh pr list --repo codeware-sthlm/cdwr --state all --search "\"$id\" in:title,body" \
        --json number --limit 1 --jq '.[0].number // empty')" || { note "warn: watch: no PR lookup for $id"; record warn "$id" "watch: no PR lookup"; continue; }
    fi
    [[ -z "$pr" ]] && continue
    # Linear attaches the revert PR the watch opened (its branch names the ticket): the ticket's own
    # PR stays the one watched
    pr="$(jq -r --arg id "$id" --argjson pr "$pr" 'if (.[$id].revert.pr // null) == $pr then .[$id].pr else $pr end' <<<"$state")"
    now="$(gh_read gh api graphql -f query="$PR_QUERY" -F n="$pr" --jq '.data.repository.pullRequest')"
    if [[ $? -ne 0 || -z "$now" || "$now" == null ]]; then
      note "warn: watch: could not read PR #$pr ($id)"; record warn "$id" "watch: could not read PR #$pr"; continue
    fi
    # A renovate ticket carries Renovate's PR until its own PR opens: that one is not the ticket's
    if [[ "$(jq -r '.headRefName // ""' <<<"$now")" == renovate/* ]]; then
      state="$(jq -c --arg id "$id" 'del(.[$id])' <<<"$state")"
      continue
    fi
    if [[ "$rules_read" == false ]]; then
      rules_read=true
      rules="$(read_rules)" ||
        { rules=null; note "warn: watch: main's branch rules were not read, so no PR merges on its own this run"; }
    fi
    # The capability diff only matters to a PR that could merge on its own now
    caps=null
    if [[ "$label" == agent:review && "$(jq -r '.state' <<<"$now")" == OPEN ]]; then
      caps="$(pr_capabilities "$pr" "$(jq -r '.headRefOid // ""' <<<"$now")")" || caps=null
    fi
    # A merged PR with more files than one page holds, areas not yet known: the full list over REST,
    # or null when unread (tried again next tick)
    filesRest=null
    if [[ "$(jq -r '.state' <<<"$now")" == MERGED ]] && jq -e '.files.pageInfo.hasNextPage == true' >/dev/null 2>&1 <<<"$now" &&
       jq -e --arg id "$id" '.[$id].areas == null' >/dev/null 2>&1 <<<"$state"; then
      # A pagination failing partway leaves a partial list: only a whole read counts
      if list="$(gh_read gh api --paginate "repos/codeware-sthlm/cdwr/pulls/$pr/files?per_page=100" --jq '.[].filename')"; then
        filesRest="$(jq -Rsc 'split("\n") | map(select(. != ""))' <<<"$list" 2>/dev/null)"
      fi
      [[ "$filesRest" == \[\"* ]] || { filesRest=null; note "warn: watch: the files of PR #$pr were not read"; }
    fi
    out="$(watch -cn --arg id "$id" --arg agentLabel "$label" --argjson pr "$pr" --argjson node "$node" --argjson now "$now" \
      --argjson filesRest "$filesRest" --argjson state "$state" --argjson holds "$holds" --argjson rules "$rules" --argjson caps "$caps" --argjson config "$config" --arg at "$(date -u +%FT%TZ)" '
      include "watch"; include "guard";
      {id: $id, agentLabel: $agentLabel, pr: $pr, title: ($now.title // null), now: ($now | pr_state), prev: $state[$id],
       handoffs: ($node | handoffs), parked: ($node | parked), at: $at,
       files: (($now | pr_files) // $filesRest), copilotOpened: ($now | copilot_opened),
       apply: ($node | apply_input), left: ($node | checklist_handoffs), mergedAt: ($now.mergedAt // null),
       reviewPaths: ($now | review_paths($rules)), reviewNeeded: ($now | review_needed($rules)),
       reviewApproved: ($now | ruleset_gate($rules).approved), reviewWhy: ($now | ruleset_gate($rules).verdict),
       merge:(if $holds == null then null else ($now | merge_verdict($node; $holds; $rules; $caps; $config)) end)} as $in
      | ($in | step) + {merge: $in.merge}')" ||
      { why="$(watch_err)"; note "warn: watch: watch.jq failed on $id$why"; record warn "$id" "watch: watch.jq failed$why"; continue; }
    guard_held_note "$out" "$id" "$pr" "$(jq -r '.title // ""' <<<"$now")" "$caps"
    while IFS=$'\t' read -r level msg; do
      [[ -z "$level" ]] && continue
      note "watch: $level $msg"
      notice "$level" watch "$msg"
    done <<<"$(jq -r '.notices[] | "\(.level)\t\(.message)"' <<<"$out")"
    for ev in ${(f)"$(jq -c '.own[]?' <<<"$out")"}; do own_event "$ev"; done
    # A failed event leaves the entry without its areas, so the next tick sends them all again
    # (the table ignores the ones that landed); the ticket is remembered once its merge event is kept
    kept=true
    for ev in ${(f)"$(jq -c '.area[]?' <<<"$out")"}; do
      if ! area_event "$ev"; then
        kept=false
        continue
      fi
      [[ "$(jq -r '.kind' <<<"$ev")" == merge ]] && area_remember "$id" "$pr" "$(jq -c '.areas' <<<"$ev")"
    done
    $kept || out="$(jq -c 'del(.entry.areas)' <<<"$out")"
    # GitHub's automatic review skips a PR the app opened, so a ticket parked on Copilot gets one
    # request per PR from here (step's askCopilot). The outcome stays on the entry and a failed try
    # is never repeated: Håkan has the desk's Copilot button for it.
    if [[ "$(jq -r '.askCopilot' <<<"$out")" == true ]]; then
      ok=true
      why="$(copilot_request "$pr")" || ok=false
      asked="$(jq -nc --arg at "$(date -u +%FT%TZ)" --argjson ok "$ok" --arg why "$why" \
        '{at: $at, ok: $ok, why: (if $ok or $why == "" then null else $why end)}')"
      out="$(jq -c --argjson a "$asked" '.entry.copilotAsked = $a | if $a.ok then .entry.copilot = "requested" else . end' <<<"$out")"
      if $ok; then
        note "watch: $id Copilot requested on PR #$pr"
      else
        msg="$id: could not request Copilot on PR $pr: ${why:-GitHub refused}"
        note "watch: action $msg"
        notice action watch "$msg"
      fi
    fi
    # The merge: step says enqueue only when merge_verdict said ok on this very node, so its node id
    # and head oid go to GitHub as they were read. A refusal stores autoMergeFailed in place of
    # autoMerge, so that head is not tried again.
    if [[ "$(jq -r '.enqueue' <<<"$out")" == true ]]; then
      nodeid="$(jq -r '.id' <<<"$now")"
      oid="$(jq -r '.headRefOid' <<<"$now")"
      if why="$(desk_pr_act merge "$pr" "$nodeid" "$oid")"; then
        note "watch: $id PR #$pr merging on its own"
        notice info watch "$id: PR $pr merging on its own"
        record auto-merge "$id" "PR $pr enqueued"
      else
        out="$(jq -c '.entry.autoMerge = .autoMergeFailed' <<<"$out")"
        msg="$id: PR $pr could not join the merge queue: ${why:-GitHub refused}"
        note "watch: action $msg"
        notice action watch "$msg"
        own_event "$(jq -nc --arg id "$id" --argjson pr "$pr" --arg oid "$oid" --arg why "${why:-GitHub refused}" \
          --arg title "$(jq -r '.title // ""' <<<"$now")" '{event_id: "merge:\($id):\($pr):refused:\($oid)", kind: "merge",
            ticket: $id, pr: $pr, title: (if $title == "" then null else $title end), result: "refused", reason: $why}')"
      fi
    fi
    if [[ "$(jq -r '.relabel' <<<"$out")" == true ]]; then
      relabel_merged "$node" "$(jq -r '.mergedAt // empty' <<<"$now")" "$review" &&
        out="$(jq -c '.entry.relabelled = true' <<<"$out")"
    fi
    # After a self-merge, the production deploy of the merge commit
    deploy="$(read_deploy "$(jq -c '.entry' <<<"$out")" "$id")"
    if [[ -n "$deploy" ]]; then
      # A re-read replaces the deploy, never its health and Sentry reads
      out="$(jq -c --argjson d "$deploy" '.entry.deploy = ($d + ((.entry.deploy // {}) | {health, sentry}
        | with_entries(select(.value != null))))' <<<"$out")"
      # A settled deploy sends its event once; a re-read sends one more only when it recovered, which
      # ends the deploy hold so clean-up clears agent:review
      if [[ "$(jq -r '.recovered // empty' <<<"$deploy")" != "" ]]; then
        own_event "$(jq -c --arg id "$id" --arg title "$(jq -r '.title // ""' <<<"$now")" '.entry
          | {event_id: "deploy:\($id):\(.pr):recovered", kind: "deploy", ticket: $id, pr, title: (if $title == "" then null else $title end),
             target: ((.mergeCommit // "")[0:7] | if . == "" then null else . end), result: "success",
             reason: "recovered from \(.deploy.recovered)\(if .deploy.via then " by a later deploy of \(.deploy.via.sha[0:7])" else "" end)"}' <<<"$out")"
      elif [[ -z "$(jq -r '.checkedAt // empty' <<<"$deploy")" && "$(jq -r '.state' <<<"$deploy")" != pending ]]; then
        own_event "$(jq -c --arg id "$id" --arg title "$(jq -r '.title // ""' <<<"$now")" '.entry
          | {event_id: "deploy:\($id):\(.pr)", kind: "deploy", ticket: $id, pr, title: (if $title == "" then null else $title end),
             target: ((.mergeCommit // "")[0:7] | if . == "" then null else . end), result: .deploy.state}
             + (if ((.deploy.failed // []) | length) > 0 then {reason: "\(.deploy.failed | map(.name) | join(", ")) failed"}
                elif .deploy.state == "unknown" and ((.deploy.pending // []) | length) > 0 then {reason: "\(.deploy.pending | map(.name) | join(", ")) never settled"}
                else {} end)' <<<"$out")"
      fi
    fi
    # Once the deploy settled: the health read, the revert it may open, and the Sentry issues of the
    # release (deploy_followup); then the revert PR's own merge (revert_tick)
    entry="$(deploy_followup "$(jq -c '.entry' <<<"$out")" "$id")"
    entry="$(revert_tick "$entry" "$id" "$holds" "$rules" "$config")"
    # Where the merge commit is live, for the desk's ticket pane (live_read prints nothing when not due)
    live="$(live_read "$entry" "$id")"
    [[ -n "$live" ]] && entry="$live"
    [[ -n "$entry" ]] && jq -e 'type == "object"' >/dev/null 2>&1 <<<"$entry" &&
      out="$(jq -c --argjson e "$entry" '.entry = $e' <<<"$out")"
    state="$(jq -c --arg id "$id" --argjson e "$(jq -c '.entry' <<<"$out")" '.[$id] = $e' <<<"$state")"
  done

  # The ruleset against the hold list, with or without a PR to read it on; unread, the warn above or
  # none (no PR this run) is all there is
  if [[ "$rules_read" == false ]]; then
    rules="$(read_rules)" || { rules=null; note "warn: watch: main's branch rules were not read, the ruleset drift not checked"; }
  fi
  drift=null
  if [[ "$holds" != null && "$rules" != null ]]; then
    drift="$(watch -cn --argjson rules "$rules" --argjson holds "$holds" 'include "watch"; include "guard"; ruleset_drift($rules; $holds)' 2>/dev/null)"
    [[ -n "$drift" ]] || drift=null
  fi
  ruleset_drift_note "$drift"

  print -r -- "$state" > "$file.tmp" && mv "$file.tmp" "$file"
  # After the state is saved, which drop_write reads for the deploy hold
  drop_pass "$nodes"
}

read -r -d '' COMMENT_READ <<'GQL' || true
query($id: String!) { comment(id: $id) { body } }
GQL
read -r -d '' COMMENT_UPDATE <<'GQL' || true
mutation($id: String!, $body: String!) { commentUpdate(id: $id, input: { body: $body }) { success } }
GQL

# Dropping an item (DROP.md): a person drops an open hand-off or Apply list item
# of a merged ticket from the desk (the drop command) or with a `drop:` reply in the PR-ready
# comment's thread. The scheduler strikes the line through as the app, which wrote the comment and
# alone may edit it (watch.jq drop_mark), and clears agent:review once nothing waits, unless the
# deploy hold keeps it. A drop changes nothing that is applied: the list was snapshotted at merge.
read -r -d '' UNLABEL <<'GQL' || true
mutation($id: String!, $remove: [String!]) {
  issueUpdate(id: $id, input: { removedLabelIds: $remove }) { success }
}
GQL
read -r -d '' DROP_REPLY <<'GQL' || true
mutation($id: String!, $parent: String!, $body: String!) {
  commentCreate(input: { issueId: $id, parentId: $parent, body: $body }) { success }
}
GQL
# The drop: replies this host acted on, one comment id a line, the newest 500 kept
DROP_HANDLED="$HOME_DIR/drop-replies"
# Answers to handled replies that Linear refused, one DROP_REPLY variables object a line, posted again
DROP_ANSWERS="$HOME_DIR/drop-answers"

# drop_answer <vars>: posts one answer; returns 1 when Linear did not take it
drop_answer() {
  jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$(linear "$DROP_REPLY" "$1")"
}

# drop_edit <node> <text> <reason>: prints the COMMENT_UPDATE variables, the ticket's PR-ready
# comment read again as the app with the open item whose text is <text> struck through; else prints
# why not and returns 1. Run it in a command substitution.
drop_edit() {
  setopt local_options no_err_exit
  local node=$1 text=$2 reason=$3 cid out
  [[ "$(jq -r '.state.type // ""' <<<"$node")" == completed ]] || { print -r -- "the ticket is not Done"; return 1; }
  cid="$(watch -r 'include "watch"; include "guard"; pr_ready_comment.id // empty' <<<"$node")"
  [[ -n "$cid" ]] || { print -r -- "no PR-ready comment"; return 1; }
  out="$(linear "$COMMENT_READ" "$(jq -nc --arg id "$cid" '{id: $id}')" |
    watch -c --arg id "$cid" --arg t "$text" --arg r "$reason" 'include "watch"; include "guard";
      (.data.comment.body // error("no comment")) as $b
      | ($b | drop_mark($t; $r)) as $n
      | if $n == $b then "no open item reads that any more" else {id: $id, body: $n} end')"
  [[ -n "$out" ]] || { print -r -- "the comment was not read"; return 1; }
  [[ "$out" == \{* ]] || { jq -r '.' <<<"$out"; return 1; }
  print -r -- "$out"
}

# drop_write <node> <edit>: the edit drop_edit made, then agent:review out when nothing waits on the
# ticket any more and deploy_hold doesn't keep it. Prints why and returns 1 when Linear did not
# take the edit; a relabel that fails is a warn only, since clean-up clears the label too.
drop_write() {
  setopt local_options no_err_exit
  local node=$1 edit=$2 id resp w vars
  id="$(jq -r '.identifier' <<<"$node")"
  resp="$(linear "$COMMENT_UPDATE" "$edit")"
  jq -e '.data.commentUpdate.success == true' >/dev/null 2>&1 <<<"$resp" ||
    { print -r -- "Linear did not take the edit"; return 1; }
  # This host's own file, which watch_prs just wrote: the deploy hold is about its own merges
  w='{}'
  [[ -r "$HOME_DIR/watch.json" ]] && w="$(jq -c 'if type == "object" then . else {} end' "$HOME_DIR/watch.json" 2>/dev/null)"
  [[ -n "$w" ]] || w='{}'
  vars="$(watch -c --argjson e "$edit" --argjson w "$w" --argjson now "$(date +%s)" 'include "watch"; include "guard";
    .comments.nodes |= map(if .id == $e.id then .body = $e.body else . end)
    | if agent_label == "agent:review" and (handoffs | length) == 0 and (deploy_hold($now; $w) | not)
      then {id, remove: [ .labels.nodes[] | select(.name == "agent:review") | .id ]} else empty end' <<<"$node")" ||
    { note "warn: drop: $id: watch.jq failed after the edit$(watch_err)"; return 0; }
  [[ -n "$vars" ]] || return 0
  resp="$(linear "$UNLABEL" "$vars")"
  if jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$resp"; then
    note "drop: $id has nothing left, agent:review cleared"
  else
    note "warn: drop: $id: agent:review not cleared ($(jq -c '.errors[0].message // "no answer"' <<<"$resp" 2>/dev/null))"
    record warn "$id" "drop: agent:review not cleared"
  fi
  return 0
}

# drop_pass <nodes json>: this tick's drops, against the nodes the watch read. First this host's
# pending desk drop commands (apply_commands leaves them here, where Linear is reachable), each
# checked before its ack and written after it, as apply_commands does. Then the drop: replies
# (watch.jq drop_replies), numbered as the comment read when Håkan wrote them, each answered in its
# thread so the merged-ticket pick doesn't take it.
drop_pass() {
  setopt local_options no_err_exit
  local nodes=$1 now host rows line id actor at ticket item reason node edit why verdict change stamp acked handled parent issue sel text body resp
  now="$(date +%s)"
  if telemetry_on; then
    host="$(telemetry_host)"
    rows="$(supabase_select desk_commands "host=eq.$(jq -nr --arg h "$host" '$h | @uri')&status=eq.pending&kind=eq.drop&order=id.asc&select=id,at,args,actor")"
    for line in ${(f)"$(jq -c '.[] | {id, actor: (.actor // "unknown"), ticket: (.args.ticket // ""),
        item: (.args.item // ""), note: (.args.note // ""),
        at: (.at | tostring | sub("\\.[0-9]+"; "") | sub("\\+00(:00)?$"; "Z") | fromdateiso8601? // 0)}' <<<"$rows" 2>/dev/null)"}; do
      id="$(jq -r '.id' <<<"$line")"
      [[ "$id" == <-> ]] || continue
      actor="$(jq -r '.actor' <<<"$line")" at="$(jq -r '.at' <<<"$line")"
      ticket="$(jq -r '.ticket' <<<"$line")" item="$(jq -r '.item' <<<"$line")" reason="$(jq -r '.note' <<<"$line")"
      verdict=refused why="" edit=""
      if [[ "$at" != <-> ]] || (( now - at > DESK_STALE_SECS )); then why=expired
      elif [[ "$ticket" != COD-<-> ]]; then why="bad ticket"
      else
        node="$(jq -c --arg t "$ticket" '.[] | select(.identifier == $t)' <<<"$nodes")"
        if [[ -z "$node" ]]; then why="$ticket is not watched"
        elif edit="$(drop_edit "$node" "$item" "$reason")"; then verdict=applied
        else why="$edit"; fi
      fi
      # Linear failing is no verdict: the command stays pending for the next tick
      if [[ "$why" == "the comment was not read" ]]; then
        note "desk command $id (drop): $why, tried again next tick"; continue
      fi
      stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
      acked="$(supabase_patch desk_commands "id=eq.$id&status=eq.pending" "$(jq -nc --arg s "$verdict" --arg n "$why" --arg at "$stamp" \
        '{status: $s, applied_at: $at, note: (if $n == "" then null else $n end)}')")"
      if [[ "$(jq 'length' <<<"$acked" 2>/dev/null)" != 1 ]]; then
        note "desk command $id (drop): not acked here, left to the tick that did or the next one"
        continue
      fi
      # An edit Linear did not take goes back to pending, so the next tick tries it again
      if [[ "$verdict" == applied ]] && ! why="$(drop_write "$node" "$edit")"; then
        supabase_patch desk_commands "id=eq.$id" '{"status": "pending", "applied_at": null, "note": null}' >/dev/null
        note "desk command $id (drop): $why, tried again next tick"
        continue
      fi
      if [[ "$verdict" == applied ]]; then
        change="dropped \"${item[1,120]}\" on $ticket from the desk ($actor)"
        area_drop "$ticket" "drop:$ticket:desk-$id" "$(jq -nc --argjson c "$id" '{command: $c}')"
      else change="drop refused from the desk ($actor): $why"; fi
      note "desk command $id (drop): $verdict${why:+ ($why)}"
      [[ "$ticket" == COD-<-> ]] || ticket=""
      supabase_upsert activity event_id "$(jq -nc --arg id "desk:$id" --arg at "$stamp" --arg change "$change" --arg host "$host" \
        --arg ticket "$ticket" \
        '{event_id: $id, at: $at, ticket: (if $ticket == "" then null else $ticket end), actor: "human", change: $change, host: $host}')" merge
    done
  fi

  # Answers an earlier tick could not post, oldest first; the ones Linear refuses again stay
  local left=() vars
  if [[ -s "$DROP_ANSWERS" ]]; then
    for vars in ${(f)"$(<"$DROP_ANSWERS")"}; do
      drop_answer "$vars" || left+=("$vars")
    done
    if (( ${#left} )); then print -rl -- "${left[@]}" > "$DROP_ANSWERS"; else rm -f "$DROP_ANSWERS"; fi
  fi

  # jq on a missing file still prints its slurped input, so the file is checked first
  handled='[]'
  [[ -r "$DROP_HANDLED" ]] && handled="$(jq -Rsc 'split("\n") | map(select(. != ""))' "$DROP_HANDLED" 2>/dev/null)"
  [[ -n "$handled" ]] || handled='[]'
  rows="$(watch -c --argjson h "$handled" 'include "watch"; include "guard";
      .[] | select(.state.type == "completed") | . as $n
      | drop_replies($h)[] | .sel as $s
      | . + {ticket: $n.identifier, issue: $n.id, parent: ($n | pr_ready_comment.id), text: ($n | drop_target($s))}' <<<"$nodes")" ||
    { note "warn: drop: watch.jq failed reading the replies$(watch_err)"; record warn "" "drop: replies not read"; rows=""; }
  for line in ${(f)rows}; do
    id="$(jq -r '.id' <<<"$line")"
    [[ -n "$id" && "$id" != null ]] || continue
    ticket="$(jq -r '.ticket' <<<"$line")" issue="$(jq -r '.issue' <<<"$line")" parent="$(jq -r '.parent' <<<"$line")"
    sel="$(jq -r '.sel' <<<"$line")" text="$(jq -r '.text // ""' <<<"$line")" reason="$(jq -r '.reason' <<<"$line")"
    node="$(jq -c --arg t "$ticket" '.[] | select(.identifier == $t)' <<<"$nodes")"
    why=""
    if [[ -z "$text" ]]; then why="no open item is number or reads: ${sel[1,120]}"
    elif edit="$(drop_edit "$node" "$text" "$reason")"; then why="$(drop_write "$node" "$edit")" || true
    else why="$edit"; fi
    # Linear failing is no answer: the reply is tried again next tick
    if [[ "$why" == ("the comment was not read"|"Linear did not take the edit") ]]; then
      note "warn: drop: $ticket reply $id: $why, tried again next tick"; continue
    fi
    # Kept before the answer, so an answer Linear refuses never drops the item twice
    print -r -- "$id" >> "$DROP_HANDLED"
    if [[ -z "$why" ]]; then
      body="**Agent: dropped** $text"
      area_drop "$ticket" "drop:$ticket:$id" "$(jq -nc --arg c "$id" '{comment: $c}')"
    else body="**Agent: not dropped** $why"; fi
    note "drop: $ticket reply $id: ${body#\*\*Agent: }"
    vars="$(jq -nc --arg id "$issue" --arg p "$parent" --arg b "$body" '{id: $id, parent: $p, body: $b}')"
    if ! drop_answer "$vars"; then
      print -r -- "$vars" >> "$DROP_ANSWERS"
      note "warn: drop: $ticket: the answer to reply $id was not posted, tried again next tick"
      record warn "$ticket" "drop: answer not posted"
    fi
  done
  if [[ -s "$DROP_HANDLED" ]]; then
    tail -n 500 "$DROP_HANDLED" > "$DROP_HANDLED.tmp" && mv "$DROP_HANDLED.tmp" "$DROP_HANDLED"
  fi
  return 0
}

# Parent close: a parent whose agent split finished is closed by the scheduler, since no session
# may come by (an implement-only run stops before the skill's clean-up). Read from the sub-issues
# closed in the last 14 days under a parent still open, each with its parent and the parent's
# sub-issues; watch.jq `parents_to_close` decides. Linear's own parent auto-close stays off.
read -r -d '' PARENTS <<'GQL' || true
query {
  issues(first: 50, orderBy: updatedAt, filter: {
    team: { key: { eq: "COD" } }
    parent: { null: false, state: { type: { nin: ["completed", "canceled", "duplicate"] } } }
    state: { type: { in: ["completed", "canceled", "duplicate"] } }
    updatedAt: { gt: "-P14D" }
  }) {
    pageInfo { hasNextPage }
    nodes {
      parent {
        id identifier
        state { type }
        team { key }
        labels(first: 10) { nodes { name } }
        children(first: 25) {
          nodes { identifier state { type } labels(first: 10) { nodes { name } }
            agentComments: comments(first: 1, filter: { body: { startsWith: "**Agent" } }) { nodes { body } }
          }
          pageInfo { hasNextPage }
        }
      }
    }
  }
  teams(filter: { key: { eq: "COD" } }) { nodes { states { nodes { id name type position } } } }
}
GQL
read -r -d '' CLOSE_PARENT <<'GQL' || true
mutation($id: String!, $state: String!) {
  issueUpdate(id: $id, input: { stateId: $state }) { success }
}
GQL
read -r -d '' CLOSE_COMMENT <<'GQL' || true
mutation($id: String!, $body: String!) {
  commentCreate(input: { issueId: $id, body: $body }) { success }
}
GQL

# close_parents: sets each finished parent Done, then posts its **Agent: closed** comment. A
# failed close is a warn and is tried again on the next run; the comment follows only a close
# Linear took, so it is never posted twice, and a failed one only warns. closed-parents keeps
# every parent closed here, one per line, so one Håkan reopens stays open. The page holds only
# sub-issues of open parents, read newest first, so a full one leaves out the oldest closes.
close_parents() {
  setopt local_options no_err_exit
  local file="$HOME_DIR/closed-parents" resp todo state p id vars closed
  resp="$(linear "$PARENTS")" || { print -r -- "Linear did not answer"; return 1; }
  jq -e '.data.issues.nodes' >/dev/null <<<"$resp" 2>/dev/null ||
    { print -r -- "Linear error $(jq -c '.errors[0].message' <<<"$resp" 2>/dev/null)"; return 1; }
  page_check close "the closed sub-issues of open parents" <<<"$resp"
  closed='[]'
  [[ -r "$file" ]] && closed="$(jq -Rsc 'split("\n") | map(select(length > 0))' "$file")"
  todo="$(watch -c --argjson closed "$closed" 'include "watch"; include "guard"; parents_to_close($closed)' <<<"$resp")" ||
    { print -r -- "watch.jq failed$(watch_err)"; return 1; }
  [[ "$(jq '.parents | length' <<<"$todo")" == 0 ]] && return 0
  state="$(jq -r '.state // empty' <<<"$todo")"
  [[ -n "$state" ]] || { print -r -- "no completed state in team COD"; return 1; }
  for p in ${(f)"$(jq -c '.parents[]' <<<"$todo")"}; do
    id="$(jq -r '.identifier' <<<"$p")"
    vars="$(jq -c --arg s "$state" '{id, state: $s}' <<<"$p")"
    resp="$(linear "$CLOSE_PARENT" "$vars")"
    if ! jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$resp"; then
      note "warn: close: $id failed ($(jq -c '.errors[0].message // "no answer"' <<<"$resp" 2>/dev/null))"
      record warn "$id" "close: parent close failed"
      continue
    fi
    print -r -- "$id" >> "$file"
    vars="$(jq -c '{id, body: .comment}' <<<"$p")"
    resp="$(linear "$CLOSE_COMMENT" "$vars")"
    if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$resp"; then
      note "warn: close: $id closed, its comment failed ($(jq -c '.errors[0].message // "no answer"' <<<"$resp" 2>/dev/null))"
      record warn "$id" "close: closed without its comment"
    fi
    note "close: $id closed, all sub-issues are closed"
    record closed "$id" "all sub-issues are closed"
    notice info scheduler "$id: closed, all sub-issues are closed"
  done
  return 0
}

# Label clear: the agent labels of the audit's label-on-closed gap come off here, since no session
# may come by after a merge (the watch merges on its own, and an implement-only run stops before
# the skill's clean-up). Read from the closed COD tickets that still carry an agent label, each with
# its comments; watch.jq `labels_to_clear` decides. Updated within 14 days
# covers every ticket the audit reads for the gap, and keeps the read from growing with the Done
# tickets whose hand-offs stay open.
read -r -d '' CLOSED_LABELLED <<'GQL' || true
query($after: String) {
  issues(first: 50, after: $after, filter: {
    team: { key: { eq: "COD" } }
    state: { type: { in: ["completed", "canceled", "duplicate"] } }
    labels: { some: { name: { startsWith: "agent:" } } }
    updatedAt: { gt: "-P14D" }
  }) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id identifier completedAt
      state { type }
      team { key }
      labels(first: 20) { nodes { id name } }
      comments(first: 50, orderBy: createdAt) { pageInfo { hasNextPage } nodes { body createdAt user { id app } } }
    }
  }
}
GQL
# Comments on labels cleared here that Linear refused, one CLOSE_COMMENT variables object a line,
# posted again next run
LABEL_CLEARED_COMMENTS="$HOME_DIR/label-cleared-comments"

# clear_labels: removes each label labels_to_clear names, then posts its **Agent: label cleared**
# comment. A failed unlabel is a warn, and the next run reads the ticket again; the comment follows
# only an unlabel Linear took, and one it refused waits in label-cleared-comments. Up to 4 pages:
# many Done tickets keep agent:review for their hand-offs, so one page is not enough; only the last
# page read can have a next one. The deploy hold reads this host's own watch.json, as drop_write
# does, which watch_prs just wrote; labels_to_clear keeps agent:review on a recent merge it lacks.
# $1 false means the watch failed this run, so watch.json may be stale and agent:review stays.
clear_labels() {
  setopt local_options no_err_exit
  local fresh="${1:-true}"
  local pages="$HOME_DIR/closed-labelled-pages.jsonl" after=null page resp w todo c id vars left=() cleared=()
  if [[ -s "$LABEL_CLEARED_COMMENTS" ]]; then
    for vars in ${(f)"$(<"$LABEL_CLEARED_COMMENTS")"}; do
      jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$(linear "$CLOSE_COMMENT" "$vars")" || left+=("$vars")
    done
    if (( ${#left} )); then print -rl -- "${left[@]}" > "$LABEL_CLEARED_COMMENTS"; else rm -f "$LABEL_CLEARED_COMMENTS"; fi
  fi
  : > "$pages"
  for page in {1..4}; do
    resp="$(linear "$CLOSED_LABELLED" "$(jq -nc --argjson a "$after" '{after: $a}')")" ||
      { rm -f "$pages"; print -r -- "Linear did not answer"; return 1; }
    jq -e '.data.issues.nodes' >/dev/null <<<"$resp" 2>/dev/null ||
      { rm -f "$pages"; print -r -- "Linear error $(jq -c '.errors[0].message' <<<"$resp" 2>/dev/null)"; return 1; }
    jq -c '.data.issues.nodes' <<<"$resp" >> "$pages"
    [[ "$(jq -r '.data.issues.pageInfo.hasNextPage' <<<"$resp")" == true ]] || break
    after="$(jq -c '.data.issues.pageInfo.endCursor' <<<"$resp")"
  done
  page_check clear "the closed tickets with an agent label" <<<"$resp"
  w='{}'
  [[ -r "$HOME_DIR/watch.json" ]] && w="$(jq -c 'if type == "object" then . else {} end' "$HOME_DIR/watch.json" 2>/dev/null)"
  [[ -n "$w" ]] || w='{}'
  todo="$(jq -cs '{data: {issues: {nodes: (add | unique_by(.identifier))}}}' "$pages" |
    watch -c --argjson w "$w" --argjson now "$(date +%s)" --argjson fresh "$fresh" 'include "watch"; include "guard"; labels_to_clear($now; $w; $fresh)')" ||
    { rm -f "$pages"; print -r -- "watch.jq failed$(watch_err)"; return 1; }
  rm -f "$pages"
  for c in ${(f)"$(jq -c '.[]' <<<"$todo")"}; do
    id="$(jq -r '.identifier' <<<"$c")"
    vars="$(jq -c '{id, remove}' <<<"$c")"
    resp="$(linear "$UNLABEL" "$vars")"
    if ! jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$resp"; then
      note "warn: clear: $id failed ($(jq -c '.errors[0].message // "no answer"' <<<"$resp" 2>/dev/null))"
      record warn "$id" "clear: label not cleared"
      continue
    fi
    vars="$(jq -c '{id, body: .comment}' <<<"$c")"
    if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$(linear "$CLOSE_COMMENT" "$vars")"; then
      print -r -- "$vars" >> "$LABEL_CLEARED_COMMENTS"
      note "warn: clear: $id cleared, its comment tried again next run"
      record warn "$id" "clear: cleared without its comment"
    fi
    note "clear: $id: $(jq -r '.labels | join(", ")' <<<"$c") cleared"
    cleared+=("$id")
  done
  # One row a run: runs.jsonl keeps 20, and a backlog of clears would push out the real outcomes
  (( ${#cleared} )) && record cleared "" "labels cleared from ${(j:, :)cleared}"
  return 0
}

# Part labels: a split's next part, a sub-issue whose blockers are all closed or, with none, whose
# parent's split is approved, gets agent:ready from the scheduler unless its report asks Håkan first; watch.jq `parts_to_label_list` decides.
read -r -d '' PARTS <<'GQL' || true
query {
  issues(first: 100, filter: {
    team: { key: { eq: "COD" } }
    parent: { null: false }
    state: { type: { nin: ["completed", "canceled", "duplicate"] } }
  }) {
    pageInfo { hasNextPage }
    nodes {
      id identifier description createdAt creator { id }
      team { key }
      comments(first: 50, orderBy: createdAt) { nodes { body createdAt user { id app } } }
      parent {
        identifier state { type } labels { nodes { name } }
        comments(first: 50, orderBy: createdAt) { pageInfo { hasNextPage } nodes { body createdAt user { id app } } }
        history(first: 50) { pageInfo { hasNextPage } nodes { createdAt actor { id app } addedLabels { name } } }
      }
      state { type }
      labels(first: 20) { nodes { name } }
      inverseRelations(first: 20) {
        nodes {
          type
          issue {
            identifier completedAt state { type } labels(first: 20) { nodes { name } }
            children(first: 1) { nodes { id } }
            agentComments: comments(first: 1, filter: { body: { startsWith: "**Agent" } }) { nodes { body } }
          }
        }
        pageInfo { hasNextPage }
      }
    }
  }
  issueLabels(filter: { name: { eq: "agent:ready" } }) { nodes { id team { key } } }
}
GQL
read -r -d '' LABEL_PART <<'GQL' || true
mutation($id: String!, $label: String!) {
  issueUpdate(id: $id, input: { addedLabelIds: [$label] }) { success }
}
GQL

# label_parts: adds agent:ready to each part, then posts its **Agent: labelled ready** comment. A
# failed label is a warn and is tried again on the next run; the comment follows only a label
# Linear took. A part labelled here that still lacks its comment gets it first, on every run until
# it lands: ready_by_app takes the queue's label only with that comment. labelled-parts keeps every
# part labelled here, one per line, so one Håkan unlabels is not labelled again.
label_parts() {
  setopt local_options no_err_exit
  local file="$HOME_DIR/labelled-parts" resp ans todo retry label p id vars labelled reason
  resp="$(linear "$PARTS")" || { print -r -- "Linear did not answer"; return 1; }
  jq -e '.data.issues.nodes' >/dev/null <<<"$resp" 2>/dev/null ||
    { print -r -- "Linear error $(jq -c '.errors[0].message' <<<"$resp" 2>/dev/null)"; return 1; }
  page_check label "the open sub-issues" <<<"$resp"
  labelled='[]'
  [[ -r "$file" ]] && labelled="$(jq -Rsc 'split("\n") | map(select(length > 0))' "$file")"
  todo="$(watch -c --argjson labelled "$labelled" 'include "watch"; include "guard"; parts_to_label_list($labelled)' <<<"$resp")" ||
    { print -r -- "watch.jq failed$(watch_err)"; return 1; }
  retry="$(watch -c --argjson labelled "$labelled" 'include "watch"; include "guard"; parts_to_comment_list($labelled)' <<<"$resp")" ||
    { print -r -- "watch.jq failed$(watch_err)"; return 1; }
  for p in ${(f)"$(jq -c '.[]' <<<"$retry")"}; do
    id="$(jq -r '.identifier' <<<"$p")"
    vars="$(jq -c '{id, body: .comment}' <<<"$p")"
    ans="$(linear "$CLOSE_COMMENT" "$vars")"
    if jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then
      note "label: $id comment posted on retry"
    else
      note "warn: label: $id comment failed again ($(jq -c '.errors[0].message // "no answer"' <<<"$ans" 2>/dev/null))"
      record warn "$id" "label: labelled without its comment"
    fi
  done
  [[ "$(jq 'length' <<<"$todo")" == 0 ]] && return 0
  label="$(jq -r '[.data.issueLabels.nodes[] | select((.team.key // "COD") == "COD")][0].id // empty' <<<"$resp")"
  [[ -n "$label" ]] || { print -r -- "no agent:ready label in team COD"; return 1; }
  for p in ${(f)"$(jq -c '.[]' <<<"$todo")"}; do
    id="$(jq -r '.identifier' <<<"$p")"
    reason="$(jq -r '.reason' <<<"$p")"
    vars="$(jq -c --arg l "$label" '{id, label: $l}' <<<"$p")"
    resp="$(linear "$LABEL_PART" "$vars")"
    if ! jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$resp"; then
      note "warn: label: $id failed ($(jq -c '.errors[0].message // "no answer"' <<<"$resp" 2>/dev/null))"
      record warn "$id" "label: part label failed"
      continue
    fi
    print -r -- "$id" >> "$file"
    vars="$(jq -c '{id, body: .comment}' <<<"$p")"
    resp="$(linear "$CLOSE_COMMENT" "$vars")"
    if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$resp"; then
      note "warn: label: $id labelled, its comment failed ($(jq -c '.errors[0].message // "no answer"' <<<"$resp" 2>/dev/null))"
      record warn "$id" "label: labelled without its comment"
    fi
    note "label: $id labelled agent:ready, $reason"
    record labelled "$id" "$reason"
    notice info scheduler "$id labelled agent:ready: $reason"
  done
  return 0
}

# Plan promotion: agent:ready on a ticket with a written plan is Håkan's approval; the plan
# state is then the agent:planned label, which an implementing run takes next. watch.jq
# `promote_list` decides, and says whether the approval comment is still to be posted.
read -r -d '' PROMOTE <<'GQL' || true
query {
  issues(first: 100, filter: {
    team: { key: { eq: "COD" } }
    labels: { some: { name: { eq: "agent:ready" } } }
    state: { type: { nin: ["completed", "canceled", "duplicate"] } }
  }) {
    pageInfo { hasNextPage }
    nodes {
      id identifier description
      team { key }
      state { type }
      labels(first: 20) { nodes { name } }
      comments(first: 50, orderBy: createdAt) { nodes { body createdAt user { id app } } }
      history(first: 50) { nodes { createdAt actor { id app } addedLabels { name } } }
    }
  }
  ready: issueLabels(filter: { name: { eq: "agent:ready" } }) { nodes { id team { key } } }
  planned: issueLabels(filter: { name: { eq: "agent:planned" } }) { nodes { id team { key } } }
}
GQL
read -r -d '' PROMOTE_SWAP <<'GQL' || true
mutation($id: String!, $ready: String!, $planned: String!) {
  issueUpdate(id: $id, input: { removedLabelIds: [$ready], addedLabelIds: [$planned] }) { success }
}
GQL
# A ticket's agent labels just before the swap: a session may have claimed it since PROMOTE
read -r -d '' PROMOTE_RECHECK <<'GQL' || true
query($id: String!) {
  issue(id: $id) { labels { nodes { name } } }
}
GQL

# promote_plans: swaps agent:ready for agent:planned on each ticket with a written plan, after
# posting its **Agent: plan approved** comment when that has not landed. A failed comment skips
# the swap; either failure is a warn and is tried again on the next run, where a posted comment
# is not posted twice.
promote_plans() {
  setopt local_options no_err_exit
  local resp todo ready planned p id vars ans
  resp="$(linear "$PROMOTE")" || { print -r -- "Linear did not answer"; return 1; }
  jq -e '.data.issues.nodes' >/dev/null <<<"$resp" 2>/dev/null ||
    { print -r -- "Linear error $(jq -c '.errors[0].message' <<<"$resp" 2>/dev/null)"; return 1; }
  page_check promote "the agent:ready tickets" <<<"$resp"
  todo="$(watch -c 'include "watch"; include "guard"; promote_list' <<<"$resp")" ||
    { print -r -- "watch.jq failed$(watch_err)"; return 1; }
  [[ "$(jq 'length' <<<"$todo")" == 0 ]] && return 0
  ready="$(jq -r '[.data.ready.nodes[] | select((.team.key // "COD") == "COD")][0].id // empty' <<<"$resp")"
  planned="$(jq -r '[.data.planned.nodes[] | select((.team.key // "COD") == "COD")][0].id // empty' <<<"$resp")"
  [[ -n "$ready" && -n "$planned" ]] || { print -r -- "no agent:ready or agent:planned label in team COD"; return 1; }
  for p in ${(f)"$(jq -c '.[]' <<<"$todo")"}; do
    id="$(jq -r '.identifier' <<<"$p")"
    ans="$(linear "$PROMOTE_RECHECK" "$(jq -c '{id}' <<<"$p")")"
    if [[ "$(jq -c '[.data.issue.labels.nodes[]?.name | select(startswith("agent:"))]' <<<"$ans" 2>/dev/null)" != '["agent:ready"]' ]]; then
      note "promote: $id skipped, no longer agent:ready alone"
      continue
    fi
    if [[ "$(jq -r '.comment // empty' <<<"$p")" != "" ]]; then
      vars="$(jq -c '{id, body: .comment}' <<<"$p")"
      ans="$(linear "$CLOSE_COMMENT" "$vars")"
      if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        note "warn: promote: $id comment failed ($(jq -c '.errors[0].message // "no answer"' <<<"$ans" 2>/dev/null))"
        record warn "$id" "promote: approval comment failed"
        continue
      fi
    fi
    vars="$(jq -c --arg r "$ready" --arg l "$planned" '{id, ready: $r, planned: $l}' <<<"$p")"
    ans="$(linear "$PROMOTE_SWAP" "$vars")"
    if ! jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans"; then
      note "warn: promote: $id failed ($(jq -c '.errors[0].message // "no answer"' <<<"$ans" 2>/dev/null))"
      record warn "$id" "promote: label swap failed"
      continue
    fi
    note "promote: $id promoted to agent:planned"
    record promoted "$id" "agent:ready on a written plan"
    notice info plan "$id: agent:ready on a written plan, promoted to agent:planned"
  done
  return 0
}

# Idea decisions: Yes and No on a suggestion card (DESK.md). The ticket as idea_pass checks it, with
# the agent:ready label and the team's canceled state it may write
read -r -d '' IDEA_READ <<'GQL' || true
query($id: String!) {
  issue(id: $id) {
    id identifier
    team { key }
    state { type }
    labels(first: 20) { nodes { name } }
  }
  issueLabels(filter: { name: { eq: "agent:ready" } }) { nodes { id team { key } } }
  teams(filter: { key: { eq: "COD" } }) { nodes { states { nodes { id name type position } } } }
}
GQL

# idea_pass: this host's pending idea-accept and idea-decline commands (apply_commands leaves them
# here, where Linear is reachable), each checked against a fresh read of its ticket before the ack
# and written after it, as drop_pass does. Only an open agent-idea ticket with no agent label is
# decided, so a second press is refused. Yes posts the queue's `**Agent: accepted on the desk**` and
# then adds agent:ready, which watch.jq counts as Håkan's label only after that comment
# (`accepted_on_desk`); No posts `**Agent: declined on the desk**` with the discard word and cancels
# the ticket, so the word is its last comment, where the suggest skill and the desk read it. A
# comment Linear did not take leaves the command pending for the next tick; a label or cancel it did
# not take after the comment refuses it, so a retry never posts the comment twice.
idea_pass() {
  setopt local_options no_err_exit
  telemetry_on || return 0
  local host rows line id kind actor at ticket word now resp issue verdict why body stamp acked change label state vars ans
  host="$(telemetry_host)"
  now="$(date +%s)"
  rows="$(supabase_select desk_commands "host=eq.$(jq -nr --arg h "$host" '$h | @uri')&status=eq.pending&kind=in.(idea-accept,idea-decline)&order=id.asc&select=id,at,kind,args,actor")"
  for line in ${(f)"$(jq -c '.[] | {id, kind, actor: (.actor // "unknown"), ticket: (.args.ticket // ""), word: (.args.word // ""),
      at: (.at | tostring | sub("\\.[0-9]+"; "") | sub("\\+00(:00)?$"; "Z") | fromdateiso8601? // 0)}' <<<"$rows" 2>/dev/null)"}; do
    id="$(jq -r '.id' <<<"$line")"
    [[ "$id" == <-> ]] || continue
    kind="$(jq -r '.kind' <<<"$line")" actor="$(jq -r '.actor' <<<"$line")" at="$(jq -r '.at' <<<"$line")"
    ticket="$(jq -r '.ticket' <<<"$line")" word="$(jq -r '.word' <<<"$line")"
    verdict=refused why="" issue="" label="" state=""
    if [[ "$at" != <-> ]] || (( now - at > DESK_STALE_SECS )); then why=expired
    elif [[ "$ticket" != COD-<-> ]]; then why="bad ticket"
    elif [[ "$kind" == idea-decline && "$word" != ("not worth it"|"wrong direction"|later|"already decided") ]]; then why="bad word"
    else
      resp="$(linear "$IDEA_READ" "$(jq -nc --arg id "$ticket" '{id: $id}')")"
      # Linear answers an unknown ticket with no data and an error; any other failure is no verdict,
      # and the command stays pending for the next tick
      if jq -e '(.data.issue == null) and ((.errors[0].message // "") | test("not found"; "i"))' >/dev/null 2>&1 <<<"$resp"; then
        resp='{"data":{"issue":null}}'
      fi
      if ! jq -e '(.data | has("issue")) and ((.errors // []) | length == 0)' >/dev/null 2>&1 <<<"$resp"; then
        note "desk command $id ($kind): $ticket was not read, tried again next tick"; continue
      fi
      why="$(jq -r '.data.issue as $i
        | if $i == null then "no such ticket"
          elif ($i.team.key // "") != "COD" then "not a Codeware ticket"
          elif ($i.state.type // "") | IN("completed", "canceled", "duplicate") then "already closed"
          elif ([ $i.labels.nodes[].name ] | index("agent-idea")) == null then "not an agent-idea ticket"
          else ([ $i.labels.nodes[].name | select(startswith("agent:")) ] | first) as $l
            | if $l != null then "already decided: \($l)" else "ok" end
          end' <<<"$resp" 2>/dev/null)"
      issue="$(jq -r '.data.issue.id // empty' <<<"$resp")"
      label="$(jq -r '[.data.issueLabels.nodes[] | select((.team.key // "COD") == "COD")][0].id // empty' <<<"$resp")"
      state="$(jq -r '[.data.teams.nodes[0].states.nodes[]? | select(.type == "canceled")] | sort_by(.name != "Canceled", .position) | first.id // empty' <<<"$resp")"
      if [[ "$why" == ok && "$kind" == idea-accept && -z "$label" ]]; then why="no agent:ready label in team COD"
      elif [[ "$why" == ok && "$kind" == idea-decline && -z "$state" ]]; then why="no canceled state in team COD"
      elif [[ "$why" == ok && -n "$issue" ]]; then verdict=applied why=""
      elif [[ -z "$why" ]]; then why="no answer"; fi
    fi
    stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    acked="$(supabase_patch desk_commands "id=eq.$id&status=eq.pending" "$(jq -nc --arg s "$verdict" --arg n "$why" --arg at "$stamp" \
      '{status: $s, applied_at: $at, note: (if $n == "" then null else $n end)}')")"
    if [[ "$(jq 'length' <<<"$acked" 2>/dev/null)" != 1 ]]; then
      note "desk command $id ($kind): not acked here, left to the tick that did or the next one"
      continue
    fi
    if [[ "$verdict" == applied ]]; then
      if [[ "$kind" == idea-accept ]]; then body="**Agent: accepted on the desk** $actor"
      else body="**Agent: declined on the desk** $word ($actor)"; fi
      ans="$(linear "$CLOSE_COMMENT" "$(jq -nc --arg id "$issue" --arg b "$body" '{id: $id, body: $b}')")"
      if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        if [[ "$(supabase_patch desk_commands "id=eq.$id" '{"status": "pending", "applied_at": null, "note": null}' | jq 'length' 2>/dev/null)" == 1 ]]; then
          note "desk command $id ($kind): the comment on $ticket failed, tried again next tick"
        else
          note "warn: desk command $id ($kind): the comment on $ticket failed and the command reads applied"
          record warn "$ticket" "idea: command $id reads applied, nothing written"
        fi
        continue
      fi
      if [[ "$kind" == idea-accept ]]; then
        vars="$(jq -nc --arg id "$issue" --arg l "$label" '{id: $id, label: $l}')"
        ans="$(linear "$LABEL_PART" "$vars")"
      else
        vars="$(jq -nc --arg id "$issue" --arg s "$state" '{id: $id, state: $s}')"
        ans="$(linear "$CLOSE_PARENT" "$vars")"
      fi
      if ! jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        verdict=refused why="Linear did not take the $([[ "$kind" == idea-accept ]] && print label || print cancel)"
        supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg n "$why" '{status: "refused", note: $n}')" >/dev/null
        record warn "$ticket" "idea: $why after its comment"
      fi
    fi
    if [[ "$verdict" == applied && "$kind" == idea-accept ]]; then change="accepted $ticket from the desk ($actor), agent:ready"
    elif [[ "$verdict" == applied ]]; then change="declined $ticket from the desk ($actor): $word"
    else change="$kind refused from the desk ($actor): $why"; fi
    note "desk command $id ($kind): $verdict${why:+ ($why)}"
    [[ "$ticket" == COD-<-> ]] || ticket=""
    supabase_upsert activity event_id "$(jq -nc --arg id "desk:$id" --arg at "$stamp" --arg change "$change" --arg host "$host" \
      --arg ticket "$ticket" \
      '{event_id: $id, at: $at, ticket: (if $ticket == "" then null else $ticket end), actor: "human", change: $change, host: $host}')" merge
  done
  return 0
}

# Refinement accepts: Accept on a cancel, merge or re-parent proposal on the desk's Refinement page
# (DESK.md). The ticket as refine_pass checks it, with its parent and the team's states it may write
read -r -d '' REFINE_READ <<'GQL' || true
query($id: String!) {
  issue(id: $id) {
    id identifier
    team { key }
    state { type }
    labels(first: 20) { nodes { name } }
    parent { identifier }
    relations(first: 50) { nodes { type relatedIssue { identifier } } }
  }
  teams(filter: { key: { eq: "COD" } }) { nodes { states { nodes { id name type position } } } }
}
GQL
# The target of a merge or re-parent, and the ticket's state after its duplicate relation
read -r -d '' REFINE_ISSUE <<'GQL' || true
query($id: String!) {
  issue(id: $id) { id identifier team { key } state { type } }
}
GQL
read -r -d '' REFINE_PARENT <<'GQL' || true
mutation($id: String!, $parent: String!) {
  issueUpdate(id: $id, input: { parentId: $parent }) { success }
}
GQL
read -r -d '' REFINE_DUPLICATE <<'GQL' || true
mutation($id: String!, $target: String!) {
  issueRelationCreate(input: { issueId: $id, relatedIssueId: $target, type: duplicate }) { success }
}
GQL

# refine_read: a ticket read for refine_pass, or nothing when Linear did not answer. An unknown
# ticket reads as `{"data":{"issue":null}}`, as in idea_pass
refine_read() {
  local query="$1" ticket="$2" resp
  resp="$(linear "$query" "$(jq -nc --arg id "$ticket" '{id: $id}')")"
  if jq -e '(.data.issue == null) and ((.errors[0].message // "") | test("not found"; "i"))' >/dev/null 2>&1 <<<"$resp"; then
    resp='{"data":{"issue":null}}'
  fi
  jq -e '(.data | has("issue")) and ((.errors // []) | length == 0)' >/dev/null 2>&1 <<<"$resp" || return 1
  print -r -- "$resp"
}

# refine_pass: this host's pending refine-accept commands (apply_commands leaves them here, where
# Linear is reachable). desk_refine_accept left each pending with the ticket, action and target it
# looked up in the refinement run, never the desk's. A rewrite or split that passes the ticket checks
# only moves its accept to drafting, with the proposal as the draft run's input. Each is checked
# against a fresh read of its ticket and target before the ack and written after it, as idea_pass
# does: a ticket the queue holds (any agent: label), a closed or missing ticket or target, the
# ticket as its own target or a parent it already has is refused. The queue's `**Agent: accepted on
# the desk** <action> (<actor>)` comment with the summary and the evidence comes first; a comment
# Linear did not take leaves the command pending for the next tick, and a write it did not take
# after the comment refuses it, so one command never posts the comment twice (an accept pressed
# again after a refusal is a new command, with a comment of its own). A merge adds the duplicate
# relation, then sets the team's duplicate state (else Canceled) when Linear left the ticket open.
# The accept row takes the outcome (applied, or refused with the reason), which the card shows.
refine_pass() {
  setopt local_options no_err_exit
  telemetry_on || return 0
  local host rows line id actor at finding ticket action target summary evidence now resp tresp issue tissue verdict why body stamp acked change state dupstate vars ans what owner accept related
  host="$(telemetry_host)"
  now="$(date +%s)"
  rows="$(supabase_select desk_commands "host=eq.$(jq -nr --arg h "$host" '$h | @uri')&status=eq.pending&kind=eq.refine-accept&order=id.asc&select=id,at,args,actor")"
  for line in ${(f)"$(jq -c '.[] | {id, actor: (.actor // "unknown"), finding: (.args.finding // ""), ticket: (.args.ticket // ""),
      action: (.args.action // ""), target: (.args.target // ""), summary: (.args.summary // ""), owner: (.at | tostring),
      evidence: (.args.evidence // [] | if type == "array" then map("- \(.)") | join("\n") else tostring end),
      input: {ticket: (.args.ticket // ""), action: (.args.action // ""), summary: (.args.summary // ""),
        evidence: (.args.evidence // [] | if type == "array" then map(tostring) else [tostring] end)},
      at: (.at | tostring | sub("\\.[0-9]+"; "") | sub("\\+00(:00)?$"; "Z") | fromdateiso8601? // 0)}' <<<"$rows" 2>/dev/null)"}; do
    id="$(jq -r '.id' <<<"$line")"
    [[ "$id" == <-> ]] || continue
    actor="$(jq -r '.actor' <<<"$line")" at="$(jq -r '.at' <<<"$line")" finding="$(jq -r '.finding' <<<"$line")"
    ticket="$(jq -r '.ticket' <<<"$line")" action="$(jq -r '.action' <<<"$line")" target="$(jq -r '.target' <<<"$line")"
    summary="$(jq -r '.summary' <<<"$line")" evidence="$(jq -r '.evidence' <<<"$line")" owner="$(jq -r '.owner' <<<"$line")"
    # The accept row this command owns: the RPC wrote both with the same time, so an older command
    # never writes its outcome over an accept pressed again since
    accept="finding_id=eq.$(jq -nr --arg f "$finding" '$f | @uri')&at=eq.$(jq -nr --arg a "$owner" '$a | @uri')"
    verdict=refused why="" issue="" tissue="" state="" dupstate="" related=false
    if [[ "$at" != <-> ]] || (( now - at > DESK_STALE_SECS )); then why=expired
    elif [[ "$ticket" != COD-<-> ]]; then why="bad ticket"
    elif [[ "$action" != (cancel|merge|re-parent|rewrite|split) ]]; then why="bad action"
    elif [[ "$action" == (merge|re-parent) && "$target" != COD-<-> ]]; then why="bad target"
    elif [[ "$action" == (merge|re-parent) && "$target" == "$ticket" ]]; then why="the target is the ticket itself"
    else
      resp="$(refine_read "$REFINE_READ" "$ticket")" ||
        { note "desk command $id (refine-accept): $ticket was not read, tried again next tick"; continue; }
      why="$(jq -r --arg a "$action" --arg t "$target" '.data.issue as $i
        | if $i == null then "no such ticket"
          elif ($i.team.key // "") != "COD" then "not a Codeware ticket"
          elif ($i.state.type // "") | IN("completed", "canceled", "duplicate") then "already closed"
          else ([ $i.labels.nodes[].name | select(startswith("agent:")) ] | first) as $l
            | if $l != null then "the queue holds it: \($l)"
              elif $a == "re-parent" and ($i.parent.identifier // "") == $t then "already under \($t)"
              else "ok" end
          end' <<<"$resp" 2>/dev/null)"
      issue="$(jq -r '.data.issue.id // empty' <<<"$resp")"
      state="$(jq -r '[.data.teams.nodes[0].states.nodes[]? | select(.type == "canceled")] | sort_by(.name != "Canceled", .position) | first.id // empty' <<<"$resp")"
      dupstate="$(jq -r '[.data.teams.nodes[0].states.nodes[]? | select(.type == "duplicate" or (.type == "canceled" and .name == "Duplicate"))] | sort_by(.position) | first.id // empty' <<<"$resp")"
      [[ -n "$dupstate" ]] || dupstate="$state"
      # A merge whose relation an earlier accept already made only needs its state
      jq -e --arg t "$target" 'any(.data.issue.relations.nodes[]?; .type == "duplicate" and .relatedIssue.identifier == $t)' \
        >/dev/null 2>&1 <<<"$resp" && related=true
      if [[ "$why" == ok && "$action" == (cancel|merge) && -z "$state" ]]; then why="no canceled state in team COD"
      elif [[ "$why" == ok && "$action" == (merge|re-parent) ]]; then
        tresp="$(refine_read "$REFINE_ISSUE" "$target")" ||
          { note "desk command $id (refine-accept): $target was not read, tried again next tick"; continue; }
        why="$(jq -r --arg t "$target" '.data.issue as $i
          | if $i == null then "no such target \($t)"
            elif ($i.team.key // "") != "COD" then "\($t) is not a Codeware ticket"
            elif ($i.state.type // "") | IN("completed", "canceled", "duplicate") then "\($t) is closed"
            else "ok" end' <<<"$tresp" 2>/dev/null)"
        tissue="$(jq -r '.data.issue.id // empty' <<<"$tresp")"
        [[ "$why" != ok || -n "$tissue" ]] || why="no answer"
      fi
      if [[ "$why" == ok && -n "$issue" ]]; then verdict=applied why=""
      elif [[ -z "$why" || "$why" == ok ]]; then why="no answer"; fi
    fi
    stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    acked="$(supabase_patch desk_commands "id=eq.$id&status=eq.pending" "$(jq -nc --arg s "$verdict" --arg n "$why" --arg at "$stamp" \
      '{status: $s, applied_at: $at, note: (if $n == "" then null else $n end)}')")"
    if [[ "$(jq 'length' <<<"$acked" 2>/dev/null)" != 1 ]]; then
      note "desk command $id (refine-accept): not acked here, left to the tick that did or the next one"
      continue
    fi
    # A rewrite or split writes nothing here: the accept goes to drafting, and the draft run
    # (daily.sh draft_run) drafts the change for Håkan's yes on the ticket
    if [[ "$verdict" == applied && "$action" != (rewrite|split) ]]; then
      case "$action" in
        cancel) what="Cancelled." ;;
        merge) what="Marked as a duplicate of $target." ;;
        *) what="Moved under $target." ;;
      esac
      body="$(jq -nr --arg a "$action" --arg who "$actor" --arg w "$what" --arg s "$summary" --arg e "$evidence" \
        '"**Agent: accepted on the desk** \($a) (\($who))\n\n\($w)\(if $s == "" then "" else " \($s)" end)\(if $e == "" then "" else "\n\nEvidence:\n\($e)" end)"')"
      ans="$(linear "$CLOSE_COMMENT" "$(jq -nc --arg id "$issue" --arg b "$body" '{id: $id, body: $b}')")"
      if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        if [[ "$(supabase_patch desk_commands "id=eq.$id" '{"status": "pending", "applied_at": null, "note": null}' | jq 'length' 2>/dev/null)" == 1 ]]; then
          note "desk command $id (refine-accept): the comment on $ticket failed, tried again next tick"
        else
          note "warn: desk command $id (refine-accept): the comment on $ticket failed and the command reads applied"
          record warn "$ticket" "refine: command $id reads applied, nothing written"
          # No tick resolves it now, so the card must not wait on it: refused may be accepted again
          supabase_patch refinement_accepts "$accept" '{"state": "refused", "note": "the comment failed, nothing written"}' >/dev/null
        fi
        continue
      fi
      case "$action" in
        cancel)
          ans="$(linear "$CLOSE_PARENT" "$(jq -nc --arg id "$issue" --arg s "$state" '{id: $id, state: $s}')")"
          jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans" || verdict=refused ;;
        re-parent)
          ans="$(linear "$REFINE_PARENT" "$(jq -nc --arg id "$issue" --arg p "$tissue" '{id: $id, parent: $p}')")"
          jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans" || verdict=refused ;;
        merge)
          $related || ans="$(linear "$REFINE_DUPLICATE" "$(jq -nc --arg id "$issue" --arg t "$tissue" '{id: $id, target: $t}')")"
          if ! $related && ! jq -e '.data.issueRelationCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then verdict=refused
          else
            # Linear may move a duplicate's state itself; when it left the ticket open, the pass does
            resp="$(refine_read "$REFINE_ISSUE" "$ticket")"
            if ! jq -e '(.data.issue.state.type // "") | IN("completed", "canceled", "duplicate")' >/dev/null 2>&1 <<<"$resp"; then
              ans="$(linear "$CLOSE_PARENT" "$(jq -nc --arg id "$issue" --arg s "$dupstate" '{id: $id, state: $s}')")"
              jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans" || verdict=refused
            fi
          fi ;;
      esac
      if [[ "$verdict" == refused ]]; then
        why="Linear did not take the $action"
        supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg n "$why" '{status: "refused", note: $n}')" >/dev/null
        record warn "$ticket" "refine: $why after its comment"
      fi
    fi
    # The card reads the outcome from the accept row; one the RPC never wrote, or an accept pressed
    # again since, matches nothing. A row left pending may be accepted again after 2 hours
    if [[ "$verdict" == applied && "$action" == (rewrite|split) ]]; then
      vars="$(jq -c '{state: "drafting", note: null, draft: .input, drafted_at: null, correction: null}' <<<"$line")"
    else
      vars="$(jq -nc --arg s "$verdict" --arg n "$why" '{state: $s, note: (if $n == "" then null else $n end)}')"
    fi
    if [[ -n "$finding" ]] && [[ "$(supabase_patch refinement_accepts "$accept" "$vars" | jq 'length' 2>/dev/null)" != 1 ]]; then
      note "desk command $id (refine-accept): the accept row of $finding was not updated"
    fi
    if [[ "$verdict" == applied ]]; then
      case "$action" in
        rewrite|split) change="queued a draft of the $action of $ticket from the desk's refinement ($actor)" ;;
        cancel) change="cancelled $ticket from the desk's refinement ($actor)" ;;
        merge) change="marked $ticket a duplicate of $target from the desk's refinement ($actor)" ;;
        *) change="moved $ticket under $target from the desk's refinement ($actor)" ;;
      esac
    else change="refine-accept refused from the desk ($actor): $why"; fi
    note "desk command $id (refine-accept): $verdict${why:+ ($why)}"
    [[ "$ticket" == COD-<-> ]] || ticket=""
    supabase_upsert activity event_id "$(jq -nc --arg id "desk:$id" --arg at "$stamp" --arg change "$change" --arg host "$host" \
      --arg ticket "$ticket" \
      '{event_id: $id, at: $at, ticket: (if $ticket == "" then null else $ticket end), actor: "human", change: $change, host: $host}')" merge
  done
  return 0
}

# Refinement drafts (COD-1238): Accept on a rewrite or split proposal drafts the change on the ticket
# (daily.sh draft_run), and Håkan's yes there applies it (draft_pass). The ticket as both check it,
# with its description and the newest comments, where the reply is
read -r -d '' DRAFT_READ <<'GQL' || true
query($id: String!) {
  issue(id: $id) {
    id identifier description
    team { id key }
    state { type }
    labels(first: 20) { nodes { name } }
    comments(last: 50, orderBy: createdAt) { nodes { body createdAt user { id app } } }
  }
}
GQL
# The draft comment, with its time: a reply counts only after it
read -r -d '' DRAFT_COMMENT <<'GQL' || true
mutation($id: String!, $body: String!) {
  commentCreate(input: { issueId: $id, body: $body }) { success comment { createdAt } }
}
GQL
read -r -d '' DRAFT_DESCRIPTION <<'GQL' || true
mutation($id: String!, $description: String!) {
  issueUpdate(id: $id, input: { description: $description }) { success }
}
GQL
read -r -d '' DRAFT_PART <<'GQL' || true
mutation($team: String!, $parent: String!, $title: String!, $description: String!) {
  issueCreate(input: { teamId: $team, parentId: $parent, title: $title, description: $description }) {
    success
    issue { identifier }
  }
}
GQL

# draft_why <DRAFT_READ answer>: ok, or why the ticket can't take its draft: gone, closed, or held by
# the queue (any agent: label)
draft_why() {
  jq -r '.data.issue as $i
    | if $i == null then "no such ticket"
      elif ($i.team.key // "") != "COD" then "not a Codeware ticket"
      elif ($i.state.type // "") | IN("completed", "canceled", "duplicate") then "already closed"
      else ([ $i.labels.nodes[].name | select(startswith("agent:")) ] | first) as $l
        | if $l != null then "the queue holds it: \($l)" else "ok" end
      end' <<<"$1" 2>/dev/null
}

# draft_settle <accept filter> <patch>: patches the accept row; true when exactly that row took it
draft_settle() {
  [[ "$(supabase_patch refinement_accepts "$1" "$2" | jq 'length' 2>/dev/null)" == 1 ]]
}

# draft_activity <finding> <ticket> <change>: one activity row for a draft step Håkan's reply caused
draft_activity() {
  supabase_upsert activity event_id "$(jq -nc --arg id "draft:$1:$(date +%s)" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    --arg change "$3" --arg host "$(telemetry_host)" --arg ticket "$2" \
    '{event_id: $id, at: $at, ticket: (if $ticket == "" then null else $ticket end), actor: "human", change: $change, host: $host}')" merge
}

# draft_pass: Håkan's replies to the posted drafts, read each tick from the accept rows in `drafted`
# (never by scanning Linear, so the ticket needs no agent label and the queue never counts it). The
# newest comment by a person after the draft decides (watch.jq `draft_reply`): a yes applies the
# draft stored on the row, never text read back from the comment; anything else is a correction,
# kept for the next draft, and the row goes back to drafting. A ticket closed or held by the queue
# meanwhile is refused. Before writing, the pass claims the row through its note, so two hosts or
# two ticks never apply it twice. A rewrite posts `**Agent: draft applied**` with the old description
# first, then replaces it; a comment Linear did not take frees the row for the next tick, and a
# replace it did not take after the comment refuses it. A split creates its parts under the ticket
# in order, then posts the comment; a part Linear did not take stops it, refused with the parts
# already created named in the note, and it is never retried.
draft_pass() {
  setopt local_options no_err_exit
  telemetry_on || return 0
  local host rows line finding owner accept actor action ticket since resp why reply text body ans old issue team n total title desc verdict note_text
  local -a made
  host="$(telemetry_host)"
  rows="$(supabase_select refinement_accepts "state=eq.drafted&note=is.null&order=at.asc&select=finding_id,at,actor,action,draft,drafted_at")"
  for line in ${(f)"$(jq -c '.[] | select((.draft | type) == "object" and (.drafted_at | type) == "string")' <<<"$rows" 2>/dev/null)"}; do
    finding="$(jq -r '.finding_id' <<<"$line")" owner="$(jq -r '.at | tostring' <<<"$line")"
    actor="$(jq -r '.actor // "unknown"' <<<"$line")" action="$(jq -r '.action // ""' <<<"$line")"
    ticket="$(jq -r '.draft.ticket // ""' <<<"$line")" since="$(jq -r '.drafted_at' <<<"$line")"
    # The row as read: an accept pressed again since, or another host's claim, matches nothing
    accept="finding_id=eq.$(jq -nr --arg f "$finding" '$f | @uri')&at=eq.$(jq -nr --arg a "$owner" '$a | @uri')&state=eq.drafted&note=is.null"
    if [[ "$ticket" != COD-<-> || "$action" != (rewrite|split) ]]; then
      draft_settle "$accept" '{"state": "refused", "note": "bad draft"}'
      continue
    fi
    resp="$(refine_read "$DRAFT_READ" "$ticket")" ||
      { note "refine draft $finding: $ticket was not read, tried again next tick"; continue; }
    why="$(draft_why "$resp")"
    if [[ "$why" != ok ]]; then
      why="${why:-no answer}"
      draft_settle "$accept" "$(jq -nc --arg n "$why" '{state: "refused", note: $n}')" &&
        { note "refine draft $finding: refused ($why)"; draft_activity "$finding" "$ticket" "refinement draft of $ticket refused: $why"; }
      continue
    fi
    reply="$(watch -c --arg s "$since" 'include "watch"; include "guard"; .data.issue | draft_reply($s)' <<<"$resp")" ||
      { note "warn: refine draft $finding: no reply read$(watch_err)"; continue; }
    case "$(jq -r '.reply' <<<"$reply")" in
      yes) ;;
      correction)
        text="$(jq -r '.text' <<<"$reply")"
        if draft_settle "$accept" "$(jq -nc --arg c "$text" '{state: "drafting", correction: $c, note: null}')"; then
          note "refine draft $finding: corrected, drafted again"
          draft_activity "$finding" "$ticket" "corrected the $action draft of $ticket, drafted again"
        fi
        continue ;;
      no)
        draft_settle "$accept" '{"state": "refused", "note": "declined on the ticket"}' &&
          { note "refine draft $finding: declined"; draft_activity "$finding" "$ticket" "declined the $action draft of $ticket"; }
        continue ;;
      *) continue ;;
    esac
    draft_settle "$accept" "$(jq -nc --arg h "$host" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '{note: "applying on \($h)", claimed_at: $at}')" ||
      { note "refine draft $finding: taken by another tick"; continue; }
    accept="${accept%&note=is.null}&note=eq.$(jq -nr --arg n "applying on $host" '$n | @uri')"
    issue="$(jq -r '.data.issue.id // empty' <<<"$resp")" team="$(jq -r '.data.issue.team.id // empty' <<<"$resp")"
    verdict=applied note_text=""
    if [[ "$action" == rewrite ]]; then
      old="$(jq -r '.data.issue.description // ""' <<<"$resp")"
      # The old text sits in a code fence one backtick longer than any run in it, so nothing inside it can close the fence or the collapsible
      body="$(jq -nr --arg who "$actor" --arg old "$old" '
        ([$old | scan("`+") | length] | max // 0) as $run
        | ([$run + 1, 3] | max | [range(.)] | map("`") | join("")) as $fence
        | "**Agent: draft applied** rewrite (\($who))\n\nThe description is now the draft above.\(if $old == "" then " The ticket had no description." else "\n\n>>> The old description\n\n\($fence)\n\($old)\n\($fence)\n\n>>>" end)"')"
      ans="$(linear "$CLOSE_COMMENT" "$(jq -nc --arg id "$issue" --arg b "$body" '{id: $id, body: $b}')")"
      if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        draft_settle "$accept" '{"note": null, "claimed_at": null}' ||
          { record warn "$ticket" "refine draft: the comment failed and $finding stays claimed"; }
        note "refine draft $finding: the comment on $ticket failed, tried again next tick"
        continue
      fi
      ans="$(linear "$DRAFT_DESCRIPTION" "$(jq -nc --arg id "$issue" --argjson d "$line" '{id: $id, description: $d.draft.description}')")"
      if ! jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        verdict=refused note_text="Linear did not take the rewrite"
        record warn "$ticket" "refine draft: $note_text after its comment"
        # The comment above already says the description changed: say that it did not
        body="**Agent: draft applied** rewrite ($actor)"$'\n\n'"$note_text: the description is unchanged, and the comment above is wrong. Accept again on the desk drafts it anew."
        ans="$(linear "$CLOSE_COMMENT" "$(jq -nc --arg id "$issue" --arg b "$body" '{id: $id, body: $b}')")"
        jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans" ||
          record warn "$ticket" "refine draft: the correction of its applied comment failed"
      fi
    else
      total="$(jq -r '.draft.parts | length' <<<"$line")" made=()
      for (( n = 0; n < total; n++ )); do
        title="$(jq -r --argjson n "$n" '.draft.parts[$n].title' <<<"$line")"
        desc="$(jq -r --argjson n "$n" --arg t "$ticket" '"\(.draft.parts[$n].description)\n\n_Split from \($t) on the desk'"'"'s refinement._"' <<<"$line")"
        ans="$(linear "$DRAFT_PART" "$(jq -nc --arg team "$team" --arg p "$issue" --arg t "$title" --arg d "$desc" \
          '{team: $team, parent: $p, title: $t, description: $d}')")"
        text="$(jq -r 'select(.data.issueCreate.success == true) | .data.issueCreate.issue.identifier // empty' <<<"$ans" 2>/dev/null)"
        [[ "$text" == COD-<-> ]] || break
        made+=("$text")
      done
      if (( ${#made} < total )); then
        verdict=refused
        # Only a split that created parts may not be accepted again: its note starts `Linear stopped after`
        if (( ${#made} == 0 )); then
          note_text="Linear refused the first part"
          body="**Agent: draft applied** split ($actor)"$'\n\n'"$note_text. Nothing was created."
        else
          note_text="Linear stopped after ${#made} of $total parts: created ${(j:, :)made}"
          body="**Agent: draft applied** split ($actor)"$'\n\n'"$note_text. The rest were not created."
        fi
        record warn "$ticket" "refine draft: $note_text"
      else
        note_text="created ${(j:, :)made}"
        body="**Agent: draft applied** split ($actor)"$'\n\n'"Created ${(j:, :)made} under this ticket, in order."
      fi
      ans="$(linear "$CLOSE_COMMENT" "$(jq -nc --arg id "$issue" --arg b "$body" '{id: $id, body: $b}')")"
      # The parts can't be created twice, so a lost comment is never retried: the card says so instead
      if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        record warn "$ticket" "refine draft: the split's comment failed ($note_text)"
        note_text="$note_text; the comment on $ticket failed"
      fi
    fi
    draft_settle "$accept" "$(jq -nc --arg s "$verdict" --arg n "$note_text" '{state: $s, note: (if $n == "" then null else $n end), claimed_at: null}')" ||
      note "warn: refine draft $finding: the accept row was not updated"
    note "refine draft $finding: $verdict${note_text:+ ($note_text)}"
    if [[ "$verdict" == applied && "$action" == rewrite ]]; then draft_activity "$finding" "$ticket" "rewrote $ticket's description from its approved draft"
    elif [[ "$verdict" == applied ]]; then draft_activity "$finding" "$ticket" "split $ticket from its approved draft: $note_text"
    else draft_activity "$finding" "$ticket" "refinement draft of $ticket refused: $note_text"; fi
  done
  return 0
}

# Chat filing: File on a ticket draft in the desk chat (chat-file). The team and the agent:ready
# label it may write
read -r -d '' CHAT_READ <<'GQL' || true
query {
  teams(filter: { key: { eq: "COD" } }) { nodes { id } }
  issueLabels(filter: { name: { eq: "agent:ready" } }) { nodes { id team { key } } }
}
GQL
read -r -d '' CHAT_CREATE <<'GQL' || true
mutation($team: String!, $title: String!, $description: String!) {
  issueCreate(input: { teamId: $team, title: $title, description: $description }) {
    success
    issue { id identifier }
  }
}
GQL

# chat_pass: closes the chat threads idle for 7 days, then files this host's pending chat-file
# commands (apply_commands leaves them here, where Linear is reachable). Each reads its ticket-draft
# row with the service key and checks it before the ack; the ack comes before anything is created, so
# a second tick never files twice. A draft that says ready gets the queue's `**Agent: filed ready from
# the desk chat**` comment, which watch.jq counts as Håkan's approval (`accepted_on_desk`) for the
# agent:ready label added after it; any other gets `**Agent: filed from the desk chat**` and no label.
# A create Linear did not take refuses the command;
# a comment or label it did not take leaves the command applied with the ticket named in its note, as
# a refused command may be pressed again. Nothing is retried.
chat_pass() {
  setopt local_options no_err_exit
  telemetry_on || return 0
  local host rows line id actor at thread event now resp draft verdict why stamp acked change ticket issue team label vars ans ready body text cutoff
  host="$(telemetry_host)"
  now="$(date +%s)"
  cutoff="$(jq -nr --argjson c "$(( now - 7 * 86400 ))" '$c | todate')"
  # A thread reopened on the desk counts its 7 days from the reopen, as chat_post does
  supabase_patch chat_threads "status=eq.open&updated_at=lt.$cutoff&or=(reopened_at.is.null,reopened_at.lt.$cutoff)" '{"status":"closed"}' >/dev/null
  rows="$(supabase_select desk_commands "host=eq.$(jq -nr --arg h "$host" '$h | @uri')&status=eq.pending&kind=eq.chat-file&order=id.asc&select=id,at,args,actor")"
  for line in ${(f)"$(jq -c '.[] | {id, actor: (.actor // "unknown"), thread: (.args.thread // ""), event: (.args.event // "" | tostring),
      at: (.at | tostring | sub("\\.[0-9]+"; "") | sub("\\+00(:00)?$"; "Z") | fromdateiso8601? // 0)}' <<<"$rows" 2>/dev/null)"}; do
    id="$(jq -r '.id' <<<"$line")"
    [[ "$id" == <-> ]] || continue
    actor="$(jq -r '.actor' <<<"$line")" at="$(jq -r '.at' <<<"$line")"
    thread="$(jq -r '.thread' <<<"$line")" event="$(jq -r '.event' <<<"$line")"
    verdict=refused why="" issue="" team="" label="" draft="" ready=false
    if [[ "$at" != <-> ]] || (( now - at > DESK_STALE_SECS )); then why=expired
    elif [[ ! "$thread" =~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' || "$event" != <-> ]]; then why="bad draft"
    else
      rows="$(supabase_select_checked chat_events "select=id,thread,body&id=eq.$event&thread=eq.$thread&kind=eq.ticket-draft")" ||
        { note "desk command $id (chat-file): the draft was not read, tried again next tick"; continue; }
      why="$(jq -r '.[0].body as $b
        | if $b == null then "no ticket draft in that thread"
          elif ($b | type) != "object" then "bad draft"
          elif (($b.title | type) != "string") or ($b.title | length) == 0 or ($b.title | length) > 200 then "bad draft title"
          elif (($b.description | type) != "string") or ($b.description | length) > 20000 then "bad draft description"
          elif ($b.ready | type) != "boolean" then "bad draft ready flag"
          else "ok" end' <<<"$rows" 2>/dev/null)"
      if [[ "$why" == ok ]]; then
        draft="$(jq -c '.[0].body | {title, description, ready}' <<<"$rows")"
        ready="$(jq -r '.ready' <<<"$draft")"
        resp="$(linear "$CHAT_READ")"
        if ! jq -e '(.data.teams.nodes != null) and ((.errors // []) | length == 0)' >/dev/null 2>&1 <<<"$resp"; then
          note "desk command $id (chat-file): Linear was not read, tried again next tick"; continue
        fi
        team="$(jq -r '.data.teams.nodes[0].id // empty' <<<"$resp")"
        label="$(jq -r '[.data.issueLabels.nodes[] | select((.team.key // "COD") == "COD")][0].id // empty' <<<"$resp")"
        if [[ -z "$team" ]]; then why="no team COD"
        elif [[ "$ready" == true && -z "$label" ]]; then why="no agent:ready label in team COD"
        else verdict=applied why=""; fi
      elif [[ -z "$why" ]]; then why="no answer"; fi
    fi
    stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    acked="$(supabase_patch desk_commands "id=eq.$id&status=eq.pending" "$(jq -nc --arg s "$verdict" --arg n "$why" --arg at "$stamp" \
      '{status: $s, applied_at: $at, note: (if $n == "" then null else $n end)}')")"
    if [[ "$(jq 'length' <<<"$acked" 2>/dev/null)" != 1 ]]; then
      note "desk command $id (chat-file): not acked here, left to the tick that did or the next one"
      continue
    fi
    ticket=""
    if [[ "$verdict" == applied ]]; then
      vars="$(jq -nc --argjson d "$draft" --arg team "$team" \
        '{team: $team, title: $d.title, description: (if $d.description == "" then "_Filed from the desk chat._" else "\($d.description)\n\n_Filed from the desk chat._" end)}')"
      ans="$(linear "$CHAT_CREATE" "$vars")"
      ticket="$(jq -r 'select(.data.issueCreate.success == true) | .data.issueCreate.issue.identifier // empty' <<<"$ans" 2>/dev/null)"
      issue="$(jq -r '.data.issueCreate.issue.id // empty' <<<"$ans" 2>/dev/null)"
      if [[ "$ticket" != COD-<-> || -z "$issue" ]]; then
        verdict=refused why="Linear did not create the ticket: $(jq -r '.errors[0].message // "no answer"' <<<"$ans" 2>/dev/null)"
        ticket=""
        supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg n "$why" '{status: "refused", note: $n}')" >/dev/null
        record warn "" "chat: $why"
      else
        why="filed $ticket"
        [[ "$ready" == true ]] && why="$why ready"
        text="Filed as $ticket."
        if [[ "$ready" == true ]]; then body="**Agent: filed ready from the desk chat**"$'\n'"Filed ready for the agent by $actor."
        else body="**Agent: filed from the desk chat**"$'\n'"Filed not ready by $actor."; fi
        ans="$(linear "$CLOSE_COMMENT" "$(jq -nc --arg id "$issue" --arg b "$body" '{id: $id, body: $b}')")"
        if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then
          why="filed $ticket, but its comment failed"
          [[ "$ready" == true ]] && why="$why and agent:ready was not added"
          record warn "$ticket" "chat: $why"
        elif [[ "$ready" == true ]]; then
          vars="$(jq -nc --arg id "$issue" --arg l "$label" '{id: $id, label: $l}')"
          ans="$(linear "$LABEL_PART" "$vars")"
          if ! jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans"; then
            why="filed $ticket, but agent:ready was not added"
            record warn "$ticket" "chat: $why"
          fi
        fi
        [[ "$why" == "filed $ticket ready" ]] && text="Filed as $ticket, ready for the agent."
        [[ "$why" == *but* ]] && text="Filed as $ticket, but ${why#*, but }."
        supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg n "$why" '{note: $n}')" >/dev/null
        supabase_insert chat_events "$(jq -nc --arg t "$thread" --arg x "$text" '[{thread: $t, kind: "agent-text", body: {text: $x}}]')"
      fi
    fi
    if [[ "$verdict" == applied ]]; then change="filed $ticket from the desk chat ($actor)"; [[ "$ready" == true ]] && change="$change, agent:ready"
    else change="chat-file refused from the desk ($actor): $why"; fi
    note "desk command $id (chat-file): $verdict${why:+ ($why)}"
    supabase_upsert activity event_id "$(jq -nc --arg id "desk:$id" --arg at "$stamp" --arg change "$change" --arg host "$host" \
      --arg ticket "$ticket" \
      '{event_id: $id, at: $at, ticket: (if $ticket == "" then null else $ticket end), actor: "human", change: $change, host: $host}')" merge
  done
  return 0
}

# The renovate-labelled tickets with their attachments: a PR one carries is tended, never offered
# again, so closed tickets count too
read -r -d '' RENOVATE_TICKETS <<'GQL' || true
query {
  issues(first: 100, orderBy: updatedAt, includeArchived: true, filter: {
    team: { key: { eq: "COD" } }
    labels: { some: { name: { eq: "renovate" } } }
  }) {
    nodes { identifier attachments { nodes { url } } }
  }
}
GQL

# gh_err <file>: gh_read's stderr as the first line of each attempt, each cut to 120 characters:
# "<line>", plus "; as user: <line>" after its fallback; "(no stderr)" for an attempt that said nothing
gh_err() {
  setopt local_options no_err_exit extended_glob
  local line app="" user="" fell=false
  while IFS= read -r line; do
    line="${${line##[[:space:]]#}%%[[:space:]]#}"
    [[ -z "$line" ]] && continue
    if [[ "$line" == "$GH_READ_FALLBACK" ]]; then fell=true
    elif $fell; then [[ -n "$user" ]] || user="${line[1,120]}"
    else [[ -n "$app" ]] || app="${line[1,120]}"
    fi
  done < "$1"
  print -rn -- "${app:-(no stderr)}"
  $fell && print -rn -- "; as user: ${user:-(no stderr)}"
  return 0
}

# watch_renovate: Renovate's open PRs against the renovate tickets, through watch.jq
# `renovate_step`, into renovate.json in the queue home; one info notice when a PR turns broken. It
# never touches watch.json, whose entries are tickets. A failure leaves the file as it was and says
# why: gh's own error (gh_err), or the start of an answer that is no list, on one line.
watch_renovate() {
  setopt local_options no_err_exit
  local file="$HOME_DIR/renovate.json" errf="$SCRATCH/renovate.$$.err" prs resp prev out level msg
  # gh asks for 100 commits × 100 authors per PR, and GitHub refuses a query over 500k nodes
  local renovate_limit=30
  gh_identity_or_note
  prs="$(gh_read gh pr list --repo codeware-sthlm/cdwr --author app/renovate --state open --limit "$renovate_limit" \
    --json number,title,url,headRefOid,mergeable,statusCheckRollup,commits 2> "$errf")" ||
    { print -r -- "GitHub: $(gh_err "$errf")"; return 1; }
  # jq reads an empty answer as no input and passes it
  [[ -n "$prs" ]] && jq -e 'type == "array"' >/dev/null 2>&1 <<<"$prs" ||
    { prs="${prs//[[:cntrl:]]/ }"; print -r -- "not a list: ${${prs[1,80]}:-(empty)}"; return 1; }
  [[ "$(jq 'length' <<<"$prs")" -lt "$renovate_limit" ]] ||
    { note "warn: renovate: $renovate_limit open Renovate PRs, the page limit; older ones are not read"; record warn "" "renovate: PR page limit reached"; }
  resp="$(linear "$RENOVATE_TICKETS")" || { print -r -- "Linear did not answer"; return 1; }
  jq -e '.data.issues.nodes' >/dev/null <<<"$resp" 2>/dev/null ||
    { print -r -- "Linear error $(jq -c '.errors[0].message' <<<"$resp" 2>/dev/null)"; return 1; }
  [[ "$(jq '.data.issues.nodes | length' <<<"$resp")" -lt 100 ]] ||
    { note "warn: renovate: 100 renovate tickets, the page limit; older ones are not read"; record warn "" "renovate: page limit reached"; }
  # null without a file: the first run sends no notices for PRs already broken
  prev="$(jq -c 'if type == "object" then . else {} end' "$file" 2>/dev/null)"
  [[ -n "$prev" ]] || prev=null
  # The PR list on stdin: with its commits it can outgrow an argument
  out="$(watch -c --argjson tickets "$(jq -c '.data.issues.nodes' <<<"$resp")" \
    --argjson prev "$prev" --arg at "$(date -u +%FT%TZ)" \
    'include "watch"; include "guard"; {prs: ., tickets: $tickets, prev: $prev, at: $at} | renovate_step' <<<"$prs")" ||
    { print -r -- "watch.jq failed$(watch_err)"; return 1; }
  # The state first: a failed write sends nothing, so the next run doesn't repeat the notices
  { jq -c '.state' <<<"$out" > "$file.tmp" && mv "$file.tmp" "$file"; } ||
    { print -r -- "could not write renovate.json"; return 1; }
  while IFS=$'\t' read -r level msg; do
    [[ -z "$level" ]] && continue
    note "renovate: $level $msg"
    notice "$level" watch "$msg"
  done <<<"$(jq -r '.notices[] | "\(.level)\t\(.message)"' <<<"$out")"
  return 0
}

# One fetch per run: the job line and planning both read origin/main. A failure never stops the run.
# The platform move may have fetched already.
if ! $check && ! $fetched; then
  git -C "$REPO" fetch -q origin 2>/dev/null || note "warn: fetch failed"
fi

# Watching sends notices, so --check leaves it out; a failure never stops planning.
if ! $check; then
  watched=true
  err="$(watch_prs)" || { watched=false; note "warn: watch failed (${err:-unknown})"; record warn "" "watch failed: ${err:-unknown}"; }
  # After the watch, which refreshes the cached PR number; reads the PR itself, so a failed watch is fine
  implement_drift
  # After the watch, which stores each list at its merge
  apply_lists
  err="$(watch_renovate)" || { note "warn: renovate watch failed (${err:-unknown})"; record warn "" "renovate watch failed: ${err:-unknown}"; }
  # Same rule: a failure is a warn, never a stop
  err="$(close_parents)" || { note "warn: parent close failed (${err:-unknown})"; record warn "" "parent close failed: ${err:-unknown}"; }
  err="$(clear_labels "$watched")" || { note "warn: label clear failed (${err:-unknown})"; record warn "" "label clear failed: ${err:-unknown}"; }
  err="$(label_parts)" || { note "warn: part label failed (${err:-unknown})"; record warn "" "part label failed: ${err:-unknown}"; }
  idea_pass
  refine_pass
  draft_pass
  chat_pass
  err="$(promote_plans)" || { note "warn: plan promotion failed (${err:-unknown})"; record warn "" "plan promotion failed: ${err:-unknown}"; }
fi

# What an attended /work-queue session would do now, from watch.jq's `attended` (the computed
# form of the skill's "What to take next"). It reads watch.json, so it runs after the watch;
# --check uses the last run's watch.json. On a Mac without the scheduler that file is never
# refreshed, so the state comes from the NUC's queue_state row instead (watch_state in lib.sh).
# A failure leaves the line empty, never stops the run.
attended_line=""
queue_view=""
attended_watch=""
# session_state of the live /work-queue sessions, for the plan-only launch; `unread` until attended
# reads it, so a Linear error there holds planning for the tick rather than racing a session
attended_session='{"state":"unread"}'
# session_hold: why the plan-only launch waits, or nothing. Only an unread state holds the whole tick;
# a live session holds just its own ticket (plan_pick).
session_hold() {
  jq -r 'if .state == "unread" then "skip: the session state is unread, planning waits for the next tick"
         else empty end' <<<"$attended_session" 2>/dev/null
}

# The planning claim: run.sh claims the picked ticket before the plan-only run starts, so a session
# that starts meanwhile skips it (held_elsewhere), and the run swaps the line for its plan. Its id
# names this host, so a later tick here knows a line a killed run left behind.
read -r -d '' CLAIM_READ <<'GQL' || true
query($id: String!) { issue(id: $id) { id identifier description labels { nodes { name } } } }
GQL
read -r -d '' CLAIM_WRITE <<'GQL' || true
mutation($id: String!, $d: String!) { issueUpdate(id: $id, input: { description: $d }) { success } }
GQL
plan_host="$(host_id | tr -c 'a-zA-Z0-9-\n' '-' | tr 'A-Z' 'a-z')" || plan_host=""
[[ -n "$plan_host" ]] || plan_host=unknown
# plan_claim_read <ticket>: the issue node, or non-zero when Linear did not answer
plan_claim_read() {
  local resp
  resp="$(linear "$CLAIM_READ" "$(jq -nc --arg id "$1" '{id: $id}')")" || return 1
  jq -ce '.data.issue | objects' <<<"$resp" 2>/dev/null
}
# plan_label <node>: true while the ticket's only agent label is agent:ready; otherwise prints who
# moved it (a session's agent:working, or the label itself) and is false
plan_label() {
  local labels
  labels="$(jq -r '[.labels.nodes[].name | select(startswith("agent:"))] | join(" ")' <<<"$1" 2>/dev/null)"
  [[ "$labels" == agent:ready ]] && return 0
  case " $labels " in *" agent:working "*) print -r -- "a session" ;; *) print -r -- "${labels:-no agent label}" ;; esac
  return 1
}
# plan_claim <ticket> <claim id>: appends the claim line when the ticket has none, then reads it back.
# 0 when the first claim line is this one; 1 when another holder's is (printed); 2 on a Linear error.
# The write replaces the whole description, so a session's claim landing between the read and the
# write is lost: its agent:working stays, and the read-back backs off on it, as on any label but
# agent:ready. The session reads the claim back too and leaves, and its ticket is taken over once
# the claim line is 30 minutes missing.
plan_claim() {
  local node d resp holder
  node="$(plan_claim_read "$1")" || return 2
  plan_label "$node" || return 1
  holder="$(watch -r 'include "watch"; include "guard"; claim | .id // empty' <<<"$node" 2>/dev/null)"
  [[ -n "$holder" ]] && { print -r -- "$holder"; return 1; }
  d="$(jq -c --arg line "**Claim:** $2 · \`plan-only on $plan_host\` · $(date -u +%Y-%m-%dT%H:%MZ)" \
    '{id, d: ((.description // "" | sub("\\s+$"; "")) + "\n\n" + $line)}' <<<"$node")" || return 2
  resp="$(linear "$CLAIM_WRITE" "$d")" || return 2
  jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$resp" || return 2
  node="$(plan_claim_read "$1")" || return 2
  holder="$(watch -r 'include "watch"; include "guard"; claim | .id // empty' <<<"$node" 2>/dev/null)"
  plan_label "$node" || return 1
  [[ "$holder" == "$2" ]] && return 0
  print -r -- "${holder:-nobody}"; return 1
}
# plan_release <ticket> <claim id or prefix>: removes the claim lines whose id starts with it, read
# right before the write; nothing to remove is success
plan_release() {
  local node d resp
  node="$(plan_claim_read "$1")" || return 1
  # Only its own lines go, each with the blank line plan_claim put before it; the rest stays as written
  d="$(jq -c --arg p "**Claim:** $2" '
    ((.description // "") | split("\n")) as $l
    | [ range($l | length) | select($l[.] | startswith($p)) ] as $mine
    | if ($mine | length) == 0 then empty
      else ($mine + [ $mine[] | . - 1 | select(. >= 0 and $l[.] == "") ]) as $drop
      | {id, d: ([ range($l | length) | select(IN($drop[]) | not) | $l[.] ] | join("\n"))} end' <<<"$node")" || return 1
  [[ -z "$d" ]] && return 0
  resp="$(linear "$CLAIM_WRITE" "$d")" || return 1
  jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$resp"
}
# audit_notices <view>: one action notice per gap of the view's audit that has stood for 15 minutes
# without being told, so a state that settles by itself (a merge before its label moves, a label
# before its comment) stays quiet. audit-seen.json maps a gap id to { first, told }; an id that left
# the audit leaves the file, so a gap that closes and returns starts over. Up to 3 due gaps get a
# notice each, more get one summary. A view without an audit (the jq call failed) leaves the file alone.
# A gap dismissed from the desk is never due, and its entry turns untold, so a restore tells it.
audit_notices() {
  setopt local_options no_err_exit
  local file="$HOME_DIR/audit-seen.json" seen out n
  jq -e '.audit | type == "array"' >/dev/null 2>&1 <<<"$1" || return 0
  seen="$(jq -ce 'objects' "$file" 2>/dev/null || print '{}')"
  [[ -n "$seen" ]] || seen='{}'
  out="$(jq -c --argjson seen "$seen" --arg now "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --argjson at "$(date +%s)" '
    def ts: sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601;
    ([ .audit[] | select(.candidate != true) | .id as $i | ($seen[$i] // null) as $p
       | { key: $i, value: (if .dismissed != null then { first: ($p.first? // $p // $now), told: false }
                            elif $p == null then { first: $now, told: false }
                            elif ($p | type) == "string" then { first: $p, told: true }
                            else $p end) } ] | from_entries) as $st
    | [ .audit[] | select(.candidate != true) | select(.dismissed == null) | select($st[.id].told | not) | select(($st[.id].first | ts) <= $at - 900) ] as $due
    | { state: ($st | with_entries(if (.key as $k | $due | any(.id == $k)) then .value.told = true else . end)),
        due: $due }' <<<"$1")" || return 0
  # Recorded before the notices go out, so a crash in between tells nobody twice
  jq -c '.state' <<<"$out" > "$file.tmp" && mv "$file.tmp" "$file" || return 0
  n="$(jq '.due | length' <<<"$out")"
  if (( n > 3 )); then
    notice action scheduler "Agent queue: $n new gaps, e.g. $(jq -r '.due[0].what' <<<"$out"). See cdwr agent status or the desk."
  elif (( n > 0 )); then
    local line
    jq -r '.due[] | "Gap: \(.what). \(.fix)"' <<<"$out" | while IFS= read -r line; do notice action scheduler "$line"; done
  fi
}

# gap_dismissed <audit file>: marks each gap dismissed from the desk (gap_dismissals) with
# `dismissed: { at, actor, note }`, and deletes the dismissals whose gap left this fresh audit, so a
# gap that closes and returns starts over. A failed read changes nothing and deletes nothing. Only
# the container deletes, and never with a second argument `true` (under --check, or when the wider
# ticket read failed or was cut short): a gap may stand in one host's audit and not another's, or
# sit on a ticket this audit didn't read. A dismissal younger than an hour is kept, so a gap missing
# from one run, or dismissed again since the read, keeps it.
gap_dismissed() {
  setopt local_options no_err_exit
  local file=$1 checking=${2:-false} rows gone
  rows="$(supabase_select_checked gap_dismissals 'select=gap_id,at,actor,note')" || return 0
  jq -e 'type == "array"' >/dev/null 2>&1 <<<"$rows" || return 0
  jq -c --argjson d "$rows" '($d | map({ key: .gap_id, value: { at, actor, note } }) | from_entries) as $m
    | map(if $m[.id] then .dismissed = $m[.id] else . end)' "$file" > "$file.d" &&
    mv "$file.d" "$file" || { rm -f "$file.d"; return 0; }
  gone="$(jq -r --argjson d "$rows" '[ .[].id ] as $ids
    | [ $d[].gap_id | select(. as $g | any($ids[]; . == $g) | not) | "%22\(@uri)%22" ] | join(",")' "$file")" || return 0
  [[ -n "$gone" && "$checking" != true && "${AGENT_QUEUE_HOST:-}" == container ]] &&
    supabase_delete gap_dismissals "gap_id=in.($gone)&at=lt.$(jq -nr '(now - 3600) | floor | todate')"
  return 0
}

# tree_wide: the TREE_QUERY result as { nodes, truncated }, read again only when tree-nodes.json is
# older than AGENT_QUEUE_TREE_TTL_MIN minutes (15; 0 reads every run). A failed read falls back on
# the file however old it is; no file either fails. A fresh read past the tree_nodes cap notes a warn.
tree_wide() {
  setopt local_options no_err_exit
  local f="$HOME_DIR/tree-nodes.json" ttl="${AGENT_QUEUE_TREE_TTL_MIN:-15}" out
  [[ "$ttl" == <-> ]] || ttl=15
  if (( ttl > 0 )) && [[ -s "$f" && -n "$(find "$f" -mmin "-$ttl" 2>/dev/null)" ]] &&
     jq -e '.nodes | type == "array"' "$f" >/dev/null 2>&1; then
    cat "$f"; return 0
  fi
  if out="$(tree_nodes)" && jq -e '.nodes | type == "array"' >/dev/null 2>&1 <<<"$out"; then
    [[ "${check:-false}" == true ]] || { print -r -- "$out" > "$f.tmp" && mv "$f.tmp" "$f"; }
    # Only on a fresh read: a cached file would repeat it every run
    jq -e '.truncated == true' >/dev/null 2>&1 <<<"$out" &&
      note "warn: tree: more than $(jq '.nodes | length' <<<"$out") tickets, the rest left out"
    print -r -- "$out"; return 0
  fi
  if [[ -s "$f" ]] && jq -e '.nodes | type == "array"' "$f" >/dev/null 2>&1; then cat "$f"; return 0; fi
  return 1
}

attended() {
  setopt local_options no_err_exit
  local resp state verdict waits renovate launch_state=null
  # Before the Linear read, so --check reports the source even when Linear fails
  watch_state "$HOME_DIR/watch.json"
  state="$WATCH_STATE"
  renovate="$RENOVATE_STATE"
  attended_watch="$state"
  if $check; then
    # Where the watch state came from, and the state itself, for `status`
    print -r -- "watch-source: $WATCH_SOURCE"
    print -r -- "watch-state: $state"
  fi
  # Checked raw: attended_nodes merges the aliases and drops their pageInfo
  resp="$(attended_read)"
  page_check attended "the attended query" <<<"$resp"
  resp="$(attended_nodes <<<"$resp")"
  if ! jq -e '.data.issues.nodes' >/dev/null <<<"$resp" 2>/dev/null; then
    note "warn: attended: Linear error $(jq -c '.errors[0].message' <<<"$resp" 2>/dev/null)"; return 0
  fi
  # The fallback was already noted by watch_prs, so this one stays quiet
  waits="$(gh_identity || true; parked_waits <<<"$resp")"
  # Session heartbeat files, with the process checks jq can't do. Never stops the run.
  local SESSIONS="$HOME_DIR/sessions" f w pid wpid sessions_json="[]" session sstate=none
  if [[ -d "$SESSIONS" ]]; then
    local -a items=()
    # While implement.sh holds implement.lock, the implement session started since it took the lock
    # is alive (lockHeld), as for the hold-back: the pid in its file need not answer this user's ps,
    # and a long tool call leaves its heartbeat old (COD-1004)
    local lock_since=0 live_lock=false
    implement_live && live_lock=true
    if $live_lock && zmodload -F zsh/stat b:zstat 2>/dev/null; then
      lock_since="$(zstat +mtime "$HOME_DIR/implement.lock/pid" 2>/dev/null || print 0)"
      [[ "$lock_since" == <-> ]] || lock_since=0
    fi
    for f in "$SESSIONS"/*.json(N); do
      pid="$(jq -r '.pid // empty' "$f" 2>/dev/null)"
      wpid="$(cat "${f%.json}.watcher" 2>/dev/null)"
      local pa=false wa=false remote=false fhost
      # A mirrored file from another host: its pids mean nothing here, so liveness is its age
      fhost="$(jq -r '.host // empty' "$f" 2>/dev/null)"
      [[ -n "$fhost" && "$fhost" != "$(host_id)" ]] && remote=true
      # ps, not kill -0: a session runs as another user in the container, whose processes this
      # one may see but not signal
      if ! $remote; then
        [[ -n "$pid" ]] && ps -p "$pid" >/dev/null 2>&1 && pa=true
        [[ "$wpid" == <-> ]] && ps -p "$wpid" >/dev/null 2>&1 && wa=true
      fi
      # Ended or dead for over 24 h: delete (skipped alone under --check, which writes nothing)
      if [[ "$pa" == false || "$(jq -r '.state' "$f" 2>/dev/null)" == ended ]] &&
         (( $(date +%s) - $(jq -r '.lastSeen // empty | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601' "$f" 2>/dev/null || echo 0) > 86400 )); then
        [[ "${check:-false}" == true ]] ||
          rm -f "$f" "${f%.json}.watcher" "${f%.json}.seen" "$f.mirrored" "$f.beat" "$f.beatpending" "$f.relayed"
        continue
      fi
      # A killed implement session fires no SessionEnd, so mark its file ended here: every reader,
      # wait.sh included, then sees a plain ended, and relay_sessions forwards it. It is dead only
      # when no run holds the lock, or the lock's time and its start are both known and it started
      # first. Implement sessions are never resumed, and a dead one has no hook left to race. An
      # attended pid is recorded once and goes stale on a resume, so only its own SessionEnd counts.
      # --check writes nothing
      if [[ "${check:-false}" != true ]] && ! $remote &&
         jq -e --argjson ls "${lock_since:-0}" --argjson live "$live_lock" '
           .kind == "implement" and .state != "ended"
           and (($live | not)
                or ($ls > 0 and ((.startedAt // "" | try (sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601) catch null)
                                 | type == "number" and . < $ls)))' "$f" >/dev/null 2>&1 &&
         # A run that took the lock since the snapshot above owns files this scan can't judge
         { $live_lock || ! implement_live; }; then
        jq -c '.state = "ended" | .detail = "process gone"' "$f" > "$f.tmp.$$" 2>/dev/null && mv "$f.tmp.$$" "$f" || rm -f "$f.tmp.$$"
      fi
      if $remote; then
        items+=("$(jq -c '. + {pidAlive: null, watcherAlive: null}' "$f" 2>/dev/null)")
      else
        items+=("$(jq -c --argjson pa "$pa" --argjson wa "$wa" --argjson ls "${lock_since:-0}" '. + {pidAlive: $pa, watcherAlive: $wa}
          + (if $ls > 0 and .kind == "implement" and .state != "ended"
                and ((.startedAt // "" | try (sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601) catch 0) >= $ls)
             then {lockHeld: true} else {} end)' "$f" 2>/dev/null)")
      fi
    done
    # A watcher file whose pid is dead, with or without a session file; not under --check
    for w in "$SESSIONS"/*.watcher(N); do
      [[ "${check:-false}" == true ]] && break
      wpid="$(cat "$w" 2>/dev/null)"
      [[ "$wpid" == <-> ]] && ps -p "$wpid" >/dev/null 2>&1 || rm -f "$w"
    done
    # What wait.sh last reported to a session that no longer exists
    for w in "$SESSIONS"/*.seen(N); do
      [[ "${check:-false}" == true ]] && break
      [[ -f "${w%.seen}.json" ]] || rm -f "$w"
    done
    (( ${#items[@]} )) && sessions_json="$(printf '%s\n' "${items[@]}" | jq -cs '.' 2>/dev/null || echo '[]')"
  fi
  session="$(watch -c --argjson now "$(date +%s)" 'include "watch"; include "guard"; session_state($now)' <<<"$sessions_json" 2>/dev/null)" ||
    session='{"state":"none","detail":null,"id":null,"ticket":null,"lastSeen":null}'
  verdict="$(watch -c --argjson now "$(date +%s)" --argjson limit "$(queue_limit "$HOME_DIR")" --argjson watch "$state" --argjson waits "$waits" \
    --argjson renovate "$renovate" --argjson session "$session" \
    'include "watch"; include "guard"; .data.issues.nodes | attended($now; $limit; $watch; $waits; $renovate; $session)' <<<"$resp")" ||
    { note "warn: attended: watch.jq failed$(watch_err)"; return 0; }
  # A launched implement session never claims a new ticket, so it holds no planning back
  attended_session="$(watch -c --argjson now "$(date +%s)" \
    'include "watch"; include "guard"; [ .[] | select(.kind != "implement") ] | session_state($now)' <<<"$sessions_json" 2>/dev/null)" ||
    attended_session='{"state":"unread"}'
  attended_line="$(watch -r 'include "watch"; include "guard"; attended_line' <<<"$verdict")"
  [[ "$(jq -r '.verdict' <<<"$verdict" 2>/dev/null)" == idle ]] && attended_work=false || attended_work=true
  attended_line="$(watch -r 'include "watch"; include "guard"; session_prefix' <<<"$session") · $attended_line"
  # The whole queue for queue_state and `cdwr agent status`; the pick above stays the
  # line and the notice
  queue_view="$(watch -c --argjson now "$(date +%s)" --argjson limit "$(queue_limit "$HOME_DIR")" --argjson watch "$state" --argjson session "$session" --argjson waits "$waits" \
    --argjson renovate "$renovate" \
    'include "watch"; include "guard"; .data.issues.nodes | queue_view($now; $limit; $watch; $session; $waits; $renovate)' <<<"$resp")" ||
    { note "warn: queue view: watch.jq failed$(watch_err)"; queue_view=""; }
  # The audit and the tree join the view; a failure keeps the view as it was. The audit's launch
  # guard reads launch.json before this run changes it. The output goes through files: it is too
  # large for an argument.
  [[ -f "$HOME_DIR/launch.json" ]] && launch_state="$(jq -ce 'objects' "$HOME_DIR/launch.json" 2>/dev/null || print null)"
  if [[ -n "$queue_view" ]]; then
    local ax="$SCRATCH/audit-view.tmp.$$" wide order guard keep_dismissals=$check
    # The wider ticket read, kept for a while; without it the audit and the tree keep to the agent
    # tickets. The nodes go through a file: they outgrow an argument. Without all of it, no gap
    # dismissal ends.
    echo '[]' > "$ax.wide"
    if wide="$(tree_wide)"; then
      jq -c '.nodes' <<<"$wide" > "$ax.wide"
      jq -e '.truncated == true' >/dev/null 2>&1 <<<"$wide" && keep_dismissals=true
    else
      keep_dismissals=true
      note "warn: tree: Linear read failed, the tree keeps to the agent tickets"
    fi
    # What can start, then what the limit holds, then what waits on a blocker: the pick-up order
    order="$(jq -c '[ (.next[] | select(.waitsFor.kind != "blocker") | .ticket), (.held.tickets[]), (.next[] | select(.waitsFor.kind == "blocker") | .ticket) ]
                    | reduce .[] as $t ([]; if index([$t]) then . else . + [$t] end)' <<<"$queue_view")"
    if watch -c --argjson now "$(date +%s)" --argjson watch "$state" --argjson launch "$launch_state" \
         --argjson runnable "$(jq -c '.runnable // []' <<<"$verdict")" --slurpfile wide "$ax.wide" --argjson session "$session" \
         'include "watch"; include "guard"; .data.issues.nodes | audit($now; $watch; $launch; $runnable; $wide[0]; $session)' <<<"$resp" > "$ax.audit" &&
       { gap_dismissed "$ax.audit" $keep_dismissals; true; } &&
       watch -c --argjson now "$(date +%s)" --argjson watch "$state" --slurpfile gaps "$ax.audit" \
         --argjson order "$order" --slurpfile wide "$ax.wide" \
         'include "watch"; include "guard"; .data.issues.nodes | tree($now; $watch; $gaps[0]; $order; $wide[0])' <<<"$resp" > "$ax.tree" &&
       jq -c --slurpfile a "$ax.audit" --slurpfile t "$ax.tree" '. + { audit: $a[0], tree: $t[0] }' <<<"$queue_view" > "$ax.view"; then
      queue_view="$(<"$ax.view")"
    else
      # Keep the last good gaps and tree rather than persist a view without them
      local carried=""
      if [[ -f "$HOME_DIR/queue-view.json" ]] &&
         jq -ce --slurpfile p "$HOME_DIR/queue-view.json" \
           '. + ($p[0] | { audit, tree } | with_entries(select(.value != null)))' <<<"$queue_view" > "$ax.view" 2>/dev/null; then
        queue_view="$(<"$ax.view")"
        carried=" (kept the previous audit and tree)"
      fi
      note "warn: audit: watch.jq failed$carried$(watch_err)"
    fi
    # The requests are their own step: a failure there keeps the fresh audit and tree
    if watch -c --argjson now "$(date +%s)" --slurpfile wide "$ax.wide" \
         'include "watch"; include "guard"; .data.issues.nodes as $a | requests($now; ($a + [ $wide[0][] | select(.identifier as $i | $a | any(.identifier == $i) | not) ]))' <<<"$resp" > "$ax.requests" &&
       jq -c --slurpfile r "$ax.requests" '. + { requests: $r[0] }' <<<"$queue_view" > "$ax.view"; then
      queue_view="$(<"$ax.view")"
    else
      # Carry only the previous view's requests, or none
      if [[ -f "$HOME_DIR/queue-view.json" ]] &&
         jq -ce --slurpfile p "$HOME_DIR/queue-view.json" '. + { requests: ($p[0].requests // []) }' <<<"$queue_view" > "$ax.view" 2>/dev/null; then
        queue_view="$(<"$ax.view")"
      else
        queue_view="$(jq -c '. + { requests: [] }' <<<"$queue_view")"
      fi
      note "warn: requests: watch.jq failed$(watch_err)"
    fi
    # The guard is its own step too: a failure leaves the view without it, never breaks it
    if guard="$(guard_view)" && [[ -n "$guard" ]] &&
       jq -c --argjson g "$guard" '. + { guard: $g }' <<<"$queue_view" > "$ax.view" 2>/dev/null; then
      queue_view="$(<"$ax.view")"
    else
      note "warn: guard: the view's guard was not built$(watch_err)"
    fi
    rm -f "$ax.audit" "$ax.tree" "$ax.requests" "$ax.view" "$ax.wide"
  fi
  # Should an implement-only session start? watch.jq `launch` decides from the pick and the
  # guards; implement.sh holds implement.lock while its session runs and writes the spend ledger.
  # The lock holds its owner's pid; it is cleared only when that process is gone (a kill skips the
  # EXIT trap). A lock without a pid older than a minute lost its owner between mkdir and write.
  local lockdir="$HOME_DIR/implement.lock" locked=false spent cap last decision owner
  if [[ -d "$lockdir" ]] && ! implement_live; then
    owner="$(cat "$lockdir/pid" 2>/dev/null)"
    # --check reads a dead lock as free and leaves it to the next run
    $check || { rm -rf "$lockdir" && note "warn: cleared implement.lock; its session ${owner:-?} is gone"; }
  fi
  [[ -d "$lockdir" ]] && implement_live && locked=true
  spent="$(spent_today)"
  [[ "$spent" == null ]] && note "warn: implement-spend.jsonl unreadable; no launch today"
  cap="$(implement_cap)"
  last="$launch_state"
  local guards limited_until
  # When the plan's session limit lifts (`07:10 UTC`), or empty with no hold in force
  limited_until="$(limit_held || true)"
  guards="$(jq -nc --argjson session "$session" --argjson locked "$locked" --argjson spent "$spent" \
    --argjson cap "$cap" --argjson last "$last" --arg limited "$limited_until" \
    '{session: $session, locked: $locked, spent: $spent, cap: $cap, last: $last,
      limitedUntil: (if $limited == "" then null else $limited end)}')"
  decision="$(watch -c --argjson g "$guards" 'include "watch"; include "guard"; launch($g)' <<<"$verdict" 2>/dev/null)" ||
    { local why="watch.jq failed$(watch_err)"; note "warn: launch: $why"
      decision="$(jq -c --arg r "$why" '{action: "skip", reason: $r, key: null, pick: (if .verdict == "run" and .reason != "ready" then {ticket, reason, detail} else null end)}' <<<"$verdict")"; }
  # Implement sessions run in the container only (COD-657): elsewhere a launch is a notice, so the
  # Mac sends it and never counts a miss for work it may not run
  if [[ "${AGENT_QUEUE_HOST:-}" != container && "$(jq -r '.action' <<<"$decision")" == launch ]]; then
    decision="$(jq -c '.action = "notify" | .reason = "implement runs only in the container"' <<<"$decision")"
  fi
  if $check; then
    print -r -- "attended: $attended_line"
    print -r -- "launch: $(jq -r '.action + (if .reason then " (" + .reason + ")" else "" end)' <<<"$decision")"
    [[ -n "$queue_view" ]] && print -r -- "queue-view: $queue_view"
    return 0
  fi
  [[ -n "$queue_view" ]] && audit_notices "$queue_view"
  local action; action="$(jq -r '.action' <<<"$decision")"
  # Misses count only while work waits: once the pick is idle, a later launch starts fresh. Not on
  # `running`: a launched session holds a fresh claim, and its death must still count as a miss.
  [[ "$(jq -r '.verdict' <<<"$verdict")" == idle ]] && rm -f "$HOME_DIR/launch.json"
  # A session without Linear tools can't read its ticket; it would only count as a miss
  if [[ "$action" == launch ]] && ! linear_ok; then return 0; fi
  if [[ "$action" == launch ]]; then
    jq -c '.last' <<<"$decision" > "$HOME_DIR/launch.json"
    # nohup and the plist's AbandonProcessGroup keep the session alive after this job exits.
    # The key goes to the launcher alone; implement.sh un-exports it before claude starts.
    AGENT_SUPABASE_SERVICE_KEY="${AGENT_SUPABASE_SERVICE_KEY:-}" nohup "$HOME_DIR/implement.sh" "$(jq -r '.key' <<<"$decision")" >/dev/null 2>&1 &
    note "launch: $(jq -r '.key' <<<"$decision") (pid $!)"
    notice info scheduler "Agent queue: started an implementing session, $(watch -r 'include "watch"; include "guard"; .pick + {verdict: "run"} | attended_line | ltrimstr("run now: ")' <<<"$decision")."
    return 0
  fi
  # Once per change, only with no live session (a live one picks the work up), and not for a
  # fresh agent:ready ticket: this scheduler plans that itself. A launch that a guard refused
  # (cap, back-off) says why.
  local file="$HOME_DIR/attended.json" key prev why=""
  if [[ "$action" == notify ]]; then
    launch_note="$(jq -r '.reason' <<<"$decision")"
    why=" Not launched: $launch_note."
  fi
  key="$(jq -c --argjson s "$session" --argjson d "$decision" --arg a "$action" \
    '{verdict, ticket, reason, pick: ($d.pick | if . == null then null else "\(.ticket) \(.reason)" end), session: $s.state, launch: $a}' <<<"$verdict")"
  prev="$(cat "$file" 2>/dev/null)"
  if [[ "$key" != "$prev" ]]; then
    print -r -- "$key" > "$file"
    sstate="$(jq -r '.state' <<<"$session")"
    if [[ -n "$(jq -r '.pick.ticket // empty' <<<"$decision")" &&
          ( "$sstate" == none || "$sstate" == stopped ) && ! $locked ]]; then
      note "attended: $attended_line"
      notice action scheduler "Agent queue: no session running, $(watch -r 'include "watch"; include "guard"; .pick + {verdict: "run"} | attended_line | ltrimstr("run now: ")' <<<"$decision").$why Start /work-queue."
    fi
  fi
}
# status reads this line: whether a claude run here would have Linear tools
if $check; then
  why="$(linear_tools)"
  via=
  [[ "$LINEAR_MCP" == key && -n "$LINEAR_PROXY_URL" ]] && via=" via proxy"
  if [[ -n "$why" ]]; then print -r -- "linear: missing ($why)"; else print -r -- "linear: ok ($LINEAR_MCP$via)"; fi
fi
attended

read -r -d '' QUERY <<'GQL' || true
query {
  issues(first: 50, filter: {
    team: { key: { eq: "COD" } }
    state: { type: { nin: ["completed", "canceled", "duplicate"] } }
    labels: { some: { name: { eq: "agent:ready" } } }
  }) {
    pageInfo { hasNextPage }
    nodes {
      identifier
      description
      priority
      createdAt
      state { type }
      labels { nodes { name } }
      inverseRelations { nodes { type issue { state { type } } } }
    }
  }
}
GQL

resp="$(linear "$QUERY")" ||
  { say "skip: Linear did not answer"; record skip "" "Linear did not answer"; exit 0; }
if [[ -z "$resp" ]] || jq -e '.errors' >/dev/null <<<"$resp"; then
  say "skip: Linear error $(jq -c '.errors[0].message' <<<"$resp")"
  record skip "" "Linear error $(jq -c '.errors[0].message' <<<"$resp")"; exit 0
fi
page_check plan "the agent:ready tickets" <<<"$resp"

# Plan-only: one ticket per run, the first agent:ready ticket for this repo, not blocked, with no
# plan yet, that no live session names and no claim line holds. Nothing to pick is an idle tick,
# so held tickets never starve the idle runs. A planning claim this host left (a killed run) is stale, since runs here take turns: it is
# removed first, outside --check, and read as gone.
stale_claims="$(watch -r --arg p "plan-$plan_host." 'include "watch"; include "guard";
  .data.issues.nodes[] | select(claim.id // "" | startswith($p)) | .identifier' <<<"$resp" 2>/dev/null || true)"
if [[ -n "$stale_claims" ]] && ! $check; then
  for t in ${(f)stale_claims}; do
    plan_release "$t" "plan-$plan_host." && note "plan: removed a stale planning claim from $t" ||
      note "warn: could not remove the stale planning claim from $t"
  done
fi
pick="$(watch -c --argjson now "$(date +%s)" --argjson other "$OTHER_REPOS" --argjson session "$attended_session" \
  --arg p "**Claim:** plan-$plan_host." 'include "watch"; include "guard";
  .data.issues.nodes | map(.description |= ((. // "") | split("\n") | map(select(startswith($p) | not)) | join("\n")))
  | plan_pick($now; $session; $other)' <<<"$resp")" ||
  { why="$(watch_err)"; note "warn: watch: watch.jq failed on the plan pick$why"; record warn "" "watch: watch.jq failed on the plan pick$why"; exit 0; }
plan_ticket="$(jq -r '.ticket // empty' <<<"$pick")"
plan_held="$(jq -r '[.held[] | "\(.ticket) by \(.by)"] | join(", ")' <<<"$pick")"
ready="$plan_ticket"

# The result handling both claude runs share: appends the readable result to the log, sets
# `spent`, and on a nonzero exit notes, notifies and records a cap or a failure, setting `outcome`.
#   run_outcome <a planning run|a suggest run> <log prefix> <budget> <log> <result> <rc>
run_outcome() {
  local label="$1" tag="$2" budget="$3" log="$4" result="$5" rc="$6" cost
  outcome=ok
  jq -r '.result // empty, (.errors // [])[]' "$result" >> "$log" 2>/dev/null || cat "$result" >> "$log"
  cost="$(jq -r '.total_cost_usd // empty' "$result" 2>/dev/null || true)"
  spent=""; [[ "$cost" == <->(|.<->) ]] && spent=" · \$$(printf '%.2f' "$cost") in $(jq -r '.num_turns // "?"' "$result") turns"
  (( rc != 0 )) || return 0
  # The plan's session limit holds every claude run until the reset (lib.sh); nothing failed here
  if limit_hold "$result"; then
    outcome=limited
    note "limited: ${tag:+$tag }$LIMIT_TEXT (see $log)"
    $LIMIT_NEW && notice info scheduler "Agent queue: session limit reached, launches held until $(limit_held || print 'the reset')"
    record limited "" "${tag:+$tag: }$LIMIT_TEXT, log $log$spent"
  elif [[ "$(jq -r '.subtype // empty' "$result" 2>/dev/null)" == error_max_budget_usd ]]; then
    outcome=cap
    note "cap: ${tag:+$tag }stopped at the \$$budget budget (see $log)"
    notice urgent scheduler "Agent queue: $label hit the \$$budget cap and stopped. Log: $log"
    record cap "" "${tag:+$tag: }stopped at the \$$budget budget, log $log"
  else
    outcome=failed
    note "fail: ${tag:+$tag }claude exited $rc (see $log)"
    notice urgent scheduler "Agent queue: $label failed (exit $rc). Log: $log"
    record failed "" "${tag:+$tag: }claude exited $rc, log $log$spent"
  fi
}

if [[ -z "$ready" ]]; then
  gate="$(suggest_gate)"
  [[ -n "$plan_held" ]] && ! $check && note "plan hold: $plan_held"
  # The decision stays the last line: status reads it from there
  if $check; then
    limit_at="$(limit_held)" && print -r -- "limit: claude runs held until $limit_at"
    print -r -- "triage: $(triage_gate)"; print -r -- "suggest: $gate"; print -r -- "review: $(review_gate)"; print -r -- "review-own: $(review_own_line)"; print -r -- "devlog: $(devlog_gate)"; print -r -- "refine: $(refine_gate)"; echo "idle: nothing to plan${plan_held:+, every ready ticket is held ($plan_held)}"; exit 0
  fi
  # The plan's session limit holds every claude run until the reset; a note, not a row, each tick
  if limit_at="$(limit_held)"; then note "skip: session limit, claude runs held until $limit_at"; exit 0; fi
  # A desk click beats the suggestion as well as the schedule
  if [[ -e "$HOME_DIR/review-requested" ]]; then review_run; exit 0; fi
  # So does Accept on a rewrite or split: one draft per run, the oldest accept first
  if draft_row="$(draft_next)"; then draft_run "$draft_row"; exit 0; fi
  # A new production error beats an idea: one claude session per run
  triage_take_requests
  triage="$(triage_gate)"
  if [[ "$triage" == due* ]]; then triage_run "${triage#due }"; exit 0; fi
  [[ "$triage" == unavailable* ]] && note "triage: $triage"
  case "$gate" in
    due*) suggest_run "${${gate#*open }%)}" ;;
    skipped*)
      date +%F > "$HOME_DIR/suggest-ran-on"
      record skip "" "suggest: ${gate#skipped, }"
      suggested_line "${gate#skipped, }" ;;
    unavailable*) note "suggest: $gate" ;;
    # The review takes an idle tick the suggestion leaves, the weekly devlog one the review leaves,
    # the weekly refine one the devlog leaves: one claude session per run
    *) review_state="$(review_gate)"
       if [[ "$review_state" == due ]]; then review_run
       elif [[ "$(devlog_gate)" == due ]]; then devlog_run
       elif [[ "$(refine_gate)" == due ]]; then refine_run; fi ;;
  esac
  exit 0
fi

if $check; then
  print -r -- "triage: $(triage_gate)"
  print -r -- "suggest: $(suggest_gate)"
  print -r -- "review: $(review_gate)"
  print -r -- "review-own: $(review_own_line)"
  print -r -- "devlog: $(devlog_gate)"
  print -r -- "refine: $(refine_gate)"
  limit_at="$(limit_held)" && print -r -- "limit: claude runs held until $limit_at"
  hold="$(session_hold)"; [[ -n "$hold" ]] && { print -r -- "$hold"; exit 0; }
  [[ -n "$plan_held" ]] && print -r -- "plan hold: $plan_held"
  echo "would plan $plan_ticket"; exit 0
fi

# A live /work-queue session holds only the ticket it claimed; a note, not a row, each tick
hold="$(session_hold)"; [[ -n "$hold" ]] && { note "$hold"; exit 0; }
if limit_at="$(limit_held)"; then note "skip: session limit, planning held until $limit_at"; exit 0; fi
linear_ok || exit 0
cd "$REPO"
to_main planning

# Claimed last thing before the launch, read back: a session that claimed first keeps the ticket
plan_claim_id="plan-$plan_host.$(date +%s)"
crc=0; holder="$(plan_claim "$plan_ticket" "$plan_claim_id")" || crc=$?
if (( crc == 1 )); then
  plan_release "$plan_ticket" "$plan_claim_id" || true
  note "skip: $plan_ticket claimed by $holder before planning"; exit 0
elif (( crc != 0 )); then
  plan_release "$plan_ticket" "$plan_claim_id" || true
  note "warn: could not claim $plan_ticket for planning"; record warn "$plan_ticket" "could not claim for planning"; exit 0
fi

log="$LOGS/$(date +%F_%H%M).log"
result="${log%.log}.json"
note "plan: $plan_ticket ($plan_claim_id) → $log"

rc=0
# Tool search would defer the Linear tools behind ToolSearch, which --tools leaves out.
"${claude_env[@]}" ENABLE_TOOL_SEARCH=false "${claude_launch[@]}" -p "/work-queue unattended once plan-only ticket=$plan_ticket claim=$plan_claim_id" \
  --model opus "${LINEAR_MCP_ARGS[@]}" \
  --settings '{"disabledMcpjsonServers":["linear","sentry"]}' \
  --disallowedTools mcp__linear mcp__sentry mcp__claude_ai_Sentry mcp__claude_ai_Supabase mcp__claude_ai_Claude_Docs \
  --tools "Read,Grep,Glob,Skill" \
  --permission-mode dontAsk \
  --permission-prompts none \
  --max-budget-usd "$BUDGET_USD" \
  --output-format json \
  --allowedTools \
    Skill Read Grep Glob \
    "$L"__list_issues "$L"__get_issue "$L"__list_comments "$L"__list_issue_labels "$L"__get_attachment \
    "$L"__save_issue "$L"__save_comment \
  > "$result" 2> "$log" || rc=$?

spent="" outcome=""
run_outcome "a planning run" "" "$BUDGET_USD" "$log" "$result" "$rc"
# A run that planned swapped the claim for its plan; any other leaves it, and it holds nothing now
plan_release "$plan_ticket" "$plan_claim_id" || { note "warn: could not remove the planning claim from $plan_ticket"; record warn "$plan_ticket" "planning claim left"; }

# A ticket offered as agent:ready was planned by this run when it now waits on needs-input (a plan
# for Håkan to approve), or carries agent:planned (a plan the run approved itself): offered tickets
# had no plan.
read -r -d '' PLANNED <<'GQL' || true
query {
  issues(first: 100, filter: {
    team: { key: { eq: "COD" } }
    labels: { some: { name: { in: ["agent:needs-input", "agent:planned"] } } }
  }) { pageInfo { hasNextPage } nodes { identifier labels(first: 20) { nodes { name } } } }
}
GQL
if after="$(linear "$PLANNED")" && [[ -n "$after" ]] && ! jq -e '.errors' >/dev/null <<<"$after"; then
  page_check planned "the agent:planned and agent:needs-input tickets" <<<"$after"
  planned=0
  for row in $(jq -r --arg ready "$plan_ticket" '
      ($ready | split("\n")) as $offered
      | .data.issues.nodes[] | select(.identifier | IN($offered[]))
      | if any(.labels.nodes[]; .name == "agent:needs-input") then "\(.identifier):ask"
        elif any(.labels.nodes[]; .name == "agent:planned") then "\(.identifier):approved"
        else empty end' <<<"$after" 2>/dev/null); do
    id="${row%%:*}"
    note "planned: $id (${row#*:})"
    record planned "$id" "log $log$spent"
    if [[ "${row#*:}" == ask ]]; then notice action plan "$id: plan ready, needs your approval"
    else notice info plan "$id: plan approved, an implementing run follows"; fi
    (( ++planned ))
  done
  # A clean exit that planned nothing is a failure all the same, e.g. no Linear tools.
  # Planned tickets are left out of `ready`, so this fires only for a ticket that really needed a plan.
  # Unless the run found the ticket claimed when it read it again before writing: it ends with
  # `not planned: COD-n · <why>`, read like the suggestion's verdict
  not_planned="$(jq -r '.result // empty' "$result" 2>/dev/null | sed 's/^[[:space:]]*//;s/[[:space:]]*$//' |
    grep -E '^not planned: COD-[0-9]+ · .+$' | tail -n 1 || true)"
  if (( rc == 0 && planned == 0 )) && [[ -n "$not_planned" ]]; then
    not_planned="${not_planned#not planned: }"
    note "skip: ${not_planned%% · *} not planned, ${not_planned#* · }"
    record skip "${not_planned%% · *}" "not planned, ${not_planned#* · }$spent"
  elif (( rc == 0 && planned == 0 )) && plan_claim_read "$plan_ticket" 2>/dev/null |
       jq -e 'any(.labels.nodes[]; .name == "agent:working")' >/dev/null 2>&1; then
    # A session claimed it while the run planned: its label swap lost, which is no failure
    note "skip: $plan_ticket taken by a session while planning"
    record skip "$plan_ticket" "taken by a session while planning$spent"
  elif (( rc == 0 && planned == 0 )); then
    note "fail: planned nothing (see $log)"
    notice action plan "Agent queue: a planning run exited cleanly but planned nothing. Log: $log"
    record "planned nothing" "" "log $log$spent"
  fi
else
  note "warn: could not ask Linear what was planned"
  record warn "" "could not ask Linear what was planned"
fi

note "done: $log"
