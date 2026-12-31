#!/bin/zsh
# Claude Code status line (`cdwr agent statusline install` sets it in ~/.claude/settings.json).
# Prints one line: model · directory · 5h and 7d plan usage when Claude Code sends them.
# The plan's `rate_limits` go to <queue home>/rate-limits.json and to the telemetry table
# `plan_usage` (plan-usage.sh), detached, so the status line never waits on the network. Prints
# nothing else and always exits 0.
exec 2>/dev/null

HERE="${0:A:h}"
source "$HERE/plan-usage.sh"

main() {
  local payload limits
  payload="$(cat)"
  jq -r '
    def pct: "\(. | floor)%";
    [ .model.display_name // empty,
      ((.workspace.current_dir // .cwd // "") | split("/") | last // "" | select(. != "")),
      (.rate_limits.five_hour.used_percentage // empty | "5h \(pct)"),
      (.rate_limits.seven_day.used_percentage // empty | "7d \(pct)") ] | join(" · ")' <<<"$payload" ||
    print
  # Only the two plan windows, each with both numbers; percentages to the column's two decimals
  limits="$(jq -cS '
    .rate_limits // {} | {five_hour, seven_day}
    | with_entries(select((.value.used_percentage | type) == "number" and (.value.resets_at | type) == "number")
        | .value = {used_percentage: (.value.used_percentage * 100 | round / 100), resets_at: (.value.resets_at | floor)})' \
    <<<"$payload")" || return 0
  [[ -n "$limits" && "$limits" != '{}' ]] || return 0
  plan_usage_record "$limits"
}

main
exit 0
