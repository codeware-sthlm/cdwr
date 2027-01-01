# Decision logic for the agent queue's PR watch. Callers include it with guard.jq, which holds the
# merge rule and the helpers it reads (jq does not re-export what an included file includes):
#   jq -L "$HOME_DIR" 'include "watch"; include "guard"; ...'
# Only defs; the spec in src/commands/agent/watch.jq.spec.ts runs it through jq. jq 1.7 safe.

include "guard";

# The top-level connections of a Linear answer that filled their page (`pageInfo.hasNextPage`), by
# alias, so run.sh `page_check` warns without repeating each query's page size. [] for an error answer.
def full_pages:
  [ (.data // {}) | objects | to_entries[]
    | select((.value | type) == "object" and .value.pageInfo.hasNextPage == true) | .key ];

# The number of a cdwr pull URL, else null
def pull_number:
  (capture("^https://github\\.com/codeware-sthlm/cdwr/pull/(?<n>[0-9]+)(?:[/?#]|$)") | .n | tonumber)? // null;

# PR number from the newest cdwr pull attachment of a Linear issue, else null
def pr_number:
  [ (.attachments.nodes // [])[] | select(.url | pull_number != null) ]
  | sort_by(.createdAt) | last
  | if . == null then null else .url | pull_number end;

# { what, status } for each row of the description's Status table (`| Step | What | Status |`),
# the rows under that header up to the first line that is not a table row. Other tables don't count.
def status_rows:
  [ foreach ((.description // "") | split("\n")[]) as $l
      ({ in: false, row: null };
       ($l | [ sub("^\\s*\\|"; "") | sub("\\|\\s*$"; "") | split("|")[] | trim ]) as $c
       | if ($l | test("^\\s*\\|") | not) then { in: false, row: null }
         elif ($c | map(ascii_downcase)) == ["step", "what", "status"] then { in: true, row: null }
         elif .in and ($c | length) >= 3 and (all($c[]; test("^:?-+:?$")) | not)
           then { in: true, row: { what: $c[1], status: $c[-1] } }
         else .row = null end;
       .row // empty) ];

# Open hand-off rows of the Status table: the What cell starts with "Hand-off" and the Status cell
# doesn't start with "Done" or "Dropped". The item is the What text after "Hand-off:", or the whole
# cell when nothing follows.
def status_handoffs:
  [ status_rows[]
    | select(.what | test("^hand-offs?\\b"; "i"))
    | select(.status | test("^(done|dropped)\\b"; "i") | not)
    | (.what | sub("^hand-offs?:?\\s*"; ""; "i")) as $t
    | if $t == "" then .what else $t end ];

# What run.sh snapshots at merge, from a Linear issue node: { commentId, items } of the Apply list
# items that are pending (open, so not checked or dropped, and without an outcome), each as
# { spec, kind, args, afterDeploy, status: "pending" }. null when no item is pending.
def apply_input:
  pr_ready_comment as $c
  | [ apply_items[] | select(.checked or .dropped | not) | select(.outcome == null)
      | { spec, kind, args, afterDeploy, status: "pending" } ] as $p
  | if ($p | length) == 0 then null else { commentId: $c.id, items: $p } end;

# Unchecked items of a comment body's checklist block: the line $heading (bold or not, any case),
# then `- [ ] <item>` lines up to the first line that is not an item. An unchecked item struck
# through (`- [ ] ~~item~~`, a reason may follow; see `struck`) is dropped, not waiting. No such
# block: [].
def checklist($heading):
  split("\n") as $lines
  | ([ range(0; $lines | length)
       | select($lines[.] | trim | gsub("^\\*\\*|\\*\\*$"; "") | ascii_downcase == $heading) ]
     | first) as $i
  | if $i == null then []
    else
      reduce $lines[$i + 1:][] as $l ({ items: [], stop: false };
        if .stop then .
        elif ($l | test("^\\s*$")) then .
        elif ($l | dropped_line) then .
        elif ($l | test("^\\s*[-*] \\[ \\] ")) then
          .items += [ $l | capture("^\\s*[-*] \\[ \\] (?<t>.*)$").t | trim ]
        elif ($l | test("^\\s*[-*] \\[[xX]\\] ")) then .
        else .stop = true
        end)
      | .items
    end;

# Unchecked items of the newest "PR ready" comment's "Hand-off checklist:" block. A ticket that
# never got one (merged from a gate) falls back to the Status table's hand-off rows.
def checklist_handoffs:
  pr_ready_comment as $c
  | if $c == null then status_handoffs else $c.body // "" | checklist("hand-off checklist:") end;

# Unchecked items of the newest "PR ready" comment's "After the merge, the agent checks:" block:
# checks an implementing run makes once the PR merged and the hand-offs are done
def merge_checks:
  pr_ready_comment as $c
  | if $c == null then [] else $c.body // "" | checklist("after the merge, the agent checks:") end;

# What waits for a person after the merge: the open hand-off checklist items, plus every open Apply
# list item whatever its outcome (the NUC applies it, or refused it and left it unchecked)
def handoffs:
  checklist_handoffs + [ apply_items[] | select(.checked or .dropped | not) | .spec ];

# --- Dropping an item (DROP.md) ---
# The open lines a person may drop in a PR-ready comment body: the unchecked, unstruck items of the
# hand-off checklist, then of the Apply list, as the desk lists them. Each is { index, text, spec },
# text being what follows the box, trimmed, and spec an Apply list item's spec (the text without its
# ` · <outcome>`, as handoffs lists it), a hand-off's text.
def drop_lines:
  split("\n") as $lines
  | block_indexes($lines; "hand-off checklist:") as $h
  | [ ($h + block_indexes($lines; "apply list:"))[]
      | . as $n
      | $lines[$n]
      | select(test("^\\s*[-*] \\[ \\] ") and (dropped_line | not))
      | (capture("^\\s*[-*] \\[ \\] (?<t>.*)$").t | trim) as $t
      | ($n | IN($h[])) as $hand
      # A pending Apply item (no outcome yet) is still applied from the merge snapshot: not droppable
      | select($hand or apply_parse($lines[$n]).outcome != null)
      | { index: $n, text: $t, spec: (if $hand then $t else apply_parse($lines[$n]).spec end) } ];

# The text of the open item $sel names in the node's newest PR-ready comment: a 1-based number
# over drop_lines, or the item's exact text or spec. null when none matches.
def drop_target($sel):
  ((pr_ready_comment // {}).body // "" | drop_lines) as $items
  | if ($sel | test("^[0-9]+$")) then
      ($sel | tonumber) as $n
      | if $n >= 1 and $n <= ($items | length) then $items[$n - 1].text else null end
    else ($sel | trim) as $s | [ $items[] | select(.text == $s or .spec == $s) ][0].text
    end;

# A PR-ready comment body with the first open line whose text or spec is $text struck through,
# `<indent and bullet> [ ] ~~<text>~~ dropped: <reason>` (no `: <reason>` when it is empty; the
# reason is made one line of at most 200 characters). Every other byte stays; unchanged when no
# open line reads $text.
def drop_mark($text; $reason):
  . as $body
  | ($body | split("\n")) as $lines
  | ($reason | gsub("[\\r\\n]+"; " ") | trim | .[0:200]) as $why
  | ([ $body | drop_lines[] | select(.text == $text or .spec == $text) ][0]) as $d
  | if $d == null then $body
    else
      ($lines[$d.index] | capture("^(?<p>\\s*[-*]) \\[ \\] ")) as $m
      | $lines
      | .[$d.index] = "\($m.p) [ ] ~~\($d.text)~~ dropped\(if $why == "" then "" else ": \($why)" end)"
      | join("\n")
    end;

# --- Ticking an item done from the desk (DROP.md) ---
# The open lines of a PR-ready comment body, tagged with the block they are in: the unchecked,
# unstruck items of the hand-off checklist (`handoff`), of the `Before the merge, Håkan:` block
# (`before`) and of the Apply list (`apply`, any outcome), in document order. Each is { index, section,
# text, spec }, text being what follows the box, trimmed, and spec an Apply item's spec, else the text.
# Only handoff and before lines are ticked by hand: the scheduler applies an Apply item.
def tick_lines:
  split("\n") as $lines
  | [ (block_indexes($lines; "hand-off checklist:") | map({ n: ., s: "handoff" }))
      + (before_merge_indexes($lines) | map({ n: ., s: "before" }))
      + (apply_block_indexes($lines) | map({ n: ., s: "apply" }))
      | .[]
      | . as $b
      | $lines[$b.n]
      | select(test("^\\s*[-*] \\[ \\] ") and (dropped_line | not))
      | (capture("^\\s*[-*] \\[ \\] (?<t>.*)$").t | trim) as $t
      | { index: $b.n, section: $b.s, text: $t,
          spec: (if $b.s == "apply" then apply_parse($lines[$b.n]).spec else $t end) } ]
  | sort_by(.index);

# A PR-ready comment body with the box of line $index ticked, `[ ]` to `[x]`. Every other byte stays.
def tick_at($index):
  split("\n")
  | .[$index] |= sub("^(?<p>\\s*[-*]) \\[ \\] "; "\(.p) [x] ")
  | join("\n");

# The `drop:` replies to act on in the thread of the node's newest PR-ready comment: by a person
# (not the agent, not starting `**Agent`), first line `drop: <number or text>`, the rest the reason.
# Each gets one answer, oldest first, so as many replies as the thread has agent answers
# (`**Agent: dropped**` / `**Agent: not dropped**`) are answered already, whichever host answered;
# and none in $handled (ids this host acted on). Each is { id, sel, reason }, oldest first.
def drop_replies($handled):
  pr_ready_comment as $c
  | if $c == null then []
    else
      [ (.comments.nodes // [])[] | select((.parent // {}).id == $c.id) ] as $thread
      | ([ $thread[] | select(agent_kind("**Agent: dropped**") or agent_kind("**Agent: not dropped**")) ]
         | length) as $answered
      | [ $thread | sort_by(.createdAt)[]
          | select((is_agent or agent_prefixed) | not)
          | ((.body // "") | trim | split("\n")) as $l
          | (($l[0] | trim | capture("^drop:\\s*(?<s>.*\\S)\\s*$"; "i")) // null) as $m
          | select($m != null)
          | { id, sel: $m.s, reason: ($l[1:] | map(trim) | map(select(. != "")) | join(" ")) } ]
      | .[$answered:]
      | map(select(.id | IN($handled[]) | not))
    end;

# Seconds since epoch from a timestamp such as 2026-12-06T15:33:07.123456+00:00, any offset
def ts_epoch:
  sub("\\.[0-9]+"; "")
  | capture("^(?<t>.*?)(?:Z|(?<sign>[+-])(?<h>[0-9]{2}):(?<m>[0-9]{2}))$")
  | ((.t + "Z") | epoch)
    - (if .sign == null then 0 else (if .sign == "-" then -1 else 1 end) * ((.h | tonumber) * 3600 + (.m | tonumber) * 60) end);

# --- Guard proposals: when an area's guard level should change (guard_areas, guard_suggestions) ---
# The area's level from the guard_areas rows; an area without a row is at self-merge.
def guard_level($areas; $area):
  ([ $areas[] | select(.area == $area) ] | first | .level) // "self-merge";

# { id, at } of each open suggestion the desk no longer shows: its area is already at the suggested
# level, or a guard_areas row of the area is later than the suggestion (carried out or overtaken on
# the desk). `at` is that row's, else now.
def guard_accepted($areas; $suggestions; $now):
  [ $suggestions[] | select(.declined_at == null and .accepted_at == null)
    | . as $s
    | ([ $areas[] | select(.area == $s.area and (.at | ts_epoch) > ($s.at | ts_epoch)) ] | first) as $a
    | select($a != null or guard_level($areas; $s.area) == $s.level)
    | { id: $s.id, at: ($a.at // ($now | todate)) } ];

# [{ area, level, evidence }] for the areas whose guard should change, from the 30-day guard_record.
# Loosen a held area after 5 clean merges, tighten a self-merge area on a revert or a failed health
# check. An area with an open suggestion, or one declined at that level in the last 30 days, waits.
# $closed lists the ids of the suggestions closed in this pass, which no longer block.
def guard_proposals($record; $areas; $suggestions; $closed; $now):
  [ $record[] | select(.area != "other")
      | . as $r
      | guard_level($areas; $r.area) as $level
      | (if $level == "hold" and $r.merged >= 5 and $r.reverts == 0 and $r.health_failed == 0 and $r.reopened == 0
         then "self-merge"
         elif $level == "self-merge" and ($r.reverts > 0 or $r.health_failed > 0) then "hold"
         else null end) as $to
      | select($to != null)
      | select(any($suggestions[]; .area == $r.area
                   and .declined_at == null and .accepted_at == null
                   and (.id as $i | $closed | index($i) == null)) | not)
      | select(any($suggestions[]; .area == $r.area and .level == $to and .declined_at != null
                   and ($now - (.declined_at | ts_epoch)) < 2592000) | not)
      | { area: $r.area, level: $to,
          evidence: {
            text: (if $to == "self-merge"
                   then "loosen \($r.area) to self-merge: \($r.merged) PRs, 0 reverts in 30 days"
                   else "tighten \($r.area) to hold: \($r.reverts) \(if $r.reverts == 1 then "revert" else "reverts" end), \($r.health_failed) failed health \(if $r.health_failed == 1 then "check" else "checks" end) in 30 days"
                   end),
            merged: $r.merged, reverts: $r.reverts, health_failed: $r.health_failed, reopened: $r.reopened } } ];

# The areas (guard_areas) a PR's changed files touch, in guard_areas order; ["other"] when none do.
# A PR counts in every area it touches, and `other` only stands in when nothing matched.
def pr_areas($files):
  hold_matches($files; [ guard_areas[] | .area as $a | .globs[] | { glob: ., reason: $a } ]) as $hits
  | ([ guard_areas[].area ] | map(select(. as $a | any($hits[]; .reason == $a)))) as $found
  | if ($found | length) == 0 then ["other"] else $found end;

# The paths a raw pullRequest node changed, or null when GitHub gave only the first page of files
def pr_files:
  if .files.pageInfo.hasNextPage == true then null
  else [ (.files.nodes // [])[] | .path ] end;

# The ids of a raw pullRequest node's review threads that Copilot opened, resolved or not
def copilot_opened:
  [ (.reviewThreads.nodes // [])[]
    | select((.opener.nodes // [])[0].author.login == copilot_login) | .id ];

# One watch step: notices to send, the merged-ticket write (markMerged), and the entry to store for the ticket.
# Leaving the queue by merging is also a removal event (reason "merged"); that is no notice.
# $in.agentLabel is the ticket's agent label (agent:review when absent or empty). Outside review
# a session still holds the ticket, so only a merge or a close notifies.
# markMerged is null or { close, relabel }: the write for a merged PR's ticket, once per PR, from 5
# minutes to a day after the merge. close: true sets the ticket Done, because Linear didn't close it
# ($in.stateType is the ticket's state.type; absent reads as open), never for a PR found by search
# rather than attached ($in.searched: it may only name the ticket), and relabel: true sets
# agent:review, because it merged outside review. run.sh stores `mergedMarked` (and `relabelled` when it relabelled) in the entry
# after a successful write; an old entry with `relabelled` counts as marked.
# A conflict that reads UNKNOWN keeps the previous value, so the state stays conflicting and
# nothing is sent; a merged or closed PR conflicts with nothing.
# $in.parked is the ticket's parked wait (parked, or null). askCopilot asks run.sh to request
# Copilot; run.sh stores the outcome as the entry's copilotAsked { at, ok, why }, which is kept
# while the PR stays the same, so the request is made once per PR.
# $in.apply is apply_input (null when no Apply list item is pending), $in.left the checklist
# hand-offs (checklist_handoffs) and $in.mergedAt when GitHub merged the PR (may be null). The step
# that first sees the PR merged with pending items snapshots them into entry.apply, with the merge
# commit, and sends no merge notice: run.sh sends one when the list has run (apply_summary). Once
# stored, entry.apply is kept while the PR stays the same, as copilotAsked is.
# $in.title is the PR's title, carried only into own: the events run.sh keeps in own.jsonl.
# $in.reviewPaths is review_paths (the files main's ruleset wants Håkan's review for), stored as is,
# and $in.reviewNeeded is review_needed: true while those files wait for his approval. $in.reviewApproved
# is ruleset_gate's approved: a person approved the head on GitHub. $in.reviewWhy is its verdict,
# so the desk refuses a merge for the same reason before sending it. $now.reviewDismissed and
# $now.anyApprover (pr_state) are stored as booleans: an approval a push made stale, and branch
# protection waiting on any approver.
# $in.before is before_merge_items (the hand-off steps due before the merge; null reads as none). A
# notice may carry `push` (a phone push kind) and `ticket`; run.sh hands them to notify.sh.
# $in.files is the PR's changed paths (pr_files, null when not known yet) and $in.copilotOpened the
# ids of the threads Copilot opened (copilot_opened). The step that first knows a merged PR's areas
# stores them in entry.areas and sends the merge and copilot area events in `area`; later steps keep
# the areas and send none, so each event goes out once.
def step:
  . as $in
  | $in.id as $id | $in.pr as $pr
  | (($in.agentLabel // "") | IN("", "agent:review")) as $review
  | (if $in.prev != null and $in.prev.pr == $pr then $in.prev else { state: "open", removedAt: null } end) as $prev
  | (if $in.now.state | IN("merged", "closed") then false
     elif $in.now.conflicting == null then $prev.conflicting == true
     else $in.now.conflicting end) as $conflicting
  | ($in.now + (if $conflicting then { state: "conflicting" } else {} end)) as $now
  # Only on the step that sees the merge: a list posted after it is never applied
  | ($now.state == "merged" and $prev.state != "merged" and $prev.apply == null
     and (($in.apply.items // []) | length) > 0) as $snap
  | ($prev.autoMerge // null) as $am0
  | (if $prev.areas != null then $prev.areas
     elif $now.state == "merged" and ($in.files | type) == "array" then pr_areas($in.files)
     else null end) as $areas
  | ($review and $now.removedAt != null
     and ($prev.removedAt == null or $now.removedAt > $prev.removedAt)
     and ($now.state != "merged" and $now.state != "closed")
     and (($now.removedReason // "") | ascii_downcase) != "merged") as $removed
  | (if ($now.removedReason // "") == "" then "no reason given"
     else $now.removedReason | ascii_downcase | gsub("_"; " ") end) as $why
  # A PR the watch enqueued once gets one retry when a session can fix the cause: a conflict
  # through the conflict pick, failing checks through the merge-queue pick, both on a new head. Any
  # other reason (the queue cleared, a ruleset, a rollback) and a second removal are Håkan's.
  | ($conflicting or ($why | test("fail|conflict|check|timeout"))) as $fixable
  | ($removed and $am0 != null and ($am0.tries // 0) == 1 and $am0.held == null) as $first
  | ($first and $fixable) as $retry
  | (if $removed | not then []
     elif $retry then [ { level: "info", message: "\($id): PR #\($pr) left the merge queue (\($why)), retrying once" } ]
     elif $first then [ { level: "action", message: "\($id): PR #\($pr) left the merge queue (\($why)), the merge is yours" } ]
     elif $am0 != null and ($am0.tries // 0) >= 2 and $am0.held == null
       then [ { level: "action", message: "\($id): PR #\($pr) left the merge queue again (\($why)), the merge is yours" } ]
     else [ { level: "action", message: "\($id): PR #\($pr) left the merge queue (\($why))" } ] end) as $removal
  | (if $am0 == null then null
     elif $retry then $am0 + { removed: { at: $now.removedAt, reason: $why, oid: ($now.oid // null) } }
     elif $first then $am0 + { held: "merge queue refused: \($why)" }
     elif $removed and ($am0.tries // 0) >= 2 then $am0 + { held: "merge queue refused twice" }
     else $am0 end) as $am
  # The watch's own merge (merge_verdict, computed by the caller as $in.merge): at most two
  # enqueues per PR, never twice on one head, never after a hand-over to Håkan
  | ($in.merge // null) as $mv
  | ($mv != null and ($mv.verdict // "" | startswith("ok ")) and $review and $now.state == "open"
     and ($am == null or (($am.tries // 0) < 2 and $am.held == null and $am.oid != $now.oid))) as $enqueue
  # A PR-ready comment that says it merges on its own, refused for a reason that lasts: told once a head
  | ($mv != null and $mv.claimed == true and $review and ($enqueue | not)
     and ($mv.verdict // "" | startswith("ok ") | not) and ($mv.transient != true)
     and ($am == null or $am.held == null)
     and ($now.state | IN("merged", "closed") | not)
     and $prev.mergeHeld != ($now.oid // "")) as $heldNow
  # Approve now, as the phone reads it (apps/desk view/phone.ts): the one thing holding an open agent:review PR is
  # a review (the ruleset's, or branch protection's any approver), with green checks, no thread, no draft, no
  # conflict, no before-merge hand-off and no other hold. Once per head (entry.approvalPushed), with a phone push
  | (if $review and $mv != null and (($mv.verdict // "") | startswith("ok ") | not) then $mv.verdict else null end) as $mwhy
  | ($now.review == "APPROVED" or $in.reviewApproved == true) as $approvedHeld
  | ("needs Håkan's approval on GitHub") as $rulesetHeld
  | ($review and $now.state == "open" and $now.draft != true and $conflicting == false
     and $now.mergeable != "UNKNOWN" and $now.ci == "SUCCESS" and $now.threads == 0
     and ($now.reviewDismissed != true) and ($approvedHeld | not)
     and (($in.reviewWhy // null) | . == null or startswith($rulesetHeld))
     and ($mwhy == null or ($mwhy | startswith($rulesetHeld)))
     and (($in.before // []) | length) == 0
     and ($am == null or $am.held == null)
     and ((($in.reviewNeeded == true) and ($in.reviewApproved != true)) or ($now.anyApprover == true))
     and ($now.oid // "") != "" and $prev.approvalPushed != $now.oid) as $approvalNow
  # The merged-ticket write, once per PR: 5 minutes to a day after the merge, so a deploy doesn't
  # rewrite every old merged ticket
  | (($now.mergedAt // $prev.mergedAt // null)) as $mergeTime
  | (if $now.state == "merged" and $mergeTime != null
        and (($in.at | epoch) - ($mergeTime | epoch)) >= 300
        and (($in.at | epoch) - ($mergeTime | epoch)) <= 86400
        and $prev.mergedMarked != true and $prev.relabelled != true
     then { close: ((($in.stateType // "") | IN("completed", "canceled", "duplicate") | not) and $in.searched != true),
            relabel: ($review | not) }
     else null end) as $markMerged
  | (if $snap or $now.state == $prev.state then []
     elif $now.state == "failing" then
       (if ($removal | length) > 0 or ($review | not) then [] else [ { level: "action", message: "\($id): PR #\($pr) has failing checks" } ] end)
     elif $now.state == "conflicting" then
       (if ($removal | length) > 0 or ($review | not) then [] else [ { level: "action", message: "\($id): PR #\($pr) conflicts with main" } ] end)
     elif $now.state == "merged" then
       (if ($in.handoffs | length) > 0
        then [ { level: "action", message: "\($id) merged: hand-offs left: \($in.handoffs | join("; "))" } ]
        else [ { level: "info", message: "\($id): PR #\($pr) merged" } ] end)
     elif $now.state == "closed" then [ { level: "info", message: "\($id): PR #\($pr) closed without merging" } ]
     else [] end) as $change
  | (if $heldNow then [ { level: "action", message: "\($id): PR #\($pr) held: \($mv.verdict)" } ] else [] end) as $held
  # What the watch did on its own, for own_actions: a PR it enqueued first seen merged, its removal
  # from the queue, and a claimed merge it held. Each event_id is the same on a repeated step.
  # A merge after the watch handed it to Håkan (held) is his, not the queue's
  | ((if $now.state == "merged" and $prev.state != "merged" and ($am0.tries // 0) >= 1 and $am0.held == null
      then [ { event_id: "merge:\($id):\($pr):merged", result: "merged", reason: null } ] else [] end)
     + (if $removed and $am0 != null
        then [ { event_id: "merge:\($id):\($pr):left:\($now.removedAt)", result: "left-queue",
                 reason: (if $retry then "\($why), retrying once" else $why end) } ] else [] end)
     + (if $heldNow
        then [ { event_id: "merge:\($id):\($pr):held:\($now.oid // "")", result: "held", reason: $mv.verdict } ]
        else [] end)
     | map({ kind: "merge", ticket: $id, pr: $pr, title: ($in.title // null), target: null, at: $in.at } + .)) as $own
  | (if $approvalNow
     then [ { level: "action", message: "\($id): PR \($pr) needs your approval", push: "approval", ticket: $id } ]
     else [] end) as $approval
  | {
      notices: ($removal + $change + $held + $approval),
      own: $own,
      markMerged: $markMerged,
      # run.sh enqueues with the node id and head oid of the verdict. On success the entry's
      # autoMerge stands; on failure run.sh stores autoMergeFailed instead, so that head is not tried again.
      enqueue: $enqueue,
      # Outside review only a merge or a close is stored, so a check that failed or a removal
      # from the merge queue still notifies once the ticket reaches review. conflicting, ci,
      # copilot and threads are stored whatever the label, so the queue view sees them.
      entry: ({ pr: $pr,
                state: (if $review or ($now.state | IN("merged", "closed")) then $now.state else $prev.state end),
                removedAt: (if $review then $now.removedAt // $prev.removedAt else $prev.removedAt end),
                unresolved: ($now.unresolved // 0), copilotThreads: ($now.copilotThreads // 0),
                conflicting: $conflicting,
                draft: ($now.draft // false), mergeable: ($now.mergeable // null),
                ci: ($now.ci // null), copilot: ($now.copilot // "none"), threads: ($now.threads // 0),
                mergeStateStatus: ($now.mergeStateStatus // null), oid: ($now.oid // null),
                mergedAt: ($now.mergedAt // $prev.mergedAt // null),
                mergeCommit: ($now.mergeCommit // $prev.mergeCommit // null), at: $in.at,
                mergeWhy: (if $review and $mv != null and (($mv.verdict // "") | startswith("ok ") | not) then $mv.verdict else null end),
                mergeTransient: (if $review and $mv != null and (($mv.verdict // "") | startswith("ok ") | not) then $mv.transient == true else null end),
                review: ($now.review // null),
                reviewDismissed: ($now.reviewDismissed == true), anyApprover: ($now.anyApprover == true),
                reviewPaths: ($in.reviewPaths // null),
                reviewNeeded: ($in.reviewNeeded == true), reviewApproved: ($in.reviewApproved == true),
                reviewWhy: ($in.reviewWhy // null) }
              + (if $prev.relabelled == true then { relabelled: true } else {} end)
              + (if $prev.mergedMarked == true or $prev.relabelled == true then { mergedMarked: true } else {} end)
              + (if $prev.copilotAsked != null then { copilotAsked: $prev.copilotAsked } else {} end)
              + (if $snap then
                   { apply: { commentId: $in.apply.commentId, mergedAt: ($in.mergedAt // null),
                              sha: ($now.mergeCommit // null), at: $in.at, left: ($in.left // []),
                              items: $in.apply.items, invalid: null, done: false } }
                 elif $prev.apply != null then { apply: $prev.apply }
                 else {} end)
              + (if $enqueue then { autoMerge: (($am // {}) + { at: $in.at, tries: (($am.tries // 0) + 1), oid: $now.oid })
                                                | del(.removed, .failed) }
                 elif $am != null then { autoMerge: $am } else {} end)
              + (if $areas != null then { areas: $areas } else {} end)
              + (if $prev.deploy != null then { deploy: $prev.deploy } else {} end)
              + (if $prev.live != null then { live: $prev.live } else {} end)
              + (if $prev.revert != null then { revert: $prev.revert } else {} end)
              + (if $heldNow then { mergeHeld: ($now.oid // "") }
                 elif $prev.mergeHeld != null then { mergeHeld: $prev.mergeHeld } else {} end)
              + (if $approvalNow then { approvalPushed: $now.oid }
                 elif $prev.approvalPushed != null then { approvalPushed: $prev.approvalPushed } else {} end)),
      autoMergeFailed: (if $enqueue then (($am // { tries: 0 }) + { at: $in.at, oid: $now.oid, failed: true }) else null end),
      # Area events (the cloud's area_events), once, on the step that first knows the PR's areas
      area: (if $areas != null and $prev.areas == null
             then [ { event_id: "merge:\($id):\($pr)", kind: "merge", ticket: $id, pr: $pr, areas: $areas,
                      detail: { self: (($am0.tries // 0) >= 1 and $am0.held == null) }, at: ($now.mergedAt // $prev.mergedAt // $in.at) } ]
                  + [ ($in.copilotOpened // [])[]
                      | { event_id: "copilot:\(.)", kind: "copilot", ticket: $id, pr: $pr, areas: $areas,
                          detail: { thread: . }, at: ($now.mergedAt // $prev.mergedAt // $in.at) } ]
             else [] end)
    }
  # The scheduler asks Copilot once per PR, while the ticket is parked on Copilot for this open PR
  # and nobody has asked yet: GitHub's automatic review skips a PR the app opened
  | .askCopilot = ($in.parked.wait == "copilot" and $in.parked.pr == $pr
                   and ($in.now.state | IN("merged", "closed") | not)
                   and ($in.now.copilot // "none") == "none" and .entry.copilotAsked == null);

# The scheduler's verdict on a desk restart, rollback or gate command, from the `cdwr --dry-run --json`
# envelope it just ran (run.sh desk_platform_check): `ok`, else why not. $args is the command's args
# as the desk sent them: restart and rollback `{tenant, app, sha}` (sha null when the desk showed none), gate
# `{tenant, action}`. The dry run reads the live state, so a refusal means it changed since.
def platform_verdict($kind; $args):
  (.plan.json // null) as $j
  | if .ok != true then "the dry run failed: \((.error.message // "no reason") | tostring | .[0:120])"
    elif $j == null then "the dry run carried no state"
    elif $j.environment != "production" then "not a production target"
    elif $kind == "restart" then
      ($j.machines // []) as $m
      | ([ $m[] | .sha | select(. != null) ] | unique) as $shas
      | if $j.app != $args.app then "the dry run read \($j.app), not \($args.app)"
        elif ($m | length) == 0 then "\($args.app) has no machines"
        elif $args.sha == null then "ok"
        elif any($shas[]; . as $s | $s | startswith($args.sha) or ($args.sha | startswith($s)) | not)
          then "\($args.app) runs \($shas | map(.[0:7]) | join(", ")) now, not \($args.sha[0:7])"
        else "ok" end
    # A rollback needs the commit the desk showed still running: a machine with no commit has been
    # rolled back since (the rollback empties GIT_SHA). One that already runs a rollback is refused,
    # since another would redeploy the image it rolled back from.
    elif $kind == "rollback" then
      ($j.machines // []) as $m
      | ([ $m[] | .sha | select(. != null) ] | unique) as $shas
      | if $j.app != $args.app then "the dry run read \($j.app), not \($args.app)"
        elif ($m | length) == 0 then "\($args.app) has no machines"
        elif ($j.previous.image // "") == "" then "\($args.app) has no earlier release"
        elif $j.rolledBack != false then "\($args.app) is already rolled back; re-run its newest production deploy to undo it"
        elif ($j.previous.image | sub("@sha256:.*$"; "")) as $p | any($m[]; (.image // "") == $p)
          then "\($args.app) already runs \($j.previous.image)"
        elif $args.sha == null then "ok"
        elif ($shas | length) == 0 or ($m | any(.sha == null))
          then "\($args.app) runs no known commit now, not \($args.sha[0:7])"
        elif any($shas[]; . as $s | $s | startswith($args.sha) or ($args.sha | startswith($s)) | not)
          then "\($args.app) runs \($shas | map(.[0:7]) | join(", ")) now, not \($args.sha[0:7])"
        else "ok" end
    elif $kind == "gate" then
      ($j.apps // []) as $a
      | [ $a[] | select(.onFly != "unreachable") ] as $live
      | [ $a[] | select((.flyError // "") != "") ] as $failed
      | if $j.tenant != $args.tenant then "the dry run read \($j.tenant), not \($args.tenant)"
        elif ($a | length) == 0 then "Infisical lists no app for \($args.tenant)"
        # Which side failed: Infisical listed apps, but Fly refused to read them
        elif ($live | length) == 0 and ($failed | length) > 0 then
          "Fly refused \($failed[0].flyApp): \($failed[0].flyError)"
          + (if ($failed | length) > 1 then " (+\(($failed | length) - 1) more)" else "" end)
          | if length > 160 then .[0:159] + "…" else . end
        elif ($live | length) == 0 then "\($args.tenant) has no deployed app"
        elif $args.action == "close" and all($live[]; .onFly == "set") and all($a[]; .inInfisical)
          then "already closed"
        elif $args.action == "open" and all($live[]; .onFly != "set") and all($a[]; .inInfisical | not)
          then "already open"
        elif ($args.action | IN("open", "close") | not) then "unknown action"
        else "ok" end
    else "unknown kind" end;

# The scheduler's verdict on one Apply list item, from the `cdwr --dry-run --json` envelope it just
# ran for it (run.sh): `ok`, else why not. $item is { kind, args }. The first three checks are
# platform_verdict's; the secret kinds read their own environment and folder. scale answers `already <n>` when the app runs that many machines: a success
# run.sh ticks without applying. supabase-migration's `already applied` is a refusal.
def apply_verdict($item):
  (.plan.json // null) as $j
  | ($item.args // []) as $a
  | if .ok != true then "the dry run failed: \((.error.message // "no reason") | tostring | .[0:120])"
    # A secret command with nothing to change ends with `nothing` and no plan: that is its tick
    elif $j == null and ($item.kind | startswith("secret-")) and ((.nothing // "") | strings | startswith("already "))
      then .nothing
    elif $j == null then "the dry run carried no state"
    elif ($item.kind | startswith("secret-") | not) and $j.environment != "production" then "not a production target"
    elif $item.kind | startswith("secret-") then
      if $j.environment != $a[0] then "the dry run read \($j.environment), not \($a[0])"
      elif $j.folder != $a[1] then "the dry run read \($j.folder), not \($a[1])"
      elif $item.kind == "secret-copy" then
        if $j.from != $a[2] then "the dry run read \($j.from), not \($a[2])"
        elif $j.to != $a[3] then "the dry run read \($j.to), not \($a[3])"
        elif $j.state == "absent" then "ok"
        elif $j.state == "same" then "already copied"
        elif $j.state == "different" then "\($a[3]) at \($a[1]) already holds another value"
        else "the dry run carried no state" end
      elif $item.kind == "secret-rewrite" then
        if $j.key != $a[2] then "the dry run read \($j.key), not \($a[2])"
        elif $j.shape.passwordKept != true then "the rewrite would change the password"
        elif $j.state == "same" then "already rewritten"
        elif $j.state == "absent" then "\($a[2]) is absent at \($a[1])"
        elif $j.state == "different" then "ok"
        else "the dry run carried no state" end
      elif $item.kind == "secret-set" then
        if $j.key != $a[2] then "the dry run read \($j.key), not \($a[2])"
        elif $j.value != $a[3] then "the dry run read another value"
        elif $j.state == "same" then "already set"
        elif $j.state == "absent" or $j.state == "different" then "ok"
        else "the dry run carried no state" end
      else "unknown kind" end
    elif $item.kind == "restart" then
      if $j.app != $a[0] then "the dry run read \($j.app), not \($a[0])"
      elif (($j.machines // []) | length) == 0 then "\($a[0]) has no machines"
      else "ok" end
    elif $item.kind == "scale" then
      if $j.app != $a[0] then "the dry run read \($j.app), not \($a[0])"
      elif $j.count == (($a[1] | tonumber?) // null) then "already \($j.count)"
      else "ok" end
    elif $item.kind == "deploy-workflow" then
      if $j.app != $a[0] then "the dry run read \($j.app), not \($a[0])"
      else "ok" end
    elif $item.kind == "supabase-migration" then
      if $j.file != $a[0] then "the dry run read \($j.file), not \($a[0])"
      elif $j.applied == true then "already applied"
      elif $j.dryRun != "ok" then "the dry run did not pass"
      else "ok" end
    elif $item.kind == "supabase-function" then
      if $j.name != $a[0] then "the dry run read \($j.name), not \($a[0])"
      else "ok" end
    else "unknown kind" end;

# A PR-ready comment body with the first Apply list item line whose spec is $spec, unchecked and
# without an outcome (or with a refused one, a retry's) rewritten to `<indent and bullet> [x] <spec> · <outcome>` (`[ ]` when $ticked
# is false). Every other byte stays; unchanged when no line matches.
def apply_mark($spec; $outcome; $ticked):
  . as $body
  | ($body | split("\n")) as $lines
  | ([ apply_block_indexes($lines)[]
       | select(apply_parse($lines[.]) | .spec == $spec and (.checked | not)
                and (.outcome == null or (.outcome | startswith("refused")))) ]
     | first) as $i
  | if $i == null then $body
    else
      ($lines[$i] | capture("^(?<p>\\s*[-*]) \\[ \\] ")) as $m
      | $lines | .[$i] = "\($m.p) [\(if $ticked then "x" else " " end)] \($spec) · \($outcome)"
      | join("\n")
    end;

# The notice for an Apply list that has run, from the watch entry's `apply` ({ items, left, invalid,
# … }): { level, message }. An invalid list names why nothing ran; a refused item names where it
# stopped, what was applied before it and what is left for the person; otherwise the applied items
# are listed, with their outcome when it says `already …`.
def apply_summary($id):
  (.items // []) as $items
  | (.left // []) as $left
  | ([ $items[] | select(.status == "applied")
       | .spec + (if (.outcome // "") | startswith("already") then " (\(.outcome))" else "" end) ]) as $applied
  | ([ $items[] | select(.status == "refused") ] | first) as $r
  | if .invalid != null then
      { level: "action", message: "\($id): apply list not applied: \(.invalid)" }
    elif $r != null then
      { level: "action",
        message: ("\($id): apply list stopped at \($r.spec): \(($r.outcome // "") | sub("^refused: "; ""))"
                  + (if ($applied | length) > 0 then "; applied \($applied | join(", "))" else "" end)
                  + (if ($left | length) > 0 then "; left for you: \($left | join("; "))" else "" end)) }
    else
      { level: (if ($left | length) > 0 then "action" else "info" end),
        message: ("\($id) merged: applied \($applied | join(", "))"
                  + (if ($left | length) > 0 then "; left for you: \($left | join("; "))" else "; nothing left for you" end)) }
    end;

# The description with its first "**Next:** " line saying the PR merged at $when (ISO time) and
# what is handed off; the line is appended when there is none
def merged_next($when; $items):
  ($when | capture("^(?<d>[0-9]{4}-[0-9]{2}-[0-9]{2})T(?<hm>[0-9]{2}:[0-9]{2})")) as $t
  | ("**Next:** merged \($t.d) \($t.hm)Z; "
     + (if ($items | length) > 0 then "hand-off: \($items | join("; "))" else "no hand-offs" end)) as $line
  | (. // "" | rtrimstr("\n")) as $d
  | ($d | split("\n")) as $lines
  | ([ range(0; $lines | length) | select($lines[.] | startswith("**Next:** ")) ] | first) as $i
  | if $i != null then $lines | .[$i] = $line | join("\n")
    elif $d == "" then $line
    else $d + "\n\n" + $line
    end;

# --- Renovate PRs: a broken one becomes queue work (watch_renovate in run.sh) ---

# One step over Renovate's open PRs. Input: { prs, tickets, prev, at }: prs from `gh pr list --json
# number,title,url,headRefOid,mergeable,statusCheckRollup,commits`, tickets the `renovate`-labelled
# Linear issues with their attachments, prev the last renovate.json. Output: { state, notices }, the
# new renovate.json (one entry per open PR, keyed by its number) and the info notices to send.
# A PR is `tended` once a ticket carries it as an attachment, and is never offered again. Else
# `conflicting` when it conflicts with main and carries a commit not by Renovate (Renovate rebases
# its own unmodified branches), `failing` when a check failed, `fine` otherwise. Such a conflict
# beats failing checks, as in pr_state; an unmodified one is left to Renovate, unless its checks
# fail too. UNKNOWN mergeability keeps the previous value. A null prev (no renovate.json yet)
# sends no notices: the first run would announce every PR already broken.
def renovate_step:
  . as $in
  | ($in.prev == null) as $first
  | ($in.prev // {} | if type == "object" then . else {} end) as $prev
  | ([ ($in.tickets // [])[] | .identifier as $id
       | (.attachments.nodes // [])[] | (.url | pull_number) as $n | select($n != null)
       | { key: ($n | tostring), value: $id } ] | from_entries) as $tended
  | [ ($in.prs // [])[]
      | (.number | tostring) as $k
      | ($prev[$k] // {}) as $p
      | ([ (.statusCheckRollup // [])[]
           | select((.conclusion // "" | IN("FAILURE", "TIMED_OUT", "STARTUP_FAILURE"))
                    or (.state // "" | IN("FAILURE", "ERROR"))) ] | length > 0) as $failing
      | (any((.commits // [])[];
             [ (.authors // [])[] | (.login // ""), (.name // ""), (.email // "") ]
             | any(test("renovate"; "i")) | not)) as $modified
      | (if .mergeable == "CONFLICTING" then true elif .mergeable == "MERGEABLE" then false
         else $p.conflicting == true end) as $conflicting
      # A ticket once seen keeps tending its PR: past the query's page it would drop out
      | ($tended[$k] // $p.ticket // null) as $ticket
      | (if $ticket != null then "tended"
         elif $conflicting and $modified then "conflicting"
         elif $failing then "failing"
         else "fine" end) as $state
      | { pr: .number, title: (.title // ""), url: (.url // null), sha: (.headRefOid // null),
          state: $state, ticket: $ticket, modified: $modified, conflicting: $conflicting,
          at: (if $p.state == $state and $p.sha == .headRefOid then ($p.at // $in.at) else $in.at end),
          was: ($p.state // null) } ] as $entries
  | {
      state: ($entries | map({ key: (.pr | tostring), value: del(.was) }) | from_entries),
      notices: [ $entries[] | select($first | not) | select(.state != .was and (.state | IN("failing", "conflicting")))
                 | { level: "info",
                     message: "Renovate PR #\(.pr) \(if .state == "failing" then "has failing checks" else "conflicts with main" end): \(.title)" } ]
    };

# Keep only the watched tickets in the state object
def prune($ids): (. // {}) | with_entries(select(.key as $k | $ids | index($k) != null));

# --- Attended-session pick: what an interactive /work-queue session would take next ---
# Input is an array of Linear issue nodes; mirrors "What to take next" and "The limit" in the skill.

# { id, at } from the first "**Claim:** <id> · <path> · <time>" line of the description, else null.
# The first " · <time>" after the path counts; a note after it is tolerated.
def claim:
  [ (.description // "") | split("\n")[]
    | capture("^\\s*\\*\\*Claim:\\*\\* (?<id>.+?) · (?<path>.+?) · (?<at>[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z)(\\s.*)?$") ]
  | first
  | if . == null then null else { id, at: (.at | epoch) } end;

# { resolved, outcome, at } for a parked issue. $waits maps identifier to { state, reviewed, rollup, oid,
# mergedAt, closedAt, reviewedAt, checkedAt }; a missing entry is pending. `at` is when the wait
# resolved, in epoch seconds, or null when the time can't be read. A PR that merged or closed ends the wait whatever it waited for.
# Copilot answers within 20 minutes or not at all, counted from the scheduler's request when the
# watch entry ($watch) holds one that GitHub took for this PR, else from `since`; CI checks that
# haven't finished on the named commit within an hour resolve as a timeout, so no ticket stays
# parked for good.
def copilot_asked($watch):
  parked as $p
  | ($watch[.identifier] // {}) as $e
  | if $p != null and $e.pr == $p.pr then $e.copilotAsked // null else null end;

def wait_at: if . == null then null else try epoch catch null end;

# A time before the park (an earlier round's review or checks) is the park's own time
def wait_state($now; $waits; $watch):
  parked as $p
  | ($waits[.identifier] // {}) as $w
  | copilot_asked($watch) as $asked
  | if $w.state == "MERGED" then { resolved: true, outcome: "merged", at: ($w.mergedAt | wait_at) }
    elif $w.state == "CLOSED" then { resolved: true, outcome: "closed", at: ($w.closedAt | wait_at) }
    elif $p.wait == "copilot" then
      (if $asked.ok == true then ($asked.at | epoch) else $p.since end) as $from
      | if $w.reviewed == true then { resolved: true, outcome: "reviewed", at: ($w.reviewedAt | wait_at) }
        elif ($now - $from) >= 1200 then { resolved: true, outcome: "no review", at: ($from + 1200) }
        else { resolved: false, outcome: null, at: null }
        end
    else
      ($p.sha != null and (($w.oid // "") | startswith($p.sha))) as $head
      | if $head and $w.rollup == "SUCCESS" then { resolved: true, outcome: "success", at: ($w.checkedAt | wait_at) }
        elif $head and ($w.rollup == "FAILURE" or $w.rollup == "ERROR") then { resolved: true, outcome: "failure", at: ($w.checkedAt | wait_at) }
        elif ($now - $p.since) >= 3600 then { resolved: true, outcome: "timeout", at: ($p.since + 3600) }
        else { resolved: false, outcome: null, at: null }
        end
    end
  | if .at != null and $p.since != null then .at = ([.at, $p.since] | max) else . end;
def wait_state($now; $waits): wait_state($now; $waits; {});

# True when the ticket belongs to another repo
def other_repo:
  [ (.labels.nodes // [])[].name ] | any(. == "nx-plugins" or . == "enjinex");

# An issue's `blocks` inverse relations, as the blocking issues
def blockers:
  [ (.inverseRelations.nodes // [])[] | select(.type == "blocks") | .issue ];

# The state types Linear closes a ticket with: Done, Canceled and Duplicate. Only `completed` is
# Done; a closed ticket is not a merged one
def closed_types: ["completed", "canceled", "duplicate"];

# True for a closed ticket; one whose state can't be read counts as open
def is_closed: (.state.type // "") | IN(closed_types[]);

def is_open: is_closed | not;

# The name a comment gives a closed ticket's state
def state_word:
  { completed: "Done", canceled: "Canceled", duplicate: "Duplicate" }[.state.type // ""] // "closed";

# The blockers not Done, Canceled or Duplicate; one that can't be read counts as open
def open_blockers:
  [ blockers[] | select(is_open) ];

# True when an open issue blocks this one
def blocked: open_blockers | length > 0;

# True when the report asks Håkan first: a line `**Ask me before implementing**`, or a heading or
# bold line starting "Open question". Such a ticket keeps the plan gate, and a split part is listed
# for him to label rather than labelled.
def asks_first:
  any(report[]; trim | test("^\\*\\*ask me before implementing\\b"; "i")
                       or test("^(#+\\s*|\\*\\*)open questions?\\b"; "i"));

# True when the queue's own `**Agent: labelled ready**` comment is on the ticket: label_parts
# labelled it once, whichever host did
def labelled_by_queue: any((.comments.nodes // [])[]; agent_kind("**Agent: labelled ready**"));

# True for a written plan not yet started: a Status table whose rows are all Planned
def plan_unstarted:
  status_rows as $r
  | ($r | length) > 0 and all($r[]; .status | test("^planned\\b"; "i"));

# The newest history entry that adds the label $name, or null. Linear lists history newest first,
# so the first page holds it
def label_added($name):
  [ (.history.nodes // [])[] | select(any((.addedLabels // [])[]; .name == $name)) ]
  | sort_by(.createdAt) | last;

# True when the queue's agent:ready entry $h is a Yes on the desk: the queue's own user added it and
# the newest comment at or before it is the queue's `**Agent: accepted on the desk**`, which run.sh
# `idea_pass` posts right before the label. That Yes is Håkan's approval, so the label counts as his;
# any other label the queue adds to a new ticket stays refused, and so does any on a ticket that is not
# an `agent-idea`, the only kind the desk decides. A ticket filed ready from the desk chat counts the
# same way, with no `agent-idea`: the queue created it, and the comment is `chat_pass`'s ready marker,
# posted within 10 minutes of the ticket. A ticket filed not ready gets another marker, and a marker
# added to a ticket later is not its filing, so neither counts. `refine_pass` posts the same marker
# with the refinement's action (`cancel (`, `merge (`, `re-parent (`) and adds no label, so that one
# never counts either. `ready_pass` (the desk's Ready on the Not ready deck) posts
# `**Agent: made ready on the desk**` right before the label, on any ticket: no `agent-idea` needed.
def accepted_on_desk($h):
  . as $t
  | $h != null and ($h.actor | type) == "object" and $h.actor.id == agent_user_id
  and (($h.createdAt | epoch) as $at
       | [ ($t.comments.nodes // [])[] | select((.createdAt | epoch) <= $at) ] | sort_by(.createdAt) | last
       | . != null
         and ((agent_kind("**Agent: accepted on the desk**")
               and ((.body // "") | trim | test("^\\*\\*Agent: accepted on the desk\\*\\* (cancel|merge|re-parent) \\(") | not)
               and any(($t.labels.nodes // [])[]; .name == "agent-idea"))
              or agent_kind("**Agent: made ready on the desk**")
              or (agent_kind("**Agent: filed ready from the desk chat**")
                  and ($t.creator.id // null) == agent_user_id
                  and ($t.createdAt | type) == "string"
                  and (.createdAt | epoch) - ($t.createdAt | epoch) <= 600)));

# --- Refinement drafts (COD-1238): only daily.sh draft_run and desk.sh draft_pass call these. They are no
# part of `attended`, `queue_view`, `labels_to_clear`, the limit or the audit, and the drafted
# ticket carries no agent label, so the queue never counts it as its own ---

# draft_check($in): the draft run's out file (the input) checked against what it was asked
# ($in: {ticket, action}). {ok: true, draft: {description}} for a rewrite, {ok: true, draft:
# {parts: [{title, description}]}} for a split of 2–6 parts, else {ok: false, why}. A description
# that carries the queue's own plan, status or claim lines is refused: those are the queue's. So is
# one with a collapsible section (a line starting `>>>` or `+++`) or a Status table.
def draft_check($in):
  def desc_ok: type == "string" and length > 0 and length <= 20000
    and (test("(^|\\n)## Plan\\s*(\\n|$)|\\*\\*Claim:\\*\\*|\\*\\*Next:\\*\\*") | not);
  # Why a description that passed desc_ok is refused, else null
  def desc_why:
    if test("(^|\\n)(>>>|\\+\\+\\+)") then "the draft has a collapsible section"
    elif test("(^|\\n)\\s*\\|\\s*step\\s*\\|"; "i") then "the draft has a Status table"
    else null end;
  if type != "object" then { ok: false, why: "the draft is not an object" }
  elif .ticket != $in.ticket then { ok: false, why: "the draft names another ticket" }
  elif .action != $in.action then { ok: false, why: "the draft is for another action" }
  elif .action == "rewrite" then
    if (.description | desc_ok | not) then { ok: false, why: "bad draft description" }
    elif (.description | desc_why) != null then { ok: false, why: (.description | desc_why) }
    else { ok: true, draft: { description } } end
  elif .action == "split" then
    if (.parts | type) != "array" or (.parts | length) < 2 or (.parts | length) > 6 then
      { ok: false, why: "a split takes 2 to 6 parts" }
    elif all(.parts[]; type == "object"
        and (.title | type == "string" and length > 0 and length <= 200 and (test("\\n") | not))
        and (.description | desc_ok)) then
      ([ .parts[].description | desc_why | select(. != null) ] | first) as $why
      | if $why != null then { ok: false, why: $why }
        else { ok: true, draft: { parts: [ .parts[] | { title, description } ] } } end
    else { ok: false, why: "bad draft part" } end
  else { ok: false, why: "bad action" } end;

# draft_reply($since): Håkan's reply to a draft posted at $since, from an issue node's comments.
# The newest comment after it by a person (a user that is not the queue and not an app; an
# integration's comment has no user) decides: `yes`, `ok`, `go` or 👍 alone (trimmed, any case, a
# trailing . or !) is {reply: "yes"}; `no`, `drop` or `cancel` alone is {reply: "no"}; any other
# text is {reply: "correction", text}; none is {reply: "wait"}
def draft_reply($since):
  ($since | sub("\\+00(:00)?$"; "Z") | epoch) as $s
  | ([ (.comments.nodes // [])[]
       | select((.createdAt | epoch) > $s and (.user | type) == "object" and (.user.id // null) != null
           and (is_agent | not) and ((.user.app // false) != true)) ]
     | sort_by(.createdAt) | last) as $c
  | if $c == null then { reply: "wait" }
    elif ($c.body // "" | trim | ascii_downcase | test("^(yes|ok|go|👍)[.!]*$")) then { reply: "yes" }
    elif ($c.body // "" | trim | ascii_downcase | test("^(no|drop|cancel)[.!]*$")) then { reply: "no" }
    else { reply: "correction", text: ($c.body // "" | trim) } end;

# True when an app added the ticket's agent:ready: the newest history entry adding it has an app
# user as its actor, the queue's own or any other integration. Only Håkan makes a ticket ready, with
# one exception: the queue's own label on a sub-issue that carries its `**Agent: labelled ready**`
# comment, with or without blockers, and asks nothing first (run.sh `label_parts`). Not split_ready: a blocker reopened or
# relinked after the part was labelled would refuse it. No such entry in the page read counts as his: a guard that hides real
# work is worse than one that misses.
def ready_by_app:
  label_added("agent:ready") as $h
  | $h != null and ($h.actor.app == true or $h.actor.id == agent_user_id)
    and (($h.actor.id == agent_user_id and .parent != null and labelled_by_queue and (asks_first | not)) | not)
    and (accepted_on_desk($h) | not);

# The newest history entry adding the label $name when a person made it, else null: not an app, not
# the queue's own user. No entry, or an actor the page doesn't show, is null.
def label_by_person($name):
  label_added($name) as $h
  | if $h != null and ($h.actor | type) == "object" and $h.actor.app != true and $h.actor.id != agent_user_id
    then $h else null end;

# True when a person added the ticket's agent:ready, as the history shows, or the queue added it for
# his Yes on the desk (`accepted_on_desk`): stricter than `ready_by_app | not`, which also lets
# through a missing entry and the queue's split-part label
def ready_by_hakan:
  label_by_person("agent:ready") != null or accepted_on_desk(label_added("agent:ready"));

# True for an `**Agent: plan approved**` comment of the current round: posted after the newest
# agent:ready label, or any one when the history read has none. An approval from an earlier round
# never validates a later label, while a swap retried long after its comment still counts.
def approved_this_round:
  (label_added("agent:ready") | if . == null then 0 else (.createdAt | epoch) end) as $at
  | any((.comments.nodes // [])[]; agent_kind("**Agent: plan approved**") and (.createdAt | epoch) >= $at);

# True when an app added the ticket's agent:planned. Håkan's label counts, and so does the queue's
# own when its `**Agent: plan approved**` comment belongs to this round; any other app's is
# refused. No such entry in the page read counts as his, as for ready_by_app.
def planned_by_app:
  label_added("agent:planned") as $h
  | $h != null and ($h.actor.app == true or $h.actor.id == agent_user_id)
    and (($h.actor.id == agent_user_id and approved_this_round) | not);

# When the split this part belongs to was approved, as epoch seconds, else null; read on the parent
# node. The approval is the agent's newest plan comment being `**Agent: plan approved**` with no
# person's comment after it (a reply stops it), or a person's newest agent:planned that is newer than
# the newest plan comment (a re-plan's new gate supersedes an older label). A comment or history page
# cut short, or a missing field, is not approved.
def parent_approved_at:
  if (.comments.pageInfo.hasNextPage // false) or (.history.pageInfo.hasNextPage // false) then null
  else
    ([ (.comments.nodes // [])[]
       | select((.createdAt | type) == "string"
                and (agent_kind("**Agent: plan approved**") or agent_kind("**Agent: plan ready**"))) ]
     | sort_by(.createdAt) | last) as $n
    | label_by_person("agent:planned") as $h
    | ([ (if $n != null and ($n.body | trim | startswith("**Agent: plan approved**"))
             and (any((.comments.nodes // [])[];
                      # A person: an integration's or deleted user's comment answers nothing
                      is_agent == false and (.user.id // null) != null and .user.app != true
                      and (.createdAt | type) == "string"
                      and (.createdAt | epoch) > ($n.createdAt | epoch)) | not)
          then $n.createdAt | epoch else null end),
         (if $h != null and ($h.createdAt | type) == "string"
             and ($n == null or ($h.createdAt | epoch) > ($n.createdAt | epoch))
          then $h.createdAt | epoch else null end) ]
       | map(select(. != null)) | max)
  end;

# True when the split this part belongs to is approved
def parent_approved: parent_approved_at != null;

# True for a blocker that was ever agent work: an agent label now, any sub-issue (a split parent,
# whose split removed its label), or a comment starting `**Agent` (`agentComments`, filtered on the
# server; a cleared label leaves `**Agent: label cleared**`). The prefix alone, not the author:
# older agent comments were posted through Håkan's account. A draft and a dismissal on the desk
# (`dismiss_pass`) are no agent work: the ticket was never worked.
def agent_work:
  agent_label != null
  or ((.children.nodes // []) | length) > 0
  or any((.agentComments.nodes // [])[]; agent_prefixed
         and ((.body // "") | trim | (startswith("**Agent: draft") or startswith("**Agent: dismissed on the desk**")) | not));

# True for an open sub-issue whose split is ready for it: not started, this repo, and every blocker
# done. With blockers, at least one of them is agent work. Without, the parent's split is approved
# and the queue itself created the part around that approval. Whether it carries an agent label is left to the caller.
def split_ready:
  blockers as $b
  | .parent != null
    # A closed parent is an abandoned split
    and (.parent | is_open)
    and (.state.type | IN("backlog", "unstarted", "triage"))
    and (other_repo | not)
    # A blocker set cut short could hide one still open: not listed rather than wrongly listed
    and (.inverseRelations.pageInfo.hasNextPage // false | not)
    and all($b[]; is_closed)
    and (if ($b | length) > 0
         then any($b[]; agent_work)
         # Parts are made right around the approval; a follow-up filed later is not part of it
         else (((.parent | parent_approved_at) as $t
                | $t != null and (.creator.id // null) == agent_user_id
                  and ((.createdAt // null) | type) == "string"
                  and ((.createdAt | epoch) as $c | $c >= $t - 3600 and $c <= $t + 86400)))
         end);

# A split part the scheduler labels agent:ready itself (run.sh `label_parts`): no agent label yet,
# never labelled by the queue before, and nothing in its report asks Håkan first
def parts_to_label: split_ready and agent_label == null and (labelled_by_queue | not) and (asks_first | not);

# A split part listed for Håkan to label: no agent label, and its report asks him first
def to_label: split_ready and agent_label == null and asks_first;

# True for an approved plan that waits for an implementing run: an open, unblocked agent:planned
# ticket whose label is Håkan's or the queue's. The plan itself is not checked: a run that finds
# none plans first.
def planned:
  agent_label == "agent:planned" and is_open and (blocked | not) and (planned_by_app | not);

# True for an agent:ready ticket with a written plan not yet started, whose label Håkan set and
# whose report asks nothing first: his label approves the plan, and the scheduler swaps it for
# agent:planned (run.sh `promote_plans`)
def to_promote:
  agent_label == "agent:ready" and is_open and (other_repo | not)
  and plan_unstarted and ready_by_hakan and (asks_first | not);

# True for an agent:ready ticket with a Status table the queue will not promote: no plan-only run
# takes it and no ready pick offers it, so the audit names it (`plan-unapproved`)
def plan_unapproved:
  agent_label == "agent:ready" and is_open and (other_repo | not)
  and (status_rows | length) > 0 and (to_promote | not) and (ready_by_app | not);

# [{ id, identifier, comment }] for each ticket to promote; comment is null once its approval
# comment landed, so a failed swap is tried again without a second comment
def promote_list:
  [ (.data.issues.nodes // [])[]
    | select(((.team.key // "COD") == "COD") and to_promote)
    | { id, identifier,
        comment: (if approved_this_round then null
                  else "**Agent: plan approved** agent:ready on a written plan counts as approval. An implementing run takes it next." end) } ];

# The `gate:<kind>` tag of a gate comment body, right after its `**Agent needs input**` marker on
# the first line, else null
def gate_tag:
  first((trim | split("\n")[0] // "" | trim | capture("^\\*\\*Agent needs input\\*\\*\\s*`gate:(?<k>[a-z]+)`") | .k), null);

# True when the newest comment is not the agent's, or is the scheduler's `**Agent: reran on the
# desk**` reply after a `gate:rerun` gate: a desk Rerun is Håkan's answer 1 (run.sh rerun_answer_pass)
def answered:
  ((.comments.nodes // []) | sort_by(.createdAt)) as $cs
  | ($cs | last) as $c
  | $c != null
    and (($c | is_agent | not)
         or ($c | agent_kind("**Agent: reran on the desk**")
             and (([ $cs[] | select(agent_kind("**Agent needs input**")) ] | last) as $g
                  | $g != null and ($g.body | gate_tag) == "rerun")));

# The comment a desk Rerun's answer replies to (run.sh rerun_answer_pass): for an open
# agent:needs-input ticket whose newest gate is the agent's `gate:rerun` and is not answered yet, the
# id of that gate's thread (its parent when the gate is itself a reply), else null. With $before (the
# time the Rerun was applied), a gate posted after it is not the one the Rerun answered: null
def rerun_answer_parent($before):
  if agent_label == "agent:needs-input" and is_open and (answered | not) then
    ([ (.comments.nodes // [])[] | select(agent_kind("**Agent needs input**")) ] | sort_by(.createdAt) | last) as $g
    | if $g != null and ($g.body | gate_tag) == "rerun" and ($before == null or $g.createdAt <= $before)
      then ($g.parent.id // $g.id) else null end
  else null end;
def rerun_answer_parent: rerun_answer_parent(null);

# The line a gate comment body says on its own: the text after its `**Agent …**` marker on the same
# line, else its first line after the marker line, without markdown, at most 140 characters
def gate_line:
  (split("\n") | map(trim) | map(select(. != ""))) as $l
  | ($l[0] // "" | sub("^\\*\\*Agent[^*]*\\*\\*[ :—\\-]*"; "")) as $inline
  | (if $inline != "" then $inline else ($l[1] // "") end)
  | gsub("[*`]"; "") | sub("^[#>\\-\\s]+"; "") | trim | .[0:140]
  | if . == "" then "see the ticket" else . end;

# The gates a phone push is due for, from the queue's issue nodes: [{ ticket, key, text }] for each
# open agent:needs-input ticket whose newest comment is the agent's own `**Agent needs input**` or
# `**Agent: plan ready**`, so still unanswered. key is that comment's id (its createdAt without one),
# so a new gate on the same ticket is a new key; text is the gate_line.
def parked_pushes:
  [ .[]
    | select(agent_label == "agent:needs-input" and is_open)
    | ((.comments.nodes // []) | sort_by(.createdAt) | last) as $c
    | select($c != null and ($c | agent_kind("**Agent needs input**") or agent_kind("**Agent: plan ready**")))
    | { ticket: .identifier, key: ($c.id // $c.createdAt), text: ($c.body | gate_line) } ]
  | sort_by(.ticket);

# True when a human commented after the newest PR-ready or review-addressed comment, or review
# threads are unresolved.
# Only while the PR is open: once the watch has seen it merged or closed there is nothing to address.
def review_comment:
  ((.comments.nodes // [])
   | map(select(agent_kind("**Agent: PR ready**") or agent_kind("**Agent: review addressed**")))
   | sort_by(.createdAt) | last) as $ready
  | $ready != null
    and any((.comments.nodes // [])[]; (is_agent | not) and (.createdAt | epoch) > ($ready.createdAt | epoch));

def review_feedback($watch):
  ($watch[.identifier].state // "open") as $pr
  | ($pr != "merged" and $pr != "closed")
    and (review_comment or (($watch[.identifier].unresolved // 0) > 0));

# "Copilot review" when Copilot's threads are the only review feedback, else null
def review_feedback_detail($watch):
  ($watch[.identifier] // {}) as $w
  | if (review_comment | not) and ($w.copilotThreads // 0) > 0 and ($w.copilotThreads // 0) == ($w.unresolved // 0)
    then "Copilot review" else null end;

# The merge rule (hold_globs through merge_verdict, run.sh watch_prs) lives in guard.jq.

# deploy_state and builds_state get runs cut by run.sh deploy_of to id, path, event, created_at,
# status, conclusion, name and html_url: a field read here that the cut drops reads as null.

# The settled outcome of the production deploy after a self-merge, from the Fly Deployment push
# runs for the merge commit and the annotations of that run's jobs: success, failure, skipped (the
# deploy guard's "is older than" warning, COD-845), superseded (cancelled: the push concurrency
# group cancels a pending run when a newer merge queues, and that run deploys this code too; a job
# cut off by timeout-minutes is cancelled too, and its annotation makes it a failure), else
# pending, or unknown 3 hours after the merge
def deploy_state($runs; $notes; $mergedAt; $now):
  ([ ($runs.workflow_runs // [])[] ] | sort_by(.created_at // "") | last) as $r
  | if $r == null or $r.status != "completed" then
      (if $mergedAt != null and ($now - ($mergedAt | epoch)) > 10800 then "unknown" else "pending" end)
    elif $r.conclusion == "cancelled" then
      (if any(($notes // [])[]; (.message // "") | test("exceeded the maximum execution time"))
       then "failure" else "superseded" end)
    elif ($r.conclusion // "") | IN("failure", "timed_out", "startup_failure") then "failure"
    elif any(($notes // [])[]; (.annotation_level // "") == "warning" and ((.message // "") | test("is older than")))
      then "skipped"
    elif $r.conclusion == "success" then "success"
    else "unknown" end;

# The image builds among the push workflows on the merge commit (`*-image.yml`; CI and E2E on main
# are not part of a deploy): the newest run of each workflow; cancelled and skipped runs count for
# nothing
def build_runs($runs):
  [ ($runs.workflow_runs // [])[] | select((.path // "") | endswith("-image.yml")) ]
  | group_by(.path) | map(sort_by(.created_at // "") | last)
  | map(select(((.conclusion // "") | IN("cancelled", "skipped")) | not));

# The paths of the image builds on the merge commit that finished without success, for
# deploy-watch.sh later_builds to look up
def failed_build_paths($runs):
  [ build_runs($runs)[] | select(.status == "completed" and .conclusion != "success") | .path ] | unique;

# The image builds' outcome: failure when one finished without success (action_required and stale
# too), else pending while one runs, else success. failed and pending name the runs with their
# urls, sorted by name. $later (deploy-watch.sh later_builds) maps a failed run's path to a later
# push run of that workflow on main that contains the merge commit, { state, sha, url }: a green one
# supersedes the failure, as a cancelled Fly Deployment is superseded by the run that deploys this
# code too, and goes into superseded with `by` its short sha; a running one turns the failure
# pending, with its url and `by`. superseded is only there when it has an entry
def builds_state($runs; $later):
  build_runs($runs) as $kept
  | [ $kept[] | select(.status == "completed" and .conclusion != "success")
      | (($later // {})[.path] // null) as $l
      | if ($l.state // "") == "success" then { kind: "superseded", name, url: .html_url, by: ($l.sha // "")[0:7] }
        elif ($l.state // "") == "pending" then { kind: "pending", name, url: ($l.url // .html_url), by: ($l.sha // "")[0:7] }
        else { kind: "failed", name, url: .html_url } end ] as $done
  | ([ $done[] | select(.kind == "failed") | del(.kind) ] | unique_by(.name)) as $failed
  | ([ $done[] | select(.kind == "superseded") | del(.kind) ] | unique_by(.name)) as $superseded
  | ([ ($kept[] | select(.status != "completed") | { name, url: .html_url }),
       ($done[] | select(.kind == "pending") | del(.kind)) ] | unique_by(.name)) as $pending
  | { state: (if ($failed | length) > 0 then "failure"
              elif ($pending | length) > 0 then "pending"
              else "success" end),
      failed: $failed,
      pending: $pending }
    + (if ($superseded | length) > 0 then { superseded: $superseded } else {} end);

def builds_state($runs): builds_state($runs; {});

# The settled outcome of a self-merge: a failed build is a failure, and a failed or skipped deploy
# is never masked by a pending build; else a pending deploy or build stays pending, or unknown 3
# hours after the merge, else the deploy's own state
def merge_state($deploy; $builds; $mergedAt; $now):
  if $builds.state == "failure" then "failure"
  elif $deploy | IN("failure", "skipped") then $deploy
  elif $deploy == "pending" or $builds.state == "pending" then
    (if $mergedAt != null and ($now - ($mergedAt | epoch)) > 10800 then "unknown" else "pending" end)
  else $deploy end;

# True for a watch entry whose PR the watch enqueued at least once; a refused enqueue is no try
def self_merged: (.autoMerge.tries // 0) >= 1;

# True for a watch entry whose settled failure or unknown read_deploy reads again, since a re-run
# of the merge commit's runs may have gone green: up to 7 days after the merge, at most every 10
# minutes from the last read (checkedAt, else the read that settled it). A skipped deploy is not:
# a re-run is skipped by the deploy guard again
def deploy_recheck($now):
  self_merged and .state == "merged" and .mergeCommit != null
  and ((.deploy.state // "") | IN("failure", "unknown"))
  and .mergedAt != null and ($now - (.mergedAt | epoch)) <= 604800
  and ((.deploy.checkedAt // .deploy.at) as $last
       | $last == null or ($now - ($last | epoch)) >= 600);

# True for a merged watch entry whose merge commit is not yet read live everywhere: run.sh live_read
# runs `cdwr agent deployed` for it, up to 7 days after the merge, at most every 10 minutes from the
# last read (live.at), until every target reads live or not affected (live.done). A done read from
# the first 30 minutes after the merge is read again: a run GitHub had not listed yet reads as not
# affected
def live_due($now):
  .state == "merged" and .mergeCommit != null and .mergedAt != null
  and ($now - (.mergedAt | epoch)) <= 604800
  and (.live == null
       or ((.live.done != true
            or (((.live.at // "1970-01-01T00:00:00Z") | epoch) - (.mergedAt | epoch)) < 1800)
           and ($now - ((.live.at // "1970-01-01T00:00:00Z") | epoch)) >= 600));

# True for a watch entry whose deploy settled on success or failure (a failed one can leave a
# half-swapped app) and whose apps were not yet probed: run.sh deploy_followup reads the health of
# the apps that run the merge commit once. A re-read that recovers keeps the health it had
def health_due:
  self_merged and .state == "merged" and .mergeCommit != null
  and ((.deploy.state // "") | IN("success", "failure"))
  # An unread read (a Fly error, the deadline) is tried on two more runs
  and ((.deploy.health // null) == null
       or (.deploy.health.state == "unread" and (.deploy.health.tries // 1) < 3));

# True while the Sentry issues first seen in the merge commit's release are read: each tick for
# the hour after the health read, unless Sentry is not configured
def sentry_due($now):
  self_merged and .state == "merged" and .mergeCommit != null
  and (.deploy.health.at // null) != null
  and (.deploy.sentry // null) != "not configured"
  and ($now - (.deploy.health.at | epoch)) <= 3600;

# True for a watch entry whose health read failed and that has no revert yet: one per merge commit
def revert_due:
  (.deploy.health.state // "") == "failed" and (.revert // null) == null;

# True for a revert PR the watch opened and has not enqueued, merged or seen closed
def revert_open:
  (.revert.pr // null) != null and (.revert.autoMerge // null) == null
  and ((.revert.state // "open") == "open");

# --- What the queue did on its own (own_actions), as the review lists it ---

# An own result that went wrong or waits on Håkan; OWN_TROUBLE in @codeware/shared/util/agent-review
# holds the same list for the desk
def own_trouble: IN("left-queue", "held", "refused", "failure", "skipped", "unknown", "rolled-back", "stuck");

# A timestamp as "20 Nov", from its first 19 characters read as UTC; null when it doesn't parse
def own_day: (.[0:19] + "Z" | epoch? // null) | if . == null then null else strftime("%d %b") | ltrimstr("0") end;

# The daily notice from a stored reviews row: the counts of what the queue did on its own since the
# review before, up to five items that went wrong or wait on Håkan, and where to read the rest
def own_notice($desk):
  (if $desk == "" then "See the desk." else "See \($desk)" end) as $see
  | .own as $o
  | if $o == null then "Review stored, but what the queue did on its own was not read. \($see)"
    else (($o.since // "" | own_day) // "the review before") as $day
    | if ($o.items | length) == 0 then "Nothing on its own since \($day). \($see)"
      else
        ([ $o.items[]
           | if .kind == "merge" and .result == "merged" then "merged"
             elif .kind == "apply" and .result == "applied" then "applied"
             elif .kind == "deploy" and .result == "success" then "deployed"
             elif .kind == "self-deploy" and .result == "ok" then "self-deployed"
             else .result end ]
         | group_by(.) | map("\(length) \(.[0])") | join(", ")) as $counts
        | [ $o.items[] | select(.result | own_trouble) ] as $bad
        | ([ $bad[0:5][]
             | "\(.ticket // .target // "the agent") \(.kind) \(.result)\(if .reason then " (\(.reason[0:80]))" else "" end)" ]
           + (if ($bad | length) > 5 then [ "\(($bad | length) - 5) more" ] else [] end)) as $named
        | "On its own since \($day): \($counts)."
          + (if ($named | length) > 0 then " Needs a look: \($named | join("; "))." else "" end)
          + " \($see)"
      end
    end;

# True while a ticket that merged on its own keeps agent:review for its deploy, so it stays
# watched: up to 3 hours while the deploy is not read, and until Håkan clears the label once it
# failed, was skipped or never settled (the self-merge-deploy gap), or a re-run goes green
# (deploy_recheck)
def deploy_hold($now; $watch):
  (($watch // {})[.identifier] // {}) as $w
  | ($w.deploy.state // "pending") as $s
  | ($w | self_merged) and $w.state == "merged"
    and (($s | IN("failure", "skipped", "unknown"))
         # A failed health check holds until Håkan clears it, and the hour of Sentry reads runs out
         # unless Sentry is not configured
         or (($w.deploy.health.state // "") == "failed")
         or (($w.deploy.health.at // null) != null and ($now - ($w.deploy.health.at | epoch)) <= 3600
             and ($w.deploy.sentry // null) != "not configured")
         or ($s == "pending" and ($w.mergedAt == null or ($now - ($w.mergedAt | epoch)) <= 10800)));

# The merge-queue pick: a PR the watch enqueued once left the queue without a conflict, on the
# head it left with; a new head (the fix) clears it
def merge_queue_failed($watch):
  (($watch // {})[.identifier] // {}) as $w
  | agent_label == "agent:review" and is_open
    and $w.autoMerge.removed != null and ($w.autoMerge.tries // 0) == 1 and $w.autoMerge.held == null
    and $w.conflicting != true and (($w.state // "open") | IN("merged", "closed") | not)
    and $w.autoMerge.removed.oid != null and $w.autoMerge.removed.oid == $w.oid;

# --- Requests: what the agent asks Håkan to do, in a comment the desk reads ---
# A `**Agent: request**` comment lists its items under a `Requests:` line, `- [ ] <kind> <args> · <reason>`.
# Kinds: `label COD-n agent:x`, `attend COD-n`, `do <text>`. A person answers a `do` with `done` or
# `done: <n or text>` as the first line of a comment.

# The first line of a comment, trimmed
def first_line: (.body // "") | trim | split("\n")[0] | trim;

# True for a person's `done` / `done: ...` reply: it answers a request, so it is no merged-ticket comment
def done_reply: (is_agent | not) and (first_line | test("^done(:|$)"; "i"));

# True for a person's single-line `done` reply on a ticket with an earlier request comment, given the
# ticket's comments: only then is it a request answer and no merged-ticket comment
def done_answer($cs):
  . as $c
  | done_reply and (($c.body // "" | trim | contains("\n")) | not)
    and any($cs[]; agent_kind("**Agent: request**") and (.createdAt | epoch) < ($c.createdAt | epoch));

# The items of a request comment body: the `- [ ]` / `- [x]` lines after the `Requests:` line, up to the
# first line that is not an item (blank lines are skipped). Each is { n, ticked, kind, target, label,
# text, action, reason, readable }; an item of an unknown kind or with malformed args is not readable.
def request_items:
  split("\n") as $lines
  | ([ range(0; $lines | length) | select($lines[.] | trim | ascii_downcase == "requests:") ] | first) as $i
  | if $i == null then []
    else
      ( reduce $lines[$i + 1:][] as $l ({ items: [], stop: false };
          if .stop then .
          elif ($l | test("^\\s*$")) then .
          elif ($l | test("^\\s*[-*] \\[[ xX]\\] ")) then .items += [ $l ]
          else .stop = true
          end)
        | .items )
      | to_entries
      | map(
          .key as $k
          | (.value | capture("^\\s*[-*] \\[(?<box>[ xX])\\] (?<t>.*)$")) as $m
          | ($m.t | trim) as $t
          | ($t | capture("^(?<a>.*?) · (?<r>.*)$"; "s")? // { a: $t, r: null }) as $sp
          # Linear stores a ticket id it links as `[COD-1](https://linear.app/…)`: read it as the bare id
          | ($sp.a | trim | gsub("\\[(?<id>COD-[0-9]+)\\]\\([^)]*\\)"; "\(.id)")) as $action
          | ($sp.r | if . == null then null else trim | if . == "" then null else . end end) as $reason
          | ($action
             | if test("^label COD-[0-9]+ agent:[a-z-]+$") then capture("^label (?<target>COD-[0-9]+) (?<label>agent:[a-z-]+)$") + { kind: "label", text: null }
               elif test("^attend COD-[0-9]+$") then capture("^attend (?<target>COD-[0-9]+)$") + { kind: "attend", label: null, text: null }
               elif test("^do .+") then { kind: "do", target: null, label: null, text: (sub("^do\\s+"; "") | trim) }
               else { kind: null, target: null, label: null, text: null } end) as $p
          | { n: ($k + 1), ticked: ($m.box != " "), kind: $p.kind, target: $p.target, label: $p["label"],
              text: $p.text, action: $action, reason: $reason, readable: ($p.kind != null) })
    end;

# The open request items of the tickets in $wide (the tree read, comments included), as
# [{ ticket, title, at, why, items: [{ n, kind, target, label, action, reason, at }] }], one entry a
# ticket, its open items from all its request comments in comment order; `at` and `why` are the newest
# request comment's with open items, an item's `n` and `at` its own comment's. Oldest entry first.
# An item is cleared when ticked; a `label` one when its target carries the label, is being worked or
# in review, or is closed (a target outside $wide stays open); an `attend` one when its target is
# claimed and working, in review or closed; a `do` one by a later person's reply, `done` (all earlier
# requests' `do` items) or `done: <n or text>` (that item of the newest request before it). A closed
# ticket's requests are all cleared. Unreadable items are left out; the audit flags them.
def requests($now; $wide):
  (($wide // []) | map({ key: .identifier, value: . }) | from_entries) as $by
  | [ ($wide // [])[]
      | select((other_repo | not) and is_open)
      | . as $t
      | ((.comments.nodes // []) | sort_by(.createdAt)) as $cs
      | [ $cs[] | select(done_reply) ] as $replies
      | [ $cs[] | select(agent_kind("**Agent: request**")) ] as $reqs
      | [ $reqs[]
      | . as $r
      | ($r.createdAt | epoch) as $at
      | ($r.body // "" | request_items) as $items
      | [ $items[]
          | select(.readable and (.ticked | not))
          | . as $i
          | select(
              (if .kind == "label" then
                 ($by[.target] // null) as $g
                 | $g != null
                   and (($g | [ (.labels.nodes // [])[].name ] | any(.[]; . == $i["label"] or . == "agent:planned" or . == "agent:working" or . == "agent:review"))
                        or ($g | is_open | not))
               elif .kind == "attend" then
                 ($by[.target] // null) as $g
                 | $g != null
                   and ((($g | agent_label) == "agent:working" and ($g | claim) != null)
                        or ($g | agent_label) == "agent:review"
                        or ($g | is_open | not))
               else
                 any($replies[]; ((.createdAt | epoch) > $at)
                   and ((first_line | sub("^done:?\\s*"; ""; "i") | trim) as $a
                   | if $a == "" then true
                     else
                       # `done: <n or text>` answers the newest request before the reply
                       (.createdAt | epoch) as $rt
                       | ([ $reqs[] | select((.createdAt | epoch) < $rt) ] | last | .createdAt) == $r.createdAt
                         and (if $a | test("^[0-9]+$") then ($a | tonumber) == $i.n
                              else $i.text | ascii_downcase | contains($a | ascii_downcase) end)
                     end))
               end) | not)
          | { n, kind, target, label, action, reason, at: $r.createdAt } ] as $open
      | select(($open | length) > 0)
      | { at: $r.createdAt,
          why: ($r.body | trim | split("\n")[0] | sub("^\\*\\*Agent: request\\*\\*\\s*"; "") | trim),
          items: $open } ] as $groups
      | select(($groups | length) > 0)
      | { ticket: $t.identifier, title: ($t.title // null), at: $groups[-1].at, why: $groups[-1].why,
          items: [ $groups[].items[] ] } ]
  | sort_by(.at | epoch);

# True for the agent's housekeeping comment, which answers nobody: a clean-up or merge-check run may
# post one between a person's comment and its answer
def housekeeping:
  any(agent_kind("**Agent: label cleared**", "**Agent: closed**", "**Agent: took over**",
                 "**Agent: checks**"); .);

# The oldest unanswered reply to the hand-offs: in the thread of the node's PR-ready comment, by a
# person, no `drop:` reply (drop_replies answers those) and no `done` reply, with no agent answer
# after it anywhere on the ticket (housekeeping and drop answers aside; the session answers with a
# top-level `**Agent: suggestion**`, so a top-level agent comment counts). { id, at, text } or null.
def handoff_reply:
  pr_ready_comment as $c
  | if $c == null then null
    else
      ((.comments.nodes // []) | sort_by(.createdAt)) as $cs
      | [ $cs[]
          | select((.parent // {}).id != null and (.parent // {}).id == $c.id)
          | select((is_agent or agent_prefixed) | not)
          | select((first_line | test("^drop:\\s*\\S"; "i")) | not)
          | select(done_reply | not)
          | . as $r
          | select(any($cs[]; is_agent and (housekeeping | not)
                              and (agent_kind("**Agent: dropped**") or agent_kind("**Agent: not dropped**") | not)
                              and (.createdAt | epoch) > ($r.createdAt | epoch)) | not)
          | { id, at: .createdAt, text: first_line } ]
      | first
    end;

# True for a merged ticket with a comment the agent hasn't answered: Done, the agent's work (a
# PR-ready comment or agent:review), and the newest comment, housekeeping aside, not the agent's
# and newer than the merge, so a "merging" note or a gate answer before it is no pick. A first
# comment, a yes and a correction read alike; the session tells them apart from its own last reply.
# A reply in the PR-ready thread that nothing answered (handoff_reply) counts too, whatever its age
# against the merge: a person may write it before closing the ticket.
# An open ticket is never one, so nothing here is listed twice.
def merged_comment:
  .state.type == "completed" and .completedAt != null
  and (agent_label == "agent:review"
       or any((.comments.nodes // [])[]; agent_kind("**Agent: PR ready**")))
  and ((((.comments.nodes // []) | sort_by(.createdAt)) as $cs
        | ([ $cs[] | select(housekeeping | not) ] | last) as $c
        | $c != null and ($c | is_agent | not)
          and ($c.createdAt | epoch) > (.completedAt | epoch) and ($c | done_answer($cs) | not))
       or handoff_reply != null);

# True for a merged ticket with checks left for the agent: Done within 14 days, unchecked items under
# its PR-ready comment's "After the merge, the agent checks:", every hand-off ticked or dropped (a
# deploy among them comes first), and 15 minutes past the merge, so the deploy it starts has landed.
# An `**Agent: checks**` after the merge ends it, even when its checklist edit failed.
def merge_checks_due($now):
  .state.type == "completed" and .completedAt != null
  and ($now - (.completedAt | epoch)) >= 900 and ($now - (.completedAt | epoch)) <= 14 * 86400
  and (handoffs | length) == 0 and (merge_checks | length) > 0
  and ((.completedAt | epoch) as $merged
       | any((.comments.nodes // [])[]; agent_kind("**Agent: checks**") and (.createdAt | epoch) > $merged)
       | not);

# Sort key for ready tickets: status, then priority (none last), then oldest first
def queue_order:
  [ ({ started: 0, unstarted: 1, backlog: 2, triage: 3 }[.state.type] // 4),
    (if .priority == 0 then 5 else .priority end),
    .createdAt ];

# --- Parent close: the scheduler's second Linear write (run.sh `close_parents`) ---

# True for an open parent whose agent split finished: this team and repo, no agent label of its
# own (a split clears it, so one there means a session, a question or new work holds it), a
# complete page of sub-issues all Done, Canceled or Duplicate, at least one Done and at least one
# agent work. A split whose sub-issues were all canceled or duplicates stays for Håkan.
def parent_to_close:
  (.children.nodes // []) as $c
  | is_open
    and ((.team.key // "COD") == "COD")
    and (other_repo | not)
    and agent_label == null
    and ($c | length) > 0
    # A page cut short could hide a sub-issue still open
    and (.children.pageInfo.hasNextPage // false | not)
    and all($c[]; is_closed)
    and any($c[]; .state.type == "completed")
    and any($c[]; agent_work);

# The number at the end of an identifier, for sorting
def id_num: ((capture("(?<n>[0-9]+)$").n | tonumber) // 0);

# The comment that goes with the close, sub-issues in number order
def close_comment:
  "**Agent: closed** all sub-issues are closed: "
  + ([ .children.nodes
       | sort_by(.identifier | id_num)[]
       | "\(.identifier) (\(state_word))" ]
     | join(", "))
  + ".";

# The state a parent closes to, from the team's states: the completed one named Done, else the
# first completed one by position; null when there is none
def done_state:
  [ .[] | select(.type == "completed") ] | sort_by(.position // 0) as $s
  | ([ $s[] | select(.name == "Done") ] + $s) | first | .id // null;

# From the PARENTS response (closed sub-issues with their parents): { state, parents: [{ id,
# identifier, comment }] }, each parent once. $closed lists the parents the scheduler closed before:
# one reopened since is Håkan's, never closed again.
def parents_to_close($closed):
  { state: ((.data.teams.nodes[0].states.nodes // []) | done_state),
    parents: ([ (.data.issues.nodes // [])[].parent | select(. != null) ]
              | unique_by(.identifier)
              | map(select(.identifier as $i | ($closed | index($i)) == null)
                    | select(parent_to_close)
                    | { id, identifier, comment: close_comment })) };

# --- Label clear: the scheduler's write after the parent close (run.sh `clear_labels`) ---

# The agent labels a closed ticket keeps for no reason, as { labels, what }, else null: agent:ready,
# agent:planned, agent:working or agent:needs-input on a Done ticket, agent:review on a Done one
# with a PR-ready comment, no hand-offs left and no deploy hold, and any agent label on a Canceled
# or Duplicate one. The audit's label-on-closed gap and labels_to_clear both read it, so the gap
# and the clear never disagree. `what` is the gap's wording after the identifier.
def closed_label($now; $watch):
  [ (.labels.nodes // [])[].name | select(startswith("agent:")) ] as $labels
  | if (.state.type // "") == "completed" then
      [ $labels[] | select(IN("agent:ready", "agent:planned", "agent:working", "agent:needs-input")) ] as $early
      | (any($labels[]; . == "agent:review")
         and any((.comments.nodes // [])[]; agent_kind("**Agent: PR ready**"))
         and (handoffs | length) == 0 and (deploy_hold($now; $watch) | not)) as $review
      | if ($early | length) > 0
        then { labels: ($early + (if $review then ["agent:review"] else [] end)),
               what: "is Done but still \(agent_label)" }
        elif $review then { labels: ["agent:review"], what: "is Done with agent:review and no hand-offs left" }
        else null end
    elif is_closed and ($labels | length) > 0
    then { labels: $labels, what: "is \(state_word) but still \($labels | join(", "))" }
    else null end;

# From the CLOSED_LABELLED response (closed tickets with an agent label): [{ id, identifier, labels,
# remove, comment }] for each ticket closed_label names, less the exceptions. A blocker cleared here
# still counts as agent work for split_ready through its `**Agent: label cleared**` comment.
# agent:review stays while a comment page cut short could
# hide a newer PR-ready comment, on a Canceled or Duplicate ticket (the watch drops those, so it
# can't tell whether the PR is open), and on a ticket Done within 7 days that this host's watch.json
# doesn't hold, since another host's watch may hold its deploy: those stay gaps for Håkan. `remove`
# is the label ids, so every other label stays. With $fresh false (this run's watch failed, so
# watch.json may be stale) agent:review stays everywhere, since its deploy hold can't be read.
def labels_to_clear($now; $watch; $fresh):
  [ (.data.issues.nodes // [])[]
    | select(((.team.key // "COD") == "COD") and (other_repo | not) and is_closed)
    | closed_label($now; $watch) as $c
    | select($c != null)
    | (.identifier as $id | ($watch // {}) | has($id)) as $watched
    | (($fresh | not)
       or (.comments.pageInfo.hasNextPage // false)
       or .state.type != "completed"
       or (($watched | not) and .completedAt != null
           and ($now - (.completedAt | epoch)) <= 604800)) as $keep_review
    | [ $c.labels[] | select(. != "agent:review" or ($keep_review | not)) ] as $names
    | select(($names | length) > 0)
    | { id, identifier, labels: $names,
        remove: [ (.labels.nodes // [])[] | select(.name as $x | any($names[]; . == $x)) | .id ],
        comment: ("**Agent: label cleared** \($names | join(", ")) (the ticket is \(state_word)"
          + (if $names == ["agent:review"] then " with no hand-offs left" else "" end) + ").") } ];
def labels_to_clear($now; $watch): labels_to_clear($now; $watch; true);

# --- Part labels: the scheduler's third Linear write (run.sh `label_parts`) ---

# The comment that goes with the label, blockers in number order
def label_comment:
  if (blockers | length) == 0
  then "**Agent: labelled ready** \(.parent.identifier)'s split is approved and nothing blocks this part."
  else
    "**Agent: labelled ready** every blocker is closed: "
    + ([ blockers | sort_by(.identifier | id_num)[]
         | "\(.identifier) (\(state_word))" ]
       | join(", "))
    + "."
  end;

# From the PARTS response (open sub-issues with their reports and blockers): [{ id, identifier,
# comment }] for each split part to label agent:ready. $labelled lists the parts the scheduler
# labelled before: one unlabelled since is Håkan's, never labelled again.
def parts_to_label_list($labelled):
  [ (.data.issues.nodes // [])[]
    | select(.identifier as $i | ($labelled | index($i)) == null)
    | select(((.team.key // "COD") == "COD") and parts_to_label)
    | { id, identifier, comment: label_comment,
        reason: (if (blockers | length) == 0 then "\(.parent.identifier)'s split is approved"
                 else "every blocker is closed" end) } ];

# [{ id, identifier, comment }] for each part this host labelled whose comment never landed: it
# still carries agent:ready but not the queue's comment, which ready_by_app needs to take it
def parts_to_comment_list($labelled):
  [ (.data.issues.nodes // [])[]
    | select(.identifier as $i | ($labelled | index($i)) != null)
    | select(((.team.key // "COD") == "COD") and is_open and agent_label == "agent:ready"
             and (labelled_by_queue | not))
    | { id, identifier, comment: label_comment } ];

# What waits on Håkan after implementation: open reviews count toward the limit; hand-off
# tickets completed within 14 days are listed but don't count
def limit_used($now; $limit):
  [ .[] | select(agent_label == "agent:review") ] as $reviews
  | [ $reviews[] | select(is_open) | .identifier ] as $open
  | [ $reviews[]
      | select(.state.type == "completed" and .completedAt != null
               and ($now - (.completedAt | epoch)) <= 14 * 86400
               and (handoffs | length) > 0)
      | .identifier ] as $hand
  | { used: ($open | length), open: $open, handoffs: $hand };

# True when a claim's holder is known dead: a session file this host reads says ended (run.sh marks
# a local one whose process is gone), and no live session carries the id. A holder this host can't
# see keeps the 2-hour rule. Input is a claim, or null
def holder_dead($session):
  . as $c
  | $c != null and ($c.id // "") != ""
    and any(($session.ended // [])[]; (.id // "") | startswith($c.id))
    and (any(([ $session.id, ($session.sessions // [])[].id ] + ($session.others // []))[];
             (. // "") | startswith($c.id)) | not);

# True when the dead holder ran on this host, which alone saw it die: its scheduler takes the ticket
# over, rather than leave it to a polling session elsewhere that still sees a live claim
def holder_here($session):
  . as $c
  | holder_dead($session)
    and any(($session.ended // [])[]; .local == true and ((.id // "") | startswith($c.id)));

# True when wait.sh's own session ($session.self, set by wait.sh only) sees a ticket another session
# holds: not the session's own ticket, and a claim that isn't this session's, under 2 hours old or
# naming a live session in $session.others. The scheduler passes no self, so implement launches
# still see the ticket
def held_elsewhere($now; $session):
  claim as $c
  | ($session.self == true) and $c != null
    and ((.identifier | IN((($session.tickets // [ $session.ticket ]) | map(select(. != null)))[])) | not)
    and ((($session.id // "") | startswith($c.id)) | not)
    and ($c | holder_dead($session) | not)
    and (($now - $c.at) < 7200 or any(($session.others // [])[]; startswith($c.id)));

# The plan-only run's pick over run.sh's plan query nodes: { ticket, held }. Candidates are the ready
# tickets in queue order; one a live session names, or with any claim line, is listed in `held` with
# `by`. Any claim, however old: run.sh never writes a second line beside it (`claim` reads the first)
def plan_pick($now; $session; $other):
  (($session.tickets // [ $session.ticket ]) | map(select(. != null))) as $mine
  | [ .[]
      | select((status_rows | length) == 0)
      | select((.labels.nodes | map(.name | IN($other[])) | any) | not)
      | select(blocked | not) ]
  | sort_by(queue_order)
  | map(. as $i | claim as $c
        | { ticket: $i.identifier,
            by: (if ($i.identifier | IN($mine[]))
                 then ((($session.sessions // []) | map(select(.ticket == $i.identifier)) | first | .id) // $session.id)
                 elif $c != null then $c.id
                 else null end) }) as $c
  | { ticket: (([ $c[] | select(.by == null) ] | first | .ticket) // null),
      held: [ $c[] | select(.by != null) ] };

# The whole queue: { at, limit, session, next, held, blocked, refused, parked, renovate, table }.
# `next` is every actionable item in the order the skill takes them, then every ready or approved
# ticket an open blocker holds, in queue order, each with `waitsFor: {kind: "blocker", tickets}`: the
# pick-up order, which the pick never reaches, since a waiting item cannot start. `held` is what the
# limit keeps from starting; `blocked` is each answered plan not yet started that waits on its open
# blockers; `refused` is each ready ticket whose agent:ready the app added, never started; `parked` is every ticket waiting on a PR check or Copilot; `renovate` is every Renovate PR that is
# broken or tended; `table` is what waits on Håkan: before and after implementation, and sub-issues
# ready to label. $session comes from session_state, or null. $waits comes from waits.sh, keyed by
# identifier. $renovate is renovate.json (renovate_step's state); an untended broken PR is a `next`
# item `PR <n>` after merged comments, new work that the limit holds like a ready ticket. A merged
# ticket with checks left is a `merge checks` item after merged comments, which the limit never
# holds; an agent:planned ticket is a `plan approved` item before Renovate PRs, held like a ready
# ticket. `table.label` lists only the split parts whose report asks Håkan first.
def queue_view($now; $limit; $watch; $session; $waits; $renovate):
  map(select(other_repo | not)) as $all
  | ($all | limit_used($now; $limit)) as $lu0
  | ([ $all[] | select((agent_label == "agent:working" or agent_label == "agent:review")
                       and is_open and parked != null)
       | . + { park: parked, ws: wait_state($now; $waits; $watch), asked: copilot_asked($watch) } ]
     | sort_by(.park.since)) as $park
  | ($park | map(.identifier)) as $parkIds
  | (($session.tickets // [ $session.ticket ]) | map(select(. != null))) as $sessionTickets
  | ([ $park[] | select(agent_label == "agent:working") ]) as $parkWorking
  # A parked working ticket holds a slot like an open review
  | ($lu0 + { used: ($lu0.used + ($parkWorking | length)) }) as $lu
  | ($all | map(. + { claim: claim })) as $allC
  | ([ $allC[] | select(agent_label == "agent:working" and is_open) ]) as $working
  # The 2-hour rule is for a session that left no heartbeat: a live session's own ticket stays a resume,
  # a holder known dead holds nothing
  | ([ $working[] | select(.claim != null
                           and ((($now - .claim.at) < 7200 and (.claim | holder_dead($session) | not))
                                or (.identifier | IN($sessionTickets[])))
                           and (.identifier | IN($parkIds[]) | not)) ]
     | sort_by(.claim.at) | reverse
     | map({ ticket: .identifier, reason: "resume", detail: next_line })) as $fresh
  # No readable claim is no proof the session is gone: the skill takes over only a claim 2 h old.
  # An unclaimed ticket untouched for 30 minutes is taken over too, unless the live session holds it.
  | ([ $working[] | select(.claim == null and (.identifier | IN($parkIds[]) | not)) ] | sort_by(queue_order)
     | map(. + { idle: (if .updatedAt == null or (.identifier | IN($sessionTickets[])) then null
                        else ($now - (.updatedAt | epoch)) end) })) as $unc
  | ($unc | map(select(.idle == null or .idle < 1800)
                | { ticket: .identifier, reason: "resume", detail: "no claim line" })) as $unclaimed
  # A parked ticket whose holder died waits for its wait, below: a take-over now would only park it again
  | ([ $working[] | select(.claim != null and (.identifier | IN($sessionTickets[]) | not)
                           and (($now - .claim.at) >= 7200
                                or ((.claim | holder_dead($session)) and (.identifier | IN($parkIds[]) | not)))) ]
     | sort_by(queue_order)
     | map({ ticket: .identifier, reason: "take over",
             detail: (if ($now - .claim.at) >= 7200 then "claim \((($now - .claim.at) / 3600 | floor)) h old"
                      else "claim holder ended" end) }
           + (if .claim | holder_here($session) then { here: true } else {} end))
     + ($unc | map(select(.idle != null and .idle >= 1800)
                   | { ticket: .identifier, reason: "take over",
                       detail: "no claim line, \((.idle / 60 | floor)) min" }))) as $stale
  # A canceled or duplicate ticket is read for the audit only: it holds nothing
  | ([ $allC[] | select(.claim != null and (is_closed and .state.type != "completed" | not)) | { key: .identifier, value: .claim.id } ]
     | from_entries) as $holders
  # A stale parked ticket is taken over, not listed twice; one another session holds is not wait.sh's
  | ($stale | map(.ticket)) as $staleIds
  | ([ $park[] | select(.ws.resolved and (.identifier | IN($staleIds[]) | not)
                        and (held_elsewhere($now; $session) | not))
       | { ticket: .identifier, reason: "parked wait resolved", detail: .ws.outcome }
         + (if .ws.at != null then { since: (.ws.at | todate) } else {} end)
         + (if claim | holder_here($session) then { here: true } else {} end) ]) as $resolved
  # An answer on a plan not yet started waits for an open blocker to close
  | ([ $all[] | select(agent_label == "agent:needs-input" and is_open and answered) ] | sort_by(queue_order)
     | map(. + { hold: (blocked and plan_unstarted) })) as $answered
  | ($answered | map(select(.hold | not) | { ticket: .identifier, reason: "answered", detail: null })) as $ans
  | ([ $answered[] | select(.hold) ]
     | map({ ticket: .identifier,
             blockers: [ open_blockers[] | .identifier // "unknown" ] })) as $blocked
  # A ready or approved ticket behind an open blocker is the pick-up order, listed after everything
  # that can start and never picked: it waits for its blockers, whatever session runs. Approved
  # plans go before ready tickets, as they do once unblocked
  | ([ $all[] | select(is_open and (agent_label == "agent:ready" or agent_label == "agent:planned"))
       | open_blockers as $ob
       | select(($ob | length) > 0
                and (if agent_label == "agent:ready" then (ready_by_app | not) and (status_rows | length) == 0
                     else (planned_by_app | not) end))
       | { ticket: .identifier, order: queue_order,
           reason: (if agent_label == "agent:ready" then "ready" else "plan approved" end),
           detail: null,
           waitsFor: { kind: "blocker", tickets: [ $ob[] | .identifier // "unknown" ] } } ]
     | sort_by((.reason != "plan approved"), .order) | map(del(.order))) as $waiting
  | ([ $all[] | select(agent_label == "agent:review" and is_open and (.identifier | IN($parkIds[]) | not)
                       and review_feedback($watch)) ] | sort_by(queue_order)
     | map({ ticket: .identifier, reason: "review feedback", detail: review_feedback_detail($watch) })) as $fb
  # A review PR that conflicts with main is rebased; with review feedback it is listed there only
  | ($fb | map(.ticket)) as $fbIds
  | ([ $all[] | select(agent_label == "agent:review" and is_open
                       and (.identifier | IN($parkIds[]) | not) and (.identifier | IN($fbIds[]) | not)
                       and $watch[.identifier].conflicting == true
                       and (($watch[.identifier].state // "open") | IN("merged", "closed") | not)) ]
     | sort_by(queue_order)
     | map({ ticket: .identifier, reason: "conflicts with main",
             detail: ($watch[.identifier].pr | if . == null then null else "PR #\(.)" end) })) as $conf
  # A PR the watch merged by itself that the merge queue refused without a conflict: a session
  # fixes it on a new head, and the watch enqueues it the second and last time
  | ($conf | map(.ticket)) as $confIds
  | ([ $all[] | select(merge_queue_failed($watch)
                       and (.identifier | IN($parkIds[] , $fbIds[], $confIds[]) | not)) ]
     | sort_by(queue_order)
     | map({ ticket: .identifier, reason: "merge queue failed",
             detail: $watch[.identifier].autoMerge.removed.reason })) as $mqf
  # Not open review feedback: the PR merged, so the comment gets a suggestion, never a new commit
  | ([ $all[] | select(merged_comment and (.identifier | IN($parkIds[]) | not)) ]
     | sort_by(queue_order)
     | map({ ticket: .identifier, reason: "merged comment",
             detail: (if handoff_reply != null then "hand-off reply" else null end) })) as $mc
  # A comment on the merged ticket is answered first
  | ($mc | map(.ticket)) as $mcIds
  | ([ $all[] | select(merge_checks_due($now) and (.identifier | IN($mcIds[]) | not)) ]
     | sort_by(queue_order)
     | map({ ticket: .identifier, reason: "merge checks", detail: "\(merge_checks | length) left" })) as $mck
  # An approved plan (agent:planned) is implement work, held by the limit like a ready ticket
  | ([ $all[] | select(planned) ] | sort_by(queue_order) | map(.identifier)) as $pa
  # A ticket with a Status table is no ready pick: the scheduler promotes it, or the audit names it.
  # A session's own pick skips a ready ticket another holder claimed (the scheduler passes no self)
  | ([ $all[] | select(agent_label == "agent:ready" and is_open and (blocked | not) and (ready_by_app | not)
                       and (status_rows | length) == 0 and (held_elsewhere($now; $session) | not)) ]
     | sort_by(queue_order) | map(.identifier)) as $rdy
  # Listed rather than dropped silently, so the desk and status show why it doesn't start
  | ([ $all[] | select(is_open and ((agent_label == "agent:ready" and ready_by_app)
                                    or (agent_label == "agent:planned" and planned_by_app))) ]
     | sort_by(queue_order)
     | map({ ticket: .identifier, reason: "\(agent_label) set by the app" })) as $refused
  | ([ ($renovate // {} | if type == "object" then . else {} end)[]
       | select(.state | IN("failing", "conflicting", "tended")) ] | sort_by(.pr)) as $ren
  # Failing first: launch reads only the first pick, and implement-only runs take failing ones only
  | ([ $ren | map(select(.state != "tended")) | sort_by(.state != "failing")[] | { ticket: "PR \(.pr)", reason: "renovate", detail: .state } ]) as $renNext
  | ($lu.used >= $limit) as $full
  | ([ $all[] | select(agent_label == "agent:needs-input" and is_open and (answered | not)) ] | sort_by(queue_order)
     | map({ ticket: .identifier,
             kind: (if ((.comments.nodes // []) | sort_by(.createdAt) | last // {}
                        | agent_kind("**Agent: plan ready**")) then "plan" else "question" end) })) as $before
  | ($all | map({ key: .identifier, value: . }) | from_entries) as $by
  # One implement session runs at a time and nothing launches while it holds implement.lock, so
  # every item but a live session's own waits for it; an attended session holds no launch back, and
  # a ready item is planned by a plan-only run, which no implement session holds back
  | ([ ($session.sessions // [])[] | select(.kind == "implement") ] | first) as $impl
  | {
      at: ($now | todateiso8601),
      limit: { used: $lu.used, max: $limit },
      session: ($session | if type == "object" then del(.sessions) else . end),
      sessions: ($session.sessions // []),
      holders: $holders,
      next: (($resolved + $fresh + $unclaimed + $stale + $ans + $fb + $conf + $mqf + $mc + $mck
             + (if $full then []
                else ($pa | map({ ticket: ., reason: "plan approved", detail: null })) + $renNext
                     + ($rdy | map({ ticket: ., reason: "ready", detail: null })) end)
             # Without a live implement session nothing waits, and the field is left out
             | if $impl == null then .
               else map(. + { waitsFor: (if (.ticket | IN($sessionTickets[])) or .reason == "ready" then null
                                         else { kind: "session", host: $impl.host, ticket: $impl.ticket } end) })
               end)
             # The blocker wins over the session wait: a waiting item is listed last, whatever runs
             + $waiting),
      held: {
        tickets: (if $full then $pa + ($renNext | map(.ticket)) + $rdy else [] end),
        free: (if $full and (($pa | length) + ($rdy | length) + ($renNext | length)) > 0
               then ($lu0.open | map({ action: "review", ticket: ., pr: ($watch[.].pr // null) }))
                    + ($parkWorking | map({ action: "wait", ticket: .identifier, pr: .park.pr }))
                    + [ { action: "limit", value: ($lu.used + 1) } ]
               else [] end)
      },
      blocked: $blocked,
      refused: $refused,
      # Self-merged tickets that keep agent:review for their deploy: clean-up leaves the label
      deployHold: [ $all[] | select(deploy_hold($now; $watch)) | .identifier ],
      parked: ($park | map({ ticket: .identifier, wait: .park.wait, pr: .park.pr,
                             holder: (claim | .id),
                             since: (.park.since | todateiso8601),
                             resolved: .ws.resolved, outcome: .ws.outcome }
                           + (if .ws.at != null then { resolvedAt: (.ws.at | todate) } else {} end)
                           # The desk reads a Copilot wait nobody asked for, or whose request failed, as stalled.
                           # A PR the watch has not read yet reads as none, so a wait the scheduler never
                           # reached stalls too; an entry for another PR says nothing about this one.
                           + (if .park.wait == "copilot"
                              then .park.pr as $pr
                                   | { copilot: (($watch // {})[.identifier] // {}
                                                 | if .pr == null then "none" elif .pr == $pr then .copilot // null else null end),
                                       copilotAsked: .asked }
                              else {} end))),
      renovate: ($ren | map({ pr, title, state, ticket })),
      table: {
        before: $before,
        label: ([ $all[] | select(to_label) ] | sort_by(queue_order)
                | map({ ticket: .identifier, parent: .parent.identifier, blockers: (blockers | map(.identifier)) })),
        # approved: Håkan approved on GitHub and the watch's own hold lasts, so the merge is his button
        after: (($lu.open | map(($watch[.] // {}) as $w
                                | { ticket: ., kind: "pr", pr: ($w.pr // null), held: ($w.mergeWhy // null),
                                    approved: (($w.review == "APPROVED" or $w.reviewApproved == true) and $w.mergeWhy != null and $w.mergeTransient != true),
                                    reviewRequired: ($w.reviewNeeded == true), reviewPaths: ($w.reviewPaths // null),
                                    # The PR-ready comment's open steps due before the merge: they hold the self-merge
                                    before: (($by[.] // {}) | before_merge_items) }))
                + ($lu.handoffs | map({ ticket: ., kind: "handoffs", items: ($by[.] | handoffs) })))
      }
    };
def queue_view($now; $limit; $watch; $session; $waits): queue_view($now; $limit; $watch; $session; $waits; {});
def queue_view($now; $limit; $watch; $session): queue_view($now; $limit; $watch; $session; {});

# The pick: { verdict: running|run|idle, ticket, reason, detail, waiting, used, limit }, the first
# of queue_view's `next` that can start: an item waiting on a blocker is never picked. A resumable
# ticket reads as running: a session may hold it.
# `runnable` is the `next` items an implementing session may take: not resume, ready or waiting on a
# blocker, and not held by the live session (its own ticket, or one its claim id is a prefix of the
# session id for). Each carries its ticket's `updatedAt` as `stamp`, so launch can wait for the
# ticket to change. An item whose open ticket another session claimed under 2 hours ago, a holder
# not known dead, carries the claim id as `heldBy`: launch passes it over. wait.sh --runnable, which
# passes no session, still lists it, so a launched run that lost the race still sees its key and
# ends `not tried`. A merged ticket's claim holds nothing: a merged comment claims nothing.
def attended($now; $limit; $watch; $waits; $renovate; $session):
  (map({ key: .identifier, value: (.updatedAt // null) }) | from_entries) as $stamps
  | (map(select(is_open) | claim as $c
         | select($c != null and ($now - $c.at) < 7200 and ($c | holder_dead($session) | not))
         | { key: .identifier, value: $c.id }) | from_entries) as $heldBy
  | queue_view($now; $limit; $watch; $session; $waits; $renovate) as $q
  | ($q.table.before | map(.ticket + " input")) as $inputs
  | ($q.table.after | map(.ticket + (if .kind != "pr" then " hand-offs"
                                     elif (.before // [] | length) > 0 then " PR (\(.before | length) before merge)"
                                     else " PR" end))) as $after
  | ($q.table["label"] | map(.ticket + " label")) as $labels
  | ([ $q.next[] | select(.waitsFor.kind != "blocker") ]) as $startable
  | ([ $startable[]
       | select(.reason != "resume" and .reason != "ready")
       | ($q.holders[.ticket] // null) as $holder
       | select(($session != null
                 and ((.ticket | IN(($session.tickets // [ $session.ticket ])[]))
                      or ($holder | type) == "string" and (($session.id // "") | startswith($holder)))) | not)
       # launch compares an item with the top pick without its stamp
       | del(.waitsFor) | .stamp = ($stamps[.ticket] // null)
       | if $heldBy[.ticket] != null then .heldBy = $heldBy[.ticket] else . end ]) as $runnable
  | { used: $q.limit.used, limit: $limit, waiting: ($inputs + $after + $labels), runnable: $runnable,
      resuming: [ $q.next[] | select(.reason == "resume") | { ticket, detail, holder: ($q.holders[.ticket] // null) } ] }
    + ($startable[0] as $n
       | if $n == null then { verdict: "idle", ticket: null, reason: null, detail: null }
         elif $n.reason == "resume" then { verdict: "running", ticket: $n.ticket, reason: "working", detail: $n.detail }
         else { verdict: "run", ticket: $n.ticket, reason: $n.reason, detail: $n.detail }
         end);
def attended($now; $limit; $watch; $waits; $renovate): attended($now; $limit; $watch; $waits; $renovate; null);
def attended($now; $limit; $watch; $waits): attended($now; $limit; $watch; $waits; {});
def attended($now; $limit; $watch): attended($now; $limit; $watch; {});

# The session's own ticket is among the resumable ones, whichever ranks first, and no other
# session's claim holds it
def own_pick($ticket; $sid):
  any(.resuming[]?; .ticket == $ticket
                    and (.holder as $h | $h == null or (($sid // "") | startswith($h))));

def resume_line($ticket): ([ .resuming[]? | select(.ticket == $ticket) ] | first)
  | "resume: \(.ticket)" + (if .detail != null then " · \(.detail)" else "" end);

# One line for the attended pick object
def attended_line:
  if .verdict == "running" then "running: \(.ticket)" + (if .detail != null then " · \(.detail)" else "" end)
  elif .verdict == "run" then
    if .reason == "take over" then "run now: take over \(.ticket) (\(.detail))"
    # The outcome decides what the session does next: advance, fix CI, or read a timeout
    elif .reason == "parked wait resolved" then "run now: \(.ticket) parked wait resolved (\(.detail))"
    elif .reason == "review feedback" and .detail != null then "run now: \(.ticket) review feedback (\(.detail))"
    else "run now: \(.ticket) \(.reason)" end
  else
    "idle: " + (if (.waiting | length) > 0 then "waits on \(.waiting | join(", "))" else "nothing waiting" end)
    + "; limit \(.used)/\(.limit)"
  end;

# --- Session heartbeat: is an attended /work-queue session running? ---
# Input is an array of session files, each with pidAlive and watcherAlive added by run.sh
# (both null for a session mirrored from another host).

# True for one session file that is alive (input: a file not ended). Alive: process up, and a
# watcher running, an open prompt (however old), or a recent heartbeat from a turn that hasn't
# stopped. A stopped turn with no watcher wakes no one. A session without pidAlive (one
# mirrored from another host, or read by wait.sh) has no pid to check: alive at a prompt or while
# polling for three hours (a polling session re-mirrors whenever its watcher restarts, at most 110
# minutes apart), so a host that died there holds the queue no longer; otherwise while its heartbeat
# is fresh. A local implement session run.sh marked lockHeld is alive while implement.lock is held,
# whatever its pid or heartbeat: its recorded pid need not answer the queue user's ps (COD-1004)
def session_alive($now):
  if .lockHeld == true then true
  elif .pidAlive == null then ((.state == "waiting" or .state == "polling") and ($now - (.lastSeen | epoch)) < 10800)
                            or (.state != "stopped" and ($now - (.lastSeen | epoch)) < 900)
  else .pidAlive
       and (.watcherAlive or .state == "waiting"
            or (.state != "stopped" and ($now - (.lastSeen | epoch)) < 900))
  end;

# { state: alive|waiting|stopped|none, detail, id, ticket, lastSeen, sessions } from the session
# files. `sessions` is every live session, newest first, as { id, host, kind, ticket, startedAt,
# lastSeen, state }; the rest describes the newest one only.
def session_state($now):
  [ .[] | select(.state != "ended") ] as $open
  # The holders known dead, for holder_dead; local when this host checked the file (a pid read)
  | { ended: [ .[] | select(.state == "ended" and (.id // "") != "") | { id, local: (.pidAlive != null) } ] } as $dead
  | [ $open[] | select(session_alive($now)) ] as $alive
  | ($alive | sort_by(.lastSeen | epoch)) as $sorted
  | ($sorted | last) as $s
  | ($sorted | reverse
     | map({ id, host: (.host // null), kind: (.kind // "attended"), ticket: (.ticket // null),
             startedAt: (.startedAt // null), lastSeen: (.lastSeen // null),
             state: (if .watcherAlive == true then "polling" else .state // "alive" end) })) as $sessions
  | (if $s != null then
      { id: $s.id, ticket: ($s.ticket // null),
        tickets: ([ $sorted[] | .ticket // empty ] | reduce .[] as $t ([]; if index([$t]) then . else . + [$t] end)),
        lastSeen: ($s.lastSeen // null), sessions: $sessions }
      + if $s.state == "waiting" then { state: "waiting", detail: $s.detail }
        else { state: "alive", detail: (if $s.watcherAlive then "polling" else $s.state end) }
        end
    elif any($open[]; .pidAlive) then { state: "stopped", detail: null, id: null, ticket: null, tickets: [], lastSeen: null, sessions: [] }
    else { state: "none", detail: null, id: null, ticket: null, tickets: [], lastSeen: null, sessions: [] }
    end)
  + (if ($dead.ended | length) > 0 then $dead else {} end)
  # A session polling on this host sees the same ended files, so it takes a holder_here item itself
  + (if any($alive[]; .pidAlive != null and .watcherAlive == true and (.kind // "attended") == "attended")
     then { pollingHere: true } else {} end);

# Short text for the session_state object
def session_prefix:
  if .state == "alive" then "session \(.detail)"
  elif .state == "waiting" then "session waiting (\(.detail))"
  elif .state == "stopped" then "session stopped"
  else "no session"
  end;

# --- Implementing launch: should the scheduler start a /work-queue implement-only session? ---
# A runnable item's launch key: implement.sh takes its first word as the ticket, so a Renovate
# pick's `PR 754` is `PR-754`
def launch_key: "\(.ticket | gsub(" "; "-")) \(.reason)";

# True when $prev, the stored last launch, is this item's: counted per ticket and reason, so new
# work on a ticket starts fresh. A `take over` of the ticket last launched is the same miss: a
# launched session that dies turns its pick into one.
def launch_same($prev):
  $prev.key == launch_key or (.reason == "take over" and ($prev.key // "" | split(" ")[0]) == .ticket);

# The keys that wait for their ticket to change, as { key: stamp }: those $prev carried, and $prev's
# own key when it ended. An interrupted, limited or crashed launch is not ended.
def launch_waiting($prev):
  ($prev.waits // {})
  + (if $prev.ended == true and ($prev.stamp // null) != null and ($prev.key | type) == "string"
     then { ($prev.key): $prev.stamp } else {} end);

# True when this item's key waits and its ticket is unchanged since: the launch changed nothing, and
# the key waits for the ticket to change. A `take over` waits as the key last launched on its ticket.
def launch_waits($prev):
  (.stamp // null) as $s
  | $s != null
    and (launch_waiting($prev)[launch_key] == $s
         or (launch_same($prev) and $prev.ended == true and $prev.stamp == $s));

# What wait.sh --loop lets a long-lived implement session take, as launch keys in the pick's order.
# Input: the attended pick (from a session read like --runnable's). Not a fresh claim of another
# session ($sid starts with its id), not a ticket another live session's file names ($names), and not
# a key the scheduler's launch waits on ($prev, launch.json): the scheduler would skip it too.
# $taken: { key: stamp } of the keys this session already took; one whose ticket has not changed since
# (the same stamp) is not offered again. loop_items gives the items, loop_keys their keys.
def loop_items($prev; $sid; $names; $taken):
  [ (.runnable // [])[]
    | select((.heldBy // null) as $h | $h == null or ($sid | startswith($h)))
    | select(.ticket | IN($names[]) | not)
    | select(launch_waits($prev) | not)
    # A conflict on a modified Renovate branch is attended work, as launch() leaves it
    | select(.reason != "renovate" or .detail == "failing")
    | select(launch_key as $k | ($taken | has($k)) and $taken[$k] == (.stamp // null) | not) ];
def loop_keys($prev; $sid; $names): loop_items($prev; $sid; $names; {}) | map(launch_key);

# The tickets parked on a wait that is still pending, whose claim this session ($sid starts with its
# id) made. Input: the issue nodes, as queue_view reads them.
def loop_parked($now; $waits; $watch; $sid):
  [ .[]
    | select(other_repo | not)
    | select((agent_label == "agent:working" or agent_label == "agent:review")
             and is_open and parked != null)
    | select((wait_state($now; $waits; $watch) | .resolved) | not)
    | select(claim as $c | $c != null and ($sid | startswith($c.id)))
    | .identifier ];

# Input: the attended pick. $guards: { session (session_state), locked (implement.lock held),
# last ({ key, launches, stamp, ended } of the previous launch, or null: stamp is
# the ticket's updatedAt at launch, ended is set by implement.sh when the launch counts), limitedUntil (when the plan's session limit lifts, `07:10 UTC`, or
# null), usageHold (why the usage hold waits, or null). }. Output: { action: launch|notify|skip, reason, key }, plus `last`,
# the state to store, only when the action is launch.
def launch($guards):
  # Old callers pass a bare pick: a `run` verdict is the one runnable item
  (.runnable // (if .verdict == "run" and .reason != "ready" then [{ ticket, reason, detail }] else [] end)) as $runnable
  | ($guards.session.state // "none") as $st
  | (if .verdict == "run" then { ticket, reason, detail } else null end) as $top
  # A live session holds the tickets it names, at work, at a prompt or polling: a launch works the
  # others beside it, and the claims settle a race (COD-1338). A polling session also takes the top
  # run pick itself, so a launch takes what waits behind it, unless the pick's dead holder ran here
  # (holder_here) and no session polls here: a session elsewhere can't see it die
  | ($guards.session.tickets // [ $guards.session.ticket // empty ]) as $held
  | (($st == "alive" and $guards.session.detail == "polling")
     or (($st == "alive" or $st == "waiting") and any($guards.session.sessions[]?; .state == "polling"))) as $polling
  | (if $st == "none" or $st == "stopped" then $runnable
     elif $st == "alive" or $st == "waiting"
       then [ $runnable[] | select((.ticket | IN($held[])) | not)
              | select(($polling | not)
                       or (if .here == true then $guards.session.pollingHere != true
                           else del(.stamp, .heldBy, .since) != $top end)) ]
     else [] end) as $cands
  # Another live session's fresh claim holds its item: a launch would only end `not tried`
  | ([ $cands[] | select(.heldBy == null) ]) as $free
  | ($guards.last // {}) as $prev
  # A key that waits for a change holds back no other item: the first one that doesn't wait goes
  | (first($free[] | select(launch_waits($prev) | not)) // ($free | first)) as $item
  | (if $item == null then null else $item | launch_key end) as $key
  | (if $item != null and ($item | launch_same($prev)) then ($prev.launches // 0) else 0 end) as $done
  | ($item != null and ($item | launch_waits($prev))) as $unchanged
  | { key: $key, pick: ($item | if . == null then . else del(.stamp) end) }
    + if ($runnable | length) == 0 then { action: "skip", reason: "nothing to implement" }
      # Before the session check: the launched session now reads as alive too (lockHeld)
      elif $guards.locked then { action: "skip", reason: "a launched session is still running" }
      elif $item == null and ($cands | length) > 0
        then $cands[0] | { action: "skip", reason: "\(launch_key) held by session \(.heldBy)" }
      elif $item == null then { action: "skip", reason: "a session is alive" }
      # An implement-only run files a ticket for a failing Renovate PR; a conflict on a modified
      # branch is attended work
      elif $item.reason == "renovate" and $item.detail != "failing" then { action: "skip", reason: "a Renovate conflict waits for an attended session" }
      elif $unchanged and $done < 2 then { action: "skip", reason: "waits for a change to \($item.ticket)" }
      # The plan's session limit: nothing starts before the reset (lib.sh limit_held)
      elif ($guards.limitedUntil | type) == "string"
        then { action: "notify", reason: "session limit, resets \($guards.limitedUntil)" }
      # The usage hold (plan_hold over the plan's windows): usageHold is its reason, or null
      elif ($guards.usageHold | type) == "string"
        then { action: "notify", reason: $guards.usageHold }
      # A launch that ended without moving the pick is a miss; two misses on one key stop launching
      elif $done >= 2 then { action: "notify", reason: "\($done) launches changed nothing" }
      # A launch given back as untried (implement.sh) is given back once per key
      else { action: "launch", reason: null,
             # A waiting key passed over keeps its wait while its item stays runnable
             last: ({ key: $key, launches: ($done + 1) }
                    + (launch_waiting($prev)
                       | with_entries(select(.key != $key and (.key as $k | any($runnable[]; launch_key == $k))))
                       | if . == {} then {} else { waits: . } end)
                    + (if ($item.stamp // null) != null then { stamp: $item.stamp } else {} end)
                    + (if $prev.key == $key and $prev.refunded then { refunded: true } else {} end)) }
      end;

# --- Audit: states the queue cannot resolve by itself, so a person or a session has to ---
# Input is the issue nodes, as for queue_view. A gap is { id, ticket, kind, what, fix }; the id is
# stable per ticket and kind. It reads the pick's own helpers, so the audit never disagrees with
# what a session would take.
# The title rides along because the desk's index holds no canceled ticket; `audit` fills it in
def gap($t; $kind; $what; $fix): { id: "\($t):\($kind)", ticket: $t, title: null, kind: $kind, what: $what, fix: $fix };

# The gaps of one ticket
def ticket_gaps($now; $watch):
  .identifier as $t
  | agent_label as $lab
  | [ (.labels.nodes // [])[].name | select(startswith("agent:")) ] as $labels
  | is_open as $open
  | ((($watch // {})[$t]) // {}) as $w
  | ([ open_blockers[] | .identifier // "unknown" ] | join(", ")) as $open_names
  | closed_label($now; $watch) as $closed
  | [ if $lab == "agent:needs-input" and $open and answered and blocked and plan_unstarted
      then gap($t; "held"; "\($t) is answered but its plan waits on \($open_names)";
               "Close or unlink \($open_names)") else empty end,
      if plan_unapproved
      then gap($t; "plan-unapproved"; "\($t) has a Status table but nothing approved its plan, so no run takes it";
               "Label \($t) agent:planned to approve the plan, or remove the table to have it planned again") else empty end,
      if $lab == "agent:review" and $open and (($watch // {}) | length) > 0 and ($w.pr // null) == null
      then gap($t; "review-no-pr"; "\($t) is agent:review but no PR is attached";
               "Attach the PR to \($t), or set the label back") else empty end,
      # An entry stored before the watch kept the merge time has the ticket's last update stand in for it
      (($w.mergedAt // .updatedAt) as $merged_at
       | if $w.state == "merged" and $open and $merged_at != null and ($now - ($merged_at | epoch)) > 3600
         then gap($t; "merged-not-done"; "\($t) is still open though its PR merged";
                  "The watch could not set \($t) Done: set it Done") else empty end),
      (handoff_reply as $hr
       | if $hr != null and ($now - ($hr.at | epoch)) > 3600
            and (.state.type // "") == "completed"
         then gap($t; "handoff-reply"; "\($t) has a reply to its hand-offs nobody answered";
                  "Answer it on the ticket, or start an attended session") else empty end),
      if ($w | self_merged) and $w.state == "merged" and (($w.deploy.state // "") | IN("failure", "skipped", "unknown"))
      then gap($t; "self-merge-deploy";
               (($w.deploy.failed // []) | map(.name)) as $f
               | (($w.deploy.pending // []) | map(.name)) as $p
               # A failed image build whose superseding run still goes (`by`), with nothing else
               # failed: wait for that run
               | ([ ($w.deploy.pending // [])[] | select(.by != null) ]) as $sup
               | ($w.deploy.state != "skipped" and ($sup | length) > 0 and ($f - ($sup | map(.name)) | length) == 0) as $wait
               | (if $wait then "\($t) merged on its own and its \($sup | map(.name) | join(", ")) \(if ($sup | length) > 1 then "runs" else "run" end) failed, superseded by \($sup | map(.by) | unique | join(", ")), still running"
                  elif $w.deploy.state == "failure" and ($f | length) > 0 then "\($t) merged on its own and its \($f | join(", ")) \(if ($f | length) > 1 then "runs" else "run" end) failed"
                  elif $w.deploy.state == "unknown" and ($p | length) > 0 then "\($t) merged on its own and its \($p | join(", ")) \(if ($p | length) > 1 then "runs" else "run" end) never settled"
                  else "\($t) merged on its own and its production deploy \({ failure: "failed", skipped: "was skipped by the deploy guard", unknown: "never settled" }[$w.deploy.state])" end);
               ($w.mergeCommit | if . == null then "the merge commit" else .[0:7] end) as $sha
               | ((if $w.deploy.state == "failure" then ($w.deploy.failed // [])[0]
                   elif $w.deploy.state == "unknown" then ($w.deploy.pending // [])[0]
                   else null end)) as $first
               | ([ ($w.deploy.pending // [])[] | select(.by != null) ]) as $sup
               | if $w.deploy.state != "skipped" and ($sup | length) > 0 and ((($w.deploy.failed // []) | map(.name)) - ($sup | map(.name)) | length) == 0 then
                   "Wait for the \($sup[0].name) run" + (if $sup[0].url != null then " (\($sup[0].url))" else "" end)
                   + " on \($sup[0].by), which contains \($sha), to go green. If it fails, fix it, then clear agent:review from \($t)"
                 elif $first != null and $first.name != "Fly Deployment" then
                   "Check the \($first.name) run" + (if $first.url != null then " (\($first.url))" else "" end)
                   + " for \($sha): " + (if $w.deploy.state == "failure" then "fix it and re-run it" else "re-run or cancel it" end)
                   + ", then clear agent:review from \($t)"
                 else
                   "Check the Fly Deployment run" + (if ($w.deploy.run // null) != null then " (\($w.deploy.run))" else "" end)
                   + " for \($sha), redeploy or revert, then clear agent:review from \($t)"
                 end)
      else empty end,
      # A list that stopped (an item refused, or the list invalid) while what stopped it is still open
      # in the PR-ready comment; a drop or a retry that applies it closes it
      (($w.apply // null) as $a
       | if $a != null and $a.done == true then
           ([ ($a.items // [])[] | select(.status == "refused") ] | first) as $r
           | [ apply_items[] | select(.checked or .dropped | not) ] as $open_items
           | (if $a.invalid != null then $open_items
              elif $r != null then [ $open_items[] | select(.spec == $r.spec) ]
              else [] end) as $stuck
           | if ($stuck | length) > 0
             then gap($t; "apply-stopped";
                      if $a.invalid != null then "\($t)'s apply list was not applied: \($a.invalid)"
                      else "\($t)'s apply list stopped at \($r.spec): \(($r.outcome // "") | sub("^refused: "; ""))" end;
                      if $a.invalid != null then "Fix the item by hand and drop it on \($t)'s PR-ready comment"
                      elif ($a.retries // 0) >= 3 then "Do it by hand and drop the item on \($t)'s PR-ready comment"
                      else "Fix the cause, then Retry apply on the desk, or do it by hand and drop the item on \($t)'s PR-ready comment" end)
               + { since: ($a.stoppedAt // $w.mergedAt // null),
                   retry: ($a.invalid == null and ($a.retries // 0) < 3) }
             else empty end
         else empty end),
      if $w.state == "closed" and $lab == "agent:review" and $open
      then gap($t; "closed-pr"; "\($t) is agent:review but its PR was closed without merging";
               "Reopen the PR, or relabel \($t)") else empty end,
      if $closed != null
      then gap($t; "label-on-closed"; "\($t) \($closed.what)";
               if is_closed and (.state.type // "") != "completed" and any($closed.labels[]; . == "agent:review")
               then "Close its PR if it is still open, then remove the label"
               else "The scheduler clears it on its next run; if it stays, remove it"
               end) else empty end,
      if ($labels | length) > 1
      then gap($t; "two-labels"; "\($t) carries \($labels | join(", "))";
               "Keep one of \($labels | join(", "))") else empty end,
      # The agent comments after the newest human one; a rebase note after the question doesn't hide it
      if $lab == "agent:needs-input" and $open and (answered | not)
         and (((.comments.nodes // []) | map(select(is_agent | not) | .createdAt | epoch) | max) as $h
              | [ (.comments.nodes // [])[] | select(is_agent and ($h == null or (.createdAt | epoch) > $h)) ] as $a
              | [ "**Agent needs input**", "**Agent: needs input**", "**Agent: plan ready**" ] as $ms
              | any($a[]; (.body // "" | trim) as $b | any($ms[]; . as $m | $b | startswith($m))) | not)
      then gap($t; "needs-input-no-question"; "\($t) is agent:needs-input but the agent asked nothing";
               "Answer anyway, or relabel \($t)") else empty end,
      # A blocker without a completedAt doesn't age the ticket; a part with none ages from its split's approval
      if to_label
         and ((if (blockers | length) == 0 then [ (.parent | parent_approved_at) | select(. != null) ]
               else [ blockers[] | .completedAt | select(. != null) | epoch ] end | max) as $m
              | $m != null and ($now - $m) > 86400)
      then gap($t; "unlabelled"; "\($t) has been ready to label for over a day";
               "Label \($t) agent:ready") else empty end ];

# A comment body without what it only quotes: fenced blocks (``` or ~~~ at a line's start), blockquote
# lines and text in straight or curly double quotes on one line; the newlines stay. Code spans stay,
# since an ask writes its command in one
def unquoted:
  gsub("(?<nl>^|\\n)[ \\t]*(?<f>```|~~~)[\\s\\S]*?\\n[ \\t]*\\k<f>[^\\n]*"; "\(.nl)")
  | gsub("(?<nl>^|\\n)[ \\t]*>[^\\n]*"; "\(.nl)")
  | gsub("\"[^\"\\n]*\""; "")
  | gsub("“[^”\\n]*”"; "");

# The prose of a comment body: unquoted, and without its code spans, opened and closed by the same
# run of backticks
def prose: unquoted | gsub("(?<b>`+)[^\\n]*?\\k<b>"; "");

# Request gaps of one ticket, read from the tree read: a request the desk cannot read, and an ask in prose.
# Only a plain `**Agent:**` reply or an `**Agent: note**` can ask in prose; every typed kind, a future
# one too, is never read, and the ask in prose is a candidate the daily review judges
def request_gaps:
  .identifier as $t
  | ((.comments.nodes // []) | sort_by(.createdAt)) as $cs
  | ([ $cs[] | select(agent_kind("**Agent: request**")) ] | last) as $req
  | ([ $cs[] | select(is_agent) ] | last) as $last
  | (([ $cs[] | select(is_agent | not) | .createdAt | epoch ] | max) as $h
     | $h != null and $last != null and $h > ($last.createdAt | epoch)) as $human_after
  | [ if is_open and $req != null
         # A ticked item asks nothing any more, so only an open one is unread
         and (($req.body // "" | request_items) as $i | ($i | length) == 0 or any($i[]; (.readable | not) and (.ticked | not)))
      then gap($t; "request-unread"; "\($t)'s request has no item the desk can read";
               "Rewrite the request in the Requests: form the desk reads") else empty end,
      if is_open and $last != null and ($human_after | not)
         and ($last | agent_kind("**Agent:**") or agent_kind("**Agent: note**"))
         # A phrase asks in prose; a command asks in a code span too
         and (($last.body // "" | prose | test("please (label|set|run|start|approve)|(?<!n't |not )\\b(start|open|needs?|requires?|use)\\s+an\\s+attended\\s+session"; "i"))
              or ($last.body // "" | unquoted | test("cdwr agent attend|label COD-[0-9]+ agent:"; "i")))
      then gap($t; "request-in-prose"; "\($t)'s newest comment may ask for something in prose: check whether it does";
               "Post the ask as an `**Agent: request**` comment, or leave it if it asks nothing")
           + { candidate: true } else empty end ];

# --- Candidate rules: report-only gaps a later AI review judges; the wording says "check" ---

# The rows of the description's table under a Status heading (`## Status`, `**Status**`, `Status:`):
# { what, lead, status, text }: the what is the column headed What, else the first cell that is not
# a number (a step), else the first cell; lead is the first cell; the status is from the column headed
# State or Status, else the last cell. A table needs its header and separator lines to count; without a
# heading, the Step/What/Status table stands in.
def status_table_rows:
  ([ foreach ((.description // "") | split("\n")[]) as $l
       ({ st: "none", row: null, col: -1, wcol: -1 };
        ($l | trim) as $t
        | ($t | [ sub("^\\|"; "") | sub("\\|$"; "") | split("|")[] | trim ]) as $c
        | .row = null
        | if ($t | test("^(#+\\s*)?(\\*\\*)?status:?(\\*\\*)?:?$"; "i")) then .st = "head"
          elif ($t | startswith("|")) then
            if .st == "head"
              then .st = "hdr"
                   | .col = ([ range(0; $c | length) | select($c[.] | gsub("[*_`~]"; "") | trim | ascii_downcase | IN("state", "status")) ] | first // -1)
                   | .wcol = ([ range(0; $c | length) | select($c[.] | gsub("[*_`~]"; "") | trim | ascii_downcase == "what") ] | first // -1)
            elif .st == "hdr" then .st = "tab"
            elif .st == "tab" and ($c | length) >= 2
              then .row = { what: (if .wcol >= 0 and .wcol < ($c | length) then $c[.wcol]
                                   else ([ $c[] | select(test("^[0-9.#]*$") | not) ] | first // $c[0]) end),
                            lead: $c[0], status: (if .col >= 0 and .col < ($c | length) then $c[.col] else $c[-1] end), text: $t }
            else . end
          elif $t == "" and .st == "head" then .
          else .st = "none" end;
        .row // empty) ]) as $h
  | if ($h | length) > 0 then $h else [ status_rows[] | . + { lead: .what, text: "\(.what) | \(.status)" } ] end;

# A status cell without markdown emphasis, lower case
def cell_norm: gsub("[*_`~]"; "") | trim | ascii_downcase;
# ... and without leading emoji or symbols, so "✅ Done" reads as done; a dash alone is kept
def cell_word: cell_norm | sub("^[^\\p{L}\\p{N}—–]+"; "");
def cell_finished:
  cell_word | test("^(done|dropped|skipped|merged|n/a|not needed|won['’]t)\\b") or test("^[—–]$");
def cell_done: cell_word | test("^(done|merged)\\b");
def cell_open: cell_word | test("^(planned|open|blocked|todo|backlog|in progress|started|working|waiting|pending)\\b");
def clip($n): if length > $n then .[0:$n] + "…" else . end;

# The ticket a status row is about: the first COD-n of its first cell, else of its What cell, else the
# one COD-n of the row when it names exactly one, else null
def row_ticket:
  ([ .lead | scan("COD-[0-9]+") ] | first)
  // ([ .what | scan("COD-[0-9]+") ] | first)
  // ([ .text | scan("COD-[0-9]+") ] | unique | if length == 1 then .[0] else null end);

# The candidate gaps of one ticket. $by maps identifier to node, for its parent and sub-issues.
def candidate_gaps($now; $by; $tables):
  .identifier as $t
  | ($tables[.identifier] // []) as $rows
  | (.state.type // "") as $type
  | (.children.nodes // []) as $kids
  | (if .parent == null then null else ($by[.parent.identifier] // .parent) end) as $p
  | [ if $type == "completed" and .completedAt != null and ($now - (.completedAt | epoch)) <= 14 * 86400
         and ([ $rows[] | select((.status | cell_word) != "" and (.status | cell_finished | not)) ] | length) > 0
      then ([ $rows[] | select((.status | cell_word) != "" and (.status | cell_finished | not)) ]) as $o
           | gap($t; "done-with-open-rows";
                 "\($t) is Done with \($o | length) open Status row\(if ($o | length) == 1 then "" else "s" end) (\($o | map(.what | clip(40)) | join(", "))): check whether any blocks";
                 "Update the rows, or reopen \($t) if one blocks")
             + { rows: ($o | map(.text)) }
      else empty end,
      # A row naming exactly one of this ticket's sub-issues that says the opposite of that sub-issue
      ([ $rows[]
         | . as $r
         | ($r | row_ticket) as $c
         | select($c != null and $c != $t)
         # The parent's own read holds only its first 25 children; the wide read holds them all
         | select(any($kids[]; .identifier == $c) or $by[$c].parent.identifier == $t)
         | ((($by[$c] // ($kids[] | select(.identifier == $c))).state.type) // "") as $ct
         | select(($ct == "completed" and ($r.status | cell_open)) or (($ct | IN(closed_types[]) | not) and $ct != "" and ($r.status | cell_done)))
         | { id: $c, text: $r.text } ]) as $stale
      | if ($stale | length) > 0
        then gap($t; "parent-status-stale";
                 "\($t)'s Status table disagrees with \($stale | length) sub-issue\(if ($stale | length) == 1 then "" else "s" end) (\($stale | map(.id) | join(", ")))";
                 "Check the rows against the sub-issues and update them")
             + { rows: ($stale | map(.text)) }
        else empty end,
      if is_open and agent_label == null and .updatedAt != null and ($now - (.updatedAt | epoch)) > 10 * 86400
         and $p != null and $p.updatedAt != null and ($p.updatedAt | epoch) > (.updatedAt | epoch)
      then gap($t; "untouched";
               "\($t) has not moved for \(($now - (.updatedAt | epoch)) / 86400 | floor) days while its parent \(.parent.identifier) has";
               "Check whether \($t) is still wanted: label it, update it or cancel it")
      else empty end,
      # Own rows, or the parent's row naming this ticket, that wait for a decision nobody asked for
      if is_open
         and ((.labels.nodes // []) | map(.name) | index("agent:needs-input") | not)
         and (any((.comments.nodes // [])[]; agent_kind("**Agent needs input**") or agent_kind("**Agent: needs input**")) | not)
         and (([ $rows[] | select((row_ticket == null) or row_ticket == $t) ]
               + (if $p == null then [] else [ ($tables[$p.identifier] // [])[] | select(row_ticket == $t) ] end))
              | any(.[]; (.status | cell_done | not) and (.text | test("decision|h[åa]kan picks"; "i"))))
      then gap($t; "decision-unasked";
               "\($t) waits for a decision but nobody asked";
               "Check the decision and ask it: label \($t) agent:needs-input, or answer in the ticket")
      else empty end ];

# The step an untaken item leaves: its reason and detail, and the ticket's agent label for what a
# green CI hands on to
def untaken_step($item; $agent):
  if $item.reason == "parked wait resolved" then
    (if $item.detail == "success" then
       (if $agent == "agent:review" then "CI green after review fixes, review addressed not posted"
        else "CI green after the Copilot round, PR ready not posted" end)
     elif $item.detail == "reviewed" then "Copilot reviewed, Copilot round not started"
     elif $item.detail == "no review" then "no Copilot review, Copilot round not started"
     elif $item.detail == "failure" then "CI failed, fix not started"
     elif $item.detail == "timeout" then "CI timed out, not read yet"
     elif $item.detail == "merged" then "PR merged, not wrapped up"
     elif $item.detail == "closed" then "PR closed, not wrapped up"
     else "\($item.reason), not taken" end)
  elif $item.reason == "plan approved" then "plan approved, implementation not started"
  elif $item.reason == "answered" then "answered, not resumed"
  elif $item.reason == "take over" then "claim stale, not taken over"
  elif $item.reason == "review feedback" then "review feedback, not addressed"
  elif $item.reason == "conflicts with main" then "conflicts with main, not rebased"
  elif $item.reason == "merge queue failed" then "merge queue refused, not fixed"
  elif $item.reason == "merged comment" then "comment on a merged ticket, not answered"
  elif $item.reason == "merge checks" then "merge checks, not run"
  else "\($item.reason), not taken" end;

# $runnable is the pick's `runnable` list, so the launch guard reads what a launch would take.
# $wide is the wider set of open tickets the candidate rules read besides the agent ones.
# $session is session_state's output: a live session naming a ticket takes it.
def audit($now; $watch; $launch; $runnable; $wide; $session):
  . as $issues
  | ($issues + (($wide // []) | map(select(.identifier as $i | any($issues[]; .identifier == $i) | not)))) as $u
  | ($u | map({ key: .identifier, value: . }) | from_entries) as $by
  | [ .[] | select(other_repo | not) | (.title // null) as $title | ticket_gaps($now; $watch)[] | .title = $title ] as $gaps
  # Candidates are input for the review: they show on the tree and in the view, and send no notice
  # Each ticket's Status table is parsed once, for its own rules and its children's
  | ($u | map({ key: .identifier, value: status_table_rows }) | from_entries) as $tables
  | [ $u[] | select(other_repo | not) | (.title // null) as $title | candidate_gaps($now; $by; $tables)[] | .title = $title | .candidate = true ] as $cand
  # The key is the launch's own: ticket (a Renovate `PR 754` as `PR-754`) and reason
  # From the first launch that ended with its ticket unchanged (launch waits for a change), or two
  | (if $launch == null then []
     else (($launch.key // "") | split(" ")[0]) as $kt
       | [ $runnable[] | select(launch_key == $launch.key) ][0] as $r
       | if $kt == null or $kt == "" or ($kt | startswith("PR-")) or $r == null then []
         elif ($launch.launches // 0) >= 2
         then [ gap($kt; "launch-guard"; "\($launch.launches) launches of \($launch.key) changed nothing";
                    "Start /work-queue on the Mac") ]
         else [] end
       | map(.title = ([ $issues[] | select(.identifier == $kt) | .title ][0] // null))
     end) as $guard
  # Every waiting key, the last launch's own and those it carried, whose ticket is unchanged
  | [ $runnable[] | select(.ticket | startswith("PR ") | not)
      | select(launch_key != ($launch // {}).key or (($launch.launches // 0) < 2))
      | select(launch_waits($launch // {}))
      | gap(.ticket; "launch-guard"; "\(launch_key) changed nothing and waits for a change to \(.ticket)";
            "Answer in \(.ticket), or start /work-queue on the Mac")
      | .title = (.ticket as $t | [ $issues[] | select(.identifier == $t) | .title ][0] // null) ] | unique_by(.id) as $waiting
  | ($guard + $waiting) as $guard
  # The first runnable item, idle for 15 minutes with no launch of it and no live session on it: the
  # scheduler and the polling sessions each leave it to the other. launch.json holds the last launch
  # only, so a skip shows as a key that isn't the item's, or a launch of an older state of the
  # ticket (its stamp). Only while a session polls, the one a launch defers to (a session in a turn
  # is busy, and with none a held launch is the usage hold's or the limit's, which say so themselves), and
  # never beside a launch-guard gap on the same ticket
  | ((($session // {}) | [ .ticket, (.sessions // [])[].ticket ]) | map(select(. != null))) as $taken
  | ($runnable[0] // null) as $top
  | (if $top == null or ($top.ticket | startswith("PR "))
        or (any((($session // {}).sessions // [])[]; .state == "polling") | not)
        or any($guard[]; .ticket == $top.ticket)
        # A live session's fresh claim holds it: that session takes it
        or $top.heldBy != null then []
     # The clock starts when the item became runnable (`since`), or at the ticket's last update when later
     else [ $issues[] | select(.identifier == $top.ticket and .updatedAt != null)
            | . + { from: ([(.updatedAt | epoch), ($top.since // null | if . == null then empty else epoch end)] | max) }
            | select(($now - .from) >= 900) ] as $idle
       | ((($top | launch_same($launch // {}))
           and ((($launch // {}).stamp // null) == null or $launch.stamp == $idle[0].updatedAt))) as $launched
       | if ($idle | length) > 0 and ($launched | not) and (($taken | index($top.ticket)) == null)
         then [ gap($top.ticket; "untaken";
                    "\($top.ticket): \(untaken_step($top; $idle[0] | agent_label)), the agent's step, untaken for \((($now - $idle[0].from) / 60 | floor)) min";
                    "Start `cdwr agent attend \($top.ticket)`, or end the session that polls without taking it")
                | .title = ($idle[0].title // null) ]
         else [] end
     end) as $untaken
  # Request gaps read comments, so they run over the agent tickets and the wider read alike
  | [ $u[] | select(other_repo | not) | (.title // null) as $title | request_gaps[] | .title = $title ] as $req
  | ($gaps + $req + $guard + $untaken + $cand) | sort_by(.ticket | id_num);
def audit($now; $watch; $launch; $runnable; $wide): audit($now; $watch; $launch; $runnable; $wide; {});
def audit($now; $watch; $launch; $runnable): audit($now; $watch; $launch; $runnable; []; {});

# --- Tree: every open COD ticket, with parents and sub-issues ---
# Input is the issue nodes; $wide adds the open (and recently Done) tickets the tree query read
# beyond the agent ones, and a node in both takes the richer one from the input. A root is a ticket
# with no parent that is open or Done within 14 days, or the parent of a read ticket. Children come
# from the parent's own list of sub-issues, so Done and unlabelled siblings show; one that is also
# read takes its richer data.
# A root whose sub-issue list was cut at the query's page gets `truncated: true`.
# $gaps is the audit's output. $order is the identifiers in the order the queue picks from (the
# view's `next`, then what the limit holds): every node gets `position`, its 1-based index there, or
# null when the queue never picks it. Roots and children sort by the lowest position in the subtree,
# then by queue_order.
def tree($now; $watch; $gaps; $order; $wide):
  . as $input
  | ($input + (($wide // []) | map(select(.identifier as $i | any($input[]; .identifier == $i) | not)))) as $issues
  | ($issues | map({ key: .identifier, value: . }) | from_entries) as $by
  | ($issues | map(select(other_repo | not))) as $all
  | ([ $all[] | select(.parent != null) ]
     | group_by(.parent.identifier)
     | map({ key: .[0].parent.identifier, value: { parent: .[0].parent, members: . } })
     | from_entries) as $groups
  | def pos($id): ($order | index([$id])) as $i | if $i == null then null else $i + 1 end;
    def leaf($c):
      ($by[$c.identifier] // $c) as $r
      | pos($c.identifier) as $p
      | { ticket: $c.identifier, title: ($r.title // $c.title // null),
          state: ($r.state.type // $c.state.type // null),
          label: ($r | agent_label),
          position: $p,
          # An agent ticket the queue waits on (a review, an answer, a blocker) has no place in the pick
          waiting: ($p == null and ($r | is_open and agent_label != null)),
          pr: (($watch // {})[$c.identifier].pr // null),
          blockers: ($r | [ open_blockers[] | .identifier // "unknown" ]),
          gaps: [ $gaps[] | select(.ticket == $c.identifier) | { kind, candidate: (.candidate // false) }
                 + (if .dismissed != null then { dismissed: true } else {} end) ] };
    # The lowest of a list of positions, else a number past every real one
    def low: [ .[] | select(. != null) ] | (min // 1000000);
    # queue_order, a node read in part (a parent's stub) counting as no priority and the newest
    def order_key: (.priority = (.priority // 0)) | (.createdAt = (.createdAt // "9")) | queue_order;
    # A node with its sub-issues nested, to five levels; `low` is the lowest position of the subtree
    def build($c; $d):
      $c.identifier as $id
      | (if $d >= 5 then []
         else ([ (($by[$id].children.nodes // []) + ($groups[$id].parent.children.nodes // [])
                  + ($groups[$id].members // []))[] ] | unique_by(.identifier)) end) as $k0
      | ($k0 | map(build(.; $d + 1))
         | sort_by([ .low, .key, (.ticket | id_num) ])) as $kids
      | ($by[$id] // $groups[$id].parent // $c) as $r
      | leaf($c)
        + (if (($by[$id].children.pageInfo.hasNextPage // false)
               or ($groups[$id].parent.children.pageInfo.hasNextPage // false))
           then { truncated: true } else {} end)
        + { children: ($kids | map(del(.key, .low))),
            key: ($r | order_key),
            low: (([ pos($id) ] + ($kids | map(.low))) | low) };
    # Roots: parentless open or recently Done tickets, and parents nobody reads a parent of
    ([ $all[] | select(.parent == null
                       and (is_open
                            or (.state.type == "completed" and .completedAt != null
                                and ($now - (.completedAt | epoch)) <= 14 * 86400)))
       | .identifier ]
     + [ $groups | keys[] | select($by[.] == null or $by[.].parent == null) ]
     | unique) as $roots
  | [ $roots[] | . as $id | build(($by[$id] // $groups[$id].parent); 0) ]
  | sort_by([ .low, .key, (.ticket | id_num) ])
  | map(del(.key, .low));
def tree($now; $watch; $gaps): tree($now; $watch; $gaps; []; []);

# The Details fold of a phone desk card, one issue node read from the queue's own queries. The
# description is the report above `## Plan`, cut to 600 characters; the comment is the newest one.
def card_details:
  def ref: { ticket: .identifier, title: (.title // null), state: (.state.type // null) };
  ((.comments.nodes // []) | map(select((.createdAt | type) == "string")) | sort_by(.createdAt) | last) as $c
  | ([ report[] ] | join("\n") | trim) as $d
  | { state: (.state.type // null),
      priority: (.priority // null),
      labels: [ (.labels.nodes // [])[].name ],
      description: (if $d == "" then null elif ($d | length) > 600 then $d[:600] + "…" else $d end),
      comment: (if $c == null then null
                else ([ ($c.body // "") | split("\n")[] | select(trim != "") ][:3] | join("\n")) as $t
                     | { by: (if ($c | is_agent) then "agent" else "person" end),
                         at: $c.createdAt,
                         text: (if ($t | length) > 300 then $t[:300] + "…" else $t end) } end),
      parent: (if .parent == null then null else .parent | ref end),
      children: [ (.children.nodes // [])[:25][] | ref ],
      blockers: [ blockers[] | { ticket: (.identifier // "unknown"), state: (.state.type // null) } ],
      updatedAt: (.updatedAt // null) };

# --- Not ready deck (COD-1258): the desk's cards for every open ticket nobody has made ready ---
# The newest history entry that changed the title or description, null when none
def content_changed_at:
  [ (.history.nodes // [])[]
    | select((.createdAt | type) == "string"
             and (.updatedDescription == true or ((.fromTitle // "") != "")))
    | .createdAt ] | sort | last;

# Input is the issue nodes; $wide the tree query's wider read, as for `tree`. A row is an open COD
# ticket of this repo with no agent label and no `later` label (Linear Backlog included, `sentry`
# tickets too). `why` is "question" when the report asks first or the newest comment is the agent's
# open question, "unblocked" when it had blockers and none is open now, else null; `asks` is that
# question's first line; `changedAt` is when the title or description last changed (issue history,
# never `updatedAt`). The desk does the order (deck.ts `notReadyOrder`): it holds the review.
def not_ready($now; $wide):
  def cut: if length > 200 then .[:199] + "…" else . end;
  . as $input
  | ($wide // []) as $w
  | ($input + (($wide // []) | map(select(.identifier as $i | any($input[]; .identifier == $i) | not)))) as $issues
  | [ $issues[]
      | select(((.identifier // "") | startswith("COD-")) and is_open and (other_repo | not)
               and agent_label == null and (any((.labels.nodes // [])[]; .name == "later") | not))
      | ([ (.comments.nodes // [])[] | select((.createdAt | type) == "string") ] | sort_by(.createdAt) | last) as $last
      | ($last != null and ($last | agent_kind("**Agent needs input**") or agent_kind("**Agent: plan ready**")
                                     or agent_kind("**Agent: suggestion**"))) as $asked
      | ([ report[] | trim | select(test("^\\*\\*ask me before implementing\\b"; "i")
                                    or test("^(#+\\s*|\\*\\*)open questions?\\b"; "i")) ] | first) as $ask
      | blockers as $b
      | { ticket: .identifier, title: (.title // null),
          createdAt: (.createdAt // null), updatedAt: (.updatedAt // null),
          changedAt: (. as $n | ([ $w[] | select(.identifier == $n.identifier) ] | first // $n) | content_changed_at),
          parent: (if .parent == null then null else { ticket: .parent.identifier, title: (.parent.title // null) } end),
          blockers: [ open_blockers[] | .identifier // "unknown" ],
          why: (if $asked or $ask != null then "question"
                elif ($b | length) > 0 and all($b[]; is_closed) then "unblocked" else null end),
          asks: (if $asked then ($last.body | trim | split("\n")[0] | cut)
                 elif $ask != null then ($ask | cut) else null end),
          sentry: any((.labels.nodes // [])[]; .name == "sentry"),
          details: (. as $n | ([ $w[] | select(.identifier == $n.identifier) ] | first // $n) | card_details) } ]
  | sort_by(.ticket | id_num);

# { "COD-n": card_details } for every open agent-labelled COD ticket of this repo. Input is the issue
# nodes; a node in $wide wins over the same ticket in the input, being the richer read.
def card_details_map($wide):
  (reduce (. + ($wide // []))[] as $n ({}; .[$n.identifier // ""] = $n)) as $by
  | [ $by[] | select(((.identifier // "") | startswith("COD-")) and is_open and (other_repo | not)
                     and agent_label != null)
      | { key: .identifier, value: card_details } ]
  | from_entries;

# --- Flow numbers for the backlog review (flow_segments, flow_waits) ---
# The group a phase starts a stay in; done, closed and left start none (null)
def flow_group:
  { queued: "queued", planned: "queued", working: "working", "needs-input": "waiting",
    review: "review", merging: "merging" }[.] // null;
def flow_groups: ["queued", "working", "waiting", "review", "merging"];
def flow_reasons: ["plan", "attended", "rerun", "identity", "conflict", "question", "other"];
# Hours a row ran, to now while it is open, unrounded
def flow_hours($now): (((.ended_at // $now) | ts_epoch) - (.started_at | ts_epoch)) / 3600;
def flow_round: . * 10 | round / 10;
# The numbers of the last 7 and 28 days and the stays still open, from the rows of both views. A stay
# or wait counts in each window it overlaps, with only its hours inside the window
def flow_numbers($segments; $waits; $now):
  ($now | ts_epoch) as $n
  | def window($days):
      ($n - $days * 86400) as $from
      | def inside:
          . + { hours: ((([((.ended_at // $now) | ts_epoch), $n] | min)
                         - ([(.started_at | ts_epoch), $from] | max)) / 3600) }
          | select(.hours > 0);
        ([ $segments[] | inside ]) as $segs
      | ([ $waits[] | inside ]) as $ws
      | { done: ([ $segments[] | select(.phase == "done" and (.started_at | ts_epoch) >= $from)
                   | .ticket ] | unique | length),
          phases: ([ $segs[] | . + { group: (.phase | flow_group) }
                       | select(.group != null) ] as $stays
                   | [ flow_groups[] | . as $g | [ $stays[] | select(.group == $g) ] as $in
                       | { key: $g,
                           value: { stays: ($in | length),
                                    hours: ($in | map(.hours) | add // 0 | flow_round),
                                    longest: (if $in == [] then null
                                              else $in | max_by(.hours)
                                                   | { ticket, hours: (.hours | flow_round) } end) } } ]
                   | from_entries),
          waits: ($ws as $all
                  | [ flow_reasons[] | . as $r | [ $all[] | select(.reason == $r) ] as $in
                      | { key: $r,
                          value: { count: ($in | length),
                                   hours: ($in | map(.hours) | add // 0 | flow_round),
                                   tickets: ($in | map(.ticket) | unique) } } ]
                  | from_entries) };
  { since: (($n - 28 * 86400) | todate),
    until: $now,
    windows: { "7d": window(7), "28d": window(28) },
    open: ([ $segments[] | select(.ended_at == null) | . + { group: (.phase | flow_group) }
             | select(.group != null)
             | { ticket, group, since: .started_at, hours: (flow_hours($now) | flow_round) } ]
           | sort_by(-.hours) | .[:20]) };

# --- The weekly refinement sweep: the bulk read of the open tickets and the rotation ---
# The open tickets (daily.sh REFINE_TICKETS) as the refine schema lists them: the facts nobody
# judges. Tickets of another repo, and agent-ideas the queue has not taken up, are left out. `blocks`
# counts the open tickets it blocks; `project` is started, other, or null without an open project;
# `worked` is true for a ticket with an Agent-group label, whose updates the queue's own writes bump.
def refine_tickets:
  [ .data.issues.nodes[]
    | select(other_repo | not)
    | [ (.labels.nodes // [])[].name ] as $names
    | ($names | any(IN("agent:ready", "agent:planned", "agent:working", "agent:needs-input", "agent:review"))) as $worked
    | select((($names | index("agent-idea")) != null and ($worked | not)) | not)
    | { ticket: .identifier,
        title,
        priority: (.priority // 0),
        blocks: ([ (.relations.nodes // [])[]
                   | select(.type == "blocks" and ((.relatedIssue.state.type // "") | IN(closed_types[]) | not)) ] | length),
        project: (if .project == null or (.project.state | IN("completed", "canceled")) then null
                  elif .project.state == "started" then "started"
                  else "other" end),
        worked: $worked,
        updatedAt } ];

# The number of a COD-<n> id
def ticket_number: ltrimstr("COD-") | tonumber;

# The tickets one sweep reads in depth, from the refine_tickets array and the ticket_index rows: the
# 40 longest waiting (never judged first, then the oldest refined_at, ties by number), then those
# changed since their last read, by number, up to 50 in all. A worked ticket doesn't take a changed
# slot: the queue's own label and comment writes bump its update time. It still rotates through the 40.
def refine_pick($index):
  ([ $index[] | { key: .ticket, value: . } ] | from_entries) as $rows
  | ([ .[] | . + { row: $rows[.ticket] } ]) as $all
  | ([ $all[]
       | { ticket,
           key: [ (if .row != null and .row.judged == true and .row.refined_at != null then 1 else 0 end),
                  (if .row != null and .row.refined_at != null then (.row.refined_at | ts_epoch) else 0 end),
                  (.ticket | ticket_number) ] } ]
     | sort_by(.key) | .[:40] | map(.ticket)) as $base
  | $base
    + ([ $all[]
         | select(.row != null and .row.refined_at != null and (.worked != true) and (.ticket | IN($base[]) | not)
                  and (.updatedAt | ts_epoch) > (.row.refined_at | ts_epoch))
         | .ticket ]
       | sort_by(ticket_number) | .[:(50 - ($base | length))]);

# --- The plan's windows (plan-windows.json; the jq twin of planUsage in apps/desk/src/desk/model.ts) ---
# The desk's constants (apps/desk/src/desk/constants.ts)
def plan_stale_min: 60;
def plan_warn_pct: 100;
def plan_project_after: 0.1;
def plan_reset_drift_ms: 15 * 6e4;
def plan_window_h: { five_hour: 5, seven_day: 168 };

# Milliseconds since epoch, like Date.parse: ts_epoch drops the fraction, so it comes back here
def plan_ms:
  ((capture("\\.(?<f>[0-9]+)") | (.f + "00")[:3] | tonumber) // 0) as $f
  | ts_epoch * 1000 + $f;

# A Date#toISOString() of whole milliseconds, which a fractional value truncates to
def plan_iso:
  floor as $ms
  | (($ms / 1000 | floor) | todate | .[:-1]) + "." + ((1000 + ($ms - ($ms / 1000 | floor) * 1000) | tostring)[1:]) + "Z";

# One window from the rows of its kind and $now in epoch seconds; null with no rows
def plan_window($kind; $now):
  [ .[] | select(.kind == $kind) | . + { resets_ms: (.resets_at | plan_ms), sampled_ms: (.sampled_at | plan_ms) } ] as $of_kind
  | if ($of_kind | length) == 0 then null
    else
      ($of_kind | map(.resets_ms) | max) as $resets_ms
      | if $resets_ms <= $now * 1000 then { kind: $kind, reset: true, resetsAt: ($resets_ms | plan_iso) }
        else
          # A reset time that drifts a little between samples is still the same window
          ([ $of_kind[] | select($resets_ms - .resets_ms < plan_reset_drift_ms) ]
           | . as $near
           | reduce $near[1:][] as $b ($near[0]; if .sampled_ms >= $b.sampled_ms then . else $b end)) as $latest
          | $latest.sampled_ms as $sampled_ms
          | ($resets_ms - plan_window_h[$kind] * 36e5) as $start_ms
          | $latest.used_percentage as $used
          | ([0.1, ($sampled_ms - $start_ms) / 36e5] | max) as $elapsed_h
          | ($used / $elapsed_h) as $rate
          | ($used + $rate * ([0, ($resets_ms - $sampled_ms) / 36e5] | max)) as $projected
          | (($now * 1000 - $sampled_ms) / 6e4) as $age_min
          | ($sampled_ms - $start_ms < plan_project_after * plan_window_h[$kind] * 36e5) as $early
          | { kind: $kind, reset: false, resetsAt: ($resets_ms | plan_iso), start: ($start_ms | plan_iso),
              used: $used, sampledAt: ($sampled_ms | plan_iso), rate: $rate, projected: $projected,
              runsOutAt: (if ($early | not) and $rate > 0 and $projected >= 100
                          then ($start_ms + (100 / $rate) * 36e5 | plan_iso) else null end),
              ageMin: $age_min, stale: ($age_min > plan_stale_min),
              verdict: (if $used >= 100 then "bad"
                        elif ($early | not) and $projected >= plan_warn_pct then "warn" else "ok" end) }
        end
    end;

# Each window as the newest sample of its newest reset time says, with a straight-line projection to
# the reset. Input: the plan_usage rows { kind, resets_at, used_percentage, sampled_at }
def plan_windows($now):
  { five_hour: plan_window("five_hour"; $now), seven_day: plan_window("seven_day"; $now) };

# --- The usage hold: launches wait while the plan's windows run out (plan-hold.json, plan-windows.json) ---
# The thresholds in projected percent when plan-hold.json is missing or bad
def plan_hold_defaults: { background: 80, work: 95 };

# Windows sampled longer ago than this hold background work: the projection no longer says much
def plan_hold_stale_min: 30;

# Which threshold holds each launch kind; a kind not listed is held whatever the windows say
def plan_hold_groups:
  { implement: "work", plan: "work", chat: "work",
    suggest: "background", review: "background", refine: "background", draft: "background",
    devlog: "background", triage: "background" };

def plan_hold_label: { five_hour: "5-hour", seven_day: "7-day" };

# plan-hold.json as the gate reads it: both values whole numbers 10–100, background at most work,
# else the defaults whole, never one value alone
def plan_hold_valid:
  def pct: type == "number" and . == floor and . >= 10 and . <= 100;
  type == "object" and (.background | pct) and (.work | pct) and .background <= .work;

def plan_hold_settings:
  if plan_hold_valid then { background, work } else plan_hold_defaults end;

# What the queue view shows of plan-hold.json: the thresholds the gate uses, and whether the file
# itself gave them (read) or the defaults stand in
def plan_hold_view:
  plan_hold_settings + { read: plan_hold_valid };

# Whether a launch of $kind waits, from plan-windows.json, plan-hold.json and $now in epoch seconds:
# { held, group, reason }. Either window used up holds everything. The larger share of the windows,
# the projection or the used share while a window is early, is held against the kind's threshold, a
# stale window's last share included. A window missing holds nothing by itself: the plan may leave one
# out for hours. With no fresh window (each missing or sampled over 30 minutes ago) background is held:
# work goes on, and limited-until.json still stops it. A window reset by $now counts as unused. The
# reason is plain words without a `·`, which splits the job line.
def plan_hold($windows; $settings; $kind; $now):
  ($settings | plan_hold_settings) as $s
  | plan_hold_groups[$kind] as $group
  | (if ($windows | type) == "object" then $windows else {} end) as $w
  | [ ("five_hour", "seven_day") as $k
      | $w[$k] as $x
      | if ($x | type) != "object" then { k: $k, missing: true }
        # Reset when sampled, or since: the file is only as fresh as the tick that wrote it
        elif $x.reset == true or ((try ($x.resetsAt | plan_ms) catch null) as $r | $r != null and $r <= $now * 1000)
          then { k: $k, used: 0, share: 0, measure: "used" }
        else
          (try ($x.sampledAt | plan_ms) catch null) as $sampled_ms
          | (try ($x.start | plan_ms) catch null) as $start_ms
          | if $sampled_ms == null or $start_ms == null or ($x.used | type) != "number"
            then { k: $k, missing: true }
            else
              (($now * 1000 - $sampled_ms) / 6e4) as $age_min
              | ($sampled_ms - $start_ms < plan_project_after * plan_window_h[$k] * 36e5) as $early
              | (if $early or ($x.projected | type) != "number" then { share: $x.used, measure: "used" }
                 else { share: $x.projected, measure: "projected" } end)
                + { k: $k, used: $x.used, age: $age_min, stale: ($age_min > plan_hold_stale_min) }
            end
        end ] as $ws
  | ([ $ws[] | select(.missing != true and .used >= 100) ] | first) as $full
  | [ $ws[] | select(.missing == true or .stale == true) ] as $old
  | ([ $ws[] | select(.missing != true and .stale != true) ] | max_by(.share)) as $fresh
  # A stale window still holds at its last share: nothing newer says it went down
  | ([ $ws[] | select(.missing != true) ] | max_by(.share)) as $top
  # No file, or one plan_windows_write wrote with its read error: our read failed, not the plan
  | (($windows | type) != "object" or ($w.error | type) == "string") as $unread
  | if $group == null then { held: true, group: "all", reason: "held: unknown launch kind \($kind)" }
    elif $full != null then
      { held: true, group: "all", reason: "held: \(plan_hold_label[$full.k]) used \($full.used | floor)%" }
    elif $top != null and $top.share >= $s[$group] then
      { held: true, group: $group,
        reason: "\($group) held: \(plan_hold_label[$top.k]) \($top.measure) \($top.share | floor)%" }
    elif $group == "background" and $fresh == null then
      ([ $old[] | select(.missing == true) | plan_hold_label[.k] ]) as $gone
      | ([ $old[] | select(.missing != true) ]) as $aged
      | ($aged | map(.age | ceil | tostring) | join(" and ")) as $ages
      | ($aged | map(plan_hold_label[.k])) as $aged_k
      | { held: true, group: "background",
          reason: ("background held: "
                   + (if ($aged | length) == 0 and $unread then "the plan windows couldn't be read"
                      elif ($aged | length) == 0 then "the plan hasn't reported its \($gone | join(" or ")) window"
                      elif ($gone | length) == 0 then "the \($aged_k | join(" and ")) samples are \($ages) minutes old"
                      else "the plan hasn't reported its \($gone[0]) window and the \($aged_k[0]) sample is \($ages) minutes old" end)) }
    else { held: false, group: $group, reason: null } end;
