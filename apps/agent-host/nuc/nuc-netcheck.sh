#!/bin/bash
# The NUC's network check. Run as root by cdwr-nuc-netcheck.timer every minute, from 3 minutes
# after boot. Each tick probes twice: a DNS lookup of github.com that skips resolved's cache, and
# HTTPS to an IP literal (https://1.1.1.1), so the second probe does not need DNS. Any HTTP answer
# counts. The network is down only when both fail.
#
# Down for 10 minutes, once per outage, it starts two transient units and does not wait for them:
# a wedged network card can block whatever touches it, and nothing may hold this tick.
#   - `nuc-netcheck.sh snapshot <file>` writes ip addr and route, resolvectl status, the last
#     kernel lines, then ethtool, into /var/lib/cdwr-nuc/snapshots/<UTC>.txt (the newest 20 kept)
#   - 15 s later, `nuc-netcheck.sh restart` takes enp88s0 down and up through networkd, has it
#     reconfigure the link, then restarts systemd-resolved
# Still down 5 minutes after the restart, it writes /var/lib/cdwr-nuc/last-reboot.json (reason
# network, the snapshot, the boot id) and reboots. It reboots once per outage: not again until the
# network has been seen up, and never within an hour of the last reboot, so an ISP or router outage
# that a reboot did not cure gets a snapshot and a network restart per boot, and no reboot loop. It
# reboots only once the state that holds it back is saved. The clock cannot sync while the network
# is down: a recorded time ahead of now starts the outage afresh and never reboots.
#
# State in /var/lib/cdwr-nuc/netcheck.json: {downSince, snapshot, restartAt, lastRebootAt,
# rebootedUnseen, rebootSkipped}; a file that does not parse counts as empty.
# Needs bash, jq, curl, resolvectl, networkctl, systemctl, systemd-run, ip, ethtool, journalctl.
# When not run as root, NUC_NETCHECK_* replace paths and times, and NUC_NETCHECK_TOOLS names the
# folder every tool that acts on the host is taken from, with no fallback, for specs.

set -u -o pipefail
umask 022

IFACE=enp88s0
DNS_NAME=github.com
HTTPS_URL=https://1.1.1.1
if (( EUID == 0 )); then
  DIR=/var/lib/cdwr-nuc
  TOOLS=""
  SELF=/usr/local/sbin/nuc-netcheck.sh
  BOOT_ID_FILE=/proc/sys/kernel/random/boot_id
  DOWN_SECONDS=600
  AFTER_RESTART_SECONDS=300
  REBOOT_GAP_SECONDS=3600
else
  DIR="${NUC_NETCHECK_DIR:?NUC_NETCHECK_DIR is required when not run as root}"
  TOOLS="${NUC_NETCHECK_TOOLS:?NUC_NETCHECK_TOOLS is required when not run as root}"
  SELF="${NUC_NETCHECK_SELF:-$0}"
  BOOT_ID_FILE="${NUC_NETCHECK_BOOT_ID_FILE:-$DIR/boot_id}"
  IFACE="${NUC_NETCHECK_IFACE:-$IFACE}"
  DOWN_SECONDS="${NUC_NETCHECK_DOWN_SECONDS:-600}"
  AFTER_RESTART_SECONDS="${NUC_NETCHECK_AFTER_RESTART_SECONDS:-300}"
  REBOOT_GAP_SECONDS="${NUC_NETCHECK_REBOOT_GAP_SECONDS:-3600}"
fi
STATE="$DIR/netcheck.json"
SNAPSHOTS="$DIR/snapshots"
LAST_REBOOT="$DIR/last-reboot.json"
KEEP_SNAPSHOTS=20

log() { printf 'nuc-netcheck: %s\n' "$*"; }
now() { if [[ -n "$TOOLS" && -n "${NUC_NETCHECK_NOW:-}" ]]; then printf '%s' "$NUC_NETCHECK_NOW"; else date +%s; fi; }
iso() { date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -r "$1" +%Y-%m-%dT%H:%M:%SZ; }

# tool <name> <args>: the system's tool as root, else only the stand-in in NUC_NETCHECK_TOOLS
tool() {
  local name=$1
  shift
  if [[ -z "$TOOLS" ]]; then "$name" "$@"; else "$TOOLS/$name" "$@"; fi
}

# state <jq filter>: a field of the state file, empty when unset
state() { jq -r "$1 // empty" "$STATE" 2>/dev/null; }

# save <jq filter> [jq args]: rewrites the state file through the filter
save() {
  local filter=$1
  shift
  mkdir -p "$DIR" || { log "could not make $DIR"; return 1; }
  local current
  # A state file that does not parse (a full disk once) must not stop the check for good. The output
  # decides, not the status: jq 1.6 exits 0 on an empty file
  current="$(jq -c 'select(type == "object")' "$STATE" 2>/dev/null)"
  [[ -n "$current" ]] || current='{}'
  jq -c "$@" "$filter" <<<"$current" > "$STATE.tmp" 2>/dev/null &&
    mv -f "$STATE.tmp" "$STATE" || { log "could not write $STATE"; return 1; }
}

dns_up() { tool resolvectl query --cache=no --legend=no "$DNS_NAME" >/dev/null 2>&1; }
# Any HTTP status is an answer; only no connection at all is down
https_up() {
  local code
  code="$(tool curl -sS -o /dev/null --max-time 10 -w '%{http_code}' "$HTTPS_URL" 2>/dev/null)"
  [[ "$code" =~ ^[1-5][0-9][0-9]$ ]]
}

# The snapshot, run in a transient unit; everything that touches the card comes last
snapshot() {
  local file=$1
  {
    printf '# nuc-netcheck snapshot %s, boot %s\n' "$(iso "$(now)")" "$(cat "$BOOT_ID_FILE" 2>/dev/null)"
    printf '\n## ip addr\n'; tool ip addr 2>&1
    printf '\n## ip route\n'; tool ip route 2>&1
    printf '\n## resolvectl status\n'; tool resolvectl status --no-pager 2>&1
    printf '\n## kernel, last 50 lines\n'; tool journalctl -k -n 50 --no-pager 2>&1
    printf '\n## ethtool %s\n' "$IFACE"; tool ethtool "$IFACE" 2>&1
    printf '\n## ethtool -S %s\n' "$IFACE"; tool ethtool -S "$IFACE" 2>&1
  } >> "$file"
}

# The network restart, run in a transient unit
restart() {
  tool networkctl down "$IFACE" || log "networkctl down $IFACE failed"
  tool networkctl up "$IFACE" || log "networkctl up $IFACE failed"
  tool networkctl reconfigure "$IFACE" || log "networkctl reconfigure $IFACE failed"
  tool systemctl restart systemd-resolved || log "could not restart systemd-resolved"
}

# transient <name> <delay seconds> <args>: this script with args in a unit of its own, not waited for
transient() {
  local name=$1 delay=$2
  shift 2
  local -a when=()
  (( delay > 0 )) && when=(--on-active="${delay}s")
  tool systemd-run --no-block --collect --quiet --unit="$name" ${when[@]+"${when[@]}"} \
    --property=RuntimeMaxSec=120 "$SELF" "$@" || log "could not start $name"
}

# Makes room for one more snapshot, so the newest KEEP_SNAPSHOTS stay
prune() {
  local -a all
  local extra
  mapfile -t all < <(ls -1 "$SNAPSHOTS"/*.txt 2>/dev/null | sort)
  extra=$(( ${#all[@]} - KEEP_SNAPSHOTS + 1 ))
  (( extra > 0 )) && rm -f "${all[@]:0:extra}"
  return 0
}

tick() {
  local at down_since restart_at last_reboot snapshot file stamp t
  at="$(now)"
  down_since="$(state .downSince)"
  restart_at="$(state .restartAt)"
  last_reboot="$(state .lastRebootAt)"

  # A clock that went back cannot time an outage: start it afresh, and the reboot gap holds
  for t in "$down_since" "$restart_at"; do
    if [[ -n "$t" ]] && (( t > at )); then
      log "the clock reads $(iso "$at"), before $(iso "$t") in $STATE: starting the outage afresh"
      save 'del(.downSince, .snapshot, .restartAt, .rebootSkipped)'
      down_since=""
      restart_at=""
      break
    fi
  done

  if dns_up || https_up; then
    if [[ -n "$down_since" ]]; then
      log "the network is back after $(( at - down_since )) s${restart_at:+, after the restart}"
    fi
    # Up again, so the next outage may reboot once more
    if [[ -n "$down_since" || -n "$(state .rebootedUnseen)" ]]; then
      save 'del(.downSince, .snapshot, .restartAt, .rebootSkipped, .rebootedUnseen)'
    fi
    return 0
  fi

  if [[ -z "$down_since" ]]; then
    log "DNS and HTTPS both fail: the network counts as down from now"
    save '.downSince = ($at | tonumber)' --arg at "$at"
    return 0
  fi
  (( at - down_since < DOWN_SECONDS )) && return 0

  if [[ -z "$restart_at" ]]; then
    stamp="$(date -u -d "@$at" +%Y%m%dT%H%M%SZ 2>/dev/null || date -u -r "$at" +%Y%m%dT%H%M%SZ)"
    file="$SNAPSHOTS/$stamp.txt"
    mkdir -p "$SNAPSHOTS" && prune
    log "down for $(( at - down_since )) s: snapshot to $file, then a network restart"
    # Saved first: a restart the state does not record would be started again every tick
    save '.snapshot = $file | .restartAt = ($at | tonumber)' --arg file "$file" --arg at "$at" || {
      log "the state could not be saved: no snapshot or restart"
      return 0
    }
    transient "cdwr-netcheck-snapshot-$at" 0 snapshot "$file"
    transient "cdwr-netcheck-restart-$at" 15 restart
    return 0
  fi
  (( at - restart_at < AFTER_RESTART_SECONDS )) && return 0

  if [[ -n "$(state .rebootedUnseen)" ]] ||
    { [[ -n "$last_reboot" ]] && (( at < last_reboot || at - last_reboot < REBOOT_GAP_SECONDS )); }; then
    # Said once per outage: the reboot it skipped is marked in the state
    if [[ -z "$(state .rebootSkipped)" ]]; then
      if [[ -n "$(state .rebootedUnseen)" ]]; then
        log "still down, but a reboot did not bring the network back: not rebooting until it has been up"
      else
        log "still down, but the last reboot was at $(iso "$last_reboot"): not rebooting within the hour"
      fi
      save '.rebootSkipped = true'
    fi
    return 0
  fi

  snapshot="$(state .snapshot)"
  # Saved first: a reboot whose gap was not recorded could repeat at every boot
  save '{lastRebootAt: ($at | tonumber), rebootedUnseen: true}' --arg at "$at" || {
    log "still down, but the state could not be saved: not rebooting"
    return 0
  }
  log "still down $(( at - restart_at )) s after the restart: rebooting"
  jq -nc --arg at "$(iso "$at")" --arg snapshot "$snapshot" --arg boot "$(cat "$BOOT_ID_FILE" 2>/dev/null)" \
    '{reason: "network", at: $at, snapshot: $snapshot, bootId: $boot}' > "$LAST_REBOOT.tmp" &&
    mv -f "$LAST_REBOOT.tmp" "$LAST_REBOOT" || log "could not write $LAST_REBOOT"
  # A hung disk must not hold the reboot
  if [[ -z "$TOOLS" ]]; then timeout 20 journalctl --sync >/dev/null 2>&1; else tool journalctl --sync >/dev/null 2>&1; fi
  if ! tool systemctl reboot; then
    log "the reboot was refused"
    rm -f "$LAST_REBOOT"
    save 'del(.lastRebootAt, .rebootedUnseen)'
  fi
}

case "${1:-}" in
  "") tick ;;
  snapshot) [[ -n "${2:-}" ]] || { log "usage: nuc-netcheck.sh snapshot <file>"; exit 2; }; snapshot "$2" ;;
  restart) restart ;;
  *) log "usage: nuc-netcheck.sh [snapshot <file> | restart]"; exit 2 ;;
esac
