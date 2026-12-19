import type { DocsSyncReport } from '@codeware/shared/util/docs';
import { describe, expect, it } from 'vitest';

import {
  countOutcomes,
  fileDatesFrom,
  manifestFiles,
  nothingSummary,
  nothingToApply,
  parseDocsReport,
  parseFileDate,
  planNotes,
  planStepDetails,
  planSteps,
  resultSummary,
  syncDanger
} from './sync.logic';

const report = (overrides: Partial<DocsSyncReport> = {}): DocsSyncReport => ({
  dryRun: true,
  tenant: 'cdwr-io',
  commit: 'abc123',
  outcomes: [],
  media: [],
  warnings: [],
  ...overrides
});

const busy = report({
  outcomes: [
    { path: 'a', title: 'A', action: 'created' },
    { path: 'b', title: 'B', action: 'created' },
    { path: 'c', title: 'C', action: 'updated', changes: ['title changed'] },
    { path: 'd', title: 'D', action: 'unchanged' },
    { path: 'e', title: 'E', action: 'deleted' }
  ],
  media: [
    { filename: 'x.png', action: 'would-upload' },
    { filename: 'y.png', action: 'existed' }
  ],
  warnings: [{ file: 'docs/a.md', message: 'link leads nowhere' }]
});

describe('parseDocsReport', () => {
  it('reads the report line', () => {
    const stdout = `[DOCS] 0 doc(s)\nDOCS_REPORT=${JSON.stringify(report())}\n`;
    expect(parseDocsReport(stdout)).toEqual(report());
  });

  it('throws when there is none', () => {
    expect(() => parseDocsReport('nothing')).toThrow('reported no result');
  });

  it('throws on something unreadable', () => {
    expect(() => parseDocsReport('DOCS_REPORT={"a":1}')).toThrow('unreadable');
  });
});

describe('parseFileDate', () => {
  it.each([
    ['2026-12-01T10:00:00+01:00\n', '2026-12-01T10:00:00+01:00'],
    ['  2026-12-01T10:00:00+01:00  ', '2026-12-01T10:00:00+01:00'],
    ['', null],
    ['\n', null]
  ])('reads %j as %j', (stdout, expected) => {
    expect(parseFileDate(stdout)).toBe(expected);
  });
});

describe('fileDatesFrom', () => {
  it('keeps the files that have a date', () => {
    expect(
      fileDatesFrom([
        ['a.md', '2026-12-01T10:00:00+01:00\n'],
        ['b.md', ''],
        ['c.md', '2026-11-30T08:00:00Z\n']
      ])
    ).toEqual({
      'a.md': '2026-12-01T10:00:00+01:00',
      'c.md': '2026-11-30T08:00:00Z'
    });
  });

  it('is empty when nothing is committed', () => {
    expect(fileDatesFrom([['a.md', '']])).toEqual({});
    expect(fileDatesFrom([])).toEqual({});
  });
});

describe('countOutcomes', () => {
  it('counts each action', () => {
    expect(countOutcomes(busy)).toEqual({
      created: 2,
      updated: 1,
      unchanged: 1,
      deleted: 1,
      conflict: 0
    });
  });
});

describe('planSteps', () => {
  it('has one line per kind of change', () => {
    expect(planSteps(busy)).toEqual([
      'Create 2 doc(s)',
      'Update 1 doc(s)',
      'Delete 1 doc(s)',
      'Leave 1 doc(s) as they are',
      'Upload 1 image(s)'
    ]);
  });

  it('lists paths and changes as detail', () => {
    const steps = planStepDetails(busy);
    expect(steps[0]?.detail).toEqual(['a', 'b']);
    expect(steps[1]?.detail).toEqual(['c', '  title changed']);
    expect(steps[4]?.detail).toEqual(['x.png']);
  });

  it('is empty for an empty report', () => {
    expect(planSteps(report())).toEqual([]);
  });
});

describe('planNotes', () => {
  it('has a line per warning and per conflict', () => {
    const notes = planNotes(
      report({
        outcomes: [{ path: 'z', title: 'Z', action: 'conflict' }],
        warnings: [{ file: 'docs/a.md', message: 'link leads nowhere' }]
      })
    );
    expect(notes).toEqual([
      'docs/a.md: link leads nowhere',
      'z: a hand-written doc is in the way; move or delete it in the admin'
    ]);
  });
});

describe('nothingToApply', () => {
  it('is true when only unchanged docs and existing images', () => {
    expect(
      nothingToApply(
        report({
          outcomes: [{ path: 'a', title: 'A', action: 'unchanged' }],
          media: [{ filename: 'x.png', action: 'existed' }]
        })
      )
    ).toBe(true);
  });

  it('is false for a change, a conflict or an upload', () => {
    expect(nothingToApply(busy)).toBe(false);
    expect(
      nothingToApply(
        report({ outcomes: [{ path: 'a', title: 'A', action: 'conflict' }] })
      )
    ).toBe(false);
    expect(
      nothingToApply(
        report({ media: [{ filename: 'x', action: 'would-upload' }] })
      )
    ).toBe(false);
  });

  it('says what is already there', () => {
    expect(
      nothingSummary(
        'cdwr-io',
        report({ outcomes: [{ path: 'a', title: 'A', action: 'unchanged' }] })
      )
    ).toContain('1 doc(s)');
  });
});

describe('resultSummary', () => {
  it('says nothing was written for a rolled back run', () => {
    expect(resultSummary(busy).summary).toBe(
      "Nothing was written to 'cdwr-io'"
    );
  });

  it('counts a committed run', () => {
    expect(resultSummary({ ...busy, dryRun: false }).summary).toBe(
      "Imported docs into 'cdwr-io': 2 created, 1 updated, 1 deleted, 1 unchanged"
    );
  });
});

describe('syncDanger', () => {
  it('is destructive when a doc is deleted', () => {
    expect(syncDanger(busy)).toBe('destructive');
  });

  it('is undefined otherwise', () => {
    expect(syncDanger(report())).toBeUndefined();
  });
});

describe('manifestFiles', () => {
  it('lists indexes and docs once each', () => {
    expect(
      manifestFiles({
        sections: [
          {
            title: 'A',
            path: 'a',
            index: 'README.md',
            docs: [{ file: 'x.md' }, { file: 'y.md' }]
          },
          { title: 'B', path: 'b', docs: [{ file: 'x.md' }] },
          { title: 'C', path: 'c', intro: 'c.md', docs: [{ file: 'y.md' }] }
        ]
      })
    ).toEqual(['README.md', 'x.md', 'y.md', 'c.md']);
  });
});
