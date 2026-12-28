-- Notify settings: the six push kinds on `notices`, the per-event, per-channel on/off switches in
-- `notify_settings` and the desk devices in `notify_devices`. Applied by the NUC's apply list, after
-- 20261225220000_push.sql. Safe to run twice.
-- Like push_subscriptions, both tables get no anon policy and no anon grant: the service role only.

alter table public.notices drop constraint if exists notices_push_check;
alter table public.notices add constraint notices_push_check
  check (push in ('deploy', 'sentry', 'run_failed', 'approval', 'parked', 'waiting'));

create table if not exists public.notify_settings (
  event text not null
    check (event in ('deploy', 'sentry', 'run_failed', 'approval', 'parked', 'waiting')),
  channel text not null check (channel in ('mac', 'phone', 'slack')),
  -- the device a mac or phone switch is for; Slack has no device
  device text not null default '',
  enabled boolean not null,
  updated_at timestamptz not null default now(),
  primary key (event, channel, device),
  check ((channel = 'slack') = (device = ''))
);

create table if not exists public.notify_devices (
  device text primary key,
  kind text not null check (kind in ('mac', 'phone')),
  seen_at timestamptz not null default now()
);

alter table public.notify_settings enable row level security;
alter table public.notify_devices enable row level security;

revoke all on public.notify_settings from anon, authenticated;
grant all on public.notify_settings to service_role;
revoke all on public.notify_devices from anon, authenticated;
grant all on public.notify_devices to service_role;
