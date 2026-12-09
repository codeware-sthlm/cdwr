import { getAppName } from '@codeware/shared/util/pure';

import type { Environment } from '../../services/infisical';

import type { TenantRow } from './provision.logic';

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The listed Fly apps a deployment runs: one per config app name, matched
 * exactly. Nothing for development, an empty deployment, or a preview without
 * a pull request.
 */
export function tenantAppNames(input: {
  environment: Environment;
  deployment: string | null;
  configAppNames: ReadonlyArray<string>;
  pullRequest: number | undefined;
  listed: ReadonlyArray<string>;
}): string[] {
  const { environment, deployment, configAppNames, pullRequest, listed } =
    input;
  if (environment === 'development' || !deployment) return [];
  if (environment === 'preview' && pullRequest === undefined) return [];

  // Named as the deployment action names them
  const candidates = configAppNames.map((configAppName) =>
    getAppName({
      configAppName,
      environment,
      pullRequest: environment === 'preview' ? pullRequest : undefined,
      tenantId: deployment
    })
  );
  return candidates.filter((name) => listed.includes(name)).sort();
}

/** Other pull requests' apps for the same deployment, which share preview's tenant folder */
export function otherPreviewApps(input: {
  deployment: string;
  configAppNames: ReadonlyArray<string>;
  pullRequest: number | undefined;
  listed: ReadonlyArray<string>;
}): string[] {
  const { deployment, configAppNames, pullRequest, listed } = input;
  const patterns = configAppNames.map(
    (config) =>
      new RegExp(
        `^${escapeRegExp(config)}-pr-(\\d+)-${escapeRegExp(deployment)}$`
      )
  );
  return listed
    .filter((name) =>
      patterns.some((pattern) => {
        const number = pattern.exec(name)?.[1];
        return number !== undefined && Number(number) !== pullRequest;
      })
    )
    .sort();
}

/** What retiring does with the workspace's statistics */
export type StatsRetire =
  | { action: 'none' }
  | { action: 'clear-only' }
  | { action: 'delete'; websiteId: string | null; teamId: string | null };

/** Whether the team holds no website other than the one being deleted */
export const teamDeletable = (
  teamWebsites: ReadonlyArray<{ id: string }>,
  websiteId: string | null
): boolean => teamWebsites.every(({ id }) => id === websiteId);

export interface RetireFacts {
  environment: Environment;
  tenant: Pick<TenantRow, 'name' | 'slug' | 'deployment' | 'domains'>;
  /** Fly apps to destroy */
  apps: string[];
  /** The tenant folder listing, or `null` when it is not there */
  folder: ReadonlyArray<{ path: string; secrets: number }> | null;
  /** Other pull requests' apps that keep the folder; empty when it goes */
  folderKeptFor: string[];
  stats: StatsRetire;
}

/** Why there is nothing to retire, or `undefined` when there is */
export function retireNothing(f: RetireFacts): string | undefined {
  return f.tenant.deployment
    ? undefined
    : `${f.tenant.slug} has no deployment in ${f.environment}; already retired`;
}

/** What retiring does, in order */
export function retireSteps(f: RetireFacts): string[] {
  const deployment = f.tenant.deployment ?? '';
  const steps: string[] = [];

  // The folder goes first, so no deploy brings the apps back
  if (f.folder !== null && f.folderKeptFor.length === 0) {
    steps.push(
      `Delete /tenants/${deployment} in ${f.environment}, with everything below it`,
      ...f.folder.map(({ path, secrets }) => `${path} (${secrets} secret(s))`)
    );
  }
  steps.push(...f.apps.map((name) => `Destroy Fly app ${name}`));

  if (f.stats.action === 'delete') {
    if (f.stats.websiteId) {
      steps.push(
        `Delete Umami website ${f.stats.websiteId} and its statistics`
      );
    }
    if (f.stats.teamId) steps.push(`Delete Umami team ${f.stats.teamId}`);
  }

  steps.push(
    `Clear the deployment name '${deployment}'${
      f.stats.action === 'none' ? '' : ' and the statistics ids'
    }`
  );
  return steps;
}

/** What the operator should know about the plan */
export function retireNotes(f: RetireFacts): string[] {
  const deployment = f.tenant.deployment ?? '';
  const notes: string[] = [];

  if (f.folderKeptFor.length > 0) {
    notes.push(
      `/tenants/${deployment} stays in preview: ${f.folderKeptFor.join(', ')} still use it`
    );
  }
  if (f.environment === 'development') {
    notes.push(
      'Development has no Fly apps; only the folder and the field are retired'
    );
  }
  if (f.stats.action === 'clear-only') {
    notes.push(
      'The statistics ids are cleared; Umami is only touched on production'
    );
  }
  if (f.stats.action === 'delete' && f.stats.websiteId) {
    notes.push("The website's statistics cannot be recovered");
  }
  if (f.folder === null && f.folderKeptFor.length === 0) {
    notes.push(`/tenants/${deployment} is not in ${f.environment}`);
  }
  if (f.apps.length === 0 && f.environment !== 'development') {
    notes.push(`No Fly apps run for ${deployment}`);
  }
  notes.push('The workspace itself stays; delete it in the admin afterwards');
  return notes;
}

/** What is left for a person to do after retiring */
export function retireNext(f: RetireFacts): string[] {
  return [
    ...f.tenant.domains.map(
      ({ hostname }) => `Remove the DNS record for ${hostname} at the registrar`
    ),
    `Delete the workspace '${f.tenant.name}' in the admin`
  ];
}
