// Posts to and reads from the desk-chat Edge Function with the device token as the bearer

import { z } from 'zod';

import { type ChatItem, type ChatThread, parseChatEvent } from './chat';
import type { CommandTarget } from './commands';

/** `closed` is a thread that takes no more messages, `refused` a message the function refused for another reason (its note is the message), `missing` a thread that is gone, `unauthorized` a token the function rejected */
export type ChatErrorCode =
  'closed' | 'refused' | 'missing' | 'unauthorized' | 'failed';

/** The note `chat_post` refuses a message to a closed thread with (the 409 body's `error`) */
const CLOSED_NOTE = 'the thread is closed';

export class ChatError extends Error {
  readonly code: ChatErrorCode;

  constructor(code: ChatErrorCode, message: string) {
    super(message);
    this.name = 'ChatError';
    this.code = code;
  }
}

const endpoint = (supabaseUrl: string): string =>
  `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/desk-chat`;

const posted = z.object({
  thread: z.guid(),
  event: z.number().int().positive()
});

const threadSchema = z.object({
  id: z.guid(),
  title: z.string(),
  status: z.string(),
  // Rows from before the migration carry neither
  labels: z.array(z.string()).default([]),
  created_at: z.string(),
  updated_at: z.string(),
  reopened_at: z.string().nullable().default(null)
});

const threadAnswer = z.object({ thread: threadSchema });

const searchAnswer = z.object({
  hits: z.array(
    z.object({
      thread: z.guid(),
      event: z.number().int().positive(),
      at: z.string(),
      // The thread's title, so a hit outside the loaded list still names its thread
      title: z.string().optional(),
      snippet: z.string()
    })
  )
});

const readAnswer = z.object({
  thread: threadSchema,
  events: z.array(z.unknown()),
  more: z.boolean()
});

const errorText = async (res: Response): Promise<string> => {
  try {
    const body: unknown = await res.json();
    if (
      typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      typeof body.error === 'string'
    )
      return body.error;
  } catch {
    // Not JSON; the status says enough
  }
  return `HTTP ${res.status}`;
};

/** Sends one request; a status that is no success becomes the error it stands for, and a body that is no JSON a failure */
const send = async (
  { supabaseUrl, controlToken, fetch: request = fetch }: CommandTarget,
  body: unknown,
  success: number
): Promise<unknown> => {
  let res: Response;
  try {
    res = await request(endpoint(supabaseUrl), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${controlToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });
  } catch (error) {
    throw new ChatError(
      'failed',
      error instanceof Error ? error.message : String(error)
    );
  }
  if (res.status === 401)
    throw new ChatError('unauthorized', 'The control token was rejected.');
  if (res.status === 409) {
    // The function says why in its note; only a closed thread is closed, any other refusal is shown as it was said
    const note = await errorText(res);
    if (note === CLOSED_NOTE)
      throw new ChatError('closed', 'The thread is closed.');
    throw new ChatError('refused', note);
  }
  if (res.status === 404)
    throw new ChatError('missing', 'The thread no longer exists.');
  if (res.status !== success)
    throw new ChatError('failed', await errorText(res));
  try {
    return await res.json();
  } catch {
    throw new ChatError('failed', 'The reply was not JSON.');
  }
};

/** A message accepted: the thread it went to, a new one for a null thread, and its event id */
export type ChatPosted = { thread: string; event: number };

/** Posts a message; `thread` null starts a thread titled with the text's first line */
export const postChat = async (
  target: CommandTarget,
  thread: string | null,
  text: string
): Promise<ChatPosted> => {
  const body = await send(target, { action: 'post', thread, text }, 201);
  const parsed = posted.safeParse(body);
  if (!parsed.success)
    throw new ChatError('failed', 'The reply did not name the message.');
  return parsed.data;
};

const threadRow = async (
  target: CommandTarget,
  body: Record<string, unknown>
): Promise<ChatThread> => {
  const parsed = threadAnswer.safeParse(await send(target, body, 200));
  if (!parsed.success)
    throw new ChatError('failed', 'The reply did not carry the thread.');
  return parsed.data.thread;
};

/** Closes a thread; the answer is its row as stored */
export const closeChat = (
  target: CommandTarget,
  thread: string
): Promise<ChatThread> => threadRow(target, { action: 'close', thread });

/** Opens a closed thread again; the answer is its row as stored */
export const reopenChat = (
  target: CommandTarget,
  thread: string
): Promise<ChatThread> => threadRow(target, { action: 'reopen', thread });

/** Sets a thread's whole label list; the answer is its row with the labels as normalized */
export const labelChat = (
  target: CommandTarget,
  thread: string,
  labels: readonly string[]
): Promise<ChatThread> =>
  threadRow(target, { action: 'label', thread, labels });

/** A message that matched a search: its thread and event, when it was written and the text around the match */
export type ChatHit = z.infer<typeof searchAnswer>['hits'][number];

/** Searches the messages of every thread for a query of 2 to 100 characters */
export const searchChat = async (
  target: CommandTarget,
  query: string
): Promise<ChatHit[]> => {
  const parsed = searchAnswer.safeParse(
    await send(target, { action: 'search', query }, 200)
  );
  if (!parsed.success)
    throw new ChatError('failed', 'The reply was not a search answer.');
  return parsed.data.hits;
};

/** A read of a thread: its row, the events after `after` oldest first, and whether newer ones wait */
export type ChatRead = {
  thread: ChatThread;
  events: ChatItem[];
  more: boolean;
};

/** Reads a thread's events after `after` (all of them without); at most 500 come back, `more` says to read again from the last */
export const readChat = async (
  target: CommandTarget,
  thread: string,
  after?: number
): Promise<ChatRead> => {
  const body = await send(
    target,
    { action: 'read', thread, ...(after === undefined ? {} : { after }) },
    200
  );
  const parsed = readAnswer.safeParse(body);
  if (!parsed.success)
    throw new ChatError('failed', 'The reply was not a thread read.');
  return {
    thread: parsed.data.thread,
    events: parsed.data.events.map(parseChatEvent),
    more: parsed.data.more
  };
};
