#!/bin/zsh
# Sourced by run.sh, after lib.sh, waits.sh, deploy-watch.sh, triage.sh and apply.sh: the daily runs
# (the suggest, devlog and review sessions, their gates, their queue_state lines and what the review
# reads). It uses run.sh's helpers (note, record, notice, linear, run_outcome, stamp_age, $HOME_DIR,
# $REPO…) and desk.sh's draft helpers (refine_read, draft_*, DRAFT_READ, DRAFT_COMMENT), so it never
# runs on its own.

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

# refine_gate: prints due, done (next in N day(s)), held until HH:MM, not before HH:00, or off. It
# starts after SUGGEST_HOUR like the devlog, on an idle tick the review and the devlog leave. A run
# that failed before its session started holds it for 6 hours (refine_hold), so it doesn't retry each tick.
refine_gate() {
  setopt local_options no_err_exit
  local age hour held
  if [[ "$REFINE_DAYS" != <-> || "$REFINE_DAYS" == 0 ]]; then print off; return 0; fi
  age="$(stamp_age "$HOME_DIR/refine-ran-on")"
  if [[ -n "$age" ]] && (( age < REFINE_DAYS )); then print "done, next in $(( REFINE_DAYS - age )) day(s)"; return 0; fi
  held="$(cat "$HOME_DIR/refine-held-until" 2>/dev/null)"
  if [[ "$held" == <-> ]] && (( held > $(date +%s) )); then
    print "held until $(date -d "@$held" +%H:%M 2>/dev/null || date -r "$held" +%H:%M)"; return 0
  fi
  hour=$(( 10#$(date +%H) ))
  if (( hour < SUGGEST_HOUR )); then printf 'not before %02d:00\n' "$SUGGEST_HOUR"; return 0; fi
  print due
}

# The daily suggestion: team COD tickets labelled agent-idea still open, minus those the queue
# has already taken up (any Agent-group label). The gate counts them per lane against the lane's quota;
# first: 250 holds the whole backlog of ideas, hasNextPage says when it does not.
read -r -d '' IDEAS <<'GQL' || true
query {
  issues(first: 250, filter: {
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

# The weekly refinement sweep's bulk read: every open COD ticket with the facts nobody judges
# (watch.jq refine_tickets), a page of 100 at a time (refine_tickets pages through it).
read -r -d '' REFINE_TICKETS <<'GQL' || true
query($after: String) {
  issues(first: 100, after: $after, filter: {
    team: { key: { eq: "COD" } }
    state: { type: { nin: ["completed", "canceled", "duplicate"] } }
  }) {
    pageInfo { hasNextPage endCursor }
    nodes {
      identifier title priority updatedAt
      labels(first: 50) { nodes { name } }
      project { state }
      relations(first: 50) { nodes { type relatedIssue { identifier state { type } } } }
    }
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

# suggest_quotas: the four lanes' quotas as desk:5,admin:5,site:5,code:5, a non-number counting as 0.
suggest_quotas() {
  local lane q out=""
  for lane in desk admin site code; do
    case "$lane" in
      desk) q="$SUGGEST_DESK" ;;
      admin) q="$SUGGEST_ADMIN" ;;
      site) q="$SUGGEST_SITE" ;;
      code) q="$SUGGEST_CODE" ;;
    esac
    [[ "$q" == <-> ]] || q=0
    out+="${out:+,}$lane:$((10#$q))"
  done
  print -r -- "$out"
}

# suggest_gate_pre: the suggest gate's answers that need no Linear: off (also with the lanes' quotas summing to 0
# or SUGGEST_PER_RUN 0),
# done today or not before HH:00. Prints nothing when Linear must be asked. suggest_gate and
# suggest_next both start from it.
suggest_gate_pre() {
  setopt local_options no_err_exit
  local age hour q sum=0
  if [[ "$SUGGEST_DAYS" != <-> || "$SUGGEST_DAYS" == 0 ]]; then print off; return 0; fi
  for q in ${(s:,:)"$(suggest_quotas)"}; do sum=$(( sum + ${q#*:} )); done
  if (( sum == 0 )); then print off; return 0; fi
  if [[ "$SUGGEST_PER_RUN" == <-> ]] && (( 10#$SUGGEST_PER_RUN == 0 )); then print off; return 0; fi
  age="$(stamp_age "$HOME_DIR/suggest-ran-on")"
  if [[ -n "$age" ]] && (( age < SUGGEST_DAYS )); then print "done today"; return 0; fi
  hour=$(( 10#$(date +%H) ))
  if (( hour < SUGGEST_HOUR )); then printf 'not before %02d:00\n' "$SUGGEST_HOUR"; return 0; fi
  return 0
}

# suggest_gate: prints due (want <lane:n,...>; open <lane:n,...>), done today, not before HH:00,
# skipped, every lane full (open <lane:n,...>), unavailable (Linear did not answer, so nothing runs), or off.
# A lane's open ideas are the undecided agent-idea tickets labelled idea:<lane>; an idea without a lane
# label counts against none. It wants its quota minus open (0 for a lane with quota 0), and
# SUGGEST_PER_RUN is shared out emptiest lane first, ties in the order desk, admin, site, code.
suggest_gate() {
  setopt local_options no_err_exit
  local ideas pre lane i k w left per="$SUGGEST_PER_RUN" total=0 wants="" opens=""
  local -a lanes=(desk admin site code) quotas counts keys
  local -A want
  pre="$(suggest_gate_pre)"
  if [[ -n "$pre" ]]; then print -r -- "$pre"; return 0; fi
  ideas="$(linear "$IDEAS" 2>/dev/null)" && jq -e '.data.issues.nodes' >/dev/null 2>&1 <<<"$ideas" ||
    { print "unavailable, Linear did not answer"; return 0; }
  # Away from stdout: the gate is read through $(...), which record's detached telemetry would hold open
  page_check suggest "the agent-idea tickets" <<<"$ideas" >/dev/null
  counts=( ${(f)"$(jq -r '
    [.data.issues.nodes[]
     | select([.labels.nodes[].name | IN("agent:ready","agent:planned","agent:working","agent:needs-input","agent:review")] | any | not)
     | [.labels.nodes[].name]] as $open
    | ("desk","admin","site","code") as $lane
    | [$open[] | select(index("idea:" + $lane))] | length' <<<"$ideas" 2>/dev/null)"} )
  quotas=( ${(s:,:)"$(suggest_quotas)"} )
  [[ "$per" == <-> ]] || per=8
  for i in 1 2 3 4; do
    [[ "${counts[i]}" == <-> ]] || counts[i]=0
    keys+=( $(( counts[i] * 10 + i )) )
    opens+="${opens:+,}${lanes[i]}:${counts[i]}"
  done
  left=$(( 10#$per ))
  for k in ${(on)keys}; do
    i=$(( k % 10 ))
    w=$(( ${quotas[i]#*:} - counts[i] ))
    (( w < 0 )) && w=0
    (( w > left )) && w=$left
    want[${lanes[i]}]=$w
    left=$(( left - w )); total=$(( total + w ))
  done
  for lane in $lanes; do wants+="${wants:+,}$lane:${want[$lane]}"; done
  if (( total == 0 )); then print "skipped, every lane full (open $opens)"; return 0; fi
  print "due (want $wants; open $opens)"
}

# suggest_next: the suggest gate's answer as one JSON object for the desk:
# {state: off|done|skipped|early|due|unavailable, next: YYYY-MM-DD|null, hour, open, cards, lanes, text}.
# open is the open ideas over the four lanes, cards the ideas the next run is told to make (the gate's total
# want; 0 when skipped), lanes [{lane, open, quota}] in the order desk, admin, site, code, quota from the config.
# It reads no Linear: the idle tick caches the gate it read in suggest-gate (`YYYY-MM-DD HH:MM · <gate>`;
# the old `YYYY-MM-DD · <gate>` still parses). The checks that need no Linear are suggest_gate_pre's.
# The cache gives the lanes only from today (early, due) and says whether the stamp's own day skipped
# (skipped stays until next); an unavailable older than 30 minutes is no read. open, cards and lanes are
# null without a read.
# next is the stamp's date plus SUGGEST_DAYS when done or skipped, today when early, due or unavailable, null when off.
suggest_next() {
  setopt local_options no_err_exit
  local pre line stamp cdate ctime ctext cepoch text state next="" ran opens="" copens="" cwants="" wants="" today fresh=false
  local lanes_re='desk:<->,admin:<->,site:<->,code:<->'
  today="$(date +%F)"
  line="$(cat "$HOME_DIR/suggest-gate" 2>/dev/null)"
  stamp="${line%% · *}"; ctext="${line#* · }"
  cdate="${stamp%% *}"; ctime=""
  [[ "$stamp" == *" "* ]] && ctime="${stamp#* }"
  [[ "$cdate" == <->-<->-<-> ]] || { cdate=""; ctime=""; ctext=""; }
  if [[ "$ctext" == "due (want "* ]]; then
    cwants="${${ctext#*want }%%;*}"; copens="${${ctext##*open }%)}"
    [[ "$cwants" == ${~lanes_re} ]] || cwants=""
    [[ "$copens" == ${~lanes_re} ]] || copens=""
  fi
  if [[ "$ctext" == unavailable* && "$ctime" == <->:<-> ]]; then
    cepoch="$(date -j -f '%F %H:%M' "$cdate $ctime" +%s 2>/dev/null || date -d "$cdate $ctime" +%s 2>/dev/null)"
    [[ "$cepoch" == <-> ]] && (( $(date +%s) - cepoch <= 1800 )) && fresh=true
  fi
  pre="$(suggest_gate_pre)"
  case "$pre" in
    off) state=off; text=off ;;
    "done today")
      ran="$(cat "$HOME_DIR/suggest-ran-on" 2>/dev/null)"
      next="$(date -j -v+${SUGGEST_DAYS}d -f %F "$ran" +%F 2>/dev/null || date -d "$ran + $SUGGEST_DAYS days" +%F 2>/dev/null)"
      if [[ "$cdate" == "$ran" && "$ctext" == skipped,* ]]; then
        state=skipped; text="$ctext"; opens="${${ctext##*open }%)}"
      else
        state=done; text="done today"
      fi ;;
    "not before "*)
      state=early; next="$today"; text="$pre"
      [[ "$cdate" == "$today" && -n "$copens" && -n "$cwants" ]] && { opens="$copens"; wants="$cwants"; } ;;
    *)
      next="$today"
      if $fresh; then state=unavailable; text="$ctext"
      else
        state=due; text=due
        [[ "$cdate" == "$today" && -n "$copens" && -n "$cwants" ]] && { text="$ctext"; opens="$copens"; wants="$cwants"; }
      fi ;;
  esac
  [[ "$opens" == ${~lanes_re} ]] || opens=""
  jq -nc --arg state "$state" --arg next "$next" --arg hour "$SUGGEST_HOUR" --arg opens "$opens" --arg wants "$wants" \
    --arg quotas "$(suggest_quotas)" --arg text "$text" \
    'def tally: if . == "" then null else split(",") | map(split(":") | {key: .[0], value: (.[1] | tonumber)}) | from_entries end;
     ($opens | tally) as $o | ($wants | tally) as $w | ($quotas | tally) as $q
     | {state: $state, next: ($next | if . == "" then null else . end), hour: ($hour | tonumber? // null),
        open: ($o | if . == null then null else [.[]] | add end),
        cards: (if $state == "skipped" and $o != null then 0 elif $w == null then null else [$w[]] | add end),
        lanes: ($o | if . == null then null else ["desk", "admin", "site", "code"] | map({lane: ., open: $o[.], quota: $q[.]}) end),
        text: $text}'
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

# The once-a-day suggest session, a reel of up to SUGGEST_PER_RUN ideas shared over the lanes: read-only like the planning run, plus a
# taste file in memory and the reel directory. It ends with `SUGGESTED COD-n <title>`, one per idea,
# or `nothing today`. The session renders the reel's images itself; they are stored here, after it.
suggest_run() {
  local want="$1" log result rc=0 spent="" outcome id title line reel noun count=0 since made made_ok=0 tickets
  local cap=0 w
  local -a lines ids
  local -A seen
  local S=mcp__claude_ai_Sentry
  run_kind=suggest
  # Held by the plan's usage: nothing is taken, the gate stays due for the next tick
  if usage_hold suggest >/dev/null; then $USAGE_HOLD_NEW && note "suggest: $USAGE_HOLD_REASON"; return 0; fi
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
  note "suggest: want $want → $log"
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
  "${claude_env[@]}" ENABLE_TOOL_SEARCH=false "${claude_launch[@]}" -p "/suggest-improvement want=$want reel=$reel memory=${MEMORY_DIR:-none} runs=$RUNS" \
    --model opus "${LINEAR_MCP_ARGS[@]}" \
    --settings '{"disabledMcpjsonServers":["linear","sentry"]}' \
    --disallowedTools mcp__linear mcp__sentry mcp__claude_ai_Supabase mcp__claude_ai_Claude_Docs "Bash(*force-push.sh*)" \
    --tools "Read,Grep,Glob,Skill,Bash,Write,Edit" \
    --permission-mode dontAsk --permission-prompts none \
    --max-budget-usd "$SUGGEST_BUDGET_USD" --output-format json \
    --allowedTools Skill Read Grep Glob \
      "$L"__ListIssues "$L"__SearchEntities "$L"__RetrieveEntities "$L"__DescribeEntityTypes "$L"__ListIssueLabels "$L"__UpdateIssue "$L"__CreateIssue \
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
    # At most the lanes' want, oldest first: another run of the app may label one later
    for w in ${(s:,:)want}; do cap=$(( cap + ${w#*:} )); done
    ids=("${(@f)$(jq -r --argjson n "$cap" \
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
    notice action suggest "Agent reel: $count $noun. Accept with agent:ready, or cancel with one word." waiting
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
  if usage_hold devlog >/dev/null; then $USAGE_HOLD_NEW && note "devlog: $USAGE_HOLD_REASON"; return 0; fi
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
    --allowedTools Skill Read Grep Glob "$L"__RetrieveEntities "$L"__DescribeEntityTypes \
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
    notice action devlog "Devlog draft: ${title:-post $id}. Publish or delete it in the admin." waiting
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
  local sweep sweep_id top index_file="$HOME_DIR/review-index.json" index_arg=none
  local -a own_args=() index_args=()
  local out="$HOME_DIR/review-out/review-out.json" model=opus requested=false
  run_kind=review
  # Before the request is read or consumed: a desk click waits for the hold to lift
  if usage_hold review >/dev/null; then $USAGE_HOLD_NEW && note "review: $USAGE_HOLD_REASON"; return 0; fi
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

  # A recent weekly sweep gives the review the top 50 of its priority index and review-check drops
  # stale and obsolete entries; no sweep, an old one, an empty index or a failed read leaves the review
  # as is (a sweep that stopped running mustn't silence the review for good). Only the newest run's
  # rows count: a run that kept no index leaves the one before it in the table
  rm -f "$index_file"
  sweep="$(supabase_select_checked refinements "select=id,at&order=at.desc&limit=1" 2>/dev/null)" &&
    sweep_id="$(jq -re '.[0].id | numbers' <<<"$sweep" 2>/dev/null)" &&
    top="$(supabase_select_checked ticket_index "select=ticket,title,score&refinement=eq.$sweep_id&order=score.desc,ticket.asc&limit=50" 2>/dev/null)" &&
    jq -ce --argjson sweep "$sweep" '
      ($sweep[0].at | sub("\\.[0-9]+"; "") | sub("\\+00:00$"; "Z") | fromdateiso8601) as $t
      | select($t > now - 14 * 86400)
      | {at: $sweep[0].at, tickets: [.[] | {ticket, title, score}]}
      | select(.tickets | length > 0)' <<<"$top" > "$index_file" 2>/dev/null &&
    { index_arg="$index_file"; index_args=(--index "$index_file"); }
  [[ "$index_arg" == none ]] && rm -f "$index_file"

  # Same shape as the suggest call; it writes only the out file and its taste file in memory.
  ( gh_identity_or_note
  "${claude_env[@]}" ENABLE_TOOL_SEARCH=false "${claude_launch[@]}" -p "/review-backlog memory=${MEMORY_DIR:-none} view=$HOME_DIR/review-view.json dismissed=$HOME_DIR/review-dismissed.json flow=$flow_file index=$index_arg out=$out" \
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
      "$L"__ListIssues "$L"__SearchEntities "$L"__RetrieveEntities "$L"__DescribeEntityTypes "$L"__ListIssueLabels \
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
      "${own_args[@]}" "${index_args[@]}" --json 2>> "$log" </dev/null || true)"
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

# refine_hold: holds the sweep for 6 hours (refine_gate). A run that stopped before its session
# started puts its stamp back and calls this, so the next tick doesn't try again at once.
refine_hold() {
  rm -f "$HOME_DIR/refine-ran-on"
  print -r -- $(( $(date +%s) + 6 * 3600 )) > "$HOME_DIR/refine-held-until"
}

# refine_tickets <file>: the open tickets of the team as watch.jq refine_tickets lists them, written to
# <file>. The read pages 100 at a time, up to 10 pages: a partial list would drop the rest from the
# index, so a page that fails or an 11th page is a failure and <file> is then absent.
refine_tickets() {
  setopt local_options no_err_exit
  local resp after=null next n pages="$1.pages"
  rm -f "$1" "$pages"
  for (( n = 1; n <= 10; n++ )); do
    resp="$(linear "$REFINE_TICKETS" "$(jq -nc --argjson a "$after" '{after: $a}')" 2>/dev/null)" &&
      jq -ce '.data.issues | select((.nodes | type) == "array") | .nodes' <<<"$resp" >> "$pages" 2>/dev/null || { rm -f "$pages"; return 1; }
    next="$(jq -c '.data.issues.pageInfo | select(.hasNextPage == true) | .endCursor' <<<"$resp" 2>/dev/null)"
    [[ -n "$next" ]] || break
    if (( n == 10 )); then
      note "warn: refine: more than 1000 open tickets, the rest not read"
      rm -f "$pages"; return 1
    fi
    after="$next"
  done
  jq -sc '{data: {issues: {nodes: add}}}' "$pages" 2>/dev/null |
    watch -c 'include "watch"; refine_tickets' > "$1.tmp" 2>/dev/null
  local rc=${pipestatus[2]}
  rm -f "$pages"
  [[ $rc -eq 0 && -s "$1.tmp" ]] && mv -f "$1.tmp" "$1" && return 0
  rm -f "$1.tmp"
  return 1
}

# The weekly refinement sweep: reads every open ticket (the bulk read, no judgement) and the index of
# the last sweep, picks the tickets to read in depth (watch.jq refine_pick) and the last 90 days of
# dismissals, and writes what it found to refine-out/refine-out.json, a dir of its own like the review's.
# It ends with `REFINED <n> proposals` or `failed: <line>`. `cdwr agent refine-check` validates the
# file and prints the refinements row and the index rows; nothing is stored for a file it refuses.
refine_run() {
  local log result rc=0 spent="" outcome line cost out_json issue since stored id np nread tickets
  local refinement index rows capped=false nr_in np_in nr_kept np_kept
  local out="$HOME_DIR/refine-out/refine-out.json" model=opus
  run_kind=refine
  if usage_hold refine >/dev/null; then $USAGE_HOLD_NEW && note "refine: $USAGE_HOLD_REASON"; return 0; fi
  linear_ok || { note "refine: no Linear tools"; return 0; }
  telemetry_on || { note "refine: no telemetry"; return 0; }
  cd "$REPO"
  to_main refining
  log="$LOGS/$(date +%F_%H%M)-refine.log"
  result="${log%.log}.json"
  note "refine: → $log"
  # Stamped as soon as it starts, so a crash can't run it twice in a week
  date +%F > "$HOME_DIR/refine-ran-on"
  mkdir -p "${out:h}"
  rm -f "$out"

  # What the last sweep stored; a read that failed stops the run, since a missing index would
  # re-read every ticket as new. The stamp goes back and the sweep is held for 6 hours, so it tries
  # again after that, not on the next tick.
  supabase_select_checked ticket_index "select=ticket,title,score,previous_score,parts,judged,refined_at&limit=1000" > "$HOME_DIR/refine-index.json" || {
    note "warn: refine: index not read"; record warn "" "refine: index not read"
    rm -f "$HOME_DIR/refine-index.json"; refine_hold; return 0
  }
  refine_tickets "$HOME_DIR/refine-tickets.json" || {
    note "warn: refine: tickets not read"; record warn "" "refine: tickets not read"
    refine_hold; return 0
  }
  watch --slurpfile index "$HOME_DIR/refine-index.json" 'include "watch"; refine_pick($index[0])' "$HOME_DIR/refine-tickets.json" > "$HOME_DIR/refine-pick.json" || {
    note "warn: refine: no pick$(watch_err)"; record warn "" "refine: no pick"
    refine_hold; return 0
  }

  # Dismissals hold for 90 days, as the desk reads them. Each goes to the session with the stored
  # proposal it names, found in the refinements of the same window; the rows go through files. A
  # dismissal whose proposal is no longer stored still goes, bare, when it is a drift kind.
  since="$(TZ=UTC date -v-90d +%F 2>/dev/null || TZ=UTC date -d "90 days ago" +%F 2>/dev/null)"
  supabase_select review_dismissals "at=gte.$since&order=at.desc" > "$HOME_DIR/refine-dismissals.tmp" ||
    print -r -- '[]' > "$HOME_DIR/refine-dismissals.tmp"
  supabase_select refinements "at=gte.$since&select=proposals" > "$HOME_DIR/refine-proposals.tmp" ||
    print -r -- '[]' > "$HOME_DIR/refine-proposals.tmp"
  jq --slurpfile runs "$HOME_DIR/refine-proposals.tmp" '
      ([$runs[0][]? | .proposals[]? | objects] | INDEX(.id)) as $found
      | ["duplicate", "superseded", "moved-code", "no-done", "too-large", "orphaned", "done-on-main"] as $drift
      | [.[] | . as $d | {finding_id: $d.finding_id, at: $d.at, note: $d.note} as $row
        | if $found[$d.finding_id] != null
          then $row + ($found[$d.finding_id] | {ticket, kind, key, summary} | with_entries(select(.value != null)))
          elif (($d.finding_id | strings | split(":")[0]) // "") | IN($drift[]) then $row
          else empty end]' \
    "$HOME_DIR/refine-dismissals.tmp" > "$HOME_DIR/refine-dismissed.json" 2>/dev/null ||
    print -r -- '[]' > "$HOME_DIR/refine-dismissed.json"
  rm -f "$HOME_DIR/refine-dismissals.tmp" "$HOME_DIR/refine-proposals.tmp"
  # The session starts from here: the hold of an earlier failure is over
  rm -f "$HOME_DIR/refine-held-until"

  # Same shape as the review call; it writes only the out file and its taste file in memory.
  ( gh_identity_or_note
  "${claude_env[@]}" ENABLE_TOOL_SEARCH=false "${claude_launch[@]}" -p "/refine-backlog memory=${MEMORY_DIR:-none} tickets=$HOME_DIR/refine-tickets.json pick=$HOME_DIR/refine-pick.json dismissed=$HOME_DIR/refine-dismissed.json out=$out" \
    --model "$model" "${LINEAR_MCP_ARGS[@]}" \
    --settings '{"disabledMcpjsonServers":["linear","sentry"]}' \
    --disallowedTools mcp__linear mcp__sentry mcp__claude_ai_Sentry mcp__claude_ai_Supabase mcp__claude_ai_Claude_Docs \
      "Read(**/.env*)" "Read(//**/.claude.json)" "Read(//**/.cdwr/*.*)" "Read(//run/agent/**)" \
      "Read(/$HOME_DIR/linear.token*)" "Read(/$HOME_DIR/linear-app.env*)" \
      "Bash(*/run/agent/*)" "Bash(*linear.token*)" "Bash(*linear-app.env*)" "Bash(*security find-generic-password*)" "Bash(*AGENT_QUEUE_LINEAR*)" \
      "Bash(*force-push.sh*)" \
    --tools "Read,Grep,Glob,Skill,Bash,Write,Edit" \
    --permission-mode dontAsk --permission-prompts none \
    --max-budget-usd "$REFINE_BUDGET_USD" --output-format json \
    --allowedTools Skill Read Grep Glob \
      "$L"__ListIssues "$L"__SearchEntities "$L"__RetrieveEntities "$L"__DescribeEntityTypes "$L"__ListIssueLabels \
      "Bash(git log --since=60.days --oneline)" "Bash(gh pr list *)" "Bash(gh pr view *)" \
      "Write(/$out)" "Edit(/$out)" \
      ${MEMORY_DIR:+"Write(/$MEMORY_DIR/feedback_refine_taste.md)"} ${MEMORY_DIR:+"Edit(/$MEMORY_DIR/feedback_refine_taste.md)"}
  ) > "$result" 2> "$log" || rc=$?

  run_outcome "a refine run" refine "$REFINE_BUDGET_USD" "$log" "$result" "$rc"
  case "$outcome" in
    # Never ran: the stamp goes back, so it runs after the reset
    limited) rm -f "$HOME_DIR/refine-ran-on"; return 0 ;;
    failed) return 0 ;;
  esac

  # A run stopped at its budget leaves the file it wrote every ten tickets: it goes on as a
  # REFINED run, with no line to read
  if [[ "$outcome" == cap ]]; then
    [[ -e "$out" || -L "$out" ]] || return 0
    capped=true line="REFINED capped"
  else
    line="$(jq -r '.result // empty' "$result" 2>/dev/null | sed 's/^[[:space:]]*//;s/[[:space:]]*$//' |
      grep -E '^(REFINED [0-9]+ proposals?|failed: .+)$' | tail -n 1 || true)"
  fi
  # The session writes the file as another user, in a dir any session can change: moved into the
  # queue home first and read there, only as a plain file (as the review does)
  local got="$HOME_DIR/refine-in.json"
  rm -f "$got"
  [[ "$line" == "REFINED "* ]] && { mv -f "$out" "$got" 2>/dev/null || true; }
  if [[ "$line" == "REFINED "* && ( -L "$got" || ! -f "$got" ) ]]; then
    note "warn: refine: the out file is not a plain file (see $log)"
    record warn "" "refine: the out file is not a plain file"
  elif [[ "$line" == "REFINED "* ]]; then
    cost="$(jq -r '.total_cost_usd // empty' "$result" 2>/dev/null || true)"
    [[ "$cost" == <->(|.<->) ]] || cost=0
    # Only the picked tickets reach the check: a read of another ticket goes, and so does a proposal
    # on a ticket not read or with a target that isn't open. A filter that fails counts as a refusal.
    local kept="$HOME_DIR/refine-kept.json"
    rm -f "$kept"
    if jq -c --slurpfile pick "$HOME_DIR/refine-pick.json" --slurpfile open "$HOME_DIR/refine-tickets.json" '
        [$open[0][].ticket] as $t
        | [(.read // [])[] | select(.ticket | IN($pick[0][]))] as $read
        | [$read[].ticket] as $rt
        | .read = $read
        | .proposals = [(.proposals // [])[] | select((.ticket | IN($rt[])) and (((.target // null) == null) or (.target | IN($t[]))))]' \
        "$got" > "$kept" 2>> "$log"; then
      read -r nr_in np_in <<<"$(jq -r '[(.read // [] | length), (.proposals // [] | length)] | @tsv' "$got" 2>/dev/null)"
      read -r nr_kept np_kept <<<"$(jq -r '[(.read | length), (.proposals | length)] | @tsv' "$kept" 2>/dev/null)"
      if [[ "$nr_in" == <-> && "$np_in" == <-> && "$nr_kept" == <-> && "$np_kept" == <-> ]] &&
         (( nr_in > nr_kept || np_in > np_kept )); then
        note "refine: dropped $(( nr_in - nr_kept )) read, $(( np_in - np_kept )) proposal(s) outside the pick"
      fi
      out_json=""
    else
      out_json='{"ok":false,"error":{"message":"failed: the out file could not be filtered"}}'
    fi
    # With --json the check prints {"ok":true,"result":{refinement,index}}, or {"ok":false,"error":{"message":"failed: …"}}
    [[ -n "$out_json" ]] || out_json="$(node "$REPO/tools/cdwr/bin/cdwr.mjs" agent refine-check "$kept" --tickets "$HOME_DIR/refine-tickets.json" --previous "$HOME_DIR/refine-index.json" \
      --host "$(telemetry_host)" --cost "$cost" --model "$model" --json 2>> "$log" </dev/null || true)"
    if [[ -n "$out_json" ]] && refinement="$(jq -ce 'select(.ok == true) | .result.refinement | objects' <<<"$out_json" 2>/dev/null)" &&
       index="$(jq -ce '.result.index | arrays' <<<"$out_json" 2>/dev/null)"; then
      # The run's row first: the index rows name it
      stored="$(supabase_insert_returning refinements "$refinement")" && id="$(jq -r '.[0].id // empty' <<<"$stored" 2>/dev/null)"
      if [[ "${id:-}" != <-> ]]; then
        note "warn: refine: not stored (see $log)"
        record warn "" "refine: not stored"
        return 0
      fi
      rows="$(jq -c --argjson id "$id" --arg at "$(TZ=UTC date +%FT%TZ)" '[.[] | . + {refinement: $id, updated_at: $at}]' <<<"$index")"
      if ! supabase_upsert ticket_index ticket "$rows" merge strict; then
        note "warn: refine: index not stored (see $log)"
        record warn "" "refine: index not stored"
        # The run's row without its index rows would read as a sweep that kept nothing
        supabase_delete refinements "id=eq.$id"
        return 0
      fi
      # A ticket no longer open leaves the index; an empty index would drop every row
      tickets="$(jq -r '[.[].ticket] | join(",")' <<<"$index" 2>/dev/null)"
      [[ -n "$tickets" ]] && supabase_delete ticket_index "ticket=not.in.($tickets)"
      np="$(jq -r '.proposals | length' <<<"$refinement")"
      nread="$(jq -r '.read | length' <<<"$refinement")"
      if $capped; then
        note "refine: stopped at the budget, stored what it wrote ($np proposal(s), $nread read)"
        record nothing "" "refine: stopped at the budget, stored what it wrote ($np proposal(s))$spent"
        notice info refine "Refinement stopped at the budget: $np proposal(s), $nread tickets read"
      else
        note "refine: $np proposal(s), $nread read"
        record nothing "" "refine: $np proposal(s)$spent"
        notice info refine "Refinement: $np proposal(s), $nread tickets read"
      fi
      return 0
    fi
    issue="$(jq -r '.error.message // empty' <<<"$out_json" 2>/dev/null || true)"
    issue="${${issue#failed: }:-refine-check printed no row}"
    note "warn: refine: $issue (see $log)"
    record warn "" "refine: $issue"
  elif [[ "$line" == "failed: "* ]]; then
    note "fail: refine: $line"
    record warn "" "refine: ${line#failed: }$spent"
  else
    note "warn: refine: no verdict (see $log)"
    record warn "" "refine: no verdict, see $log"
  fi
}

# draft_next: the oldest accept waiting for its draft run (state drafting, no host on it), as one
# JSON row; false when there is none or the table was not read (COD-1238)
draft_next() {
  setopt local_options no_err_exit
  local rows
  telemetry_on || return 1
  rows="$(supabase_select_checked refinement_accepts "state=eq.drafting&note=is.null&order=at.asc&limit=1&select=finding_id,at,actor,action,draft,correction" 2>/dev/null)" ||
    return 1
  # A row with no draft object is still returned: draft_run refuses it, so it never blocks the next
  jq -ce '.[0] | objects' <<<"$rows" 2>/dev/null
}

# draft_refuse <accept filter> <why>: the draft is refused with its reason, which the card shows;
# Accept again drafts anew
draft_refuse() {
  draft_settle "$1" "$(jq -nc --arg n "$2" '{state: "refused", note: $n, claimed_at: null}')" ||
    note "warn: draft: the accept row was not refused ($2)"
}

# A refinement draft (COD-1238): Accept on a rewrite or split proposal, once refine_pass moved it to
# drafting. The row is claimed through its note, so two hosts never draft it twice, and the ticket
# is read first: closed or held by the queue is refused. The session gets the proposal and Håkan's
# correction, if any, from a file, reads the ticket and the code, and writes its draft to
# draft-out/draft-out.json; it posts and writes nothing in Linear. It ends with `DRAFTED COD-n` or
# `failed: <line>`. watch.jq `draft_check` checks the file; the queue then posts `**Agent: draft**`
# on the ticket and stores the same draft on the row (drafted), which draft_pass applies on a yes.
# A run that failed, a file refused or a comment Linear did not take refuses the accept.
draft_run() {
  setopt local_options no_err_exit
  local row="$1" log result rc=0 spent="" outcome line finding owner accept actor action ticket input
  local resp why check draft body ans stamp host got
  local out="$HOME_DIR/draft-out/draft-out.json" in="$HOME_DIR/draft-in.json" model=opus
  run_kind=draft
  # Before the accept is claimed: the row stays for the next tick
  if usage_hold draft >/dev/null; then $USAGE_HOLD_NEW && note "draft: $USAGE_HOLD_REASON"; return 0; fi
  host="$(telemetry_host)"
  finding="$(jq -r '.finding_id' <<<"$row")" owner="$(jq -r '.at | tostring' <<<"$row")"
  actor="$(jq -r '.actor // "unknown"' <<<"$row")" action="$(jq -r '.action // ""' <<<"$row")"
  ticket="$(jq -r '(.draft | objects | .ticket) // ""' <<<"$row")"
  accept="finding_id=eq.$(jq -nr --arg f "$finding" '$f | @uri')&at=eq.$(jq -nr --arg a "$owner" '$a | @uri')&state=eq.drafting"
  draft_settle "$accept&note=is.null" "$(jq -nc --arg h "$host" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '{note: "drafting on \($h)", claimed_at: $at}')" ||
    { note "draft: $finding taken by another host"; return 0; }
  accept="$accept&note=eq.$(jq -nr --arg n "drafting on $host" '$n | @uri')"
  if [[ "$ticket" != COD-<-> || "$action" != (rewrite|split) ]]; then draft_refuse "$accept" "bad draft"; return 0; fi
  linear_ok || { note "draft: no Linear tools"; draft_settle "$accept" '{"note": null, "claimed_at": null}'; return 0; }
  resp="$(refine_read "$DRAFT_READ" "$ticket")" ||
    { note "draft: $ticket was not read, tried again next tick"; draft_settle "$accept" '{"note": null, "claimed_at": null}'; return 0; }
  why="$(draft_why "$resp")"
  [[ "$why" == ok ]] || { note "draft: $finding refused (${why:-no answer})"; draft_refuse "$accept" "${why:-no answer}"; return 0; }

  cd "$REPO"
  to_main drafting
  log="$LOGS/$(date +%F_%H%M)-draft.log"
  result="${log%.log}.json"
  note "draft: $finding → $log"
  input="$(jq -c '.draft | {ticket, action, summary, evidence} + {correction: $c}' --argjson c "$(jq -c '.correction' <<<"$row")" <<<"$row")"
  print -r -- "$input" > "$in"
  mkdir -p "${out:h}"
  rm -f "$out"

  # Same shape as the refine call; it writes only the out file
  ( gh_identity_or_note
  "${claude_env[@]}" ENABLE_TOOL_SEARCH=false "${claude_launch[@]}" -p "/refine-draft in=$in out=$out" \
    --model "$model" "${LINEAR_MCP_ARGS[@]}" \
    --settings '{"disabledMcpjsonServers":["linear","sentry"]}' \
    --disallowedTools mcp__linear mcp__sentry mcp__claude_ai_Sentry mcp__claude_ai_Supabase mcp__claude_ai_Claude_Docs \
      "Read(**/.env*)" "Read(//**/.claude.json)" "Read(//**/.cdwr/*.*)" "Read(//run/agent/**)" \
      "Read(/$HOME_DIR/linear.token*)" "Read(/$HOME_DIR/linear-app.env*)" \
      "Bash(*/run/agent/*)" "Bash(*linear.token*)" "Bash(*linear-app.env*)" "Bash(*security find-generic-password*)" "Bash(*AGENT_QUEUE_LINEAR*)" \
      "Bash(*force-push.sh*)" \
    --tools "Read,Grep,Glob,Skill,Write,Edit" \
    --permission-mode dontAsk --permission-prompts none \
    --max-budget-usd "$REFINE_DRAFT_BUDGET_USD" --output-format json \
    --allowedTools Skill Read Grep Glob \
      "$L"__RetrieveEntities "$L"__DescribeEntityTypes \
      "Write(/$out)" "Edit(/$out)"
  ) > "$result" 2> "$log" || rc=$?

  run_outcome "a draft run" draft "$REFINE_DRAFT_BUDGET_USD" "$log" "$result" "$rc"
  case "$outcome" in
    # Never ran: the row is free again, so it drafts after the reset
    limited) draft_settle "$accept" '{"note": null, "claimed_at": null}'; return 0 ;;
    failed) draft_refuse "$accept" "the draft run failed"; return 0 ;;
    cap) draft_refuse "$accept" "the draft run hit its budget"; return 0 ;;
  esac
  line="$(jq -r '.result // empty' "$result" 2>/dev/null | sed 's/^[[:space:]]*//;s/[[:space:]]*$//' |
    grep -E '^(DRAFTED COD-[0-9]+|failed: .+)$' | tail -n 1 || true)"
  if [[ "$line" == "failed: "* ]]; then
    note "draft: $finding $line"; record warn "$ticket" "draft: ${line#failed: }$spent"
    draft_refuse "$accept" "${line#failed: }"; return 0
  elif [[ "$line" != "DRAFTED $ticket" ]]; then
    note "warn: draft: no verdict (see $log)"; record warn "$ticket" "draft: no verdict, see $log"
    draft_refuse "$accept" "the draft run gave no verdict"; return 0
  fi
  # The session writes the file as another user, in a dir any session can change: moved into the
  # queue home first and read there, only as a plain file (as the refine run does)
  got="$HOME_DIR/draft-got.json"
  rm -f "$got"
  mv -f "$out" "$got" 2>/dev/null || true
  if [[ -L "$got" || ! -f "$got" ]]; then
    draft_refuse "$accept" "the draft file is not a plain file"; return 0
  fi
  check="$(watch -c --argjson in "$input" 'include "watch"; draft_check($in)' "$got" 2>/dev/null)"
  if ! jq -e '.ok == true' >/dev/null 2>&1 <<<"$check"; then
    why="$(jq -r '.why // empty' <<<"$check" 2>/dev/null)"
    draft_refuse "$accept" "${why:-the draft file is not JSON}"; return 0
  fi
  draft="$(jq -c --argjson in "$input" '$in + .draft | del(.correction)' <<<"$check")"
  # The ticket may have closed while the session ran
  resp="$(refine_read "$DRAFT_READ" "$ticket")" ||
    { draft_refuse "$accept" "$ticket was not read after the draft"; return 0; }
  why="$(draft_why "$resp")"
  [[ "$why" == ok ]] || { draft_refuse "$accept" "${why:-no answer}"; return 0; }
  body="$(jq -nr --argjson d "$draft" --arg who "$actor" '
    "**Agent: draft** \($d.action) (\($who))\n\n"
    + (if $d.summary == "" then "" else "\($d.summary)\n\n" end)
    + (if $d.action == "rewrite"
       then "The new description:\n\n>>> Draft\n\n\($d.description)\n\n>>>"
       else "The sub-issues, in order:\n\n" + ([ $d.parts | to_entries[] | "### \(.key + 1). \(.value.title)\n\n\(.value.description)" ] | join("\n\n")) end)
    + (if ($d.evidence | length) == 0 then "" else "\n\nEvidence:\n" + ([ $d.evidence[] | "- \(.)" ] | join("\n")) end)
    + "\n\nReply yes to apply it, or correct me."')"
  ans="$(linear "$DRAFT_COMMENT" "$(jq -nc --arg id "$(jq -r '.data.issue.id' <<<"$resp")" --arg b "$body" '{id: $id, body: $b}')")"
  stamp="$(jq -r 'select(.data.commentCreate.success == true) | .data.commentCreate.comment.createdAt // empty' <<<"$ans" 2>/dev/null)"
  if [[ -z "$stamp" ]]; then
    record warn "$ticket" "draft: the draft comment failed"
    draft_refuse "$accept" "the draft comment failed"; return 0
  fi
  if ! draft_settle "$accept" "$(jq -nc --argjson d "$draft" --arg at "$stamp" '{state: "drafted", draft: $d, drafted_at: $at, note: null, correction: null, claimed_at: null}')"; then
    note "warn: draft: $finding posted on $ticket, the accept row was not updated"
    record warn "$ticket" "draft: posted, the accept row was not updated"
    return 0
  fi
  note "draft: $action of $ticket posted"
  record nothing "$ticket" "draft: $action posted$spent"
  draft_activity "$finding" "$ticket" "drafted the $action of $ticket for approval"
  notice action refine "$ticket: refinement draft posted, reply yes on the ticket to apply it"
}
