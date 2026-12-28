import { describe, expect, it } from 'vitest';

import type { ChatThreadRow } from '../../supabase';

import { namesFirst, sentryAsk, sentryOfTitle, threadsOf } from './sentry';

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

describe('sentryAsk', () => {
  const row = { id: 'COD-4', shortId: 'CMS-2Z', title: 'CMS-2Z: page fails' };

  it('starts a thread about the short id and what fails when there is none', () => {
    expect(sentryAsk(row, [])).toEqual({
      count: 0,
      press: { kind: 'ask', text: 'Question about CMS-2Z "page fails": ' }
    });
  });

  it('counts every thread and resumes the newest open one', () => {
    const threads = [
      thread('a', 'Question about CMS-2Z', '2026-10-29T08:00:00Z'),
      thread('b', 'Question about CMS-2Z', '2026-10-29T09:00:00Z', 'closed')
    ];
    expect(sentryAsk(row, threads)).toEqual({
      count: 2,
      press: { kind: 'chat-thread', thread: 'a' }
    });
    expect(sentryAsk(row, threads.slice(1)).press.kind).toBe('ask');
  });

  it('goes by the ticket for a card without a short id', () => {
    expect(
      sentryAsk({ id: 'COD-4', shortId: null, title: 'Odd event' }, []).press
    ).toEqual({ kind: 'ask', text: 'Question about COD-4 "Odd event": ' });
  });
});

describe('sentryOfTitle', () => {
  it('finds the row a title names first, reading nothing for a title without an id', () => {
    const rows = [{ id: 'COD-4', shortId: 'CMS-2Z' }];
    expect(sentryOfTitle('Question about CMS-2Z', () => rows)).toBe(rows[0]);
    expect(sentryOfTitle('Question about CMS-30', () => rows)).toBeUndefined();
    expect(
      sentryOfTitle('Docs search finds nothing', () => {
        throw new Error('read');
      })
    ).toBeUndefined();
  });
});
