import { describe, expect, it } from 'vitest';

import { GH_PR } from '../constants';
import { model } from '../model';
import type { DeskState } from '../state';

import { NOW, filled } from './fixtures';
import { needsRows } from './overview';
import { searchActions } from './search-actions';

/** The filled desk with the watch holding COD-3's PR 7 and desk controls: COD-3 is a review row, COD-6 ready to label */
const desk = (ci = 'SUCCESS'): DeskState => {
  const s = filled();
  if (s.data.runs)
    s.data.runs = {
      ...s.data.runs,
      watches: [
        {
          host: 'nuc',
          at: NOW.toISOString(),
          watch: {
            'COD-3': {
              pr: 7,
              state: 'open',
              threads: 0,
              conflicting: false,
              mergeable: 'MERGEABLE',
              ci,
              copilot: 'none'
            }
          }
        }
      ]
    };
  s.controls.target = {
    supabaseUrl: 'https://x.supabase.co',
    controlToken: 't'
  };
  return s;
};

const search = (s: DeskState, query: string) => {
  const m = model(s, NOW);
  return searchActions(
    m,
    s,
    needsRows(m, new Map(), NOW),
    query,
    NOW.getTime()
  );
};

describe('searchActions', () => {
  it("lists a review row's Merge first, then its PR, leaving out the ticket's own pane", () => {
    const { actions } = search(desk(), '3');
    expect(actions[0]).toMatchObject({
      label: 'Merge',
      disabled: false,
      press: { kind: 'merge', ticket: 'COD-3', host: 'nuc', pr: 7 },
      keepOpen: true
    });
    expect(actions[1]).toMatchObject({
      label: 'Open PR #7',
      press: { kind: 'url', url: GH_PR + 7 },
      keepOpen: false
    });
    expect(actions.some((a) => a.press.kind === 'ticket')).toBe(false);
  });

  it('takes the id in any form the search does', () => {
    expect(search(desk(), 'cod-3').actions[0]?.label).toBe('Merge');
    expect(search(desk(), ' COD-3 ').actions[0]?.label).toBe('Merge');
  });

  it('carries why a merge cannot be pressed', () => {
    expect(search(desk('FAILURE'), '3').actions[0]).toMatchObject({
      label: 'Merge',
      disabled: true,
      title: 'checks failure'
    });
  });

  it('closes the dialog on a confirming press', () => {
    const s = desk();
    s.controls.mergeConfirm.set('COD-3', NOW.getTime() - 100);
    expect(search(s, '3').actions[0]).toMatchObject({
      label: 'Confirm merge',
      keepOpen: false
    });
  });

  it('keeps the dialog open on a first Label press only', () => {
    const s = desk();
    const label = search(s, '6').actions.find((a) => a.press.kind === 'label');
    expect(label?.keepOpen).toBe(true);
    s.controls.labelConfirm.set('COD-6', NOW.getTime() - 100);
    const confirm = search(s, '6').actions.find(
      (a) => a.press.kind === 'label'
    );
    expect(confirm?.label.startsWith('Confirm ')).toBe(true);
    expect(confirm?.keepOpen).toBe(false);
  });

  it('offers nothing for a title search or a ticket without a row', () => {
    expect(search(desk(), 'title of cod-3').actions).toEqual([]);
    expect(search(desk(), '999')).toEqual({ actions: [], note: '' });
  });

  it('offers nothing for a snoozed row, which Needs you hides', () => {
    const s = desk();
    const m = model(s, NOW);
    const snoozed = needsRows(m, new Map(), NOW).map((r) => ({
      ...r,
      snoozed: true
    }));
    expect(searchActions(m, s, snoozed, '3', NOW.getTime()).actions).toEqual(
      []
    );
  });

  it('offers nothing for a settled row, which Needs you draws without buttons', () => {
    const s = desk();
    const m = model(s, NOW);
    const settled = needsRows(m, new Map(), NOW).map((r) => ({
      ...r,
      settled: 'merging'
    }));
    expect(searchActions(m, s, settled, '3', NOW.getTime()).actions).toEqual(
      []
    );
  });
});
