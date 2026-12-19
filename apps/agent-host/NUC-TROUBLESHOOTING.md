# NUC troubleshooting

What brings the NUC back when it hangs or loses its network, and how to read what it left behind.

The machine is set up in [Set up the NUC](NUC.md). The scripts named here live in `apps/agent-host/nuc` and are installed by the [root installer](README.md#the-root-installer).

## How it recovers

Two layers bring it back without a hand on the plug:

- **A hung host.** systemd feeds the board's watchdog every 2 minutes (`RuntimeWatchdogSec=2min`); a
  hung kernel or systemd stops feeding it and the board resets the NUC. `nuc-host-config.sh` loads
  `iTCO_wdt` and writes the setting only while `/dev/watchdog0` exists, and puts it back hourly.
- **A running host that lost its network.** `nuc-netcheck.sh` probes DNS (`resolvectl query
--cache=no github.com`) and HTTPS to `https://1.1.1.1` each minute. When both have failed for 10
  minutes it writes a snapshot, then restarts the network through networkd (`networkctl down`, `up`,
  `reconfigure enp88s0`, then `systemd-resolved`). Still down 5 minutes later, it reboots, at most
  once an hour; an ISP or router outage writes one snapshot per outage and does not loop.

After the next boot, `nuc-boot-report.sh` names why the boot before ended (`network`, `watchdog`,
`unclean` for a hang or power cut with no watchdog to catch it, `clean`, or `unknown`) and hands it
to the container. Anything but `clean` and `unknown` sends one urgent notice, and for a day the desk's NUC tile says so.

## Check that the watchdog is on

On the NUC (`ssh cdwr@agent-host`):

```sh
systemctl show -p RuntimeWatchdogUSec
cat /sys/class/watchdog/watchdog0/identity
```

The log is in the system journal, which `cdwr` cannot read. Read it through `ssh -t hakans@cdwr-nuc`:

```sh
sudo journalctl -u cdwr-nuc-config -n 20 --no-pager
```

`RuntimeWatchdogUSec=2min` and a driver name (`iTCO_wdt`) mean it is on.

`RuntimeWatchdogUSec=0` with `no hardware watchdog` in the log means the driver did not bind. In the
BIOS (F2 at boot), turn on the watchdog timer or TCO setting under Power or Advanced, then reboot.

The config timer loads the driver and writes the setting within the hour, or at once with
`sudo systemctl start cdwr-nuc-config.service` (sudo through `ssh -t hakans@cdwr-nuc`).

## Read a snapshot

Snapshots are in `/var/lib/cdwr-nuc/snapshots`, named by UTC time, the newest 20 kept. The newest,
from the Mac:

```sh
ssh cdwr@agent-host 'cat "$(ls -t /var/lib/cdwr-nuc/snapshots/*.txt | head -1)"'
```

Read it top down:

- `## ip addr`: `enp88s0` should be `state UP` with an `inet` address. `NO-CARRIER` or `state DOWN`
  is the link itself; no `inet` line is DHCP.
- `## ip route`: a `default via` line, else nothing leaves the LAN.
- `## resolvectl status`: a `Current DNS Server` on `enp88s0`.
- `## kernel, last 50 lines`: `igc` lines such as `Tx Unit Hang`, `PCIe link lost` or `Reset adapter`
  point at the card or its driver.
- `## ethtool enp88s0`: `Link detected: no` is the cable, switch port or card.
- `## ethtool -S enp88s0`: growing `tx_timeout`, `rx_crc_errors` or `tx_hang` counters.

The section that touches the card comes last, so a snapshot that ends early means `ethtool`
itself hung: the card was wedged.

The state is in `/var/lib/cdwr-nuc/netcheck.json`, the last reboot the check made in
`/var/lib/cdwr-nuc/last-reboot.json`, and the history in
`sudo journalctl -u cdwr-nuc-netcheck --since today --no-pager` (through `ssh -t hakans@cdwr-nuc`).

## See why the last boot ended

```sh
ssh cdwr@agent-host 'docker exec cdwr-agent cat /home/agent/.cdwr/agent-queue/nuc-boot.json'
```

## Test the network check

This cuts the NUC's outbound DNS and HTTPS for 13 minutes, so Tailscale SSH may drop with it. Run it
at the NUC's own keyboard, logged in as `hakans` (or through `ssh -t hakans@cdwr-nuc`, which drops with the network). The rules undo themselves after 13 minutes: after
the restart at about 10–12 minutes, before the reboot at 15.

1. Cut the network, with the undo scheduled first:

   ```sh
   sudo systemd-run --on-active=13min --unit=cdwr-netcheck-test-undo nft delete table inet cdwr_netcheck_test
   sudo nft add table inet cdwr_netcheck_test
   sudo nft add chain inet cdwr_netcheck_test out '{ type filter hook output priority 0; }'
   sudo nft add rule inet cdwr_netcheck_test out udp dport 53 drop
   sudo nft add rule inet cdwr_netcheck_test out tcp dport '{ 53, 443 }' drop
   ```

   The rules live in their own nftables table, so the network restart does not lift them.

2. After 15 minutes, check:

   ```sh
   sudo journalctl -u cdwr-nuc-netcheck --since '20 min ago' --no-pager
   ls -l /var/lib/cdwr-nuc/snapshots
   cat /var/lib/cdwr-nuc/netcheck.json
   uptime
   ```

   The log shows the outage, the snapshot and the restart, then `the network is back`; a new snapshot
   is listed; `netcheck.json` holds no `downSince`; and `uptime` has not reset.

If the undo did not run, `sudo nft delete table inet cdwr_netcheck_test` lifts the block by hand.

## Pause the checks

Sudo is through `ssh -t hakans@cdwr-nuc`. `sudo systemctl stop cdwr-nuc-netcheck.timer` stops the network check and
`sudo systemctl stop cdwr-nuc-config.timer` stops the hourly re-apply, until the next boot or the
next install that changes them. `sudo systemctl start` the same timers resumes them.
