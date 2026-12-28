#!/bin/zsh
# Telemetry rows for the agent queue's Supabase project. Sourced; unconfigured or failing, it never fails the caller.
#   supabase_insert <table> <json>                           POST a row, or an array of rows
#   supabase_insert_checked <table> <json>                   same, but fails (non-zero) when the call did; succeeds when unconfigured
#   supabase_upsert <table> <on_conflict> <json> [merge|ignore]   same, resolving duplicates on the given columns (default merge)
#   telemetry_env <env file>                                 fills in the two variables from a plain KEY=VALUE file when unset
#   telemetry_on                                             succeeds when both are set
#   telemetry_run <started_at> <outcome> <ticket> <detail> <attended> <kind> <interval> <limit> <version>
#                                                            one row in `runs`; empty fields become null
#   telemetry_queue_state <last_run> <attended> <suggested> <job> <view json> [watch json] [renovate json] [devlog] [review] [deploy json] [notify json] [devlog next json] [suggest next json]
#                                                            upserts this host's row in `queue_state`; empty fields become null,
#                                                            a view that isn't JSON too; a watch and a renovate state, when
#                                                            given, are each patched on after (empty or invalid: null), then
#                                                            a devlog line (empty: null), then a review line (same), then
#                                                            a deploy state (empty or invalid: null), then the notify dial (same), then the devlog's next run (same), then the suggestion's next run (same)
#   notices_drain <queue home>                               moves the notify spool into `notices` (see the function)
#   notices_fallback <queue home>                            posts this host's urgent rows still pending 10 minutes after they arrived
#   telemetry_session <id> <kind> [state] [detail]           upserts the session's heartbeat in `sessions`;
#                                                            empty fields become null
#   supabase_delete <table> <query>                          DELETE the rows a PostgREST filter matches
#   supabase_select <table> <query>                          GET the rows a PostgREST query matches; prints the JSON array,
#                                                            `[]` when unconfigured, failing or not an array
#   supabase_patch <table> <query> <json>                    PATCH the rows a filter matches; prints the rows the server
#                                                            returned, `[]` when unconfigured or failing
#   telemetry_host_metrics                                   Linux only: one row of load, memory and disk in `host_metrics`,
#                                                            then this host's rows older than 7 days are deleted; roots
#                                                            overridable with HOST_METRICS_OS, _PROC, _SYS and _DISK
# Needs AGENT_SUPABASE_URL and AGENT_SUPABASE_SERVICE_KEY; without both it does nothing.
# The key travels on curl's stdin, never in its arguments, and is never printed. A body and the
# queue view go through a file or a pipe, never one argument, so a large view can't reach the limit.

# _supabase_key_config: curl's -K - config for the key. A new sb_secret_ or sb_publishable_ key is not a
# JWT, so it goes in apikey alone; only a legacy JWT key (eyJ…) is also sent as a Bearer token.
_supabase_key_config() {
  printf 'header = "apikey: %s"\n' "$AGENT_SUPABASE_SERVICE_KEY"
  if [[ "$AGENT_SUPABASE_SERVICE_KEY" == eyJ* ]]; then
    printf 'header = "Authorization: Bearer %s"\n' "$AGENT_SUPABASE_SERVICE_KEY"
  fi
}

_supabase_post() {
  local url=$1 prefer=$2 body=$3 strict=${4:-} msg tmp="" rc=0
  local -a data=(-d "$body")
  # One argument holds at most 128 KB: a large body (the queue view) goes through a file
  if (( ${#body} > 65536 )); then
    tmp="$(mktemp)" && print -rn -- "$body" > "$tmp" && data=(--data-binary "@$tmp")
  fi
  if ! msg="$(_supabase_key_config |
    curl --max-time 10 -sS -f -K - -X POST \
      -H 'Content-Type: application/json' -H "Prefer: $prefer" \
      "${data[@]}" "$url" 2>&1 >/dev/null)"; then
    rc=1
    msg="warn: supabase ${url##*/rest/v1/} failed: ${msg//$'\n'/ }"
    msg="${msg//$AGENT_SUPABASE_SERVICE_KEY/***}"
    if (( $+functions[note] )); then note "$msg"; else print -ru2 -- "$msg"; fi
  fi
  [[ -z "$tmp" ]] || rm -f "$tmp"
  # Only a caller that asks (strict) learns of a failure; the rest keep going
  [[ -n "$strict" ]] && return $rc
  return 0
}

_supabase_delete() {
  local url=$1 msg
  if ! msg="$(_supabase_key_config |
    curl --max-time 10 -sS -f -K - -X DELETE -H 'Prefer: return=minimal' "$url" 2>&1 >/dev/null)"; then
    msg="warn: supabase ${url##*/rest/v1/} failed: ${msg//$'\n'/ }"
    msg="${msg//$AGENT_SUPABASE_SERVICE_KEY/***}"
    if (( $+functions[note] )); then note "$msg"; else print -ru2 -- "$msg"; fi
  fi
  return 0
}

# _supabase_rows <method> <url> [json] [strict]: prints the JSON array the call returns, `[]` otherwise;
# with strict a failure prints nothing and returns 1, so an empty answer can't stand for a failed one.
# With -f and -sS a success writes only the body and a failure only the error, so both can be read from one capture.
_supabase_rows() {
  local method=$1 url=$2 body=${3:-} strict=${4:-} out msg
  local -a data
  [[ -z "$body" ]] || data=(-H 'Content-Type: application/json' -H 'Prefer: return=representation' -d "$body")
  if ! out="$(_supabase_key_config |
    curl --max-time 10 -sS -f -K - -X "$method" "${data[@]}" "$url" 2>&1)"; then
    msg="warn: supabase ${url##*/rest/v1/} failed: ${out//$'\n'/ }"
    msg="${msg//$AGENT_SUPABASE_SERVICE_KEY/***}"
    if (( $+functions[note] )); then note "$msg"; else print -ru2 -- "$msg"; fi
    [[ -n "$strict" ]] && return 1
    print -r -- '[]'
    return 0
  fi
  if [[ "$(jq -r 'type' <<<"$out" 2>/dev/null)" == array ]]; then print -r -- "$out"
  elif [[ -n "$strict" ]]; then return 1
  else print -r -- '[]'; fi
  return 0
}

supabase_select() {
  if [[ -z "${AGENT_SUPABASE_URL:-}" || -z "${AGENT_SUPABASE_SERVICE_KEY:-}" ]]; then print -r -- '[]'; return 0; fi
  _supabase_rows GET "${AGENT_SUPABASE_URL%/}/rest/v1/$1?$2"
}

# supabase_select_checked <table> <query>: as supabase_select, but returns 1 when the read failed or
# telemetry is off
supabase_select_checked() {
  telemetry_on || return 1
  _supabase_rows GET "${AGENT_SUPABASE_URL%/}/rest/v1/$1?$2" "" strict
}

supabase_patch() {
  if [[ -z "${AGENT_SUPABASE_URL:-}" || -z "${AGENT_SUPABASE_SERVICE_KEY:-}" ]]; then print -r -- '[]'; return 0; fi
  _supabase_rows PATCH "${AGENT_SUPABASE_URL%/}/rest/v1/$1?$2" "$3" "${4:-}"
}

supabase_insert() {
  [[ -n "${AGENT_SUPABASE_URL:-}" && -n "${AGENT_SUPABASE_SERVICE_KEY:-}" ]] || return 0
  _supabase_post "${AGENT_SUPABASE_URL%/}/rest/v1/$1" 'return=minimal' "$2"
}

supabase_insert_checked() {
  [[ -n "${AGENT_SUPABASE_URL:-}" && -n "${AGENT_SUPABASE_SERVICE_KEY:-}" ]] || return 0
  _supabase_post "${AGENT_SUPABASE_URL%/}/rest/v1/$1" 'return=minimal' "$2" strict
}

# supabase_insert_returning <table> <json>: inserts the row and prints the stored rows as an array, for
# the id the database gave. Returns 1 when the insert failed or telemetry is off.
supabase_insert_returning() {
  telemetry_on || return 1
  _supabase_rows POST "${AGENT_SUPABASE_URL%/}/rest/v1/$1" "$2" strict
}

supabase_upsert() {
  [[ -n "${AGENT_SUPABASE_URL:-}" && -n "${AGENT_SUPABASE_SERVICE_KEY:-}" ]] || return 0
  local resolution=merge-duplicates
  [[ "${4:-merge}" == ignore ]] && resolution=ignore-duplicates
  _supabase_post "${AGENT_SUPABASE_URL%/}/rest/v1/$1?on_conflict=$2" "resolution=$resolution,return=minimal" "$3" "${5:-}"
}

supabase_delete() {
  [[ -n "${AGENT_SUPABASE_URL:-}" && -n "${AGENT_SUPABASE_SERVICE_KEY:-}" ]] || return 0
  _supabase_delete "${AGENT_SUPABASE_URL%/}/rest/v1/$1?$2"
}

telemetry_on() { [[ -n "${AGENT_SUPABASE_URL:-}" && -n "${AGENT_SUPABASE_SERVICE_KEY:-}" ]]; }

# The two variables read as text, never sourced; whatever is already set wins. The key stays a
# shell variable and is never exported (an exported one is unexported here), so no child inherits
# it: a command that needs it names it on its own line.
telemetry_env() {
  local file=$1 line key value
  if ! telemetry_on && [[ -r "$file" ]]; then
    for line in "${(@f)$(<"$file")}"; do
      [[ "$line" == AGENT_SUPABASE_(URL|SERVICE_KEY)=* ]] || continue
      key="${line%%=*}"; value="${line#*=}"
      value="${${value#[\"\']}%[\"\']}"
      [[ -n "${(P)key:-}" ]] || typeset -g "$key=$value"
    done
  fi
  [[ -z "${AGENT_SUPABASE_SERVICE_KEY+x}" ]] || typeset +x AGENT_SUPABASE_SERVICE_KEY
  return 0
}

# telemetry_env_search <checkout>: the container's vault file (AGENT_QUEUE_VAULT_FILE), the env file
# named in the environment (AGENT_QUEUE_ENV_FILE), the checkout's tools/cdwr/.env, else the main
# checkout's, where a linked worktree has it
telemetry_env_search() {
  local checkout=$1 common env_file
  # A key the shell exported stays out of every child's environment, git's included, whether
  # or not a file is read
  [[ -z "${AGENT_SUPABASE_SERVICE_KEY+x}" ]] || typeset +x AGENT_SUPABASE_SERVICE_KEY
  common="$(git -C "$checkout" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)"
  for env_file in "${AGENT_QUEUE_VAULT_FILE:-}" "${AGENT_QUEUE_ENV_FILE:-}" "$checkout/tools/cdwr/.env" "${common:+${common:h}/tools/cdwr/.env}"; do
    [[ -n "$env_file" ]] && telemetry_env "$env_file"
    telemetry_on && break
  done
  return 0
}

# The machine's stable name; run.sh has the same in lib.sh as host_id
telemetry_host() { [[ "$(uname)" == Darwin ]] && scutil --get LocalHostName 2>/dev/null || hostname -s; }

telemetry_run() {
  telemetry_on || return 0
  local body
  body="$(jq -nc --arg started "$1" --arg outcome "$2" --arg ticket "$3" --arg detail "$4" \
    --arg attended "$5" --arg kind "$6" --arg interval "$7" --arg limit "$8" --arg version "$9" \
    --arg host "$(telemetry_host)" --arg finished "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '
    def orNull: if . == "" then null else . end;
    {started_at: $started, finished_at: $finished, outcome: $outcome, ticket: ($ticket | orNull),
     detail: ($detail | orNull), host: $host,
     attended: (if $attended == "true" then true elif $attended == "false" then false else null end),
     job: {kind: $kind, interval: ($interval | tonumber? // null), limit: ($limit | tonumber? // null),
           version: ($version | orNull)}}')" || return 0
  supabase_insert runs "$body"
}

telemetry_queue_state() {
  telemetry_on || return 0
  local body
  body="$(jq -nc --arg last_run "$1" --arg attended "$2" --arg suggested "$3" --arg job "$4" --rawfile view <(print -rn -- "$5") \
    --arg host "$(telemetry_host)" --arg now "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '
    def orNull: if . == "" then null else . end;
    {host: $host, at: $now, last_run: ($last_run | orNull), attended: ($attended | orNull),
     suggested: ($suggested | orNull), job: ($job | orNull), view: ($view | try fromjson catch null)}')" || return 0
  supabase_upsert queue_state host "$body" merge
  (( $# >= 6 )) || return 0
  # The watch goes in its own patch so that, before the migration is applied, only this call
  # fails (a warn) and the row itself still lands. An empty or invalid watch clears the column,
  # so a host whose watch.json is gone never serves a stale one
  supabase_patch queue_state "host=eq.$(jq -rn --arg h "$(telemetry_host)" '$h | @uri')" \
    "$(jq -nc --rawfile w <(print -rn -- "$6") '{watch: ($w | try fromjson catch null)}')" >/dev/null || return 0
  # The Renovate state the same way, in a patch of its own for its own migration
  (( $# >= 7 )) || return 0
  supabase_patch queue_state "host=eq.$(jq -rn --arg h "$(telemetry_host)" '$h | @uri')" \
    "$(jq -nc --rawfile r <(print -rn -- "$7") '{renovate: ($r | try fromjson catch null)}')" >/dev/null || return 0
  # The devlog line too, in a patch of its own for its own migration
  (( $# >= 8 )) || return 0
  supabase_patch queue_state "host=eq.$(jq -rn --arg h "$(telemetry_host)" '$h | @uri')" \
    "$(jq -nc --arg d "$8" 'def orNull: if . == "" then null else . end; {devlog: ($d | orNull)}')" >/dev/null || return 0
  # And the review line, in a patch of its own for its own migration
  (( $# >= 9 )) || return 0
  supabase_patch queue_state "host=eq.$(jq -rn --arg h "$(telemetry_host)" '$h | @uri')" \
    "$(jq -nc --arg r "$9" 'def orNull: if . == "" then null else . end; {review: ($r | orNull)}')" >/dev/null || return 0
  # And the deploy state, in a patch of its own for its own migration; empty or invalid clears it
  (( $# >= 10 )) || return 0
  supabase_patch queue_state "host=eq.$(jq -rn --arg h "$(telemetry_host)" '$h | @uri')" \
    "$(jq -nc --rawfile d <(print -rn -- "${10}") '{deploy: ($d | try fromjson catch null)}')" >/dev/null || return 0
  # And the notify dial, {level, muteUntil}, the same way
  (( $# >= 11 )) || return 0
  supabase_patch queue_state "host=eq.$(jq -rn --arg h "$(telemetry_host)" '$h | @uri')" \
    "$(jq -nc --rawfile n <(print -rn -- "${11}") '{notify: ($n | try fromjson catch null)}')" >/dev/null || return 0
  # And the devlog's next run, {state, next, hour, text}, the same way
  (( $# >= 12 )) || return 0
  supabase_patch queue_state "host=eq.$(jq -rn --arg h "$(telemetry_host)" '$h | @uri')" \
    "$(jq -nc --rawfile n <(print -rn -- "${12}") '{devlog_next: ($n | try fromjson catch null)}')" >/dev/null || return 0
  # And the suggestion's next reel, {state, next, hour, open, cards, text}, the same way
  (( $# >= 13 )) || return 0
  supabase_patch queue_state "host=eq.$(jq -rn --arg h "$(telemetry_host)" '$h | @uri')" \
    "$(jq -nc --rawfile n <(print -rn -- "${13}") '{suggest_next: ($n | try fromjson catch null)}')" >/dev/null || return 0
}

# notices_drain <queue home>: moves the queue home's notify spool into `notices`, oldest file first.
# A row's id is `<host>:<file name>`, so a resent row is ignored; a file goes once its row is in.
# A pass where no insert failed stamps notices-drained-at (epoch seconds), which tells notify.sh a
# drain is alive and it may spool. An urgent file still there 10 minutes after its `at` is posted
# straight to Slack and goes. Without the key nothing is inserted: each file the dial lets through
# is posted, and every file goes once posted or held. notify.sh beside the spool decides and posts.
# A notices-drain.lock directory keeps the scheduler's drain and the container sampler's apart.
notices_drain() {
  local home=$1 spool="$1/notify-spool" lock="$1/notices-drain.lock" notify="$1/notify.sh"
  local file host row level text age failed=false rc
  [[ -x "$notify" ]] || return 0
  if [[ -d "$lock" && -n "$(find "$lock" -maxdepth 0 -mmin +5 2>/dev/null)" ]]; then rm -rf "$lock"; fi
  mkdir "$lock" 2>/dev/null || return 0
  host="$(telemetry_host)"
  for file in "$spool"/*.json(N.Om); do
    # The level, the age in seconds and the row, on one line (the row is compact JSON, its text's
    # newlines escaped); a file that can't be read goes. An `at` that is no ISO time reads as now,
    # and a source or ticket that is no string as null, so one bad file can't fail every insert
    if ! { IFS=$'\x1f' read -r level age row <<<"$(jq -r --arg host "$host" --arg name "${file:t:r}" '
        select((.text | type) == "string" and .text != "")
        | (if .level == "urgent" or .level == "info" then .level else "action" end) as $level
        | ((.at | strings | sub("\\.[0-9]+"; "") | fromdateiso8601?) // null) as $t
        | [$level, (now - ($t // now) | floor | tostring),
           ({id: ($host + ":" + $name), at: (if $t == null then now | todate else .at end), host: $host,
             level: $level, source: ((.source | strings) // null), ticket: ((.ticket | strings) // null),
             push: (if (.push | IN("deploy", "sentry", "run_failed", "approval", "parked", "waiting")) then .push else null end),
             text: .text} | tojson)]
        | join("\u001f")' "$file" 2>/dev/null)" && [[ -n "$row" ]] }; then
      rm -f "$file"
      continue
    fi
    text="$(jq -r '.text' <<<"$row")"
    if telemetry_on; then
      if supabase_upsert notices id "$row" ignore strict; then
        rm -f "$file"
        continue
      fi
      failed=true
      if [[ "$level" == urgent ]] && (( age > 600 )); then
        "$notify" --send urgent "$text" && rm -f "$file"
      fi
    elif "$notify" --passes "$level"; then
      rc=0; "$notify" --send "$level" "$text" || rc=$?
      # Kept for the next pass when the post failed, gone when there is no webhook to post to
      (( rc == 1 )) || rm -f "$file"
    else
      rm -f "$file"
    fi
  done
  if telemetry_on && ! $failed; then date +%s > "$home/notices-drained-at"; fi
  rmdir "$lock" 2>/dev/null
  return 0
}

# notices_fallback <queue home>: the Mac's own relay for when the container's is down. Posts this host's
# `urgent` rows still `pending` AGENT_QUEUE_NOTICE_FALLBACK_SECONDS (600) after they reached the table,
# oldest first, 20 at most, and only with a webhook. Each row is claimed first (`forwarded`), which
# keeps a later relay pass off it; a failed post sets this claim back to `pending`. Never fails.
notices_fallback() {
  local home=$1 host rows row id text cutoff claimed claimed_at rc
  telemetry_on || return 0
  [[ -x "$home/notify.sh" ]] || return 0
  # Without a webhook nothing is claimed, so rows aren't flipped back and forth every tick
  "$home/notify.sh" --webhook </dev/null || return 0
  host="$(jq -rn --arg h "$(telemetry_host)" '$h | @uri')"
  cutoff="$(jq -nr --argjson s "${AGENT_QUEUE_NOTICE_FALLBACK_SECONDS:-600}" '(now - $s) | floor | todate')"
  rows="$(supabase_select_checked notices "host=eq.$host&level=eq.urgent&state=eq.pending&received_at=lt.$cutoff&order=received_at.asc&limit=20&select=id,text")" || return 0
  for row in "${(@f)$(jq -c '.[]' <<<"$rows" 2>/dev/null)}"; do
    [[ -n "$row" ]] || continue
    id="$(jq -r '.id | @uri' <<<"$row")"
    text="$(jq -r '.text' <<<"$row")"
    # The claim prints the rows it changed: none means the relay got there first. A claim that fails ends the pass
    # Microseconds tell this claim from a relay mark, which is written in whole seconds
    claimed_at="$(jq -nr 'now as $t | ($t | floor | todate | sub("Z$"; "")) + "." + ((($t * 1000000 | floor) % 1000000) + 1000000 | tostring | .[1:]) + "Z"')"
    claimed="$(supabase_patch notices "id=eq.$id&state=eq.pending" \
      "$(jq -nc --arg at "$claimed_at" '{state: "forwarded", forwarded_at: $at}')" strict)" || return 0
    jq -e 'length > 0' <<<"$claimed" >/dev/null 2>&1 || continue
    rc=0
    "$home/notify.sh" --send urgent "$text" </dev/null || rc=$?
    (( rc == 0 )) && continue
    # Undoes this claim only: a row the relay has marked since stays as it is
    supabase_patch notices "id=eq.$id&state=eq.forwarded&forwarded_at=eq.$claimed_at" '{"state":"pending","forwarded_at":null}' >/dev/null || true
    (( rc == 3 )) && return 0
  done
  return 0
}

# telemetry_session <id> <kind> [state] [detail] [strict] [ticket] [started_at]: an empty or missing
# state or detail is null; with strict, a failed send returns 1 (the container's relay tries it again).
# ticket is sent when passed, empty as null (a cleared ticket); started_at only when not empty
telemetry_session() {
  telemetry_on || return 0
  local body
  body="$(jq -nc --arg id "$1" --arg kind "$2" --arg state "${3:-}" --arg detail "${4:-}" \
    --arg host "$(telemetry_host)" --arg now "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    --arg ticket "${6:-}" --arg started "${7:-}" --argjson has_ticket "$(( $# >= 6 ? 1 : 0 ))" '
    def orNull: if . == "" then null else . end;
    {id: $id, host: $host, kind: $kind, last_seen: $now, state: ($state | orNull), detail: ($detail | orNull)}
    + (if $has_ticket == 1 then {ticket: ($ticket | orNull)} else {} end)
    + (if $started != "" then {started_at: $started} else {} end)')" || return 0
  supabase_upsert sessions id "$body" merge "${5:-}"
}

# telemetry_host_metrics [exposed]: exposed is a JSON array of names, the container's credentials
# check (entrypoint.sh), sent as the row's `exposed`; left out without it
telemetry_host_metrics() {
  telemetry_on || return 0
  [[ "${HOST_METRICS_OS:-$(uname)}" == Linux ]] || return 0
  local proc="${HOST_METRICS_PROC:-/proc}" sys="${HOST_METRICS_SYS:-/sys}" disk="${HOST_METRICS_DISK:-/work}"
  [[ -d "$disk" ]] || disk=/
  local -a load df_out
  local cores body boot host cutoff mem_total mem_available swap_total swap_free cg_current cg_max
  [[ -r "$proc/loadavg" ]] || return 0
  load=(${(s: :)$(<"$proc/loadavg")})
  # Host-wide like /proc/loadavg; nproc follows the container's cpuset
  cores=
  [[ -r "$proc/cpuinfo" ]] && cores="$(grep -c '^processor' "$proc/cpuinfo" 2>/dev/null)"
  [[ "$cores" == <-> && "$cores" != 0 ]] || cores="$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null)" || return 0
  # /proc/meminfo is in kB
  mem_total="$(awk '$1 == "MemTotal:" {printf "%.0f", $2 * 1024}' "$proc/meminfo" 2>/dev/null)"
  mem_available="$(awk '$1 == "MemAvailable:" {printf "%.0f", $2 * 1024}' "$proc/meminfo" 2>/dev/null)"
  swap_total="$(awk '$1 == "SwapTotal:" {printf "%.0f", $2 * 1024}' "$proc/meminfo" 2>/dev/null)"
  swap_free="$(awk '$1 == "SwapFree:" {printf "%.0f", $2 * 1024}' "$proc/meminfo" 2>/dev/null)"
  # Used + Available, so reserved blocks are left out and the used share matches df's Use%
  df_out=(${(s: :)$(df -Pk "$disk" 2>/dev/null | awk 'NR == 2 {printf "%.0f %.0f", ($3 + $4) * 1024, $4 * 1024}')})
  # Absent files and `max` are not numbers, so they turn into null
  cg_current= cg_max=
  [[ -r "$sys/fs/cgroup/memory.current" ]] && cg_current="$(<"$sys/fs/cgroup/memory.current")"
  [[ -r "$sys/fs/cgroup/memory.max" ]] && cg_max="$(<"$sys/fs/cgroup/memory.max")"
  host="$(telemetry_host)"
  body="$(jq -nc --arg host "$host" --arg cores "$cores" --arg l1 "${load[1]:-}" --arg l5 "${load[2]:-}" \
    --arg l15 "${load[3]:-}" --arg mt "$mem_total" --arg ma "$mem_available" --arg st "$swap_total" \
    --arg sf "$swap_free" --arg dt "${df_out[1]:-}" --arg df "${df_out[2]:-}" \
    --arg cc "$cg_current" --arg cm "$cg_max" --arg exposed "${1:-}" '
    def num: tonumber? // null;
    {host: $host, cores: ($cores | num), load1: ($l1 | num), load5: ($l5 | num), load15: ($l15 | num),
     mem_total: ($mt | num), mem_available: ($ma | num), swap_total: ($st | num), swap_free: ($sf | num),
     disk_total: ($dt | num), disk_free: ($df | num), cgroup_mem_current: ($cc | num), cgroup_mem_max: ($cm | num)}
    | if [.cores, .load1, .load5, .load15, .mem_total, .mem_available, .swap_total, .swap_free, .disk_total, .disk_free]
        | any(. == null) then empty else . end
    | if $exposed == "" then . else .exposed = ($exposed | fromjson) end')" || return 0
  [[ -n "$body" ]] || return 0
  # The host's boot report, when it has handed one over
  boot="$(jq -c '{boot_at: (.bootAt // null), boot_reason: (.reason // null)}' \
    "${AGENT_QUEUE_HOME:-$HOME/.cdwr/agent-queue}/nuc-boot.json" 2>/dev/null)" || boot=
  [[ -n "$boot" ]] && body="$(jq -c --argjson boot "$boot" '. + $boot' <<<"$body")"
  # Before the exposed or boot columns exist (their migrations race the image deploy and the host
  # install) the row goes without them, so the heartbeat never stops for want of them
  if [[ -n "${1:-}" || -n "$boot" ]]; then
    _supabase_post "${AGENT_SUPABASE_URL%/}/rest/v1/host_metrics" 'return=minimal' "$body" strict ||
      supabase_insert host_metrics "$(jq -c 'del(.exposed, .boot_at, .boot_reason)' <<<"$body")"
  else
    supabase_insert host_metrics "$body"
  fi
  cutoff="$(jq -nr 'now - 7 * 86400 | todate')" || return 0
  supabase_delete host_metrics "host=eq.$(jq -nr --arg h "$host" '$h | @uri')&at=lt.$cutoff"
  return 0
}
