import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import {
  CommandError,
  PENDING_MAX_MS,
  REFUSED_SHOW_MS,
  RESENDABLE,
  type Reported,
  applyRetryStates,
  askedPlanHold,
  chatFileCommandStates,
  chatFileKey,
  checkToken,
  controlStates,
  dismissedCommandIds,
  doneCommandKey,
  doneCommandStates,
  dropCommandKey,
  dropCommandStates,
  ideaCommandStates,
  isResendable,
  platformCommandKey,
  platformCommandStates,
  prCommandKey,
  prCommandStates,
  sendCommand,
  sentryDismissStates,
  triageCommandStates
} from './commands';

const URL_ = 'https://abcdefghij0123456789.supabase.co';

const answering = (status: number, body?: unknown) =>
  vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status
      })
    )
  );

const target = (fetch: typeof globalThis.fetch) => ({
  supabaseUrl: URL_,
  controlToken: 'tok',
  fetch
});

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof CommandError ? error.code : 'other';
  }
  return 'resolved';
};

describe('checkToken', () => {
  it('posts a body that is not JSON with the token as the bearer', async () => {
    const fetch = answering(400, { error: 'Not JSON' });
    await checkToken(target(fetch));
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`${URL_}/functions/v1/desk-command`);
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)['Authorization']).toBe(
      'Bearer tok'
    );
    expect(() => JSON.parse(String(init?.body))).toThrow();
  });

  it.each([
    [401, 'unauthorized'],
    [500, 'server'],
    [202, 'server']
  ])('turns %i into %s', async (status, code) => {
    expect(await codeOf(checkToken(target(answering(status, {}))))).toBe(code);
  });

  it('reports a network failure', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.reject(new TypeError('offline'))
    );
    expect(await codeOf(checkToken(target(fetch)))).toBe('network');
  });
});

describe('sendCommand', () => {
  it('sends the host, kind and value and returns the reply', async () => {
    const fetch = answering(202, { id: 7, status: 'pending', note: null });
    expect(
      await sendCommand(target(fetch), 'nuc', 'limit', { value: 4 })
    ).toEqual({
      id: 7,
      status: 'pending',
      note: null
    });
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
      host: 'nuc',
      kind: 'limit',
      args: { value: 4 }
    });
  });

  it('sends empty args for a kind without a value', async () => {
    const fetch = answering(200, {
      id: 8,
      status: 'refused',
      note: 'no scheduler reports from nuc'
    });
    expect(await sendCommand(target(fetch), 'nuc', 'pause')).toEqual({
      id: 8,
      status: 'refused',
      note: 'no scheduler reports from nuc'
    });
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body)).args).toEqual({});
  });

  it('sends a review without args and a dismiss with its finding and note', async () => {
    const fetch = answering(202, { id: 9, status: 'pending', note: null });
    await sendCommand(target(fetch), 'nuc', 'review');
    await sendCommand(target(fetch), 'nuc', 'dismiss', {
      finding: 'stale:COD-1:0a1b2c3d',
      note: 'not a problem'
    });
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
      host: 'nuc',
      kind: 'review',
      args: {}
    });
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toEqual({
      host: 'nuc',
      kind: 'dismiss',
      args: { finding: 'stale:COD-1:0a1b2c3d', note: 'not a problem' }
    });
  });

  it('sends a drop with its ticket, item and note, null when there is none', async () => {
    const fetch = answering(202, { id: 10, status: 'pending', note: null });
    await sendCommand(target(fetch), 'nuc', 'drop', {
      ticket: 'COD-1',
      item: 'agent-deploy · refused: x',
      note: null
    });
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
      host: 'nuc',
      kind: 'drop',
      args: { ticket: 'COD-1', item: 'agent-deploy · refused: x', note: null }
    });
  });

  it.each([
    [401, { error: 'Bad token' }, 'unauthorized'],
    [400, { error: 'Bad host' }, 'bad_request'],
    [400, { error: 'Bad kind' }, 'not_live'],
    [500, { error: 'Write failed' }, 'server'],
    [202, { status: 'pending' }, 'server'],
    [200, { id: 1, status: 'done' }, 'server']
  ])('turns %i %j into %s', async (status, body, code) => {
    expect(
      await codeOf(sendCommand(target(answering(status, body)), 'nuc', 'run'))
    ).toBe(code);
  });

  it('says an unknown kind is not live yet', async () => {
    await expect(
      sendCommand(target(answering(400, { error: 'Bad kind' })), 'nuc', 'run')
    ).rejects.toThrow(
      "Not live yet: the desk-command function doesn't know this button. It deploys after the merge, so try again in a few minutes; if it lasts, its deploy is missing."
    );
  });

  it('carries the function’s error text', async () => {
    await expect(
      sendCommand(target(answering(400, { error: 'Bad host' })), 'nuc', 'run')
    ).rejects.toThrow('Bad host');
  });
});

describe('controlStates', () => {
  const AT = '2026-11-02T20:00:00Z';
  const EARLIER = '2026-11-02T19:59:59Z';
  const LATER = '2026-11-02T20:10:00Z';
  const NOW = Date.parse('2026-11-02T20:05:00Z');
  const row = (
    id: number,
    kind: string,
    status: string,
    extra: Partial<{
      host: string;
      at: string;
      applied_at: string;
      note: string;
      args: unknown;
    }> = {}
  ) => ({
    id,
    at: extra.at ?? AT,
    args: extra.args ?? {},
    host: extra.host ?? 'nuc',
    kind,
    status,
    applied_at: extra.applied_at ?? null,
    note: extra.note ?? null
  });
  const states = (
    rows: ReturnType<typeof row>[],
    queueAt: string | null = AT,
    now = NOW,
    reported: Partial<Reported> = {}
  ) =>
    controlStates(
      rows,
      'nuc',
      {
        at: queueAt,
        paused: true,
        limit: 5,
        notify: undefined,
        planHold: null,
        ...reported
      },
      now
    );

  it('is idle without rows', () => {
    expect(states([]).run).toEqual({ state: 'idle' });
  });

  it('is pending while the newest row is pending', () => {
    expect(states([row(1, 'run', 'pending')]).run).toEqual({
      state: 'pending',
      kind: 'run'
    });
  });

  it('drops a pending row the scheduler would expire', () => {
    const late = NOW + PENDING_MAX_MS + 1000;
    expect(states([row(1, 'run', 'pending')], AT, late).run.state).toBe('idle');
  });

  it('stays pending once applied until queue_state is published at or after it', () => {
    const rows = [row(1, 'pause', 'applied', { applied_at: AT })];
    expect(states(rows, EARLIER).pause.state).toBe('pending');
    expect(states(rows, null).pause.state).toBe('pending');
    expect(states(rows, AT).pause.state).toBe('idle');
    expect(states(rows, LATER).pause.state).toBe('idle');
  });

  it('waits for the host to report the paused state and the value asked for', () => {
    const resume = [row(1, 'resume', 'applied', { applied_at: AT })];
    expect(states(resume, LATER).pause.state).toBe('pending');
    expect(states(resume, LATER, NOW, { paused: false }).pause.state).toBe(
      'idle'
    );
    const limit = [
      row(2, 'limit', 'applied', { applied_at: AT, args: { value: 8 } })
    ];
    expect(states(limit, LATER).limit.state).toBe('pending');
    expect(states(limit, LATER, NOW, { limit: 8 }).limit.state).toBe('idle');
  });

  describe('plan-hold', () => {
    const asked = [
      row(1, 'plan-hold', 'applied', {
        applied_at: AT,
        args: { background: 70, work: 90 }
      })
    ];

    it('waits for the gate to read the thresholds asked for', () => {
      expect(states(asked, LATER)['plan-hold'].state).toBe('pending');
      expect(
        states(asked, LATER, NOW, { planHold: { background: 80, work: 95 } })[
          'plan-hold'
        ].state
      ).toBe('pending');
      expect(
        states(asked, LATER, NOW, { planHold: { background: 70, work: 90 } })[
          'plan-hold'
        ].state
      ).toBe('idle');
    });

    it('names what the newest plan-hold of the host asked for', () => {
      const newer = row(3, 'plan-hold', 'pending', {
        args: { background: 60, work: 85 }
      });
      expect(askedPlanHold([...asked, newer], 'nuc')).toEqual({
        background: 60,
        work: 85
      });
      expect(askedPlanHold([newer, ...asked], 'nuc')).toEqual({
        background: 60,
        work: 85
      });
      expect(askedPlanHold(asked, 'mac')).toBeNull();
      expect(askedPlanHold([row(4, 'plan-hold', 'pending')], 'nuc')).toBeNull();
    });

    it('shows a refusal with its note', () => {
      const refused = [
        row(2, 'plan-hold', 'refused', {
          at: AT,
          note: 'plan-hold takes background at most work'
        })
      ];
      expect(states(refused)['plan-hold']).toEqual({
        state: 'refused',
        kind: 'plan-hold',
        note: 'plan-hold takes background at most work'
      });
    });
  });

  describe('notify', () => {
    const MUTE = '2026-11-02T22:00:00Z';
    const asked = (muteUntil: string | null) => [
      row(1, 'notify', 'applied', {
        applied_at: AT,
        args: { level: 'action', muteUntil }
      })
    ];

    it('waits for the host to report the level and the mute asked for', () => {
      expect(states(asked(null), LATER).notify.state).toBe('pending');
      expect(
        states(asked(null), LATER, NOW, {
          notify: { level: 'urgent' }
        }).notify.state
      ).toBe('pending');
      expect(
        states(asked(null), LATER, NOW, {
          notify: { level: 'action' }
        }).notify.state
      ).toBe('idle');
      expect(
        states(asked(MUTE), LATER, NOW, {
          notify: { level: 'action' }
        }).notify.state
      ).toBe('pending');
      expect(
        states(asked(MUTE), LATER, NOW, {
          notify: { level: 'action', muteUntil: '2026-11-02T22:00:00.000Z' }
        }).notify.state
      ).toBe('idle');
    });

    it('reads a reported mute that has passed as none', () => {
      expect(
        states(asked(null), LATER, NOW, {
          notify: { level: 'action', muteUntil: '2026-11-02T20:01:00Z' }
        }).notify.state
      ).toBe('idle');
    });

    it('stays pending until the row is published after it was applied', () => {
      expect(
        states(asked(null), EARLIER, NOW, {
          notify: { level: 'action' }
        }).notify.state
      ).toBe('pending');
    });

    it('keeps its own state apart from the other controls', () => {
      const all = states([row(1, 'notify', 'pending')]);
      expect(all.notify).toEqual({ state: 'pending', kind: 'notify' });
      expect(all.run.state).toBe('idle');
    });
  });

  it('shows a refusal with its note for a while', () => {
    const rows = [
      row(1, 'run', 'refused', { applied_at: AT, note: 'a run is in progress' })
    ];
    expect(states(rows).run).toEqual({
      state: 'refused',
      kind: 'run',
      note: 'a run is in progress'
    });
    expect(
      states(rows, AT, Date.parse(AT) + REFUSED_SHOW_MS + 1000).run.state
    ).toBe('idle');
  });

  it('reads the newest row per control; pause and resume share one', () => {
    const rows = [
      row(2, 'resume', 'pending'),
      row(1, 'pause', 'refused', { note: 'already paused' })
    ];
    expect(states(rows).pause).toEqual({ state: 'pending', kind: 'resume' });
  });

  it('treats an applied abandon as done', () => {
    expect(
      states([row(1, 'abandon', 'applied', { applied_at: AT })], EARLIER)
        .abandon
    ).toEqual({ state: 'idle' });
  });

  it('ignores snooze and wake rows', () => {
    const all = states([
      row(1, 'snooze', 'applied', {
        applied_at: AT,
        args: { ticket: 'COD-1', kind: 'review', eventAt: null }
      }),
      row(2, 'wake', 'refused', { note: 'not snoozed' })
    ]);
    expect(Object.values(all).every((s) => s.state === 'idle')).toBe(true);
  });

  it('ignores other hosts and unknown kinds', () => {
    const all = states([
      row(1, 'run', 'pending', { host: 'mac' }),
      row(2, 'reboot', 'pending'),
      row(3, 'toString', 'pending')
    ]);
    expect(Object.values(all).every((s) => s.state === 'idle')).toBe(true);
  });

  it('ignores copilot and merge rows', () => {
    const all = states([
      row(1, 'copilot', 'pending', { args: { ticket: 'COD-1', pr: 7 } }),
      row(2, 'merge', 'refused', { args: { ticket: 'COD-1', pr: 7 } }),
      row(3, 'drop', 'pending', { args: { ticket: 'COD-1', item: 'x' } })
    ]);
    expect(Object.values(all).every((s) => s.state === 'idle')).toBe(true);
  });
});

describe('dropCommandStates', () => {
  const AT = '2026-11-02T20:00:00Z';
  const NOW = Date.parse('2026-11-02T20:05:00Z');
  const ITEM = 'agent-deploy · refused: no self-deploy within 3 hours';
  const row = (
    id: number,
    status: string,
    extra: Partial<{ note: string; args: unknown; kind: string }> = {}
  ) => ({
    id,
    at: AT,
    args: 'args' in extra ? extra.args : { ticket: 'COD-1', item: ITEM },
    host: 'nuc',
    kind: extra.kind ?? 'drop',
    status,
    applied_at: status === 'pending' ? null : AT,
    note: extra.note ?? null
  });

  it('keys each line by ticket and item text, newest row first', () => {
    const states = dropCommandStates(
      [
        row(1, 'refused', { note: 'old' }),
        row(2, 'pending'),
        row(3, 'applied', { args: { ticket: 'COD-1', item: 'restart a' } })
      ],
      NOW
    );
    expect(states.get(dropCommandKey('COD-1', ITEM))).toEqual({
      state: 'pending'
    });
    expect(states.get('COD-1 restart a')?.state).toBe('applied');
    expect(states.size).toBe(2);
  });

  it('shows a refusal with its note, then lets it lapse', () => {
    const rows = [row(1, 'refused', { note: 'the ticket is not Done' })];
    expect(dropCommandStates(rows, NOW).get(`COD-1 ${ITEM}`)).toMatchObject({
      state: 'refused',
      note: 'the ticket is not Done'
    });
    expect(
      dropCommandStates(rows, Date.parse(AT) + REFUSED_SHOW_MS + 1000).size
    ).toBe(0);
  });

  it('ignores other kinds and rows without a ticket or item', () => {
    const states = dropCommandStates(
      [
        row(1, 'pending', { kind: 'merge' }),
        row(2, 'pending', { args: { ticket: 'COD-1' } }),
        row(3, 'pending', { args: { item: ITEM } }),
        row(4, 'pending', { args: null })
      ],
      NOW
    );
    expect(states.size).toBe(0);
  });
});

describe('doneCommandStates', () => {
  const AT = '2026-11-02T20:00:00Z';
  const NOW = Date.parse('2026-11-02T20:05:00Z');
  const row = (
    id: number,
    kind: string,
    status: string,
    note?: string,
    section = 'handoff'
  ) => ({
    id,
    at: AT,
    args: { ticket: 'COD-1', item: 'set the DNS', section },
    host: 'nuc',
    kind,
    status,
    applied_at: status === 'pending' ? null : AT,
    note: note ?? null
  });

  it('keeps the same text in two blocks apart', () => {
    const states = doneCommandStates(
      [
        row(1, 'done', 'applied', undefined, 'before'),
        row(2, 'done', 'pending', undefined, 'handoff')
      ],
      NOW
    );
    expect(
      states.get(doneCommandKey('COD-1', 'set the DNS', 'before'))?.state
    ).toBe('applied');
    expect(
      states.get(doneCommandKey('COD-1', 'set the DNS', 'handoff'))?.state
    ).toBe('pending');
  });

  it('skips a row without a known section', () => {
    expect(
      doneCommandStates([row(1, 'done', 'pending', undefined, 'apply')], NOW)
        .size
    ).toBe(0);
  });

  it('keys each line apart from its Drop, newest row first', () => {
    const states = doneCommandStates(
      [
        row(1, 'done', 'refused', 'old'),
        row(2, 'done', 'pending'),
        row(3, 'drop', 'applied')
      ],
      NOW
    );
    expect(
      states.get(doneCommandKey('COD-1', 'set the DNS', 'handoff'))
    ).toEqual({
      state: 'pending'
    });
    expect(states.size).toBe(1);
    expect(
      dropCommandStates([row(3, 'drop', 'applied')], NOW).get(
        dropCommandKey('COD-1', 'set the DNS')
      )?.state
    ).toBe('applied');
  });

  it('shows a refusal with its note', () => {
    expect(
      doneCommandStates([row(1, 'done', 'refused', 'no open item')], NOW).get(
        doneCommandKey('COD-1', 'set the DNS', 'handoff')
      )
    ).toMatchObject({ state: 'refused', note: 'no open item' });
  });
});

describe('prCommandStates', () => {
  const AT = '2026-11-02T20:00:00Z';
  const NOW = Date.parse('2026-11-02T20:05:00Z');
  const row = (
    id: number,
    kind: string,
    status: string,
    extra: Partial<{
      applied_at: string | null;
      note: string;
      args: unknown;
    }> = {}
  ) => ({
    id,
    at: AT,
    args: 'args' in extra ? extra.args : { ticket: 'COD-1', pr: 7 },
    host: 'nuc',
    kind,
    status,
    applied_at: extra.applied_at ?? null,
    note: extra.note ?? null
  });

  it('is empty without rows', () => {
    expect(prCommandStates([], NOW).size).toBe(0);
  });

  it('keeps a pending row for the scheduler expiry', () => {
    const rows = [row(1, 'merge', 'pending')];
    expect(prCommandStates(rows, NOW).get('COD-1 7 merge')).toEqual({
      state: 'pending'
    });
    expect(
      prCommandStates(rows, NOW + PENDING_MAX_MS + 1000).has('COD-1 7 merge')
    ).toBe(false);
  });

  it('shows a refusal with its note for a while', () => {
    const rows = [
      row(1, 'copilot', 'refused', { applied_at: AT, note: 'checks pending' })
    ];
    expect(prCommandStates(rows, NOW).get('COD-1 7 copilot')).toMatchObject({
      state: 'refused',
      note: 'checks pending'
    });
    expect(
      prCommandStates(rows, Date.parse(AT) + REFUSED_SHOW_MS + 1000).has(
        'COD-1 7 copilot'
      )
    ).toBe(false);
  });

  it('keeps a rerun row under its own key, apart from the same PR merge', () => {
    const rows = [
      row(1, 'rerun', 'pending'),
      row(2, 'merge', 'refused', { applied_at: AT, note: 'checks failed' })
    ];
    const states = prCommandStates(rows, NOW);
    expect(prCommandKey('COD-1', 7, 'rerun')).toBe('COD-1 7 rerun');
    expect(states.get(prCommandKey('COD-1', 7, 'rerun'))).toEqual({
      state: 'pending'
    });
    expect(states.get('COD-1 7 merge')).toMatchObject({
      state: 'refused',
      note: 'checks failed'
    });
  });

  it('says refused when the refusal has no note', () => {
    const rows = [row(1, 'merge', 'refused', { applied_at: AT })];
    expect(prCommandStates(rows, NOW).get('COD-1 7 merge')).toMatchObject({
      state: 'refused',
      note: 'refused'
    });
  });

  it('shows an applied row for a while with when it was applied', () => {
    const rows = [row(1, 'merge', 'applied', { applied_at: AT })];
    expect(prCommandStates(rows, NOW).get('COD-1 7 merge')).toEqual({
      state: 'applied',
      at: AT
    });
    expect(
      prCommandStates(rows, Date.parse(AT) + REFUSED_SHOW_MS + 1000).has(
        'COD-1 7 merge'
      )
    ).toBe(false);
  });

  it('reads the newest row per ticket and kind', () => {
    const rows = [
      row(2, 'merge', 'pending'),
      row(1, 'merge', 'refused', { applied_at: AT, note: 'old' }),
      row(3, 'copilot', 'applied', { applied_at: AT }),
      row(4, 'merge', 'pending', { args: { ticket: 'COD-2', pr: 8 } })
    ];
    const states = prCommandStates(rows, NOW);
    expect(states.get('COD-1 7 merge')).toEqual({ state: 'pending' });
    expect(states.get('COD-1 7 copilot')?.state).toBe('applied');
    expect(states.get('COD-2 8 merge')).toEqual({ state: 'pending' });
    expect(states.size).toBe(3);
  });

  it('keeps a replacement PR apart from the old one', () => {
    const states = prCommandStates(
      [
        row(1, 'merge', 'applied', { applied_at: AT }),
        row(2, 'merge', 'pending', { args: { ticket: 'COD-1', pr: 9 } })
      ],
      NOW
    );
    expect(states.get('COD-1 7 merge')?.state).toBe('applied');
    expect(states.get('COD-1 9 merge')).toEqual({ state: 'pending' });
  });

  it('ignores other kinds and rows without a ticket or PR', () => {
    const states = prCommandStates(
      [
        row(1, 'snooze', 'pending'),
        row(2, 'run', 'pending'),
        row(3, 'merge', 'pending', { args: {} }),
        row(4, 'merge', 'pending', { args: null }),
        row(5, 'merge', 'pending', { args: { ticket: 'COD-1' } })
      ],
      NOW
    );
    expect(states.size).toBe(0);
  });
});

describe('platformCommandStates', () => {
  const AT = '2026-11-02T20:00:00Z';
  const NOW = Date.parse('2026-11-02T20:05:00Z');
  const row = (
    id: number,
    kind: string,
    status: string,
    args: unknown,
    extra: Partial<{ applied_at: string | null; note: string }> = {}
  ) => ({
    id,
    at: AT,
    args,
    host: 'nuc',
    kind,
    status,
    applied_at: extra.applied_at ?? null,
    note: extra.note ?? null
  });
  const restart = { tenant: 'acme', app: 'cdwr-cms-acme', sha: null };
  const gate = (action: 'open' | 'close') => ({ tenant: 'acme', action });

  it('names a restart by its app and a gate by its tenant', () => {
    expect(platformCommandKey('restart', 'cdwr-cms-acme')).toBe(
      'restart cdwr-cms-acme'
    );
    expect(platformCommandKey('gate', 'acme')).toBe('gate acme');
  });

  it('is empty without rows', () => {
    expect(platformCommandStates([], NOW).size).toBe(0);
  });

  it('keeps a pending row for the scheduler expiry', () => {
    const rows = [row(1, 'restart', 'pending', restart)];
    expect(
      platformCommandStates(rows, NOW).get('restart cdwr-cms-acme')
    ).toEqual({ state: 'pending', since: Date.parse(AT) });
    expect(platformCommandStates(rows, NOW + PENDING_MAX_MS + 1000).size).toBe(
      0
    );
  });

  it('shows a refusal with its note, or an applied row, for a while', () => {
    const refused = [
      row(1, 'restart', 'refused', restart, {
        applied_at: AT,
        note: 'sha moved'
      })
    ];
    expect(
      platformCommandStates(refused, NOW).get('restart cdwr-cms-acme')
    ).toMatchObject({ state: 'refused', note: 'sha moved' });
    const applied = [row(1, 'restart', 'applied', restart, { applied_at: AT })];
    expect(
      platformCommandStates(applied, NOW).get('restart cdwr-cms-acme')
    ).toEqual({ state: 'applied', at: AT });
    const later = Date.parse(AT) + REFUSED_SHOW_MS + 1000;
    expect(platformCommandStates(refused, later).size).toBe(0);
    expect(platformCommandStates(applied, later).size).toBe(0);
  });

  it('keeps the action of the newest gate row', () => {
    const states = platformCommandStates(
      [
        row(1, 'gate', 'applied', gate('close'), { applied_at: AT }),
        row(2, 'gate', 'applied', gate('open'), { applied_at: AT })
      ],
      NOW
    );
    expect(states.get('gate acme')).toEqual({
      state: 'applied',
      at: AT,
      action: 'open'
    });
    expect(states.size).toBe(1);
  });

  it('reads the newest row per app and keeps apps apart', () => {
    const states = platformCommandStates(
      [
        row(2, 'restart', 'pending', restart),
        row(1, 'restart', 'refused', restart, { applied_at: AT }),
        row(3, 'restart', 'pending', { ...restart, app: 'cdwr-cms-zed' })
      ],
      NOW
    );
    const pending = { state: 'pending', since: Date.parse(AT) };
    expect(states.get('restart cdwr-cms-acme')).toEqual(pending);
    expect(states.get('restart cdwr-cms-zed')).toEqual(pending);
  });

  it('keeps a rollback apart from a restart of the same app', () => {
    const states = platformCommandStates(
      [
        row(1, 'restart', 'pending', restart),
        row(2, 'rollback', 'refused', restart, {
          applied_at: AT,
          note: 'no previous release'
        }),
        row(3, 'rollback', 'pending', {
          tenant: 'acme',
          app: 'cdwr-headless-acme',
          sha: null
        })
      ],
      NOW
    );
    expect(platformCommandKey('rollback', 'cdwr-cms-acme')).toBe(
      'rollback cdwr-cms-acme'
    );
    const pending = { state: 'pending', since: Date.parse(AT) };
    expect(states.get('restart cdwr-cms-acme')).toEqual(pending);
    expect(states.get('rollback cdwr-cms-acme')).toMatchObject({
      state: 'refused',
      note: 'no previous release'
    });
    expect(states.get('rollback cdwr-headless-acme')).toEqual(pending);
  });

  it('ignores other kinds and rows without an app or tenant', () => {
    const states = platformCommandStates(
      [
        row(1, 'merge', 'pending', { ticket: 'COD-1', pr: 7 }),
        row(2, 'restart', 'pending', { tenant: 'acme' }),
        row(3, 'gate', 'pending', null),
        row(4, 'gate', 'pending', { action: 'close' })
      ],
      NOW
    );
    expect(states.size).toBe(0);
  });
});

describe('ideaCommandStates', () => {
  const AT = '2026-11-02T20:00:00Z';
  const NOW = Date.parse('2026-11-02T20:05:00Z');
  const row = (
    id: number,
    kind: string,
    status: string,
    extra: Partial<{
      applied_at: string | null;
      note: string;
      args: unknown;
    }> = {}
  ) => ({
    id,
    at: AT,
    args: 'args' in extra ? extra.args : { ticket: 'COD-12' },
    host: 'nuc',
    kind,
    status,
    applied_at: extra.applied_at ?? null,
    note: extra.note ?? null
  });

  it('keeps a pending accept or decline row for the scheduler expiry', () => {
    for (const kind of ['idea-accept', 'idea-decline']) {
      const rows = [row(1, kind, 'pending')];
      expect(ideaCommandStates(rows, NOW).get('COD-12')).toEqual({
        state: 'pending'
      });
      expect(
        ideaCommandStates(rows, NOW + PENDING_MAX_MS + 1000).has('COD-12')
      ).toBe(false);
    }
  });

  it('shows a refusal with its note and an applied row for a while', () => {
    const refused = [
      row(1, 'idea-decline', 'refused', {
        applied_at: AT,
        note: 'no longer open'
      })
    ];
    expect(ideaCommandStates(refused, NOW).get('COD-12')).toMatchObject({
      state: 'refused',
      note: 'no longer open'
    });
    const applied = [row(1, 'idea-accept', 'applied', { applied_at: AT })];
    expect(ideaCommandStates(applied, NOW).get('COD-12')).toEqual({
      state: 'applied',
      at: AT
    });
    expect(
      ideaCommandStates(applied, Date.parse(AT) + REFUSED_SHOW_MS + 1000).has(
        'COD-12'
      )
    ).toBe(false);
  });

  it('lets the newest row of a ticket win, whichever kind', () => {
    const rows = [
      row(2, 'idea-accept', 'pending'),
      row(1, 'idea-decline', 'refused', { applied_at: AT, note: 'old' })
    ];
    expect(ideaCommandStates(rows, NOW).get('COD-12')).toEqual({
      state: 'pending'
    });
  });

  it('ignores other kinds and rows without a ticket', () => {
    const rows = [
      row(1, 'merge', 'pending'),
      row(2, 'idea-accept', 'pending', { args: { shortId: 'CMS-1' } }),
      row(3, 'idea-decline', 'pending', { args: null })
    ];
    expect(ideaCommandStates(rows, NOW).size).toBe(0);
  });
});

describe('sentryDismissStates', () => {
  const AT = '2026-11-02T20:00:00Z';
  const NOW = Date.parse('2026-11-02T20:05:00Z');
  const row = (
    id: number,
    kind: string,
    status: string,
    note: string | null = null
  ) => ({
    id,
    at: AT,
    args: { ticket: 'COD-12', reason: 'expected' },
    host: 'nuc',
    kind,
    status,
    applied_at: status === 'pending' ? null : AT,
    note
  });

  it('reads the newest dismissal of a ticket, pending, refused or applied', () => {
    expect(
      sentryDismissStates([row(1, 'sentry-dismiss', 'pending')], NOW).get(
        'COD-12'
      )
    ).toEqual({ state: 'pending' });
    expect(
      sentryDismissStates(
        [
          row(1, 'sentry-dismiss', 'pending'),
          row(2, 'sentry-dismiss', 'refused', 'already canceled')
        ],
        NOW
      ).get('COD-12')
    ).toMatchObject({ state: 'refused', note: 'already canceled' });
    expect(
      sentryDismissStates([row(1, 'sentry-dismiss', 'applied')], NOW).get(
        'COD-12'
      )
    ).toEqual({ state: 'applied', at: AT });
  });

  it('ignores other kinds', () => {
    expect(
      sentryDismissStates([row(1, 'idea-decline', 'pending')], NOW).size
    ).toBe(0);
  });
});

describe('triageCommandStates', () => {
  const AT = '2026-11-02T20:00:00Z';
  const NOW = Date.parse('2026-11-02T20:05:00Z');
  const row = (
    id: number,
    status: string,
    extra: Partial<{
      applied_at: string | null;
      note: string;
      args: unknown;
      kind: string;
    }> = {}
  ) => ({
    id,
    at: AT,
    args: 'args' in extra ? extra.args : { shortId: 'CMS-4F' },
    host: 'nuc',
    kind: extra.kind ?? 'triage',
    status,
    applied_at: extra.applied_at ?? null,
    note: extra.note ?? null
  });

  it('keeps a pending row for the scheduler expiry', () => {
    const rows = [row(1, 'pending')];
    expect(triageCommandStates(rows, NOW).get('CMS-4F')).toEqual({
      state: 'pending'
    });
    expect(
      triageCommandStates(rows, NOW + PENDING_MAX_MS + 1000).has('CMS-4F')
    ).toBe(false);
  });

  it('shows a refusal with its note for a while', () => {
    const rows = [row(1, 'refused', { applied_at: AT, note: 'has a ticket' })];
    expect(triageCommandStates(rows, NOW).get('CMS-4F')).toMatchObject({
      state: 'refused',
      note: 'has a ticket'
    });
    expect(
      triageCommandStates(rows, Date.parse(AT) + REFUSED_SHOW_MS + 1000).has(
        'CMS-4F'
      )
    ).toBe(false);
  });

  it('shows an applied row for a while', () => {
    const rows = [row(1, 'applied', { applied_at: AT })];
    expect(triageCommandStates(rows, NOW).get('CMS-4F')).toEqual({
      state: 'applied',
      at: AT
    });
    expect(
      triageCommandStates(rows, Date.parse(AT) + REFUSED_SHOW_MS + 1000).has(
        'CMS-4F'
      )
    ).toBe(false);
  });

  it('lets the newest row of a short id win', () => {
    const rows = [
      row(2, 'applied', { applied_at: AT }),
      row(1, 'refused', { applied_at: AT, note: 'old' })
    ];
    expect(triageCommandStates(rows, NOW).get('CMS-4F')).toMatchObject({
      state: 'applied'
    });
  });

  it('ignores other kinds and rows without a short id', () => {
    const rows = [
      row(1, 'pending', { kind: 'merge' }),
      row(2, 'pending', { args: { ticket: 'COD-1' } }),
      row(3, 'pending', { args: null })
    ];
    expect(triageCommandStates(rows, NOW).size).toBe(0);
  });
});

describe('chatFileCommandStates', () => {
  const AT = '2026-12-22T10:00:00Z';
  const NOW = Date.parse('2026-12-22T10:01:00Z');
  const row = (id: number, kind: string, status: string) => ({
    id,
    at: AT,
    args: { thread: 't', event: 7 },
    host: 'nuc',
    kind,
    status,
    applied_at: status === 'pending' ? null : AT,
    note: status === 'refused' ? 'already done' : null
  });

  it.each(['chat-file', 'chat-edit'])(
    'keeps %s applied under a newer refused duplicate',
    (kind) => {
      const rows = [row(1, kind, 'applied'), row(2, kind, 'refused')];
      expect(chatFileCommandStates(rows, NOW).get(chatFileKey(7))).toEqual({
        state: 'applied',
        at: AT
      });
    }
  );

  it.each(['chat-file', 'chat-edit'])(
    'reads %s applied when a refusal comes first in id order',
    (kind) => {
      const rows = [row(1, kind, 'refused'), row(2, kind, 'applied')];
      expect(chatFileCommandStates(rows, NOW).get(chatFileKey(7))).toEqual({
        state: 'applied',
        at: AT
      });
      expect(
        chatFileCommandStates([...rows].reverse(), NOW).get(chatFileKey(7))
      ).toEqual({ state: 'applied', at: AT });
    }
  );
});

describe('a refused state', () => {
  const AT = '2026-12-30T10:00:00Z';
  const NOW = Date.parse('2026-12-30T10:01:00Z');
  const row = (
    id: number,
    kind: string,
    status: string,
    args: unknown,
    host = 'nuc'
  ) => ({
    id,
    at: AT,
    args,
    host,
    kind,
    status,
    applied_at: status === 'pending' ? null : AT,
    note: status === 'refused' ? 'checks failing' : null
  });

  it('carries its row`s id, host, kind and args, for a PR command', () => {
    const args = { ticket: 'COD-1', pr: 7 };
    expect(
      prCommandStates([row(4, 'merge', 'refused', args, 'mac')], NOW).get(
        'COD-1 7 merge'
      )
    ).toEqual({
      state: 'refused',
      note: 'checks failing',
      id: 4,
      host: 'mac',
      kind: 'merge',
      args
    });
  });

  it('carries them for a tenant command, a gate with its action too', () => {
    const args = { tenant: 'acme', action: 'open' };
    expect(
      platformCommandStates([row(9, 'gate', 'refused', args)], NOW).get(
        'gate acme'
      )
    ).toEqual({
      state: 'refused',
      note: 'checks failing',
      id: 9,
      host: 'nuc',
      kind: 'gate',
      args,
      action: 'open'
    });
  });

  it('carries them for a chat draft`s File too', () => {
    const args = { thread: 't', event: 7 };
    expect(
      chatFileCommandStates([row(5, 'chat-file', 'refused', args)], NOW).get(
        chatFileKey(7)
      )
    ).toEqual({
      state: 'refused',
      note: 'checks failing',
      id: 5,
      host: 'nuc',
      kind: 'chat-file',
      args
    });
  });
});

describe('RESENDABLE', () => {
  it('holds the kinds that are safe to send twice, not restart, rollback or gate', () => {
    expect([...RESENDABLE]).toEqual(['copilot', 'rerun', 'merge']);
    expect(isResendable('merge')).toBe(true);
    expect(isResendable('gate')).toBe(false);
    expect(isResendable('restart')).toBe(false);
    expect(isResendable('rollback')).toBe(false);
  });

  it('equals the kinds DESK.md marks yes in its Resend column', () => {
    const doc = readFileSync(
      fileURLToPath(
        new URL('../../../../tools/cdwr/agent-queue/DESK.md', import.meta.url)
      ),
      'utf8'
    );
    const section = doc.split(/^## Desk commands$/m)[1]?.split(/^## /m)[0];
    expect(section, 'DESK.md has a "Desk commands" section').toBeDefined();
    const cells = (line: string): string[] =>
      line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim());
    const lines = (section ?? '').split('\n').filter((l) => l.startsWith('|'));
    const header = cells(lines[0] ?? '');
    const resend = header.indexOf('Resend');
    expect(
      resend,
      'DESK.md`s Desk commands table has no "Resend" column'
    ).toBeGreaterThan(0);
    const yes = lines
      .slice(2)
      .map(cells)
      .filter((c) => c[resend]?.toLowerCase() === 'yes')
      .map((c) => /^`([^`]+)`$/.exec(c[0] ?? '')?.[1]);
    expect(yes.sort()).toEqual([...RESENDABLE].sort());
  });
});

describe('dismissedCommandIds', () => {
  const row = (id: number, status: string, args: unknown) => ({
    id,
    at: '2026-12-30T10:00:00Z',
    args,
    host: 'nuc',
    kind: 'command-dismiss',
    status,
    applied_at: '2026-12-30T10:00:00Z',
    note: null
  });

  it('collects the commands of the applied dismissals', () => {
    expect(
      dismissedCommandIds([
        row(10, 'applied', { command: 4 }),
        row(11, 'applied', { command: 6 }),
        row(12, 'refused', { command: 8 }),
        row(13, 'pending', { command: 9 }),
        row(14, 'applied', { command: 'x' }),
        row(15, 'applied', null),
        { ...row(16, 'applied', { command: 3 }), kind: 'merge' }
      ])
    ).toEqual(new Set([4, 6]));
  });
});

describe('applyRetryStates', () => {
  const AT = '2026-12-30T10:00:00Z';
  const NOW = Date.parse('2026-12-30T10:01:00Z');
  const row = (id: number, ticket: string, status: string) => ({
    id,
    at: AT,
    args: { ticket },
    host: 'nuc',
    kind: 'apply-retry',
    status,
    applied_at: status === 'pending' ? null : AT,
    note: status === 'refused' ? 'nothing stopped' : null
  });

  it('reads each ticket`s newest retry', () => {
    const states = applyRetryStates(
      [
        row(1, 'COD-1', 'refused'),
        row(2, 'COD-1', 'pending'),
        row(3, 'COD-2', 'applied')
      ],
      NOW
    );
    expect(states.get('COD-1')).toEqual({ state: 'pending' });
    expect(states.get('COD-2')?.state).toBe('applied');
  });
});
