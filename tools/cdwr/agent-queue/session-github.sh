#!/bin/zsh
# The GitHub identity of an attended queue session: the codeware-agent app, never Håkan's login.
# Registered in .claude/settings.json; acts only when `cdwr agent attend` started the session
# (AGENT_QUEUE_ATTENDED=1). A launched session gets the identity from implement.sh instead.
#   start   SessionStart hook: writes the git env and a GH_TOKEN line into CLAUDE_ENV_FILE, which
#           Claude Code sources before each Bash command. Without a token it writes the same git
#           env with no usable credential, so neither git nor gh falls back to Håkan.
#   token <cache> <env file>
#           prints the cached installation token, minting a new one when under 10 minutes remain
#   end     SessionEnd hook: removes the session's cached token
# The payload on stdin carries session_id. start and end always exit 0.
# AGENT_QUEUE_GITHUB_API replaces https://api.github.com in specs.

source "${0:A:h}/github-app.sh"

SELF="${0:A}"
CACHE_DIR="${AGENT_QUEUE_HOME:-$HOME/.cdwr/agent-queue}/github"
NO_TOKEN=no-app-token

# A launched session is marked as session-start.sh reads it
attended() {
  [[ "${AGENT_QUEUE_ATTENDED:-}" == 1 && -z "${AGENT_QUEUE_SESSION_KIND:-}${AGENT_QUEUE_ENV_FILE:-}" ]]
}

# The cache file of the session on stdin, or nothing when the id is not one
cache_of() {
  setopt localoptions extendedglob
  local id
  id="$(jq -r '.session_id // empty' 2>/dev/null)"
  [[ "$id" == [A-Za-z0-9-]## ]] || return 1
  print -r -- "$CACHE_DIR/$id.json"
}

# Writes the token and its expiry, mode 600, replacing the file in one move
save() {
  local cache=$1 tmp
  [[ -n "$AGENT_GITHUB_TOKEN_EXPIRES_AT" ]] || return 1
  mkdir -p "${cache:h}" && chmod 700 "${cache:h}" || return 1
  tmp="$cache.$$"
  ( umask 077; jq -n --arg t "$GH_TOKEN" --arg e "$AGENT_GITHUB_TOKEN_EXPIRES_AT" \
    '{token: $t, expires_at: $e}' > "$tmp" ) && mv -f "$tmp" "$cache" || { rm -f "$tmp"; return 1; }
}

token() {
  setopt localoptions extendedglob
  local cache=$1 envf=$2 tok
  [[ -n "$cache" && -n "$envf" ]] || return 1
  tok="$(jq -r --argjson now "$(date +%s)" \
    'select((.expires_at | fromdateiso8601) - $now > 600) | .token // empty' "$cache" 2>/dev/null)"
  if [[ "$tok" != ghs_[A-Za-z0-9_.-]## ]]; then
    app_env "$envf" && app_token && save "$cache" || return 1
    tok="$GH_TOKEN"
  fi
  print -r -- "$tok"
}

# One `export NAME='value'` line per variable, quoted for any POSIX shell
exports() {
  local name
  for name; do print -r -- "export $name=${(qq)${(P)name}}"; done
}

start() {
  setopt localoptions extendedglob
  local cache dir envf errf reason="" git_vars
  cache="$(cache_of)" || cache=""
  attended || return 0
  dir="${CLAUDE_PROJECT_DIR:-${SELF:h}/../../..}"
  envf="${dir:A}/tools/cdwr/.env"
  git_vars=(GIT_CONFIG_COUNT GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0 GIT_CONFIG_KEY_1 GIT_CONFIG_VALUE_1
    GIT_CONFIG_KEY_2 GIT_CONFIG_VALUE_2 GIT_CONFIG_KEY_3 GIT_CONFIG_VALUE_3
    GIT_SSH_COMMAND GIT_TERMINAL_PROMPT GCM_INTERACTIVE)

  if [[ -z "${CLAUDE_ENV_FILE:-}" ]]; then
    # Nothing to write the env into, so nothing closes git and gh either
    reason="Claude Code gave the hook no CLAUDE_ENV_FILE, so git and gh still use your login"
  elif ! {
    # Fail closed first, so a hook killed before the mint leaves no way back to Håkan's login:
    # the helper answers a token GitHub refuses, SSH is off, and the lines below override it
    app_git_env
    exports $git_vars
    print -r -- "unset GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL"
    print -r -- "export GH_TOKEN=$NO_TOKEN GITHUB_TOKEN=$NO_TOKEN"
  } >> "$CLAUDE_ENV_FILE"; then
    reason="could not write $CLAUDE_ENV_FILE, so git and gh still use your login"
  elif [[ -z "$cache" ]]; then
    reason="the hook payload has no session id"
  else
    errf="$(mktemp)"
    if { app_env "$envf" && app_session && save "$cache"; } 2>"$errf"; then
      {
        exports $git_vars GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL
        # Read again before each Bash command, so a long session refreshes the token on its own
        print -r -- "GH_TOKEN=\"\$(zsh ${(qq)SELF} token ${(qq)cache} ${(qq)envf} 2>/dev/null)\"; [ -n \"\$GH_TOKEN\" ] || GH_TOKEN=$NO_TOKEN; export GH_TOKEN GITHUB_TOKEN=\"\$GH_TOKEN\""
      } >> "$CLAUDE_ENV_FILE" || reason="could not write $CLAUDE_ENV_FILE"
    else
      reason="$(tr '\n' ' ' < "$errf" | sed 's/ *$//')"
      reason="${reason:-the app token could not be minted}"
    fi
    rm -f "$errf"
  fi

  if [[ -z "$reason" ]]; then
    jq -n --arg n "$GIT_AUTHOR_NAME" '{systemMessage: "GitHub: this session pushes and opens PRs as \($n)."}'
  else
    jq -n --arg r "$reason" '
      "GitHub: no app token (\($r)). This session must not push or open a PR." as $how
      | {
          systemMessage: $how,
          hookSpecificOutput: {
            hookEventName: "SessionStart",
            additionalContext: "\($how) Before any push, post a needs-input gate in Linear with this reason."
          }
        }'
  fi
}

finish() {
  local cache
  cache="$(cache_of)" || return 0
  rm -f "$cache"
}

case "${1:-}" in
  start) exec 2>/dev/null; start; exit 0 ;;
  token) token "$2" "$3" ;;
  end) exec 2>/dev/null; finish; exit 0 ;;
  *) print -ru2 -- "usage: session-github.sh start|token <cache> <env file>|end"; exit 2 ;;
esac
