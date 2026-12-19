import { isPreviewEntry } from '@codeware/shared/util/platform-problems';
import { z } from 'zod';

export type TargetKind = 'fly' | 'agent-image' | 'desk-image';

export type TargetState =
  'live' | 'deploying' | 'failed' | 'not affected' | 'unknown';

export type TargetRow = {
  target: string;
  kind: TargetKind;
  /** The running commit, first 7 characters; null when none is recorded */
  sha: string | null;
  state: TargetState;
  reason: string | null;
  /** The workflow run the answer rests on */
  run: string | null;
};

export type DeployedResult = {
  ticket: string | null;
  pr: number | null;
  /** The merge commit as given */
  sha: string;
  mergedAt: string | null;
  at: string;
  /** Every target is live or not affected, and there is at least one */
  done: boolean;
  targets: TargetRow[];
};

/** A push workflow run, as read from GitHub */
export type RunInfo = {
  path: string;
  status: string;
  conclusion: string | null;
  url: string;
  createdAt: string;
  /** When it last changed, the finish of a completed run */
  updatedAt?: string;
  /** The commit it ran on; a later run counts only when this contains the merge */
  headSha?: string;
};

/** A Fly app's machines as stored in tenant_state; null when they were not read */
export type FlyInput = {
  app: string;
  machines: { state: string; sha: string | null }[] | null;
  /** When the machines were stored, ISO; absent when not known */
  readAt?: string | null;
};

/** The host's deploy.json */
export type DeployInput = {
  host: string;
  tag: string;
  phase: string;
  reason: string | null;
  desk?: { tag: string; phase: string; reason: string | null } | null;
};

/** The runs the unmerged targets need, or why they could not be read */
export type RunsInput =
  | { ok: true; own: RunInfo[]; later: RunInfo[] }
  | { ok: false; reason: string };

export type DecideInput = {
  mergeSha: string;
  mergedAt: string | null;
  fly: FlyInput[];
  deploys: DeployInput[];
  /** Whether a running commit contains the merge, by lower case running sha; null when the compare failed */
  contains: Record<string, boolean | null>;
  /** null when no target needed the runs */
  runs: RunsInput | null;
};

export const FLY_WORKFLOW = 'fly-deployment.yml';
export const AGENT_WORKFLOW = 'agent-host-image.yml';
export const DESK_WORKFLOW = 'desk-image.yml';

const FAILED_RUN = new Set(['failure', 'timed_out', 'startup_failure']);

const short = (sha: string) => sha.slice(0, 7);

/** The commit a machine or image reports; a fly machine may carry the full sha */
const key = (sha: string) => sha.toLowerCase();

const onWorkflow = (run: RunInfo, workflow: string) =>
  run.path.endsWith(`/${workflow}`) || run.path === workflow;

const newest = (runs: RunInfo[]): RunInfo | undefined =>
  [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

/** The merged PR that closes the ticket, the latest merged one when several do */
export const mergedPrFor = <
  P extends { number: number; body: string; mergedAt: string }
>(
  ticket: string,
  prs: P[]
): P | undefined => {
  const closes = new RegExp(`\\bcloses\\s+${ticket}(?!\\d)`, 'i');
  return prs
    .filter((pr) => closes.test(pr.body))
    .sort((a, b) => b.mergedAt.localeCompare(a.mergedAt))[0];
};

const AppSchema = z.object({
  app: z.string(),
  machinesAt: z.string().nullish(),
  machines: z
    .array(z.object({ state: z.string(), sha: z.string().nullish() }))
    .nullish()
});

/** The Fly apps of the stored tenant_state rows, each once; an element of another shape is skipped */
export const flyInputsOf = (
  rows: { at?: string | null; apps: unknown[] | null }[],
  keep: (app: string) => boolean = () => true
): FlyInput[] => {
  const seen = new Map<string, FlyInput>();
  for (const row of rows) {
    for (const raw of row.apps ?? []) {
      if (isPreviewEntry(raw)) continue;
      const parsed = AppSchema.safeParse(raw);
      if (!parsed.success) continue;
      if (!keep(parsed.data.app)) continue;
      if (seen.has(parsed.data.app)) continue;
      seen.set(parsed.data.app, {
        app: parsed.data.app,
        machines:
          parsed.data.machines?.map((m) => ({
            state: m.state,
            sha: m.sha ?? null
          })) ?? null,
        // platform-machines stamps machinesAt; else the row's own read time
        readAt: parsed.data.machinesAt ?? row.at ?? null
      });
    }
  }
  return [...seen.values()];
};

/** The machines that speak for an app: the started ones, or all of them when it scaled to zero */
const serving = <M extends { state: string }>(machines: M[]): M[] => {
  const started = machines.filter((m) => m.state === 'started');
  return started.length > 0 ? started : machines;
};

const unique = (values: string[]) => [...new Set(values.map(key))];

/** The running commits of a Fly app, null when its machines were not read */
export const flyShas = (app: FlyInput): string[] | null =>
  app.machines
    ? unique(serving(app.machines).flatMap((m) => (m.sha ? [m.sha] : [])))
    : null;

/** The running commit of an image tag `sha-<7>` */
export const tagSha = (tag: string): string | null => {
  const match = /^sha-([0-9a-f]{7,40})$/i.exec(tag);
  return match?.[1] ? key(match[1]) : null;
};

/** Every distinct running commit the merge has to be compared with */
export const runningShas = (
  fly: FlyInput[],
  deploys: DeployInput[]
): string[] =>
  unique([
    ...fly.flatMap((app) => flyShas(app) ?? []),
    ...deploys.flatMap((d) => [
      ...(tagSha(d.tag) ? [tagSha(d.tag) as string] : []),
      ...(d.desk && tagSha(d.desk.tag) ? [tagSha(d.desk.tag) as string] : [])
    ])
  ]);

type Verdict = {
  state: TargetState;
  reason: string | null;
  run: string | null;
};

const verdict = (
  state: TargetState,
  reason: string | null = null,
  run: string | null = null
): Verdict => ({ state, reason, run });

/** What the contains answers say about a set of running commits; undefined when none of them is a decision */
const containment = (
  shas: string[],
  contains: Record<string, boolean | null>
): Verdict | 'none' | 'all' | undefined => {
  const answers = shas.map((sha) => [sha, contains[key(sha)] ?? null] as const);
  const unknown = answers.find(([, answer]) => answer === null);
  if (unknown) {
    return verdict(
      'unknown',
      `could not compare ${short(unknown[0])} with the merge`
    );
  }
  const held = answers.filter(([, answer]) => answer === true).length;
  if (held === answers.length) return 'all';
  if (held === 0) return 'none';
  return verdict('deploying', 'machines on two commits');
};

const needRuns = (runs: RunsInput | null): RunsInput =>
  runs ?? { ok: false, reason: 'not read' };

const isMerge = (sha: string, mergeSha: string) =>
  key(mergeSha).startsWith(key(sha)) || key(sha).startsWith(key(mergeSha));

/** The Fly runs on main after the merge, its own runs excluded */
const laterFly = (
  read: { own: RunInfo[]; later: RunInfo[] },
  mergedAt: string | null
) =>
  read.later.filter(
    (r) =>
      !read.own.includes(r) &&
      onWorkflow(r, FLY_WORKFLOW) &&
      (!mergedAt || r.createdAt >= mergedAt)
  );

/**
 * The heads of the later Fly runs the verdict may rest on, other than the merge itself:
 * every unfinished run, the newest run and the newest green one. Compare these with the merge.
 */
export const laterHeads = (
  runs: RunsInput | null,
  mergeSha: string,
  mergedAt: string | null
): string[] => {
  if (!runs?.ok) return [];
  const later = laterFly(runs, mergedAt);
  const picked = [
    ...later.filter((r) => r.status !== 'completed'),
    newest(later),
    newest(later.filter((r) => r.conclusion === 'success'))
  ];
  return unique(
    picked.flatMap((r) =>
      r?.headSha && !isMerge(r.headSha, mergeSha) ? [r.headSha] : []
    )
  );
};

const flyVerdict = (input: DecideInput): ((app: FlyInput) => TargetRow) => {
  const { mergedAt, runs, mergeSha } = input;
  return (app) => {
    const shas = flyShas(app);
    const row = (sha: string | null, v: Verdict): TargetRow => ({
      target: app.app,
      kind: 'fly',
      sha: sha ? short(sha) : null,
      ...v
    });
    if (!shas) return row(null, verdict('unknown', 'machines not read'));
    if (shas.length === 0) {
      return row(
        null,
        verdict(
          'unknown',
          'no commit recorded; rolled back or not deployed since'
        )
      );
    }
    const sha =
      shas.find((s) => input.contains[s] === false) ?? shas[0] ?? null;
    const held = containment(shas, input.contains);
    if (held === 'all') return row(sha, verdict('live'));
    if (held !== 'none' && held !== undefined) return row(sha, held);

    const read = needRuns(runs);
    if (!read.ok) {
      return row(
        sha,
        verdict('unknown', `workflow runs not read: ${read.reason}`)
      );
    }
    // A later run speaks for the merge only when its commit contains it, never after a force-push
    const carries = laterFly(read, mergedAt).filter(
      (r) =>
        !!r.headSha &&
        (isMerge(r.headSha, mergeSha) ||
          input.contains[key(r.headSha)] === true)
    );
    const later = [
      ...read.own.filter((r) => onWorkflow(r, FLY_WORKFLOW)),
      ...carries
    ];
    const running = later.find((r) => r.status !== 'completed');
    if (running) {
      return row(
        sha,
        verdict('deploying', 'a Fly deployment is running', running.url)
      );
    }
    const own = newest(read.own.filter((r) => onWorkflow(r, FLY_WORKFLOW)));
    // The first later run that succeeds deploys every app changed since the last green one
    const recovered = later.some(
      (r) => !read.own.includes(r) && r.conclusion === 'success'
    );
    if (own && own.conclusion && FAILED_RUN.has(own.conclusion) && !recovered) {
      return row(
        sha,
        verdict(
          'failed',
          `Fly deployment of ${short(mergeSha)} ${own.conclusion}`,
          own.url
        )
      );
    }
    // A newer merge cancels a pending run, and its own run deploys this code too
    const after =
      own?.conclusion === 'cancelled'
        ? newest(later.filter((r) => !read.own.includes(r)))
        : undefined;
    if (after?.conclusion && FAILED_RUN.has(after.conclusion)) {
      return row(
        sha,
        verdict(
          'failed',
          `the later Fly deployment ${after.conclusion}`,
          after.url
        )
      );
    }
    // Cancelled with nothing after it yet: the deployment that carries it has not run
    if (own?.conclusion === 'cancelled' && !after) {
      return row(
        sha,
        verdict(
          'deploying',
          'its Fly deployment was cancelled; waiting for the next one',
          own.url
        )
      );
    }
    // Machines stored before the last deploy finished may not show what it deployed yet
    const landed = newest(later.filter((r) => r.conclusion === 'success'));
    if (
      app.readAt &&
      landed?.updatedAt &&
      Date.parse(app.readAt) < Date.parse(landed.updatedAt)
    ) {
      return row(
        sha,
        verdict(
          'deploying',
          'machines read before the deployment finished',
          landed.url
        )
      );
    }
    return row(
      sha,
      verdict(
        'not affected',
        own
          ? 'its deployment ran; the app still runs an older commit'
          : 'no deployment ran for it; the app still runs an older commit',
        own?.url ?? null
      )
    );
  };
};

const imageVerdict = (
  input: DecideInput,
  workflow: string,
  tag: string,
  phase: string,
  reason: string | null
): { sha: string | null } & Verdict => {
  const sha = tagSha(tag);
  if (!sha) {
    return {
      sha: null,
      ...verdict(
        'unknown',
        'no commit recorded; rolled back or not deployed since'
      )
    };
  }
  const held = containment([sha], input.contains);
  if (held === 'all' && phase === 'checking') {
    return {
      sha: short(sha),
      ...verdict('deploying', 'the first run on the new tag is being checked')
    };
  }
  if (held === 'all') return { sha: short(sha), ...verdict('live') };
  if (held !== 'none' && held !== undefined)
    return { sha: short(sha), ...held };

  const read = needRuns(input.runs);
  if (!read.ok) {
    return {
      sha: short(sha),
      ...verdict('unknown', `workflow runs not read: ${read.reason}`)
    };
  }
  const run = newest(read.own.filter((r) => onWorkflow(r, workflow)));
  if (!run) {
    return {
      sha: short(sha),
      ...verdict(
        'not affected',
        `no ${workflow} run for the merge (paths filter)`
      )
    };
  }
  if (run.status !== 'completed') {
    return {
      sha: short(sha),
      ...verdict('deploying', `${workflow} is running`, run.url)
    };
  }
  // A newer build of the workflow cancels a pending one, and builds this code too
  if (run.conclusion === 'cancelled') {
    return {
      sha: short(sha),
      ...verdict(
        'deploying',
        `${workflow} superseded by a newer build`,
        run.url
      )
    };
  }
  if (run.conclusion !== 'success') {
    return {
      sha: short(sha),
      ...verdict(
        'failed',
        `${workflow} ${run.conclusion ?? 'did not succeed'}`,
        run.url
      )
    };
  }
  if (phase === 'rolled-back' || phase === 'stuck') {
    return {
      sha: short(sha),
      ...verdict('failed', reason ?? phase, run.url)
    };
  }
  return {
    sha: short(sha),
    ...verdict('deploying', 'built, waiting for the self-deploy', run.url)
  };
};

const ORDER: Record<TargetKind, number> = {
  fly: 0,
  'agent-image': 1,
  'desk-image': 2
};

/** One row per deploy target, fly first by name, then the agent images, then the desk images */
export const decide = (input: DecideInput): TargetRow[] => {
  const rows: TargetRow[] = input.fly.map(flyVerdict(input));
  for (const d of input.deploys) {
    if (d.tag) {
      rows.push({
        target: `agent image (${d.host})`,
        kind: 'agent-image',
        ...imageVerdict(input, AGENT_WORKFLOW, d.tag, d.phase, d.reason)
      });
    }
    if (d.desk?.tag) {
      rows.push({
        target: `desk image (${d.host})`,
        kind: 'desk-image',
        ...imageVerdict(
          input,
          DESK_WORKFLOW,
          d.desk.tag,
          d.desk.phase,
          d.desk.reason
        )
      });
    }
  }
  return rows.sort(
    (a, b) => ORDER[a.kind] - ORDER[b.kind] || a.target.localeCompare(b.target)
  );
};

export const isDone = (targets: TargetRow[]): boolean =>
  targets.length > 0 &&
  targets.every((t) => t.state === 'live' || t.state === 'not affected');

const STATES: TargetState[] = [
  'live',
  'deploying',
  'failed',
  'not affected',
  'unknown'
];

/** `COD-n 1234567: 3 live, 1 deploying` */
export const summarise = (r: DeployedResult): string => {
  const counts = STATES.flatMap((state) => {
    const n = r.targets.filter((t) => t.state === state).length;
    return n > 0 ? [`${n} ${state}`] : [];
  });
  const head = [r.ticket, short(r.sha)].filter(Boolean).join(' ');
  return `${head}: ${counts.length > 0 ? counts.join(', ') : 'no deploy targets'}`;
};
