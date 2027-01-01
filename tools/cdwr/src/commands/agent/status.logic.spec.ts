import { describe, expect, it } from 'vitest';

import {
  STALE_WATCH_MS,
  formatNext,
  formatSessions,
  parseQueueView
} from './agent.logic';
import {
  attendedSummary,
  checkRepoOf,
  formatContainerJob,
  formatLimit,
  parseListener,
  parseRemoteStatus,
  parseReviewOwn,
  parseRulesetDrift,
  remoteStatus,
  rmLockCommand,
  rulesetRow,
  schedulerRow,
  showsRow,
  skewedStatus,
  staleScriptsHint,
  statusSummary,
  unreadableStatus,
  watchRow
} from './status.logic';

const report = {
  job: { loaded: false },
  paused: false,
  notifyLevel: 'action',
  host: 'container',
  linearAuth: 'app',
  linearAuthSource: 'app-env',
  mirror: null,
  script: 'current',
  installedAny: true,
  watching: [{ ticket: 'COD-1', pr: 2, state: 'open' }],
  worktree: { path: '/w', exists: true },
  lastScheduled: null,
  lockState: 'free',
  lock: '/l',
  implement: {},
  next: null,
  attended: null,
  suggest: null,
  devlog: null,
  review: null,
  queueView: null
};
const envelope = JSON.stringify({
  ok: true,
  command: 'agent status',
  plan: {},
  result: report
});

describe('remoteStatus', () => {
  it('runs status through secrets.sh in the container, one argv entry each', () => {
    expect(remoteStatus('agent-host')).toEqual([
      'agent-host',
      'docker',
      'exec',
      '-w',
      '/work/codeware-agent',
      'cdwr-agent',
      '/opt/agent-host/secrets.sh',
      'node',
      'tools/cdwr/bin/cdwr.mjs',
      'agent',
      'status',
      '--json'
    ]);
  });
});

describe('parseRemoteStatus', () => {
  it.each([
    ['bare envelope', envelope],
    [
      'secrets line before it',
      `secrets: production /agent-queue: 5 from the vault (A, B)\n${envelope}\n`
    ],
    ['two secrets lines', `secrets: a\nsecrets: kept: X\n${envelope}`]
  ])('reads %s', (_name, stdout) => {
    expect(parseRemoteStatus(stdout)).toMatchObject({
      kind: 'report',
      report: { host: 'container', linearAuth: 'app' }
    });
  });

  it('reads the remote failure and its hint', () => {
    const line = JSON.stringify({
      ok: false,
      error: { message: 'No Linear key', hint: 'Set it', exitCode: 1 }
    });
    expect(parseRemoteStatus(`secrets: x\n${line}`)).toEqual({
      kind: 'failed',
      message: 'No Linear key',
      hint: 'Set it'
    });
  });

  it('reads a report from an older image that still carries the spend, cap and chat month', () => {
    const old = JSON.stringify({
      ok: true,
      result: {
        ...report,
        implement: { spent: 3, cap: 40, capSource: 'file', budget: 15 },
        chat: { spent: 2.5, cap: 20, capSource: 'file' }
      }
    });
    expect(parseRemoteStatus(old)).toMatchObject({ kind: 'report' });
  });

  it('reads the usage line, which an older image omits', () => {
    const usage = (result: object) =>
      parseRemoteStatus(JSON.stringify({ ok: true, result }));
    expect(
      usage({ ...report, usage: 'background, 7-day projected 92%' })
    ).toMatchObject({
      kind: 'report',
      report: { usage: 'background, 7-day projected 92%' }
    });
    expect(usage({ ...report, usage: 'ok' })).toMatchObject({
      kind: 'report',
      report: { usage: 'ok' }
    });
    expect(usage(report)).toMatchObject({ kind: 'report' });
  });

  it('reads a limited outcome and the hold, which an older image omits', () => {
    const implement = {
      limitedUntil: 1_800_000_000,
      last: { when: 'a', outcome: 'limited', ticket: 'COD-9' }
    };
    expect(
      parseRemoteStatus(
        JSON.stringify({ ok: true, result: { ...report, implement } })
      )
    ).toMatchObject({ kind: 'report', report: { implement } });
  });

  it('reads the limit, which an older image omits', () => {
    const answer = JSON.stringify({
      ok: true,
      result: { ...report, limit: { value: 3, source: 'file' } }
    });
    expect(parseRemoteStatus(answer)).toMatchObject({
      kind: 'report',
      report: { limit: { value: 3, source: 'file' } }
    });
  });

  it.each([
    [{ value: 3, source: 'file' as const }, '3, set from the desk'],
    [{ value: 5, source: 'default' as const }, '5, default']
  ])('formats the limit row %j', (limit, text) => {
    expect(formatLimit(limit)).toBe(text);
  });

  it('names the paths of a report that differs and keeps its line', () => {
    const line = JSON.stringify({
      result: { ...report, lockState: undefined }
    });
    expect(parseRemoteStatus(`secrets: x\n${line}`)).toEqual({
      kind: 'skew',
      paths: ['result.lockState'],
      line
    });
  });

  it.each([
    ['an empty answer', ''],
    ['garbage', 'bash: docker: command not found'],
    ['broken JSON', '{"ok":true,']
  ])('finds nothing in %s', (_name, stdout) => {
    expect(parseRemoteStatus(stdout)).toEqual({ kind: 'none' });
  });

  it.each([
    ['JSON without a report', '{"ok":true,"result":{"summary":"x"}}'],
    ['JSON of another shape', '[1,2]']
  ])('%s', (_name, stdout) => {
    expect(parseRemoteStatus(stdout).kind).toBe(
      stdout.startsWith('{') ? 'skew' : 'none'
    );
  });
});

describe('skewedStatus', () => {
  it('names the host, the first paths, the likely cause and the line, not the secrets line', () => {
    const text = skewedStatus('nuc', ['a', 'b', 'c', 'd'], '{"x":1}');
    expect(text).toContain('nuc');
    expect(text).toContain('a, b, c, ...');
    expect(text).toContain('different versions');
    expect(text).toContain('cdwr agent attend');
    expect(text).toContain('cdwr agent deploy --host nuc');
    expect(text.endsWith('Answer starts: {"x":1}')).toBe(true);
  });
});

describe('rmLockCommand', () => {
  it.each([
    [undefined, 'rm -rf /l'],
    ['nuc', 'ssh nuc docker exec cdwr-agent rm -rf /l']
  ])('with host %s', (host, text) => {
    expect(rmLockCommand('/l', host)).toBe(text);
  });
});

describe('unreadableStatus', () => {
  it('names the host and quotes the start of the answer', () => {
    expect(unreadableStatus('nuc', 'x'.repeat(300))).toBe(
      `The status answer from nuc could not be read: ${'x'.repeat(200)}...`
    );
  });

  it('says so when the answer is empty', () => {
    expect(unreadableStatus('nuc', '  ')).toContain('(empty)');
  });
});

describe('staleScriptsHint', () => {
  it.each([
    ['launchd', 're-run `cdwr agent install`'],
    [
      'container',
      're-deploy with `cdwr agent deploy --host <nuc>` from the Mac'
    ]
  ] as const)('on %s', (host, text) => {
    expect(staleScriptsHint(host)).toBe(text);
  });
});

describe('formatContainerJob', () => {
  const now = new Date('2026-10-29T12:00:00Z');
  const listener = (state: 'live' | 'down', lastBeat: string) => ({
    state,
    since: '2026-10-29T11:00:00Z',
    lastBeat,
    lastEvent: null,
    pid: 1
  });

  it('is live while the beat is fresh', () => {
    expect(
      formatContainerJob(listener('live', '2026-10-29T11:59:30Z'), now, 10, 60)
    ).toEqual({ ok: true, detail: 'live (events), fallback every 60 min' });
  });

  it('warns on a stale beat', () => {
    const job = formatContainerJob(
      listener('live', '2026-10-29T11:50:00Z'),
      now,
      10,
      60
    );
    expect(job.ok).toBe('warn');
    expect(job.detail).toMatch(/^polling every 10 min \(listener down since /);
  });

  it('warns on a down listener', () => {
    const job = formatContainerJob(
      listener('down', '2026-10-29T11:59:50Z'),
      now,
      10,
      60
    );
    expect(job.ok).toBe('warn');
    expect(job.detail).toContain('listener down since');
  });

  it('is fine without a listener file', () => {
    expect(formatContainerJob(null, now, 10, 60)).toEqual({
      ok: true,
      detail: 'polling every 10 min (no listener)'
    });
  });
});

describe('parseListener', () => {
  it('reads a listener file', () => {
    const text = JSON.stringify({
      state: 'live',
      since: 'a',
      lastBeat: 'b',
      lastEvent: null,
      pid: 3
    });
    expect(parseListener(text)?.pid).toBe(3);
  });

  it.each([[undefined], ['not json'], ['{}']])('gives null for %s', (text) => {
    expect(parseListener(text)).toBeNull();
  });
});

describe('parseRulesetDrift', () => {
  it('reads a ruleset-drift file', () => {
    const text = JSON.stringify({ at: 'x', missing: ['a'] });
    expect(parseRulesetDrift(text)).toEqual({ at: 'x', missing: ['a'] });
  });

  it('reads a file an older run wrote with extra patterns, dropping them', () => {
    const text = JSON.stringify({ at: 'x', missing: [], extra: ['c'] });
    expect(parseRulesetDrift(text)).toEqual({ at: 'x', missing: [] });
  });

  it('reads an unread tick', () => {
    const text = JSON.stringify({ at: 'x', unread: true });
    expect(parseRulesetDrift(text)).toEqual({ at: 'x', unread: true });
  });

  it.each([
    [undefined],
    ['not json'],
    ['{}'],
    ['{"missing":"a","extra":[]}'],
    ['{"unread":true}']
  ])('gives null for %s', (text) => {
    expect(parseRulesetDrift(text)).toBeNull();
  });
});

describe('rulesetRow', () => {
  it('warns when the last tick read no rules, never the older result', () => {
    expect(rulesetRow({ at: '2026-11-29T17:00:00Z', unread: true })).toEqual({
      ok: 'warn',
      detail:
        "main's rules or the hold list were not read (2026-11-29T17:00:00Z)"
    });
  });

  it('covers when nothing is missing', () => {
    expect(rulesetRow({ missing: [] })).toEqual({
      ok: true,
      detail: 'covers the ruleset lines of the hold list'
    });
  });

  it('names the globs the ruleset does not cover', () => {
    expect(rulesetRow({ missing: ['a', 'b'] })).toEqual({
      ok: 'warn',
      detail: 'does not cover these ruleset lines of the hold list: a, b'
    });
  });
});

describe('watchRow', () => {
  it('is ok for a fresh remote row', () => {
    expect(
      watchRow({ kind: 'remote', host: 'nuc', at: 'x', ageMs: 12 * 60_000 })
    ).toEqual({ ok: true, detail: 'nuc, 12 min ago' });
  });

  it('warns on a stale remote row', () => {
    expect(
      watchRow({
        kind: 'remote',
        host: 'nuc',
        at: 'x',
        ageMs: STALE_WATCH_MS + 3_600_000
      })
    ).toEqual({ ok: 'warn', detail: 'nuc, 3 h ago, stale' });
  });

  it('warns on the fallback, a local source and no report', () => {
    expect(watchRow({ kind: 'fallback' })).toEqual({
      ok: 'warn',
      detail:
        "local (the NUC's row is unreadable); the local file is never refreshed here"
    });
    expect(watchRow({ kind: 'local' })).toEqual({
      ok: 'warn',
      detail: 'local; nothing refreshes it here'
    });
    expect(watchRow({ kind: 'unknown' }).detail).toBe(
      'reported in a form status does not read'
    );
    expect(watchRow(null)).toEqual({
      ok: 'warn',
      detail: 'not reported by the check'
    });
  });

  it('shows on an attended-only machine', () => {
    expect(showsRow('elsewhere', 'watch')).toBe(true);
  });
});

describe('showsRow', () => {
  it.each([
    'job',
    'paused',
    'scripts',
    'worktree',
    'last run',
    'lock',
    'implement',
    'next run',
    'suggest'
  ])('drops %s when the scheduler is elsewhere', (check) => {
    expect(showsRow('elsewhere', check)).toBe(false);
    expect(showsRow('here', check)).toBe(true);
    expect(showsRow(undefined, check)).toBe(true);
  });

  it.each([
    'scheduler',
    'notify',
    'Linear auth',
    'Heartbeat mirror',
    'attended',
    'linear tools',
    'watching',
    'watch',
    'next',
    'held',
    'blocked',
    'refused',
    'deploy hold',
    'parked',
    'renovate',
    'on your table'
  ])('keeps %s when the scheduler is elsewhere', (check) => {
    expect(showsRow('elsewhere', check)).toBe(true);
  });

  it('keeps scripts on an attended-only machine with installed copies', () => {
    expect(showsRow('elsewhere', 'scripts', true)).toBe(true);
    expect(showsRow('elsewhere', 'scripts', false)).toBe(false);
    expect(showsRow('elsewhere', 'worktree', true)).toBe(false);
  });
});

describe('schedulerRow and attendedSummary', () => {
  it('names the mirror host', () => {
    expect(schedulerRow('nuc:docker:cdwr-agent:/d')).toEqual({
      ok: true,
      detail: 'runs on nuc; cdwr agent status --host nuc'
    });
    expect(attendedSummary('nuc:docker:cdwr-agent:/d')).toBe(
      'Attended only; the scheduler runs on nuc'
    );
  });

  it('warns without a mirror', () => {
    expect(schedulerRow(null)).toEqual({
      ok: 'warn',
      detail: 'not on this machine; cdwr agent status --host <host>'
    });
    expect(attendedSummary(null)).toBe(
      'Attended only; the scheduler runs elsewhere'
    );
  });
});

describe('parseRemoteStatus scheduler', () => {
  it('accepts a report with and without scheduler', () => {
    for (const extra of [{}, { scheduler: 'elsewhere' }]) {
      const text = JSON.stringify({
        ok: true,
        result: { ...report, ...extra }
      });
      expect(parseRemoteStatus(text).kind).toBe('report');
    }
  });
});

describe('statusSummary', () => {
  const mirror = 'nuc:docker:cdwr-agent:/d';

  it('says attended only when nothing is wrong', () => {
    expect(statusSummary('elsewhere', mirror, 0, 0)).toBe(
      'Attended only; the scheduler runs on nuc'
    );
  });

  it('shows the warnings of an attended-only machine', () => {
    expect(statusSummary('elsewhere', mirror, 0, 2)).toBe(
      'Loaded, with 2 thing(s) worth a look'
    );
  });

  it('counts failures first, and a healthy local queue', () => {
    expect(statusSummary('elsewhere', mirror, 1, 2)).toBe(
      '1 thing(s) need attention'
    );
    expect(statusSummary('here', mirror, 0, 0)).toBe('The queue is healthy');
  });
});

describe('checkRepoOf', () => {
  it('falls back to this checkout when the planner checkout is gone', () => {
    const gone = { path: '/p/planner', exists: false };
    expect(checkRepoOf('elsewhere', gone, '/p/root')).toBe('/p/root');
    expect(checkRepoOf('here', gone, '/p/root')).toBe('/p/planner');
    expect(
      checkRepoOf('elsewhere', { path: '/p/planner', exists: true }, '/p/root')
    ).toBe('/p/planner');
  });
});

describe('parseReviewOwn', () => {
  const at = '2026-11-21T08:00:00Z';
  const since = '2026-11-20T08:00:00Z';
  const line = (own: unknown) => JSON.stringify({ at, own });

  it('lists the items of its own', () => {
    expect(parseReviewOwn(line({ since, count: 3 }))).toEqual({
      state: 'listed',
      at,
      count: 3,
      since,
      text: '21 Nov · 3 on its own since 20 Nov'
    });
  });

  it('reads an own with no items', () => {
    expect(parseReviewOwn(line({ since, count: 0 }))).toEqual({
      state: 'empty',
      at,
      since,
      text: '21 Nov · none since 20 Nov'
    });
  });

  it('reads an own of null', () => {
    expect(parseReviewOwn(line(null))).toEqual({
      state: 'not-read',
      at,
      text: '21 Nov · not read'
    });
  });

  it('reads no review stored', () => {
    expect(parseReviewOwn('none')).toEqual({
      state: 'none',
      text: 'no review stored'
    });
  });

  it('reads telemetry off', () => {
    expect(parseReviewOwn('off')).toEqual({
      state: 'off',
      text: 'telemetry off'
    });
  });

  it('reads a failed read', () => {
    expect(parseReviewOwn('unread')).toEqual({
      state: 'unread',
      text: 'not read from telemetry'
    });
  });

  it.each(['', 'garbage', '{"at":1}', '{"at":"x","own":{"since":"y"}}'])(
    'treats %j as unreadable',
    (input) => {
      expect(parseReviewOwn(input).state).toBe('unread');
      expect(parseReviewOwn(input).text).toMatch(/^unreadable: /);
    }
  );
});

describe('queue view sessions', () => {
  const view = (extra: Record<string, unknown>) =>
    parseQueueView(
      JSON.stringify({
        at: '2026-12-07T10:00:00Z',
        limit: { used: 0, max: 3 },
        session: null,
        next: [],
        held: { tickets: [], free: [] },
        table: { before: [], after: [] },
        ...extra
      })
    )!;

  it('prints one row per session, newest first', () => {
    const sessions = [
      {
        id: 'a1b2c3d4e5',
        host: 'agent-host',
        kind: 'implement',
        ticket: 'COD-996',
        startedAt: '2026-12-07T09:30:00Z',
        lastSeen: '2026-12-07T09:59:00Z',
        state: 'working'
      },
      {
        id: 'f6a7b8c9d0',
        host: 'mac',
        kind: 'attended',
        ticket: null,
        startedAt: '2026-12-07T08:05:00Z',
        lastSeen: null,
        state: 'waiting'
      }
    ];
    expect(formatSessions(view({ sessions }))).toEqual([
      'agent-host implement COD-996 · working since 09:30Z',
      'mac attended no ticket · waiting since 08:05Z'
    ]);
  });

  it('says no session holds the queue for an empty list', () => {
    expect(formatSessions(view({ sessions: [] }))).toEqual([
      'no session holds the queue'
    ]);
  });

  describe('parked tickets', () => {
    const session = {
      id: 'a1b2c3d4e5f6',
      host: 'agent-host',
      kind: 'implement',
      ticket: 'COD-5',
      startedAt: '2026-12-07T09:30:00Z',
      lastSeen: '2026-12-07T09:59:00Z',
      state: 'working'
    };
    const park = (ticket: string, holder?: string | null) => ({
      ticket,
      wait: 'ci',
      pr: 1,
      ...(holder === undefined ? {} : { holder }),
      since: '2026-12-07T09:40:00Z',
      resolved: false,
      outcome: null
    });

    it('appends the tickets its claims have parked', () => {
      const parked = [park('COD-7', 'a1b2c3d4'), park('COD-9', 'a1b2c3d4')];
      expect(formatSessions(view({ sessions: [session], parked }))).toEqual([
        'agent-host implement COD-5 · working since 09:30Z · parked COD-7, COD-9'
      ]);
    });

    it('leaves out a ticket another session holds or nobody does', () => {
      const parked = [park('COD-7', 'ffffffff'), park('COD-9', null)];
      expect(formatSessions(view({ sessions: [session], parked }))).toEqual([
        'agent-host implement COD-5 · working since 09:30Z'
      ]);
    });

    it('reads an older view without holder as none parked', () => {
      const parked = [park('COD-7')];
      expect(formatSessions(view({ sessions: [session], parked }))).toEqual([
        'agent-host implement COD-5 · working since 09:30Z'
      ]);
    });
  });

  it('prints nothing when an older view has no sessions', () => {
    expect(formatSessions(view({}))).toEqual([]);
  });

  it('appends what a next item waits for', () => {
    const next = [
      {
        ticket: 'COD-1',
        reason: 'ready',
        detail: null,
        waitsFor: { kind: 'session', host: 'agent-host', ticket: 'COD-996' }
      },
      {
        ticket: 'COD-2',
        reason: 'resume',
        detail: null,
        waitsFor: { kind: 'session', host: 'mac', ticket: null }
      },
      { ticket: 'COD-3', reason: 'ready', detail: null, waitsFor: null }
    ];
    expect(formatNext(view({ next }))).toBe(
      'COD-1 ready · after COD-996 on agent-host, COD-2 resume · after a session on mac, COD-3 ready'
    );
  });
});
