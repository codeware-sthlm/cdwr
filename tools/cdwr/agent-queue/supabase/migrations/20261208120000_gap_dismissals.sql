-- One row per audit gap dismissed from the desk, written by the desk-command function.
-- Applied by the NUC's apply list, after 20261207220000_sessions_ticket.sql. Safe to run twice.
-- A dismissal names a gap by its id, `COD-<n>:<kind>` (`gap` in watch.jq), and holds while the gap
-- stands: the scheduler deletes the rows whose gap is no longer in a fresh audit, so a gap that
-- returns later starts over. Anon may read; the service role writes, the desk through the two RPCs.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback', 'guard-decline',
      'gap-dismiss', 'gap-restore'
    )
  );

create table if not exists public.gap_dismissals (
  -- the gap's id, as `COD-<n>:<kind>`
  gap_id text primary key,
  at timestamptz not null default now(),
  -- the device whose token dismissed it
  actor text,
  note text check (char_length(note) <= 200)
);

alter table public.gap_dismissals enable row level security;

drop policy if exists gap_dismissals_select_anon on public.gap_dismissals;
create policy gap_dismissals_select_anon on public.gap_dismissals for select to anon using (true);

revoke all on public.gap_dismissals from anon, authenticated;
grant select on public.gap_dismissals to anon;
grant all on public.gap_dismissals to service_role;

-- Dismisses the gap (replacing an older dismissal) and records the command in one transaction.
-- Service role only.
create or replace function public.desk_gap_dismiss(
  p_host text,
  p_actor text,
  p_at timestamptz,
  p_gap text,
  p_note text
)
returns table (id bigint, status text, note text)
language plpgsql
set search_path = ''
as $$
declare
  v_id bigint;
begin
  insert into public.gap_dismissals as d (gap_id, at, actor, note)
  values (p_gap, p_at, p_actor, p_note)
  on conflict (gap_id) do update
  set at = excluded.at, actor = excluded.actor, note = excluded.note;

  insert into public.desk_commands as c (at, host, kind, args, actor, status, applied_at, note)
  values (
    p_at, p_host, 'gap-dismiss',
    jsonb_build_object('gap', p_gap, 'note', p_note),
    p_actor, 'applied', p_at, null
  )
  returning c.id into v_id;

  return query select v_id, 'applied'::text, null::text;
end
$$;

revoke all on function public.desk_gap_dismiss(text, text, timestamptz, text, text)
  from public, anon, authenticated;
grant execute on function public.desk_gap_dismiss(text, text, timestamptz, text, text)
  to service_role;

-- Restores a dismissed gap and records the command in one transaction. A gap with no dismissal
-- stores the command refused. Service role only.
create or replace function public.desk_gap_restore(
  p_host text,
  p_actor text,
  p_at timestamptz,
  p_gap text
)
returns table (id bigint, status text, note text)
language plpgsql
set search_path = ''
as $$
declare
  v_id bigint;
  v_status text := 'refused';
  v_note text := 'no dismissal to restore';
begin
  delete from public.gap_dismissals d where d.gap_id = p_gap;
  if found then
    v_status := 'applied';
    v_note := null;
  end if;

  insert into public.desk_commands as c (at, host, kind, args, actor, status, applied_at, note)
  values (
    p_at, p_host, 'gap-restore', jsonb_build_object('gap', p_gap), p_actor, v_status,
    case when v_status = 'applied' then p_at end, v_note
  )
  returning c.id into v_id;

  return query select v_id, v_status, v_note;
end
$$;

revoke all on function public.desk_gap_restore(text, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.desk_gap_restore(text, text, timestamptz, text)
  to service_role;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'gap_dismissals'
  ) then
    alter publication supabase_realtime add table public.gap_dismissals;
  end if;
end
$$;
