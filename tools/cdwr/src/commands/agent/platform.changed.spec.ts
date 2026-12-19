import {
  type RowNow,
  type StoredChanged,
  readStored,
  rowsNow,
  trackChanges
} from './platform.changed';

const T0 = '2026-12-06T10:00:00.000Z';
const T1 = '2026-12-06T10:10:00.000Z';
const T2 = '2026-12-06T10:20:00.000Z';

const row = (over: Partial<RowNow> = {}): RowNow => ({
  key: 'acme',
  status: 'ok',
  problems: [],
  failing: false,
  ...over
});

const stored = (
  value: 'ok' | 'warn' | 'down' | 'off',
  at: string,
  problems: Record<string, string> = {}
): StoredChanged => ({ acme: { status: at, value, problems } });

describe('trackChanges', () => {
  it.each([
    [
      'a status that flips',
      stored('ok', T0),
      row({ status: 'down', problems: ['acme:down:app'] }),
      { status: T1, problems: { 'acme:down:app': T1 } }
    ],
    [
      'a status that holds',
      stored('ok', T0),
      row(),
      { status: T0, problems: {} }
    ],
    [
      'a problem that persists',
      stored('warn', T0, { 'acme:behind:app': T0 }),
      row({ status: 'warn', problems: ['acme:behind:app'] }),
      { status: T0, problems: { 'acme:behind:app': T0 } }
    ],
    [
      'a second problem that appears while the first persists',
      stored('warn', T0, { 'acme:behind:app': T0 }),
      row({
        status: 'down',
        problems: ['acme:behind:app', 'acme:down:app']
      }),
      {
        status: T1,
        problems: { 'acme:behind:app': T0, 'acme:down:app': T1 }
      }
    ],
    [
      'a problem that clears',
      stored('warn', T0, { 'acme:behind:app': T0 }),
      row(),
      { status: T1, problems: {} }
    ],
    [
      'a time that does not parse',
      stored('ok', 'soon'),
      row(),
      { status: T1, problems: {} }
    ],
    [
      'a stored row from before the status value was kept',
      { acme: { status: T0, problems: {} } },
      row(),
      { status: T1, problems: {} }
    ]
  ])('keeps %s', (_name, previous, current, expected) => {
    const changedAt = trackChanges(previous, [current], T1);
    expect(changedAt['acme']).toEqual({
      ...expected,
      value: current.status
    });
  });

  it.each([
    ['nothing stored', {}],
    ['a row the store lacks', { other: { status: T0, problems: {} } }]
  ])('starts at the run for %s', (_name, previous) => {
    expect(
      trackChanges(
        previous,
        [row({ status: 'warn', problems: ['acme:cert:x'] })],
        T2
      )['acme']
    ).toEqual({
      status: T2,
      value: 'warn',
      problems: { 'acme:cert:x': T2 }
    });
  });

  describe('a row whose source failed to read', () => {
    const previous = stored('down', T0, { 'acme:down:app': T0 });

    it('keeps the status time and every problem time, though the row looks ok', () => {
      expect(
        trackChanges(previous, [row({ status: 'ok', failing: true })], T1)[
          'acme'
        ]
      ).toEqual({
        status: T0,
        value: 'down',
        problems: { 'acme:down:app': T0 }
      });
    });

    it('adds the problems it now shows at the run time and drops none', () => {
      expect(
        trackChanges(
          previous,
          [
            row({
              status: 'down',
              failing: true,
              problems: ['acme:down:app', 'acme:cert:x']
            })
          ],
          T1
        )['acme']
      ).toEqual({
        status: T0,
        value: 'down',
        problems: { 'acme:down:app': T0, 'acme:cert:x': T1 }
      });
    });

    it('starts at the run when the row was never stored', () => {
      expect(trackChanges({}, [row({ failing: true })], T1)['acme']).toEqual({
        status: T1,
        value: 'ok',
        problems: {}
      });
    });
  });
});

describe('readStored', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const read = () =>
    readStored(
      'https://x.supabase.co',
      'sb_secret_abc',
      AbortSignal.timeout(1000)
    );

  it('reads key and changed_at in one request and parses each row', async () => {
    fetchMock.mockResolvedValue(
      Response.json([
        { key: 'acme', changed_at: { status: T0, value: 'ok', problems: {} } },
        { key: 'new', changed_at: {} },
        { key: 'odd', changed_at: 'nope' }
      ])
    );
    expect(await read()).toEqual({
      ok: true,
      value: { acme: { status: T0, value: 'ok', problems: {} } }
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(
      'https://x.supabase.co/rest/v1/tenant_state?select=key,changed_at'
    );
    expect(init?.headers).toMatchObject({ apikey: 'sb_secret_abc' });
  });

  it.each([
    [
      'an error status',
      () => Promise.resolve(new Response('no', { status: 500 }))
    ],
    ['a body that is not rows', () => Promise.resolve(Response.json({ a: 1 }))],
    ['a network failure', () => Promise.reject(new Error('offline'))]
  ])('gives a reason for %s', async (_name, answer) => {
    fetchMock.mockImplementation(answer);
    const result = await read();
    expect(result.ok).toBe(false);
  });
});

describe('rowsNow', () => {
  it('flags a row with a failed source', () => {
    const now = Date.parse(T1);
    const [only] = rowsNow(
      [
        {
          key: 'acme',
          at: now,
          name: null,
          deployment: null,
          status: null,
          apps: [],
          previews: [],
          domains: [],
          switches: [],
          db: null,
          sentry: null,
          visitors: null,
          deploy: null,
          backup: null,
          drift: null,
          showcase: null,
          mail: null,
          changedAt: null,
          errors: { fly: 'offline' }
        }
      ],
      now
    );
    expect(only?.failing).toBe(true);
  });

  it('does not flag a row whose only failed read is a preview', () => {
    const now = Date.parse(T1);
    const [only] = rowsNow(
      [
        {
          key: 'acme',
          at: now,
          name: null,
          deployment: null,
          status: null,
          apps: [],
          previews: [],
          domains: [],
          switches: [],
          db: null,
          sentry: null,
          visitors: null,
          deploy: null,
          backup: null,
          drift: null,
          showcase: null,
          mail: null,
          changedAt: null,
          errors: { previews: 'cdwr-cms-pr-12: out of time' }
        }
      ],
      now
    );
    expect(only?.failing).toBe(false);
  });

  it('reads the status and the problem keys of each row', () => {
    const base = {
      at: Date.parse(T0),
      name: null,
      deployment: null,
      status: null,
      previews: [],
      apps: [
        {
          app: 'cdwr-cms-acme',
          kind: 'cms',
          machines: null,
          certs: null,
          health: {
            ok: false,
            status: 502,
            ms: 5,
            reason: null,
            asleep: false,
            probe: null
          },
          latest: null,
          behind: null,
          gated: null
        }
      ],
      domains: [],
      switches: [
        { app: 'cms', environment: 'production', tenant: 'acme', flag: 'on' }
      ],
      db: null,
      sentry: null,
      visitors: null,
      deploy: null,
      backup: null,
      drift: null,
      showcase: null,
      mail: null,
      changedAt: null,
      errors: {}
    };
    const now = Date.parse(T1);
    expect(
      rowsNow(
        [
          { ...base, key: 'acme' },
          {
            ...base,
            key: 'quiet',
            apps: [
              {
                ...base.apps[0],
                health: {
                  ok: true,
                  status: 200,
                  ms: 5,
                  reason: null,
                  asleep: false,
                  probe: null
                }
              }
            ]
          }
        ],
        now
      )
    ).toEqual([
      {
        key: 'acme',
        status: 'down',
        problems: ['acme:down:cdwr-cms-acme'],
        failing: false
      },
      { key: 'quiet', status: 'ok', problems: [], failing: false }
    ]);
  });
});
