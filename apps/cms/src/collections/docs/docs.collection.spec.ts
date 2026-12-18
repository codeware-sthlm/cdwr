/** @jest-environment node */
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { DOC_SEARCH_TEXT_MAX_LENGTH } from '@codeware/shared/util/docs/search';
import { publicVisibilityWhere } from '@codeware/shared/util/payload-utils';
import type { Access, AccessArgs, Where } from 'payload';

import { resolveScopedTenant } from '../../security/resolve-scoped-tenant';

import { notImported } from './access/unless-imported';
import docs from './docs.collection';

jest.mock('@codeware/app-cms/feature/env-loader', () => ({
  getEnv: jest.fn()
}));
// The misc barrel reaches this ESM-only module, which Jest cannot load
jest.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: jest.fn(),
  getTenantListFilter: jest.fn()
}));
// The editor and fields are ESM-only too, and access needs neither
jest.mock('@payloadcms/richtext-lexical', () => ({
  BlocksFeature: () => 'blocks-feature',
  EXPERIMENTAL_TableFeature: () => 'table-feature',
  lexicalEditor: (config: unknown) => config
}));
jest.mock('@codeware/app-cms/ui/lexical', () => ({
  multiTenantLinkFeature: () => 'link-feature'
}));
jest.mock('@codeware/app-cms/ui/fields', () => ({
  visibilityField: () => ({ name: 'visibility', type: 'select' })
}));
jest.mock('@codeware/app-cms/util/filters', () => ({
  filterByTenantScope: jest.fn()
}));
jest.mock('../../security/resolve-scoped-tenant', () => ({
  resolveScopedTenant: jest.fn()
}));
jest.mock('../../utils/set-sentry-tenant-tag', () => ({
  setSentryTenantTag: jest.fn()
}));

const publishedOrLegacy: Where = {
  or: [{ _status: { equals: 'published' } }, { _status: { exists: false } }]
};

const moonKey = { id: 7, collection: 'tenants', slug: 'moon' };
const sunKey = { id: 8, collection: 'tenants', slug: 'sun' };
const systemUser = { id: 1, role: 'system-user', tenants: [] };
const moonEditor = {
  id: 2,
  role: 'user',
  tenants: [{ tenant: 7, role: 'user' }]
};

const hostMode = () =>
  jest.mocked(getEnv).mockReturnValue({
    APP_MODE: { type: 'host', signatureSecrets: ['secret'] }
  } as unknown as ReturnType<typeof getEnv>);

// A Local API call, as the site makes it: no host header, so no signature
const args = (user: unknown) =>
  ({
    req: {
      user,
      headers: new Headers(),
      payload: { logger: { info: jest.fn(), warn: jest.fn() } }
    }
  }) as unknown as AccessArgs;

const access = (operation: 'read' | 'update' | 'delete') =>
  docs.access?.[operation] as Access;

describe('docs access', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(resolveScopedTenant).mockResolvedValue({ id: 7 } as never);
    hostMode();
  });

  describe('read', () => {
    it('refuses a visitor', async () => {
      await expect(access('read')(args(null))).resolves.toBe(false);
    });

    it('gives a tenant key its own published public docs only', async () => {
      await expect(access('read')(args(moonKey))).resolves.toEqual({
        and: [
          { tenant: { equals: 7 } },
          publishedOrLegacy,
          publicVisibilityWhere
        ]
      });
    });

    it("never gives a tenant key another tenant's docs", async () => {
      const where = await access('read')(args(sunKey));

      expect(where).toEqual({
        and: [
          { tenant: { equals: 8 } },
          publishedOrLegacy,
          publicVisibilityWhere
        ]
      });
      expect(JSON.stringify(where)).not.toContain('"equals":7');
    });
  });

  describe.each(['update', 'delete'] as const)('%s', (operation) => {
    it('refuses a tenant key', async () => {
      await expect(access(operation)(args(moonKey))).resolves.toBe(false);
    });

    it('leaves imported docs out for a system user', async () => {
      await expect(access(operation)(args(systemUser))).resolves.toEqual(
        notImported
      );
    });

    it('leaves imported docs out for an editor', async () => {
      await expect(access(operation)(args(moonEditor))).resolves.toEqual({
        and: [{ tenant: { in: [7] } }, notImported]
      });
    });
  });
});

describe('docs content field', () => {
  it('has the table feature in its editor', () => {
    const content = docs.fields.find(
      (field) => 'name' in field && field.name === 'content'
    ) as unknown as {
      editor: {
        features: (args: { rootFeatures: unknown[] }) => unknown[];
      };
    };

    expect(content.editor.features({ rootFeatures: ['root'] })).toEqual([
      'root',
      'blocks-feature',
      'table-feature',
      'link-feature'
    ]);
  });
});

describe('docs fields that hold a whole doc', () => {
  it.each([
    ['markdown', 1_000_000],
    ['searchText', DOC_SEARCH_TEXT_MAX_LENGTH]
  ])("%s lifts Payload's default limit of 40,000 characters", (name, max) => {
    const field = docs.fields.find(
      (candidate) => 'name' in candidate && candidate.name === name
    );

    expect(field).toMatchObject({ maxLength: max });
    expect(max).toBeGreaterThan(40_000);
  });
});
