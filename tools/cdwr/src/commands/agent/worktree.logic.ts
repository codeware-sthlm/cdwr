import { basename, dirname, join } from 'node:path';

import { HOST_ENV } from './agent.logic';

const TICKET = /^COD-\d+$/i;
const TICKET_DIR = /^codeware-cod-\d+$/;

/** The repo the PR lookup asks; the queue's worktrees all belong to it */
export const REPO = 'codeware-sthlm/cdwr';

export const isTicket = (value: string): boolean => TICKET.test(value);

/** The checkout of a ticket: a sibling of the workspace, `codeware-cod-529` */
/**
 * The checkout the ticket worktrees are linked to: the one the command runs from, unless
 * AGENT_QUEUE_WORKTREE_REPO names another. In the container the implement sessions run as a
 * user that must not write the queue's checkout, so their worktrees hang off a clone of their own.
 */
export const worktreeRepo = (env: NodeJS.ProcessEnv, root: string): string =>
  env['AGENT_QUEUE_WORKTREE_REPO'] || root;

export const worktreePath = (root: string, ticket: string): string =>
  join(dirname(root), `codeware-${ticket.toLowerCase()}`);

/** Whether a checkout's directory name is one the queue creates for a ticket */
export const isTicketWorktree = (path: string): boolean =>
  TICKET_DIR.test(basename(path));

export interface WorktreeEntry {
  path: string;
  /** Short branch name; undefined for a detached or bare entry */
  branch?: string;
}

/** The entries of `git worktree list --porcelain` */
export const parseWorktreeList = (text: string): WorktreeEntry[] =>
  text
    .split(/\n\s*\n/)
    .map((block) => {
      const lines = block.split('\n');
      const path = lines
        .find((line) => line.startsWith('worktree '))
        ?.slice('worktree '.length);
      const ref = lines
        .find((line) => line.startsWith('branch '))
        ?.slice('branch '.length);
      return path === undefined
        ? undefined
        : {
            path,
            branch: ref?.replace(/^refs\/heads\//, '')
          };
    })
    .filter((entry) => entry !== undefined);

export interface OrphanProcess {
  pid: number;
  /** The `codeware-cod-<n>` checkout the process runs from, which no longer exists */
  path: string;
}

/**
 * Nx daemons and their plugin workers (`ps -eo pid=,args=`) that run from a
 * `codeware-cod-<n>` checkout beside the main one whose worktree is gone
 */
export const orphanDaemons = (
  psOutput: string,
  existingWorktreePaths: string[],
  siblingDir: string
): OrphanProcess[] => {
  const escaped = siblingDir
    .replace(/\/+$/, '')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const checkout = new RegExp(`(${escaped}/codeware-cod-\\d+)/`);
  const existing = existingWorktreePaths.map((path) =>
    path.replace(/\/+$/, '')
  );
  return psOutput.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (!match) return [];
    const [, pid, args] = match;
    if (
      !args.includes('/daemon/server/start.js') &&
      !args.includes('plugin-worker')
    ) {
      return [];
    }
    const path = checkout.exec(args)?.[1];
    return path === undefined || existing.includes(path)
      ? []
      : [{ pid: Number(pid), path }];
  });
};

export const PR_STATES = ['OPEN', 'MERGED', 'CLOSED'] as const;
export type PrState = (typeof PR_STATES)[number];

/** The state of the first PR in `gh pr list --json number,state`; none when there is no PR */
export const parsePrState = (text: string): PrState | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const first: unknown = Array.isArray(parsed) ? parsed[0] : undefined;
  const state =
    typeof first === 'object' && first !== null && 'state' in first
      ? first.state
      : undefined;
  return PR_STATES.find((known) => known === state);
};

/** The head commit of the first PR in `gh pr list --json headRefOid` */
export const parsePrHead = (text: string): string | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const first: unknown = Array.isArray(parsed) ? parsed[0] : undefined;
  const head =
    typeof first === 'object' && first !== null && 'headRefOid' in first
      ? first.headRefOid
      : undefined;
  return typeof head === 'string' && head !== '' ? head : undefined;
};

/** When the first PR in `gh pr list --json mergedAt,closedAt` was merged, else closed */
export const parsePrDoneAt = (text: string): string | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const first: unknown = Array.isArray(parsed) ? parsed[0] : undefined;
  if (typeof first !== 'object' || first === null) return undefined;
  // gh prints an unset time as null, or as year 1 in some versions
  const usable = (value: unknown): value is string =>
    typeof value === 'string' && value !== '' && !value.startsWith('0001');
  const merged = 'mergedAt' in first ? first.mergedAt : undefined;
  const closed = 'closedAt' in first ? first.closedAt : undefined;
  return usable(merged) ? merged : usable(closed) ? closed : undefined;
};

/** One entry of `git status --porcelain -z`: the two status letters and the path */
export interface DirtyEntry {
  status: string;
  path: string;
  /** The original path of a rename or a copy */
  from?: string;
}

/** The entries of `git status --porcelain -z`: NUL separated and unquoted, the first column may be a space */
export const parseDirty = (text: string): DirtyEntry[] => {
  const fields = text.split('\0');
  const entries: DirtyEntry[] = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    if (field.length <= 3) continue;
    const status = field.slice(0, 2);
    const path = field.slice(3);
    // A rename or a copy is followed by a field holding its original path
    if (/[RC]/.test(status)) {
      entries.push({ status, path, from: fields[++i] });
    } else {
      entries.push({ status, path });
    }
  }
  return entries;
};

/** Repo-root folders the Nx builds and test runs write to */
const BUILD_ROOT_DIRS = ['dist', 'tmp', '.nx', 'coverage', 'test-output'];

/**
 * An untracked file or folder that a build or a test run leaves, which no one needs saved: a
 * repo-root Nx output folder, a node_modules anywhere, or a tsbuildinfo
 */
export const isBuildOutput = ({ status, path }: DirtyEntry): boolean => {
  if (status !== '??') return false;
  const segments = path.split('/');
  return (
    path.endsWith('.tsbuildinfo') ||
    BUILD_ROOT_DIRS.includes(segments[0]) ||
    segments.includes('node_modules')
  );
};

/** The paths of the changes that are not build output, a rename as both its paths */
export const changedPaths = (dirty: DirtyEntry[]): string[] =>
  dirty
    .filter((entry) => !isBuildOutput(entry))
    .flatMap(({ path, from }) => (from === undefined ? [path] : [from, path]));

/** Days after its PR is done that a checkout with uncommitted changes is kept */
export const KEEP_DIRTY_DAYS = 7;
/** Days a saved patch is kept */
export const KEEP_PATCH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** `COD-<n>` of a `codeware-cod-<n>` checkout */
export const ticketOfWorktree = (path: string): string =>
  basename(path)
    .replace(/^codeware-/, '')
    .toUpperCase();

/** Where the patch of an uncommitted tree is saved before the worktree is removed */
export const patchFile = (home: string, path: string, now: Date): string =>
  join(
    home,
    '.cdwr',
    'pruned',
    `${ticketOfWorktree(path)}-${now.toISOString().slice(0, 10)}.patch`
  );

/** Whether a patch last written at `mtimeMs` is old enough to delete */
export const patchExpired = (mtimeMs: number, now: Date): boolean =>
  now.getTime() - mtimeMs > KEEP_PATCH_DAYS * DAY_MS;

/** The user the ticket worktrees belong to inside the container, and the queue's own uid there */
export const SESSION_USER = 'session';
export const AGENT_UID = 1000;
export const PRUNE_SCRIPT = '/opt/agent-host/worktree-prune.sh';

/**
 * Whether the prune must cross to the sessions' user: in the container the queue's user cannot
 * see their worktrees. Inside the crossing the uid is the session's, so it never hands off again.
 */
export const pruneHandoff = (env: NodeJS.ProcessEnv, uid: number): boolean =>
  env[HOST_ENV] === 'container' && uid === AGENT_UID;

/** The sudo arguments for the crossing, with the global flags the script accepts */
export const handoffArgs = (flags: {
  dryRun: boolean;
  yes: boolean;
  json: boolean;
}): string[] => [
  '-n',
  '-u',
  SESSION_USER,
  PRUNE_SCRIPT,
  ...(flags.dryRun ? ['--dry-run'] : []),
  ...(flags.yes ? ['--yes'] : []),
  ...(flags.json ? ['--json'] : [])
];

export interface Candidate {
  path: string;
  branch?: string;
  pr?: PrState;
  /** The folder is gone though git still lists the worktree */
  missing: boolean;
  /** What `git status --porcelain` lists */
  dirty: DirtyEntry[];
  /** When the PR was merged, else closed */
  doneAt?: string;
  /** The local branch tip is the PR's head, so deleting the branch loses nothing */
  tipIsPrHead: boolean;
}

export type PruneVerdict =
  | {
      action: 'remove';
      deleteBranch: boolean;
      reason: string;
      /** Uncommitted files stand in the way of `git worktree remove` */
      force: boolean;
      /** Save the uncommitted changes as a patch before removing */
      savePatch: boolean;
      /** The paths that are not build output, for the patch and the log */
      dirty: string[];
    }
  | { action: 'keep'; reason: string };

/**
 * Remove a checkout whose PR is done and whose tree is clean or holds only build output; keep the
 * branch of a closed PR. Other uncommitted changes keep it for a week after the PR is done, then
 * it goes with a patch of them.
 */
export const pruneVerdict = (candidate: Candidate, now: Date): PruneVerdict => {
  const { pr, dirty, branch, missing, tipIsPrHead, doneAt } = candidate;
  if (missing) {
    return {
      action: 'keep',
      reason: 'folder is missing; `git worktree prune` drops it'
    };
  }
  if (branch === undefined) {
    return { action: 'keep', reason: 'no branch checked out' };
  }
  if (pr === undefined) return { action: 'keep', reason: 'no pull request' };
  if (pr === 'OPEN') {
    return { action: 'keep', reason: 'pull request is open' };
  }

  const changed = changedPaths(dirty);
  const kept = dirty.filter((entry) => !isBuildOutput(entry));
  const done = pr === 'MERGED';
  const tail = done
    ? tipIsPrHead
      ? ''
      : ', branch kept: it has commits beyond the PR'
    : ', branch kept';
  const remove = (note: string, patch: boolean): PruneVerdict => ({
    action: 'remove',
    deleteBranch: done && tipIsPrHead,
    reason: `pull request ${done ? 'merged' : 'closed'}${note}${tail}`,
    force: dirty.length > 0,
    savePatch: patch,
    dirty: patch ? changed : []
  });

  if (kept.length === 0) {
    return remove(dirty.length > 0 ? ', only build output left' : '', false);
  }
  const doneTime = doneAt === undefined ? NaN : Date.parse(doneAt);
  if (Number.isNaN(doneTime)) {
    return { action: 'keep', reason: 'uncommitted changes' };
  }
  const due = new Date(doneTime + KEEP_DIRTY_DAYS * DAY_MS);
  if (now < due) {
    return {
      action: 'keep',
      reason: `uncommitted changes, kept until ${due.toISOString().slice(0, 10)}`
    };
  }
  return remove(
    `, ${kept.length} uncommitted file${kept.length === 1 ? '' : 's'} saved as a patch`,
    true
  );
};
