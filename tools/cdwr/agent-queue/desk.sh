#!/bin/zsh
# Sourced by run.sh, after daily.sh: the passes that settle desk presses on this host (idea, refine,
# draft and chat), their queries and helpers. daily.sh's draft_run uses refine_read, draft_why,
# draft_settle, draft_activity, DRAFT_READ and DRAFT_COMMENT from here too. It uses run.sh's helpers
# and globals (note, record, linear, watch, watch_err, telemetry_on, telemetry_host, the supabase_*
# calls, CLOSE_COMMENT, LABEL_PART, CLOSE_PARENT, DESK_STALE_SECS…), so it never runs on its own.

# Idea decisions: Yes and No on a suggestion card (DESK.md). The ticket as idea_pass checks it, with
# the agent:ready label and the team's canceled state it may write
read -r -d '' IDEA_READ <<'GQL' || true
query($id: String!) {
  issue(id: $id) {
    id identifier
    team { key }
    state { type }
    labels(first: 20) { nodes { name } }
    # dismiss_pass and sentry_dismiss_pass: a dismissal comment an earlier press posted, so it is not posted twice
    deskDismissed: comments(first: 1, filter: { body: { startsWith: "**Agent: dismissed on the desk**" } }) { nodes { id } }
  }
  issueLabels(filter: { name: { eq: "agent:ready" } }) { nodes { id team { key } } }
  teams(filter: { key: { eq: "COD" } }) { nodes { states { nodes { id name type position } } } }
}
GQL

# idea_pass: this host's pending idea-accept and idea-decline commands (apply_commands leaves them
# here, where Linear is reachable), each checked against a fresh read of its ticket before the ack
# and written after it, as drop_pass does. Only an open agent-idea ticket with no agent label is
# decided, so a second press is refused. Yes posts the queue's `**Agent: accepted on the desk**` and
# then adds agent:ready, which watch.jq counts as Håkan's label only after that comment
# (`accepted_on_desk`); No posts `**Agent: declined on the desk**` with the discard word and cancels
# the ticket, so the word is its last comment, where the suggest skill and the desk read it. A
# comment Linear did not take leaves the command pending for the next tick; a label or cancel it did
# not take after the comment refuses it, so a retry never posts the comment twice.
idea_pass() {
  setopt local_options no_err_exit
  telemetry_on || return 0
  local host rows line id kind actor at ticket word now resp issue verdict why body stamp acked change label state vars ans
  host="$(telemetry_host)"
  now="$(date +%s)"
  rows="$(supabase_select desk_commands "host=eq.$(jq -nr --arg h "$host" '$h | @uri')&status=eq.pending&kind=in.(idea-accept,idea-decline)&order=id.asc&select=id,at,kind,args,actor")"
  for line in ${(f)"$(jq -c '.[] | {id, kind, actor: (.actor // "unknown"), ticket: (.args.ticket // ""), word: (.args.word // ""),
      at: (.at | tostring | sub("\\.[0-9]+"; "") | sub("\\+00(:00)?$"; "Z") | fromdateiso8601? // 0)}' <<<"$rows" 2>/dev/null)"}; do
    id="$(jq -r '.id' <<<"$line")"
    [[ "$id" == <-> ]] || continue
    kind="$(jq -r '.kind' <<<"$line")" actor="$(jq -r '.actor' <<<"$line")" at="$(jq -r '.at' <<<"$line")"
    ticket="$(jq -r '.ticket' <<<"$line")" word="$(jq -r '.word' <<<"$line")"
    verdict=refused why="" issue="" label="" state=""
    if [[ "$at" != <-> ]] || (( now - at > DESK_STALE_SECS )); then why=expired
    elif [[ "$ticket" != COD-<-> ]]; then why="bad ticket"
    elif [[ "$kind" == idea-decline && "$word" != ("not worth it"|"wrong direction"|later|"already decided") ]]; then why="bad word"
    else
      resp="$(linear "$IDEA_READ" "$(jq -nc --arg id "$ticket" '{id: $id}')")"
      # Linear answers an unknown ticket with no data and an error; any other failure is no verdict,
      # and the command stays pending for the next tick
      if jq -e '(.data.issue == null) and ((.errors[0].message // "") | test("not found"; "i"))' >/dev/null 2>&1 <<<"$resp"; then
        resp='{"data":{"issue":null}}'
      fi
      if ! jq -e '(.data | has("issue")) and ((.errors // []) | length == 0)' >/dev/null 2>&1 <<<"$resp"; then
        note "desk command $id ($kind): $ticket was not read, tried again next tick"; continue
      fi
      why="$(jq -r '.data.issue as $i
        | if $i == null then "no such ticket"
          elif ($i.team.key // "") != "COD" then "not a Codeware ticket"
          elif ($i.state.type // "") | IN("completed", "canceled", "duplicate") then "already closed"
          elif ([ $i.labels.nodes[].name ] | index("agent-idea")) == null then "not an agent-idea ticket"
          else ([ $i.labels.nodes[].name | select(startswith("agent:")) ] | first) as $l
            | if $l != null then "already decided: \($l)" else "ok" end
          end' <<<"$resp" 2>/dev/null)"
      issue="$(jq -r '.data.issue.id // empty' <<<"$resp")"
      label="$(jq -r '[.data.issueLabels.nodes[] | select((.team.key // "COD") == "COD")][0].id // empty' <<<"$resp")"
      state="$(jq -r '[.data.teams.nodes[0].states.nodes[]? | select(.type == "canceled")] | sort_by(.name != "Canceled", .position) | first.id // empty' <<<"$resp")"
      if [[ "$why" == ok && "$kind" == idea-accept && -z "$label" ]]; then why="no agent:ready label in team COD"
      elif [[ "$why" == ok && "$kind" == idea-decline && -z "$state" ]]; then why="no canceled state in team COD"
      elif [[ "$why" == ok && -n "$issue" ]]; then verdict=applied why=""
      elif [[ -z "$why" ]]; then why="no answer"; fi
    fi
    stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    acked="$(supabase_patch desk_commands "id=eq.$id&status=eq.pending" "$(jq -nc --arg s "$verdict" --arg n "$why" --arg at "$stamp" \
      '{status: $s, applied_at: $at, note: (if $n == "" then null else $n end)}')")"
    if [[ "$(jq 'length' <<<"$acked" 2>/dev/null)" != 1 ]]; then
      note "desk command $id ($kind): not acked here, left to the tick that did or the next one"
      continue
    fi
    if [[ "$verdict" == applied ]]; then
      if [[ "$kind" == idea-accept ]]; then body="**Agent: accepted on the desk** $actor"
      else body="**Agent: declined on the desk** $word ($actor)"; fi
      ans="$(linear "$CLOSE_COMMENT" "$(jq -nc --arg id "$issue" --arg b "$body" '{id: $id, body: $b}')")"
      if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        if [[ "$(supabase_patch desk_commands "id=eq.$id" '{"status": "pending", "applied_at": null, "note": null}' | jq 'length' 2>/dev/null)" == 1 ]]; then
          note "desk command $id ($kind): the comment on $ticket failed, tried again next tick"
        else
          note "warn: desk command $id ($kind): the comment on $ticket failed and the command reads applied"
          record warn "$ticket" "idea: command $id reads applied, nothing written"
        fi
        continue
      fi
      if [[ "$kind" == idea-accept ]]; then
        vars="$(jq -nc --arg id "$issue" --arg l "$label" '{id: $id, label: $l}')"
        ans="$(linear "$LABEL_PART" "$vars")"
      else
        vars="$(jq -nc --arg id "$issue" --arg s "$state" '{id: $id, state: $s}')"
        ans="$(linear "$CLOSE_PARENT" "$vars")"
      fi
      if ! jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        verdict=refused why="Linear did not take the $([[ "$kind" == idea-accept ]] && print label || print cancel)"
        supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg n "$why" '{status: "refused", note: $n}')" >/dev/null
        record warn "$ticket" "idea: $why after its comment"
      fi
    fi
    if [[ "$verdict" == applied && "$kind" == idea-accept ]]; then change="accepted $ticket from the desk ($actor), agent:ready"
    elif [[ "$verdict" == applied ]]; then change="declined $ticket from the desk ($actor): $word"
    else change="$kind refused from the desk ($actor): $why"; fi
    note "desk command $id ($kind): $verdict${why:+ ($why)}"
    [[ "$ticket" == COD-<-> ]] || ticket=""
    supabase_upsert activity event_id "$(jq -nc --arg id "desk:$id" --arg at "$stamp" --arg change "$change" --arg host "$host" \
      --arg ticket "$ticket" \
      '{event_id: $id, at: $at, ticket: (if $ticket == "" then null else $ticket end), actor: "human", change: $change, host: $host}')" merge
  done
  return 0
}

# desk_open_why: why a ticket read (IDEA_READ's answer on stdin) may not be made ready or dismissed
# from the desk, or `ok`: unknown, outside team COD, closed, another repo's (nx-plugins, enjinex) or
# already held by the queue (any agent: label)
desk_open_why() {
  jq -r '.data.issue as $i
    | if $i == null then "does not exist"
      elif ($i.team.key // "") != "COD" then "is not a Codeware ticket"
      elif ($i.state.type // "") | IN("completed", "canceled", "duplicate") then "is closed"
      elif ([ $i.labels.nodes[].name ] | any(. == "nx-plugins" or . == "enjinex")) then "is another repo'"'"'s ticket"
      else ([ $i.labels.nodes[].name | select(startswith("agent:")) ] | first) as $l
        | if $l != null then "has \($l)" else "ok" end
      end' 2>/dev/null
}

# ready_pass: this host's pending ready commands (apply_commands leaves them here, where Linear is
# reachable), Ready on a ticket of the desk's Tickets page: any open Codeware ticket of this repo
# with no agent: label. Checked against a fresh read, acked, then written as idea_pass does: the
# `**Agent: made ready on the desk** <actor>` comment first, then agent:ready, which watch.jq counts
# as Håkan's label only after that comment (`accepted_on_desk`). A comment Linear did not take leaves
# the command pending for the next tick; a label it did not take refuses it.
ready_pass() {
  setopt local_options no_err_exit
  telemetry_on || return 0
  local host rows line id actor at ticket now resp issue verdict why body stamp acked change label vars ans
  host="$(telemetry_host)"
  now="$(date +%s)"
  rows="$(supabase_select desk_commands "host=eq.$(jq -nr --arg h "$host" '$h | @uri')&status=eq.pending&kind=eq.ready&order=id.asc&select=id,at,args,actor")"
  for line in ${(f)"$(jq -c '.[] | {id, actor: (.actor // "unknown"), ticket: (.args.ticket // ""),
      at: (.at | tostring | sub("\\.[0-9]+"; "") | sub("\\+00(:00)?$"; "Z") | fromdateiso8601? // 0)}' <<<"$rows" 2>/dev/null)"}; do
    id="$(jq -r '.id' <<<"$line")"
    [[ "$id" == <-> ]] || continue
    actor="$(jq -r '.actor' <<<"$line")" at="$(jq -r '.at' <<<"$line")" ticket="$(jq -r '.ticket' <<<"$line")"
    verdict=refused why="" issue="" label=""
    if [[ "$at" != <-> ]] || (( now - at > DESK_STALE_SECS )); then why=expired
    elif [[ "$ticket" != COD-<-> ]]; then why="bad ticket"
    else
      resp="$(refine_read "$IDEA_READ" "$ticket")" ||
        { note "desk command $id (ready): $ticket was not read, tried again next tick"; continue; }
      why="$(desk_open_why <<<"$resp")"
      issue="$(jq -r '.data.issue.id // empty' <<<"$resp")"
      label="$(jq -r '[.data.issueLabels.nodes[] | select((.team.key // "COD") == "COD")][0].id // empty' <<<"$resp")"
      if [[ "$why" == ok && -z "$label" ]]; then why="no agent:ready label in team COD"
      elif [[ "$why" == ok && -n "$issue" ]]; then verdict=applied why=""
      elif [[ -z "$why" || "$why" == ok ]]; then why="no answer"
      else why="$ticket $why"; fi
    fi
    stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    acked="$(supabase_patch desk_commands "id=eq.$id&status=eq.pending" "$(jq -nc --arg s "$verdict" --arg n "$why" --arg at "$stamp" \
      '{status: $s, applied_at: $at, note: (if $n == "" then null else $n end)}')")"
    if [[ "$(jq 'length' <<<"$acked" 2>/dev/null)" != 1 ]]; then
      note "desk command $id (ready): not acked here, left to the tick that did or the next one"
      continue
    fi
    if [[ "$verdict" == applied ]]; then
      body="**Agent: made ready on the desk** $actor"
      ans="$(linear "$CLOSE_COMMENT" "$(jq -nc --arg id "$issue" --arg b "$body" '{id: $id, body: $b}')")"
      if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        if [[ "$(supabase_patch desk_commands "id=eq.$id" '{"status": "pending", "applied_at": null, "note": null}' | jq 'length' 2>/dev/null)" == 1 ]]; then
          note "desk command $id (ready): the comment on $ticket failed, tried again next tick"
        else
          note "warn: desk command $id (ready): the comment on $ticket failed and the command reads applied"
          record warn "$ticket" "ready: command $id reads applied, nothing written"
        fi
        continue
      fi
      vars="$(jq -nc --arg id "$issue" --arg l "$label" '{id: $id, label: $l}')"
      ans="$(linear "$LABEL_PART" "$vars")"
      if ! jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        verdict=refused why="Linear did not take the label"
        supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg n "$why" '{status: "refused", note: $n}')" >/dev/null
        record warn "$ticket" "ready: $why after its comment"
      fi
    fi
    if [[ "$verdict" == applied ]]; then change="made $ticket ready from the desk ($actor), agent:ready"
    else change="ready refused from the desk ($actor): $why"; fi
    note "desk command $id (ready): $verdict${why:+ ($why)}"
    [[ "$ticket" == COD-<-> ]] || ticket=""
    supabase_upsert activity event_id "$(jq -nc --arg id "desk:$id" --arg at "$stamp" --arg change "$change" --arg host "$host" \
      --arg ticket "$ticket" \
      '{event_id: $id, at: $at, ticket: (if $ticket == "" then null else $ticket end), actor: "human", change: $change, host: $host}')" merge
  done
  return 0
}

# dismiss_pass: this host's pending dismiss-batch commands, Dismiss on the desk's pile of tickets
# (1-25 items of ticket and reason). Each item is checked as ready_pass checks a ticket, and must
# still be on the pile (one removed after Apply is refused); one refused item does not stop the
# others. The command is acked once for the whole batch (applied when at least one item can be, else
# refused), then each applied item gets the `**Agent: dismissed on the desk** <reason> (<actor>)`
# comment and the team's canceled state. An item whose comment or cancel Linear did not take is
# refused with the rest and stays on the pile; a later Apply skips the comment when the ticket
# already has one, so it is never posted twice. The command's note lists the refused items. Applied
# tickets leave the desk's dismiss_pile.
dismiss_pass() {
  setopt local_options no_err_exit
  telemetry_on || return 0
  local host rows line id actor at now stamp acked verdict why change count tk reason item resp issue state body vars ans note_text applied_list bad pile posted
  local -a items refused wrote
  host="$(telemetry_host)"
  now="$(date +%s)"
  rows="$(supabase_select desk_commands "host=eq.$(jq -nr --arg h "$host" '$h | @uri')&status=eq.pending&kind=eq.dismiss-batch&order=id.asc&select=id,at,args,actor")"
  for line in ${(f)"$(jq -c '.[] | {id, actor: (.actor // "unknown"), items: (.args.items // []),
      at: (.at | tostring | sub("\\.[0-9]+"; "") | sub("\\+00(:00)?$"; "Z") | fromdateiso8601? // 0)}' <<<"$rows" 2>/dev/null)"}; do
    id="$(jq -r '.id' <<<"$line")"
    [[ "$id" == <-> ]] || continue
    actor="$(jq -r '.actor' <<<"$line")" at="$(jq -r '.at' <<<"$line")"
    count="$(jq -r '.items | if type == "array" then length else 0 end' <<<"$line")"
    items=() refused=() wrote=()
    verdict=refused why=""
    if [[ "$at" != <-> ]] || (( now - at > DESK_STALE_SECS )); then why=expired
    elif [[ "$count" != <-> ]] || (( count < 1 || count > 25 )); then why="bad items"
    else
      # The pile and every item are read before the ack, so an unread one leaves the command pending
      # untouched
      pile="$(supabase_select dismiss_pile "select=ticket")"
      if ! jq -e 'type == "array"' >/dev/null 2>&1 <<<"$pile"; then
        note "desk command $id (dismiss-batch): the pile was not read, tried again next tick"
        continue
      fi
      bad=false
      for item in ${(f)"$(jq -c '.items[] | {ticket: (.ticket // ""), reason: (.reason // "")}' <<<"$line")"}; do
        tk="$(jq -r '.ticket' <<<"$item")" reason="$(jq -r '.reason' <<<"$item")"
        if [[ "$tk" != COD-<-> ]]; then refused+=("$tk is not a ticket"); continue; fi
        if ! jq -e --arg t "$tk" 'any(.[]; .ticket == $t)' >/dev/null 2>&1 <<<"$pile"; then refused+=("$tk is no longer on the pile"); continue; fi
        resp="$(refine_read "$IDEA_READ" "$tk")" || { bad=true; break; }
        why="$(desk_open_why <<<"$resp")"
        issue="$(jq -r '.data.issue.id // empty' <<<"$resp")"
        state="$(jq -r '[.data.teams.nodes[0].states.nodes[]? | select(.type == "canceled")] | sort_by(.name != "Canceled", .position) | first.id // empty' <<<"$resp")"
        posted="$(jq -r '(.data.issue.deskDismissed.nodes // []) | length > 0' <<<"$resp")"
        if [[ "$why" == ok && -z "$state" ]]; then refused+=("$tk has no canceled state in team COD")
        elif [[ "$why" == ok && -n "$issue" ]]; then items+=("$(jq -nc --arg t "$tk" --arg i "$issue" --arg s "$state" --arg r "$reason" --arg p "$posted" '{ticket: $t, issue: $i, state: $s, reason: $r, posted: ($p == "true")}')")
        elif [[ -z "$why" || "$why" == ok ]]; then refused+=("$tk was not answered")
        else refused+=("$tk $why"); fi
      done
      if $bad; then note "desk command $id (dismiss-batch): $tk was not read, tried again next tick"; continue; fi
      why=""
      (( ${#items} > 0 )) && verdict=applied
    fi
    [[ -n "$why" ]] || why="${(j:; :)refused}"
    [[ "$verdict" == applied || -n "$why" ]] || why="no ticket to dismiss"
    note_text="${why:+refused: $why}"
    [[ "$why" == (expired|"bad items") ]] && note_text="$why"
    stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    acked="$(supabase_patch desk_commands "id=eq.$id&status=eq.pending" "$(jq -nc --arg s "$verdict" --arg n "$note_text" --arg at "$stamp" \
      '{status: $s, applied_at: $at, note: (if $n == "" then null else $n end)}')")"
    if [[ "$(jq 'length' <<<"$acked" 2>/dev/null)" != 1 ]]; then
      note "desk command $id (dismiss-batch): not acked here, left to the tick that did or the next one"
      continue
    fi
    if [[ "$verdict" == applied ]]; then
      for item in $items; do
        tk="$(jq -r '.ticket' <<<"$item")" issue="$(jq -r '.issue' <<<"$item")"
        state="$(jq -r '.state' <<<"$item")" reason="$(jq -r '.reason' <<<"$item")"
        body="**Agent: dismissed on the desk** $reason ($actor)"
        if [[ "$(jq -r '.posted' <<<"$item")" == true ]]; then
          note "desk command $id (dismiss-batch): $tk already has its dismissal comment, cancel only"
        elif ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$(linear "$CLOSE_COMMENT" "$(jq -nc --arg id "$issue" --arg b "$body" '{id: $id, body: $b}')")"; then
          refused+=("$tk: Linear did not take the comment")
          record warn "$tk" "dismiss: Linear did not take the comment (command $id)"
          continue
        fi
        vars="$(jq -nc --arg id "$issue" --arg s "$state" '{id: $id, state: $s}')"
        ans="$(linear "$CLOSE_PARENT" "$vars")"
        if ! jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans"; then
          refused+=("$tk: Linear did not take the cancel")
          record warn "$tk" "dismiss: Linear did not take the cancel after its comment (command $id)"
          continue
        fi
        wrote+=("$tk")
      done
      if (( ${#wrote} > 0 )); then
        applied_list="${(j:,:)wrote}"
        supabase_delete dismiss_pile "ticket=in.($applied_list)" >/dev/null
      else
        verdict=refused
      fi
      note_text=""
      (( ${#refused} > 0 )) && note_text="refused: ${(j:; :)refused}"
      if [[ "$verdict" == refused || -n "$note_text" ]]; then
        supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg s "$verdict" --arg n "$note_text" \
          '{status: $s, note: (if $n == "" then null else $n end)}')" >/dev/null
      fi
    fi
    if [[ "$verdict" == applied ]]; then change="dismissed ${(j:, :)wrote} from the desk ($actor)"
    else change="dismiss-batch refused from the desk ($actor): ${note_text:-$why}"; fi
    note "desk command $id (dismiss-batch): $verdict${note_text:+ ($note_text)}"
    supabase_upsert activity event_id "$(jq -nc --arg id "desk:$id" --arg at "$stamp" --arg change "$change" --arg host "$host" \
      '{event_id: $id, at: $at, ticket: null, actor: "human", change: $change, host: $host}')" merge
  done
  return 0
}

# sentry_dismiss_pass: this host's pending sentry-dismiss commands, Dismiss on a Sentry triage card
# of the desk (COD-1326; args ticket and reason, one of expected, won't fix, not a bug). The ticket is
# read fresh and must be an open Codeware ticket labelled `sentry` with no agent: label, so a Fix
# already pressed (agent:ready) is not undone. Acked as idea_pass acks, then the dismiss_pass
# `**Agent: dismissed on the desk** <reason> (<actor>)` comment (skipped when one is already there)
# and the team's canceled state. Sentry itself is untouched: the Linear-Sentry sync resolves an
# issue only on Done, and the comment is what triage-sentry reads back to not file the issue again.
# A comment Linear did not take leaves the command pending for the next tick; a cancel it did not
# take refuses it. A snooze of the ticket (snoozes) has no use once it is canceled and is deleted.
sentry_dismiss_pass() {
  setopt local_options no_err_exit
  telemetry_on || return 0
  local host rows line id actor at ticket reason now resp issue verdict why body stamp acked change state vars ans posted
  host="$(telemetry_host)"
  now="$(date +%s)"
  rows="$(supabase_select desk_commands "host=eq.$(jq -nr --arg h "$host" '$h | @uri')&status=eq.pending&kind=eq.sentry-dismiss&order=id.asc&select=id,at,args,actor")"
  for line in ${(f)"$(jq -c '.[] | {id, actor: (.actor // "unknown"), ticket: (.args.ticket // ""), reason: (.args.reason // ""),
      at: (.at | tostring | sub("\\.[0-9]+"; "") | sub("\\+00(:00)?$"; "Z") | fromdateiso8601? // 0)}' <<<"$rows" 2>/dev/null)"}; do
    id="$(jq -r '.id' <<<"$line")"
    [[ "$id" == <-> ]] || continue
    actor="$(jq -r '.actor' <<<"$line")" at="$(jq -r '.at' <<<"$line")"
    ticket="$(jq -r '.ticket' <<<"$line")" reason="$(jq -r '.reason' <<<"$line")"
    verdict=refused why="" issue="" state="" posted=false
    if [[ "$at" != <-> ]] || (( now - at > DESK_STALE_SECS )); then why=expired
    elif [[ "$ticket" != COD-<-> ]]; then why="bad ticket"
    elif [[ "$reason" != ("expected"|"won't fix"|"not a bug") ]]; then why="bad reason"
    else
      resp="$(refine_read "$IDEA_READ" "$ticket")" ||
        { note "desk command $id (sentry-dismiss): $ticket was not read, tried again next tick"; continue; }
      why="$(desk_open_why <<<"$resp")"
      if [[ "$why" == ok ]] && ! jq -e '[.data.issue.labels.nodes[].name] | index("sentry")' >/dev/null 2>&1 <<<"$resp"; then
        why="is not a sentry ticket"
      fi
      issue="$(jq -r '.data.issue.id // empty' <<<"$resp")"
      state="$(jq -r '[.data.teams.nodes[0].states.nodes[]? | select(.type == "canceled")] | sort_by(.name != "Canceled", .position) | first.id // empty' <<<"$resp")"
      posted="$(jq -r '(.data.issue.deskDismissed.nodes // []) | length > 0' <<<"$resp")"
      if [[ "$why" == ok && -z "$state" ]]; then why="no canceled state in team COD"
      elif [[ "$why" == ok && -n "$issue" ]]; then verdict=applied why=""
      elif [[ -z "$why" || "$why" == ok ]]; then why="no answer"
      else why="$ticket $why"; fi
    fi
    stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    acked="$(supabase_patch desk_commands "id=eq.$id&status=eq.pending" "$(jq -nc --arg s "$verdict" --arg n "$why" --arg at "$stamp" \
      '{status: $s, applied_at: $at, note: (if $n == "" then null else $n end)}')")"
    if [[ "$(jq 'length' <<<"$acked" 2>/dev/null)" != 1 ]]; then
      note "desk command $id (sentry-dismiss): not acked here, left to the tick that did or the next one"
      continue
    fi
    if [[ "$verdict" == applied ]]; then
      if [[ "$posted" == true ]]; then
        note "desk command $id (sentry-dismiss): $ticket already has its dismissal comment, cancel only"
      else
        body="**Agent: dismissed on the desk** $reason ($actor)"
        ans="$(linear "$CLOSE_COMMENT" "$(jq -nc --arg id "$issue" --arg b "$body" '{id: $id, body: $b}')")"
        if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then
          if [[ "$(supabase_patch desk_commands "id=eq.$id" '{"status": "pending", "applied_at": null, "note": null}' | jq 'length' 2>/dev/null)" == 1 ]]; then
            note "desk command $id (sentry-dismiss): the comment on $ticket failed, tried again next tick"
          else
            note "warn: desk command $id (sentry-dismiss): the comment on $ticket failed and the command reads applied"
            record warn "$ticket" "sentry-dismiss: command $id reads applied, nothing written"
          fi
          continue
        fi
      fi
      vars="$(jq -nc --arg id "$issue" --arg s "$state" '{id: $id, state: $s}')"
      ans="$(linear "$CLOSE_PARENT" "$vars")"
      if jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        supabase_delete snoozes "ticket=eq.$ticket" >/dev/null
      else
        verdict=refused why="Linear did not take the cancel"
        supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg n "$why" '{status: "refused", note: $n}')" >/dev/null
        record warn "$ticket" "sentry-dismiss: $why after its comment"
      fi
    fi
    if [[ "$verdict" == applied ]]; then change="dismissed $ticket from the desk ($actor): $reason"
    else change="sentry-dismiss refused from the desk ($actor): $why"; fi
    note "desk command $id (sentry-dismiss): $verdict${why:+ ($why)}"
    [[ "$ticket" == COD-<-> ]] || ticket=""
    supabase_upsert activity event_id "$(jq -nc --arg id "desk:$id" --arg at "$stamp" --arg change "$change" --arg host "$host" \
      --arg ticket "$ticket" \
      '{event_id: $id, at: $at, ticket: (if $ticket == "" then null else $ticket end), actor: "human", change: $change, host: $host}')" merge
  done
  return 0
}

# The ticket sentry_wake_pass reads: its title carries the short id when sentry-triage.json lost it
read -r -d '' SENTRY_WAKE_READ <<'GQL' || true
query($id: String!) {
  issue(id: $id) { identifier title state { type } labels(first: 20) { nodes { name } } }
}
GQL

# sentry_wake_pass: wakes the Sentry triage cards the desk snoozed "until it recurs" (COD-1326; a
# snoozes row of kind `sentry`, event_at the press time). At most once per 10 minutes (the stamp
# sentry-wake-at in the home, epoch seconds) and only while such a row exists. Each ticket is read
# from Linear (refine_read): closed or gone, its row is deleted (`woke COD-n: ticket closed`), and
# so is one the queue holds, any agent: label (`woke COD-n: ticket has agent:<x>`), as the card is
# no longer snoozed then; a failed read skips it. Rows are deleted by ticket and kind, so a newer
# snooze of another kind on the ticket stays. The Sentry short id comes from sentry-triage.json (the key whose ticket, or prev.ticket, is
# this one), else from the title's `CMS-2Z:` prefix; with neither the ticket is skipped. The open
# ones are read from Sentry in one `cdwr agent sentry-issues` call (triage_fetch, into
# sentry-wake-in so triage-in stays whole); an issue whose lastSeen is after event_at has recurred
# and its row is deleted (`woke COD-n: <id> seen again`). The Sentry read has a 30 second deadline
# (AGENT_QUEUE_SENTRY_WAKE_DEADLINE) so a slow one does not hold the tick. A failed Sentry read leaves
# the rows and still stamps, so it is tried again in 10 minutes. Never writes to Sentry or to Linear.
sentry_wake_pass() {
  setopt local_options no_err_exit
  telemetry_on || return 0
  local stamp_file="$HOME_DIR/sentry-wake-at" dir="$HOME_DIR/sentry-wake-in" now last rows line tk at resp state held sid ids res seen stamp host
  local -a open
  now="$(date +%s)"
  last=""
  [[ -r "$stamp_file" ]] && last="$(<"$stamp_file")"
  [[ "$last" == <-> ]] && (( now - last < 600 )) && return 0
  rows="$(supabase_select snoozes "kind=eq.sentry&select=ticket,event_at")"
  if ! jq -e 'type == "array"' >/dev/null 2>&1 <<<"$rows"; then
    note "sentry wake: the snoozes were not read, tried again next tick"
    return 0
  fi
  [[ "$(jq 'length' <<<"$rows")" == 0 ]] && return 0
  print -r -- "$now" > "$stamp_file"
  host="$(telemetry_host)"
  open=()
  for line in ${(f)"$(jq -c '.[] | {ticket: (.ticket // ""),
      at: (.event_at | tostring | sub("\\.[0-9]+"; "") | sub("\\+00(:00)?$"; "Z") | fromdateiso8601? // 0)}' <<<"$rows" 2>/dev/null)"}; do
    tk="$(jq -r '.ticket' <<<"$line")" at="$(jq -r '.at' <<<"$line")"
    [[ "$tk" == COD-<-> && "$at" == <-> ]] || { note "sentry wake: a snooze row is not usable ($line)"; continue; }
    resp="$(refine_read "$SENTRY_WAKE_READ" "$tk")" || { note "sentry wake: $tk was not read, skipped"; continue; }
    state="$(jq -r '.data.issue | if . == null then "gone" else (.state.type // "") end' <<<"$resp")"
    if [[ "$state" == (gone|completed|canceled|duplicate) ]]; then
      supabase_delete snoozes "ticket=eq.$tk&kind=eq.sentry" >/dev/null
      sentry_wake_activity "$tk" "woke $tk: ticket closed" "$at" "$host"
      continue
    fi
    held="$(jq -r '[.data.issue.labels.nodes[]?.name | select(startswith("agent:"))] | first // empty' <<<"$resp")"
    if [[ -n "$held" ]]; then
      supabase_delete snoozes "ticket=eq.$tk&kind=eq.sentry" >/dev/null
      sentry_wake_activity "$tk" "woke $tk: ticket has $held" "$at" "$host"
      continue
    fi
    sid="$(jq -r --arg t "$tk" 'to_entries[] | select(.value.ticket == $t or .value.prev.ticket == $t) | .key' "$HOME_DIR/sentry-triage.json" 2>/dev/null | head -n 1)"
    [[ -n "$sid" ]] || sid="$(jq -r '.data.issue.title // "" | capture("^(?<id>[A-Z][A-Z0-9-]*-[A-Z0-9]+):") | .id' <<<"$resp" 2>/dev/null)"
    if [[ -z "$sid" ]]; then
      note "sentry wake: $tk has no Sentry short id, skipped"
      continue
    fi
    open+=("$tk|$at|$sid")
  done
  (( ${#open} > 0 )) || return 0
  ids=""
  for line in $open; do ids+="${ids:+,}${line##*|}"; done
  if ! res="$(AGENT_QUEUE_TRIAGE_FETCH_DEADLINE="${AGENT_QUEUE_SENTRY_WAKE_DEADLINE:-30}" triage_fetch "$ids" "$dir")"; then
    note "sentry wake: the Sentry read failed ($res), tried again in 10 minutes"
    return 0
  fi
  for line in $open; do
    tk="${line%%|*}" at="${${line#*|}%%|*}" sid="${line##*|}"
    seen="$(jq -r --arg id "$sid" '.issues[$id].issue.lastSeen // empty
      | tostring | sub("\\.[0-9]+"; "") | sub("\\+00(:00)?$"; "Z") | fromdateiso8601? // empty' "$dir/issues.json" 2>/dev/null)"
    [[ "$seen" == <-> ]] || { note "sentry wake: $sid has no lastSeen, left snoozed"; continue; }
    if (( seen > at )); then
      supabase_delete snoozes "ticket=eq.$tk&kind=eq.sentry" >/dev/null
      sentry_wake_activity "$tk" "woke $tk: $sid seen again" "$at" "$host"
    fi
  done
  return 0
}

# sentry_wake_activity <ticket> <change> <event_at epoch> <host>: the agent's activity row of a wake
sentry_wake_activity() {
  setopt local_options no_err_exit
  supabase_upsert activity event_id "$(jq -nc --arg id "sentry-wake:$1:$3" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg change "$2" --arg host "$4" --arg ticket "$1" \
    '{event_id: $id, at: $at, ticket: $ticket, actor: "agent", change: $change, host: $host}')" merge
}

# Refinement accepts: Accept on a cancel, merge or re-parent proposal on the desk's Refinement page
# (DESK.md). The ticket as refine_pass checks it, with its parent and the team's states it may write
read -r -d '' REFINE_READ <<'GQL' || true
query($id: String!) {
  issue(id: $id) {
    id identifier
    team { key }
    state { type }
    labels(first: 20) { nodes { name } }
    parent { identifier }
    relations(first: 50) { nodes { type relatedIssue { identifier } } }
  }
  teams(filter: { key: { eq: "COD" } }) { nodes { states { nodes { id name type position } } } }
}
GQL
# The target of a merge or re-parent, and the ticket's state after its duplicate relation
read -r -d '' REFINE_ISSUE <<'GQL' || true
query($id: String!) {
  issue(id: $id) { id identifier team { key } state { type } }
}
GQL
read -r -d '' REFINE_PARENT <<'GQL' || true
mutation($id: String!, $parent: String!) {
  issueUpdate(id: $id, input: { parentId: $parent }) { success }
}
GQL
read -r -d '' REFINE_DUPLICATE <<'GQL' || true
mutation($id: String!, $target: String!) {
  issueRelationCreate(input: { issueId: $id, relatedIssueId: $target, type: duplicate }) { success }
}
GQL

# refine_read: a ticket read for refine_pass, or nothing when Linear did not answer. An unknown
# ticket reads as `{"data":{"issue":null}}`, as in idea_pass
refine_read() {
  local query="$1" ticket="$2" resp
  resp="$(linear "$query" "$(jq -nc --arg id "$ticket" '{id: $id}')")"
  if jq -e '(.data.issue == null) and ((.errors[0].message // "") | test("not found"; "i"))' >/dev/null 2>&1 <<<"$resp"; then
    resp='{"data":{"issue":null}}'
  fi
  jq -e '(.data | has("issue")) and ((.errors // []) | length == 0)' >/dev/null 2>&1 <<<"$resp" || return 1
  print -r -- "$resp"
}

# refine_pass: this host's pending refine-accept commands (apply_commands leaves them here, where
# Linear is reachable). desk_refine_accept left each pending with the ticket, action and target it
# looked up in the refinement run, never the desk's. A rewrite or split that passes the ticket checks
# only moves its accept to drafting, with the proposal as the draft run's input. Each is checked
# against a fresh read of its ticket and target before the ack and written after it, as idea_pass
# does: a ticket the queue holds (any agent: label), a closed or missing ticket or target, the
# ticket as its own target or a parent it already has is refused. The queue's `**Agent: accepted on
# the desk** <action> (<actor>)` comment with the summary and the evidence comes first; a comment
# Linear did not take leaves the command pending for the next tick, and a write it did not take
# after the comment refuses it, so one command never posts the comment twice (an accept pressed
# again after a refusal is a new command, with a comment of its own). A merge adds the duplicate
# relation, then sets the team's duplicate state (else Canceled) when Linear left the ticket open.
# The accept row takes the outcome (applied, or refused with the reason), which the card shows.
refine_pass() {
  setopt local_options no_err_exit
  telemetry_on || return 0
  local host rows line id actor at finding ticket action target summary evidence now resp tresp issue tissue verdict why body stamp acked change state dupstate vars ans what owner accept related
  host="$(telemetry_host)"
  now="$(date +%s)"
  rows="$(supabase_select desk_commands "host=eq.$(jq -nr --arg h "$host" '$h | @uri')&status=eq.pending&kind=eq.refine-accept&order=id.asc&select=id,at,args,actor")"
  for line in ${(f)"$(jq -c '.[] | {id, actor: (.actor // "unknown"), finding: (.args.finding // ""), ticket: (.args.ticket // ""),
      action: (.args.action // ""), target: (.args.target // ""), summary: (.args.summary // ""), owner: (.at | tostring),
      evidence: (.args.evidence // [] | if type == "array" then map("- \(.)") | join("\n") else tostring end),
      input: {ticket: (.args.ticket // ""), action: (.args.action // ""), summary: (.args.summary // ""),
        evidence: (.args.evidence // [] | if type == "array" then map(tostring) else [tostring] end)},
      at: (.at | tostring | sub("\\.[0-9]+"; "") | sub("\\+00(:00)?$"; "Z") | fromdateiso8601? // 0)}' <<<"$rows" 2>/dev/null)"}; do
    id="$(jq -r '.id' <<<"$line")"
    [[ "$id" == <-> ]] || continue
    actor="$(jq -r '.actor' <<<"$line")" at="$(jq -r '.at' <<<"$line")" finding="$(jq -r '.finding' <<<"$line")"
    ticket="$(jq -r '.ticket' <<<"$line")" action="$(jq -r '.action' <<<"$line")" target="$(jq -r '.target' <<<"$line")"
    summary="$(jq -r '.summary' <<<"$line")" evidence="$(jq -r '.evidence' <<<"$line")" owner="$(jq -r '.owner' <<<"$line")"
    # The accept row this command owns: the RPC wrote both with the same time, so an older command
    # never writes its outcome over an accept pressed again since
    accept="finding_id=eq.$(jq -nr --arg f "$finding" '$f | @uri')&at=eq.$(jq -nr --arg a "$owner" '$a | @uri')"
    verdict=refused why="" issue="" tissue="" state="" dupstate="" related=false
    if [[ "$at" != <-> ]] || (( now - at > DESK_STALE_SECS )); then why=expired
    elif [[ "$ticket" != COD-<-> ]]; then why="bad ticket"
    elif [[ "$action" != (cancel|merge|re-parent|rewrite|split) ]]; then why="bad action"
    elif [[ "$action" == (merge|re-parent) && "$target" != COD-<-> ]]; then why="bad target"
    elif [[ "$action" == (merge|re-parent) && "$target" == "$ticket" ]]; then why="the target is the ticket itself"
    else
      resp="$(refine_read "$REFINE_READ" "$ticket")" ||
        { note "desk command $id (refine-accept): $ticket was not read, tried again next tick"; continue; }
      why="$(jq -r --arg a "$action" --arg t "$target" '.data.issue as $i
        | if $i == null then "no such ticket"
          elif ($i.team.key // "") != "COD" then "not a Codeware ticket"
          elif ($i.state.type // "") | IN("completed", "canceled", "duplicate") then "already closed"
          else ([ $i.labels.nodes[].name | select(startswith("agent:")) ] | first) as $l
            | if $l != null then "the queue holds it: \($l)"
              elif $a == "re-parent" and ($i.parent.identifier // "") == $t then "already under \($t)"
              else "ok" end
          end' <<<"$resp" 2>/dev/null)"
      issue="$(jq -r '.data.issue.id // empty' <<<"$resp")"
      state="$(jq -r '[.data.teams.nodes[0].states.nodes[]? | select(.type == "canceled")] | sort_by(.name != "Canceled", .position) | first.id // empty' <<<"$resp")"
      dupstate="$(jq -r '[.data.teams.nodes[0].states.nodes[]? | select(.type == "duplicate" or (.type == "canceled" and .name == "Duplicate"))] | sort_by(.position) | first.id // empty' <<<"$resp")"
      [[ -n "$dupstate" ]] || dupstate="$state"
      # A merge whose relation an earlier accept already made only needs its state
      jq -e --arg t "$target" 'any(.data.issue.relations.nodes[]?; .type == "duplicate" and .relatedIssue.identifier == $t)' \
        >/dev/null 2>&1 <<<"$resp" && related=true
      if [[ "$why" == ok && "$action" == (cancel|merge) && -z "$state" ]]; then why="no canceled state in team COD"
      elif [[ "$why" == ok && "$action" == (merge|re-parent) ]]; then
        tresp="$(refine_read "$REFINE_ISSUE" "$target")" ||
          { note "desk command $id (refine-accept): $target was not read, tried again next tick"; continue; }
        why="$(jq -r --arg t "$target" '.data.issue as $i
          | if $i == null then "no such target \($t)"
            elif ($i.team.key // "") != "COD" then "\($t) is not a Codeware ticket"
            elif ($i.state.type // "") | IN("completed", "canceled", "duplicate") then "\($t) is closed"
            else "ok" end' <<<"$tresp" 2>/dev/null)"
        tissue="$(jq -r '.data.issue.id // empty' <<<"$tresp")"
        [[ "$why" != ok || -n "$tissue" ]] || why="no answer"
      fi
      if [[ "$why" == ok && -n "$issue" ]]; then verdict=applied why=""
      elif [[ -z "$why" || "$why" == ok ]]; then why="no answer"; fi
    fi
    stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    acked="$(supabase_patch desk_commands "id=eq.$id&status=eq.pending" "$(jq -nc --arg s "$verdict" --arg n "$why" --arg at "$stamp" \
      '{status: $s, applied_at: $at, note: (if $n == "" then null else $n end)}')")"
    if [[ "$(jq 'length' <<<"$acked" 2>/dev/null)" != 1 ]]; then
      note "desk command $id (refine-accept): not acked here, left to the tick that did or the next one"
      continue
    fi
    # A rewrite or split writes nothing here: the accept goes to drafting, and the draft run
    # (daily.sh draft_run) drafts the change for Håkan's yes on the ticket
    if [[ "$verdict" == applied && "$action" != (rewrite|split) ]]; then
      case "$action" in
        cancel) what="Cancelled." ;;
        merge) what="Marked as a duplicate of $target." ;;
        *) what="Moved under $target." ;;
      esac
      body="$(jq -nr --arg a "$action" --arg who "$actor" --arg w "$what" --arg s "$summary" --arg e "$evidence" \
        '"**Agent: accepted on the desk** \($a) (\($who))\n\n\($w)\(if $s == "" then "" else " \($s)" end)\(if $e == "" then "" else "\n\nEvidence:\n\($e)" end)"')"
      ans="$(linear "$CLOSE_COMMENT" "$(jq -nc --arg id "$issue" --arg b "$body" '{id: $id, body: $b}')")"
      if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        if [[ "$(supabase_patch desk_commands "id=eq.$id" '{"status": "pending", "applied_at": null, "note": null}' | jq 'length' 2>/dev/null)" == 1 ]]; then
          note "desk command $id (refine-accept): the comment on $ticket failed, tried again next tick"
        else
          note "warn: desk command $id (refine-accept): the comment on $ticket failed and the command reads applied"
          record warn "$ticket" "refine: command $id reads applied, nothing written"
          # No tick resolves it now, so the card must not wait on it: refused may be accepted again
          supabase_patch refinement_accepts "$accept" '{"state": "refused", "note": "the comment failed, nothing written"}' >/dev/null
        fi
        continue
      fi
      case "$action" in
        cancel)
          ans="$(linear "$CLOSE_PARENT" "$(jq -nc --arg id "$issue" --arg s "$state" '{id: $id, state: $s}')")"
          jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans" || verdict=refused ;;
        re-parent)
          ans="$(linear "$REFINE_PARENT" "$(jq -nc --arg id "$issue" --arg p "$tissue" '{id: $id, parent: $p}')")"
          jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans" || verdict=refused ;;
        merge)
          $related || ans="$(linear "$REFINE_DUPLICATE" "$(jq -nc --arg id "$issue" --arg t "$tissue" '{id: $id, target: $t}')")"
          if ! $related && ! jq -e '.data.issueRelationCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then verdict=refused
          else
            # Linear may move a duplicate's state itself; when it left the ticket open, the pass does
            resp="$(refine_read "$REFINE_ISSUE" "$ticket")"
            if ! jq -e '(.data.issue.state.type // "") | IN("completed", "canceled", "duplicate")' >/dev/null 2>&1 <<<"$resp"; then
              ans="$(linear "$CLOSE_PARENT" "$(jq -nc --arg id "$issue" --arg s "$dupstate" '{id: $id, state: $s}')")"
              jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans" || verdict=refused
            fi
          fi ;;
      esac
      if [[ "$verdict" == refused ]]; then
        why="Linear did not take the $action"
        supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg n "$why" '{status: "refused", note: $n}')" >/dev/null
        record warn "$ticket" "refine: $why after its comment"
      fi
    fi
    # The card reads the outcome from the accept row; one the RPC never wrote, or an accept pressed
    # again since, matches nothing. A row left pending may be accepted again after 2 hours
    if [[ "$verdict" == applied && "$action" == (rewrite|split) ]]; then
      vars="$(jq -c '{state: "drafting", note: null, draft: .input, drafted_at: null, correction: null}' <<<"$line")"
    else
      vars="$(jq -nc --arg s "$verdict" --arg n "$why" '{state: $s, note: (if $n == "" then null else $n end)}')"
    fi
    if [[ -n "$finding" ]] && [[ "$(supabase_patch refinement_accepts "$accept" "$vars" | jq 'length' 2>/dev/null)" != 1 ]]; then
      note "desk command $id (refine-accept): the accept row of $finding was not updated"
    fi
    if [[ "$verdict" == applied ]]; then
      case "$action" in
        rewrite|split) change="queued a draft of the $action of $ticket from the desk's refinement ($actor)" ;;
        cancel) change="cancelled $ticket from the desk's refinement ($actor)" ;;
        merge) change="marked $ticket a duplicate of $target from the desk's refinement ($actor)" ;;
        *) change="moved $ticket under $target from the desk's refinement ($actor)" ;;
      esac
    else change="refine-accept refused from the desk ($actor): $why"; fi
    note "desk command $id (refine-accept): $verdict${why:+ ($why)}"
    [[ "$ticket" == COD-<-> ]] || ticket=""
    supabase_upsert activity event_id "$(jq -nc --arg id "desk:$id" --arg at "$stamp" --arg change "$change" --arg host "$host" \
      --arg ticket "$ticket" \
      '{event_id: $id, at: $at, ticket: (if $ticket == "" then null else $ticket end), actor: "human", change: $change, host: $host}')" merge
  done
  return 0
}

# Refinement drafts (COD-1238): Accept on a rewrite or split proposal drafts the change on the ticket
# (daily.sh draft_run), and Håkan's yes there applies it (draft_pass). The ticket as both check it,
# with its description and the newest comments, where the reply is
read -r -d '' DRAFT_READ <<'GQL' || true
query($id: String!) {
  issue(id: $id) {
    id identifier description
    team { id key }
    state { type }
    labels(first: 20) { nodes { name } }
    comments(last: 50, orderBy: createdAt) { nodes { body createdAt user { id app } } }
  }
}
GQL
# The draft comment, with its time: a reply counts only after it
read -r -d '' DRAFT_COMMENT <<'GQL' || true
mutation($id: String!, $body: String!) {
  commentCreate(input: { issueId: $id, body: $body }) { success comment { createdAt } }
}
GQL
read -r -d '' DRAFT_DESCRIPTION <<'GQL' || true
mutation($id: String!, $description: String!) {
  issueUpdate(id: $id, input: { description: $description }) { success }
}
GQL
read -r -d '' DRAFT_PART <<'GQL' || true
mutation($team: String!, $parent: String!, $title: String!, $description: String!) {
  issueCreate(input: { teamId: $team, parentId: $parent, title: $title, description: $description }) {
    success
    issue { identifier }
  }
}
GQL

# draft_why <DRAFT_READ answer>: ok, or why the ticket can't take its draft: gone, closed, or held by
# the queue (any agent: label)
draft_why() {
  jq -r '.data.issue as $i
    | if $i == null then "no such ticket"
      elif ($i.team.key // "") != "COD" then "not a Codeware ticket"
      elif ($i.state.type // "") | IN("completed", "canceled", "duplicate") then "already closed"
      else ([ $i.labels.nodes[].name | select(startswith("agent:")) ] | first) as $l
        | if $l != null then "the queue holds it: \($l)" else "ok" end
      end' <<<"$1" 2>/dev/null
}

# draft_settle <accept filter> <patch>: patches the accept row; true when exactly that row took it
draft_settle() {
  [[ "$(supabase_patch refinement_accepts "$1" "$2" | jq 'length' 2>/dev/null)" == 1 ]]
}

# draft_activity <finding> <ticket> <change>: one activity row for a draft step Håkan's reply caused
draft_activity() {
  supabase_upsert activity event_id "$(jq -nc --arg id "draft:$1:$(date +%s)" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    --arg change "$3" --arg host "$(telemetry_host)" --arg ticket "$2" \
    '{event_id: $id, at: $at, ticket: (if $ticket == "" then null else $ticket end), actor: "human", change: $change, host: $host}')" merge
}

# draft_pass: Håkan's replies to the posted drafts, read each tick from the accept rows in `drafted`
# (never by scanning Linear, so the ticket needs no agent label and the queue never counts it). The
# newest comment by a person after the draft decides (watch.jq `draft_reply`): a yes applies the
# draft stored on the row, never text read back from the comment; anything else is a correction,
# kept for the next draft, and the row goes back to drafting. A ticket closed or held by the queue
# meanwhile is refused. Before writing, the pass claims the row through its note, so two hosts or
# two ticks never apply it twice. A rewrite posts `**Agent: draft applied**` with the old description
# first, then replaces it; a comment Linear did not take frees the row for the next tick, and a
# replace it did not take after the comment refuses it. A split creates its parts under the ticket
# in order, then posts the comment; a part Linear did not take stops it, refused with the parts
# already created named in the note, and it is never retried.
draft_pass() {
  setopt local_options no_err_exit
  telemetry_on || return 0
  local host rows line finding owner accept actor action ticket since resp why reply text body ans old issue team n total title desc verdict note_text
  local -a made
  host="$(telemetry_host)"
  rows="$(supabase_select refinement_accepts "state=eq.drafted&note=is.null&order=at.asc&select=finding_id,at,actor,action,draft,drafted_at")"
  for line in ${(f)"$(jq -c '.[] | select((.draft | type) == "object" and (.drafted_at | type) == "string")' <<<"$rows" 2>/dev/null)"}; do
    finding="$(jq -r '.finding_id' <<<"$line")" owner="$(jq -r '.at | tostring' <<<"$line")"
    actor="$(jq -r '.actor // "unknown"' <<<"$line")" action="$(jq -r '.action // ""' <<<"$line")"
    ticket="$(jq -r '.draft.ticket // ""' <<<"$line")" since="$(jq -r '.drafted_at' <<<"$line")"
    # The row as read: an accept pressed again since, or another host's claim, matches nothing
    accept="finding_id=eq.$(jq -nr --arg f "$finding" '$f | @uri')&at=eq.$(jq -nr --arg a "$owner" '$a | @uri')&state=eq.drafted&note=is.null"
    if [[ "$ticket" != COD-<-> || "$action" != (rewrite|split) ]]; then
      draft_settle "$accept" '{"state": "refused", "note": "bad draft"}'
      continue
    fi
    resp="$(refine_read "$DRAFT_READ" "$ticket")" ||
      { note "refine draft $finding: $ticket was not read, tried again next tick"; continue; }
    why="$(draft_why "$resp")"
    if [[ "$why" != ok ]]; then
      why="${why:-no answer}"
      draft_settle "$accept" "$(jq -nc --arg n "$why" '{state: "refused", note: $n}')" &&
        { note "refine draft $finding: refused ($why)"; draft_activity "$finding" "$ticket" "refinement draft of $ticket refused: $why"; }
      continue
    fi
    reply="$(watch -c --arg s "$since" 'include "watch"; include "guard"; .data.issue | draft_reply($s)' <<<"$resp")" ||
      { note "warn: refine draft $finding: no reply read$(watch_err)"; continue; }
    case "$(jq -r '.reply' <<<"$reply")" in
      yes) ;;
      correction)
        text="$(jq -r '.text' <<<"$reply")"
        if draft_settle "$accept" "$(jq -nc --arg c "$text" '{state: "drafting", correction: $c, note: null}')"; then
          note "refine draft $finding: corrected, drafted again"
          draft_activity "$finding" "$ticket" "corrected the $action draft of $ticket, drafted again"
        fi
        continue ;;
      no)
        draft_settle "$accept" '{"state": "refused", "note": "declined on the ticket"}' &&
          { note "refine draft $finding: declined"; draft_activity "$finding" "$ticket" "declined the $action draft of $ticket"; }
        continue ;;
      *) continue ;;
    esac
    draft_settle "$accept" "$(jq -nc --arg h "$host" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '{note: "applying on \($h)", claimed_at: $at}')" ||
      { note "refine draft $finding: taken by another tick"; continue; }
    accept="${accept%&note=is.null}&note=eq.$(jq -nr --arg n "applying on $host" '$n | @uri')"
    issue="$(jq -r '.data.issue.id // empty' <<<"$resp")" team="$(jq -r '.data.issue.team.id // empty' <<<"$resp")"
    verdict=applied note_text=""
    if [[ "$action" == rewrite ]]; then
      old="$(jq -r '.data.issue.description // ""' <<<"$resp")"
      # The old text sits in a code fence one backtick longer than any run in it, so nothing inside it can close the fence or the collapsible
      body="$(jq -nr --arg who "$actor" --arg old "$old" '
        ([$old | scan("`+") | length] | max // 0) as $run
        | ([$run + 1, 3] | max | [range(.)] | map("`") | join("")) as $fence
        | "**Agent: draft applied** rewrite (\($who))\n\nThe description is now the draft above.\(if $old == "" then " The ticket had no description." else "\n\n>>> The old description\n\n\($fence)\n\($old)\n\($fence)\n\n>>>" end)"')"
      ans="$(linear "$CLOSE_COMMENT" "$(jq -nc --arg id "$issue" --arg b "$body" '{id: $id, body: $b}')")"
      if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        draft_settle "$accept" '{"note": null, "claimed_at": null}' ||
          { record warn "$ticket" "refine draft: the comment failed and $finding stays claimed"; }
        note "refine draft $finding: the comment on $ticket failed, tried again next tick"
        continue
      fi
      ans="$(linear "$DRAFT_DESCRIPTION" "$(jq -nc --arg id "$issue" --argjson d "$line" '{id: $id, description: $d.draft.description}')")"
      if ! jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        verdict=refused note_text="Linear did not take the rewrite"
        record warn "$ticket" "refine draft: $note_text after its comment"
        # The comment above already says the description changed: say that it did not
        body="**Agent: draft applied** rewrite ($actor)"$'\n\n'"$note_text: the description is unchanged, and the comment above is wrong. Accept again on the desk drafts it anew."
        ans="$(linear "$CLOSE_COMMENT" "$(jq -nc --arg id "$issue" --arg b "$body" '{id: $id, body: $b}')")"
        jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans" ||
          record warn "$ticket" "refine draft: the correction of its applied comment failed"
      fi
    else
      total="$(jq -r '.draft.parts | length' <<<"$line")" made=()
      for (( n = 0; n < total; n++ )); do
        title="$(jq -r --argjson n "$n" '.draft.parts[$n].title' <<<"$line")"
        desc="$(jq -r --argjson n "$n" --arg t "$ticket" '"\(.draft.parts[$n].description)\n\n_Split from \($t) on the desk'"'"'s refinement._"' <<<"$line")"
        ans="$(linear "$DRAFT_PART" "$(jq -nc --arg team "$team" --arg p "$issue" --arg t "$title" --arg d "$desc" \
          '{team: $team, parent: $p, title: $t, description: $d}')")"
        text="$(jq -r 'select(.data.issueCreate.success == true) | .data.issueCreate.issue.identifier // empty' <<<"$ans" 2>/dev/null)"
        [[ "$text" == COD-<-> ]] || break
        made+=("$text")
      done
      if (( ${#made} < total )); then
        verdict=refused
        # Only a split that created parts may not be accepted again: its note starts `Linear stopped after`
        if (( ${#made} == 0 )); then
          note_text="Linear refused the first part"
          body="**Agent: draft applied** split ($actor)"$'\n\n'"$note_text. Nothing was created."
        else
          note_text="Linear stopped after ${#made} of $total parts: created ${(j:, :)made}"
          body="**Agent: draft applied** split ($actor)"$'\n\n'"$note_text. The rest were not created."
        fi
        record warn "$ticket" "refine draft: $note_text"
      else
        note_text="created ${(j:, :)made}"
        body="**Agent: draft applied** split ($actor)"$'\n\n'"Created ${(j:, :)made} under this ticket, in order."
      fi
      ans="$(linear "$CLOSE_COMMENT" "$(jq -nc --arg id "$issue" --arg b "$body" '{id: $id, body: $b}')")"
      # The parts can't be created twice, so a lost comment is never retried: the card says so instead
      if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        record warn "$ticket" "refine draft: the split's comment failed ($note_text)"
        note_text="$note_text; the comment on $ticket failed"
      fi
    fi
    draft_settle "$accept" "$(jq -nc --arg s "$verdict" --arg n "$note_text" '{state: $s, note: (if $n == "" then null else $n end), claimed_at: null}')" ||
      note "warn: refine draft $finding: the accept row was not updated"
    note "refine draft $finding: $verdict${note_text:+ ($note_text)}"
    if [[ "$verdict" == applied && "$action" == rewrite ]]; then draft_activity "$finding" "$ticket" "rewrote $ticket's description from its approved draft"
    elif [[ "$verdict" == applied ]]; then draft_activity "$finding" "$ticket" "split $ticket from its approved draft: $note_text"
    else draft_activity "$finding" "$ticket" "refinement draft of $ticket refused: $note_text"; fi
  done
  return 0
}

# Chat filing: File on a ticket draft in the desk chat (chat-file). The team and the agent:ready
# label it may write
read -r -d '' CHAT_READ <<'GQL' || true
query {
  teams(filter: { key: { eq: "COD" } }) { nodes { id } }
  issueLabels(filter: { name: { eq: "agent:ready" } }) { nodes { id team { key } } }
}
GQL
read -r -d '' CHAT_CREATE <<'GQL' || true
mutation($team: String!, $title: String!, $description: String!) {
  issueCreate(input: { teamId: $team, title: $title, description: $description }) {
    success
    issue { id identifier }
  }
}
GQL

# chat_pass: closes the chat threads idle for 7 days, then files this host's pending chat-file
# commands (apply_commands leaves them here, where Linear is reachable). Each reads its ticket-draft
# row with the service key and checks it before the ack; the ack comes before anything is created, so
# a second tick never files twice. A draft that says ready gets the queue's `**Agent: filed ready from
# the desk chat**` comment, which watch.jq counts as Håkan's approval (`accepted_on_desk`) for the
# agent:ready label added after it; any other gets `**Agent: filed from the desk chat**` and no label.
# A create Linear did not take refuses the command;
# a comment or label it did not take leaves the command applied with the ticket named in its note, as
# a refused command may be pressed again. Nothing is retried.
chat_pass() {
  setopt local_options no_err_exit
  telemetry_on || return 0
  local host rows line id actor at thread event now resp draft verdict why stamp acked change ticket issue team label vars ans ready body text cutoff
  host="$(telemetry_host)"
  now="$(date +%s)"
  cutoff="$(jq -nr --argjson c "$(( now - 7 * 86400 ))" '$c | todate')"
  # A thread reopened on the desk counts its 7 days from the reopen, as chat_post does
  supabase_patch chat_threads "status=eq.open&updated_at=lt.$cutoff&or=(reopened_at.is.null,reopened_at.lt.$cutoff)" '{"status":"closed"}' >/dev/null
  rows="$(supabase_select desk_commands "host=eq.$(jq -nr --arg h "$host" '$h | @uri')&status=eq.pending&kind=eq.chat-file&order=id.asc&select=id,at,args,actor")"
  for line in ${(f)"$(jq -c '.[] | {id, actor: (.actor // "unknown"), thread: (.args.thread // ""), event: (.args.event // "" | tostring),
      at: (.at | tostring | sub("\\.[0-9]+"; "") | sub("\\+00(:00)?$"; "Z") | fromdateiso8601? // 0)}' <<<"$rows" 2>/dev/null)"}; do
    id="$(jq -r '.id' <<<"$line")"
    [[ "$id" == <-> ]] || continue
    actor="$(jq -r '.actor' <<<"$line")" at="$(jq -r '.at' <<<"$line")"
    thread="$(jq -r '.thread' <<<"$line")" event="$(jq -r '.event' <<<"$line")"
    verdict=refused why="" issue="" team="" label="" draft="" ready=false
    if [[ "$at" != <-> ]] || (( now - at > DESK_STALE_SECS )); then why=expired
    elif [[ ! "$thread" =~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' || "$event" != <-> ]]; then why="bad draft"
    else
      rows="$(supabase_select_checked chat_events "select=id,thread,body&id=eq.$event&thread=eq.$thread&kind=eq.ticket-draft")" ||
        { note "desk command $id (chat-file): the draft was not read, tried again next tick"; continue; }
      why="$(jq -r '.[0].body as $b
        | if $b == null then "no ticket draft in that thread"
          elif ($b | type) != "object" then "bad draft"
          elif (($b.title | type) != "string") or ($b.title | length) == 0 or ($b.title | length) > 200 then "bad draft title"
          elif (($b.description | type) != "string") or ($b.description | length) > 20000 then "bad draft description"
          elif ($b.ready | type) != "boolean" then "bad draft ready flag"
          else "ok" end' <<<"$rows" 2>/dev/null)"
      if [[ "$why" == ok ]]; then
        draft="$(jq -c '.[0].body | {title, description, ready}' <<<"$rows")"
        ready="$(jq -r '.ready' <<<"$draft")"
        resp="$(linear "$CHAT_READ")"
        if ! jq -e '(.data.teams.nodes != null) and ((.errors // []) | length == 0)' >/dev/null 2>&1 <<<"$resp"; then
          note "desk command $id (chat-file): Linear was not read, tried again next tick"; continue
        fi
        team="$(jq -r '.data.teams.nodes[0].id // empty' <<<"$resp")"
        label="$(jq -r '[.data.issueLabels.nodes[] | select((.team.key // "COD") == "COD")][0].id // empty' <<<"$resp")"
        if [[ -z "$team" ]]; then why="no team COD"
        elif [[ "$ready" == true && -z "$label" ]]; then why="no agent:ready label in team COD"
        else verdict=applied why=""; fi
      elif [[ -z "$why" ]]; then why="no answer"; fi
    fi
    stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    acked="$(supabase_patch desk_commands "id=eq.$id&status=eq.pending" "$(jq -nc --arg s "$verdict" --arg n "$why" --arg at "$stamp" \
      '{status: $s, applied_at: $at, note: (if $n == "" then null else $n end)}')")"
    if [[ "$(jq 'length' <<<"$acked" 2>/dev/null)" != 1 ]]; then
      note "desk command $id (chat-file): not acked here, left to the tick that did or the next one"
      continue
    fi
    ticket=""
    if [[ "$verdict" == applied ]]; then
      vars="$(jq -nc --argjson d "$draft" --arg team "$team" \
        '{team: $team, title: $d.title, description: (if $d.description == "" then "_Filed from the desk chat._" else "\($d.description)\n\n_Filed from the desk chat._" end)}')"
      ans="$(linear "$CHAT_CREATE" "$vars")"
      ticket="$(jq -r 'select(.data.issueCreate.success == true) | .data.issueCreate.issue.identifier // empty' <<<"$ans" 2>/dev/null)"
      issue="$(jq -r '.data.issueCreate.issue.id // empty' <<<"$ans" 2>/dev/null)"
      if [[ "$ticket" != COD-<-> || -z "$issue" ]]; then
        verdict=refused why="Linear did not create the ticket: $(jq -r '.errors[0].message // "no answer"' <<<"$ans" 2>/dev/null)"
        ticket=""
        supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg n "$why" '{status: "refused", note: $n}')" >/dev/null
        record warn "" "chat: $why"
      else
        why="filed $ticket"
        [[ "$ready" == true ]] && why="$why ready"
        text="Filed as $ticket."
        if [[ "$ready" == true ]]; then body="**Agent: filed ready from the desk chat**"$'\n'"Filed ready for the agent by $actor."
        else body="**Agent: filed from the desk chat**"$'\n'"Filed not ready by $actor."; fi
        ans="$(linear "$CLOSE_COMMENT" "$(jq -nc --arg id "$issue" --arg b "$body" '{id: $id, body: $b}')")"
        if ! jq -e '.data.commentCreate.success == true' >/dev/null 2>&1 <<<"$ans"; then
          why="filed $ticket, but its comment failed"
          [[ "$ready" == true ]] && why="$why and agent:ready was not added"
          record warn "$ticket" "chat: $why"
        elif [[ "$ready" == true ]]; then
          vars="$(jq -nc --arg id "$issue" --arg l "$label" '{id: $id, label: $l}')"
          ans="$(linear "$LABEL_PART" "$vars")"
          if ! jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans"; then
            why="filed $ticket, but agent:ready was not added"
            record warn "$ticket" "chat: $why"
          fi
        fi
        [[ "$why" == "filed $ticket ready" ]] && text="Filed as $ticket, ready for the agent."
        [[ "$why" == *but* ]] && text="Filed as $ticket, but ${why#*, but }."
        supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg n "$why" '{note: $n}')" >/dev/null
        supabase_insert chat_events "$(jq -nc --arg t "$thread" --arg x "$text" '[{thread: $t, kind: "agent-text", body: {text: $x}}]')"
      fi
    fi
    if [[ "$verdict" == applied ]]; then change="filed $ticket from the desk chat ($actor)"; [[ "$ready" == true ]] && change="$change, agent:ready"
    else change="chat-file refused from the desk ($actor): $why"; fi
    note "desk command $id (chat-file): $verdict${why:+ ($why)}"
    supabase_upsert activity event_id "$(jq -nc --arg id "desk:$id" --arg at "$stamp" --arg change "$change" --arg host "$host" \
      --arg ticket "$ticket" \
      '{event_id: $id, at: $at, ticket: (if $ticket == "" then null else $ticket end), actor: "human", change: $change, host: $host}')" merge
  done
  chat_edit_pass
  return 0
}

# Chat edits: Apply on a ticket-edit card in the desk chat (chat-edit). The ticket as chat_edit_pass
# checks it, with the labels of the names the edit adds (the team's own, or the workspace's)
read -r -d '' CHAT_EDIT_READ <<'GQL' || true
query($id: String!, $names: [String!]!, $withLabels: Boolean!) {
  issue(id: $id) {
    id
    title
    description
    priority
    state { type }
    labels(first: 100) { nodes { id name } }
  }
  issueLabels(first: 250, filter: { name: { in: $names } }) @include(if: $withLabels) { nodes { id name team { key } } }
}
GQL
read -r -d '' CHAT_EDIT_WRITE <<'GQL' || true
mutation($id: String!, $input: IssueUpdateInput!) {
  issueUpdate(id: $id, input: $input) { success }
}
GQL

# chat_edit_pass: applies this host's pending chat-edit commands (apply_commands leaves them here,
# where Linear is reachable), one field of one ticket each. Each reads its ticket-edit row with the
# service key and checks it, reads the ticket from Linear and refuses (with a short note) a closed
# ticket, a field that is no longer what the card was written against, a label edit that adds or
# removes a queue label (agent*, sentry, renovate, later) or names a label the team doesn't have, a priority that is not one of the
# five names and an edit that changes nothing. The ack comes before the one issueUpdate, so a second
# tick never applies twice. Nothing is posted on the ticket: a comment would change whether a
# needs-input ticket reads as answered. Nothing is retried.
chat_edit_pass() {
  setopt local_options no_err_exit
  telemetry_on || return 0
  local host rows line id actor at thread event now resp verdict why stamp acked change ticket field issue edit names input ans
  host="$(telemetry_host)"
  now="$(date +%s)"
  rows="$(supabase_select desk_commands "host=eq.$(jq -nr --arg h "$host" '$h | @uri')&status=eq.pending&kind=eq.chat-edit&order=id.asc&select=id,at,args,actor")"
  for line in ${(f)"$(jq -c '.[] | {id, actor: (.actor // "unknown"), thread: (.args.thread // ""), event: (.args.event // "" | tostring),
      at: (.at | tostring | sub("\\.[0-9]+"; "") | sub("\\+00(:00)?$"; "Z") | fromdateiso8601? // 0)}' <<<"$rows" 2>/dev/null)"}; do
    id="$(jq -r '.id' <<<"$line")"
    [[ "$id" == <-> ]] || continue
    actor="$(jq -r '.actor' <<<"$line")" at="$(jq -r '.at' <<<"$line")"
    thread="$(jq -r '.thread' <<<"$line")" event="$(jq -r '.event' <<<"$line")"
    verdict=refused why="" ticket="" field="" issue="" edit="" input=""
    if [[ "$at" != <-> ]] || (( now - at > DESK_STALE_SECS )); then why=expired
    elif [[ ! "$thread" =~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' || "$event" != <-> ]]; then why="bad edit"
    else
      rows="$(supabase_select_checked chat_events "select=id,thread,body&id=eq.$event&thread=eq.$thread&kind=eq.ticket-edit")" ||
        { note "desk command $id (chat-edit): the edit was not read, tried again next tick"; continue; }
      why="$(jq -r '.[0].body as $b
        | if $b == null then "no ticket edit in that thread"
          elif ($b | type) != "object" then "bad edit"
          elif (($b.ticket | type) != "string") or (($b.ticket | test("^COD-[0-9]{1,9}$")) | not) then "bad edit ticket"
          elif (["title", "description", "priority", "labels"] | any(. == $b.field)) | not then "bad edit field"
          elif (($b.before | type) != "string") or ($b.before | length) > 20000 then "bad edit before"
          elif (($b.after | type) != "string") or ($b.after | length) > 20000 then "bad edit after"
          else "ok" end' <<<"$rows" 2>/dev/null)"
      if [[ "$why" == ok ]]; then
        edit="$(jq -c '.[0].body | {ticket, field, before, after}' <<<"$rows")"
        ticket="$(jq -r '.ticket' <<<"$edit")" field="$(jq -r '.field' <<<"$edit")"
        # The chat reads a description through the Linear MCP, which writes a ticket mention as an <issue/> tag
        # and escapes ~; Linear stores a markdown link and a bare ~. Convert both so the compare and the write
        # match, and refuse a mention tag with no markdown form (nothing is read from Linear first). A tag
        # counts only with an attribute, so a placeholder such as <user> or <issue-id> is plain text.
        if [[ "$field" == description ]]; then
          why="$(jq -r '[(.before, .after) | match("<(user|document|project|initiative|team|cycle|milestone|customer|linear-image|linear-date|linear-highlight)\\s+[a-z-]+="; "g").captures[0].string][0] // "" | if . == "" then "ok" else "unknown mention \(.)" end' <<<"$edit" 2>/dev/null)"
          if [[ "$why" == ok ]]; then
            edit="$(jq -c 'def unesc: gsub("&quot;"; "\u0022") | gsub("&#39;"; ([39] | implode)) | gsub("&lt;"; "<") | gsub("&gt;"; ">") | gsub("&amp;"; "&");
              def attr($n): first(capture("(?:^|\\s)" + $n + "=\u0022(?<v>[^\u0022]*)\u0022").v) // null;
              def mentions: gsub("(?<tag><issue\\s+(?<attrs>[^>]*?)\\s*/>)";
                  (.attrs | attr("label")) as $l | (.attrs | attr("href")) as $h
                  | if $l != null and $h != null then "[\($l | unesc)](\($h | unesc))" else .tag end)
                | gsub("\\\\~"; "~");
              .before |= mentions | .after |= mentions' <<<"$edit" 2>/dev/null)"
            [[ -n "$edit" ]] || why="bad edit"
            jq -e '[.before, .after] | any(test("<issue\\s+[a-z-]+="))' >/dev/null 2>&1 <<<"$edit" && why="unknown mention issue"
          fi
        fi
      fi
      if [[ "$why" == ok ]]; then
        # The label names the edit adds, for Linear to look up
        names="$(jq -c --argjson e "$edit" 'def names: [split(",")[] | gsub("^\\s+|\\s+$"; "") | select(length > 0)] | unique;
          if $e.field == "labels" then (($e.after | names) - ($e.before | names)) else [] end' <<<null)"
        resp="$(linear "$CHAT_EDIT_READ" "$(jq -nc --arg id "$ticket" --argjson names "$names" '{id: $id, names: $names, withLabels: ($names | length > 0)}')")"
        if ! jq -e '(.data != null) and ((.errors // []) | length == 0)' >/dev/null 2>&1 <<<"$resp"; then
          note "desk command $id (chat-edit): Linear was not read, tried again next tick"; continue
        fi
        if jq -e '.data.issue == null' >/dev/null 2>&1 <<<"$resp"; then why="no such ticket"
        else
          # One verdict, the refusal rules in order; an empty why is an edit to make, with the
          # issueUpdate input for that one field (labels: only the ids added and the ids removed, so the labels the edit doesn't name stay)
          ans="$(jq -c --argjson e "$edit" 'def names: [split(",")[] | gsub("^\\s+|\\s+$"; "") | select(length > 0)] | unique;
            def queue: ascii_downcase | startswith("agent") or . == "sentry" or . == "renovate" or . == "later";
            def prio: if . == "No priority" then "None" else . end;
            def rtrim: sub("\\s+$"; "");
            .data.issue as $i
            | ["None", "Urgent", "High", "Medium", "Low"] as $P
            | ($i.labels.nodes // []) as $have
            | ($have | map(.name) | unique) as $haveNames
            | ($e.before | names) as $b | ($e.after | names) as $a
            | ($a - $b) as $added | ($b - $a) as $removed
            | [.data.issueLabels.nodes[]? | select((.team.key // "COD") == "COD")] as $lab
            | [$added[] | select(. as $n | ($lab | any(.name == $n)) | not)] as $unknown
            | ($i.state.type) as $st
            | (if $st == "completed" or $st == "canceled" or $st == "duplicate" then "closed"
               elif (if $e.field == "labels" then $haveNames != $b
                     elif $e.field == "title" then $i.title != $e.before
                     elif $e.field == "description" then (($i.description // "") | rtrim) != ($e.before | rtrim)
                     else ($P[$i.priority] // "") != ($e.before | prio) end) then "changed since"
               elif $e.field == "labels" and (($added + $removed) | any(queue)) then "queue label"
               elif $e.field == "labels" and ($unknown | length) > 0 then "unknown label \($unknown[0])"
               elif $e.field == "priority" and (($P | any(. == ($e.after | prio))) | not) then "bad priority"
               elif (if $e.field == "labels" then $a == $b
                     elif $e.field == "description" then ($e.after | rtrim) == ($e.before | rtrim)
                     elif $e.field == "priority" then ($e.after | prio) == ($e.before | prio)
                     else $e.after == $e.before end) then "no change"
               else "" end) as $why
            | {why: $why, issue: $i.id,
               input: (if $why != "" then null
                 elif $e.field == "title" then {title: $e.after}
                 elif $e.field == "description" then {description: $e.after}
                 elif $e.field == "priority" then {priority: ($P | index($e.after | prio))}
                 else (
                   ([$added[] | . as $n | (([$lab[] | select(.name == $n and .team != null)][0] // [$lab[] | select(.name == $n)][0]).id)] | unique) as $addIds
                   | ([$have[] | select(.name as $n | $removed | any(. == $n)) | .id] | unique) as $remIds
                   | (if ($addIds | length) > 0 then {addedLabelIds: $addIds} else {} end)
                     + (if ($remIds | length) > 0 then {removedLabelIds: $remIds} else {} end))
                 end)}' <<<"$resp" 2>/dev/null)"
          why="$(jq -r '.why // "no answer"' <<<"$ans" 2>/dev/null)"
          if [[ -z "$why" ]]; then
            issue="$(jq -r '.issue // empty' <<<"$ans")" input="$(jq -c '.input' <<<"$ans")"
            if [[ -n "$issue" && "$input" != null ]]; then verdict=applied; else why="no answer"; fi
          fi
        fi
      elif [[ -z "$why" ]]; then why="no answer"; fi
    fi
    stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    acked="$(supabase_patch desk_commands "id=eq.$id&status=eq.pending" "$(jq -nc --arg s "$verdict" --arg n "$why" --arg at "$stamp" \
      '{status: $s, applied_at: $at, note: (if $n == "" then null else $n end)}')")"
    if [[ "$(jq 'length' <<<"$acked" 2>/dev/null)" != 1 ]]; then
      note "desk command $id (chat-edit): not acked here, left to the tick that did or the next one"
      continue
    fi
    if [[ "$verdict" == applied ]]; then
      ans="$(linear "$CHAT_EDIT_WRITE" "$(jq -nc --arg id "$issue" --argjson input "$input" '{id: $id, input: $input}')")"
      if ! jq -e '.data.issueUpdate.success == true' >/dev/null 2>&1 <<<"$ans"; then
        verdict=refused why="Linear did not take the edit: $(jq -r '.errors[0].message // "no answer"' <<<"$ans" 2>/dev/null)"
        supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg n "$why" '{status: "refused", note: $n}')" >/dev/null
        record warn "$ticket" "chat: $why"
      else
        why="edited $ticket $field"
        supabase_patch desk_commands "id=eq.$id" "$(jq -nc --arg n "$why" '{note: $n}')" >/dev/null
        supabase_insert chat_events "$(jq -nc --arg t "$thread" --arg x "Edited $ticket's $field." '[{thread: $t, kind: "agent-text", body: {text: $x}}]')"
      fi
    fi
    if [[ "$verdict" == applied ]]; then change="edited $ticket $field from the desk chat ($actor)"
    else change="chat-edit refused from the desk ($actor): $why"; fi
    note "desk command $id (chat-edit): $verdict${why:+ ($why)}"
    supabase_upsert activity event_id "$(jq -nc --arg id "desk:$id" --arg at "$stamp" --arg change "$change" --arg host "$host" \
      --arg ticket "$ticket" \
      '{event_id: $id, at: $at, ticket: (if $ticket == "" then null else $ticket end), actor: "human", change: $change, host: $host}')" merge
  done
  return 0
}
