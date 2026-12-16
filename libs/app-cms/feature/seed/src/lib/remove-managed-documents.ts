import {
  type ManagedCollectionSlug,
  type TenantCollectionSlug,
  managedCollectionSlugs
} from '@codeware/app-cms/util/definitions';
import type { SiteDefinition } from '@codeware/shared/util/seed';
import type { Payload } from 'payload';

import { type ExtraDocument, identifierField } from './find-extra-documents';

/** A document a fresh apply removed, or in a dry run would remove. */
export type RemovedDocument = {
  collection: ManagedCollectionSlug;
  /** The slug, filename or title the tenant knew it by */
  identifier: string;
  id: number;
};

/**
 * What a fresh apply does with each collection the definition owns.
 *
 * - `recreate` — everything the definition created is removed and created
 *   again, so edits made in the admin are replaced.
 * - `reuse` — what the definition still names is kept as it is, and only what
 *   it dropped is removed. Media is here because deleting it deletes its file
 *   outside the transaction, so a dry run or a failed apply would roll the row
 *   back and lose the file. Tags are here because reused media points at them:
 *   a recreated tag has a new id, and every file area built on it would empty.
 *   Categories likewise: an editor's or a drafted post points at them, and a
 *   recreated category would leave it uncategorised.
 * - `keep` — nothing is removed, not even what the definition dropped. Tours
 *   carry bookings: a signup's `tour` is required while its foreign key is
 *   `ON DELETE set null`, so deleting a tour with signups fails, and in
 *   production it would cut bookings loose. Places stay because tours point
 *   at them. Taking one down is an editor's decision.
 *
 * A `Record`, so a collection given `managedBy` without a policy fails the
 * build instead of being quietly skipped.
 */
export const FRESH_POLICY = {
  posts: 'recreate',
  pages: 'recreate',
  'reusable-content': 'recreate',
  forms: 'recreate',
  // Only decisions are stated and the tokens are derived, so a recreated
  // theme is the same theme
  'custom-themes': 'recreate',
  // The source is the decision; the build is derived and queued again
  'custom-components': 'recreate',
  categories: 'reuse',
  tags: 'reuse',
  media: 'reuse',
  places: 'keep',
  tours: 'keep'
} as const satisfies Record<
  ManagedCollectionSlug,
  'recreate' | 'reuse' | 'keep'
>;

/**
 * The order recreated collections are removed in: whatever points at a
 * document goes before it. Pages reference reusable content, which in turn references forms; pages and reusable
 * content place custom components.
 */
const RECREATE_ORDER = [
  'posts',
  'pages',
  'reusable-content',
  'forms',
  'custom-themes',
  'custom-components'
] as const;

/** Every collection whose policy is `recreate` is in the order, and no other. */
type Ordered = (typeof RECREATE_ORDER)[number];
type Recreated = {
  [K in ManagedCollectionSlug]: (typeof FRESH_POLICY)[K] extends 'recreate'
    ? K
    : never;
}[ManagedCollectionSlug];
type SameSet = [Recreated] extends [Ordered]
  ? [Ordered] extends [Recreated]
    ? true
    : 'the removal order names a collection that is not recreated'
  : 'a recreated collection is missing from the removal order';
const orderCoversEveryRecreated: SameSet = true;
void orderCoversEveryRecreated;

/**
 * Remove everything a definition created in its recreated collections, so it
 * can be applied afresh.
 *
 * Only documents whose `managedBy` is this definition's name are touched. A
 * document with no `managedBy` — an editor's, or one created before the field
 * existed — is never removed by this or any other path; if the definition
 * names it, the apply that follows finds it and leaves it as it is.
 *
 * Runs inside the caller's transaction, so a dry run removes nothing. None of
 * these collections holds a file, which is what makes that true.
 *
 * @returns What was removed, in the order it was removed
 */
export async function removeRecreatedDocuments(
  payload: Payload,
  definition: SiteDefinition,
  tenantId: number,
  options: {
    transactionID: string | number | undefined;
    /** Pages to leave for the caller, such as the landing page being handed over */
    exceptPages?: ReadonlyArray<number>;
  }
): Promise<Array<RemovedDocument>> {
  const { transactionID, exceptPages = [] } = options;
  const removed: Array<RemovedDocument> = [];

  for (const collection of RECREATE_ORDER) {
    const { docs } = await payload.find({
      collection,
      where: {
        and: [
          { tenant: { equals: tenantId } },
          { managedBy: { equals: definition.name } }
        ]
      },
      // Payload's unbounded query; a capped one would leave documents behind
      limit: 0,
      depth: 0,
      pagination: false,
      req: { transactionID }
    });

    for (const doc of docs) {
      if (collection === 'pages' && exceptPages.includes(doc.id as number)) {
        continue;
      }

      await payload.delete({ collection, id: doc.id, req: { transactionID } });

      const identifier = (doc as unknown as Record<string, unknown>)[
        identifierField[collection]
      ];
      removed.push({
        collection,
        identifier:
          typeof identifier === 'string' ? identifier : String(doc.id),
        id: doc.id as number
      });
    }
  }

  return removed;
}

/**
 * Refuse a fresh apply that would cut form submissions loose from their form.
 *
 * A submission's `form` is `ON DELETE SET NULL`, so recreating a form keeps
 * its submissions but loses which form they answered. Each form of this
 * definition that has any is named, with its count.
 *
 * @throws If any form this definition created has submissions
 */
export async function refuseFormsWithSubmissions(
  payload: Payload,
  definition: SiteDefinition,
  tenantId: number,
  options: { transactionID: string | number | undefined }
): Promise<void> {
  const { transactionID } = options;
  const { docs: forms } = await payload.find({
    collection: 'forms',
    where: {
      and: [
        { tenant: { equals: tenantId } },
        { managedBy: { equals: definition.name } }
      ]
    },
    limit: 0,
    depth: 0,
    pagination: false,
    req: { transactionID }
  });

  const answered: Array<string> = [];
  for (const form of forms) {
    const { totalDocs } = await payload.count({
      collection: 'form-submissions',
      where: { form: { equals: form.id } },
      req: { transactionID }
    });
    if (totalDocs > 0) {
      answered.push(`  ${form.title} (${totalDocs} submission(s))`);
    }
  }

  if (answered.length) {
    throw new Error(
      [
        `A fresh apply would recreate ${answered.length} form(s) that have submissions, and the submissions would lose their form:`,
        ...answered,
        'Nothing was written. Export or delete the submissions first, or apply without --fresh.'
      ].join('\n')
    );
  }
}

/**
 * What a fresh apply removes from its reused collections: only what this
 * definition created and has since dropped. Everything it still names stays.
 *
 * @param extra - The tenant's extra documents, as `findExtraDocuments` reports
 */
export const droppedReusedDocuments = (
  extra: ReadonlyArray<ExtraDocument>
): Array<RemovedDocument> =>
  extra
    .filter(
      (
        document
      ): document is ExtraDocument & { collection: ManagedCollectionSlug } =>
        document.owner === 'this-definition' &&
        FRESH_POLICY[document.collection as ManagedCollectionSlug] === 'reuse'
    )
    .map(({ collection, identifier, id }) => ({ collection, identifier, id }));

/** A document a showcase reset removed, or in a dry run would remove. */
export type VisitorRemoval = {
  collection: TenantCollectionSlug;
  /** The slug, filename or title, or `#<id>` for a signup or submission */
  identifier: string;
  id: number;
};

/**
 * What a showcase reset does with each tenant collection. It replaces the
 * fresh apply's up-front removal, so everything goes in one pass in one
 * order. A showcase is a demo anyone may edit, so everything a visitor left
 * goes, whoever made it.
 *
 * - `delete-all` — every document of the tenant. Tours and places are `keep`
 *   in FRESH_POLICY to protect a customer's bookings; a showcase has none
 *   worth keeping, so the reset is the one exception.
 * - `delete-unowned` — every document this definition did not create, named
 *   or not, so the apply creates the definition's own again instead of
 *   finding a visitor's under the same name. What it did create goes as
 *   FRESH_POLICY says: recreated or reused.
 * - `definition-wins` — one per tenant; the apply writes the definition over
 *   it.
 *
 * Media is `delete-unowned` too, and goes before the apply: the apply finds
 * media by the stem of its name, so a visitor's `hero-selfie.jpg` left in
 * place would be taken for the definition's `hero.png`. Its file goes at
 * once, so a reset that then fails leaves that visitor's row without a file
 * until the next night. A dry run deletes no media.
 *
 * A visitor's edit to a document the definition created and fresh reuses (a
 * tag's title, an image's alt text) survives: recreating those would upload
 * every image again every night.
 *
 * A `Record` over every tenant collection, so a new one fails the build until
 * the reset is told what to do with it.
 */
export const RESET_POLICY = {
  'tour-signups': 'delete-all',
  'form-submissions': 'delete-all',
  tours: 'delete-all',
  places: 'delete-all',
  // No definition holds docs, so whatever a visitor wrote goes
  docs: 'delete-all',
  posts: 'delete-unowned',
  pages: 'delete-unowned',
  'reusable-content': 'delete-unowned',
  forms: 'delete-unowned',
  'custom-themes': 'delete-unowned',
  'custom-components': 'delete-unowned',
  categories: 'delete-unowned',
  tags: 'delete-unowned',
  media: 'delete-unowned',
  navigation: 'definition-wins',
  'site-settings': 'definition-wins'
} as const satisfies Record<
  TenantCollectionSlug,
  'delete-all' | 'delete-unowned' | 'definition-wins'
>;

/**
 * The order a reset deletes in: whatever points at a document goes before
 * it. Several references are `NOT NULL` with `ON DELETE SET NULL`, which
 * fails rather than clearing: a submission's form, a signup's tour, a form or
 * component placed in reusable content. Media last, after everything that
 * shows it.
 */
const RESET_ORDER = [
  'tour-signups',
  'form-submissions',
  'tours',
  'places',
  'docs',
  'posts',
  'pages',
  'reusable-content',
  'forms',
  'custom-themes',
  'custom-components',
  'categories',
  'tags',
  'media'
] as const;

/** Every collection the reset deletes from is in the order, and no other. */
type ResetOrdered = (typeof RESET_ORDER)[number];
type ResetDeleted = {
  [K in TenantCollectionSlug]: (typeof RESET_POLICY)[K] extends
    'delete-all' | 'delete-unowned'
    ? K
    : never;
}[TenantCollectionSlug];
type ResetSameSet = [ResetDeleted] extends [ResetOrdered]
  ? [ResetOrdered] extends [ResetDeleted]
    ? true
    : 'the reset order names a collection the reset does not delete from'
  : 'a collection the reset deletes from is missing from its order';
const resetOrderCoversEveryDeleted: ResetSameSet = true;
void resetOrderCoversEveryDeleted;

const identifierOf = (
  collection: TenantCollectionSlug,
  doc: { id: number | string }
): string => {
  const field = (identifierField as Partial<Record<string, string>>)[
    collection
  ];
  // Signups and submissions are a visitor's own data: named by id, never by
  // an email address or a message
  const value = field
    ? (doc as unknown as Record<string, unknown>)[field]
    : undefined;
  return typeof value === 'string' ? value : `#${doc.id}`;
};

const managedByOf = (doc: object): unknown =>
  'managedBy' in doc ? doc.managedBy : undefined;

/**
 * Remove what a showcase reset removes, inside the caller's transaction and
 * before the apply: in place of the fresh apply's up-front removal.
 *
 * Within a collection a visitor's documents go first, since one of theirs is
 * likelier to point at the definition's than the other way round.
 *
 * @returns What the definition had created, and what a visitor left
 */
export async function removeForReset(
  payload: Payload,
  definition: SiteDefinition,
  tenantId: number,
  options: {
    transactionID: string | number | undefined;
    /** Pages to leave for the caller, such as the landing page being handed over */
    exceptPages?: ReadonlyArray<number>;
    /** Delete no media: its file would go outside the transaction */
    dryRun: boolean;
  }
): Promise<{
  removed: Array<RemovedDocument>;
  visitorRemoved: Array<VisitorRemoval>;
}> {
  const { transactionID, exceptPages = [], dryRun } = options;
  const removed: Array<RemovedDocument> = [];
  const visitorRemoved: Array<VisitorRemoval> = [];

  for (const collection of RESET_ORDER) {
    const { docs } = await payload.find({
      collection,
      where: { tenant: { equals: tenantId } },
      limit: 0,
      depth: 0,
      pagination: false,
      req: { transactionID }
    });

    const owned = (doc: object) =>
      managedByOf(doc) === definition.name &&
      (managedCollectionSlugs as ReadonlyArray<string>).includes(collection);
    const ordered = [
      ...docs.filter((doc) => !owned(doc)),
      ...docs.filter((doc) => owned(doc))
    ];

    for (const doc of ordered) {
      if (collection === 'pages' && exceptPages.includes(doc.id as number)) {
        continue;
      }
      const isOwned = owned(doc);
      // What the definition created and reuses stays; FRESH_POLICY decides
      if (
        isOwned &&
        RESET_POLICY[collection] === 'delete-unowned' &&
        FRESH_POLICY[collection as ManagedCollectionSlug] !== 'recreate'
      ) {
        continue;
      }

      const entry = {
        collection,
        identifier: identifierOf(collection, doc),
        id: doc.id as number
      };
      if (!(collection === 'media' && dryRun)) {
        await payload.delete({
          collection,
          id: doc.id,
          req: { transactionID }
        });
      }
      if (isOwned) {
        removed.push(entry as RemovedDocument);
      } else {
        visitorRemoved.push(entry);
      }
    }
  }

  return { removed, visitorRemoved };
}
