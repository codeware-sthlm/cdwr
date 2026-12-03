import { join } from 'node:path';

import {
  createProjectGraphAsync,
  getPackageManagerCommand,
  readJsonFile,
  writeJsonFile
} from '@nx/devkit';
import npmWhoami from 'npm-whoami';
import { releaseChangelog, releasePublish, releaseVersion } from 'nx/release';
import type { PackageJson } from 'nx/src/utils/package-json';
import { z } from 'zod';

import { type Plan, defineCommand } from '../cli/command';
import type { Context } from '../cli/context';
import { CliError, EXIT, UsageError, messageOf } from '../cli/errors';
import { input } from '../cli/inputs';
import { muted } from '../cli/muted';
import { CommandError, run, runStreaming } from '../services/shell';

import {
  type Checkout,
  type Mode,
  PACKAGE_GROUPS,
  type PublishStats,
  bumpSteps,
  checkoutProblem,
  decideRelease,
  hasNewVersion,
  publishSummary,
  publishableProjects,
  shouldRevertPackageJson
} from './release.logic';

const MODE_HINTS: Record<Mode, string> = {
  release: 'analyze commits, create changelog and publish',
  publish: 'release must have been pre-generated earlier'
};

// Local, not @codeware/shared/util/misc — that pulls in native deps for one helper
const whoami = (): Promise<string> =>
  new Promise((resolve) => {
    npmWhoami((err, user) => resolve(err || !user ? '' : user));
  });

/** Undo Nx's own edit to the workspace package.json: nx-payload sits in devDependencies */
async function revertPackageJson(
  root: string,
  origin: PackageJson
): Promise<void> {
  const path = join(root, 'package.json');
  const current = readJsonFile<PackageJson>(path);
  const pinned = origin.devDependencies?.['@cdwr/nx-payload'];
  if (!current.devDependencies || !pinned) return;
  current.version = origin.version;
  current.devDependencies['@cdwr/nx-payload'] = pinned;
  writeJsonFile(path, current, { appendNewLine: true });
  await run('git', ['add', 'package.json'], { cwd: root });
}

/** The current branch and how it stands against a freshly fetched origin/main */
async function readCheckout(root: string): Promise<Checkout> {
  await run('git', ['fetch', '--quiet', 'origin', 'main'], { cwd: root });
  const { stdout: branch } = await run('git', ['branch', '--show-current'], {
    cwd: root
  });
  const { stdout: counts } = await run(
    'git',
    ['rev-list', '--left-right', '--count', 'HEAD...origin/main'],
    { cwd: root }
  );
  const { stdout: changed } = await run(
    'git',
    ['diff', '--name-only', 'HEAD'],
    { cwd: root }
  );
  const [ahead = 0, behind = 0] = counts.trim().split(/\s+/).map(Number);
  return {
    branch: branch.trim(),
    ahead,
    behind,
    changed: changed.split('\n').filter(Boolean)
  };
}

/**
 * Every tag from origin: a release tag outside main's history is not followed
 * by a fetch of main. One stale local tag fails the whole fetch, which only
 * matters if it is a release tag, so it warns with git's reason instead
 */
async function fetchTags(ctx: Context): Promise<void> {
  try {
    await run('git', ['fetch', '--tags', 'origin'], { cwd: ctx.root });
  } catch (error) {
    const reason =
      error instanceof CommandError
        ? error.stderr
            .split('\n')
            .filter((line) => line.includes('[rejected]'))
            .map((line) => line.replace(/^\s*!\s*/, ''))
            .join('; ')
        : '';
    ctx.ui.warn(
      `Some tags could not be fetched: ${reason || messageOf(error)}`
    );
  }
}

/** Refuse a checkout a release must not commit or tag from */
async function assertReleasable(ctx: Context): Promise<void> {
  await fetchTags(ctx);
  await ctx.ui.task(
    'Checking the branch',
    async () => {
      const problem = checkoutProblem(await readCheckout(ctx.root));
      if (problem) {
        throw new CliError(
          `${problem}: release only from a clean main, level with origin/main`,
          EXIT.failed,
          'Commit or stash those changes, run `git switch main && git pull --ff-only`, then try again'
        );
      }
    },
    () => 'On main, level with origin/main'
  );
}

interface ReleaseData {
  mode: Mode;
  otp?: string;
  originPackageJson?: PackageJson;
  /** Whether to run the real version bump and changelog before anything else */
  bump: boolean;
  /** Whether to publish from here once bump/changelog (if any) are done */
  publishDirectly: boolean;
}

export default defineCommand({
  summary: 'Version, changelog, tag and publish the npm packages',
  description:
    'Bumps versions from conventional commits, writes changelogs, and either publishes the npm packages directly or leaves that to GitHub Actions, which stages them on npm for approval.',
  danger: 'destructive',
  inputs: {
    mode: input.enum(['release', 'publish'], {
      prompt: 'What parts of the release process do you want to run?',
      description: 'Run the whole release process or only the publish step',
      short: 'm',
      initial: 'release',
      hints: MODE_HINTS
    }),
    postponePublish: input.boolean({
      prompt: 'Let GitHub Actions stage the release on npm?',
      description: 'Leave publishing to GitHub Actions',
      short: 'p',
      initial: true,
      default: (r) => (r['mode'] === 'publish' ? false : undefined)
    }),
    otp: input.optional(
      input.secret({
        prompt: 'NPM OTP code from your 2FA app',
        description: 'One-time code from your npm 2FA app',
        short: 'o',
        schema: z.string().regex(/^\d{6}$/, 'OTP code must be a 6-digit number')
      }),
      (r) => r['mode'] === 'publish' || r['postponePublish'] === false,
      'applies only when publishing now'
    )
  },

  async plan(ctx, { mode, postponePublish, otp }): Promise<Plan<ReleaseData>> {
    const publishingNow = mode === 'publish' || !postponePublish;

    await assertReleasable(ctx);

    if (publishingNow) {
      if (!otp) {
        throw new UsageError(
          '--otp is required to publish from here',
          'Pass --otp, or leave --postpone-publish on to let GitHub Actions stage it instead'
        );
      }
      const user = await ctx.ui.task(
        'Checking npm login',
        () => whoami(),
        (name) => (name ? `Logged in as ${name}` : 'Not logged in')
      );
      if (!user) {
        throw new CliError(
          'npm publish requires you to be logged in',
          EXIT.failed,
          'Run `npm login`, then try again'
        );
      }
    }

    if (mode === 'publish') {
      return {
        steps: ['Publish the packages to npm'],
        target: { environment: 'production', name: 'release' },
        data: {
          mode,
          otp,
          bump: false,
          publishDirectly: true
        } satisfies ReleaseData
      };
    }

    const originPackageJson = readJsonFile<PackageJson>(
      join(ctx.root, 'package.json')
    );
    const preview = await ctx.ui.task(
      'Previewing the version bump',
      () =>
        muted(() =>
          releaseVersion({
            groups: PACKAGE_GROUPS,
            dryRun: true,
            gitCommit: false,
            gitTag: false,
            stageChanges: false,
            verbose: ctx.flags.verbose
          })
        ),
      (r) =>
        hasNewVersion(r.projectsVersionData)
          ? 'Changes found'
          : 'Nothing to release'
    );

    if (!hasNewVersion(preview.projectsVersionData)) {
      return {
        steps: [],
        nothing: 'No release needed',
        data: {
          mode,
          otp,
          bump: false,
          publishDirectly: false
        } satisfies ReleaseData
      };
    }

    const decision = decideRelease(true, postponePublish);
    return {
      steps: [
        ...bumpSteps(preview.projectsVersionData),
        'Generate changelogs',
        decision === 'deferred'
          ? 'Let GitHub Actions stage the packages on npm'
          : 'Publish the packages to npm'
      ],
      target: { environment: 'production', name: 'release' },
      data: {
        mode,
        otp,
        originPackageJson,
        bump: true,
        publishDirectly: decision === 'publish'
      } satisfies ReleaseData
    };
  },

  async apply(ctx, { mode, otp, originPackageJson, bump, publishDirectly }) {
    const verbose = ctx.flags.verbose;

    // Again: main may have moved while the plan waited for a confirmation
    await assertReleasable(ctx);

    if (bump) {
      const status = await ctx.ui.task(
        'Bumping versions',
        () =>
          muted(() =>
            releaseVersion({ groups: PACKAGE_GROUPS, dryRun: false, verbose })
          ),
        () => 'Versions bumped'
      );
      const versionData = status.projectsVersionData;

      if (
        originPackageJson &&
        shouldRevertPackageJson(originPackageJson, versionData)
      ) {
        ctx.ui.warn('Reverting an Nx auto-update to package.json (nx-payload)');
        await revertPackageJson(ctx.root, originPackageJson);
      }

      try {
        await ctx.ui.task('Generating changelogs', () =>
          muted(() =>
            releaseChangelog({
              groups: PACKAGE_GROUPS,
              versionData,
              dryRun: false,
              verbose
            })
          )
        );
      } catch (error) {
        throw new CliError(`Generating changelogs failed: ${messageOf(error)}`);
      }

      if (!publishDirectly) {
        return {
          summary:
            'The new release will be staged on npm by GitHub Actions, approve it there to publish'
        };
      }
    }

    let stats: PublishStats | null = null;
    try {
      const { nodes } = await createProjectGraphAsync();
      const projects = publishableProjects(nodes);

      // A stale dist/ never gets published: rebuild before every publish, since
      // release mode's own build (part of the version bump) may have been skipped
      const pm = getPackageManagerCommand();
      const [bin, ...baseArgs] = pm.exec.split(' ');
      await ctx.ui.task('Rebuilding before publish', () =>
        runStreaming(
          bin ?? 'pnpm',
          [
            ...baseArgs,
            'nx',
            'run-many',
            '-t',
            'build',
            '-p',
            projects.join(',')
          ],
          (line) => ctx.ui.write(line),
          { cwd: ctx.root }
        )
      );

      const result = await muted(() =>
        releasePublish({
          dryRun: false,
          verbose,
          // nx types the code as a number but only interpolates it; a string keeps a leading zero
          otp: otp as unknown as number,
          projects
        })
      );
      const values = Object.values(result);
      stats = {
        successful: values.filter((r) => r.code === 0).length,
        total: values.length
      };
    } catch (error) {
      ctx.ui.warn(messageOf(error));
    }

    const { summary, partial } = publishSummary(mode, stats);
    return { summary, partial, json: stats };
  }
});
