#!/bin/zsh
# The ticket worktree prune, run as the sessions' user: the queue's user crosses here through sudo
# (`cdwr agent worktree prune` hands off when it runs as agent in the container), since the ticket
# worktrees hang off /work/codeware-session and belong to session. It takes only `--dry-run`,
# `--yes` and `--json`. The GitHub token comes through the session's own crossing back, the git
# credential helper, so none crosses here. Owned by root in the image; its paths are the image's,
# since sudo resets the environment. It runs the CLI from the agent checkout, which has the
# dependencies the session checkout lacks; that checkout is the agent's, so the flag list keeps the
# CLI surface narrow but is not the boundary: the agent can already run code as session through the
# launcher. Its own deadline, since the agent cannot signal a session process: 55 minutes, inside
# the scheduler's hour.
setopt err_exit pipe_fail no_unset

export HOME=/home/session CDWR_HOME=/home/session/.cdwr
export PATH=/usr/local/bin:/usr/bin:/bin
export AGENT_QUEUE_HOST=container AGENT_QUEUE_WORKTREE_REPO=/work/codeware-session
repo=/work/codeware-agent

typeset -a args
for a in "$@"; do
  case "$a" in
    --dry-run | --yes | --json) args+=("$a") ;;
    *)
      print -ru2 -- "usage: worktree-prune.sh [--dry-run] [--yes] [--json]"
      exit 2
      ;;
  esac
done

GH_TOKEN="$(sudo -n -u agent /opt/agent-host/git-credential-app.sh get | sed -n 's/^password=//p')"
if [[ -z "$GH_TOKEN" ]]; then
  print -ru2 -- "worktree-prune.sh: no GitHub token from the credential helper"
  exit 1
fi
export GH_TOKEN

cd "$repo"
exec timeout -k 60 3300 node tools/cdwr/bin/cdwr.mjs agent worktree prune "${args[@]}" </dev/null
