/** @jest-environment node */
import { SITE_LOCALE_HEADER } from '@codeware/shared/util/i18n';
import { NextRequest } from 'next/server';

import { proxy } from './proxy';

const get = (path: string) =>
  proxy(
    new NextRequest(`https://site.example${path}`, {
      headers: { accept: 'text/html' }
    })
  );

/** `NextResponse.next()` marks the request as passed on to the route */
const passedOn = (response: Response) =>
  response.headers.get('x-middleware-next') === '1';

describe('proxy', () => {
  // Each of these would answer first, or change the CSP header's name
  const AMBIENT = ['CSP_ENFORCE', 'MAINTENANCE_MODE', 'SITE_GATE_PASSWORD'];
  const saved = { ...process.env };

  beforeEach(() => {
    for (const name of AMBIENT) delete process.env[name];
  });

  afterAll(() => {
    process.env = saved;
  });

  it.each(['/.env', '/wp-config.php', '/posts/x.php', '/.pg_service.conf'])(
    'refuses %s with a 404 before any route renders',
    (path) => {
      const response = get(path);

      expect(response.status).toBe(404);
      expect(response.headers.get('x-robots-tag')).toBe('noindex');
      expect(passedOn(response)).toBe(false);
      expect(
        response.headers.get('content-security-policy-report-only')
      ).toBeTruthy();
    }
  );

  it.each(['/robots.txt', '/api/media/file/a.png', '/about', '/'])(
    'passes %s on',
    (path) => {
      expect(passedOn(get(path))).toBe(true);
    }
  );

  describe('locale prefix', () => {
    /** Where a rewrite sends the request, and the headers it sends along */
    const rewrite = (response: Response) => ({
      to: response.headers.get('x-middleware-rewrite'),
      locale: response.headers.get(
        `x-middleware-request-${SITE_LOCALE_HEADER}`
      ),
      pathname: response.headers.get('x-middleware-request-x-pathname')
    });

    it.each([
      ['/sv/about', '/about', 'sv'],
      ['/sv', '/', 'sv'],
      ['/en/tours/a', '/tours/a', 'en'],
      ['/sv/posts/a?page=2', '/posts/a?page=2', 'sv']
    ])('rewrites %s to %s in %s', (path, to, locale) => {
      expect(rewrite(get(path))).toEqual({
        to: `https://site.example${to}`,
        locale,
        pathname: path.split('?')[0]
      });
    });

    it.each(['/sv/admin', '/sv/api/health', '/svenska', '/about/sv'])(
      'leaves %s alone',
      (path) => {
        const response = get(path);
        expect(passedOn(response)).toBe(true);
        expect(rewrite(response).to).toBeNull();
      }
    );

    it('drops a locale header the visitor sent', () => {
      const response = proxy(
        new NextRequest('https://site.example/about', {
          headers: { accept: 'text/html', [SITE_LOCALE_HEADER]: 'sv' }
        })
      );

      expect(passedOn(response)).toBe(true);
      expect(
        response.headers.get('x-middleware-override-headers')?.split(',')
      ).not.toContain(SITE_LOCALE_HEADER);
      expect(rewrite(response).locale).toBeNull();
    });
  });
});
