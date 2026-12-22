#!/bin/zsh
# The only GitHub REST read with a query string an agent may make. A query in a raw `gh api` path
# is a glob to zsh unquoted, and quoted it no longer matches the allow rule's prefix, so this
# builds the query from key=value fields and always sends GET.
#   gh-get.sh <path> [key=value ...] [--jq <expr>]
# <path> is relative to repos/codeware-sthlm/cdwr, e.g. gh-get.sh actions/runs per_page=1 branch=main
set -euo pipefail
setopt extended_glob

usage() { print -ru2 -- "usage: gh-get.sh <path> [key=value ...] [--jq <expr>]"; exit 2 }
fail() { print -ru2 -- "gh-get.sh: $1"; exit 2 }

(( $# )) || usage
rel=$1; shift
[[ "$rel" == [A-Za-z0-9_][A-Za-z0-9._/:@+,~-]# ]] || fail "not a repo path: $rel"
[[ "/$rel/" != */../* ]] || fail "not a repo path: $rel"

typeset -a fields=() jq=()
while (( $# )); do
  case "$1" in
    --jq)
      (( $# == 2 )) || usage
      # jq reads the process environment, the session's GitHub token included, and loads modules from files
      [[ "$2" != *(env|ENV|import|include)* ]] || fail "--jq may not use env, \$ENV, import or include"
      jq=(--jq "$2"); shift 2 ;;
    [a-z_][a-z0-9_]#=*)
      fields+=(-f "$1"); shift ;;
    *) fail "not a key=value field: $1" ;;
  esac
done

exec gh api --method GET "repos/codeware-sthlm/cdwr/$rel" "${fields[@]}" "${jq[@]}"
