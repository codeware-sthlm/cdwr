import { z } from 'zod';

import { defineCommand } from '../../cli/command';
import { input } from '../../cli/inputs';
import { belongsTo } from '../../services/fly';
import { run } from '../../services/shell';
import { keyHeaders } from '../../services/supabase-rest';

import {
  type DeployInput,
  type DeployedResult,
  FLY_WORKFLOW,
  type FlyInput,
  type RunInfo,
  type RunsInput,
  decide,
  flyInputsOf,
  isDone,
  laterHeads,
  mergedPrFor,
  runningShas,
  summarise
} from './deployed.logic';
import { oneLine } from './platform.logic';

const REPO = 'codeware-sthlm/cdwr';
const URL_ENV = 'AGENT_SUPABASE_URL';
const KEY_ENV = 'AGENT_SUPABASE_ANON_KEY';
const SERVICE_KEY_ENV = 'AGENT_SUPABASE_SERVICE_KEY';

const TenantRows = z.array(
  z.object({ at: z.string().nullish(), apps: z.array(z.unknown()).nullable() })
);

const DeploySchema = z.object({
  tag: z.string(),
  phase: z.string().nullish(),
  reason: z.string().nullish(),
  desk: z
    .object({
      tag: z.string(),
      phase: z.string().nullish(),
      reason: z.string().nullish()
    })
    .nullish()
});

const QueueRows = z.array(
  z.object({ host: z.string(), deploy: z.unknown().nullable() })
);

const PrList = z.array(
  z.object({
    number: z.number(),
    body: z.string().nullish(),
    mergedAt: z.string(),
    mergeCommit: z.object({ oid: z.string() }).nullish()
  })
);

const RunList = z.array(
  z.object({
    path: z.string(),
    event: z.string(),
    status: z.string(),
    conclusion: z.string().nullable(),
    url: z.string(),
    createdAt: z.string(),
    updatedAt: z.string().nullish(),
    headSha: z.string().nullish()
  })
);

const RUN_JQ =
  '[.workflow_runs[] | {path, event, status, conclusion, url: .html_url, createdAt: .created_at, updatedAt: .updated_at, headSha: .head_sha}]';

async function gh(root: string, args: string[]): Promise<string> {
  const { stdout } = await run('gh', args, { cwd: root });
  return stdout.trim();
}

async function supabase<T>(
  base: string,
  key: string,
  path: string,
  schema: z.ZodType<T>
): Promise<T> {
  const response = await fetch(`${base}/rest/v1/${path}`, {
    method: 'GET',
    headers: keyHeaders(key),
    signal: AbortSignal.timeout(30_000)
  });
  if (!response.ok) {
    throw new Error(
      `Supabase answered ${response.status} for ${path.split('?')[0]}: ${(await response.text()).slice(0, 200)}`
    );
  }
  const parsed = schema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error(
      `The ${path.split('?')[0]} rows could not be read: unexpected shape`
    );
  }
  return parsed.data;
}

/** The merged PR closing the ticket */
async function mergeOf(root: string, ticket: string) {
  const out = await gh(root, [
    'pr',
    'list',
    '-R',
    REPO,
    '--state',
    'merged',
    '--search',
    `${ticket} in:body`,
    '--json',
    'number,mergeCommit,mergedAt,body',
    '--limit',
    '50'
  ]);
  const prs = PrList.parse(JSON.parse(out || '[]')).map((pr) => ({
    ...pr,
    body: pr.body ?? ''
  }));
  const pr = mergedPrFor(ticket, prs);
  if (!pr?.mergeCommit) throw new Error(`${ticket} has no merged PR`);
  return { pr: pr.number, sha: pr.mergeCommit.oid, mergedAt: pr.mergedAt };
}

const containsOf = async (root: string, merge: string, running: string) => {
  try {
    const status = await gh(root, [
      'api',
      `repos/${REPO}/compare/${merge}...${running}`,
      '--jq',
      '.status'
    ]);
    if (status === 'ahead' || status === 'identical') return true;
    if (status === 'behind' || status === 'diverged') return false;
    return null;
  } catch {
    return null;
  }
};

const readRuns = async (
  root: string,
  sha: string,
  mergedAt: string | null
): Promise<RunsInput> => {
  try {
    const list = async (path: string) =>
      RunList.parse(
        JSON.parse((await gh(root, ['api', path, '--jq', RUN_JQ])) || '[]')
      )
        .filter((r) => r.event === 'push')
        .map((r): RunInfo => ({
          path: r.path,
          status: r.status,
          conclusion: r.conclusion,
          url: r.url,
          createdAt: r.createdAt,
          ...(r.updatedAt ? { updatedAt: r.updatedAt } : {}),
          ...(r.headSha ? { headSha: r.headSha } : {})
        }));
    const own = await list(
      `repos/${REPO}/actions/runs?head_sha=${sha}&per_page=100`
    );
    const later = mergedAt
      ? await list(
          `repos/${REPO}/actions/workflows/${FLY_WORKFLOW}/runs?branch=main&event=push&created=%3E%3D${encodeURIComponent(mergedAt)}&per_page=100`
        )
      : [];
    return { ok: true, own, later };
  } catch (error) {
    return { ok: false, reason: oneLine(error) };
  }
};

const deploysOf = (rows: z.infer<typeof QueueRows>): DeployInput[] =>
  rows.flatMap((row) => {
    const parsed = DeploySchema.safeParse(row.deploy);
    if (!parsed.success) return [];
    const d = parsed.data;
    return [
      {
        host: row.host,
        tag: d.tag,
        phase: d.phase ?? '',
        reason: d.reason ?? null,
        desk: d.desk
          ? {
              tag: d.desk.tag,
              phase: d.desk.phase ?? '',
              reason: d.desk.reason ?? null
            }
          : null
      }
    ];
  });

export default defineCommand({
  summary: 'Where a merged ticket is live: one row per deploy target',
  description: `Reads, never writes. Finds the merge commit of the merged PR that closes the ticket (or takes --sha) and says, for each production Fly app and each agent and desk image on the hosts, whether the commit is live, deploying, failed, not affected (the target's deploy never concerned it and it still runs an older commit) or unknown (machines or workflow runs not read, a rollback with no recorded commit, a failed compare). Targets come from tenant_state and queue_state in Supabase (${URL_ENV}, ${KEY_ENV}); GitHub is read through gh. The desk macOS build records its commit nowhere central and is not a target. With --json the result is the printed object.`,
  danger: 'read',
  history: false,
  inputs: {
    sha: input.string({
      prompt: 'Which commit?',
      description:
        'The merge commit, 7 to 40 hex characters; skips finding it from the ticket',
      short: 's',
      flagOnly: true,
      optional: true,
      schema: z
        .string()
        .regex(/^[0-9a-f]{7,40}$/i)
        .transform((s) => s.toLowerCase())
    }),
    mergedAt: input.string({
      prompt: 'When was it merged?',
      description:
        'ISO time of the merge, with --sha; read from GitHub when absent',
      flag: 'merged-at',
      short: 'm',
      flagOnly: true,
      optional: true,
      schema: z.string().datetime({ offset: true })
    }),
    ticket: input.optional(
      input.string({
        prompt: 'Which ticket?',
        description: 'The merged ticket, such as COD-12',
        short: 't',
        schema: z
          .string()
          .regex(/^COD-\d+$/i)
          .transform((s) => s.toUpperCase())
      }),
      (r) => !r['sha'],
      'is not needed with --sha'
    )
  },

  async plan(ctx, { sha, mergedAt, ticket }) {
    const url = ctx.env[URL_ENV];
    // The scheduler holds the service key; any key reads these rows
    const key = ctx.env[KEY_ENV] || ctx.env[SERVICE_KEY_ENV];
    if (!url || !key) {
      const missing = [URL_ENV, key ? '' : KEY_ENV].filter(Boolean);
      throw new Error(`${missing.join(', ')} not set`);
    }
    const root = ctx.root;

    let merge: { pr: number | null; sha: string; mergedAt: string | null };
    if (sha) {
      let at: string | null = mergedAt ?? null;
      if (!at) {
        at = await gh(root, [
          'api',
          `repos/${REPO}/commits/${sha}`,
          '--jq',
          '.commit.committer.date'
        ]).catch(() => null);
      }
      merge = { pr: null, sha, mergedAt: at || null };
    } else if (ticket) {
      merge = await mergeOf(root, ticket);
    } else {
      throw new Error('Give a ticket or --sha');
    }

    const base = url.replace(/\/$/, '');
    const [tenants, queue] = await Promise.all([
      supabase(base, key, 'tenant_state?select=key,at,apps', TenantRows),
      supabase(base, key, 'queue_state?select=host,deploy', QueueRows)
    ]);
    const fly: FlyInput[] = flyInputsOf(tenants, (app) =>
      belongsTo(app, 'production')
    );
    const deploys = deploysOf(queue);

    const compared = await Promise.all(
      runningShas(fly, deploys).map(
        async (running) =>
          [running, await containsOf(root, merge.sha, running)] as const
      )
    );
    const open = compared.some(([, held]) => held !== true);
    const runs = open ? await readRuns(root, merge.sha, merge.mergedAt) : null;
    // A later run counts only when its commit contains the merge
    const known = new Set(compared.map(([running]) => running));
    const heads = await Promise.all(
      laterHeads(runs, merge.sha, merge.mergedAt)
        .filter((head) => !known.has(head))
        .map(
          async (head) =>
            [head, await containsOf(root, merge.sha, head)] as const
        )
    );
    const contains = Object.fromEntries([...compared, ...heads]);

    const targets = decide({
      mergeSha: merge.sha,
      mergedAt: merge.mergedAt,
      fly,
      deploys,
      contains,
      runs
    });
    const data: DeployedResult = {
      ticket: ticket ?? null,
      pr: merge.pr,
      sha: merge.sha,
      mergedAt: merge.mergedAt,
      at: new Date().toISOString(),
      done: isDone(targets),
      targets
    };
    return { steps: [], data };
  },

  async apply(ctx, data) {
    if (!ctx.flags.json) {
      ctx.ui.table(
        ['target', 'state', 'sha', 'reason'],
        data.targets.map((t) => [
          t.target,
          t.state,
          t.sha ?? '-',
          [t.reason, t.run].filter(Boolean).join(' ') || '-'
        ])
      );
    }
    return { summary: summarise(data), json: data };
  }
});
