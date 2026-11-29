#!/bin/zsh
# GitHub identity for a launched implement-only session: a GitHub App, never Håkan's own login.
# Håkan is in the `release` team, which bypasses main's rulesets; an app in no bypass list gets
# the branch rules from GitHub itself. Sourced by implement.sh; every function fails closed.
#   app_env <.env file>   reads AGENT_GITHUB_APP_ID, _INSTALLATION_ID and _KEY_PATH, nothing else
#   app_jwt               a 9-minute RS256 JWT for the app, signed with openssl
#   app_token [perms]     exchanges the JWT for an installation token on cdwr and exports GH_TOKEN,
#                         GITHUB_TOKEN and AGENT_GITHUB_TOKEN_EXPIRES_AT, for reads; perms, a JSON
#                         object such as {"actions":"read"}, narrows the token to those permissions
#   app_git_env           an env-only git credential helper answering $GH_TOKEN, and no SSH
#   app_session           app_token, then app_git_env and the bot's commit identity
# AGENT_QUEUE_GITHUB_API replaces https://api.github.com in specs.

GITHUB_API="${AGENT_QUEUE_GITHUB_API:-https://api.github.com}"

# A file's permission bits in octal, GNU stat first: BSD stat rejects -c, while GNU stat takes -f for the filesystem
mode_of() { stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1"; }

# The three variables, read as plain KEY=VALUE lines: the file is never sourced or evaluated
app_env() {
  local file=$1 line key value
  [[ -r "$file" ]] || { print -ru2 -- "github app: $file not readable"; return 1; }
  for line in "${(@f)$(<"$file")}"; do
    [[ "$line" == AGENT_GITHUB_APP_(ID|INSTALLATION_ID|KEY_PATH)=* ]] || continue
    key="${line%%=*}"; value="${line#*=}"
    value="${${value#[\"\']}%[\"\']}"
    typeset -g "$key=$value"
  done
  [[ "${AGENT_GITHUB_APP_ID:-}" == <-> ]] || { print -ru2 -- "github app: AGENT_GITHUB_APP_ID missing or not a number"; return 1; }
  [[ "${AGENT_GITHUB_APP_INSTALLATION_ID:-}" == <-> ]] || { print -ru2 -- "github app: AGENT_GITHUB_APP_INSTALLATION_ID missing or not a number"; return 1; }
  [[ -n "${AGENT_GITHUB_APP_KEY_PATH:-}" && -r "${AGENT_GITHUB_APP_KEY_PATH/#\~/$HOME}" ]] ||
    { print -ru2 -- "github app: AGENT_GITHUB_APP_KEY_PATH missing or not readable"; return 1; }
  AGENT_GITHUB_APP_KEY_PATH="${AGENT_GITHUB_APP_KEY_PATH/#\~/$HOME}"
  [[ "$(mode_of "$AGENT_GITHUB_APP_KEY_PATH" 2>/dev/null)" == 600 ]] ||
    { print -ru2 -- "github app: $AGENT_GITHUB_APP_KEY_PATH must have mode 600"; return 1; }
}

b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

# Issued a minute back for clock drift; GitHub allows at most 10 minutes
app_jwt() {
  local now header claims signing sig
  now="$(date +%s)"
  header="$(print -rn -- '{"alg":"RS256","typ":"JWT"}' | b64url)"
  claims="$(jq -cnj --argjson iat $(( now - 60 )) --argjson exp $(( now + 540 )) --arg iss "$AGENT_GITHUB_APP_ID" \
    '{iat: $iat, exp: $exp, iss: $iss}' | b64url)"
  signing="$header.$claims"
  sig="$(print -rn -- "$signing" | openssl dgst -sha256 -sign "$AGENT_GITHUB_APP_KEY_PATH" -binary | b64url)" || return 1
  [[ -n "$sig" ]] || return 1
  print -r -- "$signing.$sig"
}

# Exports GH_TOKEN, GITHUB_TOKEN and the expiry alone; returns non-zero, with the reason on stderr, otherwise
app_token() {
  setopt localoptions extendedglob
  local jwt resp token body expires
  body="$(jq -cne --argjson p "${1:-null}" 'if $p == null then {repositories: ["cdwr"]}
    elif ($p | type) == "object" then {repositories: ["cdwr"], permissions: $p} else false end')" ||
    { print -ru2 -- "github app: the permissions are not a JSON object"; return 1; }
  jwt="$(app_jwt)" || { print -ru2 -- "github app: could not sign the JWT"; return 1; }
  # The token reaches only cdwr, whatever else the app is installed on
  resp="$(curl -sS -m 20 -X POST \
    -H "Authorization: Bearer $jwt" -H 'Accept: application/vnd.github+json' \
    -H 'X-GitHub-Api-Version: 2022-11-28' \
    -d "$body" \
    "$GITHUB_API/app/installations/$AGENT_GITHUB_APP_INSTALLATION_ID/access_tokens")" ||
    { print -ru2 -- "github app: token exchange failed"; return 1; }
  token="$(jq -r '.token // empty' <<<"$resp" 2>/dev/null)"
  [[ "$token" == ghs_[A-Za-z0-9_.-]## ]] ||
    { print -ru2 -- "github app: no installation token: $(jq -r '.message // "unexpected response"' <<<"$resp" 2>/dev/null)"; return 1; }
  # Empty when GitHub sends none; only session-github.sh needs it, and it refreshes then
  expires="$(jq -r '.expires_at // empty | strings
    | select(test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$"))' <<<"$resp" 2>/dev/null)"
  # gh reads GH_TOKEN before its own keychain login
  export GH_TOKEN="$token" GITHUB_TOKEN="$token" AGENT_GITHUB_TOKEN_EXPIRES_AT="$expires"
}

# git: drop every configured helper, then answer from the env token only. GitHub over SSH
# becomes HTTPS so Håkan's SSH key is never offered, and SSH itself is made to fail.
app_git_env() {
  export GIT_CONFIG_COUNT=4
  export GIT_CONFIG_KEY_0=credential.helper GIT_CONFIG_VALUE_0=''
  export GIT_CONFIG_KEY_1=credential.helper \
    GIT_CONFIG_VALUE_1='!f() { test "$1" = get || exit 0; echo username=x-access-token; echo "password=$GH_TOKEN"; }; f'
  export GIT_CONFIG_KEY_2=url.https://github.com/.insteadOf GIT_CONFIG_VALUE_2='git@github.com:'
  export GIT_CONFIG_KEY_3=url.https://github.com/.pushInsteadOf GIT_CONFIG_VALUE_3='git@github.com:'
  export GIT_SSH_COMMAND=false GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never
}

# Exports the session's GitHub identity; returns non-zero, with the reason on stderr, otherwise
app_session() {
  setopt localoptions extendedglob
  local jwt slug bot token
  app_token || return 1
  token="$GH_TOKEN"
  jwt="$(app_jwt)" || { print -ru2 -- "github app: could not sign the JWT"; return 1; }
  slug="$(curl -sS -m 20 -H "Authorization: Bearer $jwt" -H 'Accept: application/vnd.github+json' \
    "$GITHUB_API/app" | jq -r '.slug // empty' 2>/dev/null)"
  [[ "$slug" == [a-z0-9-]## ]] || { print -ru2 -- "github app: could not read the app's slug"; return 1; }
  bot="$(curl -sS -m 20 -H "Authorization: Bearer $token" -H 'Accept: application/vnd.github+json' \
    "$GITHUB_API/users/$slug%5Bbot%5D" | jq -r '.id // empty' 2>/dev/null)"
  [[ "$bot" == <-> ]] || { print -ru2 -- "github app: could not read the bot user of $slug"; return 1; }

  app_git_env
  export GIT_AUTHOR_NAME="${slug}[bot]" GIT_COMMITTER_NAME="${slug}[bot]"
  export GIT_AUTHOR_EMAIL="$bot+${slug}[bot]@users.noreply.github.com" GIT_COMMITTER_EMAIL="$bot+${slug}[bot]@users.noreply.github.com"
}
