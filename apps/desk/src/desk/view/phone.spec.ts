import type { Problem } from '@codeware/shared/util/platform-problems';
import { describe, expect, it } from 'vitest';

import {
  NOW as TENANTS_NOW,
  ksVininfoRows,
  payload
} from '../../tenants/fixtures';
import { tenantsView } from '../../tenants/status';
import { CONFIRM_MS, GH_PR } from '../constants';
import { model } from '../model';
import type { DeskState } from '../state';

import { NOW, filled, runs, view } from './fixtures';
import { sitesWidget } from './overview';
import {
  type PhoneItem,
  type PhoneReady,
  agentLine,
  phoneHome,
  phoneItems,
  phoneWaiting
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
      home: phoneHome(m, state.details, items, sitesWidget(LOADING, [], NOW)),
      waiting: phoneWaiting(items).count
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

  it('sends a behind deploy without a run to the Sites page', () => {
    const { items } = itemsFor([{ ...behind, run: undefined }]);
    expect(items[0]?.action).toEqual({
      kind: 'page',
      label: 'Open Sites',
      page: 'sites'
    });
  });

  it('counts a behind deploy as waiting, not as App failing', () => {
    const none = itemsFor([]);
    const { home, waiting } = itemsFor([behind]);
    const count = (h: typeof home, id: string) =>
      h.tiles.find((t) => t.id === id)?.count;
    expect(count(home, 'failing')).toBe(0);
    expect(count(home, 'waiting')).toBe((count(none.home, 'waiting') ?? 0) + 1);
    expect(waiting).toBe(none.waiting + 1);
  });

  it('links a failed deploy that does not serve to its run', () => {
    const { items, home } = itemsFor([problem({ run: RUN })]);
    expect(items).toMatchObject([
      {
        group: 'production',
        state: 'Deploy failed',
        tone: 'bad',
        action: { kind: 'open', label: 'Open run', href: RUN.url }
      }
    ]);
    expect(home.tiles.find((t) => t.id === 'failing')?.count).toBe(1);
  });

  it('sends a failed deploy without a run to the Sites page', () => {
    expect(itemsFor([problem({})]).items[0]?.action).toEqual({
      kind: 'page',
      label: 'Open Sites',
      page: 'sites'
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
      action: { kind: 'page', page: 'sites' }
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

describe('phoneWaiting', () => {
  const item = (over: Partial<PhoneItem>): PhoneItem => ({
    key: 'k',
    id: 'COD-1',
    title: 't',
    url: '',
    pr: null,
    group: 'other',
    state: 'Hand-off',
    tone: 'warn',
    kind: 'Hand-off',
    why: 'w',
    age: null,
    action: { kind: 'mac' },
    fix: null,
    command: null,
    selfResolving: false,
    ...over
  });

  it('counts only what you must act on and keeps the self-resolving apart', () => {
    const w = phoneWaiting([
      item({ key: 'a' }),
      item({ key: 'b', group: 'stuck' }),
      item({ key: 'c', selfResolving: true, state: 'Behind main' }),
      item({ key: 'd', selfResolving: true, state: 'Holder ended' })
    ]);
    expect(w.count).toBe(2);
    expect(w.groups.map((g) => g.id)).toEqual(['other', 'stuck']);
    expect(w.agent.map((i) => i.key)).toEqual(['c', 'd']);
    expect(agentLine(w.agent)).toBe(
      'Agent will handle 2: Behind main, Holder ended'
    );
  });

  it('drops a group with nothing in it', () => {
    expect(phoneWaiting([]).groups).toEqual([]);
  });
});

describe('phoneHome', () => {
  it('has the four tiles, the top rows, progress and the platform row', () => {
    const state = desk({ anyApprover: true });
    state.data.buckets.set('started', [
      {
        ...state.data.buckets.get('unstarted')?.[0],
        id: 'COD-20',
        title: 'Working one',
        labels: ['agent:working']
      } as never
    ]);
    state.details.set('COD-20', {
      steps: 5,
      done: 2,
      next: 'Step 3',
      idea: null,
      sentry: null,
      blockedBy: [],
      pr: null,
      prAt: null
    });
    const m = model(state, NOW);
    const items = phoneItems(m, waitRows(m, state.details, NOW), LOADING);
    const home = phoneHome(
      m,
      state.details,
      items,
      sitesWidget(LOADING, [], NOW)
    );
    expect(home.tiles.map((t) => [t.id, t.label])).toEqual([
      ['waiting', 'Waiting'],
      ['not-ready', 'Not ready'],
      ['failing', 'App failing'],
      ['progress', 'In progress']
    ]);
    const count = (id: string) => home.tiles.find((t) => t.id === id)?.count;
    expect(count('waiting')).toBe(phoneWaiting(items).count);
    expect(count('progress')).toBe(1);
    expect(count('failing')).toBe(0);
    expect(home.rows.length).toBeLessThanOrEqual(5);
    expect(home.more).toBe(phoneWaiting(items).count - home.rows.length);
    expect(home.progress[0]).toMatchObject({
      ticket: 'COD-20',
      done: 2,
      steps: 5,
      next: 'Step 3'
    });
    expect(home.platform.tone).toBe('muted');
  });
});
