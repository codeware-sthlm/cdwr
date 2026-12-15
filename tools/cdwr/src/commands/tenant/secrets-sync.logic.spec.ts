import { createHash } from 'node:crypto';

import {
  type SyncEntry,
  type SyncKind,
  applyOf,
  describeApp,
  digestMatches,
  planSync,
  safeError,
  targetName,
  writes
} from './secrets-sync.logic';

const hex = (value: string) => createHash('sha256').update(value).digest('hex');

describe('digestMatches', () => {
  it.each([
    ['the full sha256', hex('v'), true],
    ['its first 32 hex characters', hex('v').slice(0, 32), true],
    ['its first 16 hex characters', hex('v').slice(0, 16), true],
    ['upper case', hex('v').toUpperCase(), true],
    ['another value', hex('w'), false],
    ['an unknown form', 'abc123', false]
  ])('%s', (_, digest, expected) => {
    expect(digestMatches('v', digest)).toBe(expected);
  });
});

describe('planSync', () => {
  const cases: Array<{
    name: string;
    secrets: Record<string, string>;
    env?: Record<string, string>;
    digests: Record<string, string>;
    liveEnv?: Record<string, string>;
    prune?: boolean;
    expected: SyncEntry[];
  }> = [
    {
      name: 'unchanged',
      secrets: { A: 'a' },
      digests: { A: hex('a') },
      expected: []
    },
    {
      name: 'changed, the formula confirmed by another name',
      secrets: { A: 'a', B: 'new' },
      digests: { A: hex('a'), B: hex('old') },
      expected: [{ name: 'B', kind: 'changed' }]
    },
    {
      name: 'changed, nothing confirms the formula',
      secrets: { B: 'new' },
      digests: { B: 'opaque' },
      expected: [{ name: 'B', kind: 'changed (unverified)' }]
    },
    {
      name: 'added',
      secrets: { A: 'a', C: 'c' },
      digests: { A: hex('a') },
      expected: [{ name: 'C', kind: 'added' }]
    },
    {
      name: 'an empty value is never set',
      secrets: { A: '' },
      digests: {},
      expected: []
    },
    {
      name: 'removed from the folder, without --prune',
      secrets: {},
      digests: { OLD: 'x' },
      expected: [{ name: 'OLD', kind: 'prune-skipped' }]
    },
    {
      name: 'removed from the folder, with --prune',
      secrets: {},
      digests: { OLD: 'x' },
      prune: true,
      expected: [{ name: 'OLD', kind: 'remove' }]
    },
    {
      name: 'a deploy-owned name is never pruned',
      secrets: {},
      digests: { DATABASE_URL: 'x' },
      prune: true,
      expected: []
    },
    {
      name: 'an env key that differs needs a deploy',
      secrets: {},
      env: { E: 'new', F: 'same' },
      digests: {},
      liveEnv: { E: 'old', F: 'same' },
      expected: [{ name: 'E', kind: 'needs a deploy' }]
    },
    {
      name: 'an env key is not compared when the live env was not read',
      secrets: {},
      env: { E: 'new' },
      digests: {},
      expected: []
    },
    {
      name: 'entries sorted by name',
      secrets: { Z: 'z', A: 'a' },
      digests: { M: 'x' },
      expected: [
        { name: 'A', kind: 'added' },
        { name: 'M', kind: 'prune-skipped' },
        { name: 'Z', kind: 'added' }
      ]
    }
  ];

  it.each(cases)(
    '$name',
    ({ secrets, env = {}, digests, liveEnv, prune = false, expected }) => {
      expect(
        planSync(
          { secrets, env },
          { digests, ...(liveEnv && { env: liveEnv }) },
          { prune }
        )
      ).toEqual(expected);
    }
  );

  it('plans several tenants each on their own', () => {
    const tenants: Array<{
      secrets: Record<string, string>;
      digests: Record<string, string>;
    }> = [
      { secrets: { A: 'same' }, digests: { A: hex('same') } },
      { secrets: { A: 'new' }, digests: { A: hex('old'), B: hex('b') } }
    ];
    expect(
      tenants.map(({ secrets, digests }) =>
        planSync({ secrets, env: {} }, { digests }, { prune: true })
      )
    ).toEqual([
      [],
      [
        { name: 'A', kind: 'changed (unverified)' },
        { name: 'B', kind: 'remove' }
      ]
    ]);
  });
});

describe('applyOf', () => {
  it('sets added and changed values and unsets removed names', () => {
    const entries: SyncEntry[] = [
      { name: 'A', kind: 'added' },
      { name: 'B', kind: 'changed' },
      { name: 'C', kind: 'changed (unverified)' },
      { name: 'D', kind: 'remove' },
      { name: 'E', kind: 'needs a deploy' },
      { name: 'F', kind: 'prune-skipped' }
    ];
    expect(
      applyOf(entries, { A: 'a', B: 'b', C: 'c', E: 'e', X: 'x' })
    ).toEqual({ set: { A: 'a', B: 'b', C: 'c' }, unset: ['D'] });
  });
});

describe('writes', () => {
  it.each<[SyncKind[], boolean]>([
    [[], false],
    [['needs a deploy', 'prune-skipped'], false],
    [['remove'], true],
    [['changed (unverified)'], true]
  ])('%j gives %s', (kinds, expected) => {
    expect(writes(kinds.map((kind) => ({ name: 'X', kind })))).toBe(expected);
  });
});

describe('describeApp', () => {
  it('names each entry and never a value', () => {
    expect(
      describeApp({
        tenant: 'acme',
        app: 'cms',
        flyApp: 'cdwr-cms-acme',
        entries: [{ name: 'A', kind: 'changed' }]
      })
    ).toBe('cdwr-cms-acme: A changed');
  });

  it('says unchanged when nothing differs', () => {
    expect(
      describeApp({ tenant: 'acme', app: 'cms', flyApp: 'x', entries: [] })
    ).toBe('x: unchanged');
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
