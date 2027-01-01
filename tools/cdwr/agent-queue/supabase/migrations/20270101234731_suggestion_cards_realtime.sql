-- The desk's Cinema page listens to `suggestion_cards` over Realtime, so a new reel shows without a
-- reload: adds the table to the `supabase_realtime` publication. Applied to the Supabase project
-- `agent-queue` by the NUC's apply list, after 20261219210000_suggestion_cards.sql. Safe to run
-- twice.

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'suggestion_cards'
  ) then
    alter publication supabase_realtime add table public.suggestion_cards;
  end if;
end
$$;
