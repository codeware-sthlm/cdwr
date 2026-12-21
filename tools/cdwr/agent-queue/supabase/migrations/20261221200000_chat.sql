-- The desk chat: one row per thread in `chat_threads`, one per message, tool call or draft in
-- `chat_events`, and the desk's `chat-file {thread, event}` command, which files a thread's ticket
-- draft. Applied by the NUC's apply list, after 20261220020000_desk_commands_ideas.sql. Safe to
-- run twice.
-- Anon may read the threads, which hold only a title and a status, and Realtime on them wakes the
-- desk and the host. The events hold whatever the agent read (Sentry data, tickets, logs), so only
-- the service role reads them, the desk through the desk-chat function, and they are not published.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback', 'guard-decline',
      'gap-dismiss', 'gap-restore', 'seen', 'triage', 'idea-accept', 'idea-decline', 'chat-file'
    )
  );

-- One live chat-file per draft: a second press, or a second device at the same moment, is refused
-- by the desk-command function on the conflict, so the host never files a draft twice
create unique index if not exists desk_commands_chat_file_idx
  on public.desk_commands ((args ->> 'event'))
  where kind = 'chat-file' and status in ('pending', 'applied');

create table if not exists public.chat_threads (
  id uuid primary key default gen_random_uuid(),
  -- the first line of the first message
  title text not null check (char_length(title) between 1 and 80),
  -- closed after 7 days without a message; a closed thread stays readable
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  -- the newest message's time
  updated_at timestamptz not null default now()
);
create index if not exists chat_threads_updated_idx on public.chat_threads (updated_at desc);

alter table public.chat_threads enable row level security;

drop policy if exists chat_threads_select_anon on public.chat_threads;
create policy chat_threads_select_anon on public.chat_threads for select to anon using (true);

revoke all on public.chat_threads from anon, authenticated;
grant select on public.chat_threads to anon;
grant all on public.chat_threads to service_role;

create table if not exists public.chat_events (
  id bigint generated always as identity primary key,
  thread uuid not null references public.chat_threads (id) on delete cascade,
  at timestamptz not null default now(),
  kind text not null check (
    kind in (
      'user-text', 'agent-text', 'tool-use', 'tool-result', 'ticket-draft', 'command-proposal',
      'turn-end'
    )
  ),
  -- the device whose token sent a user row; null for the agent's
  actor text,
  body jsonb not null default '{}' check (octet_length(body::text) <= 262144)
);
create index if not exists chat_events_thread_idx on public.chat_events (thread, id);

-- No anon policy and no anon grant: the service role only
alter table public.chat_events enable row level security;

revoke all on public.chat_events from anon, authenticated;
grant all on public.chat_events to service_role;

-- Every row, the agent's too, moves its thread's `updated_at`: the desk can't hear chat_events, so
-- the thread's row is how it learns of a reply, and the 7-day close counts every message.
create or replace function public.chat_events_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.chat_threads t set updated_at = greatest(t.updated_at, new.at)
  where t.id = new.thread;
  return null;
end
$$;

revoke all on function public.chat_events_touch() from public, anon, authenticated;

drop trigger if exists chat_events_touch on public.chat_events;
create trigger chat_events_touch after insert on public.chat_events
  for each row execute function public.chat_events_touch();

-- Posts a user message in one transaction: a null thread starts one titled with the text's first
-- line; an existing thread takes it unless it is closed or its newest message is over 7 days old,
-- which closes it here. The row's trigger moves the thread's `updated_at` to the message, so the
-- host and the desk wake on the thread's row. A refused post stores nothing but the close.
-- Service role only.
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
    select t.status, t.updated_at into v_status, v_updated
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

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_threads'
  ) then
    alter publication supabase_realtime add table public.chat_threads;
  end if;
end
$$;
