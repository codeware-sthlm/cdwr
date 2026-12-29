import type { Model } from '../model';
import type { DeskState } from '../state';

import { canonicalId } from './ids';
import { type RowButton, rowButtons } from './needs-buttons';
import type { NeedsRow } from './overview';

// What the search offers to do for a ticket whose id was typed: its Needs you row's presses. Pure.

/** A search action: a row button, and whether its press leaves the dialog open */
export type SearchAction = RowButton & {
  /** A first Merge or Label press only asks to confirm, so the dialog stays for the second */
  keepOpen: boolean;
};

/**
 * The presses of the Needs you row of the ticket the query names by id, primary first and then its
 * menu, without the ones that open the ticket (the Tickets group does), and the row's note. None for
 * a query that is no id, so a title search never offers a merge, nor for a snoozed or settled row
 */
export const searchActions = (
  m: Model,
  state: DeskState,
  needs: readonly NeedsRow[],
  query: string,
  now: number
): { actions: SearchAction[]; note: string } => {
  const id = canonicalId(query);
  // A snoozed row is off the Needs you page and a settled one draws no buttons there, so neither
  // offers anything here
  const row =
    id === null
      ? undefined
      : needs.find((r) => r.ticket === id && !r.snoozed && r.settled === null);
  if (!row) return { actions: [], note: '' };
  const { primary, menu, note } = rowButtons(m, state, row, now);
  const actions = [primary, ...menu]
    .filter((b) => b.press.kind !== 'ticket')
    .map((b): SearchAction => ({
      ...b,
      keepOpen:
        (b.press.kind === 'merge' || b.press.kind === 'label') &&
        !b.label.startsWith('Confirm ')
    }));
  return { actions, note };
};
