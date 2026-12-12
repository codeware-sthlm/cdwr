import type { Block, Field } from 'payload';

type Data = Record<string, unknown>;

const isRecord = (value: unknown): value is Data =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const rows = (value: unknown): Array<unknown> =>
  Array.isArray(value) ? value : [];

const resolveBlock = (
  field: Extract<Field, { type: 'blocks' }>,
  slug: unknown,
  globalBlocks: ReadonlyArray<Block>
): Block | undefined => {
  for (const candidate of field.blockReferences ?? field.blocks) {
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

/** Empty the way a locale nobody has written yet reads without fallback */
const isEmpty = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0) ||
  // Payload reads an unwritten group or tab as `{}`
  (isRecord(value) && Object.values(value).every(isEmpty));

/**
 * Copies the twin's localized values into `out`, field by field.
 *
 * `out` starts as a shallow copy of `current`, so the row ids and every value
 * that is not localized go back as they are. Returns whether anything
 * localized was written; `written` collects the names of the fields that were.
 */
const mergeFields = (
  fields: ReadonlyArray<Field>,
  current: Data,
  twin: Data,
  out: Data,
  globalBlocks: ReadonlyArray<Block>,
  written?: Set<string>
): boolean => {
  let touched = false;

  const merge = (field: Field, name: string) => {
    if (mergeNamed(field, name, current, twin, out, globalBlocks)) {
      written?.add(name);
      touched = true;
    }
  };

  for (const field of fields) {
    if ('virtual' in field && field.virtual) {
      continue;
    }

    if (field.type === 'row' || field.type === 'collapsible') {
      touched =
        mergeFields(field.fields, current, twin, out, globalBlocks, written) ||
        touched;
      continue;
    }

    if (field.type === 'tabs') {
      for (const tab of field.tabs) {
        if ('name' in tab && tab.name) {
          merge({ ...tab, type: 'group' } as Field, tab.name);
        } else {
          touched =
            mergeFields(
              tab.fields,
              current,
              twin,
              out,
              globalBlocks,
              written
            ) || touched;
        }
      }
      continue;
    }

    if ('name' in field && field.name) {
      merge(field, field.name);
    }
  }

  return touched;
};

const mergeNamed = (
  field: Field,
  name: string,
  current: Data,
  twin: Data,
  out: Data,
  globalBlocks: ReadonlyArray<Block>
): boolean => {
  const twinValue = twin[name];

  // A localized field is taken whole from the twin, rows and all: its rows
  // belong to the locale, so there is nothing of the main locale to keep
  if ('localized' in field && field.localized) {
    if (twinValue === undefined) {
      delete out[name];
      return false;
    }
    out[name] = twinValue;
    return true;
  }

  const currentValue = current[name];

  if (field.type === 'group') {
    if (!isRecord(currentValue) || !isRecord(twinValue)) {
      return false;
    }
    const group = { ...currentValue };
    if (
      !mergeFields(field.fields, currentValue, twinValue, group, globalBlocks)
    ) {
      return false;
    }
    out[name] = group;
    return true;
  }

  if (field.type === 'array' || field.type === 'blocks') {
    let touched = false;
    const currentRows = rows(currentValue);
    const twinRows = rows(twinValue);
    // An editor may have changed the list since. A row without its twin
    // would go back holding the main locale's copy, read with fallback, and
    // be stored as the twin's; so the whole list is left as it is
    const matches =
      currentRows.length === twinRows.length &&
      currentRows.every((row, index) => {
        const twinRow = twinRows[index];
        return (
          isRecord(row) &&
          isRecord(twinRow) &&
          (field.type === 'array' || row['blockType'] === twinRow['blockType'])
        );
      });
    if (!matches) {
      return false;
    }
    const merged = currentRows.map((row, index) => {
      const twinRow = twinRows[index];
      if (!isRecord(row) || !isRecord(twinRow)) {
        return row;
      }
      const rowFields =
        field.type === 'array'
          ? field.fields
          : resolveBlock(field, row['blockType'], globalBlocks)?.fields;
      if (!rowFields) {
        return row;
      }
      const copy = { ...row };
      touched =
        mergeFields(rowFields, row, twinRow, copy, globalBlocks) || touched;
      return copy;
    });
    if (!touched) {
      return false;
    }
    out[name] = merged;
    return true;
  }

  return false;
};

/**
 * The data that writes a twin's copy into a document, as one update in the
 * twin's locale.
 *
 * A page's layout, a tour's itinerary and a form's fields are not localized
 * themselves; their rows hold localized fields. Writing the twin's rows as they
 * are would replace the main locale's rows, so this walks the collection's
 * field config instead: the document as the main locale reads it, with only its
 * `localized` values taken from the twin, row by row by position. The rows keep
 * their ids, so Payload writes the copy into them.
 *
 * Only top-level fields that hold something localized come back. A localized
 * value the twin leaves out is left out too, so the update never writes the
 * main locale's copy under the twin's locale.
 *
 * Rich text that is not localized itself is never walked: a localized field
 * inside one of its blocks keeps the main locale's copy.
 *
 * @param fields The collection's fields
 * @param current The document, read in the main locale at depth 0
 * @param twin The twin's document data, resolved the way the main locale's is
 * @param globalBlocks `config.blocks`, which `blockReferences` resolve against
 */
export function localizedUpdate(
  fields: ReadonlyArray<Field>,
  current: Data,
  twin: Data,
  globalBlocks: ReadonlyArray<Block> = []
): Data {
  const merged: Data = { ...current };
  const written = new Set<string>();
  mergeFields(fields, current, twin, merged, globalBlocks, written);
  return Object.fromEntries([...written].map((name) => [name, merged[name]]));
}

const hasContent = (
  fields: ReadonlyArray<Field>,
  data: Data,
  globalBlocks: ReadonlyArray<Block>
): boolean =>
  fields.some((field) => {
    if ('virtual' in field && field.virtual) {
      return false;
    }
    if (field.type === 'row' || field.type === 'collapsible') {
      return hasContent(field.fields, data, globalBlocks);
    }
    if (field.type === 'tabs') {
      return field.tabs.some((tab) => {
        if ('name' in tab && tab.name) {
          const value = data[tab.name];
          return (
            isRecord(value) &&
            ('localized' in tab && tab.localized
              ? !isEmpty(value)
              : hasContent(tab.fields, value, globalBlocks))
          );
        }
        return hasContent(tab.fields, data, globalBlocks);
      });
    }
    if (!('name' in field) || !field.name) {
      return false;
    }
    const value = data[field.name];
    if ('localized' in field && field.localized) {
      return !isEmpty(value);
    }
    if (field.type === 'group') {
      return isRecord(value) && hasContent(field.fields, value, globalBlocks);
    }
    if (field.type === 'array') {
      return rows(value).some(
        (row) => isRecord(row) && hasContent(field.fields, row, globalBlocks)
      );
    }
    if (field.type === 'blocks') {
      return rows(value).some((row) => {
        if (!isRecord(row)) return false;
        const block = resolveBlock(field, row['blockType'], globalBlocks);
        return !!block && hasContent(block.fields, row, globalBlocks);
      });
    }
    return false;
  });

const sameCopy = (
  fields: ReadonlyArray<Field>,
  data: Data,
  main: Data,
  globalBlocks: ReadonlyArray<Block>
): boolean =>
  fields.every((field) => {
    if ('virtual' in field && field.virtual) {
      return true;
    }
    if (field.type === 'row' || field.type === 'collapsible') {
      return sameCopy(field.fields, data, main, globalBlocks);
    }
    if (field.type === 'tabs') {
      return field.tabs.every((tab) => {
        if ('name' in tab && tab.name) {
          return sameCopy(
            [{ ...tab, type: 'group' } as Field],
            data,
            main,
            globalBlocks
          );
        }
        return sameCopy(tab.fields, data, main, globalBlocks);
      });
    }
    if (!('name' in field) || !field.name) {
      return true;
    }
    const value = data[field.name];
    const stated = main[field.name];
    // Only stated strings are compared: rich text and relations come back
    // from the database in another form than the definition states them
    if ('localized' in field && field.localized) {
      return typeof stated !== 'string' || value === stated;
    }
    if (field.type === 'group') {
      return (
        !isRecord(stated) ||
        (isRecord(value) && sameCopy(field.fields, value, stated, globalBlocks))
      );
    }
    if (field.type === 'array' || field.type === 'blocks') {
      if (!Array.isArray(stated)) {
        return true;
      }
      const held = rows(value);
      return (
        held.length === stated.length &&
        held.every((row, index) => {
          const statedRow = stated[index];
          if (!isRecord(row) || !isRecord(statedRow)) {
            return false;
          }
          if (field.type === 'array') {
            return sameCopy(field.fields, row, statedRow, globalBlocks);
          }
          if (row['blockType'] !== statedRow['blockType']) {
            return false;
          }
          const block = resolveBlock(field, row['blockType'], globalBlocks);
          return !block || sameCopy(block.fields, row, statedRow, globalBlocks);
        })
      );
    }
    return true;
  });

/**
 * Whether a document still holds the main locale's copy the definition states,
 * row by row by position.
 *
 * A twin's copy is written into the rows by position, so a list an editor has
 * reordered or rewritten since would get its translations on the wrong rows.
 * Only stated strings are compared, which a reorder of rows with copy changes.
 *
 * @param fields The collection's fields
 * @param doc The document, read in the main locale at depth 0
 * @param main The main definition's document data, resolved as the twin's is
 * @param globalBlocks `config.blocks`, which `blockReferences` resolve against
 */
export function matchesStatedCopy(
  fields: ReadonlyArray<Field>,
  doc: Data,
  main: Data,
  globalBlocks: ReadonlyArray<Block> = []
): boolean {
  return sameCopy(fields, doc, main, globalBlocks);
}

/**
 * Whether a document holds any localized value, read in one locale without
 * fallback. A locale nobody has written reads as empty; one an editor has
 * written, even in part, does not.
 *
 * @param fields The collection's fields
 * @param doc The document, read with `fallbackLocale: false` at depth 0
 * @param globalBlocks `config.blocks`, which `blockReferences` resolve against
 */
export function hasLocalizedContent(
  fields: ReadonlyArray<Field>,
  doc: Data,
  globalBlocks: ReadonlyArray<Block> = []
): boolean {
  return hasContent(fields, doc, globalBlocks);
}
