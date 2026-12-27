-- The desk's `done` command (COD-1289): tick an open hand-off of a ticket's PR-ready comment done.
-- It stays pending for the NUC, which checks the ticket and the comment again before it edits.
-- Applied after 20261227120000_chat_ticket_edit.sql, whose kind list this one extends. Safe to run
-- twice.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback', 'guard-decline',
      'gap-dismiss', 'gap-restore', 'seen', 'triage', 'idea-accept', 'idea-decline', 'chat-file',
      'chat-cap', 'refine-accept', 'ready', 'later', 'later-clear', 'pile', 'dismiss-batch', 'rerun',
      'chat-edit', 'done'
    )
  );
