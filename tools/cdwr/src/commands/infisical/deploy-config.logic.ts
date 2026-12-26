import {
  type DeploymentFolder,
  planDeployments,
  skipReasons
} from '@codeware/shared/feature/tenancy';
import { DEPLOY_ENABLED_KEY } from '@codeware/shared/util/pure';

/** Where a key comes from when the app folder holds it itself */
export const APP_FOLDER = 'app folder';

// The pair `resolve-turnstile-pair.ts` in `@codeware/app-cms/feature/env-loader`
// resolves as one unit; that lib doesn't export its key list
const TURNSTILE_KEYS = ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'] as const;

export interface DeployConfigRow {
  key: string;
  /** `env` for a key with `env=true` metadata, else `secret`, as the deploy splits them */
  kind: 'env' | 'secret';
  /** `app folder`, or the path of the import or subfolder the key came from */
  source: string;
  value: string;
}

const kindOf = (
  secret: DeploymentFolder['secrets'][number]
): DeployConfigRow['kind'] =>
  secret.secretMetadata.some(
    ({ key, value }) => key === 'env' && value === 'true'
  )
    ? 'env'
    : 'secret';

export type DeployConfig =
  | { deployed: true; rows: DeployConfigRow[]; warnings: string[] }
  | { deployed: false; reason: string };

/**
 * What the deploy pushes to one tenant app from its Infisical folder, key by
 * key, and where each key came from.
 *
 * The keys and values are `planDeployments`' own, the call the deploy makes,
 * so the two can't disagree. The keys the deploy sets itself (`APP_NAME`,
 * `TENANT_ID`, Sentry from `/apps/<app>`, ...) are left out. The source is the `secretPath` the read puts on each secret: the
 * Infisical SDK names the import a key came from, the first import listed
 * winning.
 */
export const deployConfig = (
  folders: ReadonlyArray<DeploymentFolder>,
  tenant: string,
  app: string
): DeployConfig => {
  const path = `/tenants/${tenant}/apps/${app}`;
  const folder = folders.find((f) => f.path === path);
  if (!folder) {
    return { deployed: false, reason: `${path} does not exist` };
  }

  const { deployments, skipped } = planDeployments([folder], [app]);
  const deployment = deployments[app]?.find((d) => d.tenant === tenant);
  if (!deployment) {
    const skip = skipped.find((s) => s.tenant === tenant);
    return {
      deployed: false,
      reason: skip ? skipReasons[skip.reason] : 'the folder holds no secrets'
    };
  }

  // The deploy keeps the last secret of a key, so its source is the last one's
  const sourceOf = (key: string, kind: DeployConfigRow['kind']): string => {
    const secret = [...folder.secrets]
      .reverse()
      .find((s) => s.secretKey === key && kindOf(s) === kind);
    const from = secret?.secretPath?.replace(/(.)\/+$/, '$1');
    return from === undefined || from === path ? APP_FOLDER : from;
  };

  const all = (['env', 'secret'] as const)
    .flatMap((kind) =>
      Object.entries(
        (kind === 'env' ? deployment.env : deployment.secrets) ?? {}
      ).map(([key, value]) => ({
        key,
        kind,
        source: sourceOf(key, kind),
        value
      }))
    )
    .sort((a, b) => a.key.localeCompare(b.key) || a.kind.localeCompare(b.kind));

  // `planDeployments` leaves out a secret whose last value is empty, so it is
  // never pushed: find those keys in the folder to warn about them
  const lastSecrets = new Map(
    folder.secrets
      .filter(
        (s) => s.secretKey !== DEPLOY_ENABLED_KEY && kindOf(s) === 'secret'
      )
      .map((s) => [s.secretKey, s.secretValue])
  );
  const emptyKeys = [...lastSecrets]
    .filter(([, value]) => value === '')
    .map(([key]) => key)
    .sort();

  const warnings = [
    ...emptyKeys.map(
      (key) =>
        `${key} from ${sourceOf(key, 'secret')} is empty: the deploy skips it, and a value already on Fly stays`
    ),
    // Only the cms has Turnstile forms
    ...(app === 'cms' ? turnstileWarnings(all) : [])
  ];
  return { deployed: true, rows: all, warnings };
};

/**
 * A Turnstile pair the deploy mixes or leaves half set. The deploy resolves
 * key by key, so a tenant setting one half gets the other from an import, and
 * a widget's secret only verifies its own widget's tokens.
 *
 * An empty value counts as unset, as the cms reads it. A key pushed both as an
 * env and as a secret is read from its secret, the Fly secret over the env.
 */
export const turnstileWarnings = (
  rows: ReadonlyArray<
    Pick<DeployConfigRow, 'key' | 'kind' | 'source' | 'value'>
  >
): string[] => {
  const [site, secret] = TURNSTILE_KEYS.map((key) => {
    const set = rows.filter((row) => row.key === key && row.value);
    return set.find((row) => row.kind === 'secret') ?? set[0];
  });
  if (site && secret) {
    return site.source === secret.source
      ? []
      : [
          `${site.key} comes from ${site.source} but ${secret.key} from ${secret.source}: a mixed pair fails every form submission`
        ];
  }
  const half = site ?? secret;
  if (!half) return [];
  const missing = TURNSTILE_KEYS.find((key) => key !== half.key);
  return [
    `${half.key} comes from ${half.source} but ${missing} is not set: forms can't verify`
  ];
};
