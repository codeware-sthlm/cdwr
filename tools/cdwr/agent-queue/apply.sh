#!/bin/zsh
# Sourced by run.sh, after lib.sh, waits.sh, deploy-watch.sh and triage.sh: the apply list (the items
# of a merged ticket's PR-ready comment, applied in order with the desk's write credentials: the
# closed argument patterns, the dry runs, the waits and the ticking), and the docs import that follows
# a production deploy of the cms (docs_sync). It uses run.sh's helpers (note, linear, watch,
# $HOME_DIR, $REPO, COMMENT_READ and COMMENT_UPDATE…), so it never runs on its own.

# The apply list (GUARD.md, "Apply list"): the items of the agent's PR-ready comment that step stored
# in watch.json at the merge, applied here in order with the desk's write credentials. Each item's
# arguments must match a closed pattern again here (apply_argv), whatever the session checked: the
# list is the only thing that crosses from a session to these credentials. Each goes through its
# command's dry run (apply_verdict), then the real call, and is ticked in the comment with its
# outcome. The first refusal stops the list. An item waits while the checkout lacks the merge, and
# an after-deploy one until the production deploy of the merge commit finished, at most
# APPLY_WAIT_SECS after the merge was seen.
APPLY_WAIT_SECS=10800

apply_app() { [[ "$1" == cdwr-cms || "$1" == cdwr-(cms|headless)-[a-z0-9][a-z0-9-]# ]]; }

# apply_secret_argv <kind> <args>...: the cdwr arguments of a secret-copy, secret-rewrite or
# secret-set item, one per line; returns 1 when an argument breaks the closed patterns. Only the
# set value can be printed: copy and rewrite never carry one.
apply_secret_argv() {
  setopt local_options no_err_exit extended_glob
  local kind=$1 env folder key part v rest p seen=""
  shift
  local -a out parts
  local seg='[a-z0-9][a-z0-9-]#'
  (( $# >= 4 )) || return 1
  env=$1 folder=$2
  [[ "$env" == (production|preview) ]] || return 1
  [[ "$folder" == /apps/${~seg} || "$folder" == /tenants/${~seg}/apps/${~seg} ]] || return 1
  shift 2
  out=(--env "$env" --folder "$folder")
  case "$kind" in
    secret-copy)
      (( $# == 2 )) || return 1
      for key in "$@"; do apply_secret_key "$key" || return 1; done
      print -rl -- infisical copy-secret "${out[@]}" --from "$1" --to "$2" ;;
    secret-rewrite)
      (( $# >= 2 && $# <= 4 )) || return 1
      key=$1; shift
      apply_secret_key "$key" || return 1
      parts=()
      for part in "$@"; do
        case "$part" in
          host=[a-z0-9.-]##) [[ "$seen" != *h* ]] && seen+=h && parts+=(--host "${part#host=}") || return 1 ;;
          port=[1-9][0-9](#c0,4)) p=${part#port=}; (( p <= 65535 )) && [[ "$seen" != *p* ]] && seen+=p && parts+=(--port "$p") || return 1 ;;
          user=[a-z0-9._-]##) [[ "$seen" != *u* ]] && seen+=u && parts+=(--user "${part#user=}") || return 1 ;;
          *) return 1 ;;
        esac
      done
      print -rl -- infisical rewrite-url "${out[@]}" --key "$key" "${parts[@]}" ;;
    secret-set)
      (( $# == 2 )) || return 1
      key=$1 v=$2
      apply_secret_key "$key" || return 1
      [[ "$key" == *_(SECRET|PASSWORD|TOKEN|KEY) ]] && return 1
      if [[ "$v" == https://* ]]; then
        rest=${v#https://}
        [[ -n "$rest" && "${rest%%/*}" != *@* && "$v" != *[[:space:][:cntrl:]?#]* ]] || return 1
      else
        [[ "$key" == *_URL ]] && return 1
        [[ "$v" == ([0-9]##|true|false) ]] || return 1
      fi
      print -rl -- infisical set-config "${out[@]}" --key "$key" --value "$v" ;;
  esac
}

# apply_secret_key <key>: an environment variable name the apply list may touch
apply_secret_key() { [[ "$1" == [A-Z][A-Z0-9_]# && "$1" != (DEPLOY_ENABLED|SITE_GATE_PASSWORD) ]]; }

# apply_argv <item json>: the cdwr arguments, one per line, and nothing for the kinds that run no
# command. Returns 1 when the kind or an argument breaks the vocabulary.
apply_argv() {
  setopt local_options no_err_exit extended_glob
  local kind n a1 a2
  kind="$(jq -r '.kind // ""' <<<"$1" 2>/dev/null)"
  n="$(jq -r '.args | length' <<<"$1" 2>/dev/null)"
  a1="$(jq -r '.args[0] // ""' <<<"$1" 2>/dev/null)"
  a2="$(jq -r '.args[1] // ""' <<<"$1" 2>/dev/null)"
  case "$kind" in
    restart) [[ "$n" == 1 ]] && apply_app "$a1" && print -rl -- fly restart "$a1" ;;
    scale) [[ "$n" == 2 && "$a2" == [1-4] ]] && apply_app "$a1" && print -rl -- fly scale "$a1" "$a2" ;;
    deploy-workflow)
      [[ "$n" == 2 && "$a2" == production && "$a1" == [a-z0-9][a-z0-9-]# ]] &&
        jq -e --arg p "$a1" '.release.groups.apps.projects | index($p) != null' "$REPO/nx.json" >/dev/null 2>&1 &&
        print -rl -- fly deploy "$a1" --env production ;;
    supabase-migration)
      [[ "$n" == 1 && "$a1" == tools/cdwr/agent-queue/supabase/migrations/[0-9](#c14)_[a-z0-9_]##.sql ]] &&
        print -rl -- agent supabase-migrate "$a1" ;;
    # _shared is never a target: the pattern rules it out, and the folder must be a real one
    supabase-function)
      [[ "$n" == 1 && "$a1" == [a-z0-9][a-z0-9-]# && "$a1" != _shared &&
        -d "$REPO/tools/cdwr/agent-queue/supabase/functions/$a1" &&
        ! -L "$REPO/tools/cdwr/agent-queue/supabase/functions/$a1" ]] &&
        print -rl -- agent supabase-function "$a1" ;;
    agent-deploy|nuc-install) [[ "$n" == 0 ]] ;;
    secret-copy|secret-rewrite|secret-set)
      local -a sargs
      sargs=("${(@f)$(jq -r '.args[]' <<<"$1" 2>/dev/null)}")
      [[ "$n" == "${#sargs}" ]] && apply_secret_argv "$kind" "${sargs[@]}" ;;
    *) return 1 ;;
  esac
}

# apply_cdwr <kind> <cdwr args>...: the call with the one credential its kind uses. Restart and
# scale go through desk_cdwr, as the desk's restart does; the others name every desk credential
# empty, so dotenv fills none in from tools/cdwr/.env.
apply_cdwr() {
  local kind=$1; shift
  case "$kind" in
    restart|scale) desk_cdwr "$@" ;;
    deploy-workflow)
      ( gh_identity || exit 1
        cd "$REPO" && FLY_API_TOKEN="" FLY_ACCESS_TOKEN="" INFISICAL_SERVICE_TOKEN="" \
          node tools/cdwr/bin/cdwr.mjs "$@" --yes --json 2>/dev/null </dev/null ) ;;
    supabase-migration)
      ( cd "$REPO" && AGENT_SUPABASE_DB_URL="$DESK_SUPABASE_DB_URL" FLY_API_TOKEN="" FLY_ACCESS_TOKEN="" \
          INFISICAL_SERVICE_TOKEN="" node tools/cdwr/bin/cdwr.mjs "$@" --yes --json 2>/dev/null </dev/null ) ;;
    # The scoped Supabase token only; the project comes from AGENT_SUPABASE_URL
    supabase-function)
      ( cd "$REPO" && SUPABASE_ACCESS_TOKEN="$DESK_SUPABASE_ACCESS_TOKEN" AGENT_SUPABASE_URL="${AGENT_SUPABASE_URL:-}" AGENT_SUPABASE_DB_URL="" \
          FLY_API_TOKEN="" FLY_ACCESS_TOKEN="" INFISICAL_SERVICE_TOKEN="" INFISICAL_CLIENT_ID="" INFISICAL_CLIENT_SECRET="" \
          INFISICAL_PROJECT_ID="" AGENT_SUPABASE_SERVICE_KEY="" \
          node tools/cdwr/bin/cdwr.mjs "$@" --yes --json 2>/dev/null </dev/null ) ;;
    # The NUC's Infisical identity only: the commands write derived or non-secret values
    secret-copy|secret-rewrite|secret-set)
      ( cd "$REPO" && INFISICAL_CLIENT_ID="$DESK_INFISICAL_CLIENT_ID" INFISICAL_CLIENT_SECRET="$DESK_INFISICAL_CLIENT_SECRET" \
          INFISICAL_PROJECT_ID="$DESK_INFISICAL_PROJECT_ID" INFISICAL_SERVICE_TOKEN="" \
          FLY_API_TOKEN="" FLY_ACCESS_TOKEN="" AGENT_SUPABASE_DB_URL="" \
          node tools/cdwr/bin/cdwr.mjs "$@" --yes --json 2>/dev/null </dev/null ) ;;
    *) return 1 ;;
  esac
}

# apply_deploy_state <sha>: `ok`, `wait` or `failed` for the fly-deployment.yml run of the merge
# commit, read as the app. A run that skipped the app is ok. Run it in a command substitution.
apply_deploy_state() {
  setopt local_options no_err_exit
  local runs
  gh_identity || { print -r -- wait; return 0; }
  runs="$(gh api "repos/codeware-sthlm/cdwr/actions/workflows/fly-deployment.yml/runs?head_sha=$1&per_page=5" \
    --jq '[.workflow_runs[] | {status, conclusion}] | first // {}' 2>/dev/null)" || { print -r -- wait; return 0; }
  # A run cancelled by a newer push waits: the newer deploy carries the merge, within the time limit
  jq -r 'if .status != "completed" or .conclusion == "cancelled" then "wait"
    elif (.conclusion | IN("success", "skipped")) then "ok" else "failed" end' <<<"$runs" 2>/dev/null || print -r -- wait
}

# apply_self_deploy <sha>: the agent-deploy item from the self-deploy's deploy.json: `ok <tag>`
# once a healthy deploy runs the merge commit or a newer one, `refused <why>`, or `wait`
apply_self_deploy() {
  setopt local_options no_err_exit
  local phase tag
  [[ -r "$HOME_DIR/deploy.json" ]] || { print -r -- "refused no self-deploy on this host"; return 0; }
  phase="$(jq -r '.phase // ""' "$HOME_DIR/deploy.json" 2>/dev/null)"
  tag="$(jq -r '.tag // ""' "$HOME_DIR/deploy.json" 2>/dev/null)"
  [[ "$tag" == sha-[0-9a-f](#c7,40) ]] || { print -r -- wait; return 0; }
  git -C "$REPO" merge-base --is-ancestor "$1" "${tag#sha-}" 2>/dev/null || { print -r -- wait; return 0; }
  case "$phase" in
    ok) print -r -- "ok $tag" ;;
    roll*|stuck|fail*) print -r -- "refused self-deploy of $tag: $phase" ;;
    *) print -r -- wait ;;
  esac
}

# apply_nuc <sha>: the nuc-install item from nuc-apply.json, which the host's nuc-sync.sh records
# through deploy-gate.sh: `ok <short sha>` once nuc-apply ran clean on a main that contains the merge
# commit, `refused <why>`, or `wait`. Its `main` is the head the applied folder commit was read at.
apply_nuc() {
  setopt local_options no_err_exit
  local file="$HOME_DIR/nuc-apply.json" phase sha main
  [[ -r "$file" ]] || { print -r -- "refused no nuc-apply on this host"; return 0; }
  phase="$(jq -r '.phase // ""' "$file" 2>/dev/null)"
  sha="$(jq -r '.sha // ""' "$file" 2>/dev/null)"
  main="$(jq -r '.main // ""' "$file" 2>/dev/null)"
  [[ "$sha" == [0-9a-f](#c40) && "$main" == [0-9a-f](#c40) ]] || { print -r -- wait; return 0; }
  git -C "$REPO" merge-base --is-ancestor "$1" "$main" 2>/dev/null || { print -r -- wait; return 0; }
  case "$phase" in
    ok) print -r -- "ok ${sha[1,7]}" ;;
    failed) print -r -- "refused nuc-apply of ${sha[1,7]}: failed" ;;
    *) print -r -- wait ;;
  esac
}

# apply_item <entry json> <item json>: one item. Prints `wait`, `applied <outcome>` or
# `refused <why>`. Run it in a command substitution.
apply_item() {
  setopt local_options no_err_exit extended_glob
  local entry=$1 item=$2 kind sha seen now out ok verdict state v
  local -a cmd
  kind="$(jq -r '.kind' <<<"$item")"
  sha="$(jq -r '.apply.sha // ""' <<<"$entry")"
  [[ "$sha" == [0-9a-f](#c40) ]] || { print -r -- "refused no merge commit"; return 0; }
  # The merged code runs the item: a scale or a migration may only exist from this merge on
  git -C "$REPO" merge-base --is-ancestor "$sha" HEAD 2>/dev/null || { print -r -- wait; return 0; }
  seen="$(jq -r '.apply.at // "" | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601? // 0' <<<"$entry")"
  now="$(date +%s)"
  if [[ "$(jq -r '.afterDeploy' <<<"$item")" == true ]]; then
    state="$(apply_deploy_state "$sha")"
    [[ "$state" == failed ]] && { print -r -- "refused production deploy failed"; return 0; }
    if [[ "$state" != ok ]]; then
      (( now - seen > APPLY_WAIT_SECS )) && { print -r -- "refused no production deploy within 3 hours"; return 0; }
      print -r -- wait; return 0
    fi
  fi
  case "$kind" in
    agent-deploy)
      out="$(apply_self_deploy "$sha")"
      if [[ "$out" == ok\ * ]]; then print -r -- "applied deployed ${out#ok }"
      elif [[ "$out" == wait ]] && (( now - seen > APPLY_WAIT_SECS )); then print -r -- "refused no self-deploy within 3 hours"
      else print -r -- "$out"; fi
      return 0 ;;
    nuc-install)
      out="$(apply_nuc "$sha")"
      if [[ "$out" == ok\ * ]]; then print -r -- "applied installed ${out#ok }"
      elif [[ "$out" == wait ]] && (( now - seen > APPLY_WAIT_SECS )); then print -r -- "refused no nuc-apply within 3 hours"
      else print -r -- "$out"; fi
      return 0 ;;
    # Restart and scale read no Infisical, so the Fly token is all they need
    restart|scale) [[ -n "${DESK_FLY_TOKEN:-}" ]] || { print -r -- "refused no DESK_FLY_TOKEN on $(telemetry_host)"; return 0; } ;;
    supabase-migration)
      [[ -n "${DESK_SUPABASE_DB_URL:-}" ]] || { print -r -- "refused no DESK_SUPABASE_DB_URL on $(telemetry_host)"; return 0; }
      # The checkout moves on with main: the file must still read as it was merged
      git -C "$REPO" diff --quiet "$sha" HEAD -- "$(jq -r '.args[0]' <<<"$item")" 2>/dev/null ||
        { print -r -- "refused the file changed after the merge"; return 0; } ;;
    supabase-function)
      [[ -n "${DESK_SUPABASE_ACCESS_TOKEN:-}" ]] || { print -r -- "refused no DESK_SUPABASE_ACCESS_TOKEN on $(telemetry_host)"; return 0; }
      # The deploy bundles the folder, _shared and the files beside them (an import map, deno.json)
      # and reads the project config: all must read as merged
      local -a inputs
      inputs=("tools/cdwr/agent-queue/supabase/functions/$(jq -r '.args[0]' <<<"$item")"
        tools/cdwr/agent-queue/supabase/functions/_shared ':(glob)tools/cdwr/agent-queue/supabase/functions/*'
        tools/cdwr/agent-queue/supabase/config.toml)
      git -C "$REPO" diff --quiet "$sha" HEAD -- "${inputs[@]}" 2>/dev/null ||
        { print -r -- "refused the function changed after the merge"; return 0; }
      # The CLI reads the working tree: nothing staged, modified or untracked among the inputs
      out="$(git -C "$REPO" status --porcelain --untracked-files=all -- "${inputs[@]}" 2>/dev/null)" && [[ -z "$out" ]] ||
        { print -r -- "refused the checkout has local changes to the function"; return 0; } ;;
    deploy-workflow) ( gh_identity ) || { print -r -- "refused no GitHub app"; return 0; } ;;
    secret-copy|secret-rewrite|secret-set)
      for v in DESK_INFISICAL_CLIENT_ID DESK_INFISICAL_CLIENT_SECRET DESK_INFISICAL_PROJECT_ID; do
        [[ -n "${(P)v:-}" ]] || { print -r -- "refused no $v on $(telemetry_host)"; return 0; }
      done ;;
  esac
  cmd=("${(@f)$(apply_argv "$item")}")
  [[ -n "${cmd[1]}" ]] || { print -r -- "refused bad args"; return 0; }
  out="$(apply_cdwr "$kind" "${cmd[@]}" --dry-run)"
  [[ -n "$out" ]] || { print -r -- "refused the dry run printed nothing"; return 0; }
  verdict="$(watch -r --argjson item "$item" 'include "watch"; include "guard"; apply_verdict($item)' <<<"$out")" ||
    verdict="watch.jq failed$(watch_err)"
  [[ "$verdict" == already\ <-> ]] && { print -r -- "applied $verdict"; return 0; }
  # The secret kinds' verdicts hold no value but a set one, which the PR states
  [[ "$kind" == secret-* && "$verdict" == already\ * ]] && { print -r -- "applied ${verdict%%$'\n'*}"; return 0; }
  [[ "$verdict" == ok ]] || { print -r -- "refused ${verdict%%$'\n'*}"; return 0; }
  # Only .ok, the run url or outcome and the error message leave the call, on one line each
  out="$(apply_cdwr "$kind" "${cmd[@]}" | jq -r '(.ok | tostring),
    (if .ok == true then (.result | objects | [.runUrl, .outcome | strings] | join(", ")) // "" else (.error.message // "cdwr failed") end
     | gsub("[\\r\\n]+"; " "))' 2>/dev/null)"
  # $( ) drops an empty second line, so `true` may be the whole of it
  ok="${out%%$'\n'*}"
  [[ "$out" == *$'\n'* ]] && out="${out#*$'\n'}" || out=""
  if [[ "$ok" == true ]]; then
    print -r -- "applied $(date -u +%Y-%m-%dT%H:%MZ)${out:+, $out}"
  else
    out="${out//·/-}"
    print -r -- "refused ${${out:-cdwr failed}[1,160]}"
  fi
}

# apply_tick <comment id> <spec> <outcome> <ticked>: the item's line in the comment, rewritten by
# apply_mark. True only when Linear took it.
apply_tick() {
  local vars resp
  vars="$(linear "$COMMENT_READ" "$(jq -nc --arg id "$1" '{id: $id}')" |
    watch -c --arg id "$1" --arg s "$2" --arg o "$3" --argjson t "$4" \
      'include "watch"; include "guard"; .data.comment.body // error("no comment") | {id: $id, body: apply_mark($s; $o; $t)}')" || return 1
  resp="$(linear "$COMMENT_UPDATE" "$vars")"
  jq -e '.data.commentUpdate.success == true' >/dev/null 2>&1 <<<"$resp"
}

# apply_list <id> <entry json>: works the ticket's list as far as it goes this tick and prints the
# entry with its apply updated. Sends the summary notice once the list is done.
apply_list() {
  setopt local_options no_err_exit extended_glob
  local id=$1 entry=$2 pr item spec i n res st outcome bad added touched files fn summary sha ticked
  local -a paths
  pr="$(jq -r '.pr' <<<"$entry")"
  # The whole list is checked once, before anything runs: one item outside the vocabulary, a
  # migration the merged PR did not add, or a function it did not touch (in its folder or
  # _shared), and nothing from it is applied. Checked against the merged
  # checkout, and tried again next tick while that or the PR's files can't be read; without a merge
  # commit apply_item refuses the first item.
  sha="$(jq -r '.apply.sha // ""' <<<"$entry")"
  if [[ "$(jq -r '.apply.checked // false' <<<"$entry")" != true && "$sha" == [0-9a-f](#c40) ]]; then
    bad=""
    git -C "$REPO" merge-base --is-ancestor "$sha" HEAD 2>/dev/null || { print -r -- "$entry"; return 0; }
    # One line per file, its status and its name split by a tab; a rename's old path as `moved`
    files="$( ( gh_identity && gh api --paginate "repos/codeware-sthlm/cdwr/pulls/$pr/files" \
      --jq '.[] | "\(.status)\t\(.filename)", (.previous_filename // empty | "moved\t\(.)")' ) 2>/dev/null )" ||
      { print -r -- "$entry"; return 0; }
    added="$(print -r -- "$files" | sed -n 's/^added	//p')"
    touched="$(print -r -- "$files" | sed -n 's/^[a-z]*	//p')"
    for item in ${(f)"$(jq -c '.apply.items[]' <<<"$entry")"}; do
      spec="$(jq -r '.spec' <<<"$item")"
      apply_argv "$item" >/dev/null || { bad="$spec: not in the vocabulary"; break; }
      if [[ "$(jq -r '.kind' <<<"$item")" == supabase-migration ]] &&
        ! (( ${${(f)added}[(Ie)$(jq -r '.args[0]' <<<"$item")]} )); then
        bad="$spec: PR $pr did not add it"; break
      fi
      if [[ "$(jq -r '.kind' <<<"$item")" == supabase-function ]]; then
        fn="tools/cdwr/agent-queue/supabase/functions/$(jq -r '.args[0]' <<<"$item")/"
        # Whole paths from the repository root, never a substring of another path
        paths=("${(@f)touched}")
        (( ${paths[(I)${fn}*]} || ${paths[(I)tools/cdwr/agent-queue/supabase/functions/_shared/*]} )) ||
          { bad="$spec: PR $pr did not touch it"; break; }
      fi
    done
    entry="$(jq -c --arg bad "$bad" '.apply.checked = true
      | if $bad != "" then .apply.invalid = $bad | .apply.done = true | .apply.stoppedAt = (now | todate) else . end' <<<"$entry")"
    [[ -n "$bad" ]] && own_event "$(jq -c --arg id "$id" --arg bad "$bad" '{event_id: "apply:\($id):\(.apply.commentId):invalid",
      kind: "apply", ticket: $id, pr, target: "the apply list", result: "refused", reason: $bad}' <<<"$entry")"
  fi
  n="$(jq '.apply.items | length' <<<"$entry")"
  # A tick Linear did not take is tried again, never the item itself
  for (( i = 0; i < n; i++ )); do
    item="$(jq -c --argjson i "$i" '.apply.items[$i]' <<<"$entry")"
    [[ "$(jq -r '.ticked' <<<"$item")" == false ]] || continue
    apply_tick "$(jq -r '.apply.commentId' <<<"$entry")" "$(jq -r '.spec' <<<"$item")" "$(jq -r '.outcome' <<<"$item")" \
      "$(jq -r '.status == "applied"' <<<"$item")" &&
      entry="$(jq -c --argjson i "$i" '.apply.items[$i].ticked = true' <<<"$entry")"
  done
  for (( i = 0; i < n; i++ )); do
    [[ "$(jq -r '.apply.done' <<<"$entry")" == true ]] && break
    st="$(jq -r --argjson i "$i" '.apply.items[$i].status' <<<"$entry")"
    [[ "$st" == pending ]] || continue
    item="$(jq -c --argjson i "$i" '.apply.items[$i]' <<<"$entry")"
    spec="$(jq -r '.spec' <<<"$item")"
    res="$(apply_item "$entry" "$item")"
    [[ "$res" == wait || -z "$res" ]] && break
    if [[ "$res" == applied\ * ]]; then st=applied outcome="${res#applied }"
    else st=refused outcome="refused: ${res#refused }"; fi
    note "apply: $id $spec: $outcome"
    own_event "$(jq -c --arg id "$id" --argjson i "$i" --arg spec "$spec" --arg st "$st" --arg why "${res#refused }" '
      {event_id: ("apply:\($id):\(.apply.commentId):\($i)"
                  + (if (.apply.retries // 0) > 0 then ":retry\(.apply.retries)" else "" end)), kind: "apply", ticket: $id, pr, target: $spec,
       result: $st, reason: (if $st == "refused" then $why else null end)}' <<<"$entry")"
    entry="$(jq -c --argjson i "$i" --arg st "$st" --arg o "$outcome" '
      .apply.items[$i].status = $st | .apply.items[$i].outcome = $o
      | if $st == "refused" then .apply.done = true | .apply.stoppedAt = (now | todate) else . end' <<<"$entry")"
    # Saved before the next item runs, so a tick that dies part way never repeats this one; when
    # it can't be saved, nothing more runs
    apply_save "$id" "$entry" || {
      note "warn: apply: $id: watch.json not saved after $spec"; record warn "$id" "apply: watch.json not saved"
      print -r -- "$entry"; return 1
    }
    ticked=true
    apply_tick "$(jq -r '.apply.commentId' <<<"$entry")" "$spec" "$outcome" "$([[ $st == applied ]] && print true || print false)" ||
      { ticked=false; note "warn: apply: $id: the comment was not updated for $spec"; record warn "$id" "apply: comment not updated"; }
    entry="$(jq -c --argjson i "$i" --argjson t "$ticked" '.apply.items[$i].ticked = $t' <<<"$entry")"
  done
  [[ "$(jq '[.apply.items[] | select(.status == "pending")] | length' <<<"$entry")" == 0 ]] &&
    entry="$(jq -c '.apply.done = true' <<<"$entry")"
  # Once only: a done list comes back while a tick is left to retry
  if [[ "$(jq -r '.apply.done == true and .apply.told != true' <<<"$entry")" == true ]]; then
    summary="$(watch -r --arg id "$id" 'include "watch"; include "guard"; .apply | apply_summary($id) | "\(.level)\t\(.message)"' <<<"$entry")" &&
      { note "watch: ${summary/$'\t'/ }"; notice "${summary%%$'\t'*}" watch "${summary#*$'\t'}"; }
    entry="$(jq -c '.apply.told = true' <<<"$entry")"
  fi
  print -r -- "$entry"
}

# apply_save <id> <entry json>: the ticket's entry written back to watch.json
apply_save() {
  local file="$HOME_DIR/watch.json"
  jq -e '.apply' >/dev/null 2>&1 <<<"$2" || return 0
  jq -c --arg id "$1" --argjson e "$2" '.[$id] = $e' "$file" > "$file.tmp" && mv "$file.tmp" "$file"
}

# apply_retry_pass: this host's pending apply-retry desk commands (apply_commands leaves them here,
# where Linear is reachable), oldest first. A stopped list (done, a refused item, not invalid, fewer
# than 3 retries) whose refused item is still open in the PR-ready comment starts again from that
# item: every refused item goes back to pending, so apply_lists, right after, runs it through
# apply_item unchanged. Checked before its ack and written after it, as drop_pass does; a comment
# that can't be read leaves the row pending for the next tick. An activity row says what happened.
apply_retry_pass() {
  setopt local_options no_err_exit extended_glob
  local file="$HOME_DIR/watch.json" now host rows line id actor at ticket entry spec why verdict stamp acked open change
  telemetry_on || return 0
  now="$(date +%s)"
  host="$(telemetry_host)"
  rows="$(supabase_select desk_commands "host=eq.$(jq -nr --arg h "$host" '$h | @uri')&status=eq.pending&kind=eq.apply-retry&order=id.asc&select=id,at,kind,args,actor")"
  for line in ${(f)"$(jq -c '.[] | {id, actor: (.actor // "unknown"), ticket: (.args.ticket // ""),
      at: (.at | tostring | sub("\\.[0-9]+"; "") | sub("\\+00(:00)?$"; "Z") | fromdateiso8601? // 0)}' <<<"$rows" 2>/dev/null)"}; do
    id="$(jq -r '.id' <<<"$line")"
    [[ "$id" == <-> ]] || continue
    actor="$(jq -r '.actor' <<<"$line")" at="$(jq -r '.at' <<<"$line")" ticket="$(jq -r '.ticket' <<<"$line")"
    verdict=refused why="" spec="" entry=""
    if [[ "$at" != <-> ]] || (( now - at > DESK_STALE_SECS )); then why=expired
    elif [[ "$ticket" != COD-<-> ]]; then why="bad ticket"
    else
      entry="$(jq -c --arg t "$ticket" '.[$t] // null' "$file" 2>/dev/null)"
      why="$(jq -r --arg t "$ticket" '
        if .apply == null then "\($t) has no apply list"
        elif .apply.invalid != null then "the list is invalid: drop the item instead"
        elif .apply.done != true then
          (if any(.apply.items[]; .status == "pending") then "a retry is running" else "nothing stopped" end)
        elif all(.apply.items[]; .status != "refused") then "nothing stopped"
        elif (.apply.retries // 0) >= 3 then "retried 3 times; drop it or do it by hand"
        else "" end' <<<"$entry" 2>/dev/null)"
      if [[ -z "$why" ]]; then
        spec="$(jq -r '[.apply.items[] | select(.status == "refused")] | first | .spec' <<<"$entry")"
        # A comment that can't be read is no verdict: the command stays pending for the next tick
        open="$(linear "$COMMENT_READ" "$(jq -nc --arg id "$(jq -r '.apply.commentId' <<<"$entry")" '{id: $id}')" |
          watch -r --arg s "$spec" 'include "watch"; include "guard";
            .data.comment.body // error("no comment") | split("\n") as $l
            | [apply_block_indexes($l)[] | apply_parse($l[.]) | select(.spec | gsub("^`?~~|~~`?$"; "") | . == $s)]
            # A spec listed twice can not tell which line was refused: no retry then
            | if length > 1 then "ambiguous" else [.[] | select((.checked | not) and (.dropped | not))] | length end')"
        if [[ "$open" == ambiguous ]]; then why="$spec is listed twice: drop it or do it by hand"
        elif [[ "$open" != <-> ]]; then
          note "desk command $id (apply-retry): the comment was not read, tried again next tick"; continue
        elif (( open > 0 )); then verdict=applied why="retrying from $spec"
        else why="$spec was dropped or ticked"; fi
      fi
    fi
    stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    acked="$(supabase_patch desk_commands "id=eq.$id&status=eq.pending" "$(jq -nc --arg s "$verdict" --arg n "$why" --arg at "$stamp" \
      '{status: $s, applied_at: $at, note: (if $n == "" then null else $n end)}')")"
    if [[ "$(jq 'length' <<<"$acked" 2>/dev/null)" != 1 ]]; then
      note "desk command $id (apply-retry): not acked here, left to the tick that did or the next one"
      continue
    fi
    if [[ "$verdict" == applied ]]; then
      entry="$(jq -c '.apply.items |= map(if .status == "refused" then .status = "pending" | .outcome = null | .ticked = true else . end)
        | .apply.done = false | .apply.told = false | del(.apply.stoppedAt) | .apply.retries = ((.apply.retries // 0) + 1)' <<<"$entry")"
      if ! apply_save "$ticket" "$entry"; then
        acked="$(supabase_patch desk_commands "id=eq.$id" '{"status": "pending", "applied_at": null, "note": null}')"
        if [[ "$(jq 'length' <<<"$acked" 2>/dev/null)" != 1 ]]; then
          note "warn: desk command $id (apply-retry): watch.json not saved and the ack not reverted; it reads applied"
          record warn "$ticket" "apply-retry: ack not reverted"
        else note "desk command $id (apply-retry): watch.json not saved, tried again next tick"; fi
        continue
      fi
      change="apply list of $ticket retried from $spec from the desk ($actor)"
    else change="apply-retry refused from the desk ($actor): $why"; fi
    note "desk command $id (apply-retry): $verdict${why:+ ($why)}"
    [[ "$ticket" == COD-<-> ]] || ticket=""
    supabase_upsert activity event_id "$(jq -nc --arg id "desk:$id" --arg at "$stamp" --arg change "$change" --arg host "$host" \
      --arg ticket "$ticket" \
      '{event_id: $id, at: $at, ticket: (if $ticket == "" then null else $ticket end), actor: "human", change: $change, host: $host}')" merge
  done
  return 0
}

# Every unfinished list in watch.json, or one with a tick left to retry, each written back as soon
# as it moved. Nothing while paused.
apply_lists() {
  setopt local_options no_err_exit
  local file="$HOME_DIR/watch.json" id entry
  [[ -e "$HOME_DIR/paused" || ! -r "$file" ]] && return 0
  apply_retry_pass
  for id in ${(f)"$(jq -r 'to_entries[] | select(.value.apply != null and (.value.apply.done != true or any(.value.apply.items[]; .ticked == false))) | .key' "$file" 2>/dev/null)"}; do
    [[ "$id" == COD-<-> ]] || continue
    entry="$(apply_list "$id" "$(jq -c --arg id "$id" '.[$id]' "$file")")"
    apply_save "$id" "$entry"
  done
  return 0
}

# The docs import (COD-1123): cdwr's own docs on cdwr.io/docs follow main without a manual step.
# `cdwr docs sync --env production --tenant cdwr-io` runs from the checkout, which follows main, with
# the desk's Fly token and Infisical identity, as the desk's platform commands do. It is due when the
# docs (docs.manifest.json and every file it names) changed since the last import, and runs only while
# production's cms has every migration the checkout has: the import runs the checkout's cms code
# against the production database. Dry run first; a write only when the dry run found something.
# A failure keeps the last import, sends one action notice per distinct reason and holds every import
# for an hour. State in docs-sync.json: last (the commit last imported or found unchanged), checkedAt,
# failed, failedAt and failedWhy.
DOCS_SYNC_TENANT=cdwr-io
DOCS_SYNC_EVERY=600
DOCS_SYNC_RETRY=3600

# DOCS_SYNC_CODE: the import code (the docs library, the importer, the cms script and the command),
# docs.manifest.json last
DOCS_SYNC_CODE=(libs/shared/util/docs libs/app-cms/feature/docs-import apps/cms/src/utils/docs-sync.ts tools/cdwr/src/commands/docs docs.manifest.json)

# docs_sync_files: what the import's output follows, one per line, from the checkout: DOCS_SYNC_CODE
# and every file docs.manifest.json names
docs_sync_files() {
  setopt local_options no_err_exit
  print -rl -- "${DOCS_SYNC_CODE[@]}"
  jq -r '[.sections[] | (.index // empty), (.intro // empty), (.docs[].file)] | unique[]' \
    "$REPO/docs.manifest.json" 2>/dev/null
}

# docs_sync_live: the one commit the machines of cdwr-cms run, from tenant_state (each machine's
# GIT_SHA as the platform collection read it): the started ones, or all when it scaled to zero.
# Nothing when the rows can't be read, a machine's sha is missing or the machines run two commits.
docs_sync_live() {
  setopt local_options no_err_exit
  local rows
  rows="$(supabase_select_checked tenant_state 'select=apps')" || return 0
  jq -r '([.[].apps[]? | objects | select(.app == "cdwr-cms" and .preview == null) | .machines | arrays] | first // []) as $m
    | ([$m[] | select(.state == "started")] | if length > 0 then . else $m end)
    | [.[].sha | if type == "string" then ascii_downcase else "" end]
    | if all(test("^[0-9a-f]{7,40}$")) then unique else [] end
    | if length == 1 then .[0] else empty end' <<<"$rows" 2>/dev/null
}

# docs_sync_due <live> <last>: whether the checkout's docs are due for import. Prints `same <head>`
# when they equal the last import's, `due <head>` (always, with no last import, once the rest holds),
# or `wait <why>`.
docs_sync_due() {
  setopt local_options no_err_exit extended_glob
  local live=$1 last=$2 head
  local -a files
  [[ "$live" == [0-9a-f](#c7,40) ]] || { print -r -- "wait the commit live on cdwr-cms was not read"; return 0; }
  git -C "$REPO" rev-parse -q --verify "$live^{commit}" >/dev/null 2>&1 ||
    { print -r -- "wait ${live[1,7]}, live on cdwr-cms, is not in the checkout"; return 0; }
  head="$(git -C "$REPO" rev-parse -q --verify HEAD 2>/dev/null)"
  [[ "$head" == [0-9a-f](#c40) ]] || { print -r -- "wait the checkout has no HEAD"; return 0; }
  files=("${(@f)$(docs_sync_files)}")
  (( ${#files} > ${#DOCS_SYNC_CODE} )) || { print -r -- "wait docs.manifest.json was not read"; return 0; }
  if [[ -n "$last" ]]; then
    [[ "$last" == "$head" ]] && { print -r -- "same $head"; return 0; }
    git -C "$REPO" rev-parse -q --verify "$last^{commit}" >/dev/null 2>&1 &&
      git -C "$REPO" diff --quiet "$last" "$head" -- "${files[@]}" 2>/dev/null &&
      { print -r -- "same $head"; return 0; }
  fi
  git -C "$REPO" diff --quiet "$live" "$head" -- apps/cms/src/migrations 2>/dev/null ||
    { print -r -- "wait a migration in the checkout is not live on cdwr-cms (${live[1,7]})"; return 0; }
  print -r -- "due $head"
}

# docs_sync_kill <pid>: TERM to the process and everything under it (cdwr.mjs runs tsx, which runs
# the cms script), children first
docs_sync_kill() {
  local child
  for child in $(pgrep -P "$1" 2>/dev/null); do docs_sync_kill "$child"; done
  kill -TERM "$1" 2>/dev/null
}

# docs_sync_cdwr [--dry-run]: one `cdwr docs sync` for cdwr-io in production, the desk's credentials
# named as desk_cdwr names them, under a deadline (AGENT_QUEUE_DOCS_DEADLINE, in seconds, default 10
# minutes) that kills its whole tree. Prints its JSON, or a failure of its own on a timeout.
docs_sync_cdwr() {
  setopt local_options no_err_exit
  local out="$HOME_DIR/docs-sync.$$.json" deadline="${AGENT_QUEUE_DOCS_DEADLINE:-600}" cpid watchdog rc
  ( cd "$REPO" || exit 1
    FLY_API_TOKEN="$DESK_FLY_TOKEN" FLY_ACCESS_TOKEN="$DESK_FLY_TOKEN" \
      INFISICAL_CLIENT_ID="$DESK_INFISICAL_CLIENT_ID" INFISICAL_CLIENT_SECRET="$DESK_INFISICAL_CLIENT_SECRET" \
      INFISICAL_PROJECT_ID="$DESK_INFISICAL_PROJECT_ID" INFISICAL_SERVICE_TOKEN="" \
      exec node tools/cdwr/bin/cdwr.mjs docs sync --env production --tenant "$DOCS_SYNC_TENANT" "$@" --yes --json ) \
    > "$out" 2>/dev/null </dev/null &
  cpid=$!
  ( sleep "$deadline"; docs_sync_kill $cpid ) </dev/null >/dev/null 2>&1 &
  watchdog=$!
  wait $cpid
  rc=$?
  pkill -P $watchdog 2>/dev/null; kill $watchdog 2>/dev/null
  if (( rc > 128 )); then
    jq -nc --arg d "$deadline" '{ok: false, error: {message: "timed out after \($d)s, killed; a write may have committed"}}'
  else
    cat "$out" 2>/dev/null
  fi
  rm -f "$out"
}

# docs_sync_outcome <cdwr json>: `nothing`, `planned` (a dry run that found work), `done`, or
# `failed <why>` on one line, with anything shaped like a token withheld as own_event does
docs_sync_outcome() {
  setopt local_options no_err_exit
  local res
  res="$(jq -r 'if .ok == true then (if .nothing then "nothing" elif .dryRun == true then "planned" else "done" end)
    else "failed " + ((.error.message // (.result.summary | strings | "partly written: " + .) // "cdwr failed")
      | gsub("[\\r\\n]+"; " ")
      | gsub("eyJ[A-Za-z0-9_-]*\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+|\\bsk[-_][A-Za-z0-9_-]{8,}|\\b(gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}|\\bFlyV1 [^ ]+|\\bfm[12]_[A-Za-z0-9_+/=-]{20,}|\\bst\\.[A-Za-z0-9._-]{20,}|postgres(ql)?://[^ ]+"; "(withheld)")) end' \
    <<<"$1" 2>/dev/null)"
  res=${res%%$'\n'*}
  [[ -n "$res" ]] || res="failed cdwr printed nothing"
  print -r -- "${res[1,200]}"
}

# docs_sync: the docs import, at most every DOCS_SYNC_EVERY seconds. Off under --check, while paused,
# and without the desk's write credentials or telemetry (the live commit is read from tenant_state).
docs_sync() {
  setopt local_options no_err_exit
  local file="$HOME_DIR/docs-sync.json" state now checked last failed failed_at failed_why live verdict head res
  $check && return 0
  [[ -e "$HOME_DIR/paused" ]] && return 0
  desk_platform_on && telemetry_on || return 0
  state="$(jq -c 'objects' "$file" 2>/dev/null)"
  [[ -n "$state" ]] || state='{}'
  now="$(date +%s)"
  checked="$(jq -r '.checkedAt // 0' <<<"$state")"
  [[ "$checked" == <-> ]] || checked=0
  (( now - checked < DOCS_SYNC_EVERY )) && return 0
  state="$(jq -c --argjson n "$now" '.checkedAt = $n' <<<"$state")"
  last="$(jq -r '.last // ""' <<<"$state")"
  failed="$(jq -r '.failed // ""' <<<"$state")"
  failed_at="$(jq -r '.failedAt // 0' <<<"$state")"
  [[ "$failed_at" == <-> ]] || failed_at=0
  failed_why="$(jq -r '.failedWhy // ""' <<<"$state")"
  live="$(docs_sync_live)"
  verdict="$(docs_sync_due "$live" "$last")"
  head=${verdict#* }
  case "$verdict" in
    same\ *) state="$(jq -c --arg h "$head" '.last = $h' <<<"$state")" ;;
    due\ *)
      if [[ -n "$failed" ]] && (( now - failed_at < DOCS_SYNC_RETRY )); then
        :
      else
        res="$(docs_sync_outcome "$(docs_sync_cdwr --dry-run)")"
        [[ "$res" == planned ]] && res="$(docs_sync_outcome "$(docs_sync_cdwr)")"
        case "$res" in
          nothing|done)
            note "docs: ${DOCS_SYNC_TENANT} at ${head[1,7]}: $res"
            state="$(jq -c --arg h "$head" '.last = $h | del(.failed, .failedAt, .failedWhy)' <<<"$state")"
            if [[ "$res" == done ]]; then
              own_event "$(jq -nc --arg h "$head" --arg t "$DOCS_SYNC_TENANT" '{event_id: "docs:\($h)", kind: "apply",
                target: "docs sync \($t)", result: "applied", reason: null}')"
              notice info docs "Docs: imported the ${DOCS_SYNC_TENANT} docs at ${head[1,7]} into production"
            fi ;;
          *)
            res=${res#failed }
            note "warn: docs: ${DOCS_SYNC_TENANT} at ${head[1,7]}: $res"
            if [[ "$res" != "$failed_why" ]]; then
              record warn "" "docs sync failed at ${head[1,7]}: $res" >/dev/null
              own_event "$(jq -nc --arg h "$head" --arg t "$DOCS_SYNC_TENANT" --arg why "$res" '{event_id: "docs:\($h):refused",
                kind: "apply", target: "docs sync \($t)", result: "refused", reason: $why}')"
              notice action docs "Docs: the ${DOCS_SYNC_TENANT} import at ${head[1,7]} failed: ${res[1,140]}"
            fi
            state="$(jq -c --arg h "$head" --argjson n "$now" --arg why "$res" '.failed = $h | .failedAt = $n | .failedWhy = $why' <<<"$state")" ;;
        esac
      fi ;;
    *) note "docs: ${verdict}" ;;
  esac
  print -r -- "$state" > "$file.tmp" && mv "$file.tmp" "$file"
  return 0
}
