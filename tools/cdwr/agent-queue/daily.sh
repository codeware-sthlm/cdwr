#!/bin/zsh
# Sourced by run.sh, after lib.sh, waits.sh, deploy-watch.sh, triage.sh and apply.sh: the daily runs
# (the suggest, devlog and review sessions, their gates, their queue_state lines and what the review
# reads). It uses run.sh's helpers (note, record, notice, linear, run_outcome, stamp_age, $HOME_DIR,
# $REPO…), so it never runs on its own.

# The Suggested line of queue_state: today's date and what happened
suggested_line() { print -r -- "$(date +%F) · $*" > "$HOME_DIR/suggested-line"; }
# The Devlog line of queue_state: the date and what happened
devlog_line() { print -r -- "$(date +%F) · $*" > "$HOME_DIR/devlog-line"; }
# The review line of queue_state: the date and what happened
review_line() { print -r -- "$(date +%F) · $*" > "$HOME_DIR/review-line"; }

# devlog_gate: prints due, done (next in N day(s)), not before HH:00, or off. It starts after
# SUGGEST_HOUR like the suggestion, on an idle tick the suggestion leaves.
devlog_gate() {
  setopt local_options no_err_exit
  local age hour
  if [[ "$DEVLOG_DAYS" != <-> || "$DEVLOG_DAYS" == 0 ]]; then print off; return 0; fi
  age="$(stamp_age "$HOME_DIR/devlog-ran-on")"
  if [[ -n "$age" ]] && (( age < DEVLOG_DAYS )); then print "done, next in $(( DEVLOG_DAYS - age )) day(s)"; return 0; fi
  hour=$(( 10#$(date +%H) ))
  if (( hour < SUGGEST_HOUR )); then printf 'not before %02d:00\n' "$SUGGEST_HOUR"; return 0; fi
  print due
}

# devlog_next: the devlog gate's answer as one JSON object for the desk:
# {state: due|done|early|off, next: YYYY-MM-DD|null, hour, text}. next is the stamp's date plus
# DEVLOG_DAYS when done, today when due or early, null when off.
devlog_next() {
  setopt local_options no_err_exit
  local text state next="" ran
  text="$(devlog_gate)"
  case "$text" in
    off) state=off ;;
    done*)
      state=done
      ran="$(cat "$HOME_DIR/devlog-ran-on" 2>/dev/null)"
      next="$(date -j -v+${DEVLOG_DAYS}d -f %F "$ran" +%F 2>/dev/null || date -d "$ran + $DEVLOG_DAYS days" +%F 2>/dev/null)" ;;
    "not before "*) state=early; next="$(date +%F)" ;;
    *) state=due; next="$(date +%F)" ;;
  esac
  jq -nc --arg state "$state" --arg next "$next" --arg hour "$SUGGEST_HOUR" --arg text "$text" \
    '{state: $state, next: ($next | if . == "" then null else . end), hour: ($hour | tonumber? // null), text: $text}'
}

# The daily suggestion: team COD tickets labelled agent-idea still open, minus those the queue
# has already taken up (any Agent-group label); five left means no new reel.
read -r -d '' IDEAS <<'GQL' || true
query {
  issues(first: 50, filter: {
    team: { key: { eq: "COD" } }
    state: { type: { nin: ["completed", "canceled", "duplicate"] } }
    labels: { some: { name: { eq: "agent-idea" } } }
  }) {
    pageInfo { hasNextPage }
    nodes { identifier labels { nodes { name } } }
  }
}
GQL

# The agent-idea tickets the queue's app created since a suggest run started: the run's own
read -r -d '' IDEAS_MADE <<'GQL' || true
query($since: DateTimeOrDuration!) {
  issues(first: 20, filter: {
    team: { key: { eq: "COD" } }
    creator: { isMe: { eq: true } }
    createdAt: { gte: $since }
    labels: { some: { name: { eq: "agent-idea" } } }
  }) {
    nodes { identifier title createdAt }
  }
}
GQL

# with_deadline <seconds> <tag> <command...>: runs the command, an executable, in a process group
# of its own; past the deadline the whole group gets TERM, then KILL 10 seconds on, and it counts as
# a failure. A hung step must not hold the tick. perl makes the group: a script can't set monitor
with_deadline() {
  local secs="$1" flag="$HOME_DIR/$2-timeout" cpid watchdog rc=0
  shift 2
  rm -f "$flag"
  perl -e 'setpgrp(0, 0); exec @ARGV or die "exec: $!\n"' -- "$@" &
  cpid=$!
  ( sleep "$secs" && { : > "$flag"; kill -TERM -- -$cpid; sleep 10; kill -KILL -- -$cpid; } 2>/dev/null ) >/dev/null 2>&1 &
  watchdog=$!
  wait $cpid || rc=$?
  pkill -P $watchdog 2>/dev/null; kill $watchdog 2>/dev/null
  [[ -e "$flag" ]] && rc=1
  rm -f "$flag"
  return $rc
}

# suggest_gate: prints due (open <n>), done today, not before HH:00, skipped, <n> ideas open
# (five or more undecided), unavailable (Linear did not answer, so nothing runs), or off.
suggest_gate() {
  setopt local_options no_err_exit
  local age open hour ideas
  if [[ "$SUGGEST_DAYS" != <-> || "$SUGGEST_DAYS" == 0 ]]; then print off; return 0; fi
  age="$(stamp_age "$HOME_DIR/suggest-ran-on")"
  if [[ -n "$age" ]] && (( age < SUGGEST_DAYS )); then print "done today"; return 0; fi
  hour=$(( 10#$(date +%H) ))
  if (( hour < SUGGEST_HOUR )); then printf 'not before %02d:00\n' "$SUGGEST_HOUR"; return 0; fi
  ideas="$(linear "$IDEAS" 2>/dev/null)" && jq -e '.data.issues.nodes' >/dev/null 2>&1 <<<"$ideas" ||
    { print "unavailable, Linear did not answer"; return 0; }
  # Away from stdout: the gate is read through $(...), which record's detached telemetry would hold open
  page_check suggest "the agent-idea tickets" <<<"$ideas" >/dev/null
  open="$(jq -r '
    [.data.issues.nodes[]
     | select([.labels.nodes[].name | IN("agent:ready","agent:planned","agent:working","agent:needs-input","agent:review")] | any | not)
     | .identifier] | length' <<<"$ideas" 2>/dev/null)"
  open="${open:-0}"
  if (( open >= 5 )); then print "skipped, $open ideas open"; return 0; fi
  print "due (open $open)"
}

# review_gate: prints requested (a desk click, which beats the schedule and the hour), due, ran today,
# done (next in N day(s)), not before HH:00, or off. It starts after SUGGEST_HOUR like the suggestion,
# on an idle tick the suggestion leaves.
review_gate() {
  setopt local_options no_err_exit
  local age hour
  if [[ -e "$HOME_DIR/review-requested" ]]; then print requested; return 0; fi
  if [[ "$REVIEW_DAYS" != <-> || "$REVIEW_DAYS" == 0 ]]; then print off; return 0; fi
  age="$(stamp_age "$HOME_DIR/review-ran-on")"
  if [[ -n "$age" ]] && (( age < REVIEW_DAYS )); then
    if (( age == 0 )); then print "ran today"; else print "done, next in $(( REVIEW_DAYS - age )) day(s)"; fi
    return 0
  fi
  hour=$(( 10#$(date +%H) ))
  if (( hour < SUGGEST_HOUR )); then printf 'not before %02d:00\n' "$SUGGEST_HOUR"; return 0; fi
  print due
}

# review_own_line: the newest review's time and own list as compact JSON, the list cut to its since
# and count; `none` before the first review, `off` without telemetry and `unread` when the read
# failed. For --check, which writes no log: the read runs without `note`.
review_own_line() {
  setopt local_options no_err_exit
  local rows
  telemetry_on || { print off; return 0; }
  rows="$(unfunction note 2>/dev/null; supabase_select_checked reviews "select=at,own&order=at.desc&limit=1" 2>/dev/null)" ||
    { print unread; return 0; }
  jq -r 'if length == 0 then "none"
    else .[0] | {at, own: (.own | if . == null then null else {since, count: (.items | length)} end)} | tojson end' <<<"$rows" 2>/dev/null ||
    print unread
}

# The once-a-day suggest session, a reel of up to five ideas: read-only like the planning run, plus a
# taste file in memory and the reel directory. It ends with `SUGGESTED COD-n <title>`, one per idea,
# or `nothing today`. The session renders the reel's images itself; they are stored here, after it.
suggest_run() {
  local open="$1" log result rc=0 spent="" outcome id title line reel noun count=0 since made made_ok=0 tickets
  local -a lines ids
  local -A seen
  local S=mcp__claude_ai_Sentry
  run_kind=suggest
  linear_ok || { suggested_line "no Linear tools"; return 0; }
  cd "$REPO"
  to_main suggesting
  log="$LOGS/$(date +%F_%H%M)-suggest.log"
  result="${log%.log}.json"
  reel="${log%-suggest.log}-reel"
  # In the container the session is another user, who renders into the reel: a dir in the queue
  # group's setgid, sticky reels dir (the entrypoint makes it). mktemp makes a new dir under a name
  # nobody can plant beforehand, so a planted symlink is never followed, and the sticky bit keeps
  # the session from swapping it after
  [[ "${AGENT_QUEUE_HOST:-}" == container ]] && reel="$HOME_DIR/reels/${${log:t}%-suggest.log}"
  reel="$(mktemp -d "$reel.XXXXXX")" || { note "warn: suggest: no reel folder"; suggested_line "no reel folder"; return 0; }
  chmod 2770 "$reel"
  note "suggest: $open ideas open → $log"
  # Stamped as soon as it starts, so a crash can't run it twice in a day
  date +%F > "$HOME_DIR/suggest-ran-on"
  since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  # The session's render serves this build and never builds: in the container it can't write the
  # checkout. Cached, so mostly instant; without it a story-based card renders no before
  with_deadline 900 suggest-storybook pnpm exec nx run storybook:build-storybook >> "$log" 2>&1 </dev/null ||
    note "warn: suggest: Storybook did not build, story cards render no before (see $log)"

  # Tool search would defer the Linear tools behind ToolSearch, which --tools leaves out.
  # The memory rules start with `//`: one leading slash is project-relative, two anchor at the root.
  # In a subshell: the App token is minted fresh for this run and reaches only this claude
  ( gh_identity_or_note
  "${claude_env[@]}" ENABLE_TOOL_SEARCH=false "${claude_launch[@]}" -p "/suggest-improvement open=$open reel=$reel memory=${MEMORY_DIR:-none} runs=$RUNS" \
    --model opus "${LINEAR_MCP_ARGS[@]}" \
    --settings '{"disabledMcpjsonServers":["linear","sentry"]}' \
    --disallowedTools mcp__linear mcp__sentry mcp__claude_ai_Supabase mcp__claude_ai_Claude_Docs "Bash(*force-push.sh*)" \
    --tools "Read,Grep,Glob,Skill,Bash,Write,Edit" \
    --permission-mode dontAsk --permission-prompts none \
    --max-budget-usd "$SUGGEST_BUDGET_USD" --output-format json \
    --allowedTools Skill Read Grep Glob \
      "$L"__list_issues "$L"__get_issue "$L"__list_comments "$L"__list_issue_labels "$L"__save_issue \
      "$S"__find_organizations "$S"__find_projects "$S"__search_issues "$S"__get_sentry_resource \
      "Bash(git log --since=30.days --name-only --format=)" "Bash(git log --since=30.days --grep=fix --name-only --format=)" "Bash(gh pr list *)" "Bash(gh pr view *)" "Bash(tools/cdwr/agent-queue/gh-review.sh threads *)" "Bash(node tools/cdwr/bin/cdwr.mjs agent usage*)" \
      "Bash(node tools/cdwr/bin/cdwr.mjs agent shots --reel $reel --render --yes --json)" \
      ${MEMORY_DIR:+"Write(/$MEMORY_DIR/feedback_suggestion_taste.md)"} ${MEMORY_DIR:+"Edit(/$MEMORY_DIR/feedback_suggestion_taste.md)"} \
      "Write(/$reel/**)" "Edit(/$reel/**)"
  ) > "$result" 2>> "$log" || rc=$?

  run_outcome "a suggest run" suggest "$SUGGEST_BUDGET_USD" "$log" "$result" "$rc"
  case "$outcome" in
    # Never ran: the day's stamp goes back, so it runs after the reset
    limited) rm -f "$HOME_DIR/suggest-ran-on"; rmdir "$reel" 2>/dev/null; suggested_line "session limit, runs after the reset"; return 0 ;;
  esac

  # The tickets the run made come from Linear, not from what the session says: a capped run has no
  # result text, and the store trusts no id the session names. Its SUGGESTED lines, read anywhere in
  # the result, stand in only when Linear does not answer, and then nothing is stored
  made="$(linear "$IDEAS_MADE" "$(jq -nc --arg s "$since" '{since: $s}')" 2>/dev/null)" &&
    jq -e '.data.issues.nodes' >/dev/null 2>&1 <<<"$made" && made_ok=1
  if (( made_ok )); then
    # At most the reel's top-up, oldest first: another run of the app may label one later
    ids=("${(@f)$(jq -r --argjson n $(( open < 5 ? 5 - open : 0 )) \
      '.data.issues.nodes | sort_by(.createdAt) | .[:$n][] | "\(.identifier) \(.title)"' <<<"$made")}")
  else
    note "warn: suggest: Linear did not list the run's tickets, its own lines are recorded and nothing is stored"
    ids=("${(@f)$(jq -r '.result // empty' "$result" 2>/dev/null | sed -n 's/^[[:space:]`]*SUGGESTED \(COD-[0-9][0-9]*.*\)$/\1/p')}")
  fi
  lines=("${(@f)$(jq -r '.result // empty' "$result" 2>/dev/null | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')}")
  line=""; (( ${lines[(Ie)nothing today]} )) && line="nothing today"
  # A failed run's cost is on its failed row already
  [[ "$outcome" == failed ]] && spent=""
  for id in "${ids[@]}"; do
    title="${id#* }"; id="${id%% *}"
    [[ "$title" == "$id" ]] && title=""
    # The skill's `COD-1234 <the ticket title>` template is no idea, and a ticket counts once
    [[ "$id" == COD-<-> && "$title" != '<the ticket title>' && -z "${seen[$id]:-}" ]] || continue
    seen[$id]=1
    note "suggested: $id $title"
    # The cost goes on the first row only, so it is counted once
    if (( count == 0 )); then record suggested "$id" "$title$spent"; else record suggested "$id" "$title"; fi
    (( ++count ))
  done
  if (( count > 0 )); then
    # The tickets stand whether or not the reel is stored
    if (( ! made_ok )) || ! telemetry_on; then
      :
    elif [[ -e "$reel/reel.json" ]]; then
      # The session rendered the images (its --render rule); this side holds the service key, so it
      # only stores, and only the cards of the tickets Linear listed: no mockup runs here, and only
      # regular PNG files are uploaded. A side without its image is no failure
      tickets="${(j:,:)${(@ok)seen}}"
      # The key is no exported variable (telemetry.sh): exported in a subshell only, so it reaches the
      # store's environment and never an argument list
      if ( export AGENT_SUPABASE_URL AGENT_SUPABASE_SERVICE_KEY
        with_deadline 900 suggest-shots node tools/cdwr/bin/cdwr.mjs agent shots --reel "$reel" --store --tickets "$tickets" --yes --json
      ) > "${log%.log}-store.json" 2>> "$log" </dev/null; then
        :
      elif jq -e '.ok == false and (.result.cards | type) == "number"' "${log%.log}-store.json" >/dev/null 2>&1; then
        note "suggest: reel stored, some images missing (see ${log%.log}-store.json)"
      else
        note "warn: suggest: shots failed (see $log)"
        record warn "" "suggest: shots failed, see $log"
      fi
    else
      note "warn: suggest: no reel.json (see $log)"
      record warn "" "suggest: no reel.json, see $log"
    fi
    noun=ideas; (( count == 1 )) && noun=idea
    notice action suggest "Agent reel: $count $noun. Accept with agent:ready, or cancel with one word."
    case "$outcome" in
      failed) suggested_line "$count $noun, then claude failed" ;;
      cap) suggested_line "$count $noun, then stopped at the budget" ;;
      *) suggested_line "$count $noun" ;;
    esac
  elif [[ "$outcome" == failed ]]; then
    suggested_line "failed"
  elif [[ "$outcome" == cap ]]; then
    suggested_line "stopped at the budget"
  elif [[ "$line" == "nothing today" ]]; then
    note "suggest: nothing today"
    record nothing "" "suggest: nothing today$spent"
    suggested_line "nothing today"
  else
    note "warn: suggest: no verdict (see $log)"
    record warn "" "suggest: no verdict, see $log"
    suggested_line "no verdict"
  fi
  # An idea-less run leaves its reel directory empty; rmdir keeps one that holds files
  rmdir "$reel" 2>/dev/null
  return 0
}

# The once-a-week devlog session: reads the merged pull requests and drafts at most two posts in the cms.
# It ends with one or more `DRAFTED <post id> <title>` lines, `nothing this week` or `failed: <line>`.
devlog_run() {
  local log result rc=0 spent="" outcome line id title count=0 verdict verdicts
  run_kind=devlog
  linear_ok || { devlog_line "no Linear tools"; return 0; }
  cd "$REPO"
  to_main devlogging
  log="$LOGS/$(date +%F_%H%M)-devlog.log"
  result="${log%.log}.json"
  note "devlog: → $log"
  # Stamped as soon as it starts, so a crash can't run it twice in a week
  date +%F > "$HOME_DIR/devlog-ran-on"
  mkdir -p "$HOME_DIR/devlog-drafts"

  # Same shape as the suggest call; the draft files go under devlog-drafts, written with `//` roots.
  ( gh_identity_or_note
  "${claude_env[@]}" ENABLE_TOOL_SEARCH=false "${claude_launch[@]}" -p "/devlog-draft home=$HOME_DIR" \
    --model opus "${LINEAR_MCP_ARGS[@]}" \
    --settings '{"disabledMcpjsonServers":["linear","sentry"]}' \
    --disallowedTools mcp__linear mcp__sentry mcp__claude_ai_Sentry mcp__claude_ai_Supabase mcp__claude_ai_Claude_Docs "Bash(*force-push.sh*)" \
    --tools "Read,Grep,Glob,Skill,Bash,Write,Edit" \
    --permission-mode dontAsk --permission-prompts none \
    --max-budget-usd "$DEVLOG_BUDGET_USD" --output-format json \
    --allowedTools Skill Read Grep Glob "$L"__get_issue "$L"__list_comments \
      "Bash(gh pr list *)" "Bash(gh pr view *)" "Bash(tools/cdwr/agent-queue/devlog.sh covered*)" "Bash(tools/cdwr/agent-queue/devlog.sh draft *)" \
      "Write(/$HOME_DIR/devlog-drafts/**)" "Edit(/$HOME_DIR/devlog-drafts/**)"
  ) > "$result" 2> "$log" || rc=$?

  run_outcome "a devlog run" devlog "$DEVLOG_BUDGET_USD" "$log" "$result" "$rc"
  # A cap leaves no result to read. A failed exit may still have drafted: its lines are read below.
  # A limited run never ran: the week's stamp goes back, so it runs after the reset
  if [[ "$outcome" == limited ]]; then rm -f "$HOME_DIR/devlog-ran-on"; devlog_line "session limit, runs after the reset"; return 0; fi
  if [[ "$outcome" == cap ]]; then devlog_line "stopped at the budget"; return 0; fi

  # Only verdict lines count, so a code fence or blank lines around them do not matter. Every
  # draft is recorded before a trailing failure: the cms holds the post whether or not the
  # second one broke, and Håkan has to hear about it either way
  verdicts="$(jq -r '.result // empty' "$result" 2>/dev/null | sed 's/^[[:space:]]*//;s/[[:space:]]*$//' |
    grep -E '^(DRAFTED .+|nothing this week|failed: .+)$' || true)"
  while IFS= read -r line; do
    [[ "$line" == "DRAFTED "* ]] || continue
    verdict="${line#DRAFTED }"
    id="${verdict%% *}"; title="${verdict#* }"
    [[ "$title" == "$verdict" ]] && title=""
    note "devlog: drafted $id $title"
    record drafted "$id" "$title$spent"
    notice action devlog "Devlog draft: ${title:-post $id}. Publish or delete it in the admin."
    (( ++count ))
  done <<<"$verdicts"
  line="$(print -r -- "$verdicts" | tail -n 1)"
  if [[ "$outcome" == failed ]]; then
    if (( count > 0 )); then devlog_line "$count draft(s), then claude failed"; else devlog_line "failed"; fi
  elif [[ "$line" == "failed: "* ]]; then
    note "fail: devlog: $line"
    record failed "" "devlog: ${line#failed: }$spent"
    notice action devlog "Devlog: ${line#failed: }"
    if (( count > 0 )); then devlog_line "$count draft(s), failed: ${line#failed: }"; else devlog_line "failed: ${line#failed: }"; fi
  elif (( count > 0 )); then
    devlog_line "$count draft(s)"
  elif [[ "$line" == "nothing this week" ]]; then
    note "devlog: nothing this week"
    record nothing "" "devlog: nothing this week$spent"
    devlog_line "nothing this week"
  else
    note "warn: devlog: no verdict (see $log)"
    record warn "" "devlog: no verdict, see $log"
    devlog_line "no verdict"
  fi
}

# own_read <file>: the own_actions rows received after the newest review that listed them (its
# own.until, else 24 hours ago), written to <file> as { since, until, items }. until is the newest
# received_at, the database's clock, so the next review starts exactly where this one ended and a
# row sent late is listed once; a review that stored own null skips nothing. False when a read
# failed: the review then stores own null.
own_read() {
  setopt local_options no_err_exit
  local prev since rows
  prev="$(supabase_select_checked reviews "own=not.is.null&select=own&order=at.desc&limit=1")" || return 1
  since="$(jq -r '.[0].own.until // empty' <<<"$prev" 2>/dev/null)"
  [[ -n "$since" ]] || since="$(TZ=UTC date -v-1d +%FT%TZ 2>/dev/null || TZ=UTC date -d '1 day ago' +%FT%TZ 2>/dev/null)"
  rows="$(supabase_select_checked own_actions "received_at=gt.${since//+/%2B}&order=received_at.asc&limit=1000")" || return 1
  jq -nc --arg since "$since" --argjson rows "$rows" '{since: $since,
    until: ([$rows[].received_at] | max // $since),
    items: ([$rows[] | {at, kind, ticket, pr, title, target, result, reason}] | sort_by(.at))}' > "$1"
}
# flow_pages <table> <filter> <key> <file>: every row of <table> that matches <filter>, written to
# <file> as one array. PostgREST caps a reply whatever the limit says, so it reads pages of 1000 until
# one is short, ordered by start, ticket and <key> so no row lands on two pages or none. More than 20
# full pages is a failure. False when a page failed: <file> is then absent.
flow_pages() {
  setopt local_options no_err_exit
  local page offset rows count rc
  local -a parts=()
  rm -f "$4"
  for (( page = 0; page <= 20; page++ )); do
    offset=$(( page * 1000 ))
    rows="$(supabase_select_checked "$1" "$2&order=started_at.asc,ticket.asc,$3.asc&limit=1000&offset=$offset")" || { rm -f "${parts[@]}"; return 1; }
    print -r -- "$rows" > "$4.p$page.tmp"
    parts+=("$4.p$page.tmp")
    count="$(jq 'length' "$4.p$page.tmp" 2>/dev/null)" || { rm -f "${parts[@]}"; return 1; }
    # A 21st page is read only to tell exactly 20 full pages from more
    (( page == 20 && count > 0 )) && break
    if (( count < 1000 )); then
      jq -s 'add // []' "${parts[@]}" > "$4.tmp" && mv -f "$4.tmp" "$4"
      rc=$?
      rm -f "${parts[@]}" "$4.tmp"
      return $rc
    fi
  done
  rm -f "${parts[@]}"
  return 1
}
# flow_read <file>: where tickets spent the last 28 days, written to <file> as the flow numbers
# (watch.jq flow_numbers) from the flow_segments and flow_waits views: the rows that overlap the
# window, or are open. A finished ticket's last row stays open for ever, so only an open row in a
# phase that starts a stay counts. False when a read failed or telemetry is off: the file is then absent.
flow_read() {
  setopt local_options no_err_exit
  local since now s
  since="$(TZ=UTC date -v-28d +%FT%TZ 2>/dev/null || TZ=UTC date -d '28 days ago' +%FT%TZ 2>/dev/null)"
  s="${since//+/%2B}"
  now="$(TZ=UTC date +%FT%TZ)"
  rm -f "$1"
  # The rows go through files, never into the program
  flow_pages flow_segments "or=(started_at.gte.${s},ended_at.gte.${s},and(ended_at.is.null,phase.not.in.(done,closed,left)))" phase "$1.segments.tmp" || { rm -f "$1.segments.tmp"; return 1; }
  flow_pages flow_waits "or=(started_at.gte.${s},ended_at.gte.${s},ended_at.is.null)" reason "$1.waits.tmp" || { rm -f "$1.segments.tmp" "$1.waits.tmp"; return 1; }
  watch -n --arg now "$now" --slurpfile segs "$1.segments.tmp" --slurpfile waits "$1.waits.tmp" \
    'include "watch"; flow_numbers($segs[0]; $waits[0]; $now)' > "$1.tmp"
  local rc=$?
  rm -f "$1.segments.tmp" "$1.waits.tmp"
  [[ $rc -eq 0 && -s "$1.tmp" ]] && mv -f "$1.tmp" "$1" && return 0
  rm -f "$1.tmp"
  return 1
}
# The daily notice of what the queue did on its own, once a review is stored (watch.jq own_notice).
# An action notice, so the dial's info level never drops it: it is the audit in place of Håkan's approval.
review_notice() {
  local msg
  msg="$(watch -r --arg desk "${AGENT_DESK_URL:-}" 'include "watch"; include "guard"; own_notice($desk)' <<<"$1")"
  [[ -n "$msg" ]] || { note "warn: review: no daily notice$(watch_err)"; return 0; }
  note "review: notice: $msg"
  notice action review "$msg"
}

# The daily backlog review: reads the queue view the run just wrote (tree and audit candidates) and
# the last 90 days of dismissals, each with the finding it names, and writes its brief, actions and
# findings to review-out/review-out.json: a dir of its own, which the container makes writable for
# the session user, while the files this user writes stay in the queue home.
# It ends with `REVIEWED <n> actions` or `failed: <line>`. `cdwr agent review-check` validates the
# file and prints the reviews row; nothing is stored for a file it refuses.
review_run() {
  local log result rc=0 spent="" outcome line cost row out_json issue n since own_file flow_file
  local -a own_args=()
  local out="$HOME_DIR/review-out/review-out.json" model=opus requested=false
  run_kind=review
  [[ -e "$HOME_DIR/review-requested" ]] && requested=true
  linear_ok || { review_line "no Linear tools"; return 0; }
  cd "$REPO"
  to_main reviewing
  log="$LOGS/$(date +%F_%H%M)-review.log"
  result="${log%.log}.json"
  note "review: → $log"
  # Stamped as soon as it starts, so a crash can't run it twice in a day. review-ran-at is the
  # desk command's one-hour limit. The request is consumed here, a stale result removed.
  date +%F > "$HOME_DIR/review-ran-on"
  date +%s > "$HOME_DIR/review-ran-at"
  mkdir -p "${out:h}"
  rm -f "$HOME_DIR/review-requested" "$out"

  if [[ -n "$queue_view" ]]; then print -r -- "$queue_view" > "$HOME_DIR/review-view.json"
  elif [[ -s "$HOME_DIR/queue-view.json" ]]; then cp "$HOME_DIR/queue-view.json" "$HOME_DIR/review-view.json"
  else
    note "warn: review: no queue view"; record warn "" "review: no queue view"
    review_line "failed: no queue view"; return 0
  fi
  # Dismissals hold for 90 days, as the desk reads them. Each goes to the session with the stored
  # finding it names (ticket, kind, key, fix), found in the reviews of the same window; the rows go
  # through files, never arguments.
  since="$(TZ=UTC date -v-90d +%F 2>/dev/null || TZ=UTC date -d "90 days ago" +%F 2>/dev/null)"
  supabase_select review_dismissals "at=gte.$since&order=at.desc" > "$HOME_DIR/review-dismissals.tmp" ||
    print -r -- '[]' > "$HOME_DIR/review-dismissals.tmp"
  supabase_select reviews "at=gte.$since&select=findings" > "$HOME_DIR/review-findings.tmp" ||
    print -r -- '[]' > "$HOME_DIR/review-findings.tmp"
  jq --slurpfile reviews "$HOME_DIR/review-findings.tmp" '
      ([$reviews[0][]? | .findings[]? | objects] | INDEX(.id)) as $found
      | [.[] | . as $d | ($found[$d.finding_id] // {}) as $f
        | {finding_id: $d.finding_id, at: $d.at, note: $d.note}
          + ($f | {ticket, kind, key, fix} | with_entries(select(.value != null)))]' \
    "$HOME_DIR/review-dismissals.tmp" > "$HOME_DIR/review-dismissed.json" 2>/dev/null ||
    print -r -- '[]' > "$HOME_DIR/review-dismissed.json"
  rm -f "$HOME_DIR/review-dismissals.tmp" "$HOME_DIR/review-findings.tmp"

  # Where the time went, from the flow views: a read that failed tells the session so
  flow_file="$HOME_DIR/review-flow.json"
  flow_read "$flow_file" || { flow_file=none; note "warn: review: flow not read"; }

  # Same shape as the suggest call; it writes only the out file and its taste file in memory.
  ( gh_identity_or_note
  "${claude_env[@]}" ENABLE_TOOL_SEARCH=false "${claude_launch[@]}" -p "/review-backlog memory=${MEMORY_DIR:-none} view=$HOME_DIR/review-view.json dismissed=$HOME_DIR/review-dismissed.json flow=$flow_file out=$out" \
    --model "$model" "${LINEAR_MCP_ARGS[@]}" \
    --settings '{"disabledMcpjsonServers":["linear","sentry"]}' \
    --disallowedTools mcp__linear mcp__sentry mcp__claude_ai_Sentry mcp__claude_ai_Supabase mcp__claude_ai_Claude_Docs \
      "Read(**/.env*)" "Read(//**/.claude.json)" "Read(//**/.cdwr/*.*)" "Read(//run/agent/**)" \
      "Read(/$HOME_DIR/linear.token*)" "Read(/$HOME_DIR/linear-app.env*)" \
      "Bash(*/run/agent/*)" "Bash(*linear.token*)" "Bash(*linear-app.env*)" "Bash(*security find-generic-password*)" "Bash(*AGENT_QUEUE_LINEAR*)" \
      "Bash(*force-push.sh*)" \
    --tools "Read,Grep,Glob,Skill,Bash,Write,Edit" \
    --permission-mode dontAsk --permission-prompts none \
    --max-budget-usd "$REVIEW_BUDGET_USD" --output-format json \
    --allowedTools Skill Read Grep Glob \
      "$L"__list_issues "$L"__get_issue "$L"__list_comments "$L"__list_issue_labels \
      "Bash(git log --since=60.days --oneline)" "Bash(gh pr list *)" "Bash(gh pr view *)" "Bash(tools/cdwr/agent-queue/gh-review.sh threads *)" \
      "Write(/$out)" "Edit(/$out)" \
      ${MEMORY_DIR:+"Write(/$MEMORY_DIR/feedback_review_taste.md)"} ${MEMORY_DIR:+"Edit(/$MEMORY_DIR/feedback_review_taste.md)"}
  ) > "$result" 2> "$log" || rc=$?

  run_outcome "a review run" review "$REVIEW_BUDGET_USD" "$log" "$result" "$rc"
  case "$outcome" in
    # Never ran: the stamps and a desk request go back, so it runs after the reset
    limited)
      rm -f "$HOME_DIR/review-ran-on" "$HOME_DIR/review-ran-at"
      $requested && : > "$HOME_DIR/review-requested"
      review_line "session limit, runs after the reset"; return 0 ;;
    cap) review_line "stopped at the budget"; return 0 ;;
    failed) review_line "failed"; return 0 ;;
  esac

  line="$(jq -r '.result // empty' "$result" 2>/dev/null | sed 's/^[[:space:]]*//;s/[[:space:]]*$//' |
    grep -E '^(REVIEWED [0-9]+ actions?|failed: .+)$' | tail -n 1 || true)"
  # The session writes the file as another user, in a dir any session can change: it is moved into
  # the queue home first (a rename moves a link, never what it points to) and read there, only as a
  # plain file, so nothing can swap it between the check and the read
  local got="$HOME_DIR/review-in.json"
  rm -f "$got"
  [[ "$line" == "REVIEWED "* ]] && { mv -f "$out" "$got" 2>/dev/null || true; }
  if [[ "$line" == "REVIEWED "* && ( -L "$got" || ! -f "$got" ) ]]; then
    note "warn: review: the out file is not a plain file (see $log)"
    record warn "" "review: the out file is not a plain file"
    review_line "failed: the out file is not a plain file"
  elif [[ "$line" == "REVIEWED "* ]]; then
    n="${${line#REVIEWED }%% *}"
    cost="$(jq -r '.total_cost_usd // empty' "$result" 2>/dev/null || true)"
    [[ "$cost" == <->(|.<->) ]] || cost=0
    # What the queue did on its own goes to the row by code, never through the session
    own_file="$HOME_DIR/review-own.json"
    rm -f "$own_file"
    own_read "$own_file" || { own_file=""; note "warn: review: own_actions not read"; }
    # An array: zsh passes an unquoted conditional expansion as one word, so --own would never parse
    [[ -n "$own_file" ]] && own_args=(--own "$own_file")
    # With --json the check prints {"ok":true,"result":<row>}, or {"ok":false,"error":{"message":"failed: …"}}
    out_json="$(node "$REPO/tools/cdwr/bin/cdwr.mjs" agent review-check "$got" --host "$(telemetry_host)" --cost "$cost" --model "$model" \
      "${own_args[@]}" --json 2>> "$log" </dev/null || true)"
    if [[ -n "$out_json" ]] && row="$(jq -ce 'select(.ok == true) | .result | objects' <<<"$out_json" 2>/dev/null)"; then
      if ! supabase_insert_checked reviews "$row"; then
        note "warn: review: not stored (see $log)"
        record warn "" "review: not stored"
        review_line "failed: not stored"
        return 0
      fi
      # supabase_insert_checked stores nothing without telemetry, and then there is nothing to tell
      telemetry_on && review_notice "$row"
      note "review: $n action(s)"
      record nothing "" "review: $n action(s)$spent"
      review_line "ran $(date +%H:%M), $n actions, \$$(printf '%.2f' "$cost")"
      return 0
    fi
    issue="$(jq -r '.error.message // empty' <<<"$out_json" 2>/dev/null || true)"
    issue="${${issue#failed: }:-review-check printed no row}"
    note "warn: review: $issue (see $log)"
    record warn "" "review: $issue"
    review_line "failed: $issue"
  elif [[ "$line" == "failed: "* ]]; then
    note "fail: review: $line"
    record warn "" "review: ${line#failed: }$spent"
    review_line "failed: ${line#failed: }"
  else
    note "warn: review: no verdict (see $log)"
    record warn "" "review: no verdict, see $log"
    review_line "no verdict"
  fi
}
