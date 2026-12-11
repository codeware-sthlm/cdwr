import type { SiteDefinition } from '../site-definition';
import { SiteDefinitionSchema } from '../site-definition.schema';

import { cdwrIo, defineCdwrIo } from './cdwr-io';
import { cdwrIoPrivacyMarkdown } from './cdwr-io-legal';

/**
 * The definition is checked by the compiler against Payload's block types, and
 * by this against the envelope rules. Neither replaces applying it to a real
 * tenant — the apply runs it inside a rolled-back transaction, where Payload
 * judges every field — but a definition that fails here would never get that
 * far, and a pull request should say so rather than a deploy.
 */
describe('the cdwr.io definition', () => {
  const result = SiteDefinitionSchema.safeParse(cdwrIo);

  it('is a valid site definition', () => {
    if (!result.success) {
      throw new Error(
        result.error.issues
          .map(({ path, message }) => `${path.join('.')}: ${message}`)
          .join('\n')
      );
    }

    expect(result.success).toBe(true);
  });

  it('carries no tenant identity, which is the point of the format', () => {
    expect(JSON.stringify(cdwrIo)).not.toMatch(/apiKey|lookupApiKey/);
  });

  it('invites no contact yet: no form on any page, and none stated', () => {
    // Decided 2026-09-26: /start is about building on the platform yourself.
    // Contact comes back as a form block when it is wanted
    const forms = cdwrIo.pages.flatMap(({ layout }) =>
      layout.filter((block) => block.blockType === 'form')
    );

    expect(forms).toEqual([]);
    expect(cdwrIo.forms ?? []).toEqual([]);
  });

  it('states the routes the content plan lays out', () => {
    // The gallery's index and entry pages are route chrome built from the
    // block registry, so they are not authored here
    const slugs = cdwrIo.pages.map(({ slug }) => slug);

    expect(slugs).toEqual([
      'home',
      'blocks',
      'studio',
      'components',
      'architecture',
      'showcases',
      'devlog',
      'start',
      'privacy'
    ]);
  });

  it('files every post under a category it states', () => {
    const slugs = (cdwrIo.categories ?? []).map(({ slug }) => slug);

    for (const post of cdwrIo.posts ?? []) {
      for (const { lookupSlug } of post.categories ?? []) {
        expect(slugs).toContain(lookupSlug);
      }
    }
  });

  it('has no testimonial until a real quote exists', () => {
    const blocks = cdwrIo.pages.flatMap((page) => page.layout ?? []);
    expect(blocks.some((block) => block.blockType === 'testimonial')).toBe(
      false
    );
  });

  it('navigates only to pages it states', () => {
    const slugs = cdwrIo.pages.map(({ slug }) => slug);

    const links = (cdwrIo.navigation ?? []).flatMap((item) =>
      'children' in item ? item.children : [item]
    );

    for (const { reference } of links) {
      expect(slugs).toContain(reference.lookupSlug);
    }
  });

  it('shows on the components page the source it declares', () => {
    // The page prints the component's code beside the running component, so a
    // copy that drifted would show one thing and run another
    const source = cdwrIo.customComponents?.find(
      ({ slug }) => slug === 'theme-swatch'
    )?.source;
    const page = cdwrIo.pages.find(({ slug }) => slug === 'components');
    const listings = (page?.layout ?? []).filter(
      (block) => block.blockType === 'code' && block.language === 'tsx'
    );

    expect(source).toBeDefined();
    expect(listings).not.toEqual([]);
    for (const block of listings) {
      expect(block).toMatchObject({ code: source });
    }
  });

  it('places only custom components it declares', () => {
    const declared = (cdwrIo.customComponents ?? []).map(({ slug }) => slug);
    const placed = cdwrIo.pages.flatMap(({ layout }) =>
      layout.flatMap((block) =>
        block.blockType === 'custom-component'
          ? [block.component.lookupSlug]
          : []
      )
    );

    expect(placed).not.toEqual([]);
    for (const slug of placed) {
      expect(declared).toContain(slug);
    }
  });

  // The platform's defaults are placeholders: they must never reach a live site
  it('states its own footer, with none of the default placeholders', () => {
    const footer = cdwrIo.siteSettings?.footer;

    expect(footer?.variant).toBe('expanded');
    expect(footer?.contact).toContainEqual(
      expect.objectContaining({ platform: 'email', email: 'hello@codeware.se' })
    );
    expect(JSON.stringify(footer)).not.toMatch(/\.dev|46 70 123 45 67/);
    expect(footer?.contact?.some(({ platform }) => platform === 'phone')).toBe(
      false
    );
    expect(footer?.linkSource).toBe('navigation');
    expect(footer?.licenceUrl).toBe(
      'https://github.com/codeware-sthlm/cdwr/blob/main/LICENSING.md'
    );
  });

  it('wires the legal pages, which the footer links from the settings', () => {
    const slugs = cdwrIo.pages.map(({ slug }) => slug);

    expect(cdwrIo.siteSettings?.legal).toEqual({
      privacyPage: { lookupSlug: 'privacy' }
    });
    expect(slugs).toContain('privacy');
    expect(slugs).not.toContain('terms');
    expect(JSON.stringify(cdwrIo.navigation)).not.toMatch(/privacy|terms/);
  });

  it('leaves no placeholder or draft marker anywhere in the definition', () => {
    expect(JSON.stringify(cdwrIo)).not.toMatch(
      /\[fill in|\[fyll i|\[A CLIENT SENTENCE|\[NAME\]|\[ROLE, COMPANY\]|\*\*Fill in:\*\*|\*\*Fyll i:\*\*|Draft — review before publishing|Utkast — läs igenom/
    );
    // Template markers are checked on the text only: component source has `{{`
    expect(cdwrIoPrivacyMarkdown).not.toMatch(/\{\{/);
    expect(cdwrIoPrivacyMarkdown).toContain('hello@codeware.se');
  });

  it('groups the platform pages in the menu, with Get started as the button', () => {
    expect(cdwrIo.navigation).toEqual([
      {
        label: 'Platform',
        children: ['blocks', 'studio', 'components', 'architecture'].map(
          (lookupSlug) =>
            expect.objectContaining({
              reference: { relationTo: 'pages', lookupSlug }
            })
        )
      },
      expect.objectContaining({
        reference: { relationTo: 'pages', lookupSlug: 'devlog' }
      }),
      expect.objectContaining({
        reference: { relationTo: 'pages', lookupSlug: 'showcases' }
      }),
      expect.objectContaining({
        reference: { relationTo: 'pages', lookupSlug: 'start' },
        appearance: 'button'
      })
    ]);
  });

  it('lists every showcase on its page, linking to its site', () => {
    const page = cdwrIo.pages.find(({ slug }) => slug === 'showcases');
    const urls = (page?.layout ?? []).flatMap((block) =>
      block.blockType === 'card'
        ? (block.cards ?? []).map((card) => card.link?.url)
        : []
    );

    expect(urls).toEqual([
      'https://tours.cdwr.io',
      'https://salon.cdwr.io',
      'https://blog.cdwr.io',
      'https://samfalligheten.cdwr.io'
    ]);
  });

  it('names every block, so the admin lists them by what they hold', () => {
    const unnamed = cdwrIo.pages.flatMap(({ slug, layout }) =>
      layout.flatMap((block) =>
        block.blockName ? [] : [`${slug}: ${block.blockType}`]
      )
    );

    expect(unnamed).toEqual([]);
  });

  it('gives every shell command on Get started a code block of its own', () => {
    // A pasted block of lines feeds the later ones into the first one's prompts
    const page = cdwrIo.pages.find(({ slug }) => slug === 'start');
    const commands = (page?.layout ?? []).flatMap((block) =>
      block.blockType === 'content'
        ? (block.columns ?? []).flatMap(({ blocks }) =>
            (blocks ?? []).flatMap((nested) =>
              nested.blockType === 'code' && nested.language === 'shell'
                ? [nested.code]
                : []
            )
          )
        : []
    );

    expect(commands).toEqual([
      'npx create-nx-payload@latest my-platform',
      'cd my-platform',
      'docker compose -f apps/payload-admin/docker-compose.yml up -d'
    ]);
  });

  // Decided 2026-12-08: violet on slate read as the template look to an
  // outside eye; Codeware's own navy is kin to codeware.se without being it
  it("runs on Codeware's navy, a ramp no built-in theme uses", () => {
    expect(cdwrIo.customThemes?.[0]?.recipe).toEqual(
      expect.objectContaining({
        baseFamily: 'slate',
        brandFamily: 'space-cadet'
      })
    );
  });

  it('dims the site icon in the header and footer', () => {
    expect(cdwrIo.siteSettings?.general?.iconStyle).toBe('muted');
  });

  it('seeds no posts: entries are drafted elsewhere and published on approval', () => {
    expect(cdwrIo.posts ?? []).toEqual([]);
  });

  it('dims every callout mark and keeps every tech logo in its own colours', () => {
    const blocks = cdwrIo.pages.flatMap(({ layout }) => layout);
    const marks = blocks.flatMap((block) =>
      block.blockType === 'callout' ? [block.markStyle] : []
    );
    const logos = blocks.flatMap((block) =>
      block.blockType === 'pill-list' ||
      (block.blockType === 'feature-cards' &&
        block.items?.some(({ brand }) => brand))
        ? [block.logoColor]
        : []
    );

    expect(marks).toHaveLength(3);
    expect(new Set(marks)).toEqual(new Set(['muted']));
    expect(logos).toHaveLength(3);
    expect(new Set(logos)).toEqual(new Set(['own']));
  });
});

describe('the cdwr.io devlog switch', () => {
  const slugsOf = (definition: SiteDefinition) =>
    definition.pages.map(({ slug }) => slug);
  const hasPostsBlock = (definition: SiteDefinition) =>
    definition.pages.some(({ layout }) =>
      layout.some((block) => block.blockType === 'posts')
    );
  const navSlugsOf = (definition: SiteDefinition) =>
    (definition.navigation ?? [])
      .flatMap((item) => ('children' in item ? item.children : [item]))
      .map(({ reference }) => reference.lookupSlug);

  it('is on for the definition that is applied', () => {
    expect(cdwrIo).toEqual(defineCdwrIo({ devlog: true }));
  });

  it.each([false, true])(
    'states a valid definition with devlog %s',
    (devlog) => {
      const definition = defineCdwrIo({ devlog });

      expect(SiteDefinitionSchema.safeParse(definition).success).toBe(true);
      for (const slug of navSlugsOf(definition)) {
        expect(slugsOf(definition)).toContain(slug);
      }
    }
  );

  it('on: one listing, on the Devlog page, of devlog entries only', () => {
    const listings = defineCdwrIo({ devlog: true }).pages.flatMap(
      ({ slug, layout }) =>
        layout.flatMap((block) =>
          block.blockType === 'posts' ? [{ slug, block }] : []
        )
    );

    expect(listings).toEqual([
      {
        slug: 'devlog',
        block: expect.objectContaining({
          categories: [{ lookupSlug: 'devlog' }]
        })
      }
    ]);
  });

  it('off: no Devlog page, no posts block and no nav item', () => {
    const definition = defineCdwrIo({ devlog: false });

    expect(slugsOf(definition)).not.toContain('devlog');
    expect(hasPostsBlock(definition)).toBe(false);
    expect(navSlugsOf(definition)).not.toContain('devlog');
  });

  it('on: the page and its nav item are back, between Architecture and Get started', () => {
    const definition = defineCdwrIo({ devlog: true });

    expect(slugsOf(definition)).toEqual([
      'home',
      'blocks',
      'studio',
      'components',
      'architecture',
      'showcases',
      'devlog',
      'start',
      'privacy'
    ]);
    expect(navSlugsOf(definition)).toEqual([
      'blocks',
      'studio',
      'components',
      'architecture',
      'devlog',
      'showcases',
      'start'
    ]);
  });
});
