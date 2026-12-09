import type { Env } from '@codeware/app-headless/util/env-schema';

import { cspResponseHeaders } from './csp';
import { logRequestHeaders, logResponseHeaders } from './debug-headers';
import { siteGate } from './site-gate';
import { isUnroutableHeadlessPath } from './unroutable-path';

export type SecurityEnv = Pick<
  Env,
  | 'PAYLOAD_URL'
  | 'SENTRY_DSN'
  | 'DEPLOY_ENV'
  | 'CSP_ENFORCE'
  | 'FONT_ASSETS_BASE_URL'
  | 'UMAMI_URL'
  | 'SITE_GATE_PASSWORD'
  | 'DEBUG'
>;

/**
 * What every request goes through: the debug log, the refusal of paths no
 * route serves, the site gate and the security headers.
 *
 * @param render - Produces the page; receives the nonce its scripts must carry
 */
export async function secureRequest(
  request: Request,
  env: SecurityEnv,
  nonce: string,
  render: () => Promise<Response>
): Promise<Response> {
  if (env.DEBUG) {
    logRequestHeaders(request);
  }

  // A probe no route serves is refused before the gate and the page, both of
  // which cost work, and the page cms queries
  const response = isUnroutableHeadlessPath(new URL(request.url).pathname)
    ? new Response(null, {
        status: 404,
        headers: { 'x-robots-tag': 'noindex' }
      })
    : ((await siteGate(request, env.SITE_GATE_PASSWORD)) ?? (await render()));

  for (const [name, value] of Object.entries(cspResponseHeaders(env, nonce))) {
    response.headers.set(name, value);
  }

  if (env.DEBUG) {
    logResponseHeaders(response);
  }

  return response;
}
