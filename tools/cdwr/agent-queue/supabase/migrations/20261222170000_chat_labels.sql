-- The desk chat's labels, its own close and reopen, and message search: `labels` and
-- `reopened_at` on `chat_threads`, the `label-suggestion` kind on `chat_events`, and the
-- service-role functions `chat_set_status`, `chat_set_labels` and `chat_search` the desk-chat
-- function calls. `chat_post` now reads `reopened_at` in its 7-day close. Applied by the NUC's apply
-- list, after 20261222090000_refinement_accepts.sql. Safe to run twice.
-- Realtime publishes the whole row, so the new columns reach the desk and the host as they are.

alter table public.chat_threads
  add column if not exists labels text[] not null default '{}',
  -- when the thread was last reopened; the 7-day close counts from it as from the newest message
  add column if not exists reopened_at timestamptz;

alter table public.chat_threads drop constraint if exists chat_threads_labels_check;
alter table public.chat_threads add constraint chat_threads_labels_check
  check (
    cardinality(labels) <= 8
    and array_position(labels, null) is null
    and array_to_string(labels, ',') ~ '^([a-z0-9-]{1,24}(,[a-z0-9-]{1,24})*)?$'
    -- a comma inside a label would split into more labels than the list holds
    and cardinality(string_to_array(array_to_string(labels, ','), ',')) = cardinality(labels)
  );

-- The kind check was written inline in 20261221200000_chat.sql, so its name is Postgres' choice:
-- every check on chat_events.kind goes, whatever it is called, and the new one takes a fixed name
do $$
declare
  v_name text;
begin
  for v_name in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.chat_events'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) like '%kind%'
  loop
    execute format('alter table public.chat_events drop constraint %I', v_name);
  end loop;
end
$$;
alter table public.chat_events add constraint chat_events_kind_check
  check (
    kind in (
      'user-text', 'agent-text', 'tool-use', 'tool-result', 'ticket-draft', 'command-proposal',
      'label-suggestion', 'turn-end'
    )
  );

-- The same as in 20261221200000_chat.sql, but a thread reopened within 7 days stays open: the close
-- counts from the newest message or the reopen, whichever is later
create or replace function public.chat_post(
  p_thread uuid,
  p_actor text,
  p_at timestamptz,
  p_text text
)
returns table (thread uuid, event bigint, status text, note text)
language plpgsql
set search_path = ''
as $$
declare
  v_thread uuid := p_thread;
  v_event bigint;
  -- chr(), since supabase-migrate refuses any backslash: tab, carriage return, newline
  v_text text := btrim(coalesce(p_text, ''), ' ' || chr(9) || chr(13) || chr(10));
  v_status text;
  v_updated timestamptz;
begin
  if v_text = '' then
    return query select p_thread, null::bigint, 'refused'::text, 'empty message'::text;
    return;
  end if;

  if v_thread is null then
    insert into public.chat_threads as t (title, status, created_at, updated_at)
    values (
      left(btrim(split_part(v_text, chr(10), 1), ' ' || chr(9) || chr(13)), 80), 'open', p_at, p_at
    )
    returning t.id into v_thread;
  else
    select t.status, greatest(t.updated_at, coalesce(t.reopened_at, t.updated_at))
    into v_status, v_updated
    from public.chat_threads t
    where t.id = v_thread
    for update;
    if not found then
      return query select v_thread, null::bigint, 'refused'::text, 'no such thread'::text;
      return;
    end if;
    if v_status = 'open' and v_updated < p_at - interval '7 days' then
      update public.chat_threads t set status = 'closed' where t.id = v_thread;
      v_status := 'closed';
    end if;
    if v_status = 'closed' then
      return query select v_thread, null::bigint, 'refused'::text, 'the thread is closed'::text;
      return;
    end if;
  end if;

  insert into public.chat_events as e (thread, at, kind, actor, body)
  values (v_thread, p_at, 'user-text', p_actor, jsonb_build_object('text', v_text))
  returning e.id into v_event;

  return query select v_thread, v_event, 'applied'::text, null::text;
end
$$;

revoke all on function public.chat_post(uuid, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.chat_post(uuid, text, timestamptz, text) to service_role;

-- Closes or reopens a thread from the desk. A reopen stamps `reopened_at`, so neither `chat_post`
-- nor the tick's close shuts it again before 7 more days; `updated_at` stays the newest message's
-- time, so the list's order doesn't move. Returns the thread's row, none for a missing thread.
-- Service role only.
create or replace function public.chat_set_status(p_thread uuid, p_status text, p_at timestamptz)
returns setof public.chat_threads
language plpgsql
set search_path = ''
as $$
begin
  if p_status not in ('open', 'closed') then
    raise exception 'bad status %', p_status;
  end if;
  return query
  update public.chat_threads t
  set status = p_status,
    reopened_at = case
      when p_status = 'open' and t.status = 'closed' then p_at
      else t.reopened_at
    end
  where t.id = p_thread
  returning t.*;
end
$$;

revoke all on function public.chat_set_status(uuid, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.chat_set_status(uuid, text, timestamptz) to service_role;

-- Sets a thread's whole label list: trimmed, lowercased, deduped and sorted. A list the table's
-- check refuses (over 8, or a label that isn't 1 to 24 of a-z, 0-9 and -) raises; the desk-chat
-- function checks the same rules first, so it never sends one. Returns the thread's row, none for a missing thread.
-- Service role only.
create or replace function public.chat_set_labels(p_thread uuid, p_labels text[])
returns setof public.chat_threads
language plpgsql
set search_path = ''
as $$
declare
  v_labels text[];
begin
  select coalesce(array_agg(distinct l order by l), '{}')
  into v_labels
  from (select lower(btrim(x)) as l from unnest(coalesce(p_labels, '{}')) as x) s
  where l <> '';
  return query
  update public.chat_threads t set labels = v_labels
  where t.id = p_thread
  returning t.*;
end
$$;

revoke all on function public.chat_set_labels(uuid, text[]) from public, anon, authenticated;
grant execute on function public.chat_set_labels(uuid, text[]) to service_role;

-- The threads whose messages, the user's or the agent's text, hold the query, newest message first:
-- one row per thread with the newest matching message, its text cut to 120 characters around the
-- match. The query is matched literally, case-insensitive. No index: the table is small and the
-- read is on demand. Service role only.
create or replace function public.chat_search(p_query text, p_limit int)
returns table (thread uuid, event bigint, at timestamptz, title text, snippet text)
language sql
stable
set search_path = ''
as $$
  select m.thread, m.id, m.at, t.title,
    substr(
      m.text,
      greatest(1, strpos(lower(m.text), lower(p_query)) - 40),
      120
    )
  from (
    select distinct on (e.thread) e.thread, e.id, e.at, e.body ->> 'text' as text
    from public.chat_events e
    where e.kind in ('user-text', 'agent-text')
      and strpos(lower(e.body ->> 'text'), lower(p_query)) > 0
    order by e.thread, e.id desc
  ) m
  join public.chat_threads t on t.id = m.thread
  order by m.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 50)
$$;

revoke all on function public.chat_search(text, int) from public, anon, authenticated;
grant execute on function public.chat_search(text, int) to service_role;
