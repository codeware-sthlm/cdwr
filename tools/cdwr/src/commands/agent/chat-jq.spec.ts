import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { parseCommand } from '../../../agent-queue/supabase/functions/desk-command/handler';
import { requireTools } from '../../testing/require-tools';

const CHAT_JQ = fileURLToPath(
  new URL('../../../agent-queue/chat.jq', import.meta.url)
);
const THREAD = '11111111-2222-4333-8444-555555555555';

requireTools('jq');

type Row = { kind: string; thread: string; body: Record<string, unknown> };

// One stream-json line through the real chat.jq, as chat.sh runs it
const rowsOf = (line: unknown): Row[] => {
  const res = spawnSync(
    'jq',
    ['-c', '--arg', 'thread', THREAD, '-f', CHAT_JQ],
    { input: JSON.stringify(line), encoding: 'utf8' }
  );
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(res.stderr);
  return JSON.parse(res.stdout) as Row[];
};

const assistant = (...content: unknown[]) => ({
  type: 'assistant',
  message: { content }
});
const text = (value: string) => ({ type: 'text', text: value });
const fence = (tag: string, json: unknown) =>
  `\`\`\`${tag}\n${typeof json === 'string' ? json : JSON.stringify(json)}\n\`\`\``;

describe('chat.jq', () => {
  describe('plain text', () => {
    it('is one agent-text row, trimmed, with the thread', () => {
      expect(rowsOf(assistant(text('  hello\n\n')))).toEqual([
        { kind: 'agent-text', thread: THREAD, body: { text: 'hello' } }
      ]);
    });

    it('makes no row of a blank text', () => {
      expect(rowsOf(assistant(text(' \n ')))).toEqual([]);
    });
  });

  describe('ticket-draft', () => {
    const draft = {
      title: 'A ticket',
      description: 'Why\n\nWhat',
      ready: false
    };

    it('a valid draft becomes a card between its text', () => {
      expect(
        rowsOf(
          assistant(
            text(`Here you go.\n\n${fence('cdwr-ticket-draft', draft)}`)
          )
        )
      ).toEqual([
        { kind: 'agent-text', thread: THREAD, body: { text: 'Here you go.' } },
        { kind: 'ticket-draft', thread: THREAD, body: draft }
      ]);
    });

    it.each([
      ['an extra key', { ...draft, labels: ['x'] }],
      ['ready not a boolean', { ...draft, ready: 'yes' }],
      ['no ready', { title: 'A ticket', description: 'd' }],
      ['an empty title', { ...draft, title: '' }],
      ['a title over 200 characters', { ...draft, title: 'x'.repeat(201) }],
      ['a description that is not text', { ...draft, description: 3 }]
    ])('shows a draft with %s as text with a note', (_name, bad) => {
      const block = fence('cdwr-ticket-draft', bad);
      expect(rowsOf(assistant(text(block)))).toEqual([
        {
          kind: 'agent-text',
          thread: THREAD,
          body: {
            text: block,
            note: 'not a valid ticket-draft, shown as text'
          }
        }
      ]);
    });

    it('keeps a fence inside the description from ending the block', () => {
      const fenced = {
        ...draft,
        description: 'Run:\n```sh\nnx test\n```\nThen stop.'
      };
      // JSON escapes the newlines, so the fences sit mid-line in the text
      expect(
        rowsOf(assistant(text(fence('cdwr-ticket-draft', fenced))))
      ).toEqual([{ kind: 'ticket-draft', thread: THREAD, body: fenced }]);
    });

    it('leaves a block with no closing fence as text', () => {
      const open = `Here.\n\n\`\`\`cdwr-ticket-draft\n${JSON.stringify(draft)}`;
      expect(rowsOf(assistant(text(open)))).toEqual([
        { kind: 'agent-text', thread: THREAD, body: { text: open } }
      ]);
    });

    it('turns the text after a block into its own agent-text', () => {
      expect(
        rowsOf(
          assistant(
            text(`${fence('cdwr-ticket-draft', draft)}\n\nAnything else?`)
          )
        )
      ).toEqual([
        { kind: 'ticket-draft', thread: THREAD, body: draft },
        { kind: 'agent-text', thread: THREAD, body: { text: 'Anything else?' } }
      ]);
    });

    it('shows a block that is not JSON as text with a note', () => {
      const rows = rowsOf(assistant(text(fence('cdwr-ticket-draft', '{nope'))));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        kind: 'agent-text',
        body: { note: 'not a valid ticket-draft, shown as text' }
      });
    });
  });

  describe('command-proposal', () => {
    it.each([
      ['merge', { ticket: 'COD-12', pr: 345 }],
      ['copilot', { ticket: 'COD-12', pr: 1 }],
      ['restart', { tenant: 'acme', app: 'cdwr-cms-acme', sha: null }],
      [
        'rollback',
        { tenant: 'acme', app: 'cdwr-headless-acme', sha: 'abc1234' }
      ],
      ['rollback', { tenant: 'acme', app: 'cdwr-cms-acme' }],
      ['gate', { tenant: 'acme', action: 'open' }],
      ['gate', { tenant: 'acme', action: 'close' }],
      ['drop', { ticket: 'COD-12', item: 'Rotate the key', note: 'done' }],
      ['drop', { ticket: 'COD-12', item: 'Rotate the key', note: null }],
      ['triage', { shortId: 'CMS-2Z' }]
    ])('a valid %s with %j becomes a card', (kind, args) => {
      const proposal = { kind, args, why: 'one line' };
      expect(
        rowsOf(assistant(text(fence('cdwr-command-proposal', proposal))))
      ).toEqual([{ kind: 'command-proposal', thread: THREAD, body: proposal }]);
    });

    it('reads a missing why as null', () => {
      expect(
        rowsOf(
          assistant(
            text(
              fence('cdwr-command-proposal', {
                kind: 'triage',
                args: { shortId: 'CMS-2Z' }
              })
            )
          )
        )
      ).toEqual([
        {
          kind: 'command-proposal',
          thread: THREAD,
          body: { kind: 'triage', args: { shortId: 'CMS-2Z' }, why: null }
        }
      ]);
    });

    it.each([
      ['an unknown kind', { kind: 'nuke', args: {}, why: 'x' }],
      [
        'an extra top-level key',
        { kind: 'triage', args: { shortId: 'CMS-2Z' }, x: 1 }
      ],
      ['merge with pr 0', { kind: 'merge', args: { ticket: 'COD-1', pr: 0 } }],
      [
        'merge with a fractional pr',
        { kind: 'merge', args: { ticket: 'COD-1', pr: 1.5 } }
      ],
      [
        'merge with an extra arg',
        { kind: 'merge', args: { ticket: 'COD-1', pr: 2, force: true } }
      ],
      [
        'merge with a bad ticket',
        { kind: 'merge', args: { ticket: 'cod-1', pr: 2 } }
      ],
      [
        'gate with an unknown action',
        { kind: 'gate', args: { tenant: 'acme', action: 'toggle' } }
      ],
      [
        'restart with a bad slug',
        {
          kind: 'restart',
          args: { tenant: 'Acme!', app: 'cdwr-cms-acme', sha: null }
        }
      ],
      [
        'rollback with a bad sha',
        {
          kind: 'rollback',
          args: { tenant: 'acme', app: 'cdwr-cms-acme', sha: 'xyz' }
        }
      ],
      ['drop without an item', { kind: 'drop', args: { ticket: 'COD-1' } }],
      [
        'triage with a bad short id',
        { kind: 'triage', args: { shortId: 'nope' } }
      ],
      ['args that are not an object', { kind: 'triage', args: 'CMS-2Z' }]
    ])('shows a proposal with %s as text with a note', (_name, bad) => {
      const block = fence('cdwr-command-proposal', bad);
      expect(rowsOf(assistant(text(block)))).toEqual([
        {
          kind: 'agent-text',
          thread: THREAD,
          body: {
            text: block,
            note: 'not a valid command-proposal, shown as text'
          }
        }
      ]);
    });
  });

  describe('label-suggestion', () => {
    const suggestion = (labels: unknown) =>
      fence('cdwr-label-suggestion', { labels });

    it('a valid block becomes a card', () => {
      expect(
        rowsOf(assistant(text(`Done.\n\n${suggestion(['desk', 'tickets'])}`)))
      ).toEqual([
        { kind: 'agent-text', thread: THREAD, body: { text: 'Done.' } },
        {
          kind: 'label-suggestion',
          thread: THREAD,
          body: { labels: ['desk', 'tickets'] }
        }
      ]);
    });

    it('trims, lowercases, drops empties and dedupes in order', () => {
      expect(
        rowsOf(assistant(text(suggestion([' Desk ', 'tickets', 'DESK']))))
      ).toEqual([
        {
          kind: 'label-suggestion',
          thread: THREAD,
          body: { labels: ['desk', 'tickets'] }
        }
      ]);
      expect(
        rowsOf(assistant(text(suggestion(['desk', ' ']))))[0]?.body
      ).toEqual({ labels: ['desk'] });
    });

    it('takes a label of 24 characters', () => {
      const label = 'a'.repeat(24);
      expect(rowsOf(assistant(text(suggestion([label]))))[0]).toMatchObject({
        kind: 'label-suggestion',
        body: { labels: [label] }
      });
    });

    it.each([
      ['4 labels', { labels: ['a', 'b', 'c', 'd'] }],
      ['no labels', { labels: [] }],
      ['only blank labels', { labels: [' ', ''] }],
      ['a label over 24 characters', { labels: ['a'.repeat(25)] }],
      ['a label with a space', { labels: ['two words'] }],
      ['a label with a symbol', { labels: ['desk!'] }],
      ['a label that is not text', { labels: ['desk', 3] }],
      ['labels that are no array', { labels: 'desk' }],
      ['an extra key', { labels: ['desk'], why: 'x' }],
      ['no labels key', { tags: ['desk'] }],
      ['a bare array', ['desk']]
    ])('shows a block with %s as text with a note', (_name, bad) => {
      const block = fence('cdwr-label-suggestion', bad);
      expect(rowsOf(assistant(text(block)))).toEqual([
        {
          kind: 'agent-text',
          thread: THREAD,
          body: {
            text: block,
            note: 'not a valid label-suggestion, shown as text'
          }
        }
      ]);
    });

    it('shows a block that is not JSON as text with a note', () => {
      const block = fence('cdwr-label-suggestion', '{nope');
      expect(rowsOf(assistant(text(block)))).toEqual([
        {
          kind: 'agent-text',
          thread: THREAD,
          body: {
            text: block,
            note: 'not a valid label-suggestion, shown as text'
          }
        }
      ]);
    });
  });

  describe('ticket-edit', () => {
    const edit = {
      ticket: 'COD-12',
      field: 'priority',
      before: 'Low',
      after: 'High',
      why: 'It blocks the release'
    };

    it('a valid block becomes a card between its text', () => {
      expect(
        rowsOf(
          assistant(text(`Raise it.\n\n${fence('cdwr-ticket-edit', edit)}`))
        )
      ).toEqual([
        { kind: 'agent-text', thread: THREAD, body: { text: 'Raise it.' } },
        { kind: 'ticket-edit', thread: THREAD, body: edit }
      ]);
    });

    it('takes every field of the closed set, and a missing why as null', () => {
      for (const field of ['title', 'description', 'priority', 'labels']) {
        const { why: _why, ...rest } = edit;
        expect(
          rowsOf(assistant(text(fence('cdwr-ticket-edit', { ...rest, field }))))
        ).toEqual([
          {
            kind: 'ticket-edit',
            thread: THREAD,
            body: { ...rest, field, why: null }
          }
        ]);
      }
    });

    it.each([
      { field: 'labels', before: 'bug,agent:ready', after: 'agent:ready,ui' },
      { field: 'labels', before: 'bug, ui', after: 'bug,ui,docs' },
      { field: 'priority', before: 'No priority', after: 'None' },
      { field: 'title', before: 'a', after: 'x'.repeat(200) }
    ])(
      'keeps a card an unrelated queue label or odd spacing does not refuse',
      (over) => {
        const card = { ...edit, ...over };
        expect(
          rowsOf(assistant(text(fence('cdwr-ticket-edit', card))))
        ).toEqual([{ kind: 'ticket-edit', thread: THREAD, body: card }]);
      }
    );

    it.each([
      ['a field outside the set', { ...edit, field: 'estimate' }],
      ['a ticket that is no COD id', { ...edit, ticket: 'ABC-1' }],
      ['a ticket with a suffix', { ...edit, ticket: 'COD-1x' }],
      ['no before', { ...edit, before: undefined }],
      ['no after', { ...edit, after: undefined }],
      ['a before that is not text', { ...edit, before: 2 }],
      ['an after over 20000 characters', { ...edit, after: 'x'.repeat(20001) }],
      ['a why over 500 characters', { ...edit, why: 'x'.repeat(501) }],
      ['an extra key', { ...edit, note: 'x' }],
      ['a priority after outside the six names', { ...edit, after: 'Normal' }],
      [
        'a priority before outside the six names',
        { ...edit, before: 'Normal' }
      ],
      ['an empty title', { ...edit, field: 'title', after: '' }],
      [
        'a title over 200 characters',
        { ...edit, field: 'title', after: 'x'.repeat(201) }
      ],
      [
        'an added agent label',
        { ...edit, field: 'labels', before: 'bug', after: 'bug, agent:ready' }
      ],
      [
        'an added agent-idea label',
        { ...edit, field: 'labels', before: 'bug', after: 'bug,agent-idea' }
      ],
      [
        'a removed sentry label',
        { ...edit, field: 'labels', before: 'bug, Sentry', after: 'bug' }
      ],
      [
        'an added renovate label',
        { ...edit, field: 'labels', before: '', after: 'renovate' }
      ],
      [
        'a removed later label',
        { ...edit, field: 'labels', before: 'bug, later', after: 'bug' }
      ]
    ])('shows a block with %s as text with a note', (_name, bad) => {
      const block = fence('cdwr-ticket-edit', bad);
      expect(rowsOf(assistant(text(block)))).toEqual([
        {
          kind: 'agent-text',
          thread: THREAD,
          body: {
            text: block,
            note: 'not a valid ticket-edit, shown as text'
          }
        }
      ]);
    });

    it('is a kind the newest chat_events check allows, and the check can be re-run', () => {
      const sql = readFileSync(
        fileURLToPath(
          new URL(
            '../../../agent-queue/supabase/migrations/20261227120000_chat_ticket_edit.sql',
            import.meta.url
          )
        ),
        'utf8'
      );
      expect(sql).toContain('drop constraint if exists chat_events_kind_check');
      for (const kind of [
        'user-text',
        'agent-text',
        'tool-use',
        'tool-result',
        'ticket-draft',
        'command-proposal',
        'label-suggestion',
        'ticket-edit',
        'turn-end'
      ])
        expect(sql).toContain(`'${kind}'`);
    });

    it('shows a block that is not JSON as text with a note', () => {
      const block = fence('cdwr-ticket-edit', '{nope');
      expect(rowsOf(assistant(text(block)))).toEqual([
        {
          kind: 'agent-text',
          thread: THREAD,
          body: {
            text: block,
            note: 'not a valid ticket-edit, shown as text'
          }
        }
      ]);
    });
  });

  // chat.jq must take a proposal exactly when desk-command's parseCommand takes its args
  describe('command-proposal against parseCommand', () => {
    const long = (n: number) => 'x'.repeat(n);
    const cases: [string, string, unknown][] = [
      ['merge', 'merge', { ticket: 'COD-123456789', pr: 999999 }],
      [
        'merge with a ticket over 9 digits',
        'merge',
        { ticket: 'COD-1234567890', pr: 1 }
      ],
      [
        'merge with a pr over 999999',
        'merge',
        { ticket: 'COD-1', pr: 1000000 }
      ],
      ['merge with a missing pr', 'merge', { ticket: 'COD-1' }],
      ['copilot with a string pr', 'copilot', { ticket: 'COD-1', pr: '2' }],
      ['restart', 'restart', { tenant: 'acme', app: 'cdwr-cms-acme' }],
      [
        'restart of a headless app',
        'restart',
        { tenant: 'acme', app: 'cdwr-headless-acme', sha: null }
      ],
      [
        'restart of a bare slug',
        'restart',
        { tenant: 'acme', app: 'acme', sha: null }
      ],
      [
        'restart of any slug',
        'restart',
        { tenant: 'acme', app: 'cms', sha: null }
      ],
      [
        'rollback of the tenant cms',
        'rollback',
        { tenant: 'acme', app: 'cdwr-cms-acme', sha: null }
      ],
      [
        'rollback of the tenant headless',
        'rollback',
        { tenant: 'acme', app: 'cdwr-headless-acme', sha: 'abc1234' }
      ],
      [
        'rollback of another tenant app',
        'rollback',
        { tenant: 'acme', app: 'cdwr-cms-other', sha: null }
      ],
      [
        'rollback of a bare slug',
        'rollback',
        { tenant: 'acme', app: 'headless', sha: null }
      ],
      [
        'rollback with a short sha',
        'rollback',
        { tenant: 'acme', app: 'cdwr-cms-acme', sha: 'abc12' }
      ],
      [
        'gate with an extra arg',
        'gate',
        { tenant: 'acme', action: 'open', x: 1 }
      ],
      ['gate with a missing action', 'gate', { tenant: 'acme' }],
      ['drop', 'drop', { ticket: 'COD-1', item: long(500), note: long(200) }],
      [
        'drop with an item of 501',
        'drop',
        { ticket: 'COD-1', item: long(501), note: null }
      ],
      [
        'drop with a note of 201',
        'drop',
        { ticket: 'COD-1', item: 'a', note: long(201) }
      ],
      [
        'drop with a newline in the item',
        'drop',
        { ticket: 'COD-1', item: 'a\nb' }
      ],
      ['drop with a blank item', 'drop', { ticket: 'COD-1', item: '  ' }],
      [
        'drop with a padded item',
        'drop',
        { ticket: 'COD-1', item: `  ${long(500)} ` }
      ],
      [
        'drop with a multiline note',
        'drop',
        { ticket: 'COD-1', item: 'a', note: 'x\ny' }
      ],
      [
        'drop with a note that is not text',
        'drop',
        { ticket: 'COD-1', item: 'a', note: 3 }
      ],
      ['triage', 'triage', { shortId: `C${'X'.repeat(63)}` }],
      [
        'triage with a short id of 65',
        'triage',
        { shortId: `C${'X'.repeat(64)}` }
      ],
      ['triage with a lowercase id', 'triage', { shortId: 'cms-2z' }]
    ];

    it.each(cases)('agrees on %s', (_name, kind, args) => {
      const verdict =
        typeof parseCommand({ host: 'nuc', kind, args }) !== 'string';
      const rows = rowsOf(
        assistant(text(fence('cdwr-command-proposal', { kind, args })))
      );
      expect(rows[0]?.kind === 'command-proposal').toBe(verdict);
    });
  });

  describe('tool use', () => {
    it('keeps a small input as it is', () => {
      expect(
        rowsOf(
          assistant({
            type: 'tool_use',
            id: 'tu1',
            name: 'Read',
            input: { file_path: '/x' }
          })
        )
      ).toEqual([
        {
          kind: 'tool-use',
          thread: THREAD,
          body: { id: 'tu1', name: 'Read', input: { file_path: '/x' } }
        }
      ]);
    });

    it('cuts a huge input into input_text', () => {
      const [row] = rowsOf(
        assistant({
          type: 'tool_use',
          id: 'tu2',
          name: 'Bash',
          input: { command: 'x'.repeat(40000) }
        })
      );
      expect(row?.kind).toBe('tool-use');
      expect(row?.body).not.toHaveProperty('input');
      const cut = row?.body['input_text'] as string;
      expect(cut.endsWith('\n… (cut)')).toBe(true);
      expect(cut.length).toBeLessThan(16400);
      expect(row?.body).toMatchObject({ id: 'tu2', name: 'Bash' });
    });

    it('keeps text and tool use of one message in order', () => {
      const rows = rowsOf(
        assistant(text('Looking.'), {
          type: 'tool_use',
          id: 'tu3',
          name: 'Grep',
          input: {}
        })
      );
      expect(rows.map((r) => r.kind)).toEqual(['agent-text', 'tool-use']);
    });
  });

  describe('tool result', () => {
    const result = (content: unknown, extra: object = {}) => ({
      type: 'user',
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'tu1', content, ...extra }
        ]
      }
    });

    it('takes content that is a string', () => {
      expect(rowsOf(result('file text'))).toEqual([
        {
          kind: 'tool-result',
          thread: THREAD,
          body: { id: 'tu1', text: 'file text', error: false }
        }
      ]);
    });

    it('joins the text blocks of content that is an array', () => {
      expect(
        rowsOf(
          result([
            { type: 'text', text: 'one' },
            { type: 'image', source: {} },
            { type: 'text', text: 'two' }
          ])
        )
      ).toEqual([
        {
          kind: 'tool-result',
          thread: THREAD,
          body: { id: 'tu1', text: 'one\ntwo', error: false }
        }
      ]);
    });

    it('carries the error flag', () => {
      const [row] = rowsOf(result('denied', { is_error: true }));
      expect(row?.body['error']).toBe(true);
    });

    it('cuts a huge result', () => {
      const [row] = rowsOf(result('y'.repeat(40000)));
      const body = row?.body['text'] as string;
      expect(body.endsWith('\n… (cut)')).toBe(true);
      expect(body.length).toBeLessThan(16400);
    });

    it('skips user content that is no tool result', () => {
      expect(
        rowsOf({ type: 'user', message: { content: [text('hi')] } })
      ).toEqual([]);
    });
  });

  it.each([
    [
      'a result line',
      { type: 'result', subtype: 'success', total_cost_usd: 1 }
    ],
    ['a system line', { type: 'system', subtype: 'init', session_id: THREAD }],
    ['a line of another type', { type: 'rate_limit_event' }]
  ])('makes no row of %s', (_name, line) => {
    expect(rowsOf(line)).toEqual([]);
  });
});
