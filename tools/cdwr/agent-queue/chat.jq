# One line of a chat turn's `claude --output-format stream-json` output in, the chat_events rows it
# makes out, as one array (empty for a line that makes none). Run by chat.sh with --arg thread.
# Text, tool use and tool results become rows as they are. A fenced block tagged cdwr-ticket-draft,
# cdwr-command-proposal, cdwr-label-suggestion or cdwr-ticket-edit in the agent's text becomes a
# ticket-draft, command-proposal, label-suggestion or ticket-edit row once it has the shape the
# desk-command function (or, for labels, the thread's label rules) takes; a block of another shape stays text, so the desk
# never shows a card it would refuse. Large bodies are cut, so a row stays well under the 256 KiB limit.

# A tool body is cut at 16 KiB
def cut: if length > 16384 then .[:16384] + "\n… (cut)" else . end;

def text_of:
  if type == "string" then .
  elif type == "array" then [ .[] | select(.type == "text") | .text ] | join("\n")
  else tojson end;

def ticket: type == "string" and test("^COD-[0-9]{1,9}$");
def slug: type == "string" and test("^[a-z0-9][a-z0-9-]{0,62}$");
def cms_app: type == "string" and test("^cdwr-cms-[a-z0-9][a-z0-9-]{0,59}$");
def sha_or_null: . == null or (type == "string" and test("^[0-9a-f]{7,40}$"));
def trimmed: sub("^\\s+"; "") | sub("\\s+$"; "");
def only($allowed): type == "object" and (keys - $allowed | length) == 0;
# Exactly these keys, as parseCommand counts them
def exactly($keys): only($keys) and length == ($keys | length);

# The args each kind takes in desk-command (parseProposalArgs in
# supabase/functions/_shared/command-args.ts, which the desk checks again before a card can be
# pressed); chat-jq.spec.ts keeps the two in step
def proposal_args($kind):
  if $kind == "merge" or $kind == "copilot" then
    exactly(["ticket", "pr"]) and (.ticket | ticket)
      and (.pr | type == "number" and . >= 1 and . <= 999999 and floor == .)
  elif $kind == "restart" then
    only(["tenant", "app", "sha"]) and (.tenant | slug) and (.app | cms_app) and (.sha | sha_or_null)
  elif $kind == "rollback" then
    only(["tenant", "app", "sha"]) and (.tenant | slug)
      and (.app == "cdwr-cms-\(.tenant)" or .app == "cdwr-headless-\(.tenant)")
      and (.sha | sha_or_null)
  elif $kind == "gate" then
    exactly(["tenant", "action"]) and (.tenant | slug) and (.action == "open" or .action == "close")
  elif $kind == "drop" then
    only(["ticket", "item", "note"]) and (.ticket | ticket)
      and (.item | type == "string" and (trimmed | length >= 1 and length <= 500 and (test("[\\r\\n]") | not)))
      and (.note == null or (.note | type == "string" and (trimmed | length <= 200)))
  elif $kind == "triage" then
    exactly(["shortId"]) and (.shortId | type == "string" and test("^[A-Z][A-Z0-9-]{0,63}$"))
  else false end;

def draft:
  select(only(["title", "description", "ready"])
    and (.title | type == "string" and length >= 1 and length <= 200)
    and (.description | type == "string" and length <= 20000)
    and (.ready | type == "boolean"))
  | {title, description, ready};

def proposal:
  . as $p
  | select(only(["kind", "args", "why"]) and ($p.kind | type == "string")
      and ($p.args | proposal_args($p.kind))
      and ($p.why == null or ($p.why | type == "string" and length <= 500)))
  | {kind, args, why: (.why // null)};

# 1 to 3 labels, each trimmed and lowercased, empty ones dropped, repeats kept once in order; every
# one 1 to 24 of a-z, 0-9 and - (CHAT_LABEL in supabase/functions/_shared/chat-limits.ts)
def label_suggestion:
  select(exactly(["labels"])
    and (.labels | type == "array" and length >= 1 and length <= 3 and all(.[]; type == "string")))
  | [.labels[] | trimmed | ascii_downcase | select(. != "")]
  | reduce .[] as $l ([]; if any(.[]; . == $l) then . else . + [$l] end)
  | select(length >= 1 and all(.[]; test("^[a-z0-9-]{1,24}$")))
  | {labels: .};

# A proposed change to one field of a ticket; before and after are text whatever the field: the
# priority as Linear names it (Urgent, High, Medium, Low or None), the labels as their names joined
# by ", " (empty for none). A card the host would always refuse stays text: a priority outside the
# six names, a title that is empty or over 200 characters, a labels edit that touches a queue label
def label_names: [split(",")[] | trimmed | select(length > 0)] | unique;
def queue_label: ascii_downcase | startswith("agent") or . == "sentry" or . == "renovate" or . == "later";
def edit:
  select(only(["ticket", "field", "before", "after", "why"])
    and (.ticket | ticket)
    and (.field | . == "title" or . == "description" or . == "priority" or . == "labels")
    and (.before | type == "string" and length <= 20000)
    and (.after | type == "string" and length <= 20000)
    and (.why == null or (.why | type == "string" and length <= 500)))
  | select(if .field == "priority" then
        all(.before, .after; . == "None" or . == "No priority" or . == "Urgent" or . == "High" or . == "Medium" or . == "Low")
      elif .field == "title" then (.after | length >= 1 and length <= 200)
      elif .field == "labels" then
        (((.after | label_names) - (.before | label_names)) + ((.before | label_names) - (.after | label_names)) | any(queue_label) | not)
      else true end)
  | {ticket, field, before, after, why: (.why // null)};

# The text of one assistant message as rows: plain text between the blocks, a card for each block.
# A block ends at a fence on a line of its own, so a fence inside the JSON's strings doesn't end it
def text_rows:
  . as $t
  | [ match("```cdwr-(ticket-draft|command-proposal|label-suggestion|ticket-edit)[ \\t]*\\n([\\s\\S]*?)\\n```[ \\t]*(?=\\n|\\z)"; "g") ] as $ms
  | reduce $ms[] as $m ({at: 0, out: []};
      .out += [{kind: "agent-text", body: {text: $t[.at:$m.offset]}}]
      | ($m.captures[0].string) as $k
      | (try ($m.captures[1].string | fromjson) catch null) as $j
      | ([$j | if $k == "ticket-draft" then draft elif $k == "label-suggestion" then label_suggestion elif $k == "ticket-edit" then edit else proposal end][0]) as $card
      | .out += [if $card != null then {kind: $k, body: $card}
                 else {kind: "agent-text", body: {text: $m.string, note: "not a valid \($k), shown as text"}} end]
      | .at = $m.offset + $m.length)
  | .out + [{kind: "agent-text", body: {text: $t[.at:]}}]
  | map(select(.kind != "agent-text" or (.body.text | test("\\S"))))
  | map(if .kind == "agent-text" then .body.text |= (sub("^\\s+"; "") | sub("\\s+$"; "")) else . end);

def rows:
  if .type == "assistant" then
    [ .message.content[]?
      | if .type == "text" then (.text | text_rows[])
        elif .type == "tool_use" then
          {kind: "tool-use", body: ({id, name} + ((.input // {}) | tojson | if length > 16384
            then {input_text: cut} else {input: fromjson} end))}
        else empty end ]
  elif .type == "user" then
    [ .message.content[]? | select(.type == "tool_result")
      | {kind: "tool-result", body: {id: .tool_use_id, text: (.content | text_of | cut), error: (.is_error == true)}} ]
  else [] end;

rows | map(. + {thread: $thread})
