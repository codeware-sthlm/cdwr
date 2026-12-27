// The desk chat's events as the desk-chat function returns them (TELEMETRY.md, Desk chat): one
// schema per kind, and a parser that never throws, so a row from a newer host shows as unreadable
// rather than breaking the thread

import { z } from 'zod';

import type { ChatThreadRow } from '../supabase';

import { CHAT_LABEL } from './chat-limits';

/** A chat thread as the page reads it: the table's row, and the function's read answer */
export type ChatThread = ChatThreadRow;

/** A thread's labels; a row read before the migration has none */
export const threadLabels = (
  thread: Partial<Pick<ChatThread, 'labels'>>
): readonly string[] => thread.labels ?? [];

/** A thread is read-only once it has closed, after 7 days without a message */
export const isClosed = (thread: Pick<ChatThread, 'status'>): boolean =>
  thread.status === 'closed';

const event = <K extends string, B extends z.ZodType>(kind: K, body: B) =>
  z.object({
    id: z.number().int().positive(),
    at: z.string(),
    kind: z.literal(kind),
    /** The device whose token sent a user row; null for the agent's */
    actor: z.string().nullable(),
    body
  });

const EDIT_PRIORITIES: readonly string[] = [
  'None',
  'No priority',
  'Urgent',
  'High',
  'Medium',
  'Low'
];

/** The label names of a labels edit's text: split on commas, trimmed, empty ones dropped (chat.jq label_names) */
const labelNames = (text: string): string[] =>
  Array.from(
    new Set(
      text
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name.length > 0)
    )
  );

/** A queue label is never edited from the chat (chat.jq queue_label) */
const isQueueLabel = (name: string): boolean => {
  const lower = name.toLowerCase();
  return (
    lower.startsWith('agent') ||
    lower === 'sentry' ||
    lower === 'renovate' ||
    lower === 'later'
  );
};

/** A ticket edit the host would always refuse is no card (chat.jq edit keeps the same rules) */
const ticketEditBody = z
  .object({
    ticket: z.string().regex(/^COD-\d{1,9}$/),
    field: z.enum(['title', 'description', 'priority', 'labels']),
    /** The field's value when the agent read it; priority as Linear's name, labels joined by ", " */
    before: z.string(),
    after: z.string(),
    why: z.string().nullable()
  })
  .refine(
    (body) =>
      body.field !== 'priority' ||
      (EDIT_PRIORITIES.includes(body.before) &&
        EDIT_PRIORITIES.includes(body.after))
  )
  .refine(
    (body) =>
      body.field !== 'title' ||
      (body.after.length >= 1 && body.after.length <= 200)
  )
  .refine((body) => {
    if (body.field !== 'labels') return true;
    const before = labelNames(body.before);
    const after = labelNames(body.after);
    return ![
      ...after.filter((name) => !before.includes(name)),
      ...before.filter((name) => !after.includes(name))
    ].some(isQueueLabel);
  });

export const chatEventSchema = z.discriminatedUnion('kind', [
  event('user-text', z.object({ text: z.string() })),
  event(
    'agent-text',
    z.object({ text: z.string(), note: z.string().optional() })
  ),
  event(
    'tool-use',
    z.object({
      id: z.string(),
      name: z.string(),
      input: z.unknown().optional(),
      /** The input as JSON text, cut at 16 KiB, when it was too big to keep as JSON */
      input_text: z.string().optional()
    })
  ),
  event(
    'tool-result',
    z.object({ id: z.string(), text: z.string(), error: z.boolean() })
  ),
  event(
    'ticket-draft',
    z.object({
      title: z.string(),
      description: z.string(),
      ready: z.boolean()
    })
  ),
  event(
    'command-proposal',
    z.object({
      kind: z.string(),
      args: z.unknown(),
      why: z.string().nullable()
    })
  ),
  event(
    'label-suggestion',
    z.object({ labels: z.array(z.string().regex(CHAT_LABEL)).min(1).max(3) })
  ),
  event('ticket-edit', ticketEditBody),
  event(
    'turn-end',
    z.object({
      /** The newest user-text id the turn answered */
      upto: z.number().int(),
      cost: z.number().optional(),
      turns: z.number().optional(),
      session: z.boolean().optional(),
      /** Why the turn stopped; `cap` when the month's chat cap did */
      error: z.string().optional()
    })
  )
]);

export type ChatEvent = z.infer<typeof chatEventSchema>;
export type ChatEventKind = ChatEvent['kind'];

/** The event of one kind */
export type ChatEventOf<K extends ChatEventKind> = Extract<
  ChatEvent,
  { kind: K }
>;

/** A row the desk can't read: an unknown kind or a body that does not fit its kind */
export type UnreadableEvent = {
  kind: 'unreadable';
  id: number;
  at: string;
  raw: unknown;
};

export type ChatItem = ChatEvent | UnreadableEvent;

const idAt = z.object({ id: z.number().int().positive(), at: z.string() });

/** One raw event row as a typed event, else as unreadable; never throws */
export const parseChatEvent = (raw: unknown): ChatItem => {
  const parsed = chatEventSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const head = idAt.safeParse(raw);
  return {
    kind: 'unreadable',
    id: head.success ? head.data.id : 0,
    at: head.success ? head.data.at : '',
    raw
  };
};

/** The events of a thread with `more` added, oldest first and one per id: a re-read that overlaps what is loaded replaces those rows */
export const mergeChatEvents = (
  loaded: readonly ChatItem[],
  more: readonly ChatItem[]
): ChatItem[] => {
  const byId = new Map<number, ChatItem>();
  for (const item of [...loaded, ...more]) byId.set(item.id, item);
  return [...byId.values()].sort((a, b) => a.id - b.id);
};

/** The newest event id of a thread's loaded events, for the next read's `after`; undefined with none */
export const lastChatEventId = (
  events: readonly ChatItem[]
): number | undefined => events.at(-1)?.id;
