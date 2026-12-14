import {
  type ThemeRecipe,
  buildThemeTokens,
  contrastFailures,
  unreadableTokens
} from '@codeware/shared/util/color';

import { referencedFiles } from './referenced-files';
import { samfalligheten } from './samfalligheten';

const DAY_MS = 24 * 60 * 60 * 1000;
const YEAR_MS = 365 * DAY_MS;

describe('the samfälligheten showcase', () => {
  const now = new Date('2026-12-08T03:00:00Z');
  const definition = samfalligheten(now);
  const pages = definition.pages;
  const posts = definition.posts ?? [];

  const isMinute = (post: (typeof posts)[number]) =>
    post.categories?.some(({ lookupSlug }) => lookupSlug === 'protokoll');
  const isNotice = (post: (typeof posts)[number]) =>
    post.categories?.some(({ lookupSlug }) => lookupSlug === 'anslag');
  const minutes = posts.filter(isMinute);
  const notices = posts.filter(isNotice);

  const MEMBERS_PAGES = ['protokoll', 'stadgar', 'arsstamma', 'dokument'];

  it('keeps none of the starter placeholder copy', () => {
    expect(JSON.stringify(definition)).not.toMatch(
      /Redigera den här texten|Ersätt|Edit this text|Replace these/i
    );
  });

  it('publishes every page and post, as a finished site does', () => {
    const drafts = [...pages, ...posts].filter(({ draft }) => draft);
    expect(drafts).toEqual([]);
  });

  it('links every navigation item to a page it states', () => {
    const slugs = new Set(pages.map(({ slug }) => slug));
    const linked = (definition.navigation ?? []).flatMap((item) =>
      'children' in item
        ? item.children.map(({ reference }) => reference.lookupSlug)
        : [item.reference.lookupSlug]
    );
    expect(linked.length).toBeGreaterThan(0);
    expect(linked.filter((slug) => !slugs.has(slug))).toEqual([]);
    for (const slug of [...MEMBERS_PAGES, 'home', 'contact']) {
      expect(linked).toContain(slug);
    }
  });

  it('uses only categories it states', () => {
    const stated = new Set(
      (definition.categories ?? []).map(({ slug }) => slug)
    );
    const used = [
      ...posts.flatMap(({ categories }) => categories ?? []),
      ...pages.flatMap(({ layout }) =>
        layout.flatMap((block) =>
          block.blockType === 'posts' ? (block.categories ?? []) : []
        )
      )
    ].map(({ lookupSlug }) => lookupSlug);

    expect([...stated].sort()).toEqual(['anslag', 'protokoll']);
    expect(used.filter((slug) => !stated.has(slug))).toEqual([]);
    expect(new Set(used)).toEqual(stated);
  });

  it('keeps the members area members-only and the rest public', () => {
    const membersPages = pages.filter(
      ({ visibility }) => visibility === 'members'
    );
    expect(membersPages.map(({ slug }) => slug).sort()).toEqual(
      [...MEMBERS_PAGES].sort()
    );
    for (const page of pages.filter(
      ({ slug }) => !MEMBERS_PAGES.includes(slug)
    )) {
      expect(page.visibility).not.toBe('members');
    }
    for (const minute of minutes) {
      expect(minute.visibility).toBe('members');
    }
    for (const notice of notices) {
      expect(notice.visibility).not.toBe('members');
    }
    // A post is a notice or a minute, never both
    expect(minutes.length + notices.length).toBe(posts.length);
  });

  it('lists the minutes on a members page and notices on public ones', () => {
    const blockCategories = (slug: string) =>
      pages
        .find((page) => page.slug === slug)
        ?.layout.flatMap((block) =>
          block.blockType === 'posts'
            ? (block.categories ?? []).map(({ lookupSlug }) => lookupSlug)
            : []
        );

    expect(blockCategories('home')).toEqual(['anslag']);
    expect(blockCategories('news')).toEqual(['anslag']);
    expect(blockCategories('protokoll')).toEqual(['protokoll']);
  });

  it('links no minute from a public page', () => {
    const publicText = JSON.stringify(
      pages.filter(({ visibility }) => visibility !== 'members')
    );
    for (const { slug } of minutes) {
      expect(publicText).not.toContain(slug);
    }
  });

  it('dates eight notices and six minutes within the past year, none ahead', () => {
    expect(notices).toHaveLength(8);
    expect(minutes).toHaveLength(6);

    for (const post of posts) {
      const date = Date.parse(post.createdAt ?? '');
      expect(date).toBeLessThan(now.getTime());
      expect(date).toBeGreaterThan(now.getTime() - YEAR_MS);
    }
  });

  it('moves its post dates with the time it is built', () => {
    const later = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const created = (date: Date) =>
      (samfalligheten(date).posts ?? []).map(({ createdAt }) => createdAt);

    expect(created(later)).not.toEqual(created(now));
  });

  it('gives every page and post a meta title and description', () => {
    for (const { meta, slug } of [...pages, ...posts]) {
      expect({ slug, title: !!meta?.title }).toEqual({ slug, title: true });
      expect({ slug, description: !!meta?.description }).toEqual({
        slug,
        description: true
      });
    }
  });

  it('groups the members pages under one navigation group', () => {
    const groups = (definition.navigation ?? []).filter(
      (item) => 'children' in item
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ label: 'Medlemmar' });
    expect(
      'children' in groups[0]
        ? groups[0].children.map(({ reference }) => reference.lookupSlug)
        : []
    ).toEqual(MEMBERS_PAGES);
  });

  it('shows the showcase inbox as the only address', () => {
    // Newlines are escaped in JSON and would glue onto an address
    const text = JSON.stringify(definition).replaceAll('\\n', ' ');
    expect(text).not.toContain('example.se');
    const addresses = text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? [];
    expect(addresses.length).toBeGreaterThan(0);
    expect(new Set(addresses)).toEqual(new Set(['showcase@cdwr.io']));
  });

  it('gives each page at most one h1', () => {
    for (const page of pages) {
      const heroes = page.layout.filter(
        ({ blockType }) => blockType === 'hero'
      );
      expect({ slug: page.slug, heroes: heroes.length }).toEqual({
        slug: page.slug,
        heroes: Math.min(heroes.length, 1)
      });
      if (heroes.length > 0) {
        expect({ slug: page.slug, header: page.header }).toEqual({
          slug: page.slug,
          header: undefined
        });
      }
    }
  });

  it('tells the annual meeting story in order', () => {
    const at = (slug: string) => {
      const post = posts.find((candidate) => candidate.slug === slug);
      return Date.parse(post?.createdAt ?? '');
    };
    const board = at('protokoll-styrelsemote-8');
    const invitation = at('inbjudan-arsstamman');
    const meeting = at('protokoll-arsstamman');
    const motionDeadline = meeting - 42 * DAY_MS;

    expect(board).toBeLessThan(invitation);
    expect(meeting - invitation).toBeGreaterThanOrEqual(42 * DAY_MS);
    expect(motionDeadline).toBeGreaterThan(invitation);
    expect(motionDeadline).toBeLessThan(meeting);
    expect(at('arsavgiften-skickad')).toBeGreaterThan(meeting);
    expect(at('protokoll-styrelsemote-7')).toBeLessThan(board);
    for (const slug of [
      'protokoll-styrelsemote-9',
      'protokoll-styrelsemote-10',
      'protokoll-styrelsemote-11'
    ]) {
      expect(at(slug)).toBeGreaterThan(meeting);
    }
  });

  it('offers one light theme, its own, instead of the near-black granite', () => {
    const general = definition.siteSettings?.general;
    expect(general?.themes ?? []).toEqual([]);
    expect(general?.customThemes).toEqual([{ lookupSlug: 'samfalligheten' }]);
    expect(general?.defaultTheme).toBe('samfalligheten');
    expect(general?.colorScheme).toBe('light');
    expect(definition.customThemes?.[0]?.recipe).toMatchObject({
      brandFamily: 'teal'
    });
  });

  it('passes the contrast gate in light', () => {
    const recipe = definition.customThemes?.[0]?.recipe as ThemeRecipe;
    const { light } = buildThemeTokens(recipe);

    expect(unreadableTokens(light)).toEqual([]);
    expect(contrastFailures(light)).toEqual([]);
  });

  it('shows its generated photographs: a hero, a captioned About row of four and six notice images', () => {
    const own = (definition.media ?? []).map(({ filename }) => filename);
    const layout = (slug: string) =>
      pages.find((item) => item.slug === slug)?.layout ?? [];
    const row = layout('about').find(
      ({ blockType }) => blockType === 'gallery'
    );
    const items = row && 'items' in row ? row.items : [];

    expect(layout('home')[0]).toMatchObject({
      blockType: 'hero',
      media: { lookupFilename: 'assoc-home-hero-gravelroad.jpg' }
    });
    expect(row).toMatchObject({ layout: 'row' });
    expect(items).toHaveLength(4);
    expect(items.every(({ caption }) => caption)).toBe(true);
    expect(notices.filter(({ heroImage }) => heroImage)).toHaveLength(6);
    expect(minutes.filter(({ heroImage }) => heroImage)).toEqual([]);
    expect(own.filter((name) => name.endsWith('.jpg'))).toHaveLength(11);
    expect(
      referencedFiles(definition).filter((name) => !own.includes(name))
    ).toEqual([]);
    expect(JSON.stringify(definition)).not.toContain('No images');
  });

  describe('the two file areas', () => {
    const media = definition.media ?? [];
    const tagged = (tag: string) =>
      media.filter(({ tags }) =>
        tags?.some(({ lookupSlug }) => lookupSlug === tag)
      );
    const fileAreaTags = (slug: string) =>
      pages
        .find((page) => page.slug === slug)
        ?.layout.flatMap((block) =>
          block.blockType === 'file-area'
            ? (block.tags ?? []).map(({ lookupSlug }) => lookupSlug)
            : []
        );

    it('states one tag per area, each on documents of its own', () => {
      expect((definition.tags ?? []).map(({ slug }) => slug)).toEqual([
        'handlingar',
        'styrelsens-dokument'
      ]);
      expect(tagged('handlingar')).toHaveLength(6);
      expect(tagged('styrelsens-dokument')).toHaveLength(5);
      for (const file of [
        ...tagged('handlingar'),
        ...tagged('styrelsens-dokument')
      ]) {
        expect(file.filename).toMatch(/^assoc-doc-.+\.pdf$/);
        expect(file.tags).toHaveLength(1);
      }
    });

    it('lists the public documents on a public page, linked in the navigation', () => {
      const page = pages.find(({ slug }) => slug === 'handlingar');
      expect(page?.visibility).not.toBe('members');
      expect(fileAreaTags('handlingar')).toEqual(['handlingar']);
      expect(JSON.stringify(definition.navigation)).toContain('"handlingar"');
    });

    it("lists the board's documents on the members page dokument only", () => {
      expect(fileAreaTags('dokument')).toEqual(['styrelsens-dokument']);
      const elsewhere = pages
        .filter(({ slug }) => slug !== 'dokument')
        .flatMap(({ slug }) => fileAreaTags(slug) ?? []);
      expect(elsewhere).not.toContain('styrelsens-dokument');
    });

    it("keeps the board's files off public URLs, and the public ones on them", () => {
      for (const file of tagged('handlingar')) expect(file.external).toBe(true);
      for (const file of tagged('styrelsens-dokument')) {
        expect(file.external).toBeFalsy();
      }
    });

    it('points the board at the login, which returns them to their documents', () => {
      const home = pages.find(({ slug }) => slug === 'home');
      expect(home?.layout).toContainEqual(
        expect.objectContaining({
          blockType: 'callout',
          heading: 'Sitter du i styrelsen?',
          link: expect.objectContaining({ url: '/login?from=/dokument' })
        })
      );
    });
  });

  it('holds no password anywhere', () => {
    expect(JSON.stringify(definition)).not.toMatch(/password/i);
  });
});
