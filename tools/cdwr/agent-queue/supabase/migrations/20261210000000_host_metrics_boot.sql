-- When the NUC last booted and why the boot before it ended, from the host's boot report (nuc-boot.json):
-- `network` (the network check rebooted it), `watchdog` (the hardware watchdog reset it), `unclean` (a hang
-- or power cut), `clean`, or `unknown`. Null on a row from before the report, and on a host that has none.
-- Applied by hand to the Supabase project `agent-queue`, before the NUC's host install that writes the report.
-- It can run again.

alter table public.host_metrics add column if not exists boot_at timestamptz;
alter table public.host_metrics add column if not exists boot_reason text;
