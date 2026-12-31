# Sourced, functions only: plan_usage_send and plan_usage_record put the plan's `rate_limits` (5h and 7d windows) in
# <queue home>/rate-limits.json and the telemetry table `plan_usage`. The status line and the run
# scripts source it.
# zstat only: the stat builtin would shadow the stat that github-app.sh runs
zmodload -F zsh/stat b:zstat 2>/dev/null
PLAN_USAGE_DIR="${${(%):-%x}:A:h}"

# plan_usage_send <limits json>: one row per window in `plan_usage`, then rows older than 14 days go
plan_usage_send() {
  setopt local_options no_err_exit
  local limits=$1 rows cutoff env_file common main_env=""
  if ! telemetry_on 2>/dev/null; then
    source "$PLAN_USAGE_DIR/telemetry.sh" || return 0
    # The file named in the environment, else this checkout's, else the main checkout's,
    # which is where a linked worktree finds the credentials
    common="$(git -C "$PLAN_USAGE_DIR" rev-parse --path-format=absolute --git-common-dir)" &&
      main_env="${common:h}/tools/cdwr/.env"
    for env_file in "${AGENT_QUEUE_ENV_FILE:-}" "$PLAN_USAGE_DIR/../.env" "$main_env"; do
      [[ -n "$env_file" ]] && telemetry_env "$env_file"
      telemetry_on && break
    done
    telemetry_on || return 0
  fi
  rows="$(jq -c --arg host "$(telemetry_host)" '
    (now | floor | todate) as $now
    | to_entries | map({kind: .key, resets_at: (.value.resets_at | todate),
      used_percentage: .value.used_percentage, sampled_at: $now, host: $host})' <<<"$limits")" || return 0
  # A value already there gets the newer sample time, so a flat value reads as current
  supabase_upsert plan_usage kind,resets_at,used_percentage "$rows" merge
  cutoff="$(jq -nr 'now - 14 * 86400 | todate')" || return 0
  supabase_delete plan_usage "sampled_at=lt.$cutoff"
}

# plan_usage_record <limits json> [force]: the file and a row when the value changed, at most once a minute, and
# again every 10 minutes while it holds, so the desk sees a live session and a failed send is retried.
# `force` skips that wait
plan_usage_record() {
  # The run scripts call it under err_exit, and the files are missing on a fresh host
  setopt local_options no_err_exit
  local limits=$1 force=${2:-} state="${AGENT_QUEUE_HOME:-${CDWR_HOME:-$HOME/.cdwr}/agent-queue}"
  local file="$state/rate-limits.json" sent="$state/rate-limits.sent" last="" wait=60
  mkdir -p "$state" || return 0
  [[ -r "$sent" && "$(<"$sent")" == "$limits" ]] && wait=600
  [[ -e "$sent" ]] && last="$(zstat +mtime "$sent")"
  [[ "$force" != force && "$last" == <-> ]] && (( $(date +%s) - last < wait )) && return 0
  jq -nc --argjson limits "$limits" '{at: (now | floor | todate), rate_limits: $limits}' > "$file.tmp.$$" &&
    mv -f "$file.tmp.$$" "$file" || rm -f "$file.tmp.$$"
  # Marked first, so a status line redrawn while this sends doesn't send again. The send lets go
  # of stdout, or Claude Code would wait for it to close
  print -r -- "$limits" > "$sent"
  ( plan_usage_send "$limits" ) </dev/null >/dev/null 2>&1 &!
  return 0
}
