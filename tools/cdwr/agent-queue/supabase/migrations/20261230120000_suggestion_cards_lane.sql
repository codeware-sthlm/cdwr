-- A suggestion card names its lane, not an area: desk (apps/desk), admin (the cms admin), site (a
-- tenant's site) or code (a code card anywhere). Applied by hand to the Supabase project `agent-queue`,
-- after 20261228100000_notify_settings.sql. Safe to run twice.
-- Old rows keep their `area` and have no lane; new rows carry a lane and no area. No view, function or
-- policy names the column, and the table's policies and grants are unchanged.

alter table public.suggestion_cards
  add column if not exists lane text check (lane in ('desk', 'admin', 'site', 'code'));

alter table public.suggestion_cards alter column area drop not null;

alter table public.suggestion_cards drop constraint if exists suggestion_cards_area_or_lane;
alter table public.suggestion_cards
  add constraint suggestion_cards_area_or_lane check (area is not null or lane is not null);
