-- How a showcase tenant's nightly reset went: `{ resetAt, outcome }` (ISO time of the last reset, and `ok` or `failed: <message>`), read by the platform step from the cms database.
-- Applied by hand to the Supabase project `agent-queue`, after 20261208120000_gap_dismissals.sql.
-- Only a showcase tenant's row has it; the other rows keep `{}`. The platform step tolerates it missing: it retries without the column.

alter table public.tenant_state add column if not exists showcase jsonb not null default '{}';
