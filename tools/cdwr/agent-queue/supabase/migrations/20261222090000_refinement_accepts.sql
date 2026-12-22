-- The refinement proposals Håkan accepted on the desk's Refinement page (COD-1203), and the
-- desk's `refine-accept {finding}` command. Accepting writes nothing to Linear: he makes the change
-- there, and the next sweep sees it. Applied by the NUC's apply list, after
-- 20261222000000_chat_cap.sql, whose kind list this one extends. Safe to run twice.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback', 'guard-decline',
      'gap-dismiss', 'gap-restore', 'seen', 'triage', 'idea-accept', 'idea-decline', 'chat-file',
      'chat-cap', 'refine-accept'
    )
  );

-- One row per accepted proposal, keyed by its id (`<kind>:COD-n:<8 hex>`)
create table if not exists public.refinement_accepts (
  finding_id text primary key check (finding_id ~ '^[a-z0-9-]+:COD-[0-9]{1,9}:[0-9a-f]{8}$'),
  at timestamptz not null default now(),
  actor text not null
);

alter table public.refinement_accepts enable row level security;
revoke all on public.refinement_accepts from anon, authenticated;
drop policy if exists refinement_accepts_select_anon on public.refinement_accepts;
create policy refinement_accepts_select_anon on public.refinement_accepts
  for select to anon using (true);
grant select on public.refinement_accepts to anon;
grant all on public.refinement_accepts to service_role;

-- Accepts the proposal (an accept again moves its time, so it can follow a dismissal) and records
-- the command in one transaction. Service role only.
create or replace function public.desk_refine_accept(
  p_host text,
  p_actor text,
  p_at timestamptz,
  p_finding text
)
returns table (id bigint, status text, note text)
language plpgsql
set search_path = ''
as $$
declare
  v_id bigint;
begin
  insert into public.refinement_accepts (finding_id, at, actor)
  values (p_finding, p_at, p_actor)
  on conflict (finding_id) do update set at = excluded.at, actor = excluded.actor;

  insert into public.desk_commands as c (at, host, kind, args, actor, status, applied_at, note)
  values (
    p_at, p_host, 'refine-accept', jsonb_build_object('finding', p_finding),
    p_actor, 'applied', p_at, null
  )
  returning c.id into v_id;

  return query select v_id, 'applied'::text, null::text;
end
$$;

revoke all on function public.desk_refine_accept(text, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.desk_refine_accept(text, text, timestamptz, text)
  to service_role;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'refinement_accepts'
  ) then
    alter publication supabase_realtime add table public.refinement_accepts;
  end if;
end
$$;
