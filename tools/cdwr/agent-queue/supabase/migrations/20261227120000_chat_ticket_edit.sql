-- The desk chat's `ticket-edit` kind on `chat_events`: a proposed change to one field of a ticket,
-- shown as a card, and the desk's `chat-edit {thread, event}` command, which applies it. Applied by
-- the NUC's apply list, after 20261227000000_desk_rerun.sql, whose kind list this one extends. Safe
-- to run twice.

-- 20261222170000_chat_labels.sql gave the check its fixed name
alter table public.chat_events drop constraint if exists chat_events_kind_check;
alter table public.chat_events add constraint chat_events_kind_check
  check (
    kind in (
      'user-text', 'agent-text', 'tool-use', 'tool-result', 'ticket-draft', 'command-proposal',
      'label-suggestion', 'ticket-edit', 'turn-end'
    )
  );

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback', 'guard-decline',
      'gap-dismiss', 'gap-restore', 'seen', 'triage', 'idea-accept', 'idea-decline', 'chat-file',
      'chat-cap', 'refine-accept', 'ready', 'later', 'later-clear', 'pile', 'dismiss-batch', 'rerun',
      'chat-edit'
    )
  );

-- One live chat-edit per card: a second press, or a second device at the same moment, is refused
-- by the desk-command function on the conflict, so the host never applies an edit twice
create unique index if not exists desk_commands_chat_edit_idx
  on public.desk_commands ((args ->> 'event'))
  where kind = 'chat-edit' and status in ('pending', 'applied');
