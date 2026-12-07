-- The ticket a session works (from its session file or its launch key) and when it started.
-- Applied by hand to the Supabase project `agent-queue`, after 20261101120000_session_state.sql.

alter table public.sessions add column if not exists ticket text;
alter table public.sessions add column if not exists started_at timestamptz;
