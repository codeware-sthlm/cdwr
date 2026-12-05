import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { requireTools } from '../../testing/require-tools';

const SCRIPT_PATH = fileURLToPath(
  new URL('../../../agent-queue/review-diff.sh', import.meta.url)
);

const HOLD_PATHS_PATH = fileURLToPath(
  new URL('../../../agent-queue/hold-paths.txt', import.meta.url)
);

// The first line of the script's output: the path of the diff it wrote
const firstLine = (stdout: string) => stdout.trim().split('\n')[0];

const QUEUE_DIR = fileURLToPath(
  new URL('../../../agent-queue/', import.meta.url)
);

const SETTINGS_PATH = fileURLToPath(
  new URL('../../../../../.claude/settings.json', import.meta.url)
);

describe('.claude/settings.json', () => {
  it('allows the review diff helper', () => {
    const allow: string[] = JSON.parse(readFileSync(SETTINGS_PATH, 'utf8'))
      .permissions.allow;
    expect(allow).toContain('Bash(tools/cdwr/agent-queue/review-diff.sh *)');
  });
});

const BRANCH = 'cod-705-let-the-review-read-a-file';

describe('review-diff.sh', () => {
  requireTools('zsh');

  let dir: string;
  let wt: string;

  const git = (cwd: string, ...args: string[]): string => {
    const result = spawnSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'spec',
        GIT_AUTHOR_EMAIL: 'spec@example.test',
        GIT_COMMITTER_NAME: 'spec',
        GIT_COMMITTER_EMAIL: 'spec@example.test'
      }
    });
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };

  const run = (...args: string[]) =>
    spawnSync('zsh', [SCRIPT_PATH, ...args], { encoding: 'utf8' });

  // An origin with main holding one file, cloned into a ticket worktree on the ticket's branch. gh
  // is a fake that prints main's branch rules from FAKE_RULES, none by default, or fails with FAKE_RULES_FAIL
  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'review-diff-sh-')));
    mkdirSync(join(dir, 'fake-gh'));
    writeFileSync(
      join(dir, 'fake-gh', 'gh'),
      '#!/bin/sh\n[ -n "$FAKE_RULES_FAIL" ] && exit 1\nprintf \'%s\' "${FAKE_RULES:-[]}"\n',
      { mode: 0o755 }
    );
    vi.stubEnv('PATH', `${join(dir, 'fake-gh')}:${process.env['PATH']}`);
    const seed = join(dir, 'seed');
    mkdirSync(seed);
    git(seed, 'init', '-q', '-b', 'main');
    writeFileSync(join(seed, 'a.txt'), 'one\n');
    mkdirSync(join(seed, 'tools/cdwr/agent-queue'), { recursive: true });
    copyFileSync(
      HOLD_PATHS_PATH,
      join(seed, 'tools/cdwr/agent-queue/hold-paths.txt')
    );
    git(seed, 'add', '.');
    git(seed, 'commit', '-q', '-m', 'seed');
    git(dir, 'clone', '-q', '--bare', seed, 'origin.git');
    wt = join(dir, 'codeware-cod-705');
    git(dir, 'clone', '-q', join(dir, 'origin.git'), wt);
    git(wt, 'checkout', '-q', '-b', BRANCH);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes one diff against the merge base, uncommitted and untracked changes included', () => {
    writeFileSync(join(wt, 'a.txt'), 'two\n');
    git(wt, 'commit', '-q', '-am', 'committed change');
    writeFileSync(join(wt, 'a.txt'), 'three\n');
    writeFileSync(join(wt, 'b.txt'), 'staged\n');
    git(wt, 'add', 'b.txt');
    writeFileSync(join(wt, 'c.txt'), 'untracked\n');
    const result = run(wt);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    const out = firstLine(result.stdout);
    expect(out).toBe(join(wt, '.git', 'review.diff'));
    const diff = readFileSync(out, 'utf8');
    // The net change, never the committed intermediate state as its own hunk
    expect(diff).toContain('-one\n+three');
    expect(diff).not.toContain('+two');
    expect(diff).toContain('+staged');
    expect(diff).toContain('+untracked');
    expect(
      readdirSync(join(wt, '.git')).filter((f) => f.startsWith('review.diff.'))
    ).toEqual([]);
  });

  it("writes into a linked worktree's own git dir", () => {
    const main = join(dir, 'codeware-main');
    git(dir, 'clone', '-q', join(dir, 'origin.git'), main);
    const linked = join(dir, 'codeware-cod-706');
    git(main, 'worktree', 'add', '-q', '-b', 'cod-706-linked', linked);
    writeFileSync(join(linked, 'a.txt'), 'linked\n');
    const result = run(linked);
    expect(result.status).toBe(0);
    expect(firstLine(result.stdout)).toBe(
      join(main, '.git', 'worktrees', 'codeware-cod-706', 'review.diff')
    );
    expect(readFileSync(firstLine(result.stdout), 'utf8')).toContain('+linked');
  });

  it('still writes the diff when the fetch fails, and says so', () => {
    writeFileSync(join(wt, 'a.txt'), 'offline\n');
    rmSync(join(dir, 'origin.git'), { recursive: true, force: true });
    const result = run(wt);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain('fetch failed');
    expect(readFileSync(firstLine(result.stdout), 'utf8')).toContain(
      '+offline'
    );
  });

  it('resolves a relative worktree path', () => {
    const result = spawnSync('zsh', [SCRIPT_PATH, 'codeware-cod-705'], {
      cwd: dir,
      encoding: 'utf8'
    });
    expect(result.status).toBe(0);
    expect(firstLine(result.stdout)).toBe(join(wt, '.git', 'review.diff'));
  });

  describe('the Merge line', () => {
    const mergeLine = (stdout: string) => stdout.trim().split('\n').slice(1, 2);

    it('prints the diff path, then one Merge line', () => {
      writeFileSync(join(wt, 'a.txt'), 'two\n');
      const result = run(wt);
      expect(result.stderr).toBe('');
      expect(result.stdout.trim().split('\n')).toEqual([
        join(wt, '.git', 'review.diff'),
        'Merge: merging on its own: no hold path',
        'Capabilities: unchanged'
      ]);
    });

    describe("main's ruleset", () => {
      const rules = (...patterns: string[]) =>
        vi.stubEnv(
          'FAKE_RULES',
          JSON.stringify([
            {
              type: 'pull_request',
              parameters: { required_reviewers: [{ file_patterns: patterns }] }
            }
          ])
        );

      it('names the files that wait for Håkan on GitHub, the first and a count', () => {
        rules('docs/**');
        mkdirSync(join(wt, 'docs'));
        writeFileSync(join(wt, 'docs/x.md'), 'x\n');
        writeFileSync(join(wt, 'docs/y.md'), 'y\n');
        writeFileSync(join(wt, 'a.txt'), 'two\n');
        expect(mergeLine(run(wt).stdout)).toEqual([
          'Merge: merging on its own once Håkan approves on GitHub: docs/x.md, +1 more'
        ]);
      });

      it('keeps the line when no pattern matches a changed file', () => {
        rules('docs/**');
        writeFileSync(join(wt, 'a.txt'), 'two\n');
        expect(mergeLine(run(wt).stdout)).toEqual([
          'Merge: merging on its own: no hold path'
        ]);
      });

      it('says so when the rules were not read', () => {
        vi.stubEnv('FAKE_RULES_FAIL', '1');
        writeFileSync(join(wt, 'a.txt'), 'two\n');
        expect(mergeLine(run(wt).stdout)).toEqual([
          "Merge: merging on its own: no hold path (main's review rules not read)"
        ]);
        vi.stubEnv('FAKE_RULES_FAIL', '');
        vi.stubEnv('FAKE_RULES', '{"message":"Not Found"}');
        expect(mergeLine(run(wt).stdout)).toEqual([
          "Merge: merging on its own: no hold path (main's review rules not read)"
        ]);
      });

      it('leaves a held line as it is', () => {
        rules('**');
        mkdirSync(join(wt, 'apps/cms/src/migrations'), { recursive: true });
        writeFileSync(join(wt, 'apps/cms/src/migrations/x.ts'), 'x\n');
        expect(mergeLine(run(wt).stdout)[0]).toMatch(/^Merge: held: /);
      });
    });

    it('holds a change under a hold path', () => {
      mkdirSync(join(wt, 'apps/cms/src/migrations'), { recursive: true });
      writeFileSync(join(wt, 'apps/cms/src/migrations/x.ts'), 'x\n');
      writeFileSync(join(wt, 'a.txt'), 'two\n');
      expect(mergeLine(run(wt).stdout)).toEqual([
        'Merge: held: apps/cms/src/migrations/x.ts matches apps/cms/src/migrations/** (one-way on tenant data)'
      ]);
    });

    it('holds a tracked file that is changed under a hold path', () => {
      mkdirSync(join(wt, 'libs/shared/util/csp'), { recursive: true });
      writeFileSync(join(wt, 'libs/shared/util/csp/a.ts'), 'one\n');
      git(wt, 'add', '.');
      git(wt, 'commit', '-q', '-m', 'csp');
      expect(mergeLine(run(wt).stdout)).toEqual([
        'Merge: held: libs/shared/util/csp/a.ts matches libs/shared/util/csp/** (the cms CSP)'
      ]);
    });

    it('holds when the worktree changed nothing', () => {
      expect(mergeLine(run(wt).stdout)).toEqual([
        'Merge: held: no changed file in the diff'
      ]);
    });

    it("judges by the list on origin/main, never the branch's own copy", () => {
      writeFileSync(
        join(wt, 'tools/cdwr/agent-queue/hold-paths.txt'),
        '# nothing held\n'
      );
      mkdirSync(join(wt, 'apps/cms/src/migrations'), { recursive: true });
      writeFileSync(join(wt, 'apps/cms/src/migrations/x.ts'), 'x\n');
      expect(mergeLine(run(wt).stdout)).toEqual([
        'Merge: held: apps/cms/src/migrations/x.ts matches apps/cms/src/migrations/** (one-way on tenant data), +1 more'
      ]);
    });

    it('holds when origin/main has no hold list', () => {
      git(wt, 'checkout', '-q', 'main');
      git(wt, 'rm', '-q', 'tools/cdwr/agent-queue/hold-paths.txt');
      git(wt, 'commit', '-q', '-m', 'no list');
      git(wt, 'push', '-q', 'origin', 'main');
      git(wt, 'checkout', '-q', BRANCH);
      writeFileSync(join(wt, 'a.txt'), 'two\n');
      const result = run(wt);
      expect(result.status).toBe(0);
      expect(mergeLine(result.stdout)).toEqual([
        'Merge: held: no hold list on origin/main'
      ]);
    });

    describe('the desk holds', () => {
      // The script with a guard-config.sh beside it that answers `body`, or fails without one
      const installed = (body: string | null) => {
        const bin = join(dir, 'bin');
        mkdirSync(bin);
        for (const f of ['review-diff.sh', 'guard.jq']) {
          copyFileSync(join(QUEUE_DIR, f), join(bin, f));
        }
        if (body !== null) {
          writeFileSync(
            join(bin, 'guard-config.sh'),
            `#!/bin/zsh\nprint -r -- '${body}'\n`,
            { mode: 0o755 }
          );
        }
        return join(bin, 'review-diff.sh');
      };
      const mergeOf = (script: string) =>
        spawnSync('zsh', [script, wt], { encoding: 'utf8' })
          .stdout.trim()
          .split('\n')[1];

      it('counts the holds guard-config.sh prints', () => {
        mkdirSync(join(wt, 'docs'), { recursive: true });
        writeFileSync(join(wt, 'docs/x.md'), 'x\n');
        expect(mergeOf(installed('docs/**  # desk: docs wait'))).toBe(
          'Merge: held: docs/x.md matches docs/** (desk: docs wait)'
        );
      });

      it('predicts from the file alone when guard-config.sh is missing or fails', () => {
        mkdirSync(join(wt, 'docs'), { recursive: true });
        writeFileSync(join(wt, 'docs/x.md'), 'x\n');
        // No capabilities.sh beside it either, so the line is the capability hold, not a hold path
        expect(mergeOf(installed(null))).toBe(
          'Merge: held: the capability diff was not read'
        );
      });
    });

    it('holds when guard.jq is missing beside the script', () => {
      const bare = join(dir, 'bare');
      mkdirSync(bare);
      copyFileSync(SCRIPT_PATH, join(bare, 'review-diff.sh'));
      writeFileSync(join(wt, 'a.txt'), 'two\n');
      const result = spawnSync('zsh', [join(bare, 'review-diff.sh'), wt], {
        encoding: 'utf8'
      });
      expect(mergeLine(result.stdout)).toEqual([
        'Merge: held: no guard.jq beside review-diff.sh'
      ]);
    });
  });

  describe('the Capabilities line', () => {
    requireTools('jq');

    const lines = (stdout: string) => stdout.trim().split('\n').slice(1);
    // A skill is a capability source no hold path covers
    const commitSkill = (cwd: string, tools: string, push = false) => {
      mkdirSync(join(cwd, '.claude/skills/spec'), { recursive: true });
      writeFileSync(
        join(cwd, '.claude/skills/spec/SKILL.md'),
        `---\nname: spec\nallowed-tools: ${tools}\n---\nBody\n`
      );
      git(cwd, 'add', '.claude/skills/spec/SKILL.md');
      git(cwd, 'commit', '-q', '-m', 'skill');
      if (push) git(cwd, 'push', '-q', 'origin', 'HEAD:main');
    };

    // The script and its jq installed in a directory of their own, as on the host
    const install = (withCaps: boolean) => {
      const bin = join(dir, 'bin');
      mkdirSync(bin);
      for (const f of ['review-diff.sh', 'guard.jq', 'hold-paths.txt']) {
        copyFileSync(join(QUEUE_DIR, f), join(bin, f));
      }
      if (withCaps) {
        for (const f of ['capabilities.sh', 'capabilities.jq']) {
          copyFileSync(join(QUEUE_DIR, f), join(bin, f));
        }
      }
      return join(bin, 'review-diff.sh');
    };
    const runInstalled = (script: string) =>
      spawnSync('zsh', [script, wt], { encoding: 'utf8' });

    it('says unchanged and merges on its own when nothing moves', () => {
      writeFileSync(join(wt, 'a.txt'), 'two\n');
      git(wt, 'commit', '-q', '-am', 'change');
      const result = run(wt);
      expect(result.stderr).toBe('');
      expect(lines(result.stdout)).toEqual([
        'Merge: merging on its own: no hold path',
        'Capabilities: unchanged'
      ]);
      expect(
        JSON.parse(readFileSync(join(wt, '.git', 'capabilities.json'), 'utf8'))
      ).toMatchObject({ widened: [], narrowed: [], unchanged: true });
    });

    it('holds the merge when a change widens', () => {
      commitSkill(wt, 'Bash(ls *)');
      const result = run(wt);
      expect(result.status).toBe(0);
      const [merge, caps] = lines(result.stdout);
      expect(merge).toBe("Merge: held: widens the agent's capabilities");
      expect(caps).toMatch(/^Capabilities: widened: .+/);
      const json = JSON.parse(
        readFileSync(join(wt, '.git', 'capabilities.json'), 'utf8')
      );
      expect(json.widened.length).toBeGreaterThan(0);
      expect(json.unchanged).toBe(false);
    });

    it('keeps the hold path line when a change also widens', () => {
      commitSkill(wt, 'Bash(ls *)');
      mkdirSync(join(wt, 'apps/cms/src/migrations'), { recursive: true });
      writeFileSync(join(wt, 'apps/cms/src/migrations/x.ts'), 'x\n');
      const [merge, caps] = lines(run(wt).stdout);
      expect(merge).toMatch(/^Merge: held: apps\/cms\/src\/migrations\/x\.ts/);
      expect(caps).toMatch(/^Capabilities: widened:/);
    });

    it('says narrowed and leaves the merge alone when a change only narrows', () => {
      git(wt, 'checkout', '-q', 'main');
      commitSkill(wt, 'Read, Bash(ls *)', true);
      git(wt, 'checkout', '-q', BRANCH);
      git(wt, 'rebase', '-q', 'main');
      commitSkill(wt, 'Read');
      const [merge, caps] = lines(run(wt).stdout);
      expect(caps).toMatch(/^Capabilities: narrowed: .+/);
      expect(merge).toBe('Merge: merging on its own: no hold path');
    });

    it('holds when capabilities.sh is missing beside the script', () => {
      writeFileSync(join(wt, 'a.txt'), 'two\n');
      const result = runInstalled(install(false));
      expect(lines(result.stdout)).toEqual([
        'Merge: held: the capability diff was not read',
        'Capabilities: not read'
      ]);
      expect(existsSync(join(wt, '.git', 'capabilities.json'))).toBe(false);
    });

    it('holds when capabilities.sh fails', () => {
      writeFileSync(join(wt, 'a.txt'), 'two\n');
      const script = install(true);
      // Without its jq, capabilities.sh exits non-zero
      rmSync(join(dir, 'bin', 'capabilities.jq'));
      const result = runInstalled(script);
      expect(lines(result.stdout)).toEqual([
        'Merge: held: the capability diff was not read',
        'Capabilities: not read'
      ]);
    });
  });

  it('refuses a path that is not a ticket worktree', () => {
    const result = run(join(dir, 'seed'));
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('not a ticket worktree');
  });

  it('refuses a worktree with another branch checked out', () => {
    git(wt, 'checkout', '-q', 'main');
    const result = run(wt);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('not a branch of cod-705');
    expect(existsSync(join(wt, '.git', 'review.diff'))).toBe(false);
  });

  it('takes one argument', () => {
    expect(run().status).toBe(2);
    expect(run(wt, 'extra').status).toBe(2);
  });
});
