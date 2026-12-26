-- What each project or tenant of a production `fly-deployment.yml` run on main did (`deploy_app_results`),
-- so the desk can say which app of a run failed, whether the failure looks transient, and whether the
-- app still serves. Written by the NUC collector (`cdwr agent platform-record`) from the run's
-- `fly-deployed-projects-<run_id>` artifact, once per run attempt.
-- Applied by the NUC's apply list, after 20261225220000_push.sql. Safe to run twice.
-- The writer tolerates it missing: the collector warns and the rows wait for the next tick.
-- Anon may read it and the repo is public: the error line is what the public run log shows already.

create table if not exists public.deploy_app_results (
  run_id bigint not null,
  run_attempt int not null default 1,
  -- display label, `project (tenant)` when the project is scoped to a tenant
  name text not null,
  -- the Fly app, null for a skipped project or an old artifact
  app text,
  tenant text,
  project text not null,
  outcome text not null check (outcome in ('deployed', 'failed', 'skipped')),
  -- null unless failed
  failure_class text check (failure_class in ('transient', 'needs-fix')),
  -- one line, null unless failed or skipped (the reason)
  error_line text,
  -- null unless failed and checked
  still_serving boolean,
  -- when the collector read the artifact
  checked_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (run_id, run_attempt, name)
);

alter table public.deploy_app_results enable row level security;

drop policy if exists deploy_app_results_select_anon on public.deploy_app_results;
create policy deploy_app_results_select_anon on public.deploy_app_results for select to anon using (true);

revoke all on public.deploy_app_results from anon, authenticated;
grant select on public.deploy_app_results to anon;
grant all on public.deploy_app_results to service_role;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'deploy_app_results'
  ) then
    alter publication supabase_realtime add table public.deploy_app_results;
  end if;
end
$$;
