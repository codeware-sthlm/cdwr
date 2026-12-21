import { describe, expect, it } from 'vitest';

import { isIdle } from './activity';
import { IDLE_MS, isCollabCollection, roomKey } from './constants';

describe('isIdle', () => {
  it('is idle at the threshold, not before', () => {
    expect(isIdle(0, IDLE_MS - 1)).toBe(false);
    expect(isIdle(0, IDLE_MS)).toBe(true);
  });

  it('honours a custom threshold', () => {
    expect(isIdle(100, 150, 50)).toBe(true);
  });
});

describe('constants', () => {
  it('builds a room key', () => {
    expect(roomKey('moon', 'pages', 7)).toBe('moon:pages:7');
  });

  it('recognises collab collections', () => {
    expect(isCollabCollection('pages')).toBe(true);
    expect(isCollabCollection('users')).toBe(false);
  });
});
