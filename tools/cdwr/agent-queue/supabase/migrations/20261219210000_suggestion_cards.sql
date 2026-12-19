-- The suggestion reel: one card per suggested ticket, written by `cdwr agent shots`. Applied by the
-- NUC's apply list, after 20261214070000_flow_segments.sql. Safe to run twice.
-- A ui card has a before and an after image in the `suggestion-shots` bucket, at
-- `<reel_on>/<ticket>-before.png` and `<reel_on>/<ticket>-after.png`; a side whose render failed
-- keeps a null path. A code card has no images and holds its diff instead. Anon may read; the
-- service role writes.

create table if not exists public.suggestion_cards (
  -- the suggested ticket, as `COD-<n>`
  ticket text primary key check (ticket ~ '^COD-[0-9]+$'),
  reel_on date not null,
  kind text not null check (kind in ('ui', 'code')),
  area text not null check (area in ('desk', 'cms', 'headless', 'shared')),
  wild boolean not null default false,
  title text not null check (char_length(title) <= 200),
  -- two lines at most
  why text not null check (char_length(why) <= 400),
  before_path text,
  after_path text,
  diff text,
  created_at timestamptz not null default now()
);

create index if not exists suggestion_cards_reel_on on public.suggestion_cards (reel_on desc);

alter table public.suggestion_cards enable row level security;

drop policy if exists suggestion_cards_select_anon on public.suggestion_cards;
create policy suggestion_cards_select_anon on public.suggestion_cards for select to anon using (true);

revoke all on public.suggestion_cards from anon, authenticated;
grant select on public.suggestion_cards to anon;
grant all on public.suggestion_cards to service_role;

-- Public read: the images are rendered from fixture data only. The service role writes, past RLS,
-- so no policy on storage.objects is needed. PNGs only, 5 MB each at most.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('suggestion-shots', 'suggestion-shots', true, 5242880, array['image/png'])
on conflict (id) do update
set public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
