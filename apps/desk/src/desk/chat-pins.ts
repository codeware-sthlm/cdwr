// The item a chat thread was asked from: shown pinned at the top of the thread, and kept per thread on this device

import { z } from 'zod';

/** What a card's Ask hands to the chat: the ticket or platform problem it was asked from */
export const askItemSchema = z.object({
  /** The ticket, or the platform problem's row */
  id: z.string(),
  title: z.string(),
  kind: z.string(),
  why: z.string().nullable()
});

export type AskItem = z.infer<typeof askItemSchema>;

/** The first message an Ask starts with, for the viewer to finish and send */
export const askText = (item: AskItem): string =>
  `About ${item.id} · ${item.title} (${item.kind})${item.why ? `: ${item.why}` : ''}`;

const PINS_KEY = 'aq-chat-pins';

/** The pins kept: the newest of them, as a thread list is not worth more */
export const CHAT_PINS_MAX = 100;

const pinsSchema = z.array(z.tuple([z.string(), askItemSchema]));

/** The pins kept on this device, thread id to item; empty when storage is unavailable or holds junk */
export const readPins = (): Map<string, AskItem> => {
  try {
    const parsed = pinsSchema.safeParse(
      JSON.parse(localStorage.getItem(PINS_KEY) ?? 'null')
    );
    return parsed.success ? new Map(parsed.data) : new Map();
  } catch {
    return new Map();
  }
};

/** Keeps the pins for the next visit, the newest `CHAT_PINS_MAX` */
export const writePins = (pins: ReadonlyMap<string, AskItem>): void => {
  try {
    localStorage.setItem(
      PINS_KEY,
      JSON.stringify([...pins].slice(-CHAT_PINS_MAX))
    );
  } catch {
    // Storage is unavailable: the pins last until the page closes
  }
};
