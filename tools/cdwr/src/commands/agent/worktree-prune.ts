import {
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { defineCommand } from '../../cli/command';
import { EXIT, messageOf } from '../../cli/errors';
import { currentUid, worktreeOf } from '../../services/agent-queue';
import { run, runInteractive } from '../../services/shell';

import {
  KEEP_PATCH_DAYS,
  REPO,
  handoffArgs,
  isTicketWorktree,
  orphanDaemons,
  parseDirty,
  parsePrDoneAt,
  parsePrHead,
  parsePrState,
  parseWorktreeList,
  patchExpired,
  patchFile,
  pruneHandoff,
  pruneVerdict,
  worktreeRepo
} from './worktree.logic';

/**
 * Nx processes of ticket checkouts that no longer exist; none when `ps` fails.
 * git keeps a worktree whose directory is gone in its list, so only paths on disk count as existing.
 */
async function findOrphans(root: string, listed: string[]) {
  try {
    const { stdout } = await run('ps', ['-eo', 'pid=,args=']);
    return orphanDaemons(stdout, listed.filter(existsSync), dirname(root));
  } catch {
    return [];
  }
}

/** The pid still runs the same orphan: it may have exited and been reused since the `ps` above */
async function stillOrphan(
  root: string,
  orphan: { pid: number; path: string }
): Promise<boolean> {
  try {
    const { stdout } = await run('ps', [
      '-o',
      'args=',
      '-p',
      String(orphan.pid)
    ]);
    return orphanDaemons(
      `${orphan.pid} ${stdout.trim()}`,
      [],
      dirname(root)
    ).some(({ path }) => path === orphan.path);
  } catch {
    return false;
  }
}

/** Everything uncommitted in one patch, binaries included; the path of the file it is saved to */
async function savePatch(
  path: string,
  dirty: string[],
  now: Date
): Promise<string> {
  const file = patchFile(homedir(), path, now);
  mkdirSync(dirname(file), { recursive: true });
  await run('git', ['-C', path, 'add', '-A', '--', ...dirty]);
  await run('git', [
    '-C',
    path,
    'diff',
    '--cached',
    '--binary',
    `--output=${file}`,
    'HEAD'
  ]);
  return file;
}

/** The saved patches that are past their time */
function expiredPatches(now: Date): string[] {
  const dir = dirname(patchFile(homedir(), '', now));
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.patch'))
    .map((name) => join(dir, name))
    .filter((file) => patchExpired(statSync(file).mtimeMs, now));
}

/** Deletes the saved patches that are past their time; a failure is a warning, never an error */
function dropOldPatches(warn: (text: string) => void, now: Date): void {
  try {
    for (const file of expiredPatches(now)) unlinkSync(file);
  } catch (error) {
    warn(`Could not clean up old patches: ${messageOf(error)}`);
  }
}

export default defineCommand({
  summary: 'Remove the checkouts of tickets whose pull request is done',
  description:
    'Looks at the codeware-cod-<n> worktrees beside this checkout. Removes one whose pull request is merged or closed and whose tree is clean or holds only untracked build output (dist, tmp, .nx, coverage and test-output at the repo root, node_modules, *.tsbuildinfo), and deletes its local branch when merged. Keeps one with no pull request or an open one. With other uncommitted changes it keeps the checkout for 7 days after the pull request is done, then removes it after saving them as a patch in ~/.cdwr/pruned, which are deleted after 30 days. A removal that fails does not stop the others and ends the run non-zero. Never touches the agent worktree or the one you run it from. In the agent container, run as the queue user, it hands over through sudo to the session user, who owns the worktrees.',
  danger: 'mutate',
  needs: ['gh'],
  inputs: {},

  async plan(ctx) {
    // The ticket worktrees belong to another user in the container: run there, and end here
    if (pruneHandoff(ctx.env, currentUid())) {
      const code = await runInteractive('sudo', handoffArgs(ctx.flags));
      process.exit(code ?? EXIT.failed);
    }

    const now = new Date();
    // The checkout the ticket worktrees hang off, this one unless the environment names another
    const repo = worktreeRepo(ctx.env, ctx.root);
    const { stdout } = await run('git', ['worktree', 'list', '--porcelain'], {
      cwd: repo
    });
    const skip = [resolve(ctx.root), resolve(repo), resolve(worktreeOf(ctx))];
    const entries = parseWorktreeList(stdout);
    const found = entries.filter(
      (entry) =>
        isTicketWorktree(entry.path) && !skip.includes(resolve(entry.path))
    );

    const verdicts = await Promise.all(
      found.map(async ({ path, branch }) => {
        const prJson = branch
          ? (
              await run(
                'gh',
                [
                  'pr',
                  'list',
                  '--repo',
                  REPO,
                  '--head',
                  branch,
                  '--state',
                  'all',
                  '--json',
                  'number,state,headRefOid,mergedAt,closedAt',
                  '--limit',
                  '1'
                ],
                { cwd: repo }
              )
            ).stdout
          : undefined;
        const pr = prJson === undefined ? undefined : parsePrState(prJson);
        const prHead = prJson === undefined ? undefined : parsePrHead(prJson);
        const doneAt = prJson === undefined ? undefined : parsePrDoneAt(prJson);
        const tip = branch
          ? (
              await run('git', ['rev-parse', `refs/heads/${branch}`], {
                cwd: repo
              })
            ).stdout.trim()
          : undefined;
        const missing = !existsSync(path);
        const dirty = missing
          ? []
          : parseDirty(
              (await run('git', ['-C', path, 'status', '--porcelain', '-z']))
                .stdout
            );
        const verdict = pruneVerdict(
          {
            path,
            branch,
            pr,
            missing,
            dirty,
            doneAt,
            tipIsPrHead: tip !== undefined && tip === prHead
          },
          now
        );
        return { path, branch, verdict };
      })
    );

    const steps = verdicts.map(({ path, branch, verdict }) => ({
      label:
        verdict.action === 'remove'
          ? `Remove ${path}${verdict.deleteBranch ? ' and its branch' : ''}${verdict.savePatch ? ', saving its uncommitted changes as a patch first' : ''}`
          : `Keep ${path}`,
      detail: `${branch ?? 'no branch'}: ${verdict.reason}`
    }));
    const removals = verdicts.flatMap(({ path, branch, verdict }) =>
      verdict.action === 'remove'
        ? [
            {
              path,
              branch,
              deleteBranch: verdict.deleteBranch,
              force: verdict.force,
              savePatch: verdict.savePatch,
              dirty: verdict.dirty
            }
          ]
        : []
    );
    const kept = verdicts.length - removals.length;

    // Daemons whose worktree is gone, or goes with the removals below
    const removed = removals.map(({ path }) => resolve(path));
    const orphans = await findOrphans(
      repo,
      entries
        .map(({ path }) => path)
        .filter((p) => !removed.includes(resolve(p)))
    );
    if (removals.length > 0 || orphans.length > 0) {
      steps.push({
        label:
          'Stop the Nx daemon of each removed worktree, and orphan daemons whose worktree is gone',
        detail:
          orphans.length === 0
            ? 'no orphan daemons found now'
            : orphans.map(({ pid, path }) => `${pid} (${path})`).join(', ')
      });
    }
    let expired: string[] = [];
    try {
      expired = expiredPatches(now);
    } catch {
      // apply warns when the folder cannot be read
    }
    if (expired.length > 0) {
      steps.push({
        label: `Delete ${expired.length} saved patch${expired.length === 1 ? '' : 'es'} older than ${KEEP_PATCH_DAYS} days`,
        detail: expired.join(', ')
      });
    }
    const data = { root: repo, removals, kept, orphans };

    if (verdicts.length === 0 && orphans.length === 0 && expired.length === 0) {
      return { steps, nothing: 'No ticket worktrees to look at', data };
    }
    if (removals.length === 0 && orphans.length === 0 && expired.length === 0) {
      return { steps, nothing: 'Nothing to remove', data };
    }
    return { steps, data };
  },

  async apply(ctx, { root, removals, kept }) {
    const now = new Date();
    const removed: ((typeof removals)[number] & { patch?: string })[] = [];
    const failed: { path: string; message: string }[] = [];
    for (const removal of removals) {
      const { path, branch, deleteBranch, force, savePatch: save } = removal;
      try {
        let patch: string | undefined;
        await ctx.ui.task(`Removing ${path}`, async () => {
          try {
            await run('pnpm', ['-C', path, 'exec', 'nx', 'daemon', '--stop']);
          } catch (error) {
            ctx.ui.warn(
              `Could not stop the Nx daemon in ${path}: ${messageOf(error)}`
            );
          }
          // A worktree whose changes could not be saved stays as it is
          if (save) {
            patch = await savePatch(path, removal.dirty, now);
            ctx.ui.info(
              `Saved the uncommitted changes of ${path} to ${patch}: ${removal.dirty.join(', ')}`
            );
          }
          await run(
            'git',
            ['worktree', 'remove', ...(force ? ['--force'] : []), path],
            { cwd: root }
          );
          if (deleteBranch && branch) {
            // The tip is the PR's head, which GitHub keeps, so -D loses nothing
            await run('git', ['branch', '-D', branch], { cwd: root });
          }
        });
        removed.push({ ...removal, patch });
      } catch (error) {
        failed.push({ path, message: messageOf(error) });
        ctx.ui.warn(`Could not remove ${path}: ${messageOf(error)}`);
      }
    }

    // Looked up again: the removals above changed what exists
    const { stdout } = await run('git', ['worktree', 'list', '--porcelain'], {
      cwd: root
    });
    const orphans = await findOrphans(
      root,
      parseWorktreeList(stdout).map(({ path }) => path)
    );
    const stopped: typeof orphans = [];
    for (const orphan of orphans) {
      if (!(await stillOrphan(root, orphan))) continue;
      try {
        process.kill(orphan.pid, 'SIGTERM');
        stopped.push(orphan);
      } catch (error) {
        ctx.ui.warn(
          `Could not stop process ${orphan.pid} of ${orphan.path}: ${messageOf(error)}`
        );
      }
    }
    dropOldPatches((text) => ctx.ui.warn(text), now);
    return {
      summary: `Removed ${removed.length} worktree${removed.length === 1 ? '' : 's'}${failed.length > 0 ? `, failed ${failed.length}` : ''}, kept ${kept}, stopped ${stopped.length} orphan Nx process${stopped.length === 1 ? '' : 'es'}`,
      details: failed.map(({ path, message }) => `${path}: ${message}`),
      json: { removed, failed, kept, stopped },
      partial: failed.length > 0
    };
  }
});
