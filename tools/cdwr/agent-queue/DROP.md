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

## What a drop doesn't change

Dropping changes nothing that is applied: the Apply list is snapshotted at the merge, so a struck item that was still pending in that snapshot is applied as before. A refused Apply list item is never retried. Drop it, or do it by hand.
