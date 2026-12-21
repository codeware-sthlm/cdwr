// Web APIs only, so the same file runs in Deno on Supabase and under vitest
import { deviceFor, parseTokens } from '../_shared/device.ts';
import { keyHeaders } from '../_shared/keys.ts';

/** The longest message the desk may post, in characters after trimming */
export const TEXT_MAX = 8000;

/** The most events one read returns; `more` says there are newer ones */
export const READ_MAX = 500;

/** A chat thread's id, as gen_random_uuid() writes it */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type ChatRequest =
  | { action: 'post'; thread: string | null; text: string }
  | { action: 'read'; thread: string; after: number };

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
    const message = `post takes a thread id or null and a text of 1 to ${TEXT_MAX} characters`;
    const { thread, text } = payload;
    if (
      keys.some((k) => !['action', 'thread', 'text'].includes(k)) ||
      (thread !== null && (typeof thread !== 'string' || !UUID.test(thread))) ||
      typeof text !== 'string'
    )
      return message;
    const trimmed = text.trim();
    if (trimmed === '' || trimmed.length > TEXT_MAX) return message;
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
  return 'Bad action: post or read';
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
      `chat_threads?select=id,title,status,created_at,updated_at&id=eq.${request.thread}`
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
      return parsed.action === 'post'
        ? await post(parsed, device)
        : await readThread(parsed, device);
    } catch (error) {
      log({
        event: `${parsed.action} failed`,
        reason: error instanceof Error ? error.message : String(error)
      });
      return reply(500, {
        error: parsed.action === 'post' ? 'Write failed' : 'Read failed'
      });
    }
  };
};
