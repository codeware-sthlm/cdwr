-- The weekly refinement sweep: one row per run in `refinements`, and one row per open ticket in
-- `ticket_index`, both from `cdwr agent refine-check`. Applied by the NUC's apply list, after
-- 20261220020000_desk_commands_ideas.sql. Safe to run twice.
-- A run holds the drift it proposes (each finding with its id, evidence and action) and the tickets
-- it read in depth. An index row holds the ticket's score with every part's points and evidence;
-- `refined_at` is when a run last read it, which the next runs rotate on. The sweep's dismissals use
-- review_dismissals, so no desk_commands change. Anon may read both; the service role writes.

create table if not exists public.refinements (
  id bigserial primary key,
  host text not null,
  at timestamptz not null default now(),
  -- drift findings, each { id, ticket, kind, key, evidence, action, target?, summary }
  proposals jsonb not null default '[]',
  -- the tickets read in depth, as `COD-<n>`
  read jsonb not null default '[]',
  -- the open tickets the run indexed
  tickets integer not null check (tickets >= 0),
  -- the session's cost in dollars and the model that ran it
  cost numeric,
  model text
);

create index if not exists refinements_at_idx on public.refinements (at desc);

create table if not exists public.ticket_index (
  ticket text primary key check (ticket ~ '^COD-[0-9]+$'),
  title text not null,
  score integer not null check (score between 0 and 100),
  previous_score integer check (previous_score between 0 and 100),
  -- priority, blocks, impact, project, size and validity, each with its points and evidence
  parts jsonb not null,
  -- false until a run read the ticket in depth
  judged boolean not null default false,
  refined_at timestamptz,
  updated_at timestamptz not null default now(),
  -- the run that wrote the row
  refinement bigint references public.refinements (id) on delete set null
);

create index if not exists ticket_index_score_idx on public.ticket_index (score desc);

alter table public.refinements enable row level security;
alter table public.ticket_index enable row level security;

drop policy if exists refinements_select_anon on public.refinements;
create policy refinements_select_anon on public.refinements for select to anon using (true);
drop policy if exists ticket_index_select_anon on public.ticket_index;
create policy ticket_index_select_anon on public.ticket_index for select to anon using (true);

revoke all on public.refinements from anon, authenticated;
grant select on public.refinements to anon;
grant all on public.refinements to service_role;
revoke all on public.ticket_index from anon, authenticated;
grant select on public.ticket_index to anon;
grant all on public.ticket_index to service_role;
grant usage, select on sequence public.refinements_id_seq to service_role;

do $$
declare
  t text;
begin
  foreach t in array array['refinements', 'ticket_index'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end
$$;
