import { skipReasons } from '@codeware/shared/feature/tenancy';

import { defineCommand } from '../../cli/command';
import { CliError, EXIT } from '../../cli/errors';
import { input } from '../../cli/inputs';
import { DEPLOYED, environmentInput } from '../../services/environment';
import {
  fly,
  flyAppName,
  listPreviewCmsApps,
  secretDigests,
  stageSecrets,
  startMachines
} from '../../services/fly';
import { currentPullRequest } from '../../services/github';
import type { Environment } from '../../services/infisical';
import { deployments, tenancyConfig } from '../../services/tenancy';

import { flyErrorOf, pullRequestChoices } from './gate.logic';
import {
  type AppSync,
  type SyncLive,
  type SyncSource,
  applyOf,
  describeApp,
  planSync,
  safeError,
  targetName,
  unknownNames,
  writes
} from './secrets-sync.logic';
import { noTenantsError } from './tenants.logic';

const SYNCED_APPS = ['cms', 'headless'] as const;

/**
 * Secret names and live env of an app; the env stays undefined when the
 * config can't be read. The digests are dropped: Fly keys them, so they can't
 * be compared with a folder value.
 */
async function readLive(flyApp: string): Promise<SyncLive> {
  const [names, env] = await Promise.all([
    secretDigests(flyApp).then(Object.keys),
    fly()
      .config.show({ app: flyApp })
      .then(
        (config) => config.env ?? {},
        () => undefined
      )
  ]);
  return env ? { names, env } : { names };
}

type Planned = AppSync & {
  set: Record<string, string>;
  unset: string[];
  /** With `--name`, the names this app pushes, for a rerun hint */
  names?: string[];
};

/**
 * Push a tenant's folder to its running app: the same folder the deploy
 * reads, written as Fly secrets, so a changed value needs only a restart.
 */
export default defineCommand({
  summary: "Push a tenant's Infisical values to its Fly app",
  description:
    "Reads /tenants/<tenant>/apps/<app> the way the deploy does and sets every secret in it as a Fly secret on the running app, which restarts once on the same image. Fly's digests can't tell whether a value differs, so the whole folder is pushed. Names only, never values. A key deployed as an env var needs a deploy and is only listed. Secrets on Fly that the folder no longer holds are removed only with --prune, and never one the deploy itself sets. --name pushes only those names and can't be combined with --prune.",
  danger: 'mutate',
  confirm: 'production',
  needs: ['fly', 'infisical', 'gh'],
  inputs: {
    environment: environmentInput(DEPLOYED),
    pullRequest: input.optional(
      input.select<string>({
        prompt: 'Which pull request?',
        short: 'p',
        description: 'Preview only; whose tenant apps to sync',
        choices: async (ctx) => {
          const apps = await listPreviewCmsApps();
          const mine = await currentPullRequest(ctx.root);
          return pullRequestChoices(apps, mine).map((n) => ({
            value: String(n),
            label: `PR #${n}`
          }));
        }
      }),
      (r) => r['environment'] === 'preview',
      'applies only to preview'
    ),
    all: input.boolean({
      prompt: 'Sync every tenant with deploys switched on?',
      description: 'Every tenant with deploys switched on',
      short: 'A'
    }),
    tenant: input.optional(
      input.multiselect<string>({
        prompt: 'Which tenants?',
        description: 'Tenants to sync',
        short: 't',
        min: 1,
        choices: async (ctx, resolved) => {
          const environment = resolved['environment'] as Environment;
          const { deployments: map } = await deployments(
            tenancyConfig(ctx.env, environment),
            [...SYNCED_APPS]
          );
          const tenants = new Map<string, string[]>();
          for (const [app, entries] of Object.entries(map)) {
            for (const { tenant } of entries) {
              if (tenant)
                tenants.set(tenant, [...(tenants.get(tenant) ?? []), app]);
            }
          }
          if (tenants.size === 0) throw noTenantsError(environment);
          return [...tenants.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([value, apps]) => ({ value, hint: apps.join(', ') }));
        }
      }),
      (r) => !r['all'],
      'applies only without --all'
    ),
    app: input.optional(
      input.enum(SYNCED_APPS, {
        prompt: 'Which app?',
        description: 'Only this app of each tenant; both when omitted',
        short: 'a',
        flagOnly: true
      }),
      () => true
    ),
    name: input.optional(
      input.multiselect<string>({
        prompt: 'Which secret names?',
        description: 'Push only these names; not with --prune',
        short: 'n',
        flagOnly: true,
        trustFlag: true,
        min: 1,
        choices: () => []
      }),
      () => true
    ),
    prune: input.optional(
      input.boolean({
        prompt: 'Remove secrets the folder no longer holds?',
        description:
          'Remove Fly secrets the folder no longer holds; never one the deploy sets',
        short: 'r',
        default: false
      }),
      (r) => !r['name'],
      'applies only without --name'
    )
  },

  async plan(ctx, { environment, pullRequest, all, tenant, app, name, prune }) {
    const pr = pullRequest ? Number(pullRequest) : undefined;
    if (environment === 'preview' && !pr) {
      throw new CliError(
        'Preview needs a pull request',
        EXIT.usage,
        'Pass --pull-request <n>: preview tenant apps carry its number'
      );
    }

    const apps = app ? [app] : [...SYNCED_APPS];
    const { deployments: map, skipped } = await ctx.ui.task(
      `Reading tenant folders for ${environment} from Infisical`,
      () => deployments(tenancyConfig(ctx.env, environment), apps),
      ({ deployments: d }) =>
        `${
          Object.values(d)
            .flat()
            .filter((e) => e.tenant).length
        } tenant deployment(s)`
    );

    const sources: SyncSource[] = [];
    for (const [appName, entries] of Object.entries(map)) {
      for (const entry of entries) {
        if (!entry.tenant) continue;
        if (!all && !tenant?.includes(entry.tenant)) continue;
        sources.push({
          tenant: entry.tenant,
          app: appName,
          flyApp: flyAppName(ctx.root, appName, entry.tenant, pr),
          secrets: entry.secrets ?? {},
          env: entry.env ?? {}
        });
      }
    }
    sources.sort(
      (a, b) => a.tenant.localeCompare(b.tenant) || a.app.localeCompare(b.app)
    );

    // A tenant asked for by name that has nothing to sync says why
    const notes: string[] = [];
    for (const name of all ? [] : (tenant ?? [])) {
      if (sources.some((s) => s.tenant === name)) continue;
      const reasons = skipped
        .filter((s) => s.tenant === name)
        .map((s) => `${s.app}: ${skipReasons[s.reason]}`);
      notes.push(
        `${name} skipped: ${reasons.length ? reasons.join('; ') : 'no deployment for these apps'}`
      );
    }
    if (sources.length === 0) {
      if (all) throw noTenantsError(environment);
      // `nothing` would hide the notes saying why
      throw new CliError(
        'No tenant app to sync',
        EXIT.failed,
        notes.join('\n')
      );
    }

    if (name) {
      const unknown = unknownNames(name, sources);
      if (unknown.length) {
        throw new CliError(
          `Not in any chosen folder: ${unknown.join(', ')}`,
          EXIT.usage,
          "A name is refused unless some chosen tenant app's folder holds a value for it"
        );
      }
      // An app whose folder lacks a chosen name plans nothing for it
      for (const source of sources) {
        const missing = unknownNames(name, [source]);
        if (missing.length) {
          notes.push(
            `${source.flyApp}: not in its folder: ${missing.join(', ')}`
          );
        }
      }
    }

    const planned: Planned[] = [];
    const unread: Array<{
      tenant: string;
      app: string;
      flyApp: string;
      error: string;
    }> = [];
    const envUnread: string[] = [];
    await ctx.ui.task(
      'Reading the running apps',
      () =>
        Promise.all(
          sources.map(async (source) => {
            try {
              const live = await readLive(source.flyApp);
              if (!live.env && Object.keys(source.env).length) {
                envUnread.push(source.flyApp);
              }
              const entries = planSync(source, live, {
                prune: prune ?? false,
                names: name
              });
              const write = applyOf(entries, source.secrets);
              planned.push({
                tenant: source.tenant,
                app: source.app,
                flyApp: source.flyApp,
                entries,
                ...write,
                ...(name && { names: Object.keys(write.set) })
              });
            } catch (error) {
              unread.push({
                tenant: source.tenant,
                app: source.app,
                flyApp: source.flyApp,
                error: flyErrorOf(error)
              });
            }
          })
        ),
      () => `${planned.length} app(s) read`
    );
    planned.sort((a, b) => a.flyApp.localeCompare(b.flyApp));

    const toWrite = planned.filter((p) => writes(p.entries));
    if (toWrite.length) {
      notes.push(
        name
          ? 'Only the chosen names are pushed, and each app that is written restarts once, even when nothing changed.'
          : "Fly's digests can't tell whether a value differs, so every folder secret is pushed and each app that is written restarts once, even when nothing changed."
      );
    }
    const kinds = new Set(planned.flatMap((p) => p.entries.map((e) => e.kind)));
    if (kinds.has('needs a deploy')) {
      notes.push(
        'needs a deploy: an env=true key is a Fly env var, which only a deploy changes. Sync does not touch it.'
      );
    }
    if (kinds.has('prune-skipped')) {
      notes.push(
        'prune-skipped: on Fly but not in the folder. Kept; pass --prune to remove it.'
      );
    }
    for (const { flyApp, error } of unread) {
      notes.push(`${flyApp} not read, left alone: ${error}`);
    }
    for (const flyApp of envUnread.sort()) {
      notes.push(
        `${flyApp}: its live config could not be read, so its env=true keys were not compared`
      );
    }

    const tenants = targetName(sources.map((s) => s.tenant));
    const json = {
      environment,
      ...(name && { names: name }),
      apps: planned.map(({ tenant: t, app: a, flyApp, entries }) => ({
        tenant: t,
        app: a,
        flyApp,
        entries
      })),
      ...(unread.length ? { unread } : {})
    };

    return {
      steps: planned.map(describeApp),
      notes,
      target: { environment, name: tenants },
      // Production restarts live sites: the tenant list is typed, not a yes
      ...(environment === 'production' &&
        toWrite.length > 0 && { danger: 'destructive' as const }),
      // Only when there is nothing to say either: `nothing` skips the notes
      ...(planned.every((p) => p.entries.length === 0) &&
        notes.length === 0 && {
          nothing: 'Nothing to push'
        }),
      // Names and kinds only: a dry run's JSON is read by scripts and the desk
      json,
      data: toWrite
    };
  },

  async apply(ctx, data) {
    if (data.length === 0) {
      return {
        summary: 'Nothing to push; the notes say why',
        json: { synced: [] }
      };
    }

    const done: string[] = [];
    const failed: Array<{ flyApp: string; error: string }> = [];
    const rerun: string[] = [];

    // App by app, woken right before: a preview machine left waiting while
    // other apps stage can suspend again, and Fly can't update it then.
    // Staging then deploying restarts each app once.
    for (const { tenant, app, flyApp, set, unset, names } of data) {
      try {
        await ctx.ui.task(`Syncing ${flyApp}`, async () => {
          try {
            await startMachines(flyApp);
            await stageSecrets(flyApp, set, unset);
            await fly().secrets.deploy(flyApp);
          } catch (error) {
            // The CLI's error can echo `KEY=value` arguments, and the task
            // prints what it throws
            throw new Error(safeError(error, Object.values(set)));
          }
        });
        done.push(flyApp);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        ctx.ui.warn(`${flyApp} not synced: ${reason}`);
        failed.push({ flyApp, error: reason });
        // With --name only this app's own names, which its folder holds
        rerun.push(
          `--tenant ${tenant} --app ${app}${names ? ` --name ${names.join(',')}` : ''}`
        );
      }
    }

    if (failed.length) {
      return {
        summary: `Synced ${done.length} of ${data.length} app(s)`,
        partial: true,
        // A value staged before the failure waits for a deploy. A rerun
        // pushes the same secrets again, so it names only the failed
        // apps: the synced ones would restart once more
        next: [
          ...failed.map(({ flyApp }) => `fly secrets deploy --app ${flyApp}`),
          `Or run the same command again for each failed app only: ${rerun.join('; ')}`
        ],
        json: { synced: done, failed }
      };
    }
    return {
      summary: `Synced ${done.join(', ')}`,
      json: { synced: done }
    };
  }
});
