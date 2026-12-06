-- When a tenant's status last changed and when each open problem was first seen (`changed_at`:
-- `{ status, problems: { <key>: <iso> } }`, written by the platform step), and the runs of
-- `fly-deployment.yml` (`deploy_runs`, written by github-webhook from workflow_run events), so the
-- desk can tell when a production deploy is in motion.
-- Applied by the NUC's apply list, after 20261206160000_guard_suggestions_accepted.sql. Safe to run twice.
-- The writers tolerate it missing: the platform step retries without `changed_at`, the webhook skips the row.
-- A table of its own, not rows in github_events: the NUC's scheduler wakes on github_events, and preview
-- runs would crowd the desk's window of it. Anon may read it and the repo is public, so it holds the
-- run, the commit and the branch only.

alter table public.tenant_state add column if not exists changed_at jsonb not null default '{}';

create table if not exists public.deploy_runs (
  run_id bigint primary key,
  run_attempt int not null default 1,
  -- requested, in_progress or completed
  status text not null,
  -- null until the run is completed
  conclusion text,
  sha text,
  branch text,
  event text,
  started_at timestamptz,
  updated_at timestamptz not null
);

-- Events for a run arrive out of order, so an older one never overwrites a newer one: a later
-- attempt wins, then a later status, then the later update
create or replace function public.deploy_runs_keep_newer() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  old_rank int;
  new_rank int;
begin
  if new.run_attempt <> old.run_attempt then
    return case when new.run_attempt < old.run_attempt then old else new end;
  end if;
  old_rank := case old.status when 'requested' then 1 when 'in_progress' then 2 else 3 end;
  new_rank := case new.status when 'requested' then 1 when 'in_progress' then 2 else 3 end;
  if new_rank <> old_rank then
    return case when new_rank < old_rank then old else new end;
  end if;
  if new.updated_at < old.updated_at then
    return old;
  end if;
  return new;
end
$$;

drop trigger if exists deploy_runs_keep_newer on public.deploy_runs;
create trigger deploy_runs_keep_newer before update on public.deploy_runs
  for each row execute function public.deploy_runs_keep_newer();

alter table public.deploy_runs enable row level security;

drop policy if exists deploy_runs_select_anon on public.deploy_runs;
create policy deploy_runs_select_anon on public.deploy_runs for select to anon using (true);

revoke all on public.deploy_runs from anon, authenticated;
grant select on public.deploy_runs to anon;
grant all on public.deploy_runs to service_role;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'deploy_runs'
  ) then
    alter publication supabase_realtime add table public.deploy_runs;
  end if;
end
$$;
