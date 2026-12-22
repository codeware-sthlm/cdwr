// Web APIs only, so the same file runs in Deno on Supabase and under vitest
import {
  CHAT_LABELS_MAX,
  CHAT_SEARCH_MAX,
  CHAT_SEARCH_MIN,
  CHAT_TEXT_MAX,
  normalizeChatLabels
} from '../_shared/chat-limits.ts';
import { deviceFor, parseTokens } from '../_shared/device.ts';
import { keyHeaders } from '../_shared/keys.ts';

/** The most events one read returns; `more` says there are newer ones */
export const READ_MAX = 500;

/** A chat thread's id, as gen_random_uuid() writes it */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type ChatRequest =
  | { action: 'post'; thread: string | null; text: string }
  | { action: 'read'; thread: string; after: number }
  | { action: 'close' | 'reopen'; thread: string }
  | { action: 'label'; thread: string; labels: string[] }
  | { action: 'search'; query: string };

/** The most threads one search returns */
export const SEARCH_MAX = 50;

export type HandlerOptions = {
  /** `{device: hex sha256 of its token}`, as JSON */
  tokens: string | undefined;
  supabaseUrl: string | undefined;
  serviceKey: string | undefined;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => number;
  log?: (line: Record<string, unknown>) => void;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The request, or why it is malformed */
export const parseRequest = (payload: unknown): ChatRequest | string => {
  if (!isRecord(payload)) return 'Not an object';
  const { action } = payload;
  const keys = Object.keys(payload);
  if (action === 'post') {
    const message = `post takes a thread id or null and a text of 1 to ${CHAT_TEXT_MAX} characters`;
    const { thread, text } = payload;
    if (
      keys.some((k) => !['action', 'thread', 'text'].includes(k)) ||
      (thread !== null && (typeof thread !== 'string' || !UUID.test(thread))) ||
      typeof text !== 'string'
    )
      return message;
    const trimmed = text.trim();
    if (trimmed === '' || trimmed.length > CHAT_TEXT_MAX) return message;
    return { action, thread, text: trimmed };
  }
  if (action === 'read') {
    const message =
      'read takes a thread id and an optional event id to read after';
    const { thread, after = 0 } = payload;
    if (
      keys.some((k) => !['action', 'thread', 'after'].includes(k)) ||
      typeof thread !== 'string' ||
      !UUID.test(thread) ||
      typeof after !== 'number' ||
      !Number.isSafeInteger(after) ||
      after < 0
    )
      return message;
    return { action, thread, after };
  }
  if (action === 'close' || action === 'reopen') {
    const { thread } = payload;
    if (
      keys.some((k) => !['action', 'thread'].includes(k)) ||
      typeof thread !== 'string' ||
      !UUID.test(thread)
    )
      return `${action} takes a thread id`;
    return { action, thread };
  }
  if (action === 'label') {
    const message = `label takes a thread id and a list of at most ${CHAT_LABELS_MAX} labels, each 1 to 24 of a-z, 0-9 and -`;
    const { thread, labels } = payload;
    if (
      keys.some((k) => !['action', 'thread', 'labels'].includes(k)) ||
      typeof thread !== 'string' ||
      !UUID.test(thread) ||
      !Array.isArray(labels) ||
      labels.length > CHAT_LABELS_MAX * 4 ||
      !labels.every((l): l is string => typeof l === 'string')
    )
      return message;
    const normalized = normalizeChatLabels(labels);
    return normalized ? { action, thread, labels: normalized } : message;
  }
  if (action === 'search') {
    const message = `search takes a query of ${CHAT_SEARCH_MIN} to ${CHAT_SEARCH_MAX} characters`;
    const { query } = payload;
    if (
      keys.some((k) => !['action', 'query'].includes(k)) ||
      typeof query !== 'string'
    )
      return message;
    const trimmed = query.trim();
    if (trimmed.length < CHAT_SEARCH_MIN || trimmed.length > CHAT_SEARCH_MAX)
      return message;
    return { action, query: trimmed };
  }
  return 'Bad action: post, read, close, reopen, label or search';
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type'
};

const reply = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'content-type': 'application/json; charset=utf-8' }
  });

type PostRow = {
  thread: string | null;
  event: number | null;
  status: 'applied' | 'refused';
  note: string | null;
};

export const createHandler = ({
  tokens,
  supabaseUrl,
  serviceKey,
  fetch,
  now = () => Date.now(),
  log = (line) => console.log(JSON.stringify(line))
}: HandlerOptions) => {
  const base = `${(supabaseUrl ?? '').replace(/\/$/, '')}/rest/v1`;
  const rest = (
    path: string,
    init: { method: string; body?: unknown }
  ): Promise<Response> =>
    fetch(`${base}/${path}`, {
      method: init.method,
      headers: {
        ...keyHeaders(serviceKey ?? ''),
        'Content-Type': 'application/json'
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body)
    });

  const read = async <T>(path: string): Promise<T[]> => {
    const res = await rest(path, { method: 'GET' });
    if (!res.ok) throw new Error(`read ${res.status}`);
    const rows: unknown = await res.json();
    return Array.isArray(rows) ? (rows as T[]) : [];
  };

  /** Posts through `chat_post`, which checks the thread and stores the row in one transaction */
  const post = async (
    request: Extract<ChatRequest, { action: 'post' }>,
    device: string
  ): Promise<Response> => {
    const res = await rest('rpc/chat_post', {
      method: 'POST',
      body: {
        p_thread: request.thread,
        p_actor: device,
        p_at: new Date(now()).toISOString(),
        p_text: request.text
      }
    });
    if (!res.ok) throw new Error(`chat_post ${res.status}`);
    const [row] = (await res.json()) as PostRow[];
    if (row?.status === 'applied' && typeof row.event === 'number') {
      log({
        event: 'posted',
        device,
        thread: row.thread,
        id: row.event
      });
      return reply(201, { thread: row.thread, event: row.event });
    }
    if (row?.status !== 'refused')
      throw new Error('chat_post returned no event');
    log({
      event: 'refused',
      reason: row.note,
      device,
      thread: request.thread
    });
    return reply(row.note === 'no such thread' ? 404 : 409, {
      error: row.note ?? 'refused',
      thread: row.thread
    });
  };

  /** The thread's row and its events after `after`, oldest first */
  const readThread = async (
    request: Extract<ChatRequest, { action: 'read' }>,
    device: string
  ): Promise<Response> => {
    const [thread] = await read<Record<string, unknown>>(
      // Every column, so the labels come along once the labels migration is in, and nothing breaks before
      `chat_threads?select=*&id=eq.${request.thread}`
    );
    if (!thread) return reply(404, { error: 'no such thread' });
    const events = await read<Record<string, unknown>>(
      `chat_events?select=id,at,kind,actor,body&thread=eq.${request.thread}&id=gt.${request.after}&order=id.asc&limit=${READ_MAX + 1}`
    );
    log({
      event: 'read',
      device,
      thread: request.thread,
      after: request.after,
      count: events.length
    });
    // One row past the cap says whether there are newer ones, so a full page never asks again
    return reply(200, {
      thread,
      events: events.slice(0, READ_MAX),
      more: events.length > READ_MAX
    });
  };

  /** Closes, reopens or labels a thread; answers its updated row, 404 for a missing one */
  const update = async (
    request: Extract<ChatRequest, { action: 'close' | 'reopen' | 'label' }>,
    device: string
  ): Promise<Response> => {
    const res =
      request.action === 'label'
        ? await rest('rpc/chat_set_labels', {
            method: 'POST',
            body: { p_thread: request.thread, p_labels: request.labels }
          })
        : await rest('rpc/chat_set_status', {
            method: 'POST',
            body: {
              p_thread: request.thread,
              p_status: request.action === 'close' ? 'closed' : 'open',
              p_at: new Date(now()).toISOString()
            }
          });
    if (!res.ok) throw new Error(`${request.action} ${res.status}`);
    const rows: unknown = await res.json();
    const [thread] = Array.isArray(rows) ? rows : [];
    if (!thread) return reply(404, { error: 'no such thread' });
    log({ event: request.action, device, thread: request.thread });
    return reply(200, { thread });
  };

  /** The threads whose messages hold the query, newest match first */
  const search = async (
    request: Extract<ChatRequest, { action: 'search' }>,
    device: string
  ): Promise<Response> => {
    const res = await rest('rpc/chat_search', {
      method: 'POST',
      body: { p_query: request.query, p_limit: SEARCH_MAX }
    });
    if (!res.ok) throw new Error(`chat_search ${res.status}`);
    const rows: unknown = await res.json();
    const hits = Array.isArray(rows) ? rows : [];
    // The query is message text, so only its length is logged
    log({
      event: 'search',
      device,
      length: request.query.length,
      count: hits.length
    });
    return reply(200, { hits });
  };

  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS')
      return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'POST') return reply(405, { error: 'POST only' });

    const table = parseTokens(tokens);
    if (!table || !supabaseUrl || !serviceKey) {
      log({ event: 'not configured' });
      return reply(500, { error: 'Not configured' });
    }

    const device = await deviceFor(table, request.headers.get('authorization'));
    if (!device) {
      log({ event: 'refused', reason: 'token' });
      return reply(401, { error: 'Bad token' });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(await request.text());
    } catch {
      return reply(400, { error: 'Not JSON' });
    }
    const parsed = parseRequest(payload);
    if (typeof parsed === 'string') {
      log({ event: 'refused', reason: 'malformed', device });
      return reply(400, { error: parsed });
    }

    try {
      switch (parsed.action) {
        case 'post':
          return await post(parsed, device);
        case 'read':
          return await readThread(parsed, device);
        case 'search':
          return await search(parsed, device);
        default:
          return await update(parsed, device);
      }
    } catch (error) {
      log({
        event: `${parsed.action} failed`,
        reason: error instanceof Error ? error.message : String(error)
      });
      return reply(500, {
        error:
          parsed.action === 'read' || parsed.action === 'search'
            ? 'Read failed'
            : 'Write failed'
      });
    }
  };
};
