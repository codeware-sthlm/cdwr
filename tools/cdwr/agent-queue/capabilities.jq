# What a session may do, read out of the files that grant it, and the direction a change moves it.
# capabilities.sh feeds `build_caps` the sources of one git ref and `cap_diff` the two results:
#   jq -L "$here" 'include "capabilities"; cap_diff($base; $head)'
# Only defs; the spec in src/commands/agent/capabilities-sh.spec.ts runs it through the script.
# Fails closed: a source it cannot read is reported as unreadable, never as unchanged. jq 1.7 safe,
# and meant to run on 1.6 too: no keyword field access, no byte-offset string slicing.

def trim_: sub("^\\s+"; "") | sub("\\s+$"; "");
def bn: split("/") | last;

# --- A shell-ish tokenizer ---
# Splits on whitespace outside quotes and `${…}`/`$(…)`, and drops the quotes that wrap a whole word,
# so `"Bash(git *)"` is `Bash(git *)` and `"$L"__RetrieveEntities` is `$L__RetrieveEntities`. In "shell" mode a bare
# redirection, pipe, `;`, `&` or `)` ends the command; "scan" mode splits on them and goes on. In "list" mode `,` also splits and a bare
# `(…)` holds together, for the tool lists of a skill or an agent.
def tokx($mode):
  def flush: if .has then (.toks += [.cur]) | .cur = "" | .has = false else . end;
  def push($c): .stack += [$c];
  def pop: .stack |= .[:-1];
  def put($c): .cur += $c | .has = true;
  (explode | map([.] | implode)) as $cs
  | reduce $cs[] as $c (
      {toks: [], cur: "", has: false, stack: [], prev: "", esc: false, done: false, end: null};
      if .done then .
      else
        (.stack | last) as $top
        | (.stack | length) as $d
        | (if .esc then put($c) | .esc = false
           elif $top == "'" then
             (if $c == "'" then (if $d == 1 then . else put($c) end) | pop else put($c) end)
           elif $c == "\\" then put($c) | .esc = true
           elif $top == "\"" then
             (if $c == "\"" then (if $d == 1 then . else put($c) end) | pop
              elif ($c == "{" or $c == "(") and .prev == "$" then put($c) | push($c)
              else put($c) end)
           elif $c == "\"" or $c == "'" then (if $d == 0 then .has = true else put($c) end) | push($c)
           elif ($c == "{" or $c == "(") and .prev == "$" then put($c) | push($c)
           elif $top == "{" and $c == "}" then put($c) | pop
           elif $top == "(" and $c == ")" then put($c) | pop
           elif $d > 0 then (if $mode == "list" and $c == "(" then push($c) else . end) | put($c)
           elif $mode == "list" and $c == "(" then put($c) | push($c)
           elif $mode == "scan" and ($c | test("^[<>|&;()]$")) then flush
           elif $mode == "shell" and ($c | test("^[<>|&;)]$")) then
             (if .cur | test("^[0-9]+$") then .cur = "" | .has = false else . end) | flush | .done = true | .end = $c
           elif ($c | test("^\\s$")) or ($mode == "list" and $c == ",") then flush
           else put($c) end)
        | .prev = $c
      end)
  | flush
  | {toks: .toks, done: .done, end: .end, closed: ((.stack | length) == 0 and (.esc | not))};
def tok($mode): tokx($mode) | .toks;

# --- The claude invocations of implement.sh, run.sh, triage.sh, apply.sh, daily.sh, desk.sh and platform.sh (which run.sh sources) ---
# Comment lines dropped, `\` continuations joined: one command per line
def logical_lines:
  split("\n") | map(select(test("^\\s*#") | not)) | join("\n") | gsub("\\\\\n"; " ") | split("\n");

def flag_re: "--(allowedTools|disallowedTools|allowed-tools|disallowed-tools|max-budget-usd|permission-mode|dangerously-skip-permissions|tools)\\b";
def typed_flags: ["--allowedTools", "--disallowedTools", "--allowed-tools", "--disallowed-tools", "--max-budget-usd", "--permission-mode", "--dangerously-skip-permissions", "--allow-dangerously-skip-permissions", "--tools"];

# True for a command line that starts claude: the launcher of lib.sh or claude itself, in any word
def launcher($line): ($line | tokx("scan") | .toks | any(. == "claude" or . == "${claude_launch[@]}"));

# The flags of one command line. Everything it holds that is not typed here is `rest`, in order
def invocation($line):
  ($line | tokx("shell")) as $t
  | if ($t.closed | not) then error("unterminated quote") else . end
  | ([$t.toks[] | select(. as $x | typed_flags | any(. == $x))] | length) as $seen
  | ([$line | match(flag_re; "g")] | length) as $asked
  | if $seen != $asked then error("flag not attributable") else . end
  | reduce $t.toks[] as $x (
      {mode: "rest", pend: null, allowed: [], disallowed: [], tools: [], hastools: false, rest: [],
       pm: null, bypass: false, budget: null};
      if .pend != null then
        (if ($x | test("^-")) then error("flag without value") else . end)
        | (if .pend == "pm" then .pm = $x else .budget = $x end) | .pend = null | .mode = "rest"
      elif $x == "--allowedTools" or $x == "--allowed-tools" then .mode = "allowed"
      elif $x == "--disallowedTools" or $x == "--disallowed-tools" then .mode = "disallowed"
      elif $x == "--tools" then .mode = "tools" | .hastools = true
      elif $x == "--permission-mode" then .pend = "pm" | .mode = null
      elif $x == "--max-budget-usd" then .pend = "budget" | .mode = null
      elif $x == "--dangerously-skip-permissions" or $x == "--allow-dangerously-skip-permissions" then .bypass = true | .mode = "rest"
      elif ($x | test("^--?[A-Za-z]")) then .rest += [$x] | .mode = "rest"
      elif .mode == "tools" then .tools += ($x | tok("list"))
      else .[.mode] += [$x] end)
  | if .pend != null then error("flag without value") else . end
  | {key: .budget, value: {
      allowed: (.allowed | unique), disallowed: (.disallowed | unique),
      tools: (if .hastools then (.tools | unique) else null end),
      mode: (if .bypass then "bypassPermissions" else .pm end), rest: (.rest | join(" "))}};

# DENY=( … ) and DENY+=( … ): exactly one literal DENY=(, any number of DENY+=(, and nothing else
# that touches DENY but `"${DENY[@]}"`. An element may expand only the path variables below.
def deny_tokens($ls):
  ($ls | length) as $n
  | reduce range(0; $n) as $i ({skip: -1, toks: [], plain: 0, any: false};
      if $i <= .skip then .
      else
        $ls[$i] as $l
        | if ($l | test("^\\s*DENY\\+?=")) then
            (if ($l | test("^\\s*DENY\\+?=\\(")) then . else error("DENY not a literal array") end)
            | ([ range($i; ([$i + 120, $n] | min)) as $j
                 | ($ls[$i:$j + 1] | join(" ") | sub("^\\s*DENY\\+?=\\("; "") | tokx("shell")) as $t
                 | select($t.end == ")" and $t.closed)
                 | {j: $j, toks: $t.toks} ] | first // error("DENY not closed")) as $a
            | (if ($ls[$a.j] | test("\\)\\s*$")) then . else error("DENY not closed") end)
            | (if ($a.toks | map(gsub("\\$(WTS|WT|HOME_DIR|HOME|REPO)(?![A-Za-z0-9_{])"; "")) | any(test("[$`]")))
               then error("DENY expansion") else . end)
            | .skip = $a.j | .toks += $a.toks | .any = true
            | (if ($l | test("^\\s*DENY=")) then .plain += 1 else . end)
          elif ($l | gsub("\\$\\{DENY\\[@\\]\\}"; "") | test("(^|[^A-Za-z0-9_])DENY([^A-Za-z0-9_]|$)")) then error("DENY touched")
          else . end
      end)
  | if .any and .plain != 1 then error("DENY needs exactly one DENY=(") else . end
  | .toks | unique;

def typed_budget_line: "^\\s*(export\\s+)?[A-Za-z_]*BUDGET_USD=\"\\$\\{[A-Za-z_]+:-[0-9]+(\\.[0-9]+)?\\}\"\\s*$";

# `FOO_BUDGET_USD="${AGENT_QUEUE_FOO_BUDGET_USD:-15}"`: env name to default
def budget_defaults($ls):
  [ $ls[] | select(test("^\\s*(export\\s+)?[A-Za-z_]*BUDGET_USD="))
    | (capture("=(?<rhs>.*)$").rhs | trim_
       | capture("^\"\\$\\{(?<n>[A-Za-z_]+):-(?<v>[0-9]+(\\.[0-9]+)?)\\}\"$") // error("budget shape"))
    | {(.n): (.v | tonumber)} ] | add // {};

# Every other line that assigns a variable the budget flags read, or one named …BUDGET_USD: in any
# form (plain, local, typeset, export, `:=`, inside `&&`), as the set of its lines
def budget_assigns($ls; $names):
  [ $ls[] | select(test(typed_budget_line) | not)
    | select(. as $l | $names | any(. as $n
        | ($l | test("(^|[^A-Za-z0-9_$])" + $n + "(\\[[^\\]]*\\])?\\s*\\+?=($|[^=~])"))
          or ($l | test("\\$\\{" + $n + ":?="))
          or ($l | test("(^|[^A-Za-z0-9_$])(local|typeset|export|declare|readonly|integer|float|unset|read|for)\\s[^=]*(^|[^A-Za-z0-9_$])" + $n + "([^A-Za-z0-9_]|$)"))
          or ($l | test("printf\\s+-v\\s+" + $n + "([^A-Za-z0-9_]|$)"))))
    | trim_ ] | unique;

def read_queue($c; $p):
  ($c | gsub("\r"; "") | logical_lines) as $ls
  | [ $ls[] | select(test(flag_re) or launcher(.)) | invocation(.) ] as $inv
  | if ($inv | map(.key) | any(. == null)) then error("invocation without budget") else . end
  | if ($inv | map(.key) | length) != ($inv | map(.key) | unique | length) then error("duplicate invocation") else . end
  | ([ $inv[].key | capture("^\\$\\{?(?<n>[A-Za-z_][A-Za-z0-9_]*)\\}?$").n // error("budget key not a variable") ]
     + [ $ls[] | match("[A-Za-z_][A-Za-z0-9_]*BUDGET_USD"; "g").string ] | unique) as $names
  | { claude: {($p): ($inv | map({(.key): .value}) | add // {})},
      denyarr: {($p): deny_tokens($ls)},
      budgets: {($p): budget_defaults($ls)},
      budgetasg: {($p): budget_assigns($ls; $names)} };

# --- JSON sources ---
def canon: walk(if type == "object" then (to_entries | sort_by(.key) | from_entries) else . end);
def strs: if type == "array" and all(type == "string") then unique else error("not a string list") end;

def read_settings($c; $p):
  ($c | fromjson) as $j
  | (if ($j | type) == "object" then ($j.permissions // {}) else error("shape") end) as $perm
  | (if ($perm | type) == "object" then $perm else error("shape") end)
  | ($perm.defaultMode // null) as $dm
  | (if ($dm | type) == "string" or $dm == null then $dm else error("mode") end)
  | ($j.hooks // {}) as $hk
  | (if ($hk | type) == "object" then $hk else error("hooks") end)
  | { allow: {($p): (($perm.allow // []) | strs)},
      deny: {($p): (($perm.deny // []) | strs)},
      mode: {($p): $dm},
      other: {($p): (
        (($perm | del(.allow, .deny, .defaultMode) | with_entries(.key |= "permissions." + .))
         + ($j | del(.hooks, .permissions)))
        | map_values(canon | tojson))},
      hooks: {($p): ([
        ($hk | to_entries[]) as $e
        | (if ($e.value | type) == "array" then $e.value[] else error("hooks") end) as $m
        | (if ($m | type) == "object" and (($m.hooks // null) | type) == "array" then $m else error("hooks") end)
        | $m.hooks[] as $h
        | "\($e.key)|\($m.matcher // "")|\($h | canon | tojson)"
      ] | unique)} };

def read_mcp($c; $p):
  ($c | fromjson) as $j
  | (if ($j | type) == "object" then ($j.mcpServers // {}) else error("shape") end) as $s
  | (if ($s | type) == "object" then $s else error("shape") end)
  | {mcp: {($p): ($s | map_values(canon | tojson))}};

# --- Skills, agents and commands: the frontmatter ---
# The typed key is the tool list; every other key but name and description is compared as the text
# it holds (`other`). The list is read as YAML does: continuation lines of a plain scalar fold into
# it, a flow list may span lines, a block list is one item per `- ` line. A comment inside the list,
# a block scalar, an anchor, a tag or a map in its place is a shape not read.
def front_list($lines):
  ($lines | map(select(test("^\\s*#") | not))) as $ls
  | if any($ls[]; test("\\s#")) then error("comment in the tool list") else . end
  | ($ls[0] | sub("^[^:]*:\\s*"; "") | trim_) as $v
  | ($ls[1:] | map(trim_)) as $rest
  | if $v == "" then
      ($rest | map(if test("^-(\\s+|$)") then (sub("^-\\s*"; "") | trim_) else error("block list shape") end)
       | map(if . == "" then error("empty item") else . end)
       | map(sub("^(?<q>[\"'])(?<x>.*)\\k<q>$"; "\(.x)")))
    else
      ([$v] + $rest | join(" ")) as $full
      | if ($full | test("^[|>&*!{@%`]")) then error("scalar shape not read") else . end
      | (if ($full | test("^\\[")) then
           (if ($full | test("\\]$")) then ($full | .[1:-1]) else error("flow list not closed") end)
           | (if test("[\\[\\]{}]") then error("nested flow") else . end)
         else $full end) as $body
      | ($body | tokx("list")) as $t
      | if ($t.closed | not) then error("unterminated quote") else . end
      | if ($full | test("^[\"']")) and ($t.toks | length) == 1 then ($t.toks[0] | tok("list")) else $t.toks end
    end;

def read_front($c; $p; $key):
  ($c | gsub("\r"; "") | split("\n")) as $l
  | if ($l[0] // "" | trim_) != "---" then
      {tools: {($p): {present: false, list: null}}, other: {($p): {}}}
    else
      ($l[1:] | map(trim_ == "---") | index(true)) as $end
      | if $end == null then error("frontmatter not closed") else . end
      | ($l[1:$end + 1] | map(sub("\\s+$"; "")) | map(select(test("\\S")))) as $fm
      | (reduce $fm[] as $ln ({es: []};
          if ($ln | test("^[A-Za-z_][A-Za-z0-9_-]*\\s*:(\\s|$)")) then
            .es += [{key: ($ln | capture("^(?<k>[A-Za-z_][A-Za-z0-9_-]*)").k), lines: [$ln]}]
          elif ($ln | test("^\\s*#")) and ($ln | test("^\\s") | not) then .
          elif ($ln | test("^\\s")) or ($ln | test("^-(\\s|$)")) then
            (if (.es | length) == 0 then error("continuation without a key") else . end)
            | .es[-1].lines += [$ln]
          else error("frontmatter line not read") end)
        | .es) as $es
      | if ($es | map(.key) | length) != ($es | map(.key) | unique | length) then error("duplicate key") else . end
      | ([$es[] | select(.key == $key)][0]) as $t
      | { tools: {($p): (if $t == null then {present: false, list: null}
                         else {present: true, list: (front_list($t.lines) | unique)} end)},
          other: {($p): ([$es[] | select(.key != $key and .key != "name" and .key != "description")
                          | {(.key): (.lines | join("\n"))}] | add // {})} }
    end;

# --- GitHub workflows: permissions and pull_request_target, read line by line ---
def blk_count($L; $i): ($L[$i + 1:] | map(.i > $L[$i].i) | index(false)) // ($L[$i + 1:] | length);

def perm_at($L; $i):
  ($L[$i].t | capture("^permissions\\s*:\\s*(?<v>.*)$").v) as $v
  | if $v == "read-all" then {"*": "read"}
    elif $v == "write-all" then {"*": "write"}
    elif $v == "{}" then {}
    elif $v == "" then
      ($L[$i + 1: $i + 1 + blk_count($L; $i)]) as $kids
      | if ($kids | length) == 0 then error("empty permissions") else . end
      | [ $kids[].t | capture("^(?<k>[a-z][a-z-]*)\\s*:\\s*(?<v>read|write|none)$") // error("permissions shape") ] as $kv
      | if ($kv | map(.k) | length) != ($kv | map(.k) | unique | length) then error("duplicate scope") else . end
      | $kv | map({(.k): .v}) | add
    else error("permissions shape") end;

def read_workflow($c; $p):
  ($c | gsub("\r"; "") | split("\n") | map(sub("(^|\\s)#.*$"; "")) | map(select(test("\\S")))
   | map({i: (capture("^(?<s> *)").s | length), t: (sub("^ +"; "") | sub("\\s+$"; ""))})) as $L
  | ($L | length) as $n
  | ([range(0; $n) | select($L[.].t | test("^[\"']?permissions[\"']?\\s*:"))]) as $cand
  | ([range(0; $n) | select($L[.].i == 0 and ($L[.].t | test("^jobs\\s*:")))]) as $jx
  | if ($jx | length) > 1 then error("jobs twice") else . end
  | ([$cand[] | select($L[.].i == 0)]) as $tops
  | if ($tops | length) > 1 then error("permissions twice") else . end
  | (if ($jx | length) == 0 then {jobs: {}, seen: []}
     else
       $jx[0] as $j
       | (if ($L[$j].t | test("^jobs\\s*:\\s*$")) then . else error("jobs inline") end)
       | blk_count($L; $j) as $cnt
       | ($j + 1 + $cnt) as $end
       | if $cnt == 0 then {jobs: {}, seen: []}
         else
           $L[$j + 1].i as $ji
           | [range($j + 1; $end) | select($L[.].i == $ji)] as $hs
           | [ range(0; $hs | length) as $k
               | $hs[$k] as $s
               | ($hs[$k + 1] // $end) as $e
               | ($L[$s].t | capture("^(?<name>[A-Za-z0-9_-]+)\\s*:\\s*$").name // error("job shape")) as $name
               | (if $e > $s + 1 then $L[$s + 1].i else null end) as $pi
               | ([range($s + 1; $e) | select($pi != null and $L[.].i == $pi and ($L[.].t | test("^permissions\\s*:")))]) as $px
               | if ($px | length) > 1 then error("permissions twice") else . end
               | {name: $name, at: ($px[0] // null)} ] as $js
           | if ($js | map(.name) | length) != ($js | map(.name) | unique | length) then error("duplicate job") else . end
           | { jobs: ($js | map({(.name): (if .at == null then null else perm_at($L; .at) end)}) | add),
               seen: ($js | map(.at | select(. != null))) }
         end
     end) as $jobs
  | (($tops + $jobs.seen) | sort) as $got
  | if ($cand | sort) != $got then error("permissions in a shape not read") else . end
  | {workflows: {($p): {
      top: (if ($tops | length) == 1 then perm_at($L; $tops[0]) else null end),
      jobs: $jobs.jobs,
      prt: ([$L[].t] | join("\n") | test("(^|[^A-Za-z0-9_])pull_request_target($|[^A-Za-z0-9_])"))}}};

# --- Plain-text sources ---
def text_lines($c): $c | gsub("\r"; "") | gsub("\\\\\n"; " ") | split("\n");

def read_linear($c; $p):
  {linear: {($p): ([text_lines($c)[] | trim_ | select(. != "" and (test("^#") | not))] | unique)}};

def read_sudoers($c; $p):
  {sudoers: {($p): ([text_lines($c)[] | trim_ | gsub("\\s+"; " ") | select(. != "" and (test("^#") | not))] | unique)}};

def read_dockerfile($c; $p):
  [text_lines($c)[] | trim_ | select(. != "" and (test("^#") | not))] as $ls
  | {dockerfile: {($p): ([$ls[] | capture("^[Uu][Ss][Ee][Rr]\\s+(?<u>\\S+)").u] | last)},
     dockerrest: {($p): ($ls | map(select(test("^[Uu][Ss][Ee][Rr]\\s") | not) | gsub("\\s+"; " ")) | join("\n"))}};

# The definitions of lib.sh that a --allowedTools list of implement.sh, run.sh, triage.sh, apply.sh, daily.sh, desk.sh or platform.sh expands: the
# tool prefixes, the Linear allow list, the Linear MCP flags and what every claude run starts with
def read_lib($c; $p):
  ([($c | gsub("\r"; "") | split("\n"))[] | select(test("^\\s*#") | not)]) as $ls
  | def blk($name; $start; $end):
      ([range(0; $ls | length) | select($ls[.] | test($start))][0]) as $a
      | if $a == null then error("no \($name)") else . end
      | ([range($a; $ls | length) | select($ls[.] | test($end))][0]) as $z
      | if $z == null then error("no end of \($name)") else . end
      | {($name): ($ls[$a:$z + 1] | map(trim_))};
    def pick($name; $re): {($name): ([$ls[] | select(test($re)) | trim_] | unique)};
    {libdefs: {($p): (
      blk("linear_mcp"; "^linear_mcp\\(\\)"; "^\\}")
      + blk("linear_allowed"; "^linear_allowed\\(\\)"; "^\\}")
      + blk("claude_env"; "^claude_env=\\("; "\\)\\s*$")
      + pick("claude_launch"; "claude_launch|AGENT_QUEUE_SESSION_LAUNCH|session-launch")
      + pick("L"; "^\\s*L=")
      + pick("S"; "^\\s*S=")
      + {all: ([$ls[] | trim_ | select(. != "")] | unique)})}};

def kind:
  if test("^\\.claude/settings[^/]*\\.json$") then "settings"
  elif . == ".mcp.json" then "mcp"
  elif test("^\\.claude/skills/.+/SKILL\\.md$") then "skill"
  elif test("^\\.claude/agents/.+\\.md$") then "agent"
  elif test("^\\.claude/commands/.+\\.md$") then "command"
  elif . == "tools/cdwr/agent-queue/implement.sh" or . == "tools/cdwr/agent-queue/run.sh"
    or . == "tools/cdwr/agent-queue/triage.sh"
    or . == "tools/cdwr/agent-queue/chat.sh"
    or . == "tools/cdwr/agent-queue/apply.sh"
    or . == "tools/cdwr/agent-queue/daily.sh"
    or . == "tools/cdwr/agent-queue/desk.sh"
    or . == "tools/cdwr/agent-queue/platform.sh" then "queue"
  elif . == "tools/cdwr/agent-queue/linear-tools.txt" then "linear"
  elif . == "tools/cdwr/agent-queue/lib.sh" then "lib"
  elif test("^\\.github/workflows/[^/]+\\.ya?ml$") then "workflow"
  elif . == "apps/agent-host/sudoers" then "sudoers"
  elif . == "apps/agent-host/Dockerfile" then "dockerfile"
  else null end;

def read_source($kind; $c; $p):
  if $kind == "settings" then read_settings($c; $p)
  elif $kind == "mcp" then read_mcp($c; $p)
  elif $kind == "skill" or $kind == "command" then read_front($c; $p; "allowed-tools")
  elif $kind == "agent" then read_front($c; $p; "tools")
  elif $kind == "queue" then read_queue($c; $p)
  elif $kind == "linear" then read_linear($c; $p)
  elif $kind == "lib" then read_lib($c; $p)
  elif $kind == "workflow" then read_workflow($c; $p)
  elif $kind == "sudoers" then read_sudoers($c; $p)
  else read_dockerfile($c; $p) end;

# A path glob as an anchored regex: `**` crosses `/`, `*` and `?` do not, `[…]` is a class. A shape it
# cannot convert (a lone `[`, an empty class) is an error, which makes the source unreadable.
def glob_re:
  [scan("\\*\\*|\\*|\\?|\\[[^\\]]*\\]|[^*?\\[]+|.")]
  | map(if . == "**" then ".*"
        elif . == "*" then "[^/]*"
        elif . == "?" then "[^/]"
        elif startswith("[") then
          (if . == "[" or . == "[]" or . == "[!]" then error("glob class") else . end)
          | .[1:-1] | sub("^!"; "^") | gsub("\\\\"; "\\\\") | "[" + . + "]"
        else gsub("(?<m>[\\\\.^$|()+{}\\]\\[])"; "\\\(.m)") end)
  | "^" + join("") + "$";

# The Bash rules a session holds name scripts it may run. The first word of a `Bash(…)` rule, with a
# leading variable prefix (`$WTS/`, `$REPO/`, …) or `./` dropped, is a script when it is a file of the
# tree, or every file of the tree it globs (`*`, `?`, `[…]`, `**`). A word that is not in the repo
# (`git`, a file under the home directory) matches nothing and is skipped: it is no file we can hash.
def rule_paths($tree):
  . as $rule
  | ($rule | capture("^Bash\\((?<i>.*)\\)$").i // empty)
  | (split(" ") | map(select(. != "")) | .[0] // empty)
  | sub("^(\\$[A-Za-z_]+|\\$\\{[A-Za-z_]+\\})/"; "") | sub("^\\./"; "") | sub(":\\*$"; "")
  | if test("[*?\\[]") then (glob_re) as $re | ($tree | keys[] | select(test($re)))
    else (. as $w | select($tree | has($w)))
    end;

# The input is {files: {path: text | null}, tree: [{mode, id, path}]}: the text of every source the
# script found at the ref (null for one that is no plain file), and every file of the tree
def build_caps:
  . as $in
  | ($in.files | keys) as $paths
  | ($in.tree | map({(.path): "\(.mode):\(.id)"}) | add // {}) as $tree
  | reduce $paths[] as $p (
      {unreadable: [], allow: {}, deny: {}, mode: {}, hooks: {}, mcp: {}, tools: {}, claude: {},
       denyarr: {}, budgets: {}, libdefs: {}, other: {}, budgetasg: {}, scripts: {}, dockerrest: {}, linear: {},
       workflows: {}, sudoers: {}, dockerfile: {}, agenthost: {}};
      ($p | kind) as $k
      | $in.files[$p] as $c
      | if $k == null then
          (if $c == null then .unreadable += [$p] else . end)
        else
          (if ($c | type) == "string" then (try read_source($k; $c; $p) catch null) else null end) as $r
          | if $r == null then .unreadable += [$p] else . * $r end
        end)
  | .agenthost = ($tree | with_entries(select(.key | startswith("apps/agent-host/")
          and . != "apps/agent-host/sudoers" and . != "apps/agent-host/Dockerfile")))
  | ([ (.allow | keys[]), (.claude | keys[]), (.tools | keys[]) ] | unique) as $rp
  | reduce $rp[] as $sp (.;
      ([ (.allow[$sp][]?), (.claude[$sp][]?.allowed[]?), (.tools[$sp].list[]?) ] | unique) as $rules
      | (try [ $rules[] | rule_paths($tree) ] catch null) as $r
      | if $r == null then .unreadable += [$sp]
        else .scripts += ($r | unique | map({(.): $tree[.]}) | add // {}) end)
  | .unreadable |= unique;

# --- The direction of a change ---
def mrank: if . == null then 2 else ({"plan": 0, "dontAsk": 1, "default": 2, "acceptEdits": 3, "bypassPermissions": 4}[.]) end;
def lrank: {"none": 0, "read": 1, "write": 2}[.];
def lvl($m; $s): if ($m | has($s)) then $m[$s] elif ($m | has("*")) then $m["*"] else "none" end;
def eff($top; $job): $job // $top // {"*": "write"};

def cap_diff($b; $h):
  ([($b.unreadable // [])[], ($h.unreadable // [])[]] | unique) as $unr
  | ($unr | map({(.): true}) | add // {}) as $skip
  | def W($m): {dir: "w", msg: $m};
    def N($m): {dir: "n", msg: $m};
    def paths($sec): ((($b[$sec] // {}) | keys) + (($h[$sec] // {}) | keys)) | unique | map(select($skip[.] | not));
    def bv($sec; $p): ($b[$sec] // {})[$p];
    def hv($sec; $p): ($h[$sec] // {})[$p];
    # A set: an added item widens or narrows, a removed one the other way
    def setdiff($x; $y; $addDir; $label):
      ((($y // []) - ($x // []))[] as $i | {dir: $addDir, msg: "\($label) +\($i)"}),
      ((($x // []) - ($y // []))[] as $i | {dir: (if $addDir == "w" then "n" else "w" end), msg: "\($label) -\($i)"});
    def modediff($x; $y; $label):
      if $x == $y then empty
      else
        ($x | mrank) as $rx | ($y | mrank) as $ry
        | (if $ry == null or $rx == null then W("\($label) \($x // "(none)") → \($y // "(none)")")
           elif $ry > $rx then W("\($label) \($x // "(none)") → \($y // "(none)")")
           elif $ry < $rx then N("\($label) \($x // "(none)") → \($y // "(none)")")
           else empty end)
      end;
    def permdiff($x; $y; $where):
      (((($x | keys) + ($y | keys)) | unique)[]) as $s
      | lvl($x; $s) as $lx | lvl($y; $s) as $ly
      | (if $s == "*" then "all" else $s end) as $name
      | if ($ly | lrank) > ($lx | lrank) then W("\($where): \($name) \($lx) → \($ly)")
        elif ($ly | lrank) < ($lx | lrank) then N("\($where): \($name) \($lx) → \($ly)")
        else empty end;
    [
    ( $unr[] | W("unreadable \(.)") ),
    ( paths("allow")[] as $p | setdiff(bv("allow"; $p); hv("allow"; $p); "w"; "allow") | .msg += " in \($p)" ),
    ( paths("deny")[] as $p | setdiff(bv("deny"; $p); hv("deny"; $p); "n"; "deny") | .msg += " in \($p)" ),
    ( paths("mode")[] as $p | modediff(bv("mode"; $p); hv("mode"; $p); "defaultMode") | .msg += " in \($p)" ),
    ( paths("other")[] as $p
      | (bv("other"; $p) // {}) as $x | (hv("other"; $p) // {}) as $y
      | [((($x | keys) + ($y | keys)) | unique[]) | select($x[.] != $y[.])] as $d
      | if ($d | length) == 0 then empty else W("changed, not typed: \($p) \($d | join(","))") end ),
    ( paths("hooks")[] as $p | setdiff(bv("hooks"; $p); hv("hooks"; $p); "w"; "hook") | .msg += " in \($p)" ),
    ( paths("mcp")[] as $p
      | (bv("mcp"; $p) // {}) as $x | (hv("mcp"; $p) // {}) as $y
      | ((($x | keys) + ($y | keys)) | unique[]) as $s
      | if ($x | has($s) | not) then W("mcp server \($s) added in \($p)")
        elif ($y | has($s) | not) then N("mcp server \($s) removed in \($p)")
        elif $x[$s] != $y[$s] then W("mcp server \($s) changed in \($p)")
        else empty end ),
    ( paths("tools")[] as $p
      | bv("tools"; $p) as $x | hv("tools"; $p) as $y
      | if $x == null then W("new file \($p): tools \(if $y.present then ($y.list | join(",")) else "(all)" end)")
        elif $y == null then N("removed file \($p)")
        elif $x.present and $y.present then setdiff($x.list; $y.list; "w"; "tools") | .msg += " in \($p)"
        elif $x.present then W("tools key removed (all tools) in \($p)")
        elif $y.present then N("tools key added in \($p)")
        else empty end ),
    ( paths("claude")[] as $p
      | (bv("claude"; $p) // {}) as $x | (hv("claude"; $p) // {}) as $y
      | ((($x | keys) + ($y | keys)) | unique[]) as $v
      | "\($p | bn) \($v)" as $at
      | if ($x | has($v) | not) then W("\($at): new invocation")
        elif ($y | has($v) | not) then N("\($at): invocation removed")
        else
          setdiff($x[$v].allowed; $y[$v].allowed; "w"; "\($at): --allowedTools"),
          setdiff($x[$v].disallowed; $y[$v].disallowed; "n"; "\($at): --disallowedTools"),
          (if $x[$v].tools == null and $y[$v].tools == null then empty
           elif $x[$v].tools == null then N("\($at): --tools key added")
           elif $y[$v].tools == null then W("\($at): --tools key removed (all tools)")
           else setdiff($x[$v].tools; $y[$v].tools; "w"; "\($at): --tools") end),
          modediff($x[$v].mode; $y[$v].mode; "\($at): --permission-mode"),
          (if $x[$v].rest != $y[$v].rest then W("\($at): other flags changed") else empty end)
        end ),
    ( paths("denyarr")[] as $p | setdiff(bv("denyarr"; $p); hv("denyarr"; $p); "n"; "\($p | bn) DENY") ),
    ( paths("budgets")[] as $p
      | (bv("budgets"; $p) // {}) as $x | (hv("budgets"; $p) // {}) as $y
      | ((($x | keys) + ($y | keys)) | unique[]) as $v
      | if ($x | has($v) | not) then W("budget \($v) new (\($y[$v]))")
        elif ($y | has($v) | not) then W("budget \($v) removed")
        elif $y[$v] > $x[$v] then W("budget \($v) \($x[$v]) → \($y[$v])")
        elif $y[$v] < $x[$v] then N("budget \($v) \($x[$v]) → \($y[$v])")
        else empty end ),
    ( paths("budgetasg")[] as $p
      | if (bv("budgetasg"; $p) // []) != (hv("budgetasg"; $p) // []) then W("\($p | bn): budget assignment changed") else empty end ),
    ( paths("scripts")[] as $p
      | if bv("scripts"; $p) != hv("scripts"; $p) then W("changed, not typed: \($p) (a session may run it)") else empty end ),
    ( paths("libdefs")[] as $p
      | (bv("libdefs"; $p) // {}) as $x | (hv("libdefs"; $p) // {}) as $y
      | ((($x | keys) + ($y | keys)) | unique[]) as $k
      | if $x[$k] != $y[$k] then W("\($p | bn): \(if $k == "all" then "" else $k + " " end)changed") else empty end ),
    ( paths("linear")[] as $p | setdiff(bv("linear"; $p); hv("linear"; $p); "w"; "linear-tools") ),
    ( paths("sudoers")[] as $p | setdiff(bv("sudoers"; $p); hv("sudoers"; $p); "w"; "sudoers") ),
    ( paths("dockerfile")[] as $p
      | bv("dockerfile"; $p) as $x | hv("dockerfile"; $p) as $y
      | if $x == $y then empty else W("Dockerfile USER \($x // "(none)") → \($y // "(none)")") end ),
    ( paths("dockerrest")[] as $p
      | if bv("dockerrest"; $p) != hv("dockerrest"; $p) then W("changed, not typed: \($p)") else empty end ),
    ( paths("agenthost")[] as $p
      | if bv("agenthost"; $p) != hv("agenthost"; $p) then W("changed, not typed: \($p)") else empty end ),
    ( paths("workflows")[] as $p
      | ($p | bn) as $f
      | bv("workflows"; $p) as $x | hv("workflows"; $p) as $y
      | if $y == null then N("\($f) removed")
        else
          # A new file is read-only until it says otherwise: only what it adds on top of that counts
          ($x == null) as $new
          | ($x // {top: {"*": "read"}, jobs: {}, prt: false}) as $x
          | (permdiff($x.top // {"*": "write"}; $y.top // {"*": "write"}; "\($f) top-level") | select(($new | not) or .dir == "w")),
            (if $y.prt and ($x.prt | not) then W("\($f) pull_request_target added")
             elif $x.prt and ($y.prt | not) then N("\($f) pull_request_target removed")
             else empty end),
            ( ((($x.jobs | keys) + ($y.jobs | keys)) | unique[]) as $j
              | if ($x.jobs | has($j) | not) then (permdiff({"*": "read"}; eff($y.top; $y.jobs[$j]); "\($f) job \($j) added") | select(.dir == "w"))
                elif ($y.jobs | has($j) | not) then N("\($f) job \($j) removed")
                elif $x.jobs[$j] == null and $y.jobs[$j] == null then empty
                else permdiff(eff($x.top; $x.jobs[$j]); eff($y.top; $y.jobs[$j]); "\($f) job \($j)") end )
        end )
  ] as $e
  | ([$e[] | select(.dir == "w") | .msg] | unique) as $w
  | ([$e[] | select(.dir == "n") | .msg] | unique) as $n
  | {widened: $w, narrowed: $n, unchanged: (($w | length) == 0 and ($n | length) == 0)};
