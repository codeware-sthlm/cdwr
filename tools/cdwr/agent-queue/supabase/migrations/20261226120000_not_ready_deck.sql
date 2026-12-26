-- The phone desk's Not ready deck (COD-1258): `ready`, `later`, `later-clear`, `pile` and
-- `dismiss-batch` desk commands, the tickets set aside for later and the dismiss pile. `ready` and
-- `dismiss-batch` stay pending for the NUC; the rest are applied by the desk-command function.
-- Applied after 20261222090000_refinement_accepts.sql, whose kind list this one extends (the
-- later refinement migrations leave the list alone). Safe to run twice.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback', 'guard-decline',
      'gap-dismiss', 'gap-restore', 'seen', 'triage', 'idea-accept', 'idea-decline', 'chat-file',
      'chat-cap', 'refine-accept', 'ready', 'later', 'later-clear', 'pile', 'dismiss-batch'
    )
  );

-- A Not ready card set aside. It stays hidden until `until`, or, when `until` is null, until the
-- ticket's updatedAt moves past `seen_updated_at`. Nothing cleans the rows up: the desk ignores one
-- that no longer holds.
create table if not exists public.deck_later (
  ticket text primary key check (ticket ~ '^COD-[0-9]+$'),
  "until" date,
  -- the ticket's updatedAt when it was set aside
  seen_updated_at timestamptz not null,
  at timestamptz not null default now(),
  -- the device whose token set it aside
  actor text not null
);

alter table public.deck_later enable row level security;
revoke all on public.deck_later from anon, authenticated;
drop policy if exists deck_later_select_anon on public.deck_later;
create policy deck_later_select_anon on public.deck_later for select to anon using (true);
grant select on public.deck_later to anon;
grant all on public.deck_later to service_role;

-- The tickets waiting to be dismissed in one batch, each with its reason
create table if not exists public.dismiss_pile (
  ticket text primary key check (ticket ~ '^COD-[0-9]+$'),
  reason text not null check (char_length(reason) between 1 and 200),
  at timestamptz not null default now(),
  actor text not null
);

alter table public.dismiss_pile enable row level security;
revoke all on public.dismiss_pile from anon, authenticated;
drop policy if exists dismiss_pile_select_anon on public.dismiss_pile;
create policy dismiss_pile_select_anon on public.dismiss_pile for select to anon using (true);
grant select on public.dismiss_pile to anon;
grant all on public.dismiss_pile to service_role;

-- Sets the ticket aside (a second time replaces the first) and records the command in one
-- transaction. Service role only.
create or replace function public.desk_later(
  p_host text,
  p_actor text,
  p_at timestamptz,
  p_ticket text,
  p_until date,
  p_updated_at timestamptz
)
returns table (id bigint, status text, note text)
language plpgsql
set search_path = ''
as $$
declare
  v_id bigint;
begin
  insert into public.deck_later as d (ticket, "until", seen_updated_at, at, actor)
  values (p_ticket, p_until, p_updated_at, p_at, p_actor)
  on conflict (ticket) do update
  set "until" = excluded."until", seen_updated_at = excluded.seen_updated_at,
      at = excluded.at, actor = excluded.actor;

  insert into public.desk_commands as c (at, host, kind, args, actor, status, applied_at, note)
  values (
    p_at, p_host, 'later',
    jsonb_build_object('ticket', p_ticket, 'until', p_until, 'updatedAt', p_updated_at),
    p_actor, 'applied', p_at, null
  )
  returning c.id into v_id;

  return query select v_id, 'applied'::text, null::text;
end
$$;

revoke all on function public.desk_later(text, text, timestamptz, text, date, timestamptz)
  from public, anon, authenticated;
grant execute on function public.desk_later(text, text, timestamptz, text, date, timestamptz)
  to service_role;

-- Brings the ticket back and records the command in one transaction. A ticket not set aside
-- stores the command refused. Service role only.
create or replace function public.desk_later_clear(
  p_host text,
  p_actor text,
  p_at timestamptz,
  p_ticket text
)
returns table (id bigint, status text, note text)
language plpgsql
set search_path = ''
as $$
declare
  v_id bigint;
  v_status text := 'refused';
  v_note text := 'not set aside';
begin
  delete from public.deck_later d where d.ticket = p_ticket;
  if found then
    v_status := 'applied';
    v_note := null;
  end if;

  insert into public.desk_commands as c (at, host, kind, args, actor, status, applied_at, note)
  values (
    p_at, p_host, 'later-clear', jsonb_build_object('ticket', p_ticket), p_actor, v_status,
    case when v_status = 'applied' then p_at end, v_note
  )
  returning c.id into v_id;

  return query select v_id, v_status, v_note;
end
$$;

revoke all on function public.desk_later_clear(text, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.desk_later_clear(text, text, timestamptz, text)
  to service_role;

-- Puts the ticket on the dismiss pile (a second time replaces its reason) and records the command
-- in one transaction. Service role only.
create or replace function public.desk_pile_add(
  p_host text,
  p_actor text,
  p_at timestamptz,
  p_ticket text,
  p_reason text
)
returns table (id bigint, status text, note text)
language plpgsql
set search_path = ''
as $$
declare
  v_id bigint;
begin
  insert into public.dismiss_pile as d (ticket, reason, at, actor)
  values (p_ticket, p_reason, p_at, p_actor)
  on conflict (ticket) do update
  set reason = excluded.reason, at = excluded.at, actor = excluded.actor;

  insert into public.desk_commands as c (at, host, kind, args, actor, status, applied_at, note)
  values (
    p_at, p_host, 'pile',
    jsonb_build_object('op', 'add', 'ticket', p_ticket, 'reason', p_reason),
    p_actor, 'applied', p_at, null
  )
  returning c.id into v_id;

  return query select v_id, 'applied'::text, null::text;
end
$$;

revoke all on function public.desk_pile_add(text, text, timestamptz, text, text)
  from public, anon, authenticated;
grant execute on function public.desk_pile_add(text, text, timestamptz, text, text)
  to service_role;

-- Takes the ticket off the dismiss pile and records the command in one transaction. A ticket not
-- on the pile stores the command refused. Service role only.
create or replace function public.desk_pile_remove(
  p_host text,
  p_actor text,
  p_at timestamptz,
  p_ticket text
)
returns table (id bigint, status text, note text)
language plpgsql
set search_path = ''
as $$
declare
  v_id bigint;
  v_status text := 'refused';
  v_note text := 'not on the pile';
begin
  delete from public.dismiss_pile d where d.ticket = p_ticket;
  if found then
    v_status := 'applied';
    v_note := null;
  end if;

  insert into public.desk_commands as c (at, host, kind, args, actor, status, applied_at, note)
  values (
    p_at, p_host, 'pile', jsonb_build_object('op', 'remove', 'ticket', p_ticket), p_actor,
    v_status, case when v_status = 'applied' then p_at end, v_note
  )
  returning c.id into v_id;

  return query select v_id, v_status, v_note;
end
$$;

revoke all on function public.desk_pile_remove(text, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.desk_pile_remove(text, text, timestamptz, text)
  to service_role;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'deck_later'
  ) then
    alter publication supabase_realtime add table public.deck_later;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'dismiss_pile'
  ) then
    alter publication supabase_realtime add table public.dismiss_pile;
  end if;
end
$$;
