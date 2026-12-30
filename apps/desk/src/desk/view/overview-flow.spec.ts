import { describe, expect, it } from 'vitest';

import type { FlowSegmentRow } from '../../supabase';
import type { WatchRef } from '../model';
import type { ApplyItem } from '../parsers';
import { QUEUE_TABS } from '../state';
import type { NotReadyRow, WatchEntry } from '../types';

import {
  NOW as DECIDE_NOW,
  issue,
  refineDismissals,
  refinement,
  runs,
  view
} from './fixtures';
import {
  DECIDES,
  DECIDE_TARGET,
  STAGES,
  STAGE_LIMIT_H,
  STAGE_TARGET,
  type Stage,
  decideCounts,
  inFlight
} from './overview-flow';

// 12:00 in Stockholm (CET)
const NOW = new Date('2026-12-30T11:00:00Z');
const H = 36e5;

const ago = (h: number, now = NOW) =>
  new Date(now.getTime() - h * H).toISOString();

const seg = (
  ticket: string,
  phase: FlowSegmentRow['phase'],
  startedAt: string,
  endedAt: string | null = null
): FlowSegmentRow => ({
  ticket,
  phase,
  started_at: startedAt,
  ended_at: endedAt,
  actor: 'agent'
});

const watchRef = (state: WatchEntry['state']): WatchRef => ({
  host: 'nuc',
  entry: {
    pr: 1,
    state,
    unresolved: 0,
    threads: null,
    conflicting: false,
    draft: false,
    mergeable: null,
    ci: null,
    copilot: null,
    at: null
  }
});

const applyItem = (over: Partial<ApplyItem> = {}): ApplyItem => ({
  text: 'run it',
  spec: 'cmd',
  kind: 'cmd',
  args: [],
  afterDeploy: false,
  checked: false,
  dropped: false,
  outcome: null,
  ...over
});

type Flight = Parameters<typeof inFlight>[0];

const queue = (over: Partial<Flight> = {}): Flight => ({
  all: [],
  watch: new Map(),
  apply: new Map(),
  next: [],
  runs: runs(null),
  ...over
});

const labelled = (id: string, state: string) =>
  issue(id, { labels: [`agent:${state}`] });

const stageOf = (stages: ReturnType<typeof inFlight>, stage: Stage) => {
  const found = stages?.find((s) => s.stage === stage);
  if (!found) throw new Error(`no ${stage}`);
  return found;
};

describe('inFlight', () => {
  it('lists every stage once, in order', () => {
    expect(inFlight(queue(), [], NOW)?.map((s) => s.stage)).toEqual([
      ...STAGES
    ]);
  });

  it('is null while the queue is not loaded', () => {
    expect(inFlight(queue({ runs: null }), [], NOW)).toBeNull();
  });

  describe('sources', () => {
    it.each(['ready', 'planned', 'working', 'review'] as const)(
      'counts the open tickets labelled agent:%s',
      (state) => {
        const m = queue({
          all: [
            labelled('COD-1', state),
            labelled('COD-2', 'needs-input'),
            issue('COD-3')
          ]
        });
        const s = stageOf(inFlight(m, [], NOW), state);
        expect(s.count).toBe(1);
        expect(s.ids).toEqual(['COD-1']);
      }
    );

    it.each(['queued', 'merged', 'closed'] as const)(
      'leaves a review ticket whose PR is %s out of Review',
      (state) => {
        const m = queue({
          all: [labelled('COD-1', 'review'), labelled('COD-2', 'review')],
          watch: new Map([['COD-1', watchRef(state)]])
        });
        expect(stageOf(inFlight(m, [], NOW), 'review').ids).toEqual(['COD-2']);
      }
    );

    it('keeps a review ticket whose PR is still open or failing', () => {
      const m = queue({
        all: [labelled('COD-1', 'review'), labelled('COD-2', 'review')],
        watch: new Map([
          ['COD-1', watchRef('open')],
          ['COD-2', watchRef('failing')]
        ])
      });
      expect(stageOf(inFlight(m, [], NOW), 'review').count).toBe(2);
    });

    it('counts the queued PRs as Merging', () => {
      const m = queue({
        watch: new Map([
          ['COD-1', watchRef('queued')],
          ['COD-2', watchRef('open')],
          ['COD-3', watchRef('merged')]
        ])
      });
      const s = stageOf(inFlight(m, [], NOW), 'merging');
      expect(s.ids).toEqual(['COD-1']);
    });

    it('counts the merged tickets with an open apply item as Applying', () => {
      const m = queue({
        apply: new Map([
          ['COD-1', [applyItem()]],
          [
            'COD-2',
            [applyItem({ checked: true }), applyItem({ dropped: true })]
          ],
          ['COD-3', []]
        ])
      });
      expect(stageOf(inFlight(m, [], NOW), 'applying').ids).toEqual(['COD-1']);
    });

    it('counts the merge checks picks as Verifying', () => {
      const m = queue({
        next: [
          { ticket: 'COD-1', reason: 'merge checks', detail: '2 left' },
          { ticket: 'COD-2', reason: 'plan approved' }
        ]
      });
      expect(stageOf(inFlight(m, [], NOW), 'verifying').ids).toEqual(['COD-1']);
    });
  });

  describe('ids', () => {
    const many = queue({
      all: ['COD-1', 'COD-2', 'COD-3', 'COD-4'].map((id) =>
        labelled(id, 'ready')
      )
    });

    it('names two tickets and counts the rest', () => {
      const s = stageOf(inFlight(many, [], NOW), 'ready');
      expect(s).toMatchObject({ count: 4, more: 2 });
      expect(s.ids).toHaveLength(2);
    });

    it('names both of two tickets with none left over', () => {
      const m = queue({ all: many.all.slice(0, 2) });
      expect(stageOf(inFlight(m, [], NOW), 'ready')).toMatchObject({
        ids: ['COD-1', 'COD-2'],
        more: 0
      });
    });

    it('names the longest waiting first', () => {
      const s = stageOf(
        inFlight(
          many,
          [
            seg('COD-2', 'queued', ago(1)),
            seg('COD-4', 'queued', ago(5)),
            seg('COD-3', 'queued', ago(2))
          ],
          NOW
        ),
        'ready'
      );
      expect(s.ids).toEqual(['COD-4', 'COD-3']);
    });
  });

  describe('age', () => {
    const working = queue({ all: [labelled('COD-1', 'working')] });
    const limit = STAGE_LIMIT_H.working;

    it('is the oldest open stay of the stage', () => {
      const m = queue({
        all: [labelled('COD-1', 'working'), labelled('COD-2', 'working')]
      });
      const s = stageOf(
        inFlight(
          m,
          [seg('COD-1', 'working', ago(1)), seg('COD-2', 'working', ago(2))],
          NOW
        ),
        'working'
      );
      expect(s.oldestMs).toBe(2 * H);
    });

    it('ignores ended stays and other phases', () => {
      const s = stageOf(
        inFlight(
          working,
          [
            seg('COD-1', 'working', ago(9), ago(8)),
            seg('COD-1', 'review', ago(7))
          ],
          NOW
        ),
        'working'
      );
      expect(s.oldestMs).toBeNull();
    });

    it('is null without segments', () => {
      expect(
        stageOf(inFlight(working, null, NOW), 'working').oldestMs
      ).toBeNull();
    });

    it('is null for the stages the table does not time', () => {
      const m = queue({ apply: new Map([['COD-1', [applyItem()]]]) });
      const s = stageOf(
        inFlight(m, [seg('COD-1', 'working', ago(50))], NOW),
        'applying'
      );
      expect(s.oldestMs).toBeNull();
      expect(s.warn).toBe(false);
    });

    it('warns past the limit', () => {
      const s = stageOf(
        inFlight(working, [seg('COD-1', 'working', ago(limit + 0.01))], NOW),
        'working'
      );
      expect(s.warn).toBe(true);
    });

    it('does not warn at the limit or under it', () => {
      for (const h of [limit, limit - 1])
        expect(
          stageOf(
            inFlight(working, [seg('COD-1', 'working', ago(h))], NOW),
            'working'
          ).warn
        ).toBe(false);
    });

    it('warns by each stage its own limit', () => {
      const m = queue({
        all: [labelled('COD-1', 'ready'), labelled('COD-2', 'planned')]
      });
      const stages = inFlight(
        m,
        [seg('COD-1', 'queued', ago(13)), seg('COD-2', 'planned', ago(13))],
        NOW
      );
      expect(stageOf(stages, 'ready').warn).toBe(false);
      expect(stageOf(stages, 'planned').warn).toBe(true);
    });
  });

  describe('Done today', () => {
    const done = (ticket: string, at: string) => seg(ticket, 'done', at);

    it('counts the done stays that started on the Stockholm day', () => {
      const s = stageOf(
        inFlight(
          queue(),
          [
            done('COD-1', ago(1)),
            // 23:30 the evening before in Stockholm
            done('COD-2', '2026-12-29T22:30:00Z'),
            // 00:30 in Stockholm, still in UTC's day before
            done('COD-3', '2026-12-29T23:30:00Z'),
            seg('COD-4', 'working', ago(1))
          ],
          NOW
        ),
        'done-today'
      );
      expect(s.ids).toEqual(['COD-1', 'COD-3']);
      expect(s.count).toBe(2);
    });

    it('counts a UTC time that is already tomorrow in Stockholm', () => {
      const late = new Date('2026-12-30T23:45:00Z');
      const s = stageOf(
        inFlight(
          queue(),
          [
            // 00:30 on the 31st in Stockholm
            done('COD-1', '2026-12-30T23:30:00Z'),
            // 23:30 on the 30th, a day Stockholm has left
            done('COD-2', '2026-12-30T22:30:00Z')
          ],
          late
        ),
        'done-today'
      );
      expect(s.ids).toEqual(['COD-1']);
    });

    it('counts a ticket once', () => {
      const s = stageOf(
        inFlight(queue(), [done('COD-1', ago(2)), done('COD-1', ago(1))], NOW),
        'done-today'
      );
      expect(s.count).toBe(1);
    });

    it('has no count while the flow is not loaded', () => {
      expect(
        stageOf(inFlight(queue(), null, NOW), 'done-today').count
      ).toBeNull();
    });
  });

  describe('links', () => {
    it('opens a real Queue tab or the Activity page', () => {
      for (const { link } of Object.values(STAGE_TARGET))
        if (link.page === 'queue') expect(QUEUE_TABS).toContain(link.tab);
        else expect(link).toEqual({ page: 'activity' });
    });

    it.each([
      ['ready', 'table'],
      ['planned', 'table'],
      ['working', 'table'],
      ['review', 'prs'],
      ['merging', 'prs'],
      ['applying', 'handoffs'],
      ['verifying', 'handoffs']
    ] as const)('sends %s to the %s tab', (stage, tab) => {
      expect(STAGE_TARGET[stage].link).toEqual({ page: 'queue', tab });
      expect(stageOf(inFlight(queue(), [], NOW), stage).link).toEqual({
        page: 'queue',
        tab
      });
    });

    it('sends Done today to Activity', () => {
      expect(STAGE_TARGET['done-today'].link).toEqual({ page: 'activity' });
    });
  });
});

describe('decideCounts', () => {
  const notReady = (
    id: string,
    over: Partial<NotReadyRow> = {}
  ): NotReadyRow => ({
    details: null,
    ticket: id,
    title: `Title of ${id}`,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    changedAt: null,
    parent: null,
    blockers: [],
    why: null,
    asks: null,
    sentry: false,
    ...over
  });

  type Decide = Parameters<typeof decideCounts>;
  const loaded = (over: Partial<Decide[0]> = {}): Decide[0] => ({
    v: view(),
    notReady: [],
    watch: new Map(),
    sentry: [],
    ideasPending: [],
    ...over
  });
  const data = (over: Partial<Decide[1]> = {}): Decide[1] => ({
    deck: { later: [], pile: [] },
    ideas: [],
    refinement: refinement(),
    reviews: null,
    dismissals: refineDismissals(),
    ...over
  });
  const row = (rows: ReturnType<typeof decideCounts>, key: string) => {
    const found = rows.find((r) => r.key === key);
    if (!found) throw new Error(`no ${key}`);
    return found;
  };

  it('lists the rows in order, each with its page', () => {
    const rows = decideCounts(loaded(), data(), DECIDE_NOW);
    expect(rows.map((r) => r.key)).toEqual([...DECIDES]);
    expect(rows.map((r) => r.link)).toEqual([
      { page: 'queue', tab: 'not-ready' },
      { page: 'cinema' },
      { page: 'refinement' }
    ]);
    expect(DECIDE_TARGET['not-ready'].link.tab).toBe('not-ready');
    expect(QUEUE_TABS).toContain(DECIDE_TARGET['not-ready'].link.tab);
  });

  it('counts the deck cards and those changed in the last day', () => {
    const at = (h: number) => ago(h, DECIDE_NOW);
    const m = loaded({
      notReady: [
        notReady('COD-1'),
        notReady('COD-2', { changedAt: at(3) }),
        notReady('COD-3', { changedAt: at(30) })
      ]
    });
    expect(row(decideCounts(m, data(), DECIDE_NOW), 'not-ready')).toMatchObject(
      {
        count: 3,
        changed: 1
      }
    );
  });

  it('leaves the pile and the put-off tickets out of the cards', () => {
    const m = loaded({ notReady: [notReady('COD-1'), notReady('COD-2')] });
    const d = data({
      deck: {
        later: [],
        pile: [
          {
            ticket: 'COD-2',
            reason: 'noise',
            at: ago(1, DECIDE_NOW),
            actor: 'desk'
          }
        ]
      }
    });
    expect(row(decideCounts(m, d, DECIDE_NOW), 'not-ready').count).toBe(1);
  });

  it('counts the ideas waiting for a verdict', () => {
    const m = loaded({ ideasPending: [issue('COD-1'), issue('COD-2')] });
    expect(row(decideCounts(m, data(), DECIDE_NOW), 'cinema')).toMatchObject({
      count: 2,
      changed: null
    });
  });

  it('counts the open refinement proposals as the page does', () => {
    expect(
      row(decideCounts(loaded(), data(), DECIDE_NOW), 'refinement').count
    ).toBe(4);
  });

  it('counts none when the refinement has no run yet', () => {
    const d = data({ refinement: { latest: null, index: [], accepts: [] } });
    expect(row(decideCounts(loaded(), d, DECIDE_NOW), 'refinement').count).toBe(
      0
    );
  });

  describe('not loaded', () => {
    it('has no deck count without a queue view or the deck rows', () => {
      for (const [m, d] of [
        [loaded({ v: null }), data()],
        [loaded(), data({ deck: null })]
      ] as const)
        expect(row(decideCounts(m, d, DECIDE_NOW), 'not-ready')).toMatchObject({
          count: null,
          changed: null
        });
    });

    it('has no Cinema count without the ideas', () => {
      const m = loaded({ ideasPending: [] });
      expect(
        row(decideCounts(m, data({ ideas: null }), DECIDE_NOW), 'cinema').count
      ).toBeNull();
    });

    it('has no refinement count without the refinement', () => {
      expect(
        row(
          decideCounts(loaded(), data({ refinement: null }), DECIDE_NOW),
          'refinement'
        ).count
      ).toBeNull();
    });
  });
});
