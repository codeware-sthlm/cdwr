import { setTimeout as sleep } from 'node:timers/promises';

import { z } from 'zod';

import { defineCommand } from '../../cli/command';
import { input } from '../../cli/inputs';
import { belongsTo, fly, listAppNames } from '../../services/fly';

import {
  appsOnSha,
  healthResult,
  parseSeen,
  probeTwice,
  releasesFor,
  sentryResult,
  unreadHealth
} from './deploy-health.logic';
import {
  SENTRY_ENVS,
  readHealth,
  readTomls,
  sentryGet
} from './platform.collect';
import {
  type Reading,
  failed,
  healthChecksOf,
  healthPath,
  ok,
  oneLine
} from './platform.logic';

const CHECKS = ['health', 'sentry'] as const;

/** Sentry's page maximum; each tick reads the newest, so only more than 100 new in one tick go untold */
const ISSUE_LIMIT = 100;

const ReleasesSchema = z.array(z.object({ version: z.string() }));
const IssuesSchema = z.array(
  z.object({ shortId: z.string(), level: z.string(), permalink: z.string() })
);

async function checkHealth(root: string, env: NodeJS.ProcessEnv, sha: string) {
  if (!env['FLY_API_TOKEN']) {
    return unreadHealth(sha, 'FLY_API_TOKEN is not set');
  }
  let names: string[];
  try {
    names = (await listAppNames()).filter(
      (name) => name.startsWith('cdwr-') && belongsTo(name, 'production')
    );
  } catch (error) {
    return unreadHealth(sha, oneLine(error));
  }
  const apps = await Promise.all(
    names.map(async (name) => ({
      name,
      machines: await fly()
        .status({ app: name })
        .then((status): Reading<NonNullable<typeof status>['machines']> =>
          status ? ok(status.machines) : failed(`${name} was not found`)
        )
        .catch(failed)
    }))
  );
  const on = appsOnSha(apps, sha);
  if (!on.ok) return healthResult(sha, on, []);
  const checks = healthChecksOf(readTomls(root));
  const probed = await probeTwice(
    on.apps.map((name) => ({ name, path: healthPath(name, checks) })),
    readHealth,
    (ms) => sleep(ms)
  );
  return healthResult(sha, on, probed);
}

async function checkSentry(
  env: NodeJS.ProcessEnv,
  sha: string,
  seen: string[]
) {
  const [token, org] = SENTRY_ENVS.map((n) => env[n]);
  if (!token || !org) {
    return sentryResult(sha, 'not configured', { reason: 'not configured' });
  }
  try {
    const base = `/organizations/${encodeURIComponent(org)}`;
    const found = await sentryGet(
      token,
      `${base}/releases/`,
      [
        ['query', sha.slice(0, 7)],
        ['per_page', '100']
      ],
      ReleasesSchema
    );
    const releases = releasesFor(
      found.map((r) => r.version),
      sha
    );
    const perRelease = await Promise.all(
      releases.map(async (version) => {
        const issues = await sentryGet(
          token,
          `${base}/issues/`,
          [
            [
              'query',
              `is:unresolved level:[error,fatal] firstRelease:"${version}"`
            ],
            // Newest first: what a tick hasn't told yet sorts to the top of the page
            ['sort', 'new'],
            ['limit', String(ISSUE_LIMIT)]
          ],
          IssuesSchema
        );
        return issues.map((i) => ({
          key: i.shortId,
          level: i.level,
          release: version,
          url: i.permalink
        }));
      })
    );
    return sentryResult(sha, 'ok', {
      releases,
      issues: perRelease.flat(),
      seen
    });
  } catch (error) {
    return sentryResult(sha, 'unread', { reason: oneLine(error) });
  }
}

export default defineCommand({
  summary: 'Check a deployed commit: production health or new Sentry issues',
  description:
    'Reads, never writes. --check health lists the production cdwr-* apps with a machine on the commit and GETs their health path; an app that fails is probed once more 60 s later and counts as failed only when both probes fail. State is ok, failed, superseded (no app runs the commit any more, a newer deploy replaced it) or unread (no FLY_API_TOKEN, or a Fly read failed). --check sentry finds the Sentry releases of the commit and their unresolved error and fatal issues first seen in them, and marks the ones not in --seen as new; state is ok, unread or not configured. An issue is printed by short id, level, release and link, never by its title. With --json the result is the printed object.',
  danger: 'read',
  history: false,
  inputs: {
    sha: input.string({
      prompt: 'Which commit?',
      description: 'The merge commit that was deployed, 7 to 40 hex characters',
      positional: true,
      schema: z.string().regex(/^[0-9a-f]{7,40}$/)
    }),
    check: input.enum(CHECKS, {
      prompt: 'Which check?',
      short: 'c',
      description: 'health for the production apps, sentry for new issues'
    }),
    seen: input.string({
      prompt: 'Which Sentry issues are already told?',
      short: 's',
      description:
        'Comma separated short ids already told, for --check sentry; none by default',
      optional: true,
      flagOnly: true
    })
  },

  async plan(ctx, { sha, check, seen }) {
    const data =
      check === 'health'
        ? await checkHealth(ctx.root, ctx.env, sha)
        : await checkSentry(ctx.env, sha, parseSeen(seen));
    return { steps: [], data };
  },

  async apply(_ctx, data) {
    const summary =
      data.check === 'health'
        ? data.state === 'ok'
          ? `health ok: ${data.apps.length} apps`
          : data.state === 'failed'
            ? `health failed: ${data.failed.join(', ')}`
            : `health ${data.state}${data.reason ? `: ${data.reason}` : ''}`
        : data.state === 'ok'
          ? `sentry: ${data.new.length} new`
          : `sentry ${data.state}${data.reason ? `: ${data.reason}` : ''}`;
    return { summary, json: data };
  }
});
