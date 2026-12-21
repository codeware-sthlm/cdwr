import { z } from 'zod';

const fieldPath = z.string().min(1).max(256);
const tabId = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[\w-]+$/);

export const presenceStateSchema = z.object({
  focus: fieldPath.nullable(),
  idle: z.boolean()
});

export const pointerSchema = z.object({
  path: fieldPath,
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1)
});

/**
 * What a tab sends. Identity in a body is ignored: the variants are not
 * strict, so unknown keys such as a forged `from` are stripped on parse and
 * the server sets the sender itself.
 */
export const clientMessageSchema = z.discriminatedUnion('type', [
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
  z.object({ type: z.literal('leave'), tab: tabId, ...sender })
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;
export type Peer = z.infer<typeof peerSchema>;
export type PresenceState = z.infer<typeof presenceStateSchema>;
export type Pointer = z.infer<typeof pointerSchema>;

export const parseClientMessage = (input: unknown): ClientMessage | null => {
  const result = clientMessageSchema.safeParse(input);
  return result.success ? result.data : null;
};

export const parseServerMessage = (input: unknown): ServerMessage | null => {
  const result = serverMessageSchema.safeParse(input);
  return result.success ? result.data : null;
};
