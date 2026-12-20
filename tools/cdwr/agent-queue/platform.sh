#!/bin/zsh
# Sourced by run.sh before lib.sh, since run.sh calls it before then: the platform rows (the
# detached `cdwr agent platform-record` collection and its move to main) and the motion watch (the
# 30-second Fly machine reads while a site is in motion). It uses run.sh's helpers (note, notice,
# record, to_main, implement_near, take_run_lock, $HOME_DIR, $REPO…) and telemetry.sh's, so it never
# runs on its own.

# The platform state (Fly, Infisical, the tenants' databases) as tenant_state rows, made by
# `cdwr agent platform-record`. It runs every tick, a paused one too, and in the container also
# between runs: the loop calls `run.sh --platform` every 10 minutes, which collects only when
# platform_due (no collection started in the last 5 minutes). Detached, so it can't hold up
# the tick, with a 4 minute deadline of its own (AGENT_QUEUE_PLATFORM_DEADLINE, in seconds). A
# platform.lock directory keeps two ticks from collecting at once; one older than 5 minutes lost
# its owner and is taken over. The detached wrapper writes a failure to platform-status, and the
# next tick warns about it, at most once an hour. Without the credentials it does nothing.
# It runs the code on origin/main: an unpaused tick moves the checkout under its own queue lock
# before it collects, and the --platform step moves it inside its detached part (platform_move).
# A paused tick collects with the code it has. The move is skipped while an implementing session
# runs in the checkout.
platform_warn() {
  local stamp="$HOME_DIR/platform-warned-at" last
  note "warn: platform rows: $1"
  last="$(cat "$stamp" 2>/dev/null)"
  [[ "$last" == <-> ]] || last=0
  (( $(date +%s) - last > 3600 )) || return 0
  date +%s > "$stamp"
  record warn "" "platform: $1"
  notice urgent platform "Platform: $1"
}
# True unless a collection started under 5 minutes ago (platform-ran-at, epoch seconds), so a loop
# step right after a queue run doesn't read the platform twice
platform_due() {
  local last
  last="$(cat "$HOME_DIR/platform-ran-at" 2>/dev/null)"
  [[ "$last" == <-> ]] || return 0
  (( $(date +%s) - last >= 300 ))
}
# The --platform step's move to origin/main, from its detached part: under the queue lock, taken
# without waiting and dropped before the collection starts. A run holding the lock, or an
# implementing session (implement_near, checked under the lock, since a tick launches it there),
# skips the move; a warn is only noted (to_main quiet). A signal while the lock is held drops it,
# so a killed move never stops the queue.
platform_move() {
  setopt local_options local_traps
  local beat i me
  # In this detached subshell $$ is the parent's pid; the lock's owner is this process
  zmodload zsh/system
  me=$sysparams[pid]
  take_run_lock "$me" ||
    { note "platform: a run holds the lock, collecting without the move to main"; return 0; }
  # A slow install must not read as a lost collection: platform.lock stays fresh while the move
  # runs, for at most 30 minutes should this shell die without its trap
  ( for i in {1..30}; do sleep 60; touch "$HOME_DIR/platform.lock" 2>/dev/null; done ) &
  beat=$!
  trap 'kill $beat 2>/dev/null; drop_run_lock "$me"; exit 1' INT TERM HUP
  if implement_near; then
    note "platform: an implementing session runs, collecting without the move to main"
  elif git -C "$REPO" fetch -q origin 2>/dev/null; then
    to_main platform quiet
  else
    note "warn: fetch failed"
  fi
  kill $beat 2>/dev/null
  drop_run_lock "$me"
  return 0
}
# record_platform [move]: move is the --platform step's, which runs platform_move first
record_platform() {
  $check && return 0
  setopt local_options no_err_exit
  platform_on && telemetry_on || return 0
  local lockdir="$HOME_DIR/platform.lock" failed="$HOME_DIR/platform-status" deadline="${AGENT_QUEUE_PLATFORM_DEADLINE:-240}" move="${1:-}"
  if [[ -r "$failed" ]]; then
    platform_warn "$(cat "$failed")"
    rm -f "$failed"
  fi
  if [[ -d "$lockdir" && -n "$(find "$lockdir" -maxdepth 0 -mmin +5 2>/dev/null)" ]]; then
    rm -rf "$lockdir" && note "warn: cleared platform.lock; its run is gone"
  fi
  mkdir "$lockdir" 2>/dev/null || return 0
  date +%s > "$HOME_DIR/platform-ran-at"
  rm -f "$HOME_DIR/platform-timeout"
  ( cd "$REPO" || { rmdir "$lockdir"; exit 0; }
    # The deadline and the 5-minute takeover of platform.lock count from the end of the move
    [[ "$move" == move ]] && { platform_move; touch "$lockdir"; }
    # The deploy read's own token, read-only, so it draws on no IP's anonymous 60 an hour; it is
    # minted in a subshell, never exported here, and without the app the read goes anonymous
    gh_read="$( { app_env "$REPO/tools/cdwr/.env" && app_token '{"actions":"read","metadata":"read"}' &&
      print -r -- "$GH_TOKEN"; } 2>"$LOGS/github-app.platform.err" )" || {
      gh_read=""
      note "warn: platform: the deploy read goes anonymous: $(tr '\n' ' ' < "$LOGS/github-app.platform.err" | sed 's/ *$//')"
    }
    rm -f "$LOGS/github-app.platform.err"
    FLY_API_TOKEN="$FLY_API_TOKEN" PLATFORM_DATABASE_URL="$PLATFORM_DATABASE_URL" \
      PLATFORM_GITHUB_TOKEN="$gh_read" \
      PLATFORM_INFISICAL_CLIENT_ID="${PLATFORM_INFISICAL_CLIENT_ID:-}" \
      PLATFORM_INFISICAL_CLIENT_SECRET="${PLATFORM_INFISICAL_CLIENT_SECRET:-}" \
      PLATFORM_INFISICAL_PROJECT_ID="${PLATFORM_INFISICAL_PROJECT_ID:-}" \
      PLATFORM_SENTRY_AUTH_TOKEN="${PLATFORM_SENTRY_AUTH_TOKEN:-}" \
      PLATFORM_SENTRY_ORG="${PLATFORM_SENTRY_ORG:-}" \
      PLATFORM_UMAMI_URL="${PLATFORM_UMAMI_URL:-}" \
      PLATFORM_UMAMI_API_KEY="${PLATFORM_UMAMI_API_KEY:-}" \
      AGENT_QUEUE_HOME="$HOME_DIR" \
      AGENT_SUPABASE_URL="$AGENT_SUPABASE_URL" AGENT_SUPABASE_SERVICE_KEY="$AGENT_SUPABASE_SERVICE_KEY" \
      node tools/cdwr/bin/cdwr.mjs agent platform-record --yes --json >/dev/null 2>&1 </dev/null &
    cpid=$!
    ( sleep "$deadline"; : > "$HOME_DIR/platform-timeout"; kill -TERM $cpid 2>/dev/null ) &
    watchdog=$!
    wait $cpid
    rc=$?
    kill $watchdog 2>/dev/null
    if [[ -e "$HOME_DIR/platform-timeout" ]]; then
      rm -f "$HOME_DIR/platform-timeout"
      print -r -- "cdwr agent platform-record timed out after ${deadline}s" > "$failed"
    elif (( rc != 0 )); then
      print -r -- "cdwr agent platform-record failed ($rc)" > "$failed"
    fi
    rmdir "$lockdir" 2>/dev/null ) &!
  return 0
}

# While a site is in motion, its Fly machines are read every 30 s (AGENT_QUEUE_MOTION_INTERVAL, in
# seconds) by `cdwr agent platform-machines`, which rewrites only their states in tenant_state, so
# the desk's site pane moves machine by machine; the 10-minute read stays as it is. In motion is a
# production deploy run open in deploy_runs (the desk's inMotion rule: requested or in_progress,
# updated in the last 2 hours), which reads every stored app, or a restart or rollback desk command of
# this host pending or applied under 10 minutes ago, which reads its own app. A merge under 5 minutes
# old starts the loop too, without a read, so a deploy not yet requested is caught. Detached like
# record_platform, one loop per host (motion.lock, touched each pass and taken over after 4
# minutes); a pass skips its read while platform.lock is held, so the two reads never write a row at
# once. Once nothing is in motion it reads once more and ends. At the ceiling
# (AGENT_QUEUE_MOTION_CEILING, 30 minutes) it ends with a warn the next tick records, and a deploy
# or merge doesn't start it again for as long. Runs every tick, a paused or busy one too, and in the --platform step.

# motion_now: one line, `all` while a deploy is open, else the apps of the restarts and rollbacks
# comma-joined, else `wait` after a recent merge, else nothing; returns 1 when a read failed, so a
# failed read never ends the motion
motion_now() {
  setopt local_options no_err_exit extended_glob
  local runs cmds merged app host
  local -a apps
  runs="$(supabase_select_checked deploy_runs "branch=eq.main&event=eq.push&status=in.(requested,in_progress)&updated_at=gte.$(jq -nr '(now - 7200) | floor | todate')&select=run_id&limit=1")" || return 1
  [[ "$(jq 'length' <<<"$runs" 2>/dev/null)" == (0|) ]] || { print -r -- all; return 0; }
  host="$(jq -nr --arg h "$(telemetry_host)" '$h | @uri')"
  cmds="$(supabase_select_checked desk_commands "host=eq.$host&kind=in.(restart,rollback)&or=(status.eq.pending,and(status.eq.applied,applied_at.gte.$(jq -nr '(now - 600) | floor | todate')))&select=args")" || return 1
  for app in ${(f)"$(jq -r '.[] | .args.app? // empty | strings' <<<"$cmds" 2>/dev/null)"}; do
    [[ "$app" == cdwr-[a-z0-9][a-z0-9-]# ]] && (( ! ${apps[(Ie)$app]} )) && apps+=("$app")
  done
  (( $#apps )) && { print -r -- "${(j:,:)apps}"; return 0; }
  merged="$(supabase_select_checked github_events "action=eq.pull_request:merged&updated_at=gte.$(jq -nr '(now - 300) | floor | todate')&select=subject&limit=1")" || return 1
  [[ "$(jq 'length' <<<"$merged" 2>/dev/null)" == (0|) ]] || print -r -- wait
  return 0
}
# motion_read <all|app,app>: one platform-machines read, the platform's Fly token named on its own
# command line, as FLY_ACCESS_TOKEN too: flyctl reads that first, and naming it keeps dotenv from
# filling another token in from tools/cdwr/.env
motion_read() {
  local -a only
  [[ "$1" == all ]] || only=(--app "$1")
  FLY_API_TOKEN="$FLY_API_TOKEN" FLY_ACCESS_TOKEN="$FLY_API_TOKEN" AGENT_QUEUE_HOME="$HOME_DIR" \
    AGENT_SUPABASE_URL="$AGENT_SUPABASE_URL" AGENT_SUPABASE_SERVICE_KEY="$AGENT_SUPABASE_SERVICE_KEY" \
    node tools/cdwr/bin/cdwr.mjs agent platform-machines "${only[@]}" --yes --json >/dev/null 2>&1 </dev/null ||
    note "warn: motion: cdwr agent platform-machines failed ($?)"
}
motion_watch() {
  $check && return 0
  setopt local_options no_err_exit
  platform_on && telemetry_on || return 0
  local lockdir="$HOME_DIR/motion.lock" warned="$HOME_DIR/motion-status" ceiling="${AGENT_QUEUE_MOTION_CEILING:-1800}" stopped what
  if [[ -r "$warned" ]]; then
    record warn "" "motion: $(cat "$warned")"
    rm -f "$warned"
  fi
  # A pass touches the lock twice and takes at most about 90 s (three 10-s reads, the command's
  # 60-s deadline), so a lock untouched for over 4 minutes lost its loop
  if [[ -d "$lockdir" && -n "$(find "$lockdir" -maxdepth 0 -mmin +4 2>/dev/null)" ]]; then
    rm -rf "$lockdir" && note "warn: cleared motion.lock; its loop is gone"
  fi
  [[ -d "$lockdir" ]] && return 0
  what="$(motion_now)" && [[ -n "$what" ]] || return 0
  # After the ceiling, a deploy (or a merge) waits it out; a restart or rollback still starts
  stopped="$(cat "$HOME_DIR/motion-ceiling-at" 2>/dev/null)"
  [[ "$what" == (all|wait) && "$stopped" == <-> ]] && (( $(date +%s) - stopped < ceiling )) && return 0
  mkdir "$lockdir" 2>/dev/null || return 0
  note "motion: started"
  ( cd "$REPO" || { rmdir "$lockdir"; exit 0; }
    started=$(date +%s) prev="" last=false
    while true; do
      touch "$lockdir"
      if [[ -z "$what" ]]; then
        # Nothing in motion: one last read of what moved, none after a merge that opened no run
        [[ -z "$prev" || "$prev" == wait ]] && break
        what=$prev last=true
      fi
      prev=$what
      if [[ "$what" != wait && ! -d "$HOME_DIR/platform.lock" ]]; then motion_read "$what"; fi
      $last && break
      if (( $(date +%s) - started >= ceiling )); then
        date +%s > "$HOME_DIR/motion-ceiling-at"
        print -r -- "still in motion after $(( ceiling / 60 )) minutes; the 30-s read stopped" > "$warned"
        note "warn: motion: still in motion after $(( ceiling / 60 )) minutes; stopped"
        break
      fi
      touch "$lockdir"
      sleep "${AGENT_QUEUE_MOTION_INTERVAL:-30}"
      # A failed read keeps what was in motion
      what="$(motion_now)" || what=$prev
    done
    note "motion: ended"
    rmdir "$lockdir" 2>/dev/null ) &!
  return 0
}
