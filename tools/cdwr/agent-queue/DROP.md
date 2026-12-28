# Drop an item

Drop an open hand-off or Apply list item that nobody will do, instead of ticking it.

Only a Done ticket can drop an item.

## Drop from the desk

1. Open the merged ticket on the desk.
2. Press Drop on the open hand-off or Apply list item, and give a reason if you like.
3. The desk sends a `drop` command with the ticket, the item's text and the reason.

## Drop with a reply

1. Reply to the `**Agent: PR ready**` comment, in its thread.
2. Make the first line `drop: <number or text>` (any case). A number counts the open hand-off checklist items first, then the open Apply list items, as the desk lists them, starting at 1. Text must read exactly as the item does.
3. Write the reason in the rest of the reply.

The scheduler answers the reply in its thread, `**Agent: dropped** <item>` or `**Agent: not dropped** <why>`, so the merged-ticket pick doesn't take it. A reply that names no open item gets the `not dropped` answer.

## What the scheduler does

The scheduler does the edit, as the app that wrote the comment (`drop_pass` in `run.sh`, `drop_mark` in `watch.jq`):

- It strikes the line through and leaves it unticked, `- [ ] ~~item~~ dropped: <reason>` (just `dropped` without a reason; the reason is made one line of at most 200 characters), and leaves every other byte of the comment alone.
- An item with an outcome, such as a refused Apply list item, is struck whole.
- An unticked item counts as dropped when its text starts with `~~`, or with a code span that does: Linear may save a struck command back as `` `~~cmd~~` `` (`struck` in `guard.jq`).
- When no hand-off or Apply list item is left, it removes `agent:review` from the ticket, unless the deploy hold keeps it (a self-merge whose deploy is not read or has failed, until a re-run goes green).

## When a drop is refused or retried

A desk drop is applied after the watch in the same tick, not in `apply_commands`, since Linear is not reachable there.

- It is refused (and the row acked `refused` with the reason) when the ticket is not Done or not watched, has no PR-ready comment, or no open line reads that text any more.
- Linear failing is no refusal: when the comment can't be read or the edit isn't taken, the row stays (or goes back to) `pending` and the next tick tries again, until it expires.
- The drop: replies this host acted on are kept in `drop-replies` in the queue home (the newest 500), so an answer Linear refuses never drops an item twice. Such an answer waits in `drop-answers` and is posted again each tick until Linear takes it.

## Tick an item done

Tick an open hand-off from the desk, so nobody has to open the app's comment, which only the app may edit.

1. Press Done on the open hand-off, in the ticket's pane under Hand-offs, or under Before the merge.
2. The desk sends a `done` command with the ticket, the item's text and its section (`handoff` or `before`, the block the button is in), no note.

The scheduler does the same edit as a drop with `tick_edit`, `tick_lines` and `tick_at` (`watch.jq`), in `drop_pass`: it finds the first open line of that section that reads the text, and rewrites only that line's box, `- [ ] item` to `- [x] item`, leaving every other byte alone. The same text in both blocks ticks the line of the section named. It clears `agent:review` the same way, once the ticket is Done and no hand-off or Apply list item is left, unless the deploy hold keeps it. It records the activity line `ticked "<item>" on COD-n from the desk (<actor>)` and no area record, since a tick is no judgement about the work.

- A step due before the merge (the `Before the merge, Håkan:` block) can be ticked while its PR is open, even though the ticket is not Done. The PR counts as open when this host's `watch.json` has an entry for the ticket whose `state` is not `merged` or `closed` (no state counts as open) and the ticket is not Done. The desk offers Done on a step only then, and asks first, since the last tick lets the PR merge on its own: the guard holds a merge only for an unticked step (`before_merge_items`), the Merge line's before-merge hold then counts as consent, and a `[x]` written here releases it exactly as a tick in Linear does.
- It is refused (and the row acked `refused` with the reason) for an Apply list item, `not a hand-off: the scheduler applies Apply list items`, and the desk shows no Done there. Otherwise it is refused as a drop is, in this order: not watched, no PR-ready comment, `no open item reads that any more` (no open line of that section reads the text, Done or not), then `the ticket is not Done` (the line exists, but the ticket is not Done and the line is not a step due before the merge on an open PR).
- Linear failing is no refusal, as for a drop: the row stays (or goes back to) `pending` and the next tick tries again, until it expires.

## Any other reply

A person's reply in the PR-ready comment's thread that is neither `drop:` nor `done`, such as a test report on a failed hand-off, is read too (`handoff_reply` in `watch.jq`). Until the agent comments after it, it waits on the agent:

- While the PR is open, review feedback picks it, as for any comment.
- Once the ticket is Done, it is a `merged comment` pick with the detail `hand-off reply`, however old the reply is, and the desk shows it under the ticket. A session answers it as any merged-ticket comment, for a failed hand-off with an `**Agent: suggestion**` for a follow-up ticket.
- Unanswered for an hour, it is a `handoff-reply` gap in the audit.

## What a drop doesn't change

Dropping changes nothing that is applied: the Apply list is snapshotted at the merge, so a struck item that was still pending in that snapshot is applied as before. A refused Apply list item is never retried. Drop it, or do it by hand.
