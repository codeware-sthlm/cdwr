import { stepKeyDirection, stepSubmission } from './submission-step';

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

describe('stepKeyDirection', () => {
  type Modifiers = Partial<
    Pick<KeyboardEvent, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>
  >;
  const key = (value: string, modifiers: Modifiers = {}) => ({
    key: value,
    altKey: modifiers.altKey ?? false,
    ctrlKey: modifiers.ctrlKey ?? false,
    metaKey: modifiers.metaKey ?? false,
    shiftKey: modifiers.shiftKey ?? false
  });

  it.each([
    ['j', 'next'],
    ['ArrowRight', 'next'],
    ['k', 'previous'],
    ['ArrowLeft', 'previous']
  ])('steps %s to the %s row', (value, direction) => {
    expect(stepKeyDirection(key(value))).toBe(direction);
  });

  it('steps with Caps Lock on', () => {
    expect(stepKeyDirection(key('J'))).toBe('next');
    expect(stepKeyDirection(key('K'))).toBe('previous');
  });

  it('leaves other keys alone', () => {
    expect(stepKeyDirection(key('Escape'))).toBeNull();
    expect(stepKeyDirection(key('ArrowDown'))).toBeNull();
  });

  it('leaves a key with a modifier alone', () => {
    expect(stepKeyDirection(key('j', { metaKey: true }))).toBeNull();
    expect(stepKeyDirection(key('ArrowLeft', { altKey: true }))).toBeNull();
    expect(stepKeyDirection(key('k', { ctrlKey: true }))).toBeNull();
    expect(stepKeyDirection(key('J', { shiftKey: true }))).toBeNull();
  });
});
