import { describe, expect, it } from 'vitest';

import type { ChatThreadRow } from '../../supabase';

import {
  askOrResume,
  cardThreads,
  namesFirst,
  threadsOf
} from './card-threads';

const thread = (
  id: string,
  title: string,
  at = '2026-10-29T08:00:00Z',
  status: ChatThreadRow['status'] = 'open'
): ChatThreadRow => ({
  id,
  title,
  status,
  labels: [],
  created_at: at,
  updated_at: at,
  reopened_at: null
});

describe('namesFirst', () => {
  it('matches a whole id in any case, also one with several parts', () => {
    expect(namesFirst('Question about CMS-2Z "x"', 'CMS-2Z')).toBe(true);
    expect(namesFirst('question about cms-2z', 'CMS-2Z')).toBe(true);
    expect(
      namesFirst('Question about CDWR-HEADLESS-1A "x"', 'CDWR-HEADLESS-1A')
    ).toBe(true);
    expect(namesFirst('Question about CMS2-1A "x"', 'CMS2-1A')).toBe(true);
  });

  it('keeps longer ids apart, and a ticket named before the id wins', () => {
    expect(namesFirst('Question about CMS-2Z1 "x"', 'CMS-2Z')).toBe(false);
    expect(namesFirst('Question about XCMS-2Z "x"', 'CMS-2Z')).toBe(false);
    expect(namesFirst('Question about COD-123 "x"', 'COD-12')).toBe(false);
    expect(namesFirst('Question about COD-60 "About CMS-2Z"', 'CMS-2Z')).toBe(
      false
    );
    expect(namesFirst('CI-CD broke, see CMS-2Z', 'CMS-2Z')).toBe(true);
  });
});

describe('threadsOf', () => {
  it('lists every thread naming the id first, newest first', () => {
    const threads = [
      thread('a', 'Question about CMS-2Z "Old"', '2026-10-29T09:00:00Z'),
      thread('b', 'Question about CMS-2Z1 "Other"', '2026-10-29T09:30:00Z'),
      thread('c', 'Question about CMS-2Z "New"', '2026-10-29T09:45:00Z'),
      thread(
        'd',
        'Question about COD-12 "About CMS-2Z"',
        '2026-10-29T09:50:00Z'
      )
    ];
    expect(threadsOf(threads, 'CMS-2Z').map((t) => t.id)).toEqual(['c', 'a']);
    expect(threadsOf(threads, 'CMS-2Z1').map((t) => t.id)).toEqual(['b']);
    expect(threadsOf(threads, 'COD-12').map((t) => t.id)).toEqual(['d']);
    expect(threadsOf(threads, 'CMS-30')).toEqual([]);
  });
});

describe('cardThreads', () => {
  it('has no press and no count without a thread', () => {
    expect(
      cardThreads([thread('a', 'Question about COD-123')], 'COD-12')
    ).toEqual({ count: 0, open: undefined, press: null });
  });

  it('opens the newest open thread before a newer closed one', () => {
    const threads = [
      thread('a', 'Question about COD-12', '2026-10-29T08:00:00Z'),
      thread('b', 'Question about COD-12', '2026-10-29T09:00:00Z'),
      thread('c', 'Question about COD-12', '2026-10-29T10:00:00Z', 'closed')
    ];
    const got = cardThreads(threads, 'COD-12');
    expect(got.count).toBe(3);
    expect(got.open?.id).toBe('b');
    expect(got.press).toEqual({ kind: 'chat-thread', thread: 'b' });
  });

  it('opens the newest closed thread read-only when every thread is closed', () => {
    const threads = [
      thread('a', 'Question about COD-12', '2026-10-29T08:00:00Z', 'closed'),
      thread('b', 'Question about COD-12', '2026-10-29T09:00:00Z', 'closed')
    ];
    expect(cardThreads(threads, 'COD-12')).toEqual({
      count: 2,
      open: undefined,
      press: { kind: 'chat-thread', thread: 'b' }
    });
  });
});

describe('askOrResume', () => {
  const ask = { kind: 'ask', text: 'Question about COD-12: ' } as const;

  it('resumes the open thread, else asks, never resuming a closed one', () => {
    expect(
      askOrResume([thread('a', 'Question about COD-12')], 'COD-12', ask)
    ).toEqual({ kind: 'chat-thread', thread: 'a' });
    expect(
      askOrResume(
        [thread('a', 'Question about COD-12', undefined, 'closed')],
        'COD-12',
        ask
      )
    ).toBe(ask);
    expect(askOrResume([], 'COD-12', ask)).toBe(ask);
  });
});
