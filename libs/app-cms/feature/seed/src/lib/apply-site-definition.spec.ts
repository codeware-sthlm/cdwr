import type { SiteDefinition } from '@codeware/shared/util/seed';
import { bundledStockMediaPath } from '@codeware/shared/util/seed/site-definitions';
import type { Payload } from 'payload';

import { applySiteDefinition } from './apply-site-definition';
import type { ExtraDocument } from './find-extra-documents';
import { showcaseFor } from './showcases';

type EnsureContext = {
  locale: string;
  transactionID?: string | number;
  managedBy?: string;
  definitionWins?: boolean;
};

type Entry = {
  op: 'ensure' | 'update' | 'delete' | 'commit' | 'rollback';
  /** The ensure helper's name, or the collection written */
  target?: string;
  id?: number;
  data?: Record<string, unknown>;
  locale?: string;
  /** Whether the write ran inside the transaction */
  inTransaction?: boolean;
};

const { log, ids, mocks } = vi.hoisted(() => {
  const log: Array<Entry> = [];
  const ids = { next: 100 };

  type Result = { id: number } | number;

  // Every helper creates by default: a document back is `created`, a bare id
  // is `existed`
  type EnsureFn = (
    payload: Payload,
    data: Record<string, unknown>,
    context: EnsureContext
  ) => Promise<Result>;

  const ensure = (name: string) =>
    vi.fn<EnsureFn>(async () => {
      log.push({ op: 'ensure', target: name });
      return { id: ++ids.next };
    });

  return {
    log,
    ids,
    mocks: {
      ensureCategory: ensure('ensureCategory'),
      ensureCustomComponent: ensure('ensureCustomComponent'),
      ensureCustomTheme: ensure('ensureCustomTheme'),
      ensureForm: ensure('ensureForm'),
      ensureMedia: ensure('ensureMedia'),
      ensurePage: ensure('ensurePage'),
      ensurePlace: ensure('ensurePlace'),
      ensurePost: ensure('ensurePost'),
      ensureReusableContent: ensure('ensureReusableContent'),
      ensureSiteSetting: ensure('ensureSiteSetting'),
      ensureTag: ensure('ensureTag'),
      ensureTour: ensure('ensureTour'),
      ensureNavigation: vi.fn<
        (
          payload: Payload,
          data: Record<string, unknown>,
          context: EnsureContext
        ) => Promise<{ navigation: Result }>
      >(async () => {
        log.push({ op: 'ensure', target: 'ensureNavigation' });
        return { navigation: { id: ++ids.next } };
      }),
      findExtraDocuments: vi.fn(async (): Promise<Array<ExtraDocument>> => []),
      removeRecreatedDocuments: vi.fn<
        (
          payload: Payload,
          definition: unknown,
          tenantId: number,
          options: {
            transactionID: string | number | undefined;
            exceptPages?: ReadonlyArray<number>;
          }
        ) => Promise<Array<never>>
      >(async () => []),
      refuseFormsWithSubmissions: vi.fn(async () => undefined),
      stampApplied: vi.fn(async () => undefined),
      hasPendingDraft: vi.fn(async () => false)
    }
  };
});

vi.mock('./local-api/applied-stamp', async () => ({
  ...(await vi.importActual<typeof import('./local-api/applied-stamp')>(
    './local-api/applied-stamp'
  )),
  stampApplied: mocks.stampApplied,
  hasPendingDraft: mocks.hasPendingDraft
}));
vi.mock('./local-api/ensure-category', () => ({
  ensureCategory: mocks.ensureCategory
}));
vi.mock('./local-api/ensure-custom-component', () => ({
  ensureCustomComponent: mocks.ensureCustomComponent
}));
vi.mock('./local-api/ensure-custom-theme', () => ({
  ensureCustomTheme: mocks.ensureCustomTheme
}));
vi.mock('./local-api/ensure-form', async () => ({
  ...(await vi.importActual<typeof import('./local-api/ensure-form')>(
    './local-api/ensure-form'
  )),
  ensureForm: mocks.ensureForm
}));
vi.mock('./local-api/ensure-media', () => ({ ensureMedia: mocks.ensureMedia }));
vi.mock('./local-api/ensure-navigation', () => ({
  ensureNavigation: mocks.ensureNavigation
}));
vi.mock('./local-api/ensure-page', () => ({ ensurePage: mocks.ensurePage }));
vi.mock('./local-api/ensure-place', () => ({ ensurePlace: mocks.ensurePlace }));
vi.mock('./local-api/ensure-post', () => ({ ensurePost: mocks.ensurePost }));
vi.mock('./local-api/ensure-reusable-content', () => ({
  ensureReusableContent: mocks.ensureReusableContent
}));
vi.mock('./local-api/ensure-site-setting', () => ({
  ensureSiteSetting: mocks.ensureSiteSetting
}));
vi.mock('./local-api/ensure-tag', () => ({ ensureTag: mocks.ensureTag }));
vi.mock('./local-api/ensure-tour', () => ({ ensureTour: mocks.ensureTour }));
vi.mock('./find-extra-documents', async () => ({
  ...(await vi.importActual<typeof import('./find-extra-documents')>(
    './find-extra-documents'
  )),
  findExtraDocuments: mocks.findExtraDocuments
}));
vi.mock('./resolve-rich-text', () => ({
  resolveRichText: async (_payload: Payload, block: unknown) => block
}));
vi.mock('@codeware/app-cms/util/content-templates', () => ({
  convertMarkdownToLexical: vi.fn(async () => ({}))
}));
// The real registry builds starter definitions, which this spec's mock of the
// content templates cannot serve
vi.mock('./showcases', () => ({
  showcaseFor: (slug: string) =>
    slug === 'showcase-tours'
      ? { slug, definition: { name: 'resor-site' }, tourCapacity: 4 }
      : undefined
}));
vi.mock('./remove-managed-documents', async () => ({
  ...(await vi.importActual<typeof import('./remove-managed-documents')>(
    './remove-managed-documents'
  )),
  removeRecreatedDocuments: mocks.removeRecreatedDocuments,
  refuseFormsWithSubmissions: mocks.refuseFormsWithSubmissions
}));

type Doc = Record<string, unknown> & { id: number };

/** What the fake database holds. Reset for every case. */
type World = {
  /** Documents `find` returns, by collection */
  found: Record<string, Array<Doc>>;
  /** Pages `findByID` returns, by id */
  pages: Record<number, Doc>;
  /** What `findByID` returns without fallback, the second locale, by id */
  translated: Record<number, Doc>;
  /** What `beginTransaction` hands out */
  transactionID: string | null;
  failMediaDelete: boolean;
};

const freshWorld = (): World => ({
  found: { tenants: [{ id: 1 }], 'site-settings': [] },
  pages: {},
  translated: {},
  transactionID: 'tx-1',
  failMediaDelete: false
});

let world = freshWorld();

const warn = vi.fn();

/** A Payload over `world`, writing every change to the shared log. */
const payload = {
  find: async ({ collection }: { collection: string }) => ({
    docs: world.found[collection] ?? []
  }),
  findByID: async ({
    id,
    fallbackLocale
  }: {
    id: number;
    fallbackLocale?: false;
  }) =>
    fallbackLocale === false
      ? (world.translated[id] ?? { id })
      : (world.pages[id] ?? null),
  count: async ({ collection }: { collection: string }) => ({
    totalDocs: (world.found[collection] ?? []).length
  }),
  update: async ({
    collection,
    id,
    data,
    locale
  }: {
    collection: string;
    id: number;
    data: Record<string, unknown>;
    locale?: string;
  }) => {
    log.push({ op: 'update', target: collection, id, data, locale });
    return { id };
  },
  delete: async ({
    collection,
    id,
    req
  }: {
    collection: string;
    id: number;
    req?: { transactionID?: string };
  }) => {
    if (collection === 'media' && world.failMediaDelete) {
      throw new Error('file is gone');
    }
    log.push({
      op: 'delete',
      target: collection,
      id,
      inTransaction: Boolean(req?.transactionID)
    });
    return { id };
  },
  db: {
    beginTransaction: async () => world.transactionID,
    commitTransaction: async () => {
      log.push({ op: 'commit' });
    },
    rollbackTransaction: async () => {
      log.push({ op: 'rollback' });
    }
  },
  logger: { warn },
  // Only what the translations walk: a page with a localized name and a
  // layout whose rows hold localized copy
  collections: {
    pages: {
      config: {
        fields: [
          { name: 'name', type: 'text', localized: true },
          { name: 'slug', type: 'text' },
          {
            name: 'layout',
            type: 'blocks',
            blocks: [],
            blockReferences: ['hero']
          }
        ]
      }
    }
  },
  config: {
    blocks: [
      {
        slug: 'hero',
        fields: [
          { name: 'heading', type: 'text', localized: true },
          { name: 'size', type: 'text' }
        ]
      }
    ]
  }
} as unknown as Payload;

/** The smallest definition the schema accepts: a name and one page. */
const definitionWith = (
  overrides: Record<string, unknown> = {}
): SiteDefinition =>
  ({
    name: 'acme',
    pages: [{ name: 'Home', slug: 'home', layout: [] }],
    ...overrides
  }) as unknown as SiteDefinition;

const pageNamed = (name: string, slug: string) => ({ name, slug, layout: [] });

const apply = (
  definition: SiteDefinition,
  options: Partial<Parameters<typeof applySiteDefinition>[2]> = {}
) =>
  applySiteDefinition(payload, definition, { tenantSlug: 'moon', ...options });

/** The ordered writes, as `op:target:id`, for assertions on sequence. */
const steps = () =>
  log.map(({ op, target, id }) =>
    [op, target, id].filter((part) => part !== undefined).join(':')
  );

const writes = (op: Entry['op'], target?: string) =>
  log.filter(
    (entry) => entry.op === op && (!target || entry.target === target)
  );

/** The context a helper was first called with. */
const contextOf = (mock: { mock: { calls: Array<Array<unknown>> } }) =>
  mock.mock.calls[0][2] as EnsureContext;

const dataOf = (mock: { mock: { calls: Array<Array<unknown>> } }) =>
  mock.mock.calls[0][1] as Record<string, unknown>;

const extra = (
  collection: string,
  identifier: string,
  id: number,
  owner: ExtraDocument['owner'] = 'this-definition'
): ExtraDocument => ({
  collection,
  identifier,
  id,
  managedBy: owner === 'nobody' ? null : 'acme',
  owner
});

beforeEach(() => {
  world = freshWorld();
  log.length = 0;
  ids.next = 100;
  vi.resetAllMocks();
});

describe('applySiteDefinition', () => {
  describe('transaction', () => {
    it('rolls back and reports a dry run by default', async () => {
      const report = await apply(definitionWith());

      expect(report.dryRun).toBe(true);
      expect(writes('rollback')).toHaveLength(1);
      expect(writes('commit')).toHaveLength(0);
    });

    it('commits with dryRun false and nothing unresolved', async () => {
      const report = await apply(definitionWith(), { dryRun: false });

      expect(report.dryRun).toBe(false);
      expect(report.unresolved).toEqual([]);
      expect(steps().at(-1)).toBe('commit');
      expect(writes('rollback')).toHaveLength(0);
    });

    it('rolls back an unresolved reference even with dryRun false', async () => {
      const report = await apply(
        definitionWith({
          siteSettings: { general: { landingPage: { lookupSlug: 'missing' } } }
        }),
        { dryRun: false }
      );

      expect(report.unresolved).toHaveLength(1);
      expect(report.dryRun).toBe(true);
      expect(writes('commit')).toHaveLength(0);
      expect(writes('rollback')).toHaveLength(1);
    });

    it('rolls back and rethrows when an ensure helper throws', async () => {
      mocks.ensurePage.mockRejectedValueOnce(new Error('boom'));

      await expect(apply(definitionWith(), { dryRun: false })).rejects.toThrow(
        'boom'
      );
      expect(writes('rollback')).toHaveLength(1);
      expect(writes('commit')).toHaveLength(0);
    });

    it('throws before writing when no transaction was started', async () => {
      world.transactionID = null;

      await expect(apply(definitionWith())).rejects.toThrow(
        'started no transaction'
      );
      expect(log).toEqual([]);
    });

    it('throws for an invalid definition', async () => {
      await expect(
        apply(
          definitionWith({
            pages: [{ name: 'Bad', slug: 'Not A Slug', layout: [] }]
          })
        )
      ).rejects.toThrow("Site definition 'acme' is not valid");
      expect(log).toEqual([]);
    });

    it('throws for an unknown tenant', async () => {
      world.found['tenants'] = [];

      await expect(apply(definitionWith())).rejects.toThrow(
        "No tenant with slug 'moon'"
      );
    });

    it('throws when two tenants share the slug', async () => {
      world.found['tenants'] = [{ id: 1 }, { id: 2 }];

      await expect(apply(definitionWith())).rejects.toThrow(
        "More than one tenant has the slug 'moon'"
      );
    });
  });

  describe('translations', () => {
    const page = {
      name: 'Home',
      slug: 'home',
      layout: [{ blockType: 'hero', heading: 'Hello', size: 'lg' }]
    };
    const translated = definitionWith({
      pages: [page],
      translations: {
        sv: {
          name: 'acme',
          pages: [
            {
              ...page,
              name: 'Hem',
              layout: [{ blockType: 'hero', heading: 'Hej', size: 'lg' }]
            }
          ]
        }
      }
    });
    // The page as the main locale stored it, its row with an id of its own
    const stored = (id: number) => ({
      id,
      name: 'Home',
      slug: 'home',
      layout: [{ id: 'row-1', blockType: 'hero', heading: 'Hello', size: 'lg' }]
    });
    const svUpdates = () =>
      writes('update').filter(({ locale }) => locale === 'sv');

    beforeEach(() => {
      world.found['tenants'] = [{ id: 1, supportedLocales: ['en', 'sv'] }];
    });

    it('writes nothing and reports nothing without translations', async () => {
      const report = await apply(definitionWith());

      expect(report.translations).toEqual([]);
      expect(svUpdates()).toEqual([]);
    });

    it('writes only the copy into the rows the main locale created', async () => {
      world.pages[101] = stored(101);

      const report = await apply(translated);

      expect(svUpdates()).toEqual([
        expect.objectContaining({
          target: 'pages',
          id: 101,
          data: {
            name: 'Hem',
            // Sent as stored, or `formatSlug` would rebuild it from 'Hem'
            slug: 'home',
            layout: [
              { id: 'row-1', blockType: 'hero', heading: 'Hej', size: 'lg' }
            ]
          }
        })
      ]);
      expect(report.translations).toEqual([
        {
          locale: 'sv',
          collection: 'pages',
          identifier: 'home',
          action: 'written'
        }
      ]);
    });

    it('keeps the copy an editor wrote in a page that already existed', async () => {
      mocks.ensurePage.mockResolvedValueOnce(42);
      world.pages[42] = stored(42);
      world.translated[42] = { id: 42, name: 'Vår startsida' };

      const report = await apply(translated);

      expect(svUpdates()).toEqual([]);
      expect(report.translations).toEqual([
        expect.objectContaining({ identifier: 'home', action: 'kept' })
      ]);
    });

    it('fills a page that already existed while its locale is empty', async () => {
      mocks.ensurePage.mockResolvedValueOnce(42);
      world.pages[42] = stored(42);
      world.translated[42] = {
        id: 42,
        name: null,
        layout: [{ id: 'row-1', blockType: 'hero', heading: null }]
      };

      const report = await apply(translated);

      expect(svUpdates()).toHaveLength(1);
      expect(report.translations).toEqual([
        expect.objectContaining({ identifier: 'home', action: 'written' })
      ]);
    });

    it('skips a page that already existed when its main locale copy changed', async () => {
      mocks.ensurePage.mockResolvedValueOnce(42);
      world.pages[42] = {
        ...stored(42),
        layout: [
          { id: 'row-1', blockType: 'hero', heading: 'Welcome', size: 'lg' }
        ]
      };
      world.translated[42] = { id: 42, name: null };

      const report = await apply(translated);

      expect(svUpdates()).toEqual([]);
      expect(report.translations).toEqual([
        {
          locale: 'sv',
          collection: 'pages',
          identifier: 'home',
          action: 'skipped',
          reason: 'its copy in the main locale has changed since'
        }
      ]);
    });

    it('skips a locale the tenant does not support', async () => {
      world.found['tenants'] = [{ id: 1, supportedLocales: ['en'] }];

      const report = await apply(translated);

      expect(svUpdates()).toEqual([]);
      expect(report.translations).toEqual([
        {
          locale: 'sv',
          collection: 'tenants',
          identifier: 'moon',
          action: 'skipped',
          reason: 'the tenant does not support it'
        }
      ]);
    });

    it('skips the locale the definition is written in', async () => {
      const report = await apply(translated, { locale: 'sv' as never });

      expect(report.translations).toEqual([
        expect.objectContaining({
          action: 'skipped',
          reason: 'it is the locale the definition is written in'
        })
      ]);
    });
  });

  describe('locale', () => {
    const withSettings = definitionWith({
      tags: [{ name: 'News', slug: 'news' }],
      siteSettings: { general: { landingPage: { lookupSlug: 'home' } } }
    });

    it('falls back to the first supported locale when no settings row exists', async () => {
      world.found['tenants'] = [{ id: 1, supportedLocales: ['sv'] }];

      await apply(withSettings);

      expect(contextOf(mocks.ensureTag).locale).toBe('sv');
      expect(dataOf(mocks.ensureSiteSetting)['general']).toMatchObject({
        defaultLocale: 'sv'
      });
    });

    it("prefers the settings' default locale over the supported locales", async () => {
      world.found['tenants'] = [{ id: 1, supportedLocales: ['sv'] }];
      world.found['site-settings'] = [
        { id: 5, general: { defaultLocale: 'de' } }
      ];

      await apply(withSettings);

      expect(contextOf(mocks.ensureTag).locale).toBe('de');
    });

    it('prefers an explicit locale over both', async () => {
      world.found['tenants'] = [{ id: 1, supportedLocales: ['sv'] }];
      world.found['site-settings'] = [
        { id: 5, general: { defaultLocale: 'de' } }
      ];

      await apply(withSettings, { locale: 'fr' as never });

      expect(contextOf(mocks.ensureTag).locale).toBe('fr');
      expect(dataOf(mocks.ensureSiteSetting)['general']).toMatchObject({
        defaultLocale: 'fr'
      });
    });

    it('uses en when nothing says otherwise', async () => {
      await apply(withSettings);

      expect(contextOf(mocks.ensureTag).locale).toBe('en');
    });

    it('lets the definition state its own default locale for the settings', async () => {
      await apply(
        definitionWith({
          siteSettings: {
            general: {
              landingPage: { lookupSlug: 'home' },
              defaultLocale: 'sv'
            }
          }
        })
      );

      expect(dataOf(mocks.ensureSiteSetting)['general']).toMatchObject({
        defaultLocale: 'sv'
      });
    });
  });

  describe('owned and plain context', () => {
    const definition = definitionWith({
      tags: [{ name: 'News', slug: 'news' }],
      navigation: [{ reference: { relationTo: 'pages', lookupSlug: 'home' } }],
      siteSettings: { general: { landingPage: { lookupSlug: 'home' } } }
    });

    it('stamps owned collections with the definition name', async () => {
      await apply(definition);

      expect(contextOf(mocks.ensureTag)).toMatchObject({ managedBy: 'acme' });
      expect(contextOf(mocks.ensurePage)).toMatchObject({ managedBy: 'acme' });
    });

    it('gives navigation and site settings no owner and no definitionWins without fresh', async () => {
      await apply(definition);

      for (const mock of [mocks.ensureNavigation, mocks.ensureSiteSetting]) {
        expect(contextOf(mock)).not.toHaveProperty('managedBy');
        expect(contextOf(mock)).toMatchObject({ definitionWins: false });
      }
    });

    it('lets the definition win for navigation and site settings when fresh', async () => {
      await apply(definition, { fresh: true });

      for (const mock of [mocks.ensureNavigation, mocks.ensureSiteSetting]) {
        expect(contextOf(mock)).not.toHaveProperty('managedBy');
        expect(contextOf(mock)).toMatchObject({ definitionWins: true });
      }
    });
  });

  describe('bundled media', () => {
    const filePathOf = () =>
      (mocks.ensureMedia.mock.calls.at(-1)?.[1] as { filePath?: string })
        ?.filePath;

    it('finds a stock photo in the stock folder, under the media url when one is given', async () => {
      await apply(
        definitionWith({
          media: [{ filename: 'stock-hut-1.jpg', alt: 'A hut' }]
        }),
        { mediaBaseUrl: 'https://seed.example/data' }
      );

      expect(filePathOf()).toBe(
        bundledStockMediaPath('stock-hut-1.jpg', 'https://seed.example/data')
      );
    });

    it('finds a stock photo on disk without a media url', async () => {
      await apply(
        definitionWith({
          media: [{ filename: 'stock-hut-1.jpg', alt: 'A hut' }]
        })
      );

      expect(filePathOf()).toBe(bundledStockMediaPath('stock-hut-1.jpg'));
    });
  });

  describe('tour hero image', () => {
    const withTour = (overrides: Record<string, unknown> = {}) =>
      definitionWith({
        tours: [
          {
            title: 'Coast',
            slug: 'coast',
            heroImage: { lookupFilename: 'stock-hut-1.jpg' },
            content: ''
          }
        ],
        ...overrides
      });

    it("takes the definition's own media before the stock library", async () => {
      mocks.ensureMedia.mockResolvedValue(6);
      world.found['stock-media'] = [{ id: 7 }];

      const report = await apply(
        withTour({ media: [{ filename: 'stock-hut-1.jpg', alt: 'A hut' }] })
      );

      expect(report.unresolved).toEqual([]);
      expect(dataOf(mocks.ensureTour)).toMatchObject({
        heroImage: { relationTo: 'media', value: 6 }
      });
    });

    it('falls back to the stock library', async () => {
      world.found['stock-media'] = [{ id: 7 }];

      const report = await apply(withTour());

      expect(report.unresolved).toEqual([]);
      expect(dataOf(mocks.ensureTour)).toMatchObject({
        heroImage: { relationTo: 'stock-media', value: 7 }
      });
    });

    it('reports a file found in neither as unresolved', async () => {
      const report = await apply(withTour());

      expect(report.unresolved).toEqual([
        { blockType: 'tour', field: 'heroImage', lookup: 'stock-hut-1.jpg' }
      ]);
      expect(mocks.ensureTour).not.toHaveBeenCalled();
    });
  });

  describe('fresh reuse', () => {
    it('reports only recreated documents found existing as kept', async () => {
      mocks.ensureTag.mockResolvedValue(5);
      mocks.ensureMedia.mockResolvedValue(6);
      mocks.ensurePage.mockResolvedValue(7);

      const report = await apply(
        definitionWith({
          tags: [{ name: 'News', slug: 'news' }],
          media: [{ filename: 'a.png', filePath: '/a.png', alt: 'A' }]
        }),
        { fresh: true }
      );

      expect(report.outcomes.map((o) => `${o.collection}:${o.action}`)).toEqual(
        expect.arrayContaining(['tags:existed', 'media:existed'])
      );
      // A page this definition did not create cannot be replaced, so it is kept
      expect(report.kept).toEqual([
        expect.objectContaining({
          collection: 'pages',
          identifier: 'home',
          action: 'existed'
        })
      ]);
    });

    it('reports nothing as kept without fresh', async () => {
      mocks.ensurePage.mockResolvedValue(7);

      const report = await apply(definitionWith());

      expect(report.kept).toEqual([]);
    });

    it('leaves the handed-over landing page out of the removal', async () => {
      world.found['site-settings'] = [{ id: 5, general: { landingPage: 9 } }];
      world.pages[9] = { id: 9, slug: 'home', managedBy: 'acme' };

      await apply(definitionWith(), { fresh: true });

      expect(mocks.removeRecreatedDocuments.mock.calls[0][3]).toEqual({
        transactionID: 'tx-1',
        exceptPages: [9]
      });
    });

    it('reports the kept landing page as updated, not existed', async () => {
      world.found['site-settings'] = [{ id: 5, general: { landingPage: 9 } }];
      world.pages[9] = { id: 9, slug: 'home', managedBy: 'acme' };

      const report = await apply(definitionWith(), { fresh: true });

      // Rewritten in place, so the plan must count it as work to do
      expect(report.outcomes).toContainEqual(
        expect.objectContaining({
          collection: 'pages',
          identifier: 'home',
          action: 'updated'
        })
      );
    });

    it('excepts no page when there is no handover', async () => {
      await apply(definitionWith(), { fresh: true });

      expect(mocks.removeRecreatedDocuments.mock.calls[0][3]).toEqual({
        transactionID: 'tx-1',
        exceptPages: []
      });
    });

    describe('dropped documents', () => {
      const tag = extra('tags', 'old', 21);
      const file = extra('media', 'old.png', 22);

      beforeEach(() => {
        mocks.findExtraDocuments.mockResolvedValue([
          tag,
          file,
          // Not this definition's, and a recreated collection: neither is removed here
          extra('tags', 'theirs', 23, 'another-definition'),
          extra('pages', 'gone', 24)
        ]);
      });

      const removedTag = { collection: 'tags', identifier: 'old', id: 21 };
      const removedFile = {
        collection: 'media',
        identifier: 'old.png',
        id: 22
      };

      it('deletes dropped non-media inside the transaction and media after the commit', async () => {
        const report = await apply(definitionWith(), {
          fresh: true,
          dryRun: false
        });

        const order = steps();
        expect(order).toContain('delete:tags:21');
        expect(order.indexOf('delete:tags:21')).toBeLessThan(
          order.indexOf('commit')
        );
        expect(order.indexOf('delete:media:22')).toBeGreaterThan(
          order.indexOf('commit')
        );
        expect(order).not.toContain('delete:tags:23');
        expect(order).not.toContain('delete:pages:24');
        expect(
          writes('delete', 'media').map(({ inTransaction }) => inTransaction)
        ).toEqual([false]);
        expect(report.removed).toEqual([removedTag, removedFile]);
      });

      it('deletes no media on a dry run but still reports it', async () => {
        const report = await apply(definitionWith(), { fresh: true });

        expect(writes('delete', 'media')).toHaveLength(0);
        // Rolled back with everything else
        expect(steps()).toContain('delete:tags:21');
        expect(report.removed).toEqual([removedTag, removedFile]);
      });

      it('logs a warning instead of throwing when a media delete fails', async () => {
        world.failMediaDelete = true;

        const report = await apply(definitionWith(), {
          fresh: true,
          dryRun: false
        });

        expect(warn).toHaveBeenCalledWith(expect.stringContaining('old.png'));
        expect(report.removed).toEqual([removedTag]);
        expect(report.dryRun).toBe(false);
      });
    });
  });

  describe('seo meta', () => {
    const meta = { title: 'Home', description: 'Welcome' };
    const withMeta = () =>
      definitionWith({
        pages: [{ name: 'Home', slug: 'home', layout: [], meta }]
      });

    it('hands a page its meta, and reports it as written', async () => {
      const report = await apply(withMeta());

      expect(dataOf(mocks.ensurePage)).toMatchObject({ meta });
      expect(report.outcomes).toContainEqual({
        collection: 'pages',
        identifier: 'home',
        action: 'created',
        meta: { stated: meta }
      });
    });

    it('hands a post its meta too', async () => {
      await apply(
        definitionWith({
          posts: [{ title: 'Hi', slug: 'hi', content: '', meta }]
        })
      );

      expect(dataOf(mocks.ensurePost)).toMatchObject({ meta });
    });

    it('leaves meta out when the definition states none', async () => {
      const report = await apply(definitionWith());

      expect(dataOf(mocks.ensurePage).meta).toBeUndefined();
      expect(report.outcomes[0]).not.toHaveProperty('meta');
    });

    it('reports a page that exists with other meta, without overwriting it', async () => {
      mocks.ensurePage.mockResolvedValue(7);
      world.pages[7] = {
        id: 7,
        name: 'Home',
        layout: [],
        meta: { title: 'Old', description: 'Welcome' }
      };

      const report = await apply(withMeta());

      expect(report.outcomes).toContainEqual({
        collection: 'pages',
        identifier: 'home',
        action: 'existed',
        drift: 'unrecorded',
        meta: {
          stated: meta,
          current: { title: 'Old', description: 'Welcome' }
        }
      });
    });

    it('says nothing about a page that exists with the same meta', async () => {
      mocks.ensurePage.mockResolvedValue(7);
      world.pages[7] = { id: 7, meta };

      const report = await apply(withMeta());

      expect(report.outcomes[0]).not.toHaveProperty('meta');
    });
  });

  describe('content drift', () => {
    const privacy = (text: string) => [
      { blockType: 'content', columns: [{ richText: { markdown: text } }] }
    ];
    const withPrivacy = () =>
      definitionWith({
        pages: [
          { name: 'Privacy', slug: 'privacy', layout: privacy('We use Brevo') }
        ]
      });

    it('reports a page that exists with other content, without overwriting it', async () => {
      mocks.ensurePage.mockResolvedValue(7);
      world.pages[7] = {
        id: 7,
        name: 'Privacy',
        layout: privacy('We use SendGrid')
      };

      const report = await apply(withPrivacy());

      expect(report.outcomes).toContainEqual({
        collection: 'pages',
        identifier: 'privacy',
        action: 'existed',
        drift: 'unrecorded',
        content: {
          changes: [
            {
              field: 'layout',
              index: 0,
              blockType: 'content',
              change: 'changed',
              excerpt: 'We use Brevo'
            }
          ]
        }
      });
      expect(log.some(({ op }) => op === 'update')).toBe(false);
    });

    describe('drift', () => {
      const stamped = '2026-12-01T10:00:00.000Z';
      const page = (record: Record<string, unknown>) => {
        mocks.ensurePage.mockResolvedValue(7);
        world.pages[7] = {
          id: 7,
          name: 'Privacy',
          layout: privacy('We use SendGrid'),
          managedBy: 'acme',
          appliedAt: stamped,
          updatedAt: stamped,
          ...record
        };
      };
      const updates = () => writes('update', 'pages');

      it('updates in place a page nobody has saved since an apply wrote it', async () => {
        page({});

        const report = await apply(withPrivacy());

        expect(report.outcomes[0]).toMatchObject({
          action: 'updated',
          drift: 'follows',
          content: { changes: [expect.objectContaining({ field: 'layout' })] }
        });
        expect(updates()).toHaveLength(1);
        expect(updates()[0]).toMatchObject({
          id: 7,
          data: { name: 'Privacy', slug: 'privacy', _status: 'published' }
        });
        expect(updates()[0].data).not.toHaveProperty('managedBy');
        expect(mocks.stampApplied).toHaveBeenCalledWith(
          payload,
          'pages',
          7,
          'tx-1'
        );
      });

      it('stamps after the translations are written', async () => {
        const home = { name: 'Home', slug: 'home', layout: [] };
        world.found['tenants'] = [{ id: 1, supportedLocales: ['en', 'sv'] }];
        world.pages[101] = { id: 101, ...home };
        mocks.stampApplied.mockImplementation(async () => {
          log.push({ op: 'update', target: 'stamp' });
        });

        await apply(
          definitionWith({
            pages: [home],
            translations: {
              sv: { name: 'acme', pages: [{ ...home, name: 'Hem' }] }
            }
          })
        );

        const order = steps().filter((step) => step.startsWith('update'));
        expect(order).toEqual(['update:pages:101', 'update:stamp']);
      });

      it('leaves a page saved in the admin since', async () => {
        page({ updatedAt: '2026-12-02T08:00:00.000Z' });

        const report = await apply(withPrivacy());

        expect(report.outcomes[0]).toMatchObject({
          action: 'existed',
          drift: 'edited'
        });
        expect(updates()).toHaveLength(0);
        expect(mocks.stampApplied).not.toHaveBeenCalled();
      });

      it('leaves a page holding an unpublished draft', async () => {
        page({});
        mocks.hasPendingDraft.mockResolvedValue(true);

        const report = await apply(withPrivacy());

        expect(report.outcomes[0]).toMatchObject({
          action: 'existed',
          drift: 'edited'
        });
        expect(updates()).toHaveLength(0);
      });

      it.each([
        ['no stamp', { appliedAt: null }],
        ['another creator', { managedBy: null }]
      ])('leaves a page with %s as unrecorded', async (_case, record) => {
        page(record);

        const report = await apply(withPrivacy());

        expect(report.outcomes[0]).toMatchObject({
          action: 'existed',
          drift: 'unrecorded'
        });
        expect(updates()).toHaveLength(0);
      });

      it('updates an unrecorded page that update names, without claiming it', async () => {
        page({ managedBy: null, appliedAt: null });

        const report = await apply(withPrivacy(), {
          update: ['pages/privacy']
        });

        expect(report.outcomes[0]).toMatchObject({
          action: 'updated',
          drift: 'forced'
        });
        expect(updates()).toHaveLength(1);
        expect(updates()[0].data).not.toHaveProperty('managedBy');
        expect(mocks.stampApplied).toHaveBeenCalledWith(
          payload,
          'pages',
          7,
          'tx-1'
        );
      });

      it('overwrites a page update names even when the compared fields match', async () => {
        page({ layout: privacy('We use Brevo'), managedBy: null });

        const report = await apply(withPrivacy(), {
          update: ['pages/privacy']
        });

        expect(report.outcomes[0]).toMatchObject({
          action: 'updated',
          drift: 'forced'
        });
        expect(updates()).toHaveLength(1);
      });

      it('updates a post the same way', async () => {
        mocks.ensurePost.mockResolvedValue(8);
        world.pages[8] = {
          id: 8,
          title: 'Old title',
          content: {},
          managedBy: 'acme',
          appliedAt: stamped,
          updatedAt: stamped
        };

        const report = await apply(
          definitionWith({
            posts: [{ title: 'News', slug: 'news', content: 'Hello' }]
          })
        );

        expect(report.outcomes.find((o) => o.collection === 'posts')).toEqual(
          expect.objectContaining({ action: 'updated', drift: 'follows' })
        );
        expect(writes('update', 'posts')[0]).toMatchObject({
          id: 8,
          data: { title: 'News', slug: 'news', _status: 'published' }
        });
      });

      it('never stamps an unstamped page of its own only for matching', async () => {
        page({
          layout: privacy('We use Brevo'),
          appliedAt: null
        });

        const report = await apply(withPrivacy());

        expect(report.outcomes[0]).toMatchObject({ action: 'existed' });
        expect(report.outcomes[0]).not.toHaveProperty('drift');
        expect(updates()).toHaveLength(0);
        expect(mocks.stampApplied).not.toHaveBeenCalled();
      });

      it('does not stamp a matching page another creator made', async () => {
        page({
          layout: privacy('We use Brevo'),
          managedBy: null,
          appliedAt: null
        });

        await apply(withPrivacy());

        expect(mocks.stampApplied).not.toHaveBeenCalled();
      });

      it('stamps a page it creates', async () => {
        await apply(withPrivacy());

        expect(mocks.stampApplied).toHaveBeenCalledWith(
          payload,
          'pages',
          101,
          'tx-1'
        );
      });

      it('refuses an update entry that names nothing in the definition, before a transaction', async () => {
        const begin = vi.spyOn(payload.db, 'beginTransaction');

        await expect(
          apply(withPrivacy(), { update: ['pages/privcy', 'privacy'] })
        ).rejects.toThrow(/pages\/privcy, privacy/);
        expect(begin).not.toHaveBeenCalled();
      });
    });

    it('says nothing about a page that exists with the same content', async () => {
      mocks.ensurePage.mockResolvedValue(7);
      world.pages[7] = {
        id: 7,
        name: 'Privacy',
        layout: [{ id: 'a1', blockName: null, ...privacy('We use Brevo')[0] }]
      };

      const report = await apply(withPrivacy());

      expect(report.outcomes[0]).not.toHaveProperty('content');
    });

    it('never compares a page it created', async () => {
      const report = await apply(withPrivacy());

      expect(report.outcomes[0]).toMatchObject({ action: 'created' });
      expect(report.outcomes[0]).not.toHaveProperty('content');
    });
  });

  describe('navigation', () => {
    const home = { reference: { relationTo: 'pages', lookupSlug: 'home' } };

    beforeEach(() => {
      mocks.ensurePage.mockResolvedValue({ id: 7 });
    });

    it('resolves a link to its page and keeps the document label by default', async () => {
      await apply(definitionWith({ navigation: [home] }));

      expect(dataOf(mocks.ensureNavigation)).toMatchObject({
        tenant: 1,
        items: [
          {
            reference: { relationTo: 'pages', value: 7 },
            labelSource: 'document',
            customLabel: null
          }
        ]
      });
    });

    it('sets a custom label source when the link states a label', async () => {
      await apply(
        definitionWith({ navigation: [{ ...home, label: 'Start' }] })
      );

      expect(dataOf(mocks.ensureNavigation)).toMatchObject({
        items: [
          {
            reference: { relationTo: 'pages', value: 7 },
            labelSource: 'custom',
            customLabel: 'Start'
          }
        ]
      });
    });

    it('resolves the children of a group', async () => {
      await apply(
        definitionWith({
          navigation: [{ label: 'More', children: [{ ...home, label: 'Hi' }] }]
        })
      );

      expect(dataOf(mocks.ensureNavigation)).toMatchObject({
        items: [
          {
            label: 'More',
            children: [
              {
                reference: { relationTo: 'pages', value: 7 },
                labelSource: 'custom'
              }
            ]
          }
        ]
      });
    });

    // A dangling link, and a group whose children all dangle, cannot be
    // reached: the schema refuses any link to a page or post the definition
    // does not state, and every stated page and post is in the lookup by then.
  });

  describe('site settings', () => {
    it('resolves the landing, privacy and terms pages and custom themes to ids', async () => {
      const idBySlug: Record<string, number> = {
        home: 11,
        privacy: 12,
        terms: 13
      };
      mocks.ensurePage.mockImplementation(async (_p, data) => ({
        id: idBySlug[data['slug'] as string]
      }));
      mocks.ensureCustomTheme.mockResolvedValue({ id: 31 });

      const report = await apply(
        definitionWith({
          pages: [
            pageNamed('Home', 'home'),
            pageNamed('Privacy', 'privacy'),
            pageNamed('Terms', 'terms')
          ],
          customThemes: [{ name: 'Dusk', slug: 'dusk', recipe: {} }],
          siteSettings: {
            general: {
              landingPage: { lookupSlug: 'home' },
              customThemes: [{ lookupSlug: 'dusk' }]
            },
            legal: {
              privacyPage: { lookupSlug: 'privacy' },
              termsPage: { lookupSlug: 'terms' }
            }
          }
        })
      );

      expect(report.unresolved).toEqual([]);
      expect(dataOf(mocks.ensureSiteSetting)).toMatchObject({
        general: { landingPage: 11, customThemes: [31] },
        legal: { privacyPage: 12, termsPage: 13 },
        tenant: 1
      });
    });

    it('reports a slug that names no page as unresolved', async () => {
      const report = await apply(
        definitionWith({
          siteSettings: {
            general: { landingPage: { lookupSlug: 'nowhere' } },
            legal: { termsPage: { lookupSlug: 'nothing' } }
          }
        })
      );

      expect(report.unresolved).toEqual([
        {
          blockType: 'site-settings',
          field: 'landingPage',
          lookup: 'nowhere'
        },
        { blockType: 'site-settings', field: 'termsPage', lookup: 'nothing' }
      ]);
    });

    it('gives a new workspace default settings pointing at home when none are stated', async () => {
      mocks.ensurePage.mockResolvedValue({ id: 7 });

      await apply(definitionWith());

      expect(dataOf(mocks.ensureSiteSetting)).toMatchObject({
        general: { landingPage: 7, defaultLocale: 'en' },
        tenant: 1
      });
    });

    it('reports a missing home page as unresolved when defaults are needed', async () => {
      const report = await apply(
        definitionWith({ pages: [pageNamed('About', 'about')] })
      );

      expect(report.unresolved).toEqual([
        {
          blockType: 'site-settings',
          field: 'general.landingPage',
          lookup: 'home'
        }
      ]);
      expect(mocks.ensureSiteSetting).not.toHaveBeenCalled();
    });

    it('leaves an existing settings row alone when none are stated', async () => {
      world.found['site-settings'] = [{ id: 5 }];

      const report = await apply(definitionWith());

      expect(mocks.ensureSiteSetting).not.toHaveBeenCalled();
      expect(report.unresolved).toEqual([]);
    });
  });

  describe('landing page handover', () => {
    beforeEach(() => {
      world.found['tenants'] = [{ id: 1, supportedLocales: ['sv'] }];
      world.found['site-settings'] = [
        { id: 5, general: { landingPage: 9, defaultLocale: 'sv' } }
      ];
    });

    it('renames the old landing page, then deletes it once the settings point at the new one', async () => {
      world.pages[9] = { id: 9, slug: 'home', managedBy: 'acme' };

      const report = await apply(
        definitionWith({
          siteSettings: { general: { landingPage: { lookupSlug: 'home' } } }
        }),
        { fresh: true, dryRun: false }
      );

      expect(writes('update', 'pages')).toEqual([
        {
          op: 'update',
          target: 'pages',
          id: 9,
          data: { slug: 'home--replaced-by-fresh-apply' },
          locale: 'sv'
        }
      ]);
      expect(mocks.ensurePage).toHaveBeenCalledTimes(1);

      const order = steps();
      expect(order.indexOf('update:pages:9')).toBeLessThan(
        order.indexOf('ensure:ensureSiteSetting')
      );
      expect(order.indexOf('ensure:ensureSiteSetting')).toBeLessThan(
        order.indexOf('delete:pages:9')
      );
      expect(order.indexOf('delete:pages:9')).toBeLessThan(
        order.indexOf('commit')
      );
      expect(report.removed).toEqual([
        { collection: 'pages', identifier: 'home', id: 9 }
      ]);
    });

    it('updates the kept landing page with the definition content when none is named', async () => {
      world.pages[9] = { id: 9, slug: 'home', managedBy: 'acme' };

      const report = await apply(
        definitionWith({
          pages: [pageNamed('Start', 'home'), pageNamed('About', 'about')]
        }),
        { fresh: true, dryRun: false }
      );

      expect(writes('update', 'pages')).toEqual([
        {
          op: 'update',
          target: 'pages',
          id: 9,
          data: {
            header: undefined,
            layout: [],
            name: 'Start',
            visibility: 'public'
          },
          locale: 'sv'
        }
      ]);
      expect(mocks.ensurePage).toHaveBeenCalledTimes(1);
      expect(dataOf(mocks.ensurePage)).toMatchObject({ slug: 'about' });
      expect(writes('delete', 'pages')).toHaveLength(0);
      expect(report.removed).toEqual([]);
      // Refreshed in place: kept rather than recreated, and reported as an
      // update so the plan counts it as work
      expect(report.kept).toEqual([
        { collection: 'pages', identifier: 'home', action: 'updated' }
      ]);
      // Its own write, so a later change to the definition follows it
      expect(mocks.stampApplied).toHaveBeenCalledWith(
        payload,
        'pages',
        9,
        'tx-1'
      );
    });

    it('does not touch a landing page this definition did not create', async () => {
      world.pages[9] = { id: 9, slug: 'home', managedBy: 'other' };

      const report = await apply(
        definitionWith({
          siteSettings: { general: { landingPage: { lookupSlug: 'home' } } }
        }),
        { fresh: true, dryRun: false }
      );

      expect(writes('update')).toHaveLength(0);
      expect(writes('delete', 'pages')).toHaveLength(0);
      expect(report.removed).toEqual([]);
      expect(mocks.ensurePage).toHaveBeenCalledTimes(1);
    });
  });

  describe('showcase reset', () => {
    const landing = {
      siteSettings: { general: { landingPage: { lookupSlug: 'home' } } }
    };
    const showcaseDefinition = (overrides: Record<string, unknown> = {}) =>
      definitionWith({ name: 'resor-site', ...landing, ...overrides });

    const reset = (
      definition: SiteDefinition = showcaseDefinition(),
      options: Partial<Parameters<typeof applySiteDefinition>[2]> = {}
    ) =>
      apply(definition, {
        tenantSlug: 'showcase-tours',
        reset: true,
        ...options
      });

    beforeEach(() => {
      world.found['tenants'] = [{ id: 1, showcase: true }];
    });

    describe('refusals', () => {
      const refused = async (
        definition: SiteDefinition,
        tenantSlug: string,
        reason: string
      ) => {
        const begin = vi.spyOn(payload.db, 'beginTransaction');

        await expect(
          apply(definition, { tenantSlug, reset: true, dryRun: false })
        ).rejects.toThrow(reason);

        expect(log).toEqual([]);
        expect(begin).not.toHaveBeenCalled();
        begin.mockRestore();
      };

      it('refuses a slug that is not in the registry', async () => {
        await refused(
          showcaseDefinition(),
          'moon',
          'not in the showcase registry'
        );
      });

      it('refuses a tenant that is not flagged as a showcase', async () => {
        world.found['tenants'] = [{ id: 1 }];

        await refused(
          showcaseDefinition(),
          'showcase-tours',
          'not flagged as a showcase'
        );
      });

      it('refuses a definition that is not the registry one', async () => {
        await refused(
          showcaseDefinition({ name: 'something-else' }),
          'showcase-tours',
          "not the registry's definition"
        );
      });

      it('refuses a definition that names no landing page', async () => {
        await refused(
          definitionWith({ name: 'resor-site' }),
          'showcase-tours',
          'names no landing page'
        );
      });
    });

    it('applies fresh and reports a reset', async () => {
      const report = await reset();

      expect(report.fresh).toBe(true);
      expect(report.reset).toBe(true);
    });

    it('removes in its own pass, not through the fresh removal', async () => {
      await reset();

      expect(mocks.removeRecreatedDocuments).not.toHaveBeenCalled();
    });

    describe('tour capacity', () => {
      const withTour = (name = 'resor-site') =>
        showcaseDefinition({
          name,
          tours: [
            {
              title: 'Coast',
              slug: 'coast',
              heroImage: { lookupFilename: 'stock-coast.jpg' },
              content: ''
            }
          ]
        });

      beforeEach(() => {
        world.found['stock-media'] = [{ id: 7 }];
      });

      it("gives a showcase's tours the registry's capacity", async () => {
        await reset(withTour());

        expect(dataOf(mocks.ensureTour)).toMatchObject({ maxCustomers: 4 });
      });

      it('gives them the capacity on an apply without a reset', async () => {
        await apply(withTour(), { tenantSlug: 'showcase-tours' });

        expect(dataOf(mocks.ensureTour)).toMatchObject({ maxCustomers: 4 });
      });

      it('leaves capacity out for a registration of interest', async () => {
        const definition = withTour();
        definition.tours = definition.tours?.map((tour) => ({
          ...tour,
          intent: 'interest' as const
        }));

        await reset(definition);

        expect(dataOf(mocks.ensureTour)).not.toHaveProperty('maxCustomers');
      });

      it('leaves capacity out for another definition', async () => {
        await apply(withTour('something-else'), {
          tenantSlug: 'showcase-tours'
        });

        expect(dataOf(mocks.ensureTour)).not.toHaveProperty('maxCustomers');
      });
    });

    it('still removes through the fresh removal without a reset', async () => {
      await apply(showcaseDefinition(), {
        tenantSlug: 'showcase-tours',
        fresh: true
      });

      expect(mocks.removeRecreatedDocuments).toHaveBeenCalledTimes(1);
    });

    describe('one pass', () => {
      beforeEach(() => {
        world.found['tour-signups'] = [{ id: 11, email: 'a@example.com' }];
        world.found['form-submissions'] = [{ id: 12 }];
        world.found['tours'] = [
          { id: 13, slug: 'fjord', managedBy: 'resor-site' },
          { id: 20, slug: 'visitor-tour', managedBy: null }
        ];
        world.found['places'] = [{ id: 14, name: 'Bergen' }];
        world.found['pages'] = [
          { id: 15, slug: 'owned-page', managedBy: 'resor-site' },
          { id: 16, slug: 'visitor-page', managedBy: null },
          { id: 17, slug: 'foreign-page', managedBy: 'other' }
        ];
        world.found['forms'] = [
          { id: 21, title: 'owned-form', managedBy: 'resor-site' },
          { id: 22, title: 'visitor-form', managedBy: null }
        ];
        world.found['tags'] = [
          { id: 18, slug: 'kept-tag', managedBy: 'resor-site' },
          { id: 19, slug: 'visitor-tag', managedBy: null }
        ];
      });

      it('deletes in the reset order, a visitor first within a collection, all before the apply', async () => {
        await reset();

        const deletes = steps().filter((step) => step.startsWith('delete:'));
        expect(deletes).toEqual([
          'delete:tour-signups:11',
          'delete:form-submissions:12',
          'delete:tours:20',
          'delete:tours:13',
          'delete:places:14',
          'delete:pages:16',
          'delete:pages:17',
          'delete:pages:15',
          'delete:forms:22',
          'delete:forms:21',
          'delete:tags:19'
        ]);
        expect(writes('delete').every((entry) => entry.inTransaction)).toBe(
          true
        );

        const order = steps();
        const firstEnsure = order.findIndex((step) =>
          step.startsWith('ensure:')
        );
        expect(order.lastIndexOf('delete:tags:19')).toBeLessThan(firstEnsure);
      });

      it('deletes a submission before any form, owned or not', async () => {
        await reset();

        const order = steps();
        const submission = order.indexOf('delete:form-submissions:12');
        expect(submission).toBeGreaterThan(-1);
        expect(submission).toBeLessThan(order.indexOf('delete:forms:22'));
        expect(submission).toBeLessThan(order.indexOf('delete:forms:21'));
      });

      it('deletes what the definition recreates, and keeps what it reuses', async () => {
        await reset();

        expect(writes('delete', 'pages').map((entry) => entry.id)).toContain(
          15
        );
        expect(writes('delete', 'tags').map((entry) => entry.id)).toEqual([19]);
      });

      it('reports the definition own as removed and the rest as visitor removed', async () => {
        const report = await reset();

        expect(report.removed).toEqual([
          { collection: 'tours', identifier: 'fjord', id: 13 },
          { collection: 'pages', identifier: 'owned-page', id: 15 },
          { collection: 'forms', identifier: 'owned-form', id: 21 }
        ]);
        expect(report.visitorRemoved).toEqual([
          { collection: 'tour-signups', identifier: '#11', id: 11 },
          { collection: 'form-submissions', identifier: '#12', id: 12 },
          { collection: 'tours', identifier: 'visitor-tour', id: 20 },
          { collection: 'places', identifier: 'Bergen', id: 14 },
          { collection: 'pages', identifier: 'visitor-page', id: 16 },
          { collection: 'pages', identifier: 'foreign-page', id: 17 },
          { collection: 'forms', identifier: 'visitor-form', id: 22 },
          { collection: 'tags', identifier: 'visitor-tag', id: 19 }
        ]);
      });
    });

    describe('visitor landing page', () => {
      beforeEach(() => {
        world.found['site-settings'] = [
          { id: 9, general: { landingPage: 50 } }
        ];
        world.pages[50] = { id: 50, slug: 'my-home', managedBy: null };
        world.found['pages'] = [world.pages[50]];
      });

      it('renames it, then deletes it once the settings point at the new one', async () => {
        const report = await reset();

        expect(writes('update', 'pages')).toMatchObject([
          { id: 50, data: { slug: 'my-home--replaced-by-fresh-apply' } }
        ]);
        expect(writes('delete', 'pages')).toHaveLength(1);

        const order = steps();
        expect(order.indexOf('update:pages:50')).toBeLessThan(
          order.findIndex((step) => step.startsWith('ensure:'))
        );
        expect(order.indexOf('ensure:ensureSiteSetting')).toBeLessThan(
          order.indexOf('delete:pages:50')
        );

        expect(report.visitorRemoved).toEqual([
          { collection: 'pages', identifier: 'my-home', id: 50 }
        ]);
        expect(report.removed).toEqual([]);
      });
    });

    describe('media', () => {
      beforeEach(() => {
        world.found['media'] = [
          { id: 77, filename: 'cat.png', managedBy: null },
          { id: 78, filename: 'dog.png', managedBy: 'resor-site' }
        ];
      });

      it('deletes a visitor one inside the transaction, before the apply', async () => {
        const report = await reset(showcaseDefinition(), { dryRun: false });

        expect(writes('delete', 'media')).toEqual([
          { op: 'delete', target: 'media', id: 77, inTransaction: true }
        ]);
        const order = steps();
        expect(order.indexOf('delete:media:77')).toBeLessThan(
          order.findIndex((step) => step.startsWith('ensure:'))
        );
        expect(order.indexOf('delete:media:77')).toBeLessThan(
          order.indexOf('commit')
        );
        expect(report.visitorRemoved).toEqual([
          { collection: 'media', identifier: 'cat.png', id: 77 }
        ]);
      });

      it('keeps the definition own', async () => {
        const report = await reset(showcaseDefinition(), { dryRun: false });

        expect(
          writes('delete', 'media').map((entry) => entry.id)
        ).not.toContain(78);
        expect(report.removed).toEqual([]);
      });

      it('reports a visitor one but deletes nothing in a dry run', async () => {
        const report = await reset();

        expect(writes('delete', 'media')).toHaveLength(0);
        expect(report.visitorRemoved).toEqual([
          { collection: 'media', identifier: 'cat.png', id: 77 }
        ]);
      });
    });

    it('reports no reset and no visitor removals without the option', async () => {
      world.found['tours'] = [{ id: 13, slug: 'fjord' }];

      const report = await apply(showcaseDefinition(), {
        tenantSlug: 'showcase-tours'
      });

      expect(report.reset).toBe(false);
      expect(report.visitorRemoved).toEqual([]);
      expect(writes('delete', 'tours')).toHaveLength(0);
    });
  });

  describe('showcase flag', () => {
    const registered = showcaseFor('showcase-tours');

    it('sets the flag on a showcase, before the transaction ends', async () => {
      const report = await apply(
        definitionWith({ name: registered?.definition.name }),
        { tenantSlug: 'showcase-tours', dryRun: false }
      );

      expect(report.showcase).toEqual({ change: 'set', warnings: [] });
      expect(writes('update', 'tenants')[0].data).toEqual({ showcase: true });
      expect(steps().indexOf('update:tenants:1')).toBeLessThan(
        steps().indexOf('commit')
      );
    });

    it('rolls the flag back with a dry run', async () => {
      const report = await apply(
        definitionWith({ name: registered?.definition.name }),
        { tenantSlug: 'showcase-tours' }
      );

      expect(report.showcase.change).toBe('set');
      expect(report.dryRun).toBe(true);
      expect(steps().indexOf('update:tenants:1')).toBeLessThan(
        steps().indexOf('rollback')
      );
      expect(writes('commit')).toHaveLength(0);
    });

    it('writes nothing when the flag already matches', async () => {
      world.found['tenants'] = [{ id: 1, showcase: true }];

      const report = await apply(
        definitionWith({ name: registered?.definition.name }),
        { tenantSlug: 'showcase-tours' }
      );

      expect(report.showcase).toEqual({ change: 'unchanged', warnings: [] });
      expect(writes('update', 'tenants')).toHaveLength(0);
    });

    it('clears the flag on a tenant that is not a showcase', async () => {
      world.found['tenants'] = [{ id: 1, showcase: true }];

      const report = await apply(definitionWith());

      expect(report.showcase.change).toBe('cleared');
      expect(writes('update', 'tenants')[0].data).toEqual({ showcase: false });
    });

    it('leaves an ordinary tenant alone', async () => {
      const report = await apply(definitionWith());

      expect(report.showcase).toEqual({ change: 'unchanged', warnings: [] });
      expect(writes('update', 'tenants')).toHaveLength(0);
    });

    it('warns when a showcase gets a definition of another name, and leaves the flag off', async () => {
      const report = await apply(definitionWith({ name: 'something-else' }), {
        tenantSlug: 'showcase-tours'
      });

      expect(report.showcase.change).toBe('unchanged');
      expect(writes('update', 'tenants')).toHaveLength(0);
      expect(report.showcase.warnings).toHaveLength(1);
      expect(report.showcase.warnings[0]).toContain('something-else');
      expect(report.showcase.warnings[0]).toContain(
        registered?.definition.name
      );
    });

    it('clears the flag on a showcase that gets a definition of another name', async () => {
      world.found['tenants'] = [{ id: 1, showcase: true }];

      const report = await apply(definitionWith({ name: 'something-else' }), {
        tenantSlug: 'showcase-tours'
      });

      expect(report.showcase.change).toBe('cleared');
      expect(writes('update', 'tenants')[0].data).toEqual({ showcase: false });
    });
  });
});
