-- The desk chat's `ticket-edit` kind on `chat_events`: a proposed change to one field of a ticket,
-- shown as a card. Applied by the NUC's apply list, after 20261227000000_desk_rerun.sql. Safe to
-- run twice.

-- 20261222170000_chat_labels.sql gave the check its fixed name
alter table public.chat_events drop constraint if exists chat_events_kind_check;
alter table public.chat_events add constraint chat_events_kind_check
  check (
    kind in (
      'user-text', 'agent-text', 'tool-use', 'tool-result', 'ticket-draft', 'command-proposal',
      'label-suggestion', 'ticket-edit', 'turn-end'
    )
  );
