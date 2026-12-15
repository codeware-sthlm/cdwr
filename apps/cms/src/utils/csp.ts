import {
  type CspHeaders,
  type CspSurface,
  createCspNonce,
  cspPolicies,
  sentryCspReportUri,
  toOrigin
} from '@codeware/shared/util/csp';
import { coerceBoolean } from '@codeware/shared/util/zod';

type Env = Record<string, string | undefined>;

/** Request header the proxy hands the nonce to the page on */
export const NONCE_HEADER = 'x-nonce';

/**
 * The env value holding the headless origins the host admin's live preview
 * frames, space separated. Boot writes it (`collectHeadlessPreviewOrigins`);
 * the proxy reads `process.env` on every request, so it sees the value.
 */
export const HEADLESS_PREVIEW_ORIGINS = 'HEADLESS_PREVIEW_ORIGINS';

const MONACO_CDN = 'https://cdn.jsdelivr.net';
const GRAVATAR = 'https://www.gravatar.com';

export type CspForRequest = {
  /** For the inline scripts the page renders itself */
  nonce: string;
  /** Sent to the browser on every response, next to the baseline from `next.config` */
  responseHeaders: Partial<CspHeaders>;
  /** The full nonce policy, for the request Next renders */
  requestPolicy: string;
};

/**
 * Policy for one cms request: a fresh nonce, the admin or the site surface.
 *
 * Next reads the nonce from the request's `content-security-policy` header,
 * then `-report-only`, and stamps its own scripts with it. It also copies every
 * header the proxy sets on the response onto the request. So the proxy sends
 * only the policy that carries the nonce, and the nonce-less baseline comes
 * from `next.config` headers, which stay off the request: sent from here, it
 * would be the policy Next read, and Next would stamp nothing.
 *
 * Read from the env passed in on every request: the env loader injects the
 * tenant's secrets after this module is first evaluated.
 */
export function cspForRequest(pathname: string, env: Env): CspForRequest {
  const nonce = createCspNonce();
  const surface: CspSurface =
    pathname === '/admin' || pathname.startsWith('/admin/') ? 'admin' : 'site';

  // Browser Sentry is tunnelled through `/monitoring` and media is served
  // through Payload; the shared policy adds the showcase imagery's storage
  const fonts = toOrigin(env.FONT_ASSETS_BASE_URL);
  const admin = surface === 'admin';
  // Umami's heatmap view frames site pages to draw the clicks over them
  const api = pathname === '/api' || pathname.startsWith('/api/');
  const umami = admin || api ? undefined : toOrigin(env.UMAMI_URL);
  // Live preview of a tenant served by headless frames its origin
  const headless = admin
    ? (env[HEADLESS_PREVIEW_ORIGINS] ?? '')
        .split(' ')
        .map((value) => toOrigin(value))
        .filter((origin): origin is string => Boolean(origin))
    : [];

  const options = {
    nonce,
    surface,
    sources: {
      // Payload's code editor loads Monaco from jsdelivr
      script: admin ? [MONACO_CDN] : [],
      style: admin ? [MONACO_CDN] : [],
      font: [...(fonts ? [fonts] : []), ...(admin ? [MONACO_CDN] : [])],
      // Payload's default account avatar
      img: admin ? [GRAVATAR] : [],
      frame: headless
    },
    frameAncestors: umami ? [umami] : [],
    reportUri: sentryCspReportUri(env.SENTRY_DSN, env.DEPLOY_ENV),
    development: env.NODE_ENV === 'development'
  };

  const { full, reportingEndpoints } = cspPolicies(options);
  // Parsed as the env schema does; a value it would refuse stays report-only
  const enforce = coerceBoolean(false).safeParse(env.CSP_ENFORCE).data ?? false;

  return {
    nonce,
    responseHeaders: {
      ...(enforce
        ? { 'Content-Security-Policy': full }
        : { 'Content-Security-Policy-Report-Only': full }),
      ...(reportingEndpoints
        ? { 'Reporting-Endpoints': reportingEndpoints }
        : {})
    },
    requestPolicy: full
  };
}
