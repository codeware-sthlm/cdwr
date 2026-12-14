import { platform } from './platform/platform';
import type { PlatformTenantDefinition } from './platform-definition';
import { tenantsSeededIn } from './tenants-seeded-in';

const tenant = (
  slug: string,
  seedSiteIn: PlatformTenantDefinition['seedSiteIn']
): PlatformTenantDefinition => ({
  name: slug,
  slug,
  apiKey: `key-${slug}`,
  description: 'd',
  locale: 'en',
  supportedLocales: ['en'],
  seedSiteIn
});

describe('tenantsSeededIn', () => {
  const tenants = [
    tenant('a', ['development']),
    tenant('b', ['development', 'preview']),
    tenant('c', ['preview'])
  ];

  it('keeps the tenants that name the environment, in order', () => {
    expect(
      tenantsSeededIn(tenants, 'development').map(({ slug }) => slug)
    ).toEqual(['a', 'b']);
    expect(tenantsSeededIn(tenants, 'preview').map(({ slug }) => slug)).toEqual(
      ['b', 'c']
    );
  });

  it('keeps nothing when no tenant names the environment', () => {
    expect(tenantsSeededIn([tenant('a', ['development'])], 'preview')).toEqual(
      []
    );
  });
});

describe('where the platform seeds its sites', () => {
  it('seeds every site in development', () => {
    expect(tenantsSeededIn(platform.tenants, 'development')).toEqual(
      platform.tenants
    );
  });

  it("seeds only moon's site in a preview", () => {
    expect(
      tenantsSeededIn(platform.tenants, 'preview').map(({ slug }) => slug)
    ).toEqual(['moon']);
  });
});
