#!/bin/zsh
# Sourced by run.sh, after lib.sh and waits.sh: the production deploy watch of a PR the queue merged
# on its own (the deploy read, the health and Sentry follow-up, the revert). It uses run.sh's helpers
# (note, record, gh_read, $HOME_DIR, $REPO…) and watch.jq, so it never runs on its own.

# deploy_warn <id>: one warn row an hour for a deploy read that failed, as hold_list_warn does for
# the hold list, so a lasting failure can't push real rows out of runs.jsonl. The callers note each
# failure themselves, every time; this adds only the hourly row
deploy_warn() {
  local stamp="$HOME_DIR/deploy-warned-at" last
  last="$(cat "$stamp" 2>/dev/null)"
  [[ "$last" == <-> ]] || last=0
  (( $(date +%s) - last > 3600 )) || return 0
  date +%s > "$stamp"
  record warn "$1" "watch: could not read the deploy"
}
# deploy_of <sha> <mergedAt> <id> [builds]: the production deploy of one commit, from its Fly
# Deployment push runs and the annotations of the newest run's jobs, with its image builds unless
# builds is false. Prints { state, run, failed, pending, settled } (settled: the newest run is
# completed), plus superseded when a failed image build was superseded by a later green run of its
# workflow (later_builds), or nothing after a warn when a read failed. The runs reach jq cut to the
# push runs and the fields the checks read: a full list of 100 runs passes the 128 KiB a single
# argument may hold
deploy_of() {
  setopt local_options no_err_exit
  local sha="$1" merged="$2" id="$3" builds="${4:-true}" runs allruns newest rid jobs job notes="$HOME_DIR/watch-notes.jsonl" state paths later='{}'
  allruns="$(gh_read gh api "repos/codeware-sthlm/cdwr/actions/runs?head_sha=$sha&per_page=100" 2>/dev/null)" ||
    { note "warn: watch: could not read the workflow runs of $sha ($id)"; deploy_warn "$id"; return 1; }
  # Only push runs: a manual dispatch may deploy a preview, one app or one tenant, and the runs list
  # doesn't say which, so it never counts as the commit's deploy
  allruns="$(jq -c '{workflow_runs: [.workflow_runs[]? | select(.event == "push")
    | {id, path, event, created_at, status, conclusion, name, html_url}]}' <<<"$allruns" 2>/dev/null)" &&
  runs="$(jq -c '{workflow_runs: [.workflow_runs[]? | select((.path // "") | endswith("fly-deployment.yml"))]}' \
    <<<"$allruns" 2>/dev/null)" &&
    newest="$(jq -c '[.workflow_runs[]?] | sort_by(.created_at // "") | last' <<<"$runs" 2>/dev/null)" ||
    { note "warn: watch: unreadable workflow runs for $sha ($id)"; deploy_warn "$id"; return 1; }
  # A failed image build may be superseded by a later green run of its workflow on main that contains
  # the commit (later_builds), looked up once the commit's own deploy run finished; a later deploy's
  # own reading (builds false) never looks
  if [[ "$builds" == true && "$(jq -r '.status // ""' <<<"$newest")" == completed ]]; then
    paths="$(watch -nc --argjson all "$allruns" 'include "watch"; include "guard"; failed_build_paths($all)' 2>/dev/null)"
    if [[ -n "$paths" && "$paths" != "[]" ]]; then
      later="$(later_builds "$sha" "$merged" "$id" "$paths")"
      [[ -n "$later" ]] || later='{}'
    fi
  fi
  : > "$notes"
  # A cancelled run's annotations tell a timeout from a newer merge's cancel
  if [[ "$(jq -r '.status == "completed" and (.conclusion | IN("success", "cancelled"))' <<<"$newest")" == true ]]; then
    rid="$(jq -r '.id' <<<"$newest")"
    jobs="$(gh_read gh api "repos/codeware-sthlm/cdwr/actions/runs/$rid/jobs?per_page=100" 2>/dev/null)" ||
      { rm -f "$notes"; note "warn: watch: could not read the deploy jobs of $sha ($id)"; deploy_warn "$id"; return 1; }
    for job in ${(f)"$(jq -r '.jobs[]?.id' <<<"$jobs")"}; do
      gh_read gh api "repos/codeware-sthlm/cdwr/check-runs/$job/annotations" 2>/dev/null >> "$notes" ||
        { rm -f "$notes"; note "warn: watch: could not read the deploy annotations of $sha ($id)"; deploy_warn "$id"; return 1; }
    done
  fi
  state="$(watch -nc --argjson runs "$runs" --argjson all "$allruns" --argjson newest "$newest" --slurpfile notes "$notes" --arg merged "$merged" \
    --argjson builds "$builds" --argjson later "$later" --argjson now "$(date +%s)" 'include "watch"; include "guard";
    (if $merged == "" then null else $merged end) as $m
    | deploy_state($runs; ($notes | add // []); $m; $now) as $d
    | builds_state({workflow_runs: (if $builds then [ ($all.workflow_runs // [])[] | select(.event == "push") ] else [] end)}; $later) as $b
    | merge_state($d; $b; $m; $now) as $s
    | ($newest.html_url // null) as $dr
    | ((if $d == "failure" then [{name: "Fly Deployment", url: $dr}] else [] end) + $b.failed) as $failed
    | { state: $s, run: (if $s == "failure" then ($failed[0].url // $dr) else $dr end),
        failed: $failed, pending: $b.pending, settled: (($newest.status // "completed") == "completed") }
      + (if $b.superseded then {superseded: $b.superseded} else {} end)')"
  rm -f "$notes"
  [[ -n "$state" ]] || { note "warn: watch: deploy_state failed for $sha ($id)$(watch_err)"; deploy_warn "$id"; return 1; }
  print -r -- "$state"
}
# later_builds <sha> <mergedAt> <id> <paths json>: for the image builds that failed on a merge commit
# (their workflow paths), the later push run of each workflow on main that contains the commit, so
# watch.jq builds_state can count the failure superseded: the image of a later commit holds this
# code too. Re-running the failed run rebuilds the old commit, so after a fix on main nothing else
# clears it. Prints { <path>: { state, sha, url } } with the newest green run (state success), else
# the newest still running (pending); a workflow without one is left out. A failed list read or a
# list past one page is a note, and that workflow is left out: the failure stands. A head it can't
# tell about is a note and passed over
later_builds() {
  setopt local_options no_err_exit
  local sha="$1" merged="$2" id="$3" paths="$4" out='{}' p file list line head found rc
  [[ -n "$merged" ]] || { print -r -- "$out"; return 0; }
  for p in ${(f)"$(jq -r '.[]?' <<<"$paths" 2>/dev/null)"}; do
    file="${p:t}"
    # created takes `>=` and an ISO date-time; `>=` is URL-encoded
    list="$(gh_read gh api "repos/codeware-sthlm/cdwr/actions/workflows/$file/runs?branch=main&event=push&created=%3E%3D$merged&per_page=100" 2>/dev/null)" ||
      { note "warn: watch: could not read the later $file runs of $sha ($id)"; continue; }
    (( $(jq -r '.total_count // 0' <<<"$list" 2>/dev/null || print 0) <= 100 )) ||
      { note "warn: watch: more than 100 $file runs since $sha ($id), not read"; continue; }
    found=""
    # Newest first, green or still running only: the first green run that contains the commit wins,
    # else the first running one
    for line in ${(f)"$(jq -c '[.workflow_runs[]? | select(.head_sha) | select(.status != "completed" or .conclusion == "success")]
      | sort_by(.created_at // "") | reverse | .[]
      | {state: (if .status == "completed" then "success" else "pending" end), sha: .head_sha, url: .html_url}' <<<"$list" 2>/dev/null)"}; do
      head="$(jq -r '.sha' <<<"$line")"
      [[ "$head" == "$sha" ]] && continue
      # 1 is not an ancestor; anything else (a head not fetched yet) is passed over: any green run
      # that contains the commit will do, not only the earliest
      rc=0; git -C "$REPO" merge-base --is-ancestor "$sha" "$head" 2>/dev/null || rc=$?
      (( rc == 1 )) && continue
      (( rc == 0 )) || { note "warn: watch: could not tell whether $head contains $sha ($id)"; continue; }
      if [[ "$(jq -r '.state' <<<"$line")" == success ]]; then found="$line"; break; fi
      [[ -n "$found" ]] || found="$line"
    done
    [[ -n "$found" ]] && out="$(jq -c --arg p "$p" --argjson r "$found" '.[$p] = $r' <<<"$out")"
  done
  print -r -- "$out"
}
# later_deploy <sha> <mergedAt> <id>: for a merge commit whose own deploy is not success, the later
# successful push deploy on main that contains it. Pre-deploy picks its apps from the last successful
# run on main (nx-set-shas), so while no run containing the commit has succeeded, the first that does
# deploys every app changed since before it. Only that earliest successful run counts: when it was
# skipped, a newer green one built from its base may leave this commit's apps out. The later run is
# judged by its Fly Deployment alone, not its own image builds. Prints { sha, run } when that run
# reads success, else nothing; a failed list read is a note only, the hold stays
later_deploy() {
  setopt local_options no_err_exit
  local sha="$1" merged="$2" id="$3" list line head created d rc
  [[ -n "$merged" ]] || return 0
  # created takes `>=` and an ISO date-time; `>=` is URL-encoded
  list="$(gh_read gh api "repos/codeware-sthlm/cdwr/actions/workflows/fly-deployment.yml/runs?branch=main&event=push&status=success&created=%3E%3D$merged&per_page=100" 2>/dev/null)" ||
    { note "warn: watch: could not read the later deploys of $sha ($id)"; return 0; }
  # The list comes newest first: past one page the earliest run may be cut off
  (( $(jq -r '.total_count // 0' <<<"$list" 2>/dev/null || print 0) <= 100 )) ||
    { note "warn: watch: more than 100 deploys since $sha ($id), the earliest is not read"; return 0; }
  for line in ${(f)"$(jq -r '[.workflow_runs[]?] | sort_by(.created_at // "") | .[] | select(.head_sha) | "\(.head_sha) \(.created_at // "")"' <<<"$list" 2>/dev/null)"}; do
    head="${line%% *}"; created="${line#* }"; [[ -n "$created" ]] || created="$merged"
    # The commit's own deploy succeeded, so only its image builds failed: a later deploy is built
    # from it and redeploys none of its apps
    [[ "$head" == "$sha" ]] && return 0
    # 1 is not an ancestor; anything else (a head not fetched yet) stops the walk, or a newer run
    # would stand in for the earliest
    rc=0; git -C "$REPO" merge-base --is-ancestor "$sha" "$head" 2>/dev/null || rc=$?
    (( rc == 1 )) && continue
    (( rc == 0 )) || { note "warn: watch: could not tell whether $head contains $sha ($id)"; return 0; }
    d="$(deploy_of "$head" "$created" "$id" false)" || return 0
    [[ "$(jq -r '.state' <<<"$d")" == success ]] &&
      jq -nc --arg sha "$head" --argjson d "$d" '{sha: $sha, run: $d.run}'
    return 0
  done
}
# read_deploy <entry json> [ticket]: the production deploy of a PR the watch merged on its own (an
# entry with autoMerge, merged, a merge commit and no settled deploy, or a settled failure or
# unknown that deploy_recheck reads again). Reads the Fly Deployment push runs of the merge commit
# (derived from the one list of its runs; GitHub gives each run its newest attempt) and, once the
# newest one succeeded, the annotations of its jobs, and the image builds (`*-image.yml`) among the
# push runs. Prints { state, run, at, failed, pending } from watch.jq
# deploy_state, builds_state and merge_state; failed and pending are [{ name, url }], with `by` on
# a pending entry and a superseded [{ name, url, by }] when a later run of a failed image build's
# workflow on main contains the merge commit (later_builds), on every read. A re-read adds
# checkedAt, and recovered (the state it had) once it reads success; while a re-run still goes it
# prints the settled deploy with only checkedAt stamped. Prints nothing when there is nothing to
# read or a read failed: the deploy stays as it was, with one warn.
read_deploy() {
  setopt local_options no_err_exit
  local entry="$1" id="${2:-}" sha state via recheck=false merged
  # A settled failure or unknown is read again (deploy_recheck), since a re-run of the merge
  # commit's push run may have gone green since
  if ! jq -e '(.autoMerge.tries // 0) >= 1 and .state == "merged" and .mergeCommit != null
    and ((.deploy.state // "pending") == "pending")' >/dev/null 2>&1 <<<"$entry"; then
    watch -e --argjson now "$(date +%s)" 'include "watch"; include "guard"; deploy_recheck($now)' >/dev/null 2>&1 <<<"$entry" || return 0
    recheck=true
  fi
  sha="$(jq -r '.mergeCommit' <<<"$entry")"
  merged="$(jq -r '.mergedAt // ""' <<<"$entry")"
  state="$(deploy_of "$sha" "$merged" "$id")" || return 0
  if $recheck; then
    # A later successful deploy on main that contains the merge commit recovers too
    if [[ "$(jq -r '.state' <<<"$state")" != success ]]; then
      via="$(later_deploy "$sha" "$merged" "$id")"
      if [[ -n "$via" ]]; then
        jq -nc --argjson v "$via" --argjson e "$entry" --arg at "$(date -u +%FT%TZ)" '
          {state: "success", run: $v.run, failed: [], pending: [], at: $at, checkedAt: $at,
           recovered: $e.deploy.state, via: $v}'
        return 0
      fi
    fi
    # A re-read that reads success recovers (recovered names what it was); another settled state
    # replaces the deploy (an unknown whose build failed since), and a re-run still going keeps it.
    # Each stamps checkedAt, so only a recovery sends an event
    jq -nc --argjson s "$state" --argjson e "$entry" --arg at "$(date -u +%FT%TZ)" '
      $s.settled as $done | ($s | del(.settled)) as $s
      | if $s.state == "success" then $s + {at: $at, checkedAt: $at, recovered: $e.deploy.state}
      elif $done and ($s.state | IN("failure", "unknown", "skipped")) then $s + {at: $at, checkedAt: $at}
      # A failed image build whose superseding run still goes keeps the stored state, with that
      # pending list, so the gap says to wait for it
      else $e.deploy + {checkedAt: $at}
        + (if any(($s.pending // [])[]; .by != null) then {pending: $s.pending} else {} end) end'
  else
    jq -nc --argjson s "$state" --arg at "$(date -u +%FT%TZ)" '($s | del(.settled)) + {at: $at}'
  fi
}

# deploy_health <sha> <health|sentry> [seen]: `cdwr agent deploy-health` from $REPO, the platform's
# Fly and Sentry credentials named on its command line only, as record_platform does, under a
# deadline of its own (AGENT_QUEUE_HEALTH_DEADLINE, in seconds, default 3 minutes: two probes 60 s
# apart fit). Prints its result object; a timeout, a failure or another shape prints
# { check, state: "unread", reason }, which never reverts.
deploy_health() {
  setopt local_options no_err_exit
  local sha="$1" kind="$2" seen="${3:-}" deadline="${AGENT_QUEUE_HEALTH_DEADLINE:-180}" out="$HOME_DIR/deploy-health.$$.json" cpid watchdog rc res why
  local -a extra=()
  [[ -n "$seen" ]] && extra=(--seen "$seen")
  ( cd "$REPO" || exit 1
    # flyctl reads FLY_ACCESS_TOKEN first, so it is named too, as desk_cdwr does
    FLY_API_TOKEN="${FLY_API_TOKEN:-}" FLY_ACCESS_TOKEN="${FLY_API_TOKEN:-}" \
      PLATFORM_SENTRY_AUTH_TOKEN="${PLATFORM_SENTRY_AUTH_TOKEN:-}" \
      PLATFORM_SENTRY_ORG="${PLATFORM_SENTRY_ORG:-}" \
      exec node tools/cdwr/bin/cdwr.mjs agent deploy-health "$sha" --check "$kind" $extra --yes --json ) > "$out" 2>/dev/null </dev/null &
  cpid=$!
  # Its own output closed: a sleep left holding the caller's command substitution would hold it
  # until the deadline
  ( sleep "$deadline"; kill -TERM $cpid 2>/dev/null ) </dev/null >/dev/null 2>&1 &
  watchdog=$!
  wait $cpid
  rc=$?
  kill $watchdog 2>/dev/null
  res="$(jq -ce --arg k "$kind" 'select(.ok == true) | .result | objects | select(.check == $k)' "$out" 2>/dev/null)"
  rm -f "$out"
  if [[ -n "$res" ]]; then
    print -r -- "$res"
    return 0
  fi
  if (( rc > 128 )); then why="timed out after ${deadline}s"; else why="cdwr agent deploy-health failed ($rc)"; fi
  jq -nc --arg k "$kind" --arg why "$why" '{check: $k, state: "unread", reason: $why}'
}

# live_read <entry> <ticket>: where a merged PR's merge commit is live, `cdwr agent deployed` from
# $REPO when live_due says so (at most every 10 minutes for 7 days, until it is done). The GitHub
# token it inherits is the one gh_read uses (a failed read is retried once as the signed-in user, as
# gh_read does); the Supabase URL and keys are named on its command line only, as deploy_health
# names its credentials, under a deadline of its own (AGENT_QUEUE_LIVE_DEADLINE, in seconds, default
# 2 minutes). Prints the entry with .live = { at, done, targets }; not due, it prints nothing; a
# timeout or a failure notes a warn, adds the hourly row and prints the entry as it was, so the last
# read stays.
live_read() {
  setopt local_options no_err_exit
  local entry="$1" id="$2" sha merged deadline="${AGENT_QUEUE_LIVE_DEADLINE:-120}" out="$HOME_DIR/live-read.$$.json" cpid watchdog rc res why try
  watch -e --argjson now "$(date +%s)" 'include "watch"; include "guard"; live_due($now)' >/dev/null 2>&1 <<<"$entry" || return 0
  sha="$(jq -r '.mergeCommit' <<<"$entry")"
  merged="$(jq -r '.mergedAt' <<<"$entry")"
  for try in 1 2; do
    ( cd "$REPO" || exit 1
      if [[ "$try" == 2 ]]; then export GH_TOKEN= GITHUB_TOKEN=; fi
      AGENT_SUPABASE_URL="${AGENT_SUPABASE_URL:-}" AGENT_SUPABASE_ANON_KEY="${AGENT_SUPABASE_ANON_KEY:-}" \
        AGENT_SUPABASE_SERVICE_KEY="${AGENT_SUPABASE_SERVICE_KEY:-}" \
        exec node tools/cdwr/bin/cdwr.mjs agent deployed --sha "$sha" --merged-at "$merged" --yes --json ) > "$out" 2>/dev/null </dev/null &
    cpid=$!
    ( sleep "$deadline"; kill -TERM $cpid 2>/dev/null ) </dev/null >/dev/null 2>&1 &
    watchdog=$!
    wait $cpid
    rc=$?
    kill $watchdog 2>/dev/null
    res="$(jq -ce 'select(.ok == true) | .result | objects | select(.targets | type == "array")' "$out" 2>/dev/null)"
    rm -f "$out"
    # Only a failure with an App token set is retried as the signed-in user, never a timeout
    [[ -n "$res" ]] || (( rc > 128 )) || [[ -z "${GH_TOKEN:-}" ]] || [[ "$try" == 2 ]] || continue
    break
  done
  if [[ -n "$res" ]]; then
    jq -c --argjson r "$res" '.live = {at: $r.at, done: ($r.done == true), targets: $r.targets}' <<<"$entry"
    return 0
  fi
  if (( rc > 128 )); then why="timed out after ${deadline}s"; else why="cdwr agent deployed failed ($rc)"; fi
  note "warn: watch: $id where it is live not read: $why"
  deploy_warn "$id"
  print -r -- "$entry"
}

# open_revert <ticket> <entry>: the revert PR of a self-merge whose deploy failed its health check
# (GUARD.md, "Merging on its own"). Main's merge queue rebases, so the PR's commits sit on main as a
# straight run ending at the merge commit: they are reverted together as one `revert:` commit, after
# checking that the run touches exactly the PR's files. The work happens in a scratch worktree from
# origin/main under $HOME_DIR/revert, never the checkout's own tree, and the branch
# revert-<ticket>-<sha7> is pushed and opened as the app; the body names the ticket by url and closes
# nothing. Prints the revert record { sha, pr, branch, oid, files, at, outcome }: outcome is `opened`,
# else why no PR was opened, with pr null.
open_revert() {
  setopt local_options no_err_exit
  local id="$1" entry="$2" sha pr branch wt
  sha="$(jq -r '.mergeCommit // ""' <<<"$entry")"
  pr="$(jq -r '.pr // ""' <<<"$entry")"
  branch="revert-${(L)id}-${sha[1,7]}"
  wt="$HOME_DIR/revert/${sha[1,7]}"
  ( record_of() {
      jq -nc --arg sha "$sha" --argjson rpr "${2:-null}" --arg branch "$branch" --arg oid "${3:-}" \
        --argjson files "${4:-[]}" --arg at "$(date -u +%FT%TZ)" --arg outcome "$1" \
        '{sha: $sha, pr: $rpr, branch: $branch, oid: (if $oid == "" then null else $oid end),
          files: $files, at: $at, outcome: $outcome}'
    }
    gone() {
      git -C "$REPO" worktree remove --force "$wt" >/dev/null 2>&1
      rm -rf "$wt" 2>/dev/null
      git -C "$REPO" worktree prune >/dev/null 2>&1
      return 0
    }
    fail() { gone; record_of "$1"; exit 0; }
    local n want got base oid files url rpr title body
    [[ "$sha" =~ '^[0-9a-f]{40}$' && "$pr" == <-> && "$id" == COD-<-> ]] || fail "no merge commit or PR to revert"
    { app_env "$REPO/tools/cdwr/.env" && app_session; } >/dev/null 2>&1 || fail "no GitHub app"
    n="$(gh api "repos/codeware-sthlm/cdwr/pulls/$pr" --jq '.commits' 2>/dev/null)"
    [[ "$n" == <-> ]] && (( n >= 1 && n <= 100 )) || fail "the PR's commits were not read"
    want="$(gh api --paginate "repos/codeware-sthlm/cdwr/pulls/$pr/files?per_page=100" \
      --jq '.[] | .filename, (.previous_filename // empty)' 2>/dev/null)" || fail "the PR's files were not read"
    want="$(print -r -- "$want" | sed '/^$/d' | sort -u)"
    git -C "$REPO" fetch -q origin main 2>/dev/null || fail "main was not fetched"
    git -C "$REPO" merge-base --is-ancestor "$sha" origin/main 2>/dev/null || fail "the merge commit is not on main"
    base="$(git -C "$REPO" rev-parse -q --verify "$sha~$n^{commit}" 2>/dev/null)" || fail "the commit before the PR's was not found"
    [[ "$(git -C "$REPO" rev-list --count "$base..$sha" 2>/dev/null)" == "$n" &&
       "$(git -C "$REPO" rev-list --count --min-parents=2 "$base..$sha" 2>/dev/null)" == 0 ]] ||
      fail "the PR's commits on main are not a straight run"
    got="$(git -C "$REPO" diff --no-renames --name-only "$base" "$sha" 2>/dev/null | sed '/^$/d' | sort -u)"
    [[ -n "$got" && "$got" == "$want" ]] || fail "the commits before the merge commit are not the PR's"
    gone
    mkdir -p "$HOME_DIR/revert" 2>/dev/null
    git -C "$REPO" worktree add -q --detach "$wt" origin/main >/dev/null 2>&1 || fail "the scratch worktree was not made"
    if ! git -C "$wt" revert --no-commit "$base..$sha" >/dev/null 2>&1; then
      git -C "$wt" revert --abort >/dev/null 2>&1
      fail "the revert does not apply cleanly"
    fi
    git -C "$wt" diff --cached --quiet 2>/dev/null && fail "the revert changes nothing"
    # The hooks need an install the scratch tree doesn't have; the message keeps commitlint's form
    # and its 72-character header
    git -C "$wt" commit -q --no-verify -m "revert(repo): undo pr $pr, its deploy failed the health check" >/dev/null 2>&1 ||
      fail "the revert was not committed"
    oid="$(git -C "$wt" rev-parse HEAD 2>/dev/null)"
    files="$(git -C "$wt" diff --no-renames --name-only HEAD~1 HEAD 2>/dev/null | jq -Rsc 'split("\n") | map(select(. != ""))')"
    [[ "$oid" =~ '^[0-9a-f]{40}$' && -n "$files" ]] || fail "the revert commit was not read"
    git -C "$wt" push -q origin "HEAD:refs/heads/$branch" >/dev/null 2>&1 || fail "the push of $branch was refused"
    title="revert(repo): undo pr $pr of $id, failed health check"
    body="$(print -r -- "The watch merged PR #$pr on its own, and the apps that run its merge commit \`${sha[1,7]}\` failed their health check twice, 60 s apart.

This reverts the PR's commits on main as one commit. The watch merges it on its own once CI is green, as long as it stays this one commit on files of the reverted PR.

Ticket: https://linear.app/codeware/issue/$id")"
    url="$(gh pr create --repo codeware-sthlm/cdwr --base main --head "$branch" --title "$title" --body "$body" 2>/dev/null)" ||
      { gone; record_of "the PR was not opened after the push of $branch"; exit 0; }
    rpr="${${url##*/}%%[^0-9]*}"
    [[ "$rpr" == <-> ]] || { gone; record_of "the revert PR's number was not read"; exit 0; }
    gone
    record_of opened "$rpr" "$oid" "$files"
  )
}

# revert_tick <entry> <ticket> <holds> <rules> <config>: the revert PR the watch opened, read again
# each run until it merges, closes or is enqueued; enqueued once when revert_verdict says ok, never
# retried. Prints the entry with .revert updated; a failed read prints it as it was.
revert_tick() {
  setopt local_options no_err_exit
  local entry="$1" id="$2" holds="$3" rules="$4" config="$5" rpr node state verdict nodeid oid why am
  watch -e 'include "watch"; include "guard"; revert_open' >/dev/null 2>&1 <<<"$entry" || { print -r -- "$entry"; return 0; }
  rpr="$(jq -r '.revert.pr' <<<"$entry")"
  node="$(gh_read gh api graphql -f query="$PR_QUERY" -F n="$rpr" --jq '.data.repository.pullRequest' 2>/dev/null)"
  if [[ -z "$node" || "$node" == null ]]; then
    note "warn: watch: could not read revert PR #$rpr ($id)"
    print -r -- "$entry"
    return 0
  fi
  state="$(jq -r '.state // "" | ascii_downcase' <<<"$node")"
  if [[ "$state" == merged || "$state" == closed ]]; then
    note "watch: $id revert PR #$rpr $state"
    jq -c --arg s "$state" '.revert.state = $s' <<<"$entry"
    return 0
  fi
  verdict="$(watch -r --argjson r "$(jq -c '.revert' <<<"$entry")" --argjson holds "$holds" --argjson rules "$rules" \
    --argjson config "$config" 'include "watch"; include "guard"; revert_verdict($r; $holds; $rules; $config)' <<<"$node")" ||
    verdict="watch.jq failed$(watch_err)"
  if [[ "$verdict" != "ok "* ]]; then
    jq -c --arg v "$verdict" '.revert.verdict = $v' <<<"$entry"
    return 0
  fi
  nodeid="$(jq -r '.id' <<<"$node")"
  oid="$(jq -r '.headRefOid' <<<"$node")"
  if why="$(desk_pr_act merge "$rpr" "$nodeid" "$oid")"; then
    note "watch: $id revert PR #$rpr merging on its own"
    notice info watch "$id: revert PR $rpr merging on its own"
    am="$(jq -nc --arg at "$(date -u +%FT%TZ)" --arg oid "$oid" '{at: $at, oid: $oid, ok: true}')"
  else
    note "watch: action $id: revert PR $rpr could not join the merge queue: ${why:-GitHub refused}"
    notice action watch "$id: revert PR $rpr could not join the merge queue: ${why:-GitHub refused}"
    am="$(jq -nc --arg at "$(date -u +%FT%TZ)" --arg oid "$oid" --arg why "${why:-GitHub refused}" '{at: $at, oid: $oid, ok: false, why: $why}')"
  fi
  jq -c --argjson am "$am" '.revert.autoMerge = $am | .revert.verdict = null' <<<"$entry"
}

# deploy_followup <entry> <ticket>: after a self-merge's deploy settled, the health read of the apps
# that run the merge commit, once (health_due), and the Sentry issues first seen in its release, each
# run for an hour (sentry_due). A failed health check opens the revert (open_revert); an unread one
# is one warn and never reverts. Each new Sentry issue is one action notice, with its short id and
# url, never its title; the keys told are kept in deploy.sentry.seen. Prints the entry.
deploy_followup() {
  setopt local_options no_err_exit
  local entry="$1" id="$2" sha pr health hstate failed reason revert sentry seen sstate line key url
  # A hold recovered by a later deploy ran another commit: a failure there is not this merge's to
  # revert, and that commit's own merge has its follow-up
  if jq -e '.deploy.via != null' >/dev/null 2>&1 <<<"$entry"; then print -r -- "$entry"; return 0; fi
  sha="$(jq -r '.mergeCommit // ""' <<<"$entry")"
  pr="$(jq -r '.pr // ""' <<<"$entry")"
  if watch -e 'include "watch"; include "guard"; health_due' >/dev/null 2>&1 <<<"$entry"; then
    health="$(deploy_health "$sha" health)"
    health="$(jq -c --arg at "$(date -u +%FT%TZ)" '{state: (.state // "unread"), failed: (.failed // []),
      reason: (.reason // null), at: $at}' <<<"$health" 2>/dev/null)" ||
      health="$(jq -nc --arg at "$(date -u +%FT%TZ)" '{state: "unread", failed: [], reason: "the health read printed no result", at: $at}')"
    # The count of reads so far, so an unread one is tried three times in all (health_due)
    health="$(jq -c --argjson h "$health" '$h + {tries: ((.deploy.health.tries // 0) + 1)}' <<<"$entry")"
    entry="$(jq -c --argjson h "$health" '.deploy.health = $h' <<<"$entry")"
    hstate="$(jq -r '.state' <<<"$health")"
    failed="$(jq -r '.failed | join(", ")' <<<"$health")"
    reason="$(jq -r '.reason // "no reason given"' <<<"$health")"
    case "$hstate" in
      failed)
        note "watch: $id deploy of PR #$pr failed its health check ($failed)"
        area_note "$entry" "$id" health-failed "health-failed:$id:$pr" "$(jq -nc --arg s "${sha[1,7]}" '{sha: $s}')"
        if watch -e 'include "watch"; include "guard"; revert_due' >/dev/null 2>&1 <<<"$entry"; then
          revert="$(open_revert "$id" "$entry")"
          if [[ -n "$revert" ]] && jq -e 'type == "object"' >/dev/null 2>&1 <<<"$revert"; then
            entry="$(jq -c --argjson r "$revert" '.revert = $r' <<<"$entry")"
            if [[ "$(jq -r '.outcome' <<<"$revert")" == opened ]]; then
              notice action watch "$id: PR $pr failed its health check after the deploy ($failed), revert PR $(jq -r '.pr' <<<"$revert") opened"
              area_note "$entry" "$id" revert "revert:$id:$pr:$(jq -r '.pr' <<<"$revert")" \
                "$(jq -nc --argjson r "$(jq -c '.pr' <<<"$revert")" '{revert: $r}')"
              record warn "$id" "watch: health check failed, revert PR $(jq -r '.pr' <<<"$revert") opened"
            else
              notice action watch "$id: PR $pr failed its health check after the deploy ($failed), no revert PR: $(jq -r '.outcome' <<<"$revert")"
              record warn "$id" "watch: health check failed, no revert PR"
            fi
          fi
        fi ;;
      unread)
        note "warn: watch: $id deploy health not read: $reason"
        record warn "$id" "watch: deploy health not read: $reason" ;;
      *) note "watch: $id deploy health $hstate" ;;
    esac
  fi
  if watch -e --argjson now "$(date +%s)" 'include "watch"; include "guard"; sentry_due($now)' >/dev/null 2>&1 <<<"$entry"; then
    seen="$(jq -r '(.deploy.sentry.seen // []) | join(",")' <<<"$entry")"
    sentry="$(deploy_health "$sha" sentry "$seen")"
    sstate="$(jq -r '.state // "unread"' <<<"$sentry" 2>/dev/null)"
    case "$sstate" in
      "not configured") entry="$(jq -c '.deploy.sentry = "not configured"' <<<"$entry")" ;;
      ok)
        while IFS=$'\t' read -r key url; do
          [[ -z "$key" ]] && continue
          note "watch: $id new Sentry issue $key in the release of PR #$pr"
          notice action watch "$id: new Sentry issue $key in the release of PR $pr: $url"
          area_note "$entry" "$id" sentry "sentry:$id:$pr:$key" "$(jq -nc --arg k "$key" '{key: $k}')"
        done <<<"$(jq -r '(.new // [])[] | "\(.key)\t\(.url)"' <<<"$sentry")"
        entry="$(jq -c --argjson s "$sentry" --arg at "$(date -u +%FT%TZ)" '.deploy.sentry = {
          seen: ((((.deploy.sentry | objects | .seen) // []) + [ ($s.new // [])[].key ]) | unique),
          releases: ($s.releases // []), at: $at }' <<<"$entry")" ;;
      *) note "warn: watch: $id Sentry issues not read: $(jq -r '.reason // "no reason given"' <<<"$sentry" 2>/dev/null)" ;;
    esac
  fi
  print -r -- "$entry"
}
