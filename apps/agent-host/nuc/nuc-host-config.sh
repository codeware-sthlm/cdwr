#!/bin/bash
# Keeps the NUC's host settings as main ships them. Run as root by cdwr-nuc-config.timer, a minute
# after boot and then hourly, so a reinstall or a hand edit is put back. nuc-apply installs only
# scripts and units, so this script writes the drop-ins itself:
#   - /etc/modules-load.d/cdwr-watchdog.conf loads iTCO_wdt at boot (Ubuntu blacklists watchdog
#     drivers by alias; a load by name still works). Without /dev/watchdog0 it also loads it now.
#   - /etc/systemd/system.conf.d/cdwr-watchdog.conf has systemd feed the board's watchdog
#     (RuntimeWatchdogSec=2min), so a hung kernel or systemd resets the NUC. Written only while
#     /dev/watchdog0 exists, and removed when it is gone; systemd takes it by daemon-reexec.
#   - /etc/systemd/journald.conf.d/cdwr-persistent.conf keeps the journal on disk and syncs it
#     every 30 s, so the minutes before a hang are kept.
#   - /var/lib/cdwr-nuc, where nuc-netcheck.sh keeps its state and snapshots.
# A run where nothing differs changes nothing and calls no systemctl. It first waits for a running
# nuc-apply (its lock), so the daemon-reexec never cuts into the installer's own systemctl calls.
# Needs bash, flock, modprobe and systemctl. When not run as root, NUC_CONFIG_ROOT prefixes every path and
# NUC_CONFIG_TOOLS names the folder the tools are taken from, with no fallback, for specs.

set -u -o pipefail
umask 022

if (( EUID == 0 )); then
  ROOT=""
  TOOLS=""
else
  ROOT="${NUC_CONFIG_ROOT:?NUC_CONFIG_ROOT is required when not run as root}"
  TOOLS="${NUC_CONFIG_TOOLS:?NUC_CONFIG_TOOLS is required when not run as root}"
fi

MODULES_CONF="$ROOT/etc/modules-load.d/cdwr-watchdog.conf"
WATCHDOG_CONF="$ROOT/etc/systemd/system.conf.d/cdwr-watchdog.conf"
JOURNAL_CONF="$ROOT/etc/systemd/journald.conf.d/cdwr-persistent.conf"
JOURNAL_DIR="$ROOT/var/log/journal"
WATCHDOG_DEV="$ROOT/dev/watchdog0"
STATE_DIR="$ROOT/var/lib/cdwr-nuc"
APPLY_LOCK="$ROOT/run/nuc-apply.lock"

log() { printf 'nuc-host-config: %s\n' "$*"; }

# tool <name> <args>: the system's tool as root, else only the stand-in in NUC_CONFIG_TOOLS
tool() {
  local name=$1
  shift
  if [[ -z "$TOOLS" ]]; then "$name" "$@"; else "$TOOLS/$name" "$@"; fi
}

# ensure <file> <content>: writes the file when it differs; true when it changed
ensure() {
  local file=$1 content=$2
  [[ -f "$file" && "$(cat "$file")" == "$content" ]] && return 1
  mkdir -p "$(dirname "$file")" || { log "could not make $(dirname "$file")"; return 1; }
  printf '%s\n' "$content" > "$file.tmp" && mv -f "$file.tmp" "$file" || {
    log "could not write $file"
    return 1
  }
  log "wrote $file"
  return 0
}

MODULES='# Written by nuc-host-config.sh from apps/agent-host/nuc
iTCO_wdt'

WATCHDOG='# Written by nuc-host-config.sh from apps/agent-host/nuc
[Manager]
RuntimeWatchdogSec=2min
RebootWatchdogSec=10min'

JOURNAL='# Written by nuc-host-config.sh from apps/agent-host/nuc
[Journal]
Storage=persistent
SyncIntervalSec=30s'

main() {
  local reexec=false

  # nuc-apply enables the timer that runs this, and goes on to the next unit meanwhile. Waited for,
  # never held: nuc-apply takes the lock without waiting and fails on a held one
  if exec 9>>"$APPLY_LOCK" 2>/dev/null; then
    flock -w 240 9 || log "nuc-apply still holds $APPLY_LOCK after 4 minutes: going on"
    exec 9>&-
  fi

  ensure "$MODULES_CONF" "$MODULES"
  if [[ ! -e "$WATCHDOG_DEV" ]]; then
    tool modprobe iTCO_wdt 2>/dev/null || log "could not load iTCO_wdt"
  fi

  if [[ -e "$WATCHDOG_DEV" ]]; then
    ensure "$WATCHDOG_CONF" "$WATCHDOG" && reexec=true
  else
    log "no hardware watchdog: $WATCHDOG_DEV is missing, so systemd feeds none"
    if [[ -f "$WATCHDOG_CONF" ]]; then
      rm -f "$WATCHDOG_CONF" && log "removed $WATCHDOG_CONF" && reexec=true
    fi
  fi
  if $reexec; then
    tool systemctl daemon-reexec || log "daemon-reexec failed"
  fi

  mkdir -p "$JOURNAL_DIR" || log "could not make $JOURNAL_DIR"
  if ensure "$JOURNAL_CONF" "$JOURNAL"; then
    tool systemctl restart systemd-journald || log "could not restart systemd-journald"
  fi

  mkdir -p "$STATE_DIR/snapshots" && chmod 755 "$STATE_DIR" "$STATE_DIR/snapshots" ||
    log "could not make $STATE_DIR"
}

main "$@"
