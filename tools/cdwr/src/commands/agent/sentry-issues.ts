import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { z } from 'zod';

import { defineCommand } from '../../cli/command';
import { CliError, UsageError } from '../../cli/errors';
import { input } from '../../cli/inputs';

import { SENTRY_ENVS, sentryGet } from './platform.collect';
import {
  EventSchema,
  type IssueResult,
  type IssuesFile,
  ReleasesSchema,
  ShortIdSchema,
  eventOut,
  failureText,
  issueOut,
  parseIds,
  releasesNear,
  serializeFile,
  summaryOf
} from './sentry-issues.logic';

/** Sentry's page maximum; the newest releases cover the days an issue is triaged in */
const RELEASE_LIMIT = '100';

export default defineCommand({
  summary:
    'Fetch Sentry issues, their latest event and nearby releases into a file',
  description:
    'Reads Sentry, never writes to it, and writes one JSON file for a session that has no Sentry tool: { fetchedAt, org, issues: { <shortId>: { ok: true, issue, latestEvent, releases } | { ok: false, error } } }. The latest event keeps its message, culprit, release, environment, tags, the frames of its exceptions and its extra data, capped, and releases are the ones dated within 24 hours of the first event. An error names only the HTTP status or an unexpected shape. Sizes are capped. The exit code is 0 once the file is written, even when an issue failed; it needs PLATFORM_SENTRY_AUTH_TOKEN and PLATFORM_SENTRY_ORG. With --json the result is { written, ok, failed }.',
  danger: 'read',
  history: false,
  inputs: {
    ids: input.string({
      prompt: 'Which Sentry issues?',
      short: 's',
      description: 'Comma separated short ids, such as CMS-33,CMS-34',
      flagOnly: true,
      schema: z.string().refine(
        (value) => {
          try {
            parseIds(value);
            return true;
          } catch {
            return false;
          }
        },
        { message: 'Short ids such as CMS-33, separated by commas' }
      )
    }),
    out: input.string({
      prompt: 'Which file?',
      short: 'o',
      description: 'The JSON file to write, replaced in one move',
      flagOnly: true
    })
  },

  async plan(ctx, { ids, out }) {
    const list = parseIds(ids);
    const [token, org] = SENTRY_ENVS.map((n) => ctx.env[n]);
    if (!token || !org) {
      throw new UsageError(
        `${SENTRY_ENVS.filter((n) => !ctx.env[n]).join(' and ')} not set`,
        'The agent host has both in its Infisical /agent-queue folder'
      );
    }
    const base = `/organizations/${encodeURIComponent(org)}`;

    // One releases read serves every issue
    const releases = sentryGet(
      token,
      `${base}/releases/`,
      [
        ['per_page', RELEASE_LIMIT],
        ['sort', 'date']
      ],
      ReleasesSchema
    ).then(
      (found) => ({ found }),
      (error: unknown) => ({ error: failureText(error) })
    );

    const one = async (shortId: string): Promise<IssueResult> => {
      try {
        const { group } = await sentryGet(
          token,
          `${base}/shortids/${encodeURIComponent(shortId)}/`,
          [],
          ShortIdSchema
        );
        const event = await sentryGet(
          token,
          `${base}/issues/${encodeURIComponent(group.id)}/events/latest/`,
          [],
          EventSchema
        );
        const read = await releases;
        const issue = issueOut(group);
        return {
          ok: true,
          issue,
          latestEvent: eventOut(event, group),
          releases:
            'found' in read
              ? releasesNear(read.found, issue.firstSeen, issue.project)
              : [],
          ...('error' in read ? { releasesError: read.error } : {})
        };
      } catch (error) {
        return { ok: false, error: failureText(error) };
      }
    };

    const results = await Promise.all(list.map(one));
    const file: IssuesFile = {
      fetchedAt: new Date().toISOString(),
      org,
      issues: Object.fromEntries(list.map((id, i) => [id, results[i]!]))
    };
    return {
      steps: [{ label: `Write ${out}`, detail: `${list.length} issue(s)` }],
      data: { file, out: resolve(out) }
    };
  },

  async apply(_ctx, { file, out }) {
    try {
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(`${out}.partial`, serializeFile(file));
      renameSync(`${out}.partial`, out);
    } catch (error) {
      throw new CliError(
        `${out} was not written: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    const summary = summaryOf(file, out);
    return {
      summary: `${summary.ok.length} read${summary.failed.length > 0 ? `, failed: ${summary.failed.join(', ')}` : ''}, written to ${out}`,
      json: summary
    };
  }
});
