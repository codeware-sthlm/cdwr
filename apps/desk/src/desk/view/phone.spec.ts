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
import { type SentryRow, model } from '../model';
import type { DeskState } from '../state';

import { NOW, filled, runs, view } from './fixtures';
import { loopsOf } from './loops';
import {
  type Motion,
  agentWidget,
  databaseWidget,
  deploysWidget,
  sentryWidget,
  sitesWidget
} from './overview';
import { decideCounts, digestOf, inFlight } from './overview-flow';
import {
  flightLine,
  phoneDecides,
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

  it('has a pill for each state widget, opening its phone page, or none where the phone has no page', () => {
    const { view } = build(state());
    expect(view.pills.map((p) => [p.part, p.title, p.page])).toEqual([
      ['sites', 'Sites', 'platform'],
      ['deploys', 'Deploys', 'platform'],
      ['database', 'Database', null],
      ['sentry', 'Sentry', null],
      ['agent', 'Agent', null]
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
