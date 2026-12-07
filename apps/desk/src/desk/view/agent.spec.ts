import { describe, expect, it } from 'vitest';

import type { Run } from '../model';
import { model } from '../model';
import type { DeskState, Detail } from '../state';

import { hostPane, hostRows, runPane, runRow, runRows, runTone } from './agent';
import { NOW, filled, hostSample, usage } from './fixtures';

const run = (over: Partial<Run> = {}): Run => ({
  when: '2026-10-29 11:50',
  outcome: 'implemented',
  ticket: 'COD-1',
  detail: 'x',
  started: '2026-10-29T11:50:00.000Z',
  finished: '2026-10-29T11:52:05.000Z',
  ...over
});

const detail = (over: Partial<Detail> = {}): Detail => ({
  steps: 2,
  done: 1,
  next: null,
  idea: null,
  sentry: null,
  blockedBy: [],
  pr: null,
  prAt: null,
  ...over
});

const session = (host: string, kind: string, ago: number) =>
  ({
    id: `${host}-${kind}`,
    host,
    kind,
    last_seen: new Date(NOW.getTime() - ago * 6e4).toISOString()
  }) as never;

const modelOf = (s: DeskState) => model(s, NOW);

describe('runTone', () => {
  it('is green for a run that did its work, amber for one the plan limited, red for the rest', () => {
    expect(runTone('implemented')).toBe('ok');
    expect(runTone('planned COD-3')).toBe('ok');
    expect(runTone('limited')).toBe('warn');
    expect(runTone('failed')).toBe('bad');
  });
});

describe('runRow', () => {
  it('keys a run by its start time and carries its ticket, tone and duration', () => {
    const r = runRow(run());
    expect(r.id).toBe('2026-10-29T11:50:00.000Z');
    expect(r.when).toBe('2026-10-29 11:50');
    expect(r.outcome).toBe('implemented');
    expect(r.tone).toBe('ok');
    expect(r.ticket).toBe('COD-1');
    expect(r.detail).toBe('x');
    expect(r.durationMs).toBe(125_000);
    expect(r.finishedAt).toBe(Date.parse('2026-10-29T11:52:05.000Z'));
  });

  it('tones a failed run red and a limited one amber', () => {
    expect(runRow(run({ outcome: 'failed' })).tone).toBe('bad');
    expect(runRow(run({ outcome: 'limited' })).tone).toBe('warn');
  });

  it('has no ticket for a run on something that is not one', () => {
    expect(runRow(run({ ticket: '–' })).ticket).toBeNull();
    expect(runRow(run({ ticket: '' })).ticket).toBeNull();
  });

  it('has no duration while the run is open', () => {
    const r = runRow(run({ finished: null }));
    expect(r.finishedAt).toBeNull();
    expect(r.durationMs).toBeNull();
    expect(r.startedAt).toBe(Date.parse('2026-10-29T11:50:00.000Z'));
  });

  it('has no duration when a time does not parse, and none below zero', () => {
    expect(runRow(run({ started: 'soon' })).durationMs).toBeNull();
    expect(
      runRow(run({ finished: '2026-10-29T11:40:00.000Z' })).durationMs
    ).toBe(0);
  });
});

describe('runRows', () => {
  it('lists the runs as the payload holds them, none before it loads', () => {
    expect(runRows(modelOf(filled())).map((r) => r.outcome)).toEqual([
      'failed'
    ]);
    const s = filled();
    s.data.runs = null;
    expect(runRows(modelOf(s))).toEqual([]);
  });
});

describe('runPane', () => {
  const started = (s: DeskState) => s.data.runs?.rows[0]?.started ?? '';

  it('is null for a start time no run has', () => {
    const s = filled();
    expect(runPane(modelOf(s), s.details, s.data.usage, 'nowhere')).toBeNull();
  });

  it("reads the steps from the run's ticket details", () => {
    const s = filled();
    s.details.set('COD-1', {
      ...detail(),
      stepList: [
        { text: 'Write it', mark: 'done' },
        { text: 'Test it', mark: 'now' }
      ]
    });
    const p = runPane(modelOf(s), s.details, s.data.usage, started(s));
    expect(p?.run.ticket).toBe('COD-1');
    expect(p?.steps).toEqual([
      { text: 'Write it', mark: 'done' },
      { text: 'Test it', mark: 'now' }
    ]);
  });

  it('has no steps without details, an old detail without them, or an empty list', () => {
    const s = filled();
    const of = () =>
      runPane(modelOf(s), s.details, s.data.usage, started(s))?.steps;
    expect(of()).toBeNull();
    s.details.set('COD-1', detail());
    expect(of()).toBeNull();
    s.details.set('COD-1', detail({ stepList: [] }));
    expect(of()).toBeNull();
  });

  it("takes the spend from the usage row of the run's ticket, with the days it covers", () => {
    const s = filled();
    s.data.runs = {
      ...(s.data.runs as NonNullable<typeof s.data.runs>),
      rows: [run({ ticket: 'COD-30', started: 'a' })]
    };
    const p = runPane(modelOf(s), s.details, usage, 'a');
    expect(p?.spend).toBe(6);
    expect(p?.spendDays).toBe(30);
  });

  it('has no spend without a usage payload, or a row for the ticket', () => {
    const s = filled();
    expect(runPane(modelOf(s), s.details, null, started(s))).toMatchObject({
      spend: null,
      spendDays: null
    });
    // COD-1 has no row in the usage fixture
    expect(runPane(modelOf(s), s.details, usage, started(s))).toMatchObject({
      spend: null,
      spendDays: null
    });
  });

  it('has neither steps nor spend for a run on no ticket', () => {
    const s = filled();
    s.data.runs = {
      ...(s.data.runs as NonNullable<typeof s.data.runs>),
      rows: [run({ ticket: '–', started: 'a' })]
    };
    const p = runPane(modelOf(s), s.details, usage, 'a');
    expect(p).toMatchObject({ steps: null, spend: null, spendDays: null });
    expect(p?.run.ticket).toBeNull();
  });
});

describe('hostRows', () => {
  it('lists a busy NUC, one that is idle, one gone silent and one gone bad', () => {
    const busy = hostRows(modelOf(filled()));
    expect(busy).toHaveLength(1);
    expect(busy[0]).toMatchObject({
      id: 'nuc',
      kind: 'nuc',
      state: 'busy',
      tone: 'info'
    });
    expect(busy[0]?.cpu).toBeCloseTo(0.25);

    const idle = filled();
    if (idle.data.runs) idle.data.runs = { ...idle.data.runs, rows: [] };
    expect(hostRows(modelOf(idle))[0]).toMatchObject({
      state: 'idle',
      tone: 'ok'
    });

    const silent = filled();
    silent.data.hostMetrics = [hostSample(30)];
    expect(hostRows(modelOf(silent))[0]).toMatchObject({
      state: 'silent',
      tone: 'muted'
    });

    const bad = filled();
    bad.data.hostMetrics = [hostSample(0, { mem_available: 0.2 * 2 ** 30 })];
    expect(hostRows(modelOf(bad))[0]).toMatchObject({
      state: 'bad',
      tone: 'bad'
    });
  });

  it('lists the Mac after the NUC, attended while its heartbeat is fresh, without samples', () => {
    const s = filled();
    s.data.sessions = [session('mac', 'attended', 1)];
    const rows = hostRows(modelOf(s));
    expect(rows.map((r) => [r.id, r.kind])).toEqual([
      ['nuc', 'nuc'],
      ['mac', 'mac']
    ]);
    expect(rows[1]).toMatchObject({
      state: 'attended',
      tone: 'review',
      cpu: null,
      memory: null,
      disk: null
    });
  });

  it('mutes the Mac once it hands back', () => {
    const s = filled();
    s.data.sessions = [session('mac', 'attended', 10)];
    expect(hostRows(modelOf(s))[1]).toMatchObject({
      state: 'handing back',
      tone: 'muted'
    });
  });

  it('lists no host the desk has not seen', () => {
    const s = filled();
    s.data.hostMetrics = [];
    expect(hostRows(modelOf(s))).toEqual([]);
  });
});

describe('hostPane', () => {
  it('is null for a host the desk does not know', () => {
    expect(hostPane(modelOf(filled()), 'ghost')).toBeNull();
  });

  it('gives the NUC its latest figures and the interval between samples, flagging what is over', () => {
    const calm = hostPane(modelOf(filled()), 'nuc');
    expect(calm?.figures.map((f) => f.label)).toEqual([
      'CPU',
      'Memory',
      'Swap',
      'Disk'
    ]);
    expect(calm?.figures.some((f) => f.over)).toBe(false);
    expect(calm?.intervalMin).toBe(10);

    const s = filled();
    s.data.hostMetrics = [hostSample(0, { mem_available: 0.2 * 2 ** 30 })];
    const over = hostPane(modelOf(s), 'nuc');
    expect(over?.figures.find((f) => f.label === 'Memory')?.over).toBe(true);
    expect(over?.figures.find((f) => f.label === 'Disk')?.over).toBe(false);
  });

  it('gives the Mac no figures and no interval', () => {
    const s = filled();
    s.data.sessions = [session('mac', 'attended', 1)];
    const p = hostPane(modelOf(s), 'mac');
    expect(p?.host.kind).toBe('mac');
    expect(p?.figures).toEqual([]);
    expect(p?.intervalMin).toBeNull();
  });
});
