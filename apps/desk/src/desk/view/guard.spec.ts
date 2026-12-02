import { describe, expect, it } from 'vitest';

import { validateQueueView } from '../parsers';

import {
  capabilityView,
  deskHolds,
  fileHolds,
  globError,
  guardKey,
  kernelHolds,
  levelOf,
  reasonError
} from './guard';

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
