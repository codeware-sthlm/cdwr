import { describe, expect, it } from 'vitest';

import {
  SHOWCASE_LISTING,
  SHOWCASE_SLUGS,
  demoEmail,
  isShowcaseDemoEmail,
  isShowcaseDeployment,
  isShowcaseSlug
} from './showcase-slugs';

describe('showcase slugs', () => {
  it('prefixes every slug', () => {
    for (const slug of SHOWCASE_SLUGS) {
      expect(isShowcaseDeployment(slug)).toBe(true);
    }
  });

  it('keeps the short public domains', () => {
    expect(SHOWCASE_SLUGS.map((slug) => SHOWCASE_LISTING[slug].domain)).toEqual(
      [
        'tours.cdwr.io',
        'salon.cdwr.io',
        'blog.cdwr.io',
        'samfalligheten.cdwr.io'
      ]
    );
  });

  it('builds the demo login from the domain', () => {
    expect(demoEmail('showcase-tours')).toBe('demo@tours.cdwr.io');
    expect(demoEmail('showcase-samfalligheten')).toBe(
      'demo@samfalligheten.cdwr.io'
    );
  });

  it.each(['demo@blog.cdwr.io', ' Demo@Salon.cdwr.io '])(
    'knows %j as a demo login',
    (email) => {
      expect(isShowcaseDemoEmail(email)).toBe(true);
    }
  );

  it.each(['demo@showcase-blog.cdwr.io', 'editor@blog.cdwr.io', 42])(
    'knows %j is no demo login',
    (email) => {
      expect(isShowcaseDemoEmail(email)).toBe(false);
    }
  );

  it('tells the four showcases from a reserved name', () => {
    expect(isShowcaseSlug('showcase-blog')).toBe(true);
    expect(isShowcaseSlug('blog')).toBe(false);
    expect(isShowcaseSlug('showcase-new')).toBe(false);
    expect(isShowcaseDeployment('showcase-new')).toBe(true);
    expect(isShowcaseDeployment('blog')).toBe(false);
    expect(isShowcaseDeployment('my-showcase-site')).toBe(false);
  });
});
