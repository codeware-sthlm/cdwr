import { describe, expect, it } from 'vitest';

import type { ChatThreadRow } from '../../supabase';

import { sentryAsk, sentryOfTitle } from './sentry';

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
