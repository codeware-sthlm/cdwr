import {
  SHOWCASE_STORAGE_ORIGIN,
  TURNSTILE_ORIGIN
} from '@codeware/shared/util/csp';

import { cspForRequest } from './csp';

const nonceOf = (policy: string | undefined) =>
  policy?.match(/'nonce-([^']+)'/)?.[1];

/** The exact sources of one directive */
const sourcesOf = (policy: string, directive: string): Array<string> =>
  policy
    .split(';')
    .map((part) => part.trim().split(' '))
    .find(([name]) => name === directive)
    ?.slice(1) ?? [];

describe('cspForRequest', () => {
  it('sends only the full policy, report-only, by default', () => {
    const { responseHeaders } = cspForRequest('/', {});

    // The baseline comes from next.config: sent from the proxy, Next would
    // read it off the request instead of the policy that carries the nonce
    expect('Content-Security-Policy' in responseHeaders).toBe(false);
    expect(responseHeaders['Content-Security-Policy-Report-Only']).toContain(
      "'strict-dynamic'"
    );
  });

  it.each([
    ['true', true],
    // Refused by the env schema too, so it never enforces by accident
    ['TRUE', false],
    ['false', false],
    ['', false],
    ['nonsense', false]
  ])('CSP_ENFORCE=%j enforces the full policy: %s', (value, enforced) => {
    const { responseHeaders } = cspForRequest('/', { CSP_ENFORCE: value });

    expect('Content-Security-Policy' in responseHeaders).toBe(enforced);
    expect('Content-Security-Policy-Report-Only' in responseHeaders).toBe(
      !enforced
    );
  });

  it('hands Next the full policy with the same nonce the browser gets', () => {
    const { requestPolicy, responseHeaders } = cspForRequest('/', {});

    const nonce = nonceOf(requestPolicy);
    expect(nonce).toBeDefined();
    expect(
      nonceOf(responseHeaders['Content-Security-Policy-Report-Only'])
    ).toBe(nonce);
  });

  it('mints a new nonce per request', () => {
    expect(nonceOf(cspForRequest('/', {}).requestPolicy)).not.toBe(
      nonceOf(cspForRequest('/', {}).requestPolicy)
    );
  });

  it.each([
    ['/admin', false],
    ['/admin/collections/pages', false],
    ['/', true],
    ['/administration', true]
  ])('%s allows Turnstile: %s', (pathname, allowed) => {
    expect(
      cspForRequest(pathname, {}).requestPolicy.includes(TURNSTILE_ORIGIN)
    ).toBe(allowed);
  });

  it.each([
    ['/admin', false],
    ['/', true]
  ])('%s allows the showcase images: %s', (pathname, allowed) => {
    const { requestPolicy } = cspForRequest(pathname, {});

    expect(
      sourcesOf(requestPolicy, 'img-src').includes(SHOWCASE_STORAGE_ORIGIN)
    ).toBe(allowed);
  });

  it('allows the font origin', () => {
    const { requestPolicy } = cspForRequest('/', {
      FONT_ASSETS_BASE_URL: 'https://fonts.example.com/assets/'
    });

    expect(requestPolicy).toMatch(
      /font-src [^;]*https:\/\/fonts\.example\.com/
    );
  });

  it.each([
    ['/admin', true],
    ['/', false]
  ])('%s allows Monaco and gravatar: %s', (pathname, allowed) => {
    const { requestPolicy } = cspForRequest(pathname, {});

    const allows = (directive: string, origin: string) =>
      sourcesOf(requestPolicy, directive).some((source) => source === origin);

    expect(allows('script-src', 'https://cdn.jsdelivr.net')).toBe(allowed);
    expect(allows('img-src', 'https://www.gravatar.com')).toBe(allowed);
  });

  it.each([
    ['/', true],
    ['/tours/moon', true],
    ['/admin', false],
    ['/admin/collections/pages', false],
    ['/api/site-stats', false]
  ])('%s may be framed by the Umami dashboard: %s', (pathname, allowed) => {
    const { requestPolicy } = cspForRequest(pathname, {
      UMAMI_URL: 'https://cdwr-umami.fly.dev/'
    });

    expect(sourcesOf(requestPolicy, 'frame-ancestors')).toEqual(
      allowed ? ["'self'", 'https://cdwr-umami.fly.dev'] : ["'self'"]
    );
  });

  it.each([
    [
      '/admin/collections/pages/42',
      ["'self'", 'https://moon.se', 'https://sun.se']
    ],
    ['/', ["'self'", 'https://challenges.cloudflare.com']]
  ])('%s frames the headless origins: %j', (pathname, sources) => {
    const { requestPolicy } = cspForRequest(pathname, {
      HEADLESS_PREVIEW_ORIGINS: 'https://moon.se https://sun.se/path nonsense'
    });

    expect(sourcesOf(requestPolicy, 'frame-src')).toEqual(sources);
  });

  it('lets only itself frame a site without Umami', () => {
    expect(
      sourcesOf(cspForRequest('/', {}).requestPolicy, 'frame-ancestors')
    ).toEqual(["'self'"]);
  });

  it.each([
    ['development', true],
    ['production', false]
  ])('NODE_ENV=%s allows eval: %s', (NODE_ENV, allowed) => {
    expect(
      cspForRequest('/', { NODE_ENV }).requestPolicy.includes("'unsafe-eval'")
    ).toBe(allowed);
  });

  it('allows no eval of any kind on a docs page in production', () => {
    const { requestPolicy, responseHeaders } = cspForRequest(
      '/docs/agent-queue/agent-queue-map',
      { NODE_ENV: 'production' }
    );

    const policies = [requestPolicy, ...Object.values(responseHeaders)];
    for (const policy of policies) {
      expect(sourcesOf(policy, 'script-src')).not.toContain("'unsafe-eval'");
      expect(sourcesOf(policy, 'script-src')).not.toContain(
        "'wasm-unsafe-eval'"
      );
    }
  });

  it('reports to Sentry when there is a DSN', () => {
    const { responseHeaders } = cspForRequest('/', {
      SENTRY_DSN: 'https://abc@o1.ingest.sentry.io/42',
      DEPLOY_ENV: 'preview'
    });

    expect(responseHeaders['Reporting-Endpoints']).toBe(
      'csp-endpoint="https://o1.ingest.sentry.io/api/42/security/?sentry_key=abc&sentry_environment=preview"'
    );
  });

  it('sends no reporting without a DSN', () => {
    expect(
      'Reporting-Endpoints' in cspForRequest('/', {}).responseHeaders
    ).toBe(false);
  });
});
