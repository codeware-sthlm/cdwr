import {
  type ThemeRecipe,
  buildThemeTokens,
  contrastFailures,
  unreadableTokens
} from '@codeware/shared/util/color';

import { referencedFiles } from './referenced-files';
import { salon } from './salon';

// Schema validity is checked for every showcase in `showcases.spec.ts`
describe('the salon showcase', () => {
  const definition = salon();

  it('keeps none of the starter placeholder copy', () => {
    // Every starter text in English asks the reader to make it theirs
    expect(JSON.stringify(definition)).not.toMatch(
      /Edit this text|Replace these|in one line|First service/i
    );
  });

  it('publishes every page and post, as a finished site does', () => {
    const drafts = [...definition.pages, ...(definition.posts ?? [])].filter(
      ({ draft }) => draft
    );
    expect(drafts).toEqual([]);
  });

  it('links every navigation item to a page it states', () => {
    const slugs = new Set(definition.pages.map(({ slug }) => slug));
    const linked = (definition.navigation ?? []).flatMap((item) =>
      'reference' in item && item.reference ? [item.reference.lookupSlug] : []
    );
    expect(linked.length).toBeGreaterThan(0);
    expect(linked.filter((slug) => !slugs.has(slug))).toEqual([]);
  });

  it('dates its four posts before the time it is built, newest first', () => {
    const now = new Date('2026-12-08T03:00:00Z');
    const dates = (salon(now).posts ?? []).map(({ createdAt }) =>
      Date.parse(createdAt ?? '')
    );

    expect(dates).toHaveLength(4);
    expect(dates.every((date) => date < now.getTime())).toBe(true);
    expect([...dates].sort((a, b) => b - a)).toEqual(dates);
    expect(new Date(dates[0]).toISOString()).toBe('2026-11-29T03:00:00.000Z');
  });

  it('shows its generated photographs: a hero, three services, a four photo About collage and four post heroes', () => {
    const own = (definition.media ?? []).map(({ filename }) => filename);
    const layout = (slug: string) =>
      definition.pages.find((item) => item.slug === slug)?.layout ?? [];
    const collage = layout('about').find(
      ({ blockType }) => blockType === 'gallery'
    );

    expect(layout('home')[0]).toMatchObject({
      blockType: 'hero',
      media: { lookupFilename: 'salon-home-hero-studio.jpg' }
    });
    expect(layout('home')[0]).not.toHaveProperty('illustration');
    expect(
      layout('services')
        .filter(({ blockType }) => blockType === 'feature-section')
        .map((block) => 'media' in block && block.media?.lookupFilename)
    ).toEqual([
      'salon-service-cuts.jpg',
      'salon-service-colour.jpg',
      'salon-service-barber.jpg'
    ]);
    expect(collage).toMatchObject({ layout: 'collage' });
    expect(collage && 'items' in collage ? collage.items : []).toHaveLength(4);
    expect((definition.posts ?? []).every(({ heroImage }) => heroImage)).toBe(
      true
    );
    expect(own).toHaveLength(12);
    expect(
      referencedFiles(definition).filter((name) => !own.includes(name))
    ).toEqual([]);
    expect(JSON.stringify(definition)).not.toContain('"illustration"');
  });

  it('offers one theme, its own, so the privacy page declares no theme cookie', () => {
    const general = definition.siteSettings?.general;
    expect(general?.themes ?? []).toEqual([]);
    expect(general?.customThemes).toEqual([{ lookupSlug: 'salon' }]);
    expect(general?.defaultTheme).toBe('salon');
  });

  it('lets visitors switch light and dark, as its privacy page says', () => {
    expect(definition.siteSettings?.general?.colorScheme).toBe('system');
  });

  it.each(['light', 'dark'] as const)(
    'passes the contrast gate in %s',
    (scheme) => {
      const recipe = definition.customThemes?.[0]?.recipe as ThemeRecipe;
      const { light, dark } = buildThemeTokens(recipe);
      const tokens = scheme === 'light' ? light : { ...light, ...dark };

      expect(unreadableTokens(tokens)).toEqual([]);
      expect(contrastFailures(tokens)).toEqual([]);
    }
  );
});
