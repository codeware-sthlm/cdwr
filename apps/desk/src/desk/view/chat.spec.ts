import { describe, expect, it } from 'vitest';

import {
  type ChatEventKind,
  type ChatEventOf,
  type ChatThread,
  parseChatEvent
} from '../chat';
import { checkProposal } from '../command-args';
import {
  type CommandRowLike,
  PENDING_MAX_MS,
  REFUSED_SHOW_MS
} from '../commands';
import { DAY_MS } from '../format';
import type { ChatAct } from '../state';

import {
  STALE_TURN_MS,
  type ThreadFilter,
  type ToolPart,
  chatMessages,
  chatSource,
  draftState,
  filterThreads,
  proposalConfirm,
  proposalState,
  stopText,
  suggestedLabels,
  toolName,
  toolsSummary,
  turnState,
  usedLabels
} from './chat';

const event = <K extends ChatEventKind>(
  id: number,
  kind: K,
  body: ChatEventOf<K>['body']
) =>
  parseChatEvent({ id, at: '2026-12-21T14:02:00Z', kind, actor: null, body });

describe('chatMessages', () => {
  it('makes one message of each user text and one of each run of the agent between them', () => {
    const messages = chatMessages([
      event(1, 'user-text', { text: 'hi' }),
      event(2, 'agent-text', { text: 'one' }),
      event(3, 'agent-text', { text: 'two' }),
      event(4, 'turn-end', { upto: 1 }),
      event(5, 'user-text', { text: 'again' }),
      event(6, 'agent-text', { text: 'three' })
    ]);
    expect(messages.map((m) => [m.from, m.id])).toEqual([
      ['user', 1],
      ['agent', 2],
      ['user', 5],
      ['agent', 6]
    ]);
    const first = messages[1];
    expect(first.from === 'agent' && first.parts.map((p) => p.kind)).toEqual([
      'text',
      'text',
      'end'
    ]);
  });

  it('folds consecutive tool calls into one part and pairs each result with its tool-use', () => {
    const [message] = chatMessages([
      event(1, 'tool-use', { id: 'a', name: 'search', input: { q: 'x' } }),
      event(2, 'tool-use', { id: 'b', name: 'read' }),
      event(3, 'tool-result', { id: 'a', text: 'found', error: false })
    ]);
    if (message.from !== 'agent') throw new Error('agent message expected');
    expect(message.parts).toHaveLength(1);
    const [group] = message.parts;
    if (group.kind !== 'tools') throw new Error('tools part expected');
    expect(group.id).toBe(1);
    expect(group.tools).toHaveLength(2);
    expect(group.tools[0]).toMatchObject({
      kind: 'tool',
      name: 'search',
      result: { text: 'found', error: false }
    });
    expect(group.tools[1]).toMatchObject({ kind: 'tool', result: null });
  });

  it('starts a new group after any other part', () => {
    const [message] = chatMessages([
      event(1, 'tool-use', { id: 'a', name: 'search' }),
      event(2, 'agent-text', { text: 'looking' }),
      event(3, 'tool-use', { id: 'b', name: 'read' }),
      event(4, 'tool-use', { id: 'c', name: 'read' }),
      event(5, 'turn-end', { upto: 1 }),
      event(6, 'tool-use', { id: 'd', name: 'read' })
    ]);
    if (message.from !== 'agent') throw new Error('agent message expected');
    expect(
      message.parts.map((p) => [
        p.kind,
        p.kind === 'tools' ? p.tools.length : 0
      ])
    ).toEqual([
      ['tools', 1],
      ['text', 0],
      ['tools', 2],
      ['end', 0],
      ['tools', 1]
    ]);
  });

  it('lets a late result reach its tool-use in an earlier group', () => {
    const [message] = chatMessages([
      event(1, 'tool-use', { id: 'a', name: 'search' }),
      event(2, 'agent-text', { text: 'waiting' }),
      event(3, 'tool-result', { id: 'a', text: 'boom', error: true })
    ]);
    if (message.from !== 'agent') throw new Error('agent message expected');
    expect(message.parts.map((p) => p.kind)).toEqual(['tools', 'text']);
    const [group] = message.parts;
    if (group.kind !== 'tools') throw new Error('tools part expected');
    expect(group.tools[0].result).toEqual({ text: 'boom', error: true });
  });

  it('shows a result with no tool-use as a tool that joins the group', () => {
    const [message] = chatMessages([
      event(2, 'tool-use', { id: 'a', name: 'search' }),
      event(3, 'tool-result', { id: 'gone', text: 'late', error: true })
    ]);
    if (message.from !== 'agent') throw new Error('agent message expected');
    expect(message.parts).toEqual([
      expect.objectContaining({
        kind: 'tools',
        id: 2,
        tools: [
          expect.objectContaining({ name: 'search' }),
          expect.objectContaining({
            kind: 'tool',
            name: 'result',
            result: { text: 'late', error: true }
          })
        ]
      })
    ]);
  });
});

const tool = (name: string, error?: boolean): ToolPart => ({
  kind: 'tool',
  id: 1,
  name,
  input: undefined,
  inputText: undefined,
  result: error === undefined ? null : { text: '', error }
});

describe('toolName', () => {
  it('drops the mcp prefix and server, and keeps any other name', () => {
    expect(toolName('mcp__linear__list_issues')).toBe('list_issues');
    expect(toolName('mcp__claude_ai_Sentry__search_issues')).toBe(
      'search_issues'
    );
    expect(toolName('Grep')).toBe('Grep');
  });
});

describe('toolsSummary', () => {
  it.each([
    [[tool('Grep')], '1 tool call · Grep', 0],
    [
      [
        tool('Grep'),
        tool('Read'),
        tool('mcp__linear__list_issues'),
        tool('Read')
      ],
      '4 tool calls · Grep, Read, list_issues',
      0
    ],
    [
      [tool('A'), tool('B'), tool('C'), tool('D'), tool('E')],
      '5 tool calls · A, B, C +2',
      0
    ],
    [
      [tool('Grep', true), tool('Read', false), tool('Bash', true), tool('X')],
      '4 tool calls · Grep, Read, Bash +1',
      2
    ]
  ])('reads %#', (tools, label, failed) => {
    expect(toolsSummary(tools)).toEqual({ label, failed });
  });
});

describe('turnState', () => {
  const NOW = Date.parse('2026-12-21T14:03:00Z');
  const ask = event(1, 'user-text', { text: 'hi' });

  it('is working with no tool while nothing runs', () => {
    expect(turnState([ask], false, NOW)).toEqual({
      state: 'working',
      tool: null,
      minutes: 0
    });
  });

  it('names the running tool, and a file for Read', () => {
    expect(
      turnState(
        [
          ask,
          event(2, 'tool-use', { id: 'a', name: 'mcp__linear__get_issue' })
        ],
        false,
        NOW
      )
    ).toEqual({ state: 'working', tool: 'Running get_issue', minutes: 0 });
    expect(
      turnState(
        [
          ask,
          event(2, 'tool-use', {
            id: 'a',
            name: 'Read',
            input: { file_path: '/repo/apps/desk/chat.ts' }
          })
        ],
        false,
        NOW
      )
    ).toEqual({ state: 'working', tool: 'Reading chat.ts', minutes: 0 });
    expect(
      turnState(
        [ask, event(2, 'tool-use', { id: 'a', name: 'Read', input: {} })],
        false,
        NOW
      )
    ).toEqual({ state: 'working', tool: 'Running Read', minutes: 0 });
  });

  it('has no tool once its result is in', () => {
    expect(
      turnState(
        [
          ask,
          event(2, 'tool-use', { id: 'a', name: 'Grep' }),
          event(3, 'tool-result', { id: 'a', text: '', error: false })
        ],
        false,
        NOW
      )
    ).toEqual({ state: 'working', tool: null, minutes: 0 });
  });

  it('is idle once a turn-end answers the newest user text', () => {
    expect(
      turnState([ask, event(2, 'turn-end', { upto: 1 })], false, NOW)
    ).toEqual({ state: 'idle' });
    expect(
      turnState(
        [
          ask,
          event(2, 'turn-end', { upto: 1 }),
          event(3, 'user-text', { text: 'more' })
        ],
        false,
        NOW
      )
    ).toEqual({ state: 'working', tool: null, minutes: 0 });
  });

  it('is idle for a closed or empty thread', () => {
    expect(turnState([ask], true, NOW)).toEqual({ state: 'idle' });
    expect(turnState([], false, NOW)).toEqual({ state: 'idle' });
  });

  it('is stale when the newest event is over 10 minutes old', () => {
    const at = Date.parse('2026-12-21T14:02:00Z');
    expect(turnState([ask], false, at + STALE_TURN_MS)).toEqual({
      state: 'working',
      tool: null,
      minutes: 0
    });
    expect(turnState([ask], false, at + STALE_TURN_MS + 61_000)).toEqual({
      state: 'stale',
      tool: null,
      minutes: 11
    });
  });

  it('stays stale with a tool still running, and names the tool', () => {
    const at = Date.parse('2026-12-21T14:02:00Z');
    const use = event(2, 'tool-use', { id: 'b', name: 'Bash', input: {} });
    expect(
      turnState([ask, { ...use, at: ask.at }], false, at + 12 * 60_000)
    ).toEqual({ state: 'stale', tool: 'Running Bash', minutes: 12 });
  });
});

describe('draftState', () => {
  const none = new Map<string, never>();
  it('is idle without a row or a press', () => {
    expect(draftState(7, none, new Map())).toEqual({ state: 'idle' });
  });

  it('reads the command rows first: filed beats pending beats refused', () => {
    const acts = new Map<number, ChatAct>([[7, { state: 'sending' }]]);
    expect(
      draftState(7, new Map([['7', { state: 'applied', at: null }]]), acts)
    ).toEqual({ state: 'filed' });
    expect(
      draftState(7, new Map([['7', { state: 'pending' }]]), new Map())
    ).toEqual({ state: 'pending' });
    expect(
      draftState(
        7,
        new Map([['7', { state: 'refused', note: 'no' }]]),
        new Map()
      )
    ).toEqual({ state: 'refused', note: 'no' });
  });

  it('follows this desk’s own press until a row arrives', () => {
    const state = (act: ChatAct) =>
      draftState(7, none, new Map<number, ChatAct>([[7, act]]));
    expect(state({ state: 'sending' })).toEqual({ state: 'pending' });
    expect(state({ state: 'sent', status: 'pending', note: null })).toEqual({
      state: 'pending'
    });
    expect(state({ state: 'sent', status: 'applied', note: null })).toEqual({
      state: 'filed'
    });
    expect(state({ state: 'refused', note: 'bad' })).toEqual({
      state: 'refused',
      note: 'bad'
    });
  });
});

describe('draftState, row against press', () => {
  const sent: ChatAct = { state: 'sent', status: 'pending', note: null };
  const acts = new Map<number, ChatAct>([[7, sent]]);

  it('lets a refused row win over this desk’s sent press, and brings the button back', () => {
    expect(
      draftState(
        7,
        new Map([['7', { state: 'refused', note: 'Linear said no' }]]),
        acts
      )
    ).toEqual({ state: 'refused', note: 'Linear said no' });
  });

  it('lets an expired row win over the press, so the button is back', () => {
    expect(draftState(7, new Map([['7', { state: 'expired' }]]), acts)).toEqual(
      { state: 'idle' }
    );
  });

  it('keeps showing a press in flight over a refused row', () => {
    expect(
      draftState(
        7,
        new Map([['7', { state: 'refused', note: 'no' }]]),
        new Map<number, ChatAct>([[7, { state: 'sending' }]])
      )
    ).toEqual({ state: 'pending' });
  });
});

describe('proposalState', () => {
  const NOW = Date.parse('2026-12-22T12:00:00Z');
  const AT = '2026-12-22T10:00:00Z';
  const proposal = () =>
    event(5, 'command-proposal', {
      kind: 'merge',
      args: { ticket: 'COD-12', pr: 5 },
      why: null
    });
  const item = (at: string) => {
    const e = proposal();
    return e.kind === 'command-proposal' ? { ...e, at } : e;
  };
  const row = (
    id: number,
    status: string,
    extra: Partial<CommandRowLike> = {}
  ): CommandRowLike => ({
    id,
    at: '2026-12-22T10:05:00Z',
    // jsonb hands the keys back in another order
    args: { pr: 5, ticket: 'COD-12' },
    host: 'nuc',
    kind: 'merge',
    status,
    applied_at: status === 'pending' ? null : '2026-12-22T10:06:00Z',
    note: null,
    ...extra
  });
  const state = (rows: CommandRowLike[], act?: ChatAct, at = AT, now = NOW) => {
    const e = item(at);
    if (e.kind !== 'command-proposal') throw new Error('not a proposal');
    return proposalState(e, rows, 'nuc', act, now);
  };

  it('is open with no row and no press', () => {
    expect(state([])).toEqual({ state: 'open' });
  });

  it('follows the row after a reload, whatever the order of the args’ keys', () => {
    expect(state([row(1, 'pending')])).toEqual({ state: 'pending' });
    expect(state([row(1, 'applied', { note: 'merged' })])).toEqual({
      state: 'applied',
      note: 'merged'
    });
    expect(
      state(
        [row(1, 'refused', { note: 'PR is not green' })],
        undefined,
        AT,
        Date.parse('2026-12-22T10:10:00Z')
      )
    ).toEqual({
      state: 'refused',
      note: 'PR is not green'
    });
  });

  it('takes the newest of the matching rows', () => {
    expect(state([row(2, 'applied'), row(1, 'refused')])).toEqual({
      state: 'applied',
      note: null
    });
  });

  it('ignores rows of another kind, args, host or from before the proposal', () => {
    expect(state([row(1, 'applied', { kind: 'copilot' })])).toEqual({
      state: 'open'
    });
    expect(
      state([row(1, 'applied', { args: { ticket: 'COD-12', pr: 6 } })])
    ).toEqual({ state: 'open' });
    expect(state([row(1, 'applied', { host: 'mac' })])).toEqual({
      state: 'open'
    });
    expect(state([row(1, 'applied', { at: '2026-12-22T09:00:00Z' })])).toEqual({
      state: 'open'
    });
  });

  it('lets this desk’s press stand in until its row arrives', () => {
    expect(state([], { state: 'sending' })).toEqual({ state: 'sending' });
    expect(state([], { state: 'sent', status: 'pending', note: null })).toEqual(
      { state: 'pending' }
    );
    expect(
      state([], { state: 'sent', status: 'applied', note: 'done' })
    ).toEqual({ state: 'applied', note: 'done' });
    expect(state([], { state: 'refused', note: 'no' })).toEqual({
      state: 'refused',
      note: 'no'
    });
  });

  it('shows the scheduler’s refusal of a press that was sent', () => {
    expect(
      state(
        [row(1, 'refused', { note: 'PR is not green' })],
        { state: 'sent', status: 'pending', note: null },
        AT,
        Date.parse('2026-12-22T10:10:00Z')
      )
    ).toEqual({ state: 'refused', note: 'PR is not green' });
  });

  it('is open again once a refusal or a pending row has lapsed, not held by the press', () => {
    const sentAct: ChatAct = { state: 'sent', status: 'pending', note: null };
    expect(
      state(
        [row(1, 'refused')],
        sentAct,
        AT,
        Date.parse(row(1, 'refused').applied_at ?? '') + REFUSED_SHOW_MS + 1000
      )
    ).toEqual({ state: 'open' });
    expect(
      state(
        [row(1, 'pending')],
        sentAct,
        AT,
        Date.parse(row(1, 'pending').at) + PENDING_MAX_MS + 1000
      )
    ).toEqual({ state: 'open' });
  });

  it('is stale when over a day old and no row matches, and not otherwise', () => {
    const old = '2026-12-20T10:00:00Z';
    const now = Date.parse(old) + DAY_MS + 1000;
    expect(state([], undefined, old, now)).toEqual({ state: 'stale' });
    expect(
      state(
        [row(1, 'applied', { at: '2026-12-20T10:05:00Z' })],
        undefined,
        old,
        now
      )
    ).toEqual({ state: 'applied', note: null });
  });

  it('is open for a proposal the function would refuse, which its card says', () => {
    const bad = event(6, 'command-proposal', {
      kind: 'merge',
      args: {},
      why: null
    });
    if (bad.kind !== 'command-proposal') throw new Error('not a proposal');
    expect(proposalState(bad, [], 'nuc', undefined, NOW)).toEqual({
      state: 'open'
    });
  });
});

describe('a label suggestion', () => {
  it('is its own part in the agent’s run', () => {
    const [message] = chatMessages([
      event(1, 'agent-text', { text: 'hi' }),
      event(2, 'label-suggestion', { labels: ['docs'] })
    ]);
    expect(message).toMatchObject({
      from: 'agent',
      parts: [{ kind: 'text' }, { kind: 'suggestion' }]
    });
  });

  it('offers the labels the thread does not carry', () => {
    expect(suggestedLabels(['docs', 'bug'], ['bug'])).toEqual(['docs']);
    expect(suggestedLabels(['bug'], ['bug'])).toEqual([]);
  });
});

describe('a ticket edit', () => {
  it('is its own part in the agent’s run', () => {
    const [message] = chatMessages([
      event(1, 'agent-text', { text: 'hi' }),
      event(2, 'ticket-edit', {
        ticket: 'COD-12',
        field: 'title',
        before: 'Old',
        after: 'New',
        why: null
      })
    ]);
    expect(message).toMatchObject({
      from: 'agent',
      parts: [{ kind: 'text' }, { kind: 'edit' }]
    });
  });
});

describe('proposalConfirm', () => {
  const confirm = (kind: string, args: unknown) =>
    proposalConfirm(checkProposal(kind, args));

  it('asks for the tenant to be typed on a restart, with the app in the button', () => {
    expect(
      confirm('restart', { tenant: 'moon', app: 'cdwr-cms-moon', sha: null })
    ).toEqual({ slug: 'moon', text: 'Restart cdwr-cms-moon' });
  });

  it('asks the same on a rollback, worded as the tenant sheet words it', () => {
    expect(
      confirm('rollback', {
        tenant: 'moon',
        app: 'cdwr-headless-moon',
        sha: null
      })
    ).toEqual({ slug: 'moon', text: 'Revert cdwr-headless-moon' });
  });

  it('asks on closing and on opening the site gate', () => {
    expect(confirm('gate', { tenant: 'moon', action: 'close' })).toEqual({
      slug: 'moon',
      text: 'Close site'
    });
    expect(confirm('gate', { tenant: 'moon', action: 'open' })).toEqual({
      slug: 'moon',
      text: 'Open site'
    });
  });

  it('asks nothing on the commands that touch no production app', () => {
    expect(confirm('merge', { ticket: 'COD-12', pr: 5 })).toBeNull();
    expect(confirm('copilot', { ticket: 'COD-12', pr: 5 })).toBeNull();
    expect(
      confirm('drop', { ticket: 'COD-12', item: 'a step', note: null })
    ).toBeNull();
    expect(confirm('triage', { shortId: 'CMS-2Z' })).toBeNull();
  });

  it('asks nothing of args the function would refuse, or an unknown kind', () => {
    expect(confirm('restart', { tenant: 'Moon!' })).toBeNull();
    expect(confirm('secret-copy', { tenant: 'moon' })).toBeNull();
  });
});

describe('filterThreads and usedLabels', () => {
  const row = (
    id: string,
    title: string,
    status: string,
    labels?: string[]
  ): ChatThread => ({
    id,
    title,
    status,
    labels: labels ?? [],
    created_at: '2026-12-21T14:02:00Z',
    updated_at: '2026-12-21T14:02:00Z',
    reopened_at: null
  });
  const threads = [
    row('a', 'Docs search in Swedish', 'open', ['docs', 'search']),
    row('b', 'Fly 502', 'closed', ['fly']),
    row('c', 'Merge COD-3', 'open')
  ];
  const ids = (filter: ThreadFilter, text = '') =>
    filterThreads(threads, filter, text).map((t) => t.id);

  it('keeps the open, the closed or all', () => {
    expect(ids({ status: 'open', labels: [] })).toEqual(['a', 'c']);
    expect(ids({ status: 'closed', labels: [] })).toEqual(['b']);
    expect(ids({ status: 'all', labels: [] })).toEqual(['a', 'b', 'c']);
  });

  it('keeps the threads with any of the chosen labels', () => {
    expect(ids({ status: 'all', labels: ['docs', 'fly'] })).toEqual(['a', 'b']);
    expect(ids({ status: 'open', labels: ['fly'] })).toEqual([]);
  });

  it('keeps the titles that hold the text, whatever its case', () => {
    expect(ids({ status: 'all', labels: [] }, ' SWEDISH ')).toEqual(['a']);
  });

  it('lists the labels in use once each, sorted', () => {
    expect(usedLabels(threads)).toEqual(['docs', 'fly', 'search']);
  });
});

describe('chatSource', () => {
  const reel = () => [{ ticket: 'COD-9' }];
  const deck = () => [{ ticket: 'COD-7' }];

  const linear = (ticket: string) => ({
    label: 'Open in Linear',
    href: `https://linear.app/codeware/issue/${ticket}`
  });

  it('opens the Cinema card of an idea on the desktop', () => {
    expect(
      chatSource('Question about COD-9 "Idea"', reel, deck, 'desktop')
    ).toEqual({ label: 'Open card', href: '#/cinema/COD-9' });
  });

  it('opens the idea in Linear on the phone, which has no Cinema', () => {
    expect(
      chatSource('Question about COD-9 "Idea"', reel, deck, 'phone')
    ).toEqual(linear('COD-9'));
  });

  it('opens a ticket of the Not ready deck in Decide on the phone', () => {
    expect(chatSource('Question about cod-7', reel, deck, 'phone')).toEqual({
      label: 'Open in Decide',
      href: '#/decide/COD-7'
    });
  });

  it('has none for an id of another key, such as a Sentry issue', () => {
    expect(
      chatSource('About CMS-30 · TypeError', reel, deck, 'desktop')
    ).toBeNull();
    expect(chatSource('Upgrade to node-22', reel, deck, 'phone')).toBeNull();
  });

  describe('a Sentry thread', () => {
    const sentry = {
      open: () => [
        { id: 'COD-40', shortId: 'CDWR-HEADLESS-2Z' },
        { id: 'COD-41', shortId: null }
      ],
      closed: () => [{ id: 'COD-42', shortId: 'CMS-30' }]
    };
    const card = (ticket: string) => ({
      label: 'Open card',
      href: `#/sentry/${ticket}`
    });
    const title = 'Question about CDWR-HEADLESS-2Z "TypeError": why';

    it('opens its card on the desktop, by its short id or its ticket', () => {
      expect(chatSource(title, reel, deck, 'desktop', sentry)).toEqual(
        card('COD-40')
      );
      expect(
        chatSource('Question about COD-41 "x"', reel, deck, 'desktop', sentry)
      ).toEqual(card('COD-41'));
    });

    it('opens its ticket in Linear on the phone, which has no Sentry page, and once closed', () => {
      expect(chatSource(title, reel, deck, 'phone', sentry)).toEqual(
        linear('COD-40')
      );
      expect(
        chatSource('Question about CMS-30 "x"', reel, deck, 'desktop', sentry)
      ).toEqual(linear('COD-42'));
    });

    it('has none for a longer id', () => {
      expect(
        chatSource(
          'Question about CDWR-HEADLESS-2Z1 "x"',
          reel,
          deck,
          'desktop',
          sentry
        )
      ).toBeNull();
    });
  });

  it('opens a deck ticket in Linear on the desktop, which has no Not ready deck', () => {
    expect(chatSource('Question about cod-7', reel, deck, 'desktop')).toEqual(
      linear('COD-7')
    );
  });

  it('opens any other ticket in Linear on both devices, going by the first one named', () => {
    const title = 'Why is COD-12 stuck after COD-9?';
    expect(chatSource(title, reel, deck, 'desktop')).toEqual(linear('COD-12'));
    expect(chatSource(title, reel, deck, 'phone')).toEqual(linear('COD-12'));
  });

  it('has none for a title that names no ticket, and reads nothing for it', () => {
    const never = () => {
      throw new Error('read');
    };
    expect(
      chatSource('Docs search finds nothing', never, never, 'desktop')
    ).toBeNull();
    expect(
      chatSource('Docs search finds nothing', never, never, 'phone')
    ).toBeNull();
  });
});

describe('stopText', () => {
  it('names the cap, quotes any other reason and is null for none', () => {
    expect(stopText('cap')).toBe('Stopped at the monthly chat cap.');
    expect(stopText('held')).toBe(
      "Held: the plan's usage window is at its threshold. Answered with your next message."
    );
    expect(stopText('boom')).toBe('Stopped: boom');
    expect(stopText(undefined)).toBeNull();
  });
});
