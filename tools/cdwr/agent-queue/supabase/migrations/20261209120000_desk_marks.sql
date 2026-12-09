-- One row per desk mark, written by the desk-command function's `seen` command. Applied by the
-- NUC's apply list, after 20261208120000_gap_dismissals.sql. Safe to run twice.
-- A mark names what the desk has seen up to when: `activity` holds the newest agent row's time
-- the Activity page has shown, on any device, so the unseen badge follows Håkan across them.
-- Anon may read; the service role writes, the desk through the RPC.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback', 'guard-decline',
      'gap-dismiss', 'gap-restore', 'seen'
    )
  );

create table if not exists public.desk_marks (
  -- what was seen, e.g. `activity`
  key text primary key,
  -- seen up to this time
  at timestamptz not null
);

alter table public.desk_marks enable row level security;

drop policy if exists desk_marks_select_anon on public.desk_marks;
create policy desk_marks_select_anon on public.desk_marks for select to anon using (true);

revoke all on public.desk_marks from anon, authenticated;
grant select on public.desk_marks to anon;
grant all on public.desk_marks to service_role;

-- Moves the mark forward (never back, so a slow device can't undo a newer mark) and records the
-- command in one transaction. Service role only.
create or replace function public.desk_seen(
  p_host text,
  p_actor text,
  p_at timestamptz,
  p_key text,
  p_mark timestamptz
)
returns table (id bigint, status text, note text)
language plpgsql
set search_path = ''
as $$
declare
  v_id bigint;
begin
  insert into public.desk_marks as m (key, at)
  values (p_key, p_mark)
  on conflict (key) do update
  set at = excluded.at
  where m.at < excluded.at;

  insert into public.desk_commands as c (at, host, kind, args, actor, status, applied_at, note)
  values (
    p_at, p_host, 'seen',
    jsonb_build_object('key', p_key, 'at', p_mark),
    p_actor, 'applied', p_at, null
  )
  returning c.id into v_id;

  return query select v_id, 'applied'::text, null::text;
end
$$;

revoke all on function public.desk_seen(text, text, timestamptz, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.desk_seen(text, text, timestamptz, text, timestamptz)
  to service_role;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'desk_marks'
  ) then
    alter publication supabase_realtime add table public.desk_marks;
  end if;
end
$$;
