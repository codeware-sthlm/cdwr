-- The desk's Revert button (README, "Desk commands"): a `rollback` command, `{tenant, app, sha}`, that
-- run.sh applies as `cdwr fly rollback <app>` after the dry run passes `platform_verdict` in watch.jq.
-- Applied by hand to the Supabase project `agent-queue`, after 20261202180000_guard_config.sql.

alter table public.desk_commands drop constraint if exists desk_commands_kind_check;
alter table public.desk_commands add constraint desk_commands_kind_check
  check (
    kind in (
      'pause', 'resume', 'run', 'limit', 'cap', 'abandon', 'snooze', 'wake', 'copilot', 'merge',
      'review', 'dismiss', 'restart', 'gate', 'notify', 'drop', 'guard', 'rollback'
    )
  );
