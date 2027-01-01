import { describe, expect, it } from 'vitest';

import {
  DEPLOY_RUNS_LIMIT,
  type DeployRunRow,
  type FlowSegmentRow,
  GITHUB_EVENTS_LIMIT,
  RUNS_LIMIT,
  type UsageHourRow
} from '../../supabase';
import {
  NOW as TENANTS_NOW,
  freshIssue,
  payload,
  sentry,
  tenant
} from '../../tenants/fixtures';
import { tenantsView } from '../../tenants/status';
import { type WatchRef, planUsage } from '../model';
import type { ApplyItem } from '../parsers';
import { QUEUE_TABS } from '../state';
import type { NotReadyRow, WatchEntry } from '../types';

import {
  NOW as DECIDE_NOW,
  deployRun,
  detailsView,
  githubEvent,
  hourRow,
  issue,
  planSample,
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
  comingUp,
  decideCounts,
  digestOf,
  inFlight,
  sinceLabel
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
      ['applying', 'loops'],
      ['verifying', 'loops']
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
    buckets: new Map(),
    closed: null,
    done: null,
    storedAt: null,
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

describe('digestOf', () => {
  const T = TENANTS_NOW;
  const ago = (hours: number) => T.getTime() - hours * H;
  const at = (hours: number) => new Date(ago(hours)).toISOString();
  const minutes = (hours: number) => hours * 60;
  type Sources = Parameters<typeof digestOf>[1];
  type Data = Parameters<typeof digestOf>[3];

  const sources = (over: Partial<Sources> = {}): Sources => ({
    all: [],
    notReady: [],
    ideasPending: [],
    runs: { ...runs(null), rows: [] },
    ...over
  });
  const loaded = (over: Partial<Data> = {}): Data => ({
    githubEvents: [],
    deployRuns: [],
    usageHours: [],
    ...over
  });
  const quiet = tenantsView(payload([tenant('acme')]), T);
  const digest = (
    mark: number | null,
    over: { m?: Partial<Sources>; data?: Partial<Data> } = {},
    view = quiet,
    bucketsReady = true
  ) =>
    digestOf(mark, sources(over.m), view, loaded(over.data), bucketsReady, T);
  const merged = (pr: number, hours: number) =>
    githubEvent(`pr/${pr}`, 'pull_request:merged', minutes(hours), T);
  const green = (id: number, hours: number, over: Partial<DeployRunRow> = {}) =>
    deployRun(
      minutes(hours),
      { run_id: id, conclusion: 'success', ...over },
      T
    );

  describe('mark', () => {
    it('counts from the mark', () => {
      expect(digest(ago(5))).toMatchObject({ since: ago(5), marked: true });
    });

    it('counts the last 24 hours without a mark', () => {
      expect(digest(null)).toMatchObject({ since: ago(24), marked: false });
    });

    it('never counts from the future', () => {
      expect(digest(ago(-3)).since).toBe(T.getTime());
    });
  });

  describe('merged', () => {
    it('counts the PRs merged after the mark, each once', () => {
      const data = {
        githubEvents: [
          merged(1, 1),
          merged(1, 2),
          merged(2, 4),
          merged(3, 8),
          githubEvent('pr/4', 'pull_request:opened', minutes(1), T)
        ]
      };
      expect(digest(ago(5), { data }).merged).toEqual({
        value: 2,
        atLeast: false
      });
    });

    it('is null while the events are not loaded', () => {
      expect(
        digest(ago(5), { data: { githubEvents: null } }).merged
      ).toBeNull();
    });

    it('is at least when the newest rows start after the mark', () => {
      const full = Array.from({ length: GITHUB_EVENTS_LIMIT }, (_, i) =>
        merged(i + 1, 1 + i / 100)
      );
      const data = { githubEvents: full };
      expect(digest(ago(48), { data }).merged).toMatchObject({
        value: GITHUB_EVENTS_LIMIT,
        atLeast: true
      });
      expect(digest(ago(1.5), { data }).merged?.atLeast).toBe(false);
    });
  });

  describe('deployed', () => {
    it('counts the green deploy runs of main pushes after the mark', () => {
      const data = {
        deployRuns: [
          green(1, 1),
          green(1, 2, { run_attempt: 2 }),
          green(2, 3),
          green(3, 9),
          green(4, 1, { branch: 'feat/x' }),
          green(5, 1, { event: 'pull_request' }),
          green(6, 1, { conclusion: 'failure' }),
          deployRun(minutes(1), { run_id: 7 }, T)
        ]
      };
      expect(digest(ago(5), { data }).deployed).toEqual({
        value: 2,
        atLeast: false
      });
    });

    it('is at least when the 20 newest runs start after the mark', () => {
      const data = {
        deployRuns: Array.from({ length: DEPLOY_RUNS_LIMIT }, (_, i) =>
          green(i + 1, 1 + i / 10)
        )
      };
      expect(digest(ago(24), { data }).deployed).toMatchObject({
        value: DEPLOY_RUNS_LIMIT,
        atLeast: true
      });
    });

    it('is null while the deploy runs are not loaded', () => {
      expect(digest(null, { data: { deployRuns: null } }).deployed).toBeNull();
    });
  });

  describe('filed', () => {
    it('counts the open tickets created after the mark, each once', () => {
      const m = {
        all: [
          issue('COD-1', { createdAt: at(1) }),
          issue('COD-2', { createdAt: at(30) })
        ],
        ideasPending: [issue('COD-1', { createdAt: at(1) })],
        notReady: detailsView().notReady.map((r) => ({
          ...r,
          createdAt: at(2)
        }))
      };
      expect(digest(ago(5), { m }).filed).toEqual({
        value: 1 + detailsView().notReady.length,
        atLeast: false
      });
    });

    it('is null until the status buckets have loaded', () => {
      expect(digest(ago(5), {}, quiet, false).filed).toBeNull();
      expect(digest(ago(5), {}, quiet, true).filed).toEqual({
        value: 0,
        atLeast: false
      });
    });
  });

  describe('sentry', () => {
    const withFresh = (...hours: number[]) =>
      tenantsView(
        payload([
          tenant('acme', {
            sentry: sentry({
              fresh: hours.map((h, i) =>
                freshIssue({ shortId: `CMS-${i}`, firstSeen: at(h) })
              )
            })
          })
        ]),
        T
      );

    it('counts the issues first seen after the mark', () => {
      expect(digest(ago(5), {}, withFresh(1, 2, 8)).sentry).toEqual({
        value: 2,
        atLeast: false
      });
    });

    it('is at least when the mark is older than the day the read covers', () => {
      expect(digest(ago(60), {}, withFresh(1)).sentry).toEqual({
        value: 1,
        atLeast: true
      });
    });

    it('is null without a read or a tenants view', () => {
      expect(digest(ago(5)).sentry).toBeNull();
      expect(digest(ago(5), {}, tenantsView(null, T)).sentry).toBeNull();
    });
  });

  describe('runs', () => {
    const rows = (...hours: number[]) => ({
      ...runs(null),
      rows: hours.map((h) => ({
        when: '',
        outcome: 'planned',
        ticket: 'COD-1',
        detail: '',
        started: at(h),
        finished: null
      }))
    });

    it('counts the runs started after the mark', () => {
      expect(digest(ago(5), { m: { runs: rows(1, 4, 6) } }).runs).toEqual({
        value: 2,
        atLeast: false
      });
    });

    it('is at least when the mark is older than the 30 days read', () => {
      const m = { runs: rows(1) };
      expect(digest(ago(31 * 24), { m }).runs?.atLeast).toBe(true);
      expect(digest(ago(29 * 24), { m }).runs?.atLeast).toBe(false);
    });

    it('is at least when the 500 newest start after the mark', () => {
      const m = {
        runs: rows(...Array.from({ length: RUNS_LIMIT }, (_, i) => 1 + i / 100))
      };
      expect(digest(ago(24), { m }).runs).toMatchObject({
        value: RUNS_LIMIT,
        atLeast: true
      });
    });

    it('is null while the runs are not loaded', () => {
      expect(digest(null, { m: { runs: null } }).runs).toBeNull();
    });
  });

  describe('spend', () => {
    const hourOf = (hours: number, cost: number): UsageHourRow => ({
      ...hourRow(0, cost),
      hour: new Date(Math.floor(ago(hours) / H) * H).toISOString()
    });

    it('sums the hours from the one the mark falls in', () => {
      const usageHours = [
        hourOf(0, 1),
        hourOf(3, 2),
        hourOf(4.5, 4),
        hourOf(7, 8)
      ];
      expect(digest(ago(5), { data: { usageHours } }).spend).toEqual({
        usd: 7,
        atLeast: false
      });
    });

    it('is at least when the mark is older than the 8 days read', () => {
      const data = { usageHours: [hourOf(1, 1)] };
      expect(digest(ago(9 * 24), { data }).spend?.atLeast).toBe(true);
      expect(digest(ago(7 * 24), { data }).spend?.atLeast).toBe(false);
    });

    it('is null while the usage is not loaded', () => {
      expect(digest(null, { data: { usageHours: null } }).spend).toBeNull();
    });
  });
});

describe('comingUp', () => {
  const N = DECIDE_NOW;
  const HOURS = (h: number) => N.getTime() + h * H;
  const laterRow = (ticket: string, until: string | null) => ({
    ticket,
    until,
    seen_updated_at: '2026-10-01T00:00:00Z',
    at: '2026-10-01T00:00:00Z',
    actor: 'desk'
  });
  const sources = (
    next: ReturnType<typeof runs>['suggest']['next'] = null
  ) => ({
    suggest: { next },
    plan: planUsage([], N),
    notReady: detailsView().notReady
  });
  const reel = (
    over: Partial<NonNullable<ReturnType<typeof runs>['suggest']['next']>> = {}
  ) => ({
    state: 'done' as const,
    next: '2026-10-30',
    hour: 9,
    open: null,
    cards: null,
    lanes: null,
    text: '',
    ...over
  });

  it('is empty with nothing dated', () => {
    expect(comingUp(sources(), null, N)).toEqual([]);
  });

  it('names the next reel with its lane quotas, at its day and hour', () => {
    const next = reel({
      state: 'early',
      cards: 3,
      lanes: [
        { lane: 'desk', open: 1, quota: 2 },
        { lane: 'site', open: 0, quota: 0 }
      ]
    });
    expect(comingUp(sources(next), null, N)).toEqual([
      {
        // 09:00 in Stockholm, CET after the clocks went back
        at: Date.UTC(2026, 9, 30, 8),
        zone: 'stockholm',
        what: 'Next reel · up to 3 new · desk 1/2',
        link: { page: 'cinema' }
      }
    ]);
  });

  it('reads the reel hour on the Stockholm day, DST included', () => {
    const at = (next: string | null, now: string, hour = 9) =>
      comingUp(sources(reel({ next, hour })), null, new Date(now))[0]?.at;
    // 23:30 UTC on the 30th is already the 31st in Stockholm
    expect(at(null, '2026-12-30T23:30:00Z')).toBe(Date.UTC(2026, 11, 31, 8));
    // Summer time: 09:00 is 07:00 UTC
    expect(at('2026-07-01', '2026-06-30T12:00:00Z')).toBe(
      Date.UTC(2026, 6, 1, 7)
    );
    // A day already past in Stockholm is today
    expect(at('2026-12-30', '2026-12-30T23:30:00Z')).toBe(
      Date.UTC(2026, 11, 31, 8)
    );
    // Today's hour has passed in Stockholm but not in UTC: due now
    const now = new Date('2026-12-30T08:30:00Z');
    expect(at(null, now.toISOString(), 8)).toBe(now.getTime());
  });

  it('calls a skipped reel its next try', () => {
    const [first] = comingUp(sources(reel({ state: 'skipped' })), null, N);
    expect(first.what).toBe('Next reel try');
  });

  it('is due now for a reel whose hour has passed today', () => {
    const [first] = comingUp(
      sources(reel({ state: 'due', next: null, hour: 8 })),
      null,
      N
    );
    expect(first.at).toBe(N.getTime());
  });

  it.each(['off', 'unavailable'] as const)(
    'leaves out a reel that is %s',
    (state) => {
      expect(comingUp(sources(reel({ state })), null, N)).toEqual([]);
    }
  );

  it('names the plan windows that reset ahead', () => {
    const m = {
      ...sources(),
      plan: planUsage(
        [planSample('five_hour', 2, 38), planSample('seven_day', 100, 61)],
        N
      )
    };
    expect(comingUp(m, null, N)).toEqual([
      {
        at: HOURS(2),
        zone: 'local',
        what: 'The five-hour plan limit resets',
        link: { page: 'agent' }
      },
      {
        at: HOURS(100),
        zone: 'local',
        what: 'The weekly plan limit resets',
        link: { page: 'agent' }
      }
    ]);
  });

  it('names a Later card by its title, and several of a day by their count', () => {
    const later = [
      laterRow('COD-20', '2026-11-02'),
      laterRow('COD-21', '2026-11-05'),
      laterRow('COD-22', '2026-11-05')
    ];
    expect(comingUp(sources(), later, N)).toEqual([
      {
        at: new Date('2026-11-02T00:00:00').getTime(),
        zone: 'local',
        what: 'COD-20 · Fix the thing comes back to Not ready',
        link: { page: 'queue', tab: 'not-ready' }
      },
      {
        at: new Date('2026-11-05T00:00:00').getTime(),
        zone: 'local',
        what: '2 Later cards come back to Not ready',
        link: { page: 'queue', tab: 'not-ready' }
      }
    ]);
  });

  it('leaves out a Later card without a day or one already back', () => {
    const later = [laterRow('COD-20', null), laterRow('COD-21', '2026-10-29')];
    expect(comingUp(sources(), later, N)).toEqual([]);
  });

  it('puts the soonest first', () => {
    const m = {
      ...sources(reel()),
      plan: planUsage([planSample('five_hour', 2, 38)], N)
    };
    const later = [laterRow('COD-20', '2026-10-29')];
    const found = comingUp(m, later, N);
    expect(found.map((c) => c.what)).toEqual([
      'The five-hour plan limit resets',
      'Next reel'
    ]);
    expect(found[0].at).toBeLessThan(found[1].at);
  });
});

describe('sinceLabel', () => {
  it('says the last 24 hours without a mark', () => {
    expect(
      sinceLabel({ since: NOW.getTime() - 24 * H, marked: false }, NOW)
    ).toBe('last 24 h');
  });

  it('says yesterday for a mark on the day before, else the day and time', () => {
    const at = (h: number) => NOW.getTime() - h * H;
    expect(sinceLabel({ since: at(24), marked: true }, NOW)).toMatch(
      /^yesterday \d/
    );
    expect(sinceLabel({ since: at(2), marked: true }, NOW)).not.toMatch(
      /yesterday|last/
    );
    expect(sinceLabel({ since: at(72), marked: true }, NOW)).not.toMatch(
      /yesterday|last/
    );
  });
});
