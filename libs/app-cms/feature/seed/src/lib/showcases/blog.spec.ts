import { SITE_THEMES } from '@codeware/shared/theme';
import { SiteDefinitionSchema } from '@codeware/shared/util/seed';
import type { PostDefinition } from '@codeware/shared/util/seed';

import { blog } from './blog';
import { referencedFiles } from './referenced-files';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-08T03:00:00Z');

describe('the blog showcase', () => {
  const definition = blog(now);
  const posts: Array<PostDefinition> = definition.posts ?? [];

  it('is a valid site definition', () => {
    expect(SiteDefinitionSchema.safeParse(definition).success).toBe(true);
  });

  it('keeps none of the starter placeholder copy', () => {
    expect(JSON.stringify(definition)).not.toMatch(
      /Edit this text|Replace these|lorem ipsum/i
    );
  });

  it('publishes every page and post', () => {
    const drafts = [...definition.pages, ...posts].filter(({ draft }) => draft);
    expect(drafts).toEqual([]);
  });

  it('links every navigation item to a page it states', () => {
    const slugs = new Set(definition.pages.map(({ slug }) => slug));
    const linked = (definition.navigation ?? []).flatMap((item) =>
      'reference' in item && item.reference ? [item.reference.lookupSlug] : []
    );
    expect(linked.length).toBeGreaterThan(0);
    expect(linked.filter((slug) => !slugs.has(slug))).toEqual([]);
    expect(
      slugs.has(definition.siteSettings?.general?.landingPage?.lookupSlug ?? '')
    ).toBe(true);
    expect(
      slugs.has(definition.siteSettings?.legal?.privacyPage?.lookupSlug ?? '')
    ).toBe(true);
  });

  it('states the pages of a reading site', () => {
    expect(definition.pages.map(({ slug }) => slug)).toEqual([
      'home',
      'about',
      'contact',
      'privacy'
    ]);
  });

  it('the home posts block shows every post', () => {
    const home = definition.pages.find(({ slug }) => slug === 'home');
    const listing = home?.layout.find(({ blockType }) => blockType === 'posts');

    expect(listing).toMatchObject({ blockType: 'posts' });
    expect((listing as { limit?: number }).limit).toBeGreaterThanOrEqual(
      posts.length
    );
  });

  it('sends the contact form to the showcase inbox', () => {
    expect(definition.forms?.map(({ emailTo }) => emailTo)).toEqual([
      'showcase@cdwr.io'
    ]);
    const contact = definition.pages.find(({ slug }) => slug === 'contact');
    expect(contact?.layout).toContainEqual(
      expect.objectContaining({
        blockType: 'form',
        form: { lookupTitle: 'Contact' }
      })
    );
  });

  it('gives every page and post a title and description for search engines', () => {
    for (const { meta } of [...definition.pages, ...posts]) {
      expect(meta?.title).toBeTruthy();
      expect(meta?.description).toBeTruthy();
    }
  });

  describe('its twelve posts', () => {
    it('are twelve, with unique slugs', () => {
      expect(posts).toHaveLength(12);
      expect(new Set(posts.map(({ slug }) => slug)).size).toBe(12);
    });

    it('are dated within the past year, none in the future, newest first', () => {
      const dates = posts.map(({ createdAt }) => Date.parse(createdAt ?? ''));

      expect(dates.every((date) => date < now.getTime())).toBe(true);
      expect(dates.every((date) => date > now.getTime() - 365 * DAY)).toBe(
        true
      );
      expect([...dates].sort((a, b) => b - a)).toEqual(dates);
    });

    it('moves with the time it is built', () => {
      const later = new Date(now.getTime() + 30 * DAY);
      expect(blog(later).posts?.[0]?.createdAt).not.toBe(posts[0]?.createdAt);
    });

    it('use all three categories, each stated and each used', () => {
      const stated = (definition.categories ?? []).map(({ slug }) => slug);
      const used = posts.flatMap(({ categories }) =>
        (categories ?? []).map(({ lookupSlug }) => lookupSlug)
      );

      expect(stated).toHaveLength(3);
      for (const slug of stated) {
        expect(used).toContain(slug);
      }
      expect(used.filter((slug) => !stated.includes(slug))).toEqual([]);
    });

    it('are long enough for typography to matter', () => {
      for (const { content } of posts) {
        expect(content.split(/\s+/).length).toBeGreaterThan(150);
        expect(content).toMatch(/^## /m);
      }
    });

    it('name hero images the site states', () => {
      const media = new Set((definition.media ?? []).map((m) => m.filename));
      const heroes = posts.flatMap(({ heroImage }) =>
        heroImage ? [heroImage.lookupFilename] : []
      );

      expect(heroes.length).toBeGreaterThan(0);
      expect(heroes.filter((name) => !media.has(name))).toEqual([]);
    });
  });

  it('shows a home hero and an About collage band of four post heroes', () => {
    const own = (definition.media ?? []).map(({ filename }) => filename);
    const layout = (slug: string) =>
      definition.pages.find((item) => item.slug === slug)?.layout ?? [];
    const collage = layout('about').find(
      ({ blockType }) => blockType === 'gallery'
    );
    const items = collage && 'items' in collage ? collage.items : [];

    expect(layout('home')[0]).toMatchObject({
      blockType: 'hero',
      media: { lookupFilename: 'stock-blog-home-hero-ridgepath.jpg' }
    });
    expect(posts.every(({ heroImage }) => heroImage)).toBe(true);
    expect(own).toHaveLength(13);
    expect(collage).toMatchObject({ layout: 'collage', band: 'subtle' });
    expect(items).toHaveLength(4);
    for (const { image } of items) {
      expect(posts.map((post) => post.heroImage?.lookupFilename)).toContain(
        image.lookupFilename
      );
    }
    expect(
      referencedFiles(definition).filter((name) => !own.includes(name))
    ).toEqual([]);
  });

  // A preset, so its contrast is gated by the colour lib's built-in check
  it('reads in a preset theme, since a recipe has no type scale', () => {
    const general = definition.siteSettings?.general;

    expect(definition.customThemes ?? []).toEqual([]);
    expect(general?.themes).toEqual(['lingon']);
    expect(general?.defaultTheme).toBe('lingon');
    expect(SITE_THEMES).toContain('lingon');
  });
});
