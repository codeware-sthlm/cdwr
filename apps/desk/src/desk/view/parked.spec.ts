import { describe, expect, it } from 'vitest';

import { parkedPlain, prWaitPlain } from './parked';

describe('parkedPlain', () => {
  it('says what a parked ticket waits on', () => {
    expect(parkedPlain({ ticket: 'A', wait: 'ci' })).toBe('waits on CI');
    expect(parkedPlain({ ticket: 'A', wait: 'ci', resolved: true })).toBe(
      'CI done, resumes next'
    );
  });

  it('says the ticket is not handed over yet once it has a PR', () => {
    const pr = 7;
    expect(parkedPlain({ ticket: 'A', wait: 'ci', pr })).toBe(
      'waits on CI, not handed to you yet'
    );
    expect(parkedPlain({ ticket: 'A', wait: 'ci', pr, resolved: true })).toBe(
      'CI done, resumes next, not handed to you yet'
    );
  });

  it('leaves it off once the PR merged or closed', () => {
    const pr = 7;
    for (const outcome of ['merged', 'closed'])
      expect(
        parkedPlain({ ticket: 'A', wait: 'ci', pr, resolved: true, outcome })
      ).toBe(`CI ${outcome}, resumes next`);
  });

  it('leaves a review wait without it', () => {
    const pr = 7;
    const parked = { ticket: 'A', wait: 'ci', pr };
    expect(prWaitPlain({ prWaits: new Map([['A', parked]]) }, 'A')).toBe(
      'Review fixes: waits on CI'
    );
  });
});
