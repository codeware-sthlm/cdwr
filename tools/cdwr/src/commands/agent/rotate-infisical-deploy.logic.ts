import type { WorkflowRun } from '../../services/github';
import type { ClientSecret } from '../../services/infisical-identity';

import { type Probed, healthy } from './deploy-health.logic';
import { DEPLOY_SECRET_KEY, descriptionOf } from './rotate-infisical.logic';

/** Where the deploy workflow's read identity is kept: repo Actions secrets */
export const DEPLOY_ROTATION = {
  repo: 'codeware-sthlm/cdwr',
  clientId: 'INFISICAL_READ_CLIENT_ID',
  clientSecret: DEPLOY_SECRET_KEY,
  projectId: 'INFISICAL_PROJECT_ID',
  /** The Infisical project the deploy reads its folders from */
  project: 'codeware',
  /** The Fly secret a host app gets the client secret as */
  flyKey: 'INFISICAL_CLIENT_SECRET'
} as const;

/** The apps that get the shared secrets at deploy, by their parsed `github.json` */
export function sharedSecretApps(configs: Record<string, unknown>): string[] {
  return Object.entries(configs)
    .filter(([, config]) => {
      if (typeof config !== 'object' || config === null) return false;
      return (config as { sharedSecrets?: unknown }).sharedSecrets !== 'none';
    })
    .map(([app]) => app)
    .sort();
}

export interface HostApp {
  app: string;
  name: string;
  environment: 'production' | 'preview';
  pr?: number;
}

/** The deployed host apps of each app: production, and one per open pull request */
export function hostApps(
  bases: { app: string; flyName: string }[],
  deployed: string[]
): HostApp[] {
  const production: HostApp[] = [];
  const preview: HostApp[] = [];
  for (const { app, flyName } of bases) {
    const prefix = `${flyName}-pr-`;
    for (const name of deployed) {
      if (name === flyName) {
        production.push({ app, name, environment: 'production' });
        continue;
      }
      const pr = name.startsWith(prefix) ? name.slice(prefix.length) : '';
      if (/^\d+$/.test(pr)) {
        preview.push({ app, name, environment: 'preview', pr: Number(pr) });
      }
    }
  }
  const byApp = (a: HostApp, b: HostApp) => a.app.localeCompare(b.app);
  return [
    ...production.sort(byApp),
    ...preview.sort((a, b) => (a.pr ?? 0) - (b.pr ?? 0) || byApp(a, b))
  ];
}

export type RepoSecretKey = (typeof DEPLOY_ROTATION)[
  'clientId' | 'projectId' | 'clientSecret'];

/**
 * The repo secrets a rotation sets, in order: the client id always, so it
 * names the identity the new secret belongs to; the project id only when the
 * repo lacks it; then the client secret
 */
export function repoSecretWrites(present: readonly string[]): RepoSecretKey[] {
  return [
    DEPLOY_ROTATION.clientId,
    ...(present.includes(DEPLOY_ROTATION.projectId)
      ? []
      : [DEPLOY_ROTATION.projectId]),
    DEPLOY_ROTATION.clientSecret
  ];
}

/** The `gh secret set` arguments for a repo secret; the value goes on stdin, never here */
export const repoSecretSetArgs = (repo: string, name: string): string[] => [
  'secret',
  'set',
  name,
  '--repo',
  repo
];

/**
 * The client secrets to revoke after a rotation. Leftovers of an earlier run
 * always go; a single other live secret is the old one only when there are no
 * leftovers; any other is unsure and stays.
 */
export function chooseRevokes(
  secrets: ClientSecret[],
  opts: { keep: string; protect: string[] }
): { revoke: ClientSecret[]; unsure: ClientSecret[] } {
  const live = secrets.filter(
    (secret) =>
      !secret.isClientSecretRevoked &&
      secret.id !== opts.keep &&
      !opts.protect.includes(secret.id)
  );
  const isLeftover = (secret: ClientSecret) =>
    secret.description === descriptionOf(DEPLOY_SECRET_KEY);
  const leftovers = live.filter(isLeftover);
  const rest = live.filter((secret) => !isLeftover(secret));
  // After a first rotation the secret in use carries the description, so a lone other one is no longer known to be old
  return rest.length === 1 && leftovers.length === 0
    ? { revoke: rest, unsure: [] }
    : { revoke: leftovers, unsure: rest };
}

/** How each app's secret digest moved; `missing` when the app no longer shows it */
export function digestChanges(
  before: Record<string, string | undefined>,
  after: Record<string, string | undefined>
): { changed: string[]; unchanged: string[]; missing: string[] } {
  const result = {
    changed: [] as string[],
    unchanged: [] as string[],
    missing: [] as string[]
  };
  for (const app of Object.keys(before).sort()) {
    const next = after[app];
    if (next === undefined) result.missing.push(app);
    else if (next === before[app]) result.unchanged.push(app);
    else result.changed.push(app);
  }
  return result;
}

/** The apps that failed both probes, or the first with no second */
export function unhealthy(probed: Probed[]): string[] {
  return probed
    .filter(
      (p) => !healthy(p.first) && (p.second === null || !healthy(p.second))
    )
    .map((p) => p.app);
}

/** Where a workflow run stands */
export function runOutcome(run: WorkflowRun): 'running' | 'success' | 'failed' {
  if (run.status !== 'completed') return 'running';
  return run.conclusion === 'success' ? 'success' : 'failed';
}
