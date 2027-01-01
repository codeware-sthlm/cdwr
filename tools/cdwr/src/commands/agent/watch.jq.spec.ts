import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { requireTools } from '../../testing/require-tools';

const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));

// No skip when jq is missing: this spec covers the scheduler's queue logic
requireTools('jq');

// Runs `expr` against `input` through the real jq with the watch and guard modules included
const run = (expr: string, input: unknown = null): unknown => {
  const res = spawnSync(
    'jq',
    ['-c', '-L', DIR, `include "watch"; include "guard"; ${expr}`],
    {
      input: JSON.stringify(input),
      encoding: 'utf8'
    }
  );
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(res.stderr);
  return JSON.parse(res.stdout);
};

const PR = 'https://github.com/codeware-sthlm/cdwr/pull';

const issue = (
  attachments: Array<{ url: string; createdAt: string }> = [],
  comments: Array<{ body: string; createdAt: string }> = [],
  description?: string
) => ({
  identifier: 'COD-1',
  attachments: { nodes: attachments },
  comments: { nodes: comments },
  ...(description === undefined ? {} : { description })
});

describe('full_pages', () => {
  it('names each top-level connection with a next page', () => {
    expect(
      run('full_pages', {
        data: {
          issues: { pageInfo: { hasNextPage: true }, nodes: [] },
          merged: { pageInfo: { hasNextPage: false }, nodes: [] },
          subissues: { pageInfo: { hasNextPage: true }, nodes: [] },
          canceled: { nodes: [] },
          teams: { nodes: [] }
        }
      })
    ).toEqual(['issues', 'subissues']);
  });

  it('ignores a nested next page', () => {
    expect(
      run('full_pages', {
        data: {
          issues: {
            pageInfo: { hasNextPage: false },
            nodes: [{ children: { pageInfo: { hasNextPage: true } } }]
          }
        }
      })
    ).toEqual([]);
  });

  it.each([
    ['an error answer', { errors: [{ message: 'x' }] }],
    ['null data', { data: null }],
    ['a null alias', { data: { issues: null } }],
    ['no answer', null]
  ])('is empty for %s', (_, input) => {
    expect(run('full_pages', input)).toEqual([]);
  });
});

describe('pr_number', () => {
  it.each([
    [
      'newest matching wins',
      [
        { url: `${PR}/10`, createdAt: '2026-01-01T00:00:00Z' },
        { url: `${PR}/12`, createdAt: '2026-02-01T00:00:00Z' },
        { url: `${PR}/11`, createdAt: '2026-01-15T00:00:00Z' }
      ],
      12
    ],
    [
      'other repos and hosts ignored',
      [
        {
          url: 'https://github.com/codeware-sthlm/other/pull/99',
          createdAt: '2026-03-01T00:00:00Z'
        },
        {
          url: 'https://example.com/pull/98',
          createdAt: '2026-03-02T00:00:00Z'
        },
        { url: `${PR}/7`, createdAt: '2026-01-01T00:00:00Z' }
      ],
      7
    ],
    [
      'suffix after the number ignored',
      [{ url: `${PR}/12/files`, createdAt: '2026-01-01T00:00:00Z' }],
      12
    ],
    [
      'fragment ignored',
      [{ url: `${PR}/13#discussion_r1`, createdAt: '2026-01-01T00:00:00Z' }],
      13
    ],
    [
      'trailing letters after the number give null',
      [{ url: `${PR}/754abc`, createdAt: '2026-01-01T00:00:00Z' }],
      null
    ],
    [
      'a /files suffix gives the number',
      [{ url: `${PR}/754/files`, createdAt: '2026-01-01T00:00:00Z' }],
      754
    ],
    ['no attachments', [], null],
    [
      'nothing matches',
      [{ url: 'https://linear.app/x', createdAt: '2026-01-01T00:00:00Z' }],
      null
    ]
  ])('%s', (_name, attachments, expected) => {
    expect(run('pr_number', issue(attachments))).toBe(expected);
  });

  it('missing attachments gives null', () => {
    expect(run('pr_number', { identifier: 'COD-1' })).toBeNull();
  });
});

const APP_ID = 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841';
const PERSON_ID = 'c467d1e2-0000-4000-8000-000000000001';

// A Linear comment node as the attended query reads it; older fixtures leave out the author
type Comment = {
  body: string;
  createdAt: string;
  user?: { id: string; app: boolean };
};
const COMMENTED_AT = '2026-11-20T10:00:00Z';

describe('is_agent', () => {
  const agentOf = (comment: Record<string, unknown>) =>
    run('is_agent', comment);
  const body = '**Agent: note** hello';

  it('is false for another app user', () => {
    expect(
      agentOf({
        body: 'no prefix',
        createdAt: COMMENTED_AT,
        user: { id: PERSON_ID, app: true }
      })
    ).toBe(false);
  });

  it('is true for the app user by id only', () => {
    expect(
      agentOf({
        body: 'no prefix',
        createdAt: COMMENTED_AT,
        user: { id: APP_ID }
      })
    ).toBe(true);
  });

  it('is false for a person with the prefix, however old', () => {
    for (const createdAt of ['2026-10-01T00:00:00Z', COMMENTED_AT]) {
      expect(
        agentOf({ body, createdAt, user: { id: PERSON_ID, app: false } })
      ).toBe(false);
    }
  });

  it('is false for a person without the prefix', () => {
    expect(
      agentOf({
        body: 'plain',
        createdAt: COMMENTED_AT,
        user: { id: PERSON_ID, app: false }
      })
    ).toBe(false);
  });

  it('tests the prefix without a user field', () => {
    expect(agentOf({ body, createdAt: COMMENTED_AT })).toBe(true);
    expect(agentOf({ body: 'plain', createdAt: COMMENTED_AT })).toBe(false);
  });

  it('tests the prefix when user is null', () => {
    expect(agentOf({ body, createdAt: COMMENTED_AT, user: null })).toBe(true);
    expect(
      agentOf({ body: 'plain', createdAt: COMMENTED_AT, user: null })
    ).toBe(false);
  });
});

describe('handoffs', () => {
  type C = { body: string; createdAt: string; user?: unknown };
  const ready = (body: string, createdAt = '2026-01-01T00:00:00Z') => ({
    body: `**Agent: PR ready**: ${PR}/569\n\n${body}`,
    createdAt
  });
  const h = (...comments: C[]) => run('handoffs', issue([], comments));

  it('ignores a PR-ready comment a person wrote', () => {
    const c: C = {
      ...ready('Hand-off checklist:\n- [ ] pasted', COMMENTED_AT),
      user: { id: PERSON_ID, app: false }
    };
    expect(h(c)).toEqual([]);
    // Falls back to the Status table
    expect(
      run(
        'handoffs',
        issue(
          [],
          [c],
          '| Step | What | Status |\n| -- | -- | -- |\n| 5 | Hand-off: from the table | Planned |'
        )
      )
    ).toEqual(['from the table']);
  });

  it('takes a PR-ready comment by the app user', () => {
    const c: C = {
      ...ready('Hand-off checklist:\n- [ ] real', COMMENTED_AT),
      user: { id: APP_ID, app: true }
    };
    expect(h(c)).toEqual(['real']);
  });

  it('parses the real example', () => {
    const c = {
      body: `**Agent: PR ready**: ${PR}/569\n\nCI is green.\n\nHand-off checklist:\n- [ ] After merge, run \`cdwr agent install\` again so the scheduler uses the new \`run.sh\`.`,
      createdAt: '2026-01-01T00:00:00Z'
    };
    expect(h(c)).toEqual([
      'After merge, run `cdwr agent install` again so the scheduler uses the new `run.sh`.'
    ]);
  });

  it('skips checked items', () => {
    expect(
      h(ready('Hand-off checklist:\n- [x] done\n- [ ] open\n- [X] also done'))
    ).toEqual(['open']);
  });

  it('accepts mixed bullets and blank lines', () => {
    expect(
      h(ready('Hand-off checklist:\n\n* [ ] one\n- [ ] two  \n\n  - [ ] three'))
    ).toEqual(['one', 'two', 'three']);
  });

  it('accepts a bold header, any case', () => {
    expect(h(ready('**Hand-off checklist:**\n- [ ] a'))).toEqual(['a']);
    expect(h(ready('HAND-OFF CHECKLIST:\n- [ ] b'))).toEqual(['b']);
  });

  it('stops at the following paragraph', () => {
    expect(
      h(ready('Hand-off checklist:\n- [ ] a\nNotes follow.\n- [ ] not mine'))
    ).toEqual(['a']);
  });

  describe('dropped items', () => {
    it('a struck unticked item is not returned', () => {
      expect(
        h(ready('Hand-off checklist:\n- [ ] ~~gone~~\n- [ ] open'))
      ).toEqual(['open']);
    });

    it('a struck item with a trailing reason is not returned', () => {
      expect(
        h(
          ready(
            'Hand-off checklist:\n- [ ] ~~gone~~ dropped: CI covers it\n- [ ] open'
          )
        )
      ).toEqual(['open']);
    });

    // Linear may write `~~cmd~~` back with the code span outside once it re-saves the comment
    it('a struck item inside a code span is not returned', () => {
      expect(
        h(
          ready(
            'Hand-off checklist:\n- [ ] `~~pnpm a~~` dropped: x\n- [ ] ~~pnpm b~~ dropped: y\n- [ ] open'
          )
        )
      ).toEqual(['open']);
    });

    it('a strike later in the item does not drop it', () => {
      expect(h(ready('Hand-off checklist:\n- [ ] run `~~x~~`'))).toEqual([
        'run `~~x~~`'
      ]);
    });

    it('only struck items give []', () => {
      expect(h(ready('Hand-off checklist:\n- [ ] ~~gone~~'))).toEqual([]);
    });

    it('a hint line after the items adds no item', () => {
      expect(
        h(
          ready(
            'Hand-off checklist:\n- [ ] open\nDrop one: strike it through, or say why in a comment.'
          )
        )
      ).toEqual(['open']);
    });
  });

  it('newest PR-ready comment wins', () => {
    expect(
      h(
        ready('Hand-off checklist:\n- [ ] new', '2026-02-01T00:00:00Z'),
        ready('Hand-off checklist:\n- [ ] old', '2026-01-01T00:00:00Z')
      )
    ).toEqual(['new']);
  });

  it('a later plain comment does not hide it', () => {
    expect(
      h(ready('Hand-off checklist:\n- [ ] a'), {
        body: 'Looks good',
        createdAt: '2026-03-01T00:00:00Z'
      })
    ).toEqual(['a']);
  });

  it.each([
    ['no comments', []],
    [
      'no PR-ready comment',
      [
        {
          body: 'Hand-off checklist:\n- [ ] a',
          createdAt: '2026-01-01T00:00:00Z'
        }
      ]
    ],
    ['no header', [ready('CI is green.\n- [ ] a')]],
    ['only done items', [ready('Hand-off checklist:\n- [x] a')]],
    ['empty checklist', [ready('Hand-off checklist:')]]
  ])('%s gives []', (_name, comments) => {
    expect(h(...comments)).toEqual([]);
  });

  describe('Status table fallback', () => {
    const table = (...rows: string[]) =>
      [
        '**Plan**',
        '',
        '| Step | What | Status |',
        '| -- | -- | -- |',
        ...rows
      ].join('\n');
    const t = (
      description: string,
      comments: Array<{ body: string; createdAt: string }> = []
    ) => run('handoffs', issue([], comments, description));

    it('yields the text after "Hand-off:"', () => {
      expect(
        t(
          table(
            '| 5 | Hand-off: `cdwr agent deploy --host agent-host` after merge | Planned |'
          )
        )
      ).toEqual(['`cdwr agent deploy --host agent-host` after merge']);
    });

    it('skips rows whose Status starts with Done', () => {
      expect(
        t(
          table(
            '| 4 | Hand-off: first | Done |',
            '| 5 | Hand-off: second | Planned |',
            '| 6 | Hand-off: third | Done 2026-10-31 |'
          )
        )
      ).toEqual(['second']);
    });

    it('skips rows whose Status starts with Dropped', () => {
      expect(
        t(
          table(
            '| 4 | Hand-off: first | Dropped: CI covers it |',
            '| 5 | Hand-off: second | Planned |'
          )
        )
      ).toEqual(['second']);
    });

    it('ignores rows that are not hand-offs', () => {
      expect(
        t(
          table(
            '| 1 | Write the code | Planned |',
            '| 2 | Update the hand-off docs | Planned |',
            '| 3 | Hand-off: run it | Planned |'
          )
        )
      ).toEqual(['run it']);
    });

    it('a bare "Hand-off" cell gives the whole cell', () => {
      expect(t(table('| 5 | Hand-off | Planned |'))).toEqual(['Hand-off']);
    });

    it('gives [] without hand-off rows or a description', () => {
      expect(t(table('| 1 | Code | Planned |'))).toEqual([]);
      expect(run('handoffs', issue())).toEqual([]);
    });

    it('a PR-ready comment wins, even without a checklist', () => {
      const rows = table('| 5 | Hand-off: from the table | Planned |');
      expect(t(rows, [ready('CI is green.')])).toEqual([]);
      expect(
        t(rows, [ready('Hand-off checklist:\n- [ ] from the comment')])
      ).toEqual(['from the comment']);
    });
  });
});

describe('apply list', () => {
  const ready = (body: string, createdAt = '2026-01-01T00:00:00Z') => ({
    id: 'c-1',
    body: `**Agent: PR ready**: ${PR}/569\n\n${body}`,
    createdAt
  });
  const items = (...comments: Array<Record<string, unknown>>) =>
    run('apply_items', {
      ...issue([], []),
      comments: { nodes: comments }
    }) as Array<Record<string, unknown>>;
  const item = (
    text: string,
    over: Record<string, unknown> = {}
  ): Record<string, unknown> => ({
    text,
    spec: text,
    kind: text.split(' ')[0],
    args: text.split(' ').slice(1),
    afterDeploy: false,
    checked: false,
    dropped: false,
    outcome: null,
    ...over
  });

  describe('apply_items', () => {
    it('parses an open item', () => {
      expect(items(ready('Apply list:\n- [ ] restart cdwr-cms'))).toEqual([
        item('restart cdwr-cms')
      ]);
    });

    it.each([
      ['a plain header', 'Apply list:'],
      ['a bold header', '**Apply list:**'],
      ['any case', 'APPLY LIST:'],
      ['a padded header', '  **Apply list:**  ']
    ])('accepts %s', (_name, header) => {
      expect(items(ready(`${header}\n- [ ] restart cdwr-cms`))).toHaveLength(1);
    });

    it('splits after-deploy off the args', () => {
      expect(
        items(ready('Apply list:\n- [ ] scale cdwr-cms 2 after-deploy'))
      ).toEqual([
        item('scale cdwr-cms 2 after-deploy', {
          kind: 'scale',
          args: ['cdwr-cms', '2'],
          afterDeploy: true
        })
      ]);
    });

    it('reads the outcome after the first " · "', () => {
      expect(
        items(
          ready(
            'Apply list:\n- [x] restart cdwr-cms · applied 2026-11-20T07:12Z\n- [ ] supabase-migration a.sql · refused: x · y'
          )
        )
      ).toEqual([
        item('restart cdwr-cms · applied 2026-11-20T07:12Z', {
          spec: 'restart cdwr-cms',
          args: ['cdwr-cms'],
          checked: true,
          outcome: 'applied 2026-11-20T07:12Z'
        }),
        item('supabase-migration a.sql · refused: x · y', {
          spec: 'supabase-migration a.sql',
          kind: 'supabase-migration',
          args: ['a.sql'],
          outcome: 'refused: x · y'
        })
      ]);
    });

    it('reads checked X, dropped and no-arg items', () => {
      const r = items(
        ready(
          'Apply list:\n- [X] restart cdwr-cms\n- [ ] ~~deploy-workflow cms production~~ dropped by hand\n* [ ] agent-deploy\n- [ ] `~~restart cdwr-cms~~` dropped'
        )
      );
      expect(r.map((i) => [i['checked'], i['dropped']])).toEqual([
        [true, false],
        [false, true],
        [false, false],
        [false, true]
      ]);
      expect(r[2]).toEqual(item('agent-deploy', { args: [] }));
    });

    it('skips blank lines and ends at another line', () => {
      expect(
        items(
          ready(
            'Hand-off checklist:\n- [ ] prose\n\nApply list:\n\n- [ ] restart cdwr-cms\n\n  - [ ] agent-deploy\nNotes.\n- [ ] not mine'
          )
        ).map((i) => i['spec'])
      ).toEqual(['restart cdwr-cms', 'agent-deploy']);
    });

    it('the newest PR-ready comment wins', () => {
      expect(
        items(
          ready('Apply list:\n- [ ] agent-deploy', '2026-01-01T00:00:00Z'),
          ready('Apply list:\n- [ ] restart cdwr-cms', '2026-02-01T00:00:00Z')
        ).map((i) => i['spec'])
      ).toEqual(['restart cdwr-cms']);
    });

    it.each([
      ['no comment', []],
      ['no block', [ready('Hand-off checklist:\n- [ ] x')]],
      [
        'a block from a plain comment',
        [{ body: 'Apply list:\n- [ ] agent-deploy', createdAt: '2026-01-01' }]
      ]
    ])('%s gives []', (_name, comments) => {
      expect(items(...comments)).toEqual([]);
    });
  });

  describe('apply_input', () => {
    const input = (body: string) =>
      run('apply_input', {
        ...issue([], []),
        comments: { nodes: [ready(body)] }
      });

    it('maps the pending items with the comment id', () => {
      expect(
        input(
          'Apply list:\n- [ ] scale cdwr-cms 2 after-deploy\n- [x] restart cdwr-cms · applied\n- [ ] ~~agent-deploy~~\n- [ ] agent-deploy · refused: x'
        )
      ).toEqual({
        commentId: 'c-1',
        items: [
          {
            spec: 'scale cdwr-cms 2 after-deploy',
            kind: 'scale',
            args: ['cdwr-cms', '2'],
            afterDeploy: true,
            status: 'pending'
          }
        ]
      });
    });

    it.each([
      ['no pending item', 'Apply list:\n- [x] agent-deploy'],
      ['no block', 'Hand-off checklist:\n- [ ] x']
    ])('is null with %s', (_name, body) => {
      expect(input(body)).toBeNull();
    });

    it('is null without a comment', () => {
      expect(run('apply_input', issue())).toBeNull();
    });
  });

  describe('handoffs', () => {
    const h = (body: string) =>
      run('handoffs', {
        ...issue([], []),
        comments: { nodes: [ready(body)] }
      });

    it('adds open apply items after the checklist', () => {
      expect(
        h(
          'Hand-off checklist:\n- [ ] prose\n\nApply list:\n- [ ] restart cdwr-cms\n- [ ] agent-deploy · refused: x'
        )
      ).toEqual(['prose', 'restart cdwr-cms', 'agent-deploy']);
    });

    it('leaves out checked and dropped apply items', () => {
      expect(
        h(
          'Apply list:\n- [x] restart cdwr-cms · applied\n- [ ] ~~agent-deploy~~'
        )
      ).toEqual([]);
    });

    it('checklist_handoffs ignores the apply list', () => {
      expect(
        run('checklist_handoffs', {
          ...issue([], []),
          comments: { nodes: [ready('Apply list:\n- [ ] agent-deploy')] }
        })
      ).toEqual([]);
    });
  });

  describe('apply_verdict', () => {
    const env = (json: unknown, over: Record<string, unknown> = {}) => ({
      ok: true,
      plan: { json },
      ...over
    });
    const verdict = (
      kind: string,
      args: string[],
      envelope: Record<string, unknown>
    ) => run(`apply_verdict(${JSON.stringify({ kind, args })})`, envelope);
    const prod = { environment: 'production' };

    it.each([
      [
        'a failed dry run',
        'restart',
        ['cdwr-cms'],
        { ok: false, error: { message: 'boom' } },
        'the dry run failed: boom'
      ],
      [
        'a failed dry run without a reason',
        'restart',
        ['cdwr-cms'],
        { ok: false },
        'the dry run failed: no reason'
      ],
      [
        'no state',
        'restart',
        ['cdwr-cms'],
        { ok: true },
        'the dry run carried no state'
      ],
      [
        'a preview target',
        'restart',
        ['cdwr-cms'],
        env({ app: 'cdwr-cms', environment: 'preview' }),
        'not a production target'
      ],
      [
        'restart ok',
        'restart',
        ['cdwr-cms'],
        env({ ...prod, app: 'cdwr-cms', machines: [{ id: 'm1' }] }),
        'ok'
      ],
      [
        'restart of another app',
        'restart',
        ['cdwr-cms'],
        env({ ...prod, app: 'cdwr-x', machines: [{ id: 'm1' }] }),
        'the dry run read cdwr-x, not cdwr-cms'
      ],
      [
        'restart without machines',
        'restart',
        ['cdwr-cms'],
        env({ ...prod, app: 'cdwr-cms', machines: [] }),
        'cdwr-cms has no machines'
      ],
      [
        'scale ok',
        'scale',
        ['cdwr-cms', '2'],
        env({ ...prod, app: 'cdwr-cms', count: 1, target: 2 }),
        'ok'
      ],
      [
        'scale already there',
        'scale',
        ['cdwr-cms', '2'],
        env({ ...prod, app: 'cdwr-cms', count: 2, target: 2 }),
        'already 2'
      ],
      [
        'scale of another app',
        'scale',
        ['cdwr-cms', '2'],
        env({ ...prod, app: 'cdwr-x', count: 1, target: 2 }),
        'the dry run read cdwr-x, not cdwr-cms'
      ],
      [
        'deploy-workflow ok',
        'deploy-workflow',
        ['cms', 'production'],
        env({ ...prod, app: 'cms' }),
        'ok'
      ],
      [
        'deploy-workflow of another app',
        'deploy-workflow',
        ['cms', 'production'],
        env({ ...prod, app: 'headless' }),
        'the dry run read headless, not cms'
      ],
      [
        'migration ok',
        'supabase-migration',
        ['a.sql'],
        env({ ...prod, file: 'a.sql', applied: false, dryRun: 'ok' }),
        'ok'
      ],
      [
        'function ok',
        'supabase-function',
        ['desk-notify'],
        env({ ...prod, name: 'desk-notify', exists: true, version: 3 }),
        'ok'
      ],
      [
        'function of another name',
        'supabase-function',
        ['desk-notify'],
        env({ ...prod, name: 'other', exists: true, version: 3 }),
        'the dry run read other, not desk-notify'
      ],
      [
        'function on a preview target',
        'supabase-function',
        ['desk-notify'],
        env({ name: 'desk-notify', environment: 'preview' }),
        'not a production target'
      ],
      [
        'migration of another file',
        'supabase-migration',
        ['a.sql'],
        env({ ...prod, file: 'b.sql', applied: false, dryRun: 'ok' }),
        'the dry run read b.sql, not a.sql'
      ],
      [
        'migration already applied',
        'supabase-migration',
        ['a.sql'],
        env({ ...prod, file: 'a.sql', applied: true, dryRun: null }),
        'already applied'
      ],
      [
        'migration dry run not ok',
        'supabase-migration',
        ['a.sql'],
        env({ ...prod, file: 'a.sql', applied: false, dryRun: null }),
        'the dry run did not pass'
      ],
      ['an unknown kind', 'agent-deploy', [], env({ ...prod }), 'unknown kind']
    ])('%s', (_name, kind, args, envelope, expected) => {
      expect(verdict(kind, args, envelope)).toBe(expected);
    });

    describe('the secret kinds', () => {
      const F = '/apps/cms';
      const at = { environment: 'production', folder: F };
      const copy = ['production', F, 'DATABASE_URL', 'DIRECT_DATABASE_URL'];
      const rewrite = ['production', F, 'DATABASE_URL', 'port=6543'];
      const set = ['production', F, 'DATABASE_POOL_MAX', '4'];
      const shape = (over: Record<string, unknown> = {}) => ({
        host: { from: 'a', to: 'b' },
        port: { from: '5432', to: '6543' },
        userChanged: true,
        passwordKept: true,
        ...over
      });

      it.each([
        [
          'copy absent',
          'secret-copy',
          copy,
          { ...at, from: copy[2], to: copy[3], state: 'absent' },
          'ok'
        ],
        [
          'copy same',
          'secret-copy',
          copy,
          { ...at, from: copy[2], to: copy[3], state: 'same' },
          'already copied'
        ],
        [
          'copy different',
          'secret-copy',
          copy,
          { ...at, from: copy[2], to: copy[3], state: 'different' },
          'DIRECT_DATABASE_URL at /apps/cms already holds another value'
        ],
        [
          'copy from another key',
          'secret-copy',
          copy,
          { ...at, from: 'X', to: copy[3], state: 'absent' },
          'the dry run read X, not DATABASE_URL'
        ],
        [
          'copy to another key',
          'secret-copy',
          copy,
          { ...at, from: copy[2], to: 'Y', state: 'absent' },
          'the dry run read Y, not DIRECT_DATABASE_URL'
        ],
        [
          'a secret kind read in another folder',
          'secret-copy',
          copy,
          {
            environment: 'production',
            folder: '/apps/x',
            from: copy[2],
            to: copy[3],
            state: 'absent'
          },
          'the dry run read /apps/x, not /apps/cms'
        ],
        [
          'a secret kind read in another environment',
          'secret-set',
          set,
          {
            environment: 'preview',
            folder: F,
            key: set[2],
            state: 'absent',
            value: '4'
          },
          'the dry run read preview, not production'
        ],
        [
          'a secret kind in preview',
          'secret-set',
          ['preview', F, 'DATABASE_POOL_MAX', '4'],
          {
            environment: 'preview',
            folder: F,
            key: 'DATABASE_POOL_MAX',
            state: 'absent',
            value: '4'
          },
          'ok'
        ],
        [
          'rewrite different',
          'secret-rewrite',
          rewrite,
          { ...at, key: 'DATABASE_URL', state: 'different', shape: shape() },
          'ok'
        ],
        [
          'rewrite same',
          'secret-rewrite',
          rewrite,
          { ...at, key: 'DATABASE_URL', state: 'same', shape: shape() },
          'already rewritten'
        ],
        [
          'rewrite absent',
          'secret-rewrite',
          rewrite,
          { ...at, key: 'DATABASE_URL', state: 'absent', shape: shape() },
          'DATABASE_URL is absent at /apps/cms'
        ],
        [
          'rewrite changing the password',
          'secret-rewrite',
          rewrite,
          {
            ...at,
            key: 'DATABASE_URL',
            state: 'different',
            shape: shape({ passwordKept: false })
          },
          'the rewrite would change the password'
        ],
        [
          'rewrite of another key',
          'secret-rewrite',
          rewrite,
          { ...at, key: 'OTHER_URL', state: 'different', shape: shape() },
          'the dry run read OTHER_URL, not DATABASE_URL'
        ],
        [
          'set absent',
          'secret-set',
          set,
          { ...at, key: set[2], state: 'absent', value: '4' },
          'ok'
        ],
        [
          'set different',
          'secret-set',
          set,
          { ...at, key: set[2], state: 'different', value: '4' },
          'ok'
        ],
        [
          'set same',
          'secret-set',
          set,
          { ...at, key: set[2], state: 'same', value: '4' },
          'already set'
        ],
        [
          'set of another key',
          'secret-set',
          set,
          { ...at, key: 'Z', state: 'absent', value: '4' },
          'the dry run read Z, not DATABASE_POOL_MAX'
        ],
        [
          'set of another value',
          'secret-set',
          set,
          { ...at, key: set[2], state: 'absent', value: '5' },
          'the dry run read another value'
        ],
        [
          'set with an unknown state',
          'secret-set',
          set,
          { ...at, key: set[2], state: 'bogus', value: '4' },
          'the dry run carried no state'
        ],
        [
          'set with no state',
          'secret-set',
          set,
          { ...at, key: set[2], value: '4' },
          'the dry run carried no state'
        ]
      ])('%s', (_name, kind, args, json, expected) => {
        expect(verdict(kind, args, env(json))).toBe(expected);
      });

      // A command with nothing to change ends with `nothing` and no plan object
      it.each([
        ['secret-copy', copy, 'already copied'],
        ['secret-rewrite', rewrite, 'already rewritten'],
        ['secret-set', set, 'already set']
      ])('%s takes a nothing run as its tick', (kind, args, nothing) => {
        expect(
          verdict(kind, args, { ok: true, command: 'infisical x', nothing })
        ).toBe(nothing);
        expect(
          verdict(kind, args, {
            ok: true,
            command: 'infisical x',
            nothing: 'odd'
          })
        ).toBe('the dry run carried no state');
      });

      it('does not take a nothing run for the other kinds', () => {
        expect(
          verdict('scale', ['cdwr-cms', '2'], {
            ok: true,
            nothing: 'already 2'
          })
        ).toBe('the dry run carried no state');
      });
    });
  });

  describe('apply_mark', () => {
    const mark = (
      body: string,
      spec: string,
      outcome = 'applied now',
      ticked = true
    ) =>
      run(
        `apply_mark(${JSON.stringify(spec)}; ${JSON.stringify(outcome)}; ${ticked})`,
        body
      );
    const body =
      'Intro  \n- [ ] restart cdwr-cms\n\nApply list:\n- [ ] restart cdwr-cms  \n  * [ ] agent-deploy\n- [ ] restart cdwr-cms\nNotes\n- [ ] agent-deploy';

    it('ticks the first matching line in the block and keeps the rest', () => {
      expect(mark(body, 'restart cdwr-cms')).toBe(
        'Intro  \n- [ ] restart cdwr-cms\n\nApply list:\n- [x] restart cdwr-cms · applied now\n  * [ ] agent-deploy\n- [ ] restart cdwr-cms\nNotes\n- [ ] agent-deploy'
      );
    });

    it('keeps indent and bullet', () => {
      expect(mark(body, 'agent-deploy')).toContain(
        '\n  * [x] agent-deploy · applied now\n'
      );
    });

    it('leaves the box open when not ticked', () => {
      expect(mark(body, 'agent-deploy', 'refused: x', false)).toContain(
        '\n  * [ ] agent-deploy · refused: x\n'
      );
    });

    it('skips lines already checked or with an outcome', () => {
      const b =
        'Apply list:\n- [x] restart cdwr-cms · applied\n- [ ] restart cdwr-cms · already 2\n- [ ] restart cdwr-cms';
      expect(mark(b, 'restart cdwr-cms')).toBe(
        'Apply list:\n- [x] restart cdwr-cms · applied\n- [ ] restart cdwr-cms · already 2\n- [x] restart cdwr-cms · applied now'
      );
    });

    it('re-marks a refused line, a retry', () => {
      const b =
        'Apply list:\n- [x] scale cdwr-cms 2 · applied\n- [ ] restart cdwr-cms · refused: no machines\n- [ ] agent-deploy';
      expect(mark(b, 'restart cdwr-cms')).toBe(
        'Apply list:\n- [x] scale cdwr-cms 2 · applied\n- [x] restart cdwr-cms · applied now\n- [ ] agent-deploy'
      );
    });

    it.each([
      ['an unknown spec', 'scale cdwr-cms 2'],
      ['a line past the block', 'restart other']
    ])('is unchanged for %s', (_name, spec) => {
      expect(mark(body, spec)).toBe(body);
    });

    it('is unchanged without a block', () => {
      expect(mark('- [ ] agent-deploy', 'agent-deploy')).toBe(
        '- [ ] agent-deploy'
      );
    });
  });

  describe('apply_summary', () => {
    const summary = (apply: Record<string, unknown>) =>
      run('apply_summary("COD-9")', apply);
    const applied = (spec: string, outcome: string) => ({
      spec,
      status: 'applied',
      outcome
    });

    it('invalid', () => {
      expect(
        summary({ invalid: 'unknown kind: foo', items: [], left: ['x'] })
      ).toEqual({
        level: 'action',
        message: 'COD-9: apply list not applied: unknown kind: foo'
      });
    });

    it('refused, with what was applied and what is left', () => {
      expect(
        summary({
          invalid: null,
          left: ['run install', 'check logs'],
          items: [
            applied('restart cdwr-cms', 'applied 2026-11-20T07:12Z'),
            applied('scale cdwr-cms 2', 'already 2'),
            {
              spec: 'supabase-migration a.sql',
              status: 'refused',
              outcome: 'refused: already applied'
            },
            { spec: 'agent-deploy', status: 'pending' }
          ]
        })
      ).toEqual({
        level: 'action',
        message:
          'COD-9: apply list stopped at supabase-migration a.sql: already applied; applied restart cdwr-cms, scale cdwr-cms 2 (already 2); left for you: run install; check logs'
      });
    });

    it('refused first, nothing applied, nothing left', () => {
      expect(
        summary({
          invalid: null,
          left: [],
          items: [
            { spec: 'agent-deploy', status: 'refused', outcome: 'refused: no' }
          ]
        })
      ).toEqual({
        level: 'action',
        message: 'COD-9: apply list stopped at agent-deploy: no'
      });
    });

    it('all applied, with something left', () => {
      expect(
        summary({
          invalid: null,
          left: ['run install'],
          items: [
            applied('restart cdwr-cms', 'applied now'),
            applied('scale cdwr-cms 2', 'already 2')
          ]
        })
      ).toEqual({
        level: 'action',
        message:
          'COD-9 merged: applied restart cdwr-cms, scale cdwr-cms 2 (already 2); left for you: run install'
      });
    });

    it('all applied, nothing left', () => {
      expect(
        summary({
          invalid: null,
          left: [],
          items: [applied('restart cdwr-cms', 'applied now')]
        })
      ).toEqual({
        level: 'info',
        message: 'COD-9 merged: applied restart cdwr-cms; nothing left for you'
      });
    });
  });
});

describe('step apply snapshot', () => {
  type Out = {
    notices: Array<{ level: string; message: string }>;
    entry: Record<string, unknown>;
  };
  const apply = {
    commentId: 'c-1',
    items: [
      {
        spec: 'restart cdwr-cms',
        kind: 'restart',
        args: ['cdwr-cms'],
        afterDeploy: false,
        status: 'pending'
      }
    ]
  };
  const merged = {
    state: 'merged',
    removedAt: null,
    removedReason: null,
    mergeCommit: 'abc123'
  };
  const step = (
    now: Record<string, unknown>,
    prev: Record<string, unknown> | null,
    over: Record<string, unknown> = {}
  ) =>
    run('step', {
      id: 'COD-9',
      pr: 5,
      now,
      prev,
      handoffs: ['x'],
      left: ['x'],
      apply,
      mergedAt: '2026-05-01T00:00:00Z',
      at: '2026-05-01T00:01:00Z',
      ...over
    }) as Out;
  const open = { pr: 5, state: 'open', removedAt: null };
  const snapshot = {
    commentId: 'c-1',
    mergedAt: '2026-05-01T00:00:00Z',
    sha: 'abc123',
    at: '2026-05-01T00:01:00Z',
    left: ['x'],
    items: apply.items,
    invalid: null,
    done: false
  };

  it('takes the snapshot once at merge and sends no merge notice', () => {
    const r = step(merged, open);
    expect(r.entry['apply']).toEqual(snapshot);
    expect(r.notices).toEqual([]);
  });

  it('takes it on first sight of a merged PR too', () => {
    expect(step(merged, null).entry['apply']).toEqual(snapshot);
  });

  it('stores a null mergedAt and merge commit as null', () => {
    const r = step({ ...merged, mergeCommit: undefined }, open, {
      mergedAt: null
    });
    expect(r.entry['apply']).toMatchObject({ mergedAt: null, sha: null });
  });

  it('keeps the stored apply across steps, whatever the input says', () => {
    const stored = { ...snapshot, done: true, left: ['kept'] };
    const r = step(
      merged,
      { pr: 5, state: 'merged', removedAt: null, apply: stored },
      { apply: null, left: [] }
    );
    expect(r.entry['apply']).toEqual(stored);
    expect(r.notices).toEqual([]);
  });

  it('is not retaken once stored, even with pending items', () => {
    const stored = { ...snapshot, done: true };
    const r = step(
      merged,
      { pr: 5, state: 'merged', removedAt: null, apply: stored },
      { left: ['other'] }
    );
    expect(r.entry['apply']).toEqual(stored);
  });

  it('is kept while open too', () => {
    const r = step(
      { state: 'open', removedAt: null, removedReason: null },
      { ...open, apply: snapshot }
    );
    expect(r.entry['apply']).toEqual(snapshot);
  });

  it('is dropped for a different PR', () => {
    const r = step(
      { state: 'open', removedAt: null, removedReason: null },
      { ...open, pr: 4, apply: snapshot }
    );
    expect(r.entry).not.toHaveProperty('apply');
  });

  it.each([
    ['null apply', { apply: null }],
    ['empty items', { apply: { commentId: 'c-1', items: [] } }],
    ['no apply field', { apply: undefined }]
  ])('takes none with %s and notifies as before', (_name, over) => {
    const r = step(merged, open, over);
    expect(r.entry).not.toHaveProperty('apply');
    expect(r.notices).toEqual([
      { level: 'action', message: 'COD-9 merged: hand-offs left: x' }
    ]);
  });

  it('takes none while the PR is not merged', () => {
    const r = step(
      { state: 'open', removedAt: null, removedReason: null },
      null
    );
    expect(r.entry).not.toHaveProperty('apply');
  });

  it('still notifies a failing PR', () => {
    expect(
      step({ state: 'failing', removedAt: null, removedReason: null }, open)
        .notices
    ).toHaveLength(1);
  });
});

describe('pr_state', () => {
  const pr = (over: Record<string, unknown> = {}, rollup?: string | null) => ({
    state: 'OPEN',
    mergeQueueEntry: null,
    commits: {
      nodes: [
        {
          commit: {
            statusCheckRollup: rollup == null ? null : { state: rollup }
          }
        }
      ]
    },
    timelineItems: { nodes: [] },
    ...over
  });
  const state = (p: unknown) => (run('pr_state', p) as { state: string }).state;

  it('carries the review decision, null when GitHub gives none', () => {
    const review = (p: unknown) =>
      (run('pr_state', p) as { review: string | null }).review;
    expect(review(pr({ reviewDecision: 'APPROVED' }))).toBe('APPROVED');
    expect(review(pr())).toBeNull();
  });

  it.each([
    ['merged', pr({ state: 'MERGED' }, 'SUCCESS'), 'merged'],
    ['merged beats failing', pr({ state: 'MERGED' }, 'FAILURE'), 'merged'],
    ['closed', pr({ state: 'CLOSED' }, 'SUCCESS'), 'closed'],
    ['closed beats failing', pr({ state: 'CLOSED' }, 'FAILURE'), 'closed'],
    ['failing', pr({}, 'FAILURE'), 'failing'],
    ['error is failing', pr({}, 'ERROR'), 'failing'],
    [
      'failing beats queued',
      pr({ mergeQueueEntry: { state: 'QUEUED' } }, 'FAILURE'),
      'failing'
    ],
    [
      'queued',
      pr({ mergeQueueEntry: { state: 'QUEUED' } }, 'SUCCESS'),
      'queued'
    ],
    ['open', pr({}, 'SUCCESS'), 'open'],
    ['pending is open', pr({}, 'PENDING'), 'open'],
    ['null rollup is open', pr({}, null), 'open'],
    ['no commits is open', pr({ commits: null }), 'open'],
    ['empty commits is open', pr({ commits: { nodes: [] } }), 'open']
  ])('%s', (_name, input, expected) => {
    expect(state(input)).toBe(expected);
  });

  it('carries the last removal event', () => {
    expect(
      run(
        'pr_state',
        pr({
          timelineItems: {
            nodes: [
              { reason: 'FAILED_CHECKS', createdAt: '2026-01-01T00:00:00Z' }
            ]
          }
        })
      )
    ).toEqual({
      state: 'open',
      removedAt: '2026-01-01T00:00:00Z',
      removedReason: 'FAILED_CHECKS',
      unresolved: 0,
      copilotThreads: 0,
      threads: 0,
      threadsTruncated: false,
      conflicting: null,
      draft: false,
      mergeable: null,
      mergeStateStatus: null,
      review: null,
      reviewDismissed: false,
      anyApprover: false,
      oid: null,
      mergedAt: null,
      mergeCommit: null,
      ci: null,
      copilot: 'none'
    });
  });

  it('carries the merge commit oid, null without one', () => {
    const commit = (p: unknown) =>
      (run('pr_state', p) as { mergeCommit: string | null }).mergeCommit;
    expect(commit(pr({ mergeCommit: { oid: 'abc123' } }))).toBe('abc123');
    expect(commit(pr({ mergeCommit: null }))).toBeNull();
    expect(commit(pr())).toBeNull();
  });

  it('has null removal fields without an event', () => {
    expect(run('pr_state', pr())).toEqual({
      state: 'open',
      removedAt: null,
      removedReason: null,
      unresolved: 0,
      copilotThreads: 0,
      threads: 0,
      threadsTruncated: false,
      conflicting: null,
      draft: false,
      mergeable: null,
      mergeStateStatus: null,
      review: null,
      reviewDismissed: false,
      anyApprover: false,
      oid: null,
      mergedAt: null,
      mergeCommit: null,
      ci: null,
      copilot: 'none'
    });
  });

  describe('reviewDismissed and anyApprover', () => {
    const rev = (
      state: string,
      oid: string | null,
      type = 'User',
      login = 'hakan'
    ) => ({
      state,
      commit: oid == null ? null : { oid },
      author: { __typename: type, login }
    });
    const dismissed = (nodes: unknown[]) =>
      (
        run(
          'pr_state',
          pr({ headRefOid: 'head', latestReviews: { nodes } })
        ) as { reviewDismissed: boolean }
      ).reviewDismissed;

    it.each([
      ['no reviews', [], false],
      ['approved head', [rev('APPROVED', 'head')], false],
      ['approved older head', [rev('APPROVED', 'old')], true],
      ['dismissed', [rev('DISMISSED', 'head')], true],
      ['approved older by a bot', [rev('APPROVED', 'old', 'Bot', 'x')], false],
      [
        'older approval, head approved by another user',
        [rev('APPROVED', 'old'), rev('APPROVED', 'head', 'User', 'other')],
        false
      ],
      ['approved with no commit', [rev('APPROVED', null)], false],
      ['commented only', [rev('COMMENTED', 'old')], false]
    ])('reviewDismissed: %s', (_name, nodes, expected) => {
      expect(dismissed(nodes)).toBe(expected);
    });

    it('reads false without latestReviews', () => {
      expect(
        (run('pr_state', pr()) as { reviewDismissed: boolean }).reviewDismissed
      ).toBe(false);
    });

    it('anyApprover is true only for REVIEW_REQUIRED', () => {
      const any = (p: unknown) =>
        (run('pr_state', p) as { anyApprover: boolean }).anyApprover;
      expect(any(pr({ reviewDecision: 'REVIEW_REQUIRED' }))).toBe(true);
      expect(any(pr({ reviewDecision: 'APPROVED' }))).toBe(false);
      expect(any(pr())).toBe(false);
    });
  });

  describe('conflicting', () => {
    const conflict = (
      mergeable: string | undefined,
      over: Record<string, unknown> = {},
      rollup?: string | null
    ) =>
      pr(
        { ...(mergeable === undefined ? {} : { mergeable }), ...over },
        rollup
      );
    const out = (p: unknown) =>
      run('pr_state', p) as {
        state: string;
        conflicting: boolean | null;
        mergeStateStatus: string | null;
      };

    it('CONFLICTING is conflicting', () => {
      const r = out(conflict('CONFLICTING', {}, 'SUCCESS'));
      expect(r.state).toBe('conflicting');
      expect(r.conflicting).toBe(true);
    });

    it('conflicting beats failing', () => {
      expect(out(conflict('CONFLICTING', {}, 'FAILURE')).state).toBe(
        'conflicting'
      );
    });

    it('conflicting beats queued', () => {
      expect(
        out(
          conflict(
            'CONFLICTING',
            { mergeQueueEntry: { state: 'QUEUED' } },
            'SUCCESS'
          )
        ).state
      ).toBe('conflicting');
    });

    it.each([
      ['MERGED', 'merged'],
      ['CLOSED', 'closed']
    ])('%s beats conflicting', (prState, expected) => {
      const r = out(conflict('CONFLICTING', { state: prState }, 'SUCCESS'));
      expect(r.state).toBe(expected);
      expect(r.conflicting).toBe(true);
    });

    it('MERGEABLE is conflicting false', () => {
      const r = out(conflict('MERGEABLE', {}, 'SUCCESS'));
      expect(r.state).toBe('open');
      expect(r.conflicting).toBe(false);
    });

    it('MERGEABLE does not hide failing checks', () => {
      expect(out(conflict('MERGEABLE', {}, 'FAILURE')).state).toBe('failing');
    });

    it.each([
      ['UNKNOWN', 'UNKNOWN'],
      ['missing', undefined]
    ])('%s is null', (_name, mergeable) => {
      const r = out(conflict(mergeable, {}, 'SUCCESS'));
      expect(r.state).toBe('open');
      expect(r.conflicting).toBeNull();
    });

    it('carries mergeStateStatus', () => {
      expect(
        out(conflict('CONFLICTING', { mergeStateStatus: 'DIRTY' }))
          .mergeStateStatus
      ).toBe('DIRTY');
      expect(
        out(conflict('MERGEABLE', { mergeStateStatus: 'CLEAN' }))
          .mergeStateStatus
      ).toBe('CLEAN');
    });

    it('carries draft and the raw mergeable value', () => {
      const r = run(
        'pr_state',
        pr({ isDraft: true, mergeable: 'UNKNOWN' })
      ) as { draft: boolean; mergeable: string | null };
      expect(r.draft).toBe(true);
      expect(r.mergeable).toBe('UNKNOWN');
    });

    it('is not a draft, with no mergeable, when missing', () => {
      const r = run('pr_state', pr()) as {
        draft: boolean;
        mergeable: string | null;
      };
      expect(r.draft).toBe(false);
      expect(r.mergeable).toBeNull();
    });

    it('mergeStateStatus is null when missing', () => {
      expect(out(conflict('MERGEABLE')).mergeStateStatus).toBeNull();
    });
  });

  const COPILOT = 'copilot-pull-request-reviewer';
  const thread = (
    resolved: boolean,
    type: string,
    body: string,
    login = type === 'Bot' ? 'renovate' : 'hakalb'
  ) => ({
    isResolved: resolved,
    comments: { nodes: [{ author: { __typename: type, login }, body }] }
  });
  it.each([
    ['a person spoke last', [thread(false, 'User', 'Please rename')], 1, 0],
    ['resolved threads', [thread(true, 'User', 'Please rename')], 0, 0],
    ['Copilot threads', [thread(false, 'Bot', 'Consider…', COPILOT)], 1, 1],
    [
      'resolved Copilot threads',
      [thread(true, 'Bot', 'Consider…', COPILOT)],
      0,
      0
    ],
    ['other bots', [thread(false, 'Bot', 'Consider…')], 0, 0],
    [
      'threads the agent left open',
      [thread(false, 'User', '**Agent:** My reading: …')],
      0,
      0
    ],
    [
      'threads the agent app answered',
      [thread(false, 'Bot', '**Agent:** Fixed in abc', 'codeware-agent')],
      0,
      0
    ],
    [
      'a deleted author counts as a person',
      [
        {
          isResolved: false,
          comments: { nodes: [{ author: null, body: 'x' }] }
        }
      ],
      1,
      0
    ],
    [
      'several',
      [
        thread(false, 'User', 'a'),
        thread(false, 'User', 'b'),
        thread(false, 'Bot', 'c'),
        thread(false, 'Bot', 'd', COPILOT)
      ],
      3,
      1
    ]
  ])(
    'counts unresolved review threads: %s',
    (_name, nodes, unresolved, copilotThreads) => {
      expect(
        run('pr_state', pr({ reviewThreads: { nodes } })) as {
          unresolved: number;
          copilotThreads: number;
        }
      ).toMatchObject({ unresolved, copilotThreads });
    }
  );

  it('threads counts every unresolved thread, bot and agent ones too', () => {
    const nodes = [
      thread(false, 'User', 'a'),
      thread(false, 'Bot', 'b'),
      thread(false, 'User', '**Agent:** reply'),
      thread(true, 'User', 'done')
    ];
    const r = run('pr_state', pr({ reviewThreads: { nodes } })) as {
      threads: number;
      unresolved: number;
    };
    expect(r.threads).toBe(3);
    expect(r.unresolved).toBe(1);
  });

  it('threadsTruncated is true only when GitHub has another page of threads', () => {
    const truncated = (reviewThreads: unknown) =>
      (run('pr_state', pr({ reviewThreads })) as { threadsTruncated: boolean })
        .threadsTruncated;
    expect(truncated({ pageInfo: { hasNextPage: true }, nodes: [] })).toBe(
      true
    );
    expect(truncated({ pageInfo: { hasNextPage: false }, nodes: [] })).toBe(
      false
    );
    expect(truncated({ nodes: [] })).toBe(false);
  });

  it('threads is 0 without review threads', () => {
    expect((run('pr_state', pr()) as { threads: number }).threads).toBe(0);
  });

  it.each([
    ['SUCCESS', 'SUCCESS'],
    ['FAILURE', 'FAILURE'],
    ['PENDING', 'PENDING'],
    [null, null]
  ])('ci passes the rollup through: %s', (rollup, expected) => {
    expect((run('pr_state', pr({}, rollup)) as { ci: string | null }).ci).toBe(
      expected
    );
  });

  describe('copilot', () => {
    const copilot = (over: Record<string, unknown>) =>
      (run('pr_state', pr(over)) as { copilot: string }).copilot;
    const reviewer = (login: string) => ({
      nodes: [{ requestedReviewer: { __typename: 'Bot', login } }]
    });

    it('is none without reviews or requests', () => {
      expect(copilot({})).toBe('none');
    });

    it('is none for other reviewers', () => {
      expect(
        copilot({
          reviews: {
            nodes: [{ author: { login: 'someone' } }, { author: null }]
          },
          reviewRequests: reviewer('someone')
        })
      ).toBe('none');
    });

    it.each(['copilot-pull-request-reviewer', 'Copilot'])(
      'is requested for reviewer %s',
      (login) => {
        expect(copilot({ reviewRequests: reviewer(login) })).toBe('requested');
      }
    );

    it('is reviewed once a Copilot review exists', () => {
      expect(
        copilot({
          reviews: {
            nodes: [{ author: { login: 'copilot-pull-request-reviewer' } }]
          }
        })
      ).toBe('reviewed');
    });

    it('reviewed beats requested', () => {
      expect(
        copilot({
          reviews: {
            nodes: [{ author: { login: 'copilot-pull-request-reviewer[bot]' } }]
          },
          reviewRequests: reviewer('Copilot')
        })
      ).toBe('reviewed');
    });
  });
});

describe('step', () => {
  type Now = {
    state: string;
    removedAt: string | null;
    removedReason: string | null;
    mergedAt?: string | null;
    unresolved?: number;
    copilotThreads?: number;
    conflicting?: boolean | null;
    draft?: boolean;
    mergeable?: string | null;
    mergeStateStatus?: string | null;
    ci?: string | null;
    copilot?: string;
    threads?: number;
  };
  type Prev = {
    pr: number;
    state: string;
    removedAt: string | null;
    relabelled?: boolean;
    mergedMarked?: boolean;
    mergedAt?: string | null;
    conflicting?: boolean;
    copilotAsked?: { at: string; ok: boolean; why: string | null };
    deploy?: Record<string, unknown>;
    revert?: Record<string, unknown>;
    live?: Record<string, unknown>;
  } | null;
  type Parked = {
    wait: string;
    pr: number;
    sha: string | null;
    since: number;
  } | null;

  const now = (state: string, over: Partial<Now> = {}): Now => ({
    state,
    removedAt: null,
    removedReason: null,
    ...over
  });
  // Merged an hour before the step's `at`
  const mergedNow = (over: Partial<Now> = {}): Now =>
    now('merged', { mergedAt: '2026-04-30T23:00:00Z', ...over });
  const prev = (
    state: string,
    removedAt: string | null = null,
    p = 5
  ): Prev => ({
    pr: p,
    state,
    removedAt
  });
  const step = (
    n: Now,
    p: Prev,
    handoffs: string[] = [],
    label?: string,
    parked?: Parked,
    extra: Record<string, unknown> = {}
  ) =>
    run('step', {
      id: 'COD-9',
      pr: 5,
      now: n,
      prev: p,
      handoffs,
      at: '2026-05-01T00:00:00Z',
      ...(label === undefined ? {} : { agentLabel: label }),
      ...(parked === undefined ? {} : { parked }),
      ...extra
    }) as {
      notices: Array<{ level: string; message: string }>;
      markMerged: { close: boolean; relabel: boolean } | null;
      askCopilot: boolean;
      entry: Record<string, unknown>;
    };

  it.each([
    ['open', 'failing', 'action', 'COD-9: PR #5 has failing checks'],
    ['queued', 'failing', 'action', 'COD-9: PR #5 has failing checks'],
    ['open', 'closed', 'info', 'COD-9: PR #5 closed without merging'],
    ['queued', 'closed', 'info', 'COD-9: PR #5 closed without merging'],
    ['open', 'merged', 'info', 'COD-9: PR #5 merged'],
    ['queued', 'merged', 'info', 'COD-9: PR #5 merged']
  ])('%s -> %s', (from, to, level, message) => {
    expect(step(now(to), prev(from)).notices).toEqual([{ level, message }]);
  });

  it.each([
    ['open', 'queued'],
    ['failing', 'open'],
    ['failing', 'queued'],
    ['queued', 'open']
  ])('%s -> %s is silent', (from, to) => {
    expect(step(now(to), prev(from)).notices).toEqual([]);
  });

  it('merged with hand-offs left is an action', () => {
    expect(
      step(now('merged'), prev('open'), ['run install', 'check logs']).notices
    ).toEqual([
      {
        level: 'action',
        message: 'COD-9 merged: hand-offs left: run install; check logs'
      }
    ]);
  });

  it('first sight of a merged PR, with and without hand-offs', () => {
    expect(step(now('merged'), null).notices).toEqual([
      { level: 'info', message: 'COD-9: PR #5 merged' }
    ]);
    expect(step(now('merged'), null, ['x']).notices).toEqual([
      { level: 'action', message: 'COD-9 merged: hand-offs left: x' }
    ]);
  });

  it('first sight of a failing PR notifies', () => {
    expect(step(now('failing'), null).notices).toEqual([
      { level: 'action', message: 'COD-9: PR #5 has failing checks' }
    ]);
  });

  it('first sight of an open PR is silent', () => {
    expect(step(now('open'), null).notices).toEqual([]);
  });

  describe('removal', () => {
    const removed = (reason: string | null, at = '2026-04-01T00:00:00Z') => ({
      removedAt: at,
      removedReason: reason
    });

    it('newer than prev notifies with a readable reason', () => {
      expect(
        step(
          now('open', removed('FAILED_CHECKS')),
          prev('queued', '2026-03-01T00:00:00Z')
        ).notices
      ).toEqual([
        {
          level: 'action',
          message: 'COD-9: PR #5 left the merge queue (failed checks)'
        }
      ]);
    });

    it('first removal (prev has none) notifies', () => {
      expect(
        step(now('open', removed('MERGE_CONFLICT')), prev('queued')).notices
      ).toHaveLength(1);
    });

    it.each([null, ''])('reason %j reads "no reason given"', (reason) => {
      expect(
        step(now('open', removed(reason)), prev('queued')).notices[0].message
      ).toBe('COD-9: PR #5 left the merge queue (no reason given)');
    });

    it('same as prev is silent', () => {
      expect(
        step(
          now('open', removed('FAILED_CHECKS')),
          prev('open', '2026-04-01T00:00:00Z')
        ).notices
      ).toEqual([]);
    });

    it.each(['merged', 'closed'])('is suppressed when %s', (state) => {
      expect(
        step(now(state, removed('FAILED_CHECKS')), prev('queued')).notices
      ).toHaveLength(1);
      expect(
        step(now(state, removed('FAILED_CHECKS')), prev('queued')).notices[0]
          .message
      ).not.toMatch(/merge queue/);
    });

    it('a merge out of the queue is no removal', () => {
      expect(
        step(now('queued', removed('merged')), prev('queued')).notices
      ).toEqual([]);
    });

    it('with failing in the same step gives one notice', () => {
      const notices = step(
        now('failing', removed('FAILED_CHECKS')),
        prev('queued')
      ).notices;
      expect(notices).toEqual([
        {
          level: 'action',
          message: 'COD-9: PR #5 left the merge queue (failed checks)'
        }
      ]);
    });
  });

  it('a different PR number resets prev', () => {
    expect(
      step(now('failing'), prev('failing', '2026-09-01T00:00:00Z', 4)).notices
    ).toEqual([
      { level: 'action', message: 'COD-9: PR #5 has failing checks' }
    ]);
  });

  describe('label', () => {
    const removedNow = now('open', {
      removedAt: '2026-04-01T00:00:00Z',
      removedReason: 'FAILED_CHECKS'
    });

    describe.each(['agent:working', 'agent:needs-input'])('%s', (label) => {
      it('merged notifies info without hand-offs and asks for the relabel', () => {
        const r = step(mergedNow(), prev('open'), [], label);
        expect(r.notices).toEqual([
          { level: 'info', message: 'COD-9: PR #5 merged' }
        ]);
        expect(r.markMerged).toEqual({ close: true, relabel: true });
      });

      it('merged notifies an action with hand-offs and asks for the relabel', () => {
        const r = step(mergedNow(), prev('open'), ['run install'], label);
        expect(r.notices).toEqual([
          {
            level: 'action',
            message: 'COD-9 merged: hand-offs left: run install'
          }
        ]);
        expect(r.markMerged).toEqual({ close: true, relabel: true });
      });

      it('closed notifies and does not mark', () => {
        const r = step(now('closed'), prev('open'), [], label);
        expect(r.notices).toEqual([
          { level: 'info', message: 'COD-9: PR #5 closed without merging' }
        ]);
        expect(r.markMerged).toBeNull();
      });

      it('failing checks are silent', () => {
        const r = step(now('failing'), prev('open'), [], label);
        expect(r.notices).toEqual([]);
        expect(r.markMerged).toBeNull();
      });

      it('a merge queue removal is silent', () => {
        expect(step(removedNow, prev('queued'), [], label).notices).toEqual([]);
      });

      // The step after the ticket reaches review reads the entry stored before it
      it('a failure or removal seen outside review still notifies in review', () => {
        const failing = step(now('failing'), prev('open'), [], label);
        expect(failing.entry['state']).toBe('open');
        expect(
          step(now('failing'), failing.entry as Prev, [], 'agent:review')
            .notices
        ).toEqual([
          { level: 'action', message: 'COD-9: PR #5 has failing checks' }
        ]);
        const removed = step(removedNow, prev('queued'), [], label);
        expect(removed.entry['removedAt']).toBeNull();
        expect(
          step(removedNow, removed.entry as Prev, [], 'agent:review').notices
        ).toHaveLength(1);
      });
    });

    it('agent:review merged does not relabel', () => {
      const r = step(mergedNow(), prev('open'), [], 'agent:review');
      expect(r.markMerged).toEqual({ close: true, relabel: false });
      expect(r.notices).toHaveLength(1);
    });

    it.each([undefined, ''])('label %j behaves as agent:review', (label) => {
      expect(step(removedNow, prev('queued'), [], label).notices).toHaveLength(
        1
      );
      expect(step(now('failing'), prev('open'), [], label).notices).toEqual([
        { level: 'action', message: 'COD-9: PR #5 has failing checks' }
      ]);
      expect(
        step(mergedNow(), prev('open'), [], label).markMerged?.relabel
      ).toBe(false);
    });

    describe('markMerged', () => {
      const working = 'agent:working';
      const at = (iso: string) => ({ at: iso });
      const open = { stateType: 'started' };
      const done = { stateType: 'completed' };

      it('closes and does not relabel a ticket merged in review', () => {
        expect(
          step(mergedNow(), prev('open'), [], 'agent:review', undefined, open)
            .markMerged
        ).toEqual({ close: true, relabel: false });
      });

      it('does not close for a PR found by search rather than attached', () => {
        expect(
          step(mergedNow(), prev('open'), [], 'agent:review', undefined, {
            ...open,
            searched: true
          }).markMerged
        ).toEqual({ close: false, relabel: false });
      });

      it('does not close a ticket Linear already completed', () => {
        expect(
          step(mergedNow(), prev('open'), [], 'agent:review', undefined, done)
            .markMerged
        ).toEqual({ close: false, relabel: false });
      });

      it.each([
        ['started', true],
        ['unstarted', true],
        ['completed', false],
        ['canceled', false],
        ['duplicate', false]
      ])(
        'outside review with state %s: close %s, relabel',
        (stateType, close) => {
          expect(
            step(mergedNow(), prev('open'), [], working, undefined, {
              stateType
            }).markMerged
          ).toEqual({ close, relabel: true });
        }
      );

      it('is null under 5 minutes after the merge', () => {
        expect(
          step(mergedNow(), prev('open'), [], working, undefined, {
            ...open,
            ...at('2026-04-30T23:04:59Z')
          }).markMerged
        ).toBeNull();
        expect(
          step(mergedNow(), prev('open'), [], working, undefined, {
            ...open,
            ...at('2026-04-30T23:05:00Z')
          }).markMerged
        ).not.toBeNull();
      });

      it('is null over a day after the merge', () => {
        expect(
          step(mergedNow(), prev('open'), [], working, undefined, {
            ...open,
            ...at('2026-05-01T23:00:01Z')
          }).markMerged
        ).toBeNull();
      });

      it('is null without a merge time', () => {
        expect(
          step(now('merged'), prev('open'), [], working, undefined, open)
            .markMerged
        ).toBeNull();
      });

      it('takes the merge time from prev when now has none', () => {
        expect(
          step(
            now('merged'),
            {
              pr: 5,
              state: 'merged',
              removedAt: null,
              mergedAt: '2026-04-30T23:00:00Z'
            },
            [],
            working,
            undefined,
            open
          ).markMerged
        ).toEqual({ close: true, relabel: true });
      });

      it('is null once marked, and the entry keeps mergedMarked', () => {
        const r = step(
          mergedNow(),
          { pr: 5, state: 'merged', removedAt: null, mergedMarked: true },
          [],
          working,
          undefined,
          open
        );
        expect(r.markMerged).toBeNull();
        expect(r.entry['mergedMarked']).toBe(true);
      });

      it('counts an old relabelled entry as marked', () => {
        const r = step(
          mergedNow(),
          { pr: 5, state: 'merged', removedAt: null, relabelled: true },
          [],
          working,
          undefined,
          open
        );
        expect(r.markMerged).toBeNull();
        expect(r.entry['relabelled']).toBe(true);
        expect(r.entry['mergedMarked']).toBe(true);
      });

      it('is asked for again on a retry when the write failed', () => {
        // The first step's entry, stored by run.sh without mergedMarked
        const first = step(
          mergedNow(),
          prev('open'),
          [],
          working,
          undefined,
          open
        );
        expect(first.markMerged).not.toBeNull();
        expect(first.entry['mergedMarked']).toBeUndefined();
        const retry = step(
          mergedNow(),
          first.entry as Prev,
          [],
          working,
          undefined,
          open
        );
        expect(retry.markMerged).toEqual({ close: true, relabel: true });
        expect(retry.notices).toEqual([]);
      });

      it('a different PR number resets the marks', () => {
        const r = step(
          mergedNow(),
          {
            pr: 4,
            state: 'merged',
            removedAt: null,
            relabelled: true,
            mergedMarked: true
          },
          [],
          working,
          undefined,
          open
        );
        expect(r.markMerged).toEqual({ close: true, relabel: true });
        expect(r.entry['relabelled']).toBeUndefined();
        expect(r.entry['mergedMarked']).toBeUndefined();
      });

      it('is carried by the entry only when prev had it', () => {
        expect(
          step(now('open'), prev('open'), [], working).entry
        ).not.toHaveProperty('mergedMarked');
      });

      it('is null for a closed PR', () => {
        expect(
          step(
            now('closed', { mergedAt: '2026-04-30T23:00:00Z' }),
            prev('open'),
            [],
            working,
            undefined,
            open
          ).markMerged
        ).toBeNull();
      });
    });

    describe('askCopilot', () => {
      const park = (over: Partial<NonNullable<Parked>> = {}): Parked => ({
        wait: 'copilot',
        pr: 5,
        sha: null,
        since: 1791735600,
        ...over
      });
      const asked = {
        at: '2026-05-01T00:00:00Z',
        ok: true,
        why: null
      };
      const ask = (n: Now, p: Prev = prev('open'), parked: Parked = park()) =>
        step(n, p, [], undefined, parked);

      it('asks when parked on Copilot for this PR and Copilot is none', () => {
        expect(ask(now('open', { copilot: 'none' })).askCopilot).toBe(true);
      });

      it('asks when the PR reads no Copilot state at all', () => {
        expect(ask(now('open')).askCopilot).toBe(true);
      });

      it.each(['requested', 'reviewed'])(
        'not when Copilot is %s',
        (copilot) => {
          expect(ask(now('open', { copilot })).askCopilot).toBe(false);
        }
      );

      it('not when parked on CI', () => {
        expect(
          ask(now('open'), prev('open'), park({ wait: 'ci' })).askCopilot
        ).toBe(false);
      });

      it('not when parked on another PR', () => {
        expect(ask(now('open'), prev('open'), park({ pr: 4 })).askCopilot).toBe(
          false
        );
      });

      it.each([
        ['null', null],
        ['missing', undefined]
      ])('not when the park is %s', (_name, parked) => {
        expect(
          step(now('open'), prev('open'), [], undefined, parked).askCopilot
        ).toBe(false);
      });

      it.each(['merged', 'closed'])('not when the PR is %s', (state) => {
        expect(ask(now(state), prev('open')).askCopilot).toBe(false);
      });

      it('not when prev carries copilotAsked for the same PR, and the entry keeps it', () => {
        const r = ask(now('open'), {
          pr: 5,
          state: 'open',
          removedAt: null,
          copilotAsked: asked
        });
        expect(r.askCopilot).toBe(false);
        expect(r.entry['copilotAsked']).toEqual(asked);
      });

      it('keeps a failed request too, so it is not repeated', () => {
        const failed = { at: asked.at, ok: false, why: 'no seat' };
        const r = ask(now('open'), {
          pr: 5,
          state: 'open',
          removedAt: null,
          copilotAsked: failed
        });
        expect(r.askCopilot).toBe(false);
        expect(r.entry['copilotAsked']).toEqual(failed);
      });

      it('asks again and drops it when prev is a different PR', () => {
        const r = ask(now('open'), {
          pr: 4,
          state: 'open',
          removedAt: null,
          copilotAsked: asked
        });
        expect(r.askCopilot).toBe(true);
        expect(r.entry['copilotAsked']).toBeUndefined();
      });

      it('is carried by the entry only when prev had it', () => {
        expect(ask(now('open')).entry).not.toHaveProperty('copilotAsked');
      });
    });
  });

  describe('entry', () => {
    it('carries the unresolved review threads and the Copilot share', () => {
      expect(
        step(now('open', { unresolved: 2, copilotThreads: 1 }), null).entry
      ).toMatchObject({ unresolved: 2, copilotThreads: 1 });
    });

    it('records pr, state, removedAt and at', () => {
      expect(
        step(
          now('queued', {
            removedAt: '2026-04-01T00:00:00Z',
            removedReason: 'X'
          }),
          null
        ).entry
      ).toEqual({
        pr: 5,
        state: 'queued',
        removedAt: '2026-04-01T00:00:00Z',
        unresolved: 0,
        copilotThreads: 0,
        conflicting: false,
        draft: false,
        mergeable: null,
        ci: null,
        copilot: 'none',
        threads: 0,
        mergeStateStatus: null,
        mergeWhy: null,
        mergeTransient: null,
        review: null,
        reviewDismissed: false,
        anyApprover: false,
        reviewPaths: null,
        reviewNeeded: false,
        reviewApproved: false,
        reviewWhy: null,
        oid: null,
        mergedAt: null,
        mergeCommit: null,
        at: '2026-05-01T00:00:00Z'
      });
    });

    it('carries ci, copilot and threads whatever the label', () => {
      const n = now('open', {
        ci: 'PENDING',
        copilot: 'requested',
        threads: 3
      });
      for (const label of ['agent:review', 'agent:working']) {
        const e = step(n, null, [], label).entry;
        expect(e['ci']).toBe('PENDING');
        expect(e['copilot']).toBe('requested');
        expect(e['threads']).toBe(3);
      }
    });

    it('keeps the old removedAt without a new event', () => {
      expect(
        step(now('open'), prev('open', '2026-03-01T00:00:00Z')).entry
      ).toEqual({
        pr: 5,
        state: 'open',
        removedAt: '2026-03-01T00:00:00Z',
        unresolved: 0,
        copilotThreads: 0,
        conflicting: false,
        draft: false,
        mergeable: null,
        ci: null,
        copilot: 'none',
        threads: 0,
        mergeStateStatus: null,
        mergeWhy: null,
        mergeTransient: null,
        review: null,
        reviewDismissed: false,
        anyApprover: false,
        reviewPaths: null,
        reviewNeeded: false,
        reviewApproved: false,
        reviewWhy: null,
        oid: null,
        mergedAt: null,
        mergeCommit: null,
        at: '2026-05-01T00:00:00Z'
      });
    });

    it('keeps the deploy and the revert of prev, and has none without them', () => {
      const deploy = { state: 'failure', health: { state: 'failed' } };
      const revert = { pr: 901, branch: 'revert-cod-9-cafe123' };
      const e = step(now('merged'), {
        pr: 5,
        state: 'merged',
        removedAt: null,
        deploy,
        revert
      }).entry;
      expect(e['deploy']).toEqual(deploy);
      expect(e['revert']).toEqual(revert);
      const bare = step(now('merged'), prev('merged')).entry;
      expect(bare).not.toHaveProperty('deploy');
      expect(bare).not.toHaveProperty('revert');
    });

    it('keeps the live read of prev, and has none without it', () => {
      const live = {
        at: '2026-05-01T00:00:00Z',
        done: false,
        targets: [{ target: 'cdwr-cms', state: 'deploying' }]
      };
      const e = step(now('merged'), {
        pr: 5,
        state: 'merged',
        removedAt: null,
        live
      }).entry;
      expect(e['live']).toEqual(live);
      expect(step(now('merged'), prev('merged')).entry).not.toHaveProperty(
        'live'
      );
    });

    it('is null removedAt when neither has one', () => {
      expect(step(now('open'), null).entry['removedAt']).toBeNull();
    });

    it('carries draft and mergeable', () => {
      const e = step(
        now('open', { draft: true, mergeable: 'UNKNOWN' }),
        null
      ).entry;
      expect(e['draft']).toBe(true);
      expect(e['mergeable']).toBe('UNKNOWN');
    });

    it('carries mergeStateStatus', () => {
      expect(
        step(now('open', { mergeStateStatus: 'BLOCKED' }), null).entry[
          'mergeStateStatus'
        ]
      ).toBe('BLOCKED');
    });
  });

  describe('conflicting', () => {
    const conflicting = (over: Partial<Now> = {}) =>
      now('conflicting', { conflicting: true, ...over });
    const msg = {
      level: 'action',
      message: 'COD-9: PR #5 conflicts with main'
    };

    it.each(['open', 'queued', 'failing'])(
      '%s -> conflicting notifies',
      (from) => {
        expect(step(conflicting(), prev(from)).notices).toEqual([msg]);
      }
    );

    it('first sight of a conflicting PR notifies', () => {
      expect(step(conflicting(), null).notices).toEqual([msg]);
    });

    it('conflicting then UNKNOWN stays conflicting and silent', () => {
      const first = step(conflicting(), prev('open'));
      expect(first.entry['conflicting']).toBe(true);
      const second = step(
        now('open', { conflicting: null }),
        first.entry as Prev
      );
      expect(second.notices).toEqual([]);
      expect(second.entry['conflicting']).toBe(true);
      expect(second.entry['state']).toBe('conflicting');
    });

    it('conflicting then MERGEABLE is silent and clears the flag', () => {
      const first = step(conflicting(), prev('open'));
      const second = step(
        now('open', { conflicting: false }),
        first.entry as Prev
      );
      expect(second.notices).toEqual([]);
      expect(second.entry['conflicting']).toBe(false);
      expect(second.entry['state']).toBe('open');
    });

    it('missing conflicting without a prev is false', () => {
      expect(step(now('open'), null).entry['conflicting']).toBe(false);
    });

    it('outside review is silent, stored as a flag, and notifies once in review', () => {
      const r = step(conflicting(), prev('open'), [], 'agent:working');
      expect(r.notices).toEqual([]);
      expect(r.entry['conflicting']).toBe(true);
      expect(r.entry['state']).toBe('open');
      expect(
        step(conflicting(), r.entry as Prev, [], 'agent:review').notices
      ).toEqual([msg]);
    });

    it('with a merge queue removal in the same step gives only the removal', () => {
      const r = step(
        conflicting({
          removedAt: '2026-04-01T00:00:00Z',
          removedReason: 'MERGE_CONFLICT'
        }),
        prev('queued')
      );
      expect(r.notices).toEqual([
        {
          level: 'action',
          message: 'COD-9: PR #5 left the merge queue (merge conflict)'
        }
      ]);
      expect(r.entry['conflicting']).toBe(true);
    });

    it('merged with a conflicting prev clears the flag', () => {
      const r = step(now('merged', { conflicting: true }), {
        pr: 5,
        state: 'conflicting',
        removedAt: null,
        conflicting: true
      });
      expect(r.entry['conflicting']).toBe(false);
      expect(r.entry['state']).toBe('merged');
      expect(r.notices).toEqual([
        { level: 'info', message: 'COD-9: PR #5 merged' }
      ]);
    });

    it('closed with a conflicting prev clears the flag', () => {
      const r = step(now('closed', { conflicting: null }), {
        pr: 5,
        state: 'conflicting',
        removedAt: null,
        conflicting: true
      });
      expect(r.entry['conflicting']).toBe(false);
    });

    it('a different PR number resets the conflicting flag', () => {
      const r = step(now('open', { conflicting: null }), {
        pr: 4,
        state: 'conflicting',
        removedAt: null,
        conflicting: true
      });
      expect(r.entry['conflicting']).toBe(false);
      expect(r.notices).toEqual([]);
    });
  });

  describe('no repeat notices', () => {
    it.each(['failing', 'merged', 'closed', 'open', 'queued', 'conflicting'])(
      '%s twice is silent',
      (state) => {
        expect(step(now(state), prev(state)).notices).toEqual([]);
      }
    );

    it('conflicting: an identical observation repeated is silent', () => {
      const n = now('conflicting', { conflicting: true });
      const first = step(n, prev('open'));
      expect(first.notices).toHaveLength(1);
      expect(step(n, first.entry as Prev).notices).toEqual([]);
    });

    // The second step reads the entry the first one produced, as run.sh does
    it.each([
      ['merged', now('merged'), []],
      ['merged with hand-offs', now('merged'), ['run install']],
      ['failing', now('failing'), []],
      [
        'removed from the merge queue',
        now('open', {
          removedAt: '2026-04-01T00:00:00Z',
          removedReason: 'FAILED_CHECKS'
        }),
        []
      ]
    ])('%s: an identical observation repeated is silent', (_name, n, h) => {
      const first = step(n, prev('queued'), h);
      expect(first.notices.length).toBeGreaterThan(0);
      expect(step(n, first.entry as Prev, h).notices).toEqual([]);
    });

    it('failing -> open -> failing notifies twice over three steps', () => {
      const states = ['failing', 'open', 'failing'];
      let p: Prev = prev('open');
      const counts = states.map((s) => {
        const r = step(now(s), p);
        p = r.entry as Prev;
        return r.notices.length;
      });
      expect(counts).toEqual([1, 0, 1]);
    });
  });
});

describe('dropping an item', () => {
  const READY_ID = 'c-ready';
  const BODY = [
    `**Agent: PR ready**: ${PR}/1`,
    '',
    'Hand-off checklist:',
    '- [ ] set the DNS',
    '- [x] ticked one',
    '- [ ] ~~struck one~~ dropped',
    '  * [ ] rotate key',
    '',
    'Apply list:',
    '- [ ] restart cdwr-cms',
    '- [ ] scale cdwr-cms 2 · refused: no machines',
    '- [x] agent-deploy · applied',
    '',
    'Notes',
    '- [ ] not in a block'
  ].join('\n');
  const readyNode = (body = BODY) => ({
    id: READY_ID,
    body,
    createdAt: '2026-11-20T10:00:00Z',
    user: { id: APP_ID }
  });
  const node = (...comments: Array<Record<string, unknown>>) => ({
    ...issue(),
    comments: { nodes: comments }
  });

  describe('drop_lines', () => {
    it('lists open hand-offs, then open apply items, with their index', () => {
      expect(run('drop_lines', BODY)).toEqual([
        { index: 3, text: 'set the DNS', spec: 'set the DNS' },
        { index: 6, text: 'rotate key', spec: 'rotate key' },
        {
          index: 10,
          text: 'scale cdwr-cms 2 · refused: no machines',
          spec: 'scale cdwr-cms 2'
        }
      ]);
    });

    it('is empty without blocks', () => {
      expect(run('drop_lines', 'nothing\n- [ ] here')).toEqual([]);
    });

    it('leaves out an item struck inside a code span', () => {
      expect(
        run(
          'drop_lines',
          'Hand-off checklist:\n- [ ] `~~pnpm a~~` dropped: x\n- [ ] open'
        )
      ).toEqual([{ index: 2, text: 'open', spec: 'open' }]);
    });
  });

  describe('drop_target', () => {
    const target = (sel: string, ...comments: Array<Record<string, unknown>>) =>
      run(`drop_target(${JSON.stringify(sel)})`, node(...comments));

    it('reads a 1-based number over the listed items', () => {
      expect(target('1', readyNode())).toBe('set the DNS');
      // restart cdwr-cms is pending, still applied from the snapshot: not listed
      expect(target('3', readyNode())).toBe(
        'scale cdwr-cms 2 · refused: no machines'
      );
      expect(target('4', readyNode())).toBeNull();
    });

    it('is null for a number out of range', () => {
      expect(target('0', readyNode())).toBeNull();
      expect(target('5', readyNode())).toBeNull();
    });

    it('reads the exact text, trimmed', () => {
      expect(target('  rotate key ', readyNode())).toBe('rotate key');
    });

    it('reads an apply item by its spec, as the queue view lists it', () => {
      expect(target('scale cdwr-cms 2', readyNode())).toBe(
        'scale cdwr-cms 2 · refused: no machines'
      );
    });

    it('is null for text that matches nothing', () => {
      expect(target('rotate', readyNode())).toBeNull();
      expect(target('struck one', readyNode())).toBeNull();
    });

    it('is null without a PR-ready comment', () => {
      expect(target('1')).toBeNull();
    });
  });

  describe('drop_mark', () => {
    const mark = (text: string, reason = '', body = BODY) =>
      run(
        `drop_mark(${JSON.stringify(text)}; ${JSON.stringify(reason)})`,
        body
      ) as string;
    const replaceLine = (from: string, to: string) =>
      BODY.split('\n')
        .map((l) => (l === from ? to : l))
        .join('\n');

    it('strikes a hand-off with a reason and keeps every other byte', () => {
      expect(mark('set the DNS', 'not needed')).toBe(
        replaceLine(
          '- [ ] set the DNS',
          '- [ ] ~~set the DNS~~ dropped: not needed'
        )
      );
    });

    it('strikes a refused apply item named by its spec, outcome and all', () => {
      expect(mark('scale cdwr-cms 2')).toBe(
        replaceLine(
          '- [ ] scale cdwr-cms 2 · refused: no machines',
          '- [ ] ~~scale cdwr-cms 2 · refused: no machines~~ dropped'
        )
      );
    });

    it('keeps indent and bullet', () => {
      expect(mark('rotate key')).toBe(
        replaceLine('  * [ ] rotate key', '  * [ ] ~~rotate key~~ dropped')
      );
    });

    it('leaves a pending apply item alone: the snapshot still applies it', () => {
      expect(mark('restart cdwr-cms', 'done by hand')).toBe(BODY);
    });

    it('strikes an apply item with an outcome whole', () => {
      expect(mark('scale cdwr-cms 2 · refused: no machines', 'gone')).toBe(
        replaceLine(
          '- [ ] scale cdwr-cms 2 · refused: no machines',
          '- [ ] ~~scale cdwr-cms 2 · refused: no machines~~ dropped: gone'
        )
      );
    });

    it('makes a multi-line reason one line', () => {
      expect(mark('set the DNS', 'one\r\ntwo\n\nthree')).toContain(
        '- [ ] ~~set the DNS~~ dropped: one two three\n'
      );
    });

    it('cuts the reason at 200 characters', () => {
      const out = mark('set the DNS', 'x'.repeat(300));
      expect(out).toContain(`dropped: ${'x'.repeat(200)}\n`);
      expect(out).not.toContain('x'.repeat(201));
    });

    it.each([
      ['no open line reads the text', 'unknown item'],
      ['the line is already struck', 'struck one'],
      ['the line is ticked', 'ticked one'],
      ['the line is outside both blocks', 'not in a block']
    ])('is unchanged when %s', (_name, text) => {
      expect(mark(text, 'why')).toBe(BODY);
    });

    it('takes the item out of handoffs and leaves apply_input as it was', () => {
      const after = node(readyNode(mark('scale cdwr-cms 2')));
      expect(run('handoffs', after)).toEqual([
        'set the DNS',
        'rotate key',
        'restart cdwr-cms'
      ]);
      expect(run('apply_input', after)).toEqual(
        run('apply_input', node(readyNode()))
      );
    });
  });

  describe('tick_lines and tick_at', () => {
    const TICK_BODY = [
      `**Agent: PR ready**: ${PR}/1`,
      '',
      'Hand-off checklist:',
      '- [ ] set the DNS',
      '- [x] ticked one',
      '- [ ] ~~struck one~~ dropped',
      '  * [ ] rotate key',
      '- [ ] `pnpm cdwr tenant sync`  ',
      '- [ ] twice',
      '- [ ] twice',
      '',
      'Before the merge, Håkan:',
      '- [ ] enable the flag',
      '',
      'Apply list:',
      '- [ ] restart cdwr-cms',
      '- [ ] scale cdwr-cms 2 · refused: no machines',
      '',
      'Notes',
      '- [ ] not in a block'
    ].join('\n');
    type Line = {
      index: number;
      section: 'handoff' | 'before' | 'apply';
      text: string;
      spec: string;
    };
    const lines = (body = TICK_BODY) => run('tick_lines', body) as Line[];
    /** The body as the scheduler edits it: the first open line of the section that reads the text */
    const tick = (
      text: string,
      section: 'handoff' | 'before' = 'handoff',
      body = TICK_BODY
    ) => {
      const l = lines(body).find(
        (x) => x.section === section && x.text === text
      );
      return l ? (run(`tick_at(${l.index})`, body) as string) : body;
    };
    const replaceLine = (from: string, to: string, body = TICK_BODY) => {
      const all = body.split('\n');
      all[all.indexOf(from)] = to;
      return all.join('\n');
    };

    it('tags each open line with its block, in document order', () => {
      expect(
        lines().map(({ index, section, text }) => [index, section, text])
      ).toEqual([
        [3, 'handoff', 'set the DNS'],
        [6, 'handoff', 'rotate key'],
        [7, 'handoff', '`pnpm cdwr tenant sync`'],
        [8, 'handoff', 'twice'],
        [9, 'handoff', 'twice'],
        [12, 'before', 'enable the flag'],
        [15, 'apply', 'restart cdwr-cms'],
        [16, 'apply', 'scale cdwr-cms 2 · refused: no machines']
      ]);
      expect(lines().find((l) => l.section === 'apply')?.spec).toBe(
        'restart cdwr-cms'
      );
    });

    it('tick_at flips only the box of that line', () => {
      expect(run('tick_at(3)', TICK_BODY)).toBe(
        replaceLine('- [ ] set the DNS', '- [x] set the DNS')
      );
    });

    it('ticks a hand-off and keeps every other byte', () => {
      expect(tick('set the DNS')).toBe(
        replaceLine('- [ ] set the DNS', '- [x] set the DNS')
      );
    });

    it('keeps indent and bullet', () => {
      expect(tick('rotate key')).toBe(
        replaceLine('  * [ ] rotate key', '  * [x] rotate key')
      );
    });

    it('ticks a code-span item, trailing space and all', () => {
      expect(tick('`pnpm cdwr tenant sync`')).toBe(
        replaceLine(
          '- [ ] `pnpm cdwr tenant sync`  ',
          '- [x] `pnpm cdwr tenant sync`  '
        )
      );
    });

    it('ticks only the first of two identical lines', () => {
      const all = tick('twice').split('\n');
      expect(all[8]).toBe('- [x] twice');
      expect(all[9]).toBe('- [ ] twice');
    });

    it('ticks an item of the before-merge block', () => {
      expect(tick('enable the flag', 'before')).toBe(
        replaceLine('- [ ] enable the flag', '- [x] enable the flag')
      );
    });

    it('takes a ticked before-merge item out of before_merge_items', () => {
      const before = (body: string) =>
        run('before_merge_items', {
          ...issue(),
          comments: {
            nodes: [
              {
                id: 'c-ready',
                body,
                createdAt: '2026-11-20T10:00:00Z',
                user: { id: APP_ID }
              }
            ]
          }
        });
      expect(before(TICK_BODY)).toEqual(['enable the flag']);
      expect(before(tick('enable the flag', 'before'))).toEqual([]);
    });

    it.each([
      ['handoff', 'handoff', 3],
      ['handoff', 'before', 6],
      ['before', 'handoff', 6],
      ['before', 'before', 3]
    ] as const)(
      'ticks the line of the named block when both read the same: %s first, %s asked',
      (first, asked, index) => {
        const block = (section: 'handoff' | 'before') => [
          section === 'handoff'
            ? 'Hand-off checklist:'
            : 'Before the merge, Håkan:',
          '- [ ] check it'
        ];
        const second = first === 'handoff' ? 'before' : 'handoff';
        const body = [
          `**Agent: PR ready**: ${PR}/1`,
          '',
          ...block(first),
          '',
          ...block(second)
        ].join('\n');
        const all = body.split('\n');
        all[index] = '- [x] check it';
        expect(tick('check it', asked, body)).toBe(all.join('\n'));
      }
    );

    it.each([
      ['an Apply list line', 'scale cdwr-cms 2 · refused: no machines'],
      ['a pending Apply list line', 'restart cdwr-cms'],
      ['a struck line', 'struck one'],
      ['a ticked line', 'ticked one'],
      ['a line outside the blocks', 'not in a block'],
      ['text no line reads', 'unknown item'],
      ['a before-merge line asked as a hand-off', 'enable the flag']
    ])('is unchanged for %s', (_name, text) => {
      expect(tick(text)).toBe(TICK_BODY);
    });
  });

  describe('drop_replies', () => {
    const reply = (
      id: string,
      body: string,
      over: Record<string, unknown> = {}
    ) => ({
      id,
      body,
      createdAt: '2026-11-21T10:00:00Z',
      user: { id: PERSON_ID },
      parent: { id: READY_ID },
      ...over
    });
    const replies = (
      comments: Array<Record<string, unknown>>,
      handled: string[] = []
    ) => run(`drop_replies(${JSON.stringify(handled)})`, node(...comments));

    it('reads the selector and the rest as the reason', () => {
      expect(
        replies([readyNode(), reply('r1', 'drop: 2\nnot needed\nany more')])
      ).toEqual([{ id: 'r1', sel: '2', reason: 'not needed any more' }]);
    });

    it('reads text, any case, with an empty reason', () => {
      expect(
        replies([readyNode(), reply('r1', ' Drop:  rotate key ')])
      ).toEqual([{ id: 'r1', sel: 'rotate key', reason: '' }]);
    });

    it('lists the oldest first', () => {
      expect(
        (
          replies([
            readyNode(),
            reply('r2', 'drop: 2', { createdAt: '2026-11-21T11:00:00Z' }),
            reply('r1', 'drop: 1')
          ]) as Array<{ id: string }>
        ).map((r) => r.id)
      ).toEqual(['r1', 'r2']);
    });

    it.each([
      ['in another thread', { parent: { id: 'other' } }],
      ['without a parent', { parent: null }],
      ['by the agent user', { user: { id: APP_ID } }],
      ['starting **Agent', { body: '**Agent: note** drop: 1', user: null }],
      ['not starting drop:', { body: 'please drop: 1' }]
    ])('ignores a reply %s', (_name, over) => {
      expect(replies([readyNode(), reply('r1', 'drop: 1', over)])).toEqual([]);
    });

    it('ignores an id already handled', () => {
      expect(replies([readyNode(), reply('r1', 'drop: 1')], ['r1'])).toEqual(
        []
      );
    });

    it('counts the answers in the thread, oldest reply first', () => {
      expect(
        replies([
          readyNode(),
          reply('r1', 'drop: 1'),
          reply('a1', '**Agent: dropped** x', {
            user: { id: APP_ID },
            createdAt: '2026-11-21T10:05:00Z'
          })
        ])
      ).toEqual([]);
      // r2 came before the answer to r1 was posted: still unanswered
      expect(
        (
          replies([
            readyNode(),
            reply('r1', 'drop: 1'),
            reply('r2', 'drop: 2', { createdAt: '2026-11-21T10:01:00Z' }),
            reply('a1', '**Agent: dropped** x', {
              user: { id: APP_ID },
              createdAt: '2026-11-21T10:05:00Z'
            })
          ]) as Array<{ id: string }>
        ).map((r) => r.id)
      ).toEqual(['r2']);
    });

    it('is empty without a PR-ready comment', () => {
      expect(replies([reply('r1', 'drop: 1')])).toEqual([]);
    });
  });
});

describe('merged_next', () => {
  const next = (
    description: string | null,
    items: string[] = [],
    when = '2026-10-31T22:15Z'
  ) =>
    run(
      `merged_next(${JSON.stringify(when)}; ${JSON.stringify(items)})`,
      description
    );

  it('replaces the first **Next:** line only', () => {
    const d =
      'Status\n\n**Next:** Waiting: CI · PR #5 · since 2026-10-31T21:00Z\nmiddle\n**Next:** second\n\ntail';
    expect(next(d, ['a'])).toBe(
      'Status\n\n**Next:** merged 2026-10-31 22:15Z; hand-off: a\nmiddle\n**Next:** second\n\ntail'
    );
  });

  it('keeps the rest of the description byte-identical', () => {
    const rest =
      '# Plan\n\n| Step | What | Status |\n| -- | -- | -- |\n|  1 |  x  | Done |\n  indented  \n\n';
    expect(next(`${rest}**Next:** old\n  trailing  `, [])).toBe(
      `${rest}**Next:** merged 2026-10-31 22:15Z; no hand-offs\n  trailing  `
    );
  });

  it('appends the line after a blank line when there is none', () => {
    expect(next('Status text', ['a'])).toBe(
      'Status text\n\n**Next:** merged 2026-10-31 22:15Z; hand-off: a'
    );
    expect(next('Status text\n', [])).toBe(
      'Status text\n\n**Next:** merged 2026-10-31 22:15Z; no hand-offs'
    );
  });

  it.each([null, ''])('description %j gives just the line', (d) => {
    expect(next(d, ['a'])).toBe(
      '**Next:** merged 2026-10-31 22:15Z; hand-off: a'
    );
  });

  it('joins hand-offs with semicolons', () => {
    expect(next(null, ['a', 'b'])).toBe(
      '**Next:** merged 2026-10-31 22:15Z; hand-off: a; b'
    );
  });

  it('says no hand-offs without any', () => {
    expect(next(null, [])).toBe(
      '**Next:** merged 2026-10-31 22:15Z; no hand-offs'
    );
  });

  it.each([
    '2026-10-31T22:15:00Z',
    '2026-10-31T22:15:00.123Z',
    '2026-10-31T22:15Z'
  ])('accepts when %s', (when) => {
    expect(next(null, [], when)).toBe(
      '**Next:** merged 2026-10-31 22:15Z; no hand-offs'
    );
  });
});

describe('prune', () => {
  const state = {
    'COD-1': { pr: 1, state: 'open', removedAt: null, at: 'a' },
    'COD-2': { pr: 2, state: 'merged', removedAt: null, at: 'b' }
  };

  it('keeps listed ids and drops the rest', () => {
    expect(run('prune(["COD-2", "COD-3"])', state)).toEqual({
      'COD-2': state['COD-2']
    });
  });

  it('empty list drops everything', () => {
    expect(run('prune([])', state)).toEqual({});
  });

  it('null input gives {}', () => {
    expect(run('prune(["COD-1"])', null)).toEqual({});
  });
});

describe('epoch', () => {
  it.each([
    ['plain', '2026-10-10T18:49:25Z', 1791658165],
    ['with millis', '2026-10-10T18:49:25.765Z', 1791658165],
    ['without seconds', '2026-10-10T18:49Z', 1791658140]
  ])('%s', (_name, iso, expected) => {
    expect(run(`"${iso}" | epoch`)).toBe(expected);
  });
});

describe('attended picks', () => {
  const NOW = Date.parse('2026-10-11T12:00:00Z') / 1000;
  const iso = (secondsAgo: number) =>
    new Date((NOW - secondsAgo) * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
  const HOUR = 3600;
  const DAY = 86400;

  type Node = ReturnType<typeof node>;
  const node = (
    id: string,
    label: string | null,
    over: Record<string, unknown> = {}
  ) => ({
    identifier: id,
    priority: 3,
    createdAt: '2026-01-01T00:00:00.000Z',
    completedAt: null as string | null,
    state: { type: 'unstarted' },
    labels: { nodes: label ? [{ name: label }] : [] },
    description: null as string | null,
    comments: { nodes: [] as Comment[] },
    inverseRelations: { nodes: [] as unknown[] },
    ...over
  });
  const ready = (id: string, over: Record<string, unknown> = {}) =>
    node(id, 'agent:ready', over);
  const claimLine = (ago: number, path = '`/work/cod-1`', id = 'sess-1') =>
    `Status\n\n**Claim:** ${id} · ${path} · ${iso(ago).slice(0, 16)}Z\n**Next:** step 2\n`;
  const prReady = (checklist = true, createdAt = '2026-09-01T00:00:00Z') => ({
    body: `**Agent: PR ready**: ${PR}/1\n\n${checklist ? 'Hand-off checklist:\n- [ ] check' : 'Done'}`,
    createdAt
  });
  const review = (id: string, over: Record<string, unknown> = {}) =>
    node(id, 'agent:review', over);

  const attended = (
    issues: Node[],
    limit = 5,
    watch: Record<string, unknown> = {}
  ) =>
    run(`attended(${NOW}; ${limit}; ${JSON.stringify(watch)})`, issues) as {
      verdict: string;
      ticket: string | null;
      reason: string | null;
      detail: string | null;
      waiting: string[];
      used: number;
      limit: number;
    };
  const line = (issues: Node[], limit = 5, watch = {}) =>
    run(
      `attended(${NOW}; ${limit}; ${JSON.stringify(watch)}) | attended_line`,
      issues
    );

  describe('claim', () => {
    it.each([
      [
        'backticked path',
        'x\n**Claim:** s1 · `/a/b` · 2026-10-11T10:30Z',
        's1'
      ],
      ['plain path', '**Claim:** s2 · /a/b · 2026-10-11T10:30Z\nmore', 's2']
    ])('%s', (_name, description, id) => {
      expect(run('claim', node('COD-1', null, { description }))).toEqual({
        id,
        at: Date.parse('2026-10-11T10:30:00Z') / 1000
      });
    });

    // The first time after the path counts; a note after it is tolerated
    it('reads the first time when a note follows it', () => {
      expect(
        run(
          'claim',
          node('COD-1', null, {
            description:
              '**Claim:** s · `/w` · 2026-10-11T10:30Z (was x · /y · 2026-10-11T08:00Z)'
          })
        )
      ).toEqual({ id: 's', at: Date.parse('2026-10-11T10:30:00Z') / 1000 });
    });

    it.each([null, 'no claim here', '**Claim:** broken'])(
      'null for %j',
      (description) => {
        expect(run('claim', node('COD-1', null, { description }))).toBeNull();
      }
    );
  });

  it('next_line is trimmed or null', () => {
    expect(
      run(
        'next_line',
        node('A', null, { description: 'x\n**Next:** go on  \ny' })
      )
    ).toBe('go on');
    expect(run('next_line', node('A', null))).toBeNull();
  });

  // A plan may mention the marker mid-sentence; only a line that starts with it counts
  it('next_line skips the marker inside a line', () => {
    expect(
      run(
        'next_line',
        node('A', null, {
          description: 'its **Next:** line is read\n**Next:** step 3\n'
        })
      )
    ).toBe('step 3');
  });

  describe('plan_pick', () => {
    type Picked = {
      ticket: string | null;
      held: Array<{ ticket: string; by: string }>;
    };
    const OTHER = ['nx-plugins', 'enjinex'];
    const at = (n: number) => `2026-01-01T00:00:0${n}.000Z`;
    const pick = (issues: Node[], session: unknown = null) =>
      run(
        `plan_pick(${NOW}; ${JSON.stringify(session)}; ${JSON.stringify(OTHER)})`,
        issues
      ) as Picked;
    const claimed = (id: string, n: number, ago: number, holder = 'sess-9') =>
      ready(id, {
        createdAt: at(n),
        description: claimLine(ago, '`/w`', holder)
      });

    it('picks the first ready ticket by queue order', () => {
      expect(
        pick([
          ready('COD-2', { createdAt: at(2) }),
          ready('COD-1', { createdAt: at(1) }),
          ready('COD-3', { priority: 1, createdAt: at(3) })
        ])
      ).toEqual({ ticket: 'COD-3', held: [] });
      expect(
        pick([
          ready('COD-2', { createdAt: at(2) }),
          ready('COD-1', { createdAt: at(1) })
        ]).ticket
      ).toBe('COD-1');
    });

    it('skips a live session ticket and names the session', () => {
      const r = pick(
        [
          ready('COD-1', { createdAt: at(1) }),
          ready('COD-2', { createdAt: at(2) })
        ],
        {
          id: 'sess-1',
          ticket: 'COD-1',
          sessions: [{ id: 'sess-1', ticket: 'COD-1' }]
        }
      );
      expect(r).toEqual({
        ticket: 'COD-2',
        held: [{ ticket: 'COD-1', by: 'sess-1' }]
      });
    });

    it('names the session whose ticket it is among several', () => {
      const r = pick([ready('COD-2', { createdAt: at(2) })], {
        id: 'sess-1',
        tickets: ['COD-1', 'COD-2'],
        sessions: [
          { id: 'sess-1', ticket: 'COD-1' },
          { id: 'sess-3', ticket: 'COD-2' }
        ]
      });
      expect(r).toEqual({
        ticket: null,
        held: [{ ticket: 'COD-2', by: 'sess-3' }]
      });
    });

    it('skips a fresh claim and reports the claim id', () => {
      expect(
        pick([
          claimed('COD-1', 1, 600, 'plan-1766424000'),
          ready('COD-2', { createdAt: at(2) })
        ])
      ).toEqual({
        ticket: 'COD-2',
        held: [{ ticket: 'COD-1', by: 'plan-1766424000' }]
      });
    });

    // run.sh never writes a second claim line, so any claim holds, and the queue moves on past it
    it('holds a ticket whose claim is 2 h old', () => {
      expect(
        pick([
          claimed('COD-1', 1, 2 * HOUR),
          ready('COD-2', { createdAt: at(2) })
        ])
      ).toEqual({ ticket: 'COD-2', held: [{ ticket: 'COD-1', by: 'sess-9' }] });
    });

    it('holds a ticket whose claim holder is known dead', () => {
      expect(
        pick([claimed('COD-1', 1, 600)], {
          id: 'sess-2',
          ended: [{ id: 'sess-9', local: true }]
        })
      ).toEqual({ ticket: null, held: [{ ticket: 'COD-1', by: 'sess-9' }] });
    });

    it('leaves out tables, blocked and other-repo tickets', () => {
      const table =
        '| Step | What | Status |\n| --- | --- | --- |\n| 1 | Do it | Todo |\n';
      const blocker = {
        inverseRelations: {
          nodes: [
            {
              type: 'blocks',
              issue: { identifier: 'COD-0', state: { type: 'started' } }
            }
          ]
        }
      };
      expect(
        pick([
          ready('COD-1', { createdAt: at(1), description: table }),
          ready('COD-2', { createdAt: at(2), ...blocker }),
          ready('COD-3', {
            createdAt: at(3),
            labels: { nodes: [{ name: 'agent:ready' }, { name: 'enjinex' }] }
          }),
          ready('COD-4', { createdAt: at(4) })
        ])
      ).toEqual({ ticket: 'COD-4', held: [] });
    });

    it('has no ticket when all are held, and lists them in order', () => {
      expect(
        pick(
          [
            claimed('COD-2', 2, 600, 'plan-2'),
            claimed('COD-1', 1, 600, 'plan-1')
          ],
          {}
        )
      ).toEqual({
        ticket: null,
        held: [
          { ticket: 'COD-1', by: 'plan-1' },
          { ticket: 'COD-2', by: 'plan-2' }
        ]
      });
    });

    it('reads a null or empty session as holding nothing', () => {
      const issues = [ready('COD-1')];
      expect(pick(issues, null).ticket).toBe('COD-1');
      expect(pick(issues, {}).ticket).toBe('COD-1');
      expect(pick([], null)).toEqual({ ticket: null, held: [] });
    });

    describe('queue_view of a session', () => {
      const rdy = (session: unknown) =>
        (
          run(`queue_view(${NOW}; 5; {}; ${JSON.stringify(session)}; {})`, [
            claimed('COD-1', 1, 600, 'sess-9')
          ]) as { next: Array<{ ticket: string; reason: string }> }
        ).next.filter((i) => i.reason === 'ready');

      it('skips a ready ticket a fresh foreign claim holds', () => {
        expect(rdy({ self: true, id: 'sess-2', others: [] })).toEqual([]);
      });

      it('lists it when the session passes no self', () => {
        expect(rdy({ id: 'sess-2' }).map((i) => i.ticket)).toEqual(['COD-1']);
        expect(rdy(null).map((i) => i.ticket)).toEqual(['COD-1']);
      });
    });
  });

  describe('runnable and own_pick', () => {
    type Pick = {
      verdict: string;
      ticket: string | null;
      reason: string | null;
      runnable: Array<{ ticket: string; reason: string }>;
    };
    const withSession = (issues: Node[], session: unknown) =>
      run(
        `attended(${NOW}; 5; {}; {}; {}; ${JSON.stringify(session)})`,
        issues
      ) as Pick;
    const issues = () => [
      node('COD-1', 'agent:working', { description: claimLine(HOUR) }),
      node('COD-2', 'agent:needs-input', {
        comments: {
          nodes: [{ body: 'yes', createdAt: '2026-10-01T00:00:00Z' }]
        }
      }),
      node('COD-3', 'agent:working', {
        description: claimLine(5 * HOUR, '`/w`', 'sess-1')
      }),
      node('COD-4', 'agent:working', {
        description: claimLine(5 * HOUR, '`/w`', 'other')
      }),
      ready('COD-5')
    ];

    it('leaves out resume and ready items and keeps the rest in order', () => {
      const r = withSession(issues(), null);
      expect(r.runnable.map((i) => i.ticket)).toEqual([
        'COD-3',
        'COD-4',
        'COD-2'
      ]);
      expect(r).toMatchObject({ verdict: 'running', ticket: 'COD-1' });
    });

    it("leaves out the session's own ticket", () => {
      const r = withSession(issues(), { id: 's9', ticket: 'COD-4' });
      expect(r.runnable.map((i) => i.ticket)).toEqual(['COD-3', 'COD-2']);
    });

    it('leaves out a ticket whose claim id starts the session id', () => {
      const r = withSession(issues(), { id: 'sess-1abc', ticket: null });
      expect(r.runnable.map((i) => i.ticket)).toEqual(['COD-4', 'COD-2']);
    });

    it("leaves out a ticket named in the session's tickets", () => {
      const r = withSession(issues(), {
        id: 's9',
        ticket: 'COD-3',
        tickets: ['COD-3', 'COD-4']
      });
      expect(r.runnable.map((i) => i.ticket)).toEqual(['COD-2']);
    });

    // A resumable ticket ranks first, but the launched session takes what is runnable
    it('names the answered ticket behind a resumable one, past its stale claim', () => {
      const queue = [
        node('COD-782', 'agent:working', {
          description: claimLine(HOUR, '`/w`', '59a9581d-0000')
        }),
        node('COD-792', 'agent:needs-input', {
          description: claimLine(5 * HOUR, '`/w`', 'ACE90604'),
          comments: {
            nodes: [{ body: 'yes', createdAt: '2026-10-11T11:00:00Z' }]
          }
        })
      ];
      const r = withSession(queue, { id: 'ffff', state: 'alive' });
      expect(r).toMatchObject({
        verdict: 'running',
        ticket: 'COD-782'
      });
      expect(r.runnable[0]).toMatchObject({
        ticket: 'COD-792',
        reason: 'answered'
      });
      const next = (
        run(
          `queue_view(${NOW}; 5; {}; null; {}) | .next | map({ticket, reason})`,
          queue
        ) as Array<{ ticket: string; reason: string }>
      )[0];
      expect(next).toEqual({ ticket: 'COD-782', reason: 'resume' });
    });

    it('the five-argument form has no session to hold anything', () => {
      expect(
        (run(`attended(${NOW}; 5; {}; {}; {})`, issues()) as Pick).runnable.map(
          (i) => i.ticket
        )
      ).toEqual(['COD-3', 'COD-4', 'COD-2']);
    });

    it.each([
      ['first of the resuming', [{ ticket: 'COD-1', detail: null }], true],
      [
        'second behind another claim',
        [
          { ticket: 'COD-2', detail: null },
          { ticket: 'COD-1', detail: null }
        ],
        true
      ],
      ['not resuming', [{ ticket: 'COD-2', detail: null }], false],
      ['none resuming', [], false],
      [
        'held by this session',
        [{ ticket: 'COD-1', detail: null, holder: 'sess-1' }],
        true
      ],
      ['without a claim holder', [{ ticket: 'COD-1', holder: null }], true],
      [
        'held by another session',
        [{ ticket: 'COD-1', detail: null, holder: 'other' }],
        false
      ]
    ])('own_pick is %s', (_name, resuming, expected) => {
      expect(run('own_pick("COD-1"; "sess-1abc")', { resuming })).toBe(
        expected
      );
    });

    it("own_pick finds the session's ticket behind a fresher claim", () => {
      expect(
        run(`attended(${NOW}; 5; {}) | own_pick("COD-1"; "sess-1abc")`, [
          node('COD-1', 'agent:working', { description: claimLine(HOUR) }),
          node('COD-2', 'agent:working', {
            description: claimLine(HOUR / 2, undefined, 'other')
          })
        ])
      ).toBe(true);
    });

    it.each([
      [
        { resuming: [{ ticket: 'COD-1', detail: 'step 2' }] },
        'COD-1',
        'resume: COD-1 · step 2'
      ],
      [
        { resuming: [{ ticket: 'COD-1', detail: null }] },
        'COD-1',
        'resume: COD-1'
      ],
      [
        {
          resuming: [
            { ticket: 'COD-2', detail: 'step 9' },
            { ticket: 'COD-1', detail: 'step 2' }
          ]
        },
        'COD-1',
        'resume: COD-1 · step 2'
      ]
    ])('resume_line for %j', (p, ticket, expected) => {
      expect(run(`resume_line("${ticket}")`, p)).toBe(expected);
    });
  });

  describe('running and take over', () => {
    it('fresh claim is running with next line', () => {
      const r = attended([
        node('COD-1', 'agent:working', { description: claimLine(HOUR) }),
        ready('COD-2')
      ]);
      expect(r).toMatchObject({
        verdict: 'running',
        ticket: 'COD-1',
        reason: 'working',
        detail: 'step 2'
      });
    });

    it('newest of several fresh claims', () => {
      const r = attended([
        node('COD-1', 'agent:working', { description: claimLine(HOUR) }),
        node('COD-2', 'agent:working', { description: claimLine(600) })
      ]);
      expect(r.ticket).toBe('COD-2');
    });

    it('stale claim is a take over with age in hours', () => {
      const r = attended([
        node('COD-1', 'agent:working', {
          description: claimLine(3 * HOUR + 60)
        })
      ]);
      expect(r).toMatchObject({
        verdict: 'run',
        reason: 'take over',
        detail: 'claim 3 h old'
      });
    });

    it('exactly 2 h is stale', () => {
      expect(
        attended([
          node('COD-1', 'agent:working', { description: claimLine(2 * HOUR) })
        ]).verdict
      ).toBe('run');
    });

    it('missing claim counts as running, never a take over', () => {
      const r = attended([node('COD-1', 'agent:working')]);
      expect(r).toMatchObject({
        verdict: 'running',
        ticket: 'COD-1',
        detail: 'no claim line'
      });
    });

    it("a live session's own ticket resumes whatever its claim age", () => {
      const issues = [
        node('COD-1', 'agent:working', { description: claimLine(5 * HOUR) })
      ];
      const session = { id: 's9', ticket: 'COD-1', tickets: ['COD-1'] };
      expect(
        run(
          `attended(${NOW}; 5; {}; {}; {}; ${JSON.stringify(session)})`,
          issues
        )
      ).toMatchObject({
        verdict: 'running',
        ticket: 'COD-1',
        detail: 'step 2'
      });
      expect(attended(issues)).toMatchObject({
        verdict: 'run',
        reason: 'take over'
      });
    });

    it('running beats a stale take over', () => {
      const r = attended([
        node('COD-1', 'agent:working', { description: claimLine(5 * HOUR) }),
        node('COD-2', 'agent:working', { description: claimLine(60) })
      ]);
      expect(r.verdict).toBe('running');
      expect(r.ticket).toBe('COD-2');
    });
  });

  describe('closed tickets keep agent:working', () => {
    const view = (issues: Node[]) =>
      run(`queue_view(${NOW}; 5; {}; null; {})`, issues) as {
        next: Array<{ ticket: string; reason: string }>;
        held: { tickets: unknown[] };
        parked: Array<{ ticket: string }>;
      };

    it.each([
      ['Done', 'completed'],
      ['Canceled', 'canceled'],
      ['Duplicate', 'duplicate']
    ])('a %s ticket holds nothing', (_name, type) => {
      const v = view([
        node('COD-1', 'agent:working', {
          state: { type },
          description: claimLine(600)
        })
      ]);
      expect(v.next).toEqual([]);
      expect(v.held.tickets).toEqual([]);
      expect(v.parked).toEqual([]);
    });

    it.each([['completed'], ['canceled'], ['duplicate']])(
      'a %s ticket with a stale claim is no take over',
      (type) => {
        const r = attended([
          node('COD-1', 'agent:working', {
            state: { type },
            description: claimLine(3 * HOUR)
          })
        ]);
        expect(r.reason).not.toBe('take over');
        expect(r.verdict).toBe('idle');
      }
    );

    it('an answered ticket behind a Done one is run', () => {
      const answered = node('COD-3', 'agent:needs-input', {
        comments: {
          nodes: [
            { body: '**Agent: question**', createdAt: '2026-10-01T00:00:00Z' },
            { body: 'go ahead', createdAt: '2026-10-02T00:00:00Z' }
          ]
        }
      });
      const r = attended([
        node('COD-1', 'agent:working', {
          state: { type: 'completed' },
          description: claimLine(600)
        }),
        answered
      ]);
      expect(r).toMatchObject({
        verdict: 'run',
        ticket: 'COD-3',
        reason: 'answered'
      });
    });
  });

  describe('answered', () => {
    const input = (...bodies: string[]) =>
      node('COD-3', 'agent:needs-input', {
        comments: {
          nodes: bodies.map((body, i) => ({
            body,
            createdAt: `2026-10-0${i + 1}T00:00:00.000Z`
          }))
        }
      });

    it('human comment last is answered', () => {
      const r = attended([input('**Agent: question**', ' Yes, go ahead ')]);
      expect(r).toMatchObject({
        verdict: 'run',
        ticket: 'COD-3',
        reason: 'answered'
      });
    });

    it('agent comment last is not answered', () => {
      const r = attended([input('hello', '**Agent: question** ok?')]);
      expect(r.verdict).toBe('idle');
      expect(r.waiting).toEqual(['COD-3 input']);
    });

    it('no comments is not answered', () => {
      expect(attended([input()]).verdict).toBe('idle');
    });

    it('a prefixed comment by a person is answered', () => {
      const n = input();
      n.comments.nodes = [
        {
          body: '**Agent: question** ok?',
          createdAt: '2026-11-11T00:00:00Z',
          user: { id: PERSON_ID, app: false }
        }
      ];
      expect(attended([n]).reason).toBe('answered');
    });

    it('an app comment without the prefix is not answered', () => {
      const n = input();
      n.comments.nodes = [
        {
          body: 'asking without a prefix',
          createdAt: '2026-11-11T00:00:00Z',
          user: { id: APP_ID, app: true }
        }
      ];
      expect(attended([n]).verdict).toBe('idle');
    });

    it('newest by createdAt, not array order', () => {
      const n = input();
      n.comments.nodes = [
        { body: 'answer', createdAt: '2026-10-05T00:00:00Z' },
        { body: '**Agent** q', createdAt: '2026-10-01T00:00:00Z' }
      ];
      expect(attended([n]).reason).toBe('answered');
    });

    describe('a desk rerun reply', () => {
      const app = (body: string, createdAt: string) => ({
        body,
        createdAt,
        user: { id: APP_ID, app: true }
      });
      const gated = (kind: string) => {
        const n = input();
        n.comments.nodes = [
          app(
            `**Agent needs input** \`gate:${kind}\`: may I rerun?\n\n1. Rerun (recommended)`,
            '2026-11-11T00:00:00Z'
          ),
          app(
            '**Agent: reran on the desk** hakan reran the failed checks on PR 12 from the desk: run 5 attempt 2. This answers the gate with 1.',
            '2026-11-11T01:00:00Z'
          )
        ];
        return n;
      };

      it('answers a gate:rerun gate', () => {
        expect(attended([gated('rerun')])).toMatchObject({
          verdict: 'run',
          ticket: 'COD-3',
          reason: 'answered'
        });
      });

      it('answers no other gate kind', () => {
        expect(attended([gated('question')]).verdict).toBe('idle');
      });

      it('answers nothing when a person wrote it', () => {
        const n = gated('rerun');
        n.comments.nodes[1].user = { id: PERSON_ID, app: false };
        n.comments.nodes.push(
          app(
            '**Agent needs input** `gate:rerun`: again?',
            '2026-11-11T02:00:00Z'
          )
        );
        expect(attended([n]).verdict).toBe('idle');
      });

      it('lists the ticket as answered in the queue view, not waiting on Håkan', () => {
        const r = run(`queue_view(${NOW}; 5; {}; null; {})`, [
          gated('rerun')
        ]) as {
          next: Array<{ reason: string }>;
          table: { before: unknown[] };
        };
        expect(r.table.before).toEqual([]);
        expect(r.next.map((x) => x.reason)).toEqual(['answered']);
      });
    });
  });

  describe('review feedback', () => {
    const rev = (...comments: Comment[]) =>
      review('COD-4', { comments: { nodes: comments } });

    it('human comment after PR ready', () => {
      const r = attended([
        rev(prReady(false), {
          body: 'fix this',
          createdAt: '2026-09-02T00:00:00Z'
        })
      ]);
      expect(r).toMatchObject({
        verdict: 'run',
        ticket: 'COD-4',
        reason: 'review feedback'
      });
    });

    it('a human pasting the PR ready marker is no PR ready', () => {
      const pasted = {
        body: `**Agent: PR ready**: ${PR}/1`,
        createdAt: '2026-11-11T00:00:00Z',
        user: { id: PERSON_ID, app: false }
      };
      const r = attended([
        rev(pasted, {
          body: 'fix this',
          createdAt: '2026-11-11T02:00:00Z'
        })
      ]);
      expect(r.verdict).toBe('idle');
    });

    it('human comment before PR ready is not feedback', () => {
      const r = attended([
        rev(prReady(false, '2026-09-02T00:00:00Z'), {
          body: 'earlier',
          createdAt: '2026-09-01T00:00:00Z'
        })
      ]);
      expect(r.verdict).toBe('idle');
    });

    it('human comment answered by review addressed is not feedback', () => {
      const r = attended([
        rev(
          prReady(false),
          { body: 'fix this', createdAt: '2026-09-02T00:00:00Z' },
          {
            body: '**Agent: review addressed**',
            createdAt: '2026-09-03T00:00:00Z'
          }
        )
      ]);
      expect(r.verdict).toBe('idle');
    });

    it('human comment after review addressed', () => {
      const r = attended([
        rev(
          prReady(false),
          {
            body: '**Agent: review addressed**',
            createdAt: '2026-09-03T00:00:00Z'
          },
          { body: 'one more', createdAt: '2026-09-04T00:00:00Z' }
        )
      ]);
      expect(r.reason).toBe('review feedback');
    });

    it('agent comment after PR ready is not feedback', () => {
      const r = attended([
        rev(prReady(false), {
          body: '**Agent: note**',
          createdAt: '2026-09-02T00:00:00Z'
        })
      ]);
      expect(r.verdict).toBe('idle');
    });

    it('human comment without any PR ready is not feedback', () => {
      expect(
        attended([rev({ body: 'hi', createdAt: '2026-09-02T00:00:00.500Z' })])
          .verdict
      ).toBe('idle');
    });

    it('unresolved review threads from the watch', () => {
      const r = attended([rev(prReady(false))], 5, {
        'COD-4': { unresolved: 2 }
      });
      expect(r.reason).toBe('review feedback');
    });

    it.each([{ 'COD-4': { unresolved: 0 } }, { 'COD-4': {} }, {}])(
      'no unresolved in %j',
      (watch) => {
        expect(attended([rev(prReady(false))], 5, watch).verdict).toBe('idle');
      }
    );

    it('only Copilot threads name a Copilot review', () => {
      const r = attended([rev(prReady(false))], 5, {
        'COD-4': { unresolved: 2, copilotThreads: 2 }
      });
      expect(r).toMatchObject({
        reason: 'review feedback',
        detail: 'Copilot review'
      });
    });

    it.each([
      [
        'a thread of a person beside Copilot',
        [],
        { unresolved: 2, copilotThreads: 1 }
      ],
      [
        'a ticket comment beside Copilot',
        [{ body: 'fix this', createdAt: '2026-09-02T00:00:00Z' }],
        { unresolved: 1, copilotThreads: 1 }
      ],
      ['a watch without a Copilot share', [], { unresolved: 1 }]
    ])('no detail with %s', (_name, comments, entry) => {
      const r = attended([rev(prReady(false), ...comments)], 5, {
        'COD-4': entry
      });
      expect(r).toMatchObject({ reason: 'review feedback', detail: null });
    });

    it('a completed review ticket is not feedback', () => {
      const r = attended(
        [review('COD-4', { state: { type: 'completed' } })],
        5,
        { 'COD-4': { unresolved: 1 } }
      );
      expect(r.verdict).toBe('idle');
    });

    it.each(['merged', 'closed'])(
      'a %s PR is no feedback, even with threads or a comment',
      (state) => {
        expect(
          attended([rev(prReady(true))], 5, {
            'COD-4': { state, unresolved: 2 }
          }).verdict
        ).toBe('idle');
      }
    );
  });

  describe('conflicts with main', () => {
    const conflicting = { pr: 7, state: 'conflicting', conflicting: true };
    const view = (issues: Node[], watch: Record<string, unknown> = {}) =>
      run(
        `queue_view(${NOW}; 5; ${JSON.stringify(watch)}; null; {})`,
        issues
      ) as {
        next: Array<{ ticket: string; reason: string; detail: string | null }>;
      };

    it('a conflicting review ticket is picked with its PR', () => {
      const r = attended([review('COD-5')], 5, { 'COD-5': conflicting });
      expect(r).toMatchObject({
        verdict: 'run',
        ticket: 'COD-5',
        reason: 'conflicts with main',
        detail: 'PR #7'
      });
    });

    it('detail is null without a pr', () => {
      const r = attended([review('COD-5')], 5, {
        'COD-5': { conflicting: true }
      });
      expect(r).toMatchObject({
        ticket: 'COD-5',
        reason: 'conflicts with main',
        detail: null
      });
    });

    it.each([false, null])('conflicting %j is no pick', (value) => {
      expect(
        attended([review('COD-5')], 5, {
          'COD-5': { pr: 7, conflicting: value }
        }).verdict
      ).toBe('idle');
    });

    it('is no pick without a watch entry', () => {
      expect(attended([review('COD-5')]).verdict).toBe('idle');
    });

    it('a parked review ticket is excluded', () => {
      const parkedAt = iso(60).slice(0, 16) + 'Z';
      const n = review('COD-5', {
        description: `**Next:** Waiting: copilot · PR #7 · since ${parkedAt}`
      });
      expect(
        view([n], { 'COD-5': conflicting }).next.map((x) => x.ticket)
      ).not.toContain('COD-5');
    });

    it('review feedback lists it once, as review feedback', () => {
      const n = review('COD-5', {
        comments: {
          nodes: [
            prReady(false),
            { body: 'fix this', createdAt: '2026-09-02T00:00:00Z' }
          ]
        }
      });
      expect(
        view([n], { 'COD-5': conflicting }).next.map(({ ticket, reason }) => ({
          ticket,
          reason
        }))
      ).toEqual([{ ticket: 'COD-5', reason: 'review feedback' }]);
    });

    it.each(['merged', 'closed'])('a %s watch state is excluded', (state) => {
      expect(
        attended([review('COD-5')], 5, {
          'COD-5': { ...conflicting, state }
        }).verdict
      ).toBe('idle');
    });

    it('a completed review ticket is excluded', () => {
      expect(
        attended([review('COD-5', { state: { type: 'completed' } })], 5, {
          'COD-5': conflicting
        }).verdict
      ).toBe('idle');
    });

    it('an agent:working ticket gets no such pick', () => {
      const n = node('COD-5', 'agent:working', {
        description: claimLine(60)
      });
      expect(
        view([n], { 'COD-5': conflicting }).next.map((x) => x.reason)
      ).toEqual(['resume']);
    });

    it('comes after review feedback and before ready', () => {
      const feedback = review('COD-4', {
        comments: { nodes: [prReady(false)] }
      });
      const r = view(
        [ready('COD-9'), review('COD-5'), review('COD-6'), feedback],
        {
          'COD-4': { pr: 4, unresolved: 1 },
          'COD-5': { pr: 5, conflicting: true },
          'COD-6': { pr: 6, conflicting: true }
        }
      );
      expect(r.next.map((x) => `${x.ticket} ${x.reason}`)).toEqual([
        'COD-4 review feedback',
        'COD-5 conflicts with main',
        'COD-6 conflicts with main',
        'COD-9 ready'
      ]);
    });

    it('comes after an answered plan', () => {
      const answered = node('COD-3', 'agent:needs-input', {
        comments: { nodes: [{ body: 'ok', createdAt: '2026-10-01T00:00:00Z' }] }
      });
      const r = view([review('COD-5'), answered], {
        'COD-5': { pr: 5, conflicting: true }
      });
      expect(r.next.map((x) => x.reason)).toEqual([
        'answered',
        'conflicts with main'
      ]);
    });

    it('still counts toward the limit', () => {
      expect(
        attended([review('COD-5')], 5, { 'COD-5': conflicting }).used
      ).toBe(1);
    });
  });

  describe('merged comment', () => {
    const doneRev = (
      label: string | null,
      comments: Array<{ body: string; createdAt: string }>,
      over: Record<string, unknown> = {}
    ) =>
      node('COD-5', label, {
        state: { type: 'completed' },
        completedAt: '2026-09-01T12:00:00Z',
        comments: { nodes: comments },
        ...over
      });
    const human = (body: string, createdAt: string) => ({ body, createdAt });
    const suggestion = {
      body: '**Agent: suggestion** try X',
      createdAt: '2026-09-03T00:00:00Z'
    };

    it('a human comment after PR ready on a Done ticket', () => {
      const r = attended([
        doneRev('agent:review', [
          prReady(false),
          human('one more thing', '2026-09-02T00:00:00Z')
        ])
      ]);
      expect(r).toMatchObject({
        verdict: 'run',
        ticket: 'COD-5',
        reason: 'merged comment'
      });
    });

    it('a yes after an agent suggestion', () => {
      const r = attended([
        doneRev('agent:review', [
          prReady(false),
          suggestion,
          human('yes', '2026-09-04T00:00:00Z')
        ])
      ]);
      expect(r.reason).toBe('merged comment');
    });

    it('a correction after the yes', () => {
      const r = attended([
        doneRev('agent:review', [
          prReady(false),
          suggestion,
          human('yes', '2026-09-04T00:00:00Z'),
          human('no, use Y instead', '2026-09-05T00:00:00Z')
        ])
      ]);
      expect(r.reason).toBe('merged comment');
    });

    it.each([
      '**Agent: label cleared** agent:review (the ticket is Done with no hand-offs left).',
      '**Agent: closed** COD-5',
      '**Agent: took over** the Copilot wait',
      '**Agent: checks** all passed'
    ])('a yes followed by housekeeping is still a pick: %s', (body) => {
      const r = attended([
        doneRev(null, [
          prReady(false),
          suggestion,
          human('yes', '2026-09-04T00:00:00Z'),
          { body, createdAt: '2026-09-04T00:00:30Z' }
        ])
      ]);
      expect(r.reason).toBe('merged comment');
    });

    it('housekeeping after the agent answered is no pick', () => {
      const r = attended([
        doneRev(null, [
          prReady(false),
          human('yes', '2026-09-02T00:00:00Z'),
          suggestion,
          {
            body: '**Agent: label cleared** agent:review',
            createdAt: '2026-09-04T00:00:00Z'
          }
        ])
      ]);
      expect(r.verdict).toBe('idle');
    });

    it('the agent having the last word is no pick', () => {
      const r = attended([
        doneRev('agent:review', [
          prReady(false),
          human('yes', '2026-09-02T00:00:00Z'),
          suggestion
        ])
      ]);
      expect(r.verdict).toBe('idle');
    });

    it('a canceled ticket is no pick', () => {
      const r = attended([
        doneRev(
          'agent:review',
          [prReady(false), human('hi', '2026-09-02T00:00:00Z')],
          { state: { type: 'canceled' } }
        )
      ]);
      expect(r.verdict).toBe('idle');
    });

    it('a duplicate ticket is no pick', () => {
      const r = attended([
        doneRev(
          'agent:review',
          [prReady(false), human('hi', '2026-09-02T00:00:00Z')],
          { state: { type: 'duplicate' } }
        )
      ]);
      expect(r.verdict).toBe('idle');
    });

    it('an open ticket with an open PR is review feedback', () => {
      const r = attended(
        [
          review('COD-5', {
            comments: {
              nodes: [prReady(false), human('hi', '2026-09-02T00:00:00Z')]
            }
          })
        ],
        5,
        { 'COD-5': { state: 'open' } }
      );
      expect(r.reason).toBe('review feedback');
    });

    it('a comment from before the merge is no pick', () => {
      const r = attended([
        doneRev('agent:review', [
          prReady(false),
          human('looks good, merging', '2026-09-01T06:00:00Z')
        ])
      ]);
      expect(r.verdict).toBe('idle');
    });

    it('an open ticket whose PR merged waits for Done', () => {
      const r = attended(
        [
          review('COD-5', {
            comments: {
              nodes: [prReady(false), human('hi', '2026-09-02T00:00:00Z')]
            }
          })
        ],
        5,
        { 'COD-5': { state: 'merged' } }
      );
      expect(r.verdict).toBe('idle');
    });

    it('a Done ticket without an agent label but a PR-ready comment', () => {
      const r = attended([
        doneRev(null, [prReady(false), human('hi', '2026-09-02T00:00:00Z')])
      ]);
      expect(r.reason).toBe('merged comment');
    });

    it('a Done ticket without PR ready or agent:review is no pick', () => {
      const r = attended([
        doneRev(null, [human('hi', '2026-09-02T00:00:00Z')])
      ]);
      expect(r.verdict).toBe('idle');
    });

    it('a Done agent:review ticket without a PR-ready comment is a pick', () => {
      const r = attended([
        doneRev('agent:review', [human('hi', '2026-09-02T00:00:00Z')])
      ]);
      expect(r.reason).toBe('merged comment');
    });

    it('a hand-off reply from before the close is a pick with its detail', () => {
      const issues = [
        doneRev('agent:review', [
          { ...prReady(false), id: 'pr' } as Comment,
          {
            ...human('the migration failed', '2026-09-01T06:00:00Z'),
            id: 'r1',
            parent: { id: 'pr' }
          } as Comment
        ])
      ];
      const r = attended(issues);
      expect(r).toMatchObject({
        verdict: 'run',
        reason: 'merged comment',
        detail: 'hand-off reply'
      });
    });

    it('comes after review feedback and before ready', () => {
      const next = run(
        `queue_view(${NOW}; 5; {}; null; {}) | .next | map(.reason)`,
        [
          ready('COD-9'),
          doneRev('agent:review', [
            prReady(false),
            human('hi', '2026-09-02T00:00:00Z')
          ]),
          review('COD-4', {
            comments: {
              nodes: [prReady(false), human('fix', '2026-09-02T00:00:00Z')]
            }
          })
        ]
      );
      expect(next).toEqual(['review feedback', 'merged comment', 'ready']);
    });
  });

  describe('limit', () => {
    const done = (id: string, daysAgo: number) =>
      review(id, {
        state: { type: 'completed' },
        completedAt: iso(daysAgo * DAY),
        comments: { nodes: [prReady()] }
      });
    const used = (issues: Node[], limit = 5) =>
      run(`limit_used(${NOW}; ${limit})`, issues) as {
        used: number;
        open: string[];
        handoffs: string[];
      };

    it('lists hand-off tickets but does not count them', () => {
      const r = used([
        review('COD-1'),
        done('COD-2', 1),
        done('COD-3', 2),
        done('COD-4', 3),
        done('COD-5', 4)
      ]);
      expect(r).toEqual({
        used: 1,
        open: ['COD-1'],
        handoffs: ['COD-2', 'COD-3', 'COD-4', 'COD-5']
      });
    });

    it('counts open reviews fully', () => {
      expect(used([review('A'), review('B'), review('C')]).used).toBe(3);
    });

    it('ignores hand-offs completed over 14 days ago', () => {
      expect(used([done('A', 15)]).handoffs).toEqual([]);
      expect(used([done('A', 13)]).handoffs).toEqual(['A']);
      expect(used([done('A', 13)]).used).toBe(0);
    });

    it('ignores completed tickets without hand-offs', () => {
      const n = done('A', 1);
      n.comments.nodes = [prReady(false)];
      expect(used([n]).handoffs).toEqual([]);
    });

    it('ignores non-review tickets', () => {
      expect(used([ready('A'), node('B', 'agent:needs-input')]).used).toBe(0);
    });

    it('limit reached is idle even with a ready ticket', () => {
      const r = attended(
        [review('COD-1'), review('COD-2'), review('COD-3'), ready('COD-9')],
        3
      );
      expect(r).toMatchObject({ verdict: 'idle', used: 3, limit: 3 });
    });

    it('limit reached still yields to answered and feedback', () => {
      const r = attended(
        [
          review('COD-1'),
          review('COD-2'),
          review('COD-3'),
          node('COD-7', 'agent:needs-input', {
            comments: {
              nodes: [{ body: 'yes', createdAt: '2026-10-01T00:00:00Z' }]
            }
          })
        ],
        3
      );
      expect(r.reason).toBe('answered');
    });
  });

  describe('ready', () => {
    it('picks a ready ticket', () => {
      expect(attended([ready('COD-9')])).toMatchObject({
        verdict: 'run',
        ticket: 'COD-9',
        reason: 'ready'
      });
    });

    it('skips blocked, keeps unblocked or resolved blockers', () => {
      const rel = (type: string, state: string) => ({
        inverseRelations: {
          nodes: [{ type, issue: { state: { type: state } } }]
        }
      });
      expect(attended([ready('A', rel('blocks', 'started'))]).verdict).toBe(
        'idle'
      );
      expect(attended([ready('A', rel('blocks', 'completed'))]).ticket).toBe(
        'A'
      );
      expect(attended([ready('A', rel('blocks', 'canceled'))]).ticket).toBe(
        'A'
      );
      expect(attended([ready('A', rel('blocks', 'duplicate'))]).ticket).toBe(
        'A'
      );
      expect(attended([ready('A', rel('related', 'started'))]).ticket).toBe(
        'A'
      );
    });

    describe('a blocked ready ticket', () => {
      const behind = (id: string, state = 'started') => ({
        inverseRelations: {
          nodes: [
            {
              type: 'blocks',
              issue: { identifier: id, state: { type: state } }
            }
          ]
        }
      });
      const created = (n: number) =>
        `2026-01-01T00:00:${String(n).padStart(2, '0')}.000Z`;
      const IDS = Array.from({ length: 8 }, (_, i) => `COD-${1023 + i}`);
      // COD-1023 is free; every later ticket is blocked by the one before
      const chain = (head: Record<string, unknown> = {}) =>
        IDS.map((id, i) =>
          ready(id, {
            createdAt: created(i),
            ...(i === 0 ? head : behind(IDS[i - 1]))
          })
        );
      type V = {
        next: Array<{
          ticket: string;
          reason: string;
          detail: string | null;
          waitsFor?: unknown;
        }>;
        held: { tickets: string[] };
      };
      const view = (issues: Node[], limit = 5) =>
        run(`queue_view(${NOW}; ${limit}; {}; null; {})`, issues) as V;
      const waits = (i: number) => ({
        ticket: IDS[i],
        reason: 'ready',
        detail: null,
        waitsFor: { kind: 'blocker', tickets: [IDS[i - 1]] }
      });

      it('lists an eight-part chain in order; only the head can start', () => {
        const issues = chain();
        expect(view(issues).next).toEqual([
          { ticket: 'COD-1023', reason: 'ready', detail: null },
          ...IDS.slice(1).map((_, i) => waits(i + 1))
        ]);
        expect(attended(issues)).toMatchObject({
          verdict: 'run',
          ticket: 'COD-1023',
          reason: 'ready'
        });
        expect(run(`attended(${NOW}; 5; {}) | .runnable`, issues)).toEqual([]);
      });

      it('is idle when the head is blocked by an open ticket with no agent label', () => {
        const issues = chain(behind('COD-1000'));
        const next = view(issues).next;
        expect(next.map((i) => i.ticket)).toEqual(IDS);
        expect(next[0]).toEqual({
          ticket: 'COD-1023',
          reason: 'ready',
          detail: null,
          waitsFor: { kind: 'blocker', tickets: ['COD-1000'] }
        });
        expect(next.slice(1)).toEqual(IDS.slice(1).map((_, i) => waits(i + 1)));
        expect(attended(issues).verdict).toBe('idle');
      });

      it('is a plain ready item once its blocker is completed', () => {
        const next = view([ready('A', behind('COD-1', 'completed'))]).next;
        expect(next).toEqual([{ ticket: 'A', reason: 'ready', detail: null }]);
      });

      it.each([
        ['limit 0', [] as Node[], 0],
        ['an open review at limit 1', [review('COD-1')], 1]
      ])(
        'keeps waiting items in next under the limit (%s)',
        (_name, extra, limit) => {
          const issues = [...chain(), ...extra];
          const v = view(issues, limit);
          expect(v.held.tickets).toEqual(['COD-1023']);
          expect(v.next).toEqual(IDS.slice(1).map((_, i) => waits(i + 1)));
        }
      );

      it('lists a blocked approved plan before a blocked ready ticket, however old', () => {
        const plan = node('COD-2000', 'agent:planned', {
          createdAt: created(10),
          description:
            '| Step | What | Status |\n| -- | -- | -- |\n| 1 | a | Planned |\n',
          history: {
            nodes: [
              {
                createdAt: '2026-10-01T00:00:00Z',
                actor: { id: PERSON_ID, app: false },
                addedLabels: [{ name: 'agent:planned' }]
              }
            ]
          },
          ...behind('COD-1')
        });
        const wait = ready('COD-1999', {
          createdAt: created(1),
          ...behind('COD-1')
        });
        expect(view([wait, plan]).next.map((i) => i.ticket)).toEqual([
          'COD-2000',
          'COD-1999'
        ]);
      });

      it('lists every open blocker, in relation order', () => {
        const n = ready('A', {
          inverseRelations: {
            nodes: [
              {
                type: 'blocks',
                issue: { identifier: 'COD-5', state: { type: 'started' } }
              },
              {
                type: 'blocks',
                issue: { identifier: 'COD-3', state: { type: 'backlog' } }
              },
              {
                type: 'blocks',
                issue: { identifier: 'COD-4', state: { type: 'completed' } }
              }
            ]
          }
        });
        expect(view([n]).next).toEqual([
          {
            ticket: 'A',
            reason: 'ready',
            detail: null,
            waitsFor: { kind: 'blocker', tickets: ['COD-5', 'COD-3'] }
          }
        ]);
      });
    });

    it.each(['nx-plugins', 'enjinex'])('skips other repo %s', (repo) => {
      const n = ready('A', {
        labels: { nodes: [{ name: 'agent:ready' }, { name: repo }] }
      });
      expect(attended([n]).verdict).toBe('idle');
    });

    it('skips completed ready tickets', () => {
      expect(
        attended([ready('A', { state: { type: 'completed' } })]).verdict
      ).toBe('idle');
    });

    it('other-repo working ticket is ignored', () => {
      const n = node('A', 'agent:working', {
        labels: { nodes: [{ name: 'agent:working' }, { name: 'enjinex' }] }
      });
      expect(attended([n]).verdict).toBe('idle');
    });
  });

  describe('ready guard', () => {
    const entry = (createdAt: string, actor: unknown) => ({
      createdAt,
      actor,
      addedLabels: [{ name: 'agent:ready' }]
    });
    const app = { id: APP_ID, app: true };
    const person = { id: PERSON_ID, app: false };
    const withHistory = (...nodes: unknown[]) =>
      ready('COD-9', { history: { nodes } });
    const refused = (issues: Node[]) =>
      (
        run(`queue_view(${NOW}; 5; {}; null; {})`, issues) as {
          next: Array<{ ticket: string }>;
          refused: Array<{ ticket: string; reason: string }>;
        }
      ).refused;

    it('does not pick a ticket the app made ready, and lists it as refused', () => {
      const n = withHistory(entry('2026-10-01T00:00:00Z', app));
      expect(attended([n]).verdict).toBe('idle');
      expect(refused([n])).toEqual([
        { ticket: 'COD-9', reason: 'agent:ready set by the app' }
      ]);
    });

    it('a refused ticket is not in next or held', () => {
      const v = run(`queue_view(${NOW}; 5; {}; null; {})`, [
        withHistory(entry('2026-10-01T00:00:00Z', app))
      ]) as { next: unknown[]; held: { tickets: unknown[] } };
      expect(v.next).toEqual([]);
      expect(v.held.tickets).toEqual([]);
    });

    it('picks a ticket a person made ready', () => {
      const n = withHistory(entry('2026-10-01T00:00:00Z', person));
      expect(attended([n])).toMatchObject({ verdict: 'run', ticket: 'COD-9' });
      expect(refused([n])).toEqual([]);
    });

    it('the newest entry wins: app then person is picked', () => {
      const n = withHistory(
        entry('2026-10-01T00:00:00Z', app),
        entry('2026-10-02T00:00:00Z', person)
      );
      expect(attended([n]).ticket).toBe('COD-9');
      expect(refused([n])).toEqual([]);
    });

    it('the newest entry wins: person then app is refused', () => {
      const n = withHistory(
        entry('2026-10-01T00:00:00Z', person),
        entry('2026-10-02T00:00:00Z', app)
      );
      expect(attended([n]).verdict).toBe('idle');
      expect(refused([n])).toHaveLength(1);
    });

    it('ignores history entries that add other labels', () => {
      const n = withHistory(entry('2026-10-01T00:00:00Z', person), {
        createdAt: '2026-10-02T00:00:00Z',
        actor: app,
        addedLabels: [{ name: 'bug' }]
      });
      expect(attended([n]).ticket).toBe('COD-9');
    });

    it('is picked without history', () => {
      expect(attended([ready('COD-9')]).ticket).toBe('COD-9');
      expect(refused([ready('COD-9')])).toEqual([]);
    });

    describe('a split part', () => {
      const labelledComment = {
        body: '**Agent: labelled ready** every blocker is closed: COD-1 (Done).',
        createdAt: '2026-10-01T00:00:01Z',
        user: app
      };
      const part = (
        actor: unknown,
        description: string | null = null,
        comments: unknown[] = [labelledComment],
        blockerLabels: Array<{ name: string }> = [{ name: 'agent:review' }]
      ) =>
        ready('COD-9', {
          parent: { identifier: 'COD-100' },
          description,
          comments: { nodes: comments },
          inverseRelations: {
            nodes: [
              {
                type: 'blocks',
                issue: {
                  identifier: 'COD-1',
                  state: { type: 'completed' },
                  labels: { nodes: blockerLabels }
                }
              }
            ]
          },
          history: { nodes: [entry('2026-10-01T00:00:00Z', actor)] }
        });

      it('takes the agent’s own label when the report asks nothing', () => {
        const n = part(app, 'A plain report.');
        expect(refused([n])).toEqual([]);
        expect(attended([n])).toMatchObject({
          verdict: 'run',
          ticket: 'COD-9',
          reason: 'ready'
        });
      });

      it('takes the agent’s label on a part with no blockers that carries the comment', () => {
        const n = part(app, 'A plain report.', [
          {
            body: "**Agent: labelled ready** COD-100's split is approved and nothing blocks this part.",
            createdAt: '2026-10-01T00:00:01Z',
            user: app
          }
        ]);
        n.inverseRelations = { nodes: [] };
        expect(refused([n])).toEqual([]);
        expect(attended([n]).verdict).toBe('run');
      });

      it('takes the agent’s label once the blocker lost its agent label', () => {
        const n = part(app, 'A plain report.', [labelledComment], []);
        expect(refused([n])).toEqual([]);
        expect(attended([n]).verdict).toBe('run');
      });

      it('refuses the agent’s label without its labelled-ready comment', () => {
        const n = part(app, 'A plain report.', []);
        expect(refused([n])).toHaveLength(1);
        expect(attended([n]).verdict).toBe('idle');
      });

      it('does not count a labelled-ready comment a person wrote', () => {
        const n = part(app, 'A plain report.', [
          {
            body: '**Agent: labelled ready** pasted',
            createdAt: COMMENTED_AT,
            user: person
          }
        ]);
        expect(refused([n])).toHaveLength(1);
        expect(attended([n]).verdict).toBe('idle');
      });

      it('refuses the agent’s label on a ticket that is no split part', () => {
        const n = ready('COD-9', {
          history: { nodes: [entry('2026-10-01T00:00:00Z', app)] }
        });
        expect(refused([n])).toHaveLength(1);
        expect(attended([n]).verdict).toBe('idle');
      });

      it('refuses another app’s label on a split part', () => {
        const other = { id: 'cccc0000-0000-4000-8000-000000000002', app: true };
        const n = part(other, 'A plain report.');
        expect(refused([n])).toHaveLength(1);
        expect(attended([n]).verdict).toBe('idle');
      });

      it('refuses the agent’s label on a part whose report asks first', () => {
        const n = part(app, '**Ask me before implementing**\n');
        expect(refused([n])).toHaveLength(1);
        expect(attended([n]).verdict).toBe('idle');
      });
    });

    describe('accepted on the desk', () => {
      const LABELLED = '2026-10-02T00:00:00Z';
      const accepted = (
        createdAt = '2026-10-02T00:00:00Z',
        user: unknown = app
      ) => ({
        body: '**Agent: accepted on the desk** mac',
        createdAt,
        user
      });
      const personComment = (createdAt: string) => ({
        body: 'hmm, not so sure',
        createdAt,
        user: person
      });
      const idea = (
        comments: unknown[],
        actor: unknown = app,
        labels = ['agent:ready', 'agent-idea']
      ) =>
        ready('COD-9', {
          labels: { nodes: labels.map((name) => ({ name })) },
          comments: { nodes: comments },
          history: { nodes: [entry(LABELLED, actor)] }
        });
      const byApp = (n: unknown) => run('ready_by_app', n);
      const byHakan = (n: unknown) => run('ready_by_hakan', n);

      it('counts the queue’s label after its own accepted comment as Håkan’s', () => {
        const n = idea([accepted('2026-10-01T23:59:59Z')]);
        expect(byApp(n)).toBe(false);
        expect(byHakan(n)).toBe(true);
        expect(refused([n])).toEqual([]);
        expect(attended([n])).toMatchObject({
          verdict: 'run',
          ticket: 'COD-9'
        });
      });

      it.each(['cancel', 'merge', 're-parent'])(
        'does not count a refinement’s accepted %s comment',
        (action) => {
          const n = idea([
            {
              body: `**Agent: accepted on the desk** ${action} (mac)`,
              createdAt: '2026-10-01T23:59:59Z',
              user: app
            }
          ]);
          expect(byApp(n)).toBe(true);
          expect(byHakan(n)).toBe(false);
          expect(attended([n]).verdict).toBe('idle');
        }
      );

      it('does not count it on a ticket without the agent-idea label', () => {
        const n = idea([accepted('2026-10-01T23:59:59Z')], app, [
          'agent:ready'
        ]);
        expect(byApp(n)).toBe(true);
        expect(byHakan(n)).toBe(false);
        expect(attended([n]).verdict).toBe('idle');
      });

      it('counts the queue’s label after the Not ready deck’s made-ready comment on any ticket', () => {
        const madeReady = (user: unknown = app) => ({
          body: '**Agent: made ready on the desk** mac',
          createdAt: '2026-10-01T23:59:59Z',
          user
        });
        const n = idea([madeReady()], app, ['agent:ready']);
        expect(byApp(n)).toBe(false);
        expect(byHakan(n)).toBe(true);
        expect(attended([n])).toMatchObject({
          verdict: 'run',
          ticket: 'COD-9'
        });
        expect(byHakan(idea([madeReady(person)], app, ['agent:ready']))).toBe(
          false
        );
      });

      it('counts a comment made in the same second as the label', () => {
        const n = idea([accepted(LABELLED)]);
        expect(byApp(n)).toBe(false);
        expect(byHakan(n)).toBe(true);
      });

      it('does not count it when a person commented after the accepted comment', () => {
        const n = idea([
          accepted('2026-10-01T23:00:00Z'),
          personComment('2026-10-01T23:30:00Z')
        ]);
        expect(byApp(n)).toBe(true);
        expect(byHakan(n)).toBe(false);
        expect(refused([n])).toHaveLength(1);
      });

      it('does not count the marker comment of a person', () => {
        const n = idea([accepted('2026-10-01T23:59:59Z', person)]);
        expect(byApp(n)).toBe(true);
        expect(byHakan(n)).toBe(false);
      });

      it('does not count an accepted comment made after the label', () => {
        const n = idea([accepted('2026-10-02T00:00:05Z')]);
        expect(byApp(n)).toBe(true);
        expect(byHakan(n)).toBe(false);
        expect(attended([n]).verdict).toBe('idle');
      });

      it('does not count another app’s label after the comment', () => {
        const other = { id: 'cccc0000-0000-4000-8000-000000000002', app: true };
        const n = idea([accepted('2026-10-01T23:59:59Z')], other);
        expect(byApp(n)).toBe(true);
        expect(byHakan(n)).toBe(false);
      });

      describe('filed from the desk chat', () => {
        const CREATED = '2026-10-01T23:50:00Z';
        const READY_MARKER =
          '**Agent: filed ready from the desk chat**\nFiled ready for the agent by mac.';
        const NOT_READY_MARKER =
          '**Agent: filed from the desk chat**\nFiled not ready by mac.';
        const filed = (
          createdAt = '2026-10-01T23:55:00Z',
          user: unknown = app,
          body = READY_MARKER
        ) => ({ body, createdAt, user });
        const chat = (
          comments: unknown[],
          actor: unknown = app,
          over: Record<string, unknown> = {}
        ) =>
          ready('COD-9', {
            labels: { nodes: [{ name: 'agent:ready' }] },
            comments: { nodes: comments },
            history: { nodes: [entry(LABELLED, actor)] },
            createdAt: CREATED,
            creator: app,
            ...over
          });

        it('counts the queue’s label after its ready-filed comment as Håkan’s, with no agent-idea label', () => {
          const n = chat([filed()]);
          expect(byApp(n)).toBe(false);
          expect(byHakan(n)).toBe(true);
          expect(refused([n])).toEqual([]);
          expect(attended([n])).toMatchObject({
            verdict: 'run',
            ticket: 'COD-9'
          });
        });

        it('does not count the not-ready filing’s marker', () => {
          const n = chat([filed(undefined, app, NOT_READY_MARKER)]);
          expect(byApp(n)).toBe(true);
          expect(byHakan(n)).toBe(false);
          expect(attended([n]).verdict).toBe('idle');
        });

        it('does not count a ticket someone else created', () => {
          const n = chat([filed()], app, { creator: person });
          expect(byApp(n)).toBe(true);
          expect(byHakan(n)).toBe(false);
          expect(attended([n]).verdict).toBe('idle');
        });

        it('does not count a ticket with no creator', () => {
          const n = chat([filed()], app, { creator: null });
          expect(byApp(n)).toBe(true);
          expect(byHakan(n)).toBe(false);
        });

        it('does not count a marker posted 11 minutes after the ticket', () => {
          const n = chat([filed('2026-10-02T00:01:00Z')], app, {
            createdAt: '2026-10-01T23:50:00Z',
            history: { nodes: [entry('2026-10-02T00:02:00Z', app)] }
          });
          expect(byApp(n)).toBe(true);
          expect(byHakan(n)).toBe(false);
        });

        it('counts a marker posted 10 minutes after the ticket', () => {
          const n = chat([filed('2026-10-02T00:00:00Z')], app, {
            createdAt: '2026-10-01T23:50:00Z',
            history: { nodes: [entry('2026-10-02T00:00:30Z', app)] }
          });
          expect(byHakan(n)).toBe(true);
        });

        it('does not count it when a person commented after the filed comment', () => {
          const n = chat([
            filed('2026-10-01T23:51:00Z'),
            personComment('2026-10-01T23:52:00Z')
          ]);
          expect(byApp(n)).toBe(true);
          expect(byHakan(n)).toBe(false);
        });

        it('does not count the marker comment of a person', () => {
          const n = chat([filed('2026-10-01T23:55:00Z', person)]);
          expect(byApp(n)).toBe(true);
          expect(byHakan(n)).toBe(false);
        });

        it('does not count a filed comment made after the label', () => {
          const n = chat([filed('2026-10-02T00:00:05Z')]);
          expect(byApp(n)).toBe(true);
          expect(byHakan(n)).toBe(false);
          expect(attended([n]).verdict).toBe('idle');
        });

        it('does not count another app’s label after the comment', () => {
          const other = {
            id: 'cccc0000-0000-4000-8000-000000000002',
            app: true
          };
          const n = chat([filed()], other);
          expect(byApp(n)).toBe(true);
          expect(byHakan(n)).toBe(false);
        });
      });
    });
  });

  describe('plan approved', () => {
    const PLANNED =
      '| Step | What | Status |\n| -- | -- | -- |\n| 1 | a | Planned |\n| 2 | b | Planned |\n';
    const app = { id: APP_ID, app: true };
    const person = { id: PERSON_ID, app: false };
    const LABELLED = '2026-10-01T00:00:00Z';
    const entry = (
      createdAt: string,
      actor: unknown,
      label = 'agent:planned'
    ) => ({
      createdAt,
      actor,
      addedLabels: [{ name: label }]
    });
    const approval = (createdAt: string) => ({
      body: '**Agent: plan approved** go ahead',
      createdAt,
      user: app
    });
    const planned = (id: string, over: Record<string, unknown> = {}) =>
      node(id, 'agent:planned', {
        description: PLANNED,
        history: { nodes: [entry(LABELLED, person)] },
        ...over
      });
    const approvedTicket = (over: Record<string, unknown> = {}) =>
      planned('COD-9', over);
    const at = (secondsFrom: number) =>
      new Date(Date.parse(LABELLED) + secondsFrom * 1000).toISOString();
    type View = {
      next: Array<{
        ticket: string;
        reason: string;
        detail: string | null;
        waitsFor?: unknown;
      }>;
      held: { tickets: string[] };
      refused: Array<{ ticket: string; reason: string }>;
      blocked: Array<{ ticket: string; blockers: string[] }>;
    };
    const q = (issues: Node[], limit = 5) =>
      run(`queue_view(${NOW}; ${limit}; {}; null; {})`, issues) as View;
    const reasons = (issues: Node[]) =>
      q(issues).next.map((i) => `${i.ticket}:${i.reason}`);
    const runnable = (issues: Node[]) =>
      (
        run(`attended(${NOW}; 5; {}) | .runnable`, issues) as Array<{
          ticket: string;
          reason: string;
        }>
      ).map((i) => `${i.ticket}:${i.reason}`);
    const blocking = {
      inverseRelations: {
        nodes: [{ type: 'blocks', issue: { state: { type: 'started' } } }]
      }
    };

    it('is a plan approved item, not a ready one', () => {
      const n = approvedTicket();
      expect(run('planned', n)).toBe(true);
      expect(q([n]).next).toEqual([
        { ticket: 'COD-9', reason: 'plan approved', detail: null }
      ]);
      expect(attended([n])).toMatchObject({
        verdict: 'run',
        ticket: 'COD-9',
        reason: 'plan approved'
      });
    });

    it('is runnable for an implementing session', () => {
      expect(runnable([approvedTicket()])).toEqual(['COD-9:plan approved']);
      expect(runnable([ready('COD-8')])).toEqual([]);
    });

    it('comes before ready, after a merged comment', () => {
      const merged = node('COD-5', 'agent:review', {
        state: { type: 'completed' },
        completedAt: '2026-09-01T12:00:00Z',
        comments: {
          nodes: [
            prReady(false),
            { body: 'hi', createdAt: '2026-09-02T00:00:00Z' }
          ]
        }
      });
      expect(reasons([ready('COD-8'), approvedTicket(), merged])).toEqual([
        'COD-5:merged comment',
        'COD-9:plan approved',
        'COD-8:ready'
      ]);
    });

    it('is held when the limit is full, like a ready ticket', () => {
      const issues = [review('COD-1'), approvedTicket(), ready('COD-8')];
      const v = q(issues, 1);
      expect(v.next).toEqual([]);
      expect(v.held.tickets).toEqual(['COD-9', 'COD-8']);
    });

    it('needs no Status table', () => {
      expect(reasons([approvedTicket({ description: 'no table' })])).toEqual([
        'COD-9:plan approved'
      ]);
    });

    it('accepts a label with no history entry', () => {
      const n = approvedTicket({ history: { nodes: [] } });
      expect(reasons([n])).toEqual(['COD-9:plan approved']);
      expect(q([n]).refused).toEqual([]);
    });

    it('is no ready pick for agent:ready with a Status table', () => {
      const n = ready('COD-9', {
        description: PLANNED,
        history: { nodes: [entry(LABELLED, person, 'agent:ready')] }
      });
      expect(reasons([n])).toEqual([]);
    });

    describe("the queue's label", () => {
      it.each([
        ['at the label time', 0],
        ['after the label time', 30],
        ['long before, with no agent:ready entry', -3600]
      ])('is accepted with an approval comment %s', (_name, shift) => {
        const n = approvedTicket({
          history: { nodes: [entry(LABELLED, app)] },
          comments: { nodes: [approval(at(shift))] }
        });
        expect(reasons([n])).toEqual(['COD-9:plan approved']);
        expect(q([n]).refused).toEqual([]);
      });

      it('is accepted when the approval came after agent:ready, however late the swap', () => {
        const n = approvedTicket({
          history: {
            nodes: [
              entry(at(7200), app),
              entry(at(-3600), person, 'agent:ready')
            ]
          },
          comments: { nodes: [approval(at(-3570))] }
        });
        expect(reasons([n])).toEqual(['COD-9:plan approved']);
        expect(q([n]).refused).toEqual([]);
      });

      it('is refused when the approval predates the newest agent:ready', () => {
        const n = approvedTicket({
          history: {
            nodes: [entry(at(0), app), entry(at(-60), person, 'agent:ready')]
          },
          comments: { nodes: [approval(at(-3600))] }
        });
        expect(attended([n]).verdict).toBe('idle');
        expect(reasons([n])).toEqual([]);
        expect(q([n]).refused).toEqual([
          { ticket: 'COD-9', reason: 'agent:planned set by the app' }
        ]);
      });

      it.each([
        ['no approval comment', []],
        [
          'an approval comment a person pasted',
          [{ ...approval(at(0)), user: { id: PERSON_ID, app: false } }]
        ]
      ])('is refused with %s', (_name, comments) => {
        const n = approvedTicket({
          history: { nodes: [entry(LABELLED, app)] },
          comments: { nodes: comments }
        });
        expect(attended([n]).verdict).toBe('idle');
        expect(reasons([n])).toEqual([]);
        expect(q([n]).refused).toEqual([
          { ticket: 'COD-9', reason: 'agent:planned set by the app' }
        ]);
      });
    });

    it('refuses another app’s label', () => {
      const other = { id: 'cccc0000-0000-4000-8000-000000000002', app: true };
      const n = approvedTicket({
        history: { nodes: [entry(LABELLED, other)] },
        comments: { nodes: [approval(at(0))] }
      });
      expect(attended([n]).verdict).toBe('idle');
      expect(q([n]).refused).toEqual([
        { ticket: 'COD-9', reason: 'agent:planned set by the app' }
      ]);
    });

    it('is no pick while an open blocker holds it, and is listed in next waiting on it', () => {
      const n = approvedTicket(blocking);
      expect(run('planned', n)).toBe(false);
      expect(q([n]).next).toEqual([
        {
          ticket: 'COD-9',
          reason: 'plan approved',
          detail: null,
          waitsFor: { kind: 'blocker', tickets: ['unknown'] }
        }
      ]);
      expect(q([n]).blocked).toEqual([]);
      expect(attended([n]).verdict).toBe('idle');
      expect(runnable([n])).toEqual([]);
    });

    it('is not listed as blocked when the app’s label is refused', () => {
      const n = approvedTicket({
        ...blocking,
        history: { nodes: [entry(LABELLED, app)] }
      });
      expect(q([n]).refused).toHaveLength(1);
      expect(q([n]).next.find((i) => i.ticket === 'COD-9')).toBeUndefined();
      expect(q([n]).blocked).toEqual([]);
    });
  });

  describe('promote_list', () => {
    const PLANNED =
      '| Step | What | Status |\n| -- | -- | -- |\n| 1 | a | Planned |\n';
    const LABELLED = '2026-10-01T00:00:00Z';
    const entry = (actor: unknown, createdAt = LABELLED) => ({
      createdAt,
      actor,
      addedLabels: [{ name: 'agent:ready' }]
    });
    const person = { id: PERSON_ID, app: false };
    const app = { id: 'cccc0000-0000-4000-8000-000000000002', app: true };
    const candidate = (over: Record<string, unknown> = {}) => ({
      id: 'uuid-9',
      ...ready('COD-9', {
        description: PLANNED,
        history: { nodes: [entry(person)] }
      }),
      ...over
    });
    const list = (...nodes: unknown[]) =>
      run('promote_list', { data: { issues: { nodes } } }) as Array<{
        id: string;
        identifier: string;
        comment: string | null;
      }>;

    it('lists Håkan’s agent:ready on a Status table with the comment text', () => {
      const [item] = list(candidate());
      expect(item).toMatchObject({ id: 'uuid-9', identifier: 'COD-9' });
      expect(item?.comment).toContain('**Agent: plan approved**');
    });

    it('has no comment once the approval comment landed', () => {
      const n = candidate({
        comments: {
          nodes: [
            {
              body: '**Agent: plan approved** x',
              createdAt: '2026-10-01T00:00:10Z',
              user: { id: APP_ID, app: true }
            }
          ]
        }
      });
      expect(list(n)).toMatchObject([{ identifier: 'COD-9', comment: null }]);
    });

    it.each([
      [
        'the plan is started',
        { description: PLANNED.replace('| a | Planned', '| a | Todo') }
      ],
      [
        'the report asks first',
        {
          description: `${PLANNED}\n**Ask me before implementing**\n`
        }
      ],
      ['an app added the label', { history: { nodes: [entry(app)] } }],
      [
        'the queue added the label',
        { history: { nodes: [entry({ id: APP_ID, app: true })] } }
      ],
      ['no history entry', { history: { nodes: [] } }],
      ['no Status table', { description: 'no table' }],
      [
        'the ticket is in another repo',
        { labels: { nodes: [{ name: 'agent:ready' }, { name: 'enjinex' }] } }
      ],
      ['the ticket is closed', { state: { type: 'completed' } }],
      [
        'the label is agent:planned',
        { labels: { nodes: [{ name: 'agent:planned' }] } }
      ]
    ])('does not list it when %s', (_name, over) => {
      expect(list(candidate(over))).toEqual([]);
    });
  });

  describe('merge checks', () => {
    const body = (handoffs: string[], checks: string[]) =>
      [
        '**Agent: PR ready**: ' + PR + '/1',
        '',
        ...(handoffs.length ? ['Hand-off checklist:', ...handoffs, ''] : []),
        ...(checks.length
          ? ['After the merge, the agent checks:', ...checks]
          : [])
      ].join('\n');
    const merged = (
      text: string,
      agoSeconds = 30 * 60,
      over: Record<string, unknown> = {}
    ) =>
      node('COD-5', null, {
        state: { type: 'completed' },
        completedAt: iso(agoSeconds),
        comments: {
          nodes: [{ body: text, createdAt: '2026-10-01T00:00:00Z' }]
        },
        ...over
      });
    const next = (issues: Node[], limit = 5) =>
      (
        run(
          `queue_view(${NOW}; ${limit}; {}; null; {}) | .next`,
          issues
        ) as Array<{
          ticket: string;
          reason: string;
          detail: string | null;
        }>
      ).map((i) => `${i.ticket}:${i.reason}:${i.detail}`);
    const due = (n: Node) => run(`merge_checks_due(${NOW})`, n);

    it('is a pick 30 minutes after the merge, with the count left', () => {
      expect(
        next([merged(body(['- [x] deploy'], ['- [ ] x', '- [ ] y']))])
      ).toEqual(['COD-5:merge checks:2 left']);
    });

    it('also reads a ticket whose hand-offs were never listed', () => {
      expect(next([merged(body([], ['- [ ] x']))])).toEqual([
        'COD-5:merge checks:1 left'
      ]);
    });

    it('waits 15 minutes past the merge', () => {
      const text = body([], ['- [ ] x']);
      expect(due(merged(text, 14 * 60))).toBe(false);
      expect(due(merged(text, 15 * 60))).toBe(true);
    });

    it('ends 14 days after the merge', () => {
      const text = body([], ['- [ ] x']);
      expect(due(merged(text, 14 * DAY))).toBe(true);
      expect(due(merged(text, 15 * DAY))).toBe(false);
    });

    it('ends once an agent checks comment follows the merge', () => {
      const text = body([], ['- [ ] x']);
      const checks = (createdAt: string) => ({
        body: '**Agent: checks** all fine',
        createdAt,
        user: { id: APP_ID, app: true }
      });
      const withChecks = (createdAt: string) =>
        merged(text, 30 * 60, {
          comments: {
            nodes: [
              { body: text, createdAt: '2026-10-01T00:00:00Z' },
              checks(createdAt)
            ]
          }
        });
      expect(due(merged(text))).toBe(true);
      expect(due(withChecks(iso(10 * 60)))).toBe(false);
      expect(due(withChecks(iso(2 * HOUR)))).toBe(true);
    });

    it('waits while a hand-off is unticked', () => {
      expect(due(merged(body(['- [x] a', '- [ ] b'], ['- [ ] x'])))).toBe(
        false
      );
    });

    it.each([
      ['all ticked', ['- [x] x', '- [X] y']],
      ['struck through', ['- [ ] ~~x~~ not needed']],
      ['none listed', []]
    ])('is no pick when the checks are %s', (_name, checks) => {
      expect(next([merged(body(['- [x] a'], checks))])).toEqual([]);
    });

    it('is no pick while the ticket is open', () => {
      expect(
        due(
          merged(body([], ['- [ ] x']), 30 * 60, { state: { type: 'started' } })
        )
      ).toBe(false);
    });

    it('is not held by the limit', () => {
      const issues = [review('COD-1'), merged(body([], ['- [ ] x']))];
      expect(next(issues, 1)).toEqual(['COD-5:merge checks:1 left']);
    });

    it('is skipped when the ticket is already a merged comment pick', () => {
      const n = merged(body([], ['- [ ] x']), 30 * 60, {
        comments: {
          nodes: [
            {
              body: body([], ['- [ ] x']),
              createdAt: iso(2 * HOUR)
            },
            { body: 'one more thing', createdAt: iso(20 * 60) }
          ]
        }
      });
      expect(next([n])).toEqual(['COD-5:merged comment:null']);
    });

    it('leaves the hand-off block parsing unchanged', () => {
      const text = body(['- [x] a', '- [ ] b'], ['- [ ] x']);
      expect(
        run(
          'handoffs',
          node('COD-5', null, {
            comments: {
              nodes: [{ body: text, createdAt: '2026-10-01T00:00:00Z' }]
            }
          })
        )
      ).toEqual(['b']);
      expect(
        run(
          'merge_checks',
          node('COD-5', null, {
            comments: {
              nodes: [{ body: text, createdAt: '2026-10-01T00:00:00Z' }]
            }
          })
        )
      ).toEqual(['x']);
    });
  });

  describe('queue_order', () => {
    const order = (issues: Node[]) =>
      (run('sort_by(queue_order) | map(.identifier)', issues) as string[]).join(
        ' '
      );
    const st = (type: string) => ({ state: { type } });

    it('status first', () => {
      expect(
        order([
          ready('T', st('triage')),
          ready('B', st('backlog')),
          ready('U', st('unstarted')),
          ready('S', st('started'))
        ])
      ).toBe('S U B T');
    });

    it('priority next, none last', () => {
      expect(
        order([
          ready('N', { priority: 0 }),
          ready('L', { priority: 4 }),
          ready('U', { priority: 1 }),
          ready('M', { priority: 3 })
        ])
      ).toBe('U M L N');
    });

    it('oldest first last', () => {
      expect(
        order([
          ready('new', { createdAt: '2026-05-01T00:00:00.000Z' }),
          ready('old', { createdAt: '2026-02-01T00:00:00.000Z' })
        ])
      ).toBe('old new');
    });

    it('status beats priority', () => {
      expect(
        order([
          ready('hi', { priority: 1, ...st('backlog') }),
          ready('lo', { priority: 4, ...st('started') })
        ])
      ).toBe('lo hi');
    });

    it('attended takes the first in order', () => {
      expect(
        attended([
          ready('A', { priority: 3 }),
          ready('B', { priority: 1 }),
          ready('C', { priority: 0 })
        ]).ticket
      ).toBe('B');
    });
  });

  describe('attended_line', () => {
    const waitingTicket = (id: string) =>
      node(id, 'agent:needs-input', {
        comments: {
          nodes: [{ body: '**Agent** q', createdAt: '2026-10-01T00:00:00Z' }]
        }
      });
    const handoffTicket = (id: string) =>
      review(id, {
        state: { type: 'completed' },
        completedAt: iso(DAY),
        comments: { nodes: [prReady()] }
      });

    it('running with and without detail', () => {
      expect(
        line([node('COD-545', 'agent:working', { description: claimLine(60) })])
      ).toBe('running: COD-545 · step 2');
      expect(
        line([
          node('COD-545', 'agent:working', {
            description: `**Claim:** s · p · ${iso(60).slice(0, 16)}Z`
          })
        ])
      ).toBe('running: COD-545');
    });

    it('run wordings', () => {
      expect(
        line([
          node('COD-543', 'agent:needs-input', {
            comments: {
              nodes: [{ body: 'ok', createdAt: '2026-10-01T00:00:00Z' }]
            }
          })
        ])
      ).toBe('run now: COD-543 answered');
      expect(
        line([review('COD-544')], 5, { 'COD-544': { unresolved: 1 } })
      ).toBe('run now: COD-544 review feedback');
      expect(
        line([review('COD-548')], 5, {
          'COD-548': { unresolved: 1, copilotThreads: 1 }
        })
      ).toBe('run now: COD-548 review feedback (Copilot review)');
      expect(
        line([review('COD-547')], 5, {
          'COD-547': { pr: 8, conflicting: true }
        })
      ).toBe('run now: COD-547 conflicts with main');
      expect(line([ready('COD-546')])).toBe('run now: COD-546 ready');
      expect(
        line([
          node('COD-540', 'agent:working', { description: claimLine(3 * HOUR) })
        ])
      ).toBe('run now: take over COD-540 (claim 3 h old)');
      expect(line([node('COD-540', 'agent:working')])).toBe(
        'running: COD-540 · no claim line'
      );
    });

    it('idle lists what waits, in order', () => {
      expect(
        line([handoffTicket('COD-3'), review('COD-2'), waitingTicket('COD-1')])
      ).toBe(
        'idle: waits on COD-1 input, COD-2 PR, COD-3 hand-offs; limit 1/5'
      );
    });

    it('idle with nothing waiting', () => {
      expect(line([])).toBe('idle: nothing waiting; limit 0/5');
    });

    it('idle because the limit is reached keeps the wording', () => {
      expect(
        line(
          [review('COD-1'), review('COD-2'), review('COD-3'), ready('COD-9')],
          3
        )
      ).toBe('idle: waits on COD-1 PR, COD-2 PR, COD-3 PR; limit 3/3');
    });
  });

  describe('parked', () => {
    const since = (ago: number) => iso(ago).slice(0, 16) + 'Z';
    const HEAD = 'abc1234def';
    const marker = (wait: string, ago: number, pr = 12) =>
      `**Next:** Waiting: ${wait} · PR #${pr}${wait.toLowerCase() === 'ci' ? ' @ abc1234' : ''} · since ${since(ago)}`;
    const parkedNode = (
      id: string,
      label: string,
      wait: string,
      ago: number,
      over: Record<string, unknown> = {}
    ) =>
      node(id, label, {
        description: `Status\n\n${marker(wait, ago)}\n`,
        ...over
      });
    const claimed = (wait: string, ago: number, claimAgo = 60) =>
      `${claimLine(claimAgo).replace(/\*\*Next:\*\*.*\n/, '')}${marker(wait, ago)}\n`;
    const parkedOf = (n: Node) => run('parked', n);
    const stateRaw = (
      n: Node,
      waits: Record<string, unknown> = {},
      watch?: Record<string, unknown>
    ) =>
      run(
        watch === undefined
          ? `wait_state(${NOW}; ${JSON.stringify(waits)})`
          : `wait_state(${NOW}; ${JSON.stringify(waits)}; ${JSON.stringify(watch)})`,
        n
      ) as { resolved: boolean; outcome: string | null; at: number | null };
    // The outcome alone; `at` has its own cases
    const state = (...args: Parameters<typeof stateRaw>) => {
      const { at: _at, ...rest } = stateRaw(...args);
      return rest;
    };
    const askedAt = (
      ago: number,
      over: Record<string, unknown> = {}
    ): Record<string, unknown> => ({
      'COD-1': {
        pr: 12,
        copilot: 'requested',
        copilotAsked: { at: iso(ago), ok: true, why: null },
        ...over
      }
    });
    type Item = { ticket: string; reason: string; detail: string | null };
    type View = {
      limit: { used: number; max: number };
      next: Item[];
      held: { tickets: string[]; free: Array<Record<string, unknown>> };
      parked: Array<Record<string, unknown>>;
    };
    const view = (
      issues: Node[],
      waits: Record<string, unknown> = {},
      limit = 5,
      watch: Record<string, unknown> = {}
    ) =>
      run(
        `queue_view(${NOW}; ${limit}; ${JSON.stringify(watch)}; null; ${JSON.stringify(waits)})`,
        issues
      ) as View;
    const pick = (issues: Node[], waits: Record<string, unknown> = {}) =>
      run(`attended(${NOW}; 5; {}; ${JSON.stringify(waits)})`, issues) as {
        verdict: string;
        ticket: string | null;
        reason: string | null;
      };

    describe('marker', () => {
      const withNext = (next: string | null) =>
        node('COD-1', 'agent:working', {
          description: next === null ? null : `x\n${next}\n`
        });

      it.each([
        [
          'copilot',
          '**Next:** Waiting: copilot · PR #123 · since 2026-10-11T16:20Z',
          { wait: 'copilot', pr: 123, sha: null, since: 1791735600 }
        ],
        [
          'CI',
          '**Next:** Waiting: CI · PR #7 · since 2026-10-11T16:20Z',
          { wait: 'ci', pr: 7, sha: null, since: 1791735600 }
        ],
        [
          'lowercase ci',
          '**Next:** Waiting: ci · PR #7 · since 2026-10-11T16:20Z',
          { wait: 'ci', pr: 7, sha: null, since: 1791735600 }
        ],
        [
          'Copilot',
          '**Next:** Waiting: Copilot · PR #7 · since 2026-10-11T16:20Z',
          { wait: 'copilot', pr: 7, sha: null, since: 1791735600 }
        ],
        [
          'a PR Linear turned into a link',
          '**Next:** Waiting: copilot · PR [codeware-sthlm/cdwr#606](https://linear.app/codeware/review/x-1) · since 2026-10-11T16:20Z',
          { wait: 'copilot', pr: 606, sha: null, since: 1791735600 }
        ],
        [
          'a linked PR on a commit',
          '**Next:** Waiting: CI · PR [codeware-sthlm/cdwr#606](https://linear.app/codeware/review/x-1) @ abc1234 · since 2026-10-11T16:20Z',
          { wait: 'ci', pr: 606, sha: 'abc1234', since: 1791735600 }
        ],
        [
          'a code span with a bare number',
          '**Next:** `Waiting: CI · PR 607 @ 4535094 · since 2026-10-11T16:20Z`',
          { wait: 'ci', pr: 607, sha: '4535094', since: 1791735600 }
        ],
        [
          'CI on a commit',
          '**Next:** Waiting: CI · PR #7 @ abc1234 · since 2026-10-11T16:20Z',
          { wait: 'ci', pr: 7, sha: 'abc1234', since: 1791735600 }
        ]
      ])('parses %s', (_name, next, expected) => {
        expect(parkedOf(withNext(next))).toEqual(expected);
      });

      it.each([
        ['an ordinary next line', '**Next:** step 2'],
        [
          'an unknown wait',
          '**Next:** Waiting: review · PR #7 · since 2026-10-11T16:20Z'
        ],
        ['no pr', '**Next:** Waiting: ci · since 2026-10-11T16:20Z'],
        [
          'a PR link titled with its name',
          '**Next:** Waiting: CI · PR [feat: x](https://linear.app/codeware/review/x-1) @ abc1234 · since 2026-10-11T16:20Z'
        ],
        ['a bad time', '**Next:** Waiting: ci · PR #7 · since yesterday'],
        [
          'a wrong separator',
          '**Next:** Waiting: ci - PR #7 - since 2026-10-11T16:20Z'
        ],
        [
          'trailing text',
          '**Next:** Waiting: ci · PR #7 · since 2026-10-11T16:20Z soon'
        ]
      ])('is null for %s', (_name, next) => {
        expect(parkedOf(withNext(next))).toBeNull();
      });

      it('is null without a description', () => {
        expect(parkedOf(withNext(null))).toBeNull();
      });
    });

    describe('wait_state', () => {
      const copilot = (ago: number) =>
        parkedNode('COD-1', 'agent:working', 'copilot', ago);
      const ci = parkedNode('COD-1', 'agent:working', 'CI', 60);

      it.each([
        [
          'reviewed inside the window',
          60,
          { reviewed: true },
          true,
          'reviewed'
        ],
        [
          'reviewed after the window',
          3000,
          { reviewed: true },
          true,
          'reviewed'
        ],
        [
          '20 minutes without a review',
          1200,
          { reviewed: false },
          true,
          'no review'
        ],
        ['20 minutes with no entry', 4000, undefined, true, 'no review'],
        ['pending inside the window', 1140, { reviewed: false }, false, null],
        ['pending with no entry', 60, undefined, false, null]
      ])('copilot: %s', (_name, ago, entry, resolved, outcome) => {
        const waits = entry ? { 'COD-1': entry } : {};
        expect(state(copilot(ago), waits)).toEqual({ resolved, outcome });
      });

      describe('copilot, counted from the scheduler request', () => {
        const pending = { resolved: false, outcome: null };
        const none = { resolved: true, outcome: 'no review' };

        it('an accepted request 5 minutes ago keeps waiting past the old window', () => {
          expect(state(copilot(1800), {}, askedAt(300))).toEqual(pending);
        });

        it('an accepted request 20 minutes ago is no review', () => {
          expect(state(copilot(60), {}, askedAt(1200))).toEqual(none);
        });

        it('a review still wins over the request window', () => {
          expect(
            state(copilot(1800), { 'COD-1': { reviewed: true } }, askedAt(300))
          ).toEqual({ resolved: true, outcome: 'reviewed' });
        });

        it('a failed request counts from since', () => {
          const failed = askedAt(300, {
            copilotAsked: { at: iso(300), ok: false, why: 'no seat' }
          });
          expect(state(copilot(1800), {}, failed)).toEqual(none);
          expect(state(copilot(60), {}, failed)).toEqual(pending);
        });

        it('a request for another PR counts from since', () => {
          expect(state(copilot(1800), {}, askedAt(300, { pr: 11 }))).toEqual(
            none
          );
        });

        it('an entry without a request counts from since', () => {
          expect(state(copilot(1800), {}, { 'COD-1': { pr: 12 } })).toEqual(
            none
          );
        });

        it('the 2-arity form counts from since', () => {
          expect(state(copilot(1800))).toEqual(none);
        });
      });

      it.each([
        ['SUCCESS', true, 'success'],
        ['FAILURE', true, 'failure'],
        ['ERROR', true, 'failure'],
        ['PENDING', false, null],
        ['EXPECTED', false, null],
        [null, false, null]
      ])('ci: rollup %s', (rollup, resolved, outcome) => {
        expect(
          state(ci, { 'COD-1': { reviewed: false, rollup, oid: HEAD } })
        ).toEqual({
          resolved,
          outcome
        });
      });

      it.each([
        ['MERGED', 'merged'],
        ['CLOSED', 'closed']
      ])('a %s PR resolves either park, ahead of the checks', (pr, outcome) => {
        const waits = {
          'COD-1': {
            state: pr,
            reviewed: true,
            rollup: 'SUCCESS',
            oid: HEAD
          }
        };
        expect(state(copilot(60), waits)).toEqual({ resolved: true, outcome });
        expect(state(ci, waits)).toEqual({ resolved: true, outcome });
        // Also when nothing else is known about the PR
        expect(state(ci, { 'COD-1': { state: pr } })).toEqual({
          resolved: true,
          outcome
        });
      });

      describe('at', () => {
        // After the parks below, which start a minute or more before NOW
        const T = iso(10).replace(/\.\d+Z$/, 'Z');
        const at = Date.parse(T) / 1000;
        const waitAt = (n: Node, entry: Record<string, unknown>) =>
          stateRaw(n, { 'COD-1': entry }).at;

        it('is the Copilot review time for reviewed', () => {
          expect(waitAt(copilot(60), { reviewed: true, reviewedAt: T })).toBe(
            at
          );
        });

        it('is the request plus 20 minutes for no review, else since plus 20', () => {
          expect(stateRaw(copilot(1800)).at).toBe(NOW - 1800 + 1200);
          expect(stateRaw(copilot(1500), {}, askedAt(1300)).at).toBe(
            NOW - 1300 + 1200
          );
        });

        it('is the newest check time for success and failure', () => {
          expect(
            waitAt(ci, { rollup: 'SUCCESS', oid: HEAD, checkedAt: T })
          ).toBe(at);
          expect(
            waitAt(ci, { rollup: 'FAILURE', oid: HEAD, checkedAt: T })
          ).toBe(at);
        });

        it('is since plus an hour for a timeout', () => {
          expect(
            stateRaw(parkedNode('COD-1', 'agent:working', 'CI', 4000)).at
          ).toBe(Date.parse(`${iso(4000).slice(0, 16)}Z`) / 1000 + 3600);
        });

        it('is the merge or close time', () => {
          expect(waitAt(ci, { state: 'MERGED', mergedAt: T })).toBe(at);
          expect(waitAt(ci, { state: 'CLOSED', closedAt: T })).toBe(at);
        });

        it.each([
          ['reviewed', { reviewed: true }],
          ['unreadable', { reviewed: true, reviewedAt: 'soon' }]
        ])('is null when the time is %s', (_name, entry) => {
          expect(waitAt(copilot(60), entry)).toBeNull();
        });

        it('is null while pending', () => {
          expect(stateRaw(ci).at).toBeNull();
        });

        it("is the park's own time when the review or checks are older", () => {
          const n = copilot(60);
          const since = stateRaw(n, {
            'COD-1': { reviewed: true, reviewedAt: '2026-01-01T00:00:00Z' }
          }).at;
          expect(since).toBe(Date.parse(`${iso(60).slice(0, 16)}Z`) / 1000);
          expect(
            waitAt(ci, {
              rollup: 'SUCCESS',
              oid: HEAD,
              checkedAt: '2026-01-01T00:00:00Z'
            })
          ).toBeGreaterThan(Date.parse('2026-01-01T00:00:00Z') / 1000);
        });
      });

      it('an OPEN PR leaves the checks to decide', () => {
        expect(
          state(copilot(60), { 'COD-1': { state: 'OPEN', reviewed: false } })
        ).toEqual({ resolved: false, outcome: null });
      });

      it('ci: a marker without a commit waits for the timeout', () => {
        const bare = node('COD-1', 'agent:working', {
          description: `x\n**Next:** Waiting: CI · PR #12 · since ${since(60)}\n`
        });
        const waits = { 'COD-1': { rollup: 'SUCCESS', oid: HEAD } };
        expect(state(bare, waits)).toEqual({ resolved: false, outcome: null });
      });

      it('ci: missing entry is pending', () => {
        expect(state(ci)).toEqual({ resolved: false, outcome: null });
      });

      describe('ci on a named commit', () => {
        const onSha = (ago: number) =>
          node('COD-1', 'agent:working', {
            description: `x\n**Next:** Waiting: CI · PR #12 @ abc1234 · since ${since(ago)}\n`
          });

        it.each([
          ['the pushed head', 'abc1234def', 'SUCCESS', true, 'success'],
          ['the pushed head failing', 'abc1234def', 'FAILURE', true, 'failure'],
          ['the commit before it', 'fff0000aaa', 'SUCCESS', false, null],
          ['no head yet', null, 'SUCCESS', false, null]
        ])('%s', (_name, oid, rollup, resolved, outcome) => {
          expect(
            state(onSha(60), { 'COD-1': { reviewed: false, rollup, oid } })
          ).toEqual({ resolved, outcome });
        });

        it('times out after an hour on the commit before it', () => {
          expect(
            state(onSha(3600), {
              'COD-1': { reviewed: false, rollup: 'SUCCESS', oid: 'fff0000' }
            })
          ).toEqual({ resolved: true, outcome: 'timeout' });
        });
      });

      it.each([
        ['no checks', null],
        ['a check that never starts', 'EXPECTED']
      ])('ci: %s times out after an hour', (_name, rollup) => {
        const late = parkedNode('COD-1', 'agent:working', 'CI', 3600);
        expect(state(late, { 'COD-1': { reviewed: false, rollup } })).toEqual({
          resolved: true,
          outcome: 'timeout'
        });
      });
    });

    describe('queue_view', () => {
      const CI = { 'COD-1': { reviewed: false, rollup: 'SUCCESS', oid: HEAD } };

      it('puts resolved waits first, oldest first, as run with its reason', () => {
        const issues = [
          ready('COD-9'),
          node('COD-5', 'agent:working', { description: claimLine(HOUR) }),
          parkedNode('COD-1', 'agent:working', 'ci', 600, {
            description: claimed('ci', 600, 60)
          }),
          parkedNode('COD-2', 'agent:review', 'ci', 1800)
        ];
        const waits = {
          'COD-1': { rollup: 'SUCCESS', oid: HEAD },
          'COD-2': { rollup: 'FAILURE', oid: HEAD }
        };
        const r = view(issues, waits);
        expect(r.next).toEqual([
          {
            ticket: 'COD-2',
            reason: 'parked wait resolved',
            detail: 'failure'
          },
          {
            ticket: 'COD-1',
            reason: 'parked wait resolved',
            detail: 'success'
          },
          { ticket: 'COD-5', reason: 'resume', detail: 'step 2' },
          { ticket: 'COD-9', reason: 'ready', detail: null }
        ]);
        expect(pick(issues, waits)).toMatchObject({
          verdict: 'run',
          ticket: 'COD-2',
          reason: 'parked wait resolved'
        });
        expect(
          line(issues.slice(0, 1).concat(issues.slice(2, 3)), 5, {})
        ).toBeTypeOf('string');
      });

      it('reads the pick as a run line', () => {
        const issues = [parkedNode('COD-1', 'agent:working', 'ci', 60)];
        expect(
          run(
            `attended(${NOW}; 5; {}; ${JSON.stringify(CI)}) | attended_line`,
            issues
          )
        ).toBe('run now: COD-1 parked wait resolved (success)');
      });

      describe('a resolved park another session holds', () => {
        // A parked review ticket claimed by session sess-1, whose CI is green
        const held = (claimAgo: number) => [
          parkedNode('COD-1', 'agent:review', 'ci', 600, {
            description: claimed('ci', 600, claimAgo)
          })
        ];
        const seen = (issues: Node[], session: Record<string, unknown>) =>
          (
            run(
              `queue_view(${NOW}; 5; {}; ${JSON.stringify(session)}; ${JSON.stringify(CI)})`,
              issues
            ) as View
          ).next.map((i) => i.ticket);
        const runnable = (issues: Node[], session: Record<string, unknown>) =>
          (
            run(
              `attended(${NOW}; 5; {}; ${JSON.stringify(CI)}; {}; ${JSON.stringify(session)})`,
              issues
            ) as { runnable: Item[] }
          ).runnable.map((i) => i.ticket);

        it('drops a fresh claim of another session when self is set', () => {
          expect(
            seen(held(60), { self: true, id: 'sess-2', others: [] })
          ).toEqual([]);
        });

        it('keeps it without self, as the scheduler sees it', () => {
          expect(seen(held(60), { id: 'sess-2', others: [] })).toEqual([
            'COD-1'
          ]);
          expect(seen(held(60), { self: false, id: 'sess-2' })).toEqual([
            'COD-1'
          ]);
          expect(seen(held(60), {})).toEqual(['COD-1']);
        });

        it('keeps it for a null session', () => {
          expect(view(held(60), CI).next.map((i) => i.ticket)).toEqual([
            'COD-1'
          ]);
        });

        it('drops an old claim of a live other session in others', () => {
          expect(
            seen(held(3 * HOUR), {
              self: true,
              id: 'sess-2',
              others: ['sess-1-abc']
            })
          ).toEqual([]);
        });

        it('keeps an old claim of a session that is not live', () => {
          expect(
            seen(held(3 * HOUR), {
              self: true,
              id: 'sess-2',
              others: ['sess-9']
            })
          ).toEqual(['COD-1']);
        });

        it('keeps a claim of this session', () => {
          expect(
            seen(held(60), { self: true, id: 'sess-1-abc', others: [] })
          ).toEqual(['COD-1']);
        });

        it('keeps a ticket with no claim', () => {
          expect(
            seen([parkedNode('COD-1', 'agent:review', 'ci', 600)], {
              self: true,
              id: 'sess-2',
              others: []
            })
          ).toEqual(['COD-1']);
        });

        it('leaves runnable to the session: dropped with self, listed without', () => {
          expect(
            runnable(held(60), { self: true, id: 'sess-2', others: [] })
          ).toEqual([]);
          expect(runnable(held(60), { id: 'sess-2' })).toEqual(['COD-1']);
        });
      });

      it('keeps a pending parked working ticket out of next and not running', () => {
        const issues = [
          parkedNode('COD-1', 'agent:working', 'ci', 600, {
            description: claimed('ci', 600, 60)
          })
        ];
        expect(view(issues).next).toEqual([]);
        expect(pick(issues)).toMatchObject({ verdict: 'idle', ticket: null });
      });

      it('keeps a parked working ticket without a claim out of resume', () => {
        const issues = [parkedNode('COD-1', 'agent:working', 'ci', 60)];
        expect(view(issues).next).toEqual([]);
      });

      it('takes over a stale parked ticket once, resolved or not', () => {
        const stale = (id: string) =>
          parkedNode(id, 'agent:working', 'ci', 5 * HOUR, {
            description: claimed('ci', 5 * HOUR, 5 * HOUR)
          });
        const issues = [stale('COD-1'), stale('COD-2')];
        const r = view(issues, { 'COD-1': { rollup: 'SUCCESS', oid: HEAD } });
        expect(r.next).toEqual([
          { ticket: 'COD-1', reason: 'take over', detail: 'claim 5 h old' },
          { ticket: 'COD-2', reason: 'take over', detail: 'claim 5 h old' }
        ]);
      });

      it('does not treat a parked review ticket as review feedback', () => {
        const issues = [parkedNode('COD-1', 'agent:review', 'copilot', 60)];
        const watch = { 'COD-1': { unresolved: 2 } };
        expect(view(issues, {}, 5, watch).next).toEqual([]);
        expect(
          view(issues, { 'COD-1': { reviewed: true } }, 5, watch).next
        ).toEqual([
          {
            ticket: 'COD-1',
            reason: 'parked wait resolved',
            detail: 'reviewed'
          }
        ]);
      });

      it('counts parked working tickets in the limit, parked reviews once', () => {
        const issues = [
          parkedNode('COD-1', 'agent:working', 'ci', 60, {
            description: claimed('ci', 60, 60)
          }),
          parkedNode('COD-2', 'agent:review', 'copilot', 60),
          review('COD-3'),
          ready('COD-9')
        ];
        const r = view(issues, {}, 3, { 'COD-3': { pr: 5 } });
        expect(r.limit).toEqual({ used: 3, max: 3 });
        expect(r.next).toEqual([]);
        expect(r.held.tickets).toEqual(['COD-9']);
        expect(r.held.free).toEqual([
          { action: 'review', ticket: 'COD-2', pr: null },
          { action: 'review', ticket: 'COD-3', pr: 5 },
          { action: 'wait', ticket: 'COD-1', pr: 12 },
          { action: 'limit', value: 4 }
        ]);
      });

      it('ignores parked tickets that are closed or of another label', () => {
        const issues = [
          parkedNode('COD-1', 'agent:review', 'ci', 60, {
            state: { type: 'completed' }
          }),
          parkedNode('COD-2', 'agent:needs-input', 'ci', 60)
        ];
        const r = view(issues, CI);
        expect(r.parked).toEqual([]);
        expect(r.limit.used).toBe(0);
      });

      it('lists parked, oldest first', () => {
        const r = view(
          [
            parkedNode('COD-2', 'agent:review', 'copilot', 300),
            parkedNode('COD-1', 'agent:working', 'ci', 900)
          ],
          {
            'COD-1': { rollup: 'PENDING', oid: HEAD },
            'COD-2': { reviewed: true }
          }
        );
        expect(r.parked).toEqual([
          {
            ticket: 'COD-1',
            wait: 'ci',
            pr: 12,
            holder: null,
            since: '2026-10-11T11:45:00Z',
            resolved: false,
            outcome: null
          },
          {
            ticket: 'COD-2',
            wait: 'copilot',
            pr: 12,
            holder: null,
            since: '2026-10-11T11:55:00Z',
            resolved: true,
            outcome: 'reviewed',
            copilot: 'none',
            copilotAsked: null
          }
        ]);
      });

      it('names the claim holder of a parked ticket, null without a claim', () => {
        const r = view([
          parkedNode('COD-1', 'agent:working', 'ci', 900, {
            description: claimed('ci', 900, 60)
          }),
          parkedNode('COD-2', 'agent:working', 'ci', 300)
        ]);
        expect(r.parked.map((p) => [p['ticket'], p['holder']])).toEqual([
          ['COD-1', 'sess-1'],
          ['COD-2', null]
        ]);
      });

      it('shows a parked copilot entry the watch state and the request', () => {
        const asked = { at: iso(300), ok: true, why: null };
        const r = view(
          [parkedNode('COD-1', 'agent:review', 'copilot', 1800)],
          {},
          5,
          {
            'COD-1': { pr: 12, copilot: 'requested', copilotAsked: asked }
          }
        );
        expect(r.parked).toEqual([
          {
            ticket: 'COD-1',
            wait: 'copilot',
            pr: 12,
            holder: null,
            since: '2026-10-11T11:30:00Z',
            resolved: false,
            outcome: null,
            copilot: 'requested',
            copilotAsked: asked
          }
        ]);
      });

      it('counts the copilot timeout from the request', () => {
        const issues = [parkedNode('COD-1', 'agent:review', 'copilot', 1800)];
        const entry = (ago: number) => ({
          'COD-1': {
            pr: 12,
            copilot: 'requested',
            copilotAsked: { at: iso(ago), ok: true, why: null }
          }
        });
        expect(view(issues, {}, 5, entry(300)).parked[0]).toMatchObject({
          resolved: false,
          outcome: null
        });
        expect(view(issues, {}, 5, entry(1200)).parked[0]).toMatchObject({
          resolved: true,
          outcome: 'no review'
        });
      });

      it('leaves copilot and the request null for another PR', () => {
        const issues = [parkedNode('COD-1', 'agent:review', 'copilot', 60)];
        expect(
          view(issues, {}, 5, {
            'COD-1': {
              pr: 11,
              copilot: 'reviewed',
              copilotAsked: { at: iso(30), ok: true, why: null }
            }
          }).parked[0]
        ).toMatchObject({ copilot: null, copilotAsked: null });
      });

      it('reads a PR the watch has not read yet as no Copilot', () => {
        const issues = [parkedNode('COD-1', 'agent:review', 'copilot', 60)];
        const none = { copilot: 'none', copilotAsked: null };
        expect(view(issues).parked[0]).toMatchObject(none);
        expect(
          view(issues, {}, 5, { 'COD-1': { state: 'open' } }).parked[0]
        ).toMatchObject(none);
      });

      it('keeps a ci entry free of the copilot fields', () => {
        const r = view(
          [parkedNode('COD-1', 'agent:working', 'ci', 60)],
          {},
          5,
          { 'COD-1': { pr: 12, copilot: 'none' } }
        );
        expect(r.parked[0]).not.toHaveProperty('copilot');
        expect(r.parked[0]).not.toHaveProperty('copilotAsked');
      });

      it('keeps the older arities working', () => {
        const issues = [review('COD-1')];
        expect(run(`queue_view(${NOW}; 5; {}; null)`, issues)).toMatchObject({
          limit: { used: 1, max: 5 },
          parked: []
        });
        expect(run(`attended(${NOW}; 5; {})`, issues)).toMatchObject({
          verdict: 'idle',
          used: 1
        });
      });
    });
  });

  describe('a dead holder (COD-1053)', () => {
    type Item = {
      ticket: string;
      reason: string;
      detail: string | null;
      here?: boolean;
    };
    const HOLDER = 'dead1234';
    const WAITS = {
      'COD-1': { reviewed: false, rollup: 'SUCCESS', oid: 'abc1234def' }
    };
    const working = (claimAgo: number, extra = '') =>
      node('COD-1', 'agent:working', {
        description: claimLine(claimAgo, '`/w`', HOLDER) + extra
      });
    // Parked on CI, claimed by HOLDER, the wait resolved by WAITS
    const parked = () =>
      node('COD-1', 'agent:working', {
        description: `${claimLine(600, '`/w`', HOLDER).replace(/\*\*Next:\*\*.*\n/, '')}**Next:** Waiting: CI · PR #12 @ abc1234 · since ${iso(600).slice(0, 16)}Z\n`
      });
    const next = (
      issues: Node[],
      session: unknown,
      waits: Record<string, unknown> = {}
    ) =>
      (
        run(
          `queue_view(${NOW}; 5; {}; ${JSON.stringify(session)}; ${JSON.stringify(waits)})`,
          issues
        ) as { next: Item[] }
      ).next;
    const ended = (local: boolean) => ({ ended: [{ id: HOLDER, local }] });
    const live = (over: Record<string, unknown> = {}) => ({
      state: 'alive',
      detail: 'working',
      id: 'sess-2',
      ...over
    });

    describe('queue_view', () => {
      it('takes over a fresh claim whose holder ended', () => {
        expect(next([working(600)], live(ended(false)))).toEqual([
          {
            ticket: 'COD-1',
            reason: 'take over',
            detail: 'claim holder ended'
          }
        ]);
      });

      it('marks the take over here when this host saw the holder die', () => {
        expect(next([working(600)], live(ended(true)))).toEqual([
          {
            ticket: 'COD-1',
            reason: 'take over',
            detail: 'claim holder ended',
            here: true
          }
        ]);
      });

      it('resumes while a live session carries the holder id', () => {
        expect(
          next(
            [working(600)],
            live({ ...ended(true), sessions: [{ id: `${HOLDER}-live` }] })
          ).map((i) => i.reason)
        ).toEqual(['resume']);
      });

      it('resumes while the holder was never seen ended, until 2 h', () => {
        expect(next([working(600)], live()).map((i) => i.reason)).toEqual([
          'resume'
        ]);
        expect(
          next(
            [working(600)],
            live({ ended: [{ id: 'other', local: true }] })
          ).map((i) => i.reason)
        ).toEqual(['resume']);
        expect(next([working(3 * HOUR)], live()).map((i) => i.reason)).toEqual([
          'take over'
        ]);
      });

      it('leaves a parked ticket parked while its wait is open', () => {
        const r = next([parked()], live(ended(true)));
        expect(r.map((i) => i.reason)).not.toContain('take over');
        expect(r.map((i) => i.reason)).not.toContain('parked wait resolved');
      });

      it('reads a resolved wait as parked wait resolved, here when seen here', () => {
        expect(next([parked()], live(ended(false)), WAITS)).toEqual([
          {
            ticket: 'COD-1',
            reason: 'parked wait resolved',
            detail: 'success'
          }
        ]);
        expect(next([parked()], live(ended(true)), WAITS)).toEqual([
          {
            ticket: 'COD-1',
            reason: 'parked wait resolved',
            detail: 'success',
            here: true
          }
        ]);
      });

      it('carries when the wait resolved as since, only when it is known', () => {
        const timed = {
          'COD-1': { ...WAITS['COD-1'], checkedAt: '2026-10-11T11:55:00Z' }
        };
        expect(next([parked()], live(ended(false)), timed)).toEqual([
          {
            ticket: 'COD-1',
            reason: 'parked wait resolved',
            detail: 'success',
            since: '2026-10-11T11:55:00Z'
          }
        ]);
        const view = run(
          `queue_view(${NOW}; 5; {}; ${JSON.stringify(live(ended(false)))}; ${JSON.stringify(timed)})`,
          [parked()]
        ) as { parked: Array<Record<string, unknown>> };
        expect(view.parked[0]).toMatchObject({
          resolved: true,
          resolvedAt: '2026-10-11T11:55:00Z'
        });
        const bare = run(
          `queue_view(${NOW}; 5; {}; ${JSON.stringify(live(ended(false)))}; ${JSON.stringify(WAITS)})`,
          [parked()]
        ) as { parked: Array<Record<string, unknown>> };
        expect(bare.parked[0]).not.toHaveProperty('resolvedAt');
      });
    });

    describe('a session of wait.sh', () => {
      const self = (over: Record<string, unknown> = {}) => ({
        state: 'alive',
        detail: 'polling',
        id: 'sess-2',
        self: true,
        others: [] as string[],
        ...over
      });
      const reasons = (issues: Node[], session: unknown) =>
        next(issues, session, WAITS).map((i) => `${i.ticket} ${i.reason}`);

      it('is offered a resolved park whose holder ended', () => {
        expect(reasons([parked()], self(ended(false)))).toEqual([
          'COD-1 parked wait resolved'
        ]);
      });

      it('is not offered it while a live other session holds it', () => {
        expect(reasons([parked()], self({ others: [HOLDER] }))).toEqual([]);
        expect(
          reasons([parked()], self({ ...ended(false), others: [HOLDER] }))
        ).toEqual([]);
      });

      it('is not offered it without the ended entry, a fresh claim being held', () => {
        expect(reasons([parked()], self())).toEqual([]);
      });
    });

    describe('launch', () => {
      const guards = (session: unknown) => ({
        session,
        locked: false,
        last: null
      });
      const polling = { state: 'alive', detail: 'polling' };
      const launch = (top: Record<string, unknown>, g: unknown) =>
        run(`launch(${JSON.stringify(g)})`, {
          verdict: 'run',
          ticket: 'COD-1',
          reason: 'parked wait resolved',
          detail: 'success',
          runnable: [
            {
              ticket: 'COD-1',
              reason: 'parked wait resolved',
              detail: 'success',
              ...top
            }
          ]
        }) as { action: string; key: string | null; reason: string | null };

      it('launches a here item while a session polls', () => {
        expect(launch({ here: true }, guards(polling))).toMatchObject({
          action: 'launch',
          key: 'COD-1 parked wait resolved'
        });
      });

      it('leaves the polling session its own pick, whatever time the item carries', () => {
        expect(
          launch({ since: '2026-10-11T11:55:00Z' }, guards(polling))
        ).toMatchObject({ action: 'skip', reason: 'a session is alive' });
      });

      it('leaves an item without here to the polling session', () => {
        expect(launch({}, guards(polling))).toMatchObject({
          action: 'skip',
          reason: 'a session is alive'
        });
      });

      it('leaves a here item to a session polling on this host, which sees the same file', () => {
        expect(
          launch({ here: true }, guards({ ...polling, pollingHere: true }))
        ).toMatchObject({ action: 'skip', reason: 'a session is alive' });
      });

      describe('a here item behind the top pick', () => {
        const behind = (g: unknown) =>
          run(`launch(${JSON.stringify(g)})`, {
            verdict: 'run',
            ticket: 'COD-2',
            reason: 'parked wait resolved',
            detail: 'success',
            runnable: [
              {
                ticket: 'COD-2',
                reason: 'parked wait resolved',
                detail: 'success'
              },
              {
                ticket: 'COD-1',
                reason: 'parked wait resolved',
                detail: 'success',
                here: true
              }
            ]
          }) as { action: string; key: string | null; reason: string | null };

        it('is left to a session polling on this host', () => {
          expect(
            behind(guards({ ...polling, pollingHere: true }))
          ).toMatchObject({ action: 'skip', reason: 'a session is alive' });
        });

        it('is launched when the polling session is elsewhere', () => {
          expect(behind(guards(polling))).toMatchObject({
            action: 'launch',
            key: 'COD-1 parked wait resolved'
          });
        });
      });
    });

    // One taker per ticket, from the NUC's and the Mac's own view of the same claim
    describe('end to end', () => {
      const file = (over: Record<string, unknown>) => ({
        kind: 'attended',
        lastSeen: iso(30),
        startedAt: iso(HOUR),
        ...over
      });
      const sessionState = (files: unknown[]) =>
        run(`session_state(${NOW})`, files) as Record<string, unknown>;
      // What the scheduler would do with the pick, given its own session view
      const scheduler = (issues: Node[], session: Record<string, unknown>) => {
        const pick = run(
          `attended(${NOW}; 5; {}; ${JSON.stringify(WAITS)}; {}; ${JSON.stringify(session)})`,
          issues
        );
        return run(
          `launch(${JSON.stringify({
            session: { state: session['state'], detail: session['detail'] },
            locked: false,
            last: null
          })})`,
          pick
        ) as { action: string; key: string | null };
      };
      // What the Mac's wait.sh --runnable / --now would offer its own session
      const mac = (issues: Node[], session: Record<string, unknown>) =>
        next(issues, session, WAITS).map((i) => `${i.ticket} ${i.reason}`);
      const macSelf = {
        state: 'alive',
        detail: 'polling',
        id: 'mac-sess',
        self: true,
        others: [] as string[]
      };
      const macFile = file({
        id: 'mac-sess',
        host: 'mac',
        state: 'polling',
        pidAlive: null,
        watcherAlive: null
      });

      it('a killed local session is taken over by the NUC, not by the polling Mac', () => {
        // The NUC marked its own implement file ended and checked its pid (pidAlive false)
        const nuc = sessionState([
          file({
            id: HOLDER,
            kind: 'implement',
            state: 'ended',
            detail: 'process gone',
            pidAlive: false,
            watcherAlive: false
          }),
          { ...macFile, watcherAlive: true }
        ]);
        expect(nuc['ended']).toEqual([{ id: HOLDER, local: true }]);
        expect(scheduler([parked()], nuc)).toMatchObject({
          action: 'launch',
          key: 'COD-1 parked wait resolved'
        });
        // The ended file is not mirrored to the Mac, so its view still holds the ticket
        expect(mac([parked()], macSelf)).toEqual([]);
      });

      it('a dead Mac session is taken over by the Mac, not by the NUC', () => {
        const nuc = sessionState([
          file({
            id: HOLDER,
            host: 'mac',
            state: 'ended',
            detail: 'process gone',
            pidAlive: null,
            watcherAlive: null
          }),
          { ...macFile, watcherAlive: null }
        ]);
        expect(nuc['ended']).toEqual([{ id: HOLDER, local: false }]);
        expect(scheduler([parked()], nuc)).toMatchObject({ action: 'skip' });
        // wait.sh on the Mac reads the ended file as non-local
        expect(mac([parked()], { ...macSelf, ...ended(false) })).toEqual([
          'COD-1 parked wait resolved'
        ]);
      });
    });
  });

  // COD-1099: a launch for a ticket another session claimed under 2 h ago would only end `not tried`
  describe('a fresh claim holds the launch', () => {
    type Pick = {
      runnable: Array<{ ticket: string; reason: string; heldBy?: string }>;
    };
    const answered = (id: string, description: string | null) =>
      node(id, 'agent:needs-input', {
        description,
        comments: {
          nodes: [
            { body: '**Agent: question**', createdAt: '2026-10-01T00:00:00Z' },
            { body: 'yes', createdAt: '2026-10-02T00:00:00Z' }
          ]
        }
      });
    const claimed = (id: string, ago: number, holder = 'mac-sess') =>
      answered(id, claimLine(ago, '`/w`', holder));
    const none = { state: 'none' };
    const pick = (issues: Node[], session: unknown = none) =>
      run(
        `attended(${NOW}; 5; {}; {}; {}; ${JSON.stringify(session)})`,
        issues
      ) as Pick;
    const launch = (issues: Node[], session: Record<string, unknown> = none) =>
      run(
        `launch(${JSON.stringify({
          session: { state: session['state'], detail: session['detail'] },
          locked: false,
          last: null
        })})`,
        pick(issues, session)
      ) as { action: string; key: string | null; reason: string | null };

    it('marks the item, and keeps it runnable for wait.sh --runnable', () => {
      expect(pick([claimed('COD-1', 600)]).runnable).toEqual([
        expect.objectContaining({
          ticket: 'COD-1',
          reason: 'answered',
          heldBy: 'mac-sess'
        })
      ]);
    });

    it('skips the launch and names the holder', () => {
      expect(launch([claimed('COD-1', 600)])).toMatchObject({
        action: 'skip',
        key: null,
        reason: 'COD-1 answered held by session mac-sess'
      });
    });

    it('launches once the claim is 2 h old', () => {
      expect(pick([claimed('COD-1', 2 * HOUR)]).runnable[0]).not.toHaveProperty(
        'heldBy'
      );
      expect(launch([claimed('COD-1', 2 * HOUR)])).toMatchObject({
        action: 'launch',
        key: 'COD-1 answered'
      });
    });

    it('launches when the holder is known dead', () => {
      const session = {
        state: 'none',
        ended: [{ id: 'mac-sess', local: false }]
      };
      expect(launch([claimed('COD-1', 600)], session)).toMatchObject({
        action: 'launch',
        key: 'COD-1 answered'
      });
    });

    it('launches an item with no claim line', () => {
      expect(launch([answered('COD-1', null)])).toMatchObject({
        action: 'launch',
        key: 'COD-1 answered'
      });
    });

    it('leaves the live session its own ticket, held or not', () => {
      const session = {
        state: 'alive',
        detail: 'polling',
        id: 'mac-sess-full-id',
        ticket: 'COD-1'
      };
      expect(pick([claimed('COD-1', 600)], session).runnable).toEqual([]);
    });

    it('launches an unheld item behind a held one', () => {
      expect(
        launch([claimed('COD-1', 600), claimed('COD-2', 3 * HOUR)])
      ).toMatchObject({ action: 'launch', key: 'COD-2 answered' });
    });

    it('leaves a held top pick to the polling session, the mark aside', () => {
      const polling = { state: 'alive', detail: 'polling', id: 'other' };
      expect(launch([claimed('COD-1', 600)], polling)).toMatchObject({
        action: 'skip',
        reason: 'a session is alive'
      });
      expect(
        launch([claimed('COD-1', 600), claimed('COD-2', 3 * HOUR)], polling)
      ).toMatchObject({ action: 'launch', key: 'COD-2 answered' });
    });
  });

  describe('queue_view', () => {
    type Item = { ticket: string; reason: string; detail: string | null };
    type View = {
      at: string;
      limit: { used: number; max: number };
      session: unknown;
      next: Item[];
      held: {
        tickets: string[];
        free: Array<Record<string, unknown>>;
      };
      blocked: Array<{ ticket: string; blockers: string[] }>;
      table: {
        before: Array<{ ticket: string; kind: string }>;
        after: Array<Record<string, unknown>>;
        label: Array<{ ticket: string; parent: string; blockers: string[] }>;
      };
    };
    const view = (
      issues: Node[],
      limit = 5,
      watch: Record<string, unknown> = {},
      session: unknown = null
    ) =>
      run(
        `queue_view(${NOW}; ${limit}; ${JSON.stringify(watch)}; ${JSON.stringify(session)})`,
        issues
      ) as View;
    const human = [{ body: 'yes', createdAt: '2026-10-01T00:00:00Z' }];
    const agent = (body: string) => [
      { body, createdAt: '2026-10-01T00:00:00Z' }
    ];
    const needsInput = (id: string, comments: Comment[]) =>
      node(id, 'agent:needs-input', { comments: { nodes: comments } });
    const done = (id: string) =>
      review(id, {
        state: { type: 'completed' },
        completedAt: iso(DAY),
        comments: { nodes: [prReady()] }
      });

    it('carries at, limit and session', () => {
      const session = { state: 'alive', detail: 'working', id: 's1' };
      const r = view([review('COD-1'), review('COD-2')], 4, {}, session);
      expect(r.at).toBe('2026-10-11T12:00:00Z');
      expect(r.limit).toEqual({ used: 2, max: 4 });
      expect(r.session).toEqual(session);
      expect(view([]).session).toBeNull();
    });

    describe('sessions and waitsFor', () => {
      const implement = {
        id: 'impl',
        host: 'agent-host',
        kind: 'implement',
        ticket: 'COD-996',
        startedAt: '2026-10-11T11:30:00Z',
        lastSeen: '2026-10-11T11:59:00Z',
        state: 'working'
      };
      const attended = {
        ...implement,
        id: 'mac',
        host: 'macbook',
        kind: 'attended',
        ticket: 'COD-20'
      };
      const live = (sessions: unknown[]) => ({
        state: 'alive',
        detail: 'working',
        id: 'impl',
        ticket: 'COD-996',
        tickets: (sessions as { ticket: string | null }[])
          .map((s) => s.ticket)
          .filter(Boolean),
        lastSeen: '2026-10-11T11:59:00Z',
        sessions
      });
      type Waits = Item & { waitsFor: unknown };

      it('lists the sessions beside session, which keeps its old shape', () => {
        const r = view([], 5, {}, live([implement])) as View & {
          sessions: unknown;
        };
        expect(r.sessions).toEqual([implement]);
        expect(r.session).not.toHaveProperty('sessions');
        expect((view([]) as View & { sessions: unknown }).sessions).toEqual([]);
      });

      // COD-1004: "COD-978 answered" as next also says COD-996's session on agent-host goes first
      it('an item waits for the live implement session, never for its own', () => {
        const r = view(
          [
            needsInput('COD-978', human),
            node('COD-996', 'agent:working', { description: claimLine(HOUR) })
          ],
          5,
          {},
          live([implement])
        );
        const next = r.next as Waits[];
        expect(next.find((i) => i.ticket === 'COD-978')?.waitsFor).toEqual({
          kind: 'session',
          host: 'agent-host',
          ticket: 'COD-996'
        });
        expect(next.find((i) => i.ticket === 'COD-996')?.waitsFor).toBeNull();
      });

      it('a ready item waits for nothing: a plan-only run plans it beside the session', () => {
        const r = view(
          [node('COD-9', 'agent:ready')],
          5,
          {},
          live([implement])
        );
        const item = (r.next as Waits[]).find((i) => i.ticket === 'COD-9');
        expect(item?.reason).toBe('ready');
        expect(item?.waitsFor).toBeNull();
      });

      it('a blocked ready ticket waits for its blocker, not for the session', () => {
        const blocked = node('COD-9', 'agent:ready', {
          inverseRelations: {
            nodes: [
              {
                type: 'blocks',
                issue: { identifier: 'COD-8', state: { type: 'started' } }
              }
            ]
          }
        });
        const r = view([blocked], 5, {}, live([implement]));
        expect(r.next).toEqual([
          {
            ticket: 'COD-9',
            reason: 'ready',
            detail: null,
            waitsFor: { kind: 'blocker', tickets: ['COD-8'] }
          }
        ]);
      });

      it('a blocked approved plan waits for its blocker and is not runnable', () => {
        const blocked = node('COD-9', 'agent:planned', {
          description:
            '| Step | What | Status |\n| -- | -- | -- |\n| 1 | a | Planned |\n',
          history: {
            nodes: [
              {
                createdAt: '2026-10-01T00:00:00Z',
                actor: { id: PERSON_ID, app: false },
                addedLabels: [{ name: 'agent:planned' }]
              }
            ]
          },
          inverseRelations: {
            nodes: [
              {
                type: 'blocks',
                issue: { identifier: 'COD-8', state: { type: 'started' } }
              }
            ]
          }
        });
        const r = view([blocked], 5, {}, live([implement]));
        expect(r.next).toEqual([
          {
            ticket: 'COD-9',
            reason: 'plan approved',
            detail: null,
            waitsFor: { kind: 'blocker', tickets: ['COD-8'] }
          }
        ]);
        const pick = run(
          `attended(${NOW}; 5; {}; {}; {}; ${JSON.stringify(live([implement]))}) | .runnable`,
          [blocked]
        );
        expect(pick).toEqual([]);
      });

      it('a session file without a state lists as alive', () => {
        const { state: _, ...bare } = implement;
        const r = run(`session_state(${NOW})`, [
          { ...bare, pidAlive: null, lockHeld: true, watcherAlive: null }
        ]) as { sessions: { state: string }[] };
        expect(r.sessions[0].state).toBe('alive');
      });

      it('an attended session holds nothing back', () => {
        const r = view([needsInput('COD-978', human)], 5, {}, live([attended]));
        expect((r.next as Waits[])[0]).not.toHaveProperty('waitsFor');
      });

      it('runnable items carry no waitsFor and their ticket updatedAt as stamp', () => {
        const pick = run(
          `attended(${NOW}; 5; {}; {}; {}; ${JSON.stringify(live([implement]))})`,
          [
            {
              ...needsInput('COD-978', human),
              updatedAt: '2026-12-07T23:00:00.000Z'
            }
          ]
        ) as { runnable: unknown[] };
        expect(pick.runnable).toEqual([
          {
            ticket: 'COD-978',
            reason: 'answered',
            detail: null,
            stamp: '2026-12-07T23:00:00.000Z'
          }
        ]);
      });
    });

    it('orders next by what the skill takes first', () => {
      const r = view(
        [
          ready('COD-16'),
          review('COD-15'),
          needsInput('COD-14', human),
          node('COD-13', 'agent:working', { description: claimLine(5 * HOUR) }),
          node('COD-12', 'agent:working'),
          node('COD-10', 'agent:working', { description: claimLine(HOUR) }),
          node('COD-11', 'agent:working', {
            description: claimLine(HOUR / 2).replace('step 2', 'step 3')
          })
        ],
        5,
        { 'COD-15': { unresolved: 1 } }
      );
      expect(r.next).toEqual([
        { ticket: 'COD-11', reason: 'resume', detail: 'step 3' },
        { ticket: 'COD-10', reason: 'resume', detail: 'step 2' },
        { ticket: 'COD-12', reason: 'resume', detail: 'no claim line' },
        { ticket: 'COD-13', reason: 'take over', detail: 'claim 5 h old' },
        { ticket: 'COD-14', reason: 'answered', detail: null },
        { ticket: 'COD-15', reason: 'review feedback', detail: null },
        { ticket: 'COD-16', reason: 'ready', detail: null }
      ]);
    });

    describe('unclaimed working tickets', () => {
      const unclaimed = (updatedAgo: number | null) =>
        node('COD-5', 'agent:working', {
          ...(updatedAgo === null ? {} : { updatedAt: iso(updatedAgo) })
        });

      it('is taken over after 30 minutes without a session', () => {
        expect(view([unclaimed(45 * 60)]).next).toEqual([
          {
            ticket: 'COD-5',
            reason: 'take over',
            detail: 'no claim line, 45 min'
          }
        ]);
      });

      it('stays a resume when the live session holds the ticket', () => {
        const session = { state: 'alive', id: 's1', ticket: 'COD-5' };
        expect(view([unclaimed(45 * 60)], 5, {}, session).next).toEqual([
          { ticket: 'COD-5', reason: 'resume', detail: 'no claim line' }
        ]);
      });

      it('stays a resume when the session tickets name it', () => {
        const session = {
          state: 'alive',
          id: 's1',
          ticket: 'COD-7',
          tickets: ['COD-5', 'COD-7']
        };
        expect(view([unclaimed(45 * 60)], 5, {}, session).next).toEqual([
          { ticket: 'COD-5', reason: 'resume', detail: 'no claim line' }
        ]);
      });

      it.each([
        ['updated 10 minutes ago', 10 * 60],
        ['without updatedAt', null]
      ])('stays a resume %s', (_name, ago) => {
        expect(view([unclaimed(ago)]).next).toEqual([
          { ticket: 'COD-5', reason: 'resume', detail: 'no claim line' }
        ]);
      });

      it('lists stale claims before stale unclaimed tickets', () => {
        const r = view([
          unclaimed(45 * 60),
          node('COD-6', 'agent:working', { description: claimLine(5 * HOUR) })
        ]);
        expect(r.next.map((i) => i.ticket)).toEqual(['COD-6', 'COD-5']);
      });
    });

    it('holders maps claimed tickets to their claim ids', () => {
      const r = view([
        node('COD-1', 'agent:working', { description: claimLine(HOUR) }),
        node('COD-2', 'agent:review', {
          description: claimLine(DAY, '`/w`', 'sess-2')
        }),
        node('COD-3', 'agent:working'),
        ready('COD-4')
      ]) as unknown as { holders: Record<string, string> };
      expect(r.holders).toEqual({ 'COD-1': 'sess-1', 'COD-2': 'sess-2' });
    });

    it('holds ready tickets when the limit is full', () => {
      const r = view(
        [review('COD-1'), review('COD-2'), ready('COD-9'), ready('COD-8')],
        2,
        { 'COD-1': { pr: 5 } }
      );
      expect(r.next).toEqual([]);
      expect(r.held.tickets).toEqual(['COD-9', 'COD-8']);
      expect(r.held.free).toEqual([
        { action: 'review', ticket: 'COD-1', pr: 5 },
        { action: 'review', ticket: 'COD-2', pr: null },
        { action: 'limit', value: 3 }
      ]);
    });

    it('holds nothing when the limit is not full', () => {
      const r = view([review('COD-1'), ready('COD-9')], 2);
      expect(r.next.map((n) => n.ticket)).toEqual(['COD-9']);
      expect(r.held).toEqual({ tickets: [], free: [] });
    });

    it('frees nothing when the limit is full without a ready ticket', () => {
      const r = view([review('COD-1'), review('COD-2')], 2);
      expect(r.held).toEqual({ tickets: [], free: [] });
    });

    it('lists unanswered input as plan or question, not answered ones', () => {
      const r = view([
        needsInput('COD-1', agent('**Agent: plan ready**\n\nPlan')),
        needsInput('COD-2', agent('**Agent: question**\n\nWhich?')),
        needsInput('COD-3', human)
      ]);
      expect(r.table.before).toEqual([
        { ticket: 'COD-1', kind: 'plan' },
        { ticket: 'COD-2', kind: 'question' }
      ]);
    });

    it('reads a plan ready comment by the app user as a plan', () => {
      const r = view([
        needsInput('COD-1', [
          {
            body: '**Agent: plan ready**\n\nPlan',
            createdAt: '2026-11-11T00:00:00Z',
            user: { id: APP_ID, app: true }
          }
        ])
      ]);
      expect(r.table.before).toEqual([{ ticket: 'COD-1', kind: 'plan' }]);
    });

    it('lists open reviews, then hand-off tickets with unticked items', () => {
      const r = view([done('COD-3'), review('COD-2')], 5, {
        'COD-2': { pr: 7 }
      });
      expect(r.table.after).toEqual([
        {
          ticket: 'COD-2',
          kind: 'pr',
          pr: 7,
          held: null,
          approved: false,
          reviewRequired: false,
          reviewPaths: null,
          before: []
        },
        { ticket: 'COD-3', kind: 'handoffs', items: ['check'] }
      ]);
    });

    it('carries the open before-the-merge items on a pr row', () => {
      const r = view([
        review('COD-2', {
          comments: {
            nodes: [
              {
                body: `**Agent: PR ready**: ${PR}/1\n\nBefore the merge, Håkan:\n- [ ] set the secret\n- [x] ticked one\n- [ ] ~~gone~~ dropped: not needed`,
                createdAt: '2026-09-01T00:00:00Z'
              }
            ]
          }
        })
      ]);
      expect(r.table.after).toMatchObject([
        { ticket: 'COD-2', kind: 'pr', before: ['set the secret'] }
      ]);
    });

    it('carries the merge verdict on a pr row as held', () => {
      const r = view([review('COD-2')], 5, {
        'COD-2': { pr: 7, mergeWhy: "the ruleset requires Håkan's review" }
      });
      expect(r.table.after).toEqual([
        {
          ticket: 'COD-2',
          kind: 'pr',
          pr: 7,
          held: "the ruleset requires Håkan's review",
          approved: false,
          reviewRequired: false,
          reviewPaths: null,
          before: []
        }
      ]);
    });

    it('carries the approval and the paths needing review on a pr row', () => {
      const r = view(
        [
          review('COD-2'),
          review('COD-4'),
          review('COD-6'),
          review('COD-8'),
          review('COD-10')
        ],
        5,
        {
          'COD-2': { pr: 7, review: 'APPROVED', mergeWhy: 'a hold' },
          'COD-4': {
            pr: 8,
            review: 'REVIEW_REQUIRED',
            reviewNeeded: true,
            mergeWhy: 'checks pending',
            mergeTransient: true,
            reviewPaths: ['apps/agent-host/x.sh']
          },
          // Approved, but the hold settles by itself or nothing holds: no Merge to press yet
          'COD-6': {
            pr: 9,
            review: 'APPROVED',
            mergeWhy: 'checks pending',
            mergeTransient: true
          },
          'COD-8': { pr: 10, review: 'APPROVED', mergeWhy: null },
          // The decision alone no longer says it: reviewNeeded does
          'COD-10': { pr: 11, review: 'REVIEW_REQUIRED', mergeWhy: 'a hold' }
        }
      );
      expect(
        (
          r.table.after as {
            approved: boolean;
            reviewRequired: boolean;
            reviewPaths: unknown;
          }[]
        ).map((x) => [x.approved, x.reviewRequired, x.reviewPaths])
      ).toEqual([
        [true, false, null],
        [false, true, ['apps/agent-host/x.sh']],
        [false, false, null],
        [false, false, null],
        [false, false, null]
      ]);
    });

    it('does not list a completed review whose unticked items are struck', () => {
      const struck = {
        body: `**Agent: PR ready**: ${PR}/1\n\nHand-off checklist:\n- [ ] ~~gone~~ dropped: CI covers it`,
        createdAt: '2026-09-01T00:00:00Z'
      };
      const r = view([
        node('COD-3', 'agent:review', {
          state: { type: 'completed' },
          completedAt: iso(DAY),
          comments: { nodes: [struck] }
        })
      ]);
      expect(r.table.after).toEqual([]);
    });

    it('ignores tickets of other repos', () => {
      const other = (label: string, repo: string, over = {}) =>
        node('COD-1', label, {
          labels: { nodes: [{ name: label }, { name: repo }] },
          ...over
        });
      const r = view([
        other('agent:ready', 'nx-plugins'),
        other('agent:review', 'enjinex'),
        other('agent:needs-input', 'enjinex', {
          comments: { nodes: human }
        })
      ]);
      expect(r.next).toEqual([]);
      expect(r.limit.used).toBe(0);
      expect(r.table).toEqual({ before: [], after: [], label: [] });
    });

    describe('answered plan held by a blocker', () => {
      const rel = (id: string, state: string) => ({
        type: 'blocks',
        issue: { identifier: id, state: { type: state } }
      });
      const answered = (relations: unknown[], description: string | null) =>
        node('COD-702', 'agent:needs-input', {
          comments: { nodes: human },
          description,
          inverseRelations: { nodes: relations }
        });
      const table = (status: string) =>
        `| Step | What | Status |\n| --- | --- | --- |\n| 1 | a | ${status} |\n| 2 | b | Planned |\n`;
      const planned = table('Planned');

      it('stays in blocked, not in next, beside a ready ticket', () => {
        const r = view([
          answered([rel('COD-701', 'started')], planned),
          ready('COD-9')
        ]);
        expect(r.next.map((n) => n.ticket)).toEqual(['COD-9']);
        expect(r.blocked.map((b) => b.ticket)).toEqual(['COD-702']);
      });

      it('is held, listing only the open blockers', () => {
        const r = view([
          answered(
            [rel('COD-701', 'started'), rel('COD-690', 'completed')],
            planned
          )
        ]);
        expect(r.next).toEqual([]);
        expect(r.blocked).toEqual([
          { ticket: 'COD-702', blockers: ['COD-701'] }
        ]);
        expect(r.table.before).toEqual([]);
      });

      it.each(['completed', 'canceled', 'duplicate'])(
        'is released when the last blocker is %s',
        (state) => {
          const r = view([answered([rel('COD-701', state)], planned)]);
          expect(r.next).toEqual([
            { ticket: 'COD-702', reason: 'answered', detail: null }
          ]);
          expect(r.blocked).toEqual([]);
        }
      );

      it.each(['Done, abc123', 'Waiting on review', 'In progress', 'Failed'])(
        'resumes while blocked once a step is "%s"',
        (status) => {
          const r = view([
            answered([rel('COD-701', 'started')], table(status))
          ]);
          expect(r.next.map((n) => n.reason)).toEqual(['answered']);
          expect(r.blocked).toEqual([]);
        }
      );

      // An answer to a question asked while planning finishes the plan
      it.each([null, '## Report\n\nNo plan yet.'])(
        'resumes while blocked without a Status table (%s)',
        (description) => {
          const r = view([answered([rel('COD-701', 'started')], description)]);
          expect(r.next.map((n) => n.reason)).toEqual(['answered']);
          expect(r.blocked).toEqual([]);
        }
      );

      it('reads only the Status table, not other tables', () => {
        const report =
          '## Report\n\n| Item | Owner | State |\n| -- | -- | -- |\n| a | b | Done |\n\n## Plan\n\n';
        const r = view([
          answered([rel('COD-701', 'started')], report + planned)
        ]);
        expect(r.next).toEqual([]);
        expect(r.blocked).toEqual([
          { ticket: 'COD-702', blockers: ['COD-701'] }
        ]);
      });

      it('names a blocker it cannot read "unknown"', () => {
        const r = view([answered([{ type: 'blocks', issue: null }], planned)]);
        expect(r.blocked).toEqual([
          { ticket: 'COD-702', blockers: ['unknown'] }
        ]);
      });

      it('does not change the limit', () => {
        const r = view(
          [review('COD-1'), answered([rel('COD-701', 'started')], planned)],
          5
        );
        expect(r.limit.used).toBe(1);
      });

      it('leaves attended idle with nothing waiting', () => {
        const r = attended([answered([rel('COD-701', 'started')], planned)]);
        expect(r.verdict).toBe('idle');
        expect(r.ticket).toBeNull();
        expect(r.waiting).toEqual([]);
      });
    });

    describe('to label', () => {
      const blocker = (
        id: string,
        type: string,
        labelName: string | null = 'agent:review'
      ) => ({
        type: 'blocks',
        issue: {
          identifier: id,
          state: { type },
          labels: { nodes: labelName ? [{ name: labelName }] : [] }
        }
      });
      // A part is listed for Håkan only when its report asks him first
      const ASK = '**Ask me before implementing**\n';
      const sub = (id: string, relations: unknown[], over = {}) =>
        node(id, null, {
          parent: { identifier: 'COD-100' },
          inverseRelations: { nodes: relations },
          description: ASK,
          ...over
        });
      const listed = (issues: Node[]) =>
        view(issues).table.label.map((l) => l.ticket);
      const flags = (n: Node) => ({
        to_label: run('to_label', n),
        parts_to_label: run('parts_to_label', n)
      });

      describe('parent_approved', () => {
        const at = (n: number) => `2026-10-01T00:00:0${n}Z`;
        const agentC = (kind: string, n: number) => ({
          body: `**Agent: ${kind}** text`,
          createdAt: at(n),
          user: { id: APP_ID, app: true }
        });
        const personC = (n: number) => ({
          body: 'Looks good',
          createdAt: at(n),
          user: { id: 'person-1', app: false }
        });
        const planned = (actor: unknown, n = 1) => ({
          createdAt: at(n),
          actor,
          addedLabels: [{ name: 'agent:planned' }]
        });
        const approved = (parent: unknown) => run('parent_approved', parent);

        it('is true when the newest plan comment is plan approved', () => {
          expect(
            approved({
              comments: {
                nodes: [agentC('plan ready', 1), agentC('plan approved', 2)]
              }
            })
          ).toBe(true);
        });

        it.each([
          ['no user', null],
          ['an app', { id: 'app-2', app: true }]
        ])('is false when a plan ready is answered by %s', (_n, user) => {
          expect(
            approved({
              comments: {
                nodes: [
                  agentC('plan ready', 1),
                  { body: 'ok', createdAt: at(2), user }
                ]
              }
            })
          ).toBe(false);
        });

        it('is false when a plan ready follows the approval unanswered', () => {
          expect(
            approved({
              comments: {
                nodes: [agentC('plan approved', 1), agentC('plan ready', 2)]
              }
            })
          ).toBe(false);
        });

        it('is false when a person answered the plan ready: the answer may be a no', () => {
          expect(
            approved({
              comments: { nodes: [agentC('plan ready', 1), personC(2)] }
            })
          ).toBe(false);
        });

        it('is false when a person replied after the plan approved', () => {
          expect(
            approved({
              comments: { nodes: [agentC('plan approved', 1), personC(2)] }
            })
          ).toBe(false);
        });

        it('is true when only an integration commented after the plan approved', () => {
          expect(
            approved({
              comments: {
                nodes: [
                  agentC('plan approved', 1),
                  { ...personC(2), user: { id: 'bot', app: true } }
                ]
              }
            })
          ).toBe(true);
        });

        it('is false when Håkan’s agent:planned is older than a newer plan ready', () => {
          expect(
            approved({
              comments: { nodes: [agentC('plan ready', 2)] },
              history: { nodes: [planned({ id: 'person-1', app: false }, 1)] }
            })
          ).toBe(false);
        });

        it('is true when Håkan’s agent:planned is newer than the plan ready', () => {
          expect(
            approved({
              comments: { nodes: [agentC('plan ready', 1)] },
              history: { nodes: [planned({ id: 'person-1', app: false }, 2)] }
            })
          ).toBe(true);
        });

        it('is false when the comments or history page is cut short', () => {
          const full = {
            comments: {
              nodes: [agentC('plan approved', 1)],
              pageInfo: { hasNextPage: false }
            }
          };
          expect(approved(full)).toBe(true);
          expect(
            approved({
              ...full,
              comments: { ...full.comments, pageInfo: { hasNextPage: true } }
            })
          ).toBe(false);
          expect(
            approved({
              ...full,
              history: { nodes: [], pageInfo: { hasNextPage: true } }
            })
          ).toBe(false);
        });

        it('is false when the person commented before the plan ready', () => {
          expect(
            approved({
              comments: { nodes: [personC(1), agentC('plan ready', 2)] }
            })
          ).toBe(false);
        });

        it('is true when a person added the newest agent:planned', () => {
          expect(
            approved({
              history: {
                nodes: [planned({ id: 'person-1', app: false })]
              }
            })
          ).toBe(true);
        });

        it('is false when the app added agent:planned and the parent has no label', () => {
          expect(
            approved({
              history: { nodes: [planned({ id: APP_ID, app: true })] }
            })
          ).toBe(false);
        });

        it('is false for a parent that merely carries agent:planned', () => {
          expect(
            approved({ labels: { nodes: [{ name: 'agent:planned' }] } })
          ).toBe(false);
        });

        it('is false when an app added the parent’s agent:planned', () => {
          expect(
            approved({
              labels: { nodes: [{ name: 'agent:planned' }] },
              history: { nodes: [planned({ id: 'other', app: true })] }
            })
          ).toBe(false);
        });

        it('is false with the fields missing', () => {
          expect(approved({})).toBe(false);
          expect(approved({ identifier: 'COD-100' })).toBe(false);
        });
      });

      describe('a part with no blockers', () => {
        const approvedParent = {
          identifier: 'COD-100',
          state: { type: 'started' },
          comments: {
            nodes: [
              {
                body: '**Agent: plan approved** ok',
                createdAt: '2026-10-01T00:00:00Z',
                user: { id: APP_ID, app: true }
              }
            ]
          }
        };
        const first = (over = {}) =>
          sub('COD-5', [], {
            description: 'A plain report.\n',
            creator: { id: APP_ID },
            createdAt: '2026-10-01T00:00:00Z',
            parent: approvedParent,
            ...over
          });

        it('is the scheduler’s to label when the parent is approved and the queue created it', () => {
          expect(flags(first())).toEqual({
            to_label: false,
            parts_to_label: true
          });
        });

        it.each([
          ['2 days after the approval', '2026-10-03T00:00:00Z', false],
          ['23 hours after the approval', '2026-10-01T23:00:00Z', true],
          ['2 hours before the approval', '2026-09-30T22:00:00Z', false],
          ['30 minutes before the approval', '2026-09-30T23:30:00Z', true]
        ])('when created %s', (_name, createdAt, expected) => {
          expect(flags(first({ createdAt })).parts_to_label).toBe(expected);
        });

        it('is nobody’s when a person created it', () => {
          expect(flags(first({ creator: { id: 'person-1' } }))).toEqual({
            to_label: false,
            parts_to_label: false
          });
        });

        it('is nobody’s without a creator', () => {
          expect(flags(first({ creator: null })).parts_to_label).toBe(false);
        });

        it('is nobody’s when the parent is not approved', () => {
          expect(
            flags(first({ parent: { identifier: 'COD-100' } })).parts_to_label
          ).toBe(false);
        });

        it('is nobody’s when the parent is closed', () => {
          expect(
            flags(
              first({
                parent: { ...approvedParent, state: { type: 'canceled' } }
              })
            ).parts_to_label
          ).toBe(false);
        });

        it('goes to Håkan when its report asks first', () => {
          const n = first({ description: ASK });
          expect(flags(n)).toEqual({ to_label: true, parts_to_label: false });
          expect(listed([n])).toEqual(['COD-5']);
        });

        it('leaves a blocked part on the old rule', () => {
          const n = first({
            inverseRelations: { nodes: [blocker('COD-1', 'started')] }
          });
          expect(flags(n).parts_to_label).toBe(false);
        });
      });

      describe('the report decides who labels', () => {
        const rel = [blocker('COD-1', 'completed')];

        it('a part with nothing open in its report is the scheduler’s to label', () => {
          const n = sub('COD-5', rel, { description: 'A plain report.\n' });
          expect(flags(n)).toEqual({ to_label: false, parts_to_label: true });
          expect(listed([n])).toEqual([]);
        });

        it('a part without a description is the scheduler’s to label', () => {
          const n = sub('COD-5', rel, { description: null });
          expect(flags(n)).toEqual({ to_label: false, parts_to_label: true });
          expect(listed([n])).toEqual([]);
        });

        it.each([
          ['an ask line', 'Report.\n\n**Ask me before implementing**\n'],
          ['an Open questions heading', 'Report.\n\n### Open questions\n- x\n'],
          ['a bold Open question line', 'Report.\n\n**Open question** which?\n']
        ])('a part with %s is listed for Håkan', (_name, description) => {
          const n = sub('COD-5', rel, { description });
          expect(flags(n)).toEqual({ to_label: true, parts_to_label: false });
          expect(listed([n])).toEqual(['COD-5']);
        });

        it('an Open questions heading under the Plan does not count', () => {
          const n = sub('COD-5', rel, {
            description:
              'Report.\n\n## Plan\n\n### Open questions\n- x\n\n**Ask me before implementing**\n'
          });
          expect(flags(n)).toEqual({ to_label: false, parts_to_label: true });
          expect(listed([n])).toEqual([]);
        });

        it('a part the queue labelled before, since unlabelled, is nobody’s to label', () => {
          const n = sub('COD-5', rel, {
            description: 'A plain report.\n',
            comments: {
              nodes: [
                {
                  body: '**Agent: labelled ready** every blocker is closed',
                  createdAt: '2026-10-01T00:00:00Z',
                  user: { id: APP_ID, app: true }
                }
              ]
            }
          });
          expect(flags(n)).toEqual({ to_label: false, parts_to_label: false });
        });

        it.each([
          ['an ask line with a colon', '**Ask me before implementing:** x'],
          ['an ask line with a full stop', '**Ask me before implementing.**'],
          ['an ask line with more words', '**Ask me before implementing this**']
        ])('%s counts as asking first', (_name, description) => {
          const n = sub('COD-5', rel, { description });
          expect(flags(n)).toEqual({ to_label: true, parts_to_label: false });
        });

        it('neither list holds a part that already carries an agent label', () => {
          const n = sub('COD-5', rel, {
            description: 'Report.\n',
            labels: { nodes: [{ name: 'agent:ready' }] }
          });
          expect(flags(n)).toEqual({ to_label: false, parts_to_label: false });
        });
      });

      it('lists a sub-issue whose blockers are all done', () => {
        const r = view([
          sub('COD-5', [
            blocker('COD-1', 'completed'),
            blocker('COD-2', 'completed', null)
          ])
        ]);
        expect(r.table.label).toEqual([
          { ticket: 'COD-5', parent: 'COD-100', blockers: ['COD-1', 'COD-2'] }
        ]);
      });

      it('sorts by queue order', () => {
        const rel = [blocker('COD-1', 'completed')];
        expect(
          listed([
            sub('COD-6', rel, { priority: 3 }),
            sub('COD-5', rel, { priority: 1 })
          ])
        ).toEqual(['COD-5', 'COD-6']);
      });

      it.each([
        [
          'a blocker is still open',
          sub('COD-5', [
            blocker('COD-1', 'completed'),
            blocker('COD-2', 'started')
          ])
        ],
        ['there are no blockers', sub('COD-5', [])],
        [
          'it only has relations of another type',
          sub('COD-5', [
            { type: 'related', issue: { state: { type: 'completed' } } }
          ])
        ],
        [
          'it already has an agent label',
          sub('COD-5', [blocker('COD-1', 'completed')], {
            labels: { nodes: [{ name: 'agent:ready' }] }
          })
        ],
        [
          'it is started',
          sub('COD-5', [blocker('COD-1', 'completed')], {
            state: { type: 'started' }
          })
        ],
        [
          'no blocker carries an agent label',
          sub('COD-5', [blocker('COD-1', 'completed', null)])
        ],
        [
          'it belongs to another repo',
          sub('COD-5', [blocker('COD-1', 'completed')], {
            labels: { nodes: [{ name: 'nx-plugins' }] }
          })
        ],
        [
          'it has no parent',
          sub('COD-5', [blocker('COD-1', 'completed')], { parent: null })
        ],
        [
          'its relations run past one page',
          sub('COD-5', [blocker('COD-1', 'completed')], {
            inverseRelations: {
              nodes: [blocker('COD-1', 'completed')],
              pageInfo: { hasNextPage: true }
            }
          })
        ],
        [
          'its parent was cancelled, an abandoned split',
          sub('COD-5', [blocker('COD-1', 'completed')], {
            parent: { identifier: 'COD-100', state: { type: 'canceled' } }
          })
        ]
      ])('does not list when %s', (_name, issue) => {
        expect(listed([issue])).toEqual([]);
      });

      it('counts a cancelled blocker as done', () => {
        expect(
          listed([
            sub('COD-5', [
              blocker('COD-1', 'completed', null),
              blocker('COD-2', 'canceled')
            ])
          ])
        ).toEqual(['COD-5']);
      });

      it('counts a duplicate blocker as done', () => {
        expect(
          listed([
            sub('COD-5', [
              blocker('COD-1', 'completed', null),
              blocker('COD-2', 'duplicate')
            ])
          ])
        ).toEqual(['COD-5']);
        expect(listed([sub('COD-5', [blocker('COD-2', 'duplicate')])])).toEqual(
          ['COD-5']
        );
      });

      it('lists attended.waiting entries after the others', () => {
        const r = attended([
          review('COD-1'),
          sub('COD-5', [blocker('COD-2', 'completed')])
        ]);
        expect(r.waiting).toEqual(['COD-1 PR', 'COD-5 label']);
      });

      it('counts the steps due before the merge on a PR entry', () => {
        const r = attended([
          review('COD-1', {
            comments: {
              nodes: [
                {
                  body: `**Agent: PR ready**: ${PR}/1\n\nBefore the merge, Håkan:\n- [ ] one`,
                  createdAt: '2026-09-01T00:00:00Z'
                }
              ]
            }
          })
        ]);
        expect(r.waiting).toEqual(['COD-1 PR (1 before merge)']);
      });

      it('leaves next, held and the limit alone', () => {
        const base = [review('COD-1'), ready('COD-9')];
        const extra = [...base, sub('COD-5', [blocker('COD-2', 'completed')])];
        const a = view(base, 2);
        const b = view(extra, 2);
        expect(b.next).toEqual(a.next);
        expect(b.held).toEqual(a.held);
        expect(b.limit).toEqual(a.limit);
        expect(b.table.label).toHaveLength(1);
        expect(attended(extra).verdict).toBe(attended(base).verdict);
        expect(attended(extra).used).toBe(attended(base).used);
      });
    });
  });
});

describe('session_state and session_prefix', () => {
  const NOW = 1_800_000_000;
  const iso = (agoSeconds: number) =>
    new Date((NOW - agoSeconds) * 1000).toISOString();
  const sess = (over: Record<string, unknown> = {}) => ({
    id: 's1',
    state: 'working',
    detail: null,
    lastSeen: iso(60),
    pidAlive: true,
    watcherAlive: false,
    ...over
  });
  const state = (sessions: unknown[]) => run(`session_state(${NOW})`, sessions);

  it.each([
    [
      'empty',
      [],
      {
        state: 'none',
        detail: null,
        id: null,
        ticket: null,
        tickets: [],
        lastSeen: null
      }
    ],
    [
      'alive working',
      [sess()],
      {
        state: 'alive',
        detail: 'working',
        id: 's1',
        ticket: null,
        tickets: [],
        lastSeen: iso(60)
      }
    ],
    [
      'alive polling with an old heartbeat, on this host',
      [sess({ lastSeen: iso(7200), watcherAlive: true })],
      {
        state: 'alive',
        detail: 'polling',
        id: 's1',
        ticket: null,
        tickets: [],
        lastSeen: iso(7200),
        pollingHere: true
      }
    ],
    [
      'waiting for a permission prompt',
      [sess({ state: 'waiting', detail: 'permission_prompt' })],
      {
        state: 'waiting',
        detail: 'permission_prompt',
        id: 's1',
        ticket: null,
        tickets: [],
        lastSeen: iso(60)
      }
    ],
    [
      'stopped: process up, old heartbeat, no watcher',
      [sess({ state: 'stopped', lastSeen: iso(7200) })],
      {
        state: 'stopped',
        detail: null,
        id: null,
        ticket: null,
        tickets: [],
        lastSeen: null
      }
    ],
    [
      'ended is none, and a local holder known dead',
      [sess({ state: 'ended' })],
      {
        state: 'none',
        detail: null,
        id: null,
        ticket: null,
        tickets: [],
        lastSeen: null,
        ended: [{ id: 's1', local: true }]
      }
    ],
    [
      'dead pid is none',
      [sess({ pidAlive: false })],
      {
        state: 'none',
        detail: null,
        id: null,
        ticket: null,
        tickets: [],
        lastSeen: null
      }
    ],
    [
      'waiting: a prompt open for an hour is still a live session',
      [
        sess({
          state: 'waiting',
          detail: 'permission_prompt',
          lastSeen: iso(3600)
        })
      ],
      {
        state: 'waiting',
        detail: 'permission_prompt',
        id: 's1',
        ticket: null,
        tickets: [],
        lastSeen: iso(3600)
      }
    ],
    [
      'stopped: a turn that just ended without a watcher wakes no one',
      [sess({ state: 'stopped', lastSeen: iso(30) })],
      {
        state: 'stopped',
        detail: null,
        id: null,
        ticket: null,
        tickets: [],
        lastSeen: null
      }
    ],
    [
      'the newest alive session wins',
      [
        sess({ id: 'old', lastSeen: iso(600) }),
        sess({ id: 'new', lastSeen: iso(30) })
      ],
      {
        state: 'alive',
        detail: 'working',
        id: 'new',
        ticket: null,
        tickets: [],
        lastSeen: iso(30)
      }
    ],
    [
      'tickets lists every alive session once, oldest first; ticket is the newest',
      [
        sess({ id: 'a', ticket: 'COD-1', lastSeen: iso(600) }),
        sess({ id: 'b', ticket: 'COD-2', lastSeen: iso(300) }),
        sess({ id: 'c', ticket: 'COD-1', lastSeen: iso(200) }),
        sess({ id: 'd', ticket: null, lastSeen: iso(100) }),
        sess({ id: 'e', ticket: 'COD-3', lastSeen: iso(30) })
      ],
      {
        state: 'alive',
        detail: 'working',
        id: 'e',
        ticket: 'COD-3',
        tickets: ['COD-1', 'COD-2', 'COD-3'],
        lastSeen: iso(30)
      }
    ],
    [
      'a mirrored session with a fresh heartbeat is alive',
      [sess({ pidAlive: null, watcherAlive: null, lastSeen: iso(300) })],
      {
        state: 'alive',
        detail: 'working',
        id: 's1',
        ticket: null,
        tickets: [],
        lastSeen: iso(300)
      }
    ],
    [
      'a mirrored working session with a stale heartbeat is none',
      [sess({ pidAlive: null, watcherAlive: null, lastSeen: iso(1200) })],
      {
        state: 'none',
        detail: null,
        id: null,
        ticket: null,
        tickets: [],
        lastSeen: null
      }
    ],
    [
      'a mirrored session waiting at a prompt stays alive for three hours',
      [
        sess({
          pidAlive: null,
          watcherAlive: null,
          state: 'waiting',
          detail: 'permission_prompt',
          lastSeen: iso(7200)
        })
      ],
      {
        state: 'waiting',
        detail: 'permission_prompt',
        id: 's1',
        ticket: null,
        tickets: [],
        lastSeen: iso(7200)
      }
    ],
    [
      'a mirrored session waiting at a prompt for over three hours is none',
      [
        sess({
          pidAlive: null,
          watcherAlive: null,
          state: 'waiting',
          detail: 'permission_prompt',
          lastSeen: iso(10900)
        })
      ],
      {
        state: 'none',
        detail: null,
        id: null,
        ticket: null,
        tickets: [],
        lastSeen: null
      }
    ],
    [
      'a mirrored polling session that has not re-mirrored for three hours is none',
      [
        sess({
          pidAlive: null,
          watcherAlive: null,
          state: 'polling',
          lastSeen: iso(10900)
        })
      ],
      {
        state: 'none',
        detail: null,
        id: null,
        ticket: null,
        tickets: [],
        lastSeen: null
      }
    ],
    [
      'a mirrored polling session stays alive for three hours',
      [
        sess({
          pidAlive: null,
          watcherAlive: null,
          state: 'polling',
          lastSeen: iso(7200)
        })
      ],
      {
        state: 'alive',
        detail: 'polling',
        id: 's1',
        ticket: null,
        tickets: [],
        lastSeen: iso(7200)
      }
    ],
    [
      'a mirrored session that ended is none, and a holder dead elsewhere',
      [sess({ pidAlive: null, watcherAlive: null, state: 'ended' })],
      {
        state: 'none',
        detail: null,
        id: null,
        ticket: null,
        tickets: [],
        lastSeen: null,
        ended: [{ id: 's1', local: false }]
      }
    ],
    [
      'a mirrored stopped session is never alive',
      [sess({ pidAlive: null, watcherAlive: null, state: 'stopped' })],
      {
        state: 'none',
        detail: null,
        id: null,
        ticket: null,
        tickets: [],
        lastSeen: null
      }
    ],
    [
      'the ticket is passed through',
      [sess({ ticket: 'COD-556' })],
      {
        state: 'alive',
        detail: 'working',
        id: 's1',
        ticket: 'COD-556',
        tickets: ['COD-556'],
        lastSeen: iso(60)
      }
    ]
  ])('session_state: %s', (_name, sessions, expected) => {
    // The list of live sessions has cases of its own below
    const { sessions: _list, ...rest } = state(sessions) as Record<
      string,
      unknown
    >;
    expect(rest).toEqual(expected);
  });

  it('lists every live session newest first, with its kind and ticket', () => {
    expect(
      (
        state([
          sess({
            id: 'impl',
            host: 'agent-host',
            kind: 'implement',
            ticket: 'COD-996',
            startedAt: iso(1800),
            lastSeen: iso(600)
          }),
          sess({
            id: 'mac',
            host: 'macbook',
            ticket: null,
            startedAt: iso(900),
            lastSeen: iso(30),
            pidAlive: null,
            watcherAlive: null
          }),
          sess({ id: 'gone', state: 'ended', kind: 'implement' }),
          sess({ id: 'dead', pidAlive: false })
        ]) as { sessions: unknown }
      ).sessions
    ).toEqual([
      {
        id: 'mac',
        host: 'macbook',
        kind: 'attended',
        ticket: null,
        startedAt: iso(900),
        lastSeen: iso(30),
        state: 'working'
      },
      {
        id: 'impl',
        host: 'agent-host',
        kind: 'implement',
        ticket: 'COD-996',
        startedAt: iso(1800),
        lastSeen: iso(600),
        state: 'working'
      }
    ]);
  });

  it('reads a polling session as polling in the list', () => {
    expect(
      (
        state([sess({ watcherAlive: true })]) as {
          sessions: { state: string }[];
        }
      ).sessions[0].state
    ).toBe('polling');
  });

  it('has an empty list when no session is alive', () => {
    expect(
      (state([sess({ pidAlive: false })]) as { sessions: unknown }).sessions
    ).toEqual([]);
  });

  // COD-1004: the implement session's pid did not answer the queue user's ps, so a fresh file read as none
  it.each([
    ['a dead pid', { pidAlive: false }],
    ['an old heartbeat', { lastSeen: iso(3600) }]
  ])(
    'an implement session holding implement.lock is alive despite %s',
    (_name, over) => {
      expect(
        state([
          sess({
            kind: 'implement',
            ticket: 'COD-996',
            lockHeld: true,
            ...over
          })
        ])
      ).toMatchObject({ state: 'alive', id: 's1', ticket: 'COD-996' });
    }
  );

  it('a dead implement session without the lock is none', () => {
    expect(state([sess({ kind: 'implement', pidAlive: false })])).toMatchObject(
      { state: 'none' }
    );
  });

  it.each([
    [{ state: 'alive', detail: 'polling', id: 's' }, 'session polling'],
    [{ state: 'alive', detail: 'working', id: 's' }, 'session working'],
    [
      { state: 'waiting', detail: 'permission_prompt', id: 's' },
      'session waiting (permission_prompt)'
    ],
    [
      {
        state: 'stopped',
        detail: null,
        id: null,
        ticket: null,
        lastSeen: null
      },
      'session stopped'
    ],
    [
      { state: 'none', detail: null, id: null, ticket: null, lastSeen: null },
      'no session'
    ]
  ])('session_prefix: %j', (input, expected) => {
    expect(run('session_prefix', input)).toBe(expected);
  });
});

describe('launch', () => {
  const pick = (over: Record<string, unknown> = {}) => ({
    verdict: 'run',
    ticket: 'COD-1',
    reason: 'answered',
    ...over
  });
  const guards = (over: Record<string, unknown> = {}) => ({
    session: null,
    locked: false,
    last: null,
    ...over
  });
  const launch = (p: unknown, g: unknown) =>
    run(`launch(${JSON.stringify(g)})`, p) as {
      key: string | null;
      pick: { ticket: string; reason: string; detail: string | null } | null;
      last: { key: string | null; launches: number };
      action: string;
      reason: string | null;
    };

  it.each([
    ['answered', 'answered', null],
    ['review feedback', 'review feedback', null],
    ['conflicts with main', 'conflicts with main', null],
    ['merged comment', 'merged comment', null],
    ['take over', 'take over', null],
    ['answered, session state none', 'answered', { state: 'none' }],
    ['answered, session state stopped', 'answered', { state: 'stopped' }]
  ])('launches: %s', (_name, reason, session) => {
    const res = launch(pick({ reason }), guards({ session }));
    expect(res).toEqual({
      key: `COD-1 ${reason}`,
      last: { key: `COD-1 ${reason}`, launches: 1 },
      pick: { ticket: 'COD-1', reason, detail: null },
      action: 'launch',
      reason: null
    });
  });

  describe('runnable items and the session', () => {
    const item = (reason: string, ticket = 'COD-1') => ({
      ticket,
      reason,
      detail: null
    });
    const withRunnable = (runnable: unknown[], top = {}) => ({
      verdict: 'run',
      ticket: 'COD-1',
      reason: 'answered',
      runnable,
      ...top
    });

    // The polling session's own wait.sh takes the top run pick
    it('launches what waits behind the top run pick while the session polls', () => {
      const res = launch(
        withRunnable([item('answered'), item('answered', 'COD-2')], {
          detail: null
        }),
        guards({ session: { state: 'alive', detail: 'polling' } })
      );
      expect(res).toMatchObject({
        action: 'launch',
        key: 'COD-2 answered',
        pick: item('answered', 'COD-2')
      });
    });

    it('skips a lone top run pick while the session polls', () => {
      const res = launch(
        pick(),
        guards({ session: { state: 'alive', detail: 'polling' } })
      );
      expect(res).toMatchObject({
        action: 'skip',
        reason: 'a session is alive'
      });
    });

    it('launches the first runnable item behind a running pick while the session polls', () => {
      const res = launch(
        withRunnable([item('answered'), item('answered', 'COD-2')], {
          verdict: 'running'
        }),
        guards({ session: { state: 'alive', detail: 'polling' } })
      );
      expect(res).toMatchObject({ action: 'launch', key: 'COD-1 answered' });
    });

    it.each([
      ['none', { state: 'none' }],
      ['stopped', { state: 'stopped' }]
    ])('launches the top run pick with session %s', (_name, session) => {
      const res = launch(
        withRunnable([item('answered'), item('answered', 'COD-2')]),
        guards({ session })
      );
      expect(res).toMatchObject({ action: 'launch', key: 'COD-1 answered' });
    });

    it.each([
      ['a session at work', { state: 'alive', detail: 'working' }],
      ['a session at a prompt', { state: 'waiting', detail: 'question' }]
    ])(
      'launches answered work beside %s on another ticket',
      (_name, session) => {
        const res = launch(
          pick(),
          guards({
            session: { ...session, ticket: 'COD-2', tickets: ['COD-2'] }
          })
        );
        expect(res).toMatchObject({ action: 'launch', key: 'COD-1 answered' });
      }
    );

    it.each([
      ['a session at work', { state: 'alive', detail: 'working' }],
      ['a session at a prompt', { state: 'waiting', detail: 'question' }]
    ])('leaves %s the ticket it names', (_name, session) => {
      const res = launch(
        pick(),
        guards({ session: { ...session, ticket: 'COD-1', tickets: ['COD-1'] } })
      );
      expect(res).toMatchObject({
        action: 'skip',
        reason: 'a session is alive',
        key: null,
        pick: null
      });
    });

    it('launches behind the top pick while any live session polls', () => {
      const res = launch(
        withRunnable([item('answered'), item('answered', 'COD-2')], {
          detail: null
        }),
        guards({
          session: {
            state: 'alive',
            detail: 'working',
            tickets: ['COD-3'],
            sessions: [{ state: 'alive' }, { state: 'polling' }]
          }
        })
      );
      expect(res).toMatchObject({ action: 'launch', key: 'COD-2 answered' });
    });

    it('skips a claimed item beside a working session', () => {
      const res = launch(
        withRunnable([item('answered', 'COD-2')], { ticket: 'COD-2' }),
        guards({ session: { state: 'alive', detail: 'working', tickets: [] } })
      );
      expect(res.action).toBe('launch');
      const held = launch(
        withRunnable([{ ...item('answered', 'COD-2'), heldBy: 'mac' }], {
          ticket: 'COD-2'
        }),
        guards({ session: { state: 'alive', detail: 'working', tickets: [] } })
      );
      expect(held).toMatchObject({
        action: 'skip',
        reason: 'COD-2 answered held by session mac'
      });
    });

    it.each([
      ['a session at work', { state: 'alive', detail: 'working' }],
      ['a session at a prompt', { state: 'waiting', detail: 'question' }]
    ])('launches a merged comment behind %s', (_name, session) => {
      const res = launch(
        pick({ reason: 'merged comment' }),
        guards({ session })
      );
      expect(res).toMatchObject({
        action: 'launch',
        key: 'COD-1 merged comment'
      });
    });

    it('takes the merged comment past the answered ticket a session names', () => {
      const res = launch(
        withRunnable([item('answered'), item('merged comment', 'COD-2')]),
        guards({
          session: { state: 'alive', detail: 'working', tickets: ['COD-1'] }
        })
      );
      expect(res.pick).toEqual(item('merged comment', 'COD-2'));
      expect(res.key).toBe('COD-2 merged comment');
    });

    it('skips with nothing to implement on an empty runnable', () => {
      const res = launch(withRunnable([]), guards());
      expect(res).toMatchObject({
        action: 'skip',
        reason: 'nothing to implement',
        key: null,
        pick: null
      });
    });

    // attended already drops held items, so a running top pick can have runnable work behind it
    it('launches the first runnable item behind a running pick', () => {
      const res = launch(
        withRunnable([item('answered', 'COD-7'), item('take over', 'COD-8')], {
          verdict: 'running',
          ticket: 'COD-1',
          reason: 'working'
        }),
        guards()
      );
      expect(res).toMatchObject({
        action: 'launch',
        key: 'COD-7 answered',
        pick: item('answered', 'COD-7')
      });
    });
  });

  describe('a launch that changed nothing waits for a change to the ticket', () => {
    const stamp = '2026-12-07T23:00:00.000Z';
    const stamped = (s: string | null = stamp) => ({
      verdict: 'run',
      ticket: 'COD-1',
      reason: 'merge checks',
      detail: '1 left',
      runnable: [
        { ticket: 'COD-1', reason: 'merge checks', detail: '1 left', stamp: s }
      ]
    });
    const last = (over: Record<string, unknown> = {}) => ({
      key: 'COD-1 merge checks',
      launches: 1,
      stamp,
      ended: true,
      ...over
    });

    it('stores the stamp and leaves it out of the pick', () => {
      const res = launch(stamped(), guards());
      expect(res.action).toBe('launch');
      expect(res.last).toEqual({
        key: 'COD-1 merge checks',
        launches: 1,
        stamp
      });
      expect(res.pick).toEqual({
        ticket: 'COD-1',
        reason: 'merge checks',
        detail: '1 left'
      });
    });

    it('skips after one ended launch with the ticket unchanged', () => {
      const res = launch(stamped(), guards({ last: last() }));
      expect(res).toMatchObject({
        action: 'skip',
        reason: 'waits for a change to COD-1',
        key: 'COD-1 merge checks'
      });
    });

    it('skips a refunded untried launch until the ticket changes', () => {
      const res = launch(
        stamped(),
        guards({ last: last({ launches: 0, refunded: true }) })
      );
      expect(res).toMatchObject({
        action: 'skip',
        reason: 'waits for a change to COD-1'
      });
    });

    it('launches again once the ticket changed', () => {
      const res = launch(
        stamped('2026-12-08T01:00:00.000Z'),
        guards({ last: last() })
      );
      expect(res).toMatchObject({ action: 'launch' });
      expect(res.last).toEqual({
        key: 'COD-1 merge checks',
        launches: 2,
        stamp: '2026-12-08T01:00:00.000Z'
      });
    });

    it.each([
      ['not ended (killed, interrupted or limited)', { ended: undefined }],
      ['without a stamp', { stamp: undefined }]
    ])('launches again after one launch %s', (_name, over) => {
      const res = launch(stamped(), guards({ last: last(over) }));
      expect(res).toMatchObject({ action: 'launch' });
      expect(res.last.launches).toBe(2);
    });

    it('still stops after two launches whose ticket changed', () => {
      const res = launch(
        stamped('2026-12-08T01:00:00.000Z'),
        guards({ last: last({ launches: 2 }) })
      );
      expect(res).toMatchObject({
        action: 'notify',
        reason: '2 launches changed nothing'
      });
    });

    it('compares the top pick without the stamp while the session polls', () => {
      const res = launch(
        stamped(),
        guards({ session: { state: 'alive', detail: 'polling' } })
      );
      expect(res).toMatchObject({
        action: 'skip',
        reason: 'a session is alive'
      });
    });

    it('launches the next item past a key that waits', () => {
      const p = stamped();
      p.runnable.push({
        ticket: 'COD-2',
        reason: 'answered',
        detail: null as unknown as string,
        stamp
      });
      const res = launch(p, guards({ last: last() }));
      expect(res).toMatchObject({ action: 'launch', key: 'COD-2 answered' });
      expect(res.last).toEqual({
        key: 'COD-2 answered',
        launches: 1,
        stamp,
        waits: { 'COD-1 merge checks': stamp }
      });
    });

    it('keeps a carried wait after the launch that passed it over', () => {
      const res = launch(
        stamped(),
        guards({
          last: {
            key: 'COD-2 answered',
            launches: 1,
            ended: true,
            stamp,
            waits: { 'COD-1 merge checks': stamp }
          }
        })
      );
      expect(res).toMatchObject({
        action: 'skip',
        reason: 'waits for a change to COD-1'
      });
    });

    it('launches a carried key once its ticket changed and drops gone keys', () => {
      const res = launch(
        stamped('2026-12-08T01:00:00.000Z'),
        guards({
          last: {
            key: 'COD-2 answered',
            launches: 1,
            stamp,
            waits: { 'COD-1 merge checks': stamp, 'COD-3 answered': stamp }
          }
        })
      );
      expect(res).toMatchObject({
        action: 'launch',
        key: 'COD-1 merge checks'
      });
      expect(res.last).toEqual({
        key: 'COD-1 merge checks',
        launches: 1,
        stamp: '2026-12-08T01:00:00.000Z'
      });
    });
  });

  it.each([
    ['verdict running', pick({ verdict: 'running' }), null],
    [
      'verdict idle without a ticket',
      pick({ verdict: 'idle', ticket: null, reason: null }),
      null
    ],
    ['reason ready', pick({ reason: 'ready' }), null]
  ])('skips, nothing to implement: %s', (_name, p, key) => {
    const res = launch(p, guards());
    expect(res.action).toBe('skip');
    expect(res.reason).toBe('nothing to implement');
    expect(res.key).toBe(key);
  });

  it.each(['alive', 'waiting'])(
    'launches beside a session that is %s',
    (state) => {
      const res = launch(pick(), guards({ session: { state } }));
      expect(res.action).toBe('launch');
    }
  );

  it.each(['alive', 'waiting'])(
    'skips the ticket of a session that is %s',
    (state) => {
      const res = launch(
        pick(),
        guards({ session: { state, ticket: 'COD-1' } })
      );
      expect(res.action).toBe('skip');
      expect(res.reason).toBe('a session is alive');
    }
  );

  it('skips while a launched session is still running', () => {
    const res = launch(pick(), guards({ locked: true }));
    expect(res.action).toBe('skip');
    expect(res.reason).toBe('a launched session is still running');
  });

  describe('the usage hold', () => {
    it('notifies, without launching, while the plan is held', () => {
      const res = launch(
        pick(),
        guards({ usageHold: 'work held: 7-day projected 92%' })
      );
      expect(res).toMatchObject({
        action: 'notify',
        reason: 'work held: 7-day projected 92%',
        key: 'COD-1 answered'
      });
      expect(res.last).toBeUndefined();
    });

    it.each([
      ['null', { usageHold: null }],
      ['absent', {}]
    ])('launches as before when the hold is %s', (_name, over) => {
      expect(launch(pick(), guards(over)).action).toBe('launch');
    });

    it('comes after the session limit', () => {
      expect(
        launch(pick(), guards({ usageHold: 'x', limitedUntil: '07:10 UTC' }))
          .reason
      ).toBe('session limit, resets 07:10 UTC');
    });
  });

  describe('the plan session limit', () => {
    it('notifies, without launching, until the reset', () => {
      const res = launch(pick(), guards({ limitedUntil: '07:10 UTC' }));
      expect(res).toMatchObject({
        action: 'notify',
        reason: 'session limit, resets 07:10 UTC',
        key: 'COD-1 answered'
      });
      expect(res.last).toBeUndefined();
    });

    it.each([
      ['null', { limitedUntil: null }],
      ['absent', {}]
    ])('launches as before when the limit is %s', (_name, over) => {
      const res = launch(pick(), guards(over));
      expect(res.action).toBe('launch');
      expect(res.last).toEqual({ key: 'COD-1 answered', launches: 1 });
    });

    it('comes after a running session', () => {
      expect(
        launch(pick(), guards({ limitedUntil: '07:10 UTC', locked: true }))
          .reason
      ).toBe('a launched session is still running');
    });
  });

  describe('back-off', () => {
    it.each([
      [{ key: 'COD-1 answered', launches: 1 }, 'launch', 2],
      [{ key: 'COD-9 answered', launches: 5 }, 'launch', 1]
    ])('last %j gives %s', (last, action, launches) => {
      const res = launch(pick(), guards({ last }));
      expect(res.action).toBe(action);
      expect(res.last).toEqual({ key: 'COD-1 answered', launches });
    });

    it.each([
      [1, 2],
      [0, 1]
    ])(
      'launches the answered ticket again after %i recorded launches',
      (launches, expected) => {
        const res = launch(
          pick(),
          guards({
            session: { state: 'none' },
            last: { key: 'COD-792 answered', launches }
          })
        );
        const again = launch(
          pick({ ticket: 'COD-792' }),
          guards({
            session: { state: 'none' },
            last: { key: 'COD-792 answered', launches }
          })
        );
        expect(res.last.launches).toBe(1);
        expect(again).toMatchObject({
          action: 'launch',
          key: 'COD-792 answered'
        });
        expect(again.last).toEqual({
          key: 'COD-792 answered',
          launches: expected
        });
      }
    );

    it.each([
      [{ key: 'COD-1 answered', launches: 1, refunded: true }, true],
      [{ key: 'COD-9 answered', launches: 1, refunded: true }, false],
      [{ key: 'COD-1 answered', launches: 1 }, false]
    ])('last %j carries the refund: %s', (last, carried) => {
      const res = launch(pick(), guards({ last }));
      expect(res.action).toBe('launch');
      expect(res.last).toEqual({
        key: 'COD-1 answered',
        launches: last.key === 'COD-1 answered' ? 2 : 1,
        ...(carried ? { refunded: true } : {})
      });
    });

    it('counts a take-over after a dead session as the same ticket', () => {
      const res = launch(
        pick({ reason: 'take over' }),
        guards({ last: { key: 'COD-1 answered', launches: 2 } })
      );
      expect(res.action).toBe('notify');
    });

    it('starts fresh for new work on the same ticket', () => {
      const res = launch(
        pick({ reason: 'review feedback' }),
        guards({ last: { key: 'COD-1 answered', launches: 2 } })
      );
      expect(res.action).toBe('launch');
      expect(res.last).toEqual({ key: 'COD-1 review feedback', launches: 1 });
    });

    // Only a launch carries state to store
    it('two misses on one key notify and carry no state', () => {
      const res = launch(
        pick(),
        guards({ last: { key: 'COD-1 answered', launches: 2 } })
      );
      expect(res).toMatchObject({
        action: 'notify',
        reason: '2 launches changed nothing'
      });
      expect(res.last).toBeUndefined();
    });
  });

  describe('precedence', () => {
    it('a live session wins over the usage hold', () => {
      const res = launch(
        pick(),
        guards({ session: { state: 'alive', ticket: 'COD-1' }, usageHold: 'x' })
      );
      expect(res.reason).toBe('a session is alive');
    });

    it('the usage hold wins over back-off', () => {
      const res = launch(
        pick(),
        guards({
          usageHold: 'x',
          last: { key: 'COD-1 answered', launches: 2 }
        })
      );
      expect(res.action).toBe('notify');
      expect(res.reason).toBe('x');
    });
  });
});

describe('loop_keys', () => {
  const item = (ticket: string, over: Record<string, unknown> = {}) => ({
    ticket,
    reason: 'answered',
    detail: null,
    stamp: '2026-10-01T00:00:00Z',
    ...over
  });
  const keys = (
    runnable: unknown[],
    sid = 'sess-2',
    names: string[] = [],
    prev: unknown = {}
  ) =>
    run(
      `loop_keys(${JSON.stringify(prev)}; ${JSON.stringify(sid)}; ${JSON.stringify(names)})`,
      { runnable }
    ) as string[];

  it('lists the keys in the pick order, a Renovate PR with its dash', () => {
    expect(
      keys([
        item('COD-2'),
        item('PR 754', { reason: 'renovate', detail: 'failing' }),
        item('COD-1')
      ])
    ).toEqual(['COD-2 answered', 'PR-754 renovate', 'COD-1 answered']);
  });

  // launch() leaves the same conflict to an attended session
  it('drops a Renovate conflict, attended work', () => {
    expect(
      keys([
        item('PR 754', { reason: 'renovate', detail: 'conflicting' }),
        item('COD-1')
      ])
    ).toEqual(['COD-1 answered']);
  });

  it('drops an item another session claimed fresh', () => {
    expect(
      keys([item('COD-1', { heldBy: 'mac-sess' }), item('COD-2')])
    ).toEqual(['COD-2 answered']);
  });

  it('keeps an item whose claim id prefixes the session id', () => {
    expect(keys([item('COD-1', { heldBy: 'sess' })], 'sess-2')).toEqual([
      'COD-1 answered'
    ]);
  });

  it('drops a ticket another session names', () => {
    expect(keys([item('COD-1'), item('COD-2')], 'sess-2', ['COD-1'])).toEqual([
      'COD-2 answered'
    ]);
  });

  it('drops a key the scheduler launch waits on', () => {
    const prev = { waits: { 'COD-1 answered': '2026-10-01T00:00:00Z' } };
    expect(keys([item('COD-1'), item('COD-2')], 'sess-2', [], prev)).toEqual([
      'COD-2 answered'
    ]);
  });

  it('keeps a waiting key whose ticket changed since', () => {
    const prev = { waits: { 'COD-1 answered': '2026-09-01T00:00:00Z' } };
    expect(keys([item('COD-1')], 'sess-2', [], prev)).toEqual([
      'COD-1 answered'
    ]);
  });

  it('is empty with nothing runnable', () => {
    expect(keys([])).toEqual([]);
  });
});

describe('loop_items', () => {
  const item = (ticket: string, over: Record<string, unknown> = {}) => ({
    ticket,
    reason: 'answered',
    detail: null,
    stamp: '2026-10-01T00:00:00Z',
    ...over
  });
  const items = (
    runnable: unknown[],
    taken: Record<string, unknown> = {},
    names: string[] = []
  ) =>
    run(
      `loop_items({}; "sess-2"; ${JSON.stringify(names)}; ${JSON.stringify(taken)})`,
      { runnable }
    ) as Array<Record<string, unknown>>;

  it('gives the items whole, stamp included', () => {
    expect(items([item('COD-1')])).toEqual([item('COD-1')]);
  });

  it('skips a key taken with the same stamp', () => {
    const taken = { 'COD-1 answered': '2026-10-01T00:00:00Z' };
    expect(
      items([item('COD-1'), item('COD-2')], taken).map((i) => i['ticket'])
    ).toEqual(['COD-2']);
  });

  it('offers a taken key again once its stamp changed', () => {
    const taken = { 'COD-1 answered': '2026-09-01T00:00:00Z' };
    expect(items([item('COD-1')], taken).map((i) => i['ticket'])).toEqual([
      'COD-1'
    ]);
  });

  it('skips a taken key with no stamp while the item has none', () => {
    const taken = { 'COD-1 answered': null };
    expect(items([item('COD-1', { stamp: null })], taken)).toEqual([]);
  });

  it('matches a taken key by its launch key, not the ticket alone', () => {
    const taken = { 'COD-1 approved': '2026-10-01T00:00:00Z' };
    expect(items([item('COD-1')], taken)).toHaveLength(1);
    expect(
      items([item('PR 754', { reason: 'renovate' })], {
        'PR-754 renovate': '2026-10-01T00:00:00Z'
      })
    ).toEqual([]);
  });

  it('still drops what the other filters drop', () => {
    expect(
      items([item('COD-1', { heldBy: 'mac-sess' }), item('COD-2')], {}, [
        'COD-2'
      ])
    ).toEqual([]);
  });

  it('agrees with loop_keys over an empty taken', () => {
    const runnable = [
      item('COD-2'),
      item('PR 754', { reason: 'renovate', detail: 'failing' })
    ];
    expect(items(runnable).map((i) => i['ticket'])).toEqual([
      'COD-2',
      'PR 754'
    ]);
  });
});

describe('renovate_step', () => {
  type Pr = Record<string, unknown>;
  const AT = '2026-10-11T12:00:00Z';
  const pr = (over: Pr = {}): Pr => ({
    number: 754,
    title: 'chore(deps): update zod',
    url: `${PR}/754`,
    headRefOid: 'abc',
    mergeable: 'MERGEABLE',
    statusCheckRollup: [],
    commits: [{ authors: [{ login: 'renovate[bot]', name: 'renovate[bot]' }] }],
    ...over
  });
  const ticket = (url: string) => ({
    identifier: 'COD-9',
    attachments: { nodes: [{ url }] }
  });
  const hand = {
    commits: [
      { authors: [{ login: 'renovate[bot]' }] },
      { authors: [{ login: 'hakan', name: 'Håkan', email: 'h@codeware.se' }] }
    ]
  };
  type Step = {
    state: Record<
      string,
      { state: string; at: string } & Record<string, unknown>
    >;
    notices: Array<{ level: string; message: string }>;
  };
  const step = (prs: Pr[], tickets: unknown[] = [], prev: unknown = {}) =>
    run('renovate_step', { prs, tickets, prev, at: AT }) as Step;

  it('is fine without failing checks or a conflict', () => {
    const r = step([pr()]);
    expect(r.state['754']).toMatchObject({ pr: 754, state: 'fine' });
    expect(r.notices).toEqual([]);
  });

  it.each([
    ['a failed CheckRun', [{ conclusion: 'FAILURE' }], 'failing'],
    ['a timed out CheckRun', [{ conclusion: 'TIMED_OUT' }], 'failing'],
    ['an errored StatusContext', [{ state: 'ERROR' }], 'failing'],
    ['a failed StatusContext', [{ state: 'FAILURE' }], 'failing'],
    ['a cancelled CheckRun', [{ conclusion: 'CANCELLED' }], 'fine'],
    ['a successful CheckRun', [{ conclusion: 'SUCCESS' }], 'fine'],
    ['a pending StatusContext', [{ state: 'PENDING' }], 'fine']
  ])('reads %s', (_name, statusCheckRollup, state) => {
    expect(step([pr({ statusCheckRollup })]).state['754'].state).toBe(state);
  });

  describe('tended', () => {
    it.each([
      ['a pull attachment', `${PR}/754`],
      ['an attachment with a /files suffix', `${PR}/754/files`]
    ])('%s', (_name, url) => {
      const r = step(
        [pr({ statusCheckRollup: [{ conclusion: 'FAILURE' }] })],
        [ticket(url)]
      );
      expect(r.state['754']).toMatchObject({
        state: 'tended',
        ticket: 'COD-9'
      });
      expect(r.notices).toEqual([]);
    });

    it('keeps the ticket a previous run saw, though the query no longer lists it', () => {
      const r = step(
        [pr({ statusCheckRollup: [{ conclusion: 'FAILURE' }] })],
        [],
        { '754': { state: 'tended', sha: 'abc', at: AT, ticket: 'COD-9' } }
      );
      expect(r.state['754']).toMatchObject({
        state: 'tended',
        ticket: 'COD-9'
      });
      expect(r.notices).toEqual([]);
    });

    it('ignores another pull number', () => {
      const r = step(
        [pr({ statusCheckRollup: [{ conclusion: 'FAILURE' }] })],
        [ticket(`${PR}/75`)]
      );
      expect(r.state['754']).toMatchObject({ state: 'failing', ticket: null });
    });
  });

  describe('conflicting', () => {
    const conflicting = (over: Pr = {}) =>
      pr({ mergeable: 'CONFLICTING', ...over });

    it('is conflicting only when the branch was modified', () => {
      expect(step([conflicting(hand)]).state['754']).toMatchObject({
        state: 'conflicting',
        modified: true,
        conflicting: true
      });
    });

    it('reads a commit without an author as modified', () => {
      expect(
        step([conflicting({ commits: [{ authors: [] }] })]).state['754'].state
      ).toBe('conflicting');
    });

    it('leaves an unmodified conflicting branch to Renovate', () => {
      const r = step([conflicting()]);
      expect(r.state['754']).toMatchObject({ state: 'fine', modified: false });
      expect(r.notices).toEqual([]);
    });

    it('reads an unmodified conflicting branch with failing checks as failing', () => {
      const r = step([
        conflicting({ statusCheckRollup: [{ conclusion: 'FAILURE' }] })
      ]);
      expect(r.state['754']).toMatchObject({
        state: 'failing',
        modified: false
      });
      expect(r.notices).toEqual([
        {
          level: 'info',
          message:
            'Renovate PR #754 has failing checks: chore(deps): update zod'
        }
      ]);
    });

    it('beats failing checks', () => {
      const r = step([
        conflicting({ ...hand, statusCheckRollup: [{ conclusion: 'FAILURE' }] })
      ]);
      expect(r.state['754'].state).toBe('conflicting');
    });

    it('keeps the previous conflict while mergeability is UNKNOWN', () => {
      const prev = {
        '754': { state: 'conflicting', sha: 'abc', at: AT, conflicting: true }
      };
      expect(
        step([pr({ ...hand, mergeable: 'UNKNOWN' })], [], prev).state['754']
      ).toMatchObject({ state: 'conflicting', conflicting: true });
      expect(
        step([pr({ ...hand, mergeable: 'UNKNOWN' })], [], {
          '754': { ...prev['754'], conflicting: false }
        }).state['754']
      ).toMatchObject({ conflicting: false });
    });

    it('is not conflicting when UNKNOWN and nothing came before', () => {
      expect(
        step([pr({ ...hand, mergeable: 'UNKNOWN' })]).state['754'].state
      ).toBe('fine');
    });
  });

  describe('at', () => {
    const prev = (over: Pr = {}) => ({
      '754': {
        state: 'failing',
        sha: 'abc',
        at: '2026-10-10T08:00:00Z',
        conflicting: false,
        ...over
      }
    });
    const failing = (over: Pr = {}) =>
      pr({ statusCheckRollup: [{ conclusion: 'FAILURE' }], ...over });

    it('is kept while the state and the sha hold', () => {
      expect(step([failing()], [], prev()).state['754'].at).toBe(
        '2026-10-10T08:00:00Z'
      );
    });

    it('is new when the sha changes', () => {
      expect(
        step([failing({ headRefOid: 'def' })], [], prev()).state['754'].at
      ).toBe(AT);
    });

    it('is new when the state changes', () => {
      expect(step([pr()], [], prev()).state['754'].at).toBe(AT);
    });

    it('is new for a PR not seen before', () => {
      expect(step([failing()]).state['754'].at).toBe(AT);
    });
  });

  describe('notices', () => {
    const failing = pr({ statusCheckRollup: [{ conclusion: 'FAILURE' }] });
    const conflict = pr({ ...hand, mergeable: 'CONFLICTING' });

    it('sends one info notice when a PR turns failing', () => {
      expect(step([failing]).notices).toEqual([
        {
          level: 'info',
          message:
            'Renovate PR #754 has failing checks: chore(deps): update zod'
        }
      ]);
    });

    it('sends one info notice when a PR turns conflicting', () => {
      expect(step([conflict]).notices).toEqual([
        {
          level: 'info',
          message:
            'Renovate PR #754 conflicts with main: chore(deps): update zod'
        }
      ]);
    });

    it('sends another when failing turns conflicting', () => {
      const prev = { '754': { state: 'failing', sha: 'abc', at: AT } };
      expect(step([conflict], [], prev).notices).toHaveLength(1);
    });

    it('sends none while the state is unchanged', () => {
      const prev = { '754': { state: 'failing', sha: 'abc', at: AT } };
      expect(step([failing], [], prev).notices).toEqual([]);
    });

    it('sends none when it turns fine', () => {
      const prev = { '754': { state: 'failing', sha: 'abc', at: AT } };
      expect(step([pr()], [], prev).notices).toEqual([]);
    });

    it.each([
      ['null', { prs: [failing], tickets: [], prev: null, at: AT }],
      ['omitted', { prs: [failing], tickets: [], at: AT }]
    ])(
      'sends none on the first run, prev %s, but writes the state',
      (_n, input) => {
        const r = run('renovate_step', input) as Step;
        expect(r.notices).toEqual([]);
        expect(r.state['754']).toMatchObject({ state: 'failing' });
      }
    );

    it('sends none for a tended PR', () => {
      expect(step([failing], [ticket(`${PR}/754`)]).notices).toEqual([]);
    });
  });

  it('drops closed PRs and keys the rest by number', () => {
    const prev = {
      '700': { state: 'failing', sha: 'x', at: AT },
      '754': { state: 'fine', sha: 'abc', at: AT }
    };
    const r = step([pr(), pr({ number: 800, url: `${PR}/800` })], [], prev);
    expect(Object.keys(r.state).sort()).toEqual(['754', '800']);
  });

  it('tolerates a missing prev', () => {
    const r = run('renovate_step', {
      prs: [pr()],
      tickets: [],
      at: AT
    }) as Step;
    expect(r.state['754'].state).toBe('fine');
  });
});

describe('renovate in the queue', () => {
  const NOW = Date.parse('2026-10-11T12:00:00Z') / 1000;
  const node = (
    id: string,
    label: string | null,
    over: Record<string, unknown> = {}
  ) => ({
    identifier: id,
    priority: 3,
    createdAt: '2026-01-01T00:00:00.000Z',
    completedAt: null as string | null,
    state: { type: 'unstarted' },
    labels: { nodes: label ? [{ name: label }] : [] },
    description: null as string | null,
    comments: { nodes: [] as Comment[] },
    inverseRelations: { nodes: [] as unknown[] },
    ...over
  });
  const merged = node('COD-5', 'agent:review', {
    state: { type: 'completed' },
    completedAt: '2026-09-01T12:00:00Z',
    comments: {
      nodes: [
        {
          body: `**Agent: PR ready**: ${PR}/1\n\nDone`,
          createdAt: '2026-09-01T00:00:00Z'
        },
        { body: 'one more thing', createdAt: '2026-09-02T00:00:00Z' }
      ]
    }
  });
  const open = (id: string) => node(id, 'agent:review');
  const rdy = node('COD-9', 'agent:ready');
  const row = (n: number, state: string, ticket: string | null = null) => ({
    pr: n,
    title: `title ${n}`,
    url: `${PR}/${n}`,
    state,
    ticket
  });
  const REN = {
    '800': row(800, 'conflicting'),
    '754': row(754, 'failing'),
    '760': row(760, 'fine'),
    '770': row(770, 'tended', 'COD-12')
  };
  const view = (issues: unknown[], ren: unknown = REN, limit = 5) =>
    run(
      `queue_view(${NOW}; ${limit}; {}; null; {}; ${JSON.stringify(ren)})`,
      issues
    ) as {
      next: Array<{ ticket: string; reason: string; detail: string | null }>;
      held: { tickets: string[]; free: Array<{ action: string }> };
      renovate: Array<Record<string, unknown>>;
    };

  it('lists tended and broken rows by PR number, never fine ones', () => {
    expect(view([]).renovate).toEqual([
      { pr: 754, title: 'title 754', state: 'failing', ticket: null },
      { pr: 770, title: 'title 770', state: 'tended', ticket: 'COD-12' },
      { pr: 800, title: 'title 800', state: 'conflicting', ticket: null }
    ]);
  });

  it('has no rows without renovate state', () => {
    expect(view([], {}).renovate).toEqual([]);
    expect(
      run(`queue_view(${NOW}; 5; {}; null; {})`, []) as { renovate: unknown[] }
    ).toMatchObject({ renovate: [] });
  });

  it('queues the untended broken PRs after a merged comment and before ready', () => {
    expect(view([rdy, merged]).next).toEqual([
      { ticket: 'COD-5', reason: 'merged comment', detail: null },
      { ticket: 'PR 754', reason: 'renovate', detail: 'failing' },
      { ticket: 'PR 800', reason: 'renovate', detail: 'conflicting' },
      { ticket: 'COD-9', reason: 'ready', detail: null }
    ]);
  });

  it('holds them, before the ready tickets, when the limit is full', () => {
    const r = view([open('COD-1'), rdy], REN, 1);
    expect(r.next).toEqual([]);
    expect(r.held.tickets).toEqual(['PR 754', 'PR 800', 'COD-9']);
  });

  it('frees the limit for a held PR even with no ready ticket', () => {
    const r = view([open('COD-1')], REN, 1);
    expect(r.held.tickets).toEqual(['PR 754', 'PR 800']);
    expect(r.held.free.map((f) => f.action)).toEqual(['review', 'limit']);
  });

  describe('attended', () => {
    const attended = (issues: unknown[]) =>
      run(
        `attended(${NOW}; 5; {}; {}; ${JSON.stringify(REN)}) | [., attended_line]`,
        issues
      ) as [Record<string, unknown>, string];

    it('picks the first broken PR', () => {
      const [pick, line] = attended([]);
      expect(pick).toMatchObject({
        verdict: 'run',
        ticket: 'PR 754',
        reason: 'renovate',
        detail: 'failing'
      });
      expect(line).toBe('run now: PR 754 renovate');
    });

    it('yields to a ticket before it', () => {
      const [pick] = attended([merged]);
      expect(pick).toMatchObject({ ticket: 'COD-5' });
    });

    it('leaves a tended-only queue idle', () => {
      const r = run(
        `attended(${NOW}; 5; {}; {}; ${JSON.stringify({ '770': REN['770'] })})`,
        []
      );
      expect(r).toMatchObject({ verdict: 'idle' });
    });
  });

  it('lists failing PRs before conflicting ones, whatever the number', () => {
    const ren = { '700': row(700, 'conflicting'), '754': row(754, 'failing') };
    expect(view([], ren).next).toEqual([
      { ticket: 'PR 754', reason: 'renovate', detail: 'failing' },
      { ticket: 'PR 700', reason: 'renovate', detail: 'conflicting' }
    ]);
  });

  it('keeps PR-number order within failing and conflicting groups', () => {
    const ren = {
      '900': row(900, 'failing'),
      '700': row(700, 'conflicting'),
      '800': row(800, 'failing'),
      '600': row(600, 'conflicting')
    };
    expect(view([], ren).next.map((n) => n.ticket)).toEqual([
      'PR 800',
      'PR 900',
      'PR 600',
      'PR 700'
    ]);
  });

  describe('launch', () => {
    const guards = {
      session: null,
      locked: false,
      last: null
    };
    const launch = (detail: string) =>
      run(`launch(${JSON.stringify(guards)})`, {
        verdict: 'run',
        ticket: 'PR 754',
        reason: 'renovate',
        detail
      }) as { key: string; action: string; reason: string | null };

    it('launches a failing PR under a key without spaces in the ticket', () => {
      expect(launch('failing')).toMatchObject({
        key: 'PR-754 renovate',
        action: 'launch',
        reason: null
      });
    });

    it('launches the attended pick when a lower-numbered PR conflicts', () => {
      const ren = {
        '700': row(700, 'conflicting'),
        '754': row(754, 'failing')
      };
      const r = run(
        `attended(${NOW}; 5; {}; {}; ${JSON.stringify(ren)}) | launch(${JSON.stringify(guards)})`,
        []
      );
      expect(r).toMatchObject({
        key: 'PR-754 renovate',
        action: 'launch',
        reason: null
      });
    });

    it('leaves a conflicting PR to an attended session', () => {
      expect(launch('conflicting')).toMatchObject({
        key: 'PR-754 renovate',
        action: 'skip',
        reason: 'a Renovate conflict waits for an attended session'
      });
    });
  });
});

describe('parents to close', () => {
  type State = 'completed' | 'canceled' | 'duplicate' | 'started' | 'backlog';
  const child = (identifier: string, type: State, labels: string[] = []) => ({
    identifier,
    state: { type },
    labels: { nodes: labels.map((name) => ({ name })) }
  });
  const parent = (
    children: ReturnType<typeof child>[],
    extra: Record<string, unknown> = {}
  ) => ({
    id: 'uuid-100',
    identifier: 'COD-100',
    state: { type: 'started' },
    team: { key: 'COD' },
    labels: { nodes: [] },
    children: { nodes: children, pageInfo: { hasNextPage: false } },
    ...extra
  });
  const STATES = [
    { id: 'st-canceled', name: 'Canceled', type: 'canceled', position: 5 },
    { id: 'st-shipped', name: 'Shipped', type: 'completed', position: 3 },
    { id: 'st-done', name: 'Done', type: 'completed', position: 4 }
  ];
  // The PARENTS response: each closed sub-issue carries its parent, so one parent can repeat
  const response = (parents: unknown[], states: unknown[] = STATES) => ({
    data: {
      issues: { nodes: parents.map((p) => ({ parent: p })) },
      teams: { nodes: [{ states: { nodes: states } }] }
    }
  });
  const closes = (p: unknown) => run('parent_to_close', p);

  it('closes a split whose sub-issues are all Done', () => {
    expect(
      closes(
        parent([
          child('COD-101', 'completed', ['agent:review']),
          child('COD-102', 'completed', ['agent:review'])
        ])
      )
    ).toBe(true);
  });

  it('closes a split whose sub-issues had their agent labels cleared', () => {
    const cleared = {
      ...child('COD-101', 'completed', ['improvement']),
      agentComments: {
        nodes: [{ body: '**Agent: label cleared** agent:review' }]
      }
    };
    expect(
      closes(parent([cleared, child('COD-102', 'completed', ['improvement'])]))
    ).toBe(true);
  });

  it('closes a split with Done and Canceled sub-issues', () => {
    expect(
      closes(
        parent([
          child('COD-101', 'completed', ['agent:review']),
          child('COD-102', 'canceled')
        ])
      )
    ).toBe(true);
  });

  it('closes a split with Done and Duplicate sub-issues', () => {
    expect(
      closes(
        parent([
          child('COD-101', 'completed', ['agent:review']),
          child('COD-102', 'duplicate')
        ])
      )
    ).toBe(true);
  });

  it.each([
    [
      'every sub-issue was a duplicate',
      parent([
        child('COD-101', 'duplicate', ['agent:review']),
        child('COD-102', 'duplicate')
      ])
    ],
    [
      'every sub-issue was canceled or a duplicate',
      parent([
        child('COD-101', 'canceled', ['agent:review']),
        child('COD-102', 'duplicate')
      ])
    ],
    [
      'every sub-issue was canceled',
      parent([
        child('COD-101', 'canceled', ['agent:review']),
        child('COD-102', 'canceled')
      ])
    ],
    [
      'a sub-issue is still open',
      parent([
        child('COD-101', 'completed', ['agent:review']),
        child('COD-102', 'backlog')
      ])
    ],
    [
      'no sub-issue was agent work',
      parent([child('COD-101', 'completed', ['improvement'])])
    ],
    [
      'the parent waits on a question',
      parent([child('COD-101', 'completed', ['agent:review'])], {
        labels: { nodes: [{ name: 'agent:needs-input' }] }
      })
    ],
    [
      'a session holds the parent',
      parent([child('COD-101', 'completed', ['agent:review'])], {
        labels: { nodes: [{ name: 'agent:working' }] }
      })
    ],
    [
      'the parent is queued again',
      parent([child('COD-101', 'completed', ['agent:review'])], {
        labels: { nodes: [{ name: 'agent:ready' }] }
      })
    ],
    [
      'the parent belongs to another repo',
      parent([child('COD-101', 'completed', ['agent:review'])], {
        labels: { nodes: [{ name: 'nx-plugins' }] }
      })
    ],
    [
      'the parent is in another team',
      parent([child('COD-101', 'completed', ['agent:review'])], {
        team: { key: 'ENG' }
      })
    ],
    [
      'the parent is already closed',
      parent([child('COD-101', 'completed', ['agent:review'])], {
        state: { type: 'completed' }
      })
    ],
    [
      'the page of sub-issues is cut short',
      parent([child('COD-101', 'completed', ['agent:review'])], {
        children: {
          nodes: [child('COD-101', 'completed', ['agent:review'])],
          pageInfo: { hasNextPage: true }
        }
      })
    ],
    ['the parent has no sub-issues', parent([])]
  ])('keeps the parent open when %s', (_name, p) => {
    expect(closes(p)).toBe(false);
  });

  it('names each sub-issue and its end state, in number order', () => {
    expect(
      run(
        'close_comment',
        parent([
          child('COD-110', 'canceled'),
          child('COD-99', 'completed', ['agent:review'])
        ])
      )
    ).toBe(
      '**Agent: closed** all sub-issues are closed: COD-99 (Done), COD-110 (Canceled).'
    );
  });

  it('names a Duplicate sub-issue as such', () => {
    expect(
      run(
        'close_comment',
        parent([
          child('COD-102', 'duplicate'),
          child('COD-99', 'completed', ['agent:review'])
        ])
      )
    ).toBe(
      '**Agent: closed** all sub-issues are closed: COD-99 (Done), COD-102 (Duplicate).'
    );
  });

  describe('done_state', () => {
    it('takes the completed state named Done', () => {
      expect(run('done_state', STATES)).toBe('st-done');
    });

    it('falls back to the first completed state by position', () => {
      expect(
        run('done_state', [
          { id: 'b', name: 'Released', type: 'completed', position: 9 },
          { id: 'a', name: 'Shipped', type: 'completed', position: 2 }
        ])
      ).toBe('a');
    });

    it('is null without a completed state', () => {
      expect(run('done_state', [STATES[0]])).toBeNull();
    });
  });

  it('lists each ready parent once, with its state and comment', () => {
    const ready = parent([child('COD-101', 'completed', ['agent:review'])]);
    const open = parent([child('COD-201', 'backlog', ['agent:ready'])], {
      id: 'uuid-200',
      identifier: 'COD-200'
    });
    expect(
      run('parents_to_close([])', response([ready, ready, open, null]))
    ).toEqual({
      state: 'st-done',
      parents: [
        {
          id: 'uuid-100',
          identifier: 'COD-100',
          comment:
            '**Agent: closed** all sub-issues are closed: COD-101 (Done).'
        }
      ]
    });
  });

  it('never closes a parent it closed before, since a reopen is Håkan’s', () => {
    const ready = parent([child('COD-101', 'completed', ['agent:review'])]);
    expect(
      run('parents_to_close(["COD-100"]) | .parents', response([ready]))
    ).toEqual([]);
  });

  describe('parts_to_label_list', () => {
    const blocker = (id: string, type: string) => ({
      type: 'blocks',
      issue: {
        identifier: id,
        state: { type },
        labels: { nodes: [{ name: 'agent:review' }] }
      }
    });
    const part = (id: string, over: Record<string, unknown> = {}) => ({
      id: `uuid-${id}`,
      identifier: id,
      team: { key: 'COD' },
      parent: { identifier: 'COD-100', state: { type: 'started' } },
      state: { type: 'unstarted' },
      labels: { nodes: [] },
      description: 'A plain report.',
      inverseRelations: {
        nodes: [blocker('COD-2', 'canceled'), blocker('COD-1', 'completed')]
      },
      ...over
    });
    const list = (nodes: unknown[], labelled: string[] = []) =>
      run(`parts_to_label_list(${JSON.stringify(labelled)})`, {
        data: { issues: { nodes } }
      });

    it('labels the part, blockers in number order', () => {
      expect(list([part('COD-5')])).toEqual([
        {
          id: 'uuid-COD-5',
          identifier: 'COD-5',
          comment:
            '**Agent: labelled ready** every blocker is closed: COD-1 (Done), COD-2 (Canceled).',
          reason: 'every blocker is closed'
        }
      ]);
    });

    it('labels a part whose only blocker is a Duplicate', () => {
      expect(
        list([
          part('COD-5', {
            inverseRelations: { nodes: [blocker('COD-3', 'duplicate')] }
          })
        ])
      ).toEqual([
        {
          id: 'uuid-COD-5',
          identifier: 'COD-5',
          comment:
            '**Agent: labelled ready** every blocker is closed: COD-3 (Duplicate).',
          reason: 'every blocker is closed'
        }
      ]);
    });

    // A Done blocker with no agent label now, and what else makes it agent work
    const unlabelled = (over: Record<string, unknown>) => ({
      type: 'blocks',
      issue: {
        identifier: 'COD-3',
        state: { type: 'completed' },
        labels: { nodes: [] },
        ...over
      }
    });

    it.each([
      ['a split parent', { children: { nodes: [{ id: 'uuid-COD-31' }] } }],
      [
        'one whose label was cleared',
        {
          agentComments: {
            nodes: [
              {
                body: '**Agent: label cleared** agent:review (the ticket is Done with no hand-offs left).'
              }
            ]
          }
        }
      ]
    ])('labels a part whose blocker was %s', (_name, over) => {
      expect(
        list([
          part('COD-5', { inverseRelations: { nodes: [unlabelled(over)] } })
        ])
      ).toEqual([
        {
          id: 'uuid-COD-5',
          identifier: 'COD-5',
          comment:
            '**Agent: labelled ready** every blocker is closed: COD-3 (Done).',
          reason: 'every blocker is closed'
        }
      ]);
    });

    it.each([
      ['nothing else', {}],
      [
        'empty pages',
        { children: { nodes: [] }, agentComments: { nodes: [] } }
      ],
      [
        'a comment without the marker',
        { agentComments: { nodes: [{ body: 'Agent work, said a person' }] } }
      ],
      [
        'a refinement draft marker',
        {
          agentComments: {
            nodes: [{ body: '**Agent: draft** rewrite (mac)\n\nThe new text.' }]
          }
        }
      ],
      [
        'a refinement draft applied marker',
        {
          agentComments: {
            nodes: [{ body: '**Agent: draft applied** split (mac)\n\nDone.' }]
          }
        }
      ]
    ])(
      'skips a part whose only blocker never was agent work: %s',
      (_name, over) => {
        expect(
          list([
            part('COD-5', { inverseRelations: { nodes: [unlabelled(over)] } })
          ])
        ).toEqual([]);
      }
    );

    it('labels a part with no blockers, naming the parent', () => {
      const first = part('COD-5', {
        creator: { id: 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841' },
        createdAt: '2026-10-01T00:05:00Z',
        inverseRelations: { nodes: [] },
        parent: {
          identifier: 'COD-100',
          state: { type: 'started' },
          comments: {
            nodes: [
              {
                body: '**Agent: plan approved** ok',
                createdAt: '2026-10-01T00:00:00Z',
                user: { id: 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841' }
              }
            ]
          }
        }
      });
      expect(list([first])).toEqual([
        {
          id: 'uuid-COD-5',
          identifier: 'COD-5',
          comment:
            "**Agent: labelled ready** COD-100's split is approved and nothing blocks this part.",
          reason: "COD-100's split is approved"
        }
      ]);
    });

    it('skips a part with no blockers under an unapproved parent', () => {
      const first = part('COD-5', {
        creator: { id: 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841' },
        inverseRelations: { nodes: [] }
      });
      expect(list([first])).toEqual([]);
    });

    it('skips a part it labelled before', () => {
      expect(
        (
          list([part('COD-5'), part('COD-6')], ['COD-5']) as Array<{
            identifier: string;
          }>
        ).map((p) => p.identifier)
      ).toEqual(['COD-6']);
    });

    it.each([
      ['another team', { team: { key: 'ENG' } }],
      [
        'a report that asks first',
        { description: '**Ask me before implementing**' }
      ],
      ['an agent label', { labels: { nodes: [{ name: 'agent:ready' }] } }]
    ])('skips a part with %s', (_name, over) => {
      expect(list([part('COD-5', over)])).toEqual([]);
    });

    it('reads an empty response as nothing to label', () => {
      expect(run('parts_to_label_list([])', { data: {} })).toEqual([]);
    });
  });

  it('reads an empty response as nothing to close', () => {
    expect(run('parents_to_close([])', { data: {} })).toEqual({
      state: null,
      parents: []
    });
  });
});

describe('audit and tree', () => {
  const NOW = Date.parse('2026-10-11T12:00:00Z') / 1000;
  const iso = (secondsAgo: number) =>
    new Date((NOW - secondsAgo) * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
  const MIN = 60;
  const HOUR = 3600;
  const DAY = 86400;

  const node = (
    id: string,
    label: string | string[] | null,
    over: Record<string, unknown> = {}
  ) => ({
    identifier: id,
    title: `Title ${id}`,
    priority: 3,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: iso(DAY),
    completedAt: null as string | null,
    state: { type: 'started' },
    labels: {
      nodes: (label === null ? [] : Array.isArray(label) ? label : [label]).map(
        (name) => ({ name })
      )
    },
    description: null as string | null,
    comments: { nodes: [] as Comment[] },
    inverseRelations: { nodes: [] as unknown[] },
    parent: null as unknown,
    ...over
  });
  type Node = ReturnType<typeof node>;
  const claimLine = (ago: number, id = 'sess-1') =>
    `**Claim:** ${id} · \`/w\` · ${iso(ago).slice(0, 16)}Z\n**Next:** go\n`;
  const agentComment = (body: string, createdAt = '2026-10-01T00:00:00Z') => ({
    body,
    createdAt,
    user: { id: APP_ID, app: true }
  });
  const personComment = (body: string, createdAt = '2026-10-02T00:00:00Z') => ({
    body,
    createdAt,
    user: { id: PERSON_ID, app: false }
  });
  const prReady = (checklist: boolean) =>
    agentComment(
      `**Agent: PR ready**: ${PR}/1\n\n${checklist ? 'Hand-off checklist:\n- [ ] check' : 'Done'}`
    );
  const blocker = (
    id: string,
    type: string,
    completedAt: string | null,
    label: string | null = 'agent:ready'
  ) => ({
    type: 'blocks',
    issue: {
      identifier: id,
      completedAt,
      state: { type },
      labels: { nodes: label ? [{ name: label }] : [] }
    }
  });

  const audit = (
    issues: Node[],
    watch: Record<string, unknown> = {},
    launch: unknown = null,
    runnable: unknown[] = [],
    session: unknown = {}
  ) =>
    run(
      `audit(${NOW}; ${JSON.stringify(watch)}; ${JSON.stringify(launch)}; ${JSON.stringify(runnable)}; []; ${JSON.stringify(session)})`,
      issues
    ) as Array<{
      id: string;
      ticket: string;
      title: string | null;
      kind: string;
      what: string;
      fix: string;
    }>;
  const kinds = (...args: Parameters<typeof audit>) =>
    audit(...args).map((g) => `${g.ticket}:${g.kind}`);

  describe('held', () => {
    const planned =
      '| Step | What | Status |\n| -- | -- | -- |\n| 1 | x | Planned |\n';
    const held = (over: Record<string, unknown> = {}) =>
      node('COD-1', 'agent:needs-input', {
        description: planned,
        comments: { nodes: [personComment('go')] },
        inverseRelations: { nodes: [blocker('COD-9', 'started', null)] },
        ...over
      });

    it('names the open blocker', () => {
      const [g] = audit([held()]);
      expect(g).toMatchObject({
        id: 'COD-1:held',
        kind: 'held',
        title: 'Title COD-1'
      });
      expect(g?.fix).toContain('COD-9');
    });

    it('is no gap once the blocker is done', () => {
      expect(
        kinds([
          held({
            inverseRelations: {
              nodes: [blocker('COD-9', 'completed', iso(HOUR))]
            }
          })
        ])
      ).toEqual([]);
    });
  });

  describe('review-no-pr', () => {
    const review = node('COD-1', 'agent:review');

    it('flags a review with no PR when the watch has entries', () => {
      expect(kinds([review], { 'COD-2': { pr: 2, state: 'open' } })).toEqual([
        'COD-1:review-no-pr'
      ]);
      expect(
        kinds([review], { 'COD-1': { state: 'open' }, 'COD-2': { pr: 2 } })
      ).toEqual(['COD-1:review-no-pr']);
    });

    it('is no gap with a PR, or when the watch is empty', () => {
      expect(kinds([review], { 'COD-1': { pr: 1, state: 'open' } })).toEqual(
        []
      );
      expect(kinds([review], {})).toEqual([]);
    });
  });

  describe('agent:planned', () => {
    const plan = (status: string) =>
      `| Step | What | Status |\n| -- | -- | -- |\n| 1 | x | ${status} |\n`;

    describe('plan-unapproved', () => {
      const ready = (over: Record<string, unknown> = {}) =>
        node('COD-1', 'agent:ready', {
          description: plan('Planned'),
          history: {
            nodes: [
              {
                createdAt: '2026-10-01T00:00:00Z',
                actor: { id: PERSON_ID, app: false },
                addedLabels: [{ name: 'agent:ready' }]
              }
            ]
          },
          ...over
        });
      const queue = { id: APP_ID, app: true };

      it('is no gap when the queue added agent:ready, another gap covers it', () => {
        const history = {
          nodes: [
            {
              createdAt: '2026-10-01T00:00:00Z',
              actor: queue,
              addedLabels: [{ name: 'agent:ready' }]
            }
          ]
        };
        // ready_by_app already lists it elsewhere, so the audit stays quiet
        expect(kinds([ready({ history })])).toEqual([]);
      });

      it.each([
        ['a started plan', { description: plan('Done') }],
        [
          'a report that asks first',
          {
            description: `**Ask me before implementing**\n\n${plan('Planned')}`
          }
        ]
      ])('is a gap for %s', (_name, over) => {
        const [g] = audit([ready(over)]);
        expect(g).toMatchObject({
          id: 'COD-1:plan-unapproved',
          kind: 'plan-unapproved'
        });
        expect(g?.fix).toContain('agent:planned');
      });

      it('is a gap with no history entry, as nothing shows Håkan set the label', () => {
        expect(kinds([ready({ history: { nodes: [] } })])).toEqual([
          'COD-1:plan-unapproved'
        ]);
      });

      it('is no gap when the plan is promotable', () => {
        expect(kinds([ready()])).toEqual([]);
      });

      it('is no gap without a Status table', () => {
        expect(kinds([ready({ description: 'no table' })])).toEqual([]);
      });
    });

    it('has no held gap for a blocked agent:planned ticket', () => {
      expect(
        kinds([
          node('COD-1', 'agent:planned', {
            description: plan('Planned'),
            inverseRelations: { nodes: [blocker('COD-9', 'started', null)] }
          })
        ])
      ).not.toContain('COD-1:held');
    });

    it('is no gap when unblocked, or once the blocker is done', () => {
      expect(
        kinds([
          node('COD-1', 'agent:planned', { description: plan('Planned') })
        ])
      ).toEqual([]);
      expect(
        kinds([
          node('COD-1', 'agent:planned', {
            inverseRelations: {
              nodes: [blocker('COD-9', 'completed', iso(HOUR))]
            }
          })
        ])
      ).toEqual([]);
    });

    it('is no gap when the only blocker is a Duplicate', () => {
      expect(
        kinds([
          node('COD-1', 'agent:planned', {
            inverseRelations: {
              nodes: [blocker('COD-9', 'duplicate', null)]
            }
          })
        ])
      ).toEqual([]);
    });

    it('is a label-on-closed gap when the ticket is Done', () => {
      const [g] = audit([
        node('COD-1', 'agent:planned', {
          state: { type: 'completed' },
          completedAt: iso(HOUR)
        })
      ]);
      expect(g).toMatchObject({ kind: 'label-on-closed' });
      expect(g?.what).toBe('COD-1 is Done but still agent:planned');
    });
  });

  describe('merged-not-done', () => {
    const watch = { 'COD-1': { pr: 1, state: 'merged' } };

    it('flags an open ticket whose PR merged over an hour ago', () => {
      expect(
        kinds(
          [node('COD-1', 'agent:review', { updatedAt: iso(2 * HOUR) })],
          watch
        )
      ).toEqual(['COD-1:merged-not-done']);
    });

    it.each([
      [
        'merged just now',
        node('COD-1', 'agent:review', { updatedAt: iso(10 * MIN) })
      ],
      [
        'Done',
        node('COD-1', null, {
          state: { type: 'completed' },
          updatedAt: iso(2 * HOUR)
        })
      ]
    ])('is no gap when %s', (_name, issue) => {
      expect(kinds([issue], watch)).toEqual([]);
    });

    it('counts the hour from the stored merge time, not a later edit', () => {
      const merged = {
        'COD-1': { pr: 1, state: 'merged', mergedAt: iso(2 * HOUR) }
      };
      const recent = {
        'COD-1': { pr: 1, state: 'merged', mergedAt: iso(10 * MIN) }
      };
      const edited = node('COD-1', 'agent:review', { updatedAt: iso(5 * MIN) });
      expect(kinds([edited], merged)).toEqual(['COD-1:merged-not-done']);
      const old = node('COD-1', 'agent:review', { updatedAt: iso(2 * HOUR) });
      expect(kinds([old], recent)).toEqual([]);
    });

    it('tells how to fix it', () => {
      const [g] = audit(
        [node('COD-1', 'agent:review', { updatedAt: iso(2 * HOUR) })],
        watch
      );
      expect(g?.fix).toBe('The watch could not set COD-1 Done: set it Done');
    });
  });

  describe('handoff-reply', () => {
    const ready = { ...prReady(false), id: 'pr' };
    const reply = (ago: number, over: Record<string, unknown> = {}) => ({
      ...personComment('it broke', iso(ago)),
      id: 'r1',
      parent: { id: 'pr' },
      ...over
    });
    const ticket = (comments: unknown[], over: Record<string, unknown> = {}) =>
      node('COD-1', null, {
        state: { type: 'completed' },
        completedAt: iso(3 * HOUR),
        comments: { nodes: comments as Comment[] },
        ...over
      });

    it('flags a reply nobody answered after an hour', () => {
      const [g] = audit([ticket([ready, reply(2 * HOUR)])]);
      expect(g).toMatchObject({
        id: 'COD-1:handoff-reply',
        kind: 'handoff-reply',
        what: 'COD-1 has a reply to its hand-offs nobody answered',
        fix: 'Answer it on the ticket, or start an attended session'
      });
    });

    it('is no gap within the hour', () => {
      expect(kinds([ticket([ready, reply(30 * MIN)])])).toEqual([]);
    });

    it('is no gap once an agent answered', () => {
      const answer = agentComment('**Agent: suggestion** x', iso(HOUR));
      expect(kinds([ticket([ready, reply(2 * HOUR), answer])])).toEqual([]);
    });

    it.each(['canceled', 'duplicate', 'started'])(
      'is no gap on a %s ticket',
      (type) => {
        expect(
          kinds([ticket([ready, reply(2 * HOUR)], { state: { type } })])
        ).toEqual([]);
      }
    );

    it('is not a candidate', () => {
      const [g] = audit([ticket([ready, reply(2 * HOUR)])]);
      expect(g).not.toHaveProperty('candidate');
    });
  });

  describe('closed-pr', () => {
    const watch = { 'COD-1': { pr: 1, state: 'closed' } };

    it('flags a review whose PR closed', () => {
      expect(kinds([node('COD-1', 'agent:review')], watch)).toEqual([
        'COD-1:closed-pr'
      ]);
    });

    it('is no gap outside review', () => {
      expect(
        kinds(
          [node('COD-1', 'agent:working', { description: claimLine(60) })],
          watch
        )
      ).toEqual([]);
    });
  });

  describe('label-on-closed', () => {
    const done = { state: { type: 'completed' }, completedAt: iso(DAY) };

    it('says Duplicate for a duplicate ticket with an agent label', () => {
      const [g] = audit([
        node('COD-1', 'agent:review', { state: { type: 'duplicate' } })
      ]);
      expect(g).toMatchObject({ kind: 'label-on-closed' });
      expect(g?.what).toBe('COD-1 is Duplicate but still agent:review');
    });

    it('is no gap for a duplicate ticket without an agent label', () => {
      expect(
        kinds([node('COD-1', null, { state: { type: 'duplicate' } })])
      ).toEqual([]);
    });

    it.each([
      ['Done with agent:ready', node('COD-1', 'agent:ready', done)],
      ['Done with agent:working', node('COD-1', 'agent:working', done)],
      ['Done with agent:needs-input', node('COD-1', 'agent:needs-input', done)],
      [
        'Canceled with agent:review',
        node('COD-1', 'agent:review', { state: { type: 'canceled' } })
      ],
      [
        'Done review with its only hand-off struck',
        node('COD-1', 'agent:review', {
          ...done,
          comments: {
            nodes: [
              agentComment(
                `**Agent: PR ready**: ${PR}/1\n\nHand-off checklist:\n- [ ] ~~check~~ not needed`
              )
            ]
          }
        })
      ],
      [
        'Done review, PR ready, no hand-offs',
        node('COD-1', 'agent:review', {
          ...done,
          comments: { nodes: [prReady(false)] }
        })
      ]
    ])('flags %s', (_name, issue) => {
      expect(kinds([issue])).toEqual(['COD-1:label-on-closed']);
    });

    it.each([
      [
        'Done review with an open hand-off',
        node('COD-1', 'agent:review', {
          ...done,
          comments: { nodes: [prReady(true)] }
        })
      ],
      [
        'Done review with no PR-ready comment',
        node('COD-1', 'agent:review', done)
      ],
      ['Done with no label', node('COD-1', null, done)]
    ])('is no gap for %s', (_name, issue) => {
      expect(kinds([issue])).toEqual([]);
    });

    it('says the scheduler clears it', () => {
      const [g] = audit([node('COD-1', 'agent:ready', done)]);
      expect(g?.fix).toBe(
        'The scheduler clears it on its next run; if it stays, remove it'
      );
    });

    it.each(['canceled', 'duplicate'])(
      'tells Håkan to close the PR first for a %s ticket with agent:review',
      (type) => {
        const [g] = audit([
          node('COD-1', ['agent:review', 'agent:ready'], {
            state: { type }
          })
        ]);
        expect(g?.fix).toBe(
          'Close its PR if it is still open, then remove the label'
        );
      }
    );

    it('says the scheduler clears a Canceled ticket without agent:review', () => {
      const [g] = audit([
        node('COD-1', 'agent:ready', { state: { type: 'canceled' } })
      ]);
      expect(g?.fix).toMatch(/^The scheduler clears it on its next run/);
    });
  });

  describe('labels_to_clear', () => {
    const done = { state: { type: 'completed' }, completedAt: iso(DAY) };
    // Done over 7 days ago, so agent:review no longer waits on another host's watch
    const old = { completedAt: iso(8 * DAY) };
    // A CLOSED_LABELLED node: label ids, the issue id and the team
    const closed = (
      label: string | string[] | null,
      over: Record<string, unknown> = {}
    ) => {
      const n = node('COD-1', label, {
        id: 'uuid-1',
        team: { key: 'COD' },
        ...done,
        ...over
      });
      return {
        ...n,
        labels: {
          nodes: n.labels.nodes.map((l) => ({ ...l, id: `id-${l.name}` }))
        }
      };
    };
    const clear = (nodes: unknown[], watch: Record<string, unknown> = {}) =>
      run(`labels_to_clear(${NOW}; ${JSON.stringify(watch)})`, {
        data: { issues: { nodes } }
      }) as Array<{
        id: string;
        identifier: string;
        labels: string[];
        remove: string[];
        comment: string;
      }>;
    const blocks = (type: string, label: string | null) => ({
      nodes: [
        {
          type: 'blocks',
          relatedIssue: {
            identifier: 'COD-2',
            state: { type },
            labels: { nodes: label ? [{ name: label }] : [] }
          }
        }
      ]
    });

    it('clears agent:review from a Done ticket with no hand-offs left, keeping other labels', () => {
      expect(
        clear([
          closed(['agent:review', 'bug'], {
            ...old,
            comments: { nodes: [prReady(false)] }
          })
        ])
      ).toEqual([
        {
          id: 'uuid-1',
          identifier: 'COD-1',
          labels: ['agent:review'],
          remove: ['id-agent:review'],
          comment:
            '**Agent: label cleared** agent:review (the ticket is Done with no hand-offs left).'
        }
      ]);
    });

    it('keeps agent:review when the watch failed this run, clearing the rest', () => {
      const n = closed(['agent:review', 'agent:working'], {
        ...old,
        comments: { nodes: [prReady(false)] }
      });
      const stale = (fresh: boolean) =>
        run(`labels_to_clear(${NOW}; {}; ${fresh})`, {
          data: { issues: { nodes: [n] } }
        }) as Array<{ labels: string[] }>;
      expect(stale(false).map((c) => c.labels)).toEqual([['agent:working']]);
      expect(stale(true).map((c) => c.labels)).toEqual([
        ['agent:working', 'agent:review']
      ]);
    });

    it.each([
      ['Done with agent:planned', closed('agent:planned'), ['agent:planned']],
      [
        'Canceled with agent:working',
        closed('agent:working', { state: { type: 'canceled' } }),
        ['agent:working']
      ],
      [
        'Duplicate with agent:ready',
        closed('agent:ready', { state: { type: 'duplicate' } }),
        ['agent:ready']
      ]
    ])('clears %s', (_name, issue, labels) => {
      expect(clear([issue]).map((c) => c.labels)).toEqual([labels]);
    });

    it('takes agent:review along when it is due too', () => {
      expect(
        clear([
          closed(['agent:needs-input', 'agent:review'], {
            ...old,
            comments: { nodes: [prReady(false)] }
          })
        ])[0]?.remove
      ).toEqual(['id-agent:needs-input', 'id-agent:review']);
    });

    it('says the audit’s words in the comment', () => {
      expect(
        clear([closed('agent:ready', { state: { type: 'canceled' } })])[0]
          ?.comment
      ).toBe('**Agent: label cleared** agent:ready (the ticket is Canceled).');
    });

    it('joins the cleared labels in the comment', () => {
      expect(
        clear([
          closed(['agent:ready', 'agent:planned'], {
            state: { type: 'duplicate' }
          })
        ])[0]?.comment
      ).toBe(
        '**Agent: label cleared** agent:ready, agent:planned (the ticket is Duplicate).'
      );
    });

    it.each([
      [
        'an open hand-off',
        closed('agent:review', { comments: { nodes: [prReady(true)] } })
      ],
      ['no PR-ready comment', closed('agent:review')],
      [
        'a comment page cut short',
        closed('agent:review', {
          comments: { nodes: [prReady(false)], pageInfo: { hasNextPage: true } }
        })
      ],
      ['an open ticket', closed('agent:ready', { state: { type: 'started' } })],
      ['no agent label', closed('bug')],
      ['another repo', closed(['agent:ready', 'nx-plugins'])],
      ['another team', closed('agent:ready', { team: { key: 'ENG' } })]
    ])('keeps the label with %s', (_name, issue) => {
      expect(clear([issue])).toEqual([]);
    });

    // Its cleared comment keeps it agent work for the part it blocks (split_ready)
    it.each([
      ['an unlabelled open issue', blocks('backlog', null)],
      ['a labelled open issue', blocks('backlog', 'agent:ready')],
      ['a closed one', blocks('completed', null)]
    ])('clears a ticket that blocks %s', (_name, relations) => {
      expect(clear([closed('agent:ready', { relations })])).toHaveLength(1);
    });

    it.each(['canceled', 'duplicate'])(
      'always keeps agent:review on a %s ticket, clearing the rest',
      (type) => {
        const issue = closed(['agent:review', 'agent:ready'], {
          state: { type }
        });
        expect(clear([issue])[0]?.labels).toEqual(['agent:ready']);
        expect(
          clear([issue], { 'COD-1': { pr: 1, state: 'open' } })[0]?.labels
        ).toEqual(['agent:ready']);
        expect(
          clear([issue], { 'COD-1': { pr: 1, state: 'closed' } })[0]?.labels
        ).toEqual(['agent:ready']);
      }
    );

    it('clears nothing from a Canceled ticket whose only label is agent:review', () => {
      expect(
        clear([closed('agent:review', { state: { type: 'canceled' } })])
      ).toEqual([]);
    });

    it('keeps agent:review on a Done ticket merged within 7 days that this host does not watch', () => {
      const issue = closed('agent:review', {
        comments: { nodes: [prReady(false)] }
      });
      expect(clear([issue])).toEqual([]);
      expect(
        clear([closed('agent:review', { ...done, completedAt: iso(6 * DAY) })])
      ).toEqual([]);
    });

    it('still clears the other labels on a recent Done ticket that is not watched', () => {
      const issue = closed(['agent:review', 'agent:ready'], {
        comments: { nodes: [prReady(false)] }
      });
      expect(clear([issue])[0]?.labels).toEqual(['agent:ready']);
    });

    it('clears agent:review once the Done ticket is over 7 days old and not watched', () => {
      const issue = closed('agent:review', {
        ...old,
        comments: { nodes: [prReady(false)] }
      });
      expect(clear([issue]).map((c) => c.labels)).toEqual([['agent:review']]);
    });

    it('clears agent:review from a recent Done ticket this host watches, deploy not holding', () => {
      const issue = closed('agent:review', {
        comments: { nodes: [prReady(false)] }
      });
      const watch = {
        'COD-1': { pr: 1, state: 'merged', mergedAt: iso(2 * DAY) }
      };
      expect(clear([issue], watch).map((c) => c.labels)).toEqual([
        ['agent:review']
      ]);
    });

    it('keeps agent:review on a Done ticket while its deploy holds', () => {
      const issue = closed('agent:review', {
        comments: { nodes: [prReady(false)] }
      });
      const held = {
        'COD-1': {
          pr: 1,
          state: 'merged',
          mergedAt: iso(HOUR),
          autoMerge: { tries: 1 }
        }
      };
      expect(clear([issue], held)).toEqual([]);
    });

    it('agrees with the audit on every ticket it clears', () => {
      const issues = [
        closed('agent:review', {
          ...old,
          comments: { nodes: [prReady(false)] }
        }),
        closed('agent:planned', { identifier: 'COD-3' }),
        closed('agent:review', {
          identifier: 'COD-4',
          comments: { nodes: [prReady(true)] }
        })
      ];
      const gaps = audit(issues as Node[])
        .filter((g) => g.kind === 'label-on-closed')
        .map((g) => g.ticket);
      expect(clear(issues).map((c) => c.identifier)).toEqual(gaps);
    });
  });

  describe('two-labels', () => {
    it('names both labels', () => {
      const [g] = audit([node('COD-1', ['agent:ready', 'agent:review'])]);
      expect(g).toMatchObject({ kind: 'two-labels' });
      expect(g?.fix).toContain('agent:ready, agent:review');
    });

    it('is no gap with one label', () => {
      expect(kinds([node('COD-1', ['agent:review', 'bug'])])).toEqual([]);
    });
  });

  describe('needs-input-no-question', () => {
    const waiting = (comments: unknown[]) =>
      node('COD-1', 'agent:needs-input', { comments: { nodes: comments } });

    it.each([
      ['no comment at all', []],
      [
        'an agent comment that asks nothing',
        [agentComment('**Agent: note** fyi')]
      ],
      [
        'a person comment older than an agent note',
        [
          personComment('hi', '2026-09-01T00:00:00Z'),
          agentComment('**Agent: done** x')
        ]
      ]
    ])('flags %s', (_name, comments) => {
      expect(kinds([waiting(comments)])).toEqual([
        'COD-1:needs-input-no-question'
      ]);
    });

    it.each([
      ['**Agent needs input** which?'],
      ['**Agent needs input** `gate:rerun`: which?'],
      ['**Agent: needs input** which?'],
      ['  **Agent: plan ready** read it']
    ])('is no gap for %j', (body) => {
      expect(kinds([waiting([agentComment(body)])])).toEqual([]);
    });

    it('is no gap when an agent note follows the question', () => {
      expect(
        kinds([
          waiting([
            agentComment('**Agent needs input** q', '2026-10-01T00:00:00Z'),
            agentComment('**Agent:** rebased', '2026-10-03T00:00:00Z')
          ])
        ])
      ).toEqual([]);
    });

    it('is a gap when only a note follows the last human comment', () => {
      expect(
        kinds([
          waiting([
            agentComment('**Agent needs input** q', '2026-10-01T00:00:00Z'),
            personComment('hm', '2026-10-02T00:00:00Z'),
            agentComment('**Agent:** took over', '2026-10-03T00:00:00Z')
          ])
        ])
      ).toEqual(['COD-1:needs-input-no-question']);
    });

    it('is no gap once answered', () => {
      expect(
        kinds([waiting([agentComment('**Agent: note**'), personComment('ok')])])
      ).toEqual([]);
    });
  });

  describe('unlabelled', () => {
    const sub = (
      completedAt: string | null,
      description: string | null = '**Ask me before implementing**'
    ) =>
      node('COD-2', null, {
        description,
        state: { type: 'unstarted' },
        parent: { identifier: 'COD-1', title: 'P', state: { type: 'started' } },
        inverseRelations: {
          nodes: [blocker('COD-3', 'completed', completedAt)]
        }
      });

    it('flags a sub-issue ready to label for over a day', () => {
      expect(kinds([sub(iso(2 * DAY))])).toEqual(['COD-2:unlabelled']);
    });

    describe('a part with no blockers', () => {
      const first = (approvedAgo: number, createdAgo: number) =>
        node('COD-2', null, {
          description: '**Ask me before implementing**',
          state: { type: 'unstarted' },
          createdAt: iso(createdAgo),
          creator: { id: APP_ID },
          parent: {
            identifier: 'COD-1',
            title: 'P',
            state: { type: 'started' },
            comments: {
              nodes: [
                {
                  body: '**Agent: plan approved** ok',
                  createdAt: iso(approvedAgo),
                  user: { id: APP_ID, app: true }
                }
              ]
            }
          },
          inverseRelations: { nodes: [] }
        });

      it('ages from the split’s approval, not its own creation', () => {
        expect(kinds([first(36 * HOUR, 20 * HOUR)])).toEqual([
          'COD-2:unlabelled'
        ]);
        expect(kinds([first(HOUR, HOUR)])).toEqual([]);
      });
    });

    it('is no gap for a recent or undated blocker', () => {
      expect(kinds([sub(iso(HOUR))])).toEqual([]);
      expect(kinds([sub(null)])).toEqual([]);
    });

    it('is no gap for a part the scheduler labels itself', () => {
      expect(kinds([sub(iso(2 * DAY), 'A plain report.')])).toEqual([]);
    });
  });

  describe('launch-guard', () => {
    const stamp = '2026-12-07T23:00:00.000Z';
    const runnable = [
      { ticket: 'COD-1', reason: 'answered', detail: null, stamp },
      { ticket: 'PR 754', reason: 'renovate', detail: 'failing', stamp: null }
    ];

    it('flags a launch key still runnable after two launches', () => {
      expect(
        kinds([], {}, { key: 'COD-1 answered', launches: 2 }, runnable)
      ).toEqual(['COD-1:launch-guard']);
    });

    it('flags one ended launch whose ticket is unchanged', () => {
      expect(
        kinds(
          [],
          {},
          { key: 'COD-1 answered', launches: 1, stamp, ended: true },
          runnable
        )
      ).toEqual(['COD-1:launch-guard']);
    });

    it('flags a refunded untried launch whose ticket is unchanged', () => {
      expect(
        kinds(
          [],
          {},
          {
            key: 'COD-1 answered',
            launches: 0,
            refunded: true,
            stamp,
            ended: true
          },
          runnable
        )
      ).toEqual(['COD-1:launch-guard']);
    });

    it('flags a carried wait whose ticket is unchanged', () => {
      expect(
        kinds(
          [],
          {},
          {
            key: 'COD-9 answered',
            launches: 1,
            waits: { 'COD-1 answered': stamp }
          },
          runnable
        )
      ).toEqual(['COD-1:launch-guard']);
    });

    it.each([
      ['one launch', { key: 'COD-1 answered', launches: 1 }],
      [
        'one launch still running',
        { key: 'COD-1 answered', launches: 1, stamp }
      ],
      [
        'one ended launch whose ticket changed',
        {
          key: 'COD-1 answered',
          launches: 1,
          stamp: '2026-12-07T22:00:00.000Z',
          ended: true
        }
      ],
      ['a Renovate key', { key: 'PR-754 renovate', launches: 2 }],
      ['a ticket no longer runnable', { key: 'COD-9 answered', launches: 2 }],
      [
        'another reason on the ticket',
        { key: 'COD-1 merged comment', launches: 2 }
      ],
      ['no launch file', null]
    ])('is no gap for %s', (_name, launch) => {
      expect(kinds([], {}, launch, runnable)).toEqual([]);
    });
  });

  describe('untaken', () => {
    const runnable = [
      { ticket: 'COD-1', reason: 'answered', detail: null, stamp: null }
    ];
    const idle = (minutes: number) =>
      node('COD-1', 'agent:ready', { updatedAt: iso(minutes * MIN) });
    const skipped = { key: 'COD-9 answered', launches: 1 };
    // A session polls on another ticket, so the scheduler leaves the top item to it
    const polling = {
      state: 'alive',
      detail: 'polling',
      sessions: [{ ticket: 'COD-7', state: 'polling' }]
    };

    it('flags the top runnable item idle 16 minutes after a skipped launch', () => {
      const [g] = audit([idle(16)], {}, skipped, runnable, polling);
      expect(g).toMatchObject({ id: 'COD-1:untaken', kind: 'untaken' });
      expect(g.what).toBe(
        "COD-1: answered, not resumed, the agent's step, untaken for 16 min"
      );
      expect(g.fix).toContain('cdwr agent attend COD-1');
    });

    describe('clock from the item', () => {
      const resolved = (since: string, detail = 'success') => [
        {
          ticket: 'COD-1',
          reason: 'parked wait resolved',
          detail,
          stamp: null,
          since
        }
      ];
      const working = (minutes: number, label = 'agent:working') =>
        node('COD-1', label, { updatedAt: iso(minutes * MIN) });

      it('is no gap when the wait resolved 10 minutes ago, the ticket 40 old', () => {
        expect(
          kinds([working(40)], {}, skipped, resolved(iso(10 * MIN)), polling)
        ).toEqual([]);
      });

      it('flags it 16 minutes after the wait resolved and names the step', () => {
        const [g] = audit(
          [working(40)],
          {},
          skipped,
          resolved(iso(16 * MIN)),
          polling
        );
        expect(g?.what).toContain('PR ready not posted');
        expect(g?.what).toContain('untaken for 16 min');
      });

      it('holds a ticket updated after the resolution until 15 min after the update', () => {
        expect(
          kinds([working(2)], {}, skipped, resolved(iso(16 * MIN)), polling)
        ).toEqual([]);
        expect(
          kinds([working(15)], {}, skipped, resolved(iso(30 * MIN)), polling)
        ).toEqual(['COD-1:untaken']);
      });

      it('reads the report case: CI green 11:49, ticket updated 11:40', () => {
        const at = (clock: string) =>
          run(
            `audit(${Date.parse(clock) / 1000}; {}; ${JSON.stringify(skipped)}; ${JSON.stringify(resolved('2026-12-31T11:49:00Z'))}; []; ${JSON.stringify(polling)})`,
            [
              node('COD-1', 'agent:working', {
                updatedAt: '2026-12-31T11:40:00Z'
              })
            ]
          ) as Array<{ kind: string }>;
        expect(at('2026-12-31T12:03:00Z')).toEqual([]);
        expect(at('2026-12-31T12:04:00Z').map((g) => g.kind)).toEqual([
          'untaken'
        ]);
      });

      it.each([
        ['success', 'agent:review', 'review addressed not posted'],
        [
          'reviewed',
          'agent:review',
          'Copilot reviewed, Copilot round not started'
        ],
        [
          'no review',
          'agent:review',
          'no Copilot review, Copilot round not started'
        ],
        ['failure', 'agent:working', 'CI failed, fix not started'],
        ['timeout', 'agent:working', 'CI timed out, not read yet'],
        ['merged', 'agent:review', 'PR merged, not wrapped up'],
        ['closed', 'agent:review', 'PR closed, not wrapped up']
      ])('names the step of a %s wait on %s', (detail, label, text) => {
        const [g] = audit(
          [working(40, label)],
          {},
          skipped,
          resolved(iso(20 * MIN), detail),
          polling
        );
        expect(g?.what).toContain(text);
      });

      it.each([
        ['plan approved', 'plan approved, implementation not started'],
        ['take over', 'claim stale, not taken over'],
        ['review feedback', 'review feedback, not addressed'],
        ['conflicts with main', 'conflicts with main, not rebased'],
        ['merge queue failed', 'merge queue refused, not fixed'],
        ['merged comment', 'comment on a merged ticket, not answered'],
        ['merge checks', 'merge checks, not run'],
        ['something new', 'something new, not taken']
      ])('names the step of a %s item', (reason, text) => {
        const [g] = audit(
          [working(40)],
          {},
          skipped,
          [{ ticket: 'COD-1', reason, detail: null, stamp: null }],
          polling
        );
        expect(g?.what).toContain(text);
      });
    });

    it('is no gap while the only session is in a turn, busy elsewhere', () => {
      const busy = {
        state: 'alive',
        detail: 'working',
        sessions: [{ ticket: 'COD-7', state: 'working' }]
      };
      expect(kinds([idle(16)], {}, skipped, runnable, busy)).toEqual([]);
    });

    it('flags it when the last launch of the key was of an older state', () => {
      const old = {
        key: 'COD-1 answered',
        launches: 1,
        stamp: '2026-01-01T00:00:00.000Z'
      };
      expect(kinds([idle(16)], {}, old, runnable, polling)).toEqual([
        'COD-1:untaken'
      ]);
    });

    it('is no gap with no live session, when a held launch says why itself', () => {
      expect(kinds([idle(16)], {}, skipped, runnable)).toEqual([]);
    });

    it('is no gap when the ticket moved 10 minutes ago', () => {
      expect(kinds([idle(10)], {}, skipped, runnable, polling)).toEqual([]);
    });

    it('is no gap when a live session names the ticket', () => {
      expect(
        kinds([idle(16)], {}, skipped, runnable, {
          state: 'alive',
          sessions: [{ ticket: 'COD-1' }]
        })
      ).toEqual([]);
    });

    it('is no gap when the last launch took the item', () => {
      expect(
        kinds([idle(16)], {}, { key: 'COD-1 answered', launches: 1 }, runnable)
      ).toEqual([]);
    });

    // COD-1099: a live session's fresh claim holds the item, so that session takes it
    it('is no gap when a fresh claim holds the top item', () => {
      expect(
        kinds(
          [idle(16)],
          {},
          skipped,
          [{ ...runnable[0], heldBy: 'mac-sess' }],
          polling
        )
      ).toEqual([]);
    });

    it('is no gap when a live session holds a resolved park', () => {
      const parkedItem = {
        ticket: 'COD-1',
        reason: 'parked wait resolved',
        detail: 'success',
        stamp: null,
        since: iso(30 * MIN),
        heldBy: 'mac-sess'
      };
      expect(
        kinds(
          [node('COD-1', 'agent:working', { updatedAt: iso(40 * MIN) })],
          {},
          skipped,
          [parkedItem],
          polling
        )
      ).toEqual([]);
    });
  });

  it('skips tickets of another repo and sorts by number', () => {
    expect(
      kinds([
        node('COD-12', ['agent:ready', 'agent:review']),
        node('COD-5', ['agent:ready', 'agent:review']),
        node('COD-7', ['agent:ready', 'agent:review', 'nx-plugins'])
      ])
    ).toEqual(['COD-5:two-labels', 'COD-12:two-labels']);
  });

  describe('candidate rules', () => {
    const table = (rows: Array<[string, string]>, heading = '## Status') =>
      `Intro\n\n${heading}\n\n| Step | What | Status |\n| -- | -- | -- |\n${rows
        .map(([w, st], i) => `| ${i + 1} | ${w} | ${st} |`)
        .join('\n')}\n\nAfter\n`;
    const done = (over: Record<string, unknown> = {}) =>
      node('COD-1', null, {
        state: { type: 'completed' },
        completedAt: iso(2 * DAY),
        ...over
      });
    const wideKinds = (issues: Node[], wide: Node[] = []) =>
      (
        run(
          `audit(${NOW}; {}; null; []; ${JSON.stringify(wide)})`,
          issues
        ) as Array<{ ticket: string; kind: string; what: string }>
      ).map((g) => `${g.ticket}:${g.kind}`);

    describe('State column and short wording', () => {
      const kid = (id: string, type: string) => ({
        identifier: id,
        title: id,
        state: { type },
        labels: { nodes: [] }
      });
      const description = [
        '## Status',
        '',
        '| # | State | Note |',
        '| -- | -- | -- |',
        '| COD-714 | open | |',
        '| COD-715 | blocked | after COD-714 |',
        '| COD-712 | open | decision gate: Håkan picks the option |',
        ''
      ].join('\n');
      const parent = () =>
        node('COD-711', null, {
          description,
          children: {
            nodes: [
              kid('COD-714', 'completed'),
              kid('COD-715', 'completed'),
              kid('COD-712', 'unstarted')
            ]
          }
        });
      const gaps = (issues: Node[]) =>
        run(`audit(${NOW}; {}; null; []; [])`, issues) as Array<{
          ticket: string;
          kind: string;
          what: string;
          rows?: string[];
          candidate?: boolean;
        }>;

      it('reads the column headed State, and keeps what short', () => {
        const g = gaps([parent()]).find(
          (x) => x.kind === 'parent-status-stale'
        );
        expect(g).toMatchObject({
          ticket: 'COD-711',
          candidate: true,
          what: "COD-711's Status table disagrees with 2 sub-issues (COD-714, COD-715)"
        });
        expect(g?.rows).toHaveLength(2);
      });

      it('says sub-issue in the singular for one', () => {
        const one = parent();
        one.description = (one.description ?? '').replace(
          '| COD-715 | blocked | after COD-714 |',
          '| COD-715 | Done | |'
        );
        const g = gaps([one]).find((x) => x.kind === 'parent-status-stale');
        expect(g?.what).toBe(
          "COD-711's Status table disagrees with 1 sub-issue (COD-714)"
        );
      });

      it('finds the decision in the Note of a row whose State is open', () => {
        const child = node('COD-712', null, {
          state: { type: 'unstarted' },
          parent: {
            identifier: 'COD-711',
            title: 'P',
            state: { type: 'started' }
          }
        });
        expect(
          gaps([parent(), child]).filter((x) => x.kind === 'decision-unasked')
        ).toHaveLength(1);
      });

      it('says how many rows are open with their first cells', () => {
        const g = gaps([
          node('COD-621', null, {
            state: { type: 'completed' },
            completedAt: iso(DAY),
            description: table([
              ['content apply', 'Planned'],
              ['cutover', 'Planned'],
              ['x', 'Done']
            ])
          })
        ])[0];
        expect(g?.what).toBe(
          'COD-621 is Done with 2 open Status rows (content apply, cutover): check whether any blocks'
        );
        expect(g?.rows).toHaveLength(2);
        expect(g?.candidate).toBe(true);
      });

      it.each([
        ['an emoji before Done', '✅ Done'],
        ['a bold Done with a note', '**Done** (PR 5)'],
        ['an em dash alone', '—'],
        ['an en dash alone', '–'],
        ['merged', 'Merged'],
        ['n/a', 'n/a'],
        ['not needed', 'Not needed'],
        ["won't", "Won't do"]
      ])('counts %s as finished', (_name, cell) => {
        expect(
          gaps([
            node('COD-1', null, {
              state: { type: 'completed' },
              completedAt: iso(DAY),
              description: table([['a', cell]])
            })
          ])
        ).toEqual([]);
      });

      it('reads a Status heading with the colon inside the bold', () => {
        const d = table([['a', 'Planned']], '**Status:**');
        expect(
          gaps([
            node('COD-1', null, {
              state: { type: 'completed' },
              completedAt: iso(DAY),
              description: d
            })
          ]).map((x) => x.kind)
        ).toEqual(['done-with-open-rows']);
      });

      it('names a row by its What column, or the first cell that is not a number, and clips it', () => {
        const long = 'x'.repeat(60);
        const done = (description: string) =>
          gaps([
            node('COD-1', null, {
              state: { type: 'completed' },
              completedAt: iso(DAY),
              description
            })
          ])[0]?.what;
        expect(done(table([[long, 'Planned']]))).toBe(
          `COD-1 is Done with 1 open Status row (${'x'.repeat(40)}…): check whether any blocks`
        );
        expect(
          done(
            '## Status\n\n| # | Item | State |\n| -- | -- | -- |\n| 3 | wire it | open |\n'
          )
        ).toContain('(wire it)');
      });

      it('falls back to the last cell without a State or Status header', () => {
        const d =
          '## Status\n\n| Step | What | Result |\n| -- | -- | -- |\n| 1 | a | Planned |\n';
        expect(
          gaps([
            node('COD-1', null, {
              state: { type: 'completed' },
              completedAt: iso(DAY),
              description: d
            })
          ]).map((x) => x.kind)
        ).toEqual(['done-with-open-rows']);
      });
    });

    describe('done-with-open-rows', () => {
      it.each([
        { name: 'Planned', rows: [['a', 'Planned']], gap: true },
        {
          name: 'open and blocked',
          rows: [
            ['a', 'Done'],
            ['b', 'blocked']
          ],
          gap: true
        },
        { name: 'emphasis on Done', rows: [['a', '**Done**']], gap: false },
        {
          name: 'Done, Dropped, Skipped',
          rows: [
            ['a', 'Done'],
            ['b', 'Dropped (n/a)'],
            ['c', 'skipped']
          ],
          gap: false
        },
        { name: 'an empty status cell', rows: [['a', '']], gap: false }
      ])('$name', ({ rows, gap }) => {
        const r = wideKinds([
          done({ description: table(rows as Array<[string, string]>) })
        ]);
        expect(r).toEqual(gap ? ['COD-1:done-with-open-rows'] : []);
      });

      it('reads a bold Status heading and the wide set', () => {
        expect(
          wideKinds(
            [],
            [done({ description: table([['a', 'Planned']], '**Status**') })]
          )
        ).toEqual(['COD-1:done-with-open-rows']);
      });

      it('leaves an open ticket, an old Done and a missing table alone', () => {
        const d = table([['a', 'Planned']]);
        expect(
          wideKinds([
            node('COD-1', null, { description: d }),
            done({
              identifier: 'COD-2',
              description: d,
              completedAt: iso(20 * DAY)
            }),
            done({ identifier: 'COD-3', description: 'no table | Planned' })
          ])
        ).toEqual([]);
      });
    });

    describe('parent-status-stale', () => {
      const kid = (id: string, type: string) => ({
        identifier: id,
        title: id,
        state: { type },
        labels: { nodes: [] }
      });
      const parent = (rows: Array<[string, string]>, kids: unknown[]) =>
        node('COD-10', null, {
          description: table(rows),
          children: { nodes: kids }
        });

      it.each([
        {
          name: 'open row, sub-issue Done',
          row: 'Open',
          type: 'completed',
          gap: true
        },
        {
          name: 'Done row, sub-issue open',
          row: 'Done',
          type: 'started',
          gap: true
        },
        { name: 'agreeing Done', row: 'Done', type: 'completed', gap: false },
        {
          name: 'agreeing open',
          row: 'Planned',
          type: 'unstarted',
          gap: false
        },
        {
          name: 'canceled sub-issue',
          row: 'Planned',
          type: 'canceled',
          gap: false
        },
        {
          name: 'unknown row status',
          row: 'tbd',
          type: 'completed',
          gap: false
        }
      ])('$name', ({ row, type, gap }) => {
        const r = wideKinds([
          parent([['COD-11 the work', row]], [kid('COD-11', type)])
        ]);
        expect(r).toEqual(gap ? ['COD-10:parent-status-stale'] : []);
      });

      it('reads an issue tag and takes the sub-issue from the read set first', () => {
        const tag =
          '<issue id="x" label="COD-11" href="https://linear.app/x/COD-11/y" />';
        const r = wideKinds(
          [parent([[tag, 'Planned']], [kid('COD-11', 'started')])],
          [
            node('COD-11', null, {
              state: { type: 'completed' },
              completedAt: iso(DAY)
            })
          ]
        );
        expect(r).toEqual(['COD-10:parent-status-stale']);
      });

      it('skips a row naming a ticket that is no sub-issue', () => {
        expect(
          wideKinds([
            parent(
              [['COD-99 elsewhere', 'Open']],
              [kid('COD-11', 'completed'), kid('COD-12', 'completed')]
            )
          ])
        ).toEqual([]);
      });

      it('gives a row to the ticket in its first cell, not one its What names', () => {
        const r = wideKinds([
          node('COD-10', null, {
            description:
              '## Status\n\n| Ticket | What | Status |\n| -- | -- | -- |\n| COD-11 | after COD-12 | Done |\n',
            children: {
              nodes: [kid('COD-11', 'started'), kid('COD-12', 'completed')]
            }
          })
        ]);
        expect(r).toEqual(['COD-10:parent-status-stale']);
      });

      it('finds a sub-issue past the 25 children through the wide read', () => {
        const r = wideKinds(
          [parent([['COD-11 the work', 'Open']], [])],
          [
            node('COD-11', null, {
              state: { type: 'completed' },
              completedAt: iso(DAY),
              parent: {
                identifier: 'COD-10',
                title: 'P',
                state: { type: 'started' }
              }
            })
          ]
        );
        expect(r).toEqual(['COD-10:parent-status-stale']);
      });
    });

    describe('untouched', () => {
      const pair = (child: Record<string, unknown>, parentAgo: number) => [
        node('COD-10', null, { updatedAt: iso(parentAgo) }),
        node('COD-11', null, {
          parent: {
            identifier: 'COD-10',
            title: 'P',
            state: { type: 'started' }
          },
          state: { type: 'backlog' },
          updatedAt: iso(12 * DAY),
          ...child
        })
      ];
      it.each([
        {
          name: 'stale child, parent moved since',
          child: {},
          parentAgo: 2 * DAY,
          gap: true
        },
        {
          name: 'parent older than the child',
          child: {},
          parentAgo: 15 * DAY,
          gap: false
        },
        {
          name: 'child updated 9 days ago',
          child: { updatedAt: iso(9 * DAY) },
          parentAgo: 2 * DAY,
          gap: false
        },
        {
          name: 'agent label',
          child: { labels: { nodes: [{ name: 'agent:ready' }] } },
          parentAgo: 2 * DAY,
          gap: false
        },
        {
          name: 'Done child',
          child: { state: { type: 'completed' }, completedAt: iso(3 * DAY) },
          parentAgo: 2 * DAY,
          gap: false
        }
      ])('$name', ({ child, parentAgo, gap }) => {
        const r = wideKinds(pair(child, parentAgo)).filter((k) =>
          k.endsWith('untouched')
        );
        expect(r).toEqual(gap ? ['COD-11:untouched'] : []);
      });

      it('reads the parent from the wide set and its stub update time', () => {
        const stub = node('COD-11', null, {
          parent: {
            identifier: 'COD-10',
            title: 'P',
            updatedAt: iso(DAY),
            state: { type: 'started' }
          },
          updatedAt: iso(12 * DAY)
        });
        expect(wideKinds([], [stub])).toEqual(['COD-11:untouched']);
      });
    });

    describe('decision-unasked', () => {
      const own = (
        rows: Array<[string, string]>,
        over: Record<string, unknown> = {}
      ) => node('COD-1', 'agent:ready', { description: table(rows), ...over });
      // The agent:ready fixture carries a table, so plan-unapproved shows up too
      const decisionKinds = (nodes: Parameters<typeof wideKinds>[0]) =>
        wideKinds(nodes).filter((k) => !k.endsWith(':plan-unapproved'));

      it.each([
        {
          name: 'decision gate row',
          rows: [['decision gate: pick', 'Planned']],
          gap: true
        },
        {
          name: 'Håkan picks',
          rows: [['Håkan picks the option', 'open']],
          gap: true
        },
        { name: 'Hakan picks', rows: [['hakan picks', 'open']], gap: true },
        { name: 'decided row', rows: [['decision gate', 'Done']], gap: false },
        { name: 'no decision words', rows: [['build', 'Planned']], gap: false }
      ])('own row: $name', ({ rows, gap }) => {
        expect(decisionKinds([own(rows as Array<[string, string]>)])).toEqual(
          gap ? ['COD-1:decision-unasked'] : []
        );
      });

      it('reads the parent row that names the ticket', () => {
        const p = node('COD-9', null, {
          description: table([
            ['COD-1 decision gate', 'Planned'],
            ['COD-2 build', 'Planned']
          ])
        });
        const child = (id: string) =>
          node(id, null, {
            parent: {
              identifier: 'COD-9',
              title: 'P',
              state: { type: 'started' }
            }
          });
        expect(decisionKinds([p, child('COD-1'), child('COD-2')])).toEqual([
          'COD-1:decision-unasked'
        ]);
      });

      it('is quiet once the question is asked', () => {
        const rows: Array<[string, string]> = [['decision gate', 'Planned']];
        expect(
          decisionKinds([
            own(rows, { labels: { nodes: [{ name: 'agent:needs-input' }] } })
          ])
        ).not.toContain('COD-1:decision-unasked');
        expect(
          decisionKinds([
            own(rows, {
              comments: {
                nodes: [agentComment('**Agent needs input** which?')]
              }
            })
          ])
        ).toEqual([]);
        // A person's comment is no agent question
        expect(
          decisionKinds([
            own(rows, {
              comments: { nodes: [personComment('what should it be?')] }
            })
          ])
        ).toEqual(['COD-1:decision-unasked']);
      });

      it('skips a closed ticket', () => {
        expect(
          decisionKinds([
            own([['decision', 'Planned']], {
              labels: { nodes: [] },
              state: { type: 'completed' },
              completedAt: iso(3 * DAY)
            })
          ])
        ).toEqual(['COD-1:done-with-open-rows']);
      });
    });
  });

  describe('tree', () => {
    const tree = (
      issues: Node[],
      watch: Record<string, unknown> = {},
      order: string[] = [],
      wide: Node[] = []
    ) =>
      run(
        `. as $i | audit(${NOW}; ${JSON.stringify(watch)}; null; []; ${JSON.stringify(wide)}) as $g | tree(${NOW}; ${JSON.stringify(watch)}; $g; ${JSON.stringify(order)}; ${JSON.stringify(wide)})`,
        issues
      ) as Array<{
        ticket: string;
        title: string;
        state: string;
        label: string | null;
        position: number | null;
        waiting: boolean;
        pr: number | null;
        blockers: string[];
        gaps: Array<{ kind: string; candidate: boolean }>;
        children: Array<{
          ticket: string;
          state: string;
          label: string | null;
          position: number | null;
          pr: number | null;
          blockers: string[];
          gaps: Array<{ kind: string; candidate: boolean }>;
          waiting?: boolean;
          children: unknown[];
        }>;
      }>;
    const child = (id: string, type: string, label?: string) => ({
      identifier: id,
      title: `Title ${id}`,
      state: { type },
      labels: { nodes: label ? [{ name: label }] : [] }
    });

    it('lists a parent with its Done, unlabelled and gapped sub-issues', () => {
      const parent = {
        identifier: 'COD-1',
        title: 'The parent',
        state: { type: 'started' },
        children: {
          nodes: [
            child('COD-4', 'unstarted'),
            child('COD-2', 'completed', 'agent:review'),
            child('COD-3', 'started', 'agent:working')
          ]
        }
      };
      const gapped = node('COD-3', ['agent:working', 'agent:ready'], {
        parent,
        updatedAt: iso(HOUR),
        inverseRelations: { nodes: [blocker('COD-8', 'started', null)] }
      });
      const done = node('COD-2', 'agent:review', {
        parent,
        state: { type: 'completed' },
        completedAt: iso(DAY),
        comments: { nodes: [prReady(true)] }
      });
      const r = tree([gapped, done], { 'COD-2': { pr: 42, state: 'merged' } });
      expect(r).toHaveLength(1);
      expect(r[0]).toMatchObject({
        ticket: 'COD-1',
        title: 'The parent',
        state: 'started',
        label: null,
        pr: null,
        gaps: []
      });
      // Not queued, so by status: started, unstarted, then Done
      expect(r[0]?.children.map((c) => c.ticket)).toEqual([
        'COD-3',
        'COD-4',
        'COD-2'
      ]);
      expect(r[0]?.children[2]).toMatchObject({
        state: 'completed',
        label: 'agent:review',
        pr: 42,
        gaps: []
      });
      expect(r[0]?.children[0]).toMatchObject({
        state: 'started',
        label: 'agent:working',
        blockers: ['COD-8'],
        gaps: [{ kind: 'two-labels', candidate: false }]
      });
      expect(r[0]?.children[1]).toMatchObject({
        title: 'Title COD-4',
        state: 'unstarted',
        label: null,
        gaps: []
      });
    });

    describe('a dismissed gap', () => {
      const gapped = () =>
        node('COD-3', ['agent:working', 'agent:ready'], {
          updatedAt: iso(HOUR)
        });
      // The audit's entries, those of the given tickets carrying `dismissed` as run.sh marks them
      const gapsOf = (dismissed: string[]) =>
        (
          run(
            `audit(${NOW}; {}; null; []; []) as $g | ($g | map(if (.ticket as $t | ${JSON.stringify(dismissed)} | index([$t]) != null) then .dismissed = { at: "2026-12-08T10:00:00Z", actor: "mac", note: null } else . end)) as $m | tree(${NOW}; {}; $m; []; [])`,
            [gapped()]
          ) as Array<{ gaps: Array<Record<string, unknown>> }>
        )[0]?.gaps;

      it('marks the tree gap dismissed when its audit entry is', () => {
        expect(gapsOf(['COD-3'])).toEqual([
          { kind: 'two-labels', candidate: false, dismissed: true }
        ]);
      });

      it('leaves the gap as it was when its audit entry is not dismissed', () => {
        expect(gapsOf([])).toEqual([{ kind: 'two-labels', candidate: false }]);
        expect(gapsOf(['COD-9'])).toEqual([
          { kind: 'two-labels', candidate: false }
        ]);
      });
    });

    it('marks a root whose sub-issue list was cut at the page', () => {
      const parent = (hasNextPage: boolean) => ({
        identifier: 'COD-1',
        title: 'The parent',
        state: { type: 'started' },
        children: {
          pageInfo: { hasNextPage },
          nodes: [child('COD-2', 'started', 'agent:working')]
        }
      });
      const member = (hasNextPage: boolean) =>
        node('COD-2', 'agent:working', { parent: parent(hasNextPage) });
      expect(tree([member(true)])[0]).toMatchObject({ truncated: true });
      expect(tree([member(false)])[0]).not.toHaveProperty('truncated');
    });

    it('roots every parentless open ticket, and Done ones from the last 14 days', () => {
      const r = tree([
        node('COD-20', 'agent:ready', { state: { type: 'unstarted' } }),
        node('COD-5', 'agent:review'),
        node('COD-6', null),
        node('COD-7', 'agent:review', {
          state: { type: 'completed' },
          completedAt: iso(20 * DAY)
        }),
        node('COD-8', 'agent:review', {
          state: { type: 'completed' },
          completedAt: iso(DAY)
        }),
        node('COD-9', 'agent:ready', { state: { type: 'canceled' } })
      ]);
      // Unqueued roots sort by status, then priority and age
      expect(r.map((x) => x.ticket)).toEqual([
        'COD-5',
        'COD-6',
        'COD-20',
        'COD-8'
      ]);
      expect(r[0]?.children).toEqual([]);
    });

    it('adds the wide tickets, and prefers the richer node of both', () => {
      const parent = {
        identifier: 'COD-30',
        title: 'Wide parent',
        state: { type: 'started' }
      };
      const wide = [
        node('COD-31', null, { parent, state: { type: 'unstarted' } }),
        node('COD-5', null, { title: 'Wide copy' })
      ];
      const r = tree([node('COD-5', 'agent:ready')], {}, [], wide);
      expect(r.map((x) => x.ticket)).toEqual(['COD-5', 'COD-30']);
      expect(r[0]).toMatchObject({
        title: 'Title COD-5',
        label: 'agent:ready'
      });
      expect(r[1]?.children.map((c) => c.ticket)).toEqual(['COD-31']);
    });

    it('nests a three-level chain once, and counts every descendant in the root position', () => {
      const stub = (id: string, type = 'started') => ({
        identifier: id,
        title: id,
        state: { type }
      });
      const r = tree(
        [
          node('COD-1', null),
          node('COD-2', null, { parent: stub('COD-1') }),
          node('COD-3', 'agent:ready', { parent: stub('COD-2') }),
          node('COD-5', 'agent:ready')
        ],
        {},
        ['COD-3', 'COD-5']
      );
      expect(r.map((x) => x.ticket)).toEqual(['COD-1', 'COD-5']);
      const mid = r[0]?.children[0] as unknown as {
        ticket: string;
        children: Array<{ ticket: string; position: number | null }>;
      };
      expect(mid.ticket).toBe('COD-2');
      expect(mid.children.map((c) => [c.ticket, c.position])).toEqual([
        ['COD-3', 1]
      ]);
    });

    it('marks an open agent ticket without a position as waiting', () => {
      const r = tree(
        [
          node('COD-1', 'agent:review'),
          node('COD-2', null),
          node('COD-3', 'agent:ready'),
          node('COD-4', 'agent:review', {
            state: { type: 'completed' },
            completedAt: iso(DAY)
          })
        ],
        {},
        ['COD-3']
      );
      expect(Object.fromEntries(r.map((x) => [x.ticket, x.waiting]))).toEqual({
        'COD-1': true,
        'COD-2': false,
        'COD-3': false,
        'COD-4': false
      });
    });

    it('carries the candidate flag on each gap', () => {
      const r = tree([
        node('COD-1', ['agent:ready', 'agent:review']),
        node('COD-2', null, {
          state: { type: 'completed' },
          completedAt: iso(DAY),
          description:
            '## Status\n\n| Step | What | Status |\n| -- | -- | -- |\n| 1 | a | Planned |\n'
        })
      ]);
      expect(r.find((x) => x.ticket === 'COD-1')?.gaps).toEqual([
        { kind: 'two-labels', candidate: false }
      ]);
      expect(r.find((x) => x.ticket === 'COD-2')?.gaps).toEqual([
        { kind: 'done-with-open-rows', candidate: true }
      ]);
    });

    describe('position', () => {
      const flat = (ids: string[], order: string[]) =>
        tree(
          ids.map((id) => node(id, 'agent:ready')),
          {},
          order
        );

      it.each([
        { order: ['COD-2', 'COD-1'], expected: { 'COD-2': 1, 'COD-1': 2 } },
        { order: ['COD-1'], expected: { 'COD-1': 1, 'COD-2': null } },
        { order: [], expected: { 'COD-1': null, 'COD-2': null } }
      ])('is the index in the pick order $order', ({ order, expected }) => {
        const r = flat(['COD-1', 'COD-2'], order);
        expect(
          Object.fromEntries(r.map((x) => [x.ticket, x.position]))
        ).toEqual(expected);
      });

      it('sorts queued roots by position, then the rest by queue order', () => {
        const r = tree(
          [
            node('COD-1', null, { priority: 1 }),
            node('COD-2', 'agent:ready'),
            node('COD-3', 'agent:ready'),
            node('COD-4', null, { state: { type: 'unstarted' } })
          ],
          {},
          ['COD-3', 'COD-2']
        );
        // COD-1 started and urgent, COD-4 unstarted: both unqueued, after the queued pair
        expect(r.map((x) => x.ticket)).toEqual([
          'COD-3',
          'COD-2',
          'COD-1',
          'COD-4'
        ]);
      });

      it('sorts a root by the lowest position in its subtree, and the children likewise', () => {
        const parent = (id: string) => ({
          identifier: id,
          title: id,
          state: { type: 'started' },
          children: {
            nodes: [
              child('COD-12', 'unstarted'),
              child('COD-11', 'unstarted', 'agent:ready'),
              child('COD-13', 'unstarted', 'agent:ready')
            ]
          }
        });
        const r = tree(
          [
            node('COD-10', 'agent:ready'),
            node('COD-11', 'agent:ready', { parent: parent('COD-9') }),
            node('COD-13', 'agent:ready', { parent: parent('COD-9') })
          ],
          {},
          ['COD-10', 'COD-13', 'COD-11']
        );
        // The parent COD-9 is not queued itself, but COD-13 under it is position 2
        expect(r.map((x) => [x.ticket, x.position])).toEqual([
          ['COD-10', 1],
          ['COD-9', null]
        ]);
        expect(r[1]?.children.map((c) => [c.ticket, c.position])).toEqual([
          ['COD-13', 2],
          ['COD-11', 3],
          ['COD-12', null]
        ]);
      });
    });
  });

  describe('canceled nodes leave the pick unchanged', () => {
    const canceled = [
      node('COD-90', 'agent:ready', { state: { type: 'canceled' } }),
      node('COD-91', 'agent:working', {
        state: { type: 'canceled' },
        description: claimLine(5 * HOUR)
      }),
      node('COD-92', 'agent:review', { state: { type: 'canceled' } }),
      node('COD-93', 'agent:needs-input', {
        state: { type: 'canceled' },
        comments: { nodes: [personComment('go')] }
      })
    ];
    const live = [
      node('COD-1', 'agent:ready', { state: { type: 'unstarted' } }),
      node('COD-2', 'agent:review'),
      node('COD-3', 'agent:needs-input', {
        comments: {
          nodes: [agentComment('**Agent needs input** q'), personComment('a')]
        }
      })
    ];
    const pick = (issues: Node[]) =>
      run(`queue_view(${NOW}; 2; {}; null; {})`, issues);

    it('gives the same queue view with or without them', () => {
      expect(pick([...live, ...canceled])).toEqual(pick(live));
    });
  });
});

describe('step approval push', () => {
  const RULESET = "needs Håkan's approval on GitHub (apps/x.ts)";
  type Over = Record<string, unknown>;
  const step = (over: Over = {}, now: Over = {}, prev: Over | null = null) =>
    run('step', {
      id: 'COD-9',
      pr: 5,
      agentLabel: 'agent:review',
      now: {
        state: 'open',
        removedAt: null,
        removedReason: null,
        oid: 'h1',
        ci: 'SUCCESS',
        threads: 0,
        draft: false,
        conflicting: false,
        mergeable: 'MERGEABLE',
        review: 'REVIEW_REQUIRED',
        ...now
      },
      prev,
      handoffs: [],
      at: '2026-05-01T00:00:00Z',
      merge: { verdict: RULESET, claimed: true, transient: false },
      reviewNeeded: true,
      reviewApproved: false,
      reviewWhy: RULESET,
      ...over
    }) as {
      notices: Array<Record<string, unknown>>;
      entry: Record<string, unknown>;
    };
  // Only the notices that ask for a push: the others are the watch's own changes and holds
  const pushes = (...args: Parameters<typeof step>) =>
    step(...args).notices.filter((n) => 'push' in n);
  const push = {
    level: 'action',
    message: 'COD-9: PR 5 needs your approval',
    push: 'approval',
    ticket: 'COD-9'
  };

  it('pushes once when the ruleset review is all that holds the PR', () => {
    expect(pushes()).toEqual([push]);
    expect(step().entry['approvalPushed']).toBe('h1');
  });

  it('pushes for branch protection waiting on any approver', () => {
    expect(
      pushes(
        { reviewNeeded: false, reviewWhy: null, merge: null },
        { anyApprover: true }
      )
    ).toEqual([push]);
  });

  it('is silent on the same head and keeps the mark', () => {
    const prev = { pr: 5, state: 'open', approvalPushed: 'h1' };
    expect(pushes({}, {}, prev)).toEqual([]);
    expect(step({}, {}, prev).entry['approvalPushed']).toBe('h1');
  });

  it('pushes again on a new head', () => {
    const prev = { pr: 5, state: 'open', approvalPushed: 'h1' };
    expect(pushes({}, { oid: 'h2' }, prev)).toEqual([push]);
    expect(step({}, { oid: 'h2' }, prev).entry['approvalPushed']).toBe('h2');
  });

  it.each([
    ['a draft', {}, { draft: true }],
    ['failing checks', {}, { ci: 'FAILURE', state: 'failing' }],
    ['pending checks', {}, { ci: 'PENDING' }],
    ['an unresolved thread', {}, { threads: 1 }],
    ['a conflict', {}, { conflicting: true }],
    ['a dismissed approval', {}, { reviewDismissed: true }],
    ['a PR in the merge queue', {}, { state: 'queued' }],
    ['a before-merge hand-off', { before: ['Run the migration'] }, {}],
    [
      'another hold',
      { merge: { verdict: 'touches the kernel', claimed: true } },
      {}
    ],
    ['a guard refusal', { reviewWhy: "main's branch rules were not read" }, {}],
    [
      'an approval already given',
      { reviewApproved: true, reviewNeeded: false },
      {}
    ],
    ['another label', { agentLabel: 'agent:working' }, {}]
  ])('is silent for %s', (_name, over, now) => {
    expect(pushes(over, now)).toEqual([]);
    expect(step(over, now).entry['approvalPushed']).toBeUndefined();
  });

  it('is silent for an approved PR on any approver with no merge hold', () => {
    expect(
      pushes(
        { reviewNeeded: false, reviewWhy: null, merge: null },
        { anyApprover: true, review: 'APPROVED' }
      )
    ).toEqual([]);
  });

  it('is silent when no review is wanted', () => {
    expect(
      pushes({ reviewNeeded: false, reviewWhy: null, merge: null })
    ).toEqual([]);
  });
});

describe('step with merge', () => {
  const AT = '2026-05-01T00:00:00Z';
  const OK = { verdict: 'ok PR_node1 h1', claimed: true, transient: false };
  const HELD = {
    verdict: 'apps/cms/src/migrations/x.ts matches apps/cms/src/migrations/**',
    claimed: true,
    transient: false
  };
  type AutoMerge = Record<string, unknown>;
  type Over = {
    now?: Record<string, unknown>;
    prev?: Record<string, unknown> | null;
    merge?: Record<string, unknown> | null;
    label?: string;
    title?: string;
    reviewPaths?: string[];
    reviewNeeded?: boolean;
  };
  const step = ({
    now = {},
    prev = null,
    merge = OK,
    label,
    title,
    reviewPaths,
    reviewNeeded
  }: Over = {}) =>
    run('step', {
      id: 'COD-9',
      pr: 5,
      ...(title === undefined ? {} : { title }),
      ...(reviewPaths === undefined ? {} : { reviewPaths }),
      ...(reviewNeeded === undefined ? {} : { reviewNeeded }),
      now: {
        state: 'open',
        removedAt: null,
        removedReason: null,
        oid: 'h1',
        ...now
      },
      prev,
      handoffs: [],
      at: AT,
      merge,
      agentLabel: label ?? 'agent:review'
    }) as {
      own: Array<Record<string, unknown>>;
      notices: Array<{ level: string; message: string }>;
      enqueue: boolean;
      autoMergeFailed: AutoMerge | null;
      entry: Record<string, unknown> & { autoMerge?: AutoMerge };
    };
  const prev = (over: Record<string, unknown> = {}) => ({
    pr: 5,
    state: 'open',
    removedAt: null,
    ...over
  });

  describe('enqueue', () => {
    it('enqueues on an ok verdict and counts the first try', () => {
      const r = step();
      expect(r.enqueue).toBe(true);
      expect(r.entry.autoMerge).toEqual({ at: AT, tries: 1, oid: 'h1' });
      expect(r.autoMergeFailed).toMatchObject({ oid: 'h1', failed: true });
    });

    it('does not enqueue without a merge verdict', () => {
      const r = step({ merge: null });
      expect(r.enqueue).toBe(false);
      expect(r.entry.autoMerge).toBeUndefined();
      expect(r.autoMergeFailed).toBeNull();
    });

    it('does not enqueue outside agent:review', () => {
      expect(step({ label: 'agent:working' }).enqueue).toBe(false);
    });

    it('does not enqueue a PR already queued', () => {
      expect(step({ now: { state: 'queued' } }).enqueue).toBe(false);
    });

    it('does not enqueue the head it enqueued before', () => {
      const r = step({
        prev: prev({ autoMerge: { at: AT, tries: 1, oid: 'h1' } })
      });
      expect(r.enqueue).toBe(false);
      expect(r.entry.autoMerge).toEqual({ at: AT, tries: 1, oid: 'h1' });
    });

    it('does not enqueue a head whose enqueue failed', () => {
      expect(
        step({
          prev: prev({
            autoMerge: { at: AT, tries: 1, oid: 'h1', failed: true }
          })
        }).enqueue
      ).toBe(false);
    });

    it('enqueues a new head a second time, dropping the removal and failure', () => {
      const r = step({
        now: { oid: 'h2' },
        merge: { ...OK, verdict: 'ok PR_node1 h2' },
        prev: prev({
          autoMerge: {
            at: '2026-04-01T00:00:00Z',
            tries: 1,
            oid: 'h1',
            removed: { at: '2026-04-02T00:00:00Z', reason: 'x', oid: 'h1' }
          }
        })
      });
      expect(r.enqueue).toBe(true);
      expect(r.entry.autoMerge).toEqual({ at: AT, tries: 2, oid: 'h2' });
    });

    it('does not enqueue after the second try', () => {
      expect(
        step({
          now: { oid: 'h3' },
          prev: prev({ autoMerge: { at: AT, tries: 2, oid: 'h2' } })
        }).enqueue
      ).toBe(false);
    });

    it('does not enqueue once the merge is held for Håkan', () => {
      expect(
        step({
          now: { oid: 'h3' },
          prev: prev({
            autoMerge: {
              at: AT,
              tries: 1,
              oid: 'h2',
              held: 'merge queue refused twice'
            }
          })
        }).enqueue
      ).toBe(false);
    });

    it('does not enqueue on a refusing verdict', () => {
      expect(step({ merge: HELD }).enqueue).toBe(false);
    });
  });

  describe('removal from the merge queue', () => {
    const removed = {
      state: 'open',
      removedAt: '2026-04-01T00:00:00Z',
      removedReason: 'CHECKS_FAILED'
    };

    it('tells once that it retries after the first removal', () => {
      const r = step({
        now: removed,
        merge: null,
        prev: prev({
          state: 'queued',
          autoMerge: { at: AT, tries: 1, oid: 'h1' }
        })
      });
      expect(r.notices).toEqual([
        {
          level: 'info',
          message:
            'COD-9: PR #5 left the merge queue (checks failed), retrying once'
        }
      ]);
      expect(r.entry.autoMerge).toEqual({
        at: AT,
        tries: 1,
        oid: 'h1',
        removed: {
          at: '2026-04-01T00:00:00Z',
          reason: 'checks failed',
          oid: 'h1'
        }
      });
    });

    it('hands the merge to Håkan at once for a reason no session can fix', () => {
      const r = step({
        now: { ...removed, removedReason: 'QUEUE_CLEARED' },
        merge: null,
        prev: prev({
          state: 'queued',
          autoMerge: { at: AT, tries: 1, oid: 'h1' }
        })
      });
      expect(r.notices).toEqual([
        {
          level: 'action',
          message:
            'COD-9: PR #5 left the merge queue (queue cleared), the merge is yours'
        }
      ]);
      expect(r.entry.autoMerge).toEqual({
        at: AT,
        tries: 1,
        oid: 'h1',
        held: 'merge queue refused: queue cleared'
      });
      expect(r.enqueue).toBe(false);
    });

    it('hands the merge to Håkan after the second removal', () => {
      const r = step({
        now: { ...removed, oid: 'h2' },
        merge: null,
        prev: prev({
          state: 'queued',
          autoMerge: { at: AT, tries: 2, oid: 'h2' }
        })
      });
      expect(r.notices).toEqual([
        {
          level: 'action',
          message:
            'COD-9: PR #5 left the merge queue again (checks failed), the merge is yours'
        }
      ]);
      expect(r.entry.autoMerge).toMatchObject({
        tries: 2,
        held: 'merge queue refused twice'
      });
    });

    it('does not tell the second removal twice', () => {
      const r = step({
        now: { ...removed, oid: 'h2' },
        merge: null,
        prev: prev({
          removedAt: '2026-04-01T00:00:00Z',
          autoMerge: {
            at: AT,
            tries: 2,
            oid: 'h2',
            held: 'merge queue refused twice'
          }
        })
      });
      expect(r.notices).toEqual([]);
    });
  });

  describe('a refusal that lasts', () => {
    const heldNotice = {
      level: 'action',
      message: `COD-9: PR #5 held: ${HELD.verdict}`
    };

    it('sends one action notice and stores the head', () => {
      const r = step({ merge: HELD });
      expect(r.notices).toEqual([heldNotice]);
      expect(r.entry['mergeHeld']).toBe('h1');
    });

    it('is silent on the same head', () => {
      const r = step({ merge: HELD, prev: prev({ mergeHeld: 'h1' }) });
      expect(r.notices).toEqual([]);
      expect(r.entry['mergeHeld']).toBe('h1');
    });

    it('speaks again on a new head', () => {
      const r = step({
        merge: HELD,
        now: { oid: 'h2' },
        prev: prev({ mergeHeld: 'h1' })
      });
      expect(r.notices).toEqual([heldNotice]);
      expect(r.entry['mergeHeld']).toBe('h2');
    });

    it('is silent when the comment never claimed to merge', () => {
      expect(step({ merge: { ...HELD, claimed: false } }).notices).toEqual([]);
    });

    it('is silent for a transient refusal', () => {
      const r = step({
        merge: { verdict: 'checks pending', claimed: true, transient: true }
      });
      expect(r.notices).toEqual([]);
      expect(r.entry['mergeHeld']).toBeUndefined();
    });

    it('is silent outside agent:review', () => {
      expect(step({ merge: HELD, label: 'agent:working' }).notices).toEqual([]);
    });
  });

  describe('mergeWhy', () => {
    it('stores the verdict while the merge is not ok', () => {
      expect(step({ merge: HELD }).entry['mergeWhy']).toBe(HELD.verdict);
    });

    it('is null when the verdict is ok', () => {
      expect(step({ merge: OK }).entry['mergeWhy']).toBeNull();
    });

    it('is null without a verdict', () => {
      expect(step({ merge: null }).entry['mergeWhy']).toBeNull();
    });

    it('is not carried from the previous entry', () => {
      const r = step({ merge: OK, prev: prev({ mergeWhy: HELD.verdict }) });
      expect(r.entry['mergeWhy']).toBeNull();
    });

    it('says whether the hold settles by itself, beside the verdict', () => {
      expect(step({ merge: HELD }).entry['mergeTransient']).toBe(false);
      expect(
        step({
          merge: { verdict: 'checks pending', claimed: true, transient: true }
        }).entry['mergeTransient']
      ).toBe(true);
      expect(step({ merge: OK }).entry['mergeTransient']).toBeNull();
    });
  });

  describe('review and reviewPaths', () => {
    it('stores the review decision and the paths as read', () => {
      const r = step({
        merge: HELD,
        now: { review: 'REVIEW_REQUIRED' },
        reviewPaths: ['apps/agent-host/x.sh']
      });
      expect(r.entry['review']).toBe('REVIEW_REQUIRED');
      expect(r.entry['reviewPaths']).toEqual(['apps/agent-host/x.sh']);
    });

    it('stores reviewNeeded, false when not given', () => {
      expect(
        step({ merge: HELD, reviewNeeded: true }).entry['reviewNeeded']
      ).toBe(true);
      expect(step({ merge: OK }).entry['reviewNeeded']).toBe(false);
    });

    it('carries neither from the previous entry', () => {
      const r = step({
        merge: OK,
        prev: prev({ review: 'APPROVED', reviewPaths: ['a'] })
      });
      expect(r.entry['review']).toBeNull();
      expect(r.entry['reviewPaths']).toBeNull();
      expect(r.entry['reviewNeeded']).toBe(false);
    });
  });

  describe('own events', () => {
    const base = {
      kind: 'merge',
      ticket: 'COD-9',
      pr: 5,
      target: null,
      at: AT
    };
    const queued = (over: Record<string, unknown> = {}) =>
      prev({
        state: 'queued',
        autoMerge: { at: AT, tries: 1, oid: 'h1' },
        ...over
      });
    const removed = {
      state: 'open',
      removedAt: '2026-04-01T00:00:00Z',
      removedReason: 'CHECKS_FAILED'
    };

    it('is empty on an ordinary open step', () => {
      expect(step({ merge: null }).own).toEqual([]);
    });

    it('records a merge after the watch enqueued it, with the title', () => {
      const r = step({
        now: { state: 'merged' },
        merge: null,
        title: 'feat: a thing',
        prev: queued()
      });
      expect(r.own).toEqual([
        {
          ...base,
          title: 'feat: a thing',
          event_id: 'merge:COD-9:5:merged',
          result: 'merged',
          reason: null
        }
      ]);
    });

    it('has a null title when none is passed', () => {
      const r = step({ now: { state: 'merged' }, merge: null, prev: queued() });
      expect(r.own[0]).toMatchObject({ title: null });
    });

    it('records no merge the watch never enqueued', () => {
      expect(
        step({
          now: { state: 'merged' },
          merge: null,
          prev: prev({ state: 'open' })
        }).own
      ).toEqual([]);
    });

    it('records no merge once the merge was handed to Håkan', () => {
      expect(
        step({
          now: { state: 'merged' },
          merge: null,
          prev: queued({
            autoMerge: { at: AT, tries: 1, oid: 'h1', held: { at: AT } }
          })
        }).own
      ).toEqual([]);
    });

    it('records the merge once, not on the next step', () => {
      expect(
        step({
          now: { state: 'merged' },
          merge: null,
          prev: queued({ state: 'merged' })
        }).own
      ).toEqual([]);
    });

    it('records a first fixable removal with the retry', () => {
      const r = step({ now: removed, merge: null, prev: queued() });
      expect(r.own).toEqual([
        {
          ...base,
          title: null,
          event_id: 'merge:COD-9:5:left:2026-04-01T00:00:00Z',
          result: 'left-queue',
          reason: 'checks failed, retrying once'
        }
      ]);
    });

    it('records a removal no session can fix with the bare reason', () => {
      const r = step({
        now: { ...removed, removedReason: 'QUEUE_CLEARED' },
        merge: null,
        prev: queued()
      });
      expect(r.own).toMatchObject([
        { result: 'left-queue', reason: 'queue cleared' }
      ]);
    });

    it('records the held merge with the verdict', () => {
      const r = step({ merge: HELD });
      expect(r.own).toEqual([
        {
          ...base,
          title: null,
          event_id: 'merge:COD-9:5:held:h1',
          result: 'held',
          reason: HELD.verdict
        }
      ]);
    });
  });
});

describe('merge queue failed pick', () => {
  const NOW = Date.parse('2026-10-11T12:00:00Z') / 1000;
  const node = (id: string, label: string | null, over = {}) => ({
    identifier: id,
    priority: 3,
    createdAt: '2026-01-01T00:00:00.000Z',
    completedAt: null as string | null,
    state: { type: 'started' },
    labels: { nodes: label ? [{ name: label }] : [] },
    description: null as string | null,
    comments: { nodes: [] as unknown[] },
    inverseRelations: { nodes: [] as unknown[] },
    ...over
  });
  const failed = {
    pr: 8,
    state: 'open',
    oid: 'h1',
    conflicting: false,
    autoMerge: {
      tries: 1,
      oid: 'h1',
      removed: { oid: 'h1', reason: 'checks failed' }
    }
  };
  const conflict = { pr: 7, state: 'conflicting', conflicting: true };
  const next = (issues: unknown[], watch: Record<string, unknown>) =>
    (
      run(
        `queue_view(${NOW}; 5; ${JSON.stringify(watch)}; null; {})`,
        issues
      ) as {
        next: Array<{ ticket: string; reason: string; detail: string | null }>;
      }
    ).next;
  const picks = (watch: Record<string, unknown>, label = 'agent:review') =>
    next([node('COD-7', label)], { 'COD-7': watch }).map((x) => x.reason);

  it('picks a review ticket whose enqueued PR left the queue, with the reason', () => {
    expect(next([node('COD-7', 'agent:review')], { 'COD-7': failed })).toEqual([
      { ticket: 'COD-7', reason: 'merge queue failed', detail: 'checks failed' }
    ]);
  });

  it('comes after a conflicts with main pick of another ticket', () => {
    expect(
      next([node('COD-6', 'agent:review'), node('COD-7', 'agent:review')], {
        'COD-6': conflict,
        'COD-7': failed
      }).map(({ ticket, reason }) => ({ ticket, reason }))
    ).toEqual([
      { ticket: 'COD-6', reason: 'conflicts with main' },
      { ticket: 'COD-7', reason: 'merge queue failed' }
    ]);
  });

  it('is cleared by a new head', () => {
    expect(picks({ ...failed, oid: 'h2' })).toEqual([]);
  });

  it('is absent while the PR conflicts: that is the conflict pick', () => {
    expect(
      picks({ ...failed, conflicting: true, state: 'conflicting' })
    ).toEqual(['conflicts with main']);
  });

  it('is absent after the second try', () => {
    expect(
      picks({ ...failed, autoMerge: { ...failed.autoMerge, tries: 2 } })
    ).toEqual([]);
  });

  it('is absent once held', () => {
    expect(
      picks({
        ...failed,
        autoMerge: { ...failed.autoMerge, held: 'merge queue refused twice' }
      })
    ).toEqual([]);
  });

  it('is absent without a removal', () => {
    expect(picks({ ...failed, autoMerge: { tries: 1, oid: 'h1' } })).toEqual(
      []
    );
  });

  it.each(['agent:working', 'agent:ready', 'agent:needs-input'])(
    'is absent when the label is %s',
    (label) => {
      expect(picks(failed, label)).not.toContain('merge queue failed');
    }
  );

  it('is absent once the PR merged or closed', () => {
    expect(picks({ ...failed, state: 'merged' })).toEqual([]);
    expect(picks({ ...failed, state: 'closed' })).toEqual([]);
  });

  it('is run now in the attended line', () => {
    expect(
      run(
        `attended(${NOW}; 5; ${JSON.stringify({ 'COD-7': failed })}) | attended_line`,
        [node('COD-7', 'agent:review')]
      )
    ).toBe('run now: COD-7 merge queue failed');
  });
});

describe('deploy after a self-merge', () => {
  const NOW = Date.parse('2026-10-11T12:00:00Z') / 1000;
  const iso = (secondsAgo: number) =>
    new Date((NOW - secondsAgo) * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
  const HOUR = 3600;
  const DAY = 86400;
  type RunRow = {
    status: string;
    conclusion: string | null;
    created_at: string;
  };
  const completed = (conclusion: string, created_at = iso(HOUR)): RunRow => ({
    status: 'completed',
    conclusion,
    created_at
  });
  const state = (runs: RunRow[], notes: unknown[] = [], mergedAt = iso(HOUR)) =>
    run(
      `deploy_state(${JSON.stringify({ workflow_runs: runs })}; ${JSON.stringify(notes)}; ${JSON.stringify(mergedAt)}; ${NOW})`
    );
  const warning = (message: string) => ({
    annotation_level: 'warning',
    message
  });

  describe('deploy_state', () => {
    it('cancelled is superseded: a newer merge deploys this code too', () => {
      expect(state([completed('cancelled')])).toBe('superseded');
    });

    it('cancelled by timeout-minutes is failure', () => {
      expect(
        state(
          [completed('cancelled')],
          [
            {
              annotation_level: 'failure',
              message:
                'The job running on runner GitHub Actions 2 has exceeded the maximum execution time of 30 minutes.'
            }
          ]
        )
      ).toBe('failure');
    });

    it.each(['failure', 'timed_out'])('%s is failure', (conclusion) => {
      expect(state([completed(conclusion)])).toBe('failure');
    });

    it('is skipped for a success carrying the deploy guard warning', () => {
      expect(
        state(
          [completed('success')],
          [warning('This run is older than the deployed commit, skipped')]
        )
      ).toBe('skipped');
    });

    it('is success without the warning', () => {
      expect(state([completed('success')])).toBe('success');
      expect(
        state([completed('success')], [warning('Node 20 is deprecated')])
      ).toBe('success');
      expect(
        state(
          [completed('success')],
          [{ annotation_level: 'notice', message: 'is older than x' }]
        )
      ).toBe('success');
    });

    it('reads the newest run', () => {
      expect(
        state([
          completed('failure', iso(2 * HOUR)),
          completed('success', iso(HOUR))
        ])
      ).toBe('success');
    });

    it('is pending while a run is in progress within 3 hours', () => {
      expect(
        state([
          { status: 'in_progress', conclusion: null, created_at: iso(HOUR) }
        ])
      ).toBe('pending');
    });

    it('is unknown for a run still in progress after 3 hours', () => {
      expect(
        state(
          [
            {
              status: 'in_progress',
              conclusion: null,
              created_at: iso(4 * HOUR)
            }
          ],
          [],
          iso(4 * HOUR)
        )
      ).toBe('unknown');
    });

    it('is pending with no runs within 3 hours, unknown after', () => {
      expect(state([])).toBe('pending');
      expect(state([], [], iso(4 * HOUR))).toBe('unknown');
    });
  });

  describe('builds_state', () => {
    type BuildRun = RunRow & { name: string; path: string; html_url: string };
    const wf = (
      name: string,
      conclusion: string | null,
      over: Partial<BuildRun> = {}
    ): BuildRun => ({
      name,
      path: `.github/workflows/${name.toLowerCase().replace(/ /g, '-')}.yml`,
      html_url: `https://x/runs/${name.toLowerCase().replace(/ /g, '-')}`,
      status: conclusion === null ? 'in_progress' : 'completed',
      conclusion,
      created_at: iso(HOUR),
      ...over
    });
    const builds = (runs: BuildRun[]) =>
      run(`builds_state(${JSON.stringify({ workflow_runs: runs })})`);
    const ref = (name: string) => ({
      name,
      url: `https://x/runs/${name.toLowerCase().replace(/ /g, '-')}`
    });

    it('is failure naming the failed image workflows with their urls, sorted and unique', () => {
      expect(
        builds([
          wf('Desk image', 'failure'),
          wf('Agent host image', 'timed_out'),
          wf('Lint image', 'startup_failure'),
          wf('Docs image', 'success')
        ])
      ).toEqual({
        state: 'failure',
        failed: [ref('Agent host image'), ref('Desk image'), ref('Lint image')],
        pending: []
      });
    });

    it.each(['action_required', 'stale', 'neutral'])(
      'counts a finished %s run as failed: it built no image',
      (conclusion) => {
        expect(builds([wf('Desk image', conclusion)])).toEqual({
          state: 'failure',
          failed: [ref('Desk image')],
          pending: []
        });
      }
    );

    it('is pending naming the running image workflows with their urls', () => {
      expect(
        builds([wf('Docs image', 'success'), wf('Desk image', null)])
      ).toEqual({
        state: 'pending',
        failed: [],
        pending: [ref('Desk image')]
      });
    });

    it('is failure, still listing pending ones, when one failed and one runs', () => {
      expect(
        builds([wf('Desk image', 'failure'), wf('Agent host image', null)])
      ).toEqual({
        state: 'failure',
        failed: [ref('Desk image')],
        pending: [ref('Agent host image')]
      });
    });

    it('is success with all runs successful, or with none', () => {
      expect(builds([wf('Desk image', 'success')])).toEqual({
        state: 'success',
        failed: [],
        pending: []
      });
      expect(builds([])).toEqual({ state: 'success', failed: [], pending: [] });
    });

    it('counts only the image workflows, not CI, E2E or Chromatic', () => {
      expect(
        builds([
          wf('CI', 'failure'),
          wf('E2E', 'timed_out'),
          wf('Chromatic', null)
        ])
      ).toEqual({ state: 'success', failed: [], pending: [] });
      expect(
        builds([wf('CI', 'failure'), wf('Desk image', 'failure')])
      ).toEqual({ state: 'failure', failed: [ref('Desk image')], pending: [] });
    });

    it('ignores cancelled and skipped runs', () => {
      expect(
        builds([wf('Docs image', 'cancelled'), wf('Desk image', 'skipped')])
      ).toEqual({ state: 'success', failed: [], pending: [] });
    });

    it('leaves out the fly-deployment workflow', () => {
      expect(
        builds([
          wf('Fly Deployment', 'failure', {
            path: '.github/workflows/fly-deployment.yml'
          })
        ])
      ).toEqual({ state: 'success', failed: [], pending: [] });
    });

    it('reads the newest run of each workflow', () => {
      expect(
        builds([
          wf('Desk image', 'failure', { created_at: iso(2 * HOUR) }),
          wf('Desk image', 'success', { created_at: iso(HOUR) })
        ])
      ).toEqual({ state: 'success', failed: [], pending: [] });
      expect(
        builds([
          wf('Desk image', 'success', { created_at: iso(2 * HOUR) }),
          wf('Desk image', 'failure', { created_at: iso(HOUR) })
        ])
      ).toEqual({
        state: 'failure',
        failed: [ref('Desk image')],
        pending: []
      });
    });

    describe('with later runs on main', () => {
      const DESK = '.github/workflows/desk-image.yml';
      const later = (runs: BuildRun[], l: Record<string, unknown>) =>
        run(
          `builds_state(${JSON.stringify({ workflow_runs: runs })}; ${JSON.stringify(l)})`
        );
      const green = {
        state: 'success',
        sha: 'beef4561234',
        url: 'https://x/runs/later'
      };

      it('counts a failed run superseded by a later green run', () => {
        const b = later([wf('Desk image', 'failure')], { [DESK]: green });
        expect(b).toEqual({
          state: 'success',
          failed: [],
          pending: [],
          superseded: [{ ...ref('Desk image'), by: 'beef456' }]
        });
        expect(
          run(`merge_state("success"; ${JSON.stringify(b)}; null; ${NOW})`)
        ).toBe('success');
      });

      it('turns a failed run pending while a later run still goes, with by and its url', () => {
        const b = later([wf('Desk image', 'failure')], {
          [DESK]: { ...green, state: 'pending' }
        });
        expect(b).toEqual({
          state: 'pending',
          failed: [],
          pending: [
            { name: 'Desk image', url: 'https://x/runs/later', by: 'beef456' }
          ]
        });
        expect(
          run(
            `merge_state("success"; ${JSON.stringify(b)}; ${JSON.stringify(iso(4 * HOUR))}; ${NOW})`
          )
        ).toBe('unknown');
      });

      it('keeps the failure with no later entry, or one that is neither green nor running', () => {
        expect(later([wf('Desk image', 'failure')], {})).toEqual({
          state: 'failure',
          failed: [ref('Desk image')],
          pending: []
        });
        expect(
          later([wf('Desk image', 'failure')], {
            [DESK]: { ...green, state: 'failure' }
          })
        ).toMatchObject({ state: 'failure', failed: [ref('Desk image')] });
      });

      it('does not let one superseded workflow hide another one’s failure', () => {
        expect(
          later(
            [wf('Desk image', 'failure'), wf('Agent host image', 'failure')],
            {
              [DESK]: green
            }
          )
        ).toEqual({
          state: 'failure',
          failed: [ref('Agent host image')],
          pending: [],
          superseded: [{ ...ref('Desk image'), by: 'beef456' }]
        });
      });

      it('never touches a successful or running run', () => {
        expect(later([wf('Desk image', null)], { [DESK]: green })).toEqual({
          state: 'pending',
          failed: [],
          pending: [ref('Desk image')]
        });
      });
    });
  });

  describe('failed_build_paths', () => {
    it('lists the paths of the failed image builds only, once each', () => {
      const r = (name: string, conclusion: string | null) => ({
        name,
        path: `.github/workflows/${name}.yml`,
        status: conclusion === null ? 'in_progress' : 'completed',
        conclusion,
        created_at: iso(HOUR)
      });
      expect(
        run(
          `failed_build_paths(${JSON.stringify({
            workflow_runs: [
              r('desk-image', 'failure'),
              r('docs-image', 'success'),
              r('agent-host-image', null),
              r('ci', 'failure'),
              r('lint-image', 'cancelled')
            ]
          })})`
        )
      ).toEqual(['.github/workflows/desk-image.yml']);
    });
  });

  describe('merge_state', () => {
    const merge = (
      deploy: string,
      builds: string,
      mergedAt: string | null = iso(HOUR)
    ) =>
      run(
        `merge_state(${JSON.stringify(deploy)}; ${JSON.stringify({ state: builds, failed: [], pending: [] })}; ${JSON.stringify(mergedAt)}; ${NOW})`
      );

    it('lets a failed build beat a successful deploy', () => {
      expect(merge('success', 'failure')).toBe('failure');
      expect(merge('pending', 'failure')).toBe('failure');
    });

    it('does not let a pending build mask a failed or skipped deploy', () => {
      expect(merge('failure', 'pending')).toBe('failure');
      expect(merge('skipped', 'pending')).toBe('skipped');
      expect(merge('failure', 'pending', iso(4 * HOUR))).toBe('failure');
      expect(merge('skipped', 'pending', iso(4 * HOUR))).toBe('skipped');
    });

    it('stays pending for a pending build or deploy', () => {
      expect(merge('success', 'pending')).toBe('pending');
      expect(merge('pending', 'success')).toBe('pending');
    });

    it('is unknown for a pending one 3 hours after the merge', () => {
      expect(merge('success', 'pending', iso(4 * HOUR))).toBe('unknown');
      expect(merge('pending', 'success', iso(4 * HOUR))).toBe('unknown');
    });

    it.each(['success', 'failure', 'skipped', 'superseded', 'unknown'])(
      'keeps the deploy state %s when the builds succeeded',
      (d) => {
        expect(merge(d, 'success')).toBe(d);
      }
    );
  });

  describe('deploy_hold', () => {
    const hold = (entry: Record<string, unknown> | undefined) =>
      run(
        `deploy_hold(${NOW}; ${JSON.stringify(entry === undefined ? {} : { 'COD-1': entry })})`,
        { identifier: 'COD-1' }
      );
    const merged = (over: Record<string, unknown> = {}) => ({
      pr: 1,
      state: 'merged',
      mergedAt: iso(HOUR),
      autoMerge: { tries: 1, oid: 'h' },
      ...over
    });

    it('holds while the deploy is pending within 3 hours', () => {
      expect(hold(merged())).toBe(true);
      expect(hold(merged({ deploy: { state: 'pending' } }))).toBe(true);
    });

    it('stops holding for a deploy still pending after 3 hours', () => {
      expect(hold(merged({ mergedAt: iso(4 * HOUR) }))).toBe(false);
    });

    it.each(['failure', 'skipped', 'unknown'])('holds for %s', (s) => {
      expect(hold(merged({ deploy: { state: s } }))).toBe(true);
      expect(
        hold(merged({ mergedAt: iso(9 * HOUR), deploy: { state: s } }))
      ).toBe(true);
    });

    it('does not hold for success', () => {
      expect(hold(merged({ deploy: { state: 'success' } }))).toBe(false);
    });

    it('holds for a failed health check', () => {
      expect(
        hold(
          merged({
            deploy: {
              state: 'success',
              health: { state: 'failed', at: iso(9 * HOUR) }
            }
          })
        )
      ).toBe(true);
    });

    it('holds for the Sentry hour after the health read', () => {
      const deploy = (sentry?: unknown) => ({
        state: 'success',
        health: { state: 'ok', at: iso(HOUR / 2) },
        ...(sentry === undefined ? {} : { sentry })
      });
      expect(hold(merged({ deploy: deploy() }))).toBe(true);
      expect(hold(merged({ deploy: deploy({ seen: [] }) }))).toBe(true);
      expect(hold(merged({ deploy: deploy('not configured') }))).toBe(false);
      expect(
        hold(
          merged({
            deploy: {
              state: 'success',
              health: { state: 'ok', at: iso(2 * HOUR) }
            }
          })
        )
      ).toBe(false);
    });

    it('does not hold an entry without autoMerge', () => {
      const { autoMerge: _a, ...rest } = merged({
        deploy: { state: 'failure' }
      });
      expect(hold(rest)).toBe(false);
    });

    it('does not hold a PR that has not merged, or without an entry', () => {
      expect(hold(merged({ state: 'open' }))).toBe(false);
      expect(hold(undefined)).toBe(false);
    });
  });

  describe('deploy_recheck', () => {
    const recheck = (entry: Record<string, unknown>) =>
      run(`deploy_recheck(${NOW})`, entry);
    const settled = (over: Record<string, unknown> = {}) => ({
      pr: 1,
      state: 'merged',
      mergeCommit: 'cafe123',
      mergedAt: iso(DAY),
      autoMerge: { tries: 1, oid: 'h' },
      deploy: { state: 'failure', at: iso(HOUR) },
      ...over
    });

    it.each(['failure', 'unknown'])('reads a settled %s again', (s) => {
      expect(recheck(settled({ deploy: { state: s, at: iso(HOUR) } }))).toBe(
        true
      );
    });

    it.each(['success', 'pending', 'superseded', 'skipped'])(
      'does not read a %s deploy again',
      (s) => {
        expect(recheck(settled({ deploy: { state: s, at: iso(HOUR) } }))).toBe(
          false
        );
      }
    );

    it('does not read an entry with no deploy', () => {
      const { deploy: _d, ...rest } = settled();
      expect(recheck(rest)).toBe(false);
    });

    it('does not read an entry the watch did not merge', () => {
      const { autoMerge: _a, ...rest } = settled();
      expect(recheck(rest)).toBe(false);
      expect(recheck(settled({ autoMerge: { tries: 0, failed: true } }))).toBe(
        false
      );
    });

    it('does not read a PR that has not merged, or without a merge commit', () => {
      expect(recheck(settled({ state: 'open' }))).toBe(false);
      expect(recheck(settled({ mergeCommit: null }))).toBe(false);
      const { mergeCommit: _m, ...rest } = settled();
      expect(recheck(rest)).toBe(false);
    });

    it('reads up to 7 days after the merge, not later', () => {
      expect(recheck(settled({ mergedAt: iso(7 * DAY) }))).toBe(true);
      expect(recheck(settled({ mergedAt: iso(7 * DAY + 1) }))).toBe(false);
      expect(recheck(settled({ mergedAt: null }))).toBe(false);
    });

    it('reads at most every 10 minutes from the last read', () => {
      const at = (ago: number) => ({ state: 'failure', at: iso(ago) });
      expect(recheck(settled({ deploy: at(599) }))).toBe(false);
      expect(recheck(settled({ deploy: at(600) }))).toBe(true);
    });

    it('counts from checkedAt when the entry has one', () => {
      const deploy = (checkedAgo: number) => ({
        state: 'failure',
        at: iso(DAY),
        checkedAt: iso(checkedAgo)
      });
      expect(recheck(settled({ deploy: deploy(300) }))).toBe(false);
      expect(recheck(settled({ deploy: deploy(900) }))).toBe(true);
    });

    it('reads a settled deploy with no read time', () => {
      expect(recheck(settled({ deploy: { state: 'unknown' } }))).toBe(true);
    });
  });

  describe('live_due', () => {
    const due = (entry: Record<string, unknown>) =>
      run(`live_due(${NOW})`, entry);
    const merged = (over: Record<string, unknown> = {}) => ({
      pr: 1,
      state: 'merged',
      mergeCommit: 'cafe123',
      mergedAt: iso(HOUR),
      ...over
    });
    const live = (ago: number, done = false) => ({
      at: iso(ago),
      done,
      targets: []
    });

    it('reads a fresh merge that has no read yet', () => {
      expect(due(merged())).toBe(true);
    });

    it('does not read a merge that is done', () => {
      expect(due(merged({ live: live(600, true) }))).toBe(false);
    });

    it('reads a done read from the first 30 minutes after the merge again', () => {
      // Read 40 minutes after a merge an hour ago is final; 20 minutes after it is not
      expect(due(merged({ live: live(1200, true) }))).toBe(false);
      expect(due(merged({ live: live(2400, true) }))).toBe(true);
    });

    it('reads at most every 10 minutes from the last read', () => {
      expect(due(merged({ live: live(599) }))).toBe(false);
      expect(due(merged({ live: live(600) }))).toBe(true);
    });

    it('reads a live with no read time', () => {
      expect(due(merged({ live: { done: false, targets: [] } }))).toBe(true);
    });

    it('reads up to 7 days after the merge, not later', () => {
      expect(due(merged({ mergedAt: iso(7 * DAY) }))).toBe(true);
      expect(due(merged({ mergedAt: iso(7 * DAY + 1) }))).toBe(false);
      expect(due(merged({ mergedAt: null }))).toBe(false);
    });

    it('does not read an open PR, or one without a merge commit', () => {
      expect(due(merged({ state: 'open' }))).toBe(false);
      expect(due(merged({ mergeCommit: null }))).toBe(false);
    });
  });

  describe('health_due', () => {
    const due = (entry: Record<string, unknown>) => run('health_due', entry);
    const settled = (over: Record<string, unknown> = {}) => ({
      pr: 1,
      state: 'merged',
      mergeCommit: 'cafe123',
      mergedAt: iso(HOUR),
      autoMerge: { tries: 1, oid: 'h' },
      deploy: { state: 'success', at: iso(HOUR) },
      ...over
    });

    it.each(['success', 'failure'])('is due for a settled %s', (s) => {
      expect(due(settled({ deploy: { state: s, at: iso(HOUR) } }))).toBe(true);
    });

    it('is not due once the deploy has a health', () => {
      expect(
        due(
          settled({
            deploy: { state: 'success', health: { state: 'ok', at: iso(HOUR) } }
          })
        )
      ).toBe(false);
    });

    it.each(['pending', 'unknown', 'skipped', 'superseded'])(
      'is not due for a %s deploy',
      (s) => {
        expect(due(settled({ deploy: { state: s } }))).toBe(false);
      }
    );

    it('is not due without a deploy', () => {
      const { deploy: _d, ...rest } = settled();
      expect(due(rest)).toBe(false);
    });

    it('is not due for an entry the watch did not merge', () => {
      const { autoMerge: _a, ...rest } = settled();
      expect(due(rest)).toBe(false);
      expect(due(settled({ autoMerge: { tries: 0, failed: true } }))).toBe(
        false
      );
    });

    it('is not due without a merge commit, or for a PR that has not merged', () => {
      expect(due(settled({ mergeCommit: null }))).toBe(false);
      expect(due(settled({ state: 'open' }))).toBe(false);
    });
  });

  describe('sentry_due', () => {
    const due = (entry: Record<string, unknown>) =>
      run(`sentry_due(${NOW})`, entry);
    const healthy = (over: Record<string, unknown> = {}, ago = HOUR / 2) => ({
      pr: 1,
      state: 'merged',
      mergeCommit: 'cafe123',
      mergedAt: iso(DAY),
      autoMerge: { tries: 1, oid: 'h' },
      deploy: { state: 'success', health: { state: 'ok', at: iso(ago) } },
      ...over
    });

    it('is due within an hour of the health read, and not after', () => {
      expect(due(healthy())).toBe(true);
      expect(due(healthy({}, HOUR))).toBe(true);
      expect(due(healthy({}, HOUR + 1))).toBe(false);
    });

    it('is not due once Sentry is not configured', () => {
      expect(
        due(
          healthy({
            deploy: {
              state: 'success',
              health: { state: 'ok', at: iso(60) },
              sentry: 'not configured'
            }
          })
        )
      ).toBe(false);
    });

    it('is due while it has read some issues', () => {
      expect(
        due(
          healthy({
            deploy: {
              state: 'success',
              health: { state: 'ok', at: iso(60) },
              sentry: { seen: ['CMS-1'], at: iso(30) }
            }
          })
        )
      ).toBe(true);
    });

    it('is not due without a health read', () => {
      expect(due(healthy({ deploy: { state: 'success' } }))).toBe(false);
    });

    it('is not due for an entry the watch did not merge', () => {
      const { autoMerge: _a, ...rest } = healthy();
      expect(due(rest)).toBe(false);
    });
  });

  describe('revert_due', () => {
    const due = (entry: Record<string, unknown>) => run('revert_due', entry);

    it('is due for a failed health read with no revert', () => {
      expect(due({ deploy: { health: { state: 'failed' } } })).toBe(true);
    });

    it.each(['ok', 'unread'])('is not due for a health that is %s', (s) => {
      expect(due({ deploy: { health: { state: s } } })).toBe(false);
    });

    it('is not due without a health read', () => {
      expect(due({ deploy: { state: 'failure' } })).toBe(false);
      expect(due({})).toBe(false);
    });

    it('is not due once a revert is recorded, opened or not', () => {
      const deploy = { health: { state: 'failed' } };
      expect(due({ deploy, revert: { pr: 901, outcome: 'opened' } })).toBe(
        false
      );
      expect(
        due({ deploy, revert: { pr: null, outcome: 'no GitHub app' } })
      ).toBe(false);
    });
  });

  describe('revert_open', () => {
    const open = (entry: Record<string, unknown>) => run('revert_open', entry);

    it('is open for a revert PR that was not enqueued or seen closed', () => {
      expect(open({ revert: { pr: 901 } })).toBe(true);
      expect(open({ revert: { pr: 901, state: 'open' } })).toBe(true);
    });

    it('is not open once it was enqueued, whatever the outcome', () => {
      expect(open({ revert: { pr: 901, autoMerge: { ok: true } } })).toBe(
        false
      );
      expect(
        open({ revert: { pr: 901, autoMerge: { ok: false, why: 'x' } } })
      ).toBe(false);
    });

    it.each(['merged', 'closed'])('is not open once it is %s', (state) => {
      expect(open({ revert: { pr: 901, state } })).toBe(false);
    });

    it('is not open without a revert PR', () => {
      expect(open({ revert: { pr: null, outcome: 'no GitHub app' } })).toBe(
        false
      );
      expect(open({})).toBe(false);
    });
  });

  describe('apply-stopped gap', () => {
    // COD-1309's migration, refused by the database
    const MIG =
      'supabase-migration tools/cdwr/agent-queue/supabase/migrations/20261229120000_suggest_lanes.sql';
    const WHY = 'ERROR: must be owner of table suggest_lanes';
    const node = (applyLines: string[]) => ({
      identifier: 'COD-1',
      title: 'Title COD-1',
      priority: 3,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: iso(DAY),
      state: { type: 'completed' },
      completedAt: iso(DAY),
      labels: { nodes: [{ name: 'agent:review' }] },
      description: null as string | null,
      comments: {
        nodes: [
          {
            body: `**Agent: PR ready**: ${PR}/1\n\nApply list:\n${applyLines.join('\n')}`,
            createdAt: '2026-10-01T00:00:00Z',
            user: { id: APP_ID, app: true }
          }
        ]
      },
      inverseRelations: { nodes: [] as unknown[] },
      parent: null as unknown
    });
    const gaps = (apply: Record<string, unknown>, applyLines: string[]) =>
      (
        run(
          `audit(${NOW}; ${JSON.stringify({ 'COD-1': { pr: 1, state: 'merged', mergedAt: iso(HOUR), apply: { commentId: 'c1', done: true, invalid: null, ...apply } } })}; null; [])`,
          [node(applyLines)]
        ) as Array<{ kind: string; what: string; fix: string; since: string }>
      ).filter((g) => g.kind === 'apply-stopped');
    const refused = {
      items: [
        { spec: 'restart cdwr-cms', status: 'applied', outcome: 'x' },
        { spec: MIG, status: 'refused', outcome: `refused: ${WHY}` }
      ],
      stoppedAt: '2026-12-29T13:00:00Z'
    };
    const ticked = `- [x] restart cdwr-cms · x`;

    it('flags the stopped migration while its line is open', () => {
      const g = gaps(refused, [ticked, `- [ ] ${MIG} · refused: ${WHY}`]);
      expect(g).toHaveLength(1);
      expect(g[0].what).toBe(`COD-1's apply list stopped at ${MIG}: ${WHY}`);
      expect(g[0].fix).toContain('Retry apply on the desk');
      expect(g[0].fix).toContain('drop the item');
      expect(g[0].since).toBe('2026-12-29T13:00:00Z');
      expect((g[0] as { retry?: boolean }).retry).toBe(true);
    });

    it('offers no retry once the list was retried 3 times', () => {
      const g = gaps({ ...refused, retries: 3 }, [
        ticked,
        `- [ ] ${MIG} · refused: ${WHY}`
      ]);
      expect((g[0] as { retry?: boolean }).retry).toBe(false);
      expect(g[0].fix).not.toContain('Retry apply');
    });

    it('closes once the item is dropped', () => {
      expect(
        gaps(refused, [
          ticked,
          `- [ ] ~~${MIG} · refused: ${WHY}~~ dropped: applied by hand`
        ])
      ).toEqual([]);
    });

    it('closes once a retry applied it', () => {
      expect(
        gaps(
          {
            ...refused,
            items: [
              refused.items[0],
              { ...refused.items[1], status: 'applied' }
            ]
          },
          [ticked, `- [x] ${MIG} · applied`]
        )
      ).toEqual([]);
    });

    it('ages from the merge for an entry written before stoppedAt', () => {
      const { stoppedAt: _, ...old } = refused;
      expect(
        gaps(old, [ticked, `- [ ] ${MIG} · refused: ${WHY}`])[0].since
      ).toBe(iso(HOUR));
    });

    it('flags an invalid list while any item is open', () => {
      const bad = 'restart cdwr-cms;rm: not in the vocabulary';
      const items = [{ spec: 'restart cdwr-cms;rm', status: 'pending' }];
      const g = gaps({ invalid: bad, items }, ['- [ ] restart cdwr-cms;rm']);
      expect(g.map((x) => x.what)).toEqual([
        `COD-1's apply list was not applied: ${bad}`
      ]);
      expect(
        gaps({ invalid: bad, items }, [
          '- [ ] ~~restart cdwr-cms;rm~~ dropped: typo'
        ])
      ).toEqual([]);
    });

    it('is no gap while the list is still running or applied whole', () => {
      const pending = `- [ ] ${MIG}`;
      expect(
        gaps({ done: false, items: [{ spec: MIG, status: 'pending' }] }, [
          pending
        ])
      ).toEqual([]);
      expect(
        gaps({ items: [{ spec: MIG, status: 'applied' }] }, [
          `- [x] ${MIG} · applied`
        ])
      ).toEqual([]);
    });
  });

  describe('self-merge-deploy gap', () => {
    const agentComment = (body: string) => ({
      body,
      createdAt: '2026-10-01T00:00:00Z',
      user: { id: APP_ID, app: true }
    });
    const done = {
      identifier: 'COD-1',
      title: 'Title COD-1',
      priority: 3,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: iso(DAY),
      state: { type: 'completed' },
      completedAt: iso(DAY),
      labels: { nodes: [{ name: 'agent:review' }] },
      description: null as string | null,
      comments: {
        nodes: [agentComment(`**Agent: PR ready**: ${PR}/1\n\nDone`)]
      },
      inverseRelations: { nodes: [] as unknown[] },
      parent: null as unknown
    };
    const gaps = (entry: Record<string, unknown>) =>
      run(
        `audit(${NOW}; ${JSON.stringify({ 'COD-1': { pr: 1, state: 'merged', mergedAt: iso(HOUR), mergeCommit: 'abcdef0123456789', autoMerge: { tries: 1, oid: 'h' }, ...entry } })}; null; [])`,
        [done]
      ) as Array<{ id: string; kind: string; what: string; fix: string }>;
    const kinds = (entry: Record<string, unknown>) =>
      gaps(entry).map((g) => g.kind);

    it.each([
      ['failure', 'failed'],
      ['skipped', 'was skipped by the deploy guard'],
      ['unknown', 'never settled']
    ])('flags a %s deploy', (s, words) => {
      const g = gaps({ deploy: { state: s } });
      expect(g.map((x) => x.kind)).toEqual(['self-merge-deploy']);
      expect(g[0].what).toContain(words);
      expect(g[0].fix).toContain('abcdef0');
      expect(g[0].fix).toContain('clear agent:review from COD-1');
    });

    const ref = (name: string, url: string | null = null) => ({ name, url });

    it('names the failed workflows instead of the deploy', () => {
      expect(
        gaps({
          deploy: {
            state: 'failure',
            failed: [ref('Desk image', 'https://x/d')]
          }
        })[0].what
      ).toBe('COD-1 merged on its own and its Desk image run failed');
      expect(
        gaps({
          deploy: {
            state: 'failure',
            failed: [ref('Fly Deployment'), ref('Desk image')]
          }
        })[0].what
      ).toBe(
        'COD-1 merged on its own and its Fly Deployment, Desk image runs failed'
      );
      expect(
        gaps({ deploy: { state: 'failure', failed: [] } })[0].what
      ).toContain('production deploy failed');
    });

    it('points a failed build at its own run, not at a redeploy', () => {
      const fix = gaps({
        deploy: {
          state: 'failure',
          run: 'https://x/runs/fly',
          failed: [ref('Desk image', 'https://x/runs/desk')]
        }
      })[0].fix;
      expect(fix).toBe(
        'Check the Desk image run (https://x/runs/desk) for abcdef0: fix it and re-run it, then clear agent:review from COD-1'
      );
    });

    it('keeps the redeploy-or-revert text when the deploy itself failed', () => {
      const fix = gaps({
        deploy: {
          state: 'failure',
          run: 'https://x/runs/fly',
          failed: [
            ref('Fly Deployment', 'https://x/runs/fly'),
            ref('Desk image', 'https://x/runs/desk')
          ]
        }
      })[0].fix;
      expect(fix).toBe(
        'Check the Fly Deployment run (https://x/runs/fly) for abcdef0, redeploy or revert, then clear agent:review from COD-1'
      );
    });

    it('names the pending runs of an unknown deploy and points at the first', () => {
      const g = gaps({
        deploy: {
          state: 'unknown',
          run: 'https://x/runs/fly',
          pending: [
            ref('Agent host image', 'https://x/runs/host'),
            ref('Desk image', 'https://x/runs/desk')
          ]
        }
      })[0];
      expect(g.what).toBe(
        'COD-1 merged on its own and its Agent host image, Desk image runs never settled'
      );
      expect(g.fix).toContain('(https://x/runs/host)');
      expect(g.fix).toContain('abcdef0');
      expect(g.fix).not.toContain('redeploy');
      expect(
        gaps({
          deploy: {
            state: 'unknown',
            pending: [ref('Desk image', 'https://x/d')]
          }
        })[0].what
      ).toBe('COD-1 merged on its own and its Desk image run never settled');
    });

    it('says a superseded run is still going and to wait for it', () => {
      const g = gaps({
        deploy: {
          state: 'unknown',
          pending: [
            { name: 'Desk image', url: 'https://x/runs/later', by: 'beef456' }
          ]
        }
      })[0];
      expect(g.what).toBe(
        'COD-1 merged on its own and its Desk image run failed, superseded by beef456, still running'
      );
      expect(g.fix).toBe(
        'Wait for the Desk image run (https://x/runs/later) on beef456, which contains abcdef0, to go green. If it fails, fix it, then clear agent:review from COD-1'
      );
    });

    it('says to wait for a failure a recheck found superseded, wherever its entry sorts', () => {
      const later = {
        name: 'Desk image',
        url: 'https://x/runs/later',
        by: 'beef456'
      };
      const g = gaps({
        deploy: {
          state: 'failure',
          failed: [ref('Desk image', 'https://x/runs/desk')],
          pending: [ref('Agent host image', 'https://x/runs/host'), later]
        }
      })[0];
      expect(g.what).toBe(
        'COD-1 merged on its own and its Desk image run failed, superseded by beef456, still running'
      );
      expect(g.fix).toContain(
        'Wait for the Desk image run (https://x/runs/later)'
      );
    });

    it('keeps the failure text while something else failed beside the superseded run', () => {
      const g = gaps({
        deploy: {
          state: 'failure',
          run: 'https://x/runs/fly',
          failed: [
            ref('Fly Deployment', 'https://x/runs/fly'),
            ref('Desk image', 'https://x/runs/desk')
          ],
          pending: [
            { name: 'Desk image', url: 'https://x/runs/later', by: 'beef456' }
          ]
        }
      })[0];
      expect(g.what).toContain('Fly Deployment, Desk image runs failed');
      expect(g.fix).toContain('redeploy or revert');
    });

    it('keeps the deploy wording for a skipped deploy and an unknown one with nothing pending', () => {
      expect(
        gaps({ deploy: { state: 'skipped', pending: [ref('Desk image')] } })[0]
          .what
      ).toContain('was skipped by the deploy guard');
      expect(
        gaps({ deploy: { state: 'unknown', pending: [] } })[0].what
      ).toContain('production deploy never settled');
    });

    it('names the run when the entry has one', () => {
      expect(
        gaps({ deploy: { state: 'failure', run: 'https://x/runs/1' } })[0].fix
      ).toContain('(https://x/runs/1)');
    });

    it('is no gap without autoMerge', () => {
      const e = {
        pr: 1,
        state: 'merged',
        mergedAt: iso(HOUR),
        deploy: { state: 'failure' }
      };
      expect(
        run(`audit(${NOW}; ${JSON.stringify({ 'COD-1': e })}; null; [])`, [
          done
        ])
      ).toEqual([expect.objectContaining({ kind: 'label-on-closed' })]);
    });

    it('leaves out the label-on-closed gap while the deploy holds', () => {
      expect(kinds({})).toEqual([]);
      expect(kinds({ deploy: { state: 'pending' } })).toEqual([]);
    });

    it('gives the label-on-closed gap back once the deploy succeeded', () => {
      expect(kinds({ deploy: { state: 'success' } })).toEqual([
        'label-on-closed'
      ]);
    });

    it('gives the label-on-closed gap back when a pending deploy ran past 3 hours', () => {
      expect(kinds({ mergedAt: iso(4 * HOUR) })).toEqual(['label-on-closed']);
    });
  });
});

// The daily notice of what the queue did on its own, from a stored reviews row
describe('own_notice', () => {
  const item = (over: Record<string, unknown> = {}) => ({
    at: '2026-11-20T07:12:00Z',
    kind: 'merge',
    ticket: 'COD-1',
    pr: 5,
    title: null,
    target: null,
    result: 'merged',
    reason: null,
    ...over
  });
  const row = (items: unknown[], since = '2026-11-05T08:00:00Z') => ({
    own: { since, until: '2026-11-20T08:00:00Z', items }
  });
  const notice = (r: unknown, desk = '') =>
    run(`own_notice(${JSON.stringify(desk)})`, r) as string;

  it('says the own list was not read', () => {
    expect(notice({ own: null })).toBe(
      'Review stored, but what the queue did on its own was not read. See the desk.'
    );
  });

  it('says nothing happened, with the day since parsed from a Supabase time', () => {
    expect(notice(row([], '2026-11-20T08:00:00.123456+00:00'))).toBe(
      'Nothing on its own since 20 Nov. See the desk.'
    );
  });

  it('drops the leading zero of the day', () => {
    expect(notice(row([], '2026-11-05T08:00:00Z'))).toBe(
      'Nothing on its own since 5 Nov. See the desk.'
    );
  });

  it('falls back to "the review before" for a since that does not parse', () => {
    expect(notice(row([], 'yesterday'))).toBe(
      'Nothing on its own since the review before. See the desk.'
    );
  });

  it('counts the known results by what they mean and the rest by their result', () => {
    const items = [
      item(),
      item(),
      item({ kind: 'apply', result: 'applied' }),
      item({ kind: 'deploy', result: 'success' }),
      item({ kind: 'self-deploy', result: 'ok' }),
      item({ kind: 'deploy', result: 'skipped' })
    ];
    expect(notice(row(items))).toMatch(
      /^On its own since 5 Nov: 1 applied, 1 deployed, 2 merged, 1 self-deployed, 1 skipped\. Needs a look: /
    );
  });

  it('counts a result outside the known pairs by its own name', () => {
    // A merge that was held is not "merged", and an apply that failed is not "applied"
    expect(
      notice(
        row([
          item({ result: 'held' }),
          item({ kind: 'apply', result: 'failure' })
        ])
      )
    ).toMatch(/: 1 failure, 1 held\. Needs a look: /);
  });

  it('adds no trouble list when everything went well', () => {
    expect(
      notice(row([item(), item({ kind: 'apply', result: 'applied' })]))
    ).toBe('On its own since 5 Nov: 1 applied, 1 merged. See the desk.');
  });

  it('names a trouble item by ticket, else target, else the agent, with its reason', () => {
    expect(
      notice(
        row([
          item({ result: 'held', reason: 'waits on review' }),
          item({
            kind: 'self-deploy',
            ticket: null,
            target: 'sha-abc',
            result: 'rolled-back'
          }),
          item({ kind: 'deploy', ticket: null, result: 'failure' })
        ])
      )
    ).toBe(
      'On its own since 5 Nov: 1 failure, 1 held, 1 rolled-back. Needs a look: COD-1 merge held (waits on review); sha-abc self-deploy rolled-back; the agent deploy failure. See the desk.'
    );
  });

  it('names at most five and counts the rest', () => {
    const items = Array.from({ length: 8 }, (_, i) =>
      item({ ticket: `COD-${i + 1}`, result: 'held' })
    );
    const out = notice(row(items));
    expect(out).toContain('8 held.');
    expect(out).toContain('COD-5 merge held');
    expect(out).not.toContain('COD-6 merge held');
    expect(out).toContain('; 3 more.');
  });

  it('cuts a reason at 80 characters', () => {
    const out = notice(
      row([item({ result: 'held', reason: 'x'.repeat(120) })])
    );
    expect(out).toContain(`(${'x'.repeat(80)})`);
    expect(out).not.toContain('x'.repeat(81));
  });

  it('points at the desk url when it has one', () => {
    expect(notice(row([]), 'https://desk.example.com')).toBe(
      'Nothing on its own since 5 Nov. See https://desk.example.com'
    );
    expect(notice({ own: null }, 'https://desk.example.com')).toMatch(
      / See https:\/\/desk\.example\.com$/
    );
  });
});

// The container's jq is 1.6, which refuses a keyword as a .field or a $variable; CI's jq does not
describe('watch.jq on jq 1.6', () => {
  const KEYWORDS =
    'and|or|not|if|then|elif|else|end|as|def|reduce|foreach|try|catch|label|import|include|__loc__';
  it('uses no jq keyword as a field or variable name', () => {
    // Strings and comments in one pass, so a # in a string or a quote in a comment counts for neither
    const code = readFileSync(`${DIR}/watch.jq`, 'utf8').replace(
      /"(?:[^"\\]|\\.)*"|#.*$/gm,
      (match) => (match.startsWith('"') ? '""' : '')
    );
    expect(code.match(new RegExp(`[.$](?:${KEYWORDS})\\b`, 'g')) ?? []).toEqual(
      []
    );
  });
});

describe('requests', () => {
  const AGENT = { id: 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841', app: true };
  const PERSON = { id: 'person-1', app: false };
  const d = (n: number) => `2026-10-0${n}T00:00:00Z`;
  const agent = (body: string, createdAt: string) => ({
    body,
    createdAt,
    user: AGENT
  });
  const person = (body: string, createdAt: string) => ({
    body,
    createdAt,
    user: PERSON
  });
  const REQ = (...items: string[]) =>
    `**Agent: request** why now\n\nRequests:\n${items.map((i) => `- [ ] ${i}`).join('\n')}\n`;
  type C = ReturnType<typeof agent>;
  const tk = (
    id: string,
    over: {
      labels?: string[];
      type?: string;
      comments?: C[];
      description?: string;
    } = {}
  ) => ({
    identifier: id,
    title: `Title ${id}`,
    description: over.description ?? '',
    state: { type: over.type ?? 'started' },
    labels: { nodes: (over.labels ?? []).map((name) => ({ name })) },
    comments: { nodes: over.comments ?? [] }
  });
  const reqs = (wide: unknown[]) =>
    run(`requests(0; ${JSON.stringify(wide)})`) as Array<{
      ticket: string;
      title: string;
      at: string;
      why: string;
      items: Array<{
        n: number;
        kind: string;
        target: string | null;
        label: string | null;
        action: string;
        reason: string | null;
        at: string;
      }>;
    }>;
  const actions = (wide: unknown[]) =>
    reqs(wide).flatMap((r) => r.items.map((i) => i.action));
  const withReq = (items: string[], more: C[] = [], over = {}) =>
    tk('COD-1', {
      comments: [agent(REQ(...items), d(1)), ...more],
      ...over
    });

  describe('request_items', () => {
    const items = (body: string) =>
      run('request_items', body) as Array<Record<string, unknown>>;

    it('reads each kind, ticked state and reason', () => {
      expect(
        items(
          REQ(
            'label COD-918 agent:ready · edits .claude/',
            'attend COD-918',
            'do rotate the Fly token · Håkan credential'
          ).replace('- [ ] attend', '- [x] attend')
        )
      ).toEqual([
        {
          n: 1,
          ticked: false,
          kind: 'label',
          target: 'COD-918',
          label: 'agent:ready',
          text: null,
          action: 'label COD-918 agent:ready',
          reason: 'edits .claude/',
          readable: true
        },
        {
          n: 2,
          ticked: true,
          kind: 'attend',
          target: 'COD-918',
          label: null,
          text: null,
          action: 'attend COD-918',
          reason: null,
          readable: true
        },
        {
          n: 3,
          ticked: false,
          kind: 'do',
          target: null,
          label: null,
          text: 'rotate the Fly token',
          action: 'do rotate the Fly token',
          reason: 'Håkan credential',
          readable: true
        }
      ]);
    });

    it.each([
      ['an unknown kind', 'bogus COD-1'],
      ['label without a label', 'label COD-1'],
      ['label with a non-agent label', 'label COD-1 ready'],
      ['attend without a ticket', 'attend soon'],
      ['do without text', 'do']
    ])('marks %s unread', (_, action) => {
      expect(items(REQ(action, 'attend COD-2'))).toMatchObject([
        { kind: null, readable: false, action },
        { kind: 'attend', readable: true }
      ]);
    });

    // Linear stores a ticket id it links as a Markdown link
    it('reads a linked ticket id as the bare id', () => {
      expect(
        items(
          REQ(
            'attend [COD-2](https://linear.app/codeware/issue/COD-2/a-title) · once [COD-3](https://linear.app/x) merges',
            'label [COD-4](https://linear.app/codeware/issue/COD-4/b) agent:ready'
          )
        )
      ).toMatchObject([
        {
          kind: 'attend',
          target: 'COD-2',
          readable: true,
          action: 'attend COD-2'
        },
        { kind: 'label', target: 'COD-4', label: 'agent:ready', readable: true }
      ]);
    });

    it('stops at the first line that is not an item', () => {
      expect(
        items('Requests:\n- [ ] attend COD-2\nnote\n- [ ] attend COD-3')
      ).toHaveLength(1);
    });

    it('splits at the first separator after non-ASCII text', () => {
      expect(
        items(REQ('do rensa cachen för Håkan · skäl · mer'))
      ).toMatchObject([
        { action: 'do rensa cachen för Håkan', reason: 'skäl · mer' }
      ]);
    });

    it('is empty without a Requests: line', () => {
      expect(items('**Agent: request** x\n- [ ] attend COD-2')).toEqual([]);
    });
  });

  describe('clearing', () => {
    it('lists open items with the request fields, oldest request first', () => {
      const a = tk('COD-2', {
        comments: [agent(REQ('do b · why b'), d(3))]
      });
      const b = withReq(['label COD-9 agent:ready · r', 'attend COD-9']);
      expect(reqs([a, b])).toEqual([
        {
          ticket: 'COD-1',
          title: 'Title COD-1',
          at: d(1),
          why: 'why now',
          items: [
            {
              n: 1,
              kind: 'label',
              target: 'COD-9',
              label: 'agent:ready',
              action: 'label COD-9 agent:ready',
              reason: 'r',
              at: d(1)
            },
            {
              n: 2,
              kind: 'attend',
              target: 'COD-9',
              label: null,
              action: 'attend COD-9',
              reason: null,
              at: d(1)
            }
          ]
        },
        {
          ticket: 'COD-2',
          title: 'Title COD-2',
          at: d(3),
          why: 'why now',
          items: [
            {
              n: 1,
              kind: 'do',
              target: null,
              label: null,
              action: 'do b',
              reason: 'why b',
              at: d(3)
            }
          ]
        }
      ]);
    });

    it("merges the open items of a ticket's request comments into one entry", () => {
      const t = tk('COD-1', {
        comments: [
          agent(REQ('do a', 'do b'), d(1)),
          agent(
            '**Agent: request** newer why\n\nRequests:\n- [ ] do c\n- [ ] do d',
            d(3)
          ),
          person('done: 2', d(4))
        ]
      });
      const out = reqs([t]);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({
        ticket: 'COD-1',
        at: d(3),
        why: 'newer why'
      });
      expect(out[0]?.items.map((i) => [i.action, i.n, i.at])).toEqual([
        ['do a', 1, d(1)],
        ['do b', 2, d(1)],
        ['do c', 1, d(3)]
      ]);
    });

    it('takes at and why from the newest comment that still has open items', () => {
      const t = tk('COD-1', {
        comments: [
          agent(REQ('do a'), d(1)),
          agent('**Agent: request** newer\n\nRequests:\n- [x] do b', d(2))
        ]
      });
      expect(reqs([t])).toMatchObject([{ at: d(1), why: 'why now' }]);
    });

    it('reads a non-ASCII action before the reason separator', () => {
      expect(
        reqs([withReq(['do rensa cachen för Håkan · skäl'])])[0]?.items
      ).toMatchObject([
        { action: 'do rensa cachen för Håkan', reason: 'skäl' }
      ]);
    });

    it('drops a ticked item and an entry left with none', () => {
      const c = agent('**Agent: request** x\n\nRequests:\n- [x] do a', d(1));
      expect(reqs([tk('COD-1', { comments: [c] })])).toEqual([]);
    });

    it('leaves out an unreadable item', () => {
      expect(actions([withReq(['bogus', 'do a'])])).toEqual(['do a']);
    });

    it.each([
      ['is promoted to agent:planned', ['agent:planned'], 'started', true],
      ['carries the label', ['agent:ready'], 'started', true],
      ['is being worked', ['agent:working'], 'started', true],
      ['is in review', ['agent:review'], 'started', true],
      ['has another label', ['agent:needs-input'], 'started', false],
      ['is Done', [], 'completed', true],
      ['is Canceled', [], 'canceled', true],
      ['is open and unlabelled', [], 'started', false]
    ])('label: target %s', (_, labels, type, cleared) => {
      const target = tk('COD-9', { labels, type });
      expect(actions([withReq(['label COD-9 agent:ready']), target])).toEqual(
        cleared ? [] : ['label COD-9 agent:ready']
      );
    });

    it('label: a target outside the read stays open', () => {
      expect(actions([withReq(['label COD-9 agent:ready'])])).toEqual([
        'label COD-9 agent:ready'
      ]);
    });

    const claimed = '**Claim:** s1 · /w · 2026-10-01T00:00Z';
    it.each([
      ['working with a claim', ['agent:working'], 'started', claimed, true],
      ['working without a claim', ['agent:working'], 'started', '', false],
      ['in review', ['agent:review'], 'started', '', true],
      ['Done', [], 'completed', '', true],
      ['Canceled', [], 'canceled', '', true],
      ['ready', ['agent:ready'], 'started', claimed, false]
    ])('attend: target %s', (_, labels, type, description, cleared) => {
      const target = tk('COD-9', { labels, type, description });
      expect(actions([withReq(['attend COD-9']), target])).toEqual(
        cleared ? [] : ['attend COD-9']
      );
    });

    it('attend: a target outside the read stays open', () => {
      expect(actions([withReq(['attend COD-9'])])).toEqual(['attend COD-9']);
    });

    it.each(['completed', 'canceled'])(
      'clears a request on a %s ticket entirely',
      (type) => {
        expect(
          actions([withReq(['do a', 'attend COD-9'], [], { type })])
        ).toEqual([]);
      }
    );
  });

  describe('done replies', () => {
    const two = ['do rotate the Fly token', 'do update the DNS record'];
    const withReply = (body: string, by = person, at = d(2)) =>
      actions([withReq(two, [by(body, at)])]);

    it.each([
      ['done', []],
      ['  DONE  ', []],
      ['Done\nall of it', []],
      ['done: 1', [two[1]]],
      ['done: 2', [two[0]]],
      ['done: fly', [two[1]]],
      ['Done: DNS', [two[0]]],
      ['done: 3', two],
      ['done: nothing like it', two],
      ['done it', two],
      ['not done', two],
      ['all done: 1', two]
    ])('a person replying %j leaves %j', (body, left) => {
      expect(withReply(body)).toEqual(left);
    });

    it('done: <n> clears only item n, not an item whose text contains the digit', () => {
      const items = ['do restart node 2', 'do update the DNS record'];
      expect(actions([withReq(items, [person('done: 2', d(2))])])).toEqual([
        items[0]
      ]);
      expect(actions([withReq(items, [person('done: node', d(2))])])).toEqual([
        items[1]
      ]);
    });

    it('ignores the agent replying done', () => {
      expect(withReply('done', agent)).toEqual(two);
    });

    it('ignores a reply older than the request', () => {
      const t = tk('COD-1', {
        comments: [person('done', d(1)), agent(REQ(...two), d(2))]
      });
      expect(actions([t])).toEqual(two);
    });

    it('done clears the do items of every earlier request', () => {
      const t = tk('COD-1', {
        comments: [
          agent(REQ('do a', 'attend COD-9'), d(1)),
          agent(REQ('do b'), d(2)),
          person('done', d(3)),
          agent(REQ('do c'), d(4))
        ]
      });
      expect(actions([t])).toEqual(['attend COD-9', 'do c']);
    });

    it('done: <n> answers the newest request before it only', () => {
      const t = tk('COD-1', {
        comments: [
          agent(REQ('do a', 'do b'), d(1)),
          agent(REQ('do c', 'do d'), d(2)),
          person('done: 1', d(3))
        ]
      });
      expect(actions([t])).toEqual(['do a', 'do b', 'do d']);
    });
  });

  describe('audit gaps', () => {
    const gaps = (nodes: unknown[], wide: unknown[] = []) =>
      (
        run(`audit(0; {}; null; []; ${JSON.stringify(wide)})`, nodes) as Array<{
          id: string;
          ticket: string;
          kind: string;
          what: string;
          fix: string;
          candidate?: boolean;
        }>
      ).filter((g) => g.kind.startsWith('request-'));
    const kinds = (nodes: unknown[], wide: unknown[] = []) =>
      gaps(nodes, wide).map((g) => `${g.ticket}:${g.kind}`);
    const one = (comments: C[], over = {}) =>
      tk('COD-1', { comments, ...over });

    it('request-unread: no readable item, or an unread item', () => {
      expect(
        kinds([], [one([agent('**Agent: request** please do it', d(1))])])
      ).toEqual(['COD-1:request-unread']);
      expect(
        kinds([], [one([agent(REQ('bogus', 'attend COD-2'), d(1))])])
      ).toEqual(['COD-1:request-unread']);
      expect(gaps([], [one([agent(REQ('bogus'), d(1))])])[0].fix).toMatch(
        /Requests:/
      );
    });

    it('request-unread: not for a readable request or a closed ticket', () => {
      expect(kinds([], [one([agent(REQ('attend COD-2'), d(1))])])).toEqual([]);
      expect(
        kinds([], [one([agent(REQ('bogus'), d(1))], { type: 'completed' })])
      ).toEqual([]);
    });

    it('request-unread: not for an unread item already ticked', () => {
      const ticked = REQ('bogus', 'attend COD-2').replace(
        '- [ ] bogus',
        '- [X] bogus'
      );
      expect(kinds([], [one([agent(ticked, d(1))])])).toEqual([]);
    });

    it('reads the agent tickets too, once per ticket', () => {
      const t = one([agent(REQ('bogus'), d(1))]);
      expect(kinds([t], [t])).toEqual(['COD-1:request-unread']);
    });

    it.each([
      'Please label COD-5 agent:ready.',
      'please set the flag',
      'Run `cdwr agent attend COD-5` yourself.',
      'Run `label COD-9 agent:ready` yourself.',
      'Wrap it in ``` fences. Please run the seed.\n```\nx\n```',
      'Needs an attended session.',
      'Start an attended session for COD-5.',
      'Open an attended session for COD-5.',
      'This requires an\nattended session.',
      'label COD-5 agent:ready'
    ])('request-in-prose fires on %j', (body) => {
      expect(
        kinds([], [one([agent(`**Agent: note** ${body}`, d(1))])])
      ).toEqual(['COD-1:request-in-prose']);
      expect(kinds([], [one([agent(`**Agent:** ${body}`, d(1))])])).toEqual([
        'COD-1:request-in-prose'
      ]);
    });

    it('request-in-prose is a candidate gap with check wording', () => {
      const [g] = gaps(
        [],
        [one([agent('**Agent:** please run the migration', d(1))])]
      );
      expect(g.candidate).toBe(true);
      expect(g.what).toBe(
        "COD-1's newest comment may ask for something in prose: check whether it does"
      );
      expect(g.fix).toBe(
        'Post the ask as an `**Agent: request**` comment, or leave it if it asks nothing'
      );
    });

    it.each([
      ['a suggestion', '**Agent: suggestion** please run x'],
      ['a checks comment', '**Agent: checks** please run x'],
      ['a warning', '**Agent: warning** please run x'],
      ['a took over comment', '**Agent: took over** please run x'],
      ['a closed comment', '**Agent: closed** please run x'],
      ['a label cleared comment', '**Agent: label cleared** please run x'],
      ['an unknown kind', '**Agent: foo** please run x'],
      ['a comment without a marker', 'please run x']
    ])('request-in-prose never reads %s', (_, body) => {
      expect(kinds([], [one([agent(body, d(1))])])).toEqual([]);
    });

    it.each([
      ['an inline code span', 'Not asking: `please run x` is a command name.'],
      [
        'a double-backtick code span',
        'Not asking: ``please run `x` `` is a command name.'
      ],
      ['a fenced block', 'Output:\n```\nplease run x\n```\nDone.'],
      ['a tilde fenced block', 'Output:\n~~~\nplease run x\n~~~\nDone.'],
      [
        'a command in a fenced block',
        'Output:\n```\ncdwr agent attend COD-5\n```\nDone.'
      ],
      [
        'a command in double quotes',
        'The text said "cdwr agent attend COD-5" earlier.'
      ],
      ['a blockquote line', 'Håkan said:\n> please run x\nThat is done.'],
      ['an indented blockquote line', 'Said:\n  > please run x\nDone.'],
      ['straight double quotes', 'The comment said "please run x" earlier.'],
      [
        'curly double quotes',
        'The comment said \u201cplease run x\u201d earlier.'
      ]
    ])('request-in-prose ignores an ask inside %s', (_, body) => {
      expect(kinds([], [one([agent(`**Agent:** ${body}`, d(1))])])).toEqual([]);
    });

    it('request-in-prose still fires on an ask outside the quotes', () => {
      expect(
        kinds(
          [],
          [
            one([
              agent(
                '**Agent:** He said "please run x". Please approve it.',
                d(1)
              )
            ])
          ]
        )
      ).toEqual(['COD-1:request-in-prose']);
    });

    it('request-in-prose still fires on a phrase that spans a newline', () => {
      expect(
        kinds(
          [],
          [
            one([
              agent(
                '**Agent:** Quoted "x" and this requires an\nattended session.',
                d(1)
              )
            ])
          ]
        )
      ).toEqual(['COD-1:request-in-prose']);
    });

    it.each([
      ['a request comment', agent(REQ('do please run it'), d(1))],
      ['a question', agent('**Agent: needs input** please approve it', d(1))],
      [
        'a plan ready comment',
        agent('**Agent: plan ready** please approve', d(1))
      ],
      [
        'a plan approved comment',
        agent(
          "**Agent: plan approved** A session's own ticket and attended sessions never appear there. The SKILL.md step needs an attended session.",
          d(1)
        )
      ],
      [
        'a mention of attended sessions',
        agent(
          '**Agent: note** Live sessions show; attended sessions never appear there.',
          d(1)
        )
      ],
      [
        'work done within an attended session',
        agent('**Agent: note** Verified within an attended session.', d(1))
      ],
      [
        'work done in an attended session',
        agent('**Agent: note** Verified in an attended session.', d(1))
      ],
      [
        'a negated need',
        agent("**Agent: note** We don't need an attended session.", d(1))
      ],
      [
        'a PR ready hand-off',
        agent('**Agent: PR ready** please run the migration', d(1))
      ],
      [
        'a review addressed comment',
        agent('**Agent: review addressed** please run the check', d(1))
      ],
      ['no ask', agent('**Agent: note** all merged', d(1))]
    ])('request-in-prose stays quiet for %s', (_, c) => {
      expect(kinds([], [one([c])])).toEqual([]);
    });

    it('request-in-prose stays quiet after a human reply or on a closed ticket', () => {
      const ask = agent('**Agent: note** please approve', d(1));
      expect(kinds([], [one([ask, person('ok', d(2))])])).toEqual([]);
      expect(kinds([], [one([ask], { type: 'completed' })])).toEqual([]);
      expect(kinds([], [one([person('ok', d(1)), ask])])).toEqual([
        'COD-1:request-in-prose'
      ]);
    });

    it('request-in-prose reads the newest agent comment only', () => {
      const t = one([
        agent('**Agent: note** please approve', d(1)),
        agent('**Agent: request** x\n\nRequests:\n- [ ] attend COD-2', d(2))
      ]);
      expect(kinds([], [t])).toEqual([]);
    });

    it.each([
      ['a yes', 'yes'],
      ['a correction', 'Make it shorter, and ask for the plan too.']
    ])(
      'a refinement draft comment followed by %s raises no gap on an open unlabelled ticket',
      (_name, reply) => {
        const t = one([
          agent('**Agent: draft** rewrite (mac)\n\nThe new text.', d(1)),
          person(reply, d(2))
        ]);
        expect(kinds([], [t])).toEqual([]);
        expect(run('request_gaps', t)).toEqual([]);
        expect(
          run(`audit(0; {}; null; []; ${JSON.stringify([t])})`, [])
        ).toEqual([]);
      }
    );

    it('a refinement draft comment alone raises no request gap', () => {
      expect(
        kinds(
          [],
          [one([agent('**Agent: draft** split (mac)\n\nPart 1 ...', d(1))])]
        )
      ).toEqual([]);
    });
  });

  describe('merged_comment', () => {
    const merged = (last: C) => ({
      ...tk('COD-1', {
        type: 'completed',
        labels: ['agent:review'],
        comments: [
          agent('**Agent: PR ready** x', d(1)),
          agent(REQ('do a'), d(1)),
          last
        ]
      }),
      completedAt: d(2)
    });
    const picked = (n: unknown) => run('merged_comment', n);

    it('counts a human comment after the merge', () => {
      expect(picked(merged(person('thanks, one more thing', d(3))))).toBe(true);
    });

    it.each(['done', 'Done', 'done: 1', 'done: fly'])(
      'does not count a %j reply',
      (body) => {
        expect(picked(merged(person(body, d(3))))).toBe(false);
      }
    );

    it.each([
      'DONE: fly\nmore',
      'Done: deployed, but the admin 500s, please look\nlogs attached'
    ])('counts a multi-line %j reply', (body) => {
      expect(picked(merged(person(body, d(3))))).toBe(true);
    });

    it('counts a bare done on a ticket with no request', () => {
      const t = {
        ...tk('COD-1', {
          type: 'completed',
          labels: ['agent:review'],
          comments: [agent('**Agent: PR ready** x', d(1)), person('done', d(3))]
        }),
        completedAt: d(2)
      };
      expect(picked(t)).toBe(true);
    });

    it('counts a comment that only begins with done', () => {
      expect(picked(merged(person('doneness is relative', d(3))))).toBe(true);
    });

    it('counts a hand-off reply older than the merge', () => {
      const t = {
        ...tk('COD-1', { type: 'completed', labels: ['agent:review'] }),
        comments: {
          nodes: [
            { ...agent('**Agent: PR ready** x', d(1)), id: 'pr' },
            {
              ...person('the migration failed on staging', d(2)),
              id: 'r1',
              parent: { id: 'pr' }
            }
          ]
        },
        completedAt: d(3)
      };
      expect(picked(t)).toBe(true);
    });
  });

  describe('handoff_reply', () => {
    type T = ReturnType<typeof agent> & {
      id?: string;
      parent?: { id: string };
    };
    const ready: T = { ...agent('**Agent: PR ready** x', d(1)), id: 'pr' };
    const inThread = (body: string, at: string, id = 'r1'): T => ({
      ...person(body, at),
      id,
      parent: { id: 'pr' }
    });
    const ticket = (...comments: T[]) => ({
      ...tk('COD-1', { type: 'completed', labels: ['agent:review'] }),
      comments: { nodes: [ready, ...comments] }
    });
    const reply = (...comments: T[]) =>
      run('handoff_reply', ticket(...comments));

    it('returns a plain reply in the PR-ready thread', () => {
      expect(reply(inThread('it broke\nmore', d(2)))).toEqual({
        id: 'r1',
        at: d(2),
        text: 'it broke'
      });
    });

    it('returns the oldest of two unanswered replies', () => {
      expect(
        reply(inThread('second', d(3), 'r2'), inThread('first', d(2)))
      ).toMatchObject({ id: 'r1' });
    });

    it('is null without a PR-ready comment or a reply', () => {
      expect(reply()).toBeNull();
      expect(
        run('handoff_reply', {
          ...tk('COD-1'),
          comments: { nodes: [person('hi', d(2))] }
        })
      ).toBeNull();
    });

    it('ignores a top-level person comment', () => {
      expect(reply({ ...person('hi', d(2)), id: 'x' })).toBeNull();
    });

    it.each(['drop: 1', 'Drop: fly\nbecause', 'done', 'Done: 1'])(
      'ignores a %j reply',
      (body) => {
        expect(reply(inThread(body, d(2)))).toBeNull();
      }
    );

    it('returns a bare drop: that names no item', () => {
      expect(reply(inThread('drop:', d(2)))).toMatchObject({ id: 'r1' });
    });

    it('ignores a reply an agent comment in the thread answered', () => {
      const answer: T = {
        ...agent('**Agent: suggestion** try X', d(3)),
        id: 'a1',
        parent: { id: 'pr' }
      };
      expect(reply(inThread('it broke', d(2)), answer)).toBeNull();
    });

    it('ignores a reply a top-level agent comment answered', () => {
      expect(
        reply(
          inThread('it broke', d(2)),
          agent('**Agent: suggestion** try X', d(3))
        )
      ).toBeNull();
    });

    it('does not take housekeeping or a drop answer for an answer', () => {
      expect(
        reply(
          inThread('it broke', d(2)),
          agent('**Agent: checks** all passed', d(3)),
          agent('**Agent: dropped** 1', d(4)),
          agent('**Agent: not dropped** 2', d(5))
        )
      ).toMatchObject({ id: 'r1' });
    });

    it('is not answered by an agent comment from before it', () => {
      expect(
        reply(agent('**Agent: suggestion** early', d(1)), inThread('x', d(2)))
      ).toMatchObject({ id: 'r1' });
    });
  });
});

describe('pr_areas', () => {
  it.each([
    [['.claude/skills/x/SKILL.md'], ['skills']],
    [
      ['apps/cms/src/a.ts', 'apps/desk/b.ts'],
      ['desk', 'cms']
    ],
    [['tools/cdwr/src/commands/agent/x.ts'], ['queue']],
    [['README.md'], ['other']],
    [[], ['other']]
  ])('%j -> %j', (files, areas) => {
    expect(run(`pr_areas(${JSON.stringify(files)})`, null)).toEqual(areas);
  });

  it('adds no other for a file outside every area next to one inside', () => {
    expect(run('pr_areas(["README.md", "apps/desk/a.ts"])')).toEqual(['desk']);
  });
});

describe('pr_files', () => {
  it('lists the paths', () => {
    expect(
      run('pr_files', {
        files: {
          pageInfo: { hasNextPage: false },
          nodes: [{ path: 'a.ts' }, { path: 'b/c.ts' }]
        }
      })
    ).toEqual(['a.ts', 'b/c.ts']);
  });

  it('is null when GitHub has a next page', () => {
    expect(
      run('pr_files', {
        files: { pageInfo: { hasNextPage: true }, nodes: [{ path: 'a.ts' }] }
      })
    ).toBeNull();
  });
});

describe('copilot_opened', () => {
  const thread = (id: string, opener: string, replier?: string) => ({
    id,
    opener: { nodes: [{ author: { login: opener } }] },
    comments: {
      nodes: [
        { author: { login: opener } },
        ...(replier ? [{ author: { login: replier } }] : [])
      ]
    }
  });

  it('counts the threads Copilot opened only', () => {
    expect(
      run('copilot_opened', {
        reviewThreads: {
          nodes: [
            thread('T1', 'copilot-pull-request-reviewer'),
            thread('T2', 'hakan', 'copilot-pull-request-reviewer'),
            thread('T3', 'someone')
          ]
        }
      })
    ).toEqual(['T1']);
  });

  it('is empty without threads', () => {
    expect(run('copilot_opened', {})).toEqual([]);
  });
});

describe('step area events', () => {
  const step = (over: Record<string, unknown>) =>
    run('step', {
      id: 'COD-9',
      pr: 5,
      now: { state: 'merged', removedAt: null, removedReason: null },
      prev: { pr: 5, state: 'open', removedAt: null },
      handoffs: [],
      at: '2026-05-01T00:00:00Z',
      ...over
    }) as {
      entry: Record<string, unknown>;
      area: Array<Record<string, unknown>>;
    };

  it('a merge with files stores the areas and sends merge and copilot events', () => {
    const r = step({
      files: ['apps/cms/a.ts'],
      copilotOpened: ['T1']
    });
    expect(r.entry['areas']).toEqual(['cms']);
    expect(r.area).toEqual([
      {
        event_id: 'merge:COD-9:5',
        kind: 'merge',
        ticket: 'COD-9',
        pr: 5,
        areas: ['cms'],
        detail: { self: false },
        at: '2026-05-01T00:00:00Z'
      },
      {
        event_id: 'copilot:T1',
        kind: 'copilot',
        ticket: 'COD-9',
        pr: 5,
        areas: ['cms'],
        detail: { thread: 'T1' },
        at: '2026-05-01T00:00:00Z'
      }
    ]);
  });

  it('the events are at the merge time', () => {
    const r = step({
      now: {
        state: 'merged',
        removedAt: null,
        removedReason: null,
        mergedAt: '2026-04-30T12:00:00Z'
      },
      files: ['apps/cms/a.ts'],
      copilotOpened: ['T1']
    });
    expect(r.area.map((e) => e['at'])).toEqual([
      '2026-04-30T12:00:00Z',
      '2026-04-30T12:00:00Z'
    ]);
  });

  it('the watch merge is self', () => {
    const r = step({
      files: ['README.md'],
      prev: {
        pr: 5,
        state: 'queued',
        removedAt: null,
        autoMerge: { tries: 1, held: null }
      }
    });
    expect(r.area[0]?.['detail']).toEqual({ self: true });
    expect(r.area[0]?.['areas']).toEqual(['other']);
  });

  it('a merge without files has no areas yet', () => {
    const r = step({ files: null });
    expect(r.entry['areas']).toBeUndefined();
    expect(r.area).toEqual([]);
  });

  it('a later tick with files sends the events once', () => {
    const first = step({ files: null });
    const second = step({ files: ['apps/desk/a.ts'], prev: first.entry });
    expect(second.area).toHaveLength(1);
    const third = step({ files: ['apps/desk/a.ts'], prev: second.entry });
    expect(third.area).toEqual([]);
    expect(third.entry['areas']).toEqual(['desk']);
  });

  it('an open PR has no areas', () => {
    const r = step({
      now: { state: 'open', removedAt: null, removedReason: null },
      files: ['apps/cms/a.ts']
    });
    expect(r.entry['areas']).toBeUndefined();
    expect(r.area).toEqual([]);
  });
});

describe('guard proposals', () => {
  const NOW = Date.parse('2026-12-06T12:00:00Z') / 1000;
  const iso = (daysAgo: number) =>
    new Date((NOW - daysAgo * 86400) * 1000).toISOString();
  const rec = (area: string, over: Record<string, unknown> = {}) => ({
    area,
    merged: 0,
    self_merged: 0,
    reverts: 0,
    health_failed: 0,
    sentry: 0,
    drops: 0,
    copilot: 0,
    reopened: 0,
    cancelled: 0,
    ...over
  });
  const held = (area: string, at = '2026-11-01T00:00:00+00:00') => ({
    area,
    level: 'hold',
    actor: 'hakan',
    at
  });
  const sug = (over: Record<string, unknown> = {}) => ({
    id: 1,
    at: '2026-12-01T10:00:00.123456+00:00',
    area: 'queue',
    level: 'self-merge',
    evidence: {},
    declined_at: null,
    actor: null,
    accepted_at: null,
    ...over
  });
  const propose = (
    record: unknown[],
    areas: unknown[] = [],
    suggestions: unknown[] = [],
    closed: number[] = []
  ) =>
    run(`guard_proposals(.record; .areas; .suggestions; .closed; ${NOW})`, {
      record,
      areas,
      suggestions,
      closed
    }) as Array<{
      area: string;
      level: string;
      evidence: Record<string, unknown>;
    }>;

  describe('guard_level', () => {
    it('is the row level, self-merge without a row', () => {
      const input = { areas: [held('cms')] };
      expect(run('guard_level(.areas; "cms")', input)).toBe('hold');
      expect(run('guard_level(.areas; "desk")', input)).toBe('self-merge');
    });
  });

  describe('ts_epoch', () => {
    it.each([
      ['2026-12-06T12:00:00Z', 1796558400],
      ['2026-12-06T12:00:00+00:00', 1796558400],
      ['2026-12-06T13:00:00+01:00', 1796558400],
      ['2026-12-06T06:30:00-05:30', 1796558400],
      ['2026-12-06T12:00:00.123456+00:00', 1796558400],
      ['2026-12-06T13:00:00.5+01:00', 1796558400]
    ])('%s', (ts, epoch) => {
      expect(run('ts_epoch', ts)).toBe(epoch);
    });
  });

  describe('guard_accepted', () => {
    const NOW_ISO = new Date(NOW * 1000).toISOString().replace('.000Z', 'Z');
    const accepted = (areas: unknown[], suggestions: unknown[]) =>
      run(`guard_accepted(.areas; .suggestions; ${NOW})`, {
        areas,
        suggestions
      });
    const row = (level: string, at: string, area = 'queue') => ({
      area,
      level,
      actor: 'h',
      at
    });

    it('closes an open suggestion carried out later, with the row time', () => {
      expect(
        accepted(
          [row('self-merge', '2026-12-02T08:00:00+00:00')],
          [sug({ id: 7 })]
        )
      ).toEqual([{ id: 7, at: '2026-12-02T08:00:00+00:00' }]);
    });

    it('closes when a different level was set after the suggestion', () => {
      expect(
        accepted([row('hold', '2026-12-02T08:00:00+00:00')], [sug({ id: 7 })])
      ).toEqual([{ id: 7, at: '2026-12-02T08:00:00+00:00' }]);
    });

    it('closes when the area is already at the level, without a newer row', () => {
      expect(
        accepted(
          [row('hold', '2026-11-01T00:00:00+00:00')],
          [sug({ id: 7, level: 'hold' })]
        )
      ).toEqual([{ id: 7, at: NOW_ISO }]);
      // no row: the area is at self-merge
      expect(accepted([], [sug({ id: 8 })])).toEqual([{ id: 8, at: NOW_ISO }]);
    });

    it('does not close for a row older than the suggestion at another level', () => {
      expect(
        accepted([row('hold', '2026-12-01T09:00:00+00:00')], [sug()])
      ).toEqual([]);
    });

    it('does not close for another area', () => {
      expect(
        accepted(
          [row('hold', '2026-12-02T08:00:00+00:00', 'desk')],
          [sug({ level: 'hold' })]
        )
      ).toEqual([]);
    });

    it('skips suggestions already declined or accepted', () => {
      const areas = [row('self-merge', '2026-12-02T08:00:00+00:00')];
      expect(accepted(areas, [sug({ declined_at: iso(1) })])).toEqual([]);
      expect(accepted(areas, [sug({ accepted_at: iso(1) })])).toEqual([]);
    });
  });

  describe('loosening', () => {
    it('proposes self-merge at 5 merges and not at 4', () => {
      expect(propose([rec('cms', { merged: 5 })], [held('cms')])).toEqual([
        {
          area: 'cms',
          level: 'self-merge',
          evidence: {
            text: 'loosen cms to self-merge: 5 PRs, 0 reverts in 30 days',
            merged: 5,
            reverts: 0,
            health_failed: 0,
            reopened: 0
          }
        }
      ]);
      expect(propose([rec('cms', { merged: 4 })], [held('cms')])).toEqual([]);
    });

    it.each([['reverts'], ['health_failed'], ['reopened']])(
      'is blocked by any %s',
      (key) => {
        expect(
          propose([rec('cms', { merged: 9, [key]: 1 })], [held('cms')])
        ).toEqual([]);
      }
    );

    it('does not loosen an area without a row', () => {
      expect(propose([rec('cms', { merged: 9 })])).toEqual([]);
    });
  });

  describe('tightening', () => {
    it('proposes hold on a revert', () => {
      const [p] = propose([rec('queue', { merged: 3, reverts: 1 })]);
      expect(p).toMatchObject({ area: 'queue', level: 'hold' });
      expect(p?.evidence).toEqual({
        text: 'tighten queue to hold: 1 revert, 0 failed health checks in 30 days',
        merged: 3,
        reverts: 1,
        health_failed: 0,
        reopened: 0
      });
    });

    it('proposes hold on a failed health check', () => {
      const [p] = propose([rec('desk', { health_failed: 2 })]);
      expect(p).toMatchObject({ area: 'desk', level: 'hold' });
      expect(p?.evidence['text']).toBe(
        'tighten desk to hold: 0 reverts, 2 failed health checks in 30 days'
      );
    });

    it('does not tighten an area already held', () => {
      expect(propose([rec('queue', { reverts: 1 })], [held('queue')])).toEqual(
        []
      );
    });
  });

  it('never proposes for other', () => {
    expect(propose([rec('other', { reverts: 3, merged: 9 })])).toEqual([]);
  });

  describe('suppression', () => {
    const tighten = [rec('queue', { reverts: 1 })];

    it('an open suggestion blocks any proposal for the area', () => {
      expect(propose(tighten, [], [sug({ level: 'self-merge' })])).toEqual([]);
    });

    it('a suggestion closed in this pass does not block', () => {
      expect(propose(tighten, [], [sug({ id: 7 })], [7])).toHaveLength(1);
      expect(propose(tighten, [], [sug({ id: 7 })], [8])).toEqual([]);
    });

    it('a decline 29 days ago blocks, 31 days ago does not', () => {
      const declined = (d: number) =>
        sug({ level: 'hold', declined_at: iso(d) });
      expect(propose(tighten, [], [declined(29)])).toEqual([]);
      expect(propose(tighten, [], [declined(31)])).toHaveLength(1);
    });

    it('a decline of the other level does not block', () => {
      expect(
        propose(
          tighten,
          [],
          [sug({ level: 'self-merge', declined_at: iso(1) })]
        )
      ).toHaveLength(1);
    });
  });
});

describe('flow_numbers', () => {
  const NOW = '2026-12-14T12:00:00Z';
  const seg = (
    ticket: string,
    phase: string,
    started: string,
    ended: string | null
  ) => ({ ticket, phase, started_at: started, ended_at: ended, actor: 'a' });
  const flow = (segments: unknown[], waits: unknown[] = []) =>
    run(
      `flow_numbers(${JSON.stringify(segments)}; ${JSON.stringify(waits)}; "${NOW}")`
    ) as {
      since: string;
      until: string;
      windows: Record<
        string,
        {
          done: number;
          phases: Record<
            string,
            {
              stays: number;
              hours: number;
              longest: { ticket: string; hours: number } | null;
            }
          >;
          waits: Record<
            string,
            { count: number; hours: number; tickets: string[] }
          >;
        }
      >;
      open: { ticket: string; group: string; since: string; hours: number }[];
    };

  it('has every group and reason, zeroed, when empty', () => {
    const f = flow([]);
    expect(f.since).toBe('2026-11-16T12:00:00Z');
    expect(f.until).toBe(NOW);
    expect(f.open).toEqual([]);
    for (const w of ['7d', '28d']) {
      const win = f.windows[w];
      expect(win?.done).toBe(0);
      expect(Object.keys(win?.phases ?? {})).toEqual([
        'queued',
        'working',
        'waiting',
        'review',
        'merging'
      ]);
      expect(win?.phases['working']).toEqual({
        stays: 0,
        hours: 0,
        longest: null
      });
      expect(Object.keys(win?.waits ?? {})).toEqual([
        'plan',
        'attended',
        'rerun',
        'identity',
        'conflict',
        'question',
        'other'
      ]);
      expect(win?.waits['plan']).toEqual({ count: 0, hours: 0, tickets: [] });
    }
  });

  it('counts planned as queued and an open stay up to now, listed as open', () => {
    const f = flow([
      seg(
        'COD-1',
        'queued',
        '2026-12-13T08:00:00+00:00',
        '2026-12-13T10:00:00+00:00'
      ),
      seg(
        'COD-1',
        'planned',
        '2026-12-13T10:00:00.123456+00:00',
        '2026-12-13T11:00:00+00:00'
      ),
      seg('COD-1', 'working', '2026-12-14T08:00:00+00:00', null)
    ]);
    const w = f.windows['7d']?.phases;
    expect(w?.['queued']).toEqual({
      stays: 2,
      hours: 3,
      longest: { ticket: 'COD-1', hours: 2 }
    });
    expect(w?.['working']).toEqual({
      stays: 1,
      hours: 4,
      longest: { ticket: 'COD-1', hours: 4 }
    });
    expect(f.open).toEqual([
      {
        ticket: 'COD-1',
        group: 'working',
        since: '2026-12-14T08:00:00+00:00',
        hours: 4
      }
    ]);
  });

  it('puts a stay that ended 8 days ago in 28d only', () => {
    const f = flow([
      seg('COD-2', 'review', '2026-12-04T12:00:00Z', '2026-12-06T12:00:00Z')
    ]);
    expect(f.windows['7d']?.phases['review']?.stays).toBe(0);
    expect(f.windows['28d']?.phases['review']).toEqual({
      stays: 1,
      hours: 48,
      longest: { ticket: 'COD-2', hours: 48 }
    });
  });

  it('counts a stay in each window it overlaps, with only its hours inside', () => {
    const f = flow([
      seg('COD-2', 'review', '2026-12-06T12:00:00Z', '2026-12-12T12:00:00Z')
    ]);
    expect(f.windows['7d']?.phases['review']).toEqual({
      stays: 1,
      hours: 120,
      longest: { ticket: 'COD-2', hours: 120 }
    });
    expect(f.windows['28d']?.phases['review']).toEqual({
      stays: 1,
      hours: 144,
      longest: { ticket: 'COD-2', hours: 144 }
    });
  });

  it('counts a wait in each window it overlaps, with only its hours inside', () => {
    const f = flow(
      [],
      [
        {
          ticket: 'COD-3',
          started_at: '2026-12-06T12:00:00Z',
          ended_at: '2026-12-08T12:00:00Z',
          comment: 'c',
          reason: 'question'
        }
      ]
    );
    expect(f.windows['7d']?.waits['question']).toEqual({
      count: 1,
      hours: 24,
      tickets: ['COD-3']
    });
    expect(f.windows['28d']?.waits['question']?.hours).toBe(48);
  });

  it('counts done as distinct tickets and starts no stay for done, closed or left', () => {
    const f = flow([
      seg('COD-1', 'done', '2026-12-13T08:00:00Z', null),
      seg('COD-1', 'done', '2026-12-13T09:00:00Z', null),
      seg('COD-2', 'done', '2026-12-12T08:00:00Z', null),
      seg('COD-3', 'closed', '2026-12-12T08:00:00Z', null),
      seg('COD-4', 'left', '2026-12-12T08:00:00Z', null)
    ]);
    expect(f.windows['7d']?.done).toBe(2);
    expect(f.open).toEqual([]);
    expect(
      Object.values(f.windows['7d']?.phases ?? {}).map((p) => p.stays)
    ).toEqual([0, 0, 0, 0, 0]);
  });

  it('groups waits by reason with distinct sorted tickets', () => {
    const wait = (
      ticket: string,
      started: string,
      ended: string | null,
      reason: string
    ) => ({
      ticket,
      started_at: started,
      ended_at: ended,
      comment: 'c',
      reason
    });
    const f = flow(
      [],
      [
        wait('COD-9', '2026-12-13T08:00:00Z', '2026-12-13T10:00:00Z', 'plan'),
        wait('COD-2', '2026-12-13T08:00:00Z', null, 'plan'),
        wait('COD-9', '2026-12-13T12:00:00Z', '2026-12-13T13:00:00Z', 'plan'),
        wait(
          'COD-5',
          '2026-12-01T08:00:00Z',
          '2026-12-01T09:00:00Z',
          'question'
        )
      ]
    );
    expect(f.windows['7d']?.waits['plan']).toEqual({
      count: 3,
      hours: 2 + 28 + 1,
      tickets: ['COD-2', 'COD-9']
    });
    expect(f.windows['7d']?.waits['question']?.count).toBe(0);
    expect(f.windows['28d']?.waits['question']).toEqual({
      count: 1,
      hours: 1,
      tickets: ['COD-5']
    });
  });
});

// The weekly refinement sweep: the bulk read as the schema lists it, and the rotation pick
describe('refine_tickets', () => {
  const node = (over: Record<string, unknown> = {}) => ({
    identifier: 'COD-1',
    title: 'A ticket',
    priority: 3,
    updatedAt: '2026-12-20T08:00:00.000Z',
    labels: { nodes: [] },
    project: null,
    relations: { nodes: [] },
    ...over
  });
  const list = (...nodes: unknown[]) =>
    run('refine_tickets', { data: { issues: { nodes } } }) as Array<
      Record<string, unknown>
    >;
  const labels = (...names: string[]) => ({
    nodes: names.map((name) => ({ name }))
  });
  const rel = (type: string, state: string) => ({
    type,
    relatedIssue: { identifier: 'COD-9', state: { type: state } }
  });

  it('keeps the facts nobody judges, and the update time', () => {
    expect(list(node())).toEqual([
      {
        ticket: 'COD-1',
        title: 'A ticket',
        priority: 3,
        blocks: 0,
        project: null,
        worked: false,
        updatedAt: '2026-12-20T08:00:00.000Z'
      }
    ]);
  });

  it.each([
    [[], false],
    [['sentry'], false],
    [['agent:ready'], true],
    [['agent:planned'], true],
    [['agent:working'], true],
    [['agent:needs-input'], true],
    [['agent:review'], true],
    [['agent:copilot'], false]
  ])('reads labels %j as worked: %j', (names, expected) => {
    expect(list(node({ labels: labels(...names) }))[0]?.['worked']).toBe(
      expected
    );
  });

  it('skips other repos and agent-ideas the queue has not taken up', () => {
    const tickets = list(
      node({ identifier: 'COD-1', labels: labels('nx-plugins') }),
      node({ identifier: 'COD-2', labels: labels('enjinex') }),
      node({ identifier: 'COD-3', labels: labels('agent-idea') }),
      node({
        identifier: 'COD-4',
        labels: labels('agent-idea', 'agent:ready')
      }),
      node({ identifier: 'COD-5', labels: labels('agent:review') })
    );
    expect(tickets.map((t) => t['ticket'])).toEqual(['COD-4', 'COD-5']);
  });

  it('counts the open tickets it blocks, and only those', () => {
    const [t] = list(
      node({
        relations: {
          nodes: [
            rel('blocks', 'started'),
            rel('blocks', 'unstarted'),
            rel('blocks', 'completed'),
            rel('blocks', 'canceled'),
            rel('blocks', 'duplicate'),
            rel('related', 'started')
          ]
        }
      })
    );
    expect(t?.['blocks']).toBe(2);
  });

  it.each([
    [null, null],
    [{ state: 'completed' }, null],
    [{ state: 'canceled' }, null],
    [{ state: 'started' }, 'started'],
    [{ state: 'planned' }, 'other'],
    [{ state: 'backlog' }, 'other'],
    [{ state: 'paused' }, 'other']
  ])('reads project %j as %j', (project, expected) => {
    expect(list(node({ project }))[0]?.['project']).toBe(expected);
  });

  it('counts no priority as 0', () => {
    expect(list(node({ priority: null }))[0]?.['priority']).toBe(0);
  });
});

describe('refine_pick', () => {
  const ticket = (n: number, updatedAt = '2026-12-01T00:00:00.000Z') => ({
    ticket: `COD-${n}`,
    title: 't',
    priority: 0,
    blocks: 0,
    project: null,
    worked: false,
    updatedAt
  });
  const row = (
    n: number,
    refined_at: string | null,
    judged = refined_at !== null
  ) => ({ ticket: `COD-${n}`, judged, refined_at });
  const pick = (tickets: unknown[], index: unknown[]) =>
    run(`refine_pick(${JSON.stringify(index)})`, tickets) as string[];
  const many = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => ticket(from + i));

  it('takes never-judged first, then the oldest read, ties by number', () => {
    expect(
      pick(
        [ticket(1), ticket(2), ticket(3), ticket(4), ticket(10)],
        [
          row(1, '2026-12-10T00:00:00+00:00'),
          row(2, '2026-12-05T00:00:00+00:00'),
          row(3, null),
          row(4, '2026-12-05T00:00:00Z')
        ]
      )
    ).toEqual(['COD-3', 'COD-10', 'COD-2', 'COD-4', 'COD-1']);
  });

  it('counts a row not judged as never judged, whatever its time', () => {
    expect(
      pick(
        [ticket(1), ticket(2)],
        [row(1, '2026-12-10T00:00:00Z', false), row(2, '2026-12-01T00:00:00Z')]
      )
    ).toEqual(['COD-1', 'COD-2']);
  });

  it('takes 40 in rotation', () => {
    const picked = pick(many(1, 60), []);
    expect(picked).toHaveLength(40);
    expect(picked[0]).toBe('COD-1');
    expect(picked[39]).toBe('COD-40');
  });

  it('adds what changed since its read, by number, up to 50', () => {
    const tickets = [
      ...many(1, 40),
      ticket(70, '2026-12-20T00:00:00.000Z'),
      ticket(50, '2026-12-20T00:00:00.000Z'),
      ticket(60, '2026-11-01T00:00:00.000Z')
    ];
    const index = [
      ...Array.from({ length: 40 }, (_, i) =>
        row(i + 1, '2026-12-02T00:00:00+00:00')
      ),
      row(70, '2026-12-15T00:00:00+00:00'),
      row(50, '2026-12-15T00:00:00+00:00'),
      row(60, '2026-12-15T00:00:00+00:00')
    ];
    // 60 was read after its last change, so it waits its turn
    const picked = pick(tickets, index);
    expect(picked.slice(40)).toEqual(['COD-50', 'COD-70']);
    expect(picked).toHaveLength(42);
  });

  it('gives a worked ticket no changed slot, but rotates it in the 40', () => {
    const worked = (n: number, updatedAt: string) => ({
      ...ticket(n, updatedAt),
      worked: true
    });
    const tickets = [
      ...many(1, 40),
      worked(50, '2026-12-20T00:00:00.000Z'),
      ticket(60, '2026-12-20T00:00:00.000Z'),
      worked(70, '2026-12-20T00:00:00.000Z')
    ];
    const index = [
      ...Array.from({ length: 40 }, (_, i) =>
        row(i + 1, '2026-12-02T00:00:00Z')
      ),
      row(50, '2026-12-15T00:00:00Z'),
      row(60, '2026-12-15T00:00:00Z')
    ];
    expect(pick(tickets, index).slice(40)).toEqual(['COD-60']);
    // never judged and worked: it takes its turn in the base
    expect(pick([worked(3, '2026-12-20T00:00:00.000Z')], [])).toEqual([
      'COD-3'
    ]);
  });

  it('stops at 50 in all', () => {
    const tickets = [
      ...many(1, 40),
      ...Array.from({ length: 20 }, (_, i) =>
        ticket(100 + i, '2026-12-20T00:00:00.000Z')
      )
    ];
    const index = [
      ...Array.from({ length: 40 }, (_, i) =>
        row(i + 1, '2026-12-02T00:00:00Z')
      ),
      ...Array.from({ length: 20 }, (_, i) =>
        row(100 + i, '2026-12-15T00:00:00Z')
      )
    ];
    const picked = pick(tickets, index);
    expect(picked).toHaveLength(50);
    expect(picked[49]).toBe('COD-109');
  });

  it('picks nothing from an empty read', () => {
    expect(pick([], [row(1, null)])).toEqual([]);
  });
});

describe('draft_check', () => {
  const check = (draft: unknown, action = 'rewrite', ticket = 'COD-1') =>
    run(`draft_check(${JSON.stringify({ ticket, action })})`, draft) as {
      ok: boolean;
      why?: string;
      draft?: unknown;
    };
  const rewrite = (over: Record<string, unknown> = {}) => ({
    ticket: 'COD-1',
    action: 'rewrite',
    description: 'A clearer description.\n\nDone when it works.',
    ...over
  });
  const part = (n: number, over: Record<string, unknown> = {}) => ({
    title: `Part ${n}`,
    description: `Do part ${n}.`,
    ...over
  });
  const split = (parts: unknown[]) => ({
    ticket: 'COD-1',
    action: 'split',
    parts
  });

  it('takes a rewrite and keeps only its description', () => {
    expect(check(rewrite({ extra: 'x' }))).toEqual({
      ok: true,
      draft: { description: 'A clearer description.\n\nDone when it works.' }
    });
  });

  it('refuses a draft that is not an object', () => {
    expect(check('text').ok).toBe(false);
    expect(check(null).ok).toBe(false);
  });

  it('refuses a draft for another ticket', () => {
    expect(check(rewrite({ ticket: 'COD-2' }))).toEqual({
      ok: false,
      why: 'the draft names another ticket'
    });
  });

  it('refuses a draft for another action', () => {
    expect(check(rewrite({ action: 'split' }))).toEqual({
      ok: false,
      why: 'the draft is for another action'
    });
    expect(check(rewrite(), 'split')).toEqual({
      ok: false,
      why: 'the draft is for another action'
    });
  });

  it('refuses an action that is neither rewrite nor split', () => {
    expect(check({ ticket: 'COD-1', action: 'cancel' }, 'cancel')).toEqual({
      ok: false,
      why: 'bad action'
    });
  });

  it.each([
    ['an empty description', ''],
    ['no description', null],
    ['a description of 20001 characters', 'x'.repeat(20001)],
    ['a Plan heading', 'Intro\n\n## Plan\n\n- step'],
    ['a Plan heading at the start', '## Plan\nsteps'],
    ['a claim line', 'Text\n\n**Claim:** mac'],
    ['a next line', 'Text\n\n**Next:** step']
  ])('refuses a rewrite with %s', (_name, description) => {
    expect(check(rewrite({ description }))).toEqual({
      ok: false,
      why: 'bad draft description'
    });
  });

  it.each([
    ['a >>> line', 'Intro\n\n>>> Notes\n\ntext\n\n>>>', 'collapsible section'],
    ['a >>> line at the start', '>>> Notes\ntext\n>>>', 'collapsible section'],
    ['a +++ line', 'Intro\n\n+++ Notes\n\ntext\n\n+++', 'collapsible section'],
    [
      'a Status table',
      'Intro\n\n| Step | What | Status |\n| --- | --- | --- |\n| 1 | a | todo |',
      'Status table'
    ],
    [
      'a loose, lower-case Status table header',
      'Intro\n\n  |step|What|Status|\n|-|-|-|',
      'Status table'
    ]
  ])('refuses a rewrite with %s', (_name, description, what) => {
    expect(check(rewrite({ description }))).toEqual({
      ok: false,
      why: `the draft has a ${what}`
    });
  });

  it.each([
    ['a >>> line', 'Intro\n\n>>> Notes\n\ntext\n\n>>>', 'collapsible section'],
    ['a +++ line', '+++ Notes\ntext\n+++', 'collapsible section'],
    [
      'a Status table',
      'Intro\n\n| Step | What | Status |\n| --- | --- | --- |',
      'Status table'
    ]
  ])('refuses a split with %s in a part', (_name, description, what) => {
    expect(check(split([part(1), part(2, { description })]), 'split')).toEqual({
      ok: false,
      why: `the draft has a ${what}`
    });
  });

  it('takes a description that only mentions >>> or a table mid-line', () => {
    expect(
      check(rewrite({ description: 'Use a >>> marker and | Step | in prose.' }))
        .ok
    ).toBe(true);
  });

  it('takes a description of 20000 characters and a heading that only starts with Plan', () => {
    expect(check(rewrite({ description: 'x'.repeat(20000) })).ok).toBe(true);
    expect(check(rewrite({ description: '## Planning notes\ntext' })).ok).toBe(
      true
    );
  });

  it('takes a split of 2 parts and keeps only titles and descriptions', () => {
    expect(check(split([part(1, { extra: 1 }), part(2)]), 'split')).toEqual({
      ok: true,
      draft: {
        parts: [
          { title: 'Part 1', description: 'Do part 1.' },
          { title: 'Part 2', description: 'Do part 2.' }
        ]
      }
    });
  });

  it('takes a split of 6 parts', () => {
    expect(
      check(split([1, 2, 3, 4, 5, 6].map((n) => part(n))), 'split').ok
    ).toBe(true);
  });

  it.each([
    ['1 part', 1],
    ['7 parts', 7],
    ['no parts', 0]
  ])('refuses a split of %s', (_name, count) => {
    expect(
      check(
        split(Array.from({ length: count }, (_, i) => part(i + 1))),
        'split'
      )
    ).toEqual({ ok: false, why: 'a split takes 2 to 6 parts' });
  });

  it('refuses a split whose parts are not a list', () => {
    expect(check(split('x' as unknown as unknown[]), 'split')).toEqual({
      ok: false,
      why: 'a split takes 2 to 6 parts'
    });
  });

  it.each([
    ['a title with a newline', part(2, { title: 'Two\nlines' })],
    ['an empty title', part(2, { title: '' })],
    ['a title of 201 characters', part(2, { title: 'x'.repeat(201) })],
    ['an empty description', part(2, { description: '' })],
    ['a claim line', part(2, { description: 'x\n**Claim:** mac' })],
    ['a part that is not an object', 'part']
  ])('refuses a split with %s', (_name, bad) => {
    expect(check(split([part(1), bad]), 'split')).toEqual({
      ok: false,
      why: 'bad draft part'
    });
  });
});

describe('draft_reply', () => {
  const AGENT = { id: APP_ID, app: true };
  const PERSON = { id: PERSON_ID, app: false };
  const SINCE = '2026-12-20T10:00:00Z';
  const c = (body: string, createdAt: string, user: unknown = PERSON) => ({
    body,
    createdAt,
    user
  });
  const AFTER = '2026-12-20T11:00:00Z';
  const reply = (comments: unknown[], since = SINCE) =>
    run(`draft_reply(${JSON.stringify(since)})`, {
      comments: { nodes: comments }
    });

  it('waits when there are no comments', () => {
    expect(reply([])).toEqual({ reply: 'wait' });
    expect(run(`draft_reply("${SINCE}")`, {})).toEqual({ reply: 'wait' });
  });

  it('waits when only the queue has commented', () => {
    expect(
      reply([
        c('**Agent: draft** rewrite (mac)', SINCE, AGENT),
        c('**Agent:** more', AFTER, AGENT)
      ])
    ).toEqual({ reply: 'wait' });
  });

  it.each(['No', ' drop ', 'cancel.'])('reads %j as a no', (body) => {
    expect(reply([c(body, AFTER)])).toEqual({ reply: 'no' });
  });

  it('ignores an integration comment with no user', () => {
    expect(reply([c('Synced from GitHub', AFTER, null)])).toEqual({
      reply: 'wait'
    });
  });

  it.each(['Yes', ' ok ', 'go!', '👍', 'YES.', 'Go!!', ' 👍\n'])(
    'reads %j as a yes',
    (body) => {
      expect(reply([c(body, AFTER)])).toEqual({ reply: 'yes' });
    }
  );

  it('reads other text as a correction with the text trimmed', () => {
    expect(reply([c('  Make it shorter, yes.\n', AFTER)])).toEqual({
      reply: 'correction',
      text: 'Make it shorter, yes.'
    });
    expect(reply([c('yes please', AFTER)])).toEqual({
      reply: 'correction',
      text: 'yes please'
    });
  });

  it('lets the newest person comment decide', () => {
    expect(
      reply([
        c('yes', '2026-12-20T11:00:00Z'),
        c('wait, shorter', '2026-12-20T12:00:00Z')
      ])
    ).toEqual({ reply: 'correction', text: 'wait, shorter' });
    expect(
      reply([
        c('go', '2026-12-20T12:00:00Z'),
        c('shorter', '2026-12-20T11:00:00Z')
      ])
    ).toEqual({ reply: 'yes' });
  });

  it('ignores a person comment at or before the draft', () => {
    expect(reply([c('yes', '2026-12-20T09:00:00Z'), c('yes', SINCE)])).toEqual({
      reply: 'wait'
    });
  });

  it('ignores a comment by another app', () => {
    expect(reply([c('yes', AFTER, { id: 'other-app', app: true })])).toEqual({
      reply: 'wait'
    });
    expect(
      reply([
        c('shorter', AFTER),
        c('yes', '2026-12-20T12:00:00Z', { id: 'other-app', app: true })
      ])
    ).toEqual({ reply: 'correction', text: 'shorter' });
  });

  it('reads the time of the draft as ...+00:00 too', () => {
    expect(reply([c('yes', AFTER)], '2026-12-20T10:00:00.000+00:00')).toEqual({
      reply: 'yes'
    });
    expect(
      reply([c('yes', '2026-12-20T09:59:00Z')], '2026-12-20T10:00:00+00:00')
    ).toEqual({ reply: 'wait' });
  });
});

describe('plan_windows', () => {
  // The desk's planUsage runs the same cases (apps/desk/src/desk/model.spec.ts)
  const cases = JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL(
          '../../../agent-queue/fixtures/plan-windows.json',
          import.meta.url
        )
      ),
      'utf8'
    )
  ) as { name: string; rows: unknown[]; now: string; expected: unknown }[];

  it.each(cases)('$name', ({ rows, now, expected }) => {
    expect(run(`plan_windows(${Date.parse(now) / 1000})`, rows)).toEqual(
      expected
    );
  });
});

describe('plan_hold', () => {
  const now = Date.parse('2026-12-31T12:00:00.000Z');
  const hours = { five_hour: 5, seven_day: 168 } as const;
  // A window as plan-windows.json holds it, sampled `ago` minutes before now, `elapsed` hours in
  const win = (
    kind: keyof typeof hours,
    used: number,
    projected: number,
    { ago = 5, elapsed = hours[kind] / 2 } = {}
  ) => {
    const sampled = now - ago * 6e4;
    const start = sampled - elapsed * 36e5;
    return {
      kind,
      reset: false,
      resetsAt: new Date(start + hours[kind] * 36e5).toISOString(),
      start: new Date(start).toISOString(),
      used,
      sampledAt: new Date(sampled).toISOString(),
      projected
    };
  };
  const hold = (windows: unknown, kind: string, settings: unknown = null) =>
    run(
      `plan_hold(.windows; .settings; ${JSON.stringify(kind)}; ${now / 1000})`,
      { windows, settings }
    ) as { held: boolean; group: string; reason: string | null };
  const both = (fh: unknown, sd: unknown) => ({
    five_hour: fh,
    seven_day: sd
  });

  it('lets everything go under the thresholds', () => {
    const w = both(win('five_hour', 20, 40), win('seven_day', 30, 60));
    expect(hold(w, 'implement')).toEqual({
      held: false,
      group: 'work',
      reason: null
    });
    expect(hold(w, 'suggest')).toEqual({
      held: false,
      group: 'background',
      reason: null
    });
  });

  it('holds background from 80 projected, work from 95', () => {
    const w = both(win('five_hour', 20, 40), win('seven_day', 50, 92.6));
    expect(hold(w, 'review')).toEqual({
      held: true,
      group: 'background',
      reason: 'background held: 7-day projected 92%'
    });
    expect(hold(w, 'chat').held).toBe(false);
    const high = both(win('five_hour', 60, 96), win('seven_day', 50, 92));
    expect(hold(high, 'plan')).toEqual({
      held: true,
      group: 'work',
      reason: 'work held: 5-hour projected 96%'
    });
  });

  it('holds everything once a window is used up', () => {
    const w = both(win('five_hour', 100, 130), win('seven_day', 10, 20));
    expect(hold(w, 'implement')).toEqual({
      held: true,
      group: 'all',
      reason: 'held: 5-hour used 100%'
    });
  });

  it('counts the used share while a window is early', () => {
    const w = both(
      win('five_hour', 20, 300, { elapsed: 0.25 }),
      win('seven_day', 10, 20)
    );
    expect(hold(w, 'triage').held).toBe(false);
    const late = both(
      win('five_hour', 85, 300, { elapsed: 0.25 }),
      win('seven_day', 10, 20)
    );
    expect(hold(late, 'triage').reason).toBe(
      'background held: 5-hour used 85%'
    );
  });

  it('counts a reset window as unused', () => {
    const w = both(
      { kind: 'five_hour', reset: true, resetsAt: '2026-12-31T11:00:00.000Z' },
      win('seven_day', 10, 20)
    );
    expect(hold(w, 'devlog').held).toBe(false);
  });

  it('counts a window whose reset passed since the sample as unused', () => {
    // Used up when sampled 50 minutes in, reset 10 minutes before now
    const w = both(
      win('five_hour', 100, 130, { ago: 20, elapsed: 4.83 }),
      win('seven_day', 10, 20)
    );
    expect(hold(w, 'chat')).toEqual({
      held: false,
      group: 'work',
      reason: null
    });
  });

  it('goes by the fresh window when the other is stale or missing', () => {
    const stale = both(
      win('five_hour', 20, 40, { ago: 42 }),
      win('seven_day', 10, 20)
    );
    expect(hold(stale, 'refine').held).toBe(false);
    expect(hold(stale, 'implement').held).toBe(false);
    const missing = both(null, win('seven_day', 27, 31));
    expect(hold(missing, 'suggest')).toEqual({
      held: false,
      group: 'background',
      reason: null
    });
    expect(hold(both(null, win('seven_day', 50, 85)), 'triage').reason).toBe(
      'background held: 7-day projected 85%'
    );
  });

  it("holds at a stale window's last share", () => {
    const staleHigh = both(
      win('five_hour', 60, 99, { ago: 42 }),
      win('seven_day', 10, 20)
    );
    expect(hold(staleHigh, 'refine').reason).toBe(
      'background held: 5-hour projected 99%'
    );
    expect(hold(staleHigh, 'implement').reason).toBe(
      'work held: 5-hour projected 99%'
    );
  });

  it('holds background only when no window is fresh, saying why', () => {
    const stale = both(
      win('five_hour', 20, 40, { ago: 41.5 }),
      win('seven_day', 10, 20, { ago: 30.4 })
    );
    expect(hold(stale, 'refine').reason).toBe(
      'background held: the 5-hour and 7-day samples are 42 and 31 minutes old'
    );
    expect(hold(stale, 'implement').held).toBe(false);
    expect(
      hold(both(null, win('seven_day', 10, 20, { ago: 40 })), 'suggest').reason
    ).toBe(
      "background held: the plan hasn't reported its 5-hour window and the 7-day sample is 40 minutes old"
    );
    expect(hold({}, 'draft').reason).toBe(
      "background held: the plan hasn't reported its 5-hour or 7-day window"
    );
    for (const unread of [
      null,
      'garbage',
      { five_hour: null, seven_day: null, error: 'plan_usage unreadable' },
      // This host's own sample survives a failed read, stale here
      {
        five_hour: null,
        seven_day: win('seven_day', 10, 20, { ago: 40 }),
        error: 'plan_usage unreadable'
      }
    ]) {
      expect(hold(unread, 'draft').reason).toBe(
        "background held: the plan windows couldn't be read"
      );
      expect(hold(unread, 'chat').held).toBe(false);
    }
  });

  it('holds everything on a used-up window even when it is stale', () => {
    const w = both(
      win('five_hour', 100, 130, { ago: 45 }),
      win('seven_day', 10, 20)
    );
    expect(hold(w, 'implement').reason).toBe('held: 5-hour used 100%');
  });

  it('still holds work on the fresh window when the other is missing', () => {
    expect(hold(both(null, win('seven_day', 60, 97)), 'implement')).toEqual({
      held: true,
      group: 'work',
      reason: 'work held: 7-day projected 97%'
    });
  });

  it('reads the thresholds from plan-hold.json, falling back whole', () => {
    const w = both(win('five_hour', 20, 40), win('seven_day', 50, 70));
    expect(hold(w, 'suggest', { background: 60, work: 90 }).held).toBe(true);
    for (const bad of [
      { background: 60, work: 50 },
      { background: 60.5, work: 90 },
      { background: 5, work: 90 },
      { background: 60 },
      'x'
    ])
      expect(hold(w, 'suggest', bad).held).toBe(false);
  });

  it('holds a kind it does not know', () => {
    expect(
      hold(both(win('five_hour', 1, 2), win('seven_day', 1, 2)), 'other')
    ).toEqual({
      held: true,
      group: 'all',
      reason: 'held: unknown launch kind other'
    });
  });
});
