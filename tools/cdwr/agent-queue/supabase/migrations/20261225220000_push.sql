-- Web Push to the desk PWA: `push` and `pushed_at` on `notices`, and the `push_subscriptions` the
-- desk-push function sends to. Applied by the NUC's apply list, after
-- 20261222210000_refinement_drafts.sql. Safe to run twice.
-- Only rows with a push kind ever push; the Slack state (`state`, `forwarded_at`) is separate, so a
-- notice can reach Slack, the phone, both or neither. `pushed_at` is set on every row the function
-- attempted, so nothing replays.
-- Notices are anon-readable and a push endpoint is a capability URL, so the subscriptions get no
-- anon policy and no anon grant: the service role only, the desk through the desk-push function.

alter table public.notices
  add column if not exists push text,
  add column if not exists pushed_at timestamptz;

alter table public.notices drop constraint if exists notices_push_check;
alter table public.notices add constraint notices_push_check
  check (push in ('deploy', 'sentry', 'approval', 'parked'));

create index if not exists notices_push_due_idx
  on public.notices (pushed_at, at) where push is not null;

create table if not exists public.push_subscriptions (
  -- the push service's URL for this browser; whoever holds it can push to it
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  -- the desk device whose token subscribed
  device text not null,
  created_at timestamptz not null default now(),
  -- the last delivery the push service accepted
  last_ok_at timestamptz
);

-- Not published to Realtime: the desk never hears it
alter table public.push_subscriptions enable row level security;

revoke all on public.push_subscriptions from anon, authenticated;
grant all on public.push_subscriptions to service_role;
