import { expect, request, test } from './fixtures';
import { TENANT, previewToken } from './helpers/preview-token';
import { CMS_URL } from './helpers/urls';

/** Seeded page of the moon tenant, whose heading is its `header` field */
const SLUG = 'lunar-maria';
const PUBLISHED_HEADING = 'The Dark Plains of the Moon';
const DRAFT_HEADING = 'A Draft Plain Of The Moon';

/** The seeded system admin, as global setup logs in */
const ADMIN = { email: 'system@local.dev', password: 'dev' };

/**
 * Live preview of a draft, as the host admin frames it.
 *
 * The draft is a draft save through the cms api, so the published page stays
 * what it was. It is written back to the published heading afterwards: a draft
 * version cannot be deleted through the api, but the published page is never
 * touched, and the latest draft equals it again.
 */
test.describe('live preview', () => {
  let pageId: number;
  let authorization: string;

  test.beforeAll(async () => {
    const cms = await request.newContext({ baseURL: CMS_URL });

    try {
      const login = await cms.post('/api/users/login', { data: ADMIN });
      expect(login.ok()).toBe(true);
      authorization = `JWT ${(await login.json()).token}`;

      const found = await cms.get('/api/pages', {
        headers: { authorization },
        params: {
          'where[slug][equals]': SLUG,
          'where[tenant.slug][equals]': TENANT,
          depth: 0,
          limit: 1,
          locale: 'en'
        }
      });
      expect(found.ok()).toBe(true);

      const [doc] = (await found.json()).docs as Array<{
        id: number;
        header: string;
      }>;
      expect(doc?.header).toBe(PUBLISHED_HEADING);
      pageId = doc.id;

      await saveDraft(cms, DRAFT_HEADING);
    } finally {
      await cms.dispose();
    }
  });

  test.afterAll(async () => {
    const cms = await request.newContext({ baseURL: CMS_URL });

    try {
      await saveDraft(cms, PUBLISHED_HEADING);
    } finally {
      await cms.dispose();
    }
  });

  /** A draft save: the published version stays as it is */
  const saveDraft = async (
    cms: Awaited<ReturnType<typeof request.newContext>>,
    header: string
  ) => {
    const saved = await cms.patch(`/api/pages/${pageId}`, {
      headers: { authorization },
      params: { draft: 'true', locale: 'en' },
      data: { header }
    });
    expect(saved.ok()).toBe(true);
  };

  test.describe('without the gate', () => {
    test.use({
      siteGate: 'closed',
      storageState: { cookies: [], origins: [] }
    });

    test('a valid token shows the draft, framed by the admin only', async ({
      page
    }) => {
      const response = await page.goto(
        `/${SLUG}?preview=${previewToken({ id: pageId })}`
      );

      expect(response?.status()).toBe(200);
      await expect(
        page.getByRole('heading', { name: DRAFT_HEADING })
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { name: PUBLISHED_HEADING })
      ).toHaveCount(0);

      const headers = response?.headers() ?? {};
      expect(headers['cache-control']).toBe('private, no-store');
      expect(headers['referrer-policy']).toBe('no-referrer');

      const policy =
        headers['content-security-policy'] ??
        headers['content-security-policy-report-only'] ??
        '';
      const ancestors = /frame-ancestors([^;]*)/.exec(policy)?.[1] ?? '';
      expect(ancestors).toContain(new URL(CMS_URL).origin);
    });

    test('a token for another tenant gets the gate', async ({ request }) => {
      const response = await request.get(
        `/${SLUG}?preview=${previewToken({ id: pageId, payload: { tenant: 'sun' } })}`,
        { headers: { accept: 'text/html' }, maxRedirects: 0 }
      );

      expect(response.status()).toBe(302);
      expect(response.headers()['location']).toContain('/site-gate');
    });

    test('a token signed with another secret gets the gate', async ({
      request
    }) => {
      const response = await request.get(
        `/${SLUG}?preview=${previewToken({ id: pageId, secret: 'not-the-secret' })}`,
        { headers: { accept: 'text/html' }, maxRedirects: 0 }
      );

      expect(response.status()).toBe(302);
      expect(response.headers()['location']).toContain('/site-gate');
    });
  });

  test('the published page is unchanged for a visitor through the gate', async ({
    page
  }) => {
    await page.goto(`/${SLUG}`);

    await expect(
      page.getByRole('heading', { name: PUBLISHED_HEADING })
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: DRAFT_HEADING })
    ).toHaveCount(0);
  });
});
