# The merge rule of the agent queue's PR watch, and the helpers it reads. Part of the kernel held for
# Håkan in hold-paths.txt. Includes nothing; watch.jq includes it, and callers include it after watch:
#   jq -L "$HOME_DIR" 'include "watch"; include "guard"; ...'
# Only defs; the spec in src/commands/agent/guard.jq.spec.ts runs it through jq. jq 1.7 safe.

def trim: gsub("^\\s+|\\s+$"; "");

# Seconds since epoch from an ISO timestamp, with or without milliseconds or seconds
def epoch:
  sub("\\.[0-9]+Z$"; "Z") | sub("T(?<hm>[0-9]{2}:[0-9]{2})Z$"; "T\(.hm):00Z") | fromdateiso8601;

# --- Who wrote a Linear comment ---
# The queue writes to Linear as its own app user.
def agent_user_id: "bbbb4a33-e052-486e-8e0f-d3abb5c5c841";

def agent_prefixed: (.body // "") | trim | startswith("**Agent");

# True for a comment node the agent wrote: by the queue's app user. Another app user (a Linear
# integration) is not the agent. A node without a user (a query that didn't ask, an older installed
# lib.sh) falls back to the prefix.
def is_agent:
  if (.user | type) != "object" then agent_prefixed
  else .user.id == agent_user_id
  end;

# True for the agent's comment of a kind, such as "**Agent: PR ready**": a person pasting the
# marker fakes no gate
def agent_kind($marker): is_agent and ((.body // "") | trim | startswith($marker));

# The agent's newest "**Agent: PR ready**" comment of a Linear issue node, else null. The hand-off
# checklist and the Apply list are both read from it.
def pr_ready_comment:
  [ (.comments.nodes // [])[] | select(agent_kind("**Agent: PR ready**")) ]
  | sort_by(.createdAt) | last;

# The indexes of the item lines of the block under the line $heading in $lines (a comment body split
# at newlines), and of the Apply list block. The header is the first line that, trimmed and without
# its leading and trailing `**` (heading_text), reads $heading (`apply list:`) in any case; block_after
# takes the header's index instead. After it blank lines are skipped, a `- [ ]` / `- [x]` line is an item and
# any other line ends the block. [] without a header.
def heading_text: trim | gsub("^\\*\\*|\\*\\*$"; "") | trim | ascii_downcase;
def block_after($lines; $i):
  if $i == null then []
  else
    reduce range($i + 1; $lines | length) as $n ({ idx: [], stop: false };
      if .stop then .
      elif ($lines[$n] | test("^\\s*$")) then .
      elif ($lines[$n] | test("^\\s*[-*] \\[( |x|X)\\] ")) then .idx += [ $n ]
      else .stop = true
      end)
    | .idx
  end;
def block_indexes($lines; $heading):
  block_after($lines; [ range(0; $lines | length) | select($lines[.] | heading_text == $heading) ] | first);

def apply_block_indexes($lines): block_indexes($lines; "apply list:");

# Whether a checklist item's text, what follows its box, is struck through: it starts with `~~`, or
# with a code span that does. Linear may write a dropped `~~cmd~~` back as `` `~~cmd~~` `` once it
# re-saves the comment, and that is still dropped. Only the start counts, and the strike must close,
# so a command that merely begins with tildes stays open. The desk and `cdwr agent apply-list` read
# items with the same pattern (`isStruck` in @codeware/shared/util/agent-review).
def struck: test("^(~~.+?~~|`~~[^`]+?~~`)");

# Whether a line is an unchecked checklist item that is struck through: dropped, not waiting
def dropped_line:
  (capture("^\\s*[-*] \\[ \\] (?<t>.*)$") // null) as $m
  | $m != null and ($m.t | trim | struck);

# One Apply list item line as { text, spec, kind, args, afterDeploy, checked, dropped, outcome }.
# text is what follows the box, trimmed; spec and outcome are its parts around the first " · "
# (outcome null without one). kind is the first token of spec, args the rest, less a last token
# `after-deploy` that sets afterDeploy. dropped is an unchecked item struck through with `~~`.
def apply_parse($line):
  ($line | capture("^\\s*[-*] \\[(?<b> |x|X)\\] (?<t>.*)$")) as $m
  | ($m.t | trim) as $text
  | (($text | capture("^(?<s>.*?) · (?<o>.*)$")) // null) as $parts
  | (if $parts == null then $text else $parts.s | trim end) as $spec
  | ([ $spec | scan("\\S+") ]) as $tok
  | (($tok | last) == "after-deploy") as $after
  | (if $after then $tok[:-1] else $tok end) as $rest
  | { text: $text, spec: $spec, kind: $rest[0], args: $rest[1:], afterDeploy: $after,
      checked: ($m.b != " "),
      dropped: ($m.b == " " and ($text | struck)),
      outcome: (if $parts == null then null else $parts.o | trim end) };

# The items of the Apply list block in the newest PR-ready comment, [] without a comment or a block
def apply_items:
  pr_ready_comment as $c
  | if $c == null then []
    else
      (($c.body // "") | split("\n")) as $lines
      | [ apply_block_indexes($lines)[] | apply_parse($lines[.]) ]
    end;

# The indexes of the item lines, ticked or not, of the before-merge block in $lines
def before_merge_indexes($lines):
  block_after($lines; [ range(0; $lines | length)
                        | select($lines[.] | heading_text | startswith("before the merge") and endswith(":")) ]
                      | first);

# The open items of the before-merge block in the newest PR-ready comment, as their text: unticked
# and not struck through. Its header is any line that reads `before the merge` … `:` (heading_text), so
# `Before the merge, Håkan:` and a looser spelling both hold. A tick in Linear or Done on the desk
# clears a step, and the last one releases the hold: the Merge line's before-merge hold then counts as
# the session's consent to merge. [] without a comment or a block.
def before_merge_items:
  pr_ready_comment as $c
  | if $c == null then []
    else
      (($c.body // "") | split("\n")) as $lines
      | [ before_merge_indexes($lines)[]
          | $lines[.]
          | select(test("^\\s*[-*] \\[ \\] ") and (dropped_line | not))
          | sub("^\\s*[-*] \\[ \\] "; "") | trim ]
    end;

# Reduce a GitHub pullRequest node to { state, removedAt, removedReason, unresolved,
# copilotThreads, threads, threadsTruncated, conflicting, draft, mergeable, mergeStateStatus, review,
# ci, mergeCommit, copilot }. mergeCommit is the merge commit's oid, null while unmerged. review is
# GitHub's reviewDecision (APPROVED, REVIEW_REQUIRED, CHANGES_REQUESTED or null).
# ci is the checks rollup state of the last commit (string or null). copilot is "reviewed" once
# Copilot has a review on the PR, "requested" while it is a requested reviewer, else "none".
# threads counts every unresolved review thread, whoever spoke last: main's ruleset needs them all
# resolved to merge. threadsTruncated is true when the query saw only the first page of threads, so
# threads may undercount and desk_verdict refuses to merge.
# unresolved counts open review threads a person or Copilot spoke last in, and copilotThreads the
# Copilot share of them: other bots and the agent's own replies, which leave a thread open on
# purpose, don't count.
# conflicting is true for CONFLICTING, false for MERGEABLE and null for UNKNOWN (GitHub computes
# it lazily), which step resolves to the previous value. A conflict beats failing checks: they are
# stale, and the rebase reruns them. draft and mergeable (the raw value, null when missing) and
# mergeStateStatus are only recorded: the desk reads draft and UNKNOWN as reasons not to merge.
# reviewDismissed is true when no person approves the head and some person's latest review is a
# dismissed one or an approval of an older commit: an approval a push made stale. anyApprover is
# true while branch protection waits on any approver (REVIEW_REQUIRED); the desk tells the kind
# apart with reviewPaths.
def copilot_login: "copilot-pull-request-reviewer";

def pr_state:
  (.timelineItems.nodes // [] | last) as $r
  | ((.commits.nodes // [] | last | .commit.statusCheckRollup.state) // null) as $ci
  | [ (.reviewThreads.nodes // [])[] | select(.isResolved | not)
      | (.comments.nodes // [] | last)
      | select(. != null and ((.body // "") | startswith("**Agent") | not))
      | select(.author.__typename != "Bot" or .author.login == copilot_login) ] as $open
  | {
      state: (
        if .state == "MERGED" then "merged"
        elif .state == "CLOSED" then "closed"
        elif .mergeable == "CONFLICTING" then "conflicting"
        elif $ci == "FAILURE" or $ci == "ERROR" then "failing"
        elif .mergeQueueEntry != null then "queued"
        else "open"
        end),
      removedAt: ($r.createdAt // null),
      removedReason: ($r.reason // null),
      unresolved: ($open | length),
      copilotThreads: ([ $open[] | select(.author.login == copilot_login) ] | length),
      threads: ([ (.reviewThreads.nodes // [])[] | select(.isResolved | not) ] | length),
      threadsTruncated: (.reviewThreads.pageInfo.hasNextPage == true),
      conflicting: (if .mergeable == "CONFLICTING" then true elif .mergeable == "MERGEABLE" then false else null end),
      draft: (.isDraft == true),
      mergeable: (.mergeable // null),
      mergeStateStatus: (.mergeStateStatus // null),
      review: (.reviewDecision // null),
      reviewDismissed: (
        .headRefOid as $head
        | [ (.latestReviews.nodes // [])[] | select(.author.__typename == "User") ] as $people
        | $head != null
          and (any($people[]; .state == "APPROVED" and .commit.oid == $head) | not)
          and any($people[]; .state == "DISMISSED"
                             or (.state == "APPROVED" and .commit.oid != null and .commit.oid != $head))),
      anyApprover: (.reviewDecision == "REVIEW_REQUIRED"),
      oid: (.headRefOid // null),
      mergedAt: (.mergedAt // null),
      mergeCommit: (.mergeCommit.oid // null),
      ci: $ci,
      copilot: (
        if any((.reviews.nodes // [])[]; (.author.login // "") | startswith("copilot-pull-request-reviewer")) then "reviewed"
        elif any((.reviewRequests.nodes // [])[];
                 (.requestedReviewer.login // "" | ascii_downcase) as $l
                 | ($l | startswith("copilot-pull-request-reviewer")) or $l == "copilot") then "requested"
        else "none" end)
    };

# Text of the first description line that starts with "**Next:** ", trimmed, else null
def next_line:
  [ (.description // "") | split("\n")[] | select(startswith("**Next:** ")) | ltrimstr("**Next:** ") | trim ]
  | first;

# { wait: copilot|ci, pr, sha, since } from a
# "**Next:** Waiting: <copilot|CI> · PR #<n>[ @ <sha>] · since <time>" line: the ticket is parked
# on an external wait. A CI wait names the pushed commit, so checks of the commit before it
# don't count; a CI marker without one resolves only by timing out. Linear stores `PR #123` as `PR [owner/repo#123](url)` once the PR is attached, so
# both read. Else null.
# Linear rewrites a bare `PR #123` once the PR is attached, into `[owner/repo#123](url)` or into
# a link titled with the PR's name, which drops the number. The skill writes the marker as a code
# span, which Linear leaves alone; the older forms still read where the number survived.
def parked:
  [ next_line // empty
    | ltrimstr("`") | rtrimstr("`")
    | capture("^Waiting: (?<wait>[A-Za-z]+) · PR (?:#|\\[[^\\]#]*#)?(?<pr>[0-9]+)(?:\\]\\([^)]*\\))?(?: @ (?<sha>[0-9a-f]{7,40}))? · since (?<at>[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z)$")
    | { wait: (.wait | ascii_downcase), pr: (.pr | tonumber), sha: (.sha // null), since: (.at | epoch) }
    | select(.wait == "copilot" or .wait == "ci") ]
  | first;

# The issue's agent:* label name, else null
def agent_label:
  [ (.labels.nodes // [])[].name | select(startswith("agent:")) ] | first;

# The report's lines: the description before its `## Plan` heading, so a plan's own "Open questions"
# never count
def report:
  ((.description // "") | split("\n")) as $l
  | ([ range(0; $l | length) | select($l[.] | test("^##\\s+plan\\s*$"; "i")) ] | first) as $i
  | if $i == null then $l else $l[:$i] end;

# --- Auto-merge: the watch merges an agent PR on no hold path itself (run.sh watch_prs) ---

# [{ glob, reason }] from the text of hold-paths.txt: one `<glob>  # <reason>` per line, with
# blank and `#` lines skipped. A line in any other form is an error, never a hold dropped unseen
def hold_globs:
  [ split("\n")[] | trim | select(. != "" and (startswith("#") | not))
    | . as $line
    | ([ capture("^(?<glob>[^\\s#]+)(?:\\s*#\\s*(?<reason>.*))?$") ] | first
       // error("hold-paths.txt: unreadable line: \($line)"))
    | { glob, reason: ((.reason // "") | trim) }
    # A misspelt mark would drop a glob from the ruleset unseen
    | if (.reason | test("^(kernel|ruleset)\\b"; "i"))
         and ((.reason | startswith("kernel: ") or startswith("kernel, ruleset: ")) | not)
      then error("hold-paths.txt: unreadable mark: \($line)") else . end ];

# An anchored regex for a hold glob: `**/` is any run of directories, `**` any path, `*` any run
# without `/`, `?` one character but `/`; everything else is literal
def glob_re:
  "^"
  + ([ scan("\\*\\*/|\\*\\*|\\*|\\?|[^*?]+")
       | if . == "**/" then "(?:.*/)?"
         elif . == "**" then ".*"
         elif . == "*" then "[^/]*"
         elif . == "?" then "[^/]"
         else gsub("(?<c>[.+^$(){}|\\[\\]\\\\])"; "\\\(.c)") end ] | join(""))
  + "$";

# { path, glob, reason } for each changed path a hold glob matches, in path order
def hold_matches($files; $holds):
  [ ($files | unique)[] as $p | $holds[] as $h | select($p | test($h.glob | glob_re))
    | { path: $p, glob: $h.glob, reason: $h.reason } ];

# The PR's changed files that need Håkan's review, from a pullRequest node and main's branch rules
# (GET rules/branches/main): those the pull_request rule's required_reviewers file patterns match.
# Never keyed on reviewDecision: GitHub reads null for a required_reviewers rule. null when the
# rules were not read or name no pattern, or GitHub gave only the first page of files, where a match
# may sit past it
def review_paths($rules):
  if ($rules | type) != "array" then null
  elif .files.pageInfo.hasNextPage == true then null
  else [ $rules[] | select(.type == "pull_request") | (.parameters.required_reviewers // [])[]
         | (.file_patterns // [])[] | select(type == "string") | glob_re ] as $res
    | if ($res | length) == 0 then null
      else [ (.files.nodes // [])[] | .path | select(type == "string")
             | select(. as $p | any($res[]; . as $re | $p | test($re))) ] | unique end
  end;

# Whether main's ruleset still wants Håkan's approval on GitHub before the PR can merge:
# { paths, approved, verdict }. paths is review_paths. approved is true for an APPROVED latest
# review of the head commit by a person, never the app. verdict is null when no rule names a
# pattern, when it is approved, or when no changed file matches, else why the merge waits; rules
# unread or a file list cut short refuse rather than pass unchecked
def ruleset_gate($rules):
  review_paths($rules) as $p
  | .headRefOid as $head
  | any((.latestReviews.nodes // [])[]; .state == "APPROVED" and .author.__typename == "User"
        and .commit.oid != null and .commit.oid == $head) as $ok
  | ([ ($rules // [])[]? | select(.type == "pull_request") | (.parameters.required_reviewers // [])[]
       | (.file_patterns // [])[] | select(type == "string") ] | length > 0) as $patterns
  | { paths: $p, approved: $ok,
      verdict: (if ($rules | type) != "array" then "main's branch rules were not read"
                elif ($patterns | not) or $ok then null
                elif .files == null then "the PR's files were not read"
                elif .files.pageInfo.hasNextPage == true then "too many changed files to check for Håkan's review"
                elif (($p // []) | length) == 0 then null
                else "needs Håkan's approval on GitHub (\($p[0])"
                     + (if ($p | length) > 1 then ", +\(($p | length) - 1) more" else "" end) + ")" end) };

# True when the PR changes a file main's ruleset wants Håkan's review for and he has not approved
def review_needed($rules):
  ruleset_gate($rules) | (((.paths // []) | length) > 0 and (.approved | not));

# The runs a desk rerun asks GitHub to rerun the failed jobs of, from the Actions API's run list
# for the PR's head ($head, its full sha): the newest run of each workflow on that head, when it
# finished as a failure, timed out or was cancelled, and has been attempted fewer than 3 times, so a
# stuck button can't loop. `ok <run id>...`, else why not.
def rerun_pick($head):
  [ (.workflow_runs // [])[] | select(.head_sha == $head) ]
  | group_by(.workflow_id)
  | map(max_by(.created_at, .id))
  | map(select(.status == "completed" and (.conclusion | IN("failure", "timed_out", "cancelled"))))
  | if length == 0 then "no failed check on the head"
    elif all(.[]; (.run_attempt // 1) >= 3) then "rerun 3 times already"
    else "ok " + ([ .[] | select((.run_attempt // 1) < 3) | .id | tostring ] | join(" ")) end;

# The scheduler's verdict on a desk copilot, merge or rerun command, from the pullRequest node it just read
# (run.sh desk_pr_check) and main's branch rules (null but for merge): `ok <node id> <head oid>`, else
# why not. The desk's buttons use the same rules on the watch entry (apps/desk), so a refusal here
# means the PR changed since the desk read it.
def desk_verdict($kind; $rules):
  pr_state as $s
  | (if $kind == "merge" then ruleset_gate($rules).verdict else null end) as $g
  | if .state != "OPEN" then "PR is \((.state // "unknown") | ascii_downcase)"
    elif $kind == "copilot" then
      if $s.copilot == "reviewed" then "Copilot has reviewed it"
      elif $s.copilot == "requested" then "Copilot review already requested"
      else "ok \(.id) \(.headRefOid)" end
    # Which runs failed is read next, from the Actions API (rerun_pick)
    elif $kind == "rerun" then "ok \(.id) \(.headRefOid)"
    elif $kind != "merge" then "unknown kind"
    elif .isDraft == true then "PR is a draft"
    elif .mergeQueueEntry != null then "already in the merge queue"
    elif .mergeable == "CONFLICTING" then "conflicts with main"
    elif .mergeable != "MERGEABLE" then "GitHub has not checked for conflicts yet"
    elif $s.ci != "SUCCESS" then "checks \(($s.ci // "missing") | ascii_downcase)"
    elif $s.threadsTruncated then "too many review threads to check them all"
    elif $s.threads > 0 then "\($s.threads) unresolved \(if $s.threads == 1 then "thread" else "threads" end)"
    elif $g != null then $g
    else "ok \(.id) \(.headRefOid)" end;

# The PR-ready comment's Merge line for the matches: the first one named, the rest counted
def merge_line($m):
  if ($m | length) == 0 then "Merge: merging on its own: no hold path"
  else "Merge: held: \($m[0].path) matches \($m[0].glob)"
       + (if $m[0].reason != "" then " (\($m[0].reason))" else "" end)
       + (if ($m | length) > 1 then ", +\(($m | length) - 1) more" else "" end)
  end;

# The session's Merge line from raw lines: hold-paths.txt, then the review diff (review-diff.sh).
# Lines before the first `diff --git` are the hold list; after it only the headers count, both
# sides of a rename. A diff with no file in it holds.
#   jq -nrR -L <wt>/tools/cdwr/agent-queue 'include "guard"; hold_check_lines([inputs])' <hold list> <diff>
def hold_check_lines($lines):
  ([ range(0; $lines | length) | select($lines[.] | startswith("diff --git ")) ] | first) as $i
  | if $i == null then "Merge: held: no changed file in the diff"
    else
      ($lines[:$i] | join("\n") | hold_globs) as $holds
      | [ $lines[$i:][] | select(startswith("diff --git ")) ] as $headers
      | [ $headers[] | capture("^diff --git a/(?<a>.*) b/(?<b>.*)$") | .a, .b ] as $files
      # A header in another form (no prefix, quoted paths) holds rather than passing unread
      | if ($holds | length) == 0 then "Merge: held: the hold list is empty"
        elif ($files | length) < 2 * ($headers | length) then "Merge: held: a diff header could not be read"
        else merge_line(hold_matches($files; $holds)) end
    end;

# True when the report says `**Ask me before merging**` on a line of its own
def asks_before_merging:
  any(report[]; trim | test("^\\*\\*ask me before merging\\b"; "i"));

# True for a line of the comment's body that starts with $prefix: bold or not (`**Merge:** …` too),
# as a list item or not
def body_line($prefix):
  (.body // "") | split("\n")
  | any(.[]; trim | sub("^[-*]\\s+"; "") | gsub("\\*\\*"; "") | trim | ascii_downcase | startswith($prefix));

# True for a Merge line of the comment that is exactly the before-merge hold, as the skill writes it
# and `mergeClaimProblem` (apply-list.logic.ts) asks for: `Merge: held: 2 hand-offs before the merge`
def before_hold_line:
  (.body // "") | split("\n")
  | any(.[]; trim | sub("^[-*]\\s+"; "") | gsub("\\*\\*"; "") | trim | ascii_downcase
             | test("^merge: held: [0-9]+ hand-offs? before the merge$"));

# The watch's own verdict on merging a PR by itself, from the pullRequest node it just read, the
# ticket, the parsed hold list and the capability diff ($caps, null when not read): { verdict, claimed, transient }. verdict is `ok <node id> <head
# oid>` or why not. claimed is true when the PR-ready comment says it merges on its own: that is
# the session's consent, never authority, so every rule is checked again here. transient is true
# for a reason that settles by itself or has a notice of its own (pending checks, a conflict).
# Once Håkan comments after the PR-ready comment the merge is his, even after review addressed.
def merge_verdict($node; $holds; $rules; $caps):
  # The review gate stands where it did before the parked and PR-ready checks: mid-round it is not the reason
  desk_verdict("merge"; []) as $d
  | ruleset_gate($rules).verdict as $g
  | ($node | pr_ready_comment) as $c
  | ([ (.files.nodes // [])[] | .path | select(type == "string") ]) as $files
  | ($node | before_merge_items) as $before
  # The Merge line written while steps were due before the merge (`Merge: held: 2 hand-offs before the
  # merge`) counts as consent once none is left open; any other held line stays held
  | (($c != null) and ($c | body_line("merge: merging on its own")
                          or (($before | length) == 0 and before_hold_line))) as $claimed
  | (if ($d | startswith("ok ") | not) then $d
     elif ($node | agent_label) != "agent:review" then "the ticket is not agent:review"
     elif $c == null then "no PR-ready comment"
     elif ($c | body_line("code review:") | not) then "the PR-ready comment has no Code review line"
     # A step due before the merge is Håkan's, so its PR waits for his own merge. It comes before the
     # claim: a comment that rightly says held still shows the steps as the reason
     elif ($before | length) > 0 then
       "\($before | length) hand-off\(if ($before | length) == 1 then "" else "s" end) before the merge"
     elif ($claimed | not) then "the PR-ready comment does not say it merges on its own"
     # A parked wait is a session mid-round: a push is coming, or CI runs on the head it just pushed
     elif ($node | parked) != null then "the ticket is parked on a wait"
     elif $g != null then $g
     elif any(($node.comments.nodes // [])[]; (is_agent | not) and (.createdAt | epoch) > ($c.createdAt | epoch))
       then "Håkan commented after the PR-ready comment"
     elif ($node | asks_before_merging) then "the report says Ask me before merging"
     # Credentials stay Håkan's: a secret write applied after a self-merge would bypass him
     elif any(($node | apply_items)[]; (.dropped | not) and ((.kind // "") | startswith("secret-")))
       then "the Apply list writes a secret"
     # reviewDecision reads null when only a ruleset applies, so a person's latest review counts too
     elif .reviewDecision == "CHANGES_REQUESTED"
          or any((.latestReviews.nodes // [])[]; .state == "CHANGES_REQUESTED" and .author.__typename == "User")
       then "a review requested changes"
     elif .files == null then "the PR's files were not read"
     elif .files.pageInfo.hasNextPage == true then "too many changed files to check them all"
     elif ($files | length) == 0 then "no changed files read"
     elif ($holds | length) == 0 then "the hold list is empty"
     # GitHub gives a renamed file's new path only, so a move out of a held directory can't be seen
     elif any((.files.nodes // [])[]; .changeType == "RENAMED") then "a file was renamed, and GitHub doesn't give its old path"
     else (hold_matches($files; $holds) as $m
           | if ($m | length) > 0 then merge_line($m) | sub("^Merge: held: "; "")
           # The capability diff (capabilities.sh) comes last, so a held path still names the hold path
           elif $caps == null then "the capability diff was not read"
           elif ($caps.widened | length) > 0 then
             "widens the agent's capabilities: \($caps.widened[0])"
             + (if ($caps.widened | length) > 1 then ", +\($caps.widened | length - 1) more" else "" end)
           else $d end)
     end) as $v
  | { verdict: $v, claimed: $claimed,
      transient: (($v | startswith("ok ") | not)
                  # Review feedback is a session's pick, and Håkan knows his own comment
                  and ($v | test("^(PR is |checks |GitHub has not checked|already in the merge queue|conflicts with main|[0-9]+ unresolved thread|too many review threads|Håkan commented|the ticket is parked|the ticket is not agent:review|main's branch rules were not read|the capability diff was not read)"))) };

# --- The guard config: what the desk adds to the hold list (README, "Guard config") ---

# The areas a desk row may set to `hold` or `self-merge`, and their globs. The kernel defines them, so
# a row can only name one of these. `self-merge` adds nothing: the hold list still holds inside an
# area, since the config only ever adds holds and never releases a glob of hold-paths.txt.
def guard_areas:
  [ { area: "skills", globs: [ ".claude/skills/**" ] },
    { area: "agents", globs: [ ".claude/agents/**" ] },
    { area: "queue", globs: [ "tools/cdwr/agent-queue/**", "tools/cdwr/src/commands/agent/**" ] },
    { area: "desk", globs: [ "apps/desk/**" ] },
    { area: "cms", globs: [ "apps/cms/**", "libs/app-cms/**" ] },
    { area: "headless", globs: [ "apps/headless/**", "libs/app-headless/**" ] } ];

# True for a glob in hold-paths.txt's syntax: no space, no `#`, no leading `/`
def guard_glob_ok: type == "string" and length <= 200 and test("^[A-Za-z0-9._@+*?-][A-Za-z0-9._@+*?/-]*$");

# The hold list with the guard config ($config, guard-config.sh's { holds, areas }) added:
# { holds, error }. holds is $holds plus a desk hold per row (`desk: <reason>`) and the globs of each
# area set to hold (`desk: the <area> area is held`); error is null, or why the config can't be used:
# null (not read), another shape, an unknown area or level, or a glob or reason that doesn't read.
# Nothing in it removes a hold of $holds.
def guard_overlay($holds; $config):
  ([ guard_areas[].area ]) as $known
  | if ($config | type) != "object" then { holds: null, error: "the guard config was not read" }
    elif ($config.holds | type) != "array" or ($config.areas | type) != "array" then
      { holds: null, error: "the guard config has another shape" }
    elif any($config.holds[]; ((.glob | guard_glob_ok) and (.reason | type) == "string"
                              and (.reason | trim | length) > 0) | not) then
      { holds: null, error: "the guard config has a hold that doesn't read" }
    elif any($config.areas[]; (.area as $a | $known | index([$a])) == null
                              or ((.level | IN("hold", "self-merge")) | not)) then
      { holds: null, error: "the guard config names an unknown area or level" }
    else
      { holds: ($holds
                + [ $config.holds[] | { glob, reason: "desk: \(.reason | trim)" } ]
                + [ $config.areas[] | select(.level == "hold") | .area as $a
                    | (guard_areas[] | select(.area == $a) | .globs[])
                    | { glob: ., reason: "desk: the \($a) area is held" } ]),
        error: null }
    end;

# merge_verdict with the guard config: the desk's holds count like the file's. A config that can't
# be used holds a PR that would otherwise merge, as transient, so a read failure never lets one
# through and the next run tries again.
def merge_verdict($node; $holds; $rules; $caps; $config):
  (if $holds == null then null else guard_overlay($holds; $config) end) as $o
  | if $o == null or $o.error == null then merge_verdict($node; ($o.holds // $holds); $rules; $caps)
    else merge_verdict($node; $holds; $rules; $caps) as $r
      | if ($r.verdict | startswith("ok ")) then { verdict: $o.error, claimed: $r.claimed, transient: true }
        else $r end
    end;

# The watch's verdict on merging a revert PR it opened itself (run.sh open_revert), from the
# pullRequest node it just read and the watch entry's revert record: `ok <node id> <head oid>`, or
# why not. The ticket's checks (PR-ready comment, Ask me, Håkan's comments) don't apply: the PR only
# undoes a merge the watch made, so it must be the one commit the watch pushed, on its branch, with
# files among those it recorded, on no hold path of the file or the desk.
def revert_verdict($revert; $holds; $rules; $config):
  desk_verdict("merge"; $rules) as $d
  | (if $holds == null then null else guard_overlay($holds; $config) end) as $o
  | ([ (.files.nodes // [])[] | .path | select(type == "string") ]) as $files
  | if ($d | startswith("ok ") | not) then $d
    elif ($revert | type) != "object" or ($revert.pr // null) == null then "no revert recorded"
    elif .headRefName != $revert.branch then "the head branch is not the revert's"
    elif .headRefOid != $revert.oid then "the head is not the commit the watch pushed"
    elif .commits.totalCount != 1 then "the PR has more than the revert commit"
    elif .reviewDecision == "CHANGES_REQUESTED"
         or any((.latestReviews.nodes // [])[]; .state == "CHANGES_REQUESTED" and .author.__typename == "User")
      then "a review requested changes"
    elif .files == null then "the PR's files were not read"
    elif .files.pageInfo.hasNextPage == true then "too many changed files to check them all"
    elif ($files | length) == 0 then "no changed files read"
    elif any($files[]; . as $f | ($revert.files // []) | index([$f]) == null)
      then "a file is not among the reverted merge's"
    elif $o == null then "the hold list was not read"
    elif $o.error != null then $o.error
    elif ($o.holds | length) == 0 then "the hold list is empty"
    # The recorded files hold both sides of a rename, which GitHub gives only the new path of
    elif (hold_matches($files + ($revert.files // []); $o.holds) | length) > 0
      then merge_line(hold_matches($files + ($revert.files // []); $o.holds)) | sub("^Merge: held: "; "")
    else $d end;

# --- The hold list and main's ruleset ---

# The globs of the parsed hold list whose reason starts with `kernel, ruleset:`, sorted and unique:
# the files that decide what the agent may do, which main's ruleset also holds
def ruleset_globs($holds): [ $holds[] | select(.reason | startswith("kernel, ruleset:")) | .glob ] | unique;

# Three paths a hold glob matches, its wildcards filled shortest, with one character and longest,
# using a character no pattern names literally. Witnesses, not a proof: a pattern built to match
# exactly these could still pass
def glob_samples:
  . as $g
  | [ ["", "", "", "\u0001"], ["\u0001/", "\u0001", "\u0001", "\u0001"],
      ["\u0001/\u0001/", "\u0001/\u0001", "\u0001\u0001", "\u0001"] ][] as $f
  | [ $g | scan("\\*\\*/|\\*\\*|\\*|\\?|[^*?]+")
      | if . == "**/" then $f[0] elif . == "**" then $f[1] elif . == "*" then $f[2]
        elif . == "?" then $f[3] else . end ] | join("");

# Whether the file pattern covers the hold glob: it matches both samples, so `a/**` covers `a/b.sh`
# and `a/*.json`, while `a/*` does not cover `a/**`
def ruleset_covers($pattern): ($pattern | glob_re) as $re | all(glob_samples; test($re));

# The hold list's ruleset globs no required_reviewers file pattern of main's ruleset covers:
# { missing }, sorted. null when the rules were not read. Empty when GitHub asks Håkan's review for
# every one, so a self-merged change that skips merge_verdict still can't loosen the guard. A broad
# pattern covering more is intended.
def ruleset_drift($rules; $holds):
  if ($rules | type) != "array" then null
  else
    [ $rules[] | select(.type == "pull_request") | (.parameters.required_reviewers // [])[]
      | (.file_patterns // [])[] | select(type == "string") ] as $p
    | { missing: [ ruleset_globs($holds)[] | select(. as $g | any($p[]; . as $q | $g | ruleset_covers($q)) | not) ] }
  end;
