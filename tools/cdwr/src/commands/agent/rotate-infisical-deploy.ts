import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import type { Context } from '../../cli/context';
import { CliError, EXIT, UsageError, messageOf } from '../../cli/errors';
import { configAppName, listAppNames, secretDigests } from '../../services/fly';
import {
  type OrgSecretVisibility,
  type WorkflowRun,
  dispatchWorkflow,
  listWorkflowRuns,
  pullRequestHead,
  readOrgPublicKey,
  readOrgSecret,
  setOrgSecret,
  viewRun
} from '../../services/github';
import {
  type ClientSecret,
  readVaultValues,
  revokeClientSecret,
  universalAuthClientId
} from '../../services/infisical-identity';
import { sleep } from '../../services/shell';
import {
  DEPLOY_WORKFLOW,
  PRODUCTION_REF,
  dispatchInputs,
  findStartedRun
} from '../fly/deploy.logic';
import { probeSession } from '../infisical/session.logic';

import { probeTwice } from './deploy-health.logic';
import { readHealth, readTomls } from './platform.collect';
import { healthChecksOf, healthPath } from './platform.logic';
import {
  DEPLOY_ROTATION,
  type HostApp,
  type Others,
  chooseRevokes,
  digestChanges,
  hostApps,
  orgSecretSetArgs,
  otherUsers,
  runOutcome,
  sharedSecretApps,
  unhealthy
} from './rotate-infisical-deploy.logic';
import {
  INFISICAL_ROTATIONS,
  describeSecret,
  descriptionOf
} from './rotate-infisical.logic';
import {
  type Source,
  VAULT,
  currentClaims,
  newSecret,
  readSecrets
} from './rotate-infisical.secret';

const KEY = DEPLOY_ROTATION.clientSecret;
const ORG_SECRET = `${DEPLOY_ROTATION.org} ${KEY}`;

/** The prefs key the identity id is remembered under */
const IDENTITY_PREF = 'deployIdentityId';

/** How long one deployment run may take before the run gives up on it */
const RUN_TIMEOUT_MS = 60 * 60_000;
const RUN_POLL_MS = 30_000;

type App = HostApp & { ref: string; digest: string | undefined };

export interface DeployPlanned {
  kind: 'deploy';
  identityId: string;
  clientId: string;
  source: Source;
  visibility: OrgSecretVisibility;
  others: Others;
  /** The agent host's platform secret, when it logs in as this identity */
  protect: string[];
  apps: App[];
  revoke: string[];
  /** Why nothing is revoked; empty when the revoke goes ahead */
  hold: string[];
}

/**
 * The identity id: the flag, or a prompt starting on the remembered one. Never
 * the remembered one unasked: the wrong identity's secret in the org secret
 * would break every deploy.
 */
async function identityOf(ctx: Context, given: string | undefined) {
  const remembered = ctx.prefs.get(IDENTITY_PREF);
  const known = typeof remembered === 'string' ? remembered : undefined;
  const canAsk = ctx.ui.interactive && !ctx.flags.nonInteractive;
  const id =
    given ||
    (canAsk
      ? (
          await ctx.ui.text({
            message: "The deploy workflow's identity id?",
            initial: known,
            validate: (v) => (v.trim() ? undefined : 'Paste the identity id')
          })
        ).trim()
      : undefined);
  if (!id) {
    throw new UsageError(
      'Missing --identity-id',
      `Pass the read identity's id from the Infisical UI${known ? `; the last one used was ${known}` : ''}, or add -i`
    );
  }
  ctx.prefs.set(IDENTITY_PREF, id);
  return id;
}

/** Whether the agent host's platform secret logs in as this identity */
async function platformCheck(
  identityId: string
): Promise<
  | { state: 'same'; secretId: string }
  | { state: 'other' }
  | { state: 'unknown'; why: string }
> {
  const keys = INFISICAL_ROTATIONS.platform;
  try {
    const session = probeSession(VAULT.environment, undefined, VAULT.projectId);
    if (session.state !== 'ok') {
      return {
        state: 'unknown',
        why:
          session.state === 'failed'
            ? session.message
            : 'Infisical CLI is not installed'
      };
    }
    const values = readVaultValues([keys.clientId, keys.clientSecret], VAULT);
    const clientId = values[keys.clientId];
    if (!clientId) {
      return { state: 'unknown', why: `${keys.clientId} is not in the vault` };
    }
    const claims = await currentClaims(clientId, values[keys.clientSecret]);
    if (!claims) {
      return {
        state: 'unknown',
        why: `the current ${keys.clientSecret} does not log in`
      };
    }
    return claims.identityId === identityId
      ? { state: 'same', secretId: claims.clientSecretId }
      : { state: 'other' };
  } catch (error) {
    return { state: 'unknown', why: messageOf(error) };
  }
}

const isMissing = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';

/**
 * The apps whose `github.json` lets them get the shared secrets, with their
 * base Fly names. Only a missing file leaves an app out: an unreadable one
 * could hide a host app that would keep the old secret.
 */
function sharedSecretBases(root: string) {
  const configs: Record<string, unknown> = {};
  for (const app of readdirSync(join(root, 'apps'))) {
    const file = join(root, 'apps', app, 'github.json');
    try {
      configs[app] = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      // No github.json: the deploy workflow never deploys it
      if (isMissing(error)) continue;
      throw new Error(`${file} can't be read: ${messageOf(error)}`);
    }
  }
  return sharedSecretApps(configs).flatMap((app) => {
    try {
      return [{ app, flyName: configAppName(root, app) }];
    } catch (error) {
      // No fly.toml: nothing to deploy to Fly
      if (isMissing(error)) return [];
      throw new Error(
        `apps/${app}/fly.toml has no app name that can be read: ${messageOf(error)}`
      );
    }
  });
}

const othersText = (others: Others): string | undefined =>
  others.kind === 'repos'
    ? `other repos can read the org secret: ${others.repos.join(', ')}`
    : others.kind === 'org'
      ? `every ${others.visibility === 'all' ? '' : 'private '}repo of the org can read the org secret`
      : undefined;

const appLabel = (app: HostApp): string =>
  app.environment === 'production'
    ? `${app.name} (production)`
    : `${app.name} (preview, PR #${app.pr})`;

export async function planDeploy(
  ctx: Context,
  given: { identityId?: string; paste: boolean; othersRedeployed: boolean }
) {
  const identityId = await identityOf(ctx, given.identityId);

  const visibility = await ctx.ui
    .task(`Reading the org secret ${ORG_SECRET}`, async () => {
      await readOrgPublicKey(ctx.root, DEPLOY_ROTATION.org);
      return readOrgSecret(ctx.root, DEPLOY_ROTATION.org, KEY);
    })
    .catch((error: unknown) => {
      throw new CliError(
        `GitHub refused to read the org secret ${KEY}: ${messageOf(error)}`,
        EXIT.failed,
        'Writing it needs the admin:org scope: run `gh auth refresh -h github.com -s admin:org`, then this again'
      );
    });
  const others = otherUsers(visibility, DEPLOY_ROTATION.repo);

  const listed = await ctx.ui.task("Reading the identity's secrets", () =>
    readSecrets(identityId)
  );
  if (listed.kind === 'refused') {
    throw new CliError(
      `The Infisical API can't be used: ${listed.why}`,
      EXIT.failed,
      'The deploy target reads the identity and its secrets through the API; run `infisical login` as a user who manages the identity'
    );
  }
  const clientId = await ctx.ui
    .task('Reading the client id', () =>
      universalAuthClientId(listed.token, identityId)
    )
    .catch((error: unknown) => {
      throw new CliError(
        `Identity ${identityId} has no universal auth that can be read: ${messageOf(error)}`,
        EXIT.failed,
        'Check the id in the Infisical UI and pass it with --identity-id'
      );
    });
  const source: Source = given.paste ? 'paste' : 'api';
  if (source === 'paste' && !ctx.ui.interactive) {
    throw new UsageError(
      '--paste needs a prompt',
      'Run it in a terminal without --json'
    );
  }

  const platform = await ctx.ui.task(
    'Checking the agent host platform identity',
    () => platformCheck(identityId)
  );

  const found = await ctx.ui.task('Finding the host apps', async () => {
    const hosts = hostApps(sharedSecretBases(ctx.root), await listAppNames());
    return Promise.all(
      hosts.map(async (app): Promise<App | { left: string }> => {
        let ref: string = PRODUCTION_REF;
        if (app.pr !== undefined) {
          const head = await pullRequestHead(ctx.root, app.pr);
          // A preview that outlived its pull request has no branch to deploy from
          if (head.state !== 'OPEN') {
            return {
              left: `${app.name} (PR #${app.pr} ${head.state.toLowerCase()})`
            };
          }
          // A fork's branch name would dispatch this repo's branch of that name
          if (head.fork) {
            return { left: `${app.name} (PR #${app.pr} from a fork)` };
          }
          ref = head.branch;
        }
        const digests = await secretDigests(app.name);
        return { ...app, ref, digest: digests[DEPLOY_ROTATION.flyKey] };
      })
    );
  });
  const apps = found.filter((app): app is App => !('left' in app));
  const left = found.flatMap((app) => ('left' in app ? [app.left] : []));

  const protect = platform.state === 'same' ? [platform.secretId] : [];
  const { revoke, unsure } = chooseRevokes(listed.secrets, {
    keep: '',
    protect
  });
  const othersNote = othersText(others);
  const hold = [
    ...(platform.state === 'unknown'
      ? [
          `the agent host's ${INFISICAL_ROTATIONS.platform.clientSecret} could not be checked (${platform.why})`
        ]
      : []),
    ...(othersNote && !given.othersRedeployed
      ? [
          `${othersNote}; redeploy what uses it there, then run this again with --others-redeployed`
        ]
      : []),
    ...(left.length
      ? [
          `previews this run can't redeploy still use the old secret: ${left.join(', ')}; tear them down (fly apps destroy <app>), then run this again`
        ]
      : []),
    ...(unsure.length
      ? [
          `live secrets that are not known to be old, which may be in use elsewhere: ${unsure.map(describeSecret).join('; ')}`
        ]
      : [])
  ];

  const data: DeployPlanned = {
    kind: 'deploy',
    identityId,
    clientId,
    source,
    visibility,
    others,
    protect,
    apps,
    revoke: hold.length ? [] : revoke.map((s) => s.id),
    hold
  };

  const notes = [
    ...(platform.state === 'same'
      ? [
          `The agent host's ${INFISICAL_ROTATIONS.platform.clientSecret} logs in as this identity: its secret is kept`
        ]
      : []),
    ...(othersNote && given.othersRedeployed
      ? [`${othersNote}; you said they are redeployed`]
      : []),
    ...(apps.length ? [] : ['No host app was found; nothing is redeployed']),
    ...hold.map((why) => `Nothing is revoked: ${why}`)
  ];

  const visibleTo =
    visibility.visibility === 'selected'
      ? `selected repos: ${visibility.repositories.join(', ')}`
      : `${visibility.visibility} repos`;
  return {
    steps: [
      source === 'api'
        ? {
            label: `Create a client secret "${descriptionOf(KEY)}" on identity ${identityId}`,
            detail: `client id ${clientId}, which must be the one in ${DEPLOY_ROTATION.clientId}; through the API, no expiry`
          }
        : {
            label: `Paste a client secret made on identity ${identityId} in the Infisical UI`,
            detail: 'a hidden prompt'
          },
      {
        label: `Log in with it, then set the org secret ${ORG_SECRET}`,
        detail: `visible to ${visibleTo}, as now; the value on stdin`
      },
      ...apps.map((app) => ({
        label: `Redeploy ${appLabel(app)} from ${app.ref}`,
        detail: `Fly Deployment; ${DEPLOY_ROTATION.flyKey} digest now ${app.digest ?? 'unset'}`
      })),
      {
        label: 'Probe each app and compare its digest',
        detail: 'a failed probe is retried once after a minute'
      },
      {
        label: 'Revoke the old secrets',
        detail: hold.length
          ? 'held; see the notes'
          : revoke.length
            ? revoke.map(describeSecret).join('; ')
            : 'none found'
      }
    ],
    notes,
    target: { environment: 'production' as const, name: 'deploy' },
    data
  };
}

/** Dispatches one deployment and waits for its run to finish */
async function redeploy(ctx: Context, app: App): Promise<WorkflowRun> {
  const list = () => listWorkflowRuns(ctx.root, DEPLOY_WORKFLOW, app.ref, 20);
  // Without the runs before the dispatch, an old run could pass for the new one
  const known = new Set((await list()).map(({ id }) => id));
  const { runId } = await dispatchWorkflow(
    ctx.root,
    DEPLOY_WORKFLOW,
    app.ref,
    dispatchInputs({ app: app.app, environment: app.environment, pr: app.pr })
  );
  const started =
    runId ?? (await findStartedRun(list, known, sleep))?.id ?? undefined;
  if (started === undefined) {
    throw new Error(
      `the run was not found: gh run list --workflow ${DEPLOY_WORKFLOW} --branch ${app.ref}`
    );
  }
  const deadline = Date.now() + RUN_TIMEOUT_MS;
  for (;;) {
    const run = await viewRun(ctx.root, started);
    if (runOutcome(run) !== 'running') return run;
    if (Date.now() > deadline) {
      throw new Error(`${run.url} did not finish within an hour`);
    }
    await sleep(RUN_POLL_MS);
  }
}

/** Everything after the plan: the new secret, GitHub, the redeploys, the checks, the revoke */
export async function applyDeploy(ctx: Context, plan: DeployPlanned) {
  const fresh = await newSecret(ctx, {
    key: KEY,
    label: 'deploy',
    clientId: plan.clientId,
    identityId: plan.identityId,
    source: plan.source
  });
  const bothWork = `both the old secret and the new one (${fresh.id}) still work, and nothing was revoked`;

  try {
    await ctx.ui.task(`Setting the org secret ${ORG_SECRET}`, () =>
      setOrgSecret(
        ctx.root,
        orgSecretSetArgs(KEY, DEPLOY_ROTATION.org, plan.visibility),
        fresh.value
      )
    );
  } catch (error) {
    throw new CliError(
      `${KEY} could not be set: ${messageOf(error)}`,
      EXIT.failed,
      `GitHub holds the old or the new secret; ${bothWork}. Run this again`
    );
  }

  const rerun = `GitHub holds the new secret; ${bothWork}. Fix that, then run this again: the rerun makes another secret and revokes this one`;
  for (const app of plan.apps) {
    const run = await ctx.ui
      .task(`Redeploying ${appLabel(app)}`, () => redeploy(ctx, app))
      .catch((error: unknown) => {
        throw new CliError(
          `${app.name} was not redeployed: ${messageOf(error)}`,
          EXIT.failed,
          rerun
        );
      });
    if (runOutcome(run) !== 'success') {
      throw new CliError(
        `${app.name} was not redeployed: ${run.url} ended ${run.conclusion}`,
        EXIT.failed,
        rerun
      );
    }
  }

  if (plan.apps.length) {
    const checks = healthChecksOf(readTomls(ctx.root));
    const probed = await ctx.ui.task('Probing the apps', () =>
      probeTwice(
        plan.apps.map((app) => ({
          name: app.name,
          path: healthPath(app.name, checks)
        })),
        readHealth,
        sleep
      )
    );
    const down = unhealthy(probed);
    if (down.length) {
      throw new CliError(
        `Not healthy after the redeploy: ${down.join(', ')}`,
        EXIT.failed,
        rerun
      );
    }
    const after = await ctx.ui.task(
      `Reading each app's ${DEPLOY_ROTATION.flyKey} digest`,
      async () =>
        Object.fromEntries(
          await Promise.all(
            plan.apps.map(async (app) => [
              app.name,
              (await secretDigests(app.name))[DEPLOY_ROTATION.flyKey]
            ])
          )
        ) as Record<string, string | undefined>
    );
    const moved = digestChanges(
      Object.fromEntries(plan.apps.map((app) => [app.name, app.digest])),
      after
    );
    const stale = [...moved.unchanged, ...moved.missing];
    if (stale.length) {
      throw new CliError(
        `${DEPLOY_ROTATION.flyKey} did not change on ${stale.join(', ')}`,
        EXIT.failed,
        rerun
      );
    }
  }

  const live = await readSecrets(plan.identityId);
  if (plan.hold.length) {
    // Only what would be revoked without the hold; the unsure ones are named in it already
    const byHand =
      live.kind === 'ok'
        ? chooseRevokes(live.secrets, {
            keep: fresh.id,
            protect: plan.protect
          }).revoke.map(describeSecret)
        : [];
    return done(
      plan,
      fresh.id,
      [],
      [],
      [
        `Nothing was revoked: ${plan.hold.join('; ')}`,
        live.kind === 'refused'
          ? `The identity's secrets could not be read (${live.why}): once that is settled, delete the old one in the Infisical UI, keeping ${fresh.id}`
          : byHand.length
            ? `Once that is settled, delete in the Infisical UI or by running this again: ${byHand.join('; ')}`
            : 'No secret is known to be old'
      ]
    );
  }

  // The old secret and leftovers the plan showed; a refused list or anything unplanned fails the run
  if (live.kind === 'refused') {
    return done(
      plan,
      fresh.id,
      [],
      [`could not read the identity's secrets (${live.why})`],
      []
    );
  }
  const { revoke, unsure } = chooseRevokes(live.secrets, {
    keep: fresh.id,
    protect: plan.protect
  });
  const planned = revoke.filter((s) => plan.revoke.includes(s.id));
  const unplanned: ClientSecret[] = [
    ...revoke.filter((s) => !plan.revoke.includes(s.id)),
    ...unsure
  ];
  const revoked: string[] = [];
  const left: string[] = [];
  for (const secret of planned) {
    try {
      await ctx.ui.task(`Revoking ${describeSecret(secret)}`, () =>
        revokeClientSecret(live.token, plan.identityId, secret.id)
      );
      revoked.push(secret.id);
    } catch (error) {
      left.push(`${describeSecret(secret)}: ${messageOf(error)}`);
    }
  }
  return done(
    plan,
    fresh.id,
    revoked,
    [...left, ...unplanned.map((s) => `not in the plan: ${describeSecret(s)}`)],
    []
  );
}

function done(
  plan: DeployPlanned,
  created: string,
  revoked: string[],
  left: string[],
  notes: string[]
) {
  const what = `Rotated ${KEY}, redeployed ${plan.apps.length} app(s); ${revoked.length} old secret(s) revoked`;
  if (left.length) {
    throw new CliError(
      what,
      EXIT.failed,
      [
        `Still to revoke, in the Infisical UI or by running this again: ${left.join('; ')}`,
        ...notes
      ].join('. ')
    );
  }
  return {
    summary: [what, ...notes].join('. '),
    json: {
      target: 'deploy',
      identityId: plan.identityId,
      apps: plan.apps.map((app) => app.name),
      created,
      revoked,
      held: plan.hold
    }
  };
}
