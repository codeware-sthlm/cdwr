import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EXIT } from '../../cli/errors';
import { memoryPrefs } from '../../cli/prefs';
import { runCommand } from '../../cli/run';
import { fakeUi } from '../../testing/fake-ui';

import type { IssueResult } from './sentry-issues.logic';

vi.mock('../../cli/preflight', () => ({ preflight: vi.fn() }));

const TOKEN = 'sntrys_secret_token_value';
const env = { PLATFORM_SENTRY_AUTH_TOKEN: TOKEN, PLATFORM_SENTRY_ORG: 'cdwr' };

const group = {
  id: '4242',
  shortId: 'CMS-33',
  title: 'Error: relation "x" does not exist',
  culprit: 'GET /api/pages',
  level: 'error',
  status: 'unresolved',
  substatus: 'regressed',
  firstSeen: '2026-12-01T10:00:00Z',
  lastSeen: '2026-12-01T10:05:00Z',
  count: '7',
  userCount: 2,
  permalink: 'https://sentry.io/organizations/cdwr/issues/4242/',
  project: { slug: 'cms' }
};

const frame = (n: number, extra: object = {}) => ({
  filename: `src/f${n}.ts`,
  function: `fn${n}`,
  module: `m${n}`,
  lineNo: 10,
  inApp: true,
  ...extra
});

const event = {
  eventID: 'e1',
  title: 'Error: relation "x" does not exist',
  message: 'm',
  culprit: 'GET /api/pages',
  platform: 'node',
  dateCreated: '2026-12-01T10:05:00Z',
  release: { version: 'cms@1.2.3' },
  tags: [
    { key: 'environment', value: 'production' },
    { key: 'tenant', value: 'acme' },
    { key: 'level', value: 'error' }
  ],
  entries: [
    { type: 'breadcrumbs', data: { values: [] } },
    {
      type: 'exception',
      data: {
        values: [
          {
            type: 'Error',
            value: 'relation "x" does not exist',
            stacktrace: {
              frames: [
                frame(1),
                frame(2, {
                  context: [
                    [5, 'a'],
                    [6, 'b'],
                    [7, 'c'],
                    [8, 'd'],
                    [9, 'e'],
                    [10, 'boom'],
                    [11, 'f'],
                    [12, 'g']
                  ]
                })
              ]
            }
          }
        ]
      }
    }
  ]
};

const releases = [
  {
    version: 'cms@1.2.3',
    dateCreated: '2026-12-01T09:30:00Z',
    dateReleased: '2026-12-01T09:40:00Z',
    projects: [{ slug: 'cms' }]
  },
  // Another project's release the same hour, never the issue's
  {
    version: 'headless@0.4.0',
    dateCreated: '2026-12-01T09:50:00Z',
    projects: [{ slug: 'headless' }]
  },
  {
    version: 'cms@1.0.0',
    dateCreated: '2026-11-01T09:30:00Z',
    projects: [{ slug: 'cms' }]
  }
];

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('agent sentry-issues', () => {
  let dir: string;
  let out: string;
  let ui: ReturnType<typeof fakeUi>;
  const fetchMock = vi.fn<typeof fetch>();
  const urls = () => fetchMock.mock.calls.map((c) => String(c[0]));

  /** Routes by path; `answers` replaces a route's response */
  const route = (answers: Record<string, () => Promise<Response>> = {}) =>
    fetchMock.mockImplementation((url) => {
      const path = new URL(String(url)).pathname.replace('/api/0', '');
      for (const [part, answer] of Object.entries(answers)) {
        if (path.includes(part)) return answer();
      }
      if (path.includes('/shortids/')) return json({ group });
      if (path.includes('/events/latest/')) return json(event);
      if (path.includes('/releases/')) return json(releases);
      return json({}, 500);
    });

  async function sentryIssues(argv: string[], vars = env) {
    const command = (await import('./sentry-issues')).default;
    const printed: string[] = [];
    const exit = await runCommand({
      name: 'agent sentry-issues',
      command,
      argv,
      root: dir,
      env: vars,
      prefs: memoryPrefs(),
      interactive: false,
      ui,
      history: () => undefined,
      stdout: (text) => printed.push(text)
    });
    return { exit, printed: printed.join('\n') };
  }

  const file = () => JSON.parse(readFileSync(out, 'utf8'));

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    dir = mkdtempSync(join(tmpdir(), 'cdwr-sentry-issues-'));
    out = join(dir, 'nested', 'issues.json');
    ui = fakeUi([]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes the issue, its latest event and the releases near its first event', async () => {
    route();
    const { exit, printed } = await sentryIssues([
      '--ids',
      'CMS-33',
      '--out',
      out,
      '--json'
    ]);
    expect(exit).toBe(EXIT.ok);
    expect(JSON.parse(printed).result).toEqual({
      written: out,
      ok: ['CMS-33'],
      failed: []
    });
    const written = file();
    expect(written.org).toBe('cdwr');
    expect(written.fetchedAt).toEqual(expect.any(String));
    const entry = written.issues['CMS-33'];
    expect(entry.ok).toBe(true);
    expect(entry.issue).toMatchObject({
      id: '4242',
      shortId: 'CMS-33',
      substatus: 'regressed',
      count: 7,
      project: 'cms'
    });
    expect(entry.latestEvent).toMatchObject({
      release: 'cms@1.2.3',
      environment: 'production',
      level: 'error'
    });
    expect(entry.latestEvent.tags).toContainEqual({
      key: 'tenant',
      value: 'acme'
    });
    const [exception] = entry.latestEvent.exceptions;
    expect(exception.type).toBe('Error');
    expect(exception.frames).toHaveLength(2);
    expect(exception.frames[1]).toMatchObject({
      filename: 'src/f2.ts',
      lineNo: 10,
      inApp: true
    });
    // Only the issue's own project's release within a day of the first event
    expect(entry.releases.map((r: { version: string }) => r.version)).toEqual([
      'cms@1.2.3'
    ]);
    expect(
      urls().some((u) => u.includes('/organizations/cdwr/shortids/CMS-33/'))
    ).toBe(true);
    expect(urls().some((u) => u.includes('/issues/4242/events/latest/'))).toBe(
      true
    );
    expect(existsSync(`${out}.partial`)).toBe(false);
  });

  it('keeps a 404 issue as an error and the rest, exiting 0', async () => {
    route({
      '/shortids/CMS-9/': () => json({ detail: 'secret body' }, 404)
    });
    const { exit, printed } = await sentryIssues([
      '--ids',
      'CMS-33,CMS-9',
      '--out',
      out,
      '--json'
    ]);
    expect(exit).toBe(EXIT.ok);
    expect(JSON.parse(printed).result).toMatchObject({
      ok: ['CMS-33'],
      failed: ['CMS-9']
    });
    expect(file().issues['CMS-9']).toEqual({
      ok: false,
      error: 'Sentry answered 404'
    });
    expect(readFileSync(out, 'utf8')).not.toContain('secret body');
  });

  it('names a malformed response by its shape, not its content', async () => {
    route({ '/shortids/': () => json({ group: { id: 5, leak: 'body' } }) });
    const { exit } = await sentryIssues(['--ids', 'CMS-33', '--out', out]);
    expect(exit).toBe(EXIT.ok);
    expect(file().issues['CMS-33']).toEqual({
      ok: false,
      error: 'Sentry answered an unexpected shape'
    });
  });

  it('turns a network failure into a plain error', async () => {
    route({
      '/shortids/': () => Promise.reject(new Error(`boom ${TOKEN}`))
    });
    await sentryIssues(['--ids', 'CMS-33', '--out', out]);
    expect(file().issues['CMS-33']).toEqual({
      ok: false,
      error: 'Sentry could not be read'
    });
  });

  it('keeps the issue when only the releases could not be read', async () => {
    route({ '/releases/': () => json({}, 403) });
    await sentryIssues(['--ids', 'CMS-33', '--out', out]);
    expect(file().issues['CMS-33']).toMatchObject({
      ok: true,
      releases: [],
      releasesError: 'Sentry answered 403'
    });
  });

  it('refuses a bad short id before any request, and writes nothing', async () => {
    for (const ids of ['cms-1', 'CMS-1,../x', 'CMS 1', '']) {
      const { exit } = await sentryIssues(['--ids', ids, '--out', out]);
      expect(exit).not.toBe(EXIT.ok);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(existsSync(out)).toBe(false);
  });

  it('refuses without the token or the org, naming neither value', async () => {
    const { exit } = await sentryIssues(['--ids', 'CMS-33', '--out', out], {
      PLATFORM_SENTRY_AUTH_TOKEN: TOKEN
    } as typeof env);
    expect(exit).not.toBe(EXIT.ok);
    expect(JSON.stringify(ui.printed)).toContain('PLATFORM_SENTRY_ORG');
    expect(JSON.stringify(ui.printed)).not.toContain(TOKEN);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(existsSync(out)).toBe(false);
  });

  it('caps frames, tags, context lines and text', async () => {
    const frames = Array.from({ length: 50 }, (_, n) =>
      frame(n, {
        context: Array.from({ length: 11 }, (_, i) => [i + 1, 'x'.repeat(900)])
      })
    );
    const big = {
      ...event,
      message: 'y'.repeat(2000),
      tags: Array.from({ length: 80 }, (_, n) => ({
        key: `k${n}`,
        value: 'v'
      })),
      entries: [
        {
          type: 'exception',
          data: { values: [{ type: 'E', value: 'v', stacktrace: { frames } }] }
        }
      ]
    };
    route({ '/events/latest/': () => json(big) });
    await sentryIssues(['--ids', 'CMS-33', '--out', out]);
    const latest = file().issues['CMS-33'].latestEvent;
    expect(latest.tags).toHaveLength(40);
    expect(latest.message.length).toBeLessThanOrEqual(501);
    const kept = latest.exceptions[0].frames;
    expect(kept).toHaveLength(30);
    // The frames nearest the throw
    expect(kept[29].filename).toBe('src/f49.ts');
    expect(kept[0].context).toHaveLength(5);
    expect(kept[0].context[0].text.length).toBeLessThanOrEqual(501);
  });

  const withEvent = async (entries: unknown[], tags = event.tags) => {
    route({ '/events/latest/': () => json({ ...event, tags, entries }) });
    await sentryIssues(['--ids', 'CMS-33', '--out', out]);
    return file().issues['CMS-33'].latestEvent;
  };
  const ctx = (n: number) =>
    Array.from({ length: n }, (_, i) => [i + 1, 'x'.repeat(400)]);
  const excEntry = (values: unknown[]) => ({
    type: 'exception',
    data: { values }
  });

  it('writes the event context as extra, and null when there is none', async () => {
    route({
      '/events/latest/': () =>
        json({ ...event, context: { poolHolders: [{ pid: 1, query: 'q' }] } })
    });
    await sentryIssues(['--ids', 'CMS-33', '--out', out]);
    expect(file().issues['CMS-33'].latestEvent.extra).toEqual({
      poolHolders: [{ pid: 1, query: 'q' }]
    });
    route();
    await sentryIssues(['--ids', 'CMS-33', '--out', out]);
    expect(file().issues['CMS-33'].latestEvent.extra).toBeNull();
  });

  it.each([
    ['array', ['a', 'b']],
    ['string', 'plain']
  ])(
    'reads an event whose context is a %s, with no extra',
    async (_name, context) => {
      route({ '/events/latest/': () => json({ ...event, context }) });
      await sentryIssues(['--ids', 'CMS-33', '--out', out]);
      const result = file().issues['CMS-33'];
      expect(result.ok).toBe(true);
      expect(result.latestEvent.extra).toBeNull();
    }
  );

  it('writes compact JSON', async () => {
    route();
    await sentryIssues(['--ids', 'CMS-33', '--out', out]);
    const text = readFileSync(out, 'utf8');
    expect(text.trimEnd()).not.toContain('\n');
    expect(JSON.parse(text).trimmed).toBeUndefined();
  });

  it('keeps context lines for in-app frames only', async () => {
    const latest = await withEvent([
      excEntry([
        {
          type: 'E',
          value: 'v',
          stacktrace: {
            frames: [
              frame(1, { inApp: false, context: ctx(3) }),
              frame(2, { inApp: true, context: ctx(3) })
            ]
          }
        }
      ])
    ]);
    expect(latest.exceptions[0].frames[0].context).toEqual([]);
    expect(latest.exceptions[0].frames[1].context).toHaveLength(3);
  });

  it('drops context lines when the file is over 200 KB, and says so', async () => {
    const frames = Array.from({ length: 30 }, (_, n) =>
      frame(n, { context: ctx(5) })
    );
    const exceptions = Array.from({ length: 5 }, () => ({
      type: 'E',
      value: 'v',
      stacktrace: { frames }
    }));
    const latest = await withEvent([excEntry(exceptions)]);
    expect(file().trimmed).toBe(true);
    expect(latest.exceptions).toHaveLength(5);
    expect(latest.exceptions[0].frames).toHaveLength(30);
    expect(latest.exceptions[0].frames[0].context).toEqual([]);
  });

  it('then keeps only the last 15 frames per exception when still over', async () => {
    const frames = Array.from({ length: 30 }, (_, n) =>
      frame(n, {
        function: 'f'.repeat(500),
        filename: 'p'.repeat(500),
        module: 'm'.repeat(500)
      })
    );
    const exceptions = Array.from({ length: 5 }, () => ({
      type: 'E',
      value: 'v',
      stacktrace: { frames }
    }));
    const latest = await withEvent([excEntry(exceptions)]);
    expect(file().trimmed).toBe(true);
    expect(latest.exceptions[0].frames).toHaveLength(15);
  });

  it('keeps the last exceptions, the outermost being listed last', async () => {
    const values = Array.from({ length: 8 }, (_, n) => ({
      type: `E${n}`,
      value: 'v'
    }));
    const latest = await withEvent([excEntry(values)]);
    expect(latest.exceptions.map((e: { type: string }) => e.type)).toEqual([
      'E3',
      'E4',
      'E5',
      'E6',
      'E7'
    ]);
  });

  it('keeps the tenant tag of an event with 60 tags', async () => {
    const tags = [
      ...Array.from({ length: 59 }, (_, n) => ({ key: `k${n}`, value: 'v' })),
      { key: 'tenant', value: 'acme' }
    ];
    const latest = await withEvent([], tags);
    expect(latest.tags).toHaveLength(40);
    expect(latest.tags[0]).toEqual({ key: 'tenant', value: 'acme' });
    expect(latest.tags[1]).toEqual({ key: 'k0', value: 'v' });
  });

  it('never prints or writes the token', async () => {
    route();
    const { printed } = await sentryIssues([
      '--ids',
      'CMS-33',
      '--out',
      out,
      '--json'
    ]);
    expect(printed).not.toContain(TOKEN);
    expect(readFileSync(out, 'utf8')).not.toContain(TOKEN);
    expect(JSON.stringify(ui.printed)).not.toContain(TOKEN);
    const auth = fetchMock.mock.calls[0]?.[1]?.headers as Record<
      string,
      string
    >;
    expect(auth['Authorization']).toBe(`Bearer ${TOKEN}`);
  });

  it('exits non-zero when the file cannot be written', async () => {
    route();
    writeFileSync(join(dir, 'blocker'), '');
    const { exit } = await sentryIssues([
      '--ids',
      'CMS-33',
      '--out',
      join(dir, 'blocker', 'issues.json')
    ]);
    expect(exit).toBe(EXIT.failed);
  });
});

describe('capExtra', () => {
  it('caps keys, items, depth and strings, and keeps scalars', async () => {
    const { capExtra, MAX_TEXT } = await import('./sentry-issues.logic');
    const keys = Object.fromEntries(
      Array.from({ length: 42 }, (_, n) => [`k${n}`, n])
    ) as Record<string, unknown>;
    const cappedKeys = capExtra(keys) as Record<string, unknown>;
    expect(Object.keys(cappedKeys)).toHaveLength(31);
    expect(cappedKeys['…']).toBe('12 more keys');

    const items = capExtra(
      Array.from({ length: 35 }, (_, n) => n)
    ) as unknown[];
    expect(items).toHaveLength(31);
    expect(items[30]).toBe('… 5 more items');

    // Depth 0 is the top; the sixth level of nesting is cut
    const deep = { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } };
    expect(capExtra(deep)).toEqual({
      a: { b: { c: { d: { e: { f: '…' } } } } }
    });
    // A plain value that deep is cut too
    expect(
      capExtra({ a: { b: { c: { d: { e: { f: 'diagnostic' } } } } } })
    ).toEqual({ a: { b: { c: { d: { e: { f: '…' } } } } } });

    const long = capExtra({
      s: 'x'.repeat(MAX_TEXT + 100),
      n: 1,
      t: true,
      z: null
    });
    expect(long).toEqual({
      s: `${'x'.repeat(MAX_TEXT)}…`,
      n: 1,
      t: true,
      z: null
    });

    expect(capExtra({ f: () => 1, u: undefined, a: [() => 1] })).toEqual({
      a: [null]
    });
  });

  it('replaces data over 20 kB with a note', async () => {
    const { capExtra } = await import('./sentry-issues.logic');
    const wide = Object.fromEntries(
      Array.from({ length: 3 }, (_, n) => [
        `k${n}`,
        Array.from({ length: 30 }, () => 'x'.repeat(500))
      ])
    );
    expect(capExtra(wide)).toEqual({
      '…': expect.stringMatching(/^extra data too large \(\d+ bytes\)$/)
    });
  });
});

describe('serializeFile', () => {
  const issue = (n: number): IssueResult => ({
    ok: true,
    issue: {
      id: String(n),
      shortId: `CMS-${n}`,
      title: 'x'.repeat(400),
      culprit: null,
      level: 'error',
      status: 'unresolved',
      substatus: null,
      firstSeen: null,
      lastSeen: null,
      count: null,
      userCount: null,
      permalink: null,
      project: 'cms'
    },
    latestEvent: {
      eventId: null,
      title: 'x'.repeat(400),
      message: null,
      culprit: null,
      platform: null,
      release: null,
      environment: null,
      level: null,
      dateCreated: null,
      tags: Array.from({ length: 40 }, (_, i) => ({
        key: `k${i}`,
        value: 'v'.repeat(400)
      })),
      exceptions: [],
      extra: null
    },
    releases: []
  });

  it('keeps several large issues under the bound, the largest leaving first', async () => {
    const { serializeFile, MAX_FILE_BYTES, TOO_LARGE } =
      await import('./sentry-issues.logic');
    const issues = Object.fromEntries(
      Array.from({ length: 20 }, (_, n) => [`CMS-${n}`, issue(n)])
    );
    const text = serializeFile({
      fetchedAt: '2026-12-06T00:00:00Z',
      org: 'cdwr',
      issues
    });
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(MAX_FILE_BYTES + 1);
    const out = JSON.parse(text);
    const dropped = Object.values(out.issues).filter(
      (r) => (r as { error?: string }).error === TOO_LARGE
    );
    expect(dropped.length).toBeGreaterThan(0);
    expect(dropped.length).toBeLessThan(20);
    expect(out.trimmed).toBe(true);
  });

  it('drops context lines before the extra data, and the extra data before any frames', async () => {
    const { serializeFile, MAX_FILE_BYTES } =
      await import('./sentry-issues.logic');
    const base = issue(1);
    if (!base.ok) throw new Error('fixture');
    const build = (
      extra: Record<string, unknown> | null,
      text: string
    ): IssueResult => ({
      ...base,
      latestEvent: {
        ...base.latestEvent,
        extra,
        exceptions: [
          {
            type: 'E',
            value: 'v',
            frames: Array.from({ length: 20 }, (_, n) => ({
              filename: 'a.ts',
              function: 'f',
              module: 'm',
              lineNo: n,
              inApp: true,
              context: [{ line: n, text }]
            }))
          }
        ]
      }
    });
    const wrap = (r: IssueResult) => ({
      fetchedAt: '2026-12-06T00:00:00Z',
      org: 'cdwr',
      issues: { 'CMS-1': r }
    });
    const room =
      MAX_FILE_BYTES -
      Buffer.byteLength(JSON.stringify(wrap(build({ keep: 1 }, 'x'))));

    // Over because of the context lines: they go, the extra data stays
    const byContext = JSON.parse(
      serializeFile(wrap(build({ keep: 1 }, 'x'.repeat(room / 20 + 10))))
    ).issues['CMS-1'].latestEvent;
    expect(byContext.extra).toEqual({ keep: 1 });
    expect(byContext.exceptions[0].frames).toHaveLength(20);
    expect(byContext.exceptions[0].frames[0].context).toEqual([]);

    // Still over without context lines (their bytes are not in `room`): the extra data goes, the frames stay
    const byExtra = JSON.parse(
      serializeFile(wrap(build({ pad: 'x'.repeat(room + 2000) }, 'x')))
    );
    const { latestEvent } = byExtra.issues['CMS-1'];
    expect(byExtra.trimmed).toBe(true);
    expect(latestEvent.extra).toBeNull();
    expect(latestEvent.exceptions[0].frames).toHaveLength(20);
  });
});
