import type { FlyMachine } from './info.logic';
import {
  type Release,
  imageOf,
  parseReleases,
  pickRollback,
  sameImage,
  shaOf
} from './rollback.logic';

const release = (
  version: number,
  image: string,
  status = 'complete'
): Release => ({ version, status, image, createdAt: '' });

describe('parseReleases', () => {
  it('reads Go field names and sorts newest first', () => {
    expect(
      parseReleases([
        { Version: 1, Status: 'complete', ImageRef: 'a', CreatedAt: 't1' },
        { Version: 3, Status: 'failed', ImageRef: 'c', CreatedAt: 't3' }
      ])
    ).toEqual([
      { version: 3, status: 'failed', image: 'c', createdAt: 't3' },
      { version: 1, status: 'complete', image: 'a', createdAt: 't1' }
    ]);
  });

  it('reads camelCase names, drops entries without a version, defaults the image', () => {
    expect(
      parseReleases([
        { version: 2, status: 'complete', createdAt: 't' },
        { status: 'complete', imageRef: 'x' },
        { Version: '4' }
      ])
    ).toEqual([{ version: 2, status: 'complete', image: '', createdAt: 't' }]);
  });

  it('throws when the output is not a list', () => {
    expect(() => parseReleases({})).toThrow('fly releases printed no list');
  });
});

describe('sameImage', () => {
  it('ignores a digest and never matches empty', () => {
    expect(sameImage('r/a:t@sha256:1', 'r/a:t')).toBe(true);
    expect(sameImage('r/a:t', 'r/a:u')).toBe(false);
    expect(sameImage('', '')).toBe(false);
  });
});

describe('imageOf and shaOf', () => {
  const machine = (over: Record<string, unknown>) =>
    over as unknown as FlyMachine;

  it('builds the image and is empty when missing', () => {
    expect(
      imageOf(
        machine({
          imageRef: { registry: 'r', repository: 'a', tag: 't', digest: 'd' }
        })
      )
    ).toBe('r/a:t');
    expect(imageOf(machine({}))).toBe('');
  });

  it('takes only a commit-shaped GIT_SHA', () => {
    expect(shaOf(machine({ config: { env: { GIT_SHA: 'abcdef1' } } }))).toBe(
      'abcdef1'
    );
    expect(shaOf(machine({ config: { env: { GIT_SHA: '' } } }))).toBeNull();
    expect(shaOf(machine({}))).toBeNull();
  });
});

describe('pickRollback', () => {
  it('skips failed and secrets-only releases', () => {
    const releases = [
      release(5, 'r/a:3', 'failed'),
      release(4, 'r/a:2'),
      release(3, 'r/a:2'),
      release(2, 'r/a:1')
    ];
    const { current, previous } = pickRollback(releases, ['r/a:2']);
    expect(current?.version).toBe(4);
    expect(previous?.version).toBe(2);
  });

  it('picks the current release by the running image', () => {
    const releases = [
      release(3, 'r/a:3'),
      release(2, 'r/a:2'),
      release(1, 'r/a:1')
    ];
    const { current, previous } = pickRollback(releases, ['r/a:2']);
    expect(current?.version).toBe(2);
    expect(previous?.version).toBe(1);
  });

  it('falls back to the newest release when none is running', () => {
    const { current } = pickRollback([release(2, 'x'), release(1, 'y')], []);
    expect(current?.version).toBe(2);
  });

  it('has no previous when there is no earlier image', () => {
    expect(
      pickRollback([release(2, 'r/a:1'), release(1, 'r/a:1')], [])
    ).toEqual({
      current: release(2, 'r/a:1'),
      previous: null,
      rolledBack: false
    });
    expect(pickRollback([], [])).toEqual({
      current: null,
      previous: null,
      rolledBack: false
    });
  });

  it('marks an app that already runs a rollback', () => {
    const releases = [
      release(4, 'r/a:1'),
      release(3, 'r/a:2'),
      release(2, 'r/a:1')
    ];
    expect(pickRollback(releases, ['r/a:1'])).toMatchObject({
      current: { version: 4 },
      previous: { version: 3 },
      rolledBack: true
    });
    expect(pickRollback(releases.slice(1), ['r/a:2']).rolledBack).toBe(false);
  });

  it('ignores digest differences when finding the previous', () => {
    const { previous } = pickRollback(
      [
        release(3, 'r/a:2@sha256:abc'),
        release(2, 'r/a:2'),
        release(1, 'r/a:1')
      ],
      []
    );
    expect(previous?.version).toBe(1);
  });
});
