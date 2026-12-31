-- The plan's windows hold launches (COD-1340): the `plan-hold` command sets the background and work
-- thresholds the scheduler holds launches at. `cap` and `chat-cap` stay in the list since applied rows
-- of them exist, though nothing accepts them any more.
-- Applied after 20261231140000_desk_open_loop_commands.sql, whose kind list this one extends. Safe to run twice.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback', 'guard-decline',
      'gap-dismiss', 'gap-restore', 'seen', 'triage', 'idea-accept', 'idea-decline', 'chat-file',
      'chat-cap', 'refine-accept', 'ready', 'later', 'later-clear', 'pile', 'dismiss-batch', 'rerun',
      'chat-edit', 'done', 'sentry-dismiss', 'apply-retry', 'command-dismiss', 'plan-hold'
    )
  );
