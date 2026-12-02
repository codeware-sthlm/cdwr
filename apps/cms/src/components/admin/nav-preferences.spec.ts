import type { CollectionSlug } from 'payload';

import {
  moveStarred,
  readStarred,
  resolveStarred,
  toggleStarred
} from './nav-preferences';

describe('readStarred', () => {
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'pages'],
    ['an array', ['pages']],
    ['no starred key', {}],
    ['starred null', { starred: null }],
    ['starred not an array', { starred: 'pages' }]
  ])('is undefined for %s', (_, value) => {
    expect(readStarred(value)).toBeUndefined();
  });

  it.each([
    ['keeps order', { starred: ['posts', 'pages'] }, ['posts', 'pages']],
    ['drops non-strings', { starred: ['pages', 1, null, {}] }, ['pages']],
    ['dedupes', { starred: ['pages', 'posts', 'pages'] }, ['pages', 'posts']],
    ['keeps an empty choice', { starred: [] }, []]
  ])('%s', (_, value, expected) => {
    expect(readStarred(value)).toEqual(expected);
  });
});

describe('resolveStarred', () => {
  const all = [
    'pages',
    'posts',
    'media',
    'navigation',
    'site-settings',
    'form-submissions',
    'tenants'
  ] satisfies CollectionSlug[];

  it('defaults to the editor set', () => {
    expect(
      resolveStarred(undefined, { isSystemUser: false, visible: all })
    ).toEqual([
      'pages',
      'posts',
      'media',
      'navigation',
      'site-settings',
      'form-submissions'
    ]);
  });

  it('adds Workspaces last for system users', () => {
    const result = resolveStarred(undefined, {
      isSystemUser: true,
      visible: all
    });
    expect(result.at(-1)).toBe('tenants');
    expect(result).toHaveLength(7);
  });

  it('drops what is not visible', () => {
    expect(
      resolveStarred(undefined, {
        isSystemUser: false,
        visible: ['pages', 'media']
      })
    ).toEqual(['pages', 'media']);
  });

  it('keeps the stored order', () => {
    expect(
      resolveStarred(['media', 'pages'], { isSystemUser: true, visible: all })
    ).toEqual(['media', 'pages']);
  });

  it('keeps an empty choice empty', () => {
    expect(resolveStarred([], { isSystemUser: true, visible: all })).toEqual(
      []
    );
  });

  it('drops stored slugs that are not visible', () => {
    expect(
      resolveStarred(['media', 'tenants'], {
        isSystemUser: false,
        visible: ['media']
      })
    ).toEqual(['media']);
  });
});

describe('toggleStarred', () => {
  it('appends a slug that is not starred', () => {
    expect(toggleStarred(['pages'], 'posts')).toEqual(['pages', 'posts']);
  });

  it('removes a starred slug', () => {
    expect(toggleStarred(['pages', 'posts'], 'pages')).toEqual(['posts']);
  });

  it('does not mutate the input', () => {
    const current: CollectionSlug[] = ['pages'];
    toggleStarred(current, 'posts');
    expect(current).toEqual(['pages']);
  });
});

describe('moveStarred', () => {
  const list = ['pages', 'posts', 'media'] satisfies CollectionSlug[];

  it.each([
    [0, 2, ['posts', 'media', 'pages']],
    [2, 0, ['media', 'pages', 'posts']],
    [1, 0, ['posts', 'pages', 'media']]
  ])('moves %i to %i', (from, to, expected) => {
    expect(moveStarred(list, from, to)).toEqual(expected);
  });

  it.each([
    [1, 1],
    [-1, 0],
    [0, 3],
    [5, 0]
  ])('leaves the list for %i to %i', (from, to) => {
    expect(moveStarred(list, from, to)).toEqual(list);
  });

  it('does not mutate the input', () => {
    moveStarred(list, 0, 2);
    expect(list).toEqual(['pages', 'posts', 'media']);
  });
});
