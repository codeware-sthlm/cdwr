import { defineCommand } from '../../cli/command';
import { CliError, messageOf } from '../../cli/errors';
import { input } from '../../cli/inputs';
import {
  reported,
  resolveDatabaseUrl,
  runCmsScript,
  withDatabase
} from '../../services/database';
import {
  ENVIRONMENTS,
  environmentInput,
  previewAppInput
} from '../../services/environment';
import {
  configAppName,
  destroyApp,
  listAppNames,
  pullRequestOf
} from '../../services/fly';
import {
  type Environment,
  deleteInfisicalFolder,
  inspectInfisicalFolder
} from '../../services/infisical';
import { listTenantRows } from '../../services/tenant-rows';
import {
  type UmamiConnection,
  deleteTeam,
  deleteWebsite,
  getTeam,
  getWebsite,
  listTeamWebsites,
  readUmamiProvisioning,
  whoAmI
} from '../../services/umami';
import { sameFolders } from '../infisical/delete-folder.logic';

import {
  TENANT_APPS,
  type TenantRow,
  statusReportSchema
} from './provision.logic';
import {
  type RetireFacts,
  type StatsRetire,
  otherPreviewApps,
  retireNext,
  retireNotes,
  retireNothing,
  retireSteps,
  teamDeletable,
  tenantAppNames
} from './retire.logic';

const RETRY_HINT =
  'Run `cdwr tenant retire` again to finish - it only does what is left.';

/** Rows the choices loader read, so the plan need not tunnel again */
let lastRows: { key: string; rows: TenantRow[] } | undefined;

/**
 * What to do in Umami. Only production has statistics websites. A recorded id
 * is the only pointer to its website, so a Umami that cannot be read fails the
 * plan rather than letting the ids be cleared.
 */
async function planStats(
  environment: Environment,
  tenant: TenantRow
): Promise<{
  stats: StatsRetire;
  connection?: UmamiConnection;
  unknownWebsite?: string;
}> {
  const recordedWebsite = tenant.statsWebsiteId ?? null;
  const teamId = tenant.statsTeamId ?? null;
  if (!recordedWebsite && !teamId) return { stats: { action: 'none' } };
  if (environment !== 'production') return { stats: { action: 'clear-only' } };

  const provisioning = await readUmamiProvisioning(environment);
  if (provisioning.status === 'unconfigured') {
    throw new CliError(
      `Umami is not configured (missing ${provisioning.missing.join(', ')}), so the statistics of '${tenant.slug}' cannot be retired and nothing was changed`
    );
  }
  const connection: UmamiConnection = {
    url: provisioning.url,
    apiKey: provisioning.apiKey
  };

  // A refused key throws here, so a website it cannot find below is gone, not out of reach
  await whoAmI(connection);
  // The admin key reaches every website; a rerun after its delete lands here
  const website = recordedWebsite
    ? await getWebsite(connection, recordedWebsite)
    : null;
  const websiteId = website ? website.id : null;
  const team = teamId ? await getTeam(connection, teamId) : null;
  const deletableTeam =
    team && teamId
      ? teamDeletable(await listTeamWebsites(connection, teamId), websiteId)
      : false;

  return {
    stats: {
      action: 'delete',
      websiteId,
      teamId: deletableTeam ? teamId : null
    },
    connection,
    ...(recordedWebsite && !website ? { unknownWebsite: recordedWebsite } : {})
  };
}

interface PlanData {
  environment: Environment;
  databaseUrl: string;
  tenantId: number;
  deployment: string;
  facts: RetireFacts;
  connection: UmamiConnection | undefined;
  /** For the second look at preview's shared folder right before its delete */
  configAppNames: string[];
  pullRequest: number | undefined;
}

/**
 * Takes a workspace's deployment down so the workspace can be deleted: its
 * Infisical folder, its Fly apps, its statistics website, and last the
 * deployment name, which is locked for everyone else.
 *
 * Each step is skipped when there is nothing left of it, so a half-retired
 * workspace is finished by the same command. The deployment name is cleared
 * only after every step before it is done; a failure leaves it set.
 */
export default defineCommand<
  {
    environment: ReturnType<typeof environmentInput<typeof ENVIRONMENTS>>;
    previewApp: ReturnType<typeof previewAppInput>;
    tenant: ReturnType<typeof input.select<string>>;
  },
  PlanData
>({
  summary: "Take a workspace's deployment down so it can be deleted",
  description:
    "Destroys the workspace's Fly apps, deletes its Infisical folder in the environment and its Umami website on production, then clears its deployment name. The workspace itself stays; delete it in the admin afterwards.",
  danger: 'destructive',
  needs: ['fly', 'infisical'],
  inputs: {
    environment: environmentInput(ENVIRONMENTS),
    previewApp: previewAppInput(),
    tenant: input.select<string>({
      prompt: 'Which workspace?',
      short: 't',
      description: 'Slug of the workspace to retire',
      // A retired workspace is no choice, yet a rerun must reach the plan to say so
      trustFlag: true,
      choices: async (ctx, resolved) => {
        const environment = resolved['environment'] as Environment;
        const previewApp = resolved['previewApp'] as string | undefined;
        const databaseUrl = await resolveDatabaseUrl(environment, previewApp);
        const rows = await withDatabase(databaseUrl, (url) =>
          listTenantRows(ctx.root, environment, url)
        );
        lastRows = { key: `${environment}:${previewApp ?? ''}`, rows };
        return rows.flatMap((row) =>
          row.deployment ? [{ value: row.slug, hint: row.deployment }] : []
        );
      }
    })
  },

  async plan(ctx, { environment, previewApp, tenant: slug }) {
    const databaseUrl = await resolveDatabaseUrl(environment, previewApp);
    const cacheKey = `${environment}:${previewApp ?? ''}`;
    const rows =
      lastRows?.key === cacheKey
        ? lastRows.rows
        : await ctx.ui.task(
            'Reading workspaces from Payload',
            () =>
              withDatabase(databaseUrl, (url) =>
                listTenantRows(ctx.root, environment, url)
              ),
            (list) => `${list.length} workspace(s) found`
          );
    // Used once: a later run in the same process reads the rows afresh
    lastRows = undefined;
    const tenant = rows.find((row) => row.slug === slug);
    if (!tenant) {
      throw new CliError(`Workspace '${slug}' not found in ${environment}`);
    }

    const deployment = tenant.deployment;
    const base = {
      environment,
      tenant,
      apps: [],
      folder: null,
      folderKeptFor: [],
      stats: { action: 'none' }
    } satisfies RetireFacts;
    if (!deployment) {
      return {
        steps: [],
        nothing: retireNothing(base),
        data: {
          environment,
          databaseUrl,
          tenantId: tenant.id,
          deployment: '',
          facts: base,
          connection: undefined,
          configAppNames: [],
          pullRequest: undefined
        }
      };
    }

    const pullRequest = previewApp ? pullRequestOf(previewApp) : undefined;
    const configAppNames = TENANT_APPS.map((app) =>
      configAppName(ctx.root, app)
    );
    const listed =
      environment === 'development'
        ? []
        : await ctx.ui.task(
            'Listing Fly apps',
            () => listAppNames(),
            (names) => `${names.length} app(s)`
          );
    const apps = tenantAppNames({
      environment,
      deployment,
      configAppNames,
      pullRequest,
      listed
    });
    const folderKeptFor =
      environment === 'preview'
        ? otherPreviewApps({ deployment, configAppNames, pullRequest, listed })
        : [];

    const path = `/tenants/${deployment}`;
    const folder = await ctx.ui.task(
      `Reading ${path} for ${environment}`,
      () => inspectInfisicalFolder({ environment, path }),
      (list) => (list ? `${list.length} folder(s)` : 'not found')
    );

    const { stats, connection, unknownWebsite } = await ctx.ui.task(
      'Looking up the statistics website in Umami',
      () => planStats(environment, tenant),
      ({ stats }) => stats.action
    );

    const facts: RetireFacts = {
      environment,
      tenant,
      apps,
      folder,
      folderKeptFor,
      stats
    };

    return {
      steps: retireSteps(facts),
      notes: [
        ...(unknownWebsite
          ? [`Umami has no website ${unknownWebsite}; only its id is cleared`]
          : []),
        ...retireNotes(facts)
      ],
      target: { environment, name: slug },
      json: {
        environment,
        slug,
        deployment,
        apps,
        folder: folderKeptFor.length ? null : folder,
        folderKeptFor,
        stats
      },
      data: {
        environment,
        databaseUrl,
        tenantId: tenant.id,
        deployment,
        facts,
        connection,
        configAppNames,
        pullRequest
      }
    };
  },

  async apply(
    ctx,
    {
      environment,
      databaseUrl,
      tenantId,
      deployment,
      facts,
      connection,
      configAppNames,
      pullRequest
    }
  ) {
    const done: string[] = [];
    const notes: string[] = [];
    const stopped = (error: unknown) => ({
      summary: `Retired '${facts.tenant.slug}' only partly; its deployment name stays`,
      details: [...done, `Stopped: ${messageOf(error)}`, ...notes],
      next: [RETRY_HINT],
      partial: true,
      json: { environment, deployment, done, error: messageOf(error) }
    });

    try {
      const path = `/tenants/${deployment}`;
      if (facts.folder && !facts.folderKeptFor.length) {
        // First, so no deploy brings the apps back; the delete removes whatever
        // is there now, so check it is still what was confirmed
        const current = await ctx.ui.task(
          `Re-reading ${path} for ${environment}`,
          () => inspectInfisicalFolder({ environment, path })
        );
        if (current && !sameFolders(facts.folder, current)) {
          throw new Error(
            `${path} changed in ${environment} since the plan; it was not deleted`
          );
        }
        // Every pull request shares preview's folder, and one may have deployed since the plan
        if (current && environment === 'preview') {
          const listed = await ctx.ui.task('Listing Fly apps again', () =>
            listAppNames()
          );
          const users = otherPreviewApps({
            deployment,
            configAppNames,
            pullRequest,
            listed
          });
          if (users.length) {
            throw new Error(
              `${path} is now used by ${users.join(', ')}; it was not deleted`
            );
          }
        }
        if (current) {
          const deleted = await ctx.ui.task(`Deleting ${path}`, () =>
            deleteInfisicalFolder({ environment, path })
          );
          done.push(deleted ? `Deleted ${path}` : `${path} was already gone`);
        } else {
          done.push(`${path} was already gone`);
        }
      }

      for (const app of facts.apps) {
        const failures = await ctx.ui.task(`Destroying ${app}`, () =>
          destroyApp(app)
        );
        done.push(`Destroyed ${app}`);
        for (const { cluster, error } of failures) {
          notes.push(
            `${app}: the Postgres detach from '${cluster}' failed, the app was destroyed anyway: ${error}`
          );
        }
      }

      if (facts.stats.action === 'delete' && connection) {
        const { websiteId, teamId } = facts.stats;
        if (websiteId) {
          const outcome = await ctx.ui.task(
            `Deleting Umami website ${websiteId}`,
            () => deleteWebsite(connection, websiteId)
          );
          done.push(
            outcome === 'deleted'
              ? `Deleted Umami website ${websiteId}`
              : `Umami website ${websiteId} was already gone`
          );
        }
        if (teamId) {
          const outcome = await ctx.ui.task(
            `Deleting Umami team ${teamId}`,
            () => deleteTeam(connection, teamId)
          );
          done.push(
            outcome === 'deleted'
              ? `Deleted Umami team ${teamId}`
              : `Umami team ${teamId} was already gone`
          );
        }
      }

      const result = await ctx.ui.task(
        `Clearing the deployment name '${deployment}'`,
        async () => {
          const { stdout } = await withDatabase(databaseUrl, (url) =>
            runCmsScript(
              ctx.root,
              'retire-tenant.ts',
              environment,
              {
                PROVISION_DATABASE_URL: url,
                RETIRE_TENANT_ID: String(tenantId),
                RETIRE_DEPLOYMENT: deployment
              },
              // Safe to repeat: a cleared name reports `unchanged`
              { reports: 'TENANT_RETIRED' }
            )
          );
          const json = reported(stdout, 'TENANT_RETIRED');
          if (!json) throw new Error('The retire script reported no result');
          return statusReportSchema.parse(JSON.parse(json));
        },
        (r) => r.outcome
      );
      if (result.outcome === 'conflict') {
        throw new Error(
          `The workspace is now deployed as '${result.current}', not '${deployment}', so its name was not cleared`
        );
      }
      if (result.outcome === 'error') throw new Error(result.message);
      done.push(
        result.outcome === 'set'
          ? `Cleared the deployment name '${deployment}'`
          : `The deployment name '${deployment}' was already cleared`
      );
    } catch (error) {
      return stopped(error);
    }

    return {
      summary: `Retired '${facts.tenant.slug}' in ${environment}`,
      details: [...done, ...notes],
      next: retireNext(facts),
      json: { environment, deployment, done, notes }
    };
  }
});
