# Set up the NUC

Install the machine the agent container runs on, once. After that the self-deploy timer keeps it up to date, and `cdwr agent deploy` does it by hand.

The machine is named after its hardware (`cdwr-nuc`). Everything the queue reaches it by is named after its role, `agent-host`, so moving to another box changes only the machine.

What the container holds is in the [agent host](README.md). When the NUC stops answering, see [NUC troubleshooting](NUC-TROUBLESHOOTING.md).

## Install the host

1. Install Ubuntu Server 24.04 LTS.
2. Install Docker Engine from Docker's apt repository, following
   [the official guide](https://docs.docker.com/engine/install/ubuntu/#install-using-the-repository).
3. Keep the host patched: `apt install unattended-upgrades`, then in
   `/etc/apt/apt.conf.d/50unattended-upgrades`:

   ```txt
   Unattended-Upgrade::Automatic-Reboot "true";
   Unattended-Upgrade::Automatic-Reboot-Time "04:00";
   ```

4. In the BIOS, set power on after AC loss.
5. Join the tailnet with Tailscale SSH and the role's tag, and forward no router ports:

   ```sh
   sudo tailscale up --ssh --advertise-tags=tag:agent-host
   ```

   The tailnet policy needs `"tagOwners": {"tag:agent-host": ["autogroup:admin"]}` first. A tagged
   device has key expiry off.

6. Create the deploy user `cdwr`, in the `docker` group, and its directory:

   ```sh
   sudo adduser --disabled-password cdwr
   sudo usermod -aG docker cdwr
   sudo install -d -o cdwr -g cdwr /opt/cdwr-agent
   ```

   Tailscale SSH needs a rule letting you in as `cdwr`, aimed at the tag rather than the machine:

   ```json
   { "action": "accept", "src": ["autogroup:admin"], "dst": ["tag:agent-host"], "users": ["cdwr"] }
   ```

   On the Mac, an ssh alias names the role, so `--host agent-host` outlives the hardware:

   ```txt
   Host agent-host
     HostName cdwr-nuc
     User cdwr
   ```

7. Write `/opt/cdwr-agent/.env` from `apps/agent-host/.env.example`, with the Infisical identity
   (`INFISICAL_CLIENT_ID`, `INFISICAL_CLIENT_SECRET`, `INFISICAL_PROJECT_ID`, `INFISICAL_SITE=eu`).
   It is owned by `cdwr`, not root, with mode 600, since `docker compose` reads `env_file` as
   the user who runs it:

   ```sh
   sudo install -m 600 -o cdwr -g cdwr /dev/null /opt/cdwr-agent/.env
   ```

8. Install the root installer and its sudoers line, once, as in [Installing it once](README.md#installing-it-once).
   Read its warning first: it waits until the host's GitHub reads no longer share the anonymous
   rate limit. The host needs `curl`, `jq` and `flock` (util-linux), and `cdwr agent deploy` needs
   `flock` there too.

   Its first run installs and enables everything in `apps/agent-host/nuc`, and every later merge
   that changes that folder reaches the host on its own:

   - the nightly backup of the `agent-home` volume (`cdwr-agent-backup.timer`, 03:30, the newest
     14 tarballs kept in `/var/backups/cdwr-agent`)
   - the self-deploy (`cdwr-agent-deploy.timer`, every 5 minutes; the newest green image build on
     main is deployed once the queue is quiet, and rolled back if its first run is not healthy).
     How it decides and rolls back is in [Self-deploy](../../tools/cdwr/agent-queue/SELF-DEPLOY.md)
   - the installer's own trigger (`cdwr-agent-nuc.timer`, every 5 minutes)
   - the host settings (`cdwr-nuc-config.timer`, a minute after boot, then hourly): the hardware
     watchdog, the journal synced every 30 s, `/var/lib/cdwr-nuc`
   - the network check (`cdwr-nuc-netcheck.timer`, every minute from 3 minutes after boot)
   - the boot report (`cdwr-nuc-boot-report.timer`, 2 minutes after boot, then every 5 until the
     container has it)

9. Check the timers: `systemctl list-timers 'cdwr-*'`. The logs are in the system journal, read
   with `sudo` as `hakans`: `journalctl -u cdwr-agent-deploy`, `journalctl -u cdwr-agent-nuc`, `journalctl -u cdwr-nuc-config`,
   `journalctl -u cdwr-nuc-netcheck` and `journalctl -u cdwr-nuc-boot-report`.

10. From the Mac, the first deploy. The image is public, so the NUC pulls without a login. The
    timer does nothing until this has run once:

    ```sh
    cdwr agent deploy --host agent-host
    ```

11. Check it. `cdwr agent logs --host agent-host` lands with COD-592; until then, on the NUC:

    ```sh
    docker logs cdwr-agent
    cd /opt/cdwr-agent && docker compose --env-file image.env run --rm agent claude -p 'say ok'
    ```

    The second answers without a login prompt.

## Deploy by hand

To deploy a new image by hand, see [agent deploy](../../tools/cdwr/README.md#agent-deploy).
