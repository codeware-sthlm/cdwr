-- Earned autonomy, the record per area: what happened to the agent's work in each area the kernel
-- defines (guard.jq `guard_areas`, plus `other` for a file in none of them), and the level changes the
-- agent suggests from it. The scheduler writes the events and the suggestions with the service key;
-- only desk_guard_decline changes a suggestion, and nothing here changes a level: that stays desk_guard's.
-- Applied by the NUC's apply list, after 20261204200000_desk_commands_rollback.sql.
-- Anon may read every row and the repo is public, so a row holds ids, kinds and areas, never a value.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback', 'guard-decline'
    )
  );

-- Append-only: one row per event that counts toward an area's record
create table if not exists public.area_events (
  -- deterministic per event, e.g. `merge:COD-1:123`, so a resend is ignored
  event_id text primary key,
  at timestamptz not null,
  host text not null,
  -- a `merge` carries `self` true or false in detail: whether the watch merged it on its own
  kind text not null
    check (kind in ('merge', 'revert', 'health-failed', 'sentry', 'drop', 'copilot', 'reopen', 'cancel')),
  areas text[] not null
    check (
      cardinality(areas) > 0
      and areas <@ array['skills', 'agents', 'queue', 'desk', 'cms', 'headless', 'other']::text[]
    ),
  ticket text,
  pr integer,
  detail jsonb not null default '{}',
  -- when the row reached the table, which a resend never changes
  received_at timestamptz not null default clock_timestamp(),
  -- guard_record counts merges by PR
  check (kind <> 'merge' or pr is not null)
);

create index if not exists area_events_at_idx on public.area_events (at);

alter table public.area_events enable row level security;

drop policy if exists area_events_select_anon on public.area_events;
create policy area_events_select_anon on public.area_events for select to anon using (true);

-- No update or delete for anyone: the record only grows. Anon reads the table itself, since
-- guard_record runs with the reader's rights.
revoke all on public.area_events from public, anon, authenticated, service_role;
grant select on public.area_events to anon;
grant select, insert on public.area_events to service_role;

-- Each area's record over the last 30 days, every area listed with zeros included. A merged PR counts
-- once, however many events name it.
create or replace view public.guard_record
with (security_invoker = true) as
select
  a.area,
  count(distinct e.pr) filter (where e.kind = 'merge') as merged,
  count(distinct e.pr) filter (where e.kind = 'merge' and e.detail ->> 'self' = 'true') as self_merged,
  count(*) filter (where e.kind = 'revert') as reverts,
  count(*) filter (where e.kind = 'health-failed') as health_failed,
  count(*) filter (where e.kind = 'sentry') as sentry,
  count(*) filter (where e.kind = 'drop') as drops,
  count(*) filter (where e.kind = 'copilot') as copilot,
  count(*) filter (where e.kind = 'reopen') as reopened,
  count(*) filter (where e.kind = 'cancel') as cancelled
from (values ('skills'), ('agents'), ('queue'), ('desk'), ('cms'), ('headless'), ('other')) as a (area)
left join public.area_events e
  on a.area = any (e.areas) and e.at >= now() - interval '30 days'
group by a.area;

revoke all on public.guard_record from public, anon, authenticated, service_role;
grant select on public.guard_record to anon, service_role;

-- The level changes the agent suggests from the record. `other` has no level, so it gets none.
create table if not exists public.guard_suggestions (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  area text not null check (area in ('skills', 'agents', 'queue', 'desk', 'cms', 'headless')),
  level text not null check (level in ('self-merge', 'hold')),
  evidence jsonb not null,
  -- set together by desk_guard_decline, null while the suggestion is open
  declined_at timestamptz,
  actor text,
  check ((declined_at is null) = (actor is null))
);

-- One open suggestion per area and level, so a scheduler that suggests the same again is refused
-- (409) instead of adding a copy for Håkan to decline twice
create unique index if not exists guard_suggestions_open_idx
  on public.guard_suggestions (area, level) where declined_at is null;

alter table public.guard_suggestions enable row level security;

drop policy if exists guard_suggestions_select_anon on public.guard_suggestions;
create policy guard_suggestions_select_anon on public.guard_suggestions for select to anon using (true);

revoke all on public.guard_suggestions from public, anon, authenticated, service_role;
grant select on public.guard_suggestions to anon;
grant select, insert on public.guard_suggestions to service_role;

-- Declines an open suggestion and records it as a `guard-decline` desk command, `{id}`, in one
-- transaction. An unknown or already declined suggestion stores the command refused. No write token,
-- unlike desk_guard: a decline only stops a proposal and never changes a level. Service role only.
create or replace function public.desk_guard_decline(
  p_host text,
  p_actor text,
  p_at timestamptz,
  p_id bigint
)
returns table (id bigint, status text, note text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_status text := 'refused';
  v_note text := 'no open suggestion to decline';
begin
  update public.guard_suggestions s
  set declined_at = p_at, actor = p_actor
  where s.id = p_id and s.declined_at is null;
  if found then
    v_status := 'applied';
    v_note := null;
  end if;

  insert into public.desk_commands as c (at, host, kind, args, actor, status, applied_at, note)
  values (
    p_at, p_host, 'guard-decline', jsonb_build_object('id', p_id), p_actor, v_status,
    case when v_status = 'applied' then p_at end, v_note
  )
  returning c.id into v_id;

  return query select v_id, v_status, v_note;
end
$$;

revoke all on function public.desk_guard_decline(text, text, timestamptz, bigint) from public, anon, authenticated;
grant execute on function public.desk_guard_decline(text, text, timestamptz, bigint) to service_role;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'area_events'
  ) then
    alter publication supabase_realtime add table public.area_events;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'guard_suggestions'
  ) then
    alter publication supabase_realtime add table public.guard_suggestions;
  end if;
end
$$;
