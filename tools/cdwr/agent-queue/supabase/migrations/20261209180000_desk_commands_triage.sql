-- The desk's `triage {shortId}` command: a manual Sentry triage, which run.sh's apply_commands queues
-- as a retry in sentry-triage.json. Applied by the NUC's apply list, after
-- 20261209120000_desk_marks.sql. Safe to run twice.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback', 'guard-decline',
      'gap-dismiss', 'gap-restore', 'seen', 'triage'
    )
  );
