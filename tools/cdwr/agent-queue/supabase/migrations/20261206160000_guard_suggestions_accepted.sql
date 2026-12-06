-- A suggestion the desk no longer shows closes: the desk's accept writes only guard_areas, so the
-- scheduler's daily pass (run.sh guard_propose) sets accepted_at once the area is at the suggested
-- level, or got a level after the suggestion. The open index leaves accepted rows out, so the same area and level can be proposed
-- again later. accepted_at is no level: only desk_guard writes those.
-- A decline only applies to an open row: desk_guard_decline refuses an accepted one.
-- Applied by the NUC's apply list, after 20261206120000_area_record.sql. Safe to run twice.

alter table public.guard_suggestions add column if not exists accepted_at timestamptz;

drop index if exists public.guard_suggestions_open_idx;
create unique index guard_suggestions_open_idx
  on public.guard_suggestions (area, level) where declined_at is null and accepted_at is null;

-- The scheduler may close a row, and change nothing else of it
grant update (accepted_at) on public.guard_suggestions to service_role;

-- Redefined here for the accepted_at check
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
  where s.id = p_id and s.declined_at is null and s.accepted_at is null;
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
