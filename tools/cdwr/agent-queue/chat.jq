# One line of a chat turn's `claude --output-format stream-json` output in, the chat_events rows it
# makes out, as one array (empty for a line that makes none). Run by chat.sh with --arg thread.
# Text, tool use and tool results become rows as they are. A fenced block tagged cdwr-ticket-draft or
# cdwr-command-proposal in the agent's text becomes a ticket-draft or command-proposal row once it
# has the shape the desk-command function takes; a block of another shape stays text, so the desk
# never shows a card it would refuse. Large bodies are cut, so a row stays well under the 256 KiB limit.

# A tool body is cut at 16 KiB
def cut: if length > 16384 then .[:16384] + "\n… (cut)" else . end;

def text_of:
  if type == "string" then .
  elif type == "array" then [ .[] | select(.type == "text") | .text ] | join("\n")
  else tojson end;

def ticket: type == "string" and test("^COD-[0-9]+$");
def slug: type == "string" and test("^[a-z0-9][a-z0-9-]{0,62}$");
def sha_or_null: . == null or (type == "string" and test("^[0-9a-f]{7,40}$"));
def only($allowed): type == "object" and (keys - $allowed | length) == 0;

# The args each kind takes in desk-command (parseCommand); the desk checks them again before a card
# can be pressed, and the function once more
def proposal_args($kind):
  if $kind == "merge" or $kind == "copilot" then
    only(["ticket", "pr"]) and (.ticket | ticket) and (.pr | type == "number" and . >= 1 and floor == .)
  elif $kind == "restart" or $kind == "rollback" then
    only(["tenant", "app", "sha"]) and (.tenant | slug) and (.app | slug) and (.sha | sha_or_null)
  elif $kind == "gate" then
    only(["tenant", "action"]) and (.tenant | slug) and (.action == "open" or .action == "close")
  elif $kind == "drop" then
    only(["ticket", "item", "note"]) and (.ticket | ticket)
      and (.item | type == "string" and length >= 1 and length <= 500)
      and (.note == null or (.note | type == "string" and length <= 500))
  elif $kind == "triage" then
    only(["shortId"]) and (.shortId | type == "string" and test("^[A-Z][A-Z0-9-]{0,40}-[A-Z0-9]+$"))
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

# The text of one assistant message as rows: plain text between the blocks, a card for each block.
# A block ends at a fence on a line of its own, so a fence inside the JSON's strings doesn't end it
def text_rows:
  . as $t
  | [ match("```cdwr-(ticket-draft|command-proposal)[ \\t]*\\n([\\s\\S]*?)\\n```[ \\t]*(?=\\n|\\z)"; "g") ] as $ms
  | reduce $ms[] as $m ({at: 0, out: []};
      .out += [{kind: "agent-text", body: {text: $t[.at:$m.offset]}}]
      | ($m.captures[0].string) as $k
      | (try ($m.captures[1].string | fromjson) catch null) as $j
      | ([$j | if $k == "ticket-draft" then draft else proposal end][0]) as $card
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
