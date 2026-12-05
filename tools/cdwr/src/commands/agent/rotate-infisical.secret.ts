import type { Context } from '../../cli/context';
import { CliError, EXIT, messageOf } from '../../cli/errors';
import {
  type ClientSecret,
  InfisicalApiError,
  createClientSecret,
  listClientSecrets,
  login,
  revokeClientSecret,
  userToken
} from '../../services/infisical-identity';
import { PROJECTS } from '../secrets/catalog';

import {
  type RotatedKey,
  claimsOf,
  descriptionOf
} from './rotate-infisical.logic';

/** Where the agent container's identities keep their credentials */
export const VAULT = {
  path: '/agent-queue',
  environment: 'production',
  projectId: PROJECTS['agent-host'].id
} as const;

export type Source = 'api' | 'paste';

/** A secret's login: the identity and the secret's own id, or undefined when it is refused */
export async function currentClaims(
  clientId: string,
  secret: string | undefined
) {
  if (!secret) return undefined;
  try {
    return claimsOf(await login(clientId, secret));
  } catch (error) {
    const refused =
      error instanceof InfisicalApiError &&
      (error.status === 401 || error.status === 403);
    if (refused) return undefined;
    throw error;
  }
}

/** Your own token and the identity's secrets, or why the API can't be used */
export async function readSecrets(
  identityId: string
): Promise<
  | { kind: 'ok'; token: string; secrets: ClientSecret[] }
  | { kind: 'refused'; why: string }
> {
  try {
    const token = userToken();
    return {
      kind: 'ok',
      token,
      secrets: await listClientSecrets(token, identityId)
    };
  } catch (error) {
    return { kind: 'refused', why: messageOf(error) };
  }
}

/** A new secret, from the API or pasted; proven with a login on the identity before it goes anywhere */
export async function newSecret(
  ctx: Context,
  opts: {
    key: RotatedKey;
    /** The identity, named by what uses it */
    label: string;
    clientId: string;
    identityId: string;
    source: Source;
  }
): Promise<{ value: string; id: string; created: boolean }> {
  const { key } = opts;
  let value: string | undefined;
  let createdId: string | undefined;
  if (opts.source === 'api') {
    try {
      const created = await ctx.ui.task(
        `Creating a client secret "${descriptionOf(key)}"`,
        async () =>
          createClientSecret(userToken(), opts.identityId, {
            description: descriptionOf(key),
            ttl: 0
          })
      );
      value = created.value;
      createdId = created.id;
    } catch (error) {
      if (!(error instanceof InfisicalApiError) || !ctx.ui.interactive) {
        throw new CliError(
          `The client secret could not be created: ${messageOf(error)}`,
          EXIT.failed,
          'Nothing was written or revoked. Create one in the Infisical UI and run this again with --paste'
        );
      }
      ctx.ui.warn(
        `The API refused the create (${messageOf(error)}); paste one made in the Infisical UI instead`
      );
    }
  }
  value ??= (
    await ctx.ui.password({
      message: `New client secret for the ${opts.label} identity (created in the Infisical UI)`,
      validate: (v) => (v.trim() ? undefined : 'Paste the client secret')
    })
  ).trim();

  const proven = await ctx.ui
    .task(`Logging in with the new ${key}`, async () =>
      claimsOf(await login(opts.clientId, value))
    )
    .catch(() => undefined);
  if (proven?.identityId !== opts.identityId) {
    if (createdId) {
      await revokeClientSecret(userToken(), opts.identityId, createdId).catch(
        () => undefined
      );
    }
    throw new CliError(
      proven
        ? `The new secret logs in as another identity (${proven.identityId})`
        : 'The new secret does not log in',
      EXIT.failed,
      `Nothing was written${createdId ? ' and the new secret was revoked' : ''}; the old secret still works`
    );
  }
  return { value, id: proven.clientSecretId, created: !!createdId };
}
