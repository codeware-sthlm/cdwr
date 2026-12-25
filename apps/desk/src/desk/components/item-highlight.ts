import { type RefObject, useEffect, useState } from 'react';

/** How long a row stays highlighted before it fades, in ms */
export const HIGHLIGHT_MS = 2500;

/** The row inside `root` that carries the ticket as its `data-ticket`; the first when several do */
export const rowOfTicket = (
  root: HTMLElement,
  id: string
): HTMLElement | null =>
  Array.from(root.querySelectorAll<HTMLElement>('[data-ticket]')).find(
    (el) => el.dataset.ticket === id
  ) ?? null;

/**
 * Scrolls the row of the asked ticket into view and says which ticket to highlight, for a while.
 * Runs once per ask (`seq`) when `ready`, the rows having arrived; an unknown ticket does nothing.
 */
export const useItemHighlight = (
  root: RefObject<HTMLElement | null>,
  item: { id: string; seq: number } | null,
  ready: boolean
): string | null => {
  const [lit, setLit] = useState<string | null>(null);
  const id = item?.id;
  const seq = item?.seq;

  useEffect(() => {
    const el = root.current;
    if (!ready || id === undefined || !el) return;
    const row = rowOfTicket(el, id);
    if (!row) return;
    row.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    setLit(id);
    const timer = setTimeout(() => setLit(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
    // `seq` is the trigger: the same ticket asked twice lights twice
  }, [root, id, seq, ready]);

  return lit;
};
