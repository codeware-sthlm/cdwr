import { stepSubmission } from './submission-step';

const rows = [{ id: 11 }, { id: 12 }, { id: 13 }];

describe('stepSubmission', () => {
  it('steps from the first row to the next, and not before it', () => {
    expect(stepSubmission(rows, 11, 'next')).toEqual({ id: 12 });
    expect(stepSubmission(rows, 11, 'previous')).toBeNull();
  });

  it('steps both ways from a middle row', () => {
    expect(stepSubmission(rows, 12, 'next')).toEqual({ id: 13 });
    expect(stepSubmission(rows, 12, 'previous')).toEqual({ id: 11 });
  });

  it('stops at the last row instead of turning the page', () => {
    expect(stepSubmission(rows, 13, 'next')).toBeNull();
    expect(stepSubmission(rows, 13, 'previous')).toEqual({ id: 12 });
  });

  it('is null for a row that is not in the list', () => {
    expect(stepSubmission(rows, 99, 'next')).toBeNull();
    expect(stepSubmission(rows, null, 'previous')).toBeNull();
  });

  it('is null for an empty list', () => {
    expect(stepSubmission([], 11, 'next')).toBeNull();
  });
});
