/**
 * A document's fields by name, for code that reads a field its type cannot
 * name: a collection chosen at run time, or one field across several.
 *
 * Sound for any object, since each value is only known as `unknown`. The
 * generated collection types are interfaces, which TypeScript never widens to
 * an index signature on its own.
 *
 * @param doc - A document as Payload returns it
 * @returns The same object, its fields readable by name
 */
export const fieldsOf = (doc: object): Record<string, unknown> =>
  doc as Record<string, unknown>;

/**
 * One field of a document, read by a name its type cannot check.
 *
 * @param doc - A document as Payload returns it
 * @param field - The field to read
 * @returns The field's value, `undefined` when the document has none
 */
export const fieldOf = (doc: object, field: string): unknown =>
  fieldsOf(doc)[field];
