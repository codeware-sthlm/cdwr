import type { WorkflowRun } from '../../services/github';
import type { ClientSecret } from '../../services/infisical-identity';

import type { Probed } from './deploy-health.logic';
import {
  chooseRevokes,
  digestChanges,
  hostApps,
  orgSecretSetArgs,
  otherUsers,
  runOutcome,
  sharedSecretApps,
  unhealthy
} from './rotate-infisical-deploy.logic';
import { DEPLOY_SECRET_KEY, descriptionOf } from './rotate-infisical.logic';

const secret = (
  id: string,
  extra: Partial<ClientSecret> = {}
): ClientSecret => ({
  id,
  description: '',
  clientSecretPrefix: 'abcd',
  createdAt: '2026-01-02T03:04:05.000Z',
  clientSecretTTL: 0,
  isClientSecretRevoked: false,
  ...extra
});

describe('sharedSecretApps', () => {
  it('leaves out apps that opt out and configs that are not objects', () => {
    expect(
      sharedSecretApps({
        headless: { sharedSecrets: 'none' },
        cms: {},
        web: { sharedSecrets: 'all' },
        broken: null,
        text: 'x'
      })
    ).toEqual(['cms', 'web']);
  });
});

describe('hostApps', () => {
  const bases = [
    { app: 'headless', flyName: 'cdwr-headless' },
    { app: 'cms', flyName: 'cdwr-cms' }
  ];

  it('lists production first, then previews by pr', () => {
    expect(
      hostApps(bases, [
        'cdwr-cms-pr-12',
        'cdwr-headless-pr-3',
        'cdwr-headless',
        'cdwr-cms',
        'cdwr-cms-pr-4'
      ])
    ).toEqual([
      { app: 'cms', name: 'cdwr-cms', environment: 'production' },
      { app: 'headless', name: 'cdwr-headless', environment: 'production' },
      {
        app: 'headless',
        name: 'cdwr-headless-pr-3',
        environment: 'preview',
        pr: 3
      },
      { app: 'cms', name: 'cdwr-cms-pr-4', environment: 'preview', pr: 4 },
      { app: 'cms', name: 'cdwr-cms-pr-12', environment: 'preview', pr: 12 }
    ]);
  });

  it('ignores tenant apps and look-alikes', () => {
    expect(
      hostApps(bases, [
        'cdwr-cms-moon',
        'cdwr-cms-moon-pr-12',
        'cdwr-cms-pr-12-moon',
        'cdwr-cms-pr-',
        'cdwr-cms-pr-x'
      ])
    ).toEqual([]);
  });
});

describe('otherUsers', () => {
  it('treats all and private as the whole org', () => {
    expect(otherUsers({ visibility: 'all', repositories: [] }, 'o/a')).toEqual({
      kind: 'org',
      visibility: 'all'
    });
    expect(
      otherUsers({ visibility: 'private', repositories: [] }, 'o/a')
    ).toEqual({ kind: 'org', visibility: 'private' });
  });

  it('lists the other selected repos, sorted', () => {
    expect(
      otherUsers(
        { visibility: 'selected', repositories: ['o/z', 'o/a', 'o/self'] },
        'o/self'
      )
    ).toEqual({ kind: 'repos', repos: ['o/a', 'o/z'] });
  });

  it('is none when only self is selected', () => {
    expect(
      otherUsers({ visibility: 'selected', repositories: ['o/self'] }, 'o/self')
    ).toEqual({ kind: 'none' });
    expect(
      otherUsers({ visibility: 'selected', repositories: [] }, 'o/self')
    ).toEqual({ kind: 'none' });
  });
});

describe('orgSecretSetArgs', () => {
  it('keeps all and private visibility', () => {
    expect(
      orgSecretSetArgs('S', 'org', { visibility: 'private', repositories: [] })
    ).toEqual([
      'secret',
      'set',
      'S',
      '--org',
      'org',
      '--visibility',
      'private'
    ]);
  });

  it('keeps the selected repos', () => {
    expect(
      orgSecretSetArgs('S', 'org', {
        visibility: 'selected',
        repositories: ['o/a', 'o/b']
      })
    ).toEqual([
      'secret',
      'set',
      'S',
      '--org',
      'org',
      '--visibility',
      'selected',
      '--repos',
      'o/a,o/b'
    ]);
  });

  it('never passes the value, and refuses selected with no repos', () => {
    const args = orgSecretSetArgs('S', 'org', {
      visibility: 'all',
      repositories: []
    });
    expect(args).not.toContain('--body');
    expect(() =>
      orgSecretSetArgs('S', 'org', { visibility: 'selected', repositories: [] })
    ).toThrow(/none are selected/);
  });
});

describe('chooseRevokes', () => {
  const ids = (list: ClientSecret[]) => list.map((s) => s.id);
  const leftover = descriptionOf(DEPLOY_SECRET_KEY);

  it('revokes the single old secret', () => {
    const result = chooseRevokes([secret('new'), secret('old')], {
      keep: 'new',
      protect: []
    });
    expect(ids(result.revoke)).toEqual(['old']);
    expect(result.unsure).toEqual([]);
  });

  it('revokes a leftover, the one in use after a first rotation', () => {
    const result = chooseRevokes(
      [secret('new'), secret('left', { description: leftover })],
      { keep: 'new', protect: [] }
    );
    expect(ids(result.revoke)).toEqual(['left']);
    expect(result.unsure).toEqual([]);
  });

  it('leaves a lone other secret unsure beside a leftover', () => {
    const result = chooseRevokes(
      [
        secret('new'),
        secret('other'),
        secret('left', { description: leftover })
      ],
      { keep: 'new', protect: [] }
    );
    expect(ids(result.revoke)).toEqual(['left']);
    expect(ids(result.unsure)).toEqual(['other']);
  });

  it('leaves two unknown secrets unsure but still revokes a leftover', () => {
    const result = chooseRevokes(
      [
        secret('new'),
        secret('a'),
        secret('b'),
        secret('left', { description: leftover })
      ],
      { keep: 'new', protect: [] }
    );
    expect(ids(result.revoke)).toEqual(['left']);
    expect(ids(result.unsure)).toEqual(['a', 'b']);
  });

  it('never touches a protected secret', () => {
    const result = chooseRevokes([secret('new'), secret('platform')], {
      keep: 'new',
      protect: ['platform']
    });
    expect(result).toEqual({ revoke: [], unsure: [] });
  });

  it('never revokes the one to keep', () => {
    const result = chooseRevokes([secret('new', { description: leftover })], {
      keep: 'new',
      protect: []
    });
    expect(result).toEqual({ revoke: [], unsure: [] });
  });

  it('ignores revoked secrets', () => {
    const result = chooseRevokes(
      [
        secret('new'),
        secret('gone', { isClientSecretRevoked: true }),
        secret('old')
      ],
      { keep: 'new', protect: [] }
    );
    expect(ids(result.revoke)).toEqual(['old']);
  });
});

describe('digestChanges', () => {
  it('sorts the apps into changed, unchanged and missing', () => {
    expect(
      digestChanges(
        { b: 'x', a: 'x', c: 'x', d: undefined, e: undefined },
        { a: 'y', b: 'x', d: 'z' }
      )
    ).toEqual({
      changed: ['a', 'd'],
      unchanged: ['b'],
      missing: ['c', 'e']
    });
  });
});

describe('unhealthy', () => {
  const ok = { ok: true, status: 200, ms: 1 };
  const bad = { ok: false, status: 500, ms: 1 };
  const probe = (
    app: string,
    first: Probed['first'],
    second: Probed['second']
  ) => ({ app, path: '/', first, second }) satisfies Probed;

  it('names apps whose last probe failed', () => {
    expect(
      unhealthy([
        probe('fine', ok, null),
        probe('recovered', bad, ok),
        probe('down', bad, bad),
        probe('unretried', bad, null)
      ])
    ).toEqual(['down', 'unretried']);
  });
});

describe('runOutcome', () => {
  const run = (status: string, conclusion: string): WorkflowRun => ({
    id: 1,
    status,
    conclusion,
    url: 'u'
  });

  it('maps a run to running, success or failed', () => {
    expect(runOutcome(run('in_progress', ''))).toBe('running');
    expect(runOutcome(run('queued', ''))).toBe('running');
    expect(runOutcome(run('completed', 'success'))).toBe('success');
    expect(runOutcome(run('completed', 'failure'))).toBe('failed');
    expect(runOutcome(run('completed', 'cancelled'))).toBe('failed');
  });
});
