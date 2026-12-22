import { z } from 'zod';

const fieldPath = z.string().min(1).max(256);
const tabId = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[\w-]+$/);

const rowId = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[\w-]+$/);
const locale = z.string().min(1).max(16).nullable();
const seq = z.number().int().min(1);
const versionId = z.union([z.string().min(1).max(64), z.number().int()]);

/** The rows of one array field, in order. */
const rowRefs = z
  .array(z.object({ id: rowId, blockType: z.string().max(64).nullable() }))
  .max(1000);

/**
 * A Payload field path where each array or blocks row index is replaced by
 * `#<rowId>`, e.g. `layout.#64f1a2.columns.#9c0e.text`.
 */
export const wirePathSchema = z.string().min(1).max(512);

/**
 * A value is arbitrary JSON; its size is capped by the route. An `undefined`
 * value, as an unset field has, arrives without the key.
 */
const fieldValue = z.object({
  path: wirePathSchema,
  value: z.unknown().optional()
});

const editVariants = {
  edit: z.object({
    type: z.literal('edit'),
    tab: tabId,
    seq,
    locale,
    changes: z.array(fieldValue).min(1).max(100)
  }),
  rowAdd: z.object({
    type: z.literal('row-add'),
    tab: tabId,
    seq,
    locale,
    /** The array field. */
    path: wirePathSchema,
    rowId,
    /** The row to insert after, `null` for first. */
    after: rowId.nullable(),
    blockType: z.string().min(1).max(64).nullable(),
    /** Field values by path relative to the row, e.g. `columns.#x.text`. */
    values: z
      .record(wirePathSchema, z.unknown())
      .refine((values) => Object.keys(values).length <= 500),
    /** Every array inside the new row, by path relative to the row. */
    rows: z
      .array(z.object({ path: wirePathSchema, ids: rowRefs }))
      .max(200)
      .default([])
  }),
  rowMove: z.object({
    type: z.literal('row-move'),
    tab: tabId,
    seq,
    locale,
    path: wirePathSchema,
    rowId,
    after: rowId.nullable()
  }),
  rowRemove: z.object({
    type: z.literal('row-remove'),
    tab: tabId,
    seq,
    locale,
    path: wirePathSchema,
    rowId
  }),
  /** A late joiner asks for the room's unsaved state. */
  syncRequest: z.object({
    type: z.literal('sync-request'),
    tab: tabId,
    locale,
    request: tabId
  }),
  syncReply: z.object({
    type: z.literal('sync-reply'),
    tab: tabId,
    locale,
    request: tabId,
    to: tabId,
    fields: z.array(fieldValue).max(5000),
    rows: z.array(z.object({ path: wirePathSchema, ids: rowRefs })).max(1000),
    modified: z.boolean()
  }),
  /** The saving tab's sequence vector at submit time. */
  savedState: z.object({
    type: z.literal('saved-state'),
    tab: tabId,
    versionId,
    applied: z
      .record(tabId, z.number().int().min(0))
      .refine((applied) => Object.keys(applied).length <= 50)
  })
};

export const presenceStateSchema = z.object({
  focus: fieldPath.nullable(),
  idle: z.boolean()
});

export const pointerSchema = z.object({
  path: fieldPath,
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1)
});

const presenceVariants = [
  z.object({
    type: z.literal('hello'),
    tab: tabId,
    state: presenceStateSchema
  }),
  z.object({
    type: z.literal('state'),
    tab: tabId,
    state: presenceStateSchema
  }),
  z.object({
    type: z.literal('pointer'),
    tab: tabId,
    /** `null` means the pointer left the form. */
    pointer: pointerSchema.nullable()
  }),
  z.object({ type: z.literal('leave'), tab: tabId })
] as const;

/** The presence client messages, which go to the presence route. */
export const presenceMessageSchema = z.discriminatedUnion(
  'type',
  presenceVariants
);

/**
 * What a tab sends. Identity in a body is ignored: the variants are not
 * strict, so unknown keys such as a forged `from` are stripped on parse and
 * the server sets the sender itself.
 */
export const clientMessageSchema = z.discriminatedUnion('type', [
  ...presenceVariants,
  editVariants.edit,
  editVariants.rowAdd,
  editVariants.rowMove,
  editVariants.rowRemove,
  editVariants.syncRequest,
  editVariants.syncReply,
  editVariants.savedState
]);

/** The edit-family client messages, which go to their own route. */
export const editMessageSchema = z.discriminatedUnion('type', [
  editVariants.edit,
  editVariants.rowAdd,
  editVariants.rowMove,
  editVariants.rowRemove,
  editVariants.syncRequest,
  editVariants.syncReply,
  editVariants.savedState
]);

/** The sender identity, set by the server. */
export const peerSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string()
});

const sender = { from: peerSchema, at: z.number() };

/** A client message relayed with the sender and the server time in ms. */
export const serverMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    tab: tabId,
    state: presenceStateSchema,
    ...sender
  }),
  z.object({
    type: z.literal('state'),
    tab: tabId,
    state: presenceStateSchema,
    ...sender
  }),
  z.object({
    type: z.literal('pointer'),
    tab: tabId,
    pointer: pointerSchema.nullable(),
    ...sender
  }),
  z.object({ type: z.literal('leave'), tab: tabId, ...sender }),
  editVariants.edit.extend(sender),
  editVariants.rowAdd.extend(sender),
  editVariants.rowMove.extend(sender),
  editVariants.rowRemove.extend(sender),
  editVariants.syncRequest.extend(sender),
  editVariants.syncReply.extend(sender),
  editVariants.savedState.extend(sender),
  /** Server only: a version was saved, `from` is the user who saved. */
  z.object({ type: z.literal('saved'), versionId, ...sender })
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;
export type PresenceMessage = z.infer<typeof presenceMessageSchema>;
export type EditMessage = z.infer<typeof editMessageSchema>;
export type EditMessageType = EditMessage['type'];
/** An edit-family message as relayed, with the sender. */
export type ServerEditMessage = Extract<
  ServerMessage,
  { type: EditMessageType }
>;
export type EditChange = z.infer<typeof fieldValue>;
export type EditMessageOf<T extends EditMessageType> = Extract<
  EditMessage,
  { type: T }
>;
export type SavedMessage = Extract<ServerMessage, { type: 'saved' }>;
export type Peer = z.infer<typeof peerSchema>;
export type PresenceState = z.infer<typeof presenceStateSchema>;
export type Pointer = z.infer<typeof pointerSchema>;

export const parseClientMessage = (input: unknown): ClientMessage | null => {
  const result = clientMessageSchema.safeParse(input);
  return result.success ? result.data : null;
};

export const parsePresenceMessage = (
  input: unknown
): PresenceMessage | null => {
  const result = presenceMessageSchema.safeParse(input);
  return result.success ? result.data : null;
};

export const parseEditMessage = (input: unknown): EditMessage | null => {
  const result = editMessageSchema.safeParse(input);
  return result.success ? result.data : null;
};

export const parseServerMessage = (input: unknown): ServerMessage | null => {
  const result = serverMessageSchema.safeParse(input);
  return result.success ? result.data : null;
};
