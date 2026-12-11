-- Each cms app's mail as the app recorded it, and the tenant's sender, read by the platform step from the cms database.
-- A tenant's row: `{ app, sender }`; the shared row: `{ app, day, dayTotal, dayLimit }` (the host cms and the day's sends over every app).
-- Applied by the scheduler's apply list, after 20261210000000_host_metrics_boot.sql.
-- The platform step tolerates it missing: it retries without the column.

alter table public.tenant_state add column if not exists mail jsonb not null default '{}';
