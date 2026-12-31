import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { STRUCK_PATTERN } from '@codeware/shared/util/agent-review';

import { requireTools } from '../../testing/require-tools';

const DIR = fileURLToPath(new URL('../../../agent-queue', import.meta.url));

// No skip when jq is missing: this spec covers the merge rule
requireTools('jq');

// Runs `expr` against `input` through the real jq with the guard module included
const run = (expr: string, input: unknown = null): unknown => {
  const res = spawnSync('jq', ['-c', '-L', DIR, `include "guard"; ${expr}`], {
    input: JSON.stringify(input),
    encoding: 'utf8'
  });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(res.stderr);
  return JSON.parse(res.stdout);
};

const PR = 'https://github.com/codeware-sthlm/cdwr/pull';

const APP_ID = 'bbbb4a33-e052-486e-8e0f-d3abb5c5c841';
const PERSON_ID = 'c467d1e2-0000-4000-8000-000000000001';

describe('hold list', () => {
  const HOLD_TEXT = readFileSync(`${DIR}/hold-paths.txt`, 'utf8');
  type Hold = { glob: string; reason: string };
  const holds = run('hold_globs', HOLD_TEXT) as Hold[];
  // Paths of the files in `files` that `globs` hold, through hold_matches
  const matches = (files: string[], globs: Hold[]) =>
    run(
      `hold_matches(${JSON.stringify(files)}; ${JSON.stringify(globs)})`
    ) as Array<{ path: string; glob: string; reason: string }>;
  const held = (path: string, glob: string) =>
    matches([path], [{ glob, reason: '' }]).length === 1;

  describe('hold_globs', () => {
    it('parses the real hold-paths.txt into 37 globs with reasons', () => {
      expect(holds).toHaveLength(37);
      expect(holds[0]).toEqual({
        glob: 'apps/cms/src/migrations/**',
        reason: 'one-way on tenant data'
      });
      expect(holds.at(-1)).toEqual({
        glob: '.mcp.json',
        reason: 'kernel: the MCP servers every session runs'
      });
      expect(holds.every((h) => h.reason !== '')).toBe(true);
    });

    it('skips comments and blank lines, and takes a glob without a reason', () => {
      expect(
        run('hold_globs', '# c\n\n  a/**  # why  \n   # indented\nb.txt\n')
      ).toEqual([
        { glob: 'a/**', reason: 'why' },
        { glob: 'b.txt', reason: '' }
      ]);
    });

    it('fails on a line it cannot read, so no hold is dropped unseen', () => {
      expect(() =>
        run('hold_globs', 'a/**  # fine\nb/** one-way, no hash\n')
      ).toThrow(/unreadable line: b\/\*\* one-way, no hash/);
    });

    it.each([
      'kernel,ruleset: x',
      'ruleset, kernel: x',
      'Kernel: x',
      'kernel ruleset: x'
    ])('fails on a misspelt mark: %s', (reason) => {
      expect(() => run('hold_globs', `a/**  # ${reason}\n`)).toThrow(
        /unreadable mark: a\/\*\*/
      );
    });

    it('takes a reason that only mentions the kernel later', () => {
      expect(run('hold_globs', 'a/**  # the kernel: no\n')).toEqual([
        { glob: 'a/**', reason: 'the kernel: no' }
      ]);
    });
  });

  describe('hold_matches', () => {
    it.each(holds.map((h) => [h.glob]))('%s holds a path under it', (glob) => {
      const sample = glob.endsWith('/**') ? `${glob.slice(0, -2)}a/b.ts` : glob;
      expect(held(sample, glob)).toBe(true);
    });

    it.each([
      'apps/cms/src/migrations.ts',
      'libs/shared/util/csp-extra/x.ts',
      'tools/cdwr/agent-queue.md',
      'apps/agent-hostx/a.ts'
    ])('%s is held by none of the real globs', (path) => {
      expect(matches([path], holds)).toEqual([]);
    });

    it.each([
      'tools/cdwr/agent-queue/run.sh',
      'tools/cdwr/agent-queue/watch.jq',
      '.claude/skills/work-queue/SKILL.md',
      '.claude/agents/implementer.md'
    ])('%s is not held: only the kernel of the queue is', (path) => {
      expect(matches([path], holds)).toEqual([]);
    });

    it.each([
      'tools/cdwr/agent-queue/guard.jq',
      '.claude/settings.json',
      '.claude/settings.local.json',
      '.github/workflows/ci.yml',
      'tools/cdwr/agent-queue/supabase/migrations/20260101000000_x.sql'
    ])('%s is held', (path) => {
      expect(matches([path], holds)).toHaveLength(1);
    });

    it('carries the glob and reason of the match, in path order', () => {
      expect(
        matches(
          ['libs/shared/util/csp/x.ts', 'apps/cms/src/migrations/y.ts'],
          holds
        )
      ).toEqual([
        {
          path: 'apps/cms/src/migrations/y.ts',
          glob: 'apps/cms/src/migrations/**',
          reason: 'one-way on tenant data'
        },
        {
          path: 'libs/shared/util/csp/x.ts',
          glob: 'libs/shared/util/csp/**',
          reason: 'the cms CSP'
        }
      ]);
    });

    it('`*` does not cross a slash', () => {
      expect(held('a/b.ts', 'a/*.ts')).toBe(true);
      expect(held('a/b/c.ts', 'a/*.ts')).toBe(false);
    });

    it('`?` is one character but a slash', () => {
      expect(held('a/b1.ts', 'a/b?.ts')).toBe(true);
      expect(held('a/b.ts', 'a/b?.ts')).toBe(false);
      expect(held('a/b12.ts', 'a/b?.ts')).toBe(false);
      expect(held('a//.ts', 'a/?.ts')).toBe(false);
    });

    it('regex characters are literal', () => {
      expect(held('a.b', 'a.b')).toBe(true);
      expect(held('axb', 'a.b')).toBe(false);
      expect(held('a+b', 'a+b')).toBe(true);
      expect(held('aab', 'a+b')).toBe(false);
      expect(held('f(1).ts', 'f(1).ts')).toBe(true);
      expect(held('f1.ts', 'f(1).ts')).toBe(false);
      expect(held('a[1]', 'a[1]')).toBe(true);
      expect(held('a1', 'a[1]')).toBe(false);
    });

    it('`**/` is any run of directories, none included', () => {
      expect(held('x.ts', '**/x.ts')).toBe(true);
      expect(held('a/b/x.ts', '**/x.ts')).toBe(true);
      expect(held('a/bx.ts', '**/x.ts')).toBe(false);
    });

    it('a glob without a wildcard matches the whole path only', () => {
      expect(held('tools/x', 'tools/x')).toBe(true);
      expect(held('tools/x/y', 'tools/x')).toBe(false);
      expect(held('a/tools/x', 'tools/x')).toBe(false);
    });
  });

  describe('hold_check_lines', () => {
    const holdLines = HOLD_TEXT.split('\n');
    const header = (a: string, b = a) => [
      `diff --git a/${a} b/${b}`,
      'index 1111111..2222222 100644',
      `--- a/${a}`,
      `+++ b/${b}`,
      '@@ -1 +1 @@',
      '-one',
      '+two'
    ];
    const check = (...diff: string[]) =>
      run('hold_check_lines(.)', [...holdLines, ...diff]);

    it('merges on its own when no file is on the list', () => {
      expect(check(...header('tools/cdwr/README.md'))).toBe(
        'Merge: merging on its own: no hold path'
      );
    });

    it('holds a migration, naming the path, glob and reason', () => {
      expect(check(...header('apps/cms/src/migrations/x.ts'))).toBe(
        'Merge: held: apps/cms/src/migrations/x.ts matches apps/cms/src/migrations/** (one-way on tenant data)'
      );
    });

    it('counts the matches after the first', () => {
      expect(
        check(
          ...header('apps/cms/src/migrations/x.ts'),
          ...header('libs/shared/util/csp/y.ts')
        )
      ).toBe(
        'Merge: held: apps/cms/src/migrations/x.ts matches apps/cms/src/migrations/** (one-way on tenant data), +1 more'
      );
    });

    it('holds a rename whose old side is on the list', () => {
      expect(
        check(...header('apps/cms/src/migrations/old.ts', 'tools/cdwr/new.ts'))
      ).toBe(
        'Merge: held: apps/cms/src/migrations/old.ts matches apps/cms/src/migrations/** (one-way on tenant data)'
      );
    });

    it('holds a rename whose new side is on the list', () => {
      expect(
        check(...header('tools/cdwr/old.ts', 'libs/shared/util/csp/new.ts'))
      ).toBe(
        'Merge: held: libs/shared/util/csp/new.ts matches libs/shared/util/csp/** (the cms CSP)'
      );
    });

    it('holds a diff with no file in it', () => {
      expect(check()).toBe('Merge: held: no changed file in the diff');
    });

    it('does not read a content line as a header', () => {
      expect(
        check(
          ...header('tools/cdwr/README.md'),
          '+diff --git a/apps/cms/src/migrations/x.ts b/apps/cms/src/migrations/x.ts'
        )
      ).toBe('Merge: merging on its own: no hold path');
    });

    it('a hold-list line after the first header is not read as a list', () => {
      // Only what comes before the first header is the list
      expect(
        run('hold_check_lines(.)', [
          'a/**  # why',
          'diff --git a/b.ts b/b.ts',
          'x/**  # other'
        ])
      ).toBe('Merge: merging on its own: no hold path');
    });
  });
});

describe('the hold list and main’s ruleset', () => {
  const HOLD_TEXT = readFileSync(`${DIR}/hold-paths.txt`, 'utf8');
  const ROOT = fileURLToPath(new URL('../../../../..', import.meta.url));
  const holds = run('hold_globs', HOLD_TEXT) as Array<{
    glob: string;
    reason: string;
  }>;
  const globs = (list: unknown) =>
    run(`ruleset_globs(${JSON.stringify(list)})`) as string[];
  const drift = (rules: unknown, list: unknown = holds) =>
    run(`ruleset_drift(${JSON.stringify(rules)}; ${JSON.stringify(list)})`);
  const rule = (...patterns: string[]) => ({
    type: 'pull_request',
    parameters: { required_reviewers: [{ file_patterns: patterns }] }
  });
  const H = [
    { glob: 'b/**', reason: 'kernel, ruleset: b' },
    { glob: 'a.sh', reason: 'kernel, ruleset: a' },
    { glob: 'k.sh', reason: 'kernel: k' },
    { glob: 'x/**', reason: 'access control' }
  ];

  // The files that decide what the agent may do, so a self-merged change that skips merge_verdict
  // can't loosen the guard
  const RULESET_GLOBS = [
    '.claude/settings*.json',
    'tools/cdwr/agent-queue/guard.jq',
    'tools/cdwr/agent-queue/hold-paths.txt',
    'tools/cdwr/agent-queue/implement.sh'
  ];

  // Main's ruleset: a few broad patterns, so Håkan's own PRs elsewhere skip the review (COD-942)
  const LIVE = [
    'tools/cdwr/agent-queue/**',
    'apps/agent-host/**',
    '.github/workflows/agent-host-image.yml',
    '.github/workflows/fly-deployment.yml',
    'packages/fly-deployment-action/**',
    '.claude/**'
  ];

  const covers = (pattern: string, glob: string) =>
    run(`${JSON.stringify(glob)} | ruleset_covers(${JSON.stringify(pattern)})`);

  describe('ruleset_globs', () => {
    it('takes only the kernel, ruleset lines, sorted and unique', () => {
      expect(
        globs([...H, { glob: 'a.sh', reason: 'kernel, ruleset: again' }])
      ).toEqual(['a.sh', 'b/**']);
    });

    it('is empty for an empty list', () => {
      expect(globs([])).toEqual([]);
    });
  });

  describe('ruleset_covers', () => {
    it.each([
      ['a.sh', 'a.sh'],
      ['b/**', 'b/**'],
      ['b/**', 'b/c.sh'],
      ['b/**', 'b/*.json'],
      ['b/**', 'b/c/**'],
      ['b/*', 'b/c.sh'],
      ['b/*', 'b/c*.json'],
      ['**/c.sh', 'b/c.sh'],
      ['b/?.sh', 'b/c.sh']
    ])('%s covers %s', (pattern, glob) => {
      expect(covers(pattern, glob)).toBe(true);
    });

    it.each([
      ['b/*', 'b/**'],
      ['b/?', 'b/*'],
      ['b/c*', 'b/*'],
      ['b/?*', 'b/*'],
      ['b/**', 'a.sh'],
      ['a.sh', 'a.sh.bak'],
      ['b/**', 'bb/c.sh'],
      // Matches the shortest and longest fill, not one name in between
      ['**/?', 'a**']
    ])('%s does not cover %s', (pattern, glob) => {
      expect(covers(pattern, glob)).toBe(false);
    });
  });

  describe('ruleset_drift', () => {
    it('is null when the rules were not read', () => {
      expect(drift(null, H)).toBeNull();
      expect(drift({ message: 'busy' }, H)).toBeNull();
    });

    // H's unmarked k.sh and x/** are covered by no pattern here, and never asked for
    it('is empty when the patterns are the ruleset lines', () => {
      expect(drift([rule('a.sh', 'b/**')], H)).toEqual({ missing: [] });
    });

    it('lists the ruleset globs no pattern covers', () => {
      expect(drift([rule('a.sh')], H)).toEqual({ missing: ['b/**'] });
      expect(drift([rule('b/*', 'a.sh')], H)).toEqual({ missing: ['b/**'] });
      expect(drift([], H)).toEqual({ missing: ['a.sh', 'b/**'] });
    });

    it('takes a broad pattern and more patterns than the ruleset lines', () => {
      expect(drift([rule('**', 'z/**')], H)).toEqual({ missing: [] });
      expect(drift([rule('a.sh', 'b/**', 'k.sh', 'x/**')], H)).toEqual({
        missing: []
      });
    });

    it('ignores a rule that is not pull_request', () => {
      expect(
        drift(
          [
            rule('a.sh'),
            {
              type: 'required_status_checks',
              parameters: { required_reviewers: [{ file_patterns: ['b/**'] }] }
            },
            { type: 'deletion' }
          ],
          H
        )
      ).toEqual({ missing: ['b/**'] });
    });

    it('reads the patterns across rules', () => {
      expect(drift([rule('a.sh'), rule('b/**')], H)).toEqual({ missing: [] });
    });
  });

  describe('the live ruleset', () => {
    it('reads the kernel, ruleset lines of the real hold-paths.txt', () => {
      expect(run('hold_globs | ruleset_globs(.)', HOLD_TEXT)).toEqual(
        RULESET_GLOBS
      );
    });

    it('covers every ruleset line of the real hold-paths.txt', () => {
      expect(drift([rule(...LIVE)])).toEqual({ missing: [] });
    });

    it('names a path that exists for every pattern', () => {
      for (const pattern of LIVE) {
        expect(
          existsSync(join(ROOT, pattern.replace(/\/\*\*$/, ''))),
          pattern
        ).toBe(true);
      }
    });

    it('names a file that exists for every glob without a wildcard', () => {
      const plain = RULESET_GLOBS.filter((glob) => !/[*?]/.test(glob));
      expect(plain.length).toBeGreaterThan(0);
      for (const glob of plain) {
        expect(existsSync(join(ROOT, glob)), glob).toBe(true);
      }
    });
  });
});

describe('the guard config', () => {
  type Hold = { glob: string; reason: string };
  const FILE_HOLDS: Hold[] = [{ glob: 'f/**', reason: 'kernel: f' }];
  const overlay = (config: unknown, holds: Hold[] = FILE_HOLDS) =>
    run(
      `guard_overlay(${JSON.stringify(holds)}; ${JSON.stringify(config)})`
    ) as { holds: Hold[] | null; error: string | null };
  const row = (over: Record<string, unknown> = {}) => ({
    glob: 'a/**',
    reason: 'why',
    ...over
  });

  describe('guard_areas', () => {
    const areas = run('guard_areas') as Array<{
      area: string;
      globs: string[];
    }>;

    it('names the six areas the kernel defines', () => {
      expect(areas.map((a) => a.area)).toEqual([
        'skills',
        'agents',
        'queue',
        'desk',
        'cms',
        'headless'
      ]);
    });

    it('gives each area globs that read as hold globs', () => {
      for (const a of areas) {
        expect(a.globs.length, a.area).toBeGreaterThan(0);
        for (const glob of a.globs) {
          expect(run('guard_glob_ok', glob), glob).toBe(true);
        }
      }
    });

    describe('the area record migration', () => {
      const MIGRATIONS = `${DIR}/supabase/migrations`;
      const SQL = readFileSync(
        `${MIGRATIONS}/20261206120000_area_record.sql`,
        'utf8'
      );
      const names = areas.map((a) => a.area);
      // The quoted strings of the first match of `re`'s first group in `sql`
      const quoted = (re: RegExp, sql = SQL) => {
        const m = sql.match(re);
        if (!m) throw new Error(`no match for ${re}`);
        return [...m[1].matchAll(/'([^']+)'/g)].map((q) => q[1]);
      };
      const kinds = (sql: string) =>
        quoted(/desk_commands_kind_check[\s\S]*?kind in \(([^)]*)\)/, sql);

      it('lets area_events name the areas and other', () => {
        expect(quoted(/areas <@ array\[([^\]]*)\]/)).toEqual([
          ...names,
          'other'
        ]);
      });

      it('lists the areas and other in guard_record', () => {
        expect(quoted(/from \(values ([\s\S]*?)\) as a \(area\)/)).toEqual([
          ...names,
          'other'
        ]);
      });

      it('lets a guard suggestion name the areas only', () => {
        expect(
          quoted(/guard_suggestions \([\s\S]*?area in \(([^)]*)\)/)
        ).toEqual(names);
      });

      it('keeps every desk command kind and adds guard-decline', () => {
        const before = kinds(
          readFileSync(
            `${MIGRATIONS}/20261204200000_desk_commands_rollback.sql`,
            'utf8'
          )
        );
        expect(kinds(SQL)).toEqual([...before, 'guard-decline']);
      });
    });
  });

  describe('guard_glob_ok', () => {
    it.each([
      'apps/cms/**',
      '.claude/skills/**',
      '*.ts',
      'a/b?.ts',
      'a@b+c.d-e',
      'x'.repeat(200)
    ])('accepts %s', (glob) => {
      expect(run('guard_glob_ok', glob)).toBe(true);
    });

    it.each([
      '',
      '/abs/path',
      'a b',
      'a#b',
      'a(b)',
      'a[b]',
      'x'.repeat(201),
      123,
      null
    ])('refuses %j', (glob) => {
      expect(run('guard_glob_ok', glob)).toBe(false);
    });
  });

  describe('guard_overlay', () => {
    it('is an error when the config was not read', () => {
      expect(overlay(null)).toEqual({
        holds: null,
        error: 'the guard config was not read'
      });
      expect(overlay('x').error).toBe('the guard config was not read');
    });

    it('is an error for another shape', () => {
      for (const config of [
        {},
        { holds: [] },
        { areas: [] },
        { holds: {}, areas: [] },
        { holds: [], areas: 'cms' }
      ]) {
        expect(overlay(config), JSON.stringify(config)).toEqual({
          holds: null,
          error: 'the guard config has another shape'
        });
      }
    });

    it.each([
      ['a glob with a space', row({ glob: 'a b' })],
      ['a glob with a leading slash', row({ glob: '/a' })],
      ['a glob that is not a string', row({ glob: 5 })],
      ['no glob', { reason: 'why' }],
      ['an empty reason', row({ reason: '' })],
      ['a blank reason', row({ reason: '  ' })],
      ['a reason that is not a string', row({ reason: 1 })],
      ['no reason', { glob: 'a/**' }]
    ])('is an error for a hold with %s', (_name, hold) => {
      expect(overlay({ holds: [hold], areas: [] })).toEqual({
        holds: null,
        error: "the guard config has a hold that doesn't read"
      });
    });

    it.each([
      ['an unknown area', { area: 'billing', level: 'hold' }],
      ['an unknown level', { area: 'cms', level: 'maybe' }],
      ['no level', { area: 'cms' }],
      ['no area', { level: 'hold' }]
    ])('is an error for %s', (_name, area) => {
      expect(overlay({ holds: [], areas: [area] })).toEqual({
        holds: null,
        error: 'the guard config names an unknown area or level'
      });
    });

    it('adds a desk hold per row with the reason prefixed, trimmed', () => {
      expect(
        overlay({
          holds: [row(), row({ glob: 'b.txt', reason: '  later  ' })],
          areas: []
        })
      ).toEqual({
        holds: [
          ...FILE_HOLDS,
          { glob: 'a/**', reason: 'desk: why' },
          { glob: 'b.txt', reason: 'desk: later' }
        ],
        error: null
      });
    });

    it('adds the globs of an area set to hold', () => {
      expect(
        overlay({ holds: [], areas: [{ area: 'cms', level: 'hold' }] })
      ).toEqual({
        holds: [
          ...FILE_HOLDS,
          { glob: 'apps/cms/**', reason: 'desk: the cms area is held' },
          { glob: 'libs/app-cms/**', reason: 'desk: the cms area is held' }
        ],
        error: null
      });
    });

    it('adds nothing for an area set to self-merge', () => {
      expect(
        overlay({ holds: [], areas: [{ area: 'queue', level: 'self-merge' }] })
      ).toEqual({ holds: FILE_HOLDS, error: null });
    });

    it('always keeps the file holds, whatever the config holds', () => {
      const real = run(
        'hold_globs',
        readFileSync(`${DIR}/hold-paths.txt`, 'utf8')
      ) as Hold[];
      const out = overlay(
        {
          holds: [row()],
          areas: [
            { area: 'queue', level: 'self-merge' },
            { area: 'desk', level: 'hold' }
          ]
        },
        real
      );
      expect(out.error).toBeNull();
      expect(out.holds?.slice(0, real.length)).toEqual(real);
      expect(out.holds).toHaveLength(real.length + 2);
    });
  });
});

describe('review_paths', () => {
  const RULES = [
    { type: 'deletion' },
    {
      type: 'pull_request',
      parameters: {
        required_reviewers: [
          {
            minimum_approvals: 1,
            file_patterns: ['tools/cdwr/agent-queue/**', '.claude/**'],
            reviewer: { type: 'Team', id: 1 }
          }
        ]
      }
    }
  ];
  const node = (decision: string | null, paths: string[]) => ({
    reviewDecision: decision,
    files: { nodes: paths.map((path) => ({ path })) }
  });
  const paths = (n: unknown, rules: unknown = RULES) =>
    run(`review_paths(${JSON.stringify(rules)})`, n);

  it('lists the changed files the required reviewers cover, sorted', () => {
    expect(
      paths(
        node('REVIEW_REQUIRED', [
          'tools/cdwr/agent-queue/run.sh',
          'apps/desk/src/x.ts',
          '.claude/skills/work-queue/SKILL.md'
        ])
      )
    ).toEqual([
      '.claude/skills/work-queue/SKILL.md',
      'tools/cdwr/agent-queue/run.sh'
    ]);
  });

  it('does not read the review decision', () => {
    const files = ['tools/cdwr/agent-queue/run.sh'];
    for (const d of ['APPROVED', null, 'REVIEW_REQUIRED']) {
      expect(paths(node(d, files))).toEqual(files);
    }
  });

  it('is null when GitHub gave only the first page of files', () => {
    const n = node('REVIEW_REQUIRED', ['tools/cdwr/agent-queue/run.sh']);
    expect(
      paths({ ...n, files: { ...n.files, pageInfo: { hasNextPage: true } } })
    ).toBeNull();
  });

  it('is null when the rules were not read or name no pattern', () => {
    const n = node('REVIEW_REQUIRED', ['tools/cdwr/agent-queue/run.sh']);
    expect(paths(n, null)).toBeNull();
    expect(
      paths(n, [
        { type: 'pull_request', parameters: { required_reviewers: [] } }
      ])
    ).toBeNull();
  });
});

describe('merge_verdict', () => {
  const NOW_ISO = '2026-10-01T00:00:00Z';
  const holds = run(
    'hold_globs',
    readFileSync(`${DIR}/hold-paths.txt`, 'utf8')
  ) as unknown[];
  const READY_BODY = (...lines: string[]) =>
    [`**Agent: PR ready**: ${PR}/5`, '', ...lines].join('\n');
  const GOOD_LINES = [
    'Code review: no findings',
    'Merge: merging on its own: no hold path'
  ];
  const agentComment = (body: string, createdAt = NOW_ISO) => ({
    body,
    createdAt,
    user: { id: APP_ID, app: true }
  });
  const ticket = (over: Record<string, unknown> = {}) => ({
    identifier: 'COD-9',
    labels: { nodes: [{ name: 'agent:review' }] },
    description: null as string | null,
    comments: { nodes: [agentComment(READY_BODY(...GOOD_LINES))] },
    ...over
  });
  const prNode = (over: Record<string, unknown> = {}) => ({
    id: 'PR_node1',
    state: 'OPEN',
    isDraft: false,
    mergeable: 'MERGEABLE',
    headRefOid: 'h1',
    commits: {
      nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }]
    },
    reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [] },
    files: {
      pageInfo: { hasNextPage: false },
      nodes: [{ path: 'tools/cdwr/README.md' }]
    },
    ...over
  });
  const UNCHANGED = { widened: [], narrowed: [], unchanged: true };
  const verdict = (
    pr: Record<string, unknown> = prNode(),
    t: Record<string, unknown> = ticket(),
    rules: unknown = [],
    caps: unknown = UNCHANGED
  ) =>
    run(
      `merge_verdict(${JSON.stringify(t)}; ${JSON.stringify(holds)}; ${JSON.stringify(rules)}; ${JSON.stringify(caps)})`,
      pr
    ) as {
      verdict: string;
      claimed: boolean;
      transient: boolean;
    };
  const withComments = (...bodies: string[]) =>
    ticket({ comments: { nodes: bodies.map((b) => agentComment(b)) } });

  it('is ok for a green open agent:review PR that claims it merges on its own', () => {
    expect(verdict()).toEqual({
      verdict: 'ok PR_node1 h1',
      claimed: true,
      transient: false
    });
  });

  describe('the guard config', () => {
    type Config = { holds: unknown[]; areas: unknown[] } | null;
    const EMPTY = { holds: [], areas: [] };
    const verdict5 = (
      config: unknown,
      pr: Record<string, unknown> = prNode(),
      t: Record<string, unknown> = ticket()
    ) =>
      run(
        `merge_verdict(${JSON.stringify(t)}; ${JSON.stringify(holds)}; []; ${JSON.stringify(UNCHANGED)}; ${JSON.stringify(config)})`,
        pr
      ) as { verdict: string; claimed: boolean; transient: boolean };
    const filesNode = (...paths: string[]) =>
      prNode({
        files: {
          pageInfo: { hasNextPage: false },
          nodes: paths.map((path) => ({ path }))
        }
      });

    it('holds an otherwise ok PR as transient while the config is not read', () => {
      expect(verdict5(null as Config)).toEqual({
        verdict: 'the guard config was not read',
        claimed: true,
        transient: true
      });
    });

    it('is ok with a valid empty config', () => {
      expect(verdict5(EMPTY)).toEqual({
        verdict: 'ok PR_node1 h1',
        claimed: true,
        transient: false
      });
    });

    it('holds on a desk hold that matches a changed file, naming the glob', () => {
      expect(
        verdict5(
          { holds: [{ glob: 'tools/cdwr/**', reason: 'mine' }], areas: [] },
          filesNode('tools/cdwr/README.md')
        )
      ).toEqual({
        verdict: 'tools/cdwr/README.md matches tools/cdwr/** (desk: mine)',
        claimed: true,
        transient: false
      });
    });

    it('holds on a file in an area set to hold, and merges one outside it', () => {
      const config = { holds: [], areas: [{ area: 'desk', level: 'hold' }] };
      expect(verdict5(config, filesNode('apps/desk/src/a.ts')).verdict).toBe(
        'apps/desk/src/a.ts matches apps/desk/** (desk: the desk area is held)'
      );
      expect(verdict5(config, filesNode('tools/cdwr/README.md')).verdict).toBe(
        'ok PR_node1 h1'
      );
    });

    it('keeps the verdict of a PR something else already holds', () => {
      const migration = filesNode('apps/cms/src/migrations/x.ts');
      const held = {
        verdict:
          'apps/cms/src/migrations/x.ts matches apps/cms/src/migrations/** (one-way on tenant data)',
        claimed: true,
        transient: false
      };
      expect(verdict5(null, migration)).toEqual(held);
      expect(verdict5(EMPTY, migration)).toEqual(held);
      expect(verdict5(null, prNode({ state: 'MERGED' })).verdict).toBe(
        'PR is merged'
      );
    });

    it('holds as transient on an invalid config, whatever is in it', () => {
      expect(
        verdict5({
          holds: [{ glob: '/abs', reason: 'x' }],
          areas: []
        })
      ).toEqual({
        verdict: "the guard config has a hold that doesn't read",
        claimed: true,
        transient: true
      });
    });
  });

  describe('the capability diff', () => {
    it('holds for a lasting reason that names the first widened capability', () => {
      expect(
        verdict(prNode(), ticket(), [], {
          widened: ['Bash(rm:*)'],
          narrowed: [],
          unchanged: false
        })
      ).toEqual({
        verdict: "widens the agent's capabilities: Bash(rm:*)",
        claimed: true,
        transient: false
      });
    });

    it('counts the rest after the first', () => {
      expect(
        verdict(prNode(), ticket(), [], {
          widened: ['a', 'b', 'c'],
          narrowed: [],
          unchanged: false
        }).verdict
      ).toBe("widens the agent's capabilities: a, +2 more");
    });

    it('holds as transient while the diff is not read', () => {
      expect(verdict(prNode(), ticket(), [], null)).toEqual({
        verdict: 'the capability diff was not read',
        claimed: true,
        transient: true
      });
    });

    it('passes a diff that only narrows, or does not change', () => {
      const ok = {
        verdict: 'ok PR_node1 h1',
        claimed: true,
        transient: false
      };
      expect(
        verdict(prNode(), ticket(), [], {
          widened: [],
          narrowed: ['x'],
          unchanged: false
        })
      ).toEqual(ok);
      expect(verdict(prNode(), ticket(), [], UNCHANGED)).toEqual(ok);
    });

    it('reports a held path before the capability diff', () => {
      const held = prNode({
        files: {
          pageInfo: { hasNextPage: false },
          nodes: [{ path: 'libs/shared/util/csp/src/a.ts' }]
        }
      });
      expect(
        verdict(held, ticket(), [], {
          widened: ['a'],
          narrowed: [],
          unchanged: false
        }).verdict
      ).toContain('libs/shared/util/csp/src/a.ts');
      expect(verdict(held, ticket(), [], null).verdict).toContain(
        'libs/shared/util/csp/src/a.ts'
      );
    });
  });

  describe("Håkan's review", () => {
    const REVIEW_RULES = [
      {
        type: 'pull_request',
        parameters: {
          required_reviewers: [{ file_patterns: ['apps/desk/**', 'libs/x/**'] }]
        }
      }
    ];
    const reviewNode = (paths: string[], over: Record<string, unknown> = {}) =>
      prNode({
        reviewDecision: null,
        files: {
          pageInfo: { hasNextPage: false },
          nodes: paths.map((path) => ({ path }))
        },
        ...over
      });
    const WATCHED = ['apps/desk/src/a.ts'];
    const approval = (typename: string, state = 'APPROVED', oid = 'h1') => ({
      latestReviews: {
        nodes: [{ state, commit: { oid }, author: { __typename: typename } }]
      }
    });
    const deskVerdict = (
      pr: Record<string, unknown>,
      rules: unknown = REVIEW_RULES
    ) => run(`desk_verdict("merge"; ${JSON.stringify(rules)})`, pr);

    it('holds for a lasting reason on a watched file with no approval, whatever reviewDecision says', () => {
      const expected = "needs Håkan's approval on GitHub (apps/desk/src/a.ts)";
      expect(deskVerdict(reviewNode(WATCHED))).toBe(expected);
      expect(
        deskVerdict(reviewNode(WATCHED, { reviewDecision: 'REVIEW_REQUIRED' }))
      ).toBe(expected);
      expect(verdict(reviewNode(WATCHED), ticket(), REVIEW_RULES)).toEqual({
        verdict: expected,
        claimed: true,
        transient: false
      });
    });

    it('counts the other matches after the first', () => {
      const n = reviewNode(['apps/desk/src/a.ts', 'libs/x/b.ts']);
      expect(deskVerdict(n)).toBe(
        "needs Håkan's approval on GitHub (apps/desk/src/a.ts, +1 more)"
      );
    });

    it('is ok after a person approved', () => {
      const n = reviewNode(WATCHED, approval('User'));
      expect(deskVerdict(n)).toBe('ok PR_node1 h1');
      expect(verdict(n, ticket(), REVIEW_RULES)).toEqual({
        verdict: 'ok PR_node1 h1',
        claimed: true,
        transient: false
      });
    });

    it('is not approved by the app, or by a review that is not an approval', () => {
      const expected = "needs Håkan's approval on GitHub (apps/desk/src/a.ts)";
      expect(deskVerdict(reviewNode(WATCHED, approval('Bot')))).toBe(expected);
      expect(
        deskVerdict(reviewNode(WATCHED, approval('User', 'COMMENTED')))
      ).toBe(expected);
    });

    it('is ok when no changed file matches a pattern', () => {
      expect(deskVerdict(reviewNode(['apps/web/src/x.ts']))).toBe(
        'ok PR_node1 h1'
      );
      expect(deskVerdict(reviewNode(WATCHED), [])).toBe('ok PR_node1 h1');
    });

    it("holds, transient, when main's branch rules were not read", () => {
      expect(deskVerdict(reviewNode(WATCHED), null)).toBe(
        "main's branch rules were not read"
      );
      expect(verdict(reviewNode(WATCHED), ticket(), null)).toEqual({
        verdict: "main's branch rules were not read",
        claimed: true,
        transient: true
      });
    });

    it('holds when GitHub gave only the first page of files', () => {
      const n = reviewNode(WATCHED, {
        files: {
          pageInfo: { hasNextPage: true },
          nodes: WATCHED.map((path) => ({ path }))
        }
      });
      expect(deskVerdict(n)).toBe(
        "too many changed files to check for Håkan's review"
      );
    });

    it('holds when the files were not read', () => {
      expect(deskVerdict(prNode({ files: null }))).toBe(
        "the PR's files were not read"
      );
    });

    it('lets a parked wait speak first, so a session mid-round sends no notice', () => {
      expect(
        verdict(
          reviewNode(WATCHED),
          ticket({
            description:
              '## Plan\n\n**Next:** `Waiting: CI · PR 5 @ abc1234 · since 2026-10-01T00:00Z`'
          }),
          REVIEW_RULES
        )
      ).toEqual({
        verdict: 'the ticket is parked on a wait',
        claimed: true,
        transient: true
      });
    });

    it('does not count an approval of an older head', () => {
      expect(
        deskVerdict(reviewNode(WATCHED, approval('User', 'APPROVED', 'h0')))
      ).toBe("needs Håkan's approval on GitHub (apps/desk/src/a.ts)");
    });

    it('lets a long file list through once approved, or when no rule names a pattern', () => {
      const long = {
        files: {
          pageInfo: { hasNextPage: true },
          nodes: WATCHED.map((path) => ({ path }))
        }
      };
      expect(
        deskVerdict(reviewNode(WATCHED, { ...long, ...approval('User') }))
      ).toBe('ok PR_node1 h1');
      expect(deskVerdict(reviewNode(WATCHED, long), [])).toBe('ok PR_node1 h1');
    });

    it("holds on a person's change request though reviewDecision reads null", () => {
      expect(
        verdict(
          reviewNode(
            ['apps/web/src/x.ts'],
            approval('User', 'CHANGES_REQUESTED')
          ),
          ticket(),
          REVIEW_RULES
        ).verdict
      ).toBe('a review requested changes');
    });
  });

  it('reads a bold Merge label and a list item as the claim', () => {
    expect(
      verdict(
        prNode(),
        withComments(
          READY_BODY(
            '- **Code review:** no findings',
            '**Merge:** merging on its own: no hold path'
          )
        )
      )
    ).toMatchObject({ verdict: 'ok PR_node1 h1', claimed: true });
  });

  it('holds while the ticket is parked on a wait, without a notice', () => {
    expect(
      verdict(
        prNode(),
        ticket({
          description:
            '## Plan\n\n**Next:** `Waiting: CI · PR 5 @ abc1234 · since 2026-10-01T00:00Z`'
        })
      )
    ).toEqual({
      verdict: 'the ticket is parked on a wait',
      claimed: true,
      transient: true
    });
  });

  it('holds without a notice when the ticket lost its agent label', () => {
    expect(verdict(prNode(), ticket({ labels: { nodes: [] } }))).toEqual({
      verdict: 'the ticket is not agent:review',
      claimed: true,
      transient: true
    });
  });

  it('holds on a hold path, naming the path and glob', () => {
    expect(
      verdict(
        prNode({
          files: {
            pageInfo: { hasNextPage: false },
            nodes: [
              { path: 'tools/cdwr/README.md' },
              { path: 'apps/cms/src/migrations/x.ts' }
            ]
          }
        })
      )
    ).toEqual({
      verdict:
        'apps/cms/src/migrations/x.ts matches apps/cms/src/migrations/** (one-way on tenant data)',
      claimed: true,
      transient: false
    });
  });

  it('holds on the Ask me before merging marker above the plan', () => {
    expect(
      verdict(
        prNode(),
        ticket({
          description: 'Report\n\n**Ask me before merging**\n\n## Plan\nx'
        })
      ).verdict
    ).toBe('the report says Ask me before merging');
  });

  describe('before the merge', () => {
    const body = (...items: string[]) =>
      READY_BODY(
        ...GOOD_LINES,
        '',
        '**Before the merge, Håkan:**',
        '',
        ...items,
        '',
        'Hand-off checklist:',
        '',
        '- [ ] after it'
      );

    it('reads the open items only', () => {
      expect(
        run(
          'before_merge_items',
          withComments(
            body(
              '- [ ] `pnpm nx test-migrate cms`',
              '- [x] done already',
              '- [ ] ~~dropped~~ dropped: no need',
              '- [ ] set the secret'
            )
          )
        )
      ).toEqual(['`pnpm nx test-migrate cms`', 'set the secret']);
      expect(run('before_merge_items', ticket())).toEqual([]);
      expect(run('before_merge_items', { comments: { nodes: [] } })).toEqual(
        []
      );
    });

    it('holds while an item is open, and is no transient reason', () => {
      expect(verdict(prNode(), withComments(body('- [ ] a')))).toEqual({
        verdict: '1 hand-off before the merge',
        claimed: true,
        transient: false
      });
      expect(
        verdict(prNode(), withComments(body('- [ ] a', '- [ ] b'))).verdict
      ).toBe('2 hand-offs before the merge');
    });

    it('merges once every item is ticked or struck', () => {
      expect(
        verdict(prNode(), withComments(body('- [x] a', '- [ ] ~~b~~ dropped')))
          .verdict
      ).toBe('ok PR_node1 h1');
    });

    it('names the steps when the comment rightly says it is held', () => {
      expect(
        verdict(
          prNode(),
          withComments(
            READY_BODY(
              'Code review: no findings',
              'Merge: held: 1 hand-off before the merge',
              '',
              'Before the merge, Håkan:',
              '- [ ] a'
            )
          )
        )
      ).toEqual({
        verdict: '1 hand-off before the merge',
        claimed: false,
        transient: false
      });
    });

    describe('the Merge line that holds for the steps', () => {
      const heldBody = (mergeLine: string, ...items: string[]): string =>
        READY_BODY(
          'Code review: no findings',
          mergeLine,
          '',
          'Before the merge, Håkan:',
          ...items
        );
      const held = (mergeLine: string, ...items: string[]) =>
        withComments(heldBody(mergeLine, ...items));
      const HELD = 'Merge: held: 2 hand-offs before the merge';

      it('holds while a step is open', () => {
        expect(
          verdict(prNode(), held(HELD, '- [ ] a', '- [x] b')).verdict
        ).toBe('1 hand-off before the merge');
      });

      it('merges once every step is ticked', () => {
        for (const line of [
          HELD,
          'Merge: held: 1 hand-off before the merge',
          '**Merge:** held: 2 hand-offs before the merge'
        ]) {
          expect(
            verdict(prNode(), held(line, '- [x] a', '- [ ] ~~b~~ dropped'))
          ).toEqual({
            verdict: 'ok PR_node1 h1',
            claimed: true,
            transient: false
          });
        }
      });

      it('still holds on a hold path', () => {
        const migration = prNode({
          files: {
            pageInfo: { hasNextPage: false },
            nodes: [{ path: 'apps/cms/src/migrations/x.ts' }]
          }
        });
        expect(
          verdict(migration, held(HELD, '- [x] a', '- [x] b')).verdict
        ).toMatch(/^apps\/cms\/src\/migrations\/x\.ts matches /);
      });

      it('keeps every other check', () => {
        expect(
          verdict(
            prNode(),
            ticket({
              description: 'Report\n\n**Ask me before merging**\n\n## Plan\nx',
              comments: {
                nodes: [agentComment(heldBody(HELD, '- [x] a'))]
              }
            })
          ).verdict
        ).toBe('the report says Ask me before merging');
      });

      it('does not take another held line for consent', () => {
        for (const line of [
          'Merge: held: apps/cms/src/migrations/x.ts matches apps/cms/src/migrations/**',
          'Merge: held: 2 hand-offs before the merge, and more',
          'Merge: held: no changed file in the diff'
        ]) {
          expect(verdict(prNode(), held(line, '- [x] a'))).toEqual({
            verdict: 'the PR-ready comment does not say it merges on its own',
            claimed: false,
            transient: false
          });
        }
      });
    });

    it('reads a looser heading too', () => {
      for (const heading of [
        'Before the merge, Hakan:',
        'Before the merge:',
        '** Before the merge, Håkan: **'
      ]) {
        expect(
          run(
            'before_merge_items',
            withComments(READY_BODY(...GOOD_LINES, '', heading, '- [ ] a'))
          )
        ).toEqual(['a']);
      }
    });

    it('comes before the Ask me before merging marker', () => {
      expect(
        verdict(
          prNode(),
          ticket({
            description: 'Report\n\n**Ask me before merging**\n\n## Plan\nx',
            comments: { nodes: [agentComment(body('- [ ] a'))] }
          })
        ).verdict
      ).toBe('1 hand-off before the merge');
    });
  });

  it('holds when the Apply list writes a secret', () => {
    expect(
      verdict(
        prNode(),
        withComments(
          READY_BODY(
            ...GOOD_LINES,
            '',
            'Apply list:',
            '',
            '- [ ] agent-deploy',
            '- [ ] secret-set production /apps/cms DATABASE_POOL_MAX 8'
          )
        )
      )
    ).toEqual({
      verdict: 'the Apply list writes a secret',
      claimed: true,
      transient: false
    });
  });

  it('merges past a dropped secret item and other apply kinds', () => {
    expect(
      verdict(
        prNode(),
        withComments(
          READY_BODY(
            ...GOOD_LINES,
            '',
            'Apply list:',
            '',
            '- [ ] agent-deploy',
            '- [ ] ~~secret-copy production /apps/cms A B~~'
          )
        )
      ).verdict
    ).toBe('ok PR_node1 h1');
  });

  it('ignores the marker below the plan heading', () => {
    expect(
      verdict(
        prNode(),
        ticket({
          description: 'Report\n\n## Plan\n**Ask me before merging**\n'
        })
      ).verdict
    ).toBe('ok PR_node1 h1');
  });

  it('holds with an unresolved review thread', () => {
    expect(
      verdict(
        prNode({
          reviewThreads: {
            pageInfo: { hasNextPage: false },
            nodes: [
              {
                isResolved: false,
                comments: {
                  nodes: [
                    { body: 'fix', author: { login: 'h', __typename: 'User' } }
                  ]
                }
              }
            ]
          }
        })
      )
    ).toEqual({
      verdict: '1 unresolved thread',
      claimed: true,
      // Review feedback is a session's pick, so no held notice
      transient: true
    });
  });

  it('holds without a Code review line', () => {
    expect(
      verdict(
        prNode(),
        withComments(READY_BODY('Merge: merging on its own: no hold path'))
      ).verdict
    ).toBe('the PR-ready comment has no Code review line');
  });

  it('holds when the comment lacks the Merge line, and is not claimed', () => {
    expect(
      verdict(prNode(), withComments(READY_BODY('Code review: no findings')))
    ).toEqual({
      verdict: 'the PR-ready comment does not say it merges on its own',
      claimed: false,
      transient: false
    });
  });

  it('holds when the Merge line says held', () => {
    expect(
      verdict(
        prNode(),
        withComments(
          READY_BODY('Code review: no findings', 'Merge: held: x matches y')
        )
      ).claimed
    ).toBe(false);
  });

  it('holds without a PR-ready comment', () => {
    expect(verdict(prNode(), ticket({ comments: { nodes: [] } })).verdict).toBe(
      'no PR-ready comment'
    );
  });

  it('holds when a person commented after the PR-ready comment', () => {
    const t = ticket({
      comments: {
        nodes: [
          agentComment(READY_BODY(...GOOD_LINES)),
          {
            body: 'wait',
            createdAt: '2026-10-02T00:00:00Z',
            user: { id: PERSON_ID, app: false }
          }
        ]
      }
    });
    expect(verdict(prNode(), t).verdict).toBe(
      'Håkan commented after the PR-ready comment'
    );
  });

  it('merges when only the agent commented after the PR-ready comment', () => {
    const t = ticket({
      comments: {
        nodes: [
          agentComment(READY_BODY(...GOOD_LINES)),
          agentComment('**Agent: note** later', '2026-10-02T00:00:00Z')
        ]
      }
    });
    expect(verdict(prNode(), t).verdict).toBe('ok PR_node1 h1');
  });

  it('holds when the changed files run past the first page', () => {
    expect(
      verdict(
        prNode({
          files: {
            pageInfo: { hasNextPage: true },
            nodes: [{ path: 'tools/cdwr/README.md' }]
          }
        })
      ).verdict
    ).toBe('too many changed files to check them all');
  });

  it('holds when the files were not read', () => {
    const { files: _files, ...rest } = prNode();
    expect(verdict(rest).verdict).toBe("the PR's files were not read");
  });

  it('holds with no changed files', () => {
    expect(
      verdict(
        prNode({ files: { pageInfo: { hasNextPage: false }, nodes: [] } })
      ).verdict
    ).toBe('no changed files read');
  });

  it.each(['agent:working', 'agent:ready'])(
    'holds when the ticket label is %s',
    (label) => {
      expect(
        verdict(prNode(), ticket({ labels: { nodes: [{ name: label }] } }))
          .verdict
      ).toBe('the ticket is not agent:review');
    }
  );

  it('holds on a PR that is not open', () => {
    expect(verdict(prNode({ state: 'MERGED' })).verdict).toBe('PR is merged');
  });

  describe('transient', () => {
    it('is true for pending checks', () => {
      expect(
        verdict(
          prNode({
            commits: {
              nodes: [{ commit: { statusCheckRollup: { state: 'PENDING' } } }]
            }
          })
        )
      ).toEqual({ verdict: 'checks pending', claimed: true, transient: true });
    });

    it('is true for a conflict', () => {
      expect(verdict(prNode({ mergeable: 'CONFLICTING' }))).toEqual({
        verdict: 'conflicts with main',
        claimed: true,
        transient: true
      });
    });

    it('is false for a hold path', () => {
      expect(
        verdict(
          prNode({
            files: {
              pageInfo: { hasNextPage: false },
              nodes: [{ path: 'apps/cms/src/migrations/x.ts' }]
            }
          })
        ).transient
      ).toBe(false);
    });
  });
});

// The watch's verdict on the revert PR it opened itself; it never looks at the ticket's comments
describe('revert_verdict', () => {
  const holds = run(
    'hold_globs',
    readFileSync(`${DIR}/hold-paths.txt`, 'utf8')
  ) as unknown[];
  const EMPTY = { holds: [], areas: [] };
  const REVERT = {
    sha: 'a'.repeat(40),
    pr: 901,
    branch: 'revert-cod-5-aaaaaaa',
    oid: 'r1',
    files: ['a.txt', 'b.txt'],
    outcome: 'opened'
  };
  const filesNode = (...paths: string[]) => ({
    pageInfo: { hasNextPage: false },
    nodes: paths.map((path) => ({ path }))
  });
  const prNode = (over: Record<string, unknown> = {}) => ({
    id: 'PR_rev1',
    state: 'OPEN',
    isDraft: false,
    mergeable: 'MERGEABLE',
    mergeQueueEntry: null,
    headRefName: 'revert-cod-5-aaaaaaa',
    headRefOid: 'r1',
    commits: {
      totalCount: 1,
      nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }]
    },
    reviewThreads: { pageInfo: { hasNextPage: false }, nodes: [] },
    files: filesNode('a.txt', 'b.txt'),
    ...over
  });
  const verdict = (
    pr: Record<string, unknown> = prNode(),
    revert: unknown = REVERT,
    hold: unknown = holds,
    config: unknown = EMPTY,
    rules: unknown = []
  ) =>
    run(
      `revert_verdict(${JSON.stringify(revert)}; ${JSON.stringify(hold)}; ${JSON.stringify(rules)}; ${JSON.stringify(config)})`,
      pr
    ) as string;

  it('is ok for the pushed head, naming the node and the oid', () => {
    expect(verdict()).toBe('ok PR_rev1 r1');
  });

  it('is ok for a subset of the reverted files', () => {
    expect(verdict(prNode({ files: filesNode('b.txt') }))).toBe(
      'ok PR_rev1 r1'
    );
  });

  it('passes the refusals of desk_verdict through', () => {
    expect(verdict(prNode({ state: 'MERGED' }))).toBe('PR is merged');
    expect(verdict(prNode({ mergeable: 'CONFLICTING' }))).toBe(
      'conflicts with main'
    );
    expect(
      verdict(
        prNode({
          commits: {
            totalCount: 1,
            nodes: [{ commit: { statusCheckRollup: { state: 'PENDING' } } }]
          }
        })
      )
    ).toBe('checks pending');
  });

  it('refuses a revert that is not recorded', () => {
    expect(verdict(prNode(), null)).toBe('no revert recorded');
    expect(verdict(prNode(), { ...REVERT, pr: null })).toBe(
      'no revert recorded'
    );
  });

  it('refuses another head branch or head commit', () => {
    expect(verdict(prNode({ headRefName: 'other' }))).toBe(
      "the head branch is not the revert's"
    );
    expect(verdict(prNode({ headRefOid: 'r2' }))).toBe(
      'the head is not the commit the watch pushed'
    );
  });

  it('refuses a PR with more than the revert commit', () => {
    expect(
      verdict(
        prNode({
          commits: {
            totalCount: 2,
            nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }]
          }
        })
      )
    ).toBe('the PR has more than the revert commit');
  });

  it("refuses a person's requested changes", () => {
    expect(
      verdict(
        prNode({
          latestReviews: {
            nodes: [
              { state: 'CHANGES_REQUESTED', author: { __typename: 'User' } }
            ]
          }
        })
      )
    ).toBe('a review requested changes');
  });

  it('refuses files that are not read, too many, or none', () => {
    expect(verdict(prNode({ files: null }))).toBe(
      "the PR's files were not read"
    );
    expect(
      verdict(
        prNode({
          files: { ...filesNode('a.txt'), pageInfo: { hasNextPage: true } }
        })
      )
    ).toBe('too many changed files to check them all');
    expect(verdict(prNode({ files: filesNode() }))).toBe(
      'no changed files read'
    );
  });

  it("refuses a file that is not among the reverted merge's", () => {
    expect(verdict(prNode({ files: filesNode('a.txt', 'c.txt') }))).toBe(
      "a file is not among the reverted merge's"
    );
  });

  it('refuses while the hold list or the guard config is not read', () => {
    expect(verdict(prNode(), REVERT, null)).toBe('the hold list was not read');
    expect(verdict(prNode(), REVERT, holds, null)).toBe(
      'the guard config was not read'
    );
    expect(verdict(prNode(), REVERT, [])).toBe('the hold list is empty');
  });

  it('holds on a desk hold that matches a file, without the Merge prefix', () => {
    expect(
      verdict(prNode(), REVERT, holds, {
        holds: [{ glob: 'a.txt', reason: 'mine' }],
        areas: []
      })
    ).toBe('a.txt matches a.txt (desk: mine)');
  });

  it("holds on a file of the hold list's own", () => {
    const path = 'apps/cms/src/migrations/x.ts';
    expect(
      verdict(prNode({ files: filesNode(path) }), { ...REVERT, files: [path] })
    ).toBe(
      `${path} matches apps/cms/src/migrations/** (one-way on tenant data)`
    );
  });
});

// The scheduler's verdict on a desk command, from the PR it just read; desk_pr_check prints it
describe('guard.jq desk_verdict', () => {
  const verdict = (
    kind: string,
    pr: Record<string, unknown>,
    rules: unknown = []
  ) =>
    execFileSync(
      'jq',
      [
        '-L',
        DIR,
        '-r',
        '--arg',
        'kind',
        kind,
        '--argjson',
        'rules',
        JSON.stringify(rules),
        'include "guard"; desk_verdict($kind; $rules)'
      ],
      { input: JSON.stringify(pr), encoding: 'utf8' }
    ).trim();
  const ready = (over: Record<string, unknown> = {}) => ({
    id: 'PR_node',
    headRefOid: 'abc123',
    state: 'OPEN',
    isDraft: false,
    mergeable: 'MERGEABLE',
    mergeQueueEntry: null,
    files: { nodes: [] },
    commits: {
      nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }]
    },
    reviewThreads: { nodes: [] },
    reviewRequests: { nodes: [] },
    reviews: { nodes: [] },
    ...over
  });

  it('lets a ready PR through with its node and head', () => {
    expect(verdict('merge', ready())).toBe('ok PR_node abc123');
    expect(verdict('copilot', ready())).toBe('ok PR_node abc123');
  });

  it('lets a rerun through on any open PR, failing checks too, and refuses a closed one', () => {
    const failing = ready({
      commits: {
        nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }]
      }
    });
    expect(verdict('rerun', failing)).toBe('ok PR_node abc123');
    expect(verdict('rerun', ready({ state: 'MERGED' }))).toBe('PR is merged');
  });

  describe('rerun_pick', () => {
    const pick = (runs: Record<string, unknown>[], head = 'abc') =>
      execFileSync(
        'jq',
        [
          '-L',
          DIR,
          '-r',
          '--arg',
          'head',
          head,
          'include "guard"; rerun_pick($head)'
        ],
        { input: JSON.stringify({ workflow_runs: runs }), encoding: 'utf8' }
      ).trim();
    const run = (over: Record<string, unknown> = {}) => ({
      id: 1,
      workflow_id: 10,
      head_sha: 'abc',
      status: 'completed',
      conclusion: 'failure',
      run_attempt: 1,
      created_at: '2026-12-26T10:00:00Z',
      ...over
    });

    it('names the newest failed run of each workflow on the head', () => {
      expect(
        pick([
          run({
            id: 1,
            conclusion: 'success',
            created_at: '2026-12-26T11:00:00Z'
          }),
          run({ id: 2 }),
          run({ id: 3, workflow_id: 20, conclusion: 'timed_out' }),
          run({ id: 4, workflow_id: 30, conclusion: 'cancelled' }),
          run({ id: 5, workflow_id: 40, head_sha: 'old' })
        ])
      ).toBe('ok 3 4');
    });

    it('leaves out a run still going and one rerun 3 times', () => {
      expect(
        pick([
          run({ id: 1, status: 'in_progress', conclusion: null }),
          run({ id: 2, workflow_id: 20, run_attempt: 3 }),
          run({ id: 3, workflow_id: 30 })
        ])
      ).toBe('ok 3');
    });

    it('refuses with no failed run, or only runs rerun 3 times', () => {
      expect(pick([run({ conclusion: 'success' })])).toBe(
        'no failed check on the head'
      );
      expect(pick([])).toBe('no failed check on the head');
      expect(pick([run({ run_attempt: 3 })])).toBe('rerun 3 times already');
    });
  });

  it.each([
    [{ state: 'MERGED' }, 'PR is merged'],
    [{ isDraft: true }, 'PR is a draft'],
    [{ mergeQueueEntry: { state: 'QUEUED' } }, 'already in the merge queue'],
    [{ mergeable: 'CONFLICTING' }, 'conflicts with main'],
    [{ mergeable: 'UNKNOWN' }, 'GitHub has not checked for conflicts yet'],
    [
      {
        commits: {
          nodes: [{ commit: { statusCheckRollup: { state: 'PENDING' } } }]
        }
      },
      'checks pending'
    ],
    [{ commits: { nodes: [] } }, 'checks missing'],
    [
      { reviewThreads: { pageInfo: { hasNextPage: true }, nodes: [] } },
      'too many review threads to check them all'
    ],
    [
      {
        reviewThreads: {
          nodes: [
            {
              isResolved: false,
              comments: {
                nodes: [{ author: { __typename: 'Bot' }, body: 'x' }]
              }
            }
          ]
        }
      },
      '1 unresolved thread'
    ]
  ])('refuses a merge: %j', (over, why) => {
    expect(verdict('merge', ready(over))).toBe(why);
  });

  it('refuses a merge of a watched file until a person approves, and one with no rules read', () => {
    const rules = [
      {
        type: 'pull_request',
        parameters: { required_reviewers: [{ file_patterns: ['a/**'] }] }
      }
    ];
    const files = { nodes: [{ path: 'a/x.sh' }] };
    expect(verdict('merge', ready({ files }), rules)).toBe(
      "needs Håkan's approval on GitHub (a/x.sh)"
    );
    expect(
      verdict(
        'merge',
        ready({
          files,
          latestReviews: {
            nodes: [
              {
                state: 'APPROVED',
                commit: { oid: 'abc123' },
                author: { __typename: 'User' }
              }
            ]
          }
        }),
        rules
      )
    ).toBe('ok PR_node abc123');
    expect(verdict('merge', ready({ files }), null)).toBe(
      "main's branch rules were not read"
    );
    // A Copilot request has no use for the rules
    expect(verdict('copilot', ready({ files }), null)).toBe(
      'ok PR_node abc123'
    );
  });

  it('refuses a Copilot request once one is asked or done', () => {
    expect(
      verdict(
        'copilot',
        ready({
          reviewRequests: {
            nodes: [
              {
                requestedReviewer: { login: 'copilot-pull-request-reviewer' }
              }
            ]
          }
        })
      )
    ).toBe('Copilot review already requested');
    expect(
      verdict(
        'copilot',
        ready({
          reviews: {
            nodes: [{ author: { login: 'copilot-pull-request-reviewer' } }]
          }
        })
      )
    ).toBe('Copilot has reviewed it');
  });
});

// The container's jq is 1.6, which refuses a keyword as a .field or a $variable; CI's jq does not
describe('guard.jq on jq 1.6', () => {
  const KEYWORDS =
    'and|or|not|if|then|elif|else|end|as|def|reduce|foreach|try|catch|label|import|include|__loc__';
  it('uses no jq keyword as a field or variable name', () => {
    // Strings and comments in one pass, so a # in a string or a quote in a comment counts for neither
    const code = readFileSync(`${DIR}/guard.jq`, 'utf8').replace(
      /"(?:[^"\\]|\\.)*"|#.*$/gm,
      (match) => (match.startsWith('"') ? '""' : '')
    );
    expect(code.match(new RegExp(`[.$](?:${KEYWORDS})\\b`, 'g')) ?? []).toEqual(
      []
    );
  });
});

describe('struck', () => {
  // The desk and `cdwr agent apply-list` read dropped items with isStruck
  it('uses the same pattern as isStruck', () => {
    expect(readFileSync(`${DIR}/guard.jq`, 'utf8')).toContain(
      `def struck: test("${STRUCK_PATTERN}");`
    );
  });
});
