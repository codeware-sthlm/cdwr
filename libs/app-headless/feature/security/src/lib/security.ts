import type { Env } from '@codeware/app-headless/util/env-schema';
import type { PreviewGrant } from '@codeware/app-headless/util/routing';

import { cspResponseHeaders } from './csp';
import { logRequestHeaders, logResponseHeaders } from './debug-headers';
import { readPreview } from './preview';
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
  | 'SIGNATURE_SECRET'
  | 'TENANT_ID'
  | 'DEBUG'
>;

/**
 * What every request goes through: the debug log, the refusal of paths no
 * route serves, the live preview token, the site gate and the security
 * headers.
 *
 * A verified preview passes the gate, may be framed by its admin origin, and
 * is never cached, indexed or sent on as a referrer.
 *
 * @param render - Produces the page; receives the verified preview, if any
 */
export async function secureRequest(
  request: Request,
  env: SecurityEnv,
  nonce: string,
  render: (preview: PreviewGrant | null) => Promise<Response>
): Promise<Response> {
  if (env.DEBUG) {
    logRequestHeaders(request);
  }

  const preview = readPreview(request, env);

  // A probe no route serves is refused before the gate and the page, both of
  // which cost work, and the page cms queries
  const response = isUnroutableHeadlessPath(new URL(request.url).pathname)
    ? new Response(null, {
        status: 404,
        headers: { 'x-robots-tag': 'noindex' }
      })
    : preview
      ? await render(preview)
      : ((await siteGate(request, env.SITE_GATE_PASSWORD)) ??
        (await render(null)));

  const csp = cspResponseHeaders(env, nonce, {
    previewOrigin: preview?.origin
  });
  for (const [name, value] of Object.entries(csp)) {
    response.headers.set(name, value);
  }

  if (preview) {
    response.headers.set('cache-control', 'private, no-store');
    response.headers.set('x-robots-tag', 'noindex');
    response.headers.set('referrer-policy', 'no-referrer');
  }

  if (env.DEBUG) {
    logResponseHeaders(response);
  }

  return response;
}
