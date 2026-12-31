import { describe, expect, it } from 'vitest';

import {
  answeredAt,
  byCreated,
  openApply,
  parseApplyList,
  parseAttended,
  parseDeploy,
  parseDevlogLast,
  parseDevlogNext,
  parseHandoffs,
  parseIdea,
  parseJob,
  parseMergeChecks,
  parseNotify,
  parsePlan,
  parsePlanSteps,
  parseReviewRow,
  parseSentry,
  parseSuggestNext,
  parseSuggested,
  parseWatch,
  queueViewIssues,
  validateQueueView
} from './parsers';

describe('parsePlan', () => {
  const table = [
    '| Step | Status |',
    '| ---- | ------ |',
    '| One | Done |',
    '| Two | done in a PR |',
    '| Three | Todo |'
  ].join('\n');

  it.each([
    ['counts steps and done rows', table, { steps: 3, done: 2, next: null }],
    [
      'reads the Next line',
      `${table}\n\n**Next:** step three`,
      { steps: 3, done: 2, next: 'step three' }
    ],
    [
      'reads Next with the colon outside the bold',
      '**Next**: ship it',
      { steps: 0, done: 0, next: 'ship it' }
    ],
    [
      'reads the Next line, not a mention of it in the text',
      'The **Next:** line holds the wait.\n\n**Next:** `Waiting: CI · PR 7 · since x`',
      { steps: 0, done: 0, next: '`Waiting: CI · PR 7 · since x`' }
    ],
    [
      'ignores a table without Step and Status headers',
      '| Name | Value |\n| - | - |\n| a | b |',
      { steps: 0, done: 0, next: null }
    ],
    [
      'stops at the first line that is not a table row',
      `${table}\nprose\n| Four | Done |`,
      { steps: 3, done: 2, next: null }
    ],
    ['takes null', null, { steps: 0, done: 0, next: null }],
    ['takes undefined', undefined, { steps: 0, done: 0, next: null }],
    ['takes an empty description', '', { steps: 0, done: 0, next: null }]
  ])('%s', (_name, desc, expected) => {
    expect(parsePlan(desc)).toEqual(expected);
  });
});

describe('parsePlanSteps', () => {
  const table = (rows: string[]): string =>
    ['| Step | What | Status |', '| --- | --- | --- |', ...rows].join('\n');

  it.each([
    [
      'done, under way and to come',
      [
        '| 1 | Parse it | Done |',
        '| 2 | Draw it | In progress |',
        '| 3 | Ship it | Todo |'
      ],
      [
        ['Parse it', 'done'],
        ['Draw it', 'now'],
        ['Ship it', 'next']
      ]
    ],
    [
      'dropped and skipped, settled as the scheduler reads them',
      ['| 1 | Parse it | Dropped: not needed |', '| 2 | Draw it | Skipped |'],
      [
        ['Parse it', 'done'],
        ['Draw it', 'done']
      ]
    ],
    [
      'done in a PR',
      ['| 1 | Parse it | done in a PR |'],
      [['Parse it', 'done']]
    ],
    [
      'running and implementing',
      ['| a | b | running |', '| c | d | Implementing step 2 |'],
      [
        ['a · b', 'now'],
        ['c · d', 'now']
      ]
    ],
    ['a Step cell with words', ['| Parse it | Todo |'], [['Parse it', 'next']]]
  ] as const)('reads %s', (_name, rows, expected) => {
    const desc =
      rows[0]?.split('|').length === 4
        ? ['| Step | Status |', '| --- | --- |', ...rows].join('\n')
        : table([...rows]);
    expect(parsePlanSteps(desc).map((s) => [s.text, s.mark])).toEqual(expected);
  });

  it('reads the status from the Status column, and the words from Step and What only', () => {
    const steps = (header: string, row: string) =>
      parsePlanSteps([header, '| - | - | - |', row].join('\n')).map((s) => [
        s.text,
        s.mark
      ]);
    expect(
      steps('| Step | Status | PR |', '| Parse it | Done | #12 |')
    ).toEqual([['Parse it', 'done']]);
    expect(
      steps('| Step | What | Status |', '| 1 | Parse it | In progress |')
    ).toEqual([['Parse it', 'now']]);
    expect(
      steps('| Step | Status | Notes |', '| Parse it | Todo | Done soon |')
    ).toEqual([['Parse it', 'next']]);
  });

  it('reads nothing without a Step and Status table, or from a table of other columns', () => {
    expect(parsePlanSteps(null)).toEqual([]);
    expect(parsePlanSteps('no table')).toEqual([]);
    expect(parsePlanSteps('| Name | Value |\n| - | - |\n| a | b |')).toEqual(
      []
    );
  });

  it('counts as many steps and done rows as parsePlan does', () => {
    const desc = table([
      '| 1 | A | Done |',
      '| 2 | B | Todo |',
      '| 3 | C | done |'
    ]);
    const steps = parsePlanSteps(desc);
    expect(steps).toHaveLength(parsePlan(desc).steps);
    expect(steps.filter((s) => s.mark === 'done')).toHaveLength(
      parsePlan(desc).done
    );
  });
});

describe('parseSuggested', () => {
  it.each([
    [
      'a suggested ticket',
      'Suggested: 2026-10-28 · COD-12 Trim the cache',
      {
        date: '2026-10-28',
        kind: 'suggested',
        ticket: 'COD-12',
        title: 'Trim the cache',
        text: 'COD-12 Trim the cache'
      }
    ],
    [
      'a ticket still open',
      'Suggested: 2026-10-28 · COD-12 still open',
      {
        date: '2026-10-28',
        kind: 'open',
        ticket: 'COD-12',
        text: 'COD-12 still open'
      }
    ],
    [
      'one idea',
      'Suggested: 2026-10-28 · 1 idea',
      { date: '2026-10-28', kind: 'reel', count: 1, then: null, text: '1 idea' }
    ],
    [
      'several ideas',
      'Suggested: 2026-10-28 · 3 ideas',
      {
        date: '2026-10-28',
        kind: 'reel',
        count: 3,
        then: null,
        text: '3 ideas'
      }
    ],
    [
      'ideas, then a failure',
      'Suggested: 2026-10-28 · 2 ideas, then claude failed',
      {
        date: '2026-10-28',
        kind: 'reel',
        count: 2,
        then: 'failed',
        text: '2 ideas, then claude failed'
      }
    ],
    [
      'an idea, then the budget',
      'Suggested: 2026-10-28 · 1 idea, then stopped at the budget',
      {
        date: '2026-10-28',
        kind: 'reel',
        count: 1,
        then: 'cap',
        text: '1 idea, then stopped at the budget'
      }
    ],
    [
      'a skip for open ideas',
      'Suggested: 2026-10-28 · 5 ideas open',
      { date: '2026-10-28', kind: 'skipped', count: 5, text: '5 ideas open' }
    ],
    [
      'a skip for every lane full',
      'Suggested: 2026-10-28 · every lane full (open desk:5,admin:5,site:5,code:5)',
      {
        date: '2026-10-28',
        kind: 'skipped',
        count: 20,
        text: 'every lane full (open desk:5,admin:5,site:5,code:5)'
      }
    ],
    [
      'a failure said with claude',
      'Suggested: 2026-10-28 · claude failed',
      { date: '2026-10-28', kind: 'failed', text: 'claude failed' }
    ],
    [
      'the session limit',
      'Suggested: 2026-10-28 · session limit, runs after the reset',
      {
        date: '2026-10-28',
        kind: 'other',
        text: 'session limit, runs after the reset'
      }
    ],
    [
      'nothing today',
      'Suggested: 2026-10-28 · nothing today',
      { date: '2026-10-28', kind: 'nothing', text: 'nothing today' }
    ],
    [
      'the budget',
      'Suggested: 2026-10-28 · stopped at the budget',
      { date: '2026-10-28', kind: 'cap', text: 'stopped at the budget' }
    ],
    [
      'a failure',
      'Suggested: 2026-10-28 · failed',
      { date: '2026-10-28', kind: 'failed', text: 'failed' }
    ],
    [
      'no verdict',
      'Suggested: 2026-10-28 · no verdict',
      { date: '2026-10-28', kind: 'other', text: 'no verdict' }
    ],
    [
      'a mention tag around the id',
      'Suggested: 2026-10-28 · <issue id="x">COD-12</issue> Trim',
      {
        date: '2026-10-28',
        kind: 'suggested',
        ticket: 'COD-12',
        title: 'Trim',
        text: 'COD-12 Trim'
      }
    ],
    [
      'the line among others',
      'Last run: x\nSuggested: 2026-10-28 · failed\nJob: y',
      { date: '2026-10-28', kind: 'failed', text: 'failed' }
    ]
  ])('reads %s', (_name, text, expected) => {
    expect(parseSuggested(text)).toEqual(expected);
  });

  it.each([
    ['no Suggested line', 'Attended: idle: x'],
    ['no separator', 'Suggested: 2026-10-28 nothing today'],
    ['a malformed date', 'Suggested: 28/10/2026 · nothing today'],
    ['an empty string', ''],
    ['null', null],
    ['undefined', undefined]
  ])('gives null for %s', (_name, text) => {
    expect(parseSuggested(text)).toBeNull();
  });

  it('drops a stray angle bracket and keeps the text after an unclosed one', () => {
    expect(parseSuggested('Suggested: 2026-10-28 · a < b')).toEqual({
      date: '2026-10-28',
      kind: 'other',
      text: 'a  b'
    });
    expect(parseSuggested('Suggested: 2026-10-28 · fine > ok')).toEqual({
      date: '2026-10-28',
      kind: 'other',
      text: 'fine  ok'
    });
  });

  it('is linear on a long run of brackets', () => {
    const text = `Suggested: 2026-10-28 · ${'<'.repeat(50000)}`;
    expect(parseSuggested(text)?.kind).toBe('other');
  });
});

describe('parseIdea', () => {
  const desc = [
    '## Evidence',
    '- first',
    '* second',
    'prose',
    '',
    '## What changes',
    'Do the thing.',
    '',
    '## Cost',
    'Small',
    '',
    '## Focus',
    'dx, maintenance',
    '',
    '## Why now',
    'Because.',
    'Accept: agent:ready',
    'More.'
  ].join('\n');

  it('reads each section', () => {
    expect(parseIdea(desc)).toEqual({
      evidence: ['first', 'second'],
      change: 'Do the thing.',
      cost: 'Small',
      focus: 'dx',
      why: 'Because.\nMore.'
    });
  });

  it('fills missing sections with empty text', () => {
    expect(parseIdea('## What changes\nOnly this')).toEqual({
      evidence: [],
      change: 'Only this',
      cost: '',
      focus: '',
      why: ''
    });
  });

  it.each([
    ['no sections', 'just text'],
    ['an empty string', ''],
    ['null', null],
    ['undefined', undefined]
  ])('gives null for %s', (_name, input) => {
    expect(parseIdea(input)).toBeNull();
  });
});

describe('parseSentry', () => {
  const desc = (verdict: string, facts: string) =>
    [
      `**Verdict: ${verdict}.** The page query fails on a null tenant.`,
      '',
      facts,
      '- Events 14, users 3'
    ].join('\n');
  const FACTS = '- Release cdwr-cms@1.2.3, environment production, tenant acme';
  const SENTRY = [{ url: 'https://codeware.sentry.io/issues/123/' }];

  it('reads the verdict, release, tenant and Sentry link', () => {
    for (const verdict of ['bug', 'transient', 'noise'] as const)
      expect(parseSentry(desc(verdict, FACTS), SENTRY)).toEqual({
        verdict,
        release: 'cdwr-cms@1.2.3',
        tenant: 'acme',
        url: 'https://codeware.sentry.io/issues/123/'
      });
  });

  it('reads the facts from a `*` bullet, as Linear stores a `-` one', () => {
    const r = parseSentry(
      desc('bug', '* Release r2, environment production, tenant acme'),
      SENTRY
    );
    expect(r.release).toBe('r2');
    expect(r.tenant).toBe('acme');
  });

  it('keeps "not tagged" as the tenant', () => {
    expect(
      parseSentry(
        desc('bug', '- Release r1, environment production, tenant not tagged'),
        SENTRY
      ).tenant
    ).toBe('not tagged');
  });

  it('reads null for every field the description does not carry', () => {
    expect(parseSentry(null, [])).toEqual({
      verdict: null,
      release: null,
      tenant: null,
      url: null
    });
    expect(parseSentry('Some other ticket', [])).toEqual({
      verdict: null,
      release: null,
      tenant: null,
      url: null
    });
  });

  it('reads an unknown verdict as null, and a line without a tenant as no tenant', () => {
    const r = parseSentry(
      desc('maybe', '- Release r1, environment production'),
      SENTRY
    );
    expect(r.verdict).toBeNull();
    expect(r.release).toBe('r1');
    expect(r.tenant).toBeNull();
  });

  it('takes the first attachment on a sentry host over https, null for any other', () => {
    expect(
      parseSentry('', [
        { url: 'https://github.com/codeware-sthlm/cdwr/pull/1' },
        { url: 'http://codeware.sentry.io/issues/1/' },
        { url: 'https://codeware.sentry.io/issues/2/' },
        { url: 'https://sentry.io/issues/3/' }
      ]).url
    ).toBe('https://codeware.sentry.io/issues/2/');
    expect(
      parseSentry('', [
        { url: 'https://github.com/codeware-sthlm/cdwr/pull/1' },
        { url: 'not a url' },
        { url: 'https://sentry-preview.vercel.app/x' },
        { url: 'https://notsentry.io/x' }
      ]).url
    ).toBeNull();
    expect(
      parseSentry('', [{ url: 'https://sentry.example.com/issues/4/' }]).url
    ).toBe('https://sentry.example.com/issues/4/');
  });
});

describe('parseHandoffs', () => {
  const ready = (body: string, createdAt: string) => ({ body, createdAt });
  const checklist = [
    '**Agent: PR ready**',
    '',
    '**Hand-off checklist:**',
    '- [ ] run the e2e',
    '- [x] checked',
    '* [ ]  deploy  ',
    '',
    'trailing prose'
  ].join('\n');

  it('lists the unticked items of the newest PR-ready comment', () => {
    expect(
      parseHandoffs([
        ready('**Agent: PR ready**\n\nHand-off checklist:\n- [ ] old', '1'),
        ready(checklist, '3'),
        ready('**Agent: PR ready**\nHand-off checklist:\n- [ ] mid', '2'),
        ready('hello', '4')
      ])
    ).toEqual(['run the e2e', 'deploy']);
  });

  it('stops at the first line that is not a checklist item', () => {
    expect(
      parseHandoffs([
        ready(
          '**Agent: PR ready**\nhand-off checklist:\n- [ ] a\nplain\n- [ ] b',
          '1'
        )
      ])
    ).toEqual(['a']);
  });

  it('drops a struck item, with or without a reason', () => {
    expect(
      parseHandoffs([
        ready(
          '**Agent: PR ready**\nHand-off checklist:\n- [ ] ~~a~~\n- [ ] ~~b~~ dropped: CI covers it\n- [ ] c\nDrop one: strike it through, or say why in a comment.',
          '1'
        )
      ])
    ).toEqual(['c']);
  });

  it.each([
    ['no comments', []],
    ['null', null],
    ['undefined', undefined],
    ['no PR-ready comment', [ready('hello', '1')]],
    ['no checklist', [ready('**Agent: PR ready**\nDone', '1')]],
    [
      'a comment without a body',
      [{ createdAt: '1' }, { body: null, createdAt: '2' }]
    ]
  ])('gives nothing for %s', (_name, comments) => {
    expect(parseHandoffs(comments)).toEqual([]);
  });
});

describe('parseMergeChecks', () => {
  const ready = (body: string, createdAt: string) => ({ body, createdAt });
  const comment = [
    '**Agent: PR ready**',
    '',
    '**Hand-off checklist:**',
    '- [ ] run the e2e',
    '',
    'After the merge, the agent checks:',
    '- [ ] the page loads',
    '- [x] done',
    '- [ ] ~~old check~~ dropped: moved',
    '* [ ]  cache is warm  ',
    '',
    'trailing prose'
  ].join('\n');

  it('lists the unticked, unstruck items of the newest PR-ready comment', () => {
    expect(
      parseMergeChecks([
        ready(
          '**Agent: PR ready**\nAfter the merge, the agent checks:\n- [ ] old',
          '1'
        ),
        ready(comment, '3'),
        ready('hello', '4')
      ])
    ).toEqual(['the page loads', 'cache is warm']);
  });

  it('leaves the hand-off checklist out', () => {
    expect(parseMergeChecks([ready(comment, '1')])).not.toContain(
      'run the e2e'
    );
    expect(parseHandoffs([ready(comment, '1')])).toEqual(['run the e2e']);
  });

  it.each([
    ['no comments', []],
    ['null', null],
    ['undefined', undefined],
    ['no PR-ready comment', [ready('hello', '1')]],
    ['no checks block', [ready('**Agent: PR ready**\nDone', '1')]]
  ])('gives nothing for %s', (_name, comments) => {
    expect(parseMergeChecks(comments)).toEqual([]);
  });
});

describe('answeredAt', () => {
  it("is the time of a newest comment that is not the agent's", () => {
    expect(
      answeredAt([
        { body: '**Agent needs input** which one?', createdAt: '1' },
        { body: 'the second', createdAt: '2' }
      ])
    ).toBe('2');
  });

  it('is null while the agent has the last word, a reply included', () => {
    expect(
      answeredAt([
        { body: 'the second', createdAt: '1' },
        { body: '**Agent: plan ready** v2', createdAt: '2' }
      ])
    ).toBeNull();
  });

  it('is null for an agent comment with leading whitespace', () => {
    expect(
      answeredAt([
        { body: 'the second', createdAt: '1' },
        { body: '\n  **Agent needs input** which one?', createdAt: '2' }
      ])
    ).toBeNull();
  });

  it.each([
    ['no comments', []],
    ['null', null],
    ['undefined', undefined]
  ])('is null for %s', (_name, comments) => {
    expect(answeredAt(comments)).toBeNull();
  });
});

describe('parseApplyList', () => {
  const body = (...lines: string[]) => [
    { body: ['**Agent: PR ready**', '', ...lines].join('\n'), createdAt: '1' }
  ];

  it.each([
    [
      'a plain item',
      ['- [ ] restart cdwr-cms'],
      {
        spec: 'restart cdwr-cms',
        kind: 'restart',
        args: ['cdwr-cms'],
        afterDeploy: false,
        checked: false,
        dropped: false,
        outcome: null
      }
    ],
    [
      'after-deploy taken off the args',
      ['- [ ] scale cdwr-cms 2 after-deploy'],
      {
        spec: 'scale cdwr-cms 2 after-deploy',
        kind: 'scale',
        args: ['cdwr-cms', '2'],
        afterDeploy: true,
        checked: false,
        dropped: false,
        outcome: null
      }
    ],
    [
      'an applied item with its outcome',
      ['* [X] restart cdwr-cms · applied 2026-11-20T07:12Z'],
      {
        spec: 'restart cdwr-cms',
        kind: 'restart',
        args: ['cdwr-cms'],
        afterDeploy: false,
        checked: true,
        dropped: false,
        outcome: 'applied 2026-11-20T07:12Z'
      }
    ],
    [
      'a refused item',
      ['- [ ] supabase-migration a.sql · refused: already applied'],
      {
        kind: 'supabase-migration',
        args: ['a.sql'],
        checked: false,
        dropped: false,
        outcome: 'refused: already applied'
      }
    ],
    [
      'a dropped item',
      ['- [ ] ~~deploy-workflow cms production~~ dropped by hand'],
      { checked: false, dropped: true, outcome: null }
    ],
    ['an item without arguments', ['- [ ] agent-deploy'], { args: [] }]
  ])('reads %s', (_name, lines, want) => {
    expect(parseApplyList(body('Apply list:', ...lines))).toMatchObject([want]);
  });

  it('reads a bold header, skips blank lines and stops at other text', () => {
    const items = parseApplyList(
      body(
        '**Apply list:**',
        '',
        '- [ ] restart cdwr-cms',
        '',
        '- [x] agent-deploy',
        'prose',
        '- [ ] restart cdwr-headless-x'
      )
    );
    expect(items.map((i) => i.spec)).toEqual([
      'restart cdwr-cms',
      'agent-deploy'
    ]);
  });

  it('reads only the newest PR-ready comment', () => {
    const items = parseApplyList([
      {
        body: '**Agent: PR ready**\nApply list:\n- [ ] agent-deploy',
        createdAt: '2'
      },
      {
        body: '**Agent: PR ready**\nApply list:\n- [ ] restart cdwr-cms',
        createdAt: '1'
      },
      { body: 'hello', createdAt: '3' }
    ]);
    expect(items.map((i) => i.spec)).toEqual(['agent-deploy']);
  });

  it('counts only items not applied and not dropped as open', () => {
    const items = parseApplyList(
      body(
        'Apply list:',
        '- [x] restart cdwr-cms · applied now',
        '- [ ] ~~agent-deploy~~',
        '- [ ] scale cdwr-cms 2 · refused: no DESK_FLY_TOKEN on nuc',
        '- [ ] deploy-workflow cms production'
      )
    );
    expect(openApply(items).map((i) => i.kind)).toEqual([
      'scale',
      'deploy-workflow'
    ]);
  });

  it.each([
    ['no comments', []],
    ['null', null],
    ['no list', body('Hand-off checklist:', '- [ ] a')],
    ['an empty list', body('Apply list:', 'prose')]
  ])('gives nothing for %s', (_name, comments) => {
    expect(parseApplyList(comments)).toEqual([]);
  });
});

describe('byCreated', () => {
  it('orders by the createdAt text', () => {
    expect([{ createdAt: 'b' }, { createdAt: 'a' }].sort(byCreated)).toEqual([
      { createdAt: 'a' },
      { createdAt: 'b' }
    ]);
  });
});

describe('parseJob', () => {
  it.each([
    [
      'a current launchd install',
      'Job: every 10 min · install current',
      {
        line: 'every 10 min · install current',
        minutes: 10,
        live: false,
        host: 'launchd',
        rev: null,
        install: 'current',
        items: ''
      }
    ],
    [
      'a stale launchd install',
      'Job: every 10 min · install out of date (run.sh, interval)',
      {
        line: 'every 10 min · install out of date (run.sh, interval)',
        minutes: 10,
        live: false,
        host: 'launchd',
        rev: null,
        install: 'stale',
        items: 'run.sh, interval'
      }
    ],
    [
      'an unknown launchd install',
      'Job: every 5 min · install unknown',
      {
        line: 'every 5 min · install unknown',
        minutes: 5,
        live: false,
        host: 'launchd',
        rev: null,
        install: 'unknown',
        items: ''
      }
    ],
    [
      'a container image',
      'Job: every 10 min · image sha-9c7a20d',
      {
        line: 'every 10 min · image sha-9c7a20d',
        minutes: 10,
        live: false,
        host: 'container',
        rev: 'sha-9c7a20d',
        install: 'current',
        items: ''
      }
    ],
    [
      'a container image out of date',
      'Job: every 10 min · image sha-9c7a20d out of date (run.sh)',
      {
        line: 'every 10 min · image sha-9c7a20d out of date (run.sh)',
        minutes: 10,
        live: false,
        host: 'container',
        rev: 'sha-9c7a20d',
        install: 'stale',
        items: 'run.sh'
      }
    ],
    [
      'a live container',
      'Job: live · fallback 60 min · image sha-9c7a20d',
      {
        line: 'live · fallback 60 min · image sha-9c7a20d',
        minutes: 60,
        live: true,
        host: 'container',
        rev: 'sha-9c7a20d',
        install: 'current',
        items: ''
      }
    ],
    [
      'a local container build',
      'Job: · image',
      {
        line: '· image',
        minutes: null,
        live: false,
        host: 'container',
        rev: null,
        install: 'current',
        items: ''
      }
    ],
    [
      'a container with an unknown state',
      'Job: · image unknown',
      {
        line: '· image unknown',
        minutes: null,
        live: false,
        host: 'container',
        rev: null,
        install: 'unknown',
        items: ''
      }
    ],
    [
      'an out-of-date list that never closes',
      'Job: · install out of date (run.sh',
      {
        line: '· install out of date (run.sh',
        minutes: null,
        live: false,
        host: 'launchd',
        rev: null,
        install: 'stale',
        items: ''
      }
    ],
    [
      'a line with no host',
      'Job: something else',
      {
        line: 'something else',
        minutes: null,
        live: false,
        host: null,
        rev: null,
        install: 'unknown',
        items: ''
      }
    ]
  ])('reads %s', (_name, text, expected) => {
    expect(parseJob(text)).toEqual({
      effort: null,
      chat: null,
      paused: false,
      ...expected
    });
  });

  it.each([
    [
      'the effort of a live container',
      'Job: live · fallback 60 min · image sha-0123456 · effort $12.50 of $40',
      { spent: 12.5, cap: 40 },
      false
    ],
    [
      'a pause after the effort',
      'Job: live · fallback 60 min · image sha-0123456 · effort $12.50 of $40 · paused',
      { spent: 12.5, cap: 40 },
      true
    ],
    [
      'a pause without an effort',
      'Job: every 10 min · install current · paused',
      null,
      true
    ],
    [
      'an effort of 0 on launchd',
      'Job: every 10 min · install out of date (run.sh) · effort $0.00 of $12.5',
      { spent: 0, cap: 12.5 },
      false
    ]
  ])('reads %s', (_name, text, effort, paused) => {
    const job = parseJob(text);
    expect(job?.effort).toEqual(effort);
    expect(job?.paused).toBe(paused);
  });

  it.each([
    [
      'the chat spend after the effort',
      'Job: every 10 min · image sha-0123456 · effort $1.00 of $40 · chat $4.50 of $30',
      { spent: 4.5, cap: 30 },
      false
    ],
    [
      'the chat spend before a pause',
      'Job: every 10 min · image sha-0123456 · chat $0.00 of $12.5 · paused',
      { spent: 0, cap: 12.5 },
      true
    ],
    ['no chat spend', 'Job: every 10 min · image sha-0123456', null, false]
  ])('reads %s', (_name, text, chat, paused) => {
    const job = parseJob(text);
    expect(job?.chat).toEqual(chat);
    expect(job?.paused).toBe(paused);
  });

  it('leaves rev, install and items as they were with the appended segments', () => {
    const job = parseJob(
      'Job: live · fallback 60 min · image sha-0123456 · effort $12.50 of $40 · paused'
    );
    expect(job).toMatchObject({
      minutes: 60,
      live: true,
      host: 'container',
      rev: 'sha-0123456',
      install: 'current',
      items: ''
    });
    expect(
      parseJob(
        'Job: every 10 min · install out of date (run.sh, interval) · effort $1.00 of $40 · paused'
      )
    ).toMatchObject({
      host: 'launchd',
      install: 'stale',
      items: 'run.sh, interval'
    });
  });

  it.each([
    ['no Job line', 'Attended: idle: x'],
    ['an empty Job line', 'Job:   '],
    ['an empty string', ''],
    ['null', null],
    ['undefined', undefined]
  ])('gives null for %s', (_name, text) => {
    expect(parseJob(text)).toBeNull();
  });
});

describe('parseAttended', () => {
  it.each([
    [
      'running',
      'Attended: running: COD-1 · Next: step 2',
      { verdict: 'running', text: 'COD-1 · Next: step 2' }
    ],
    [
      'run now',
      'Attended: run now: COD-2 answered',
      { verdict: 'run now', text: 'COD-2 answered' }
    ],
    [
      'idle',
      'Attended: idle: waits on review; limit 3/5',
      { verdict: 'idle', text: 'waits on review; limit 3/5' }
    ],
    [
      'a multi-word reason',
      'Attended: run now: COD-4 conflicts with main',
      { verdict: 'run now', text: 'COD-4 conflicts with main' }
    ],
    [
      'a mention tag',
      'Attended: run now: <issue id="x">COD-3</issue> ready',
      { verdict: 'run now', text: 'COD-3 ready' }
    ]
  ])('reads %s', (_name, text, expected) => {
    expect(parseAttended(text)).toEqual(expected);
  });

  it.each([
    ['no Attended line', 'Job: x'],
    ['an unknown verdict', 'Attended: sleeping: zzz'],
    ['a verdict without a colon', 'Attended: idle'],
    ['an empty string', ''],
    ['null', null],
    ['undefined', undefined]
  ])('gives null for %s', (_name, text) => {
    expect(parseAttended(text)).toBeNull();
  });
});

describe('validateQueueView: card details', () => {
  const limit = { used: 1, max: 3 };
  const details = {
    state: 'backlog',
    priority: 3,
    labels: ['agent:review', 'sentry'],
    description: 'Report',
    comment: { by: 'agent', at: '2026-12-26T08:00:00Z', text: 'Planned' },
    parent: { ticket: 'COD-9', title: 'Epic', state: 'started' },
    children: [{ ticket: 'COD-11', title: null, state: 'completed' }],
    blockers: [{ ticket: 'COD-7', state: 'unstarted' }],
    updatedAt: '2026-12-26T09:00:00Z'
  };
  const row = { ticket: 'COD-5', title: 'Five' };

  it('reads the details of a not ready row and the view map', () => {
    const v = validateQueueView({
      limit,
      table: {},
      notReady: [{ ...row, details }],
      details: { 'COD-5': details }
    });
    expect(v?.notReady[0].details).toEqual(details);
    expect(v?.details).toEqual({ 'COD-5': details });
  });

  it('keeps the change date of a not ready row, null when absent or malformed', () => {
    const v = validateQueueView({
      limit,
      table: {},
      notReady: [
        { ...row, changedAt: '2026-12-30T16:00:00Z' },
        { ticket: 'COD-6' },
        { ticket: 'COD-7', changedAt: 5 }
      ]
    });
    expect(v?.notReady.map((r) => r.changedAt)).toEqual([
      '2026-12-30T16:00:00Z',
      null,
      null
    ]);
  });

  it('leaves them out of an older view, with the row and the view intact', () => {
    const v = validateQueueView({ limit, table: {}, notReady: [row] });
    expect(v?.notReady).toHaveLength(1);
    expect(v?.notReady[0].details).toBeNull();
    expect(v).not.toHaveProperty('details');
  });

  it('drops only the fold of a row whose details are malformed', () => {
    for (const bad of ['nope', 7, [], { state: 5 }]) {
      const v = validateQueueView({
        limit,
        table: {},
        notReady: [{ ...row, details: bad }, { ticket: 'COD-6' }],
        details: bad
      });
      expect(v?.notReady.map((r) => r.ticket)).toEqual(['COD-5', 'COD-6']);
      expect(v?.limit).toEqual(limit);
    }
    expect(
      validateQueueView({
        limit,
        table: {},
        notReady: [{ ...row, details: 'nope' }]
      })?.notReady[0].details
    ).toBeNull();
  });

  it('defaults each malformed field alone', () => {
    const v = validateQueueView({
      limit,
      table: {},
      details: {
        'COD-5': {
          state: 5,
          priority: 'high',
          labels: ['a', 3],
          description: { x: 1 },
          comment: { by: 'bot', at: 'x', text: 'y' },
          parent: 'COD-9',
          children: [{ ticket: 'COD-11' }, 'bad'],
          blockers: 'COD-7',
          updatedAt: 9
        },
        'COD-6': 'nope'
      }
    });
    expect(v?.details).toEqual({
      'COD-5': {
        state: null,
        priority: null,
        labels: ['a'],
        description: null,
        comment: null,
        parent: null,
        children: [{ ticket: 'COD-11', title: null, state: null }],
        blockers: [],
        updatedAt: null
      }
    });
  });
});

describe('validateQueueView', () => {
  const limit = { used: 1, max: 3 };

  it('gives a partial view the defaults', () => {
    expect(validateQueueView({ limit, table: {} })).toEqual({
      at: undefined,
      limit,
      session: { state: 'none' },
      sessions: [],
      next: [],
      held: { tickets: [], free: [] },
      parked: [],
      blocked: [],
      renovate: [],
      audit: [],
      requests: [],
      notReady: [],
      tree: [],
      table: { before: [], label: [], after: [] }
    });
  });

  it('reads the live sessions, drops a malformed one alone, and defaults the kind', () => {
    const live = {
      id: 'abc',
      host: 'agent-host',
      kind: 'implement',
      ticket: 'COD-996',
      startedAt: '2026-10-29T10:00:00',
      lastSeen: '2026-10-29T11:00:00',
      state: 'alive'
    };
    expect(
      validateQueueView({
        limit,
        table: {},
        sessions: [live, { host: 'no id' }, 7, { id: 'x' }]
      })?.sessions
    ).toEqual([
      live,
      {
        id: 'x',
        host: null,
        kind: 'attended',
        ticket: null,
        startedAt: null,
        lastSeen: null,
        state: null
      }
    ]);
    expect(
      validateQueueView({ limit, table: {}, sessions: 'nope' })?.sessions
    ).toEqual([]);
  });

  it('reads what a next item waits for, and leaves it out when missing or mistyped', () => {
    const next = validateQueueView({
      limit,
      table: {},
      next: [
        {
          ticket: 'COD-978',
          reason: 'answered',
          waitsFor: { kind: 'session', host: 'agent-host', ticket: 'COD-996' }
        },
        { ticket: 'COD-1', waitsFor: null },
        { ticket: 'COD-2', waitsFor: { kind: 'other' } },
        { ticket: 'COD-3' }
      ]
    })?.next;
    expect(next?.[0]?.waitsFor).toEqual({
      kind: 'session',
      host: 'agent-host',
      ticket: 'COD-996'
    });
    expect(next?.slice(1).map((n) => n.waitsFor)).toEqual([
      undefined,
      undefined,
      undefined
    ]);
  });

  it('reads a blocker wait with its tickets, and a non-array tickets as a wait with none', () => {
    const next = validateQueueView({
      limit,
      table: {},
      next: [
        {
          ticket: 'COD-5',
          reason: 'ready',
          waitsFor: { kind: 'blocker', tickets: ['COD-1023', 'COD-1024'] }
        },
        { ticket: 'COD-6', waitsFor: { kind: 'blocker', tickets: 'COD-1' } }
      ]
    })?.next;
    expect(next?.[0]?.waitsFor).toEqual({
      kind: 'blocker',
      tickets: ['COD-1023', 'COD-1024']
    });
    expect(next?.[1]?.waitsFor).toEqual({ kind: 'blocker', tickets: [] });
  });

  it('reads the tree and drops a malformed node alone', () => {
    const child = {
      ticket: 'COD-2',
      title: 'Child',
      state: 'started',
      label: 'agent:working',
      pr: 12,
      position: 2,
      waiting: false,
      blockers: ['COD-9'],
      gaps: [{ kind: 'two-labels', candidate: false }],
      children: []
    };
    const root = {
      ticket: 'COD-1',
      title: 'Root',
      state: 'started',
      label: null,
      pr: null,
      position: null,
      waiting: false,
      blockers: [],
      gaps: [],
      truncated: true,
      children: [child]
    };
    expect(
      validateQueueView({
        limit,
        table: {},
        tree: [
          root,
          { ticket: 3 },
          { ...root, ticket: 'COD-4', children: [child, { id: 1 }] }
        ]
      })?.tree
    ).toEqual([root, { ...root, ticket: 'COD-4' }]);
  });

  it('defaults what a tree node leaves out', () => {
    expect(
      validateQueueView({ limit, table: {}, tree: [{ ticket: 'COD-1' }] })?.tree
    ).toEqual([
      {
        ticket: 'COD-1',
        title: null,
        state: null,
        label: null,
        pr: null,
        position: null,
        waiting: false,
        blockers: [],
        gaps: [],
        children: []
      }
    ]);
  });

  it('reads a gap as an object, or as a bare kind from an older scheduler', () => {
    const gaps = (value: unknown) =>
      validateQueueView({
        limit,
        table: {},
        tree: [{ ticket: 'COD-1', gaps: value }]
      })?.tree[0]?.gaps;
    expect(
      gaps([
        'two-labels',
        { kind: 'untouched', candidate: true },
        { kind: 'held' }
      ])
    ).toEqual([
      { kind: 'two-labels', candidate: false },
      { kind: 'untouched', candidate: true },
      { kind: 'held', candidate: false }
    ]);
  });

  it('reads a tree node position, null when missing or not a number', () => {
    const positions = (position: unknown) =>
      validateQueueView({
        limit,
        table: {},
        tree: [{ ticket: 'COD-1', position }]
      })?.tree.map((n) => n.position);
    expect(positions(3)).toEqual([3]);
    expect(positions(null)).toEqual([null]);
    expect(positions(undefined)).toEqual([null]);
  });

  it('reads a view without a tree as empty', () => {
    expect(validateQueueView({ limit, table: {} })?.tree).toEqual([]);
    expect(validateQueueView({ limit, table: {}, tree: null })?.tree).toEqual(
      []
    );
  });

  it('reads a candidate gap with its rows, and an older gap without', () => {
    const gap = {
      id: 'COD-5:untouched',
      ticket: 'COD-5',
      kind: 'untouched',
      what: 'Check COD-5',
      fix: 'Look'
    };
    expect(
      validateQueueView({
        limit,
        table: {},
        audit: [
          { ...gap, candidate: true, rows: ['4 | Cutover | Planned'] },
          gap
        ]
      })?.audit
    ).toEqual([
      { ...gap, candidate: true, rows: ['4 | Cutover | Planned'] },
      gap
    ]);
  });

  it('keeps a gap`s since and reads a null or missing one as absent', () => {
    const gap = {
      id: 'COD-1:apply-stopped',
      ticket: 'COD-1',
      kind: 'apply-stopped',
      what: "COD-1's apply list stopped at x: y",
      fix: 'Retry'
    };
    const since = '2026-12-29T12:00:00Z';
    const audit = validateQueueView({
      limit,
      table: {},
      audit: [
        { ...gap, since },
        { ...gap, id: 'b', since: null },
        { ...gap, id: 'c' }
      ]
    })?.audit;
    expect(audit?.map((g) => g.since)).toEqual([since, undefined, undefined]);
  });

  it('reads the audit and drops a malformed gap alone', () => {
    const gap = {
      id: 'COD-5:two-labels',
      ticket: 'COD-5',
      kind: 'two-labels',
      what: 'COD-5 carries two labels',
      fix: 'Keep one'
    };
    expect(
      validateQueueView({ limit, table: {}, audit: [gap, { id: 1 }] })?.audit
    ).toEqual([gap]);
    expect(validateQueueView({ limit, table: {}, audit: null })?.audit).toEqual(
      []
    );
  });

  it('reads requests and drops a malformed one, or malformed items, alone', () => {
    const item = {
      n: 1,
      kind: 'label',
      target: 'COD-918',
      label: 'agent:ready',
      action: 'label COD-918 agent:ready',
      reason: null,
      at: '2026-11-29T08:00:00Z'
    };
    const ok = {
      ticket: 'COD-9',
      title: 'Nine',
      at: '2026-11-29T08:00:00Z',
      why: 'Needs a label',
      items: [item]
    };
    const requests = (r: unknown) =>
      validateQueueView({ limit, table: {}, requests: r })?.requests;
    expect(requests([ok])).toEqual([ok]);
    expect(
      requests([
        ok,
        { ...ok, ticket: 5 },
        { ...ok, items: [{ kind: 'nope', action: 'x' }] },
        {
          ...ok,
          ticket: 'COD-8',
          title: undefined,
          items: [item, { kind: 'do' }]
        }
      ])
    ).toEqual([ok, { ...ok, ticket: 'COD-8', title: null, items: [item] }]);
    // An older view has no n, label or at on its items
    const old = { kind: 'do', action: 'rotate' };
    expect(requests([{ ...ok, items: [old, old] }])).toEqual([
      {
        ...ok,
        items: [
          {
            n: 1,
            kind: 'do',
            target: null,
            label: null,
            action: 'rotate',
            reason: null,
            at: ok.at
          },
          {
            n: 2,
            kind: 'do',
            target: null,
            label: null,
            action: 'rotate',
            reason: null,
            at: ok.at
          }
        ]
      }
    ]);
    expect(requests(null)).toEqual([]);
    expect(validateQueueView({ limit, table: {} })?.requests).toEqual([]);
  });

  it('defaults null members the same way', () => {
    expect(
      validateQueueView({
        limit,
        session: null,
        next: null,
        held: null,
        parked: null,
        table: { before: null, after: null }
      })
    ).toEqual(validateQueueView({ limit, table: {} }));
  });

  it('keeps what a full view carries', () => {
    const view = {
      at: '2026-10-28T10:00:00Z',
      limit,
      session: { state: 'alive', detail: 'polling', lastSeen: 'x' },
      sessions: [
        {
          id: 'abc',
          host: 'agent-host',
          kind: 'implement',
          ticket: 'COD-1',
          startedAt: 'a',
          lastSeen: 'b',
          state: 'alive'
        }
      ],
      next: [
        {
          ticket: 'COD-1',
          reason: 'ready',
          detail: null,
          waitsFor: { kind: 'session', host: 'agent-host', ticket: 'COD-1' }
        }
      ],
      held: {
        tickets: ['COD-2'],
        free: [{ action: 'review', ticket: 'COD-3', pr: 12 }]
      },
      parked: [
        {
          ticket: 'COD-4',
          wait: 'checks',
          pr: 7,
          resolved: false,
          copilot: null,
          copilotAsked: null
        }
      ],
      blocked: [{ ticket: 'COD-8', blockers: ['COD-3', 'COD-9'] }],
      renovate: [
        { pr: 754, title: 'Update vite', state: 'failing', ticket: null }
      ],
      audit: [],
      requests: [],
      notReady: [],
      tree: [],
      table: {
        before: [{ ticket: 'COD-5', kind: 'plan' }],
        label: [{ ticket: 'COD-7', parent: 'COD-1', blockers: [] }],
        after: [
          {
            ticket: 'COD-6',
            kind: 'handoffs',
            items: ['a'],
            held: null,
            approved: false,
            reviewRequired: false,
            reviewPaths: null,
            before: []
          }
        ]
      }
    };
    expect(validateQueueView(view)).toEqual(view);
  });

  it('reads null in every optional field as absent and keeps the other entries', () => {
    const view = validateQueueView({
      at: null,
      limit,
      next: [
        { ticket: 'COD-1', reason: null, detail: null },
        { ticket: 'COD-2', reason: 'ready' }
      ],
      held: {
        tickets: ['COD-3'],
        free: [
          { action: null, ticket: null, pr: null, value: null },
          { action: 'review', ticket: 'COD-4', value: 2 }
        ]
      },
      parked: [
        { ticket: 'COD-5', wait: null, since: null },
        { ticket: 'COD-6', wait: 'ci', since: '2026-10-28T10:00:00Z' }
      ],
      table: {
        before: [
          { ticket: 'COD-7', kind: null },
          { ticket: 'COD-8', kind: 'plan' }
        ],
        after: [
          { ticket: 'COD-9', kind: null, items: null },
          { ticket: 'COD-10', kind: 'handoffs', items: ['a'] }
        ]
      }
    });
    expect(view?.at).toBeUndefined();
    expect(view?.next).toEqual([
      { ticket: 'COD-1', reason: undefined, detail: null },
      { ticket: 'COD-2', reason: 'ready' }
    ]);
    expect(view?.held.tickets).toEqual(['COD-3']);
    expect(view?.held.free).toEqual([
      { action: undefined, ticket: undefined, pr: null, value: undefined },
      { action: 'review', ticket: 'COD-4', value: 2 }
    ]);
    expect(view?.parked).toMatchObject([
      { ticket: 'COD-5', wait: undefined, since: undefined },
      { ticket: 'COD-6', wait: 'ci', since: '2026-10-28T10:00:00Z' }
    ]);
    expect(view?.table.before).toEqual([
      { ticket: 'COD-7', kind: undefined },
      { ticket: 'COD-8', kind: 'plan' }
    ]);
    expect(view?.table.after).toEqual([
      {
        ticket: 'COD-9',
        kind: undefined,
        items: undefined,
        held: null,
        approved: false,
        reviewRequired: false,
        reviewPaths: null,
        before: []
      },
      {
        ticket: 'COD-10',
        kind: 'handoffs',
        items: ['a'],
        held: null,
        approved: false,
        reviewRequired: false,
        reviewPaths: null,
        before: []
      }
    ]);
  });

  it('reads the steps due before the merge, empty on an older view or a mistyped one', () => {
    const view = validateQueueView({
      limit,
      table: {
        after: [
          { ticket: 'COD-1', kind: 'pr', pr: 5 },
          { ticket: 'COD-2', kind: 'pr', pr: 6, before: ['a', 3, 'b'] },
          { ticket: 'COD-3', kind: 'pr', pr: 7, before: 'a' },
          { ticket: 'COD-4', kind: 'pr', pr: 8, before: null }
        ]
      }
    });
    expect(view?.table.after.map((x) => x.before)).toEqual([
      [],
      ['a', 'b'],
      [],
      []
    ]);
  });

  it('reads whether a PR is approved and its protected paths, false and null on an older view or a mistyped one', () => {
    const view = validateQueueView({
      limit,
      table: {
        after: [
          { ticket: 'COD-1', kind: 'pr', pr: 5 },
          {
            ticket: 'COD-2',
            kind: 'pr',
            pr: 6,
            approved: true,
            reviewPaths: ['a.ts', 'b.ts']
          },
          {
            ticket: 'COD-3',
            kind: 'pr',
            pr: 7,
            approved: 'yes',
            reviewPaths: 'a'
          },
          {
            ticket: 'COD-4',
            kind: 'pr',
            pr: 8,
            approved: null,
            reviewPaths: null
          },
          { ticket: 'COD-5', kind: 'pr', pr: 9, reviewPaths: ['a.ts', 3, null] }
        ]
      }
    });
    expect(view?.table.after.map((x) => x.approved)).toEqual([
      false,
      true,
      false,
      false,
      false
    ]);
    expect(view?.table.after.map((x) => x.reviewPaths)).toEqual([
      null,
      ['a.ts', 'b.ts'],
      null,
      null,
      ['a.ts']
    ]);
  });

  it('reads why a PR row is held, null on an older view or a mistyped one', () => {
    const view = validateQueueView({
      limit,
      table: {
        after: [
          { ticket: 'COD-1', kind: 'pr', pr: 5 },
          { ticket: 'COD-2', kind: 'pr', pr: 6, held: 'a hold' },
          { ticket: 'COD-3', kind: 'pr', pr: 7, held: 3 }
        ]
      }
    });
    expect(view?.table.after.map((x) => x.held)).toEqual([
      null,
      'a hold',
      null
    ]);
  });

  it('reads the Copilot state and request of a parked wait, null on an older view', () => {
    const view = validateQueueView({
      limit,
      parked: [
        {
          ticket: 'COD-1',
          wait: 'copilot',
          copilot: 'none',
          copilotAsked: { at: '2026-10-28T10:00:00Z', ok: false, why: 'denied' }
        },
        {
          ticket: 'COD-2',
          wait: 'copilot',
          copilot: null,
          copilotAsked: { at: '2026-10-28T10:00:00Z', ok: true }
        },
        { ticket: 'COD-3', wait: 'ci' },
        { ticket: 'COD-4', wait: 'copilot', copilot: 'bogus', copilotAsked: 3 }
      ],
      table: {}
    });
    expect(view?.parked.map((p) => [p.copilot, p.copilotAsked])).toEqual([
      ['none', { at: '2026-10-28T10:00:00Z', ok: false, why: 'denied' }],
      [null, { at: '2026-10-28T10:00:00Z', ok: true, why: null }],
      [null, null],
      [null, null]
    ]);
  });

  it('keeps when a parked wait resolved, undefined on an older view', () => {
    const view = validateQueueView({
      limit,
      parked: [
        {
          ticket: 'COD-1',
          wait: 'ci',
          resolved: true,
          outcome: 'success',
          resolvedAt: '2026-12-31T11:49:00Z'
        },
        { ticket: 'COD-2', wait: 'ci' }
      ],
      table: {}
    });
    expect(view?.parked.map((p) => p.resolvedAt)).toEqual([
      '2026-12-31T11:49:00Z',
      undefined
    ]);
  });

  it('reads blocked, dropping nothing and defaulting a missing key', () => {
    expect(validateQueueView({ limit, table: {} })?.blocked).toEqual([]);
    expect(
      validateQueueView({
        limit,
        blocked: [{ ticket: 'COD-8', blockers: null }],
        table: {}
      })?.blocked
    ).toEqual([{ ticket: 'COD-8', blockers: [] }]);
  });

  it('reads renovate, dropping what is malformed and defaulting a missing key', () => {
    const renovate = (r: unknown) =>
      validateQueueView({ limit, renovate: r, table: {} })?.renovate;
    expect(
      renovate([
        { pr: 662, title: 'Update zod', state: 'tended', ticket: 'COD-740' },
        { pr: 754, state: 'failing' },
        { pr: 800, title: 'x', state: 'nap' },
        { title: 'no pr', state: 'failing' }
      ])
    ).toEqual([
      { pr: 662, title: 'Update zod', state: 'tended', ticket: 'COD-740' },
      { pr: 754, title: '', state: 'failing', ticket: null }
    ]);
    expect(renovate(undefined)).toEqual([]);
    expect(renovate(null)).toEqual([]);
  });

  it('reads table.label, dropping what is malformed', () => {
    const label = (l: unknown) =>
      validateQueueView({ limit, table: { label: l } })?.table.label;
    expect(
      label([
        { ticket: 'COD-1', parent: 'COD-9', blockers: ['COD-2'] },
        { ticket: 'COD-3', parent: null },
        { parent: 'COD-9' }
      ])
    ).toEqual([
      { ticket: 'COD-1', parent: 'COD-9', blockers: ['COD-2'] },
      { ticket: 'COD-3', parent: null, blockers: [] }
    ]);
    expect(label(undefined)).toEqual([]);
    expect(label(null)).toEqual([]);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'x'],
    ['no limit', { table: {} }],
    ['no table', { limit }]
  ])('gives null for %s', (_name, view) => {
    expect(validateQueueView(view)).toBeNull();
  });
});

describe('queueViewIssues', () => {
  const limit = { used: 1, max: 3 };

  it('is empty for a view that parses', () => {
    expect(queueViewIssues({ limit, table: {} })).toEqual([]);
  });

  it('names a missing field', () => {
    expect(queueViewIssues({ limit })).toEqual([
      { path: 'table', missing: true }
    ]);
  });

  it('names a wrong-typed field by its path', () => {
    expect(
      queueViewIssues({ limit: { used: 'x', max: 3 }, table: {} })
    ).toEqual([{ path: 'limit.used', missing: false }]);
  });

  it('names the view itself when it is not an object', () => {
    expect(queueViewIssues(null)).toEqual([{ path: '', missing: false }]);
  });
});

describe('parseReviewRow', () => {
  const row = {
    id: 3,
    host: 'nuc',
    at: '2026-11-08T10:00:00Z',
    brief: 'Two PRs wait on you',
    actions: [
      {
        ticket: 'COD-1',
        action: 'Merge it',
        why: 'Checks passed',
        evidence: []
      }
    ],
    findings: [
      {
        id: 'stale-pr:COD-2:0a1b2c3d',
        ticket: 'COD-2',
        kind: 'stale PR',
        severity: 'blocks',
        evidence: ['no push in 9 days'],
        fix: 'Rebase it'
      }
    ],
    stale: [{ ticket: 'COD-4', why: 'Untouched for 30 days', evidence: [] }],
    suggestions: [{ ticket: 'COD-5', why: 'Quick win' }],
    cost: 0.42,
    model: 'sonnet'
  };

  it('reads the jsonb through the review schema and keeps the row fields', () => {
    expect(parseReviewRow(row)).toEqual({
      brief: row.brief,
      actions: row.actions,
      findings: row.findings,
      stale: row.stale,
      suggestions: row.suggestions,
      own: null,
      id: 3,
      host: 'nuc',
      at: '2026-11-08T10:00:00Z',
      cost: 0.42,
      model: 'sonnet'
    });
  });

  describe('own', () => {
    const own = {
      since: '2026-11-07T10:00:00Z',
      until: '2026-11-08T10:00:00Z',
      items: [
        {
          at: '2026-11-07T12:00:00Z',
          kind: 'merge',
          ticket: 'COD-1',
          pr: 7,
          title: 'A PR',
          target: null,
          result: 'merged',
          reason: null
        }
      ]
    };

    it('reads the queue own actions', () => {
      expect(parseReviewRow({ ...row, own })?.own).toEqual(own);
    });

    it.each([
      ['null', null],
      ['undefined', undefined],
      ['a value that does not parse', { since: 'x', items: 'no' }]
    ])('reads %s as none and keeps the review', (_name, value) => {
      const parsed = parseReviewRow({ ...row, own: value });
      expect(parsed?.own).toBeNull();
      expect(parsed?.brief).toBe(row.brief);
    });
  });

  it('drops a finding it cannot read and keeps the rest', () => {
    const parsed = parseReviewRow({
      ...row,
      findings: [{ ...row.findings[0], kind: 7 }, row.findings[0]]
    });
    expect(parsed?.findings).toEqual(row.findings);
    expect(parsed?.brief).toBe(row.brief);
    expect(parsed?.actions).toEqual(row.actions);
  });

  it.each([
    ['findings that are not a list', { findings: {} }],
    [
      'an action without a why',
      { actions: [{ ticket: 'COD-1', action: 'x' }] }
    ],
    ['an empty brief', { brief: '' }]
  ])('reads %s as none', (_name, over) => {
    expect(parseReviewRow({ ...row, ...over })).toBeNull();
  });
});

describe('parseDeploy', () => {
  const full = {
    tag: 'sha-b',
    previous: 'sha-a',
    at: '2026-11-19T10:00:00Z',
    by: 'self',
    phase: 'checking',
    reason: null,
    failed: null
  };

  it('keeps the known fields', () => {
    expect(parseDeploy(full)).toEqual(full);
  });

  it('reads a rollback with its reason and the failed tag', () => {
    expect(
      parseDeploy({
        ...full,
        tag: 'sha-a',
        phase: 'rolled-back',
        failed: 'sha-b',
        reason: 'unhealthy'
      })
    ).toMatchObject({
      phase: 'rolled-back',
      failed: 'sha-b',
      reason: 'unhealthy'
    });
  });

  it('reads a field of the wrong type as missing', () => {
    expect(parseDeploy({ ...full, by: 'cron', previous: 3 })).toMatchObject({
      by: null,
      previous: null
    });
  });

  describe('desk', () => {
    const desk = {
      tag: 'sha-d',
      previous: 'sha-c',
      at: '2026-11-19T10:01:00Z',
      phase: 'rolled-back',
      reason: 'unhealthy',
      failed: 'sha-e'
    };

    it('keeps a desk deploy', () => {
      expect(parseDeploy({ ...full, desk })?.desk).toEqual(desk);
    });

    it('reads a record without a desk with none', () => {
      const parsed = parseDeploy(full);
      expect(parsed).toBeDefined();
      expect(parsed?.desk).toBeUndefined();
    });

    it.each([
      ['null', null],
      ['a string', 'sha-d'],
      ['an array', []],
      ['no tag', { ...desk, tag: undefined }],
      ['an unknown phase', { ...desk, phase: 'checking' }]
    ])('reads a malformed desk (%s) as none, keeping the record', (_n, bad) => {
      const parsed = parseDeploy({ ...full, desk: bad });
      expect(parsed).toMatchObject({ tag: 'sha-b', phase: 'checking' });
      expect(parsed?.desk).toBeUndefined();
    });

    it('reads a desk time that is no date as none', () => {
      expect(
        parseDeploy({ ...full, desk: { ...desk, at: 'x' } })?.desk?.at
      ).toBeNull();
    });
  });

  describe('nuc', () => {
    const nuc = {
      sha: 'abc1234',
      main: 'def5678',
      at: '2026-12-29T10:00:00Z',
      phase: 'failed',
      reason: 'migration refused'
    };

    it('keeps the NUC apply', () => {
      expect(parseDeploy({ ...full, nuc })?.nuc).toEqual(nuc);
    });

    it('reads a record without one with none', () => {
      expect(parseDeploy(full)).not.toHaveProperty('nuc');
    });

    it('reads fields of the wrong type as missing and a time that is no date as none', () => {
      expect(
        parseDeploy({ ...full, nuc: { ...nuc, sha: 3, main: '', at: 'x' } })
          ?.nuc
      ).toEqual({ ...nuc, sha: null, main: null, at: null });
    });

    it.each([
      ['null', null],
      ['a string', 'failed'],
      ['an array', []],
      ['no phase', { ...nuc, phase: undefined }]
    ])('reads %s as none, keeping the record', (_n, bad) => {
      const parsed = parseDeploy({ ...full, nuc: bad });
      expect(parsed).toMatchObject({ tag: 'sha-b', phase: 'checking' });
      expect(parsed).not.toHaveProperty('nuc');
    });
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['a string', 'sha-b'],
    ['no tag', { ...full, tag: undefined }],
    ['an unknown phase', { ...full, phase: 'rolling' }],
    ['no time', { ...full, at: undefined }],
    ['a time that is no date', { ...full, at: 'yesterday' }]
  ])('reads %s as undefined', (_name, json) => {
    expect(parseDeploy(json)).toBeUndefined();
  });
});

describe('parseNotify', () => {
  it.each([['urgent'], ['action'], ['all']] as const)(
    'keeps the level %s',
    (level) => {
      expect(parseNotify({ level, muteUntil: null })).toEqual({ level });
    }
  );

  it('keeps a UTC mute, with or without fractions', () => {
    expect(
      parseNotify({ level: 'action', muteUntil: '2026-11-22T20:00:00Z' })
    ).toEqual({ level: 'action', muteUntil: '2026-11-22T20:00:00Z' });
    expect(
      parseNotify({ level: 'all', muteUntil: '2026-11-22T20:00:00.123Z' })
    ).toEqual({ level: 'all', muteUntil: '2026-11-22T20:00:00.123Z' });
  });

  it.each([
    ['an offset time', '2026-11-22T20:00:00+01:00'],
    ['a plain date', '2026-11-22'],
    ['a number', 5],
    ['an empty string', '']
  ])('drops a mute that is %s', (_name, muteUntil) => {
    expect(parseNotify({ level: 'urgent', muteUntil })).toEqual({
      level: 'urgent'
    });
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['a string', 'urgent'],
    ['no level', { muteUntil: null }],
    ['an unknown level', { level: 'loud' }]
  ])('reads %s as undefined', (_name, json) => {
    expect(parseNotify(json)).toBeUndefined();
  });
});

describe('parseWatch', () => {
  const full = {
    pr: 812,
    state: 'open',
    unresolved: 2,
    threads: 1,
    conflicting: false,
    draft: true,
    mergeable: 'MERGEABLE',
    ci: 'SUCCESS',
    copilot: 'requested',
    reviewNeeded: true,
    reviewPaths: ['apps/agent-host/x.sh', 7],
    reviewWhy: "needs Håkan's approval on GitHub (apps/agent-host/x.sh)",
    mergeStateStatus: 'CLEAN',
    at: '2026-11-08T10:00:00Z',
    removedAt: null
  };

  it('keeps the known fields of an entry', () => {
    expect(parseWatch({ 'COD-1': full }).get('COD-1')).toEqual({
      pr: 812,
      state: 'open',
      unresolved: 2,
      threads: 1,
      conflicting: false,
      draft: true,
      mergeable: 'MERGEABLE',
      ci: 'SUCCESS',
      copilot: 'requested',
      reviewNeeded: true,
      reviewPaths: ['apps/agent-host/x.sh'],
      reviewWhy: "needs Håkan's approval on GitHub (apps/agent-host/x.sh)",
      reviewDismissed: false,
      anyApprover: false,
      at: '2026-11-08T10:00:00Z'
    });
  });

  it('keeps reviewDismissed and anyApprover when true', () => {
    expect(
      parseWatch({
        'COD-1': { ...full, reviewDismissed: true, anyApprover: true }
      }).get('COD-1')
    ).toMatchObject({ reviewDismissed: true, anyApprover: true });
  });

  it('reads the fields an older entry lacks as unknown', () => {
    expect(
      parseWatch({ 'COD-1': { pr: 5, state: 'queued' } }).get('COD-1')
    ).toEqual({
      pr: 5,
      state: 'queued',
      unresolved: 0,
      threads: null,
      conflicting: null,
      draft: false,
      mergeable: null,
      ci: null,
      copilot: null,
      reviewNeeded: false,
      reviewPaths: null,
      reviewWhy: null,
      reviewDismissed: false,
      anyApprover: false,
      at: null
    });
  });

  it('reads a field of the wrong type as missing', () => {
    expect(
      parseWatch({
        'COD-1': {
          ...full,
          unresolved: 'x',
          threads: '1',
          conflicting: 'no',
          draft: 'yes',
          mergeable: 'MAYBE',
          ci: 3,
          copilot: 'maybe',
          reviewNeeded: 'yes',
          reviewPaths: 'a.ts',
          reviewWhy: 7,
          reviewDismissed: 'yes',
          anyApprover: 1,
          at: 7
        }
      }).get('COD-1')
    ).toEqual({
      pr: 812,
      state: 'open',
      unresolved: 0,
      threads: null,
      conflicting: null,
      draft: false,
      mergeable: null,
      ci: null,
      copilot: null,
      reviewNeeded: false,
      reviewPaths: null,
      reviewWhy: null,
      reviewDismissed: false,
      anyApprover: false,
      at: null
    });
  });

  it('drops an entry without a PR number or a known state, alone', () => {
    const watch = parseWatch({
      'COD-1': { ...full, pr: '812' },
      'COD-2': { ...full, state: 'merging' },
      'COD-3': 'open',
      'COD-4': null,
      'COD-5': [full],
      'COD-6': full
    });
    expect([...watch.keys()]).toEqual(['COD-6']);
  });

  it.each([
    ['null', null],
    ['a string', 'x'],
    ['a number', 3],
    ['an array', [full]],
    ['undefined', undefined]
  ])('is empty for %s', (_name, input) => {
    expect(parseWatch(input).size).toBe(0);
  });

  describe('live', () => {
    const target = {
      target: 'cdwr-cms',
      kind: 'fly',
      sha: 'abc1234',
      state: 'live',
      reason: 'released',
      run: 'https://github.com/o/r/actions/runs/1'
    };
    const live = {
      at: '2026-12-15T10:00:00Z',
      done: false,
      targets: [target]
    };
    const read = (l: unknown) =>
      parseWatch({ 'COD-1': { ...full, state: 'merged', live: l } }).get(
        'COD-1'
      );

    it('keeps the targets of a live', () => {
      expect(read(live)?.live).toEqual(live);
    });

    it('leaves live out of an entry without one', () => {
      expect(read(undefined)).not.toHaveProperty('live');
    });

    it('drops a target without a name or a known state, alone', () => {
      expect(
        read({
          ...live,
          targets: [
            { ...target, target: '' },
            { ...target, target: 7 },
            { ...target, state: 'rolling' },
            'x',
            null,
            { ...target, target: 'cdwr-desk', state: 'not affected' }
          ]
        })?.live?.targets.map((t) => [t.target, t.state])
      ).toEqual([['cdwr-desk', 'not affected']]);
    });

    it('reads a field of the wrong type as missing and keeps only a GitHub run', () => {
      expect(
        read({
          ...live,
          done: 'yes',
          targets: [
            {
              ...target,
              sha: 3,
              reason: 4,
              kind: 'x',
              run: 'http://github.com/x'
            },
            { ...target, target: 'b', run: 'https://example.com/x' }
          ]
        })?.live
      ).toEqual({
        at: live.at,
        done: false,
        targets: [
          { ...target, sha: null, reason: null, kind: 'fly', run: null },
          { ...target, target: 'b', run: null }
        ]
      });
    });

    it.each([
      ['a string', 'x'],
      ['an array', [live]],
      ['no time', { ...live, at: undefined }],
      ['a time that is no date', { ...live, at: 'yesterday' }],
      ['no targets list', { ...live, targets: 'x' }],
      ['no valid target', { ...live, targets: [{ target: 'a' }] }]
    ])('reads %s as undefined without breaking the entry', (_name, l) => {
      const entry = read(l);
      expect(entry?.pr).toBe(812);
      expect(entry).not.toHaveProperty('live');
    });
  });

  describe('apply', () => {
    const item = {
      spec: 'supabase-migration a.sql',
      kind: 'supabase-migration',
      args: ['a.sql'],
      afterDeploy: false,
      status: 'refused',
      outcome: 'ERROR: must be owner'
    };
    const apply = {
      commentId: 'c1',
      sha: 'abc1234',
      items: [item],
      invalid: null,
      done: false,
      stoppedAt: '2026-12-29T12:00:00Z'
    };
    const read = (a: unknown) =>
      parseWatch({ 'COD-1': { ...full, state: 'merged', apply: a } }).get(
        'COD-1'
      );

    it('keeps what the desk reads of an apply list', () => {
      expect(read(apply)?.apply).toEqual({
        done: false,
        invalid: null,
        stoppedAt: '2026-12-29T12:00:00Z',
        items: [
          {
            spec: 'supabase-migration a.sql',
            status: 'refused',
            outcome: 'ERROR: must be owner'
          }
        ]
      });
    });

    it('reads an invalid list with its reason', () => {
      expect(
        read({ ...apply, items: [], invalid: 'unknown kind x' })?.apply
      ).toMatchObject({ invalid: 'unknown kind x', items: [] });
    });

    it('drops an item without a spec or a known status, alone', () => {
      expect(
        read({
          ...apply,
          items: [
            { ...item, spec: 3 },
            { ...item, status: 'rolling' },
            'x',
            { ...item, status: 'pending', outcome: 4 }
          ]
        })?.apply?.items
      ).toEqual([
        { spec: 'supabase-migration a.sql', status: 'pending', outcome: null }
      ]);
    });

    it('reads a stop time that is no date as none', () => {
      expect(read({ ...apply, stoppedAt: 'x' })?.apply?.stoppedAt).toBeNull();
    });

    it.each([
      ['undefined', undefined],
      ['a string', 'x'],
      ['an array', [apply]],
      ['no items list', { ...apply, items: 'x' }]
    ])('reads %s as undefined without breaking the entry', (_name, a) => {
      const entry = read(a);
      expect(entry?.pr).toBe(812);
      expect(entry).not.toHaveProperty('apply');
    });
  });

  describe('autoMerge', () => {
    const read = (a: unknown) =>
      parseWatch({ 'COD-1': { ...full, autoMerge: a } }).get('COD-1');

    it('reads a PR the merge queue dropped and the watch gave up on', () => {
      expect(
        read({
          tries: 2,
          removed: { at: '2026-12-29T12:00:00Z', reason: 'checks failed' },
          held: 'merge queue refused twice'
        })?.mergeQueue
      ).toEqual({
        reason: 'checks failed',
        at: '2026-12-29T12:00:00Z',
        held: 'merge queue refused twice'
      });
    });

    it("dates a held drop by the entry's removedAt, not the retry's", () => {
      const entry = parseWatch({
        'COD-1': {
          ...full,
          removedAt: '2026-12-29T14:00:00Z',
          autoMerge: {
            tries: 2,
            removed: { at: '2026-12-29T12:00:00Z', reason: 'checks failed' },
            held: 'merge queue refused twice'
          }
        }
      }).get('COD-1');
      expect(entry?.mergeQueue?.at).toBe('2026-12-29T14:00:00Z');
    });

    it('dates a retry by its removal', () => {
      const entry = parseWatch({
        'COD-1': {
          ...full,
          removedAt: '2026-12-29T14:00:00Z',
          autoMerge: {
            tries: 1,
            removed: { at: '2026-12-29T12:00:00Z', reason: 'checks failed' }
          }
        }
      }).get('COD-1');
      expect(entry?.mergeQueue?.at).toBe('2026-12-29T12:00:00Z');
    });

    it('reads a hold without a removal by its words', () => {
      expect(
        read({ held: 'merge queue refused: ruleset' })?.mergeQueue
      ).toEqual({
        reason: 'merge queue refused: ruleset',
        at: null,
        held: 'merge queue refused: ruleset'
      });
    });

    it('reads a retry still on as not held', () => {
      expect(
        read({ removed: { reason: 'checks failed' } })?.mergeQueue
      ).toEqual({ reason: 'checks failed', at: null, held: null });
    });

    it.each([
      ['undefined', undefined],
      ['a string', 'x'],
      ['a plain enqueue', { tries: 1, at: '2026-12-29T12:00:00Z' }],
      ['another hold', { held: 'PR is a draft' }]
    ])('leaves mergeQueue out for %s', (_name, a) => {
      expect(read(a)).not.toHaveProperty('mergeQueue');
    });
  });
});

describe('parseDevlogNext', () => {
  it.each([
    [
      'done',
      {
        state: 'done',
        next: '2026-11-27',
        hour: 6,
        text: 'done, next in 5 day(s)'
      }
    ],
    ['due', { state: 'due', next: '2026-11-22', hour: 0, text: 'due' }],
    [
      'early',
      { state: 'early', next: '2026-11-22', hour: 23, text: 'not before 23:00' }
    ],
    ['off', { state: 'off', next: null, hour: 6, text: 'off' }],
    [
      'the last hour of the day',
      { state: 'early', next: '2026-11-22', hour: 23, text: 'not before 23:00' }
    ]
  ])('reads %s', (_name, value) => {
    expect(parseDevlogNext(value)).toEqual(value);
  });

  it.each([
    ['null', null],
    ['a string', 'due'],
    ['an array', []],
    [
      'an unknown state',
      { state: 'soon', next: '2026-11-22', hour: 6, text: 'x' }
    ],
    ['a malformed date', { state: 'due', next: '22/11', hour: 6, text: 'x' }],
    ['a missing date', { state: 'due', hour: 6, text: 'x' }],
    [
      'a done without a date',
      { state: 'done', next: null, hour: 6, text: 'x' }
    ],
    ['a due without a date', { state: 'due', next: null, hour: 6, text: 'x' }],
    [
      'a negative hour',
      { state: 'due', next: '2026-11-22', hour: -1, text: 'x' }
    ],
    [
      'an hour past the day',
      { state: 'due', next: '2026-11-22', hour: 25, text: 'x' }
    ],
    [
      'a fractional hour',
      { state: 'due', next: '2026-11-22', hour: 6.5, text: 'x' }
    ],
    [
      'a string hour',
      { state: 'due', next: '2026-11-22', hour: '6', text: 'x' }
    ],
    ['a missing text', { state: 'due', next: '2026-11-22', hour: 6 }]
  ])('gives null for %s', (_name, value) => {
    expect(parseDevlogNext(value)).toBeNull();
  });
});

describe('parseDevlogLast', () => {
  it('reads the date and the outcome', () => {
    expect(parseDevlogLast('2026-11-13 · nothing this week')).toEqual({
      date: '2026-11-13',
      text: 'nothing this week'
    });
  });

  it.each([
    ['empty', ''],
    ['null', null],
    ['no separator', '2026-11-13 nothing'],
    ['a malformed date', '13/11 · nothing'],
    ['no outcome', '2026-11-13 · ']
  ])('gives null for %s', (_name, line) => {
    expect(parseDevlogLast(line)).toBeNull();
  });
});

describe('parseSuggestNext', () => {
  it.each([
    [
      'a due with the room it has',
      {
        state: 'due',
        next: '2026-11-22',
        hour: 6,
        open: 3,
        cards: 2,
        lanes: null,
        text: 'due (open 3)'
      }
    ],
    [
      'a due with its lanes',
      {
        state: 'due',
        next: '2026-11-22',
        hour: 6,
        open: 7,
        cards: 8,
        lanes: [
          { lane: 'desk', open: 0, quota: 5 },
          { lane: 'admin', open: 2, quota: 5 },
          { lane: 'site', open: 5, quota: 5 },
          { lane: 'code', open: 0, quota: 0 }
        ],
        text: 'due (want desk:5,admin:3,site:0,code:0; open desk:0,admin:2,site:5,code:5)'
      }
    ],
    [
      'a done without a read',
      {
        state: 'done',
        next: '2026-11-23',
        hour: 6,
        open: null,
        cards: null,
        lanes: null,
        text: 'done today'
      }
    ],
    [
      'a skipped day',
      {
        state: 'skipped',
        next: '2026-11-23',
        hour: 6,
        open: 20,
        cards: 0,
        lanes: [
          { lane: 'desk', open: 5, quota: 5 },
          { lane: 'admin', open: 5, quota: 5 },
          { lane: 'site', open: 5, quota: 5 },
          { lane: 'code', open: 5, quota: 5 }
        ],
        text: 'skipped, every lane full (open desk:5,admin:5,site:5,code:5)'
      }
    ],
    [
      'early',
      {
        state: 'early',
        next: '2026-11-22',
        hour: 23,
        open: null,
        cards: null,
        lanes: null,
        text: 'not before 23:00'
      }
    ],
    [
      'unavailable',
      {
        state: 'unavailable',
        next: '2026-11-22',
        hour: 6,
        open: null,
        cards: null,
        lanes: null,
        text: 'unavailable, Linear did not answer'
      }
    ],
    [
      'off',
      {
        state: 'off',
        next: null,
        hour: 6,
        open: null,
        cards: null,
        lanes: null,
        text: 'off'
      }
    ]
  ])('reads %s', (_name, value) => {
    expect(parseSuggestNext(value)).toEqual(value);
  });

  it('reads a row from before the lanes as having none', () => {
    expect(
      parseSuggestNext({
        state: 'due',
        next: '2026-11-22',
        hour: 6,
        open: 3,
        cards: 2,
        text: 'due (open 3)'
      })
    ).toEqual({
      state: 'due',
      next: '2026-11-22',
      hour: 6,
      open: 3,
      cards: 2,
      lanes: null,
      text: 'due (open 3)'
    });
  });

  const ok = {
    state: 'due',
    next: '2026-11-22',
    hour: 6,
    open: null,
    cards: null,
    text: 'due'
  };

  it.each([
    ['null', null],
    ['a string', 'due'],
    ['an array', []],
    ['an unknown state', { ...ok, state: 'soon' }],
    ['a malformed date', { ...ok, next: '22/11' }],
    ['a due without a date', { ...ok, next: null }],
    ['a negative hour', { ...ok, hour: -1 }],
    ['an hour past the day', { ...ok, hour: 25 }],
    ['a string hour', { ...ok, hour: '6' }],
    ['an open count without cards', { ...ok, open: 2 }],
    ['cards without an open count', { ...ok, cards: 3 }],
    ['a fractional open count', { ...ok, open: 2.5, cards: 3 }],
    ['a negative cards count', { ...ok, open: 9, cards: -1 }],
    ['a string open count', { ...ok, open: '2', cards: 3 }],
    [
      'a missing open count',
      { state: 'due', next: '2026-11-22', hour: 6, cards: null, text: 'due' }
    ],
    ['a missing text', { ...ok, text: undefined }],
    [
      'lanes without a read',
      { ...ok, lanes: [{ lane: 'desk', open: 0, quota: 5 }] }
    ],
    [
      'an unknown lane',
      { ...ok, open: 1, cards: 1, lanes: [{ lane: 'cms', open: 1, quota: 5 }] }
    ],
    [
      'a negative lane count',
      {
        ...ok,
        open: 1,
        cards: 1,
        lanes: [{ lane: 'desk', open: -1, quota: 5 }]
      }
    ],
    [
      'a lane without a quota',
      { ...ok, open: 1, cards: 1, lanes: [{ lane: 'desk', open: 1 }] }
    ],
    ['lanes that are not a list', { ...ok, open: 1, cards: 1, lanes: 'desk' }]
  ])('gives null for %s', (_name, value) => {
    expect(parseSuggestNext(value)).toBeNull();
  });
});
