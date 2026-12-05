import type { Block, Field } from 'payload';

type Id = number | string;

const MEDIA = 'media';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const asArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value == null ? [] : [value];

const isId = (value: unknown): value is Id =>
  typeof value === 'number' || (typeof value === 'string' && value !== '');

/** An id, or a populated document carrying one */
const toId = (value: unknown): Id | undefined => {
  if (isId(value)) {
    return value;
  }
  return isRecord(value) && isId(value.id) ? value.id : undefined;
};

const collectReference = (
  relationTo: string | string[],
  value: unknown,
  out: Set<Id>
) => {
  for (const item of asArray(value)) {
    // Polymorphic values are `{ relationTo, value }`
    if (Array.isArray(relationTo)) {
      if (isRecord(item) && item.relationTo === MEDIA) {
        const id = toId(item.value);
        if (id !== undefined) out.add(id);
      }
    } else if (relationTo === MEDIA) {
      const id = toId(item);
      if (id !== undefined) out.add(id);
    }
  }
};

const resolveBlock = (
  field: Extract<Field, { type: 'blocks' }>,
  slug: unknown,
  globalBlocks: Block[]
): Block | undefined => {
  const candidates = field.blockReferences ?? field.blocks;
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      if (candidate === slug) {
        return globalBlocks.find((block) => block.slug === slug);
      }
    } else if (candidate.slug === slug) {
      return candidate;
    }
  }
  return undefined;
};

/**
 * Walks a Lexical state: block nodes hold fields of a globally registered
 * block. The upload feature is disabled, so upload nodes are not read.
 */
const walkLexical = (
  node: unknown,
  globalBlocks: Block[],
  out: Set<Id>
): void => {
  if (!isRecord(node)) {
    return;
  }

  if (
    (node.type === 'block' || node.type === 'inlineBlock') &&
    isRecord(node.fields)
  ) {
    const block = globalBlocks.find(
      (candidate) =>
        candidate.slug === (node.fields as Record<string, unknown>).blockType
    );
    if (block) {
      walkFields(block.fields, node.fields, globalBlocks, out);
    }
  }

  walkLexical(node.root, globalBlocks, out);
  for (const child of asArray(node.children)) {
    walkLexical(child, globalBlocks, out);
  }
};

const walkFields = (
  fields: Field[],
  data: unknown,
  globalBlocks: Block[],
  out: Set<Id>
): void => {
  if (!isRecord(data)) {
    return;
  }

  for (const field of fields) {
    // A virtual field is filled on read, not chosen: the file area's `files` come from its tags
    if ('virtual' in field && field.virtual) {
      continue;
    }
    switch (field.type) {
      case 'row':
      case 'collapsible':
        walkFields(field.fields, data, globalBlocks, out);
        break;
      case 'tabs':
        for (const tab of field.tabs) {
          walkFields(
            tab.fields,
            'name' in tab && tab.name ? data[tab.name] : data,
            globalBlocks,
            out
          );
        }
        break;
      case 'group':
        walkFields(
          field.fields,
          'name' in field && field.name ? data[field.name] : data,
          globalBlocks,
          out
        );
        break;
      case 'array':
        for (const row of asArray(data[field.name])) {
          walkFields(field.fields, row, globalBlocks, out);
        }
        break;
      case 'blocks':
        for (const row of asArray(data[field.name])) {
          if (!isRecord(row)) continue;
          const block = resolveBlock(field, row.blockType, globalBlocks);
          if (block) {
            walkFields(block.fields, row, globalBlocks, out);
          }
        }
        break;
      case 'upload':
      case 'relationship':
        collectReference(field.relationTo, data[field.name], out);
        break;
      case 'richText':
        walkLexical(data[field.name], globalBlocks, out);
        break;
      default:
        break;
    }
  }
};

/**
 * Every media id a document points at, found by walking the field config.
 *
 * @param fields The collection's fields
 * @param data The saved document
 * @param globalBlocks `config.blocks`, which `blockReferences` and rich text
 *   blocks resolve against
 */
export const collectMediaIds = (
  fields: Field[],
  data: unknown,
  globalBlocks: Block[] = []
): Id[] => {
  const out = new Set<Id>();
  walkFields(fields, data, globalBlocks, out);
  return [...out];
};
