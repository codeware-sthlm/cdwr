import { type DocsManifest, planDocs } from '@codeware/shared/util/docs';

import { committedDates } from './committed-dates';

const A = '2026-12-01T10:00:00+01:00';
const A_UTC = '2026-12-01T09:00:00.000Z';
const B = '2026-12-03T00:00:00.000Z';
const C = '2026-12-05T00:00:00.000Z';

const indexed: DocsManifest = {
  sections: [{ title: 'S', path: 's', index: 's.md', docs: [] }]
};
const generated = (intro?: string): DocsManifest => ({
  sections: [
    {
      title: 'S',
      path: 's',
      ...(intro ? { intro } : {}),
      docs: [{ file: 'a.md' }, { file: 'b.md' }]
    }
  ]
});

describe('committedDates', () => {
  it.each([
    {
      name: 'a file doc with a date',
      manifest: indexed,
      dates: { 's.md': A },
      expected: { s: A_UTC }
    },
    {
      name: 'a file doc without a date',
      manifest: indexed,
      dates: {},
      expected: { s: null }
    },
    {
      name: 'a generated doc from its intro only',
      manifest: generated('intro.md'),
      dates: { 'intro.md': B },
      expected: { s: B, 's/a': null, 's/b': null }
    },
    {
      name: 'a generated doc from its children only',
      manifest: generated(),
      dates: { 'a.md': B, 'b.md': C },
      expected: { s: C, 's/a': B, 's/b': C }
    },
    {
      name: 'the newest of intro and children, intro newest',
      manifest: generated('intro.md'),
      dates: { 'intro.md': C, 'a.md': B },
      expected: { s: C }
    },
    {
      name: 'the newest of intro and children, child newest',
      manifest: generated('intro.md'),
      dates: { 'intro.md': B, 'a.md': C },
      expected: { s: C }
    },
    {
      name: 'a generated doc with no dates at all',
      manifest: generated('intro.md'),
      dates: {},
      expected: { s: null }
    }
  ])('gives $name', ({ manifest, dates, expected }) => {
    const result = committedDates(planDocs(manifest), dates);
    expect(
      Object.fromEntries(Object.keys(expected).map((k) => [k, result.get(k)]))
    ).toEqual(expected);
  });
});
