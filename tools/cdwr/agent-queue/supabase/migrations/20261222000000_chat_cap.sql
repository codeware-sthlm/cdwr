-- The desk chat's monthly cap: the desk's `chat-cap {value}` command, and a `chat` role on the
-- usage rows the chat's turns write. Applied by the NUC's apply list, after
-- 20261221200000_chat.sql. Safe to run twice.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback', 'guard-decline',
      'gap-dismiss', 'gap-restore', 'seen', 'triage', 'idea-accept', 'idea-decline', 'chat-file',
      'chat-cap'
    )
  );

-- The role check was written inline in 20261027120000_agent_telemetry.sql, so its name is Postgres'
-- choice: every check on usage.role goes, whatever it is called, and the new one takes a fixed name
do $$
declare
  v_name text;
begin
  for v_name in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.usage'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) like '%role%'
  loop
    execute format('alter table public.usage drop constraint %I', v_name);
  end loop;
end
$$;
alter table public.usage add constraint usage_role_check
  check (role in ('planning', 'orchestrating', 'implementing', 'chat'));
