import { describe, expect, it, vi } from 'vitest';

import {
  ChatError,
  closeChat,
  labelChat,
  postChat,
  readChat,
  reopenChat,
  searchChat
} from './chat-client';

const URL_ = 'https://abcdefghij0123456789.supabase.co';
const THREAD = '3f2a9c1e-7b4d-4e8a-9c3b-1a2b3c4d5e6f';

const answering = (status: number, body?: unknown) =>
  vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status
      })
    )
  );

const target = (fetch: typeof globalThis.fetch) => ({
  supabaseUrl: `${URL_}/`,
  controlToken: 'tok',
  fetch
});

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof ChatError ? error.code : 'other';
  }
  return 'resolved';
};

const head = {
  id: THREAD,
  title: 'Why is it stuck',
  status: 'open',
  labels: ['docs'],
  created_at: '2026-12-22T09:00:00Z',
  updated_at: '2026-12-22T10:00:00Z',
  reopened_at: null
};

const sent = (fetch: ReturnType<typeof answering>) => {
  const [url, init] = fetch.mock.calls[0];
  const headers = init?.headers as Record<string, string>;
  return {
    url,
    method: init?.method,
    auth: headers['Authorization'],
    body: JSON.parse(String(init?.body))
  };
};

describe('postChat', () => {
  it('posts the text to desk-chat with the token as the bearer', async () => {
    const fetch = answering(201, { thread: THREAD, event: 12 });
    expect(await postChat(target(fetch), null, 'hello')).toEqual({
      thread: THREAD,
      event: 12
    });
    expect(sent(fetch)).toEqual({
      url: `${URL_}/functions/v1/desk-chat`,
      method: 'POST',
      auth: 'Bearer tok',
      body: { action: 'post', thread: null, text: 'hello' }
    });
  });

  it('names the thread it posts to', async () => {
    const fetch = answering(201, { thread: THREAD, event: 13 });
    await postChat(target(fetch), THREAD, 'again');
    expect(sent(fetch).body).toEqual({
      action: 'post',
      thread: THREAD,
      text: 'again'
    });
  });

  it.each([
    [409, { error: 'the thread is closed' }, 'closed'],
    [409, { error: 'empty message' }, 'refused'],
    [409, undefined, 'refused'],
    [404, { error: 'no such thread' }, 'missing'],
    [401, { error: 'Bad token' }, 'unauthorized'],
    [400, { error: 'Bad text' }, 'failed'],
    [500, { error: 'Write failed' }, 'failed'],
    [200, { thread: THREAD, event: 1 }, 'failed']
  ])('turns %i into %s', async (status, body, code) => {
    expect(
      await codeOf(postChat(target(answering(status, body)), null, 'x'))
    ).toBe(code);
  });

  it('carries the note of a refusal that is not a closed thread', async () => {
    await expect(
      postChat(target(answering(409, { error: 'empty message' })), THREAD, 'x')
    ).rejects.toThrow('empty message');
  });

  it('carries the function’s error text', async () => {
    await expect(
      postChat(target(answering(400, { error: 'Bad text' })), null, 'x')
    ).rejects.toThrow('Bad text');
  });

  it('falls back to the status when the error is no JSON', async () => {
    await expect(postChat(target(answering(502)), null, 'x')).rejects.toThrow(
      'HTTP 502'
    );
  });

  it('fails on a reply that names no message', async () => {
    expect(
      await codeOf(
        postChat(target(answering(201, { thread: THREAD })), null, 'x')
      )
    ).toBe('failed');
  });

  it('fails on a network error', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.reject(new TypeError('offline'))
    );
    expect(await codeOf(postChat(target(fetch), null, 'x'))).toBe('failed');
  });
});

describe('readChat', () => {
  const user = {
    id: 3,
    at: '2026-12-22T09:00:00Z',
    kind: 'user-text',
    actor: 'mac',
    body: { text: 'hi' }
  };
  const odd = {
    id: 4,
    at: '2026-12-22T09:00:01Z',
    kind: 'hologram',
    actor: null,
    body: {}
  };

  it('reads from the start without `after`', async () => {
    const fetch = answering(200, { thread: head, events: [user], more: false });
    const read = await readChat(target(fetch), THREAD);
    expect(sent(fetch).body).toEqual({ action: 'read', thread: THREAD });
    expect(read.thread).toEqual(head);
    expect(read.more).toBe(false);
    expect(read.events).toEqual([{ ...user, kind: 'user-text' }]);
  });

  it('asks for the events after one, and reports that more wait', async () => {
    const fetch = answering(200, { thread: head, events: [user], more: true });
    const read = await readChat(target(fetch), THREAD, 2);
    expect(sent(fetch).body).toEqual({
      action: 'read',
      thread: THREAD,
      after: 2
    });
    expect(read.more).toBe(true);
  });

  it('shows an event it cannot read as unreadable, beside the others', async () => {
    const fetch = answering(200, {
      thread: head,
      events: [user, odd],
      more: false
    });
    const read = await readChat(target(fetch), THREAD);
    expect(read.events.map((e) => e.kind)).toEqual(['user-text', 'unreadable']);
    expect(read.events[1]).toEqual({
      kind: 'unreadable',
      id: 4,
      at: '2026-12-22T09:00:01Z',
      raw: odd
    });
  });

  it.each([
    [404, 'missing'],
    [401, 'unauthorized'],
    [409, 'refused'],
    [500, 'failed']
  ])('turns %i into %s', async (status, code) => {
    expect(
      await codeOf(readChat(target(answering(status, { error: 'x' })), THREAD))
    ).toBe(code);
  });

  it('reads a row from before the migration as one with no labels', async () => {
    const old = {
      id: head.id,
      title: head.title,
      status: head.status,
      created_at: head.created_at,
      updated_at: head.updated_at
    };
    const read = await readChat(
      target(answering(200, { thread: old, events: [], more: false })),
      THREAD
    );
    expect(read.thread).toEqual({ ...old, labels: [], reopened_at: null });
  });

  it('fails on a body that is no thread read', async () => {
    expect(
      await codeOf(readChat(target(answering(200, { events: [] })), THREAD))
    ).toBe('failed');
    expect(
      await codeOf(
        readChat(
          target(
            answering(200, { thread: { id: 1 }, events: [], more: false })
          ),
          THREAD
        )
      )
    ).toBe('failed');
  });
});

describe('closeChat, reopenChat and labelChat', () => {
  it('send their action with the token and answer the row', async () => {
    const closed = { ...head, status: 'closed' };
    const fetch = answering(200, { thread: closed });
    expect(await closeChat(target(fetch), THREAD)).toEqual(closed);
    expect(sent(fetch)).toEqual({
      url: `${URL_}/functions/v1/desk-chat`,
      method: 'POST',
      auth: 'Bearer tok',
      body: { action: 'close', thread: THREAD }
    });

    const reopened = answering(200, {
      thread: { ...head, reopened_at: '2026-12-22T11:00:00Z' }
    });
    expect((await reopenChat(target(reopened), THREAD)).reopened_at).toBe(
      '2026-12-22T11:00:00Z'
    );
    expect(sent(reopened).body).toEqual({ action: 'reopen', thread: THREAD });

    const labelled = answering(200, { thread: head });
    expect(
      (await labelChat(target(labelled), THREAD, ['docs'])).labels
    ).toEqual(['docs']);
    expect(sent(labelled).body).toEqual({
      action: 'label',
      thread: THREAD,
      labels: ['docs']
    });
  });

  it.each([
    [404, 'missing'],
    [401, 'unauthorized'],
    [400, 'failed'],
    [500, 'failed']
  ])('turns %i into %s', async (status, code) => {
    expect(
      await codeOf(
        closeChat(target(answering(status, { error: 'Bad action' })), THREAD)
      )
    ).toBe(code);
  });

  it('carries the text of a 400 from a function not deployed yet', async () => {
    await expect(
      labelChat(target(answering(400, { error: 'Bad action' })), THREAD, [
        'docs'
      ])
    ).rejects.toThrow('Bad action');
  });

  it('fails on a reply with no thread', async () => {
    expect(await codeOf(reopenChat(target(answering(200, {})), THREAD))).toBe(
      'failed'
    );
  });
});

describe('searchChat', () => {
  const hit = {
    thread: THREAD,
    event: 4,
    at: '2026-12-22T09:00:00Z',
    snippet: 'the moon tenant'
  };

  it('sends the query and answers the hits', async () => {
    const fetch = answering(200, { hits: [hit] });
    expect(await searchChat(target(fetch), 'moon')).toEqual([hit]);
    expect(sent(fetch).body).toEqual({ action: 'search', query: 'moon' });
  });

  it.each([
    [400, 'failed'],
    [401, 'unauthorized'],
    [500, 'failed']
  ])('turns %i into %s', async (status, code) => {
    expect(
      await codeOf(searchChat(target(answering(status, { error: 'x' })), 'ab'))
    ).toBe(code);
  });

  it('fails on a reply that is no list of hits', async () => {
    expect(
      await codeOf(searchChat(target(answering(200, { hits: [{}] })), 'ab'))
    ).toBe('failed');
  });
});
