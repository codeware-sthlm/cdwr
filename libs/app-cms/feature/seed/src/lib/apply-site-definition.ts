import { convertMarkdownToLexical } from '@codeware/app-cms/util/content-templates';
import {
  type ManagedCollectionSlug,
  managedCollectionSlugs
} from '@codeware/app-cms/util/definitions';
import type {
  Page,
  ReusableContent,
  Tenant
} from '@codeware/shared/util/payload-types';
import {
  SiteDefinitionSchema,
  isBundledMediaFile,
  isBundledStockMediaFile
} from '@codeware/shared/util/seed';
import type { NavigationLinkDefinition } from '@codeware/shared/util/seed';
import type {
  BlockDefinition,
  MetaDefinition,
  PageDefinition,
  PostDefinition,
  SiteDefinition,
  TourDefinition
} from '@codeware/shared/util/seed';
import {
  bundledMediaPath,
  bundledStockMediaPath
} from '@codeware/shared/util/seed/site-definitions';
import type { CollectionSlug, Payload, TypedLocale } from 'payload';

import { type ContentDrift, contentDrift } from './content-drift';
import { defaultSiteSettings } from './default-site-settings';
import { fieldsOf } from './fields-of';
import { type ExtraDocument, findExtraDocuments } from './find-extra-documents';
import {
  type AppliedRecord,
  type StampedCollection,
  hasPendingDraft,
  stampApplied,
  untouchedSinceApply
} from './local-api/applied-stamp';
import { ensureCategory } from './local-api/ensure-category';
import { ensureCustomComponent } from './local-api/ensure-custom-component';
import { ensureCustomTheme } from './local-api/ensure-custom-theme';
import { ensureForm, formData } from './local-api/ensure-form';
import { ensureMedia } from './local-api/ensure-media';
import { ensureNavigation } from './local-api/ensure-navigation';
import type { NavigationItemData } from './local-api/ensure-navigation';
import { ensurePage } from './local-api/ensure-page';
import { ensurePlace } from './local-api/ensure-place';
import { ensurePost } from './local-api/ensure-post';
import { ensureReusableContent } from './local-api/ensure-reusable-content';
import { ensureSiteSetting } from './local-api/ensure-site-setting';
import { ensureTag } from './local-api/ensure-tag';
import { ensureTour } from './local-api/ensure-tour';
import {
  hasLocalizedContent,
  localizedUpdate,
  matchesStatedCopy
} from './localized-fields';
import {
  FRESH_POLICY,
  type RemovedDocument,
  type VisitorRemoval,
  droppedReusedDocuments,
  refuseFormsWithSubmissions,
  removeForReset,
  removeRecreatedDocuments
} from './remove-managed-documents';
import {
  type UnresolvedReference,
  resolveBlockReferences
} from './resolve-block-references';
import { resolveRichText } from './resolve-rich-text';
import { showcaseFor } from './showcases';

/** What became of one document. */
export type ApplyOutcome = {
  collection: string;
  /** The slug, filename or title the definition named it by */
  identifier: string;
  /**
   * `updated` is a document rewritten in place, which neither creates it nor
   * leaves it as it was: the landing page a fresh apply keeps, or a page or
   * post whose `drift` is `follows` or `forced`
   */
  action: 'created' | 'existed' | 'updated';
  /**
   * Why a page or post that already existed, and whose content or meta
   * differs from the definition, was updated or left as it is:
   *
   * - `follows`: this definition created it and nobody has saved it since an
   *   apply last wrote it, so it was updated to follow the definition
   * - `edited`: saved in the admin since, or holding an unpublished draft;
   *   left as it is
   * - `unrecorded`: no record of an apply writing it, so whether anyone edited
   *   it cannot be told; left as it is unless the run's `update` names it
   * - `forced`: named by `update`, and updated whatever its record
   */
  drift?: Drift;
  /**
   * The SEO meta the definition states for a page or post, when it is news.
   *
   * A created document gets `stated`; one that already existed is left as it
   * is, so `current` says what it holds instead — set only when the two differ.
   */
  meta?: {
    stated: SeoMeta;
    current?: SeoMeta;
  };
  /**
   * The content of a page or post that already existed, when it is not what
   * the definition would write. On a `follows` or `forced` update it is what
   * the update changed. Never set on a created document, nor on the landing
   * page a fresh apply rewrites.
   */
  content?: ContentDrift;
};

/** See `ApplyOutcome['drift']`. */
export type Drift = 'follows' | 'edited' | 'unrecorded' | 'forced';

/** What became of one document's copy in a translation's locale. */
export type TranslationOutcome = {
  locale: string;
  collection: string;
  /** The slug, filename or title the definition named it by */
  identifier: string;
  /**
   * `kept` is a document that already existed and already holds copy in the
   * locale, which an editor may have written and is never overwritten.
   * `skipped` is the whole translation, with the reason why
   */
  action: 'written' | 'kept' | 'skipped';
  reason?: string;
};

/** The SEO fields a report can say something about; the image by filename. */
export type SeoMeta = {
  title?: string;
  description?: string;
  image?: string;
};

export type ApplyReport = {
  tenant: { slug: string; id: number };
  /** True when the transaction was rolled back instead of committed */
  dryRun: boolean;
  outcomes: Array<ApplyOutcome>;
  /** What the definition's `translations` wrote, per locale and document */
  translations: Array<TranslationOutcome>;
  /** References that led nowhere. Non-empty means nothing was committed */
  unresolved: Array<UnresolvedReference>;
  /**
   * What the tenant holds that the definition does not name.
   *
   * Reported, never acted on: applying fills gaps, so this is the only way to
   * see content drifting away from its definition.
   */
  extra: Array<ExtraDocument>;
  /** Whether this run removed the definition's documents before applying */
  fresh: boolean;
  /** Whether this run was a showcase reset, which implies `fresh` */
  reset: boolean;
  /**
   * What a reset removed that a visitor left: everything the definition did
   * not create. Apart from `removed`, which holds only what the definition
   * did. Empty unless `reset`.
   */
  visitorRemoved: Array<VisitorRemoval>;
  /**
   * What a fresh run removed first. Every entry was created by this
   * definition; nothing without its `managedBy` is ever here. Empty unless
   * `fresh`.
   */
  removed: Array<RemovedDocument>;
  /**
   * Documents a fresh run found and could not replace: named by the
   * definition but not created by it. Empty unless `fresh`.
   */
  kept: Array<ApplyOutcome>;
  /**
   * What the run did to the tenant's `showcase` flag, which follows the
   * showcase registry rather than the definition.
   */
  showcase: {
    change: 'set' | 'cleared' | 'unchanged';
    /** Said to the operator; none stops the apply */
    warnings: Array<string>;
  };
};

export type ApplyOptions = {
  /** The tenant to apply to. It must already exist */
  tenantSlug: string;
  /**
   * Roll the transaction back instead of committing it.
   *
   * This is what makes a dry run exact rather than a guess: Payload validates
   * every field, relationship and required value on the way in, and then none
   * of it is kept. Defaults to true, so forgetting the flag changes nothing.
   */
  dryRun?: boolean;
  locale?: TypedLocale;
  /**
   * Where bundled media is served from, when it is not on disk.
   *
   * A deployed seed has no repository files, so it passes `SEED_DATA_URL`
   * here and every bundled filename resolves to a URL instead.
   */
  mediaBaseUrl?: string;
  /**
   * Remove what this definition created before applying it, so the tenant
   * ends up matching the definition rather than only gaining what it lacks.
   *
   * Replaces a live site's documents, so outside development the caller
   * confirms it as destructive. Removal is by `managedBy` alone: an editor's
   * document is never touched, and one the definition names but did not
   * create is left and found as `existed`.
   */
  fresh?: boolean;
  /**
   * Refuse a fresh apply that would recreate a form with submissions, which
   * would lose their form. Set where submissions are real visitor data.
   */
  protectFormSubmissions?: boolean;
  /**
   * Put a showcase back to its definition: a fresh apply that also removes
   * everything a visitor left, whoever made it (`RESET_POLICY`).
   *
   * Refused before anything is read inside a transaction unless the tenant is
   * a showcase in the registry, flagged as one, and this is the registry's
   * definition for it, which names its landing page. Implies `fresh`.
   */
  reset?: boolean;
  /**
   * Pages and posts to update in place to the definition whatever their
   * record, as `<collection>/<slug>`, e.g. `pages/integritet`.
   *
   * For a document the apply has no record of writing, which a plain apply
   * leaves alone because an editor may have changed it. Overwrites an editor's
   * work, so outside development the caller confirms it as destructive. Never
   * claims the document: its `managedBy` stays as it was. An entry naming no
   * page or post in the definition is refused before anything is read.
   */
  update?: ReadonlyArray<string>;
};

/**
 * The locale a workspace writes in.
 *
 * Kept on its site settings rather than the tenant, so a workspace with none
 * yet falls back to English — which is what a fresh apply does before the seed
 * creates them.
 */
async function tenantLocale(
  payload: Payload,
  tenant: Pick<Tenant, 'id' | 'supportedLocales'>,
  transactionID: string | number | undefined
): Promise<TypedLocale> {
  const { docs } = await payload.find({
    collection: 'site-settings',
    where: { tenant: { in: [tenant.id] } },
    depth: 0,
    limit: 1,
    req: { transactionID }
  });

  return workspaceLocale(
    docs[0]?.general?.defaultLocale,
    tenant.supportedLocales
  );
}

/**
 * The locale a workspace's content is written in, when the caller names none.
 *
 * Its settings say so once they exist. A new workspace has no settings row
 * yet, and English is only right when the workspace supports it — a
 * Swedish-only one would get its content and its default locale written under
 * a language it does not offer.
 */
export function workspaceLocale(
  settingsLocale: string | null | undefined,
  supportedLocales: ReadonlyArray<string> | null | undefined
): TypedLocale {
  return (settingsLocale ?? supportedLocales?.[0] ?? 'en') as TypedLocale;
}

/**
 * Turns the emails a post names into user ids.
 *
 * Users belong to the workspace rather than to the site, so a definition never
 * states them — these resolve against whoever is already there. An email that
 * matches nobody is reported like any other reference that leads nowhere,
 * rather than quietly publishing a post with no author.
 */
async function resolveAuthors(
  payload: Payload,
  authors: Array<{ lookupEmail: string }> | undefined,
  options: {
    transactionID: string | number | undefined;
    unresolved: Array<UnresolvedReference>;
  }
): Promise<Array<number>> {
  const { transactionID, unresolved } = options;
  const resolved: Array<number> = [];

  for (const { lookupEmail } of authors ?? []) {
    const { docs } = await payload.find({
      collection: 'users',
      where: { email: { equals: lookupEmail } },
      depth: 0,
      limit: 1,
      req: { transactionID }
    });

    const user = docs[0];

    if (!user) {
      unresolved.push({
        blockType: 'post',
        field: 'authors',
        lookup: lookupEmail
      });
      continue;
    }

    resolved.push(user.id);
  }

  return resolved;
}

/** Where a media item's file comes from: its own path, or a file that ships with the seed */
const mediaFilePath = (
  item: { filename: string; filePath?: string },
  mediaBaseUrl: string | undefined
): string => {
  if (item.filePath) {
    return item.filePath;
  }
  if (isBundledStockMediaFile(item.filename)) {
    return bundledStockMediaPath(item.filename, mediaBaseUrl);
  }
  if (isBundledMediaFile(item.filename)) {
    return bundledMediaPath(item.filename, mediaBaseUrl);
  }
  // The schema rejects this, so it only happens when validation was skipped
  throw new Error(
    `Media '${item.filename}' has no filePath and is not a bundled file`
  );
};

/**
 * Applies a site definition to a tenant that already exists.
 *
 * Deliberately not `seed()`. Seeding is bulk, unattended and creates its own
 * tenants from fixtures that carry api keys; this is a reviewed write to one
 * real workspace from a definition that carries no identity at all.
 *
 * What is missing is created. A page or post this definition created, that
 * nobody has saved since an apply last wrote it, is updated in place to
 * follow the definition; any other that differs is left as it is, unless
 * `update` names it (see `ApplyOutcome['drift']`).
 *
 * Nothing is deleted. A definition states what should exist, not that nothing
 * else may — so a page it stops mentioning stays, and taking content down
 * remains a deliberate act.
 *
 * @param payload - Payload instance
 * @param definition - The site, as data
 * @param options - Which tenant, and whether to keep the result
 * @returns What was created, what already existed, and what did not resolve
 * @throws If the definition is invalid or the tenant does not exist
 */
export async function applySiteDefinition(
  payload: Payload,
  definition: SiteDefinition,
  options: ApplyOptions
): Promise<ApplyReport> {
  const {
    tenantSlug,
    dryRun = true,
    locale,
    mediaBaseUrl,
    fresh: freshOption = false,
    protectFormSubmissions = false,
    reset = false,
    update = []
  } = options;
  const fresh = freshOption || reset;

  const parsed = SiteDefinitionSchema.safeParse(definition);
  if (!parsed.success) {
    throw new Error(
      `Site definition '${definition?.name ?? '(unnamed)'}' is not valid:\n` +
        parsed.error.issues
          .map(
            ({ path, message }) => `  ${path.join('.') || '(root)'}: ${message}`
          )
          .join('\n')
    );
  }

  refuseUnknownUpdates(definition, update);

  const tenant = await findTenant(payload, tenantSlug);

  if (reset) {
    refuseUnlessShowcase(tenant, tenantSlug, definition);
  }

  const outcomes: Array<ApplyOutcome> = [];
  const unresolved: Array<UnresolvedReference> = [];

  // Ids of what this run created, so later documents can point at them. Local
  // rather than the seed's store, which keys everything by a tenant api key —
  // the one thing a definition never carries
  const tags = new Map<string, number>();
  const categories = new Map<string, number>();
  const media = new Map<string, number>();
  const forms = new Map<string, number>();
  const places = new Map<string, number>();
  const tours = new Map<string, number>();
  const pages = new Map<string, number>();
  const posts = new Map<string, number>();

  const idOf = (result: { id: number } | number) =>
    typeof result === 'number' ? result : result.id;

  const record = (
    collection: string,
    identifier: string,
    result: { id: number } | number,
    meta?: ApplyOutcome['meta'],
    action?: ApplyOutcome['action'],
    content?: ApplyOutcome['content']
  ) => {
    outcomes.push({
      collection,
      identifier,
      // Every ensure helper returns the document when it created one, and a
      // bare id when it found one already there
      action: action ?? (typeof result === 'number' ? 'existed' : 'created'),
      ...(meta ? { meta } : {}),
      ...(content ? { content } : {})
    });
    return idOf(result);
  };

  /** The definition's meta as Payload stores it; images resolve to media ids */
  const toPayloadMeta = (meta: MetaDefinition | undefined) =>
    meta
      ? {
          title: meta.title,
          description: meta.description,
          image: meta.image
            ? (media.get(meta.image.lookupFilename) ?? null)
            : undefined
        }
      : undefined;

  /**
   * What a report says about a document's meta. Created documents carry the
   * meta they were given; one that already existed is not overwritten, so it
   * is reported only when it holds something else.
   */
  const metaOutcome = async (
    collection: 'pages' | 'posts',
    result: { id: number } | number,
    stated: MetaDefinition | undefined
  ): Promise<ApplyOutcome['meta']> => {
    if (!stated) return undefined;
    const report: SeoMeta = {
      ...(stated.title !== undefined ? { title: stated.title } : {}),
      ...(stated.description !== undefined
        ? { description: stated.description }
        : {}),
      ...(stated.image ? { image: stated.image.lookupFilename } : {})
    };
    if (typeof result !== 'number') return { stated: report };

    const doc = await payload.findByID({
      collection,
      id: result,
      depth: 0,
      locale: ctx.locale,
      req: { transactionID: ctx.transactionID }
    });
    const held = doc?.meta;
    const heldImage =
      typeof held?.image === 'object' ? held.image?.id : held?.image;
    const differs =
      (stated.title !== undefined && stated.title !== held?.title) ||
      (stated.description !== undefined &&
        stated.description !== held?.description) ||
      (stated.image !== undefined &&
        (media.get(stated.image.lookupFilename) ?? null) !==
          (heldImage ?? null));
    if (!differs) return undefined;

    return {
      stated: report,
      current: {
        ...(held?.title ? { title: held.title } : {}),
        ...(held?.description ? { description: held.description } : {}),
        // The tenant's image by media id; the definition names files, the
        // tenant holds documents
        ...(heldImage ? { image: `media #${heldImage}` } : {})
      }
    };
  };

  /**
   * What a report says about the content of a document that already existed:
   * the fields the definition would have written, where they differ. A created
   * document has just been given them, so it is never compared.
   */
  const contentOutcome = async (
    collection: 'pages' | 'posts',
    result: { id: number } | number,
    stated: Record<string, unknown>
  ): Promise<ApplyOutcome['content']> => {
    if (typeof result !== 'number') return undefined;

    const doc = await payload.findByID({
      collection,
      id: result,
      depth: 0,
      locale: ctx.locale,
      req: { transactionID: ctx.transactionID }
    });
    return contentDrift(stated, fieldsOf(doc));
  };

  const forced = new Set(update);

  // Pages and posts whose `appliedAt` takes their `updatedAt` once every write
  // of the run is done: a translation written after the main locale moves
  // `updatedAt` again, so stamping any earlier would read as an edit
  const toStamp: Array<{ collection: StampedCollection; id: number }> = [];

  /**
   * Why a page or post that already existed, and differs from the definition,
   * is updated or left as it is.
   *
   * Only a document this definition created can follow it on its own, and
   * only while nobody has saved it since an apply wrote it. A pending draft
   * counts as an edit, the definition's own draft included: a draft save
   * leaves the stamp alone, so the two cannot be told apart, and leaving a
   * document alone is the side to err on.
   */
  const driftOf = async (
    collection: StampedCollection,
    id: number,
    slug: string
  ): Promise<Drift> => {
    if (forced.has(`${collection}/${slug}`)) return 'forced';

    const doc = (await payload.findByID({
      collection,
      id,
      depth: 0,
      req: { transactionID: ctx.transactionID }
    })) as AppliedRecord | null;
    if (doc?.managedBy !== definition.name || !doc.appliedAt) {
      return 'unrecorded';
    }
    if (
      !untouchedSinceApply(doc) ||
      (await hasPendingDraft(payload, collection, id, ctx.transactionID))
    ) {
      return 'edited';
    }
    return 'follows';
  };

  /**
   * Stamp a document this run rewrote, when this definition created it.
   *
   * A document that merely matches its definition is never stamped: only the
   * main locale's copy and meta are compared, so a translation, visibility or
   * image an editor changed would be taken for untouched and overwritten by
   * the next change to the definition. One with no record gets it through
   * `update` instead.
   */
  const stampIfOurs = async (collection: StampedCollection, id: number) => {
    const doc = (await payload.findByID({
      collection,
      id,
      depth: 0,
      req: { transactionID: ctx.transactionID }
    })) as AppliedRecord | null;
    if (doc?.managedBy === definition.name) {
      toStamp.push({ collection, id });
    }
  };

  const transactionID = await payload.db.beginTransaction();

  // Everything here leans on the rollback. Without a transaction a dry run
  // would write for real and still report itself rolled back, which is a worse
  // outcome than refusing to run
  if (transactionID === null || transactionID === undefined) {
    throw new Error(
      'The database adapter started no transaction, so a dry run could not be rolled back. Refusing to apply.'
    );
  }

  // The workspace's own locale unless the caller insists. Defaulting to
  // English wrote a Swedish workspace's localized fields under a locale its
  // site never reads — and `cdwr tenant apply-site` passes none
  const ctx = {
    locale: locale ?? (await tenantLocale(payload, tenant, transactionID)),
    transactionID
  };

  // The six collections a definition owns documents in get its name on
  // create. Navigation and site settings are one per tenant and never extra,
  // so they take the plain context
  const owned = { ...ctx, managedBy: definition.name };

  const removed: Array<RemovedDocument> = [];
  let handover: LandingHandover | undefined;
  // Media the definition dropped. Deleting media deletes its file outside the
  // transaction, so this waits until the transaction has committed
  let droppedMedia: Array<RemovedDocument> = [];
  const visitorRemoved: Array<VisitorRemoval> = [];

  try {
    // Before anything is ensured, so what follows creates the definition's
    // documents again rather than finding the old ones. Inside the `try`, so a
    // removal that fails is rolled back with everything else
    if (fresh) {
      if (protectFormSubmissions) {
        await refuseFormsWithSubmissions(payload, definition, tenant.id, {
          transactionID
        });
      }
      handover = await setAsideLandingPage(payload, definition, tenant.id, {
        ...ctx,
        reset
      });
      // Read before anything changes: what this definition created and no
      // longer names, in the collections it reuses rather than recreates
      const dropped = droppedReusedDocuments(
        await findExtraDocuments(payload, definition, tenant.id, {
          transactionID
        })
      );

      // A reset removes in one pass and one order, whoever made a document:
      // removing the definition's first fails on what a visitor's points at
      if (reset) {
        const cleared = await removeForReset(payload, definition, tenant.id, {
          transactionID,
          exceptPages: handover ? [handover.id] : [],
          dryRun
        });
        removed.push(...cleared.removed);
        visitorRemoved.push(...cleared.visitorRemoved);
      } else {
        removed.push(
          ...(await removeRecreatedDocuments(payload, definition, tenant.id, {
            transactionID,
            exceptPages: handover ? [handover.id] : []
          }))
        );
      }

      // Only media holds a file, so the rest go inside the transaction
      for (const document of dropped.filter((d) => d.collection !== 'media')) {
        await payload.delete({
          collection: document.collection,
          id: document.id,
          req: { transactionID }
        });
        removed.push(document);
      }
      droppedMedia = dropped.filter((d) => d.collection === 'media');
    }

    for (const tag of definition.tags ?? []) {
      tags.set(
        tag.slug,
        record(
          'tags',
          tag.slug,
          await ensureTag(payload, { ...tag, tenant: tenant.id }, owned)
        )
      );
    }

    for (const category of definition.categories ?? []) {
      categories.set(
        category.slug,
        record(
          'categories',
          category.slug,
          await ensureCategory(
            payload,
            { ...category, tenant: tenant.id },
            owned
          )
        )
      );
    }

    for (const item of definition.media ?? []) {
      media.set(
        item.filename,
        record(
          'media',
          item.filename,
          await ensureMedia(
            payload,
            {
              alt: item.alt,
              external: item.external ?? false,
              filename: item.filename,
              filePath: mediaFilePath(item, mediaBaseUrl),
              tags: (item.tags ?? []).flatMap(({ lookupSlug }) => {
                const id = tags.get(lookupSlug);
                if (id === undefined) {
                  unresolved.push({
                    blockType: 'media',
                    field: 'tags',
                    lookup: lookupSlug
                  });
                  return [];
                }
                return [id];
              }),
              tenant: tenant.id
            },
            owned
          )
        )
      );
    }

    for (const form of definition.forms ?? []) {
      forms.set(
        form.title,
        record(
          'forms',
          form.title,
          await ensureForm(payload, { ...form, tenant: tenant.id }, owned)
        )
      );
    }

    // Before site settings, which name them among the themes it offers
    const customThemes = new Map<string, number>();
    for (const theme of definition.customThemes ?? []) {
      customThemes.set(
        theme.slug,
        record(
          'custom-themes',
          theme.slug,
          await ensureCustomTheme(
            payload,
            { ...theme, tenant: tenant.id },
            owned
          )
        )
      );
    }

    // Before reusable content and pages, whose layouts may place one. Left to
    // the build queue afterwards: this writes the source and nothing of `build`
    const customComponents = new Map<string, number>();
    for (const component of definition.customComponents ?? []) {
      customComponents.set(
        component.slug,
        record(
          'custom-components',
          component.slug,
          await ensureCustomComponent(
            payload,
            { ...component, tenant: tenant.id },
            owned
          )
        )
      );
    }

    // Filled below, before pages — a page's `reusable-content` block looks a
    // title up here the same way it looks a form or a tag up in its own map
    const reusableContent = new Map<string, number>();

    const resolver = {
      media: (filename: string) => media.get(filename),
      tag: (slug: string) => tags.get(slug),
      category: (slug: string) => categories.get(slug),
      form: (title: string) => forms.get(title),
      customComponent: (slug: string) => customComponents.get(slug),
      reusableContent: (title: string) => reusableContent.get(title)
    };

    // What a document is written with, shared by the main locale and its
    // translations so a twin's copy lands in the shape the main locale stored.
    // The caller names the layout it builds: a page's and reusable content's
    // are different unions
    const layoutOf = async <
      TLayout extends Page['layout'] | ReusableContent['layout']
    >(
      blocks: ReadonlyArray<BlockDefinition>,
      sink: Array<UnresolvedReference>
    ): Promise<TLayout> => {
      const layout = await Promise.all(
        blocks.map(async (block) =>
          resolveRichText(
            payload,
            resolveBlockReferences(block, resolver, sink)
          )
        )
      );
      // A stated block with its references swapped for ids and its markdown
      // for Lexical is the stored block, which no type here can follow.
      // Payload validates every block on the way in
      return layout as unknown as TLayout;
    };

    const pageContent = async (
      page: PageDefinition,
      sink: Array<UnresolvedReference>
    ) => ({
      header: page.header,
      // Payload validates the blocks on the way in, inside this
      // transaction — which is what makes a dry run exact
      layout: await layoutOf<Page['layout']>(page.layout, sink),
      meta: toPayloadMeta(page.meta),
      name: page.name,
      visibility: page.visibility ?? 'public'
    });

    const postCopy = async (post: PostDefinition) => ({
      // Markdown, like a page's body. The cast that used to stand here put
      // the raw string where Payload expects Lexical
      content: await convertMarkdownToLexical(payload.config, post.content),
      meta: toPayloadMeta(post.meta),
      title: post.title
    });

    const tourCopy = async (tour: TourDefinition) => ({
      content: await convertMarkdownToLexical(payload.config, tour.content),
      departureNote: tour.departureNote,
      destination: tour.destination,
      duration: tour.duration,
      included: (tour.included ?? []).map((item) => ({ item })),
      notIncluded: (tour.notIncluded ?? []).map((item) => ({ item })),
      summary: tour.summary,
      title: tour.title
    });

    // After media, forms and custom themes, which its own layout may point
    // at, and before pages, which may place one. Its own layout can never
    // hold a `reusable-content` block — the collection refuses it — so
    // `resolver.reusableContent` above is never actually reached here
    for (const item of definition.reusableContent ?? []) {
      const layout = await layoutOf<ReusableContent['layout']>(
        item.layout,
        unresolved
      );

      reusableContent.set(
        item.title,
        record(
          'reusable-content',
          item.title,
          await ensureReusableContent(
            payload,
            {
              layout,
              tenant: tenant.id,
              title: item.title
            },
            owned
          )
        )
      );
    }

    // Before tours, whose itinerary points at them
    for (const place of definition.places ?? []) {
      const { docs: labelDocs } = await payload.find({
        collection: 'platform-labels',
        where: {
          and: [
            { type: { equals: 'place-kind' } },
            { name: { equals: place.kind } }
          ]
        },
        depth: 0,
        limit: 1,
        req: { transactionID }
      });
      const kind = labelDocs[0]?.id;

      if (kind === undefined) {
        unresolved.push({
          blockType: 'place',
          field: 'kind',
          lookup: place.kind
        });
        continue;
      }

      places.set(
        place.name,
        record(
          'places',
          place.name,
          await ensurePlace(
            payload,
            {
              kind,
              name: place.name,
              note: place.note,
              url: place.url,
              tenant: tenant.id
            },
            owned
          )
        )
      );
    }

    // A showcase's own definition gets the registry's small capacity on every
    // tour it creates (an existing tour keeps its own), so the nightly reset,
    // which recreates them, leaves tours a visitor can fill
    const registered = showcaseFor(tenantSlug);
    const maxCustomers =
      registered?.definition.name === definition.name
        ? registered.tourCapacity
        : undefined;

    // After places, whose ids its itinerary points at
    for (const tour of definition.tours ?? []) {
      // The definition's own media first, so a site that lists its photos
      // never depends on the stock library, which only dev and preview fill
      const ownId = media.get(tour.heroImage.lookupFilename);
      const heroImage =
        ownId !== undefined
          ? { relationTo: 'media' as const, value: ownId }
          : await payload
              .find({
                collection: 'stock-media',
                where: { filename: { equals: tour.heroImage.lookupFilename } },
                depth: 0,
                limit: 1,
                req: { transactionID }
              })
              .then(({ docs }) =>
                docs[0]
                  ? { relationTo: 'stock-media' as const, value: docs[0].id }
                  : undefined
              );

      if (heroImage === undefined) {
        unresolved.push({
          blockType: 'tour',
          field: 'heroImage',
          lookup: tour.heroImage.lookupFilename
        });
        continue;
      }

      const itinerary = (tour.itinerary ?? []).map(
        ({ places: dayPlaces, ...day }) => ({
          ...day,
          places: (dayPlaces ?? []).flatMap(({ lookupName }) => {
            const id = places.get(lookupName);
            if (id === undefined) {
              unresolved.push({
                blockType: 'tour',
                field: 'itinerary.places',
                lookup: lookupName
              });
              return [];
            }
            return [id];
          })
        })
      );

      tours.set(
        tour.slug,
        record(
          'tours',
          tour.slug,
          await ensureTour(
            payload,
            {
              ...(await tourCopy(tour)),
              bookingDeadline: tour.bookingDeadline,
              currency: tour.currency,
              departureDate: tour.departureDate,
              heroImage,
              intent: tour.intent,
              itinerary,
              // A registration of interest gathers people before a date is
              // set, so it never fills up
              ...(maxCustomers && tour.intent !== 'interest'
                ? { maxCustomers }
                : {}),
              price: tour.price,
              slug: tour.slug,
              tenant: tenant.id
            },
            owned
          )
        )
      );
    }

    for (const page of definition.pages) {
      const content = await pageContent(page, unresolved);

      // The landing page a fresh apply kept, having nothing to hand over to.
      // What it points at was recreated with the rest, so it takes the
      // definition's content again instead of keeping ids that are now gone
      if (handover && !handover.replaced && page.slug === handover.slug) {
        // Read before the update overwrites it, so the plan says what changes
        const meta = await metaOutcome('pages', handover.id, page.meta);
        await payload.update({
          collection: 'pages',
          id: handover.id,
          data: content,
          locale: ctx.locale,
          req: { transactionID }
        });
        await stampIfOurs('pages', handover.id);
        pages.set(
          page.slug,
          record('pages', page.slug, handover.id, meta, 'updated')
        );
        continue;
      }

      const ensured = await ensurePage(
        payload,
        {
          ...content,
          draft: page.draft,
          slug: page.slug,
          tenant: tenant.id
        },
        owned
      );
      // Read before any update overwrites them, so the plan says what changes
      const meta = await metaOutcome('pages', ensured, page.meta);
      const drifted = await contentOutcome('pages', ensured, {
        header: content.header,
        layout: content.layout,
        name: content.name
      });

      if (typeof ensured !== 'number') {
        toStamp.push({ collection: 'pages', id: ensured.id });
        pages.set(page.slug, record('pages', page.slug, ensured, meta));
        continue;
      }
      // One that `update` names is overwritten even then: it may differ in a
      // field the comparison leaves out, such as its visibility
      if (!meta?.current && !drifted && !forced.has(`pages/${page.slug}`)) {
        pages.set(page.slug, record('pages', page.slug, ensured, meta));
        continue;
      }

      const drift = await driftOf('pages', ensured, page.slug);
      const follow = drift === 'follows' || drift === 'forced';
      if (follow) {
        await payload.update({
          collection: 'pages',
          id: ensured,
          data: {
            ...content,
            // The slug is sent as it is: `formatSlug` would rebuild a missing
            // one from the name
            slug: page.slug,
            _status: page.draft ? 'draft' : 'published'
          },
          locale: ctx.locale,
          req: { transactionID }
        });
        toStamp.push({ collection: 'pages', id: ensured });
      }
      outcomes.push({
        collection: 'pages',
        identifier: page.slug,
        action: follow ? 'updated' : 'existed',
        drift,
        ...(meta ? { meta } : {}),
        ...(drifted ? { content: drifted } : {})
      });
      pages.set(page.slug, ensured);
    }

    for (const post of definition.posts ?? []) {
      const { content: body } = await postCopy(post);

      const postData = {
        authors: await resolveAuthors(payload, post.authors, {
          transactionID,
          unresolved
        }),
        categories: (post.categories ?? []).flatMap(({ lookupSlug }) => {
          const id = categories.get(lookupSlug);
          if (id === undefined) {
            unresolved.push({
              blockType: 'post',
              field: 'categories',
              lookup: lookupSlug
            });
            return [];
          }
          return [id];
        }),
        content: body,
        heroImage: post.heroImage
          ? (media.get(post.heroImage.lookupFilename) ?? null)
          : undefined,
        meta: toPayloadMeta(post.meta),
        title: post.title,
        visibility: post.visibility
      };

      const ensured = await ensurePost(
        payload,
        {
          ...postData,
          // A stated date keeps the listing order stable between applies
          createdAt: post.createdAt ?? new Date().toISOString(),
          slug: post.slug,
          tenant: tenant.id,
          draft: post.draft
        },
        owned
      );
      // Read before any update overwrites them, so the plan says what changes
      const meta = await metaOutcome('posts', ensured, post.meta);
      const drifted = await contentOutcome('posts', ensured, {
        content: body,
        title: post.title
      });

      if (typeof ensured !== 'number') {
        toStamp.push({ collection: 'posts', id: ensured.id });
        posts.set(post.slug, record('posts', post.slug, ensured, meta));
        continue;
      }
      if (!meta?.current && !drifted && !forced.has(`posts/${post.slug}`)) {
        posts.set(post.slug, record('posts', post.slug, ensured, meta));
        continue;
      }

      const drift = await driftOf('posts', ensured, post.slug);
      const follow = drift === 'follows' || drift === 'forced';
      if (follow) {
        await payload.update({
          collection: 'posts',
          id: ensured,
          data: {
            ...postData,
            // Public unless stated, as on create
            visibility: post.visibility ?? 'public',
            // Sent as it is: `formatSlug` would rebuild a missing one from the
            // title
            slug: post.slug,
            _status: post.draft ? 'draft' : 'published'
          },
          context: { seedAction: true },
          locale: ctx.locale,
          req: { transactionID }
        });
        toStamp.push({ collection: 'posts', id: ensured });
      }
      outcomes.push({
        collection: 'posts',
        identifier: post.slug,
        action: follow ? 'updated' : 'existed',
        drift,
        ...(meta ? { meta } : {}),
        ...(drifted ? { content: drifted } : {})
      });
      posts.set(post.slug, ensured);
    }

    if (definition.navigation?.length) {
      // A link that points nowhere is reported and left out. `at` says where
      // in the definition it was, for a child of a group
      const resolveLink = (
        { reference, label }: NavigationLinkDefinition,
        at = ''
      ) => {
        const known = reference.relationTo === 'pages' ? pages : posts;
        const value = known.get(reference.lookupSlug);

        if (value === undefined) {
          unresolved.push({
            blockType: 'navigation',
            field: `${reference.relationTo}${at}`,
            lookup: reference.lookupSlug
          });
          return undefined;
        }

        return {
          reference: { relationTo: reference.relationTo, value },
          labelSource: label ? ('custom' as const) : ('document' as const),
          customLabel: label ?? null
        };
      };

      const items = definition.navigation.flatMap(
        (item, index): Array<NavigationItemData> => {
          if ('children' in item) {
            const children = item.children.flatMap((child, childIndex) => {
              const link = resolveLink(
                child,
                ` (item ${index + 1}, child ${childIndex + 1})`
              );
              return link ? [link] : [];
            });
            // A group with nothing to open to is dropped, as a dangling link is
            return children.length ? [{ label: item.label, children }] : [];
          }

          const link = resolveLink(item);
          return link ? [{ ...link, appearance: item.appearance }] : [];
        }
      );

      // Fresh: the definition's label and appearance win for an item it names,
      // the same way its stated site settings do
      const { navigation } = await ensureNavigation(
        payload,
        { items, tenant: tenant.id },
        { ...ctx, definitionWins: fresh }
      );
      record('navigation', tenantSlug, navigation);
    }

    if (definition.siteSettings) {
      const { general, legal, ...rest } = definition.siteSettings;
      // Named by slug in the definition, stored by id below
      const { customThemes: themeRefs, ...generalRest } = general ?? {};

      // These name a page the same way everything else does, so they have to
      // be resolved the same way. Spreading them through put the reference
      // object itself into the database
      const page = (ref: { lookupSlug: string } | undefined, field: string) => {
        if (!ref) {
          return undefined;
        }
        const id = pages.get(ref.lookupSlug);
        if (id === undefined) {
          unresolved.push({
            blockType: 'site-settings',
            field,
            lookup: ref.lookupSlug
          });
          return undefined;
        }
        return id;
      };

      record(
        'site-settings',
        tenantSlug,
        await ensureSiteSetting(
          payload,
          {
            ...rest,
            // Always present: `ensureSiteSetting` reads through it when
            // filling in what a document is missing
            general: {
              ...generalRest,
              // Not null in the database and without a default, so a workspace
              // that has no settings row yet cannot get one without this.
              // `ctx.locale` is the tenant's own: its settings, else the
              // first locale it supports
              defaultLocale: general?.defaultLocale ?? ctx.locale,
              landingPage: page(general?.landingPage, 'landingPage'),
              ...(themeRefs && {
                customThemes: themeRefs.flatMap(({ lookupSlug }) => {
                  const id = customThemes.get(lookupSlug);
                  if (id === undefined) {
                    unresolved.push({
                      blockType: 'site-settings',
                      field: 'customThemes',
                      lookup: lookupSlug
                    });
                    return [];
                  }
                  return [id];
                })
              })
            },
            ...(legal && {
              legal: {
                privacyPage: page(legal.privacyPage, 'privacyPage'),
                termsPage: page(legal.termsPage, 'termsPage')
              }
            }),
            tenant: tenant.id
          },
          { ...ctx, definitionWins: fresh }
        )
      );
    } else {
      // No stated settings: a new workspace still needs a working app, so it
      // gets the platform's defaults. An existing one keeps what it has.
      const { totalDocs: existingSettings } = await payload.count({
        collection: 'site-settings',
        where: { tenant: { equals: tenant.id } },
        req: { transactionID }
      });
      const landingPage = pages.get('home');

      if (!existingSettings) {
        if (landingPage === undefined) {
          unresolved.push({
            blockType: 'site-settings',
            field: 'general.landingPage',
            lookup: 'home'
          });
        } else {
          record(
            'site-settings',
            tenantSlug,
            await ensureSiteSetting(
              payload,
              defaultSiteSettings(
                { ...tenant, slug: tenantSlug },
                { landingPage, locale: ctx.locale }
              ),
              ctx
            )
          );
        }
      }
    }

    // Last, so every document a twin translates exists in the main locale
    const translations: Array<TranslationOutcome> = [];
    for (const [locale, twin] of Object.entries(
      definition.translations ?? {}
    )) {
      const skip = (reason: string) =>
        translations.push({
          locale,
          collection: 'tenants',
          identifier: tenantSlug,
          action: 'skipped',
          reason
        });

      if (locale === ctx.locale) {
        skip('it is the locale the definition is written in');
        continue;
      }
      // Skipped rather than refused, so the deploy and the tenant's own
      // change can land in either order
      if (!(tenant.supportedLocales ?? []).includes(locale as never)) {
        skip('the tenant does not support it');
        continue;
      }

      // The twin states the same references, which resolve to the same
      // documents; anything that leads nowhere is already reported once
      const ignored: Array<UnresolvedReference> = [];

      const translate = async (
        collection: CollectionSlug,
        identifier: string,
        id: number | undefined,
        twinData: Record<string, unknown>,
        mainData: () => Promise<Record<string, unknown>>
      ) => {
        if (id === undefined) return;
        const fields = payload.collections[collection].config.fields;
        const blocks = payload.config.blocks ?? [];
        const read = (readLocale: TypedLocale, fallback: boolean) =>
          payload
            .findByID({
              collection,
              id,
              depth: 0,
              locale: readLocale,
              ...(fallback ? {} : { fallbackLocale: false as const }),
              req: { transactionID }
            })
            .then(fieldsOf);

        // Fill gaps, as the main locale does: what this run wrote gets its
        // copy, and one that already existed only while nobody wrote the
        // locale. A fresh apply's site settings are the definition's to write.
        // Drift in this locale is not reported: `metaOutcome` and
        // `contentOutcome` compare the main locale only
        const { action } =
          outcomes.find(
            (outcome) =>
              outcome.collection === collection &&
              outcome.identifier === identifier
          ) ?? {};
        const ours =
          action !== 'existed' || (fresh && collection === 'site-settings');

        if (
          !ours &&
          hasLocalizedContent(
            fields,
            await read(locale as TypedLocale, false),
            blocks
          )
        ) {
          translations.push({ locale, collection, identifier, action: 'kept' });
          return;
        }

        const current = await read(ctx.locale, true);
        // The copy goes into the rows by position, which only holds while
        // they are still the ones the definition states
        if (
          !ours &&
          !matchesStatedCopy(fields, current, await mainData(), blocks)
        ) {
          translations.push({
            locale,
            collection,
            identifier,
            action: 'skipped',
            reason: 'its copy in the main locale has changed since'
          });
          return;
        }
        const data = localizedUpdate(fields, current, twinData, blocks);
        if (!Object.keys(data).length) return;
        // `formatSlug` rebuilds a missing slug from the name or title it is
        // sent, which here is the twin's: the slug is not localized, so that
        // would rename the document in every locale
        if (typeof current['slug'] === 'string') {
          data['slug'] = current['slug'];
        }

        await payload.update({
          collection,
          id,
          data,
          locale: locale as TypedLocale,
          req: { transactionID }
        });
        translations.push({
          locale,
          collection,
          identifier,
          action: 'written'
        });
      };

      // The schema holds the twin to the definition's lists, item by item, so
      // the main locale's item sits at the same index
      const tourData = async (
        tour: NonNullable<typeof twin.tours>[number]
      ) => ({
        ...(await tourCopy(tour)),
        itinerary: (tour.itinerary ?? []).map(
          ({ places: _places, ...day }) => day
        )
      });
      const reusableData = async (
        item: NonNullable<typeof twin.reusableContent>[number]
      ) => ({
        layout: await layoutOf<ReusableContent['layout']>(item.layout, ignored),
        title: item.title
      });

      for (const [index, category] of (twin.categories ?? []).entries()) {
        await translate(
          'categories',
          category.slug,
          categories.get(category.slug),
          category,
          async () => definition.categories?.[index] ?? {}
        );
      }
      for (const [index, form] of (twin.forms ?? []).entries()) {
        await translate(
          'forms',
          form.title,
          forms.get(form.title),
          formData(form),
          async () => {
            const main = definition.forms?.[index];
            return main ? formData(main) : {};
          }
        );
      }
      for (const [index, item] of (twin.reusableContent ?? []).entries()) {
        await translate(
          'reusable-content',
          item.title,
          reusableContent.get(item.title),
          await reusableData(item),
          async () => {
            const main = definition.reusableContent?.[index];
            return main ? reusableData(main) : {};
          }
        );
      }
      for (const [index, place] of (twin.places ?? []).entries()) {
        await translate(
          'places',
          place.name,
          places.get(place.name),
          place,
          async () => definition.places?.[index] ?? {}
        );
      }
      for (const [index, tour] of (twin.tours ?? []).entries()) {
        await translate(
          'tours',
          tour.slug,
          tours.get(tour.slug),
          await tourData(tour),
          async () => {
            const main = definition.tours?.[index];
            return main ? tourData(main) : {};
          }
        );
      }
      for (const [index, page] of twin.pages.entries()) {
        await translate(
          'pages',
          page.slug,
          pages.get(page.slug),
          await pageContent(page, ignored),
          async () => {
            const main = definition.pages[index];
            return main ? pageContent(main, ignored) : {};
          }
        );
      }
      for (const [index, post] of (twin.posts ?? []).entries()) {
        await translate(
          'posts',
          post.slug,
          posts.get(post.slug),
          await postCopy(post),
          async () => {
            const main = definition.posts?.[index];
            return main ? postCopy(main) : {};
          }
        );
      }
      // Navigation holds nothing localized: its labels are read before the
      // site knows its locale. The settings' footer is
      if (twin.siteSettings?.footer) {
        const { docs } = await payload.find({
          collection: 'site-settings',
          where: { tenant: { equals: tenant.id } },
          depth: 0,
          limit: 1,
          req: { transactionID }
        });
        await translate(
          'site-settings',
          tenantSlug,
          docs[0]?.id,
          { footer: twin.siteSettings.footer },
          async () => ({ footer: definition.siteSettings?.footer })
        );
      }
    }

    // The settings now point at the new landing page, so the old one can go
    if (handover?.replaced) {
      await payload.delete({
        collection: 'pages',
        id: handover.id,
        req: { transactionID }
      });
      (handover.owned ? removed : visitorRemoved).push({
        collection: 'pages',
        identifier: handover.slug,
        id: handover.id
      });
    }

    // After every write of the run, translations included, so the stamp is the
    // `updatedAt` the document is left with
    for (const { collection, id } of toStamp) {
      await stampApplied(payload, collection, id, transactionID);
    }

    // Inside the transaction, so a dry run leaves the flag as it was. Written
    // with overrideAccess: the field accepts no other writer
    const showcase = await syncShowcaseFlag(
      payload,
      tenant,
      tenantSlug,
      definition,
      transactionID
    );

    // Read inside the transaction, so documents this run just created are not
    // reported as extra — the definition names them by construction
    const extra = await findExtraDocuments(payload, definition, tenant.id, {
      transactionID
    });

    // A reference that led nowhere is a page shipping without its image. Refuse
    // the whole apply rather than commit a site that is quietly incomplete
    const keep = !dryRun && unresolved.length === 0;

    await (keep
      ? payload.db.commitTransaction(transactionID)
      : payload.db.rollbackTransaction(transactionID));

    // Only now: the rows are committed, so a file removed here can never be
    // the file of a row a rollback brings back. A dry run removes nothing and
    // reports what it would remove
    const removeMedia = async <T extends { id: number; identifier: string }>(
      media: ReadonlyArray<T>,
      into: Array<T>
    ) => {
      for (const file of media) {
        if (!keep) {
          into.push(file);
          continue;
        }
        try {
          await payload.delete({ collection: 'media', id: file.id });
          into.push(file);
        } catch (error) {
          // The apply itself has committed; a file that would not go is left
          // and said so, rather than failing a write that already happened
          payload.logger.warn(
            `Fresh apply left media '${file.identifier}' in place: ${String(error)}`
          );
        }
      }
    };
    await removeMedia(droppedMedia, removed);

    return {
      tenant: { slug: tenantSlug, id: tenant.id },
      dryRun: !keep,
      outcomes,
      translations,
      unresolved,
      extra,
      fresh,
      reset,
      removed,
      visitorRemoved,
      showcase,
      // Only the collections an apply owns: navigation and site settings are
      // one per tenant, always found, and never removed
      // Only recreated collections: a reused one is expected to be found, and
      // navigation and site settings are one per tenant and never removed
      kept: fresh
        ? outcomes.filter(
            ({ action, collection, drift }) =>
              // The landing page rewritten in place was kept, too. One that
              // `update` overwrote was not left as it is
              action !== 'created' &&
              drift !== 'forced' &&
              (managedCollectionSlugs as ReadonlyArray<string>).includes(
                collection
              ) &&
              FRESH_POLICY[collection as ManagedCollectionSlug] === 'recreate'
          )
        : []
    };
  } catch (error) {
    await payload.db.rollbackTransaction(transactionID);
    throw error;
  }
}

/**
 * Refuse `update` entries that name no page or post in the definition.
 *
 * Before anything is read: a typo would otherwise leave the document the
 * operator meant as it is, under a plan that reads as if it were updated.
 *
 * @throws When an entry is malformed or names nothing the definition states
 */
export function refuseUnknownUpdates(
  definition: Pick<SiteDefinition, 'pages' | 'posts'>,
  update: ReadonlyArray<string>
): void {
  const known = new Set([
    ...definition.pages.map(({ slug }) => `pages/${slug}`),
    ...(definition.posts ?? []).map(({ slug }) => `posts/${slug}`)
  ]);
  const unknown = update.filter((entry) => !known.has(entry));

  if (unknown.length) {
    throw new Error(
      `--update names no page or post in the definition: ${unknown.join(', ')}. ` +
        'Name each as pages/<slug> or posts/<slug>.'
    );
  }
}

/**
 * Refuse a reset of anything but a showcase, before a transaction starts.
 *
 * The flag alone is not enough, nor the slug alone: a self-serve workspace
 * can carry a registry slug, and a reset deletes everything its definition
 * did not create. All three must agree, and the definition must name its
 * landing page, which the reset hands over to.
 *
 * @throws When the tenant is not a showcase this definition belongs to
 */
function refuseUnlessShowcase(
  tenant: Pick<Tenant, 'showcase'>,
  tenantSlug: string,
  definition: SiteDefinition
): void {
  const entry = showcaseFor(tenantSlug);
  const why = !entry
    ? `'${tenantSlug}' is not in the showcase registry`
    : !tenant.showcase
      ? `'${tenantSlug}' is not flagged as a showcase`
      : entry.definition.name !== definition.name
        ? `'${definition.name}' is not the registry's definition for '${tenantSlug}' ('${entry.definition.name}')`
        : !definition.siteSettings?.general?.landingPage
          ? `'${definition.name}' names no landing page to hand over to`
          : null;

  if (why) {
    throw new Error(`Refusing to reset: ${why}. Nothing was read or written.`);
  }
}

/**
 * Makes the tenant's `showcase` flag match the registry: on for a slug it
 * lists when this is the registry's definition for it, off otherwise. Written
 * only when it differs.
 *
 * The definition is loaded from a file, so it is checked against the
 * registry's by name rather than identity. Another definition is warned
 * about, not refused, since it can be deliberate, and it leaves the flag off:
 * a self-serve workspace that took a registry slug before its showcase was
 * provisioned must never be reset at night.
 */
async function syncShowcaseFlag(
  payload: Payload,
  tenant: Pick<Tenant, 'id' | 'showcase'>,
  tenantSlug: string,
  definition: SiteDefinition,
  transactionID: string | number
): Promise<ApplyReport['showcase']> {
  const entry = showcaseFor(tenantSlug);
  const wanted = entry?.definition.name === definition.name;
  const warnings: Array<string> = [];

  if (entry && !wanted) {
    warnings.push(
      `'${tenantSlug}' is a showcase slug, and its definition is '${entry.definition.name}', but '${definition.name}' was applied. The tenant is not flagged as a showcase, so the nightly reset leaves it alone.`
    );
  }

  if (Boolean(tenant.showcase) === wanted) {
    return { change: 'unchanged', warnings };
  }

  await payload.update({
    collection: 'tenants',
    id: tenant.id,
    data: { showcase: wanted },
    depth: 0,
    overrideAccess: true,
    req: { transactionID }
  });

  return { change: wanted ? 'set' : 'cleared', warnings };
}

/** The landing page a fresh apply cannot delete up front. */
type LandingHandover = {
  id: number;
  /** Its slug before it was set aside, for the report */
  slug: string;
  /** Whether a new landing page takes over, so the old one is removed at the end */
  replaced: boolean;
  /** Whether this definition created it; a reset also hands over a visitor's */
  owned: boolean;
};

/**
 * Keep the tenant's landing page out of a fresh apply's up-front removal.
 *
 * The settings require a landing page — the column is not null, and its
 * foreign key sets null on delete — so the page cannot be deleted while it is
 * the landing page. When the definition names a landing page of its own, the
 * old one is renamed out of the way, the apply creates the new one and points
 * the settings at it, and the old one is removed last. When the definition
 * names none, there is nothing to hand over to, so the page is simply kept.
 *
 * Only a page this definition created is touched; any other landing page is
 * not the apply's to remove. A reset is the exception: a visitor's landing
 * page goes too, and its definition always names one to hand over to.
 */
async function setAsideLandingPage(
  payload: Payload,
  definition: SiteDefinition,
  tenantId: number,
  {
    locale,
    transactionID,
    reset
  }: {
    locale: TypedLocale;
    transactionID: string | number | undefined;
    reset: boolean;
  }
): Promise<LandingHandover | undefined> {
  const { docs } = await payload.find({
    collection: 'site-settings',
    where: { tenant: { equals: tenantId } },
    depth: 0,
    limit: 1,
    req: { transactionID }
  });
  const landing = docs[0]?.general?.landingPage;
  if (typeof landing !== 'number') {
    return undefined;
  }

  const page = await payload.findByID({
    collection: 'pages',
    id: landing,
    depth: 0,
    disableErrors: true,
    req: { transactionID }
  });
  if (!page) {
    return undefined;
  }
  const owned = page.managedBy === definition.name;
  if (!owned && !reset) {
    return undefined;
  }

  const replaced = Boolean(definition.siteSettings?.general?.landingPage);
  if (replaced) {
    // Frees the slug for the page the apply is about to create
    await payload.update({
      collection: 'pages',
      id: page.id,
      data: { slug: `${page.slug}--replaced-by-fresh-apply` },
      // The page's own language: in any other its required fields are empty,
      // and a Swedish workspace's landing page failed validation in English
      locale,
      req: { transactionID }
    });
  }

  return { id: page.id, slug: page.slug as string, replaced, owned };
}

/** The tenant a definition is applied to. It is never created here. */
async function findTenant(
  payload: Payload,
  slug: string
): Promise<
  Pick<Tenant, 'id' | 'supportedLocales' | 'name' | 'description' | 'showcase'>
> {
  const { docs } = await payload.find({
    collection: 'tenants',
    where: { slug: { equals: slug } },
    depth: 0,
    limit: 2
  });

  if (docs.length === 0) {
    throw new Error(
      `No tenant with slug '${slug}'. A definition is applied to a workspace that already exists — create it first.`
    );
  }
  if (docs.length > 1) {
    throw new Error(`More than one tenant has the slug '${slug}'`);
  }

  return docs[0];
}
