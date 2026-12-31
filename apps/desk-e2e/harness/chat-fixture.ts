// The Chat page's fixture: threads, their events, and a stand-in for the desk-chat and desk-command
// functions that records what the page sent, for a spec to read on `window.__deskCalls`

import type { ChatThreadRow } from '../../desk/src/supabase';

/** What the page sent to the functions, oldest first */
export type DeskCall = { url: string; body: Record<string, unknown> };

const SUPABASE_URL = 'https://fixture.supabase.co';

const THREAD = {
  long: '3f2a9c1e-7b4d-4e8a-9c3b-1a2b3c4d5e01',
  closed: '3f2a9c1e-7b4d-4e8a-9c3b-1a2b3c4d5e02',
  sentry: '3f2a9c1e-7b4d-4e8a-9c3b-1a2b3c4d5e03',
  ideas: '3f2a9c1e-7b4d-4e8a-9c3b-1a2b3c4d5e04',
  merge: '3f2a9c1e-7b4d-4e8a-9c3b-1a2b3c4d5e05',
  running: '3f2a9c1e-7b4d-4e8a-9c3b-1a2b3c4d5e06'
} as const;

/** A title of 100+ characters, so a row truncates it in a list narrower than the title */
const LONG_TITLE =
  'Why does the moon tenant keep failing its health check after every release, and what should we do about it?';

/** A tool name of 100+ characters, with no space to break at */
const LONG_TOOL =
  'mcp__linear__list_issues_with_a_deliberately_long_tool_title_that_has_to_wrap_instead_of_being_cut_off_x';

const at = (minutesAgo: number): string =>
  new Date(Date.now() - minutesAgo * 60_000).toISOString();

const thread = (
  id: string,
  title: string,
  minutesAgo: number,
  status = 'open',
  labels: string[] = []
): ChatThreadRow => ({
  id,
  title,
  status,
  labels,
  created_at: at(minutesAgo + 30),
  updated_at: at(minutesAgo),
  reopened_at: null
});

/** The threads, newest message first */
export const chatThreads: ChatThreadRow[] = [
  thread(THREAD.long, LONG_TITLE, 5, 'open', ['health', 'moon']),
  thread(THREAD.sentry, 'Any new Sentry issues?', 60, 'open', ['sentry']),
  // Listed by an older message, so it does not open first; its events are recent, so the turn runs
  thread(THREAD.running, 'Which tickets wait on review?', 120),
  // Names COD-20 first, so that Not ready card shows the chat icon
  thread(THREAD.ideas, 'COD-20: draft a ticket for the digest', 180),
  thread(THREAD.merge, 'Merge COD-3', 600),
  thread(THREAD.closed, 'An old thread from last week', 60 * 24 * 8, 'closed', [
    'sentry'
  ])
];

type Row = {
  id: number;
  thread: string;
  at: string;
  kind: string;
  actor: string | null;
  body: unknown;
};

const row = (
  threadId: string,
  id: number,
  kind: string,
  body: unknown,
  minutesAgo: number
): Row => ({
  id,
  thread: threadId,
  at: at(minutesAgo),
  kind,
  actor: kind === 'user-text' ? 'mac' : null,
  body
});

const AGENT_MARKDOWN = [
  'Here is what **waits on you**:',
  '',
  '- COD-1 plan approval',
  '- COD-2 PR review',
  '',
  '```ts',
  "const waiting = ['COD-1', 'COD-2'];",
  'console.log(waiting.length);',
  '```',
  '',
  'Run `pnpm cdwr agent status` for the full picture.'
].join('\n');

const events: Row[] = [
  row(THREAD.long, 1, 'user-text', { text: 'What is waiting on me?' }, 28),
  row(THREAD.long, 2, 'agent-text', { text: AGENT_MARKDOWN }, 27),
  row(
    THREAD.long,
    3,
    'tool-use',
    { id: 'tool-1', name: LONG_TOOL, input: { team: 'Codeware', limit: 5 } },
    27
  ),
  row(
    THREAD.long,
    4,
    'tool-result',
    { id: 'tool-1', text: 'COD-1, COD-2', error: false },
    27
  ),
  row(
    THREAD.long,
    5,
    'ticket-draft',
    {
      title: 'Show the health check history on the site pane',
      description: 'The pane shows only the **latest** probe.',
      ready: false
    },
    26
  ),
  row(
    THREAD.long,
    6,
    'command-proposal',
    {
      kind: 'restart',
      args: { tenant: 'moon', app: 'cdwr-cms-moon', sha: null },
      why: 'The moon cms has failed its health check twice'
    },
    26
  ),
  row(
    THREAD.long,
    7,
    'command-proposal',
    {
      kind: 'restart',
      args: { tenant: 'Moon!', app: 'not-an-app' },
      why: 'A restart the function would refuse'
    },
    26
  ),
  row(
    THREAD.long,
    21,
    'ticket-edit',
    {
      ticket: 'COD-12',
      field: 'description',
      before: 'The pane shows only the latest probe.',
      after:
        'The pane shows the last ten probes, newest first, so a flapping check is visible. Each probe carries its status, its time and how long it took to answer, and a failed one names the error the check saw.',
      why: 'The ticket asks for a history, not one probe'
    },
    26
  ),
  row(THREAD.long, 8, 'turn-end', { upto: 1, cost: 0.42, turns: 3 }, 25),
  // `moon` is on the thread already, so only `ops` is offered
  row(THREAD.long, 19, 'label-suggestion', { labels: ['ops', 'moon'] }, 24),
  row(THREAD.sentry, 9, 'user-text', { text: 'Any new Sentry issues?' }, 61),
  row(
    THREAD.sentry,
    10,
    'agent-text',
    { text: 'None since this morning.' },
    60
  ),
  row(THREAD.sentry, 11, 'turn-end', { upto: 9, cost: 0.1, turns: 1 }, 60),
  row(
    THREAD.ideas,
    12,
    'user-text',
    { text: 'Draft a ticket for the digest' },
    181
  ),
  row(THREAD.ideas, 13, 'agent-text', { text: 'Drafting it now.' }, 180),
  row(THREAD.merge, 14, 'user-text', { text: 'Merge COD-3' }, 601),
  row(THREAD.merge, 15, 'agent-text', { text: 'COD-3 is not ready.' }, 600),
  row(
    THREAD.closed,
    16,
    'user-text',
    { text: 'A question from last week' },
    60 * 24 * 8 + 5
  ),
  row(
    THREAD.closed,
    17,
    'agent-text',
    { text: 'An answer from last week.' },
    60 * 24 * 8
  ),
  row(
    THREAD.closed,
    18,
    'turn-end',
    { upto: 16, cost: 0.2, turns: 1 },
    60 * 24 * 8
  ),
  // A turn with no turn-end yet, its tool still running
  row(
    THREAD.running,
    19,
    'user-text',
    { text: 'Which tickets wait on review?' },
    2
  ),
  row(
    THREAD.running,
    20,
    'tool-use',
    {
      id: 'tool-2',
      name: 'mcp__linear__list_issues',
      input: { label: 'agent:review' }
    },
    1
  )
];

/** The text of a message a search looks in: user and agent texts only */
const eventText = (e: Row): string => {
  const body = e.body as { text?: unknown };
  return (e.kind === 'user-text' || e.kind === 'agent-text') &&
    typeof body.text === 'string'
    ? body.text
    : '';
};

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status });

/** The calls the page made, which a spec reads from `window.__deskCalls` */
export const calls: DeskCall[] = [];

let nextCommand = 900;

/** desk-chat reads and posts, and desk-command's reply: applied for a ticket draft and edit, pending for the rest */
export const chatFetch: typeof fetch = (input, init) => {
  const url = String(input);
  const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
  calls.push({ url, body });
  if (url.endsWith('/desk-command'))
    return Promise.resolve(
      json(200, {
        id: ++nextCommand,
        status:
          body.kind === 'chat-file' || body.kind === 'chat-edit'
            ? 'applied'
            : 'pending',
        note: null
      })
    );
  if (body.action === 'search') {
    const query = String(body.query).toLowerCase();
    const hits = events
      .map((e) => ({ e, text: eventText(e) }))
      .filter(({ text }) => text.toLowerCase().includes(query))
      .map(({ e, text }) => ({
        thread: e.thread,
        event: e.id,
        at: e.at,
        snippet: text.slice(0, 120)
      }));
    return Promise.resolve(json(200, { hits }));
  }
  const found = chatThreads.find((t) => t.id === body.thread);
  if (
    found &&
    (body.action === 'close' ||
      body.action === 'reopen' ||
      body.action === 'label')
  ) {
    const next: ChatThreadRow =
      body.action === 'close'
        ? { ...found, status: 'closed' }
        : body.action === 'reopen'
          ? { ...found, status: 'open', reopened_at: at(0) }
          : { ...found, labels: (body.labels as string[]).slice().sort() };
    chatThreads[chatThreads.indexOf(found)] = next;
    return Promise.resolve(json(200, { thread: next }));
  }
  if (body.action === 'post')
    return Promise.resolve(
      json(201, { thread: found?.id ?? THREAD.long, event: 100 })
    );
  if (!found) return Promise.resolve(json(404, { error: 'no such thread' }));
  const after = typeof body.after === 'number' ? body.after : 0;
  return Promise.resolve(
    json(200, {
      thread: found,
      events: events.filter((e) => e.thread === found.id && e.id > after),
      more: false
    })
  );
};

/** The control target the page reads and posts through */
export const chatTarget = {
  supabaseUrl: SUPABASE_URL,
  controlToken: 'fixture',
  fetch: chatFetch
};
