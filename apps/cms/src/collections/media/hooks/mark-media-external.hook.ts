import type { CollectionAfterChangeHook, TypedLocale } from 'payload';

import { collectMediaIds } from './collect-media-ids';

/**
 * Marks every media item the saved document points at as external, since
 * visitors load the file without authentication. Never unsets the flag.
 *
 * Only media of the document's own tenant is marked. With localization the
 * document is read in every locale, since `doc` holds the request locale only.
 *
 * The update shares the save's transaction. A failure, thrown or reported in
 * the result, is not caught: it would leave that transaction aborted, so the
 * save fails with it.
 *
 * @param publishedOnly Skip drafts, for collections with versions
 */
export const markMediaExternal =
  ({ publishedOnly }: { publishedOnly: boolean }): CollectionAfterChangeHook =>
  async ({ doc, collection, req }) => {
    if (publishedOnly && doc._status !== 'published') {
      return doc;
    }

    const { payload } = req;
    const { blocks, localization } = payload.config;

    const docs: unknown[] = localization
      ? await Promise.all(
          localization.localeCodes.map((locale) =>
            payload.findByID({
              collection: collection.slug,
              id: doc.id,
              // localeCodes is typed string[]; the config generates the same codes
              locale: locale as TypedLocale,
              depth: 0,
              ...(publishedOnly ? { draft: false } : {}),
              overrideAccess: true,
              req
            })
          )
        )
      : [doc];

    const ids = [
      ...new Set(
        docs.flatMap((data) => collectMediaIds(collection.fields, data, blocks))
      )
    ];

    if (ids.length === 0) {
      return doc;
    }

    // Populated or an id. A document without a tenant marks nothing, since the update would reach
    // every tenant's media
    const tenantId =
      doc.tenant && typeof doc.tenant === 'object' ? doc.tenant.id : doc.tenant;
    if (!tenantId) {
      return doc;
    }

    const { errors } = await payload.update({
      collection: 'media',
      where: {
        and: [
          { id: { in: ids } },
          // `not_equals` is SQL `!=`, which skips a NULL flag
          {
            or: [
              { external: { equals: false } },
              { external: { exists: false } }
            ]
          },
          { tenant: { equals: tenantId } }
        ]
      },
      data: { external: true },
      depth: 0,
      select: { external: true },
      overrideAccess: true,
      req
    });

    if (errors.length > 0) {
      throw new Error(
        `Could not mark media as external: ${errors
          .map(({ id, message }) => `${id}: ${message}`)
          .join('; ')}`
      );
    }

    return doc;
  };
