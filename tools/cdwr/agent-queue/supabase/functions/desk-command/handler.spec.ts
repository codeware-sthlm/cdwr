import {
  STALE_MS,
  createHandler,
  deviceFor,
  parseCommand,
  parseTokens,
  sha256
} from './handler';

const NOW = Date.parse('2026-11-02T10:00:00Z');
const AT = new Date(NOW).toISOString();
const TOKEN = 'mac-token';
const OTHER_TOKEN = 'phone-token';
const GUARD_TOKEN = 'guard-secret';
const BASE = 'https://x.supabase.co/rest/v1';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

type Options = {
  tokens?: string | undefined;
  supabaseUrl?: string | undefined;
  serviceKey?: string | undefined;
  guardToken?: string | undefined;
  /** queue_state rows, or a status to fail the read with */
  queue?: unknown[] | number;
  /** reviews rows, newest first; none by default */
  reviews?: unknown[];
  insert?: number;
  /** desk_abandon, desk_snooze or desk_wake result rows, a status to fail with, or a throw */
  rpc?: unknown[] | number | 'throw';
  activity?: number | 'throw';
  /** chat_events rows a chat-file's draft check finds; one by default */
  drafts?: unknown[];
  /** desk_commands rows of an earlier chat-file for the same draft; none by default */
  filed?: unknown[];
  /** desk_commands rows a command-dismiss finds by id; none by default */
  named?: unknown[];
  /** The first desk_commands insert meets a unique index, as a concurrent chat-file would */
  conflictOnce?: boolean;
  fail?: boolean;
};

const setup = async (options: Options = {}) => {
  const tokens =
    'tokens' in options
      ? options.tokens
      : JSON.stringify({
          mac: await sha256(TOKEN),
          phone: await sha256(OTHER_TOKEN)
        });
  let conflict = options.conflictOnce ?? false;
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async (url, init) => {
      if (options.fail) throw new Error('offline');
      const path = url.slice(BASE.length + 1);
      const method = init.method;
      if (path.startsWith('queue_state?') && method === 'GET') {
        const queue = options.queue ?? [{ at: AT, view: {} }];
        return typeof queue === 'number' ? json([], queue) : json(queue);
      }
      if (path.startsWith('reviews?') && method === 'GET')
        return json(options.reviews ?? []);
      if (path.startsWith('chat_events?') && method === 'GET')
        return json(options.drafts ?? [{ id: 41 }]);
      if (path.startsWith('desk_commands?id=eq.') && method === 'GET')
        return json(options.named ?? []);
      if (path.startsWith('desk_commands?') && method === 'GET')
        return json(options.filed ?? []);
      if (path.startsWith('rpc/desk_') && method === 'POST') {
        if (options.rpc === 'throw') throw new Error('offline');
        const rpc = options.rpc ?? [{ id: 7, status: 'applied', note: null }];
        return typeof rpc === 'number' ? json([], rpc) : json(rpc);
      }
      if (path.startsWith('desk_commands') && method === 'POST' && conflict) {
        conflict = false;
        return json({ code: '23505' }, 409);
      }
      if (path.startsWith('desk_commands') && method === 'POST')
        return options.insert && options.insert >= 400
          ? json({}, options.insert)
          : json([{ id: 7 }], 201);
      if (path.startsWith('activity') && method === 'POST') {
        if (options.activity === 'throw') throw new Error('reset');
        return new Response(null, { status: options.activity ?? 201 });
      }
      return json({}, 404);
    }
  );
  const log = vi.fn();
  const handle = createHandler({
    tokens,
    supabaseUrl:
      'supabaseUrl' in options ? options.supabaseUrl : 'https://x.supabase.co/',
    serviceKey: 'serviceKey' in options ? options.serviceKey : 'service',
    guardToken: 'guardToken' in options ? options.guardToken : GUARD_TOKEN,
    fetch,
    now: () => NOW,
    log
  });
  return { fetch, log, handle };
};

const post = (
  payload: unknown,
  {
    token = TOKEN,
    authorization,
    method = 'POST'
  }: { token?: string; authorization?: string | null; method?: string } = {}
) => {
  const headers = new Headers();
  const auth = authorization === undefined ? `Bearer ${token}` : authorization;
  if (auth !== null) headers.set('Authorization', auth);
  return new Request('https://x.supabase.co/functions/v1/desk-command', {
    method,
    headers,
    body:
      method === 'POST'
        ? typeof payload === 'string'
          ? payload
          : JSON.stringify(payload)
        : undefined
  });
};

const callsTo = (
  fetch: { mock: { calls: [string, RequestInit][] } },
  fragment: string,
  method?: string
) =>
  fetch.mock.calls.filter(
    ([url, init]) =>
      url.includes(fragment) && (method === undefined || init.method === method)
  );

const bodyOf = (call: [string, RequestInit]) =>
  JSON.parse(call[1].body as string) as Record<string, unknown>;

const HEX = 'a'.repeat(64);
const FINDING = 'stale:COD-9:0a1b2c3d';
const GAP = 'COD-9:stale-plan';
const THREAD = '0b6f6c1e-2a3d-4c5e-8f90-1a2b3c4d5e6f';

describe('sha256', () => {
  it('matches the known vector', async () => {
    expect(await sha256('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });
});

describe('parseTokens', () => {
  it('reads a device table and lowercases the hashes', () => {
    expect(
      parseTokens(JSON.stringify({ mac: HEX.toUpperCase(), phone: HEX }))
    ).toEqual({ mac: HEX, phone: HEX });
  });

  it.each([
    ['undefined', undefined],
    ['empty', ''],
    ['not JSON', '{nope'],
    ['an array', JSON.stringify([HEX])],
    ['an empty object', '{}'],
    ['a non-hex hash', JSON.stringify({ mac: 'z'.repeat(64) })],
    ['a short hash', JSON.stringify({ mac: 'abc' })],
    ['a non-string hash', JSON.stringify({ mac: 5 })],
    ['an empty device name', JSON.stringify({ '': HEX })]
  ])('refuses %s', (_name, raw) => {
    expect(parseTokens(raw)).toBeNull();
  });
});

describe('deviceFor', () => {
  const setupTokens = async () => ({
    mac: await sha256('one'),
    phone: await sha256('two'),
    tablet: await sha256('three')
  });

  it('matches the right device among several', async () => {
    const tokens = await setupTokens();
    expect(await deviceFor(tokens, 'Bearer one')).toBe('mac');
    expect(await deviceFor(tokens, 'Bearer two')).toBe('phone');
    expect(await deviceFor(tokens, 'Bearer three')).toBe('tablet');
  });

  it.each([
    ['a missing header', null],
    ['another scheme', 'Basic one'],
    ['a bare token', 'one'],
    ['an empty bearer', 'Bearer '],
    ['a wrong token', 'Bearer nope']
  ])('refuses %s', async (_name, header) => {
    expect(await deviceFor(await setupTokens(), header)).toBeNull();
  });
});

describe('parseCommand', () => {
  it.each(['pause', 'resume', 'run', 'abandon', 'review'])(
    'accepts %s',
    (kind) => {
      expect(parseCommand({ host: 'nuc', kind })).toEqual({
        host: 'nuc',
        kind,
        args: {}
      });
    }
  );

  it('accepts empty args on a kind that takes none', () => {
    expect(parseCommand({ host: 'nuc', kind: 'pause', args: {} })).toEqual({
      host: 'nuc',
      kind: 'pause',
      args: {}
    });
  });

  it('accepts abandon with the session it showed', () => {
    expect(
      parseCommand({ host: 'nuc', kind: 'abandon', args: { session: 's1' } })
    ).toEqual({ host: 'nuc', kind: 'abandon', args: { session: 's1' } });
  });

  it.each([
    ['a number', { session: 5 }],
    ['spaces', { session: 'a b' }],
    ['another key', { session: 's1', value: 1 }]
  ])('refuses abandon with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'abandon', args })).toBe(
      'abandon takes only a session id'
    );
  });

  it('accepts wake with a ticket', () => {
    expect(
      parseCommand({ host: 'nuc', kind: 'wake', args: { ticket: 'COD-718' } })
    ).toEqual({ host: 'nuc', kind: 'wake', args: { ticket: 'COD-718' } });
  });

  it.each([
    ['no args', undefined],
    ['no ticket', {}],
    ['a lowercase ticket', { ticket: 'cod-1' }],
    ['another team', { ticket: 'ENG-1' }],
    ['another key', { ticket: 'COD-1', kind: 'plan' }]
  ])('refuses wake with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'wake', args })).toBe(
      'wake takes only a ticket'
    );
  });

  it.each(['copilot', 'merge', 'rerun'])(
    'accepts %s with a ticket and a PR',
    (kind) => {
      expect(
        parseCommand({
          host: 'nuc',
          kind,
          args: { ticket: 'COD-742', pr: 812 }
        })
      ).toEqual({ host: 'nuc', kind, args: { ticket: 'COD-742', pr: 812 } });
    }
  );

  it.each(['copilot', 'merge', 'rerun'])(
    'refuses %s with a bad payload',
    (kind) => {
      const message = `${kind} takes a ticket and a PR number`;
      for (const args of [
        undefined,
        { ticket: 'COD-1' },
        { pr: 5 },
        { ticket: 'COD-1', pr: 1.5 },
        { ticket: 'COD-1', pr: '5' },
        { ticket: 'COD-1', pr: 0 },
        { ticket: 'COD-1', pr: -3 },
        { ticket: 'COD-1', pr: 1_000_000 },
        { ticket: 'cod-1', pr: 5 },
        { ticket: 'ENG-1', pr: 5 },
        { ticket: 'COD-1', pr: 5, value: 1 }
      ])
        expect(parseCommand({ host: 'nuc', kind, args })).toBe(message);
    }
  );

  it('accepts idea-accept with a ticket', () => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'idea-accept',
        args: { ticket: 'COD-9' }
      })
    ).toEqual({ host: 'nuc', kind: 'idea-accept', args: { ticket: 'COD-9' } });
  });

  it.each([
    undefined,
    {},
    { ticket: 'cod-9' },
    { ticket: 'COD-9', word: 'later' }
  ])('refuses idea-accept with %j', (args) => {
    expect(parseCommand({ host: 'nuc', kind: 'idea-accept', args })).toBe(
      'idea-accept takes only a ticket'
    );
  });

  it.each(['ready', 'later-clear'])('accepts %s with a ticket', (kind) => {
    expect(
      parseCommand({ host: 'nuc', kind, args: { ticket: 'COD-9' } })
    ).toEqual({ host: 'nuc', kind, args: { ticket: 'COD-9' } });
  });

  it.each(['ready', 'later-clear'])('refuses %s with bad args', (kind) => {
    for (const args of [
      undefined,
      {},
      { ticket: 'cod-9' },
      { ticket: 'COD-9', until: '2027-01-05' }
    ])
      expect(parseCommand({ host: 'nuc', kind, args })).toBe(
        `${kind} takes only a ticket`
      );
  });

  it('accepts later with a date, with a null date and with none', () => {
    const updatedAt = '2026-12-20T10:00:00Z';
    const stored = '2026-12-20T10:00:00.000Z';
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'later',
        args: { ticket: 'COD-9', until: '2027-02-28', updatedAt }
      })
    ).toEqual({
      host: 'nuc',
      kind: 'later',
      args: { ticket: 'COD-9', until: '2027-02-28', updatedAt: stored }
    });
    for (const args of [
      { ticket: 'COD-9', until: null, updatedAt },
      { ticket: 'COD-9', updatedAt }
    ])
      expect(parseCommand({ host: 'nuc', kind: 'later', args })).toEqual({
        host: 'nuc',
        kind: 'later',
        args: { ticket: 'COD-9', until: null, updatedAt: stored }
      });
  });

  it.each([
    ['no args', undefined],
    ['no updatedAt', { ticket: 'COD-9', until: '2027-01-05' }],
    ['a bad ticket', { ticket: 'x', updatedAt: '2026-12-20T10:00:00Z' }],
    [
      'a date that is not a day',
      {
        ticket: 'COD-9',
        until: '2027-02-30',
        updatedAt: '2026-12-20T10:00:00Z'
      }
    ],
    [
      'a date with a time',
      {
        ticket: 'COD-9',
        until: '2027-01-05T00:00:00Z',
        updatedAt: '2026-12-20T10:00:00Z'
      }
    ],
    ['a bad updatedAt', { ticket: 'COD-9', updatedAt: 'yesterday' }],
    [
      'an extra key',
      { ticket: 'COD-9', updatedAt: '2026-12-20T10:00:00Z', note: 'x' }
    ]
  ])('refuses later with %s', (_name, args) => {
    expect(String(parseCommand({ host: 'nuc', kind: 'later', args }))).toMatch(
      /^later takes a ticket/
    );
  });

  it('accepts pile add with a trimmed reason and pile remove', () => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'pile',
        args: { op: 'add', ticket: 'COD-9', reason: ' stale ' }
      })
    ).toEqual({
      host: 'nuc',
      kind: 'pile',
      args: { op: 'add', ticket: 'COD-9', reason: 'stale' }
    });
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'pile',
        args: { op: 'remove', ticket: 'COD-9' }
      })
    ).toEqual({
      host: 'nuc',
      kind: 'pile',
      args: { op: 'remove', ticket: 'COD-9' }
    });
  });

  it.each([
    ['no args', undefined],
    ['an unknown op', { op: 'clear', ticket: 'COD-9' }],
    ['a bad ticket', { op: 'add', ticket: 'x', reason: 'r' }],
    ['no reason', { op: 'add', ticket: 'COD-9' }],
    ['a blank reason', { op: 'add', ticket: 'COD-9', reason: '   ' }],
    ['a newline in the reason', { op: 'add', ticket: 'COD-9', reason: 'a\nb' }],
    [
      'a reason of 201 characters',
      { op: 'add', ticket: 'COD-9', reason: 'a'.repeat(201) }
    ],
    ['a reason on remove', { op: 'remove', ticket: 'COD-9', reason: 'r' }]
  ])('refuses pile with %s', (_name, args) => {
    expect(String(parseCommand({ host: 'nuc', kind: 'pile', args }))).toMatch(
      /^pile takes add/
    );
  });

  it('accepts a pile reason of 200 characters', () => {
    const reason = 'a'.repeat(200);
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'pile',
        args: { op: 'add', ticket: 'COD-9', reason }
      })
    ).toMatchObject({ args: { reason } });
  });

  it('accepts dismiss-batch with 1 to 25 unique tickets', () => {
    const items = Array.from({ length: 25 }, (_, i) => ({
      ticket: `COD-${i + 1}`,
      reason: ' r '
    }));
    expect(
      parseCommand({ host: 'nuc', kind: 'dismiss-batch', args: { items } })
    ).toEqual({
      host: 'nuc',
      kind: 'dismiss-batch',
      args: { items: items.map((item) => ({ ...item, reason: 'r' })) }
    });
  });

  it.each([
    ['no args', undefined],
    ['no items', { items: [] }],
    ['items that are not a list', { items: 'COD-9' }],
    [
      '26 items',
      {
        items: Array.from({ length: 26 }, (_, i) => ({
          ticket: `COD-${i + 1}`,
          reason: 'r'
        }))
      }
    ],
    [
      'a repeated ticket',
      {
        items: [
          { ticket: 'COD-9', reason: 'a' },
          { ticket: 'COD-9', reason: 'b' }
        ]
      }
    ],
    ['a bad ticket', { items: [{ ticket: 'x', reason: 'r' }] }],
    ['a blank reason', { items: [{ ticket: 'COD-9', reason: ' ' }] }],
    ['a newline in a reason', { items: [{ ticket: 'COD-9', reason: 'a\nb' }] }],
    [
      'a reason of 201 characters',
      { items: [{ ticket: 'COD-9', reason: 'a'.repeat(201) }] }
    ],
    ['an extra item key', { items: [{ ticket: 'COD-9', reason: 'r', x: 1 }] }],
    ['an extra key', { items: [{ ticket: 'COD-9', reason: 'r' }], note: 'x' }]
  ])('refuses dismiss-batch with %s', (_name, args) => {
    expect(
      String(parseCommand({ host: 'nuc', kind: 'dismiss-batch', args }))
    ).toMatch(/^dismiss-batch takes 1 to 25 items/);
  });

  it('accepts chat-file with a thread and an event', () => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'chat-file',
        args: { thread: THREAD, event: 41 }
      })
    ).toEqual({
      host: 'nuc',
      kind: 'chat-file',
      args: { thread: THREAD, event: 41 }
    });
  });

  it.each([
    undefined,
    {},
    { thread: THREAD },
    { event: 41 },
    { thread: 'not-a-uuid', event: 41 },
    { thread: THREAD.toUpperCase(), event: 41 },
    { thread: THREAD, event: 0 },
    { thread: THREAD, event: 1.5 },
    { thread: THREAD, event: '41' },
    { thread: THREAD, event: 41, draft: { title: 'x' } }
  ])('refuses chat-file with %j', (args) => {
    expect(parseCommand({ host: 'nuc', kind: 'chat-file', args })).toBe(
      'chat-file takes a thread id and a ticket-draft event id'
    );
  });

  it('accepts chat-edit with a thread and an event', () => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'chat-edit',
        args: { thread: THREAD, event: 41 }
      })
    ).toEqual({
      host: 'nuc',
      kind: 'chat-edit',
      args: { thread: THREAD, event: 41 }
    });
  });

  it.each([
    undefined,
    {},
    { thread: THREAD },
    { event: 41 },
    { thread: 'not-a-uuid', event: 41 },
    { thread: THREAD, event: 0 },
    { thread: THREAD, event: '41' },
    { thread: THREAD, event: 41, after: 'x' }
  ])('refuses chat-edit with %j', (args) => {
    expect(parseCommand({ host: 'nuc', kind: 'chat-edit', args })).toBe(
      'chat-edit takes a thread id and a ticket-edit event id'
    );
  });

  it.each(['not worth it', 'wrong direction', 'later', 'already decided'])(
    'accepts idea-decline with the word %s',
    (word) => {
      expect(
        parseCommand({
          host: 'nuc',
          kind: 'idea-decline',
          args: { ticket: 'COD-9', word }
        })
      ).toEqual({
        host: 'nuc',
        kind: 'idea-decline',
        args: { ticket: 'COD-9', word }
      });
    }
  );

  it.each([
    undefined,
    { ticket: 'COD-9' },
    { word: 'later' },
    { ticket: 'COD-9', word: 'Later' },
    { ticket: 'COD-9', word: 'meh' },
    { ticket: 'ENG-9', word: 'later' },
    { ticket: 'COD-9', word: 'later', note: 'x' }
  ])('refuses idea-decline with %j', (args) => {
    expect(parseCommand({ host: 'nuc', kind: 'idea-decline', args })).toBe(
      'idea-decline takes a ticket and a word: not worth it, wrong direction, later, already decided'
    );
  });

  it.each(['expected', "won't fix", 'not a bug'])(
    'accepts sentry-dismiss with the reason %s',
    (reason) => {
      expect(
        parseCommand({
          host: 'nuc',
          kind: 'sentry-dismiss',
          args: { ticket: 'COD-9', reason }
        })
      ).toEqual({
        host: 'nuc',
        kind: 'sentry-dismiss',
        args: { ticket: 'COD-9', reason }
      });
    }
  );

  it.each([
    undefined,
    { ticket: 'COD-9' },
    { reason: 'expected' },
    { ticket: 'COD-9', reason: 'Expected' },
    { ticket: 'COD-9', reason: 'meh' },
    { ticket: 'ENG-9', reason: 'expected' },
    { ticket: 'COD-9', reason: 'expected', note: 'x' }
  ])('refuses sentry-dismiss with %j', (args) => {
    expect(parseCommand({ host: 'nuc', kind: 'sentry-dismiss', args })).toBe(
      "sentry-dismiss takes a ticket and a reason: expected, won't fix, not a bug"
    );
  });

  it('accepts apply-retry with a ticket', () => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'apply-retry',
        args: { ticket: 'COD-9' }
      })
    ).toEqual({ host: 'nuc', kind: 'apply-retry', args: { ticket: 'COD-9' } });
  });

  it.each([
    undefined,
    {},
    { ticket: 'ENG-9' },
    { ticket: 9 },
    { ticket: 'COD-9', item: 'x' }
  ])('refuses apply-retry with %j', (args) => {
    expect(parseCommand({ host: 'nuc', kind: 'apply-retry', args })).toBe(
      'apply-retry takes a ticket'
    );
  });

  it('accepts command-dismiss with a command id', () => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'command-dismiss',
        args: { command: 12 }
      })
    ).toEqual({ host: 'nuc', kind: 'command-dismiss', args: { command: 12 } });
  });

  it.each([
    undefined,
    {},
    { command: 0 },
    { command: -3 },
    { command: 1.5 },
    { command: '12' },
    { command: 2 ** 53 },
    { command: 12, ticket: 'COD-9' }
  ])('refuses command-dismiss with %j', (args) => {
    expect(parseCommand({ host: 'nuc', kind: 'command-dismiss', args })).toBe(
      'command-dismiss takes a command id'
    );
  });

  it('accepts restart with a sha, a null sha or no sha key', () => {
    const base = { tenant: 'acme', app: 'cdwr-cms-acme' };
    for (const [args, sha] of [
      [{ ...base, sha: 'abc1234' }, 'abc1234'],
      [{ ...base, sha: null }, null],
      [base, null]
    ] as const)
      expect(parseCommand({ host: 'nuc', kind: 'restart', args })).toEqual({
        host: 'nuc',
        kind: 'restart',
        args: { ...base, sha }
      });
  });

  it('refuses restart with a bad payload', () => {
    const message = 'restart takes a tenant, a cms app and a sha or null';
    const ok = { tenant: 'acme', app: 'cdwr-cms-acme', sha: null };
    for (const args of [
      undefined,
      { ...ok, app: 'cdwr-web-x' },
      { ...ok, app: 'cdwr-cms-' },
      { ...ok, tenant: 'Acme' },
      { ...ok, sha: 'abc12' },
      { ...ok, sha: 'ABC1234' },
      { ...ok, sha: 'a'.repeat(41) },
      { ...ok, sha: 5 },
      { ...ok, extra: 1 }
    ])
      expect(parseCommand({ host: 'nuc', kind: 'restart', args })).toBe(
        message
      );
  });

  it("accepts rollback of the tenant's cms or headless app", () => {
    for (const [app, sha] of [
      ['cdwr-cms-acme', 'abc1234'],
      ['cdwr-headless-acme', null]
    ] as const)
      expect(
        parseCommand({
          host: 'nuc',
          kind: 'rollback',
          args: { tenant: 'acme', app, sha }
        })
      ).toEqual({
        host: 'nuc',
        kind: 'rollback',
        args: { tenant: 'acme', app, sha }
      });
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'rollback',
        args: { tenant: 'acme', app: 'cdwr-cms-acme' }
      })
    ).toEqual({
      host: 'nuc',
      kind: 'rollback',
      args: { tenant: 'acme', app: 'cdwr-cms-acme', sha: null }
    });
  });

  it('refuses rollback with a bad payload', () => {
    const message =
      "rollback takes a tenant, the tenant's cms or headless app and a sha or null";
    const ok = { tenant: 'acme', app: 'cdwr-cms-acme', sha: null };
    for (const args of [
      undefined,
      { ...ok, app: 'cdwr-cms' },
      { ...ok, app: 'cdwr-cms-other' },
      { ...ok, app: 'cdwr-web-acme' },
      { ...ok, app: 'cdwr-headless-acme-pr-12' },
      { ...ok, tenant: 'Acme' },
      { ...ok, sha: 'abc12' },
      { ...ok, sha: 5 },
      { ...ok, extra: 1 }
    ])
      expect(parseCommand({ host: 'nuc', kind: 'rollback', args })).toBe(
        message
      );
  });

  it('accepts gate open and close', () => {
    for (const action of ['open', 'close'])
      expect(
        parseCommand({
          host: 'nuc',
          kind: 'gate',
          args: { tenant: 'acme', action }
        })
      ).toEqual({
        host: 'nuc',
        kind: 'gate',
        args: { tenant: 'acme', action }
      });
  });

  it('refuses gate with a bad payload, a password included', () => {
    const message = 'gate takes a tenant and open or close';
    for (const args of [
      undefined,
      { tenant: 'acme' },
      { tenant: 'acme', action: 'toggle' },
      { tenant: 'Acme', action: 'open' },
      { tenant: 'acme', action: 'open', password: 'secret' }
    ])
      expect(parseCommand({ host: 'nuc', kind: 'gate', args })).toBe(message);
  });

  it('accepts snooze and normalises the gate time', () => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'snooze',
        args: {
          ticket: 'COD-1',
          kind: 'hand-offs',
          eventAt: '2026-11-04T09:00:00+01:00'
        }
      })
    ).toEqual({
      host: 'nuc',
      kind: 'snooze',
      args: {
        ticket: 'COD-1',
        kind: 'hand-offs',
        eventAt: '2026-11-04T08:00:00.000Z'
      }
    });
  });

  it.each([
    ['a null gate time', { ticket: 'COD-1', kind: 'idea', eventAt: null }],
    ['no gate time', { ticket: 'COD-1', kind: 'idea' }]
  ])('accepts snooze with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'snooze', args })).toEqual({
      host: 'nuc',
      kind: 'snooze',
      args: { ticket: 'COD-1', kind: 'idea', eventAt: null }
    });
  });

  it('accepts snooze on a sentry card', () => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'snooze',
        args: {
          ticket: 'COD-1',
          kind: 'sentry',
          eventAt: '2026-12-31T10:00:00Z'
        }
      })
    ).toEqual({
      host: 'nuc',
      kind: 'snooze',
      args: {
        ticket: 'COD-1',
        kind: 'sentry',
        eventAt: '2026-12-31T10:00:00.000Z'
      }
    });
  });

  it.each([
    ['no args', undefined],
    ['no ticket', { kind: 'plan' }],
    ['a bad ticket', { ticket: 'COD-x', kind: 'plan' }],
    ['no row kind', { ticket: 'COD-1' }],
    ['an unknown row kind', { ticket: 'COD-1', kind: 'pause' }],
    ['a date only', { ticket: 'COD-1', kind: 'plan', eventAt: '2026-11-04' }],
    ['a number', { ticket: 'COD-1', kind: 'plan', eventAt: 5 }],
    [
      'an impossible time',
      { ticket: 'COD-1', kind: 'plan', eventAt: '2026-13-40T99:00:00Z' }
    ],
    ['another key', { ticket: 'COD-1', kind: 'plan', session: 's1' }]
  ])('refuses snooze with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'snooze', args })).toBe(
      'snooze takes a ticket, a row kind and a gate time or null'
    );
  });

  it.each([
    ['a level only', { level: 'urgent' }, { level: 'urgent', muteUntil: null }],
    [
      'a null mute',
      { level: 'all', muteUntil: null },
      { level: 'all', muteUntil: null }
    ],
    [
      'a future mute, normalised',
      { level: 'action', muteUntil: '2999-01-01T12:00+02:00' },
      { level: 'action', muteUntil: '2999-01-01T10:00:00.000Z' }
    ]
  ])('accepts notify with %s', (_name, args, expected) => {
    expect(parseCommand({ host: 'nuc', kind: 'notify', args })).toEqual({
      host: 'nuc',
      kind: 'notify',
      args: expected
    });
  });

  it.each([
    ['no args', undefined],
    ['no level', {}],
    ['an unknown level', { level: 'loud' }],
    ['another key', { level: 'all', value: 1 }],
    ['a date only', { level: 'all', muteUntil: '2999-01-01' }],
    ['a number', { level: 'all', muteUntil: 5 }],
    ['a past time', { level: 'all', muteUntil: '2020-01-01T00:00:00Z' }]
  ])('refuses notify with %s', (_name, args) => {
    expect(typeof parseCommand({ host: 'nuc', kind: 'notify', args })).toBe(
      'string'
    );
  });

  it('refuses a notify level with the message', () => {
    expect(
      parseCommand({ host: 'nuc', kind: 'notify', args: { level: 'x' } })
    ).toBe('notify takes a level: urgent, action or all');
  });

  it('accepts dismiss with a finding and trims the note', () => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'dismiss',
        args: { finding: FINDING, note: '  not a problem  ' }
      })
    ).toEqual({
      host: 'nuc',
      kind: 'dismiss',
      args: { finding: FINDING, note: 'not a problem' }
    });
  });

  it.each([
    ['no note', { finding: FINDING }],
    ['a null note', { finding: FINDING, note: null }],
    ['a blank note', { finding: FINDING, note: '   ' }]
  ])('accepts dismiss with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'dismiss', args })).toEqual({
      host: 'nuc',
      kind: 'dismiss',
      args: { finding: FINDING, note: null }
    });
  });

  it('accepts refine-accept with a proposal id', () => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'refine-accept',
        args: { finding: FINDING }
      })
    ).toEqual({
      host: 'nuc',
      kind: 'refine-accept',
      args: { finding: FINDING }
    });
  });

  it.each([
    [
      'a flow finding, which names no ticket',
      { finding: 'flow-plans:flow:0a1b2c3d' }
    ],
    ['a malformed id', { finding: 'stale:COD-9' }],
    ['a ticket of ten digits', { finding: 'stale:COD-1234567890:0a1b2c3d' }],
    ['a note', { finding: FINDING, note: 'x' }],
    ['no finding', {}]
  ])('refuses refine-accept with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'refine-accept', args })).toBe(
      'refine-accept takes a refinement proposal id'
    );
  });

  it('accepts dismiss with a flow finding', () => {
    const finding = 'flow-plans:flow:0a1b2c3d';
    expect(
      parseCommand({ host: 'nuc', kind: 'dismiss', args: { finding } })
    ).toEqual({ host: 'nuc', kind: 'dismiss', args: { finding, note: null } });
  });

  it('accepts a note of 200 characters', () => {
    const note = 'a'.repeat(200);
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'dismiss',
        args: { finding: FINDING, note }
      })
    ).toMatchObject({ args: { note } });
  });

  it.each([
    ['no args', undefined],
    ['no finding', {}],
    ['an uppercase finding', { finding: 'Stale:COD-1:0a1b2c3d' }],
    ['a short hash', { finding: 'stale:COD-1:0a1b2c' }],
    ['a non-hex hash', { finding: 'stale:COD-1:0a1b2c3g' }],
    ['no ticket', { finding: 'stale:0a1b2c3d' }],
    ['another word for the ticket', { finding: 'stale:flows:0a1b2c3d' }],
    ['a note too long', { finding: FINDING, note: 'a'.repeat(201) }],
    ['a note that is not text', { finding: FINDING, note: 5 }],
    ['another key', { finding: FINDING, ticket: 'COD-1' }]
  ])('refuses dismiss with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'dismiss', args })).toBe(
      'dismiss takes a finding id and a note of at most 200 characters'
    );
  });

  it('accepts gap-dismiss with a gap and trims the note', () => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'gap-dismiss',
        args: { gap: GAP, note: '  known  ' }
      })
    ).toEqual({
      host: 'nuc',
      kind: 'gap-dismiss',
      args: { gap: GAP, note: 'known' }
    });
  });

  it.each([
    ['no note', { gap: GAP }],
    ['a null note', { gap: GAP, note: null }],
    ['a blank note', { gap: GAP, note: '   ' }]
  ])('accepts gap-dismiss with %s as a null note', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'gap-dismiss', args })).toEqual({
      host: 'nuc',
      kind: 'gap-dismiss',
      args: { gap: GAP, note: null }
    });
  });

  it('accepts a gap-dismiss note of 200 characters', () => {
    const note = 'a'.repeat(200);
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'gap-dismiss',
        args: { gap: GAP, note }
      })
    ).toMatchObject({ args: { note } });
  });

  it.each([
    ['no args', undefined],
    ['no gap', {}],
    ['no ticket', { gap: 'stale-plan' }],
    ['an uppercase kind', { gap: 'COD-9:Stale' }],
    ['a lowercase ticket', { gap: 'cod-9:stale' }],
    ['no kind', { gap: 'COD-9:' }],
    ['a kind too long', { gap: `COD-9:${'a'.repeat(61)}` }],
    ['a note too long', { gap: GAP, note: 'a'.repeat(201) }],
    ['a note with a newline', { gap: GAP, note: 'one\ntwo' }],
    ['a note with a carriage return', { gap: GAP, note: 'one\rtwo' }],
    ['a note that is not text', { gap: GAP, note: 5 }],
    ['another key', { gap: GAP, ticket: 'COD-9' }]
  ])('refuses gap-dismiss with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'gap-dismiss', args })).toBe(
      'gap-dismiss takes a gap id and a note of at most 200 characters'
    );
  });

  it('accepts gap-restore with a gap', () => {
    expect(
      parseCommand({ host: 'nuc', kind: 'gap-restore', args: { gap: GAP } })
    ).toEqual({ host: 'nuc', kind: 'gap-restore', args: { gap: GAP } });
  });

  it.each([
    ['no args', undefined],
    ['no gap', {}],
    ['a bad gap', { gap: 'COD-9' }],
    ['a gap that is not text', { gap: 9 }],
    ['a note', { gap: GAP, note: 'x' }]
  ])('refuses gap-restore with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'gap-restore', args })).toBe(
      'gap-restore takes only a gap id'
    );
  });

  it('accepts seen with the activity key and a past time, as UTC', () => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'seen',
        args: { key: 'activity', at: '2026-11-02T10:00:00+01:00' }
      })
    ).toEqual({
      host: 'nuc',
      kind: 'seen',
      args: { key: 'activity', at: '2026-11-02T09:00:00.000Z' }
    });
  });

  it('accepts a seen time up to a minute ahead of the clock', () => {
    const at = new Date(Date.now() + 30_000).toISOString();
    expect(
      parseCommand({ host: 'nuc', kind: 'seen', args: { key: 'activity', at } })
    ).toMatchObject({ args: { key: 'activity', at } });
  });

  it.each([
    ['no args', undefined],
    ['no time', { key: 'activity' }],
    ['no key', { at: '2026-11-02T09:00:00Z' }],
    ['another key', { key: 'queue', at: '2026-11-02T09:00:00Z' }],
    ['a time that is not ISO', { key: 'activity', at: 'yesterday' }],
    ['a time that is not text', { key: 'activity', at: 5 }],
    [
      'a time far ahead',
      {
        key: 'activity',
        at: new Date(Date.now() + 5 * 60_000).toISOString()
      }
    ],
    ['an extra key', { key: 'activity', at: '2026-11-02T09:00:00Z', x: 1 }]
  ])('refuses seen with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'seen', args })).toBe(
      'seen takes a mark key and a time no later than now'
    );
  });

  it('accepts drop with a ticket and an item, trimming both and the note', () => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'drop',
        args: { ticket: 'COD-9', item: '  Rotate the key  ', note: '  done  ' }
      })
    ).toEqual({
      host: 'nuc',
      kind: 'drop',
      args: { ticket: 'COD-9', item: 'Rotate the key', note: 'done' }
    });
  });

  it.each([
    ['no note', {}],
    ['a null note', { note: null }],
    ['a blank note', { note: '   ' }]
  ])('accepts drop with %s', (_name, extra) => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'drop',
        args: { ticket: 'COD-9', item: 'Rotate the key', ...extra }
      })
    ).toEqual({
      host: 'nuc',
      kind: 'drop',
      args: { ticket: 'COD-9', item: 'Rotate the key', note: null }
    });
  });

  it('accepts a drop item of 500 characters', () => {
    const item = 'a'.repeat(500);
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'drop',
        args: { ticket: 'COD-9', item }
      })
    ).toMatchObject({ args: { item } });
  });

  it.each([
    ['no args', undefined],
    ['no ticket', { item: 'x' }],
    ['a bad ticket', { ticket: 'cod-9', item: 'x' }],
    ['no item', { ticket: 'COD-9' }],
    ['an item that is not text', { ticket: 'COD-9', item: 5 }],
    ['an empty item', { ticket: 'COD-9', item: '   ' }],
    ['an item with a newline', { ticket: 'COD-9', item: 'a\nb' }],
    ['an item with a carriage return', { ticket: 'COD-9', item: 'a\rb' }],
    ['an item too long', { ticket: 'COD-9', item: 'a'.repeat(501) }],
    ['a note too long', { ticket: 'COD-9', item: 'x', note: 'a'.repeat(201) }],
    ['a note that is not text', { ticket: 'COD-9', item: 'x', note: 5 }],
    ['another key', { ticket: 'COD-9', item: 'x', pr: 1 }]
  ])('refuses drop with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'drop', args })).toBe(
      "drop takes a ticket, an item's text and a note of at most 200 characters"
    );
  });

  it('accepts done with a ticket and an item, trimming the item', () => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'done',
        args: {
          ticket: 'COD-9',
          item: '  Rotate the key  ',
          section: 'handoff'
        }
      })
    ).toEqual({
      host: 'nuc',
      kind: 'done',
      args: { ticket: 'COD-9', item: 'Rotate the key', section: 'handoff' }
    });
  });

  it('accepts a done item of 500 characters', () => {
    const item = 'a'.repeat(500);
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'done',
        args: { ticket: 'COD-9', item, section: 'before' }
      })
    ).toMatchObject({ args: { item, section: 'before' } });
  });

  it.each([
    ['no args', undefined],
    ['no ticket', { item: 'x', section: 'handoff' }],
    ['a bad ticket', { ticket: 'cod-9', item: 'x', section: 'handoff' }],
    ['no item', { ticket: 'COD-9', section: 'handoff' }],
    [
      'an item that is not text',
      { ticket: 'COD-9', item: 5, section: 'handoff' }
    ],
    ['an empty item', { ticket: 'COD-9', item: '   ', section: 'handoff' }],
    [
      'an item with a newline',
      { ticket: 'COD-9', item: 'a\nb', section: 'handoff' }
    ],
    [
      'an item with a carriage return',
      { ticket: 'COD-9', item: 'a\rb', section: 'handoff' }
    ],
    [
      'an item too long',
      { ticket: 'COD-9', item: 'a'.repeat(501), section: 'handoff' }
    ],
    ['no section', { ticket: 'COD-9', item: 'x' }],
    ['an unknown section', { ticket: 'COD-9', item: 'x', section: 'apply' }],
    ['a section that is not text', { ticket: 'COD-9', item: 'x', section: 1 }],
    ['a note', { ticket: 'COD-9', item: 'x', section: 'handoff', note: 'why' }],
    ['another key', { ticket: 'COD-9', item: 'x', section: 'handoff', pr: 1 }]
  ])('refuses done with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'done', args })).toBe(
      "done takes a ticket, an item's text and its section"
    );
  });

  it.each([
    [
      { op: 'hold-add', glob: 'libs/**', reason: '  keep it  ' },
      { op: 'hold-add', glob: 'libs/**', reason: 'keep it' }
    ],
    [
      { op: 'hold-remove', glob: '.github/**' },
      { op: 'hold-remove', glob: '.github/**' }
    ],
    [
      { op: 'area', area: 'cms', level: 'hold' },
      { op: 'area', area: 'cms', level: 'hold' }
    ],
    [
      { op: 'area', area: 'headless', level: 'self-merge' },
      { op: 'area', area: 'headless', level: 'self-merge' }
    ]
  ])('accepts guard %j', (args, expected) => {
    expect(parseCommand({ host: 'nuc', kind: 'guard', args })).toEqual({
      host: 'nuc',
      kind: 'guard',
      args: expected
    });
  });

  it.each([
    ['no args', undefined],
    ['an unknown op', { op: 'hold-clear', glob: 'a/**' }],
    ['no op', { glob: 'a/**', reason: 'x' }],
    ['a glob with a space', { op: 'hold-add', glob: 'a b', reason: 'x' }],
    [
      'a glob with a leading slash',
      { op: 'hold-add', glob: '/a', reason: 'x' }
    ],
    ['a glob with a hash', { op: 'hold-add', glob: 'a#b', reason: 'x' }],
    ['an empty glob', { op: 'hold-remove', glob: '' }],
    ['a glob too long', { op: 'hold-remove', glob: 'a'.repeat(201) }],
    ['a glob that is not text', { op: 'hold-remove', glob: 5 }],
    ['no reason', { op: 'hold-add', glob: 'a/**' }],
    ['an empty reason', { op: 'hold-add', glob: 'a/**', reason: '   ' }],
    [
      'a reason too long',
      { op: 'hold-add', glob: 'a/**', reason: 'a'.repeat(201) }
    ],
    [
      'a reason with a control character',
      { op: 'hold-add', glob: 'a/**', reason: 'a\nb' }
    ],
    ['a reason that is not text', { op: 'hold-add', glob: 'a/**', reason: 5 }],
    ['a reason on hold-remove', { op: 'hold-remove', glob: 'a', reason: 'x' }],
    ['an unknown area', { op: 'area', area: 'infra', level: 'hold' }],
    ['an unknown level', { op: 'area', area: 'cms', level: 'open' }],
    ['no level', { op: 'area', area: 'cms' }]
  ])('refuses guard with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'guard', args })).toBe(
      'guard takes hold-add with a glob and a reason, hold-remove with a glob, or area with an area and a level'
    );
  });

  it('accepts guard-decline with a suggestion id', () => {
    expect(
      parseCommand({ host: 'nuc', kind: 'guard-decline', args: { id: 12 } })
    ).toEqual({ host: 'nuc', kind: 'guard-decline', args: { id: 12 } });
  });

  it.each([
    ['no args', undefined],
    ['no id', {}],
    ['a zero id', { id: 0 }],
    ['a negative id', { id: -3 }],
    ['a fractional id', { id: 1.5 }],
    ['an id as text', { id: '12' }],
    ['another key', { id: 12, area: 'cms' }]
  ])('refuses guard-decline with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'guard-decline', args })).toBe(
      'guard-decline takes only a suggestion id'
    );
  });

  it('accepts triage with a Sentry short id', () => {
    expect(
      parseCommand({ host: 'nuc', kind: 'triage', args: { shortId: 'CMS-2Z' } })
    ).toEqual({ host: 'nuc', kind: 'triage', args: { shortId: 'CMS-2Z' } });
  });

  it.each([
    ['no args', undefined],
    ['no short id', {}],
    ['a lower-case id', { shortId: 'cms-2z' }],
    ['an id with a space', { shortId: 'CMS 2Z' }],
    ['an id with a shell character', { shortId: 'CMS-2Z;rm' }],
    ['an id starting with a digit', { shortId: '2Z' }],
    ['an id of 65 characters', { shortId: `C${'A'.repeat(64)}` }],
    ['an id as a number', { shortId: 12 }],
    ['another key', { shortId: 'CMS-2Z', ticket: 'COD-1' }]
  ])('refuses triage with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'triage', args })).toBe(
      'triage takes only a Sentry short id'
    );
  });

  it('accepts a guard reason of 200 characters', () => {
    const reason = 'a'.repeat(200);
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'guard',
        args: { op: 'hold-add', glob: 'a/**', reason }
      })
    ).toMatchObject({ args: { reason } });
  });

  it('refuses args on a kind that takes none', () => {
    expect(
      parseCommand({ host: 'nuc', kind: 'pause', args: { value: 1 } })
    ).toBe('pause takes no args');
  });

  it.each([
    ['limit', 1],
    ['limit', 20]
  ])('accepts %s %s', (kind, value) => {
    expect(parseCommand({ host: 'nuc', kind, args: { value } })).toEqual({
      host: 'nuc',
      kind,
      args: { value }
    });
  });

  it.each([
    ['limit', 0],
    ['limit', 21],
    ['limit', 1.5],
    ['limit', '3'],
    ['limit', null],
    ['limit', Number.NaN]
  ])('refuses %s %j', (kind, value) => {
    expect(typeof parseCommand({ host: 'nuc', kind, args: { value } })).toBe(
      'string'
    );
  });

  it.each([
    ['no args', undefined],
    ['no value', {}],
    ['args that are not an object', 3]
  ])('refuses a limit with %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'limit', args })).toBe(
      'limit takes a value from 1 to 20'
    );
  });

  it.each(['cap', 'chat-cap'])('refuses %s as retired', (kind) => {
    expect(parseCommand({ host: 'nuc', kind, args: { value: 20 } })).toBe(
      "retired: the plan's windows hold launches now"
    );
  });

  it.each([
    [10, 10],
    [80, 95],
    [100, 100]
  ])('accepts a plan-hold of %s and %s', (background, work) => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'plan-hold',
        args: { background, work }
      })
    ).toEqual({ host: 'nuc', kind: 'plan-hold', args: { background, work } });
  });

  it.each([
    ['below the range', { background: 9, work: 95 }],
    ['above the range', { background: 80, work: 101 }],
    ['not whole', { background: 80.5, work: 95 }],
    ['not numbers', { background: '80', work: 95 }],
    ['missing a value', { background: 80 }],
    ['without args', undefined],
    ['with an extra key', { background: 80, work: 95, extra: 1 }]
  ])('refuses a plan-hold %s', (_name, args) => {
    expect(parseCommand({ host: 'nuc', kind: 'plan-hold', args })).toBe(
      'plan-hold takes background and work from 10 to 100'
    );
  });

  it('refuses a plan-hold whose background is above its work', () => {
    expect(
      parseCommand({
        host: 'nuc',
        kind: 'plan-hold',
        args: { background: 96, work: 95 }
      })
    ).toBe('plan-hold takes background at most work');
  });

  it.each([
    ['empty', ''],
    ['with spaces', 'a b'],
    ['with a slash', 'a/b'],
    ['too long', 'a'.repeat(65)],
    ['not a string', 5]
  ])('refuses a host that is %s', (_name, host) => {
    expect(parseCommand({ host, kind: 'pause' })).toBe('Bad host');
  });

  it('accepts a host of 64 characters', () => {
    expect(typeof parseCommand({ host: 'a'.repeat(64), kind: 'pause' })).toBe(
      'object'
    );
  });

  it.each([['reboot'], [5], [undefined]])('refuses kind %j', (kind) => {
    expect(parseCommand({ host: 'nuc', kind })).toBe('Bad kind');
  });

  it.each([
    ['a string', 'x'],
    ['null', null],
    ['an array', []]
  ])('refuses %s as the payload', (_name, payload) => {
    expect(parseCommand(payload)).toBe('Not an object');
  });
});

describe('createHandler', () => {
  const session = (state: string) => [
    { at: AT, view: { session: { state, id: 's1', ticket: 'COD-1' } } }
  ];
  const KNOWN = session('alive');
  const stale = (ms: number) => [
    { at: new Date(NOW - ms).toISOString(), view: {} }
  ];

  it('answers OPTIONS with CORS headers', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(post(null, { method: 'OPTIONS' }));
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain(
      'authorization'
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses GET', async () => {
    const { handle } = await setup();
    expect((await handle(post(null, { method: 'GET' }))).status).toBe(405);
  });

  it.each([
    ['no tokens', { tokens: undefined }],
    ['tokens that are not JSON', { tokens: '{nope' }],
    ['no url', { supabaseUrl: undefined }],
    ['no key', { serviceKey: undefined }]
  ])('answers 500 with %s', async (_name, options) => {
    const { handle, fetch, log } = await setup(options);
    const res = await handle(post({ host: 'nuc', kind: 'pause' }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Not configured' });
    expect(log).toHaveBeenCalledWith({ event: 'not configured' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a bad token before reading anything', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(
      post({ host: 'nuc', kind: 'pause' }, { token: 'nope' })
    );
    expect(res.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a body that is not JSON', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(post('{nope'));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Not JSON' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a malformed command with the message', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(post({ host: 'nuc', kind: 'reboot' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Bad kind' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stores a pending command for a known host and writes no activity', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(
      post({ host: 'nuc', kind: 'limit', args: { value: 3 } })
    );
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ id: 7, status: 'pending', note: null });

    const [read] = callsTo(fetch, 'queue_state');
    expect(read[0]).toBe(`${BASE}/queue_state?host=eq.nuc&select=at,view`);
    expect((read[1].headers as Record<string, string>)['apikey']).toBe(
      'service'
    );
    expect(read[1].headers as Record<string, string>).not.toHaveProperty(
      'Authorization'
    );

    const [insert] = callsTo(fetch, 'desk_commands');
    expect(insert[0]).toBe(`${BASE}/desk_commands?select=id`);
    expect(insert[1].method).toBe('POST');
    expect(bodyOf(insert)).toEqual({
      host: 'nuc',
      kind: 'limit',
      args: { value: 3 },
      at: AT,
      actor: 'mac',
      status: 'pending',
      applied_at: null,
      note: null
    });
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
  });

  it('stores a pending notify command with the mute normalised', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(
      post({
        host: 'nuc',
        kind: 'notify',
        args: { level: 'action', muteUntil: '2999-01-01T12:00:00Z' }
      })
    );
    expect(res.status).toBe(202);
    expect(bodyOf(callsTo(fetch, 'desk_commands')[0])).toMatchObject({
      kind: 'notify',
      args: { level: 'action', muteUntil: '2999-01-01T12:00:00.000Z' },
      status: 'pending'
    });
  });

  it('refuses a command for a host nothing reports from, and logs activity', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(post({ host: 'ghost', kind: 'pause' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'no scheduler reports from ghost'
    });

    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toMatchObject({
      status: 'refused',
      note: 'no scheduler reports from ghost',
      applied_at: null
    });
    const [activity] = callsTo(fetch, 'activity');
    expect(activity[0]).toBe(`${BASE}/activity?on_conflict=event_id`);
    expect(bodyOf(activity)).toEqual({
      event_id: 'desk:7',
      at: AT,
      ticket: null,
      actor: 'human',
      change:
        'pause refused from the desk (mac): no scheduler reports from ghost',
      host: 'ghost'
    });
  });

  it.each([
    ['no row', []],
    ['a row exactly STALE_MS old', stale(STALE_MS), true],
    ['a row STALE_MS + 1 old', stale(STALE_MS + 1)],
    ['a row with a non-string at', [{ at: 5, view: {} }]]
  ])('treats a host with %s', async (_name, queue, known = false) => {
    const { handle } = await setup({ queue });
    const res = await handle(post({ host: 'nuc', kind: 'pause' }));
    expect(await res.json()).toEqual(
      known
        ? { id: 7, status: 'pending', note: null }
        : { id: 7, status: 'refused', note: 'no scheduler reports from nuc' }
    );
  });

  it.each([['alive'], ['waiting']])(
    'abandons a %s session and records it as applied',
    async (state) => {
      const { handle, fetch } = await setup({ queue: session(state) });
      const res = await handle(post({ host: 'nuc', kind: 'abandon' }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        id: 7,
        status: 'applied',
        note: null
      });

      expect(
        fetch.mock.calls.map(
          ([url, init]) =>
            `${init.method} ${url.slice(BASE.length + 1).split('?')[0]}`
        )
      ).toEqual(['GET queue_state', 'POST rpc/desk_abandon', 'POST activity']);
      expect(callsTo(fetch, 'desk_commands', 'POST')).toHaveLength(0);
      const [rpc] = callsTo(fetch, 'rpc/desk_abandon', 'POST');
      expect(rpc[0]).toBe(`${BASE}/rpc/desk_abandon`);
      expect(bodyOf(rpc)).toEqual({
        p_host: 'nuc',
        p_actor: 'mac',
        p_at: AT,
        p_session: 's1'
      });
      expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
        event_id: 'desk:7',
        ticket: 'COD-1',
        actor: 'human',
        host: 'nuc',
        change: 'abandoned COD-1 on nuc from the desk (mac)'
      });
    }
  );

  it.each([
    ['the snapshot has no session', [{ at: AT, view: {} }]],
    ['the session is not open', session('ended')]
  ])('passes no session to the RPC when %s', async (_name, queue) => {
    const { handle, fetch } = await setup({
      queue,
      rpc: [{ id: 7, status: 'refused', note: 'no open session to abandon' }]
    });
    const res = await handle(post({ host: 'nuc', kind: 'abandon' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'no open session to abandon'
    });
    expect(bodyOf(callsTo(fetch, 'rpc/desk_abandon')[0])).toEqual({
      p_host: 'nuc',
      p_actor: 'mac',
      p_at: AT,
      p_session: null
    });
    expect(callsTo(fetch, 'desk_commands', 'POST')).toHaveLength(0);
    expect(callsTo(fetch, 'activity')).toHaveLength(1);
  });

  it('answers refused when the RPC finds the session already ended', async () => {
    const { handle, fetch } = await setup({
      queue: KNOWN,
      rpc: [{ id: 7, status: 'refused', note: 'no open session to abandon' }]
    });
    const res = await handle(post({ host: 'nuc', kind: 'abandon' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'no open session to abandon'
    });
    expect(bodyOf(callsTo(fetch, 'rpc/desk_abandon')[0])).toMatchObject({
      p_session: 's1'
    });
    expect(callsTo(fetch, 'activity')).toHaveLength(1);
  });

  it('abandons on a host whose queue_state is past STALE_MS', async () => {
    const { handle, fetch } = await setup({
      queue: [
        {
          at: new Date(NOW - STALE_MS - 60_000).toISOString(),
          view: { session: { state: 'alive', id: 's1', ticket: 'COD-1' } }
        }
      ]
    });
    const res = await handle(post({ host: 'nuc', kind: 'abandon' }));
    expect(await res.json()).toEqual({ id: 7, status: 'applied', note: null });
    expect(bodyOf(callsTo(fetch, 'rpc/desk_abandon')[0])).toMatchObject({
      p_session: 's1'
    });
  });

  it('abandons when the session is the one the desk showed', async () => {
    const { handle, fetch } = await setup({ queue: KNOWN });
    const res = await handle(
      post({ host: 'nuc', kind: 'abandon', args: { session: 's1' } })
    );
    expect(await res.json()).toEqual({ id: 7, status: 'applied', note: null });
    expect(callsTo(fetch, 'rpc/desk_abandon')).toHaveLength(1);
  });

  it('refuses abandon when the host names another session, with no RPC', async () => {
    const { handle, fetch } = await setup({ queue: KNOWN });
    const res = await handle(
      post({ host: 'nuc', kind: 'abandon', args: { session: 's0' } })
    );
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'the session changed; check the host again'
    });
    expect(callsTo(fetch, 'rpc/desk_abandon')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toMatchObject({
      kind: 'abandon',
      args: { session: 's0' },
      status: 'refused'
    });
  });

  it('refuses abandon on an unknown host with a plain insert, no RPC', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(post({ host: 'ghost', kind: 'abandon' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'no scheduler reports from ghost'
    });
    expect(callsTo(fetch, 'rpc/desk_abandon')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toMatchObject({
      kind: 'abandon',
      status: 'refused',
      note: 'no scheduler reports from ghost'
    });
  });

  it.each([
    ['a failing RPC', 500],
    ['a throwing RPC', 'throw' as const],
    ['an empty RPC result', []],
    ['an RPC row without an id', [{}]]
  ])('answers 500 on %s and writes no activity', async (_name, rpc) => {
    const { handle, fetch, log } = await setup({ queue: KNOWN, rpc });
    const res = await handle(post({ host: 'nuc', kind: 'abandon' }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Write failed' });
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'write failed' })
    );
  });

  const SNOOZE = {
    host: 'nuc',
    kind: 'snooze',
    args: { ticket: 'COD-9', kind: 'plan', eventAt: AT }
  };

  it('snoozes through desk_snooze without reading the host, and logs activity', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(post(SNOOZE));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 7, status: 'applied', note: null });

    expect(
      fetch.mock.calls.map(
        ([url, init]) =>
          `${init.method} ${url.slice(BASE.length + 1).split('?')[0]}`
      )
    ).toEqual(['POST rpc/desk_snooze', 'POST activity']);
    expect(bodyOf(callsTo(fetch, 'rpc/desk_snooze')[0])).toEqual({
      p_host: 'nuc',
      p_actor: 'mac',
      p_at: AT,
      p_ticket: 'COD-9',
      p_kind: 'plan',
      p_event_at: AT
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toEqual({
      event_id: 'desk:7',
      at: AT,
      ticket: 'COD-9',
      actor: 'human',
      change: 'snoozed COD-9 from the desk (mac)',
      host: 'nuc'
    });
  });

  it('wakes through desk_wake and logs activity', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(
      post({ host: 'nuc', kind: 'wake', args: { ticket: 'COD-9' } })
    );
    expect(await res.json()).toEqual({ id: 7, status: 'applied', note: null });
    expect(callsTo(fetch, 'queue_state')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'rpc/desk_wake')[0])).toEqual({
      p_host: 'nuc',
      p_actor: 'mac',
      p_at: AT,
      p_ticket: 'COD-9'
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
      ticket: 'COD-9',
      change: 'woke COD-9 from the desk (mac)'
    });
  });

  it('answers refused when there is nothing to wake', async () => {
    const { handle, fetch } = await setup({
      rpc: [{ id: 7, status: 'refused', note: 'not snoozed' }]
    });
    const res = await handle(
      post({ host: 'nuc', kind: 'wake', args: { ticket: 'COD-9' } })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'not snoozed'
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
      ticket: 'COD-9',
      change: 'wake refused from the desk (mac): not snoozed'
    });
  });

  it('sets a card aside through desk_later without reading the host, and logs activity', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(
      post({
        host: 'nuc',
        kind: 'later',
        args: {
          ticket: 'COD-9',
          until: '2027-01-05',
          updatedAt: '2026-12-20T10:00:00Z'
        }
      })
    );
    expect(await res.json()).toEqual({ id: 7, status: 'applied', note: null });
    expect(callsTo(fetch, 'queue_state')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'rpc/desk_later')[0])).toEqual({
      p_host: 'nuc',
      p_actor: 'mac',
      p_at: AT,
      p_ticket: 'COD-9',
      p_until: '2027-01-05',
      p_updated_at: '2026-12-20T10:00:00.000Z'
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
      ticket: 'COD-9',
      change: 'set COD-9 aside until 2027-01-05 from the desk (mac)'
    });
  });

  it('passes a null until to desk_later', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    await handle(
      post({
        host: 'nuc',
        kind: 'later',
        args: { ticket: 'COD-9', updatedAt: '2026-12-20T10:00:00Z' }
      })
    );
    expect(bodyOf(callsTo(fetch, 'rpc/desk_later')[0])).toMatchObject({
      p_until: null
    });
  });

  it('brings a card back through desk_later_clear', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(
      post({ host: 'nuc', kind: 'later-clear', args: { ticket: 'COD-9' } })
    );
    expect(await res.json()).toEqual({ id: 7, status: 'applied', note: null });
    expect(bodyOf(callsTo(fetch, 'rpc/desk_later_clear')[0])).toEqual({
      p_host: 'nuc',
      p_actor: 'mac',
      p_at: AT,
      p_ticket: 'COD-9'
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
      change: 'brought COD-9 back from the desk (mac)'
    });
  });

  it('adds to and removes from the dismiss pile through the pile RPCs', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    await handle(
      post({
        host: 'nuc',
        kind: 'pile',
        args: { op: 'add', ticket: 'COD-9', reason: ' superseded ' }
      })
    );
    expect(bodyOf(callsTo(fetch, 'rpc/desk_pile_add')[0])).toEqual({
      p_host: 'nuc',
      p_actor: 'mac',
      p_at: AT,
      p_ticket: 'COD-9',
      p_reason: 'superseded'
    });
    await handle(
      post({
        host: 'nuc',
        kind: 'pile',
        args: { op: 'remove', ticket: 'COD-9' }
      })
    );
    expect(bodyOf(callsTo(fetch, 'rpc/desk_pile_remove')[0])).toEqual({
      p_host: 'nuc',
      p_actor: 'mac',
      p_at: AT,
      p_ticket: 'COD-9'
    });
    expect(
      callsTo(fetch, 'activity').map((call) => bodyOf(call)['change'])
    ).toEqual([
      'put COD-9 on the dismiss pile from the desk (mac)',
      'took COD-9 off the dismiss pile from the desk (mac)'
    ]);
  });

  it('stores a ready pending for a known host, with no RPC and no activity', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(
      post({ host: 'nuc', kind: 'ready', args: { ticket: 'COD-9' } })
    );
    expect(res.status).toBe(202);
    expect(callsTo(fetch, 'rpc/')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toMatchObject({
      kind: 'ready',
      args: { ticket: 'COD-9' },
      status: 'pending'
    });
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
  });

  it('stores a dismiss-batch pending for a known host, with no RPC and no activity', async () => {
    const { handle, fetch } = await setup();
    const items = [
      { ticket: 'COD-9', reason: 'superseded' },
      { ticket: 'COD-10', reason: 'done on main' }
    ];
    const res = await handle(
      post({ host: 'nuc', kind: 'dismiss-batch', args: { items } })
    );
    expect(res.status).toBe(202);
    expect(callsTo(fetch, 'rpc/')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toMatchObject({
      kind: 'dismiss-batch',
      args: { items },
      status: 'pending'
    });
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
  });

  const MERGE = {
    host: 'nuc',
    kind: 'merge',
    args: { ticket: 'COD-9', pr: 812 }
  };

  it('stores a merge pending for a known host, with no RPC and no activity', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(post(MERGE));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ id: 7, status: 'pending', note: null });
    expect(callsTo(fetch, 'rpc/')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toEqual({
      host: 'nuc',
      kind: 'merge',
      args: { ticket: 'COD-9', pr: 812 },
      at: AT,
      actor: 'mac',
      status: 'pending',
      applied_at: null,
      note: null
    });
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
  });

  it('stores a rerun pending with its ticket and PR, with no RPC and no activity', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(post({ ...MERGE, kind: 'rerun' }));
    expect(res.status).toBe(202);
    expect(callsTo(fetch, 'rpc/')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toMatchObject({
      kind: 'rerun',
      args: { ticket: 'COD-9', pr: 812 },
      status: 'pending'
    });
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
  });

  it('refuses a rerun with a bad ticket or PR', async () => {
    const { handle, fetch } = await setup();
    for (const args of [
      { ticket: 'cod-9', pr: 812 },
      { ticket: 'COD-9', pr: 0 }
    ]) {
      const res = await handle(post({ host: 'nuc', kind: 'rerun', args }));
      expect(res.status).toBe(400);
    }
    expect(callsTo(fetch, 'desk_commands', 'POST')).toHaveLength(0);
  });

  it('stores an idea-decline pending for a known host, with no RPC and no activity', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(
      post({
        host: 'nuc',
        kind: 'idea-decline',
        args: { ticket: 'COD-9', word: 'later' }
      })
    );
    expect(res.status).toBe(202);
    expect(callsTo(fetch, 'rpc/')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toMatchObject({
      kind: 'idea-decline',
      args: { ticket: 'COD-9', word: 'later' },
      status: 'pending'
    });
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
  });

  it('stores a sentry-dismiss pending for a known host, with no RPC and no activity', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(
      post({
        host: 'nuc',
        kind: 'sentry-dismiss',
        args: { ticket: 'COD-9', reason: 'expected' }
      })
    );
    expect(res.status).toBe(202);
    expect(callsTo(fetch, 'rpc/')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toMatchObject({
      kind: 'sentry-dismiss',
      args: { ticket: 'COD-9', reason: 'expected' },
      status: 'pending'
    });
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
  });

  it('stores an apply-retry pending for a known host, with no RPC and no activity', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(
      post({ host: 'nuc', kind: 'apply-retry', args: { ticket: 'COD-9' } })
    );
    expect(res.status).toBe(202);
    expect(callsTo(fetch, 'rpc/')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toMatchObject({
      kind: 'apply-retry',
      args: { ticket: 'COD-9' },
      status: 'pending'
    });
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
  });

  it('refuses an apply-retry for a host no scheduler reports from', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(
      post({ host: 'nuc', kind: 'apply-retry', args: { ticket: 'COD-9' } })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'no scheduler reports from nuc'
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
      ticket: 'COD-9'
    });
  });

  const DISMISS = {
    host: 'nuc',
    kind: 'command-dismiss',
    args: { command: 12 }
  };

  it('applies a command-dismiss of a refused command on the same host', async () => {
    const { handle, fetch } = await setup({
      queue: [],
      named: [
        {
          id: 12,
          host: 'nuc',
          status: 'refused',
          kind: 'apply-retry',
          args: { ticket: 'COD-9' }
        }
      ]
    });
    const res = await handle(post(DISMISS));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 7, status: 'applied', note: null });
    expect(callsTo(fetch, 'queue_state')).toHaveLength(0);
    expect(callsTo(fetch, 'rpc/')).toHaveLength(0);
    expect(callsTo(fetch, 'desk_commands', 'GET')[0][0]).toBe(
      `${BASE}/desk_commands?id=eq.12&select=id,host,status,kind,args`
    );
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toEqual({
      ...DISMISS,
      at: AT,
      actor: 'mac',
      status: 'applied',
      applied_at: AT,
      note: null
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
      event_id: 'desk:7',
      ticket: 'COD-9',
      change: 'dismissal of refused command 12 from the desk (mac)'
    });
  });

  it.each([
    ['a missing row', [], 'no command 12'],
    [
      'another host',
      [{ id: 12, host: 'pi', status: 'refused', kind: 'run', args: {} }],
      'command 12 is on pi'
    ],
    [
      'a row that is not refused',
      [{ id: 12, host: 'nuc', status: 'pending', kind: 'run', args: {} }],
      'command 12 is not refused'
    ]
  ])('refuses a command-dismiss naming %s', async (_name, named, note) => {
    const { handle, fetch } = await setup({ named });
    const res = await handle(post(DISMISS));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 7, status: 'refused', note });
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toMatchObject({
      status: 'refused',
      applied_at: null,
      note
    });
  });

  const CHAT_FILE = {
    host: 'nuc',
    kind: 'chat-file',
    args: { thread: THREAD, event: 41 }
  };

  it('stores a chat-file pending when its event is a ticket draft in the thread', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(post(CHAT_FILE));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ id: 7, status: 'pending', note: null });
    const [check] = callsTo(fetch, 'chat_events', 'GET');
    expect(check[0]).toBe(
      `${BASE}/chat_events?select=id&id=eq.41&thread=eq.${THREAD}&kind=eq.ticket-draft`
    );
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toEqual({
      ...CHAT_FILE,
      at: AT,
      actor: 'mac',
      status: 'pending',
      applied_at: null,
      note: null
    });
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
  });

  it('refuses a chat-file whose event is no ticket draft in the thread', async () => {
    const { handle, fetch } = await setup({ drafts: [] });
    const res = await handle(post(CHAT_FILE));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'no ticket draft 41 in that thread'
    });
    expect(bodyOf(callsTo(fetch, 'activity', 'POST')[0])).toMatchObject({
      event_id: 'desk:7',
      ticket: null,
      change:
        'chat-file refused from the desk (mac): no ticket draft 41 in that thread'
    });
  });

  it('refuses a chat-file whose draft is already sent or pending', async () => {
    const { handle, fetch } = await setup({ filed: [{ id: 6 }] });
    const res = await handle(post(CHAT_FILE));
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'ticket draft 41 is already sent'
    });
    const [check] = callsTo(fetch, 'desk_commands?', 'GET');
    expect(check[0]).toBe(
      `${BASE}/desk_commands?select=id&kind=eq.chat-file&status=in.(pending,applied)&args->>event=eq.41&limit=1`
    );
  });

  it('stores a chat-file refused when a concurrent press wins the unique index', async () => {
    const { handle, fetch } = await setup({ conflictOnce: true });
    const res = await handle(post(CHAT_FILE));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'ticket draft 41 is already sent'
    });
    const inserts = callsTo(fetch, 'desk_commands?select=id', 'POST');
    expect(inserts.map((call) => bodyOf(call)['status'])).toEqual([
      'pending',
      'refused'
    ]);
  });

  const CHAT_EDIT = {
    host: 'nuc',
    kind: 'chat-edit',
    args: { thread: THREAD, event: 41 }
  };

  it('stores a chat-edit pending when its event is a ticket edit in the thread', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(post(CHAT_EDIT));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ id: 7, status: 'pending', note: null });
    const [check] = callsTo(fetch, 'chat_events', 'GET');
    expect(check[0]).toBe(
      `${BASE}/chat_events?select=id&id=eq.41&thread=eq.${THREAD}&kind=eq.ticket-edit`
    );
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toEqual({
      ...CHAT_EDIT,
      at: AT,
      actor: 'mac',
      status: 'pending',
      applied_at: null,
      note: null
    });
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
  });

  it('refuses a chat-edit whose event is no ticket edit in the thread', async () => {
    const { handle, fetch } = await setup({ drafts: [] });
    const res = await handle(post(CHAT_EDIT));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'no ticket edit 41 in that thread'
    });
    expect(bodyOf(callsTo(fetch, 'activity', 'POST')[0])).toMatchObject({
      event_id: 'desk:7',
      ticket: null,
      change:
        'chat-edit refused from the desk (mac): no ticket edit 41 in that thread'
    });
  });

  it('refuses a chat-edit whose edit is already sent or pending', async () => {
    const { handle, fetch } = await setup({ filed: [{ id: 6 }] });
    const res = await handle(post(CHAT_EDIT));
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'ticket edit 41 is already sent'
    });
    const [check] = callsTo(fetch, 'desk_commands?', 'GET');
    expect(check[0]).toBe(
      `${BASE}/desk_commands?select=id&kind=eq.chat-edit&status=in.(pending,applied)&args->>event=eq.41&limit=1`
    );
  });

  it('stores a chat-edit refused when a concurrent press wins the unique index', async () => {
    const { handle, fetch } = await setup({ conflictOnce: true });
    const res = await handle(post(CHAT_EDIT));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'ticket edit 41 is already sent'
    });
    const inserts = callsTo(fetch, 'desk_commands?select=id', 'POST');
    expect(inserts.map((call) => bodyOf(call)['status'])).toEqual([
      'pending',
      'refused'
    ]);
  });

  it('refuses a chat-edit for a host nothing reports from, without reading the edit', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(post(CHAT_EDIT));
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'no scheduler reports from nuc'
    });
    expect(callsTo(fetch, 'chat_events')).toHaveLength(0);
  });

  it('fails a write that meets a unique index for any other kind', async () => {
    const { handle } = await setup({ conflictOnce: true });
    const res = await handle(post(MERGE));
    expect(res.status).toBe(500);
  });

  it('refuses a chat-file for a host nothing reports from, without reading the draft', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(post(CHAT_FILE));
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'no scheduler reports from nuc'
    });
    expect(callsTo(fetch, 'chat_events')).toHaveLength(0);
  });

  it('stores a drop pending for a known host, with no RPC and no activity', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(
      post({
        host: 'nuc',
        kind: 'drop',
        args: { ticket: 'COD-9', item: 'Rotate the key', note: null }
      })
    );
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ id: 7, status: 'pending', note: null });
    expect(callsTo(fetch, 'rpc/')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toEqual({
      host: 'nuc',
      kind: 'drop',
      args: { ticket: 'COD-9', item: 'Rotate the key', note: null },
      at: AT,
      actor: 'mac',
      status: 'pending',
      applied_at: null,
      note: null
    });
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
  });

  it('stores a done pending for a known host, with no RPC and no activity', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(
      post({
        host: 'nuc',
        kind: 'done',
        args: { ticket: 'COD-9', item: 'Rotate the key', section: 'before' }
      })
    );
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ id: 7, status: 'pending', note: null });
    expect(callsTo(fetch, 'rpc/')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toEqual({
      host: 'nuc',
      kind: 'done',
      args: { ticket: 'COD-9', item: 'Rotate the key', section: 'before' },
      at: AT,
      actor: 'mac',
      status: 'pending',
      applied_at: null,
      note: null
    });
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
  });

  it('refuses a merge for a host nothing reports from, naming the ticket', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(post(MERGE));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'no scheduler reports from nuc'
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
      ticket: 'COD-9',
      change: 'merge refused from the desk (mac): no scheduler reports from nuc'
    });
  });

  it.each([
    [
      { op: 'hold-add', glob: 'libs/**', reason: 'keep it' },
      { glob: 'libs/**', reason: 'keep it' },
      'hold added on libs/** from the desk (mac)'
    ],
    [
      { op: 'hold-remove', glob: 'libs/**' },
      { glob: 'libs/**' },
      'hold removed from libs/** from the desk (mac)'
    ],
    [
      { op: 'area', area: 'cms', level: 'hold' },
      { area: 'cms', level: 'hold' },
      'cms area set to hold from the desk (mac)'
    ]
  ])(
    'applies guard %j through desk_guard with the token, without the op',
    async (args, pArgs, change) => {
      const { handle, fetch, log } = await setup({ queue: [] });
      const res = await handle(post({ host: 'nuc', kind: 'guard', args }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        id: 7,
        status: 'applied',
        note: null
      });
      const [call] = callsTo(fetch, 'rpc/desk_guard', 'POST');
      expect(bodyOf(call)).toEqual({
        p_token: GUARD_TOKEN,
        p_host: 'nuc',
        p_actor: 'mac',
        p_at: AT,
        p_op: args.op,
        p_args: pArgs
      });
      expect(callsTo(fetch, 'desk_commands', 'POST')).toHaveLength(0);
      expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
        ticket: null,
        change
      });
      expect(JSON.stringify(log.mock.calls)).not.toContain(GUARD_TOKEN);
      expect(
        JSON.stringify(bodyOf(callsTo(fetch, 'activity')[0]))
      ).not.toContain(GUARD_TOKEN);
    }
  );

  it('answers a guard the function refused, with its note', async () => {
    const { handle, fetch } = await setup({
      rpc: [{ id: 7, status: 'refused', note: 'bad token' }]
    });
    const res = await handle(
      post({
        host: 'nuc',
        kind: 'guard',
        args: { op: 'hold-remove', glob: 'libs/**' }
      })
    );
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'bad token'
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
      change: 'guard refused from the desk (mac): bad token'
    });
  });

  it('declines a guard suggestion through desk_guard_decline, without a token', async () => {
    const { handle, fetch } = await setup({ queue: [], guardToken: undefined });
    const res = await handle(
      post({ host: 'nuc', kind: 'guard-decline', args: { id: 12 } })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 7, status: 'applied', note: null });
    const [call] = callsTo(fetch, 'rpc/desk_guard_decline', 'POST');
    expect(bodyOf(call)).toEqual({
      p_host: 'nuc',
      p_actor: 'mac',
      p_at: AT,
      p_id: 12
    });
    expect(callsTo(fetch, 'queue_state')).toHaveLength(0);
    expect(callsTo(fetch, 'desk_commands', 'POST')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
      ticket: null,
      change: 'guard suggestion 12 declined from the desk (mac)'
    });
  });

  it('answers a guard-decline the function refused, with its note', async () => {
    const { handle, fetch } = await setup({
      rpc: [{ id: 7, status: 'refused', note: 'no open suggestion to decline' }]
    });
    const res = await handle(
      post({ host: 'nuc', kind: 'guard-decline', args: { id: 12 } })
    );
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'no open suggestion to decline'
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
      change:
        'guard-decline refused from the desk (mac): no open suggestion to decline'
    });
  });

  it('stores a guard refused without a guard token, with no RPC', async () => {
    const { handle, fetch } = await setup({ guardToken: undefined });
    const res = await handle(
      post({
        host: 'nuc',
        kind: 'guard',
        args: { op: 'area', area: 'cms', level: 'hold' }
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'guard writes are not set up'
    });
    expect(callsTo(fetch, 'rpc/')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toEqual({
      host: 'nuc',
      kind: 'guard',
      args: { op: 'area', area: 'cms', level: 'hold' },
      at: AT,
      actor: 'mac',
      status: 'refused',
      applied_at: null,
      note: 'guard writes are not set up'
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
      change: 'guard refused from the desk (mac): guard writes are not set up'
    });
  });

  it.each([
    [
      'restart',
      { tenant: 'acme', app: 'cdwr-cms-acme', sha: null },
      'restart of cdwr-cms-acme asked from the desk (mac)'
    ],
    [
      'rollback',
      { tenant: 'acme', app: 'cdwr-headless-acme', sha: 'abc1234' },
      'rollback of cdwr-headless-acme asked from the desk (mac)'
    ],
    [
      'gate',
      { tenant: 'acme', action: 'open' },
      'gate open for acme asked from the desk (mac)'
    ]
  ] as [string, Record<string, unknown>, string][])(
    'stores %s pending for a known host',
    async (kind, args) => {
      const { handle, fetch } = await setup();
      const res = await handle(post({ host: 'nuc', kind, args }));
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({
        id: 7,
        status: 'pending',
        note: null
      });
      expect(callsTo(fetch, 'rpc/')).toHaveLength(0);
      expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toMatchObject({
        host: 'nuc',
        kind,
        args,
        status: 'pending'
      });
      expect(callsTo(fetch, 'activity')).toHaveLength(0);
    }
  );

  it.each([
    [
      'restart',
      { tenant: 'acme', app: 'cdwr-cms-acme', sha: 'abc1234' },
      'restart refused from the desk (mac): no scheduler reports from nuc'
    ],
    [
      'rollback',
      { tenant: 'acme', app: 'cdwr-cms-acme', sha: null },
      'rollback refused from the desk (mac): no scheduler reports from nuc'
    ],
    [
      'gate',
      { tenant: 'acme', action: 'close' },
      'gate refused from the desk (mac): no scheduler reports from nuc'
    ]
  ] as [string, Record<string, unknown>, string][])(
    'refuses %s for a host nothing reports from',
    async (kind, args, change) => {
      const { handle, fetch } = await setup({ queue: [] });
      const res = await handle(post({ host: 'nuc', kind, args }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        id: 7,
        status: 'refused',
        note: 'no scheduler reports from nuc'
      });
      expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
        ticket: null,
        change
      });
    }
  );

  it('stores a review pending for a known host, with no RPC and no activity', async () => {
    const { handle, fetch } = await setup();
    const res = await handle(post({ host: 'nuc', kind: 'review' }));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ id: 7, status: 'pending', note: null });
    expect(callsTo(fetch, 'rpc/')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'desk_commands', 'POST')[0])).toMatchObject({
      host: 'nuc',
      kind: 'review',
      args: {},
      status: 'pending'
    });
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
  });

  it('refuses a review when one ran less than an hour ago', async () => {
    const { handle, fetch } = await setup({
      reviews: [{ at: '2026-11-02T09:30:00Z' }]
    });
    const res = await handle(post({ host: 'nuc', kind: 'review' }));
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'a review ran at 09:30 UTC'
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
      change: 'review refused from the desk (mac): a review ran at 09:30 UTC'
    });
  });

  it('stores a review when the newest one is over an hour old', async () => {
    const { handle } = await setup({
      reviews: [{ at: '2026-11-02T08:59:00Z' }]
    });
    const res = await handle(post({ host: 'nuc', kind: 'review' }));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ id: 7, status: 'pending', note: null });
  });

  it('refuses a review for a host nothing reports from', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(post({ host: 'ghost', kind: 'review' }));
    expect(await res.json()).toEqual({
      id: 7,
      status: 'refused',
      note: 'no scheduler reports from ghost'
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
      change:
        'review refused from the desk (mac): no scheduler reports from ghost'
    });
  });

  it('dismisses through desk_dismiss without reading the host, and logs activity', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(
      post({
        host: 'nuc',
        kind: 'dismiss',
        args: { finding: FINDING, note: ' fine ' }
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 7, status: 'applied', note: null });

    expect(
      fetch.mock.calls.map(
        ([url, init]) =>
          `${init.method} ${url.slice(BASE.length + 1).split('?')[0]}`
      )
    ).toEqual(['POST rpc/desk_dismiss', 'POST activity']);
    expect(bodyOf(callsTo(fetch, 'rpc/desk_dismiss')[0])).toEqual({
      p_host: 'nuc',
      p_actor: 'mac',
      p_at: AT,
      p_finding: FINDING,
      p_note: 'fine'
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toEqual({
      event_id: 'desk:7',
      at: AT,
      ticket: 'COD-9',
      actor: 'human',
      change: `dismissed ${FINDING} from the desk (mac)`,
      host: 'nuc'
    });
  });

  it('accepts a proposal through desk_refine_accept without reading the host, and logs activity', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(
      post({ host: 'nuc', kind: 'refine-accept', args: { finding: FINDING } })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 7, status: 'applied', note: null });

    expect(
      fetch.mock.calls.map(
        ([url, init]) =>
          `${init.method} ${url.slice(BASE.length + 1).split('?')[0]}`
      )
    ).toEqual(['POST rpc/desk_refine_accept', 'POST activity']);
    expect(bodyOf(callsTo(fetch, 'rpc/desk_refine_accept')[0])).toEqual({
      p_host: 'nuc',
      p_actor: 'mac',
      p_at: AT,
      p_finding: FINDING
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toEqual({
      event_id: 'desk:7',
      at: AT,
      ticket: 'COD-9',
      actor: 'human',
      change: `accepted ${FINDING} from the desk (mac)`,
      host: 'nuc'
    });
  });

  it('answers 202 and logs no activity when desk_refine_accept leaves a proposal pending', async () => {
    const { handle, fetch } = await setup({
      queue: [],
      rpc: [{ id: 7, status: 'pending', note: null }]
    });
    const res = await handle(
      post({ host: 'nuc', kind: 'refine-accept', args: { finding: FINDING } })
    );
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ id: 7, status: 'pending', note: null });
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
  });

  it.each(['no such proposal', 'already applied'])(
    'logs a refused desk_refine_accept (%s) as activity',
    async (note) => {
      const { handle, fetch } = await setup({
        queue: [],
        rpc: [{ id: 7, status: 'refused', note }]
      });
      const res = await handle(
        post({ host: 'nuc', kind: 'refine-accept', args: { finding: FINDING } })
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ id: 7, status: 'refused', note });
      expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
        change: `refine-accept refused from the desk (mac): ${note}`
      });
    }
  );

  it('passes a null note to desk_dismiss when there is none', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    await handle(
      post({ host: 'nuc', kind: 'dismiss', args: { finding: FINDING } })
    );
    expect(bodyOf(callsTo(fetch, 'rpc/desk_dismiss')[0])).toMatchObject({
      p_note: null
    });
  });

  it('dismisses a gap through desk_gap_dismiss without reading the host, and logs activity', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(
      post({
        host: 'nuc',
        kind: 'gap-dismiss',
        args: { gap: GAP, note: ' known ' }
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 7, status: 'applied', note: null });
    expect(
      fetch.mock.calls.map(
        ([url, init]) =>
          `${init.method} ${url.slice(BASE.length + 1).split('?')[0]}`
      )
    ).toEqual(['POST rpc/desk_gap_dismiss', 'POST activity']);
    expect(callsTo(fetch, 'queue_state')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'rpc/desk_gap_dismiss')[0])).toEqual({
      p_host: 'nuc',
      p_actor: 'mac',
      p_at: AT,
      p_gap: GAP,
      p_note: 'known'
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toEqual({
      event_id: 'desk:7',
      at: AT,
      ticket: 'COD-9',
      actor: 'human',
      change: `dismissed gap ${GAP} from the desk (mac)`,
      host: 'nuc'
    });
  });

  it('passes a null note to desk_gap_dismiss when there is none', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    await handle(
      post({ host: 'nuc', kind: 'gap-dismiss', args: { gap: GAP } })
    );
    expect(bodyOf(callsTo(fetch, 'rpc/desk_gap_dismiss')[0])).toMatchObject({
      p_note: null
    });
  });

  it('restores a gap through desk_gap_restore without reading the host, and logs activity', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(
      post({ host: 'nuc', kind: 'gap-restore', args: { gap: GAP } })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 7, status: 'applied', note: null });
    expect(
      fetch.mock.calls.map(
        ([url, init]) =>
          `${init.method} ${url.slice(BASE.length + 1).split('?')[0]}`
      )
    ).toEqual(['POST rpc/desk_gap_restore', 'POST activity']);
    expect(callsTo(fetch, 'queue_state')).toHaveLength(0);
    expect(bodyOf(callsTo(fetch, 'rpc/desk_gap_restore')[0])).toEqual({
      p_host: 'nuc',
      p_actor: 'mac',
      p_at: AT,
      p_gap: GAP
    });
    expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
      ticket: 'COD-9',
      change: `restored gap ${GAP} from the desk (mac)`
    });
  });

  it.each(['gap-dismiss', 'gap-restore'])(
    'answers a %s the function refused, with its note',
    async (kind) => {
      const { handle, fetch } = await setup({
        rpc: [{ id: 7, status: 'refused', note: 'no such gap' }]
      });
      const res = await handle(post({ host: 'nuc', kind, args: { gap: GAP } }));
      expect(await res.json()).toEqual({
        id: 7,
        status: 'refused',
        note: 'no such gap'
      });
      expect(bodyOf(callsTo(fetch, 'activity')[0])).toMatchObject({
        change: `${kind} refused from the desk (mac): no such gap`
      });
    }
  );

  it('moves a mark through desk_seen without reading the host, and logs no activity', async () => {
    const { handle, fetch } = await setup({ queue: [] });
    const res = await handle(
      post({
        host: 'nuc',
        kind: 'seen',
        args: { key: 'activity', at: '2026-11-02T09:00:00Z' }
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 7, status: 'applied', note: null });
    expect(
      fetch.mock.calls.map(
        ([url, init]) =>
          `${init.method} ${url.slice(BASE.length + 1).split('?')[0]}`
      )
    ).toEqual(['POST rpc/desk_seen']);
    expect(bodyOf(callsTo(fetch, 'rpc/desk_seen')[0])).toEqual({
      p_host: 'nuc',
      p_actor: 'mac',
      p_at: AT,
      p_key: 'activity',
      p_mark: '2026-11-02T09:00:00.000Z'
    });
  });

  it('answers 500 when desk_snooze fails, with no activity', async () => {
    const { handle, fetch } = await setup({ rpc: 500 });
    const res = await handle(post(SNOOZE));
    expect(res.status).toBe(500);
    expect(callsTo(fetch, 'activity')).toHaveLength(0);
  });

  it.each([
    ['a failing queue_state read', { queue: 500 }],
    ['a failing insert', { queue: [], insert: 500 }],
    ['fetch throwing', { fail: true }]
  ])('answers 500 on %s', async (_name, options) => {
    const { handle, log } = await setup(options);
    const res = await handle(post({ host: 'nuc', kind: 'abandon' }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Write failed' });
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'write failed' })
    );
  });

  it('still succeeds when the activity upsert fails, and logs it', async () => {
    const { handle, log } = await setup({ queue: [], activity: 500 });
    const res = await handle(post({ host: 'ghost', kind: 'pause' }));
    expect(res.status).toBe(200);
    expect(log).toHaveBeenCalledWith({
      event: 'activity failed',
      status: 500,
      id: 7
    });
  });

  it('still succeeds when the activity upsert throws, and logs it', async () => {
    const { handle, log } = await setup({ queue: [], activity: 'throw' });
    const res = await handle(post({ host: 'ghost', kind: 'pause' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: 7, status: 'refused' });
    expect(log).toHaveBeenCalledWith({
      event: 'activity failed',
      reason: 'reset',
      id: 7
    });
  });
});
