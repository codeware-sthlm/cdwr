# A stream-json line of claude -p into the status line's limits object (plan-usage.sh record):
# {five_hour, seven_day}, each {used_percentage, resets_at}, only the windows the line carries.
# A rate_limit_event without unifiedWindows (a rejection) gives {}; any other line nothing.
select(.type == "rate_limit_event")
| .rate_limit_info.unifiedWindows // {}
| {five_hour, seven_day}
| with_entries(select((.value.utilization | type) == "number" and (.value.resetsAt | type) == "number")
    | .value = {used_percentage: (.value.utilization * 10000 | round / 100), resets_at: (.value.resetsAt | floor)})
