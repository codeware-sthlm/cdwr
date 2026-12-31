#!/bin/zsh
# Starts the agent queue in a container: App identity, first-time checkout, then the run loop.
setopt err_exit pipe_fail no_unset

RUN_DIR="${AGENT_HOST_RUN_DIR:-/run/agent}"
KEY_PATH="$RUN_DIR/app.pem"
ENV_FILE="$AGENT_QUEUE_REPO/tools/cdwr/.env"
# secrets.sh wrote the key secrets here (mode 600, the App key as github-app.sh requires) and kept
# them out of this script's environment, so no process inherits them. lib.sh reads the Linear
# files where these point, buys its token from the app file and keeps it on the same tmpfs
: "${AGENT_QUEUE_LINEAR_KEY_FILE:=$RUN_DIR/linear.key}"
: "${AGENT_QUEUE_LINEAR_APP_FILE:=$RUN_DIR/linear-app.env}"
export AGENT_QUEUE_LINEAR_KEY_FILE AGENT_QUEUE_LINEAR_APP_FILE

typeset -a missing
for v in AGENT_GITHUB_APP_ID AGENT_GITHUB_APP_INSTALLATION_ID CLAUDE_CODE_OAUTH_TOKEN; do
  [[ -n "${(P)v:-}" ]] || missing+=("$v")
done
[[ -s "$KEY_PATH" ]] || missing+=("AGENT_GITHUB_APP_KEY (no $KEY_PATH)")
# Linear: the app's client id and secret, or the key they replace until it is revoked
if [[ ! -s "$AGENT_QUEUE_LINEAR_APP_FILE" && ! -s "$AGENT_QUEUE_LINEAR_KEY_FILE" ]]; then
  missing+=("AGENT_QUEUE_LINEAR_CLIENT_ID and AGENT_QUEUE_LINEAR_CLIENT_SECRET (or AGENT_QUEUE_LINEAR_KEY)")
fi
if (( ${#missing} )); then
  print -ru2 -- "agent-host: missing ${(j:, :)missing}"
  exit 1
fi

# The queue files the image carries, where run.sh compares them with origin/main
cp /opt/agent-queue/* "$AGENT_QUEUE_HOME/"

# Every claude run is another user's, and the queue group is what the two share: /work takes the
# session's clone and ticket worktrees beside this checkout, the queue home is theirs to read, the
# sessions dir, the notice spool and the devlog, review, refine, suggest and draft runs' output dirs
# theirs to write.
# Docker applies the image's modes to a new, empty volume only, so this runs at every start.
chgrp queue /work && chmod 1775 /work
# Node looks for a module in /work/node_modules when a checkout lacks it: this user's, empty and
# read-only to the session, so no session can plant one there. The sticky /work keeps it in place.
install -d -m 755 /work/node_modules
# Only what this user owns: a file a session wrote is the session's, already in the queue group
# through the setgid dir, and a chgrp or chmod on it fails and ends the start
own=("$AGENT_QUEUE_HOME" "$AGENT_QUEUE_HOME"/**/*(DNU))
chgrp queue "${own[@]}" && chmod g+rX "${own[@]}" && chmod 750 "$AGENT_QUEUE_HOME"
install -d -m 2770 -g queue "$AGENT_QUEUE_HOME/sessions" "$AGENT_QUEUE_HOME/notify-spool" \
  "$AGENT_QUEUE_HOME/devlog-drafts" "$AGENT_QUEUE_HOME/review-out" \
  "$AGENT_QUEUE_HOME/refine-out" "$AGENT_QUEUE_HOME/draft-out"
# Sticky too: the queue's user makes each reel in it, and no session may rename or replace one
install -d -m 3770 -g queue "$AGENT_QUEUE_HOME/reels"
own=("$AGENT_QUEUE_HOME"/{sessions,notify-spool}/**/*(DNU))
(( ! ${#own} )) || chmod g+rwX "${own[@]}"
# Ticket worktrees from before the session user are linked to this checkout and are this user's:
# a session can neither use nor remove them, so they go, once. A deploy waits for an idle queue,
# so none holds work in flight, and every branch is on origin.
if [[ -d "$AGENT_QUEUE_REPO/.git" ]]; then
  for wt in /work/codeware-cod-*(N/); do
    if [[ "$(git -C "$wt" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" == "$AGENT_QUEUE_REPO/.git" ]]; then
      print -r -- "agent-host: removing the ticket worktree $wt, which belongs to the queue's user"
      git -C "$AGENT_QUEUE_REPO" worktree remove --force "$wt" || rm -rf "$wt"
    fi
  done
  git -C "$AGENT_QUEUE_REPO" worktree prune || true
fi

# The identity on the tmpfs too: the credential helper reads it, and it exists before the first clone
(umask 077; print -rl -- "AGENT_GITHUB_APP_ID=$AGENT_GITHUB_APP_ID" \
  "AGENT_GITHUB_APP_INSTALLATION_ID=$AGENT_GITHUB_APP_INSTALLATION_ID" \
  "AGENT_GITHUB_APP_KEY_PATH=$KEY_PATH" > "$RUN_DIR/app.env")

git config --global --unset-all credential.https://github.com.helper 2>/dev/null || true
git config --global credential.https://github.com.helper ''
git config --global --add credential.https://github.com.helper /opt/agent-host/git-credential-app.sh
export GIT_TERMINAL_PROMPT=0

# The scripts' app_env reads the identity from the checkout's .env
write_env() {
  mkdir -p "${ENV_FILE:h}"
  local -a keep
  [[ -f "$ENV_FILE" ]] && keep=("${(@f)$(grep -v '^AGENT_GITHUB_APP_' "$ENV_FILE" || true)}")
  # Mode 600: the file holds the Supabase service key, which a session must not read
  (
    umask 077
    {
      (( ${#keep} )) && print -rl -- "${keep[@]}"
      print -r -- "AGENT_GITHUB_APP_ID=$AGENT_GITHUB_APP_ID"
      print -r -- "AGENT_GITHUB_APP_INSTALLATION_ID=$AGENT_GITHUB_APP_INSTALLATION_ID"
      print -r -- "AGENT_GITHUB_APP_KEY_PATH=$KEY_PATH"
    } > "$ENV_FILE.tmp"
  )
  chmod 600 "$ENV_FILE.tmp"
  mv "$ENV_FILE.tmp" "$ENV_FILE"
}

if [[ ! -d "$AGENT_QUEUE_REPO/.git" ]]; then
  # git clones into an empty directory only, so .env goes in once the clone is there
  git clone https://github.com/codeware-sthlm/cdwr.git "$AGENT_QUEUE_REPO"
  git -C "$AGENT_QUEUE_REPO" checkout --detach origin/main
fi
# The suggest session renders its reel's mockups from here, so they resolve `@codeware/*`: the
# one folder of this checkout it may write
install -d -m 2770 -g queue "$AGENT_QUEUE_REPO/tools/cdwr/agent-queue/shots/.reel"
# Apart from the clone. The marker comes only after a finished install, so a failed or
# interrupted one is tried again on the next start
INSTALLED="$AGENT_QUEUE_REPO/node_modules/.agent-host-installed"
if [[ ! -f "$INSTALLED" ]]; then
  (cd "$AGENT_QUEUE_REPO" && pnpm install --frozen-lockfile)
  touch "$INSTALLED"
fi
write_env

# Trust the checkout every scheduled claude runs from, so its .claude/settings.json allow rule
# applies (COD-798). ~/.claude.json sits beside the claude-home volume, in the container's own
# layer, so a redeploy starts it empty; the merge keeps every key Claude Code wrote since. A
# broken file leaves the checkout untrusted rather than stopping the start
trust_checkout() {
  local cfg="$HOME/.claude.json"
  { [[ -s "$cfg" ]] && cat "$cfg" || print -r -- '{}' } |
    jq --arg repo "$AGENT_QUEUE_REPO" '.projects[$repo].hasTrustDialogAccepted = true' > "$cfg.tmp" &&
    mv "$cfg.tmp" "$cfg"
}
(umask 077; trust_checkout) || print -r -- "agent-host: could not trust $AGENT_QUEUE_REPO in ~/.claude.json"

# Every claude run is the session user's, so its project memory is the one memory. What the
# planners learned as this user is staged in the queue home, which the session reads and cannot
# write, and the launcher merges it into the session's memory as the session: this user never
# writes where the session can.
stage_memory() {
  local src="$HOME/.claude/projects/${AGENT_QUEUE_REPO//\//-}/memory" stage="$AGENT_QUEUE_HOME/memory-from-agent"
  rm -rf "$stage"
  [[ -d "$src" ]] || return 0
  install -d -m 750 -g queue "$stage"
  cp -p "$src"/*.md(N) "$stage"/
  chgrp queue "$stage"/*(N) && chmod 640 "$stage"/*(N)
}
stage_memory || print -r -- "agent-host: could not stage the memory for the session"

# The listener runs from the checkout, so a start (a deploy) brings it to origin/main first, the way
# run.sh's to_main does before it plans: same lockfile marker, and a dirty checkout stays as it is
(
  cd "$AGENT_QUEUE_REPO"
  if git fetch -q origin && git switch -q --detach origin/main 2>/dev/null; then
    lock="$(git hash-object pnpm-lock.yaml)"
    marker=node_modules/.cdwr-lockfile
    if [[ ! -r "$marker" || "$(<"$marker")" != "$lock" ]]; then
      pnpm install --frozen-lockfile && print -r -- "$lock" > "$marker"
    fi
  else
    print -r -- "agent-host: the checkout stays where it is (not clean, or no fetch)"
  fi
) || print -r -- "agent-host: could not bring the checkout to origin/main"

# One runner per container: a lock left by a killed run is stale
rm -rf "$AGENT_QUEUE_HOME/lock"

stop=0
pending=0
woken=0
runner=
sleeper=
supervisor=
proxy_supervisor=
# Before the listener starts: SIGUSR1's default action would end the loop
trap 'stop=1; [[ -n "$runner" ]] && kill -TERM $runner 2>/dev/null; [[ -n "$sleeper" ]] && kill $sleeper 2>/dev/null; [[ -n "$supervisor" ]] && kill -TERM $supervisor 2>/dev/null; [[ -n "$proxy_supervisor" ]] && kill -TERM $proxy_supervisor 2>/dev/null; true' TERM INT
# A wake only cuts the sleep short; during a run it is kept for right after
trap 'pending=1; [[ -n "$sleeper" ]] && kill $sleeper 2>/dev/null; true' USR1

# The claude runs' Linear MCP (COD-658): the proxy on 127.0.0.1:AGENT_QUEUE_LINEAR_PROXY_PORT signs
# their calls and refuses tools outside linear-tools.txt, which the cp above put in the queue home.
# Restarted with the listener's back-off; it runs before the first run.sh, whose gate asks it.
supervise_proxy() {
  local backoff=5 started proxy=
  trap '[[ -n "$proxy" ]] && kill -TERM $proxy 2>/dev/null; exit 0' TERM
  while true; do
    started=$SECONDS
    node /opt/agent-host/linear-mcp-proxy.mjs &
    proxy=$!
    wait $proxy || true
    proxy=
    if (( SECONDS - started >= 600 )); then backoff=5; fi
    print -r -- "agent-host: the Linear proxy exited, restarting in ${backoff}s"
    sleep $backoff &
    wait $! || true
    (( backoff = backoff * 2 > 300 ? 300 : backoff * 2 ))
  done
}
supervise_proxy &
proxy_supervisor=$!
# The first run's gate asks the proxy, so it gets up to 10 s to listen (any answer will do)
for (( i = 0; i < 20; i++ )); do
  curl -s -m 1 -o /dev/null "http://127.0.0.1:${AGENT_QUEUE_LINEAR_PROXY_PORT:-8790}/" && break
  sleep 0.5
done

# A chat turn's pid file left by a killed container names no turn of this one; its lock went with it
rm -f "$AGENT_QUEUE_HOME"/chat/*.pid(N)

# The listener (`cdwr agent listen`) wakes the loop on Supabase events and keeps listener.json
# beating; without its env the loop polls every RUN_INTERVAL_SECONDS as before
LISTENER_FILE="$AGENT_QUEUE_HOME/listener.json"
loop_pid=$$
# `cdwr agent run` in the container wakes the loop through this file, as the listener does
print -r -- "$loop_pid" > "$AGENT_QUEUE_HOME/loop.pid"
# Restarts the listener with a back-off of 5 s doubling to 5 min, reset after 10 min up
supervise_listener() {
  local backoff=5 started listener=
  trap '[[ -n "$listener" ]] && kill -TERM $listener 2>/dev/null; exit 0' TERM
  while true; do
    started=$SECONDS
    # --chat: this host also starts chat.sh for the desk chat's threads
    (cd "$AGENT_QUEUE_REPO" && exec node tools/cdwr/bin/cdwr.mjs agent listen --notify-pid "$loop_pid" --chat) &
    listener=$!
    wait $listener || true
    listener=
    if (( SECONDS - started >= 600 )); then backoff=5; fi
    print -r -- "agent-host: the listener exited, restarting in ${backoff}s"
    # In the background, so a stop isn't held up by the back-off
    sleep $backoff &
    wait $! || true
    (( backoff = backoff * 2 > 300 ? 300 : backoff * 2 ))
  done
}
if [[ -n "${AGENT_SUPABASE_URL:-}" && -n "${AGENT_SUPABASE_ANON_KEY:-}" ]]; then
  supervise_listener &
  supervisor=$!
else
  print -r -- "agent-host: no AGENT_SUPABASE_URL or AGENT_SUPABASE_ANON_KEY, polling every ${RUN_INTERVAL_SECONDS}s"
fi

# The listener is live: its file says so and it beat under 2 min ago
listener_live() {
  local beat
  beat="$(jq -r 'select(.state == "live") | .lastBeat | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601' "$LISTENER_FILE" 2>/dev/null)" || return 1
  [[ "$beat" == <-> ]] && (( $(date +%s) - beat < 120 ))
}

# The Sentry monitor expects a check-in every RUN_INTERVAL_SECONDS; between runs the loop sends them
source "$AGENT_QUEUE_HOME/checkin.sh"
# The host's load, memory and disk go to Supabase every HOST_METRICS_INTERVAL_SECONDS (else every
# RUN_INTERVAL_SECONDS), the desk's NUC heartbeat, from a sampler of its own: a long run or a
# slow Supabase never holds it, and it never ends the loop. telemetry_env
# runs inside it only, as it un-exports the key every run.sh the loop starts needs.
source "$AGENT_QUEUE_HOME/telemetry.sh"
# What the implement sessions can't send themselves, holding neither the key nor the webhook:
# their session rows, from the files the hook writes, and the notices. The sampler moves the spool
# (the sessions', run.sh's, its own) into `notices`, then forwards the pending rows the Slack
# switches let through and marks each forwarded or held, so switching one on later replays nothing.
relay_sessions() {
  local file stamp id host state detail ticket started
  for file in "$AGENT_QUEUE_HOME"/sessions/*.json(N); do
    stamp="$file.relayed"
    [[ -f "$stamp" && ! "$file" -nt "$stamp" ]] && continue
    # The stamp takes the file's time before the read, so a change during the send is seen next,
    # and replaces the old one only once the row is sent: a failed send is tried again
    touch -r "$file" "$stamp.new"
    IFS=$'\x1f' read -r id host state detail ticket started <<<"$(jq -r '[.id, .host, .state, .detail, .ticket, .startedAt] | map(. // "") | join("\u001f")' "$file" 2>/dev/null)" || { rm -f "$stamp.new"; continue; }
    # A file mirrored from another host is that host's session, which sends its own row
    if [[ -z "$id" ]] || [[ -n "$host" && "$host" != "$(hostname -s)" ]] ||
        telemetry_session "$id" implement "$state" "$detail" strict "$ticket" "$started"; then
      mv -f "$stamp.new" "$stamp"
    else
      rm -f "$stamp.new"
    fi
  done
}
relay_notices() {
  local rows settings muted n i id level text rc pass
  local -a decided
  # A switch with no stored row: the Slack column of NOTIFY_DEFAULTS in _shared/notify.ts, which a spec pins equal
  local defaults='{"deploy":true,"sentry":true,"run_failed":true,"approval":false,"parked":false,"waiting":false}'
  # The kinds a mute does not hold: URGENT_EVENTS in _shared/notify.ts, which a spec pins equal
  local urgent='["deploy","sentry","run_failed"]'
  telemetry_on || return 0
  rows="$(supabase_select_checked notices 'state=eq.pending&order=at.asc&limit=50&select=id,level,text,push')" || return 0
  # Nothing pending: no settings read and no dial
  n="$(jq 'length' <<<"$rows" 2>/dev/null)"
  [[ "$n" == <-> ]] && (( n > 0 )) || return 0
  # Without the switches nothing is decided: the rows stay pending for the next pass
  settings="$(supabase_select_checked notify_settings 'channel=eq.slack&select=event,device,enabled')" || {
    print -r -- "agent-host: could not read the notify settings, notices stay pending"
    return 0
  }
  [[ -n "$settings" ]] || settings='[]'
  muted="$("$AGENT_QUEUE_HOME/notify.sh" --dial </dev/null 2>/dev/null | jq -r '.muteUntil // empty' 2>/dev/null)" || muted=
  # One line per row, in order: forward or hold, the id and the level. A kind goes by its Slack
  # switch, and the mute holds all but the urgent kinds; a row with no kind goes only when urgent
  decided=("${(@f)$(jq -r --argjson settings "$settings" --argjson defaults "$defaults" --argjson urgent "$urgent" --arg muted "$muted" '
    .[] | . as $row | ($row.push // "") as $kind
    | (if $kind == "" then $row.level == "urgent"
       else
         ($settings | map(select(.event == $kind and .device == "")) | .[0]) as $stored
         | (if $stored then $stored.enabled else $defaults[$kind] end) as $on
         | ($on == true) and ($muted == "" or ($urgent | index($kind)) != null)
       end) as $pass
    | [($pass | tostring), ($row.id | @uri), ($row.level | tostring)] | join("\u001f")' <<<"$rows" 2>/dev/null)}")
  # A decision that failed leaves every row pending
  (( ${#decided} == n )) && [[ -n "${decided[n]}" ]] || return 0
  for (( i = 1; i <= n; i++ )); do
    IFS=$'\x1f' read -r pass id level <<<"${decided[i]}"
    if [[ "$pass" == true ]]; then
      text="$(jq -r --argjson i "$(( i - 1 ))" '.[$i].text' <<<"$rows")"
      rc=0
      "$AGENT_QUEUE_HOME/notify.sh" --send "$level" "$text" </dev/null || rc=$?
      # No webhook: nothing can be posted this pass, the rows stay pending
      (( rc == 3 )) && return 0
      (( rc == 0 )) || continue
      # Posted, then marked: a pass cut short in between posts the row again rather than losing it.
      # A mark that fails ends the pass, so only this one row can be posted twice
      supabase_patch notices "id=eq.$id" \
        "$(jq -nc --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '{state: "forwarded", forwarded_at: $at}')" strict >/dev/null || return 0
    else
      supabase_patch notices "id=eq.$id" '{"state":"held"}' >/dev/null || true
    fi
  done
}
# Asks the desk-push function to push the due notices (a `push` kind, not pushed yet) to the phones;
# the phone's own switches decide each kind there, so the call carries no body. One line in the log per
# failed pass; a 503 (no VAPID keys set up) is logged on its first pass only.
push_503=false
push_notices() {
  local code
  telemetry_on || return 0
  code="$({ printf 'header = "apikey: %s"\n' "$AGENT_SUPABASE_SERVICE_KEY"
            printf 'header = "Authorization: Bearer %s"\n' "$AGENT_SUPABASE_SERVICE_KEY"; } |
    curl --max-time 20 -sS -o /dev/null -w '%{http_code}' -K - -X POST -H 'Content-Type: application/json' \
      -d '{}' "${AGENT_SUPABASE_URL%/}/functions/v1/desk-push/send" 2>/dev/null)" || code=000
  case "$code" in
    2??) push_503=false ;;
    503)
      $push_503 || print -r -- "agent-host: desk-push answered 503, phone pushes are off until VAPID is configured"
      push_503=true
      ;;
    *) print -r -- "agent-host: desk-push answered $code" ;;
  esac
  return 0
}
# The desk's credentials check, names only: every credential name this loop's environment holds (as
# it was given, and as exported now), and every claude process of this user. Both stay empty while
# each claude run is the session user's. A credential is a name below, a vault.env key, or any name
# that reads like one, apart from the OAuth token and the publishable key the loop is meant to hold,
# and the variables that name a file.
# PID 1 (tini) is left out: it keeps the Infisical identity from the compose file, which only this
# user can read. Prints a JSON array.
CREDENTIAL_NAMES=(AGENT_SUPABASE_SERVICE_KEY AGENT_GITHUB_APP_KEY AGENT_QUEUE_LINEAR_KEY
  AGENT_QUEUE_LINEAR_CLIENT_SECRET AGENT_COPILOT_TOKEN CMS_AGENT_API_KEY CMS_SIGNATURE_SECRET
  DESK_FLY_TOKEN DESK_INFISICAL_CLIENT_ID DESK_INFISICAL_CLIENT_SECRET DESK_INFISICAL_PROJECT_ID
  DESK_SUPABASE_ACCESS_TOKEN DESK_SUPABASE_DB_URL FLY_API_TOKEN FLY_ACCESS_TOKEN INFISICAL_CLIENT_SECRET INFISICAL_TOKEN
  PLATFORM_BACKUP_DATABASE_URL PLATFORM_DATABASE_URL PLATFORM_INFISICAL_CLIENT_ID
  PLATFORM_INFISICAL_CLIENT_SECRET PLATFORM_INFISICAL_PROJECT_ID PLATFORM_SENTRY_AUTH_TOKEN
  PLATFORM_UMAMI_API_KEY)
exposed_credentials() {
  local name pid
  local -a names held found
  names=($LOOP_EXPORTS)
  [[ -r "/proc/$$/environ" ]] && names+=("${(@f)$(tr '\0' '\n' < "/proc/$$/environ" | cut -d= -f1)}")
  held=($CREDENTIAL_NAMES)
  [[ -r "${AGENT_QUEUE_VAULT_FILE:-}" ]] && held+=("${(@f)$(cut -d= -f1 < "$AGENT_QUEUE_VAULT_FILE")}")
  for name in ${(u)names}; do
    # A path to a key is not the key: the queue's file variables name the tmpfs
    [[ "$name" == (CLAUDE_CODE_OAUTH_TOKEN|AGENT_SUPABASE_ANON_KEY|*_FILE|*_PATH) ]] && continue
    if (( ${held[(Ie)$name]} )) || [[ "$name" == *(TOKEN|SECRET|KEY|PASSWORD|DATABASE_URL|DB_URL)* ]]; then
      found+=("$name")
    fi
  done
  for pid in $(pgrep -u "$(id -u)" -f '(^|/)claude( |$)' 2>/dev/null); do
    found+=("claude as agent (pid $pid)")
  done
  jq -nc '$ARGS.positional' --args "${found[@]}"
}
# One notice each time the set changes to a non-empty one, through the spool the sampler moves into
# `notices`
exposed_notice() {
  local last="$AGENT_QUEUE_HOME/exposed-last"
  [[ "$1" == "$(cat "$last" 2>/dev/null)" ]] && return 0
  print -r -- "$1" > "$last"
  [[ "$1" == '[]' ]] && return 0
  # Written here and renamed into the spool, which the session can write: a rename never follows a
  # link the session left under that name
  jq -nc --arg t "Agent host: a credential is readable where claude runs: $(jq -r 'join(", ")' <<<"$1")" \
    --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '{text: $t, level: "urgent", source: "agent-host", ticket: null, at: $at}' \
    > "$AGENT_QUEUE_HOME/exposed-notice.json" &&
    mv -f "$AGENT_QUEUE_HOME/exposed-notice.json" "$AGENT_QUEUE_HOME/notify-spool/exposed-$(date +%s).json"
}
# The loop's exported names, taken before the sampler's telemetry_env un-exports the service key
LOOP_EXPORTS=(${(k)parameters[(R)*export*]})
(
  telemetry_env "${AGENT_QUEUE_VAULT_FILE:-}"
  telemetry_env "$ENV_FILE"
  while true; do
    exposed="$(exposed_credentials)" || exposed=
    [[ -n "$exposed" ]] && { exposed_notice "$exposed" || true }
    telemetry_host_metrics "$exposed" || true
    relay_sessions || true
    notices_drain "$AGENT_QUEUE_HOME" || true
    relay_notices || true
    push_notices || true
    sleep "${HOST_METRICS_INTERVAL_SECONDS:-$RUN_INTERVAL_SECONDS}"
  done
) &!

while (( ! stop )); do
  pending=0
  # In the background, so a stop reaches run.sh and its exit trap frees the lock
  if (( woken )); then "$AGENT_QUEUE_HOME/run.sh" --wake & else "$AGENT_QUEUE_HOME/run.sh" & fi
  runner=$!
  # wait returns early on every trapped signal, a wake included; only run.sh's exit ends it
  st=0; wait $runner || st=$?
  while kill -0 $runner 2>/dev/null; do st=0; wait $runner || st=$?; done
  runner=
  (( stop )) && break
  # Sleeps in steps of RUN_INTERVAL_SECONDS, up to RUN_FALLBACK_SECONDS while the listener is live
  # and the last run went through. A step that finds the listener down, an activity read a woken
  # run skipped, or a failed run behind it runs at once, so a failure is retried every 10 minutes
  # and never covered by a heartbeat.
  slept=0
  while (( ! stop && ! pending )); do
    sleep "$RUN_INTERVAL_SECONDS" &
    sleeper=$!
    # A wake between the check and the line above found no sleeper to stop
    (( pending )) && kill $sleeper 2>/dev/null
    wait $sleeper || true
    sleeper=
    (( stop || pending )) && break
    (( slept += RUN_INTERVAL_SECONDS ))
    if (( st != 0 || slept >= ${RUN_FALLBACK_SECONDS:-3600} )) || [[ -e "$AGENT_QUEUE_HOME/activity-owed" ]] || ! listener_live; then
      break
    fi
    checkin ok
    # The platform step between runs, so tenant_state stays about 10 minutes fresh in a quiet
    # spell. It detaches the collection and returns in a second; a failure never ends the loop.
    "$AGENT_QUEUE_HOME/run.sh" --platform || true
  done
  woken=$pending
done

# A detached implementing session is not run.sh's child, so the stop above does not reach it.
# It is not a group leader (nohup in a script has no job control), so the pid itself gets TERM
# and its EXIT trap frees implement.lock within the compose stop_grace_period.
impl_pid="$(cat "$AGENT_QUEUE_HOME/implement.lock/pid" 2>/dev/null || true)"
if [[ "$impl_pid" == <-> ]] && kill -0 "$impl_pid" 2>/dev/null; then
  print -r -- "agent-host: stopping the implementing session $impl_pid, waiting up to 100s"
  kill -TERM "$impl_pid" 2>/dev/null || true
  for (( i = 0; i < 100; i++ )); do
    kill -0 "$impl_pid" 2>/dev/null || break
    sleep 1
  done
  if kill -0 "$impl_pid" 2>/dev/null; then
    print -r -- "agent-host: the implementing session $impl_pid did not stop in 100s, giving up"
  fi
fi

# A chat turn is the listener's detached child, not this loop's: each gets TERM, and its trap writes
# the turn's end. A pid file whose process is no chat.sh is a leftover, never signalled
chat_pids=()
for pidfile in "$AGENT_QUEUE_HOME"/chat/*.pid(N); do
  pid="$(cat "$pidfile" 2>/dev/null || true)"
  [[ "$pid" == <-> && "$(ps -o command= -p "$pid" 2>/dev/null)" == *chat.sh* ]] && chat_pids+=("$pid")
done
if (( ${#chat_pids} )); then
  print -r -- "agent-host: stopping ${#chat_pids} chat turn(s), waiting up to 20s"
  kill -TERM "${chat_pids[@]}" 2>/dev/null || true
  for (( i = 0; i < 20; i++ )); do
    live=0
    for pid in "${chat_pids[@]}"; do kill -0 "$pid" 2>/dev/null && live=1; done
    (( live )) || break
    sleep 1
  done
fi
