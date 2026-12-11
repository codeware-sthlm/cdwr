import { SiteDefinitionSchema } from '@codeware/shared/util/seed';

import { SHOWCASES, showcaseFor } from './showcases';

const keysOf = (value: unknown): Array<string> =>
  value && typeof value === 'object'
    ? Object.entries(value).flatMap(([key, child]) => [key, ...keysOf(child)])
    : [];

describe('SHOWCASES', () => {
  it('has unique slugs and domains', () => {
    const slugs = SHOWCASES.map(({ slug }) => slug);
    const domains = SHOWCASES.map(({ domain }) => domain);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(new Set(domains).size).toBe(domains.length);
  });

  it('names every definition uniquely, so the apply can tell them apart', () => {
    const names = SHOWCASES.map(({ definition }) => definition.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('puts every showcase on a cdwr.io subdomain', () => {
    for (const { domain } of SHOWCASES) {
      expect(domain).toMatch(/^[a-z0-9-]+\.cdwr\.io$/);
    }
  });

  it('holds no password anywhere', () => {
    expect(keysOf(SHOWCASES).filter((key) => /password/i.test(key))).toEqual(
      []
    );
  });

  it.each(SHOWCASES.map((showcase) => [showcase.slug, showcase]))(
    'states a valid definition for %s',
    (_, { definition }) => {
      const result = SiteDefinitionSchema.safeParse(definition);
      expect(result.success).toBe(true);
    }
  );

  it.each(SHOWCASES.map((showcase) => [showcase.slug, showcase]))(
    'publishes every page and post of %s',
    (_, { definition }) => {
      const documents = [...definition.pages, ...(definition.posts ?? [])];
      expect(documents.length).toBeGreaterThan(0);
      expect(documents.filter((document) => document.draft === true)).toEqual(
        []
      );
    }
  );

  it('finds a showcase by slug', () => {
    expect(showcaseFor('showcase-tours')?.domain).toBe('tours.cdwr.io');
    expect(showcaseFor('showcase-blog')?.domain).toBe('blog.cdwr.io');
    expect(showcaseFor('blog')).toBeUndefined();
    expect(showcaseFor('codeware')).toBeUndefined();
  });
});
