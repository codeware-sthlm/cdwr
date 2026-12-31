-- Open loops on the desk (COD-1318): the `apply-retry` command re-runs a stopped apply list from
-- its refused item, applied later by the host's scheduler, and the `command-dismiss` command hides
-- a refused desk command, applied by the desk-command function.
-- Applied after 20261231120000_sentry_card_decisions.sql, whose kind list this one extends. Safe to run twice.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback', 'guard-decline',
      'gap-dismiss', 'gap-restore', 'seen', 'triage', 'idea-accept', 'idea-decline', 'chat-file',
      'chat-cap', 'refine-accept', 'ready', 'later', 'later-clear', 'pile', 'dismiss-batch', 'rerun',
      'chat-edit', 'done', 'sentry-dismiss', 'apply-retry', 'command-dismiss'
    )
  );
