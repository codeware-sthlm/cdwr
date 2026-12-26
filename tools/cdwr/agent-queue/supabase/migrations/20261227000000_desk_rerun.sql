-- The desk's `rerun` command (COD-1259): rerun the failed jobs of a ticket PR's failed checks. It
-- stays pending for the NUC, which checks the PR and its runs again before it asks GitHub.
-- Applied after 20261226120000_not_ready_deck.sql, whose kind list this one extends. Safe to run
-- twice.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback', 'guard-decline',
      'gap-dismiss', 'gap-restore', 'seen', 'triage', 'idea-accept', 'idea-decline', 'chat-file',
      'chat-cap', 'refine-accept', 'ready', 'later', 'later-clear', 'pile', 'dismiss-batch', 'rerun'
    )
  );
