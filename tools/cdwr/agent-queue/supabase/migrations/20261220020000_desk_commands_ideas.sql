-- The desk's `idea-accept {ticket}` and `idea-decline {ticket, word}` commands: Yes and No on a
-- suggestion card, which run.sh's idea_pass applies in Linear. Applied by the NUC's apply list,
-- after 20261219210000_suggestion_cards.sql. Safe to run twice.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback', 'guard-decline',
      'gap-dismiss', 'gap-restore', 'seen', 'triage', 'idea-accept', 'idea-decline'
    )
  );
