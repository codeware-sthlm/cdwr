import type { BlockDefinition } from '@codeware/shared/util/seed';

/**
 * Turns the `lookup*` references in a block into the ids just created.
 *
 * Resolved **per block type** rather than by walking for anything shaped like a
 * reference. `lookupTitle` means a form on one block and a reusable-content
 * document on another, so a generic walker would have to guess, and would guess
 * silently. The blocks that carry references are a closed list — being
 * explicit costs a switch and removes the guessing.
 */
export type ReferenceResolver = {
  media: (filename: string) => number | undefined;
  tag: (slug: string) => number | undefined;
  category: (slug: string) => number | undefined;
  form: (title: string) => number | undefined;
  customComponent: (slug: string) => number | undefined;
  reusableContent: (slug: string) => number | undefined;
};

/** What could not be resolved, so a caller can refuse rather than drop it. */
export type UnresolvedReference = {
  blockType: string;
  field: string;
  lookup: string;
};

type AnyBlock = Record<string, unknown>;

const lookupValue = (value: unknown, key: string): string | undefined => {
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const held = (value as Record<string, unknown>)[key];
  return typeof held === 'string' ? held : undefined;
};

/**
 * Resolves one block's references.
 *
 * @param block - The block as the definition states it
 * @param resolver - How to turn each kind of reference into an id
 * @param unresolved - Collects what could not be found, in order
 * @returns The block with ids in place of references
 */
export function resolveBlockReferences(
  block: BlockDefinition,
  resolver: ReferenceResolver,
  unresolved: Array<UnresolvedReference> = []
): AnyBlock {
  const source = block as AnyBlock;
  const blockType = String(source['blockType']);

  /**
   * Replaces one field, recording it when the reference leads nowhere. A
   * field inside a group is read from the group and reported by its path.
   */
  const swap = (
    field: string,
    lookupKey: string,
    find: (value: string) => number | undefined,
    group: { values: AnyBlock; path: string } = { values: source, path: field }
  ): AnyBlock => {
    const lookup = lookupValue(group.values[field], lookupKey);

    // A field the definition left out stays left out
    if (lookup === undefined) {
      return {};
    }

    const id = find(lookup);
    if (id === undefined) {
      unresolved.push({ blockType, field: group.path, lookup });
      return {};
    }

    return { [field]: id };
  };

  /**
   * Replaces a list of references, keeping those that resolve and recording
   * each one that doesn't.
   */
  const swapMany = (
    field: string,
    lookupKey: string,
    find: (value: string) => number | undefined
  ): AnyBlock => {
    const values = source[field];
    if (!Array.isArray(values)) {
      return {};
    }

    return {
      [field]: values.flatMap((value) => {
        const lookup = lookupValue(value, lookupKey);
        const id = lookup === undefined ? undefined : find(lookup);

        if (id === undefined) {
          unresolved.push({
            blockType,
            field,
            lookup: lookup ?? '(not a reference)'
          });
          return [];
        }
        return [id];
      })
    };
  };

  switch (blockType) {
    case 'hero':
    case 'feature-section':
    case 'image':
      return {
        ...source,
        ...swap('media', 'lookupFilename', resolver.media)
      };

    case 'callout':
      return {
        ...source,
        ...swap('image', 'lookupFilename', resolver.media)
      };

    case 'gallery': {
      // Each photo carries its own image reference, reported by its index
      const items = Array.isArray(source['items'])
        ? source['items']
        : undefined;
      return {
        ...source,
        ...(items
          ? {
              items: items.map((item, index) => ({
                ...item,
                ...swap('image', 'lookupFilename', resolver.media, {
                  values: item as AnyBlock,
                  path: `items[${index}].image`
                })
              }))
            }
          : {})
      };
    }

    case 'form':
      return { ...source, ...swap('form', 'lookupTitle', resolver.form) };

    case 'custom-component':
      return {
        ...source,
        ...swap('component', 'lookupSlug', resolver.customComponent)
      };

    case 'reusable-content':
      return {
        ...source,
        ...swap('reusableContent', 'lookupTitle', resolver.reusableContent)
      };

    case 'testimonial': {
      // The avatar belongs to the author group; the logo to the block
      const author = source['author'];
      return {
        ...source,
        ...(author && typeof author === 'object'
          ? {
              author: {
                ...author,
                ...swap('avatar', 'lookupFilename', resolver.media, {
                  values: author as AnyBlock,
                  path: 'author.avatar'
                })
              }
            }
          : {}),
        ...swap('logo', 'lookupFilename', resolver.media)
      };
    }

    case 'letter': {
      // Both pictures belong to the signature group
      const signature = source['signature'];
      return {
        ...source,
        ...(signature && typeof signature === 'object'
          ? {
              signature: {
                ...signature,
                ...swap('portrait', 'lookupFilename', resolver.media, {
                  values: signature as AnyBlock,
                  path: 'signature.portrait'
                }),
                ...swap('signatureImage', 'lookupFilename', resolver.media, {
                  values: signature as AnyBlock,
                  path: 'signature.signatureImage'
                })
              }
            }
          : {})
      };
    }

    case 'file-area':
      return {
        ...source,
        ...swap('media', 'lookupFilename', resolver.media),
        ...swapMany('tags', 'lookupSlug', resolver.tag)
      };

    case 'posts':
      return {
        ...source,
        ...swapMany('categories', 'lookupSlug', resolver.category)
      };

    // The other blocks point at nothing, so there is nothing to resolve
    default:
      return source;
  }
}
