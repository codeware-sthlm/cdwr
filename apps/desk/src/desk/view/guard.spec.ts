import { describe, expect, it } from 'vitest';

import { type Model, model } from '../model';
import { validateQueueView } from '../parsers';

import { filled } from './fixtures';
import {
  capabilityView,
  deskHolds,
  evidenceLines,
  fileHolds,
  globError,
  guardAreaPane,
  guardKey,
  hasEvents,
  kernelHolds,
  levelOf,
  openSuggestions,
  reasonError,
  recordLine,
  recordOf
} from './guard';

describe('the area record', () => {
  const row = { ...recordOf([], 'cms'), merged: 5, self_merged: 3 };

  it('reads zeros for an area the view has no row for', () => {
    const r = recordOf([row], 'desk');
    expect(r.area).toBe('desk');
    expect(hasEvents(r)).toBe(false);
    expect(recordLine(r)).toBe('no agent PRs in 30 days');
    expect(recordOf(undefined, 'cms').merged).toBe(0);
    expect(recordOf([row], 'cms')).toBe(row);
  });

  it('lists the non-zero counts in one line', () => {
    expect(recordLine(row)).toBe('5 merged (3 on its own)');
    expect(
      recordLine({
        ...row,
        self_merged: 0,
        reverts: 1,
        health_failed: 2,
        sentry: 1,
        drops: 3,
        copilot: 2,
        reopened: 1,
        cancelled: 4
      })
    ).toBe(
      '5 merged · 1 revert · 2 failed health checks · 1 Sentry notice · 3 drops · 2 Copilot threads · 1 reopened · 4 cancelled'
    );
  });

  it('counts an event without a merge', () => {
    const r = { ...recordOf([], 'other'), reopened: 1 };
    expect(hasEvents(r)).toBe(true);
    expect(recordLine(r)).toBe('1 reopened');
  });
});

describe('guardAreaPane', () => {
  const NOW = new Date('2026-10-29T12:00:00Z');
  const withRows = (rows: Partial<NonNullable<Model['guardRows']>>): Model => {
    const s = filled();
    s.data.guard = {
      holds: [],
      areas: [],
      record: [],
      suggestions: [],
      ...rows
    };
    return model(s, NOW, null);
  };

  it('is null for an area the page does not list', () => {
    expect(guardAreaPane(withRows({}), 'nowhere')).toBeNull();
    expect(guardAreaPane(withRows({}), 'other')).toBeNull();
  });

  it('reads the level, the record and the open suggestions of an area', () => {
    const m = withRows({
      areas: [
        {
          area: 'cms',
          level: 'hold',
          actor: 'desk',
          at: '2026-10-01T00:00:00Z'
        }
      ],
      suggestions: [
        {
          id: 3,
          at: '2026-10-20T00:00:00Z',
          area: 'cms',
          level: 'self-merge',
          evidence: {},
          declined_at: null,
          accepted_at: null,
          actor: null
        },
        {
          id: 4,
          at: '2026-10-20T00:00:00Z',
          area: 'desk',
          level: 'hold',
          evidence: {},
          declined_at: null,
          accepted_at: null,
          actor: null
        }
      ]
    });
    const p = guardAreaPane(m, 'cms');
    expect(p?.level).toBe('hold');
    expect(p?.suggestions.map((x) => x.id)).toEqual([3]);
    expect(p?.hasRecord).toBe(false);
    expect(p?.record.area).toBe('cms');
    expect(guardAreaPane(m, 'desk')?.level).toBe('self-merge');
  });
});

describe('openSuggestions', () => {
  const s = (id: number, at: string, over = {}) => ({
    id,
    at,
    area: 'cms',
    level: 'hold',
    evidence: {},
    declined_at: null,
    accepted_at: null,
    actor: null,
    ...over
  });

  it('keeps the open ones, oldest first', () => {
    const rows = [
      s(2, '2026-12-02T00:00:00Z', { area: 'desk' }),
      s(1, '2026-12-01T00:00:00Z')
    ];
    expect(openSuggestions(rows, []).map((x) => x.id)).toEqual([1, 2]);
    expect(openSuggestions(undefined, undefined)).toEqual([]);
  });

  it('drops a declined one', () => {
    const rows = [
      s(1, '2026-12-01T00:00:00Z', {
        declined_at: '2026-12-02T00:00:00Z',
        actor: 'desk'
      })
    ];
    expect(openSuggestions(rows, [])).toEqual([]);
  });

  it('drops one the area answered: a level set on it after the suggestion', () => {
    const rows = [s(1, '2026-12-01T00:00:00Z')];
    const at = (iso: string, level: string) => [
      { area: 'cms', level, actor: 'desk', at: iso }
    ];
    // Accepted, or set back to the other level since: answered either way
    expect(openSuggestions(rows, at('2026-12-02T00:00:00Z', 'hold'))).toEqual(
      []
    );
    expect(
      openSuggestions(rows, at('2026-12-03T00:00:00Z', 'self-merge'))
    ).toEqual([]);
    // Set before the suggestion to another level, or on another area: still open
    expect(
      openSuggestions(rows, at('2026-11-30T00:00:00Z', 'self-merge'))
    ).toHaveLength(1);
    expect(
      openSuggestions(rows, [
        { area: 'desk', level: 'hold', actor: 'desk', at: '2026-12-02' }
      ])
    ).toHaveLength(1);
  });

  it('drops one for the level the area is already at', () => {
    // No row reads as self-merge
    expect(
      openSuggestions(
        [s(1, '2026-12-01T00:00:00Z', { level: 'self-merge' })],
        []
      )
    ).toEqual([]);
    expect(
      openSuggestions(
        [s(1, '2026-12-01T00:00:00Z')],
        [{ area: 'cms', level: 'hold', actor: 'desk', at: '2026-11-30' }]
      )
    ).toEqual([]);
  });
});

describe('evidenceLines', () => {
  it('reads a text, a list of texts, and an object of texts and numbers', () => {
    expect(evidenceLines('12 merged, no revert')).toEqual([
      '12 merged, no revert'
    ]);
    expect(evidenceLines(['a', 1, 'b', ''])).toEqual(['a', 'b']);
    expect(evidenceLines({ merged: 12, reverts: 0, why: 'clean' })).toEqual([
      'merged: 12',
      'reverts: 0',
      'why: clean'
    ]);
  });

  it('leaves out what it does not know', () => {
    expect(evidenceLines(null)).toEqual([]);
    expect(evidenceLines(3)).toEqual([]);
    expect(evidenceLines('')).toEqual([]);
    expect(evidenceLines({ nested: { a: 1 }, list: [1], flag: true })).toEqual(
      []
    );
  });
});

describe('globError', () => {
  it('takes the globs the scheduler takes', () => {
    for (const glob of ['apps/cms/**', '.claude/**', '*.md', 'a?b/c@d+e-f'])
      expect(globError(glob)).toBeNull();
  });

  it('refuses an empty, over-long or malformed glob', () => {
    expect(globError('')).toMatch(/Enter a glob/);
    expect(globError('a'.repeat(201))).toMatch(/at most 200/);
    expect(globError('a'.repeat(200))).toBeNull();
    for (const glob of ['/abs', 'a b', 'a\\b', 'a/[x]', 'a;b', '$HOME/x'])
      expect(globError(glob)).not.toBeNull();
  });
});

describe('reasonError', () => {
  it('takes a trimmed reason of 1 to 200 characters', () => {
    expect(reasonError('why')).toBeNull();
    expect(reasonError(`  ${'a'.repeat(200)}  `)).toBeNull();
  });

  it('refuses an empty, over-long or control-character reason', () => {
    expect(reasonError('   ')).toMatch(/Give a reason/);
    expect(reasonError('a'.repeat(201))).toMatch(/at most 200/);
    expect(reasonError('a\nb')).toMatch(/control/);
    expect(reasonError('a\u007fb')).toMatch(/control/);
  });
});

describe('guard rows', () => {
  it('keys a request by its op and target', () => {
    expect(guardKey('hold-add')).toBe('hold-add');
    expect(guardKey('area', 'cms')).toBe('area cms');
  });

  it('defaults an area with no row to self-merge', () => {
    const rows = [{ area: 'cms', level: 'hold', actor: 'desk', at: '' }];
    expect(levelOf(rows, 'cms')).toBe('hold');
    expect(levelOf(rows, 'desk')).toBe('self-merge');
    expect(levelOf(undefined, 'cms')).toBe('self-merge');
  });

  it('splits the kernel rules from the file holds, and sorts the desk holds', () => {
    const holds = [
      { glob: 'a', reason: 'kernel: x', kernel: true },
      { glob: 'b', reason: 'y', kernel: false }
    ];
    expect(kernelHolds(holds).map((h) => h.glob)).toEqual(['a']);
    expect(fileHolds(holds).map((h) => h.glob)).toEqual(['b']);
    expect(
      deskHolds([
        { glob: 'z', reason: '', actor: '', at: '' },
        { glob: 'm', reason: '', actor: '', at: '' }
      ]).map((h) => h.glob)
    ).toEqual(['m', 'z']);
  });
});

describe('capabilityView', () => {
  it('groups what is granted by source, with the credential where it is known', () => {
    const v = capabilityView({
      unreadable: ['.mcp.json'],
      allow: { '.claude/settings.json': ['Bash(ls)'] },
      tools: {
        '.claude/agents/a.md': { present: true, list: ['Read'] },
        '.claude/agents/b.md': { present: false, list: null }
      },
      dockerfile: { 'apps/agent-host/Dockerfile': 'agent' },
      workflows: {
        '.github/workflows/x.yml': {
          top: null,
          jobs: { build: { contents: 'write' } },
          prt: true
        }
      },
      other: { '.claude/settings.json': { env: '{}' } }
    });
    expect(v.unreadable).toEqual(['.mcp.json']);
    expect(v.groups.map((g) => g.source)).toEqual([
      '.claude/agents/a.md',
      '.claude/agents/b.md',
      '.claude/settings.json',
      '.github/workflows/x.yml',
      'apps/agent-host/Dockerfile'
    ]);
    expect(v.groups[1].lines[0].items).toEqual(['all tools']);
    // The compare-only hashes are not shown
    expect(v.groups[2].lines).toEqual([
      { label: 'Allowed tools', items: ['Bash(ls)'] }
    ]);
    const wf = v.groups[3].lines;
    expect(wf.map((l) => l.label)).toEqual([
      'Permissions',
      'Job build',
      'Trigger'
    ]);
    expect(wf.every((l) => l.credential === 'GITHUB_TOKEN')).toBe(true);
    expect(wf[1].items).toEqual(['contents write']);
    expect(v.groups[4].lines[0]).toEqual({
      label: 'Container user',
      items: ['agent'],
      credential: 'the container'
    });
  });

  it('reads sections of a shape it does not know as nothing', () => {
    expect(
      capabilityView({ allow: 3, mcp: [], workflows: { x: 'y' }, claude: null })
        .groups.length
    ).toBe(1);
    expect(capabilityView({}).groups).toEqual([]);
  });
});

describe('the guard of a queue view', () => {
  const limit = { used: 1, max: 5 };

  it('is left out of a view without one, or with one that is not an object', () => {
    const bare = validateQueueView({ limit, table: {} });
    const bad = validateQueueView({ limit, table: {}, guard: 'x' });
    expect(bare).not.toHaveProperty('guard');
    expect(bad).not.toHaveProperty('guard');
  });

  it('keeps what parses and drops a malformed entry alone', () => {
    const g = validateQueueView({
      limit,
      table: {},
      guard: {
        at: '2026-12-02T18:00:00Z',
        holds: [
          { glob: 'a', reason: 'kernel: x', kernel: true },
          { glob: 'b', reason: 'y' },
          { reason: 'no glob' }
        ],
        areas: [{ area: 'cms', globs: ['apps/cms/**'] }, { area: 3 }],
        config: null,
        configError: 'the guard config was not read',
        capabilities: null,
        held: [
          {
            ticket: 'COD-1',
            pr: 12,
            title: 'T',
            at: 'x',
            reason: 'r',
            widened: ['w', 1]
          },
          { pr: 1 }
        ]
      }
    })?.guard;
    expect(g?.holds).toEqual([
      { glob: 'a', reason: 'kernel: x', kernel: true },
      { glob: 'b', reason: 'y', kernel: false }
    ]);
    expect(g?.areas).toEqual([{ area: 'cms', globs: ['apps/cms/**'] }]);
    expect(g?.configError).toBe('the guard config was not read');
    expect(g?.capabilities).toBeNull();
    expect(g?.held).toEqual([
      {
        ticket: 'COD-1',
        pr: 12,
        title: 'T',
        at: 'x',
        reason: 'r',
        widened: ['w']
      }
    ]);
  });
});
