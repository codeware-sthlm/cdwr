/**
 * GET /api/docs-search — the site's docs search
 *
 * Code-aware: identifiers are found whole, by their parts and while typing.
 * Hits are read as the visitor, the same way a doc page is: a members doc is
 * found only by a signed-in user, and another tenant's doc never.
 *
 * E2E runs in tenant mode (TENANT_ID=moon). The fixtures are the seed's
 * `DOC_FIXTURES`.
 */

import { expect, test } from '../fixtures';
import { loginAs } from '../helpers/login';

type Result = { title: string; path: string; snippet: string };

const search = async (
  request: {
    get: (
      url: string
    ) => Promise<{ status(): number; json(): Promise<unknown> }>;
  },
  query: string
): Promise<Array<Result>> => {
  const res = await request.get(
    `/api/docs-search?q=${encodeURIComponent(query)}`
  );
  expect(res.status()).toBe(200);
  return ((await res.json()) as { results: Array<Result> }).results;
};

const paths = (results: Array<Result>) => results.map((r) => r.path);

test.describe('GET /api/docs-search', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  for (const query of [
    'getTenantContext',
    'getTen',
    'tenant context',
    'apply-site',
    'applysite',
    '--dry-run',
    'dry run'
  ]) {
    test(`finds the fixture doc by "${query}"`, async ({ request }) => {
      expect(paths(await search(request, query))).toContain('search-fixtures');
    });
  }

  test('finds nothing below the minimum length', async ({ request }) => {
    expect(await search(request, 'g')).toEqual([]);
  });

  test('keeps a members doc from a visitor', async ({ request }) => {
    expect(paths(await search(request, 'membersonlyfixture'))).not.toContain(
      'members-search-fixture'
    );
  });

  test('finds a members doc for a signed-in user', async ({ page }) => {
    await loginAs(page, 'tenantAdmin', { navigate: false });

    expect(paths(await search(page.request, 'membersonlyfixture'))).toContain(
      'members-search-fixture'
    );
  });

  test("never finds another tenant's doc", async ({ request }) => {
    expect(await search(request, 'othertenantfixture')).toEqual([]);
  });
});
