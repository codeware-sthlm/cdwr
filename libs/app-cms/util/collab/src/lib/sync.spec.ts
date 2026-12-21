import { describe, expect, it } from 'vitest';

import { SYNC_REPLY_FALLBACK_MS } from './constants';
import { syncReplyDelay } from './sync';

describe('syncReplyDelay', () => {
  const tabs = ['c', 'a', 'req', 'b'];

  it.each([
    ['a', 0],
    ['b', 1],
    ['c', 2]
  ])('tab %s has rank %s', (tab, rank) => {
    expect(syncReplyDelay(tab, tabs, 'req')).toBe(
      rank * SYNC_REPLY_FALLBACK_MS
    );
  });

  it('ranks a tab missing from the list last', () => {
    expect(syncReplyDelay('z', tabs, 'req')).toBe(3 * SYNC_REPLY_FALLBACK_MS);
  });
});
