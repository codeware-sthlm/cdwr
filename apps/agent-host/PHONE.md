# The desk on the phone

Run the CDWR Desk, with both views (Agent and Platform), as a web app on your iPhone, served by the NUC to the tailnet only.

You need the NUC from [Set up the NUC](NUC.md), Tailscale on the phone and admin rights on the tailnet. The `sudo tailscale serve` step runs as the `hakans` login on the NUC (`ssh -t hakans@cdwr-nuc`), since the `cdwr` user behind `ssh agent-host` has no sudo but the `nuc-apply` line.

## How it is served

`.github/workflows/desk-image.yml` builds `ghcr.io/codeware-sthlm/cdwr-desk` on main whenever
`apps/desk` changes (`apps/desk/Dockerfile`: the Vite build behind nginx, with the Tauri window's
CSP plus Linear's API as a header). The `desk` service in `apps/agent-host/compose.yaml` runs it on
the host's loopback, `127.0.0.1:8787`, never on a routable address.

The NUC's self-deploy (`apps/agent-host/nuc/self-deploy.sh`) moves it within 5 minutes of a green
build. It pins `DESK_IMAGE_TAG=sha-<7>` in `image.env`, restarts only `desk`, and rolls back to the
previous desk tag when the desk doesn't answer on `127.0.0.1:8787` within a minute. Agent health
shows a desk that rolled back or is stuck. It doesn't wait for a quiet queue. `cdwr agent deploy`
keeps the pinned desk tag and never moves the desk itself.

The keys are entered on the phone and stay there (`localStorage`), as they stay on the Mac. Nothing
in the image holds one. The page is live in the foreground only, as the Mac app is; Slack carries
the notices.

## Publish it to the tailnet

Once, in the tailnet's admin console, enable MagicDNS and HTTPS certificates (DNS → HTTPS
Certificates → Enable). That gives the machine its `cdwr-nuc.<tailnet>.ts.net` name and lets
Tailscale issue the certificate.

Then, on the NUC, publish the port to the tailnet over HTTPS on that name:

```sh
sudo tailscale serve --bg 8787
tailscale serve status     # https://cdwr-nuc.<tailnet>.ts.net/ -> http://127.0.0.1:8787
```

## Add it to the iPhone

1. Install Tailscale from the App Store and sign in to the tailnet (the device needs no tag).
2. Open `https://cdwr-nuc.<tailnet>.ts.net/` in Safari, with Tailscale connected.
3. Share → Add to Home Screen. It opens standalone, full height, with the desk's icon.
4. In its Settings sheet, enter the Supabase url and publishable key and the Linear key, as on the Mac.
5. For the controls, make the phone a token of its own the way the Mac got one (the recipe
   in [Tokens](../../tools/cdwr/agent-queue/DESK.md#tokens)): the secret `DESK_CONTROL_TOKENS` takes the
   token's SHA-256 under a new device name, and the Settings sheet on the phone takes the token
   itself.

> [!NOTE]
> Nothing is cached offline: without Tailscale connected the page does not load, and a reload needs it.
