import { getId } from '@codeware/app-cms/util/misc';
import type { Navigation } from '@codeware/shared/util/payload-types';
import type { CollectionAfterDeleteHook, PayloadRequest } from 'payload';

type Item = NonNullable<Navigation['items']>[number];
type Reference = Item['reference'];

/** Where the request keeps the last clean-up, so the next one waits for it */
const CHAIN_KEY = 'removeDeletedReferences';

/**
 * Whether a reference points at nothing, or at the deleted document.
 */
const isGone = (
  reference: Reference | null | undefined,
  collection: string,
  id: number | string
) =>
  !reference?.value ||
  (reference.relationTo === collection &&
    String(getId(reference.value)) === String(id));

/**
 * The items left once every link to a deleted document is gone, with a group
 * that loses all its links dropped too, since a group must have one.
 */
const keepItems = (
  items: Item[],
  collection: string,
  id: number | string
): Item[] =>
  items.flatMap((item) => {
    if (item.type === 'group') {
      const children = (item.children ?? []).filter(
        (child) => !isGone(child.reference, collection, id)
      );
      return children.length ? [{ ...item, children }] : [];
    }
    return isGone(item.reference, collection, id) ? [] : [item];
  });

/**
 * Drops the tenant's navigation items that link to the deleted document.
 */
const removeFrom = async (
  req: PayloadRequest,
  tenant: number,
  collection: string,
  id: number | string
) => {
  const { docs } = await req.payload.find({
    collection: 'navigation',
    where: { tenant: { equals: tenant } },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req
  });

  for (const navigation of docs) {
    const items = navigation.items ?? [];
    const kept = keepItems(items, collection, id);
    if (JSON.stringify(kept) === JSON.stringify(items)) {
      continue;
    }

    await req.payload.update({
      collection: 'navigation',
      id: navigation.id,
      data: { items: kept },
      depth: 0,
      overrideAccess: true,
      req
    });
    req.payload.logger.info(
      `navigation ${navigation.id}: removed items for deleted ${collection} ${String(id)}`
    );
  }
};

/**
 * Removes the navigation items that link to a page or post deleted for good,
 * so the menu never keeps a row that points at nothing. Moving a post to the
 * trash is an update, not a delete, so its item stays for a restore.
 *
 * An item already pointing at nothing in the same navigation goes in the same
 * write, since the navigation could not be saved with it anyway.
 *
 * A bulk delete runs the hook for every document at once, so each clean-up
 * waits for the one before it: two reads of the same navigation would
 * otherwise each write back the link the other removed. A clean-up that fails
 * is logged and never fails the delete; the site hides a link to nothing.
 */
export const removeDeletedReferences: CollectionAfterDeleteHook = async ({
  collection,
  doc,
  id,
  req
}) => {
  // The workspace delete removes the navigation before its pages and posts
  if (req.context?.['workspaceDelete']) {
    return doc;
  }

  const tenant = getId(doc?.tenant);
  if (!tenant) {
    return doc;
  }

  const previous = req.context[CHAIN_KEY] as Promise<void> | undefined;
  const current = (previous ?? Promise.resolve())
    .then(() => removeFrom(req, tenant, collection.slug, id))
    .catch((error) =>
      req.payload.logger.error(
        `navigation clean-up failed for deleted ${collection.slug} ${String(id)}: ${String(error)}`
      )
    );
  req.context[CHAIN_KEY] = current;
  await current;

  return doc;
};
