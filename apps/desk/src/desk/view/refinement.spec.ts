import {
  DRIFT_ACTIONS,
  PART_CAPS,
  VALIDITIES,
  multiplierText,
  validityMultiplier
} from '@codeware/shared/util/agent-review';
import { describe, expect, it } from 'vitest';

import type { RefinementPayload } from '../../supabase';
import { DISMISS_DAYS } from '../constants';
import type { RefineFilter } from '../state';

import {
  NOW,
  REFINE_ACCEPTED,
  REFINE_DISMISSED,
  REFINE_OPEN,
  REFINE_REFUSED,
  indexParts,
  indexRow,
  issue,
  refineDismissals,
  refineProposal,
  refinement
} from './fixtures';
import {
  BAND_TONE,
  CAP_TOTAL,
  CHANGE_TONE,
  PART_KEYS,
  PART_TONE,
  type ProposalState,
  type ProposalView,
  REFINEMENT_HELP,
  type RefineStatuses,
  SUMMARY_ORDER,
  VALIDITY_TONE,
  acceptLine,
  changeText,
  refineAskText,
  refineRow,
  refinementView,
  rowSummary,
  scoreBand,
  validityLine
} from './refinement';

const ALL: RefineFilter = { proposalsOnly: false, project: 'all' };

const viewOf = (
  data: RefinementPayload | null = refinement(),
  filter: RefineFilter = ALL,
  now: Date = NOW,
  statuses: RefineStatuses = new Map()
) => refinementView(data, refineDismissals(), filter, now, statuses);

/** The statuses the way `issueIndex` gives them: by ticket */
const statusesOf = (...issues: ReturnType<typeof issue>[]): RefineStatuses =>
  new Map(issues.map((i) => [i.id, i]));

describe('refinementView', () => {
  it('is null before the data loads', () => {
    expect(viewOf(null)).toBeNull();
  });

  it('reads the header from the newest run', () => {
    expect(viewOf()?.run).toEqual({
      at: '2026-12-21T06:00:00+00:00',
      read: 4,
      proposals: 6,
      open: 4,
      closedOpen: 0
    });
  });

  it('counts the open proposals of the run apart from all of them', () => {
    const [dismissal] = refineDismissals();
    const view = refinementView(
      refinement(),
      [...refineDismissals(), { ...dismissal, finding_id: REFINE_OPEN[0].id }],
      ALL,
      NOW,
      new Map()
    );
    expect(view?.run).toMatchObject({ proposals: 6, open: 3 });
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
    // So does an accept that applied nothing
    expect(rows.map((r) => r.open)).toEqual([2, 1, 1, 0, 0]);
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
      expect(view?.all.map((r) => r.open)).toEqual([2, 0, 1, 0, 0]);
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

    it('offers every stateless accept', () => {
      const legacy = { state: null, note: null, claimed_at: null };
      expect(acceptable({ ...legacy, action: 'rewrite' }, within)).toBe(true);
      expect(acceptable({ ...legacy, action: 'split' }, within)).toBe(true);
      expect(acceptable({ ...legacy, action: 'cancel' }, within)).toBe(true);
      expect(acceptable({ ...legacy, action: null }, within)).toBe(true);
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
      // A state the desk does not know reads as accepted, but the SQL never takes it again
      expect(acceptable({ state: 'applying', note: null }, past)).toBe(false);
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
    const view = refinementView(refinement(), null, ALL, NOW, new Map());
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
        'COD-2',
        'COD-3'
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

describe('rowSummary', () => {
  const row = (open: number, ...states: ProposalState[]) => ({
    open,
    proposals: states.map((state) => ({ state }) as ProposalView)
  });

  it('is null without proposals', () => {
    expect(rowSummary(row(0))).toBeNull();
  });

  it('shows the open count while any proposal waits, whatever else it holds', () => {
    expect(rowSummary(row(2, 'open', 'drafted', 'applied'))).toEqual({
      kind: 'open',
      count: 2
    });
  });

  it.each(SUMMARY_ORDER)('shows %s when it is the only state', (state) => {
    expect(rowSummary(row(0, state))).toEqual({ kind: 'state', state });
  });

  it.each<[ProposalState[], ProposalState]>([
    [['applied', 'drafted'], 'drafted'],
    [['pending', 'drafting'], 'drafting'],
    [['dismissed', 'pending'], 'pending'],
    [['applied', 'refused'], 'refused'],
    [['dismissed', 'applied'], 'applied'],
    [['dismissed', 'accepted'], 'accepted'],
    [['dismissed', 'dismissed'], 'dismissed']
  ])('picks from %j the one that matters most: %s', (states, state) => {
    expect(rowSummary(row(0, ...states))).toEqual({ kind: 'state', state });
  });

  it('reads the fixture rows: open counts, then the dismissed one, then none', () => {
    expect(viewOf()?.all.map((r) => rowSummary(r))).toEqual([
      { kind: 'open', count: 2 },
      { kind: 'open', count: 1 },
      { kind: 'open', count: 1 },
      { kind: 'state', state: 'dismissed' },
      null
    ]);
  });
});

describe('validityLine', () => {
  it('names the validity and its multiplier', () => {
    expect(
      validityLine({ multiplier: 0.7, value: 'unsure', evidence: [] })
    ).toBe('unsure, ×0.7');
    expect(validityLine({ multiplier: 1, value: 'valid', evidence: [] })).toBe(
      'valid, ×1.0'
    );
  });
});

describe('acceptLine', () => {
  const line = (action: (typeof DRIFT_ACTIONS)[number], target?: string) =>
    acceptLine(
      refineProposal('COD-1', 'k', {
        kind: 'duplicate',
        action,
        target,
        summary: 'Do it.'
      })
    );

  it('says what Accept does for each action', () => {
    expect(line('cancel')).toBe('Cancels COD-1');
    expect(line('merge', 'COD-9')).toBe('Marks COD-1 as a duplicate of COD-9');
    expect(line('re-parent', 'COD-9')).toBe('Moves COD-1 under COD-9');
    expect(line('rewrite')).toBe(
      'Drafts a new description for COD-1; your yes on the ticket applies it'
    );
    expect(line('split')).toBe(
      'Drafts a split of COD-1 into sub-issues; your yes on the ticket creates them'
    );
  });
});

describe('scoreBand', () => {
  it.each([
    [100, 'high'],
    [50, 'high'],
    [49, 'mid'],
    [25, 'mid'],
    [24, 'low'],
    [0, 'low']
  ] as const)('reads %i as %s for a valid ticket', (score, band) => {
    expect(scoreBand(score, 'valid')).toBe(band);
    expect(scoreBand(score, 'unsure')).toBe(band);
  });

  it('reads an obsolete ticket as obsolete whatever the number', () => {
    expect(scoreBand(90, 'obsolete')).toBe('obsolete');
    expect(scoreBand(5, 'obsolete')).toBe('obsolete');
  });
});

describe('tones', () => {
  it('colours the bands, the parts, the change and the validity', () => {
    expect(BAND_TONE).toEqual({
      high: 'review',
      mid: 'info',
      low: 'muted',
      obsolete: 'muted'
    });
    expect(PART_KEYS.map((k) => PART_TONE[k])).toEqual([
      'review',
      'warn',
      'bad',
      'info',
      'ok'
    ]);
    expect(CHANGE_TONE).toEqual({
      up: 'ok',
      down: 'bad',
      same: 'muted',
      new: 'muted'
    });
    expect(VALIDITY_TONE).toEqual({
      valid: 'ok',
      unsure: 'warn',
      obsolete: 'muted'
    });
  });
});

describe('REFINEMENT_HELP', () => {
  const text = REFINEMENT_HELP.flatMap((s) => s.paragraphs).join(' ');

  it('builds the score sentence from the caps and the multipliers', () => {
    expect(text).toContain(
      'Each open ticket scores out of 100: priority up to 30, blocks up to 20, impact up to 20, project up to 15 and size up to 15.'
    );
    expect(text).toContain('valid ×1.0, unsure ×0.7 and obsolete ×0.4');
    expect(CAP_TOTAL).toBe(100);
    for (const key of PART_KEYS) {
      expect(text).toContain(`${key} up to ${PART_CAPS[key]}`);
    }
    for (const v of VALIDITIES) {
      expect(text).toContain(`${v} ${multiplierText(validityMultiplier(v))}`);
    }
  });

  it('builds the proposal sentences from the kinds and their actions', () => {
    expect(text).toContain(
      'A duplicate is merged. A superseded ticket or one already done on main is canceled. Moved code or a missing definition of done is rewritten. A ticket that is too large is split. An orphaned ticket is moved under a new parent or canceled.'
    );
  });

  it('says how long a dismissal holds', () => {
    expect(text).toContain(
      `It stays dismissed for ${DISMISS_DAYS} days, and the sweep learns from it.`
    );
  });
});

describe('a ticket Linear has closed', () => {
  const statuses = statusesOf(
    issue('COD-1', { status: 'In Progress', statusType: 'started' }),
    issue('COD-2', { status: 'Done', statusType: 'completed' })
  );
  const view = () => viewOf(refinement(), ALL, NOW, statuses);

  it('carries its status with the tone the queue uses', () => {
    const [first] = view()?.all ?? [];
    expect(first?.status).toEqual({
      name: 'In Progress',
      type: 'started',
      tone: 'info'
    });
    expect(first?.closed).toBe(false);
    expect(view()?.closed[0]?.status).toMatchObject({
      name: 'Done',
      tone: 'ok'
    });
  });

  it('leaves the ranking, so the rank closes up, and waits in the closed group', () => {
    expect(view()?.all.map((r) => [r.rank, r.ticket])).toEqual([
      [1, 'COD-1'],
      [2, 'COD-3'],
      [3, 'COD-4'],
      [4, 'COD-5']
    ]);
    expect(view()?.closed.map((r) => [r.rank, r.ticket, r.closed])).toEqual([
      [null, 'COD-2', true]
    ]);
    expect(view()?.rows.map((r) => r.ticket)).not.toContain('COD-2');
  });

  it('cannot be accepted on, but can be dismissed', () => {
    const closed = view()?.closed[0];
    expect(closed?.open).toBe(0);
    expect(
      closed?.proposals.map((p) => [p.state, p.acceptable, p.dismissable])
    ).toEqual([
      ['applied', false, false],
      ['refused', false, true]
    ]);
    const open = viewOf(
      refinement(),
      ALL,
      NOW,
      statusesOf(issue('COD-1', { status: 'Done', statusType: 'completed' }))
    )?.closed[0];
    expect(open?.open).toBe(0);
    expect(
      open?.proposals.map((p) => [p.acceptable, p.dismissable, p.ticketClosed])
    ).toEqual([
      [false, true, true],
      [false, true, true]
    ]);
  });

  it('leaves the run open count to the proposals that can still be accepted', () => {
    expect(view()?.run?.open).toBe(3);
    const closedOne = viewOf(
      refinement(),
      ALL,
      NOW,
      statusesOf(issue('COD-1', { status: 'Done', statusType: 'completed' }))
    );
    expect(closedOne?.run).toMatchObject({ proposals: 6, open: 2 });
  });

  it('counts the proposals only a dismissal can answer on closed tickets', () => {
    const everyClosed = viewOf(
      refinement(),
      ALL,
      NOW,
      statusesOf(
        ...['COD-1', 'COD-2', 'COD-3', 'COD-4', 'COD-5'].map((id) =>
          issue(id, { status: 'Canceled', statusType: 'canceled' })
        )
      )
    );
    expect(everyClosed?.run?.open).toBe(0);
    expect(everyClosed?.run?.closedOpen).toBeGreaterThan(0);
    expect(view()?.run?.closedOpen).toBe(1);
  });

  it('summarises a closed row by the proposals left to dismiss', () => {
    const closed = viewOf(
      refinement(),
      ALL,
      NOW,
      statusesOf(issue('COD-1', { status: 'Done', statusType: 'completed' }))
    )?.closed[0];
    expect(closed && rowSummary(closed)).toEqual({ kind: 'dismiss', count: 2 });
  });

  it('is found by refineRow whichever group it is in', () => {
    expect(refineRow(view(), 'COD-2')?.closed).toBe(true);
    expect(refineRow(view(), 'COD-1')?.closed).toBe(false);
  });

  it('keeps a ticket in neither list in the ranking with no status', () => {
    const [first, second] = view()?.all ?? [];
    expect(first?.status).not.toBeNull();
    expect(second?.ticket).toBe('COD-3');
    expect(second?.status).toBeNull();
    expect(second?.closed).toBe(false);
  });

  it('shows no status and closes nothing before the lists load', () => {
    const none = viewOf(refinement(), ALL, NOW, new Map());
    expect(none?.closed).toEqual([]);
    expect(none?.all.every((r) => r.status === null && !r.closed)).toBe(true);
  });

  it('is left alone by the filters', () => {
    expect(
      viewOf(
        refinement(),
        { proposalsOnly: true, project: 'none' },
        NOW,
        statuses
      )?.closed.map((r) => r.ticket)
    ).toEqual(['COD-2']);
  });
});

describe('refineAskText', () => {
  it('names the ticket, its rank and score and each proposal', () => {
    const row = refineRow(viewOf(), 'COD-1');
    expect(row && refineAskText(row)).toBe(
      'About COD-1 (rank 1, score 80): duplicate → merge: Merge COD-1 into COD-99, which already covers it; superseded → cancel: Cancel it: COD-70 replaced the approach. '
    );
  });

  it('says no proposals without any', () => {
    const row = refineRow(viewOf(), 'COD-5');
    expect(row && refineAskText(row)).toMatch(/: no proposals\. $/);
  });

  it('reads closed and its status instead of the rank', () => {
    const view = viewOf(
      refinement(),
      ALL,
      NOW,
      statusesOf(issue('COD-2', { status: 'Done', statusType: 'completed' }))
    );
    const row = refineRow(view, 'COD-2');
    expect(row && refineAskText(row)).toMatch(
      /^About COD-2 \(closed, Done, score 65\): /
    );
  });
});
