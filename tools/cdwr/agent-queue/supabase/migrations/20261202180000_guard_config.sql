-- The guard config the desk edits (README, "Guard config"): holds the desk adds on top of hold-paths.txt,
-- and a level per area the kernel defines (guard.jq `guard_areas`). The watch reads both through
-- guard-config.sh and merges them into the hold list (guard.jq `guard_overlay`); a row can only add a
-- hold, never release one from the file.
-- Applied by hand to the Supabase project `agent-queue`, after 20261127120000_desk_commands_drop.sql.
--
-- Only desk_guard writes the two tables. The scheduler holds the service key, which bypasses RLS, so
-- RLS alone can't keep the agent host from writing them: service_role gets select only, and
-- desk_guard checks a write token whose sha-256 sits in guard_private.writer, a schema neither anon
-- nor service_role can read. Only the desk-command function holds that token (GUARD_WRITE_TOKEN),
-- behind the desk's control token. Håkan sets both, once:
--   insert into guard_private.writer (token_sha256) values (encode(sha256(convert_to('<token>', 'UTF8')), 'hex'))
--     on conflict (id) do update set token_sha256 = excluded.token_sha256, at = now();
-- With no row there, every write is refused.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard'
    )
  );

create schema if not exists guard_private;
revoke all on schema guard_private from public, anon, authenticated, service_role;

create table if not exists guard_private.writer (
  id boolean primary key default true check (id),
  token_sha256 text not null check (token_sha256 ~ '^[0-9a-f]{64}$'),
  at timestamptz not null default now()
);
revoke all on guard_private.writer from public, anon, authenticated, service_role;

-- The glob syntax hold-paths.txt uses: no space, no `#`, no leading `/`
create table if not exists public.guard_holds (
  glob text primary key
    check (glob ~ '^[A-Za-z0-9._@+*?-][A-Za-z0-9._@+*?/-]*$' and length(glob) <= 200),
  reason text not null check (length(btrim(reason)) between 1 and 200 and reason !~ '[[:cntrl:]]'),
  actor text not null,
  at timestamptz not null default now()
);

create table if not exists public.guard_areas (
  area text primary key check (area in ('skills', 'agents', 'queue', 'desk', 'cms', 'headless')),
  level text not null check (level in ('self-merge', 'hold')),
  actor text not null,
  at timestamptz not null default now()
);

alter table public.guard_holds enable row level security;
alter table public.guard_areas enable row level security;

drop policy if exists guard_holds_select_anon on public.guard_holds;
create policy guard_holds_select_anon on public.guard_holds for select to anon using (true);
drop policy if exists guard_areas_select_anon on public.guard_areas;
create policy guard_areas_select_anon on public.guard_areas for select to anon using (true);

revoke all on public.guard_holds, public.guard_areas from public, anon, authenticated, service_role;
grant select on public.guard_holds, public.guard_areas to anon, service_role;

-- Applies one guard write and records it as a `guard` desk command in one transaction. A wrong or
-- missing write token, an unknown op or invalid arguments store the command refused and change
-- nothing. Ops: hold-add {glob, reason}, hold-remove {glob}, area {area, level}.
create or replace function public.desk_guard(
  p_token text,
  p_host text,
  p_actor text,
  p_at timestamptz,
  p_op text,
  p_args jsonb
)
returns table (id bigint, status text, note text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_hash text;
  v_status text := 'applied';
  v_note text := null;
  v_glob text := p_args ->> 'glob';
begin
  select w.token_sha256 into v_hash from guard_private.writer w;
  if v_hash is null then
    v_status := 'refused';
    v_note := 'guard writes are not set up';
  elsif p_token is null or encode(sha256(convert_to(p_token, 'UTF8')), 'hex') <> v_hash then
    v_status := 'refused';
    v_note := 'guard write refused';
  else
    begin
      if p_op = 'hold-add' then
        insert into public.guard_holds as h (glob, reason, actor, at)
        values (v_glob, btrim(p_args ->> 'reason'), p_actor, p_at)
        on conflict (glob) do update set reason = excluded.reason, actor = excluded.actor, at = excluded.at;
      elsif p_op = 'hold-remove' then
        delete from public.guard_holds h where h.glob = v_glob;
        if not found then
          v_status := 'refused';
          v_note := 'no desk hold on that glob';
        end if;
      elsif p_op = 'area' then
        insert into public.guard_areas as a (area, level, actor, at)
        values (p_args ->> 'area', p_args ->> 'level', p_actor, p_at)
        on conflict (area) do update set level = excluded.level, actor = excluded.actor, at = excluded.at;
      else
        v_status := 'refused';
        v_note := 'unknown guard op';
      end if;
    exception
      when check_violation or not_null_violation then
        v_status := 'refused';
        v_note := 'invalid guard arguments';
    end;
  end if;

  -- The token never reaches the row
  insert into public.desk_commands as c (at, host, kind, args, actor, status, applied_at, note)
  values (
    p_at, p_host, 'guard', jsonb_build_object('op', p_op) || coalesce(p_args, '{}'::jsonb), p_actor, v_status,
    case when v_status = 'applied' then p_at end, v_note
  )
  returning c.id into v_id;

  return query select v_id, v_status, v_note;
end
$$;

revoke all on function public.desk_guard(text, text, text, timestamptz, text, jsonb) from public, anon, authenticated;
grant execute on function public.desk_guard(text, text, text, timestamptz, text, jsonb) to service_role;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'guard_holds'
  ) then
    alter publication supabase_realtime add table public.guard_holds;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'guard_areas'
  ) then
    alter publication supabase_realtime add table public.guard_areas;
  end if;
end
$$;
