import { PART_CAPS } from '@codeware/shared/util/agent-review';
import { describe, expect, it } from 'vitest';

import type { RefinementPayload } from '../../supabase';
import type { RefineFilter } from '../state';

import {
  NOW,
  REFINE_ACCEPTED,
  REFINE_DISMISSED,
  REFINE_OPEN,
  REFINE_REFUSED,
  indexParts,
  indexRow,
  refineDismissals,
  refinement
} from './fixtures';
import {
  changeText,
  refineRow,
  refinementView,
  validityLine
} from './refinement';

const ALL: RefineFilter = { proposalsOnly: false, project: 'all' };

const viewOf = (
  data: RefinementPayload | null = refinement(),
  filter: RefineFilter = ALL,
  now: Date = NOW
) => refinementView(data, refineDismissals(), filter, now);

describe('refinementView', () => {
  it('is null before the data loads', () => {
    expect(viewOf(null)).toBeNull();
  });

  it('reads the header from the newest run', () => {
    expect(viewOf()?.run).toEqual({
      at: '2026-12-21T06:00:00+00:00',
      read: 4,
      proposals: 6
    });
  });

  it('has no run before the first', () => {
    const data = { latest: null, index: [indexRow('COD-1', 10)], accepts: [] };
    expect(viewOf(data)?.run).toBeNull();
    expect(viewOf(data)?.all.map((r) => r.ticket)).toEqual(['COD-1']);
  });

  it('ranks by score, a tie by ticket number', () => {
    const data = {
      ...refinement(),
      index: [
        indexRow('COD-10', 50),
        indexRow('COD-9', 50),
        indexRow('COD-2', 90)
      ]
    };
    expect(viewOf(data)?.all.map((r) => [r.rank, r.ticket])).toEqual([
      [1, 'COD-2'],
      [2, 'COD-9'],
      [3, 'COD-10']
    ]);
  });

  it('reads the change since the last run: up, the same, new and down', () => {
    const rows = viewOf()?.all ?? [];
    expect(rows.map((r) => r.change)).toEqual([
      { kind: 'up', by: 10 },
      { kind: 'same' },
      { kind: 'new' },
      { kind: 'down', by: 15 },
      { kind: 'same' }
    ]);
    expect(rows.map((r) => changeText(r.change))).toEqual([
      '▲ 10',
      '0',
      'new',
      '▼ 15',
      '0'
    ]);
  });

  it('gives each part a bar of its points against the cap from the lib', () => {
    const [first] = viewOf()?.all ?? [];
    expect(first?.parts.map((p) => [p.key, p.points, p.cap])).toEqual([
      ['priority', 22, PART_CAPS.priority],
      ['blocks', 14, PART_CAPS.blocks],
      ['impact', 10, PART_CAPS.impact],
      ['project', 15, PART_CAPS.project],
      ['size', 8, PART_CAPS.size]
    ]);
    expect(first?.parts.map((p) => Math.round(p.share))).toEqual([
      73, 70, 50, 100, 53
    ]);
    expect(Object.values(PART_CAPS)).toEqual([30, 20, 20, 15, 15]);
  });

  it('caps a bar that its points overshoot', () => {
    const data = {
      ...refinement(),
      index: [
        indexRow('COD-1', 10, {
          parts: indexParts({ blocks: { points: 99, evidence: [] } })
        })
      ]
    };
    expect(viewOf(data)?.all[0]?.parts[1]?.share).toBe(100);
  });

  it('reads the project from the points its part carries', () => {
    expect(viewOf()?.all.map((r) => r.project)).toEqual([
      'started',
      'started',
      'started',
      'open',
      'none'
    ]);
  });

  it('puts each proposal on its ticket with where it stands', () => {
    const rows = viewOf()?.all ?? [];
    const states = (ticket: string) =>
      rows.find((r) => r.ticket === ticket)?.proposals.map((p) => p.state);
    expect(states('COD-1')).toEqual(['open', 'open']);
    expect(states('COD-2')).toEqual(['applied', 'refused']);
    expect(states('COD-3')).toEqual(['accepted']);
    expect(states('COD-4')).toEqual(['dismissed']);
    expect(states('COD-5')).toEqual([]);
    // A refused proposal waits for him again, so it counts
    expect(rows.map((r) => r.open)).toEqual([2, 1, 0, 0, 0]);
  });

  it('carries the note of a refused accept and none for any other state', () => {
    const notes = viewOf()?.all.flatMap((r) =>
      r.proposals.map((p) => [p.id, p.state, p.note])
    );
    expect(notes).toContainEqual([
      REFINE_REFUSED.id,
      'refused',
      'COD-72 is already canceled'
    ]);
    expect(notes?.filter(([, , note]) => note !== null)).toHaveLength(1);
  });

  it('reads an accept with a pending state as pending', () => {
    const data = refinement();
    data.accepts = data.accepts.map((a) =>
      a.finding_id === REFINE_REFUSED.id
        ? { ...a, state: 'pending', note: null }
        : a
    );
    const refused = viewOf(data)
      ?.all.flatMap((r) => r.proposals)
      .find((p) => p.id === REFINE_REFUSED.id);
    expect(refused).toMatchObject({ state: 'pending', note: null });
  });

  it.each(['drafting', 'drafted'])(
    'reads an accept in %s as that state, with no note and no open count',
    (state) => {
      const data = refinement();
      data.accepts = data.accepts.map((a) =>
        a.finding_id === REFINE_REFUSED.id
          ? { ...a, state, note: 'drafting on nuc' }
          : a
      );
      const view = viewOf(data);
      const p = view?.all
        .flatMap((r) => r.proposals)
        .find((x) => x.id === REFINE_REFUSED.id);
      expect(p).toMatchObject({ state, note: null });
      expect(view?.all.map((r) => r.open)).toEqual([2, 0, 0, 0, 0]);
    }
  );

  describe('offering Accept again', () => {
    // The refused fixture's accept is at 09:20; its claim is at 10:00
    const claimed = '2026-12-21T10:00:00+00:00';
    const within = new Date('2026-12-21T11:59:00+00:00');
    const past = new Date('2026-12-21T12:01:00+00:00');
    const acceptable = (
      over: Partial<RefinementPayload['accepts'][number]>,
      now: Date
    ) => {
      const data = refinement();
      data.accepts = data.accepts.map((a) =>
        a.finding_id === REFINE_REFUSED.id ? { ...a, ...over } : a
      );
      return viewOf(data, ALL, now)
        ?.all.flatMap((r) => r.proposals)
        .find((p) => p.id === REFINE_REFUSED.id)?.acceptable;
    };

    it.each(['pending', 'drafting'])(
      'offers a %s accept only once its claim is over 2 hours old',
      (state) => {
        const over = {
          state,
          note: 'drafting on nuc',
          claimed_at: claimed
        };
        expect(acceptable(over, within)).toBe(false);
        expect(acceptable(over, past)).toBe(true);
      }
    );

    it('counts a claimless pending accept from its own time', () => {
      const over = { state: 'pending', note: null, claimed_at: null };
      expect(acceptable(over, new Date('2026-12-21T11:19:00+00:00'))).toBe(
        false
      );
      expect(acceptable(over, new Date('2026-12-21T11:21:00+00:00'))).toBe(
        true
      );
    });

    it('offers a drafted accept only when a non-split apply claim is stale', () => {
      const over = {
        state: 'drafted',
        note: 'applying on nuc',
        action: 'rewrite',
        claimed_at: claimed
      };
      expect(acceptable(over, within)).toBe(false);
      expect(acceptable(over, past)).toBe(true);
      expect(acceptable({ ...over, action: 'split' }, past)).toBe(false);
      expect(acceptable({ ...over, note: null }, past)).toBe(false);
      expect(acceptable({ ...over, claimed_at: null }, past)).toBe(false);
    });

    it('offers a stateless accept only for a rewrite or split', () => {
      const legacy = { state: null, note: null, claimed_at: null };
      expect(acceptable({ ...legacy, action: 'rewrite' }, within)).toBe(true);
      expect(acceptable({ ...legacy, action: 'split' }, within)).toBe(true);
      expect(acceptable({ ...legacy, action: 'cancel' }, within)).toBe(false);
      expect(acceptable({ ...legacy, action: null }, within)).toBe(false);
    });

    it('offers a refused accept unless a split stopped halfway', () => {
      const refused = { state: 'refused', claimed_at: null };
      expect(acceptable({ ...refused, note: 'no parent' }, within)).toBe(true);
      expect(
        acceptable({ ...refused, note: 'Linear stopped after part 1' }, past)
      ).toBe(false);
    });

    it('offers applied and drafted accepts never otherwise', () => {
      expect(acceptable({ state: 'applied', note: null }, past)).toBe(false);
      expect(acceptable({ state: 'drafted', note: null }, past)).toBe(false);
    });
  });

  it('reads an accept from before the apply columns as accepted', () => {
    const data = refinement();
    data.accepts = data.accepts.map((a) => ({
      finding_id: a.finding_id,
      at: a.at,
      actor: a.actor
    })) as typeof data.accepts;
    const states = viewOf(data)?.all.flatMap((r) =>
      r.proposals.map((p) => p.state)
    );
    expect(states).toEqual([
      'open',
      'open',
      'accepted',
      'accepted',
      'accepted',
      'dismissed'
    ]);
  });

  it('lets the later of an accept and a dismissal win', () => {
    const at = (iso: string) => ({
      at: iso,
      action: null,
      target: null,
      state: null,
      note: null,
      drafted_at: null,
      claimed_at: null
    });
    const data = {
      ...refinement(),
      accepts: [
        {
          finding_id: REFINE_DISMISSED.id,
          actor: 'desk',
          ...at('2026-12-21T09:00:00+00:00')
        },
        {
          finding_id: REFINE_ACCEPTED.id,
          actor: 'desk',
          ...at('2026-12-21T11:00:00+00:00')
        }
      ]
    };
    // The dismissal at 10:00 is later than the accept at 09:00, the accept at 11:00 later than none
    const states = viewOf(data)?.all.flatMap((r) =>
      r.proposals.map((p) => [p.ticket, p.state])
    );
    expect(states).toContainEqual(['COD-4', 'dismissed']);
    expect(states).toContainEqual(['COD-3', 'accepted']);
  });

  it('keeps the proposals open while the dismissals have not loaded', () => {
    const view = refinementView(refinement(), null, ALL, NOW);
    expect(view?.all.flatMap((r) => r.proposals.map((p) => p.state))).toEqual([
      'open',
      'open',
      'applied',
      'refused',
      'accepted',
      'open'
    ]);
  });

  it('leaves out a row or a proposal that does not parse', () => {
    const data = refinement();
    data.index = [
      indexRow('COD-1', 80),
      indexRow('COD-2', 500),
      { ...indexRow('COD-3', 10), parts: { priority: 'high' } }
    ];
    data.latest = data.latest && {
      ...data.latest,
      proposals: [...REFINE_OPEN, { ticket: 'COD-1' }, 'junk']
    };
    const view = viewOf(data);
    expect(view?.all.map((r) => r.ticket)).toEqual(['COD-1']);
    expect(view?.all[0]?.proposals).toHaveLength(2);
    expect(view?.run?.proposals).toBe(2);
  });

  it('counts no tickets read when the run holds no list', () => {
    const data = refinement();
    data.latest = data.latest && { ...data.latest, read: 'oops' };
    expect(viewOf(data)?.run?.read).toBe(0);
  });

  describe('filters', () => {
    const tickets = (filter: RefineFilter) =>
      viewOf(refinement(), filter)?.rows.map((r) => r.ticket);

    it('keeps every ticket with none', () => {
      expect(tickets(ALL)).toEqual([
        'COD-1',
        'COD-2',
        'COD-3',
        'COD-4',
        'COD-5'
      ]);
    });

    it('keeps the tickets with an open proposal', () => {
      expect(tickets({ ...ALL, proposalsOnly: true })).toEqual([
        'COD-1',
        'COD-2'
      ]);
    });

    it('keeps the tickets of one project state, ranks unchanged', () => {
      expect(tickets({ ...ALL, project: 'open' })).toEqual(['COD-4']);
      expect(tickets({ ...ALL, project: 'none' })).toEqual(['COD-5']);
      expect(
        viewOf(refinement(), { ...ALL, project: 'open' })?.rows[0]?.rank
      ).toBe(4);
    });

    it('combines them', () => {
      expect(tickets({ proposalsOnly: true, project: 'none' })).toEqual([]);
    });
  });
});

describe('refineRow', () => {
  it('finds a ticket whatever the filters hide, and none for another', () => {
    const view = viewOf(refinement(), { proposalsOnly: true, project: 'none' });
    expect(view?.rows).toEqual([]);
    expect(refineRow(view, 'COD-3')?.ticket).toBe('COD-3');
    expect(refineRow(view, 'COD-404')).toBeNull();
    expect(refineRow(view, null)).toBeNull();
    expect(refineRow(null, 'COD-3')).toBeNull();
  });
});

describe('validityLine', () => {
  it('names the validity and its multiplier', () => {
    expect(
      validityLine({ multiplier: 0.7, value: 'unsure', evidence: [] })
    ).toBe('unsure, ×0.7');
  });
});
