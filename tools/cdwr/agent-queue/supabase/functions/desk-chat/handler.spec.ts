import { CHAT_TEXT_MAX } from '../_shared/chat-limits';
import { sha256 } from '../_shared/device';

import { READ_MAX, createHandler, parseRequest } from './handler';

const NOW = Date.parse('2026-12-21T10:00:00Z');
const AT = new Date(NOW).toISOString();
const TOKEN = 'mac-token';
const BASE = 'https://x.supabase.co/rest/v1';
const THREAD = '0b6f6c1e-2a3d-4c5e-8f90-1a2b3c4d5e6f';
const ROW = {
  id: THREAD,
  title: 'Why did COD-9 stall?',
  status: 'open',
  created_at: AT,
  updated_at: AT
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

type Options = {
  tokens?: string | undefined;
  serviceKey?: string | undefined;
  /** chat_post result rows, or a status to fail with */
  post?: unknown[] | number;
  threads?: unknown[];
  events?: unknown[];
};

const setup = async (options: Options = {}) => {
  const tokens =
    'tokens' in options
      ? options.tokens
      : JSON.stringify({ mac: await sha256(TOKEN) });
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async (url, init) => {
      const path = url.slice(BASE.length + 1);
      if (path === 'rpc/chat_post' && init.method === 'POST') {
        const post = options.post ?? [
          { thread: THREAD, event: 41, status: 'applied', note: null }
        ];
        return typeof post === 'number' ? json({}, post) : json(post);
      }
      if (path.startsWith('chat_threads?') && init.method === 'GET')
        return json(options.threads ?? [ROW]);
      if (path.startsWith('chat_events?') && init.method === 'GET')
        return json(options.events ?? []);
      return json({}, 404);
    }
  );
  const log = vi.fn();
  const handle = createHandler({
    tokens,
    supabaseUrl: 'https://x.supabase.co/',
    serviceKey: 'serviceKey' in options ? options.serviceKey : 'service',
    fetch,
    now: () => NOW,
    log
  });
  return { fetch, log, handle };
};

const request = (
  payload: unknown,
  { token = TOKEN, method = 'POST' }: { token?: string; method?: string } = {}
) =>
  new Request('https://x.supabase.co/functions/v1/desk-chat', {
    method,
    headers: { Authorization: `Bearer ${token}` },
    body:
      method === 'POST'
        ? typeof payload === 'string'
          ? payload
          : JSON.stringify(payload)
        : undefined
  });

describe('parseRequest', () => {
  it('takes a post on a new thread, trimming the text', () => {
    expect(
      parseRequest({ action: 'post', thread: null, text: '  Hi there \n' })
    ).toEqual({ action: 'post', thread: null, text: 'Hi there' });
  });

  it('takes a post on a thread', () => {
    expect(
      parseRequest({ action: 'post', thread: THREAD, text: 'Hi' })
    ).toEqual({ action: 'post', thread: THREAD, text: 'Hi' });
  });

  it.each([
    { action: 'post', text: 'Hi' },
    { action: 'post', thread: null },
    { action: 'post', thread: null, text: '   ' },
    { action: 'post', thread: null, text: 'x'.repeat(CHAT_TEXT_MAX + 1) },
    { action: 'post', thread: 'not-a-uuid', text: 'Hi' },
    { action: 'post', thread: THREAD.toUpperCase(), text: 'Hi' },
    { action: 'post', thread: null, text: 'Hi', actor: 'phone' }
  ])('refuses a post with %j', (payload) => {
    expect(typeof parseRequest(payload)).toBe('string');
  });

  it('takes a read, after 0 by default', () => {
    expect(parseRequest({ action: 'read', thread: THREAD })).toEqual({
      action: 'read',
      thread: THREAD,
      after: 0
    });
    expect(parseRequest({ action: 'read', thread: THREAD, after: 40 })).toEqual(
      { action: 'read', thread: THREAD, after: 40 }
    );
  });

  it.each([
    { action: 'read' },
    { action: 'read', thread: null },
    { action: 'read', thread: THREAD, after: -1 },
    { action: 'read', thread: THREAD, after: 1.5 },
    { action: 'read', thread: THREAD, after: '40' },
    { action: 'read', thread: THREAD, limit: 10 }
  ])('refuses a read with %j', (payload) => {
    expect(typeof parseRequest(payload)).toBe('string');
  });

  it.each([null, [], 'post', {}, { action: 'list' }])(
    'refuses %j',
    (payload) => {
      expect(typeof parseRequest(payload)).toBe('string');
    }
  );
});

describe('createHandler', () => {
  it('answers a preflight and refuses other methods', async () => {
    const { handle } = await setup();
    expect((await handle(request(null, { method: 'OPTIONS' }))).status).toBe(
      204
    );
    expect((await handle(request(null, { method: 'GET' }))).status).toBe(405);
  });

  it('refuses when not configured', async () => {
    const { handle, fetch } = await setup({ serviceKey: undefined });
    const res = await handle(request({ action: 'read', thread: THREAD }));
    expect(res.status).toBe(500);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a bad token without touching the database', async () => {
    const { handle, fetch, log } = await setup();
    const res = await handle(
      request({ action: 'read', thread: THREAD }, { token: 'wrong' })
    );
    expect(res.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith({ event: 'refused', reason: 'token' });
  });

  it('refuses a body that is not JSON or is malformed', async () => {
    const { handle, fetch } = await setup();
    expect((await handle(request('{'))).status).toBe(400);
    const res = await handle(request({ action: 'post', thread: null }));
    expect(res.status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('posts on a new thread through chat_post, logging no text', async () => {
    const { handle, fetch, log } = await setup();
    const res = await handle(
      request({ action: 'post', thread: null, text: ' Why did COD-9 stall? ' })
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ thread: THREAD, event: 41 });
    const [[url, init]] = fetch.mock.calls;
    expect(url).toBe(`${BASE}/rpc/chat_post`);
    expect(JSON.parse(init.body as string)).toEqual({
      p_thread: null,
      p_actor: 'mac',
      p_at: AT,
      p_text: 'Why did COD-9 stall?'
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain('stall');
  });

  it('answers 409 with the note when the thread is closed', async () => {
    const { handle } = await setup({
      post: [
        {
          thread: THREAD,
          event: null,
          status: 'refused',
          note: 'the thread is closed'
        }
      ]
    });
    const res = await handle(
      request({ action: 'post', thread: THREAD, text: 'Still there?' })
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: 'the thread is closed',
      thread: THREAD
    });
  });

  it('answers 404 for a thread that does not exist', async () => {
    const { handle } = await setup({
      post: [
        {
          thread: THREAD,
          event: null,
          status: 'refused',
          note: 'no such thread'
        }
      ]
    });
    const res = await handle(
      request({ action: 'post', thread: THREAD, text: 'Hi' })
    );
    expect(res.status).toBe(404);
  });

  it('answers 500 when chat_post fails', async () => {
    const { handle } = await setup({ post: 503 });
    const res = await handle(
      request({ action: 'post', thread: null, text: 'Hi' })
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Write failed' });
  });

  it('reads the thread and its events after the given id', async () => {
    const events = [
      { id: 41, at: AT, kind: 'user-text', actor: 'mac', body: { text: 'Hi' } },
      {
        id: 42,
        at: AT,
        kind: 'agent-text',
        actor: null,
        body: { text: 'Hello' }
      }
    ];
    const { handle, fetch } = await setup({ events });
    const res = await handle(
      request({ action: 'read', thread: THREAD, after: 40 })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ thread: ROW, events, more: false });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${BASE}/chat_threads?select=id,title,status,created_at,updated_at&id=eq.${THREAD}`,
      `${BASE}/chat_events?select=id,at,kind,actor,body&thread=eq.${THREAD}&id=gt.40&order=id.asc&limit=${READ_MAX + 1}`
    ]);
  });

  const page = (length: number) =>
    Array.from({ length }, (_, i) => ({
      id: i + 1,
      at: AT,
      kind: 'tool-use',
      actor: null,
      body: {}
    }));

  it('returns the cap and says there is more when a row lies past it', async () => {
    const { handle } = await setup({ events: page(READ_MAX + 1) });
    const res = await handle(request({ action: 'read', thread: THREAD }));
    const body = (await res.json()) as { events: unknown[]; more: boolean };
    expect(body.events).toHaveLength(READ_MAX);
    expect(body.more).toBe(true);
  });

  it('says there is no more when exactly the cap is left', async () => {
    const { handle } = await setup({ events: page(READ_MAX) });
    const res = await handle(request({ action: 'read', thread: THREAD }));
    const body = (await res.json()) as { events: unknown[]; more: boolean };
    expect(body.events).toHaveLength(READ_MAX);
    expect(body.more).toBe(false);
  });

  it('answers 404 for a read of a thread that does not exist', async () => {
    const { handle, fetch } = await setup({ threads: [] });
    const res = await handle(request({ action: 'read', thread: THREAD }));
    expect(res.status).toBe(404);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
