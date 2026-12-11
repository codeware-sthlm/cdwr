/** One field or layout block whose stored content is not what the definition writes. */
export type ContentChange = {
  /** The document field: `layout` for a block, else `header`, `title` and so on */
  field: string;
  /** The block's position in the layout, from 0; only for `layout` */
  index?: number;
  blockType?: string;
  /**
   * `added` is a block the definition states past the end of the stored
   * layout, `removed` a stored block past the end of the definition's
   */
  change: 'changed' | 'added' | 'removed';
  /** The first text the definition states that the tenant lacks, shortened */
  excerpt?: string;
};

/** What differs between a document and its definition; absent when nothing does. */
export type ContentDrift = { changes: Array<ContentChange> };

/** About as much of a paragraph as a report line has room for */
const EXCERPT_LENGTH = 80;

/** `rich` when the excerpt comes from rich text, which a report prefers */
type Difference = { excerpt?: string; rich?: boolean };

/** What a report carries of a difference */
const reported = ({ excerpt }: Difference): { excerpt?: string } =>
  excerpt === undefined ? {} : { excerpt };

/**
 * Compares the content a definition would write with what a document holds.
 *
 * Only what the definition states counts. A key it leaves out is a key
 * Payload fills in itself — a block's `id` and `blockName`, a field's
 * `defaultValue` — so the stored side may hold anything there. Blocks are
 * compared by position, and rich text by its paragraphs: their node types
 * and plain text, never the editor's bookkeeping (`version`, `format`,
 * `indent`, `direction` and the like), which an admin save rewrites without
 * changing a word.
 *
 * @param stated - The fields as an apply would write them: references
 *   resolved to ids, markdown converted to Lexical
 * @param held - The same fields read back from the document at depth 0
 * @returns The fields and blocks that differ, or `undefined` when none does
 */
export function contentDrift(
  stated: Record<string, unknown>,
  held: Record<string, unknown> | null | undefined
): ContentDrift | undefined {
  const changes: Array<ContentChange> = [];

  for (const [field, value] of Object.entries(stated)) {
    if (value === undefined) continue;
    const current = held?.[field];

    if (field === 'layout' && Array.isArray(value)) {
      changes.push(...layoutChanges(value, current));
      continue;
    }

    const difference = differs(value, current);
    if (difference) {
      changes.push({ field, change: 'changed', ...reported(difference) });
    }
  }

  return changes.length ? { changes } : undefined;
}

function layoutChanges(
  stated: Array<unknown>,
  held: unknown
): Array<ContentChange> {
  const blocks = Array.isArray(held) ? held : [];
  const changes: Array<ContentChange> = [];

  for (let index = 0; index < Math.max(stated.length, blocks.length); index++) {
    const block = stated[index];
    const current = blocks[index];

    if (index >= stated.length) {
      changes.push({
        field: 'layout',
        index,
        ...blockTypeOf(current),
        change: 'removed'
      });
      continue;
    }

    const difference =
      index >= blocks.length ? firstText(block) : differs(block, current);
    if (difference) {
      changes.push({
        field: 'layout',
        index,
        ...blockTypeOf(block),
        change: index >= blocks.length ? 'added' : 'changed',
        ...reported(difference)
      });
    }
  }

  return changes;
}

const blockTypeOf = (block: unknown): { blockType?: string } => {
  const blockType = isRecord(block) ? block['blockType'] : undefined;
  return typeof blockType === 'string' ? { blockType } : {};
};

/**
 * The difference a report names: one in rich text when there is one, since
 * a block's other strings are mostly settings (`blockType`, a column's
 * `size`) that say nothing about what the page reads.
 */
function telling(
  differences: Array<Difference | undefined>
): Difference | undefined {
  const found = differences.filter((difference) => difference !== undefined);
  return found.find(({ rich }) => rich) ?? found[0];
}

/** How a stated value differs from the stored one, if it does. */
function differs(stated: unknown, held: unknown): Difference | undefined {
  if (stated === undefined) return undefined;

  if (isRichText(stated)) {
    return richTextDiffers(stated, held);
  }

  if (Array.isArray(stated)) {
    const items = Array.isArray(held) ? held : [];
    return (
      telling(
        stated.map((item, index) =>
          index < items.length ? differs(item, items[index]) : firstText(item)
        )
      ) ?? (stated.length === items.length ? undefined : {})
    );
  }

  if (isRecord(stated)) {
    const record = isRecord(held) ? held : {};
    return telling(
      Object.entries(stated).map(([key, value]) => differs(value, record[key]))
    );
  }

  // A stated null and a field Payload left out both mean nothing is there
  if ((stated ?? null) === (held ?? null)) return undefined;

  return typeof stated === 'string'
    ? { excerpt: excerpt(stated, typeof held === 'string' ? held : undefined) }
    : {};
}

function richTextDiffers(
  stated: RichText,
  held: unknown
): Difference | undefined {
  const want = paragraphs(stated);
  const have = isRichText(held) ? paragraphs(held) : [];

  for (let index = 0; index < want.length; index++) {
    const paragraph = want[index];
    const current = have[index];
    if (current?.type === paragraph.type && current.text === paragraph.text) {
      continue;
    }
    return paragraph.text
      ? { excerpt: excerpt(paragraph.text, current?.text), rich: true }
      : {};
  }

  // Every stated paragraph is there; the tenant holds more after them
  return want.length === have.length ? undefined : {};
}

type RichText = { root: { children?: Array<unknown> } };

const isRichText = (value: unknown): value is RichText =>
  isRecord(value) && isRecord(value['root']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A rich text value as its top-level nodes: what kind each is, and its words.
 *
 * The kind carries a heading's tag and a list's type too, so turning a
 * paragraph into a heading counts as a change. Nested node types are left
 * to the text: a link that moves within its paragraph changes no words.
 */
function paragraphs(value: RichText): Array<{ type: string; text: string }> {
  return (value.root.children ?? []).filter(isRecord).map((node) => ({
    type: [node['type'], node['tag'], node['listType']]
      .filter((part) => typeof part === 'string')
      .join(':'),
    text: plainText(node)
  }));
}

function plainText(node: unknown): string {
  if (!isRecord(node)) return '';
  if (typeof node['text'] === 'string') return node['text'];
  const children = Array.isArray(node['children']) ? node['children'] : [];
  return children.map(plainText).join(node['type'] === 'list' ? '\n' : '');
}

/**
 * The first text a value states, for a block the tenant does not have at all.
 *
 * Rich text first: a block's other strings are mostly settings such as a
 * column's `size`, which say nothing about what the block reads.
 */
function firstText(value: unknown): Difference | undefined {
  if (value === undefined) return undefined;
  const rich = findText(value, true);
  if (rich) return { excerpt: excerpt(rich), rich: true };
  const text = findText(value, false);
  return text ? { excerpt: excerpt(text) } : {};
}

function findText(value: unknown, richOnly: boolean): string | undefined {
  if (typeof value === 'string') return !richOnly && value ? value : undefined;
  if (isRichText(value)) {
    return paragraphs(value).find(({ text }) => text)?.text;
  }
  const children = Array.isArray(value)
    ? value
    : isRecord(value)
      ? Object.entries(value)
          .filter(([key]) => key !== 'blockType')
          .map(([, child]) => child)
      : [];
  for (const child of children) {
    const found = findText(child, richOnly);
    if (found) return found;
  }
  return undefined;
}

/**
 * About 80 characters of the stated text, starting a little before where it
 * parts from the stored text, so a changed word in a long paragraph is seen.
 * On one line, since a list's items are joined by line breaks and a report
 * row has room for one.
 */
function excerpt(stated: string, stored?: string): string {
  const text = oneLine(stated);
  const held = stored === undefined ? undefined : oneLine(stored);
  let common = 0;
  while (
    held !== undefined &&
    common < text.length &&
    common < held.length &&
    text[common] === held[common]
  ) {
    common++;
  }
  const start = Math.max(
    0,
    Math.min(common - 20, text.length - EXCERPT_LENGTH)
  );
  const end = start + EXCERPT_LENGTH;
  return (
    (start > 0 ? '…' : '') +
    text.slice(start, end).trim() +
    (end < text.length ? '…' : '')
  );
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
