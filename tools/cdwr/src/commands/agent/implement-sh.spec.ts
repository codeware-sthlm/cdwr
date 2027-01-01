import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { libWithTempLauncher } from '../../testing/lib-sh-copy';
import { requireTools } from '../../testing/require-tools';

const SCRIPT_PATH = fileURLToPath(
  new URL('../../../agent-queue/implement.sh', import.meta.url)
);
const SCRIPT = readFileSync(SCRIPT_PATH, 'utf8');
const code = SCRIPT.split('\n')
  .filter((line) => !line.trim().startsWith('#'))
  .join('\n');

// The Bash rules of the DENY array, `Bash(...)` stripped
const denied: string[] = (/^DENY=\(\n([\s\S]*?)^\)$/m.exec(code)?.[1] ?? '')
  .split('\n')
  .filter((line) => !line.trim().startsWith('#'))
  .flatMap((line) => [...line.matchAll(/"Bash\(([^"]*)\)"/g)].map((m) => m[1]));

// How Claude Code matches a Bash rule against a command: the rule is a regex with `*` as `.*`,
// anchored at both ends and spanning newlines; a rule ending in ` *` with that one star also
// matches without the trailing argument
const matches = (rule: string, command: string): boolean => {
  let source = rule
    .trim()
    .replace(/[.+?^${}()|[\]\\'"]/g, '\\$&')
    .replaceAll('*', '.*');
  if (source.endsWith(' .*') && rule.split('*').length === 2) {
    source = `${source.slice(0, -3)}( .*)?`;
  }
  return new RegExp(`^${source}$`, 's').test(command);
};
const isDenied = (command: string): boolean =>
  denied.some((rule) => matches(rule, command));

// The Bash rules of --allowedTools, `Bash(...)` stripped
const allowed: string[] = [
  ...(
    /--allowedTools \\\n([\s\S]*?)> "\$result"/.exec(code)?.[1] ?? ''
  ).matchAll(/"Bash\(([^"]*)\)"/g)
].map((m) => m[1] ?? '');

describe('implement.sh', () => {
  it('stops on the first error', () => {
    expect(SCRIPT).toMatch(/^set -euo pipefail$/m);
  });

  // Max subscription only
  it('never lets an API key or a cloud provider take over billing', () => {
    expect(SCRIPT).toMatch(/^unset ANTHROPIC_API_KEY .*$/m);
  });

  it('denies by default and caps the session', () => {
    expect(code).toContain('--permission-mode dontAsk');
    expect(code).toContain('--max-budget-usd');
  });

  it('never skips permissions', () => {
    expect(code).not.toContain('--dangerously-skip-permissions');
    expect(code).not.toContain('bypassPermissions');
  });

  describe('writes', () => {
    const editRules = (text: string) =>
      [...text.matchAll(/"((?:Edit|Write)\([^"]*\))"/g)].map(
        ([, rule]) => rule
      );
    // The deny rules added after the DENY array, and the allows of --allowedTools
    const denyAdded = /^DENY\+=\(\n([\s\S]*?)^\)$/m.exec(code)?.[1] ?? '';
    const allows =
      /--allowedTools \\\n([\s\S]*?)> "\$result"/.exec(code)?.[1] ?? '';

    it('only into the ticket worktrees', () => {
      expect(editRules(allows)).toEqual([
        'Edit($WT)',
        'Write($WT)',
        'Edit($WTS/.claude/skills/**)',
        'Write($WTS/.claude/skills/**)',
        'Edit($WTS/.claude/agents/**)',
        'Write($WTS/.claude/agents/**)'
      ]);
      expect(code).toMatch(/^WTS="\/\$\{REPO:h\}\/codeware-cod-\*"$/m);
      expect(code).toMatch(/^WT="\$WTS\/\*\*"$/m);
      expect(code).not.toMatch(/\b(Edit|Write)\((?!\$WTS?[/)])/);
    });

    it('to skills and agents in a ticket worktree', () => {
      for (const dir of ['skills', 'agents']) {
        expect(allows).toContain(`"Edit($WTS/.claude/${dir}/**)"`);
        expect(allows).toContain(`"Write($WTS/.claude/${dir}/**)"`);
      }
    });

    it('never to the sessions’ settings or hooks, the deny sitting in DENY', () => {
      expect(editRules(denyAdded)).toEqual([
        'Edit($WTS/.claude/settings*.json)',
        'Write($WTS/.claude/settings*.json)',
        'Edit($WTS/.claude/hooks/**)',
        'Write($WTS/.claude/hooks/**)'
      ]);
      expect(editRules(allows).join(' ')).not.toMatch(/settings|hooks/);
      // Deny wins over any allow, and DENY reaches claude as --disallowedTools
      expect(code).toMatch(/--disallowedTools[^\n]*\\\n\s*"\$\{DENY\[@\]\}"/);
    });
  });

  // The identity comes from github-app.sh beside the script, and before the session starts
  it('acts as the GitHub App, read from the agent checkout, or does not start', () => {
    expect(code).toContain('source "${0:A:h}/github-app.sh"');
    expect(code).toContain('app_env "$REPO/tools/cdwr/.env" && app_session');
    expect(code.indexOf('app_session')).toBeLessThan(
      code.indexOf('note "launch: $KEY')
    );
    expect(code).not.toContain('gh auth');
  });

  it('allows no bare Bash', () => {
    expect(code).not.toMatch(/"Bash"/);
    expect(code).not.toMatch(/\bBash(\(\*\))?(\s|"|$)/m);
    expect(code).not.toContain('Bash(*)');
  });

  it('runs one session at a time behind implement.lock', () => {
    expect(code).toContain('LOCK="$HOME_DIR/implement.lock"');
    expect(code).toContain('mkdir "$LOCK"');
    // Owned by pid: only the owner removes it
    expect(code).toContain('print -r -- "$$" > "$LOCK/pid"');
    expect(code).toContain(
      `[[ "$(cat "$LOCK/pid" 2>/dev/null)" == "$$" ]] && rm -rf "$LOCK"`
    );
  });

  it('keeps no spend ledger, and a $20 budget per session by default', () => {
    expect(code).not.toContain('implement-spend.jsonl');
    expect(code).not.toContain('ledger');
    expect(code).toContain(
      'BUDGET_USD="${AGENT_QUEUE_IMPLEMENT_BUDGET_USD:-20}"'
    );
  });

  it.each([
    'Bash(git -c *)',
    'Bash(git * config *)',
    'Bash(pnpm * nx exec*)',
    'Bash(gh pr merge*)',
    'Bash(gh api * -X *)',
    'Bash(gh api graphql*)',
    'Bash(gh api * -f *)',
    'Bash(gh api * --input*)',
    'Bash(gh api *@*)'
  ])('denies the escape %s', (rule) => {
    expect(code).toContain(`"${rule}"`);
    expect(code).toContain('"${DENY[@]}"');
  });

  it.each(['Bash(pnpm -C * add *)', 'Bash(pnpm -C * remove *)'])(
    'changes dependencies in a worktree with %s',
    (rule) => {
      expect(code).toContain(`"${rule}"`);
    }
  );

  it('force-pushes only through force-push.sh', () => {
    expect(code).toContain('"Bash(tools/cdwr/agent-queue/force-push.sh *)"');
    expect(code).not.toMatch(/"Bash\([^"]*--force-with-lease=/);
  });

  it('reads GitHub with a query string only through gh-get.sh', () => {
    expect(code).toContain('"Bash(tools/cdwr/agent-queue/gh-get.sh *)"');
    expect(code).toContain('"Bash(gh api * -f *)"');
    expect(code).toContain('"Bash(gh api * --method *)"');
  });

  it.each([
    "gh pr view 1 --jq 'env.GH_TOKEN'",
    "gh api repos/codeware-sthlm/cdwr/pulls/1 --jq '$ENV.GH_TOKEN'",
    "gh run view 1 -q 'env'",
    'gh api repos/codeware-sthlm/cdwr/pulls/1 --jq \'import "x" as $d; $d\''
  ])('keeps the token and files out of jq: %s', (command) => {
    expect(isDenied(command)).toBe(true);
  });

  it('still reads a field with jq', () => {
    expect(isDenied("gh pr view 1 --json number --jq '.number'")).toBe(false);
  });

  it('writes the review diff only through review-diff.sh', () => {
    expect(code).toContain('"Bash(tools/cdwr/agent-queue/review-diff.sh *)"');
  });

  it('reads the deny rules', () => {
    expect(denied.length).toBeGreaterThan(20);
    expect(matches('git * push * main', 'git -C /w push origin main')).toBe(
      true
    );
    expect(matches('git * push * main', 'git push origin main')).toBe(false);
  });

  it('keeps the token cache and the app credentials out of the session', () => {
    expect(code).toContain('"Read(/$HOME_DIR/linear.token*)"');
    expect(denied).toContain('*linear.token*');
    expect(denied).toContain('*linear-app.env*');
    expect(isDenied('cat /h/.cdwr/agent-queue/linear.token')).toBe(true);
    expect(isDenied('cat /h/linear-app.env')).toBe(true);
    expect(isDenied('cat "$AGENT_QUEUE_LINEAR_APP_FILE"')).toBe(true);
    expect(
      isDenied(
        'security find-generic-password -s linear-agent-queue-client-secret -w'
      )
    ).toBe(true);
  });

  const wt = '/w/codeware-cod-705';
  const branch = 'cod-705-let-attended-sessions-force-push';

  // Both the `git push` and the `git -C … push` form, each option right after `push` and later;
  // a raw push takes no option, since git also takes clusters (-uf) and abbreviations (--mi)
  it.each([
    'git push origin main',
    `git -C ${wt} push origin main`,
    `git -C ${wt} push -u origin main`,
    `git -C ${wt} push origin HEAD:main`,
    `git -C ${wt} push origin HEAD:refs/heads/main`,
    'git push --force origin HEAD',
    `git -C ${wt} push --force origin HEAD`,
    `git -C ${wt} push origin HEAD --force`,
    `git -C ${wt} push --force-with-lease=${branch}:0123abcd origin HEAD`,
    `git -C ${wt} push origin HEAD --force-with-lease`,
    `git -C ${wt} push --force-if-includes origin HEAD`,
    'git push -f origin HEAD',
    `git -C ${wt} push -f origin HEAD`,
    `git -C ${wt} push -fu origin HEAD`,
    `git -C ${wt} push origin HEAD -f`,
    `git -C ${wt} push -uf origin HEAD`,
    `git -C ${wt} push -ud origin ${branch}`,
    `git -C ${wt} push --mi origin`,
    `git -C ${wt} push origin --dele ${branch}`,
    `git -C ${wt} push --force-w=${branch}:0123abcd origin HEAD`,
    `git -C ${wt} push -u origin HEAD`,
    `git -C ${wt} push --set-upstream origin HEAD`,
    `git -C ${wt} push --no-verify origin HEAD`,
    `git -C ${wt} push -o note=a+b origin HEAD`,
    `git -C ${wt} push origin +HEAD:refs/heads/${branch}`,
    `git -C ${wt} push +HEAD:refs/heads/${branch}`,
    `git -C ${wt} push --mirror origin`,
    `git -C ${wt} push origin --delete ${branch}`,
    `git -C ${wt} push -d origin ${branch}`,
    `git -C ${wt} push origin :${branch}`,
    `git -c core.hooksPath=/x -C ${wt} push origin HEAD`,
    `git -C ${wt} config user.name x`
  ])('denies %s', (command) => {
    expect(isDenied(command)).toBe(true);
  });

  it.each([
    `git -C ${wt} push origin HEAD`,
    `git -C ${wt} push origin ${branch}`,
    `git -C ${wt} push origin HEAD:refs/heads/${branch}`,
    `git -C ${wt} push`,
    `git -C ${wt} fetch origin main`,
    `git -C ${wt} rebase origin/main`,
    `git -C ${wt} rev-parse origin/${branch}`,
    `git -C ${wt} commit -m "fix: the push of a+b"`,
    `tools/cdwr/agent-queue/force-push.sh ${wt} ${branch} 0123abcd`
  ])('leaves %s to the allow list', (command) => {
    expect(isDenied(command)).toBe(false);
  });

  // `cdwr agent exec` hands the vault's keys to what it runs in the container: Håkan's,
  // never a session's. Neither it nor ssh is on the allow list, so dontAsk denies them.
  it.each([
    'pnpm cdwr agent exec --host agent-host -- agent status',
    `pnpm -C ${wt} cdwr agent exec --host agent-host -- agent status`,
    'node tools/cdwr/bin/cdwr.mjs agent exec --host agent-host -- agent status',
    'ssh agent-host docker exec cdwr-agent /opt/agent-host/secrets.sh node tools/cdwr/bin/cdwr.mjs agent status',
    'docker exec cdwr-agent /opt/agent-host/secrets.sh env'
  ])('allows no rule for %s', (command) => {
    expect(allowed.filter((rule) => matches(rule, command))).toEqual([]);
  });

  it('reads the allow rules', () => {
    expect(allowed).toContain('pnpm cdwr agent worktree *');
    expect(allowed).toContain('tools/cdwr/agent-queue/session.sh id');
    expect(
      allowed.some((rule) => matches(rule, `git -C ${wt} push origin HEAD`))
    ).toBe(true);
  });

  // A merge check reads the queue on this host and the live site, nothing else
  it.each([
    'Bash(pnpm cdwr agent status)',
    'Bash(pnpm cdwr agent status *)',
    'Bash(pnpm cdwr agent logs)',
    'Bash(pnpm cdwr agent logs *)'
  ])('allows %s for a merge check', (rule) => {
    expect(code).toContain(`"${rule}"`);
    expect(allowed).toContain(rule.slice(5, -1));
  });

  it('denies --host on status and logs', () => {
    expect(denied).toContain('pnpm cdwr agent status *--host*');
    expect(denied).toContain('pnpm cdwr agent logs *--host*');
    expect(isDenied('pnpm cdwr agent status --host agent-host')).toBe(true);
    expect(isDenied('pnpm cdwr agent logs -n 5 --host agent-host')).toBe(true);
    expect(denied).toContain('pnpm cdwr agent status *-*H*');
    expect(denied).toContain('pnpm cdwr agent logs *-*H*');
    expect(isDenied('pnpm cdwr agent status -H agent-host')).toBe(true);
    expect(isDenied('pnpm cdwr agent logs -n 5 -H agent-host')).toBe(true);
    expect(isDenied('pnpm cdwr agent status -jH agent-host')).toBe(true);
    expect(isDenied('pnpm cdwr agent status')).toBe(false);
  });

  it('fetches only the platform domains', () => {
    const fetches = [...code.matchAll(/"(WebFetch[^"]*)"/g)].map((m) => m[1]);
    expect(fetches.sort()).toEqual([
      'WebFetch(domain:*.cdwr.io)',
      'WebFetch(domain:*.codeware.se)',
      'WebFetch(domain:cdwr.io)',
      'WebFetch(domain:codeware.se)'
    ]);
    expect(fetches.every((rule) => rule.startsWith('WebFetch(domain:'))).toBe(
      true
    );
    expect(code).not.toContain('fly.dev');
  });

  it('reads a failed job log but cannot rerun it', () => {
    expect(code).toContain('"Bash(gh run view *)"');
    expect(code).not.toContain('"Bash(gh run *)"');
    expect(code).not.toContain('gh run rerun');
  });

  it.each(['Read(//run/agent/**)', 'Bash(*/run/agent/*)', 'Bash(*lib.sh*)'])(
    'denies reaching the container keys with %s',
    (rule) => {
      expect(code).toContain(`"${rule}"`);
    }
  );

  it.each([
    'Read(//proc/**)',
    'Bash(*/proc/*)',
    'Read(//**/tools/cdwr/.env)',
    'Bash(*tools/cdwr/.env*)'
  ])('denies the environs and the cdwr env with %s', (rule) => {
    expect(code).toContain(`"${rule}"`);
  });

  it.each([
    'cat /proc/1/environ',
    'tr "\\0" "\\n" < /proc/self/environ',
    `git -C ${wt} show HEAD:tools/cdwr/.env`,
    'cat /work/codeware-agent/tools/cdwr/.env'
  ])('denies %s', (command) => {
    expect(isDenied(command)).toBe(true);
  });

  describe('run', () => {
    requireTools('zsh');

    let dir: string;
    let bin: string;
    let queueHome: string;
    let calls: string;

    let scripts: string;

    const fakeClaude = (exit: number, output: string): void => {
      writeFileSync(
        join(bin, 'claude'),
        `#!/bin/sh\necho "called $GH_TOKEN $GIT_AUTHOR_NAME" >> "${calls}"\nprintf '%s' '${output}'\nexit ${exit}\n`
      );
      chmodSync(join(bin, 'claude'), 0o755);
    };

    // github-app.sh beside the script, stubbed: the real one has its own spec
    const fakeApp = (refusal?: string): void => {
      writeFileSync(
        join(scripts, 'github-app.sh'),
        refusal === undefined
          ? `app_env() { [[ -r "$1" ]]; }\napp_session() { export GH_TOKEN=ghs_stub GIT_AUTHOR_NAME='codeware-agent[bot]'; }\n`
          : `app_env() { [[ -r "$1" ]]; }\napp_session() { print -ru2 -- "github app: ${refusal}"; return 1; }\n`
      );
    };

    const start = (
      extraEnv: Record<string, string> = {},
      key = 'COD-1 answered'
    ) =>
      spawnSync('zsh', [join(scripts, 'implement.sh'), key], {
        encoding: 'utf8',
        env: {
          // Prints nothing: Linear tools are there
          AGENT_QUEUE_LINEAR_TOOLS_CMD: 'true',
          // Implement runs only in the container
          AGENT_QUEUE_HOST: 'container',
          // The session's launcher is sudo into the second user; the specs have neither
          AGENT_QUEUE_SESSION_LAUNCH: 'claude',
          ...extraEnv,
          PATH: `${bin}:${process.env['PATH'] ?? ''}`,
          // No Slack hook under this home
          HOME: join(dir, 'home'),
          AGENT_QUEUE_HOME: queueHome,
          AGENT_QUEUE_REPO: join(dir, 'ws', 'codeware-agent')
        }
      });

    const rows = (file: string): Record<string, unknown>[] =>
      readFileSync(join(queueHome, file), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'implement-sh-'));
      bin = join(dir, 'bin');
      queueHome = join(dir, 'queue');
      calls = join(dir, 'calls');
      scripts = join(dir, 'scripts');
      mkdirSync(bin);
      mkdirSync(scripts);
      mkdirSync(join(dir, 'home'));
      mkdirSync(join(dir, 'ws', 'codeware-agent', 'tools', 'cdwr'), {
        recursive: true
      });
      writeFileSync(
        join(dir, 'ws', 'codeware-agent', 'tools', 'cdwr', '.env'),
        ''
      );
      copyFileSync(SCRIPT_PATH, join(scripts, 'implement.sh'));
      libWithTempLauncher(scripts);
      copyFileSync(
        fileURLToPath(
          new URL('../../../agent-queue/telemetry.sh', import.meta.url)
        ),
        join(scripts, 'telemetry.sh')
      );
      copyFileSync(
        fileURLToPath(
          new URL('../../../agent-queue/linear-tools.txt', import.meta.url)
        ),
        join(scripts, 'linear-tools.txt')
      );
      fakeApp();
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it.each(['', 'launchd'])(
      'refuses to start outside the container (host %j)',
      (host) => {
        fakeClaude(0, '{"total_cost_usd":1.5,"num_turns":3,"result":"ok"}');
        const result = start({ AGENT_QUEUE_HOST: host });
        expect(result.status).toBe(1);
        expect(existsSync(calls)).toBe(false);
        // Before the lock
        expect(existsSync(join(queueHome, 'implement.lock'))).toBe(false);
        expect(rows('runs.jsonl')).toEqual([
          expect.objectContaining({
            outcome: 'failed',
            detail: 'COD-1 answered · implement runs only in the container'
          })
        ]);
        expect(
          readFileSync(join(queueHome, 'logs', 'scheduler.log'), 'utf8')
        ).toContain('implement runs only in the container');
      }
    );

    it('records the cost in an implemented row, then frees the lock', () => {
      fakeClaude(0, '{"total_cost_usd":1.5,"num_turns":3,"result":"ok"}');
      const result = start();
      expect(result.status).toBe(0);
      // The session gets the app's token and commits as the bot
      expect(readFileSync(calls, 'utf8')).toBe(
        'called ghs_stub codeware-agent[bot]\n'
      );
      expect(existsSync(join(queueHome, 'implement-spend.jsonl'))).toBe(false);
      expect(rows('runs.jsonl').map((r) => r['outcome'])).toEqual([
        'launched',
        'implemented'
      ]);
      expect(rows('runs.jsonl').at(-1)?.['detail']).toContain(
        ' · $1.50 in 3 turns · '
      );
      expect(existsSync(join(queueHome, 'implement.lock'))).toBe(false);
    });

    it('reads ? turns when the result has a cost and no turn count', () => {
      fakeClaude(0, '{"total_cost_usd":1.5,"result":"ok"}');
      expect(start().status).toBe(0);
      expect(rows('runs.jsonl').at(-1)?.['detail']).toContain(
        ' · $1.50 in ? turns · '
      );
    });

    it('writes the launch key beside the pid while the session runs', () => {
      const seen = join(dir, 'seen');
      writeFileSync(
        join(bin, 'claude'),
        `#!/bin/sh\ncat "${queueHome}/implement.lock/key" > "${seen}"\nprintf '%s' '{"result":"ok"}'\n`
      );
      chmodSync(join(bin, 'claude'), 0o755);
      expect(start().status).toBe(0);
      expect(readFileSync(seen, 'utf8').trim()).toBe('COD-1 answered');
      expect(existsSync(join(queueHome, 'implement.lock'))).toBe(false);
    });

    it('records interrupted, refunds once and stays quiet on a TERM', async () => {
      mkdirSync(queueHome, { recursive: true });
      writeFileSync(
        join(queueHome, 'launch.json'),
        JSON.stringify({ key: 'COD-1 answered', launches: 1 })
      );
      const ready = join(dir, 'ready');
      const notified = join(dir, 'notified');
      writeFileSync(
        join(queueHome, 'notify.sh'),
        `#!/bin/sh\ntouch "${notified}"\n`
      );
      chmodSync(join(queueHome, 'notify.sh'), 0o755);
      writeFileSync(
        join(bin, 'claude'),
        `#!/bin/sh\ntouch "${ready}"\nexec sleep 30\n`
      );
      chmodSync(join(bin, 'claude'), 0o755);
      const child = spawn(
        'zsh',
        [join(scripts, 'implement.sh'), 'COD-1 answered'],
        {
          env: {
            AGENT_QUEUE_LINEAR_TOOLS_CMD: 'true',
            // Implement runs only in the container
            AGENT_QUEUE_HOST: 'container',
            AGENT_QUEUE_SESSION_LAUNCH: 'claude',
            PATH: `${bin}:${process.env['PATH'] ?? ''}`,
            HOME: join(dir, 'home'),
            AGENT_QUEUE_HOME: queueHome,
            AGENT_QUEUE_REPO: join(dir, 'ws', 'codeware-agent')
          },
          stdio: 'ignore'
        }
      );
      const exited = new Promise<number | null>((resolve) =>
        child.on('close', (status) => resolve(status))
      );
      for (let i = 0; i < 100 && !existsSync(ready); i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(existsSync(ready)).toBe(true);
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
      expect(rows('runs.jsonl').map((r) => r['outcome'])).toEqual([
        'launched',
        'interrupted'
      ]);
      const detail = rows('runs.jsonl').at(-1)?.['detail'];
      expect(detail).toContain(
        'stopped by a container stop or deploy · cost unknown · log '
      );
      expect(detail).not.toContain('$20.00');
      // Not ended: the next launch needs no change to the ticket
      expect(
        JSON.parse(readFileSync(join(queueHome, 'launch.json'), 'utf8'))
      ).toEqual({ key: 'COD-1 answered', launches: 0, refunded: true });
      expect(existsSync(notified)).toBe(false);
      expect(existsSync(join(queueHome, 'implement.lock'))).toBe(false);
    }, 20000);

    it('records stopped, counts the launch and notifies on a TERM with a stop file', async () => {
      mkdirSync(queueHome, { recursive: true });
      writeFileSync(
        join(queueHome, 'launch.json'),
        JSON.stringify({ key: 'COD-1 answered', launches: 1 })
      );
      const ready = join(dir, 'ready');
      const notified = join(dir, 'notified');
      writeFileSync(
        join(queueHome, 'notify.sh'),
        `#!/bin/sh\nprintf '%s\\n' "$*" > "${notified}"\n`
      );
      chmodSync(join(queueHome, 'notify.sh'), 0o755);
      // run.sh's implement_drift writes the stop file before it sends the TERM
      writeFileSync(
        join(bin, 'claude'),
        `#!/bin/sh\necho 'PR 5 merged 20 min ago' > "${queueHome}/implement.lock/stop"\ntouch "${ready}"\nexec sleep 30\n`
      );
      chmodSync(join(bin, 'claude'), 0o755);
      const child = spawn(
        'zsh',
        [join(scripts, 'implement.sh'), 'COD-1 answered'],
        {
          env: {
            AGENT_QUEUE_LINEAR_TOOLS_CMD: 'true',
            AGENT_QUEUE_HOST: 'container',
            AGENT_QUEUE_SESSION_LAUNCH: 'claude',
            PATH: `${bin}:${process.env['PATH'] ?? ''}`,
            HOME: join(dir, 'home'),
            AGENT_QUEUE_HOME: queueHome,
            AGENT_QUEUE_REPO: join(dir, 'ws', 'codeware-agent')
          },
          stdio: 'ignore'
        }
      );
      const exited = new Promise<number | null>((resolve) =>
        child.on('close', (status) => resolve(status))
      );
      for (let i = 0; i < 100 && !existsSync(ready); i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(existsSync(ready)).toBe(true);
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
      expect(rows('runs.jsonl').map((r) => r['outcome'])).toEqual([
        'launched',
        'stopped'
      ]);
      expect(rows('runs.jsonl').at(-1)?.['detail']).toContain(
        'COD-1 answered · stopped: PR 5 merged 20 min ago · cost unknown · log '
      );
      // Counted: ended, and not given back
      expect(
        JSON.parse(readFileSync(join(queueHome, 'launch.json'), 'utf8'))
      ).toEqual({ key: 'COD-1 answered', launches: 1, ended: true });
      const told = readFileSync(notified, 'utf8');
      expect(told).toContain('--level action');
      expect(told).toContain(
        'stopped the implementing session on COD-1: PR 5 merged 20 min ago'
      );
      expect(existsSync(join(queueHome, 'implement.lock'))).toBe(false);
    }, 20000);

    describe('a session that could not take its key', () => {
      const launchFile = (): string => join(queueHome, 'launch.json');
      const seed = (key: string, launches: number): void => {
        mkdirSync(queueHome, { recursive: true });
        writeFileSync(launchFile(), JSON.stringify({ key, launches }));
      };
      const launches = (): unknown =>
        JSON.parse(readFileSync(launchFile(), 'utf8'));
      const untried = JSON.stringify({
        total_cost_usd: 0.2,
        num_turns: 2,
        result:
          'looked around\n\nnot tried: COD-1 answered · held by another session\n'
      });

      // Ended, so the key waits for a change to its ticket (watch.jq launch)
      it('gives the launch back, marks it ended and records untried', () => {
        seed('COD-1 answered', 1);
        fakeClaude(0, untried);
        expect(start().status).toBe(0);
        expect(launches()).toEqual({
          key: 'COD-1 answered',
          launches: 0,
          refunded: true,
          ended: true
        });
        const last = rows('runs.jsonl').at(-1);
        expect(last).toMatchObject({ outcome: 'untried', ticket: 'COD-1' });
        expect(last?.['detail']).toContain(
          'COD-1 answered · held by another session'
        );
        expect(rows('runs.jsonl').map((r) => r['outcome'])).not.toContain(
          'implemented'
        );
      });

      it('refunds once per key', () => {
        seed('COD-1 answered', 1);
        fakeClaude(0, untried);
        start();
        expect(launches()).toEqual({
          key: 'COD-1 answered',
          launches: 0,
          refunded: true,
          ended: true
        });
        writeFileSync(
          launchFile(),
          JSON.stringify({ key: 'COD-1 answered', launches: 2, refunded: true })
        );
        start();
        expect(launches()).toEqual({
          key: 'COD-1 answered',
          launches: 2,
          refunded: true,
          ended: true
        });
        expect(rows('runs.jsonl').at(-1)?.['outcome']).toBe('untried');
      });

      it('records no reason given when the line has none', () => {
        seed('COD-1 answered', 1);
        fakeClaude(
          0,
          JSON.stringify({ result: 'not tried: COD-1 answered', num_turns: 1 })
        );
        start();
        expect(rows('runs.jsonl').at(-1)?.['detail']).toContain(
          'COD-1 answered · no reason given'
        );
      });

      it('takes a line naming another key for an implemented run', () => {
        seed('COD-1 answered', 1);
        fakeClaude(
          0,
          JSON.stringify({ result: 'not tried: COD-2 answered · x' })
        );
        start();
        expect(launches()).toEqual({
          key: 'COD-1 answered',
          launches: 1,
          ended: true
        });
        expect(rows('runs.jsonl').at(-1)?.['outcome']).toBe('implemented');
      });

      it('records implemented when the result is not JSON', () => {
        seed('COD-1 answered', 1);
        fakeClaude(0, 'plain text');
        expect(start().status).toBe(0);
        expect(rows('runs.jsonl').at(-1)?.['outcome']).toBe('implemented');
      });

      it('never goes below zero', () => {
        seed('COD-1 answered', 0);
        fakeClaude(0, untried);
        start();
        expect(launches()).toEqual({
          key: 'COD-1 answered',
          launches: 0,
          refunded: true,
          ended: true
        });
      });

      it('leaves the launch of another key alone', () => {
        seed('COD-9 answered', 2);
        fakeClaude(0, untried);
        start();
        expect(launches()).toEqual({ key: 'COD-9 answered', launches: 2 });
        expect(rows('runs.jsonl').at(-1)?.['outcome']).toBe('untried');
      });

      it('records a review that could not run as failed, keeps the launch and opens nothing', () => {
        seed('COD-1 answered', 1);
        fakeClaude(
          0,
          JSON.stringify({
            total_cost_usd: 0.4,
            num_turns: 9,
            result:
              'implemented the steps\n\nreview failed: COD-1 answered · dontAsk denied the diff read\n'
          })
        );
        expect(start().status).toBe(0);
        expect(launches()).toEqual({
          key: 'COD-1 answered',
          launches: 1,
          ended: true
        });
        const last = rows('runs.jsonl').at(-1);
        expect(last).toMatchObject({ outcome: 'failed', ticket: 'COD-1' });
        expect(last?.['detail']).toContain(
          'COD-1 answered · review could not run: dontAsk denied the diff read'
        );
      });

      it('records a review failure with no reason given', () => {
        seed('COD-1 answered', 1);
        fakeClaude(
          0,
          JSON.stringify({
            result: 'review failed: COD-1 answered',
            num_turns: 1
          })
        );
        start();
        expect(rows('runs.jsonl').at(-1)).toMatchObject({ outcome: 'failed' });
        expect(rows('runs.jsonl').at(-1)?.['detail']).toContain(
          'review could not run: no reason given'
        );
      });

      it('counts a normal result as implemented and keeps the launches', () => {
        seed('COD-1 answered', 1);
        fakeClaude(0, '{"total_cost_usd":1,"num_turns":3,"result":"done"}');
        start();
        expect(launches()).toEqual({
          key: 'COD-1 answered',
          launches: 1,
          ended: true
        });
        expect(rows('runs.jsonl').at(-1)?.['outcome']).toBe('implemented');
      });

      it('keeps a crashed launch counted but not ended', () => {
        seed('COD-1 answered', 1);
        fakeClaude(2, '{"subtype":"error_during_execution"}');
        start();
        expect(launches()).toEqual({ key: 'COD-1 answered', launches: 1 });
        expect(rows('runs.jsonl').at(-1)?.['outcome']).toBe('failed');
      });
    });

    describe('the prompt and the budget', () => {
      const argvOf = (extraEnv: Record<string, string> = {}): string[] => {
        const argv = join(dir, 'argv');
        writeFileSync(
          join(bin, 'claude'),
          `#!/bin/sh\nprintf '%s\\n' "$@" > "${argv}"\nprintf '%s' '{}'\n`
        );
        chmodSync(join(bin, 'claude'), 0o755);
        expect(start(extraEnv).status).toBe(0);
        return readFileSync(argv, 'utf8').split('\n');
      };

      it('hands the session its key in a loop prompt by default, with the loop backstop', () => {
        const argv = argvOf();
        expect(argv).toContain(
          '/work-queue implement-only loop tickets=4 idle=20 key="COD-1 answered"'
        );
        expect(argv[argv.indexOf('--max-budget-usd') + 1]).toBe('80');
      });

      it('takes the loop backstop from the env', () => {
        const argv = argvOf({ AGENT_QUEUE_LOOP_BUDGET_USD: '40' });
        expect(argv[argv.indexOf('--max-budget-usd') + 1]).toBe('40');
      });

      it('puts the loop numbers from the env in the prompt', () => {
        expect(
          argvOf({
            AGENT_QUEUE_LOOP_TICKETS: '2',
            AGENT_QUEUE_LOOP_IDLE_MIN: '5'
          })
        ).toContain(
          '/work-queue implement-only loop tickets=2 idle=5 key="COD-1 answered"'
        );
      });

      it('falls back to the defaults for numbers that are not whole', () => {
        expect(
          argvOf({
            AGENT_QUEUE_LOOP_TICKETS: 'many',
            AGENT_QUEUE_LOOP_IDLE_MIN: '1.5'
          })
        ).toContain(
          '/work-queue implement-only loop tickets=4 idle=20 key="COD-1 answered"'
        );
      });

      it('runs the old once session with its dollar budget when the loop is off', () => {
        const argv = argvOf({ AGENT_QUEUE_LOOP_TICKETS: '0' });
        expect(argv).toContain(
          '/work-queue implement-only once key="COD-1 answered"'
        );
        expect(argv[argv.indexOf('--max-budget-usd') + 1]).toBe('20');
      });

      it('takes the once budget from the env', () => {
        const argv = argvOf({
          AGENT_QUEUE_LOOP_TICKETS: '0',
          AGENT_QUEUE_IMPLEMENT_BUDGET_USD: '7'
        });
        expect(argv[argv.indexOf('--max-budget-usd') + 1]).toBe('7');
      });
    });

    describe('a loop that ended', () => {
      const launchFile = (): string => join(queueHome, 'launch.json');
      const seed = (): void => {
        mkdirSync(queueHome, { recursive: true });
        writeFileSync(
          launchFile(),
          JSON.stringify({ key: 'COD-1 answered', launches: 1 })
        );
      };
      const launches = (): unknown =>
        JSON.parse(readFileSync(launchFile(), 'utf8'));
      const ended = (line: string): string =>
        JSON.stringify({
          total_cost_usd: 2,
          num_turns: 30,
          result: `worked a while\n\n${line}\n`
        });
      let sent: string;

      beforeEach(() => {
        sent = join(dir, 'notices');
        mkdirSync(queueHome, { recursive: true });
        writeFileSync(
          join(queueHome, 'notify.sh'),
          `#!/bin/sh\necho "$@" >> "${sent}"\n`
        );
        chmodSync(join(queueHome, 'notify.sh'), 0o755);
      });

      it('reads its launch key alone as not tried like a once run: given back and untried', () => {
        seed();
        fakeClaude(
          0,
          ended(
            'loop ended: COD-1 answered not tried · held by another session'
          )
        );
        expect(start().status).toBe(0);
        expect(launches()).toEqual({
          key: 'COD-1 answered',
          launches: 0,
          refunded: true,
          ended: true
        });
        const last = rows('runs.jsonl').at(-1);
        expect(last).toMatchObject({ outcome: 'untried', ticket: 'COD-1' });
        expect(last?.['detail']).toContain(
          'COD-1 answered · held by another session'
        );
        expect(rows('runs.jsonl').map((r) => r['outcome'])).not.toContain(
          'implemented'
        );
      });

      it('gives back a launch key not tried before other keys, beside their implemented row', () => {
        seed();
        fakeClaude(
          0,
          ended(
            'loop ended: COD-1 answered not tried, COD-2 approved in review · idle 20 min'
          )
        );
        expect(start().status).toBe(0);
        expect(launches()).toEqual({
          key: 'COD-1 answered',
          launches: 0,
          refunded: true,
          ended: true
        });
        expect(rows('runs.jsonl').map((r) => r['outcome'])).toEqual([
          'launched',
          'implemented'
        ]);
        expect(rows('runs.jsonl').at(-1)?.['detail']).toContain(
          'loop: COD-1 answered not tried, COD-2 approved in review · idle 20 min'
        );
      });

      it('reads its launch key alone as review failed like a once run', () => {
        seed();
        fakeClaude(
          0,
          ended('loop ended: COD-1 answered review failed · diff read denied')
        );
        expect(start().status).toBe(0);
        expect(launches()).toEqual({
          key: 'COD-1 answered',
          launches: 1,
          ended: true
        });
        const failed = rows('runs.jsonl').filter(
          (r) => r['outcome'] === 'failed'
        );
        expect(failed).toHaveLength(1);
        expect(failed[0]).toMatchObject({ ticket: 'COD-1' });
        expect(failed[0]?.['detail']).toContain(
          'COD-1 answered · review could not run: see its Next line'
        );
        expect(rows('runs.jsonl').map((r) => r['outcome'])).not.toContain(
          'implemented'
        );
      });

      it('records one implemented row naming the keys and the reason', () => {
        seed();
        fakeClaude(
          0,
          ended(
            'loop ended: COD-1 answered in review, COD-2 approved in review · no more runnable work'
          )
        );
        expect(start().status).toBe(0);
        const outcomes = rows('runs.jsonl').map((r) => r['outcome']);
        expect(outcomes).toEqual(['launched', 'implemented']);
        const last = rows('runs.jsonl').at(-1);
        expect(last).toMatchObject({ ticket: 'COD-1' });
        expect(last?.['detail']).toContain(
          'COD-1 answered · loop: COD-1 answered in review, COD-2 approved in review · no more runnable work'
        );
        expect(launches()).toEqual({
          key: 'COD-1 answered',
          launches: 1,
          ended: true
        });
        expect(existsSync(join(queueHome, 'implement.lock'))).toBe(false);
      });

      it('records a failed row and an action notice for each other key whose review failed', () => {
        seed();
        fakeClaude(
          0,
          ended(
            'loop ended: COD-1 answered in review, COD-2 approved review failed, COD-3 answered review failed · idle 20 min'
          )
        );
        expect(start().status).toBe(0);
        const failed = rows('runs.jsonl').filter(
          (r) => r['outcome'] === 'failed'
        );
        expect(failed.map((r) => r['ticket'])).toEqual(['COD-2', 'COD-3']);
        expect(failed[0]?.['detail']).toContain(
          'COD-2 approved · review could not run'
        );
        expect(rows('runs.jsonl').at(-1)).toMatchObject({
          outcome: 'implemented',
          ticket: 'COD-1'
        });
        const text = readFileSync(sent, 'utf8');
        expect(text.match(/--level action/g)).toHaveLength(2);
        expect(text).toContain('code review could not run on COD-2');
        expect(text).toContain('code review could not run on COD-3');
      });

      it('records no reason given when the loop line has none', () => {
        seed();
        fakeClaude(0, ended('loop ended: COD-1 answered in review'));
        expect(start().status).toBe(0);
        expect(rows('runs.jsonl').at(-1)?.['detail']).toContain(
          'loop: COD-1 answered in review · no reason given'
        );
      });

      it('takes a line that does not start the loop format for a plain implemented run', () => {
        seed();
        fakeClaude(0, ended('the loop ended: COD-1 answered in review · x'));
        expect(start().status).toBe(0);
        expect(rows('runs.jsonl').at(-1)?.['detail']).not.toContain('loop:');
      });
    });

    it.each([
      ['COD-1 answered', 'COD-1'],
      ['PR 754 renovate', '']
    ])('hands the session the ticket of the key %j: %j', (key, ticket) => {
      const seen = join(dir, 'ticket');
      writeFileSync(
        join(bin, 'claude'),
        `#!/bin/sh\nprintf '%s' "\${AGENT_QUEUE_SESSION_TICKET:-}" > "${seen}"\nprintf '%s' '{}'\n`
      );
      chmodSync(join(bin, 'claude'), 0o755);
      expect(start({}, key).status).toBe(0);
      expect(readFileSync(seen, 'utf8')).toBe(ticket);
    });

    it('does not start without the app identity', () => {
      fakeClaude(0, '{}');
      fakeApp('AGENT_GITHUB_APP_ID missing or not a number');
      const result = start();
      expect(result.status).toBe(1);
      expect(existsSync(calls)).toBe(false);
      expect(rows('runs.jsonl')).toEqual([
        expect.objectContaining({
          outcome: 'failed',
          ticket: 'COD-1',
          detail:
            'COD-1 answered · github app: AGENT_GITHUB_APP_ID missing or not a number'
        })
      ]);
      expect(existsSync(join(queueHome, 'implement.lock'))).toBe(false);
    });

    it('exits quietly when a session holds the lock', () => {
      fakeClaude(0, '{}');
      mkdirSync(join(queueHome, 'implement.lock'), { recursive: true });
      const result = start();
      expect(result.status).toBe(0);
      expect(existsSync(calls)).toBe(false);
      // Not ours to remove
      expect(existsSync(join(queueHome, 'implement.lock'))).toBe(true);
    });

    describe('telemetry', () => {
      // A curl that records one line of arguments per call
      const fakeCurl = (): string => {
        const log = join(dir, 'curl.log');
        writeFileSync(
          join(bin, 'curl'),
          `#!/bin/sh\ncat > /dev/null\nprintf '%s\\n' "$*" >> "${log}"\nfor a in "$@"; do last="$a"; done\nprintf '%s\\n' "$@" | grep -A1 -x -- '-d' | tail -1 >> "${log}.body"\n`
        );
        chmodSync(join(bin, 'curl'), 0o755);
        return log;
      };
      const env = {
        AGENT_SUPABASE_URL: 'https://x.supabase.co',
        AGENT_SUPABASE_SERVICE_KEY: 'sb_secret_abc'
      };

      it('posts one runs row for the launch', () => {
        const log = fakeCurl();
        fakeClaude(0, '{"total_cost_usd":1.5,"num_turns":3,"result":"ok"}');
        expect(start(env).status).toBe(0);
        const calls = readFileSync(log, 'utf8').trim().split('\n');
        expect(calls).toHaveLength(1);
        expect(calls[0]).toContain('https://x.supabase.co/rest/v1/runs');
        expect(calls[0]).not.toContain('sb_secret_abc');
        const body = JSON.parse(
          readFileSync(`${log}.body`, 'utf8').trim()
        ) as Record<string, unknown>;
        expect(body).toMatchObject({
          outcome: 'implemented',
          ticket: 'COD-1',
          attended: false,
          job: { kind: 'implement', interval: null, limit: null }
        });
        expect(typeof body['host']).toBe('string');
        expect(body['started_at']).toMatch(/^\d{4}-\d\d-\d\dT[\d:]+Z$/);
        expect(body['finished_at']).toMatch(/^\d{4}-\d\d-\d\dT[\d:]+Z$/);
      });

      it('launches the session as the second user through the launcher, by default', () => {
        expect(code).toContain('"${claude_launch[@]}" -p "$prompt"');
        expect(code).not.toContain('launch=(');
        const lib = readFileSync(
          fileURLToPath(
            new URL('../../../agent-queue/lib.sh', import.meta.url)
          ),
          'utf8'
        );
        expect(lib).toContain(
          'claude_launch=(sudo -n -u session /opt/agent-host/session-launch.sh)'
        );
        // The stop crosses into the session user too, and liveness is read with ps
        expect(code).toContain(
          '${=AGENT_QUEUE_SESSION_STOP:-sudo -n -u session /opt/agent-host/session-stop.sh} "$child"'
        );
        expect(code).not.toMatch(/kill -0 \$claude_pid/);
        expect(code).not.toMatch(
          /^\s*"\$\{claude_env\[@\]\}"[^\n]* claude -p/m
        );
      });

      it('keeps the key and the env file out of the session', () => {
        fakeCurl();
        const envLog = join(dir, 'claude-env');
        writeFileSync(
          join(bin, 'claude'),
          `#!/bin/sh\nenv > "${envLog}"\nprintf '%s' '{}'\n`
        );
        chmodSync(join(bin, 'claude'), 0o755);
        const envFile = join(
          dir,
          'ws',
          'codeware-agent',
          'tools',
          'cdwr',
          '.env'
        );
        writeFileSync(
          envFile,
          'AGENT_SUPABASE_URL=https://x.supabase.co\nAGENT_SUPABASE_SERVICE_KEY=filekey\n'
        );
        start();
        // Exported by the caller too: still not inherited
        start({ AGENT_SUPABASE_SERVICE_KEY: 'envkey' });
        const seen = readFileSync(envLog, 'utf8');
        expect(seen).not.toContain('AGENT_SUPABASE_SERVICE_KEY');
        expect(seen).not.toContain('filekey');
        expect(seen).not.toContain('envkey');
        // The session can't read that file as its own user, and the entrypoint relays its rows
        expect(seen).not.toContain('AGENT_QUEUE_ENV_FILE');
      });

      it('sends nothing without the env vars', () => {
        const log = fakeCurl();
        fakeClaude(0, '{}');
        expect(start().status).toBe(0);
        expect(existsSync(log)).toBe(false);
      });
    });

    describe('Linear tools', () => {
      const argvFile = (): string => join(dir, 'argv');
      const envFile = (): string => join(dir, 'claude-env');
      const fakeArgvClaude = (): void => {
        writeFileSync(
          join(bin, 'claude'),
          `#!/bin/sh\nprintf '%s\\n' "$@" > "${argvFile()}"\nenv > "${envFile()}"\nprintf '%s' '{}'\n`
        );
        chmodSync(join(bin, 'claude'), 0o755);
      };

      it('does not start without them', () => {
        fakeClaude(0, '{}');
        const result = start({
          AGENT_QUEUE_LINEAR_TOOLS_CMD:
            'print -r -- "key: Linear MCP answered 401"'
        });
        expect(result.status).toBe(1);
        expect(existsSync(calls)).toBe(false);
        expect(rows('runs.jsonl')).toEqual([
          expect.objectContaining({
            outcome: 'failed',
            ticket: 'COD-1',
            detail: expect.stringContaining('no Linear tools') as string
          })
        ]);
        expect(existsSync(join(queueHome, 'implement.lock'))).toBe(false);
      });

      it('uses the connector when asked for', () => {
        fakeArgvClaude();
        expect(start({ AGENT_QUEUE_LINEAR_MCP: 'connector' }).status).toBe(0);
        const argv = readFileSync(argvFile(), 'utf8');
        expect(argv).toContain('mcp__claude_ai_Linear__RetrieveEntities');
        expect(argv).not.toContain('--mcp-config');
      });

      it('allows exactly the Linear tools in linear-tools.txt', () => {
        fakeArgvClaude();
        expect(start({ AGENT_QUEUE_LINEAR_MCP: 'connector' }).status).toBe(0);
        const names = readFileSync(join(scripts, 'linear-tools.txt'), 'utf8')
          .split('\n')
          .filter((line) => line.trim() && !line.startsWith('#'));
        expect(names.length).toBeGreaterThan(0);
        const linear = readFileSync(argvFile(), 'utf8')
          .split('\n')
          .filter((arg) => arg.startsWith('mcp__claude_ai_Linear__'));
        expect(linear).toEqual(
          names.map((name) => `mcp__claude_ai_Linear__${name}`)
        );
      });

      it('allows exactly those tools on the key server too', () => {
        fakeArgvClaude();
        const keyFile = join(dir, 'linear.key');
        writeFileSync(keyFile, 'sekret\n');
        expect(
          start({
            AGENT_QUEUE_LINEAR_MCP: 'key',
            AGENT_QUEUE_LINEAR_KEY: 'sekret',
            AGENT_QUEUE_LINEAR_KEY_FILE: keyFile
          }).status
        ).toBe(0);
        const names = readFileSync(join(scripts, 'linear-tools.txt'), 'utf8')
          .split('\n')
          .filter((line) => line.trim() && !line.startsWith('#'));
        const linear = readFileSync(argvFile(), 'utf8')
          .split('\n')
          .filter((arg) => arg.startsWith('mcp__agent_linear__'));
        expect(linear).toEqual(
          names.map((name) => `mcp__agent_linear__${name}`)
        );
      });

      it('does not start without a Linear tool list', () => {
        fakeClaude(0, '{}');
        rmSync(join(scripts, 'linear-tools.txt'));
        const result = start();
        expect(result.status).toBe(1);
        expect(existsSync(calls)).toBe(false);
        expect(rows('runs.jsonl')).toEqual([
          expect.objectContaining({
            outcome: 'failed',
            ticket: 'COD-1',
            detail: expect.stringContaining('no Linear tool list') as string
          })
        ]);
        expect(existsSync(join(queueHome, 'implement.lock'))).toBe(false);
      });

      it('signs its own server with the key, which stays out of argv and the config', () => {
        fakeArgvClaude();
        const keyFile = join(dir, 'linear.key');
        writeFileSync(keyFile, 'sekret\n');
        const result = start({
          AGENT_QUEUE_LINEAR_MCP: 'key',
          AGENT_QUEUE_LINEAR_KEY: 'sekret',
          AGENT_QUEUE_LINEAR_KEY_FILE: keyFile
        });
        expect(result.status).toBe(0);
        expect(readFileSync(envFile(), 'utf8')).not.toContain(
          'AGENT_QUEUE_LINEAR_KEY='
        );
        expect(readFileSync(envFile(), 'utf8')).not.toContain('sekret');
        const argv = readFileSync(argvFile(), 'utf8');
        const config = join(queueHome, 'linear-mcp.json');
        expect(argv).toContain(
          `--strict-mcp-config\n--mcp-config\n${config}\n`
        );
        expect(argv).toContain('mcp__agent_linear__RetrieveEntities');
        expect(argv).not.toContain('mcp__claude_ai_Linear');
        expect(argv).not.toContain('sekret');
        const json = readFileSync(config, 'utf8');
        expect(json).toContain('headersHelper');
        expect(json).not.toContain('${AGENT_QUEUE_LINEAR_KEY}');
        expect(json).not.toContain('sekret');
      });
    });

    it('records a cap when the session hits its budget', () => {
      fakeClaude(1, '{"subtype":"error_max_budget_usd","total_cost_usd":20}');
      start();
      const outcomes = rows('runs.jsonl').map((r) => r['outcome']);
      expect(outcomes.at(-1)).toBe('cap');
      expect(existsSync(join(queueHome, 'implement.lock'))).toBe(false);
    });

    describe('a session that ends on the plan session limit', () => {
      const limitText = "You've hit your session limit · resets 7:10am (UTC)";
      const launchFile = (): string => join(queueHome, 'launch.json');
      const seed = (launches: number): void => {
        mkdirSync(queueHome, { recursive: true });
        writeFileSync(
          launchFile(),
          JSON.stringify({ key: 'COD-1 answered', launches })
        );
      };
      const launches = (): unknown =>
        (JSON.parse(readFileSync(launchFile(), 'utf8')) as { launches: number })
          .launches;
      let sent: string;

      // The result goes through a file: the text has an apostrophe
      const fakeLimited = (): void => {
        const result = join(dir, 'limit-result.json');
        writeFileSync(
          result,
          JSON.stringify({
            type: 'result',
            subtype: 'success',
            is_error: true,
            api_error: 'usage_limit_reached',
            result: limitText,
            total_cost_usd: 0,
            num_turns: 1
          })
        );
        writeFileSync(
          join(bin, 'claude'),
          `#!/bin/sh\ncat "${result}"\nexit 1\n`
        );
        chmodSync(join(bin, 'claude'), 0o755);
      };

      beforeEach(() => {
        sent = join(dir, 'notices');
        mkdirSync(queueHome, { recursive: true });
        writeFileSync(
          join(queueHome, 'notify.sh'),
          `#!/bin/sh\necho "$@" >> "${sent}"\n`
        );
        chmodSync(join(queueHome, 'notify.sh'), 0o755);
        fakeLimited();
      });

      it('records limited with the text, gives the launch back and holds the claude runs', () => {
        seed(1);
        expect(start().status).toBe(0);
        const last = rows('runs.jsonl').at(-1);
        expect(last).toMatchObject({ outcome: 'limited', ticket: 'COD-1' });
        expect(last?.['detail']).toContain(limitText);
        expect(rows('runs.jsonl').map((r) => r['outcome'])).not.toContain(
          'failed'
        );
        expect(launches()).toBe(0);
        // Not ended: the launch after the reset needs no change to the ticket
        expect(
          JSON.parse(readFileSync(launchFile(), 'utf8')) as object
        ).not.toHaveProperty('ended');
        const hold = JSON.parse(
          readFileSync(join(queueHome, 'limited-until.json'), 'utf8')
        ) as { until: number; text: string };
        expect(hold.text).toBe(limitText);
        expect(hold.until).toBeGreaterThan(Date.now() / 1000);
        expect(existsSync(join(queueHome, 'implement.lock'))).toBe(false);
      });

      it('gives the launch back every time, not once per key', () => {
        seed(2);
        start();
        expect(launches()).toBe(1);
        start();
        expect(launches()).toBe(0);
        start();
        expect(launches()).toBe(0);
        expect(rows('runs.jsonl').map((r) => r['outcome'])).toEqual([
          'launched',
          'limited',
          'launched',
          'limited',
          'launched',
          'limited'
        ]);
      });

      it('notifies once per hold, and never as a failure', () => {
        seed(2);
        start();
        start();
        const text = readFileSync(sent, 'utf8');
        expect(text.match(/session limit reached/g)).toHaveLength(1);
        expect(text).toContain('launches held until');
        expect(text).not.toContain('failed');
      });

      // notify.sh applies the dial; implement.sh only says the level
      it('sends the notice as info from the source implement', () => {
        seed(1);
        writeFileSync(join(queueHome, 'notify-level'), 'action\n');
        start();
        expect(readFileSync(sent, 'utf8').trim()).toMatch(
          /^--level info --source implement Agent queue: session limit reached/
        );
        expect(rows('runs.jsonl').at(-1)?.['outcome']).toBe('limited');
      });

      it('leaves the launch of another key alone', () => {
        mkdirSync(queueHome, { recursive: true });
        writeFileSync(
          launchFile(),
          JSON.stringify({ key: 'COD-9 answered', launches: 2 })
        );
        start();
        expect(launches()).toBe(2);
      });
    });

    describe('the failed-run notices', () => {
      const told = (): string => {
        const sent = join(dir, 'notices');
        mkdirSync(queueHome, { recursive: true });
        writeFileSync(
          join(queueHome, 'notify.sh'),
          `#!/bin/sh\necho "$@" >> "${sent}"\n`
        );
        chmodSync(join(queueHome, 'notify.sh'), 0o755);
        start();
        return readFileSync(sent, 'utf8');
      };

      it('tags a hit cap as run_failed', () => {
        fakeClaude(1, '{"subtype":"error_max_budget_usd","total_cost_usd":80}');
        expect(told()).toMatch(
          /--level urgent --source implement --push run_failed Agent queue: an implementing session on COD-1 hit the \$80 cap and stopped/
        );
      });

      it('tags a failed exit as run_failed', () => {
        fakeClaude(2, '{"subtype":"error_during_execution"}');
        expect(told()).toMatch(
          /--level urgent --source implement --push run_failed Agent queue: an implementing session on COD-1 failed \(exit 2\)/
        );
      });
    });

    it('records a failure on any other exit', () => {
      fakeClaude(2, '{"subtype":"error_during_execution"}');
      start();
      expect(rows('runs.jsonl').at(-1)?.['outcome']).toBe('failed');
    });

    it('shows no cost when the session leaves no result', () => {
      fakeClaude(137, '');
      start();
      const detail = rows('runs.jsonl').at(-1)?.['detail'];
      expect(detail).toMatch(
        /^COD-1 answered · claude exited \d+ · cost unknown · log /
      );
      expect(detail).not.toContain('$20.00');
    });
  });
});
