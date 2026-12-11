import { describe, expect, it } from 'vitest';

import {
  type ResetReport,
  countBy,
  parseResetReport,
  planNotes,
  planSteps,
  resultSummary
} from './reset-showcase.logic';

type Reset = Extract<ResetReport, { status: 'reset' }>;

const reset = (overrides: Partial<Reset> = {}): Reset => ({
  slug: 'showcase-tours',
  status: 'reset',
  dryRun: true,
  visitorRemoved: [],
  removed: [],
  outcomes: [],
  unresolved: [],
  ...overrides
});

describe('parseResetReport', () => {
  it('reads the report off the script output', () => {
    const stdout = [
      '[RESET] showcase-tours: reset',
      `RESET_REPORT=${JSON.stringify(reset())}`
    ].join('\n');

    expect(parseResetReport(stdout).slug).toBe('showcase-tours');
  });

  it('says so when the script reported nothing', () => {
    expect(() => parseResetReport('[RESET] started\n')).toThrow(
      /reported no result/
    );
  });

  it('says so when the report is not the shape expected', () => {
    expect(() =>
      parseResetReport('RESET_REPORT={"slug":"showcase-tours"}')
    ).toThrow(/unreadable/);
  });
});

describe('countBy', () => {
  it('counts by collection, in the order first seen', () => {
    expect(
      countBy(
        [{ c: 'pages' }, { c: 'tour-signups' }, { c: 'pages' }],
        ({ c }) => c
      )
    ).toEqual([
      { collection: 'pages', count: 2 },
      { collection: 'tour-signups', count: 1 }
    ]);
  });
});

describe('planSteps', () => {
  it('says what a visitor left and what the definition recreates, per collection', () => {
    const steps = planSteps(
      reset({
        visitorRemoved: [
          { collection: 'pages', identifier: 'mine' },
          { collection: 'tour-signups', identifier: '#4' },
          { collection: 'tour-signups', identifier: '#5' }
        ],
        outcomes: [
          { collection: 'pages', action: 'created' },
          { collection: 'pages', action: 'created' },
          { collection: 'tags', action: 'existed' }
        ]
      })
    );

    expect(steps).toEqual([
      'pages: 1 a visitor left to remove, 2 to recreate',
      'tour-signups: 2 a visitor left to remove'
    ]);
  });

  it('says so when there is nothing to do', () => {
    expect(planSteps(reset())).toEqual([
      'Nothing a visitor left, nothing to recreate'
    ]);
  });
});

describe('planNotes', () => {
  it('names a reference that leads nowhere', () => {
    const notes = planNotes(
      reset({
        unresolved: [{ blockType: 'hero', field: 'image', lookup: 'gone.jpg' }]
      })
    );

    expect(notes).toContain("  hero.image → 'gone.jpg'");
  });

  it('says the plan was rolled back', () => {
    expect(planNotes(reset()).join('\n')).toMatch(/nothing was written/);
  });
});

describe('resultSummary', () => {
  it('says nothing was written for a dry run', () => {
    expect(resultSummary(reset()).summary).toBe(
      "Nothing was written to 'showcase-tours'"
    );
  });

  it('counts what a visitor left once committed', () => {
    const { summary } = resultSummary(
      reset({
        dryRun: false,
        visitorRemoved: [{ collection: 'pages', identifier: 'mine' }]
      })
    );

    expect(summary).toBe(
      "Reset 'showcase-tours': 1 removed that a visitor left"
    );
  });
});
