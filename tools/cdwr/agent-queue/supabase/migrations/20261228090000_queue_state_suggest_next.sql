-- Adds the suggest gate's answer to queue_state as jsonb ({state, next, hour, open, cards, text}), stored on
-- every tick, so the desk's Cinema shows when the next reel comes, or why none will.
-- Applied by hand to the Supabase project `agent-queue`, after 20261227120000_chat_ticket_edit.sql.
-- No policy change: the service role already has all.

alter table public.queue_state add column if not exists suggest_next jsonb;
