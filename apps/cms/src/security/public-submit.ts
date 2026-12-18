import {
  HUMAN_CHECK_RATE_LIMIT_DEFAULT,
  getHumanCheckRateLimit
} from '@codeware/app-cms/data-access';
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import type { Env } from '@codeware/app-cms/util/env-schema';
import {
  type HumanCheckFields,
  guardHeaders,
  guardSubmit
} from '@codeware/shared/util/human-check';
import { verifySignature } from '@codeware/shared/util/signature';
import {
  SITE_GATE_COOKIE,
  verifySiteGateToken
} from '@codeware/shared/util/site-gate';
import { type NextRequest, NextResponse } from 'next/server';
import { getPayload } from 'payload';

import configPromise from '../payload.config';

/**
 * Whether this request was signed by a first-party app forwarding a visitor.
 *
 * A first-party client with forms of its own posts them to these routes
 * rather than to Payload's REST api — a static route shadows the `[...slug]`
 * catch-all — and has already counted the visitor against its own allowance,
 * by their real address. No client does today. Counting again
 * here would put every visitor of that site in one bucket, since Fly rewrites
 * `Fly-Client-IP` at its edge and the cms sees the forwarding machine.
 *
 * The signature is what makes that claim trustworthy: forging it needs the
 * secret. A request that fails verification is simply counted as usual, so the
 * worst case of getting this wrong is the throttling we already had.
 */
function isForwardedByFirstParty(request: NextRequest, env: Env | undefined) {
  if (env?.APP_MODE.type !== 'host') {
    return false;
  }

  return env.APP_MODE.signatureSecrets.some(
    (secret) =>
      secret && verifySignature({ headers: request.headers, secret }).success
  );
}

/** Says nothing about which gate closed, the way the human check does not */
const REFUSED = 'Could not accept this submission';

/**
 * The limit in the platform settings. Never throws: a submission is not
 * refused because Payload could not start, it is counted against the default.
 */
async function platformRateLimit(): Promise<number> {
  try {
    return await getHumanCheckRateLimit(
      await getPayload({ config: configPromise })
    );
  } catch (error) {
    console.warn(
      `[publicSubmit] Could not read the rate limit, using ${HUMAN_CHECK_RATE_LIMIT_DEFAULT}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return HUMAN_CHECK_RATE_LIMIT_DEFAULT;
  }
}

/**
 * Stand in front of a public submit endpoint.
 *
 * Every unauthenticated write the platform accepts goes through here, so the
 * endpoints cannot drift apart in what they demand. Returns the response to
 * answer with, or `null` when the submission may proceed.
 *
 * Both keys of the answer carry the same words: the site route's own client
 * reads `message`, and an external caller reads `error`.
 *
 * @param scope - What is being posted to, for the allowance and the log line
 * @param options.limit - Submissions allowed per window for this scope, in
 *   place of the platform settings' limit
 */
export async function refuseUnlessHuman(
  request: NextRequest,
  scope: string,
  fields: HumanCheckFields | undefined,
  options?: { limit?: number }
): Promise<NextResponse | null> {
  const env = getEnv(false);
  const forwarded = isForwardedByFirstParty(request, env);
  const sitePassword = env?.SITE_GATE?.password;

  // A site nobody may read is a site nobody may post to. The proxy leaves
  // `/api` alone, since external clients authenticate with a tenant key — but
  // these two routes take writes from anyone, so the gate has to be applied
  // here instead. A first-party forward is already through its own gate.
  if (
    sitePassword &&
    !forwarded &&
    !verifySiteGateToken(
      request.cookies.get(SITE_GATE_COOKIE)?.value,
      sitePassword
    )
  ) {
    return NextResponse.json(
      { error: REFUSED, message: REFUSED },
      { status: 401 }
    );
  }

  const guard = await guardSubmit({
    fields: fields ?? {},
    forwarded,
    headers: request.headers,
    // A first-party forward is never counted, so it needs no limit read
    rateLimit: {
      limit: forwarded
        ? undefined
        : (options?.limit ?? (await platformRateLimit()))
    },
    scope,
    secretKey: env?.HUMAN_CHECK?.secretKey
  });

  if (guard.ok) {
    return null;
  }

  return NextResponse.json(
    { error: guard.message, message: guard.message },
    { status: guard.status, headers: guardHeaders(guard) }
  );
}
