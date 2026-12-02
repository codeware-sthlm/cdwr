#!/bin/zsh
# The guard config the desk edits (README, "Guard config"), read from the queue's Supabase project:
# the desk's holds (guard_holds) and the area levels (guard_areas). Part of the kernel held for Håkan
# in hold-paths.txt: what it prints is added to the hold list the watch merges by (guard.jq
# `guard_overlay`, `merge_verdict`). Only ever adds holds; nothing here can release one.
#   guard-config.sh                 prints { holds, areas }, the rows as read
#   guard-config.sh --hold-lines    prints the holds the config adds, one `<glob>  # <reason>` per line,
#                                   in hold-paths.txt's form (review-diff.sh appends them to the list)
# Reads AGENT_SUPABASE_URL with AGENT_SUPABASE_ANON_KEY, else AGENT_SUPABASE_SERVICE_KEY, from the
# environment; the key travels on curl's stdin. Fails, printing nothing, when unconfigured, when a read
# fails or when a row doesn't validate against the kernel's areas and glob syntax: the watch then holds
# every PR that would merge on its own (fail closed).
set -euo pipefail

usage() { print -ru2 -- "usage: guard-config.sh [--hold-lines]"; exit 2 }
fail() { print -ru2 -- "guard-config.sh: $*"; exit 1 }
mode=json
if (( $# == 1 )) && [[ "$1" == --hold-lines ]]; then mode=lines
elif (( $# != 0 )); then usage; fi

here="${0:A:h}"
[[ -r "$here/guard.jq" ]] || fail "no guard.jq beside guard-config.sh"
url="${AGENT_SUPABASE_URL:-}"
key="${AGENT_SUPABASE_ANON_KEY:-${AGENT_SUPABASE_SERVICE_KEY:-}}"
[[ -n "$url" && -n "$key" ]] || fail "no AGENT_SUPABASE_URL or key"

# rows <table> <query>: the JSON array the read returns, else nothing and a failure
rows() {
  local out
  out="$({
    printf 'header = "apikey: %s"\n' "$key"
    [[ "$key" == eyJ* ]] && printf 'header = "Authorization: Bearer %s"\n' "$key"
    true
  } | curl --max-time 10 -sS -f -K - "${url%/}/rest/v1/$1?$2" 2>/dev/null)" || return 1
  jq -ce 'select(type == "array")' <<<"$out" 2>/dev/null
}

holds="$(rows guard_holds 'select=glob,reason,actor,at&order=glob')" || fail "guard_holds not read"
areas="$(rows guard_areas 'select=area,level,actor,at&order=area')" || fail "guard_areas not read"
config="$(jq -nc --argjson h "$holds" --argjson a "$areas" '{holds: $h, areas: $a}')"
# The same check the watch makes, so a row it would refuse fails here too
err="$(jq -nr -L "$here" --argjson c "$config" 'include "guard"; guard_overlay([]; $c).error // empty')" ||
  fail "guard.jq failed"
[[ -z "$err" ]] || fail "$err"
if [[ "$mode" == lines ]]; then
  jq -nr -L "$here" --argjson c "$config" 'include "guard"; guard_overlay([]; $c).holds[] | "\(.glob)  # \(.reason)"'
else
  print -r -- "$config"
fi
