#!/bin/zsh
# The diff a session's code review reads: everything a ticket worktree holds beyond origin/main,
# committed or not, untracked files included, as one diff against the merge base, written into
# the worktree's git dir, where nothing commits it. An implement run gets its own
# `git diff origin/main...HEAD` and `git diff <path>` denied in practice (the implement-run
# memory), whatever the `Bash(git *)` rule says, and may not pipe git into a file, so
# settings.json and implement.sh allow this script instead.
# It also prints the PR-ready comment's Merge line (guard.jq `hold_check_lines`): the diff's
# files against the hold-paths.txt on origin/main, the list the watch reads too, never the
# branch's own copy, plus the desk's holds when guard-config.sh can read them. An implement run has
# no Supabase key, so its Merge line predicts from the file alone and the watch decides with both.
# The session can't run that jq call itself.
#   review-diff.sh <worktree>    prints the path of the diff it wrote, the Merge line, then the
#                                Capabilities line (the full diff goes to capabilities.json beside it)
set -euo pipefail
setopt extended_glob

usage() { print -ru2 -- "usage: review-diff.sh <worktree>"; exit 2 }
refuse() { print -ru2 -- "review-diff.sh: $*"; exit 2 }
(( $# == 1 )) || usage

wt="${1:A}"
[[ "$wt" == */codeware-cod-(#b)(<->) && -d "$wt" ]] || refuse "not a ticket worktree: $wt"
ticket="$match[1]"
head="$(git -C "$wt" symbolic-ref --quiet --short HEAD)" || refuse "no branch checked out in $wt"
[[ "$head" == cod-$ticket-[a-z0-9-]## ]] || refuse "$wt has $head checked out, not a branch of cod-$ticket"
# A linked worktree's git dir is its own, under the main checkout's .git/worktrees
dir="$(git -C "$wt" rev-parse --path-format=absolute --git-dir)"
# Best effort: a blip at GitHub leaves the last fetched origin/main, which is still a diff worth reading
git -C "$wt" fetch --quiet origin main ||
  print -ru2 -- "review-diff.sh: fetch failed, diffing against the last fetched origin/main"
base="$(git -C "$wt" merge-base origin/main HEAD)" || refuse "no merge base with origin/main in $wt"
out="$dir/review.diff"
trap 'rm -f "$out.$$"' EXIT
{
  # Fixed prefixes, whatever the host's diff config says: the Merge line reads `a/` and `b/`
  git -C "$wt" diff --src-prefix=a/ --dst-prefix=b/ "$base"
  # Untracked files, which no diff against a commit shows; --no-index exits 1 on a difference
  git -C "$wt" ls-files --others --exclude-standard -z | while IFS= read -r -d '' file; do
    git -C "$wt" diff --no-index --src-prefix=a/ --dst-prefix=b/ -- /dev/null "$file" || true
  done
} > "$out.$$"
mv -f "$out.$$" "$out"
print -r -- "$out"
here="${0:A:h}"
if [[ ! -r "$here/guard.jq" ]]; then
  merge="Merge: held: no guard.jq beside review-diff.sh"
elif ! list="$(git -C "$wt" show origin/main:tools/cdwr/agent-queue/hold-paths.txt 2>/dev/null)"; then
  merge="Merge: held: no hold list on origin/main"
else
  # The desk's holds, best effort: an implement run has no Supabase key, so this fails there and the
  # Merge line predicts from the file alone; the watch decides with both
  if desk="$("$here/guard-config.sh" --hold-lines 2>/dev/null)" && [[ -n "$desk" ]]; then
    list="$list"$'\n'"$desk"
  fi
  merge="$({ print -r -- "$list"; cat "$out" } | jq -nrR -L "$here" 'include "guard"; hold_check_lines([inputs])')" ||
    merge="Merge: held: the hold list could not be read"
fi
# Main's ruleset: a file under a required_reviewers pattern waits for Håkan's approval on GitHub
# before the watch merges it (guard.jq `ruleset_gate`). Read best effort; the watch decides
if [[ "$merge" == "Merge: merging on its own"* ]]; then
  if rules="$(gh api 'repos/codeware-sthlm/cdwr/rules/branches/main?per_page=100' 2>/dev/null)" &&
    line="$(jq -nrR -L "$here" --argjson rules "$rules" 'include "guard";
      if ($rules | type) != "array" then error("no rules") else . end
      | [ inputs | select(startswith("diff --git ")) | capture("^diff --git a/(?<a>.*) b/(?<b>.*)$") | .a, .b ]
      | { files: { nodes: [ unique[] | { path: . } ] } } | (review_paths($rules) // []) as $p
      | if ($p | length) == 0 then ""
        else "Merge: merging on its own once Håkan approves on GitHub: \($p[0])"
             + (if ($p | length) > 1 then ", +\(($p | length) - 1) more" else "" end) end' < "$out" 2>/dev/null)"; then
    [[ -n "$line" ]] && merge="$line"
  else
    merge="$merge (main's review rules not read)"
  fi
fi
# The capability diff, from the capabilities.sh installed beside this script, against the merge base.
# Read from commits: what is uncommitted is not in HEAD, which is acceptable, the session runs this
# after its last commit. Fails closed: no read is a held merge.
caps="$dir/capabilities.json"
rm -f "$caps"
capline="Capabilities: not read"
widened=false
if [[ -r "$here/capabilities.sh" ]] && json="$(zsh "$here/capabilities.sh" -C "$wt" "$base" HEAD 2>/dev/null)" &&
  line="$(print -r -- "$json" | jq -er '
    if (.widened | length) > 0 then "widened: " + .widened[0] + (if (.widened | length) > 1 then ", +\((.widened | length) - 1) more" else "" end)
    elif (.narrowed | length) > 0 then "narrowed: " + .narrowed[0] + (if (.narrowed | length) > 1 then ", +\((.narrowed | length) - 1) more" else "" end)
    elif .unchanged == true then "unchanged"
    else error("no verdict") end' 2>/dev/null)"; then
  print -r -- "$json" > "$caps"
  capline="Capabilities: $line"
  [[ "$line" == widened:* ]] && widened=true
fi
if [[ "$merge" != "Merge: held:"* ]]; then
  if [[ "$capline" == "Capabilities: not read" ]]; then
    merge="Merge: held: the capability diff was not read"
  elif $widened; then
    merge="Merge: held: widens the agent's capabilities"
  fi
fi
print -r -- "$merge"
print -r -- "$capline"
