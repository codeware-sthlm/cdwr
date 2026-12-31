-- Decisions on a Sentry card (COD-1326): the desk's `sentry-dismiss` command cancels a `sentry`
-- Linear ticket with a reason, applied later on the host, and the `snoozes` table gets a `sentry`
-- row kind, a Sentry card snoozed until its issue recurs.
-- Applied after 20261227180000_desk_done.sql, whose kind list this one extends. Safe to run twice.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback', 'guard-decline',
      'gap-dismiss', 'gap-restore', 'seen', 'triage', 'idea-accept', 'idea-decline', 'chat-file',
      'chat-cap', 'refine-accept', 'ready', 'later', 'later-clear', 'pile', 'dismiss-batch', 'rerun',
      'chat-edit', 'done', 'sentry-dismiss'
    )
  );

-- A `sentry` row's event_at is the press time; the host deletes the row once the Sentry issue is
-- seen after it.
alter table public.snoozes drop constraint if exists snoozes_kind_check;
alter table public.snoozes add constraint snoozes_kind_check
  check (
    kind in ('review', 'hand-offs', 'question', 'plan', 'ready to label', 'idea', 'approved', 'sentry')
  );
