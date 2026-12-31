import type { Problem } from '@codeware/shared/util/platform-problems';
import { describe, expect, it } from 'vitest';

import {
  NOW as TENANTS_NOW,
  deployRun,
  flyApp,
  ksVininfoRows,
  machine,
  payload,
  shared,
  tenant
} from '../../tenants/fixtures';
import { tenantsView } from '../../tenants/status';
import { CONFIRM_MS, GH_PR } from '../constants';
import { type SentryRow, model } from '../model';
import type { DeskState } from '../state';
import type { CardDetails, QueueParked } from '../types';

import {
  NOW,
  activity,
  cardDetails,
  detailsView,
  filled,
  runs,
  view
} from './fixtures';
import { loopsOf } from './loops';
import { phonePrButton } from './needs-buttons';
import {
  type Motion,
  agentWidget,
  databaseWidget,
  deploysWidget,
  needsRowsOf,
  sentryWidget,
  sitesWidget
} from './overview';
import { decideCounts, digestOf, inFlight } from './overview-flow';
import {
  type PhoneItem,
  type PhoneReady,
  flightLine,
  phoneDecides,
  phoneItems,
  phoneOverview,
  phonePlatform,
  phoneProgress,
  phoneTenantSheet
} from './phone';
import { waitRows } from './waiting';

const LOADING = { kind: 'loading' } as const;

/** The filled desk with COD-3's PR watched as `watch` says: the review row, plus the plan, hand-off and label rows */
const desk = (
  watch: Record<string, unknown> = {},
  state: DeskState = filled()
): DeskState => {
  state.data.runs = {
    ...runs(view()),
    watches: [
      {
        host: 'nuc',
        at: '2026-10-29T11:55:00Z',
        watch: {
          'COD-3': {
            pr: 7,
            state: 'open',
            unresolved: 0,
            threads: 0,
            conflicting: false,
            mergeable: 'MERGEABLE',
            ci: 'SUCCESS',
            copilot: 'reviewed',
            ...watch
          }
        }
      }
    ]
  };
  return state;
};

const itemsOf = (state: DeskState): PhoneItem[] => {
  const m = model(state, NOW);
  return phoneItems(m, waitRows(m, state.details, NOW), LOADING);
};

const review = (state: DeskState): PhoneItem => {
  const item = itemsOf(state).find((i) => i.id === 'COD-3');
  if (!item) throw new Error('no review item');
  return item;
};

describe('phoneItems: details', () => {
  const D: CardDetails = cardDetails({ description: 'Report text' });

  it('carries the view details of its ticket and the PR the watch reads', () => {
    const state = desk();
    const base = state.data.runs;
    if (!base) throw new Error('no runs');
    state.data.runs = {
      ...base,
      qv: view({ details: { 'COD-3': D } })
    };
    const item = review(state);
    expect(item.details).toEqual(D);
    expect(item.prDetails).toEqual({
      number: 7,
      ci: 'green',
      copilot: 'reviewed',
      mergeable: 'mergeable',
      threads: 0
    });
  });

  it('reads the details fixture: review and plan items carry theirs', () => {
    const state = desk();
    const base = state.data.runs;
    if (!base) throw new Error('no runs');
    state.data.runs = { ...base, qv: detailsView() };
    const items = itemsOf(state);
    expect(items.find((i) => i.id === 'COD-3')?.details?.children).toHaveLength(
      1
    );
    expect(items.find((i) => i.id === 'COD-4')?.details?.comment?.by).toBe(
      'agent'
    );
  });

  it('leaves out the PR of a watch entry for an older PR than the row', () => {
    expect(review(desk({ pr: 6 })).prDetails).toBeNull();
  });

  it('has none for a ticket without details or a PR', () => {
    const other = itemsOf(desk()).find((i) => i.id !== 'COD-3');
    expect(review(desk()).details).toBeNull();
    expect(other?.details).toBeNull();
    expect(other?.prDetails).toBeNull();
  });

  it('falls back to the details of the Not ready row of the ticket', () => {
    const state = desk();
    const m = model(state, NOW);
    m.notReady.push({
      ticket: 'COD-3',
      title: 't',
      createdAt: null,
      updatedAt: null,
      parent: null,
      blockers: [],
      why: null,
      asks: null,
      sentry: false,
      details: D
    });
    expect(
      phoneItems(m, waitRows(m, state.details, NOW), LOADING).find(
        (i) => i.id === 'COD-3'
      )?.details
    ).toEqual(D);
  });
});

describe('phoneItems: a review', () => {
  it('is Approve now when a review is wanted, checks are green and nothing is dismissed', () => {
    const item = review(
      desk({ reviewNeeded: true, reviewPaths: ['apps/desk/a.ts'] })
    );
    expect(item).toMatchObject({
      state: 'Approve now',
      kind: 'Your review',
      group: 'other',
      tone: 'ok',
      action: { kind: 'approve', href: `${GH_PR}7` },
      fix: null,
      command: null
    });
    expect(item.why).toContain('apps/desk/a.ts');
  });

  it('says Any approver for a branch protection review with no ruleset path', () => {
    expect(review(desk({ anyApprover: true })).kind).toBe('Any approver');
    expect(review(desk({ anyApprover: true })).state).toBe('Approve now');
  });

  it('is Needs approval while checks run, and Approval dismissed after a stale approval', () => {
    expect(review(desk({ anyApprover: true, ci: 'PENDING' })).state).toBe(
      'Needs approval'
    );
    expect(
      review(desk({ anyApprover: true, reviewDismissed: true })).state
    ).toBe('Approval dismissed');
  });

  it('is stuck as Needs rerun when the checks failed, with the fix', () => {
    const item = review(desk({ ci: 'FAILURE', state: 'failing' }));
    expect(item).toMatchObject({
      group: 'stuck',
      state: 'Needs rerun',
      tone: 'bad'
    });
    expect(item.fix).toMatch(/^Rerun/);
  });

  it('offers Rerun on the watched PR and host when the checks failed', () => {
    const item = review(desk({ ci: 'FAILURE', state: 'failing' }));
    expect(item).toMatchObject({
      state: 'Needs rerun',
      fix: 'Rerun the failed checks',
      command: 'gh pr checks 7 && gh run rerun <run id> --failed',
      action: { kind: 'rerun', ticket: 'COD-3', host: 'nuc', pr: 7 }
    });
  });

  const missed = (watch: Record<string, unknown> = {}): DeskState => {
    const state = desk(watch);
    state.data.runs = {
      ...(state.data.runs ?? runs(view())),
      qv: view({ next: [{ ticket: 'COD-3', reason: 'merge queue failed' }] })
    };
    return state;
  };

  it('is stuck as a Merge queue miss when the queue gave up on the ticket', () => {
    expect(review(missed())).toMatchObject({
      group: 'stuck',
      state: 'Merge queue miss'
    });
  });

  it('offers Merge again for a queue miss with green checks', () => {
    expect(review(missed())).toMatchObject({
      fix: 'Merge again to put it back in the queue',
      command: null,
      action: { kind: 'merge', ticket: 'COD-3', host: 'nuc', pr: 7 }
    });
  });

  it('offers Rerun for a queue miss with failed checks', () => {
    expect(review(missed({ ci: 'FAILURE', state: 'failing' }))).toMatchObject({
      fix: 'Rerun the failed checks, then merge again once they are green',
      action: { kind: 'rerun', pr: 7 }
    });
  });

  it('offers Merge for a queue miss whose failing state outlived green checks', () => {
    expect(review(missed({ ci: 'SUCCESS', state: 'failing' }))).toMatchObject({
      fix: 'Merge again to put it back in the queue',
      action: { kind: 'merge', ticket: 'COD-3', host: 'nuc', pr: 7 }
    });
  });

  it('needs the Mac when the watch holds no live PR for the ticket', () => {
    const state = missed();
    const m = model(state, NOW);
    const rows = waitRows(m, state.details, NOW);
    m.watch.delete('COD-3');
    const item = phoneItems(m, rows, LOADING).find((i) => i.id === 'COD-3');
    expect(item).toMatchObject({
      state: 'Merge queue miss',
      action: { kind: 'mac' }
    });
  });

  /** The watched PR as `watch` says, the queue view's hold and approval for COD-3, and desk controls on or off */
  const offered = (
    held: string | null,
    approved: boolean,
    watch: Record<string, unknown> = {},
    controls = true,
    extra: { before?: string[]; parked?: QueueParked[] } = {}
  ): DeskState => {
    const state = desk(watch);
    if (controls)
      state.controls.target = {
        supabaseUrl: 'https://x.supabase.co',
        controlToken: 't'
      };
    state.data.runs = {
      ...(state.data.runs ?? runs(view())),
      qv: view({
        parked: extra.parked ?? [],
        table: {
          before: [],
          label: [],
          after: [
            {
              ticket: 'COD-3',
              kind: 'pr',
              pr: 7,
              held,
              approved,
              before: extra.before
            }
          ]
        }
      })
    };
    return state;
  };

  it('offers Merge on an approved PR while another hold lasts', () => {
    expect(review(offered('checks pending', true))).toMatchObject({
      state: 'Approved',
      tone: 'ok',
      action: { kind: 'merge', ticket: 'COD-3', host: 'nuc', pr: 7 }
    });
  });

  it('keeps Approve in GitHub where the approved PR is still held by the ruleset review', () => {
    const item = review(
      offered("needs Håkan's approval on GitHub (a.ts)", true, {
        reviewNeeded: true
      })
    );
    expect(item.action).toMatchObject({ kind: 'approve', href: `${GH_PR}7` });
  });

  it('offers Merge, disabled for pending checks, with the reason as the why', () => {
    const state = offered('checks pending', true, { ci: 'PENDING' });
    const item = review(state);
    expect(item.action).toMatchObject({ kind: 'merge', pr: 7 });
    if (item.action.kind !== 'merge') throw new Error('no merge action');
    expect(
      phonePrButton(model(state, NOW), state, item.action, NOW.getTime())
    ).toMatchObject({
      label: 'Merge',
      disabled: true,
      title: 'checks pending'
    });
  });

  it('reads Ready to merge with nothing held and no review wanted', () => {
    expect(review(offered(null, false))).toMatchObject({
      state: 'Ready to merge',
      tone: 'ok',
      action: { kind: 'merge', ticket: 'COD-3', host: 'nuc', pr: 7 }
    });
  });

  it('reads Merge blocked with the reason when nothing is held but checks run', () => {
    const item = review(offered(null, false, { ci: 'PENDING' }));
    expect(item).toMatchObject({
      state: 'Merge blocked',
      tone: 'warn',
      action: { kind: 'merge' }
    });
    expect(item.why).toContain('checks pending');
  });

  it('opens the PR where the desk has no controls', () => {
    expect(
      review(offered('checks pending', true, {}, false)).action
    ).toMatchObject({ kind: 'open', label: 'Open PR', href: `${GH_PR}7` });
  });

  it('says to merge on GitHub, not press Merge, where the desk has no controls', () => {
    const item = review(offered(null, false, {}, false));
    expect(item).toMatchObject({
      state: 'Ready to merge',
      action: { kind: 'open', label: 'Open PR' }
    });
    expect(item.why).toBe('Checks are green: merge on GitHub');
  });

  it('is Merge blocked on Approved too when the watch names a blocker', () => {
    const item = review(offered('checks pending', true, { ci: 'PENDING' }));
    expect(item).toMatchObject({
      state: 'Merge blocked',
      tone: 'warn',
      action: { kind: 'merge' }
    });
    expect(item.why).toContain('checks pending');
  });

  it('offers no Merge over the steps due before it, on Ready to merge and Approved', () => {
    for (const [held, approved] of [
      [null, false],
      ['checks pending', true]
    ] as const) {
      const item = review(
        offered(held, approved, {}, true, { before: ['set the secret', 'b'] })
      );
      expect(item).toMatchObject({
        state: 'Steps before merge',
        tone: 'warn',
        action: { kind: 'open', label: 'Open in Linear' }
      });
      expect(item.why).toContain('2 steps before the merge: set the secret');
    }
  });

  it('offers no Merge over an open blocker, on Ready to merge and Approved', () => {
    for (const [held, approved] of [
      [null, false],
      ['checks pending', true]
    ] as const) {
      const state = offered(held, approved);
      state.details.set('COD-3', {
        steps: 0,
        done: 0,
        next: '',
        idea: null,
        sentry: null,
        blockedBy: ['COD-2'],
        pr: 7,
        prAt: null
      });
      const item = review(state);
      expect(item).toMatchObject({
        state: 'Blocked',
        tone: 'warn',
        action: { kind: 'open', label: 'Open in Linear' }
      });
      expect(item.why).toContain('Waits on COD-2');
    }
  });

  it("does not let another PR's watch entry decide Ready to merge", () => {
    const state = offered(null, false, { pr: 9, ci: 'PENDING' });
    expect(review(state)).toMatchObject({
      state: 'Merge blocked',
      why: 'no check data yet',
      action: { kind: 'open', label: 'Open PR', href: `${GH_PR}7` }
    });
  });

  it('keeps the previous handling for a row with a Copilot stall', () => {
    const stalled = offered(null, false, {}, true, {
      parked: [
        {
          ticket: 'COD-3',
          wait: 'copilot',
          pr: 7,
          since: '2026-10-29T11:50:00',
          resolved: false,
          copilot: 'none',
          copilotAsked: null
        }
      ]
    });
    const item = review(stalled);
    expect(item.state).not.toBe('Ready to merge');
    expect(item.action.kind).not.toBe('merge');
  });

  it('keeps Approve in GitHub where a review is wanted and not given', () => {
    expect(
      review(offered(null, false, { anyApprover: true })).action
    ).toMatchObject({ kind: 'approve' });
  });

  it.each([
    ['nothing held', null, false, {}],
    ['approved, another hold', 'checks pending', true, {}],
    ['approved, ruleset hold', "needs Håkan's approval on GitHub", true, {}],
    ['held, not approved', 'checks pending', false, {}],
    ['review wanted', null, false, { anyApprover: true }],
    ['review wanted and approved', null, true, { anyApprover: true }]
  ])(
    'offers Merge exactly where the desktop does, outside a review wanted: %s',
    (_, held, approved, watch) => {
      const state = offered(held, approved, watch);
      const m = model(state, NOW);
      const rows = waitRows(m, state.details, NOW);
      const desktop = needsRowsOf(rows).find((x) => x.ticket === 'COD-3');
      const phone = phoneItems(m, rows, LOADING).find((i) => i.id === 'COD-3');
      const wanted = 'anyApprover' in watch;
      expect(phone?.action.kind === 'merge').toBe(
        desktop?.action.kind === 'merge' && !(wanted && !approved)
      );
    }
  );

  it.each([
    ['a step before the merge', { before: ['create the Idea label group'] }],
    [
      'a wait',
      {
        parked: [
          {
            ticket: 'COD-3',
            wait: 'copilot',
            pr: 7,
            since: '2026-10-29T11:50:00',
            resolved: false,
            copilot: 'none',
            copilotAsked: null
          } as QueueParked
        ]
      }
    ],
    ['an open blocker', {}]
  ])(
    'offers no Merge on either device with %s',
    (name, extra: { before?: string[]; parked?: QueueParked[] }) => {
      const state = offered(null, false, {}, true, extra);
      if (name === 'an open blocker')
        state.details.set('COD-3', {
          steps: 0,
          done: 0,
          next: '',
          idea: null,
          sentry: null,
          blockedBy: ['COD-2'],
          pr: 7,
          prAt: null
        });
      const m = model(state, NOW);
      const rows = waitRows(m, state.details, NOW);
      const desktop = needsRowsOf(rows).find((x) => x.ticket === 'COD-3');
      const phone = phoneItems(m, rows, LOADING).find((i) => i.id === 'COD-3');
      expect(desktop?.action.kind).toBe('open');
      expect(phone?.action.kind).not.toBe('merge');
    }
  );

  it('sits under Blocks other tickets when another ticket is blocked by its ticket', () => {
    const state = desk();
    state.details.set('COD-4', {
      steps: 0,
      done: 0,
      next: '',
      idea: null,
      sentry: null,
      blockedBy: ['COD-3'],
      pr: null,
      prAt: null
    });
    const item = review(state);
    expect(item.group).toBe('blocking');
    expect(item.why).toContain('COD-4 waits on it');
  });
});

describe('phoneItems: a failed deploy of one tenant app', () => {
  const production = (app: Record<string, unknown>) => {
    const state = desk();
    const m = model(state, NOW);
    return phoneItems(
      m,
      waitRows(m, state.details, NOW),
      tenantsView(payload(ksVininfoRows(app as never)), TENANTS_NOW)
    ).filter((i) => i.group === 'production');
  };

  it('puts nothing under Blocks production while the app still serves its old release', () => {
    expect(production({ stillServing: true })).toEqual([]);
  });

  it('puts a failed app that does not serve there', () => {
    expect(production({ stillServing: false })).toMatchObject([
      { id: 'ks-vininfo', state: 'Deploy failed', group: 'production' }
    ]);
  });
});

describe('phoneItems: a deploy problem with a run', () => {
  const RUN = { runId: 7, url: 'https://github.com/o/r/actions/runs/7' };
  const problem = (over: Partial<Problem>): Problem => ({
    key: 'ks-vininfo:deploy',
    row: 'ks-vininfo',
    kind: 'deploy',
    severity: 'warn',
    title: 'ks-vininfo deploy failed',
    evidence: ['deploy failed'],
    threshold: 'x',
    actions: [],
    ...over
  });
  const ready = (problems: Problem[]) => ({
    kind: 'ready' as const,
    tenants: [],
    shared: null,
    worst: 'warn' as const,
    problems,
    main: null,
    ageMin: 0,
    stale: false
  });
  const itemsFor = (problems: Problem[]) => {
    const state = desk();
    const m = model(state, NOW);
    const items = phoneItems(
      m,
      waitRows(m, state.details, NOW),
      ready(problems)
    );
    return {
      items: items.filter((i) => i.key.startsWith('problem:')),
      // What you must act on, and the items that mean production fails
      waiting: items.filter((i) => !i.selfResolving).length,
      failing: items.filter((i) => i.group === 'production').length
    };
  };
  const behind = problem({
    key: 'ks-vininfo:deploy-behind',
    kind: 'deploy-behind',
    run: RUN
  });

  it('puts a behind deploy under Also waiting on you with a rerun link', () => {
    expect(itemsFor([behind]).items).toMatchObject([
      {
        group: 'other',
        state: 'Behind · rerun',
        tone: 'warn',
        kind: 'Platform',
        why: 'deploy failed',
        action: { kind: 'open', label: 'Rerun on GitHub', href: RUN.url }
      }
    ]);
  });

  it('sends a behind deploy without a run to the Platform page', () => {
    const { items } = itemsFor([{ ...behind, run: undefined }]);
    expect(items[0]?.action).toEqual({
      kind: 'page',
      label: 'Open Platform',
      page: 'platform'
    });
  });

  it('counts a behind deploy as waiting, not as App failing', () => {
    const none = itemsFor([]);
    const { waiting, failing } = itemsFor([behind]);
    expect(failing).toBe(0);
    expect(waiting).toBe(none.waiting + 1);
  });

  it('links a failed deploy that does not serve to its run', () => {
    const { items, failing } = itemsFor([problem({ run: RUN })]);
    expect(items).toMatchObject([
      {
        group: 'production',
        state: 'Deploy failed',
        tone: 'bad',
        action: { kind: 'open', label: 'Open run', href: RUN.url }
      }
    ]);
    expect(failing).toBe(1);
  });

  it('sends a failed deploy without a run to the Platform page', () => {
    expect(itemsFor([problem({})]).items[0]?.action).toEqual({
      kind: 'page',
      label: 'Open Platform',
      page: 'platform'
    });
  });
});

describe('phoneItems: order and groups', () => {
  it('lists production, blocking, other, plan questions, then stuck', () => {
    const state = desk({ anyApprover: true });
    const m = model(state, NOW);
    const problem: Problem = {
      key: 'codeware:down:cms',
      row: 'codeware',
      kind: 'down',
      severity: 'down',
      title: 'cms is down',
      evidence: ['health 500'],
      threshold: 'x',
      actions: []
    };
    const items = phoneItems(m, waitRows(m, state.details, NOW), {
      kind: 'ready',
      tenants: [],
      shared: null,
      worst: 'down',
      problems: [problem],
      main: null,
      ageMin: 0,
      stale: false
    });
    const groups = items.map((i) => i.group);
    expect(groups[0]).toBe('production');
    expect(items[0]).toMatchObject({
      state: 'Down',
      why: 'health 500',
      action: { kind: 'page', page: 'platform' }
    });
    expect(groups).toEqual(
      [...groups].sort(
        (a, b) =>
          ['production', 'blocking', 'other', 'plan', 'stuck'].indexOf(a) -
          ['production', 'blocking', 'other', 'plan', 'stuck'].indexOf(b)
      )
    );
    expect(groups).toContain('plan');
  });

  it('puts the oldest first within a group, one without an age last', () => {
    const state = desk();
    state.data.activity = {
      updated: '2026-10-29 11:50',
      header: '',
      dropped: '',
      rows: [
        {
          when: '2026-10-29 10:00',
          ticket: 'COD-5',
          actor: 'agent',
          change: 'comment: **Agent: PR ready**'
        }
      ]
    };
    const other = itemsOf(state).filter((i) => i.group === 'other');
    const ages = other.map((i) => i.age);
    expect(ages).toEqual([...ages].sort((a, b) => (b ?? -1) - (a ?? -1)));
  });

  it('leaves a snoozed row out', () => {
    const state = desk();
    state.data.snoozes = [
      {
        ticket: 'COD-3',
        kind: 'review',
        event_at: null,
        at: '2026-10-29T11:00:00Z',
        actor: 'desk'
      }
    ];
    expect(itemsOf(state).some((i) => i.id === 'COD-3')).toBe(false);
  });
});

describe('phoneItems: a ready to label item', () => {
  /** The filled desk, where COD-6 is ready to label, with or without a control token */
  const label = (
    controls: boolean,
    ready: Partial<PhoneReady> = {}
  ): PhoneItem => {
    const state = filled();
    if (controls)
      state.controls.target = {
        supabaseUrl: 'https://x.supabase.co',
        controlToken: 't'
      };
    const m = model(state, NOW);
    const item = phoneItems(m, waitRows(m, state.details, NOW), LOADING, {
      confirm: new Map(),
      sending: new Set(),
      notes: new Map(),
      states: new Map(),
      now: NOW.getTime(),
      ...ready
    }).find((i) => i.id === 'COD-6');
    if (!item) throw new Error('no label item');
    return item;
  };

  it('opens Linear without controls', () => {
    expect(label(false)).toMatchObject({
      state: 'Ready to label',
      action: { kind: 'open', label: 'Open in Linear' }
    });
  });

  it('offers Ready with controls', () => {
    expect(label(true)).toMatchObject({
      state: 'Ready to label',
      tone: 'muted',
      action: {
        kind: 'ready',
        ticket: 'COD-6',
        label: 'Ready',
        disabled: false,
        note: null
      }
    });
  });

  it('asks to confirm within the confirm window only', () => {
    const at = (ms: number, key = 'ready COD-6') =>
      label(true, { confirm: new Map([[key, NOW.getTime() - ms]]) }).action;
    expect(at(100)).toMatchObject({ label: 'Confirm Ready' });
    expect(at(CONFIRM_MS + 1)).toMatchObject({ label: 'Ready' });
    // The desktop Label's own confirmation is not Ready's
    expect(at(100, 'COD-6')).toMatchObject({ label: 'Ready' });
  });

  it('is Labelling while the command is on its way or pending', () => {
    const sending = { label: 'Sending…', disabled: true };
    expect(label(true, { sending: new Set(['ready COD-6']) })).toMatchObject({
      state: 'Labelling',
      action: sending
    });
    expect(
      label(true, { states: new Map([['COD-6', { state: 'pending' }]]) })
    ).toMatchObject({ state: 'Labelling', action: sending });
  });

  it('is Labelled once applied, waiting for the queue', () => {
    expect(
      label(true, {
        states: new Map([['COD-6', { state: 'applied', at: null }]])
      })
    ).toMatchObject({
      state: 'Labelled',
      tone: 'ok',
      action: {
        label: 'Labelled',
        disabled: true,
        note: 'waiting for the queue'
      }
    });
  });

  it('notes a refusal, from the send or the stored row, and offers Ready again', () => {
    expect(
      label(true, { notes: new Map([['ready COD-6', 'not unblocked']]) })
    ).toMatchObject({
      state: 'Ready to label',
      action: { label: 'Ready', disabled: false, note: 'not unblocked' }
    });
    expect(
      label(true, {
        states: new Map([['COD-6', { state: 'refused', note: 'no host' }]])
      }).action
    ).toMatchObject({ label: 'Ready', note: 'no host' });
    // A new attempt hides the old refusal
    expect(
      label(true, {
        confirm: new Map([['ready COD-6', NOW.getTime() - 100]]),
        states: new Map([['COD-6', { state: 'refused', note: 'no host' }]])
      }).action
    ).toMatchObject({ label: 'Confirm Ready', note: null });
    // A refused send is newer than an applied row
    expect(
      label(true, {
        notes: new Map([['ready COD-6', 'refused']]),
        states: new Map([['COD-6', { state: 'applied', at: null }]])
      }).action
    ).toMatchObject({ label: 'Ready', note: 'refused' });
  });
});

describe('phoneItems: a question or request with a gate:rerun', () => {
  const FAILING = {
    pr: 9,
    state: 'failing',
    unresolved: 0,
    threads: 0,
    conflicting: false,
    mergeable: 'MERGEABLE',
    ci: 'FAILURE',
    copilot: 'reviewed'
  };

  /** COD-4 asks a question (or COD-5 a request), its gate tagged `tag`, with the watch entry as `watch` says (none when null) */
  const asked = (
    tag: string,
    watch: Record<string, unknown> | null,
    ask: 'question' | 'request' = 'question',
    controls = true
  ): PhoneItem => {
    const ticket = ask === 'question' ? 'COD-4' : 'COD-5';
    const s = filled();
    if (controls)
      s.controls.target = {
        supabaseUrl: 'https://x.supabase.co',
        controlToken: 't'
      };
    s.data.runs = {
      ...runs(
        view(
          ask === 'question'
            ? {
                table: {
                  before: [{ ticket, kind: 'question' }],
                  label: [],
                  after: []
                }
              }
            : {
                table: { before: [], label: [], after: [] },
                requests: [
                  {
                    ticket,
                    title: null,
                    at: '2026-10-29T10:00:00',
                    why: 'CI flaked',
                    items: [
                      {
                        n: 1,
                        kind: 'do',
                        target: null,
                        label: null,
                        action: 'rerun the checks',
                        reason: null,
                        at: '2026-10-29T10:00:00'
                      }
                    ]
                  }
                ]
              }
        )
      ),
      watches: watch
        ? [
            {
              host: 'nuc',
              at: '2026-10-29T11:55:00Z',
              watch: { [ticket]: { ...FAILING, ...watch } }
            }
          ]
        : []
    };
    s.data.activity = {
      ...activity,
      rows: [
        {
          when: '2026-10-29 10:00',
          ticket,
          actor: 'agent',
          change: `comment: **Agent needs input** \`gate:${tag}\`: CI flaked`
        }
      ]
    };
    const item = itemsOf(s).find((i) => i.id === ticket);
    if (!item) throw new Error(`no item for ${ticket}`);
    return item;
  };

  it('is Needs rerun with the rerun action when the checks failed', () => {
    expect(asked('rerun', {})).toMatchObject({
      state: 'Needs rerun',
      tone: 'bad',
      group: 'plan',
      kind: 'Question',
      why: 'Checks failed on the head of PR #9',
      fix: 'Rerun the failed checks, or answer in Linear',
      command: 'gh pr checks 9 && gh run rerun <run id> --failed',
      action: { kind: 'rerun', ticket: 'COD-4', host: 'nuc', pr: 9 }
    });
  });

  it('stays an open question without a watch entry', () => {
    expect(asked('rerun', null)).toMatchObject({
      state: 'Open question',
      action: { label: 'Answer in Linear' }
    });
  });

  it('stays an open question while the checks are green', () => {
    expect(asked('rerun', { state: 'open', ci: 'SUCCESS' }).state).toBe(
      'Open question'
    );
  });

  it('stays an open question for another gate kind', () => {
    expect(asked('question', {}).state).toBe('Open question');
  });

  it('stays an open question without desk controls', () => {
    expect(asked('rerun', {}, 'question', false)).toMatchObject({
      state: 'Open question',
      action: { label: 'Answer in Linear' }
    });
  });

  it('is a rerun in the other group for a request, keeping its ask', () => {
    expect(asked('rerun', {}, 'request')).toMatchObject({
      state: 'Needs rerun',
      kind: 'Request',
      group: 'other',
      why: 'CI flaked · Checks failed on the head of PR #9',
      action: { kind: 'rerun', ticket: 'COD-5', host: 'nuc', pr: 9 }
    });
  });
});

describe('flightLine', () => {
  const stage = (title: string, count: number | null) =>
    ({ stage: 'ready', title, count }) as never;

  it('is null while the stages are not loaded', () => {
    expect(flightLine(null)).toBeNull();
  });

  it('names the stages that hold tickets, and none that do not', () => {
    expect(
      flightLine([
        stage('Ready', 2),
        stage('Planned', 0),
        stage('Working', 1),
        stage('Done today', null)
      ])
    ).toBe('Ready 2 · Working 1');
  });

  it('says so when nothing is in flight', () => {
    expect(flightLine([stage('Ready', 0)])).toBe('Nothing in flight');
  });
});

describe('phoneDecides', () => {
  it('keeps the Not ready deck, which the phone opens as Decide, and drops the desktop pages', () => {
    const state = filled();
    const rows = decideCounts(model(state, NOW), state.data, NOW);
    expect(rows.map((r) => r.key)).toEqual([
      'not-ready',
      'cinema',
      'refinement'
    ]);
    expect(phoneDecides(rows).map((r) => r.key)).toEqual(['not-ready']);
  });
});

describe('phoneOverview', () => {
  const state = () => desk({ anyApprover: true });
  const build = (s: DeskState, tenants = LOADING) => {
    const m = model(s, NOW);
    const waits = waitRows(m, s.details, NOW);
    const loops = loopsOf(m, s.details, NOW, [], waits);
    const digest = digestOf(null, m, tenants, s.data, true, NOW);
    const motions: Motion[] = [];
    const widgets = [
      sitesWidget(tenants, motions, NOW),
      deploysWidget(loops, motions, m, tenants, NOW),
      databaseWidget(tenants, NOW),
      sentryWidget(m, tenants, NOW),
      agentWidget(m, s.details, NOW)
    ];
    return {
      loops,
      digest,
      view: phoneOverview(
        widgets,
        loops,
        inFlight(m, null, NOW),
        decideCounts(m, s.data, NOW),
        digest,
        NOW
      )
    };
  };

  it('has a pill for each state widget, opening the page of its part', () => {
    const { view } = build(state());
    expect(view.pills.map((p) => [p.part, p.title, p.page, p.tab])).toEqual([
      ['sites', 'Sites', 'sites', undefined],
      ['deploys', 'Deploys', 'sites', 'deploys'],
      ['database', 'Database', 'database', undefined],
      ['sentry', 'Sentry', 'sentry', undefined],
      ['agent', 'Agent', 'agent', undefined]
    ]);
    // Tenants not loaded: nothing is known about the sites
    expect(view.pills[0].tone).toBe('muted');
  });

  it('groups the open loops, broken first, and leaves an empty group out', () => {
    const { view, loops } = build(state());
    expect(view.loopCount).toBe(loops.length);
    expect(view.loops.map((g) => g.group)).toEqual(
      (['broken', 'waiting', 'watching'] as const).filter((g) =>
        loops.some((l) => l.group === g)
      )
    );
    for (const g of view.loops) {
      expect(g.loops.length).toBeGreaterThan(0);
      expect(g.loops.every((l) => l.group === g.group)).toBe(true);
    }
    expect(view.loops.flatMap((g) => g.loops)).toHaveLength(loops.length);
  });

  it('has no groups without loops', () => {
    const s = state();
    s.data.runs = null;
    const m = model(s, NOW);
    const view = phoneOverview(
      [],
      [],
      inFlight(m, null, NOW),
      [],
      build(s).digest,
      NOW
    );
    expect(view.loops).toEqual([]);
    expect(view.loopCount).toBe(0);
    // The queue is not read: In flight has nothing to say yet
    expect(view.flight).toBeNull();
  });

  it('shows In flight as one line, the Decide rows the phone opens and the digest with what it counts from', () => {
    const { view, digest } = build(state());
    expect(view.flight).toMatch(/\d/);
    expect(view.flight).not.toContain('\n');
    expect(view.decide.map((r) => r.key)).toEqual(['not-ready']);
    expect(view.digest).toBe(digest);
    expect(view.since).toBe('last 24 h');
  });
});

describe('phoneProgress: the progress page', () => {
  const WATCHED = {
    pr: 21,
    state: 'open',
    unresolved: 2,
    threads: 3,
    conflicting: false,
    mergeable: 'MERGEABLE',
    ci: 'PENDING',
    copilot: 'requested',
    draft: false,
    at: null
  };
  const working = (watch: unknown | null) => {
    const state = desk();
    const unstarted = state.data.buckets.get('unstarted')?.[0];
    state.data.buckets.set('started', [
      {
        ...unstarted,
        id: 'COD-20',
        title: 'Working one',
        url: 'https://linear.app/x/issue/COD-20',
        labels: ['agent:working']
      } as never
    ]);
    state.details.set('COD-20', {
      steps: 5,
      done: 1,
      next: 'View model',
      stepList: [
        { text: 'Plan', mark: 'done' },
        { text: 'View model', mark: 'now' },
        { text: 'Pages', mark: 'next' },
        { text: 'Routing', mark: 'next' },
        { text: 'Docs', mark: 'next' }
      ],
      idea: null,
      sentry: null,
      blockedBy: [],
      pr: null,
      prAt: null
    });
    const first = state.data.runs?.watches?.[0];
    if (first && watch)
      (first.watch as Record<string, unknown>)['COD-20'] = watch;
    const m = model(state, NOW);
    return phoneProgress(m, state.details).find((p) => p.ticket === 'COD-20');
  };

  it('carries the ticket url and the first three steps not done', () => {
    expect(working(null)).toMatchObject({
      url: 'https://linear.app/x/issue/COD-20',
      upNext: ['Step 2: View model', 'Step 3: Pages', 'Step 4: Routing']
    });
  });

  it('has no PR without a watch entry', () => {
    expect(working(null)?.pr).toBeNull();
  });

  it('maps the watched PR', () => {
    expect(working(WATCHED)?.pr).toEqual({
      number: 21,
      ci: 'running',
      copilot: 'requested',
      mergeable: 'mergeable',
      threads: 2
    });
  });

  it('reads a conflict, and a PR GitHub has not checked yet', () => {
    expect(
      working({ ...WATCHED, conflicting: true, mergeable: 'CONFLICTING' })?.pr
    ).toMatchObject({ mergeable: 'conflicting' });
    expect(
      working({ ...WATCHED, conflicting: null, mergeable: 'UNKNOWN' })?.pr
    ).toMatchObject({ mergeable: 'checking' });
  });
});

describe('phonePlatform: the platform page', () => {
  const FAILING = {
    ok: false,
    status: 500,
    ms: null,
    reason: null,
    asleep: false,
    probe: null
  };
  const read = (rows: ReturnType<typeof tenant>[]) =>
    tenantsView(payload(rows), TENANTS_NOW);
  const page = (
    rows: ReturnType<typeof tenant>[],
    motions: Motion[] = [],
    sentry: SentryRow[] = []
  ) => {
    const p = phonePlatform(read(rows), motions, sentry);
    if (p.kind !== 'ready') throw new Error('not ready');
    return p;
  };
  const line = (p: ReturnType<typeof page>, key: string) => {
    const l = p.lines.find((x) => x.key === key);
    if (!l) throw new Error(`no line ${key}`);
    return l;
  };
  const issue = (id: string, tenantKey: string): SentryRow => ({
    id,
    title: `${id} fails`,
    url: `https://linear.app/x/issue/${id}`,
    shortId: 'CMS-1',
    verdict: 'bug',
    release: null,
    tenant: tenantKey,
    sentryUrl: null,
    agent: null,
    snoozed: false,
    todo: ''
  });

  it('is loading or empty before there are rows', () => {
    expect(phonePlatform({ kind: 'loading' }, [], [])).toEqual({
      kind: 'loading'
    });
    expect(phonePlatform({ kind: 'empty' }, [], [])).toEqual({ kind: 'empty' });
  });

  it('has one line per cms and headless app, and every app of the shared row', () => {
    const p = page([
      tenant('acme'),
      tenant('beta'),
      shared({
        apps: [flyApp('cdwr-cms', 'cms'), flyApp('cdwr-builder', 'builder')]
      })
    ]);
    expect(p.lines.map((l) => l.key).sort()).toEqual([
      '_shared:cdwr-builder',
      '_shared:cdwr-cms',
      'acme:cdwr-cms-acme',
      'acme:cdwr-headless-acme',
      'beta:cdwr-cms-beta',
      'beta:cdwr-headless-beta'
    ]);
    expect(line(p, 'acme:cdwr-headless-acme')).toMatchObject({
      row: 'acme',
      name: 'ACME',
      app: 'cdwr-headless-acme',
      kind: 'headless'
    });
    expect(line(p, '_shared:cdwr-cms').name).toBe('Shared');
    expect(p).toMatchObject({ total: 6, healthy: 6, stale: false });
  });

  it('puts a down app first, then a degraded one, the shared row last in its group', () => {
    const p = page([
      tenant('acme'),
      tenant('beta', {
        apps: [
          flyApp('cdwr-cms-beta', 'cms', { health: FAILING }),
          flyApp('cdwr-headless-beta', 'headless')
        ]
      }),
      tenant('gamma', {
        apps: [
          flyApp('cdwr-cms-gamma', 'cms', { behind: true }),
          flyApp('cdwr-headless-gamma', 'headless')
        ]
      }),
      shared({ apps: [flyApp('cdwr-cms', 'cms', { behind: true })] })
    ]);
    expect(p.lines.map((l) => [l.key, l.state])).toEqual([
      ['beta:cdwr-cms-beta', 'down'],
      ['gamma:cdwr-cms-gamma', 'degraded'],
      ['_shared:cdwr-cms', 'degraded'],
      ['acme:cdwr-cms-acme', 'ok'],
      ['acme:cdwr-headless-acme', 'ok'],
      ['beta:cdwr-headless-beta', 'ok'],
      ['gamma:cdwr-headless-gamma', 'ok']
    ]);
    expect(p.healthy).toBe(4);
    expect(line(p, 'beta:cdwr-cms-beta')).toMatchObject({
      tone: 'bad',
      health: { text: 'failing · 500', tone: 'bad' }
    });
  });

  it('reads a failed deploy of the row as down, with the short sha', () => {
    const p = tenantsView(
      payload(ksVininfoRows({ stillServing: false }) as never),
      TENANTS_NOW
    );
    const out = phonePlatform(p, [], []);
    if (out.kind !== 'ready') throw new Error('not ready');
    expect(line(out, 'ks-vininfo:cdwr-cms-ks-vininfo')).toMatchObject({
      deploy: { text: 'Deploy failed aaaaaaa', tone: 'bad' },
      state: 'down'
    });
    expect(line(out, 'acme:cdwr-cms-acme').deploy.text).toBe('aaaaaaa');
    // Only the cms failed in the run, so the tenant's headless line stays as it is
    expect(line(out, 'ks-vininfo:cdwr-headless-ks-vininfo')).toMatchObject({
      deploy: { text: 'aaaaaaa' },
      state: 'ok'
    });
  });

  it('reads a failed shared deploy job with no failed app as down on every shared line', () => {
    const p = tenantsView(
      payload([
        shared({
          apps: [flyApp('cdwr-cms', 'cms'), flyApp('cdwr-builder', 'builder')],
          deploy: deployRun({ conclusion: 'failure', apps: [] })
        }),
        tenant('acme')
      ]),
      TENANTS_NOW
    );
    const out = phonePlatform(p, [], []);
    if (out.kind !== 'ready') throw new Error('not ready');
    expect(line(out, '_shared:cdwr-cms').deploy.tone).toBe('bad');
    expect(line(out, '_shared:cdwr-builder').deploy.tone).toBe('bad');
    expect(line(out, 'acme:cdwr-cms-acme').deploy.tone).toBe('muted');
  });

  it('says Deploying for a deploy motion on an app whose switch is on, Restarting for its own app', () => {
    const deploy: Motion = {
      kind: 'deploy',
      label: 'Deploying',
      since: 0,
      sha: 'def5678'
    };
    const restart: Motion = {
      kind: 'restart',
      label: 'Restarting',
      since: 0,
      app: 'cdwr-cms-beta'
    };
    const p = page([tenant('acme'), tenant('beta')], [deploy, restart]);
    expect(line(p, 'acme:cdwr-cms-acme')).toMatchObject({
      deploy: { text: 'Deploying aaaaaaa → def5678', tone: 'info' },
      state: 'degraded'
    });
    // The switch of the headless app is off, so a deploy does not reach it
    expect(line(p, 'acme:cdwr-headless-acme').deploy.text).toBe('aaaaaaa');
    expect(line(p, 'beta:cdwr-cms-beta').deploy.text).toBe(
      'Deploying aaaaaaa → def5678'
    );
    const only = page([tenant('beta')], [restart]);
    expect(line(only, 'beta:cdwr-cms-beta').deploy).toEqual({
      text: 'Restarting',
      tone: 'info'
    });
    expect(line(only, 'beta:cdwr-headless-beta').deploy.text).toBe('aaaaaaa');
  });

  it('says Behind or Current when the NUC knows, and the sha alone when it does not', () => {
    const p = page([
      tenant('acme', {
        apps: [
          flyApp('cdwr-cms-acme', 'cms', { behind: true }),
          flyApp('cdwr-headless-acme', 'headless', { behind: false })
        ]
      }),
      tenant('beta', {
        apps: [flyApp('cdwr-cms-beta', 'cms', { machines: [] })]
      })
    ]);
    expect(line(p, 'acme:cdwr-cms-acme').deploy).toEqual({
      text: 'Behind aaaaaaa',
      tone: 'warn'
    });
    expect(line(p, 'acme:cdwr-headless-acme').deploy).toEqual({
      text: 'Current aaaaaaa',
      tone: 'muted'
    });
    expect(line(p, 'beta:cdwr-cms-beta').deploy.text).toBe('–');
  });

  it('reads the health of an app: ok with its time, asleep, not read', () => {
    const p = page([
      tenant('acme', {
        apps: [
          flyApp('cdwr-cms-acme', 'cms'),
          flyApp('cdwr-headless-acme', 'headless', {
            machines: [machine({ state: 'suspended' })],
            health: { ...FAILING, ok: true, status: 200, asleep: true }
          })
        ]
      }),
      tenant('beta', {
        apps: [flyApp('cdwr-cms-beta', 'cms', { health: null })]
      })
    ]);
    expect(line(p, 'acme:cdwr-cms-acme').health).toEqual({
      text: 'ok · 120 ms',
      tone: 'ok'
    });
    expect(line(p, 'acme:cdwr-headless-acme')).toMatchObject({
      health: { text: 'asleep', tone: 'muted' },
      state: 'ok'
    });
    expect(line(p, 'beta:cdwr-cms-beta')).toMatchObject({
      health: { text: 'not read', tone: 'muted' },
      state: 'degraded'
    });
  });

  it('counts the open Sentry tickets of each tenant on its lines, leaving a healthy app ok', () => {
    const p = page(
      [tenant('acme'), tenant('beta')],
      [],
      [issue('COD-1', 'acme'), issue('COD-2', 'acme'), issue('COD-3', 'beta')]
    );
    expect(line(p, 'acme:cdwr-cms-acme')).toMatchObject({
      sentry: 2,
      state: 'ok'
    });
    expect(line(p, 'acme:cdwr-headless-acme').sentry).toBe(2);
    expect(line(p, 'beta:cdwr-cms-beta').sentry).toBe(1);
  });
});

describe('phoneTenantSheet', () => {
  const rows = [tenant('acme'), shared()];
  const tenants = tenantsView(payload(rows), TENANTS_NOW);
  const issue = (id: string): SentryRow => ({
    id,
    title: `${id} fails`,
    url: `https://linear.app/x/issue/${id}`,
    shortId: 'CMS-9',
    verdict: 'bug',
    release: null,
    tenant: 'acme',
    sentryUrl: null,
    agent: null,
    snoozed: false,
    todo: ''
  });

  it('is null when the line is gone', () => {
    expect(phoneTenantSheet(tenants, 'acme:cdwr-cms-gone', [], [])).toBeNull();
    expect(
      phoneTenantSheet({ kind: 'loading' }, 'acme:cdwr-cms-acme', [], [])
    ).toBeNull();
  });

  it('titles the sheet and lists status, issues and the commands of this app', () => {
    const sheet = phoneTenantSheet(
      tenants,
      'acme:cdwr-cms-acme',
      [issue('COD-5')],
      []
    );
    expect(sheet).toMatchObject({
      title: 'ACME · cms',
      app: 'cdwr-cms-acme',
      status: ['aaaaaaa', 'ok · 120 ms', '1 Sentry issue'],
      tone: 'ok',
      issues: [
        {
          id: 'COD-5',
          shortId: 'CMS-9',
          title: 'COD-5 fails',
          url: 'https://linear.app/x/issue/COD-5'
        }
      ]
    });
    expect(sheet?.actions.map((a) => [a.id, a.text])).toEqual([
      ['restart cdwr-cms-acme', 'Restart cdwr-cms-acme'],
      ['rollback cdwr-cms-acme', 'Revert cdwr-cms-acme'],
      ['gate close', 'Close the site gate'],
      ['gate open', 'Open the site gate']
    ]);
  });

  it('keeps the restart off a headless app and its own rollback on it', () => {
    const sheet = phoneTenantSheet(tenants, 'acme:cdwr-headless-acme', [], []);
    expect(sheet?.actions.map((a) => a.id)).toEqual([
      'rollback cdwr-headless-acme',
      'gate close',
      'gate open'
    ]);
    expect(sheet?.status[2]).toBe('0 Sentry issues');
  });

  it('has no commands on the shared row', () => {
    const sheet = phoneTenantSheet(tenants, '_shared:cdwr-cms', [], []);
    expect(sheet).toMatchObject({ title: 'Shared · cms', actions: [] });
  });
});
