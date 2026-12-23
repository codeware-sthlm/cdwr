#!/bin/zsh
# What a change widens or narrows in what a session, a workflow or the agent host may do: the
# capabilities the files that grant them hold at two git refs, and the direction the change moves.
# The sources are listed in capabilities.jq (`kind`); this script only reads them out of git, with
# nothing checked out, so a branch's own copy of this script and its jq can't hide a change.
#   capabilities.sh [-C <dir>] <base-ref> <head-ref>
#   capabilities.sh [-C <dir>] --set <ref>
# Prints {widened: [string], narrowed: [string], unchanged: bool} on stdout; with --set, the
# capabilities of the one ref as capabilities.jq `build_caps` reads them (the desk's guard page).
# Any error exits non-zero with nothing on stdout. A source it can't read is a widened `unreadable <path>`.
set -euo pipefail

usage() { print -ru2 -- "usage: capabilities.sh [-C <dir>] <base-ref> <head-ref> | [-C <dir>] --set <ref>"; exit 2 }
fail() { print -ru2 -- "capabilities.sh: $*"; exit 1 }

dir=.
if [[ "${1:-}" == -C ]]; then
  (( $# >= 2 )) || usage
  dir="$2"
  shift 2
fi
set_only=false
if [[ "${1:-}" == --set ]]; then
  (( $# == 2 )) || usage
  set_only=true
  shift
else
  (( $# == 2 )) || usage
fi
base="$1" head="${2:-}"
here="${0:A:h}"
[[ -r "$here/capabilities.jq" ]] || fail "no capabilities.jq beside the script"

work="$(mktemp -d)" || fail "no temp dir"
trap 'rm -rf "$work"' EXIT

# The sources a typed rule reads: a superset by glob, capabilities.jq decides what each one is
wanted() {
  case "$1" in
    .claude/settings*.json|.mcp.json) return 0 ;;
    .claude/skills/*/SKILL.md|.claude/agents/*.md|.claude/commands/*.md) return 0 ;;
    tools/cdwr/agent-queue/implement.sh|tools/cdwr/agent-queue/chat.sh|tools/cdwr/agent-queue/run.sh|tools/cdwr/agent-queue/triage.sh|tools/cdwr/agent-queue/apply.sh|tools/cdwr/agent-queue/daily.sh|tools/cdwr/agent-queue/desk.sh|tools/cdwr/agent-queue/platform.sh) return 0 ;;
    tools/cdwr/agent-queue/linear-tools.txt|tools/cdwr/agent-queue/lib.sh) return 0 ;;
    .github/workflows/*.yml|.github/workflows/*.yaml) return 0 ;;
    apps/agent-host/sudoers|apps/agent-host/Dockerfile) return 0 ;;
  esac
  return 1
}

# caps <ref> <out>: the capabilities of one ref
caps() {
  local ref="$1" out="$2" tree="$work/tree" rec meta src mode one
  local -a objs=()
  git -C "$dir" rev-parse --verify --quiet "$ref^{tree}" > /dev/null || fail "no such ref: $ref"
  git -C "$dir" ls-tree -r -z "$ref" > "$tree" || fail "can't list $ref"
  while IFS= read -r -d '' rec; do
    meta="${rec%%$'\t'*}"
    src="${rec#*$'\t'}"
    mode="${meta%% *}"
    if [[ "$mode" != 100644 && "$mode" != 100755 ]]; then
      # A symlink or a submodule where a source is read, or anywhere under .claude/, can't be read
      if wanted "$src" || [[ "$src" == .claude/* ]]; then
        one="$(jq -nc --arg p "$src" '{($p): null}')" || fail "jq failed"
        objs+=("$one")
      fi
      continue
    fi
    wanted "$src" || continue
    git -C "$dir" show "$ref:$src" > "$work/blob" || fail "can't read $src at $ref"
    one="$(jq -Rs --arg p "$src" '{($p): .}' < "$work/blob")" || fail "jq failed"
    objs+=("$one")
  done < "$tree"
  {
    print -r -- '{"files":'
    { print -r -- '{}'; (( ${#objs} )) && print -rl -- "${objs[@]}"; true } | jq -s 'add'
    print -r -- ',"tree":'
    jq -Rs 'split("\u0000") | map(select(length > 0) | split("\t") | {meta: (.[0] | split(" ")), path: (.[1:] | join("\t"))}
      | {mode: .meta[0], id: .meta[2], path: .path})' < "$tree"
    print -r -- '}'
  } | jq -c -L "$here" 'include "capabilities"; build_caps' > "$out" ||
    fail "can't read the sources of $ref"
}

caps "$base" "$work/base.json"
if $set_only; then
  cat "$work/base.json"
  exit 0
fi
caps "$head" "$work/head.json"
jq -n -c -L "$here" --slurpfile b "$work/base.json" --slurpfile h "$work/head.json" \
  'include "capabilities"; cap_diff($b[0]; $h[0])' > "$work/out.json" || fail "can't compare"
cat "$work/out.json"
