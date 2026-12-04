import { isNotFound } from '@codeware/shared/feature/infisical';

import { defineCommand, readOnly } from '../../cli/command';
import { input } from '../../cli/inputs';
import { environmentInput } from '../../services/environment';
import {
  type Environment,
  type TenantDeployments,
  mask,
  readFolders,
  readTenantDeployments
} from '../../services/infisical';
import { TENANT_APPS } from '../tenant/provision.logic';
import { noTenantsError } from '../tenant/tenants.logic';

import { deployConfig } from './deploy-config.logic';

const SUMMARY = 'What a tenant app gets at deploy, key by key and where from';

export default defineCommand({
  summary: SUMMARY,
  description:
    "Lists what the deploy pushes from /tenants/<tenant>/apps/<app>, through its imports, from the same read the deploy makes. The deploy's own keys (APP_NAME, TENANT_ID, Sentry from /apps/<app>, ...) are not listed. Values are masked unless --reveal is given. Warns on a mixed or half Turnstile pair for the cms.",
  danger: 'read',
  needs: ['infisical'],
  inputs: {
    environment: environmentInput(),
    tenant: input.select<string>({
      prompt: 'Which tenant?',
      short: 't',
      description: 'Deployment id under /tenants',
      choices: async (ctx, resolved) => {
        const environment = resolved['environment'] as Environment;
        const deployments = await readTenantDeployments(environment).catch(
          (error: unknown): TenantDeployments => {
            if (isNotFound(error)) return new Map();
            throw error;
          }
        );
        if (deployments.size === 0) throw noTenantsError(environment);
        return [...deployments].map(([tenantId, apps]) => ({
          value: tenantId,
          hint: apps.map(({ app }) => app).join(', ')
        }));
      }
    }),
    app: input.select<string>({
      prompt: 'Which app?',
      short: 'a',
      description: 'cms or headless',
      choices: () => TENANT_APPS.map((app) => ({ value: app }))
    }),
    reveal: input.boolean({
      prompt: 'Show secret values',
      description: 'Print secret values instead of hiding them',
      short: 'r',
      flagOnly: true
    })
  },

  async plan(ctx, { environment, tenant, app }) {
    const folders = await ctx.ui.task(
      `Reading /tenants for ${environment}`,
      // As the deploy does, an environment without /tenants has no folders
      () =>
        readFolders(environment, '/tenants').catch((error: unknown) => {
          if (isNotFound(error)) return [];
          throw error;
        }),
      (list) => `${list.length} folder(s)`
    );
    return readOnly(deployConfig(folders, tenant, app));
  },

  async apply(ctx, config, { environment, tenant, app, reveal }) {
    if (!config.deployed) {
      ctx.ui.info(
        `/tenants/${tenant}/apps/${app} is not deployed: ${config.reason}`
      );
      return {
        summary: `Nothing is pushed to ${tenant} ${app} in ${environment}`,
        json: {
          tenant,
          app,
          environment,
          deployed: false,
          reason: config.reason
        }
      };
    }

    const rows = config.rows.map((row) => ({
      ...row,
      value: reveal ? row.value : mask(row.value)
    }));
    ctx.ui.table(
      ['key', 'kind', 'source', 'value'],
      rows.map(({ key, kind, source, value }) => [key, kind, source, value])
    );
    ctx.ui.info(
      `The deploy also sets APP_NAME, TENANT_ID, FLY_URL, GIT_SHA and PR_NUMBER over these, and Sentry from /apps/${app} where these don't`
    );
    for (const warning of config.warnings) ctx.ui.warn(warning);
    return {
      summary: `${rows.length} key(s) pushed to ${tenant} ${app} in ${environment}`,
      json: {
        tenant,
        app,
        environment,
        deployed: true,
        rows,
        warnings: config.warnings
      }
    };
  }
});
