/**
 * System read-only collections — permission tests
 *
 * `idle-cleanup-runs` is written by the nightly job alone and readable by
 * system users alone: no one else can list it, and not even a system user can
 * create, change or delete a row.
 */

import type { CollectionSlug } from '@codeware/shared/util/payload-types';

import { expect, test } from '../fixtures';
import { loginAs } from '../helpers/login';

/** Tenant API keys from seed data (always present in the e2e environment) */
const MOON_API_KEY = 'b9c2fb25-df77-4304-a60a-028779a2cb37';
const STAR_API_KEY = 'a76d0168-f9b2-48d2-bc57-96e45aaf8542';

const apiKeyHeader = (apiKey: string) => ({
  Authorization: `tenants API-Key ${apiKey}`
});

const systemReadOnlySlugs = [
  'idle-cleanup-runs'
] as const satisfies readonly CollectionSlug[];

/** A valid row, so a refusal is about access only */
const createData = { ranAt: new Date().toISOString(), outcome: 'off' };

test.describe('System read-only collections', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  for (const slug of systemReadOnlySlugs) {
    for (const user of ['tenantAdmin', 'tenantUser'] as const) {
      test(`${user} cannot read or create ${slug}`, async ({ page }) => {
        await loginAs(page, user, { navigate: false });

        const read = await page.request.get(`/api/${slug}?limit=1&depth=0`);
        expect([403, 404], `GET /api/${slug}`).toContain(read.status());

        const create = await page.request.post(`/api/${slug}`, {
          data: createData
        });
        expect([403, 404], `POST /api/${slug}`).toContain(create.status());
      });
    }

    for (const [label, apiKey] of [
      ['own', MOON_API_KEY],
      ['foreign', STAR_API_KEY]
    ] as const) {
      test(`${label} api key cannot read or create ${slug}`, async ({
        request
      }) => {
        const read = await request.get(`/api/${slug}?limit=1&depth=0`, {
          headers: apiKeyHeader(apiKey)
        });
        expect([403, 404], `GET /api/${slug}`).toContain(read.status());

        const create = await request.post(`/api/${slug}`, {
          headers: apiKeyHeader(apiKey),
          data: createData
        });
        expect([403, 404], `POST /api/${slug}`).toContain(create.status());
      });
    }

    test(`anonymous cannot read ${slug}`, async ({ request }) => {
      const res = await request.get(`/api/${slug}?limit=1&depth=0`);
      expect([403, 404], `GET /api/${slug}`).toContain(res.status());
    });

    test(`system user can read ${slug} but not write it`, async ({ page }) => {
      await loginAs(page, 'systemUser', { navigate: false });

      const list = await page.request.get(`/api/${slug}?limit=1&depth=0`);
      expect(list.status(), `GET /api/${slug}`).toBe(200);

      const create = await page.request.post(`/api/${slug}`, {
        data: createData
      });
      expect([403, 404], `POST /api/${slug}`).toContain(create.status());

      // Access is checked before the document is looked up
      const update = await page.request.patch(`/api/${slug}/1`, {
        data: { outcome: 'ran' }
      });
      expect([403, 404], `PATCH /api/${slug}/1`).toContain(update.status());

      const remove = await page.request.delete(`/api/${slug}/1`);
      expect([403, 404], `DELETE /api/${slug}/1`).toContain(remove.status());
    });
  }
});
