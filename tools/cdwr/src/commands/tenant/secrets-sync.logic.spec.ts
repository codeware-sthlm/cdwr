import {
  type SyncEntry,
  type SyncKind,
  type SyncSource,
  applyOf,
  describeApp,
  planSync,
  safeError,
  targetName,
  unknownNames,
  writes
} from './secrets-sync.logic';

describe('planSync', () => {
  const cases: Array<{
    name: string;
    secrets: Record<string, string>;
    env?: Record<string, string>;
    names: string[];
    liveEnv?: Record<string, string>;
    prune?: boolean;
    /** The chosen names, as `--name` gives them */
    only?: string[];
    expected: SyncEntry[];
  }> = [
    {
      name: 'a name on Fly is set again',
      secrets: { A: 'a' },
      names: ['A'],
      expected: [{ name: 'A', kind: 'set' }]
    },
    {
      name: 'a name not on Fly is added',
      secrets: { A: 'a', C: 'c' },
      names: ['A'],
      expected: [
        { name: 'A', kind: 'set' },
        { name: 'C', kind: 'added' }
      ]
    },
    {
      name: 'an empty value is never set',
      secrets: { A: '', B: '' },
      names: ['B'],
      expected: []
    },
    {
      name: 'removed from the folder, without --prune',
      secrets: {},
      names: ['OLD'],
      expected: [{ name: 'OLD', kind: 'prune-skipped' }]
    },
    {
      name: 'removed from the folder, with --prune',
      secrets: {},
      names: ['OLD'],
      prune: true,
      expected: [{ name: 'OLD', kind: 'remove' }]
    },
    {
      name: 'a deploy-owned name is never pruned',
      secrets: {},
      names: ['DATABASE_URL'],
      prune: true,
      expected: []
    },
    {
      name: 'an env key that differs needs a deploy',
      secrets: {},
      env: { E: 'new', F: 'same' },
      names: [],
      liveEnv: { E: 'old', F: 'same' },
      expected: [{ name: 'E', kind: 'needs a deploy' }]
    },
    {
      name: 'an env key is not compared when the live env was not read',
      secrets: {},
      env: { E: 'new' },
      names: [],
      expected: []
    },
    {
      name: 'entries sorted by name',
      secrets: { Z: 'z', A: 'a' },
      names: ['M', 'Z'],
      expected: [
        { name: 'A', kind: 'added' },
        { name: 'M', kind: 'prune-skipped' },
        { name: 'Z', kind: 'set' }
      ]
    },
    {
      name: 'a chosen name not on Fly is added',
      secrets: { A: 'a', C: 'c' },
      names: ['A'],
      only: ['C'],
      expected: [{ name: 'C', kind: 'added' }]
    },
    {
      name: 'a chosen name on Fly is set, the other folder names are not listed',
      secrets: { A: 'a', B: 'b' },
      names: ['A', 'B'],
      only: ['A'],
      expected: [{ name: 'A', kind: 'set' }]
    },
    {
      name: 'a chosen env key that differs needs a deploy',
      secrets: { A: 'a' },
      env: { E: 'new', F: 'new' },
      names: [],
      liveEnv: { E: 'old', F: 'old' },
      only: ['E'],
      expected: [{ name: 'E', kind: 'needs a deploy' }]
    },
    {
      name: 'chosen names list no Fly name outside the folder, with --prune',
      secrets: { A: 'a' },
      names: ['A', 'OLD'],
      prune: true,
      only: ['A'],
      expected: [{ name: 'A', kind: 'set' }]
    }
  ];

  it.each(cases)(
    '$name',
    ({ secrets, env = {}, names, liveEnv, prune = false, only, expected }) => {
      expect(
        planSync(
          { secrets, env },
          { names, ...(liveEnv && { env: liveEnv }) },
          { prune, names: only }
        )
      ).toEqual(expected);
    }
  );

  it('plans several tenants each on their own', () => {
    const tenants: Array<{ secrets: Record<string, string>; names: string[] }> =
      [
        { secrets: { A: 'a' }, names: [] },
        { secrets: { A: 'a' }, names: ['A', 'B'] }
      ];
    expect(
      tenants.map(({ secrets, names }) =>
        planSync({ secrets, env: {} }, { names }, { prune: true })
      )
    ).toEqual([
      [{ name: 'A', kind: 'added' }],
      [
        { name: 'A', kind: 'set' },
        { name: 'B', kind: 'remove' }
      ]
    ]);
  });
});

describe('unknownNames', () => {
  const sources: Array<Pick<SyncSource, 'secrets' | 'env'>> = [
    { secrets: { A: 'a' }, env: {} },
    { secrets: { BLANK: '' }, env: { E: '1' } }
  ];

  it.each<[string, string[], string[]]>([
    ['only a name no source holds', ['A', 'E', 'NOPE'], ['NOPE']],
    ['every name known', ['E', 'A'], []],
    ['the given order', ['Z', 'A', 'Y'], ['Z', 'Y']],
    ['a blank secret, which sync never pushes', ['BLANK'], ['BLANK']]
  ])('%s', (_, names, expected) => {
    expect(unknownNames(names, sources)).toEqual(expected);
  });
});

describe('applyOf', () => {
  it('sets added and set values and unsets removed names', () => {
    const entries: SyncEntry[] = [
      { name: 'A', kind: 'added' },
      { name: 'B', kind: 'set' },
      { name: 'D', kind: 'remove' },
      { name: 'E', kind: 'needs a deploy' },
      { name: 'F', kind: 'prune-skipped' }
    ];
    expect(applyOf(entries, { A: 'a', B: 'b', E: 'e', X: 'x' })).toEqual({
      set: { A: 'a', B: 'b' },
      unset: ['D']
    });
  });
});

describe('writes', () => {
  it.each<[SyncKind[], boolean]>([
    [[], false],
    [['needs a deploy', 'prune-skipped'], false],
    [['remove'], true],
    [['set'], true],
    [['added'], true]
  ])('%j gives %s', (kinds, expected) => {
    expect(writes(kinds.map((kind) => ({ name: 'X', kind })))).toBe(expected);
  });
});

describe('describeApp', () => {
  it.each<[string, SyncEntry[], string]>([
    [
      'a write says the app restarts once',
      [
        { name: 'A', kind: 'added' },
        { name: 'B', kind: 'set' },
        { name: 'OLD', kind: 'prune-skipped' }
      ],
      'cdwr-cms-acme: push and restart once: A added, B set, OLD prune-skipped'
    ],
    [
      'no write lists the entries without a restart',
      [{ name: 'E', kind: 'needs a deploy' }],
      'cdwr-cms-acme: E needs a deploy'
    ],
    ['no entries', [], 'cdwr-cms-acme: nothing to push']
  ])('%s', (_, entries, expected) => {
    expect(
      describeApp({
        tenant: 'acme',
        app: 'cms',
        flyApp: 'cdwr-cms-acme',
        entries
      })
    ).toBe(expected);
  });
});

describe('safeError', () => {
  it('never carries a value being set, and keeps the last line', () => {
    const error = new Error(
      '[set secrets] something broke\nCommand failed: flyctl secrets set A=hunter2 B=s3cret'
    );
    expect(safeError(error, ['hunter2', 's3cret', ''])).toBe(
      'Command failed: flyctl secrets set A=… B=…'
    );
  });

  it('replaces a value in the escaped form fly-node prints', () => {
    const error = new Error('flyctl secrets set A=hunter\\ 2 B=a\\\\b');
    expect(safeError(error, ['hunter 2', 'a\\b'])).toBe(
      'flyctl secrets set A=… B=…'
    );
  });
});

describe('targetName', () => {
  it('sorts and dedupes the tenants', () => {
    expect(targetName(['moon', 'acme', 'moon'])).toBe('acme,moon');
  });
});
