#!/bin/zsh
# Scheduled implement-only /work-queue session for the cdwr repo, started by run.sh when approved
# work waits and the implement lock is free (watch.jq `launch`). It resumes approved or answered work
# only; it never approves a plan and never claims a new ticket.
# It loops (COD-1338): after its launch key it parks, takes the next key `wait.sh --loop` gives it and
# comes back to a parked ticket whose wait resolved, until AGENT_QUEUE_LOOP_TICKETS tickets (4) reached
# review or a gate, nothing was runnable for AGENT_QUEUE_LOOP_IDLE_MIN minutes (20), or the usage hold
# stops implement work. AGENT_QUEUE_LOOP_TICKETS=0 runs the old `once` session.
# Deny by default: dontAsk denies anything not listed. Edit and Write reach only the ticket
# worktrees beside the agent worktree. No `cd`: a `cd … && git …` compound always prompts, which
# dontAsk turns into a denial, so the skill uses `git -C` and `pnpm -C … exec` in this mode.
# It runs from $AGENT_QUEUE_REPO; a planning run may move that checkout forward to a newer
# origin/main under it, which is accepted.
# On GitHub it acts as the codeware-agent app (github-app.sh beside this script), never as
# Håkan, whose release team bypasses main's rulesets. No app identity, no session.
#   implement.sh <key>   started by run.sh with nohup; <key> is the launch key, which the session
#                        takes first, and the records name
set -euo pipefail

# Max subscription only: never let an API key or a cloud provider take over billing.
unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_USE_BEDROCK CLAUDE_CODE_USE_VERTEX

HOME_DIR="${AGENT_QUEUE_HOME:?set by cdwr agent install}"
REPO="${AGENT_QUEUE_REPO:?set by cdwr agent install}"
# API-equivalent cost cap per session; on Max it guards the usage allowance, nothing is billed. A
# loop's is a backstop against a runaway session, four once runs' worth: the usage hold stops it
# between tickets
BUDGET_USD="${AGENT_QUEUE_IMPLEMENT_BUDGET_USD:-20}"
LOOP_BUDGET_USD="${AGENT_QUEUE_LOOP_BUDGET_USD:-80}"
LOOP_TICKETS="${AGENT_QUEUE_LOOP_TICKETS:-4}"
[[ "$LOOP_TICKETS" == <-> ]] || LOOP_TICKETS=4
LOOP_IDLE_MIN="${AGENT_QUEUE_LOOP_IDLE_MIN:-20}"
[[ "$LOOP_IDLE_MIN" == <-> ]] || LOOP_IDLE_MIN=20
LOOP=true
(( LOOP_TICKETS > 0 )) || LOOP=false
KEY="${1:-}"
TICKET="${KEY%% *}"
LOGS="$HOME_DIR/logs"
mkdir -p "$LOGS"

note() { print -r -- "$(date '+%F %T') implement: $*" >> "$LOGS/scheduler.log"; }
# notify <urgent|action|info> <message> [push kind]: through notify.sh beside the installed scripts, from
# the checkout, so the notice names its project and branch; notify.sh spools it or applies the dial
notify() {
  local hook="$HOME_DIR/notify.sh"
  local -a opts=()
  [[ -x "$hook" ]] || return 0
  [[ -n "${3:-}" ]] && opts=(--push "$3")
  ( cd "$REPO" 2>/dev/null; "$hook" --level "$1" --source implement "${opts[@]}" "$2" ) || true
}
# The same rows run.sh writes, so the run history shows launches too
record() {
  jq -nc --arg w "$(date '+%F %H:%M')" --arg o "$1" --arg t "$TICKET" --arg d "${2:-}" \
    '{when: $w, outcome: $o, ticket: $t, detail: $d}' >> "$HOME_DIR/runs.jsonl" 2>/dev/null || true
}

# The container only (COD-657): its tmpfs keys and deny rules are what this session's permissions
# assume. run.sh launches nothing elsewhere; this is the backstop, before the lock and with no notice.
if [[ "${AGENT_QUEUE_HOST:-}" != container ]]; then
  note "fail: implement runs only in the container; not starting"
  record failed "$KEY · implement runs only in the container"
  exit 1
fi

STARTED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
# One row for the launch in the telemetry database; a no-op without the env vars. attended is false:
# nobody sits at this session. It runs detached from the scheduler, so waiting on the call is fine.
telemetry() {
  telemetry_run "$STARTED" "$1" "$TICKET" "$2" false implement "" "" "" || true
}

# One session at a time; run.sh reads this lock as `locked`. It holds this script's pid, so
# run.sh clears it only when its owner is gone, and only the owner removes it.
LOCK="$HOME_DIR/implement.lock"
if ! mkdir "$LOCK" 2>/dev/null; then note "busy: a session is running"; exit 0; fi
# The session's wait.sh writes its `waiting` marker here, under the other user
chgrp queue "$LOCK" 2>/dev/null && chmod 2770 "$LOCK" || true
print -r -- "$$" > "$LOCK/pid"
# The launch key beside the pid, for a deploy that names what it would interrupt; a loop's
# wait.sh rewrites it with each key it takes
[[ -n "$KEY" ]] && print -r -- "$KEY" > "$LOCK/key"
trap '[[ "$(cat "$LOCK/pid" 2>/dev/null)" == "$$" ]] && rm -rf "$LOCK"' EXIT

# The app identity, read from the agent checkout's tools/cdwr/.env (install refreshes that
# copy). It fails closed, with the reason on stderr, and comes before the session so one
# that never starts costs nothing.
source "${0:A:h}/github-app.sh"
source "${0:A:h}/telemetry.sh"
source "${0:A:h}/lib.sh"
telemetry_env "${AGENT_QUEUE_VAULT_FILE:-}"
telemetry_env "$REPO/tools/cdwr/.env"
errf="$LOGS/github-app.err"
if ! { app_env "$REPO/tools/cdwr/.env" && app_session; } 2> "$errf"; then
  reason="$(tr '\n' ' ' < "$errf" | sed 's/ *$//')"
  rm -f "$errf"
  note "fail: $reason; not starting"
  notify action "Agent queue: nothing launched for $TICKET. $reason."
  record failed "$KEY · $reason"
  telemetry failed "$KEY · $reason"
  exit 1
fi
rm -f "$errf"

# Without Linear the session can read no ticket, so it does not start
linear_mcp "$HOME_DIR"
if ! linear_gate "$HOME_DIR"; then
  note "fail: no Linear tools ($linear_why); not starting"
  $linear_new && notify urgent "Agent queue: nothing launched for $TICKET. No Linear tools ($linear_why)."
  record failed "$KEY · no Linear tools ($linear_why)"
  telemetry failed "$KEY · no Linear tools ($linear_why)"
  exit 1
fi
# The Linear tools the session may call: linear-tools.txt, the list the container's proxy allows
if ! linear_allow=("${(@f)$(linear_allowed)}"); then
  note "fail: no Linear tool list (linear-tools.txt); not starting"
  record failed "$KEY · no Linear tool list"
  telemetry failed "$KEY · no Linear tool list"
  exit 1
fi

cd "$REPO"
log="$LOGS/implement_$(date +%F_%H%M).log"
result="${log%.log}.json"
note "launch: $KEY → $log"
record launched "$KEY · log $log"

# Escapes from the allow list below, denied first (deny wins). git config and -c run any
# command through a pager, an ssh command or an alias; nx exec runs anything; a REST write or
# a GraphQL mutation outside the thread replies could merge, push to main or drop protection.
# A push to main is the skill's to never do; GitHub's branch rules still refuse it, this keeps
# the session from trying. Every force push goes through force-push.sh, which pins the lease to
# the ticket branch and its old head. A raw push takes no option at all: git accepts option
# clusters (-uf) and abbreviations (--mi), so a rule that lets -u through lets -uf through too,
# and a pattern can't tell a lease on the branch from one on anything else. That covers
# --force*, -f, --mirror, --delete and -d; a `+` refspec and a :branch delete are denied on their
# own. A rule is a regex with `*` as `.*`, so each push rule comes in a `git push` and a
# `git * push` form, and an argument is matched both right after `push` and after a space. `gh run` is
# allowed for `view` only, so a failed job's log can be read; a rerun stays with Håkan. pnpm
# `add` and `remove` are scoped to a `-C` directory like `install`: a planned dependency change
# is part of a step (COD-676 adds two font packages), and the lockfile goes through review.
DENY=(
  "Bash(git -c *)" "Bash(git -C * -c *)" "Bash(git * config *)" "Bash(git * --config-env*)"
  "Bash(git push * main)" "Bash(git push * main *)" "Bash(git push *:main*)" "Bash(git push *heads/main*)"
  "Bash(git * push * main)" "Bash(git * push * main *)" "Bash(git * push *:main*)" "Bash(git * push *heads/main*)"
  "Bash(git push -*)" "Bash(git push * -*)" "Bash(git * push -*)" "Bash(git * push * -*)"
  "Bash(git push +*)" "Bash(git push * +*)" "Bash(git * push +*)" "Bash(git * push * +*)"
  "Bash(git push * :*)" "Bash(git * push * :*)"
  "Bash(pnpm nx exec*)" "Bash(pnpm * nx exec*)"
  "Bash(gh pr merge*)" "Bash(gh pr close*)" "Bash(gh pr ready*)"
  # REST reads only; GraphQL goes through gh-review.sh, never raw
  "Bash(gh api graphql*)" "Bash(gh api * -X *)" "Bash(gh api * --method *)"
  "Bash(gh api * -f *)" "Bash(gh api * -F *)" "Bash(gh api * --field *)" "Bash(gh api * --raw-field *)"
  "Bash(gh api * --input*)" "Bash(gh api *@*)"
  # jq reads the environment, the GitHub token included, and loads modules from files. Best effort:
  # quoting (e''nv) gets past a glob, so only gh-get.sh checks the expression jq receives
  "Bash(gh *--jq*env*)" "Bash(gh *-q*env*)" "Bash(gh *--jq*ENV*)" "Bash(gh *-q*ENV*)"
  "Bash(gh *--jq*import*)" "Bash(gh *-q*import*)" "Bash(gh *--jq*include*)" "Bash(gh *-q*include*)"
  # The container's keys live on its tmpfs; the Linear key reaches only the MCP's header helper
  "Read(//run/agent/**)" "Bash(*/run/agent/*)" "Bash(*lib.sh*)"
  # Every process's environ and memory, the entrypoint's and tini's included (COD-657). Read rules
  # cover Grep and Glob too
  "Read(//proc/**)" "Bash(*/proc/*)"
  # The checkouts' cdwr env, which holds the Supabase service key; worktrees get no copy here
  "Read(//**/tools/cdwr/.env)" "Bash(*tools/cdwr/.env*)"
  # The Mac's token cache and the app's credentials files stay out of the session too
  "Read(/$HOME_DIR/linear.token*)" "Bash(*linear.token*)" "Bash(*linear-app.env*)" "Bash(*security find-generic-password*)" "Bash(*AGENT_QUEUE_LINEAR*)"
  # A merge check reads the queue on this host only: --host (-H, alone or in a cluster) reaches
  # another one over ssh
  "Bash(pnpm cdwr agent status *--host*)" "Bash(pnpm cdwr agent logs *--host*)"
  "Bash(pnpm cdwr agent status *-*H*)" "Bash(pnpm cdwr agent logs *-*H*)"
)
# The ticket worktrees sit beside the agent worktree; `//` anchors the rule at the root
WTS="/${REPO:h}/codeware-cod-*"
WT="$WTS/**"
# Claude Code guards .claude/ apart from the rules, and the broad worktree allow doesn't lift it
# (probed on COD-922). Skills and agents get rules of their own, so a ticket may edit them; the
# sessions' permissions and hooks stay denied, deny winning over any allow
DENY+=(
  "Edit($WTS/.claude/settings*.json)" "Write($WTS/.claude/settings*.json)"
  "Edit($WTS/.claude/hooks/**)" "Write($WTS/.claude/hooks/**)"
)
rc=0
claude_pid=
interrupted=false
# A stop (the container shutting down) reaches claude; the lock is released below.
# The flag tells the outcome below that the session was cut short, not that it failed.
# The session's claude is sudo's child under another user, which this user can't signal, and
# sudo itself runs as root: the stop goes through its own crossing. Without a child (the specs
# launch claude itself) the pid is claude's own.
stop_session() {
  local child
  [[ -n "$claude_pid" ]] || return 0
  child="$(pgrep -P "$claude_pid" 2>/dev/null | head -n 1)"
  if [[ "$child" == <-> ]]; then
    ${=AGENT_QUEUE_SESSION_STOP:-sudo -n -u session /opt/agent-host/session-stop.sh} "$child" 2>/dev/null || true
  else
    kill -TERM "$claude_pid" 2>/dev/null || true
  fi
}
# A signal after claude has finished is ignored, so that run keeps its real outcome: claude_done,
# or a claude_pid already reaped (wait returned, claude_done not yet set). ps, since kill -0 can't
# see the session user's process.
claude_done=false
trap '$claude_done || { [[ -n "$claude_pid" ]] && ! ps -p "$claude_pid" >/dev/null 2>&1; } || { interrupted=true; stop_session; }' TERM INT
# The session hook tells the sessions table what kind this is
export AGENT_QUEUE_SESSION_KIND=implement
# and which ticket it was launched for, so its row names it before it registers (a Renovate key has none)
if [[ "$TICKET" == COD-<-> ]]; then export AGENT_QUEUE_SESSION_TICKET="$TICKET"; else unset AGENT_QUEUE_SESSION_TICKET; fi
# sudo keeps only the env its sudoers file lists, so the loop's numbers go in the prompt
if $LOOP; then
  prompt="/work-queue implement-only loop tickets=$LOOP_TICKETS idle=$LOOP_IDLE_MIN"
  cap="$LOOP_BUDGET_USD"
else
  prompt="/work-queue implement-only once"
  cap="$BUDGET_USD"
fi
[[ -n "$KEY" ]] && prompt+=" key=\"$KEY\""
# The session runs as its own user (claude_launch in lib.sh): sudo keeps only what the sudoers file
# lists, and the launcher sets the rest (the session's home, the queue home it reads, its clone,
# its credential helper). The container's tmpfs keys, this checkout's .env and the queue home's
# writes stay the queue user's.
"${claude_env[@]}" ENABLE_TOOL_SEARCH=false "${claude_launch[@]}" -p "$prompt" \
  --model opus "${LINEAR_MCP_ARGS[@]}" \
  --settings '{"disabledMcpjsonServers":["linear","sentry"]}' \
  --disallowedTools mcp__linear mcp__sentry mcp__claude_ai_Sentry mcp__claude_ai_Supabase mcp__claude_ai_Claude_Docs \
    "${DENY[@]}" \
  --permission-mode dontAsk \
  --permission-prompts none \
  --max-budget-usd "$cap" \
  --output-format json \
  --allowedTools \
    Skill Read Grep Glob Agent \
    "Edit($WT)" "Write($WT)" \
    "Edit($WTS/.claude/skills/**)" "Write($WTS/.claude/skills/**)" \
    "Edit($WTS/.claude/agents/**)" "Write($WTS/.claude/agents/**)" \
    "Bash(git *)" "Bash(gh pr *)" "Bash(gh run view *)" "Bash(gh api repos/codeware-sthlm/cdwr/*)" \
    "Bash(tools/cdwr/agent-queue/gh-review.sh *)" "Bash(tools/cdwr/agent-queue/gh-get.sh *)" \
    "Bash(tools/cdwr/agent-queue/linear-upload.sh *)" \
    "Bash(tools/cdwr/agent-queue/force-push.sh *)" "Bash(tools/cdwr/agent-queue/review-diff.sh *)" \
    "Bash(pnpm nx *)" "Bash(pnpm -C * nx *)" "Bash(pnpm -C * vitest *)" "Bash(pnpm -C * install*)" \
    "Bash(pnpm -C * add *)" "Bash(pnpm -C * remove *)" \
    "Bash(pnpm cdwr agent worktree *)" "Bash(pnpm -C * cdwr agent apply-list check *)" \
    "Bash(pnpm cdwr agent status)" "Bash(pnpm cdwr agent status *)" "Bash(pnpm cdwr agent logs)" "Bash(pnpm cdwr agent logs *)" \
    "WebFetch(domain:cdwr.io)" "WebFetch(domain:*.cdwr.io)" "WebFetch(domain:codeware.se)" "WebFetch(domain:*.codeware.se)" \
    "Bash(jq *)" "Bash(uuidgen*)" "Bash(cut *)" "Bash(date *)" "Bash(wc -c *)" \
    "Bash(tools/cdwr/agent-queue/session.sh register)" "Bash(tools/cdwr/agent-queue/session.sh ticket *)" "Bash(tools/cdwr/agent-queue/session.sh id)" \
    "Bash(tools/cdwr/agent-queue/wait.sh*)" \
    "Bash(tools/cdwr/agent-queue/notify.sh *)" "Bash(~/.claude/hooks/notify-slack.sh)" "Bash($HOME/.claude/hooks/notify-slack.sh)" \
    "${linear_allow[@]/#/${L}__}" \
  > "$result" 2> "$log" &
claude_pid=$!
wait $claude_pid || rc=$?
# wait returns early on a trapped signal; let claude finish
ps -p $claude_pid >/dev/null 2>&1 && { wait $claude_pid || rc=$?; }
claude_done=true
claude_pid=
# The ticket in hand when it ended: a loop's wait.sh rewrites the key with each take, and clears it
# between tickets
inhand="$(cat "$LOCK/key" 2>/dev/null)" || inhand=""
inhand="${inhand%% *}"
[[ -n "$inhand" ]] || inhand="$TICKET"

jq -r '.result // empty, (.errors // [])[]' "$result" >> "$log" 2>/dev/null || cat "$result" >> "$log"
cost="$(jq -r '.total_cost_usd // empty' "$result" 2>/dev/null || true)"
turns="$(jq -r '.num_turns // empty' "$result" 2>/dev/null || true)"
[[ "$turns" == <-> ]] || turns='?'
# The run's own cost when the result has one
if [[ "$cost" == <->(|.<->) ]]; then
  spent=" · \$$(printf '%.2f' "$cost") in $turns turns"
else
  spent=" · cost unknown"
fi

# A session that could not take its key ends with `not tried: <key> · <reason>`; one whose code
# review could not run ends with `review failed: <key> · <reason>` and opened no PR
last=
(( rc == 0 )) && last="$({ jq -r '.result // empty' "$result" 2>/dev/null || true; } | awk 'NF {l = $0} END {print l}')"

# A loop ends with `loop ended: <key> <outcome>, <key> <outcome> · <why>`, its keys in the order it
# took them. Its launch key alone and not tried reads as the once run's `not tried` (given back);
# each review failed is noticed as the once run's is, and the rest is one implemented record
loop_why= loop_keys= loop_failed=()
if [[ "$last" == "loop ended: "* ]]; then
  loop_keys="${${last#loop ended: }% · *}"
  loop_why="${last##* · }"
  [[ "$last" == *" · "* ]] || loop_why="no reason given"
  for entry in "${(@s:, :)loop_keys}"; do
    [[ "$entry" == *" review failed" ]] && loop_failed+=("${entry% review failed}")
  done
  if [[ -n "$KEY" && "$loop_keys" == "$KEY not tried" ]]; then
    last="not tried: $KEY · $loop_why"
  elif [[ -n "$KEY" && "$loop_keys" == "$KEY review failed" ]]; then
    # The loop line carries no reason per key; the ticket's Next line names it
    last="review failed: $KEY · see its Next line"
    loop_failed=()
  fi
fi

# Every ending but an interrupt, the session limit or a crash counts: launch.json is marked ended
# below, so the key waits for a change to its ticket (watch.jq launch). A crash may be transient, so
# its key is launched once more and meets the two-miss stop.
counts=true
if $interrupted && [[ -e "$LOCK/stop" ]]; then
  # run.sh's implement_drift stopped it: its PR had ended. The work is over, so the launch counts
  # (ended below) and is not given back
  read -r reason < "$LOCK/stop" || true
  [[ -n "$reason" ]] || reason="its PR had ended"
  note "stopped: $KEY · $reason$spent"
  notify action "Agent queue: stopped the implementing session on $inhand: $reason. Its PR had ended, so it had nothing left to do. Log: $log"
  record stopped "$KEY · stopped: $reason$spent · log $log"
  telemetry stopped "$KEY · stopped: $reason$spent · log $log"
elif $interrupted; then
  counts=false
  # A deploy or container stop is not a failure, so it never counts toward the two-miss stop:
  # the launch is given back once per key, as for `not tried`, and nobody is notified
  if [[ "$(jq -r '.key // empty' "$HOME_DIR/launch.json" 2>/dev/null)" == "$KEY" ]]; then
    jq -c 'if .refunded then . else .launches = ([(.launches // 0) - 1, 0] | max) | .refunded = true end' \
      "$HOME_DIR/launch.json" > "$HOME_DIR/launch.json.tmp.$$" 2>/dev/null &&
      mv "$HOME_DIR/launch.json.tmp.$$" "$HOME_DIR/launch.json" 2>/dev/null || rm -f "$HOME_DIR/launch.json.tmp.$$" 2>/dev/null || true
  fi
  note "interrupted: $KEY$spent"
  record interrupted "$KEY · stopped by a container stop or deploy$spent · log $log"
  telemetry interrupted "$KEY · stopped by a container stop or deploy$spent · log $log"
elif [[ -n "$KEY" && "$last" == "not tried: $KEY"( · *|) ]]; then
  # The launch changed nothing by design: give it back once per key, so the next pick may launch
  # it again, and a session that keeps declining still meets the two-miss stop
  if [[ "$(jq -r '.key // empty' "$HOME_DIR/launch.json" 2>/dev/null)" == "$KEY" ]]; then
    jq -c 'if .refunded then . else .launches = ([(.launches // 0) - 1, 0] | max) | .refunded = true end' \
      "$HOME_DIR/launch.json" > "$HOME_DIR/launch.json.tmp.$$" 2>/dev/null &&
      mv "$HOME_DIR/launch.json.tmp.$$" "$HOME_DIR/launch.json" 2>/dev/null || rm -f "$HOME_DIR/launch.json.tmp.$$" 2>/dev/null || true
  fi
  reason="${${last#not tried: $KEY}# · }"
  [[ -n "$reason" ]] || reason="no reason given"
  note "untried: $KEY · $reason"
  record untried "$KEY · $reason$spent · log $log"
  telemetry untried "$KEY · $reason$spent · log $log"
elif [[ -n "$KEY" && "$last" == "review failed: $KEY"( · *|) ]]; then
  # The session stopped short of its PR because the review could not run. A failure, so the desk
  # shows the gap and the two-miss stop holds a run that keeps failing; the launch is not given back
  reason="${${last#review failed: $KEY}# · }"
  [[ -n "$reason" ]] || reason="no reason given"
  note "fail: review could not run on $KEY · $reason"
  notify action "Agent queue: the code review could not run on $TICKET ($reason), so no PR was opened. Log: $log"
  record failed "$KEY · review could not run: $reason$spent · log $log"
  telemetry failed "$KEY · review could not run: $reason$spent · log $log"
elif (( rc != 0 )) && limit_hold "$result"; then
  # The plan's session limit: the session never worked and nothing failed on our side. The launch
  # is given back every time, so a limit never counts toward the two-miss stop; run.sh holds every
  # launch until the reset. One info notice per hold, no failure notice.
  counts=false
  if [[ "$(jq -r '.key // empty' "$HOME_DIR/launch.json" 2>/dev/null)" == "$KEY" ]]; then
    jq -c '.launches = ([(.launches // 0) - 1, 0] | max)' \
      "$HOME_DIR/launch.json" > "$HOME_DIR/launch.json.tmp.$$" 2>/dev/null &&
      mv "$HOME_DIR/launch.json.tmp.$$" "$HOME_DIR/launch.json" 2>/dev/null || rm -f "$HOME_DIR/launch.json.tmp.$$" 2>/dev/null || true
  fi
  note "limited: $KEY · $LIMIT_TEXT"
  $LIMIT_NEW && notify info "Agent queue: session limit reached, launches held until $(limit_held || print 'the reset')"
  record limited "$KEY · $LIMIT_TEXT$spent · log $log"
  telemetry limited "$KEY · $LIMIT_TEXT$spent · log $log"
elif (( rc == 0 )) && [[ -n "$loop_keys" ]]; then
  for k in "${loop_failed[@]}"; do
    note "fail: review could not run on $k"
    notify action "Agent queue: the code review could not run on ${k%% *}, so no PR was opened. Log: $log"
    TICKET="${k%% *}" record failed "$k · review could not run · log $log"
    TICKET="${k%% *}" telemetry failed "$k · review could not run · log $log"
  done
  note "done: loop $loop_keys · $loop_why$spent"
  record implemented "$KEY · loop: $loop_keys · $loop_why$spent · log $log"
  telemetry implemented "$KEY · loop: $loop_keys · $loop_why$spent · log $log"
elif (( rc == 0 )); then
  note "done: $KEY$spent"
  record implemented "$KEY$spent · log $log"
  telemetry implemented "$KEY$spent · log $log"
elif [[ "$(jq -r '.subtype // empty' "$result" 2>/dev/null)" == error_max_budget_usd ]]; then
  note "cap: stopped at the \$$cap budget (see $log)"
  notify urgent "Agent queue: an implementing session on $inhand hit the \$$cap cap and stopped. Log: $log" run_failed
  record cap "$KEY · stopped at the \$$cap budget, log $log"
  telemetry cap "$KEY · stopped at the \$$cap budget, log $log"
else
  counts=false
  note "fail: claude exited $rc (see $log)"
  notify urgent "Agent queue: an implementing session on $inhand failed (exit $rc). Log: $log" run_failed
  record failed "$KEY · claude exited $rc$spent · log $log"
  telemetry failed "$KEY · claude exited $rc$spent · log $log"
fi
if $counts && [[ "$(jq -r '.key // empty' "$HOME_DIR/launch.json" 2>/dev/null)" == "$KEY" ]]; then
  jq -c '.ended = true' "$HOME_DIR/launch.json" > "$HOME_DIR/launch.json.tmp.$$" 2>/dev/null &&
    mv "$HOME_DIR/launch.json.tmp.$$" "$HOME_DIR/launch.json" 2>/dev/null || rm -f "$HOME_DIR/launch.json.tmp.$$" 2>/dev/null || true
fi
