import type { Env } from '@codeware/app-headless/util/env-schema';
import {
  type CspHeaders,
  createCspNonce,
  cspHeaders,
  sentryCspReportUri,
  toOrigin
} from '@codeware/shared/util/csp';

export { createCspNonce };

const defined = (origins: Array<string | undefined>): Array<string> =>
  origins.filter((origin): origin is string => !!origin);

/**
 * Content Security Policy headers for one response.
 *
 * Report-only until `CSP_ENFORCE` is on. The cms serves media and
 * custom-component bundles; browser Sentry is not tunnelled, so its ingest
 * origin is allowed to connect. The cms frames this app only for a live
 * preview, from the admin origin the verified token names.
 */
export function cspResponseHeaders(
  env: Pick<
    Env,
    | 'PAYLOAD_URL'
    | 'SENTRY_DSN'
    | 'DEPLOY_ENV'
    | 'CSP_ENFORCE'
    | 'FONT_ASSETS_BASE_URL'
    | 'UMAMI_URL'
  >,
  nonce: string,
  {
    previewOrigin,
    development = process.env.NODE_ENV === 'development'
  }: { previewOrigin?: string; development?: boolean } = {}
): CspHeaders {
  const cms = defined([toOrigin(env.PAYLOAD_URL)]);
  const sentry = defined([toOrigin(env.SENTRY_DSN)]);
  const fonts = defined([toOrigin(env.FONT_ASSETS_BASE_URL)]);

  return cspHeaders({
    nonce,
    surface: 'site',
    enforce: env.CSP_ENFORCE,
    sources: {
      script: cms,
      img: cms,
      font: [...cms, ...fonts],
      style: cms,
      connect: [...cms, ...sentry]
    },
    // Umami's heatmap view frames site pages to draw the clicks over them
    frameAncestors: defined([toOrigin(env.UMAMI_URL), previewOrigin]),
    reportUri: sentryCspReportUri(env.SENTRY_DSN, env.DEPLOY_ENV),
    development
  });
}
