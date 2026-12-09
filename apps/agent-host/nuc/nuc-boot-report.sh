#!/bin/bash
# What the NUC's last reboot was. Run as root by cdwr-nuc-boot-report.timer, 2 minutes after boot and
# every 5 minutes after that, so a container that was still down is tried again. Root, because the
# cdwr user cannot read the previous boot's system journal.
# A tick that has already recorded this boot (boot-report.json holds {bootId, recorded: true}) does
# nothing. Else it takes the previous boot from `journalctl --list-boots` (none: reason unknown, the
# first boot with a persistent journal) and names the reason, the first that matches:
#   network   last-reboot.json (nuc-netcheck.sh) names the previous boot's id
#   watchdog  /sys/class/watchdog/watchdog0/bootstatus has the card reset bit (0x20) set
#   unclean   the last 300 lines of the previous boot's journal show no shutdown: `Journal stopped`
#             or a reboot, power-off or shutdown target
#   clean     anything else
# It sends {bootId, bootAt, previousBootId, previousEndedAt, reason, snapshot, watchdog} to
# `deploy-gate.sh nuc-boot` in the container, which writes it for the desk and notices a reboot
# that was not clean. The container taking it marks the boot recorded.
# State in /var/lib/cdwr-nuc/boot-report.json: {bootId, recorded}.
# Needs bash, jq, journalctl (systemd 251 for --list-boots -o json), docker. When not run as root,
# NUC_BOOT_* replace paths, and NUC_BOOT_TOOLS names the folder journalctl and docker are taken
# from, with no fallback, for specs.

set -u -o pipefail
umask 022

CONTAINER=cdwr-agent
SECRETS=/opt/agent-host/secrets.sh
GATE=/opt/agent-queue/deploy-gate.sh
if (( EUID == 0 )); then
  DIR=/var/lib/cdwr-nuc
  TOOLS=""
  BOOT_ID_FILE=/proc/sys/kernel/random/boot_id
  WATCHDOG_DIR=/sys/class/watchdog/watchdog0
  WATCHDOG_DEV=/dev/watchdog0
else
  DIR="${NUC_BOOT_DIR:?NUC_BOOT_DIR is required when not run as root}"
  TOOLS="${NUC_BOOT_TOOLS:?NUC_BOOT_TOOLS is required when not run as root}"
  BOOT_ID_FILE="${NUC_BOOT_ID_FILE:-$DIR/boot_id}"
  WATCHDOG_DIR="${NUC_BOOT_WATCHDOG_DIR:-$DIR/watchdog0}"
  WATCHDOG_DEV="${NUC_BOOT_WATCHDOG_DEV:-$DIR/dev-watchdog0}"
fi
STATE="$DIR/boot-report.json"
LAST_REBOOT="$DIR/last-reboot.json"
CARD_RESET=$(( 0x20 ))
# Only systemd's and journald's own lines: an app's "Shutting down" must not hide a hang
SHUTDOWN_LINE='Journal stopped|Reached target .*(Reboot|Power-Off|Power Off|Shutdown)'

log() { printf 'nuc-boot-report: %s\n' "$*"; }

# tool <name> <args>: the system's tool as root, else only the stand-in in NUC_BOOT_TOOLS
tool() {
  local name=$1
  shift
  if [[ -z "$TOOLS" ]]; then "$name" "$@"; else "$TOOLS/$name" "$@"; fi
}

# Boot ids compare without dashes: /proc has them, journalctl does not
plain() { tr -d '-' <<<"$1" | tr 'A-F' 'a-f'; }

current="$(tr -d '[:space:]' < "$BOOT_ID_FILE" 2>/dev/null)"
[[ -n "$current" ]] || { log "no boot id in $BOOT_ID_FILE"; exit 1; }
if [[ "$(jq -r '"\(.bootId)|\(.recorded)"' "$STATE" 2>/dev/null)" == "$current|true" ]]; then
  exit 0
fi

boots="$(tool journalctl --list-boots -o json --no-pager 2>/dev/null)" || boots=""
# The output decides, not the status: jq 1.6 exits 0 on empty input
[[ "$(jq -r 'type' <<<"$boots" 2>/dev/null)" == array ]] || { log "could not list the boots"; exit 1; }
boot_field() { jq -r --argjson i "$1" --arg f "$2" '.[] | select(.index == $i) | .[$f] // empty' <<<"$boots"; }
micros_iso() { [[ "$1" =~ ^[0-9]+$ ]] && jq -nr --argjson us "$1" '$us / 1000000 | floor | todate'; }

boot_at="$(micros_iso "$(boot_field 0 first_entry)")"
previous="$(boot_field -1 boot_id)"
previous_end=""
snapshot=""
reason=unknown

if [[ -n "$previous" ]]; then
  previous_end="$(micros_iso "$(boot_field -1 last_entry)")"
  watchdog_status="$(tr -d '[:space:]' < "$WATCHDOG_DIR/bootstatus" 2>/dev/null)"
  last_boot="$(jq -r '.bootId // empty' "$LAST_REBOOT" 2>/dev/null)"
  if [[ -n "$last_boot" && "$(plain "$last_boot")" == "$(plain "$previous")" ]]; then
    reason=network
    snapshot="$(jq -r '.snapshot // empty' "$LAST_REBOOT" 2>/dev/null)"
  elif [[ "$watchdog_status" =~ ^(0x[0-9a-fA-F]+|[0-9]+)$ ]] && (( watchdog_status & CARD_RESET )); then
    reason=watchdog
  else
    # Into a variable: grep -q ending early would fail the pipe
    tail="$(tool journalctl -b "$previous" -n 300 -o cat --no-pager 2>/dev/null)"
    if grep -Eq "$SHUTDOWN_LINE" <<<"$tail"; then reason=clean; else reason=unclean; fi
  fi
fi

has_watchdog=false
[[ -e "$WATCHDOG_DEV" ]] && has_watchdog=true

body="$(jq -nc --arg bootId "$current" --arg bootAt "$boot_at" --arg previousBootId "$previous" \
  --arg previousEndedAt "$previous_end" --arg reason "$reason" --arg snapshot "$snapshot" \
  --argjson watchdog "$has_watchdog" \
  'def n: if . == "" then null else . end;
   {bootId: $bootId, bootAt: ($bootAt | n), previousBootId: ($previousBootId | n),
    previousEndedAt: ($previousEndedAt | n), reason: $reason, snapshot: ($snapshot | n),
    watchdog: $watchdog}')" || { log "could not build the report"; exit 1; }

if tool docker exec -i "$CONTAINER" "$SECRETS" "$GATE" nuc-boot <<<"$body" >/dev/null 2>&1; then
  mkdir -p "$DIR" &&
    jq -nc --arg bootId "$current" '{bootId: $bootId, recorded: true}' > "$STATE.tmp" &&
    mv -f "$STATE.tmp" "$STATE" || { log "could not write $STATE"; exit 1; }
  log "boot $current recorded: previous boot $reason"
else
  log "could not record the boot in the container: trying on the next tick"
fi
exit 0
