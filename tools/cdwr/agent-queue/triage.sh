#!/bin/zsh
# Sourced by run.sh, after lib.sh, waits.sh and deploy-watch.sh: the Sentry triage session (the gate,
# the state file, the desk requests it takes, the Sentry read and the session itself). It uses run.sh's
# helpers (note, record, notice, run_outcome, triage_request_check, $HOME_DIR, $REPO…), so it never
# runs on its own.

# triage_gate: prints due <shortId,…> (at most 5, or one retry alone), none new, held (N new, ran M min
# ago), or unavailable (a state file did not parse, so nothing runs). Due is a `new-issue:<shortId>` key
# in platform-alerts.json that sentry-triage.json doesn't name yet, plus whatever sentry-triage.json
# itself says is owed: a `retry`, a legacy `tried` with no `attempts` (an attempt that never reached
# Sentry), or a `tried` with fewer than 3 attempts an hour old (a crashed run, which counts as that
# attempt). A retry needs no alert key. It runs alone: one heavy issue can't burn the attempts of the
# others. After those, oldest first, come the lasting issues of sentry-lasting.json (the platform step's,
# ignored once 2 hours old): one sentry-triage.json doesn't name, a regressed or escalating one whose
# final verdict is over 8 days old (Sentry keeps the substatus 7), a regressed one seen after its final
# verdict, an escalating one that reads `resolved` and was seen after it (neither when that verdict is
# itself a re-triage, `back`, or `dismissed`, a ticket dismissed on the desk: only the 8 days apply then),
# and an ongoing one whose final verdict is over 30 days old. A `gave-up` never comes back on its own.
triage_gate() {
  setopt local_options no_err_exit
  local alerts="$HOME_DIR/platform-alerts.json" triaged="$HOME_DIR/sentry-triage.json" lasting="$HOME_DIR/sentry-lasting.json" out ids count ran age
  # From files, never an argument: the state only grows. A missing file reads as empty
  [[ -s "$alerts" ]] || alerts=/dev/null
  [[ -s "$triaged" ]] || triaged=/dev/null
  [[ -s "$lasting" ]] || lasting=/dev/null
  # Only a short id's own characters: the ids reach the session's prompt
  out="$(jq -rn --slurpfile alerts "$alerts" --slurpfile triaged "$triaged" --slurpfile lasting "$lasting" '
    def obj: if length == 0 then {} elif length == 1 and (.[0] | type) == "object" then .[0]
      else error("not an object") end;
    def ago($s): now - $s | strftime("%Y-%m-%dT%H:%M:%SZ")[0:19];
    def final: (.verdict // "") | IN("bug", "transient", "noise", "resolved", "dismissed");
    ($alerts | obj) as $a | ($triaged | obj) as $done | ($lasting | obj) as $l
    | ago(3600) as $stale
    | ([$a | to_entries[] | (.key | capture("(^|:)new-issue:(?<id>[A-Z][A-Z0-9-]*)$")) as $m
        | {id: $m.id, at: (.value.at // "")}]
       | group_by(.id) | map(min_by(.at) | select(. as $e | $done[$e.id] == null) | . + {retry: false})) as $fresh
    | ([$done | to_entries[] | select((.value | type) == "object" and (.key | test("^[A-Z][A-Z0-9-]*$")))
        | select(.value.verdict == "retry"
            or (.value.verdict == "tried" and (.value.attempts == null
              or (.value.attempts < 3 and ((.value.at // "")[0:19]) < $stale))))
        | {id: .key, at: (.value.at // ""), retry: true}]) as $again
    # A stale file is a read that kept failing: its issues never come back from it
    | (if (($l.at // "") | type) == "string" and ($l.at // "")[0:19] >= ago(7200)
        and ($l.issues | type) == "object" then $l.issues else {} end) as $li
    | ([$li | to_entries[] | select((.key | test("^[A-Z][A-Z0-9-]*$")) and (.value | type) == "object")
        | .key as $id | select([$fresh[].id] | index($id) | not)
        | ($done[$id]) as $e
        | select($e == null or (($e | type) == "object" and ($e | final)
            and ((($e.at // "")[0:19]) < (if .value.reason == "ongoing" then ago(30 * 86400) else ago(8 * 86400) end)
              or (($e.back != true and $e.verdict != "dismissed") and (.value.reason == "regressed" or (.value.reason != "ongoing" and $e.verdict == "resolved"))
                and ((.value.lastSeen // "")[0:19]) > (($e.at // "")[0:19])))))
        | {id: $id, at: (.value.firstSeen // ""), retry: false}]) as $last
    | (($fresh + $again | sort_by(.at)) + ($last | sort_by(.at))) as $due
    | "\($due | length)\t\(if any($due[]; .retry) then [$due[] | select(.retry)][0].id
        else $due | map(.id)[:5] | join(",") end)"' 2>/dev/null)" ||
    { print "unavailable, a state file did not parse"; return 0; }
  count="${out%%$'\t'*}" ids="${out#*$'\t'}"
  [[ -n "$ids" ]] || { print "none new"; return 0; }
  ran="$(cat "$HOME_DIR/triage-ran-at" 2>/dev/null)"
  if [[ "$ran" == <-> ]]; then
    age=$(( $(date +%s) - ran ))
    if (( age < 3600 )); then print "held, $count new, ran $(( age / 60 )) min ago"; return 0; fi
  fi
  print "due $ids"
}

# triage_save [jq args…] <jq program>: rewrites sentry-triage.json through jq, by way of a temp file
triage_save() {
  local file="$HOME_DIR/sentry-triage.json"
  [[ -s "$file" ]] || print -r -- '{}' > "$file"
  jq "$@" "$file" > "$file.tmp" 2>/dev/null && mv -f "$file.tmp" "$file" || { rm -f "$file.tmp"; return 1; }
}

# triage_take_requests: under the run lock, turns each desk triage left by triage_request into a `retry`
# with no attempts spent and `desk: true`, checked again against sentry-triage.json as it is now. A
# request that no longer passes is dropped with a note; one that could not be written stays for the
# next run.
triage_take_requests() {
  setopt local_options no_err_exit null_glob
  local f id why
  for f in "$HOME_DIR"/triage-requests/*; do
    id="${f:t}"
    why="$(triage_request_check "$id")"
    if [[ "$why" == ok ]]; then
      triage_save --arg id "$id" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
        '((.[$id].verdict // "") | IN("bug", "transient", "noise", "resolved", "dismissed")) as $final
         | .[$id] = ({verdict: "retry", attempts: 0, desk: true, at: $at}
           + (if $final then {prev: (.[$id] | del(.prev)), back: true}
              else (if .[$id].prev != null then {prev: .[$id].prev} else {} end)
                + (if .[$id].back == true then {back: true} else {} end) end))' ||
        { note "warn: triage: desk request for $id not written to sentry-triage.json"; continue; }
      note "triage: $id queued from the desk"
    else
      note "triage: desk request for $id dropped: $why"
    fi
    rm -f "$f"
  done
  return 0
}

# triage_fetch <shortId,…> [dir]: reads the issues into triage-in/issues.json (or <dir>/issues.json, as
# sentry_wake_pass does so it never clobbers triage-in) with `cdwr agent sentry-issues`, under
# a deadline of its own (AGENT_QUEUE_TRIAGE_FETCH_DEADLINE, in seconds). Prints the result object
# { written, ok, failed } and returns 0; when the command failed or timed out it prints the reason and
# returns 1. The reason is never the command's own output, except a usage error that names a variable
# ("PLATFORM_SENTRY_AUTH_TOKEN not set"). The Sentry credentials are named on that command's line only:
# the session never holds them.
triage_fetch() {
  setopt local_options no_err_exit
  local ids="$1" deadline="${AGENT_QUEUE_TRIAGE_FETCH_DEADLINE:-120}" dir="${2:-$HOME_DIR/triage-in}" out="$HOME_DIR/triage-fetch.$$.json" err="$HOME_DIR/triage-fetch.$$.err" cpid watchdog rc msg
  mkdir -p "$dir"
  rm -f "$dir/issues.json"
  ( cd "$REPO" || exit 1
    PLATFORM_SENTRY_AUTH_TOKEN="${PLATFORM_SENTRY_AUTH_TOKEN:-}" \
      PLATFORM_SENTRY_ORG="${PLATFORM_SENTRY_ORG:-}" \
      exec node tools/cdwr/bin/cdwr.mjs agent sentry-issues --ids "$ids" --out "$dir/issues.json" --json ) > "$out" 2> "$err" </dev/null &
  cpid=$!
  ( sleep "$deadline"; kill -TERM $cpid 2>/dev/null ) </dev/null >/dev/null 2>&1 &
  watchdog=$!
  wait $cpid
  rc=$?
  kill $watchdog 2>/dev/null
  if (( rc == 0 )) && jq -ce 'select(.ok == true) | .result | objects | select((.ok | type) == "array" and (.failed | type) == "array")' "$out" 2>/dev/null; then
    rm -f "$out" "$err"
    return 0
  fi
  if (( rc > 128 )); then
    msg="timed out after ${deadline}s"
  else
    msg="$(jq -r '.error.message // empty' "$out" 2>/dev/null | head -n 1)"
    [[ -n "$msg" ]] || msg="$(head -n 1 "$err" 2>/dev/null)"
    [[ "$msg" =~ '^[A-Z][A-Z0-9_]*( and [A-Z][A-Z0-9_]*)?( is| are)? not set$' ]] || msg="the Sentry read command failed (rc $rc)"
  fi
  rm -f "$out" "$err"
  print -r -- "$msg"
  return 1
}

# triage_unstamp <shortId,…>: gives back the attempt this run charged each issue that has no verdict:
# one made for the first time is forgotten, unless the desk asked for it or it came back after a final
# verdict (`prev`, restored), and a later one goes back to `retry` one attempt lower.
triage_unstamp() {
  triage_save --arg ids "$1" \
    'reduce ($ids | split(",")[] | select(. != "")) as $id (.;
       if (.[$id].verdict | IN("tried", "retry", "gave-up") | not) then .
       elif (.[$id].attempts // 1) <= 1 and .[$id].desk != true then
         (if .[$id].prev != null then .[$id] = .[$id].prev else del(.[$id]) end)
       else .[$id] |= (.attempts -= 1 | .verdict = "retry" | del(.note)) end)'
}

# triage_miss <shortId> <reason>: an issue this run was given and has no verdict. It goes back as
# `retry` until its third attempt, then `gave-up`, which sends the one notice.
triage_miss() {
  local id="$1" reason="${2[1,160]}" n
  n="$(jq -r --arg id "$id" '.[$id].attempts // 1' "$HOME_DIR/sentry-triage.json" 2>/dev/null)" || n=1
  [[ "$n" == <-> ]] || n=1
  if (( n >= 3 )); then
    triage_save --arg id "$id" --arg r "$reason" '.[$id] += {verdict: "gave-up", note: $r}' ||
      { note "warn: triage: $id not marked gave-up in sentry-triage.json"
        triage_save --arg id "$id" '.[$id] += {verdict: "retry"}' || true
        return 0; }
    note "warn: triage: gave up on $id after 3 attempts: $reason"
    record warn "" "triage: gave up on $id after 3 attempts: $reason"
    notice action triage "Sentry triage gave up on $id after 3 attempts: $reason"
  else
    triage_save --arg id "$id" '.[$id] += {verdict: "retry"}' ||
      note "warn: triage: $id not marked retry in sentry-triage.json"
  fi
  return 0
}

# The Sentry triage session: files or comments on one `sentry` ticket per new or lasting production issue. It
# ends with one `TRIAGED <shortId> <verdict> COD-n` line per issue triaged.
triage_run() {
  local ids="$1" log result rc=0 spent="" outcome line id verdict ticket summary file why batch="" prev fetch_failed=0 per_issue=0
  local st closed
  local -a want given done_lines all skipped
  want=(${(s:,:)ids})
  run_kind=triage
  # Held by the plan's usage: nothing is stamped, the issues stay due for the next tick
  if usage_hold triage >/dev/null; then $USAGE_HOLD_NEW && note "triage: $USAGE_HOLD_REASON"; return 0; fi
  linear_ok || { note "triage: no Linear tools"; return 0; }
  cd "$REPO"
  to_main triaging
  log="$LOGS/$(date +%F_%H%M)-triage.log"
  result="${log%.log}.json"
  file="$HOME_DIR/triage-in/issues.json"
  note "triage: $ids → $log"
  # Stamped before the launch, the hour and each issue with one more attempt (a legacy `tried` with no
  # count already made one), so a crash can't loop on one. A lasting issue back after a final verdict
  # starts its attempts again and keeps that entry as `prev`, with its ticket, and is marked `back` so
  # the gate waits the 8 days before taking it again
  date +%s > "$HOME_DIR/triage-ran-at"
  triage_save --arg ids "$ids" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    'reduce ($ids | split(",")[]) as $id (.; ((.[$id].verdict // "") | IN("bug", "transient", "noise", "resolved", "dismissed")) as $final
       | .[$id] = ({at: $at, verdict: "tried",
         attempts: ((if $final then 0 else .[$id].attempts // (if .[$id].verdict == "tried" then 1 else 0 end) end) + 1)}
         + (if .[$id].desk == true then {desk: true} else {} end)
         + (if $final then {prev: (.[$id] | del(.prev)), back: true} elif .[$id].back == true then {back: true} else {} end)
         + (if $final then {} elif .[$id].prev != null then {prev: .[$id].prev} else {} end)))' ||
    { note "warn: triage: sentry-triage.json not written, not starting"; record warn "" "triage: sentry-triage.json not written"; return 0; }

  # The session has no Sentry tool and no credentials: the scheduler reads the issues. One that could
  # not be read is not given to it, and goes straight back for another attempt, unless Sentry could
  # not be read at all: that is not the issue's doing, and charges none
  all=("${want[@]}")
  summary="$(triage_fetch "$ids")" || { fetch_failed=1; batch="$summary"; summary=""; }
  if (( ! fetch_failed )); then
    [[ -n "$summary" ]] || summary='{"ok":[],"failed":[]}'
    given=(${(f)"$(jq -r '.ok[]' <<< "$summary" 2>/dev/null || true)"})
    if (( ! ${#given} )); then
      for id in $want; do
        why="$(jq -r --arg id "$id" '.issues[$id].error // empty' "$file" 2>/dev/null)" || why=""
        [[ -n "$batch" ]] || batch="$why"
        [[ "$why" =~ '^Sentry answered (401|403|429|5[0-9][0-9])$' || "$why" == *'could not be read'* ]] || { batch=""; per_issue=1; break; }
      done
    fi
  fi
  if [[ -n "$batch" ]]; then
    batch="${batch[1,160]}"
    triage_unstamp "$ids" || true
    note "warn: triage: could not read Sentry for $ids: $batch, no attempt charged"
    record warn "" "triage: could not read Sentry for $ids: $batch"
    prev="$(cat "$HOME_DIR/triage-fetch-failed" 2>/dev/null)" || prev=""
    print -r -- "$batch" > "$HOME_DIR/triage-fetch-failed"
    [[ "$prev" == "$batch" ]] || notice action triage "Sentry triage could not read Sentry: $batch"
    return 0
  fi
  rm -f "$HOME_DIR/triage-fetch-failed"
  for id in $want; do
    (( ${given[(Ie)$id]} )) && continue
    why="$(jq -r --arg id "$id" '.issues[$id].error // empty' "$file" 2>/dev/null)" || why=""
    triage_miss "$id" "${why:-the Sentry read failed}"
  done
  if (( ! ${#given} )); then
    note "warn: triage: nothing read from Sentry for $ids, not starting"
    record warn "" "triage: nothing read from Sentry for $ids"
    return 0
  fi
  want=("${given[@]}")

  # An issue Sentry already reads as resolved or ignored (an archived one included) gets no session: it
  # is recorded `resolved` in place of this run's attempt, with no ticket. One not written keeps its
  # attempt and stays out of the session too, which would give it no line
  for id in $want; do
    st="$(jq -r --arg id "$id" '.issues[$id].issue.status // empty' "$file" 2>/dev/null)" || st=""
    [[ "$st" == (resolved|ignored) ]] || continue
    want=("${(@)want:#$id}")
    if ! triage_save --arg id "$id" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg s "$st" \
      '.[$id] = ({at: $at, verdict: "resolved", status: $s} + (.[$id].prev.ticket // null | if . then {ticket: .} else {} end) + (if .[$id].back == true then {back: true} else {} end))'; then
      note "warn: triage: $id $st in Sentry, not written to sentry-triage.json"
      record warn "" "triage: $id $st in Sentry, not written to sentry-triage.json"
      continue
    fi
    skipped+=("$id")
    note "triage: $id skipped, $st in Sentry"
  done
  given=("${want[@]}")
  if (( ! ${#given} )); then
    (( ${#skipped} )) || return 0
    record triaged "" "triage: skipped, closed in Sentry: ${(j:,:)skipped}"
    # The hour goes back only when no issue of this run was charged an attempt
    (( ${#skipped} < ${#all} )) || rm -f "$HOME_DIR/triage-ran-at"
    return 0
  fi
  closed="${skipped:+; skipped, closed in Sentry: ${(j:,:)skipped}}"

  # Read-only on the repo, with no Bash and no Sentry tool: an issue's text could steer an update to
  # any issue in the org, so the scheduler reads Sentry into the file and Håkan resolves.
  ( "${claude_env[@]}" ENABLE_TOOL_SEARCH=false "${claude_launch[@]}" -p "/triage-sentry keys=${(j:,:)given} file=$file" \
    --model opus "${LINEAR_MCP_ARGS[@]}" \
    --settings '{"disabledMcpjsonServers":["linear","sentry"]}' \
    --disallowedTools mcp__linear mcp__sentry mcp__claude_ai_Sentry mcp__claude_ai_Supabase mcp__claude_ai_Claude_Docs \
      "Read(**/.env*)" "Read(//**/.claude.json)" "Read(//**/.cdwr/*.*)" "Read(//run/agent/**)" \
      "Read(/$HOME_DIR/linear.token*)" "Read(/$HOME_DIR/linear-app.env*)" \
      "Read(//proc/**)" "Read(//**/tools/cdwr/.env)" \
      "Bash(*force-push.sh*)" \
    --tools "Read,Grep,Glob,Skill" \
    --permission-mode dontAsk --permission-prompts none \
    --max-budget-usd "$TRIAGE_BUDGET_USD" --output-format json \
    --allowedTools Skill Read Grep Glob \
      "$L"__ListIssues "$L"__SearchEntities "$L"__RetrieveEntities "$L"__DescribeEntityTypes "$L"__ListIssueLabels \
      "$L"__UpdateIssue "$L"__CreateIssue "$L"__PostComment "$L"__EditComment
  ) > "$result" 2> "$log" || rc=$?

  run_outcome "a triage run" triage "$TRIAGE_BUDGET_USD" "$log" "$result" "$rc"

  # Read whatever the outcome: a run that stopped may have filed tickets first. Only the issues
  # this run was given count, each once
  while IFS= read -r line; do
    # `dismissed`: the issue's ticket was dismissed on the desk and the issue has not changed since
    [[ "$line" =~ '^TRIAGED ([A-Z][A-Z0-9-]*) (bug|transient|noise|dismissed) (COD-[0-9]+)$' ]] || continue
    id="${match[1]}" verdict="${match[2]}" ticket="${match[3]}"
    (( ${want[(Ie)$id]} )) || continue
    # A verdict not written stays untriaged, and says so
    if ! triage_save --arg id "$id" --arg v "$verdict" --arg t "$ticket" '.[$id] += {verdict: $v, ticket: $t} | del(.[$id].prev)'; then
      note "warn: triage: $id $verdict $ticket not written to sentry-triage.json"
      record warn "" "triage: $id $verdict $ticket not written to sentry-triage.json"
      continue
    fi
    want=("${(@)want:#$id}")
    done_lines+=("$id $verdict $ticket")
  done < <(jq -r '.result // empty' "$result" 2>/dev/null | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')

  case "$outcome" in
    # The hour and the attempt of every issue given this run, those that could not be read included,
    # go back, so they run after the reset. An issue with a verdict keeps it
    limited)
      rm -f "$HOME_DIR/triage-ran-at"
      triage_unstamp "${(j:,:)all}" || true
      return 0 ;;
  esac

  # Every issue still without a verdict was an attempt: the next one, or the last
  for id in $want; do
    case "$outcome" in
      cap) triage_miss "$id" "the session stopped at the budget, see $log" ;;
      failed) triage_miss "$id" "the session failed, see $log" ;;
      *) triage_miss "$id" "the session gave no verdict, see $log" ;;
    esac
  done
  case "$outcome" in cap|failed) return 0 ;; esac

  if (( ${#done_lines} )); then
    note "triage: ${(j:, :)done_lines}${want:+; untriaged ${(j:,:)want}}"
    record triaged "" "triage: ${(j:, :)done_lines}${want:+; untriaged ${(j:,:)want}}$closed$spent"
    notice info triage "Sentry triage: ${(j:, :)done_lines}${want:+. Not triaged: ${(j:,:)want}, see $log}${skipped:+. Skipped, closed in Sentry: ${(j:,:)skipped}}"
  else
    note "warn: triage: no verdict for ${(j:,:)given} (see $log)"
    record warn "" "triage: no verdict for ${(j:,:)given}, see $log$closed"
  fi
}
