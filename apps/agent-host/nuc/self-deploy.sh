#!/bin/bash
# The NUC deploys the agent image itself. Run by cdwr-agent-deploy.timer every 5 minutes as the
# deploy user (cdwr: owns /opt/cdwr-agent, in the docker group). The container gets no Docker
# socket; this script reaches in only through deploy-gate.sh. Each tick does one of:
#   - checking: the last deploy waits for its first run. A fresh job.json from the new image with
#     nothing in `differs` (or a newer run already on main) makes it ok; a container that stopped,
#     or no such job.json in 20 minutes (a `differs` with no newer run on main) rolls it back.
#     A queue paused by hand is not deployed to.
#   - otherwise: when the newest green agent-host-image.yml build on main is not the running tag,
#     not a tag that was rolled back and not held by `cdwr agent deploy --tag`, pause the queue,
#     wait up to 30 minutes for it to be quiet, pull, `up -d agent`, resume, and start checking.
# Then, apart from the agent and whatever it did, the desk: when the newest green desk-image.yml
# build on main is not image.env's DESK_IMAGE_TAG and not a desk tag that was rolled back, pin it
# there, pull, `up -d desk`, and roll back to the previous desk tag (or `main`) when the desk does
# not answer within a minute. The desk carries no queue work, so it neither pauses the queue nor
# waits for it. Its state is `desk` in the state file and in every deploy.json record.
# Each part writes only its own line of image.env. Last, the old agent and desk images are removed
# (cleanup_images), outside a checking deploy.
# A tick holds deploy.lock (flock) throughout, the lock `cdwr agent deploy` holds too, and skips
# itself while a deploy by hand has it.
# GitHub's REST reads sign with the read-only token in /etc/cdwr-agent/github-read.token when it is
# there (root:cdwr, 640), else read anonymously, 60 an hour shared with everything behind the NUC's
# public IP. A read that fails is logged each tick; once it lasts 30 minutes, or at once when GitHub
# says it is rate limited, one notice goes out and deploy.json reads stuck until a read succeeds.
# Needs bash, curl, jq, flock and docker on the host. SELF_DEPLOY_* replace paths, times and endpoints in specs.

set -u -o pipefail

DIR="${SELF_DEPLOY_DIR:-/opt/cdwr-agent}"
CONTAINER=cdwr-agent
SERVICE=agent
REPO=codeware-sthlm/cdwr
IMAGE_OWNER=codeware-sthlm
# The agent build this tick would deploy, set by agent_tick for the image cleanup
NEWEST_TAG=""
WORKFLOW=agent-host-image.yml
API="${SELF_DEPLOY_API:-https://api.github.com}"
RAW="${SELF_DEPLOY_RAW:-https://raw.githubusercontent.com}"
GATE=/opt/agent-queue/deploy-gate.sh
# A plain docker exec has none of the vault's keys, the Slack webhook among them
SECRETS=/opt/agent-host/secrets.sh
STATE="$DIR/self-deploy.json"
HOLD="$DIR/hold"
# `cdwr agent deploy` holds it through one ssh for its whole deploy; a tick holds it from start to exit
LOCK="$DIR/deploy.lock"
WAIT_SECONDS="${SELF_DEPLOY_WAIT_SECONDS:-1800}"
POLL_SECONDS="${SELF_DEPLOY_POLL_SECONDS:-10}"
CHECK_SECONDS="${SELF_DEPLOY_CHECK_SECONDS:-1200}"
STALL_SECONDS="${SELF_DEPLOY_STALL_SECONDS:-1800}"
DESK_CONTAINER=cdwr-desk
DESK_SERVICE=desk
DESK_WORKFLOW=desk-image.yml
# The desk's port on the host's loopback (compose.yaml), and how long a restarted desk has to answer
DESK_URL="${SELF_DEPLOY_DESK_URL:-http://127.0.0.1:8787/}"
DESK_CHECK_SECONDS="${SELF_DEPLOY_DESK_CHECK_SECONDS:-60}"
TOKEN_FILE="${SELF_DEPLOY_TOKEN_FILE:-/etc/cdwr-agent/github-read.token}"
# The token file's mtime once GitHub refused it, shared with nuc-sync.sh: neither signs with it again
# until the file is replaced
REFUSED="$DIR/github-read.refused"

log() { printf 'self-deploy: %s\n' "$*"; }
now() { printf '%s' "${SELF_DEPLOY_NOW:-$(date +%s)}"; }
iso() { date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ; }

compose() {
  docker compose --project-directory "$DIR" -f "$DIR/compose.yaml" --env-file "$DIR/image.env" "$@"
}
gate() { docker exec "$CONTAINER" "$GATE" "$@"; }
notice() { docker exec "$CONTAINER" "$SECRETS" "$GATE" notify "$*" >/dev/null 2>&1 && return 0; log "the notice failed: $*"; return 1; }
running() { [[ "$(docker inspect -f '{{.State.Running}}' "${1:-$CONTAINER}" 2>/dev/null)" == true ]]; }
# tag_of <key> [file]: the tag a line of image.env names, empty when there is none
tag_of() { sed -n "s/^$1=//p" "${2:-$DIR/image.env}" 2>/dev/null | head -n 1; }
current_tag() { tag_of AGENT_IMAGE_TAG; }

# set_tag <key> <tag>: replaces that line of image.env, or adds it, and keeps the other lines
set_tag() {
  awk -v k="$1" -v v="$2" '
    index($0, k "=") == 1 { if (!done) print k "=" v; done = 1; next }
    { print }
    END { if (!done) print k "=" v }' "$DIR/image.env" > "$DIR/image.env.tmp" 2>/dev/null &&
    mv -f "$DIR/image.env.tmp" "$DIR/image.env"
}

# Puts back the agent's line of image.env.previous; the desk's line is the desk's own
restore_tag() {
  local tag
  tag="$(tag_of AGENT_IMAGE_TAG "$DIR/image.env.previous")"
  [[ -n "$tag" ]] && set_tag AGENT_IMAGE_TAG "$tag"
}

# The state file's field, empty when unset; desk_field reads the desk's object
field() { jq -r --arg k "$1" '.[$k] // empty | if type == "array" then join(" ") else . end' "$STATE" 2>/dev/null; }
desk_field() { jq -r --arg k "$1" '.desk[$k] // empty | if type == "array" then join(" ") else . end' "$STATE" 2>/dev/null; }

# Writes the state file, merging the given JSON object into what is there; save_desk into its desk
save() {
  local old='{}'
  [[ -f "$STATE" ]] && old="$(cat "$STATE")"
  jq -c --argjson new "$1" '(. // {}) + $new' <<<"$old" > "$STATE.tmp" 2>/dev/null && mv -f "$STATE.tmp" "$STATE"
}
save_desk() {
  local old='{}'
  [[ -f "$STATE" ]] && old="$(cat "$STATE")"
  jq -c --argjson new "$1" '(. // {}) | .desk = ((.desk // {}) + $new)' <<<"$old" > "$STATE.tmp" 2>/dev/null &&
    mv -f "$STATE.tmp" "$STATE"
}

# The desk's part of a record, null before the self-deploy first moved it
desk_json() {
  local desk
  desk="$(jq -c '.desk // null | if . == null then . else
    {tag, previous, at: (if .at == null then null else (.at | todate) end), phase, reason, failed} end' "$STATE" 2>/dev/null)"
  printf '%s' "${desk:-null}"
}

# What the desk reads: deploy.json in the queue home, written through the gate
record_body() {
  jq -nc --arg tag "$1" --arg previous "$2" --arg at "$3" --arg phase "$4" --arg reason "${5:-}" --arg failed "${6:-}" \
    --argjson desk "$(desk_json)" '
    def orNull: if . == "" then null else . end;
    {tag: $tag, previous: ($previous | orNull), at: $at, by: "self", phase: $phase,
     reason: ($reason | orNull), failed: ($failed | orNull)}
    + (if $desk == null then {} else {desk: $desk} end)'
}
send_record() {
  printf '%s\n' "$1" | docker exec -i "$CONTAINER" "$GATE" record >/dev/null 2>&1 || log "could not record the deploy in the container"
}
# Kept in the state file too, so the end of a read stall can put it back, with when it was kept (the
# clock, as compose.yaml's mtime is), so a desk move can tell a deploy by hand came after it
keep_record() { save "$(jq -nc --argjson r "$1" --arg s "$(date +%s)" '{record: $r, recordKept: ($s | tonumber)}')"; }
record() {
  local body
  body="$(record_body "$@")"
  keep_record "$body"
  send_record "$body"
}

mtime() { stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null; }

# The read-only token, when installed and not refused; empty reads anonymously, and anon says why.
# A refusal whose notice did not go out yet reads `<mtime> pending` in the marker.
token=""
refusal_pending=false
anon="; read anonymously, no token in $TOKEN_FILE"
if [[ -r "$TOKEN_FILE" ]]; then
  token="$(tr -d '[:space:]' < "$TOKEN_FILE")"
  if ! [[ "$token" =~ ^(github_pat_|gh[pousr]_)[A-Za-z0-9_]+$ ]]; then
    log "$TOKEN_FILE holds no token: reading anonymously"
    token=""
  elif mark="$(cat "$REFUSED" 2>/dev/null)" && [[ -n "$mark" && "${mark%% *}" == "$(mtime "$TOKEN_FILE")" ]]; then
    token=""
    anon="; read anonymously, GitHub refused the token in $TOKEN_FILE"
    [[ "$mark" == *" pending" ]] && refusal_pending=true
  else
    anon=""
  fi
fi

# Global, since the EXIT trap that removes it runs after main returned
http="$(mktemp -d)" || { log "could not make a temp folder"; exit 1; }
trap 'rm -rf "$http"' EXIT

# fetch <url> [signed]: prints the status, with the body and headers in $http. The token goes in
# through a file descriptor, never argv.
fetch() {
  if [[ "${2:-}" == signed ]]; then
    curl -sS --max-time 20 -D "$http/head" -o "$http/body" -w '%{http_code}' -H 'Accept: application/vnd.github+json' \
      -H @<(printf 'Authorization: Bearer %s\n' "$token") "$1"
  else
    curl -sS --max-time 20 -D "$http/head" -o "$http/body" -w '%{http_code}' -H 'Accept: application/vnd.github+json' "$1"
  fi
}
header() {
  tr -d '\r' < "$http/head" 2>/dev/null |
    awk -v k="$1" 'index(tolower($0), k ":") == 1 { sub(/^[^:]*:[ \t]*/, ""); v = $0 } END { print v }'
}

# One REST read: the body on stdout, or false with why in $http/why, and $http/limited when the
# hourly limit is used up (GitHub says when it resets). A refused token (401: expired or revoked)
# reads once more without it and leaves $http/refused, so the tick's later reads go anonymous too.
get() {
  local code note="$anon" retry ends=""
  rm -f "$http/head" "$http/body" "$http/why" "$http/limited"
  if [[ -n "$token" && ! -e "$http/refused" ]]; then
    code="$(fetch "$1" signed)"
    if [[ "$code" == 401 ]]; then
      : > "$http/refused"
      code="$(fetch "$1")"
    fi
  else
    code="$(fetch "$1")"
  fi
  [[ -e "$http/refused" ]] && note="; read anonymously, GitHub refused the token in $TOKEN_FILE"
  [[ "$code" == 2?? ]] && { cat "$http/body"; return 0; }
  # The hourly limit used up says when it resets; a secondary limit only how long to wait
  if [[ "$code" == 403 || "$code" == 429 ]]; then
    retry="$(header retry-after)"
    if [[ "$(header x-ratelimit-remaining)" == 0 && "$(header x-ratelimit-reset)" =~ ^[0-9]+$ ]]; then
      ends="$(header x-ratelimit-reset)"
      : > "$http/limited"
    elif [[ "$retry" =~ ^[0-9]+$ ]]; then
      ends=$(( $(now) + retry ))
    fi
  fi
  if [[ "$ends" =~ ^[0-9]+$ ]]; then
    printf 'rate limited until %s%s' "$(date -u -d "@$ends" +%H:%MZ)" "$note" > "$http/why"
    return 1
  fi
  [[ "$code" =~ ^[1-9] ]] || code="no answer"
  printf 'GitHub answered %s%s' "$code" "${note#"$anon"}" > "$http/why"
  return 1
}

# Once per token: a refused one is marked, so neither host script signs with it again until the
# file is replaced, and told once. The marker stays pending until the container took the notice.
token_refused() {
  [[ -e "$http/refused" ]] || $refusal_pending || return 0
  [[ -e "$http/refused-told" ]] && return 0
  : > "$http/refused-told"
  if ! $refusal_pending; then
    printf '%s pending\n' "$(mtime "$TOKEN_FILE")" > "$REFUSED" 2>/dev/null || log "could not write $REFUSED"
    log "GitHub refused the token in $TOKEN_FILE: reading anonymously until it is replaced"
  fi
  notice "agent-host: GitHub refused the read-only token in $TOKEN_FILE (expired or revoked?), so the host reads anonymously and shares the IP's 60 calls an hour. Make a new one: apps/agent-host/README.md, Installing the token" &&
    { mtime "$TOKEN_FILE" > "$REFUSED" 2>/dev/null || log "could not write $REFUSED"; }
  return 0
}

# Prints `<newest green sha> <newest run sha>`: the newest run on main, whatever its state, says
# whether main has moved past a build (running, failed or green). Returns 1 when the read failed,
# 2 when it worked but found no green build.
builds() {
  get "$API/repos/$REPO/actions/workflows/$WORKFLOW/runs?branch=main&per_page=20" > "$http/runs" || return 1
  jq -r '.workflow_runs as $r
    | ([$r[] | select(.conclusion == "success")][0].head_sha // "") as $sha
    | ($r[0].head_sha // "") as $head
    | if ($sha | test("^[0-9a-f]{40}$")) then "\($sha) \($head)" else error("no green build") end' "$http/runs" 2>/dev/null || return 2
}

# A failed read of the builds: logged each tick. Once it lasts STALL_SECONDS, or at once when the
# hourly limit is used up, deploy.json reads stuck and one notice goes out; nothing more until a
# read succeeds. A notice the container did not take is tried again next tick.
read_failed() {
  local why since tag
  why="$(cat "$http/why" 2>/dev/null)"
  why="${why:-the read failed}"
  log "could not read the image builds on main: $why"
  since="$(field readFailingSince)"
  if ! [[ "$since" =~ ^[0-9]+$ ]]; then
    since="$(now)"
    save "$(jq -nc --arg s "$since" '{readFailingSince: ($s | tonumber)}')"
  fi
  [[ "$(field readNoticed)" == true ]] && return 0
  [[ -e "$http/limited" ]] || (( $(now) - since >= STALL_SECONDS )) || return 0
  tag="$(current_tag)"
  send_record "$(record_body "$tag" "" "$(iso "$(now)")" stuck "GitHub reads fail: $why")"
  notice "agent-host: the self-deploy cannot read GitHub ($why), so nothing deploys until it can. The read-only token is /etc/cdwr-agent/github-read.token, see apps/agent-host/README.md" &&
    save '{"readNoticed": true}'
  return 0
}

# Runs builds into `out` and settles the read's bookkeeping; false when there is no build to use
# (logged). Reused within a tick, so check() and main read main once.
out=""
read_builds() {
  local rc
  [[ -n "$out" ]] && return 0
  out="$(builds)"
  rc=$?
  token_refused
  case "$rc" in
    0) read_ok; return 0 ;;
    2) read_ok; log "no green build in the newest 20 runs on main"; out=""; return 1 ;;
    *) read_failed; out=""; return 1 ;;
  esac
}

# The first good read after a stall puts back the record its stuck replaced
read_ok() {
  local body
  [[ -n "$(field readFailingSince)" ]] || return 0
  if [[ "$(field readNoticed)" == true ]]; then
    body="$(jq -c --arg t "$(current_tag)" '.record // empty | select(.tag == $t)' "$STATE" 2>/dev/null)"
    [[ -n "$body" ]] || body="$(record_body "$(current_tag)" "" "$(iso "$(now)")" ok)"
    send_record "$body"
    log "GitHub reads again"
  fi
  save '{"readFailingSince": null, "readNoticed": null}'
}

rollback() {
  local tag=$1 previous=$2 reason=$3 failed at
  log "rolling back $tag to $previous: $reason"
  restore_tag && cp -f "$DIR/compose.yaml.previous" "$DIR/compose.yaml" || {
    log "no previous files to roll back to"
    save "$(jq -nc --arg t "$tag" --arg r "$reason" '{phase: "stuck", tag: $t, reason: $r}')"
    record "$tag" "$previous" "$(iso "$(now)")" stuck "$reason; there are no previous files" "$tag"
    notice "agent-host: $tag failed its check ($reason) and has no previous files to roll back to. Deploy by hand with cdwr agent deploy --host agent-host --tag <tag>"
    return 1
  }
  failed="$(field failed)"
  if ! compose up -d "$SERVICE"; then
    log "up -d $SERVICE failed on the rollback to $previous"
    save "$(jq -nc --arg t "$tag" --arg r "$reason" --arg f "$failed $tag" \
      '{phase: "stuck", tag: $t, reason: $r, failed: ($f | split(" ") | map(select(. != "")) | unique)}')"
    record "$tag" "$previous" "$(iso "$(now)")" stuck "$reason; the rollback to $previous did not start" "$tag"
    notice "agent-host: $tag failed its check ($reason) and the rollback to $previous did not start. Deploy by hand with cdwr agent deploy --host agent-host --tag <tag>"
    return 1
  fi
  at="$(now)"
  save "$(jq -nc --arg t "$previous" --arg p "$tag" --arg at "$at" --arg r "$reason" --arg f "$failed $tag" \
    '{phase: "rolled-back", tag: $t, previous: $p, at: ($at | tonumber), reason: $r,
      failed: ($f | split(" ") | map(select(. != "")) | unique)}')"
  record "$previous" "$tag" "$(iso "$at")" rolled-back "$reason" "$tag"
  notice "agent-host rolled back $tag to $previous: $reason. Deploy by hand with cdwr agent deploy --host agent-host --tag <tag>"
}

# The health check of the last deploy; returns 0 when it is decided, so the tick goes on
check() {
  local tag previous at deployed job job_at job_sha differs sha head unreadable=false
  tag="$(field tag)" previous="$(field previous)" at="$(field at)"
  # A deploy from the Mac replaced ours: nothing of ours to check
  if [[ "$(current_tag)" != "$tag" ]]; then
    log "image.env names $(current_tag), not $tag: a deploy by hand took over"
    save '{"phase": "superseded"}'
    return 0
  fi
  deployed="${tag#sha-}"
  if ! running; then
    # Give a restart a couple of minutes before calling it broken
    if (( $(now) - at < 120 )); then log "$tag is not running yet"; return 1; fi
    rollback "$tag" "$previous" "the container is not running"
    return 1
  fi
  job="$(gate job 2>/dev/null)"
  job_at="$(jq -r '.at // empty | fromdateiso8601' <<<"$job" 2>/dev/null)"
  job_sha="$(jq -r '.imageSha // empty' <<<"$job" 2>/dev/null)"
  if [[ "$job_at" =~ ^[0-9]+$ ]] && (( job_at > at )) && [[ "$job_sha" == "$deployed"* ]]; then
    differs="$(jq -r 'if .differs == null then "unknown" else (.differs | join(", ")) end' <<<"$job" 2>/dev/null)"
    # A run that could not read main still proves the image boots; the scripts get compared next time
    if [[ -z "$differs" || "$differs" == unknown ]]; then
      log "$tag is healthy${differs:+ (main was unreadable from its first run)}"
      save '{"phase": "ok"}'
      record "$tag" "$previous" "$(iso "$at")" ok
      return 0
    fi
    # A merge since makes the scripts differ too, whether its build runs, failed or is green
    if read_builds; then
      read -r sha head <<<"$out"
      if [[ -n "$head" && "$head" != "$deployed"* ]]; then
        log "$tag differs from main ($differs), but main built ${head:0:7} since: ok, a green build of it gets deployed"
        save '{"phase": "ok"}'
        record "$tag" "$previous" "$(iso "$at")" ok
        return 0
      fi
    elif [[ ! -s "$http/runs" ]]; then
      unreadable=true
    fi
    # A paused tick compares with the main it fetched last, so only the deadline makes it a verdict;
    # an unreadable main gives none, and the stall notice says why
    if $unreadable; then
      log "$tag differs from main ($differs), and main cannot be read: holding the verdict"
      return 1
    fi
    if (( $(now) - at >= CHECK_SECONDS )); then
      rollback "$tag" "$previous" "its first run still differs from main ($differs)"
      return 1
    fi
    log "$tag differs from main ($differs): waiting for a run that reads main again"
    return 1
  fi
  if (( $(now) - at >= CHECK_SECONDS )); then
    rollback "$tag" "$previous" "no healthy run within $(( CHECK_SECONDS / 60 )) minutes"
    return 1
  fi
  log "$tag: waiting for its first run"
  return 1
}

# Polls the gate until the queue is not working; false when the time runs out
quiet_within() {
  local until=$(( $(now) + $1 )) state
  while :; do
    state="$(gate state 2>/dev/null)"
    [[ "$state" == none || "$state" == waiting ]] && return 0
    (( $(now) >= until )) && return 1
    sleep "$POLL_SECONDS"
  done
}

deploy() {
  local sha=$1 tag=$2 previous created at compose_tmp
  previous="$(current_tag)"
  if ! running; then log "$CONTAINER is not running: deploy $tag by hand"; return 0; fi
  if ! docker exec "$CONTAINER" test -x "$GATE"; then
    log "the running image has no deploy-gate.sh: deploy $tag once by hand with cdwr agent deploy"
    return 0
  fi
  compose_tmp="$DIR/compose.yaml.next"
  if ! curl -fsS --max-time 20 -o "$compose_tmp" "$RAW/$REPO/$sha/apps/agent-host/compose.yaml" || [[ ! -s "$compose_tmp" ]]; then
    log "could not fetch compose.yaml at ${sha:0:7}"
    rm -f "$compose_tmp"
    return 1
  fi

  created="$(gate pause 2>/dev/null)"
  # A pause made by hand means hands off: its ticks never fetch main, so no check could pass
  if [[ "$created" == kept ]]; then
    log "the queue is paused by hand: not deploying $tag"
    rm -f "$compose_tmp"; return 0
  fi
  # Without its own pause nothing keeps the queue from starting work under the restart
  if [[ "$created" != created ]]; then
    log "could not pause the queue: trying $tag on the next tick"
    rm -f "$compose_tmp"; return 1
  fi
  unpause() { [[ "$created" == created ]] && gate unpause >/dev/null 2>&1; return 0; }
  restore() { restore_tag; cp -f "$DIR/compose.yaml.previous" "$DIR/compose.yaml"; }
  # systemd's stop or timeout: leave the files and the queue as they were before this tick
  swapped=false
  stop() { log "stopped while deploying $tag"; $swapped && restore; rm -f "$compose_tmp"; unpause; exit 143; }
  trap stop TERM INT
  if ! quiet_within "$WAIT_SECONDS"; then
    log "the queue stayed busy for $(( WAIT_SECONDS / 60 )) minutes: trying $tag on the next tick"
    unpause; rm -f "$compose_tmp"; return 0
  fi

  cp -f "$DIR/image.env" "$DIR/image.env.previous" && cp -f "$DIR/compose.yaml" "$DIR/compose.yaml.previous" || {
    log "could not keep the previous files"; unpause; rm -f "$compose_tmp"; return 1
  }
  swapped=true
  mv -f "$compose_tmp" "$DIR/compose.yaml"
  set_tag AGENT_IMAGE_TAG "$tag" || { log "could not write $DIR/image.env"; restore; unpause; return 1; }
  if ! compose pull "$SERVICE"; then
    log "pull of $tag failed: trying on the next tick"
    restore; unpause; return 1
  fi
  # The pull takes a while: a session may have gone back to work
  if ! quiet_within 0; then
    log "the queue went back to work during the pull: trying $tag on the next tick"
    restore; unpause; return 0
  fi
  if ! compose up -d "$SERVICE"; then
    log "up -d $SERVICE failed on $tag"
    restore; compose up -d "$SERVICE"; unpause; return 1
  fi
  # The new container runs: from here a stop only lifts the pause
  swapped=false
  # The new container reads the volume's paused file as it starts
  if [[ "$created" == created ]]; then
    for _ in 1 2 3; do gate unpause >/dev/null 2>&1 && break; sleep 2; done
  fi
  at="$(now)"
  save "$(jq -nc --arg t "$tag" --arg p "$previous" --arg s "$sha" --arg at "$at" \
    '{phase: "checking", tag: $t, previous: $p, sha: $s, at: ($at | tonumber), reason: null}')"
  record "$tag" "$previous" "$(iso "$at")" checking
  log "deployed $tag (was $previous), checking its first run"
}

agent_tick() {
  local sha tag held
  if [[ "$(field phase)" == checking ]]; then
    check || return 0
  fi
  read_builds || return 0
  read -r sha _ <<<"$out"
  tag="sha-${sha:0:7}"
  [[ "$tag" == "$(current_tag)" ]] && return 0
  # The cleanup keeps it: a deploy that backs off after its pull tries again on the next tick
  NEWEST_TAG="$tag"
  if [[ " $(field failed) " == *" $tag "* ]]; then log "$tag was rolled back once: waiting for a newer build"; return 0; fi
  # `cdwr agent deploy --tag` holds an older tag until main builds past the build it saw
  if [[ -f "$HOLD" ]]; then
    held="$(tr -d '[:space:]' < "$HOLD")"
    if [[ "$held" == "$tag" ]]; then log "held on $(current_tag) by a deploy by hand"; return 0; fi
    log "main built $tag past the hold on $held: the hold ends"
    rm -f "$HOLD"
  fi
  deploy "$sha" "$tag"
}

# Sends the newest record with the desk's state in it, the agent's part as it was. `cdwr agent deploy`
# uploads compose.yaml and records its own deploy, which this script never sees: when compose.yaml
# is newer than the kept record, or there is none, the agent's part says a deploy by hand, ok.
desk_record() {
  local body kept changed
  body="$(jq -c --arg t "$(current_tag)" '.record // empty | select(.tag == $t)' "$STATE" 2>/dev/null)"
  kept="$(field recordKept)"
  changed="$(mtime "$DIR/compose.yaml")"
  [[ "$changed" =~ ^[0-9]+$ ]] || changed=0
  if [[ -z "$body" || ! "$kept" =~ ^[0-9]+$ ]] || (( changed > kept )); then
    body="$(jq -nc --arg t "$(current_tag)" --arg at "$(iso "$changed")" \
      '{tag: $t, previous: null, at: $at, by: "mac", phase: "ok", reason: null, failed: null}')"
  fi
  body="$(jq -c --argjson d "$(desk_json)" '. + {desk: $d}' <<<"$body")" || return 0
  keep_record "$body"
  # A read stall's stuck record stays until GitHub reads again, which sends this one back
  [[ "$(field readNoticed)" == true ]] && return 0
  send_record "$body"
}

# Polls until the desk container runs and answers 200; false once DESK_CHECK_SECONDS have passed
desk_healthy() {
  local start=$SECONDS
  while :; do
    running "$DESK_CONTAINER" &&
      [[ "$(curl -sS -o /dev/null --max-time 5 -w '%{http_code}' "$DESK_URL" 2>/dev/null)" == 200 ]] && return 0
    (( SECONDS - start >= DESK_CHECK_SECONDS )) && return 1
    sleep "$POLL_SECONDS"
  done
}

desk_rollback() {
  local tag=$1 previous=$2 reason=$3 skip at
  log "rolling the desk back from $tag to $previous: $reason"
  skip="$(desk_field skip) $tag"
  set_tag DESK_IMAGE_TAG "$previous" || log "could not write $DIR/image.env"
  at="$(now)"
  if ! compose up -d "$DESK_SERVICE" || ! desk_healthy; then
    log "the desk does not answer on the rollback to $previous either"
    save_desk "$(jq -nc --arg t "$tag" --arg p "$previous" --arg at "$at" --arg r "$reason; the rollback to $previous does not answer either" --arg s "$skip" \
      '{phase: "stuck", tag: $t, previous: $p, at: ($at | tonumber), reason: $r, failed: $t,
        skip: ($s | split(" ") | map(select(. != "")) | unique)}')"
    desk_record
    notice "agent-host: the desk $tag failed its check ($reason) and the rollback to $previous does not answer either, so the tailnet desk is down. On the NUC: docker logs cdwr-desk; a newer desk build is tried on its own"
    return 1
  fi
  save_desk "$(jq -nc --arg t "$previous" --arg p "$tag" --arg at "$at" --arg r "$reason" --arg s "$skip" \
    '{phase: "rolled-back", tag: $t, previous: $p, at: ($at | tonumber), reason: $r, failed: $p,
      skip: ($s | split(" ") | map(select(. != "")) | unique)}')"
  desk_record
  notice "agent-host rolled the desk back from $tag to $previous: $reason"
}

# Moves the desk to its newest green build. A failed read only logs: the agent's reads own the
# stall notice, and the desk's read is the tick's second
desk_tick() {
  local sha tag previous at rc=0 started=false
  # The agent's deploy leaves its own stop handler set
  trap - TERM INT
  # A deploy by hand wrote deploy.json without the desk: send the desk back once, with no read
  if [[ -n "$(desk_field tag)" ]]; then
    local kept changed
    kept="$(field recordKept)"
    changed="$(mtime "$DIR/compose.yaml")"
    [[ "$changed" =~ ^[0-9]+$ ]] || changed=0
    if [[ ! "$kept" =~ ^[0-9]+$ ]] || (( changed > kept )); then desk_record; fi
  fi
  # The agent's read this tick found the hourly limit used up: this one would fail too
  if [[ -e "$http/limited" ]]; then log "not reading the desk builds: GitHub's limit is used up"; return 0; fi
  if ! get "$API/repos/$REPO/actions/workflows/$DESK_WORKFLOW/runs?branch=main&per_page=20" > "$http/desk-runs"; then
    token_refused
    log "could not read the desk builds on main: $(cat "$http/why" 2>/dev/null)"
    return 0
  fi
  token_refused
  sha="$(jq -r '[.workflow_runs[] | select(.conclusion == "success")][0].head_sha // ""' "$http/desk-runs" 2>/dev/null)"
  if ! [[ "$sha" =~ ^[0-9a-f]{40}$ ]]; then log "no green desk build in the newest 20 runs on main"; return 0; fi
  tag="sha-${sha:0:7}"
  previous="$(tag_of DESK_IMAGE_TAG)"
  [[ "$tag" == "$previous" ]] && return 0
  if [[ " $(desk_field skip) " == *" $tag "* ]]; then log "desk $tag was rolled back once: waiting for a newer build"; return 0; fi
  # Unpinned, the desk runs :main, so that is what a failure goes back to
  previous="${previous:-main}"

  # systemd's stop or timeout: before `up -d` the old desk still runs, so image.env names it again;
  # after it the new one runs, unchecked, and image.env keeps naming it
  trap 'log "stopped while deploying desk $tag"; $started || set_tag DESK_IMAGE_TAG "$previous"; exit 143' TERM INT
  set_tag DESK_IMAGE_TAG "$tag" || { log "could not write $DIR/image.env"; trap - TERM INT; return 1; }
  if ! compose pull "$DESK_SERVICE"; then
    log "pull of desk $tag failed: trying on the next tick"
    set_tag DESK_IMAGE_TAG "$previous"
    trap - TERM INT
    return 1
  fi
  started=true
  if ! compose up -d "$DESK_SERVICE"; then
    desk_rollback "$tag" "$previous" "up -d $DESK_SERVICE failed" || rc=1
  elif ! desk_healthy; then
    desk_rollback "$tag" "$previous" "it did not answer on $DESK_URL within $DESK_CHECK_SECONDS seconds" || rc=1
  else
    at="$(now)"
    save_desk "$(jq -nc --arg t "$tag" --arg p "$previous" --arg at "$at" \
      '{phase: "ok", tag: $t, previous: $p, at: ($at | tonumber), reason: null, failed: null}')"
    desk_record
    log "deployed desk $tag (was $previous)"
  fi
  trap - TERM INT
  return "$rc"
}

# Removes the agent's and the desk's old images once the tick's deploys are done, and the dangling
# ones. Kept for each: the tag image.env names, the tag image.env.previous names (the agent's
# rollback), the agent's newest green build not yet deployed, the desk's previous tag, `main`, and
# every image a container uses, running or stopped.
# Only `sha-*` tags go, with `docker image rm` and never -f, so Docker itself refuses an image in
# use. Skipped while the agent's deploy is checking, so its rollback image stays whatever happens.
# A refused removal is a log line, never a failed tick.
cleanup_images() {
  local image key keep used ref id gone=0
  [[ "$(field phase)" == checking ]] && return 0
  used="$(docker ps -aq --no-trunc 2>/dev/null | xargs -r docker inspect -f '{{.Image}}' 2>/dev/null)"
  for image in "ghcr.io/$IMAGE_OWNER/cdwr-agent" "ghcr.io/$IMAGE_OWNER/cdwr-desk"; do
    if [[ "$image" == */cdwr-agent ]]; then
      key=AGENT_IMAGE_TAG keep=" main $(tag_of $key) $(tag_of $key "$DIR/image.env.previous") $NEWEST_TAG "
    else
      key=DESK_IMAGE_TAG keep=" main $(tag_of $key) $(tag_of $key "$DIR/image.env.previous") $(desk_field previous) "
    fi
    while read -r ref id; do
      [[ "$ref" == "$image:sha-"* ]] || continue
      [[ "$keep" == *" ${ref##*:} "* ]] && continue
      [[ -n "$id" && "$used" == *"$id"* ]] && continue
      if docker image rm "$ref" >/dev/null 2>&1; then gone=$((gone + 1)); else log "could not remove $ref"; fi
    done < <(docker image ls --no-trunc --format '{{.Repository}}:{{.Tag}} {{.ID}}' "$image" 2>/dev/null)
  done
  (( gone > 0 )) && log "removed $gone old image tag(s)"
  docker image prune -f >/dev/null 2>&1 || log "could not prune the dangling images"
  return 0
}

main() {
  [[ -f "$DIR/image.env" && -f "$DIR/compose.yaml" ]] || { log "no deploy in $DIR yet: run cdwr agent deploy once"; return 0; }
  # Read-only, so a lock file the Mac's ssh user created still opens; flock(2) needs no write
  [[ -e "$LOCK" ]] || : >> "$LOCK"
  exec 9<"$LOCK" || { log "could not open $LOCK"; return 1; }
  # Checked, rolled back or deployed under it: a deploy by hand never runs beside any of them
  if ! flock -n 9; then log "a deploy by hand holds $LOCK: trying on the next tick"; return 0; fi
  local rc=0
  agent_tick || rc=$?
  desk_tick || rc=1
  cleanup_images
  return "$rc"
}

main
